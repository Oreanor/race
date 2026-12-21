import type { Candidate } from './buildTile.ts';
import { convexHull } from './stadium.ts';
import { clearance, venueAt, venueKind, type VenuePoint } from './venueSites.ts';
import { segmentDistance } from './roadNetwork.ts';

type Pt = [number,number];
const centre = ({box:[l,t,r,b]}:Candidate):Pt=>[(l+r)/2,(t+b)/2];
const outline = (p:Candidate):Pt[]=>p.ring.map(q=>[q.x,q.y]);
const dist = (a:Pt,b:Pt)=>Math.hypot(a[0]-b[0],a[1]-b[1]);

function unclassified(p:Candidate) {
  const {amenity,shop,tourism,office,man_made,historic,religion,ruins,disused}=p.props;
  const building=p.props.building || p.props['building:part'];
  return !p.base && !amenity && !shop && !tourism && !office && !man_made && !religion
    && ruins!=='yes' && disused!=='yes' && (!historic || venueKind(p.props)==='castle')
    && (!building || /^(?:building|yes|tower|castle)$/.test(String(building)));
}

function measure(r:Pt[]) {
  let perimeter=0, twice=0;
  for(let i=0;i<r.length;i++) {
    const a=r[i], b=r[(i+1)%r.length];
    perimeter+=dist(a,b);
    twice+=a[0]*b[1]-a[1]*b[0];
  }
  return {area:Math.abs(twice)/2,perimeter};
}

const lerp=(a:Pt,b:Pt,t:number):Pt=>[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];
const turn=(a:Pt,b:Pt,c:Pt)=>(b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]);

/** Unroll a closed curtain along short cuts through the masonry. Each cut
 * is traversed in both directions, so no courtyard gains any solid area.
 * Wide wings containing rooms keep a single floor and roof. */
export function courtRuns(rings:Pt[][],m:number,ground:(p:Pt)=>number) {
  const [outer,...holes]=rings.map(measure);
  const area=outer.area-holes.reduce((n,h)=>n+h.area,0);
  const length=outer.perimeter+holes.reduce((n,h)=>n+h.perimeter,0);
  if (area<=0 || 2*area*m>4.2*length) return;
  const ring=rings[0].slice();
  for(const hole of rings.slice(1)) {
    let best=Infinity, from=-1, to=-1;
    for(let i=0;i<ring.length;i++) for(let j=0;j<hole.length;j++) {
      const a=ring[i], b=hole[j], width=dist(a,b)*m;
      if (width>=best || width>10 || !clearance(...lerp(a,b,.5),rings)) continue;
      if ([ring,...rings.slice(1)].some(r=>crosses(a,b,r))) continue;
      best=width; from=i; to=j;
    }
    if (from<0) return;
    ring.splice(from,0,ring[from],...hole.slice(to),...hole.slice(0,to+1));
  }
  const runs=curtainRuns(ring,m,ground);
  // If a narrow gate or a small hole still joins back on itself, retain
  // the source polygon with its explicit holes for roof triangulation.
  if (runs.length<2 || runs.some(s=>new Set(s.ring).size<s.ring.length)) return;
  const total=runs.reduce((n,s)=>n+measure(s.ring).area,0);
  if (Math.abs(total-area)*m*m<.001) return runs;
}

function crosses(a:Pt,b:Pt,ring:Pt[]) {
  return ring.some((p,j)=>{
    const q=ring[(j+1)%ring.length];
    return turn(a,b,p)*turn(a,b,q)<0 && turn(p,q,a)*turn(p,q,b)<0;
  });
}

/** Some towers are drawn as square projections of the same wall polygon.
 * Split off only the masonry already present, keeping the shared back edge. */
export function wallTowers(source:Pt[],m:number) {
  const towers:Pt[][]=[], removed=new Set<Pt>();
  const n=source.length;
  for(let i=0;n>5 && i<n;i++) {
    const a=source[i],b=source[(i+1)%n],c=source[(i+2)%n],d=source[(i+3)%n];
    const w=dist(b,c), l=dist(a,b), r=dist(c,d);
    if (w*m<3 || w*m>13 || Math.min(l,r)<w*.6 || Math.max(l,r)>w*1.6 ||
      turn(a,b,c)<.94*l*w || turn(b,c,d)<.94*w*r || [a,b,c,d].some(p=>removed.has(p))) continue;
    if (dist(a,d)>w*1.35 || dist(a,d)<w*.7 ||
      [.1,.5,.9].some(t=>!clearance(...lerp(a,d,t),[source]))) continue;
    // A re-entrant corner or a crossing on the proposed back edge
    // would leave part of the new tower unsupported.
    if (crosses(a,d,source)) continue;
    towers.push([a,b,c,d]);
    removed.add(b);
    removed.add(c);
  }
  return {wall:source.filter(p=>!removed.has(p)),towers};
}

/** Cut across the thickness of a curtain, never across its yard. The first
 * intersection of the inward normal is the opposite face of this run. */
function crossCut(ring:Pt[],m:number) {
  const n=ring.length, along=[0];
  for(let i=0;i<n;i++) along.push(along[i]+dist(ring[i],ring[(i+1)%n])*m);
  let best:Pt[][]|undefined, score=0;
  for(let i=0;i<n;i++) {
    const a=ring[i], b=ring[(i+1)%n], length=along[i+1]-along[i];
    if (length<4) continue;
    // Include the midpoint even on short spans so a ten-metre descent
    // can still split into equal runs without leaving a sliver.
    const count=2*Math.floor(length/8)+1;
    for(let s=0;s<count;s++) {
      const f=(s+.5)/count, p=lerp(a,b,f);
      let end=-1, width=Infinity, t=0;
      const dot=(q:Pt)=>(q[0]-p[0])*(b[0]-a[0])+(q[1]-p[1])*(b[1]-a[1]);
      for(let j=0;j<n;j++) {
        if (j===i) continue;
        const c=ring[j],d=ring[(j+1)%n];
        const u=dot(c),v=dot(d);
        if ((u<0)===(v<0)) continue;
        const k=u/(u-v), q=lerp(c,d,k), w=dist(p,q)*m;
        if (turn(a,b,q)>0 && w<width) { width=w; end=j; t=k; }
      }
      if (end<0 || width<.65 || width>5 || Math.min(t,1-t)*(along[end+1]-along[end])<.25) continue;
      const span=Math.abs(along[i]+f*length-along[end]-t*(along[end+1]-along[end]));
      const balance=Math.min(span,along[n]-span);
      if (balance<10 || balance-width<=score) continue;
      const q=lerp(ring[end],ring[(end+1)%n],t);
      const arc=(from:number,to:number)=>from<to ? ring.slice(from+1,to+1) : ring.slice(from+1).concat(ring.slice(0,to+1));
      score=balance-width;
      best=[[p,...arc(i,end),q],[q,...arc(end,i),p]];
    }
  }
  return best;
}

/** Short spans follow the local grade. The reference elevation keeps
 * collision bounds tight without fixing either end to that elevation. */
export function curtainRuns(ring:Pt[],m:number,ground:(p:Pt)=>number) {
  const runs:{ring:Pt[];crest:number}[]=[];
  function visit(r:Pt[],depth:number) {
    let lo=Infinity,hi=-Infinity;
    for(let i=0;i<r.length;i++) {
      const a=r[i], b=r[(i+1)%r.length], count=Math.ceil(dist(a,b)*m/5);
      for(let j=0;j<count;j++) {
        const h=ground(lerp(a,b,j/count));
        lo=Math.min(lo,h); hi=Math.max(hi,h);
      }
    }
    const halves=hi-lo>1.5 && depth<12 && crossCut(r,m);
    if (halves) for(const half of halves) visit(half,depth+1);
    else runs.push({ring:r,crest:(lo+hi)/2});
  }
  visit(ring,0);
  return runs;
}

/** Unlabelled square or round structures can be towers only when they
 * support a common perimeter around an explicitly identified castle. */
function compact(p:Candidate,m:number,attached=false) {
  if ((!attached && p.polygon.length!==1) || !unclassified(p)) return false;
  const {area,perimeter}=measure(convexHull(outline(p)));
  // Isoperimetric ratio is invariant under rotation. A square gives π/4.
  // An attached round tower may have a mapped hollow core or an open back.
  if (attached) {
    const ratio=4*Math.PI*area/perimeter**2;
    return area*m*m>=9 && area*m*m<=225 && ratio>.7 && p.area>=area*(ratio>.86 ? .4 : .78);
  }
  return p.area*m*m>=17 && p.area>=.78*area && 4*Math.PI*area>.64*perimeter**2;
}

/** A curtain may be mapped as long folded strips, split at the gates.
 * The hull is evidence of enclosure only. Never build along its chords. */
function mappedCurtain(parts: Candidate[], origin: Pt, extent: number, m: number,
  points: VenuePoint[], monuments: Pt[]) {
  const local=parts.filter(p=>p.polygon.length===1 && p.height<=50 && dist(origin,centre(p))*m<200
    && p.box[0]>0 && p.box[1]>0 && p.box[2]<extent && p.box[3]<extent && unclassified(p)
    && !p.props.levels && !p.props['building:levels'] && p.props.windows!=='yes');
  const reserved=(ring:Pt[])=>monuments.some(q=>clearance(...q,[ring])>0)
    || points.some(q=>q.kind!=='castle' && clearance(q.x,q.y,[ring])>0);
  const strips=local.flatMap(p=>{
    if (p.ring.length<8 || p.height>25) return [];
    const ring=outline(p), {perimeter}=measure(ring);
    // Both sides of the wall contribute to the perimeter.
    const width=2*p.area*m/perimeter;
    if (perimeter*m<100 || width<1 || width>4.2 ||
      p.area>measure(convexHull(ring)).area*.35 || reserved(ring)) return [];
    return [{p,ring,perimeter}];
  });
  if (strips.length<2) return;
  const gap=(q:Pt,ring:Pt[])=>Math.min(...ring.map((a,i)=>segmentDistance(...q,a,ring[(i+1)%ring.length])))*m;
  // Every run must lead back to the same group, allowing for open gates.
  const joined=new Set([strips[0]]);
  for (const a of joined) for (const b of strips) {
    if (!joined.has(b) && (a.ring.some(q=>gap(q,b.ring)<32) || b.ring.some(q=>gap(q,a.ring)<32))) joined.add(b);
  }
  if (joined.size!==strips.length) return;
  const hull=convexHull(strips.flatMap(s=>s.ring));
  if (clearance(...origin,[hull])*m<12 ||
    strips.reduce((n,s)=>n+s.perimeter,0)<1.4*measure(hull).perimeter) return;
  const towers=local.filter(p=>{
    if (p.area*m*m<9 || p.area*m*m>150 || strips.some(s=>s.p===p)) return false;
    const ring=outline(p), {area,perimeter}=measure(convexHull(ring));
    if (4*Math.PI*area<.69*perimeter**2 || p.area<.6*area || reserved(ring)) return false;
    // A tower either touches a strip or faces the end of one across
    // a narrow gap at the outside of the enclosure.
    return strips.some(s=>ring.some(q=>gap(q,s.ring)<.5) ||
      (!clearance(...centre(p),[hull]) && s.ring.some(q=>gap(q,ring)<4 && gap(q,hull)<2)));
  });
  return {hull,towers,strips};
}

/** Some tiles supply the curtain and its court as one polygon, with the
 * towers as separate, taller parts sharing the outer boundary. */
export function attachedTowers(court:Candidate,parts:Candidate[],m:number,points:VenuePoint[],monuments:Pt[]) {
  const perimeter=outline(court), [l,t,r,b]=court.box;
  const towers=parts.filter(p=>{
    if (p.height<=Math.max(9,court.height) || p.height>55 || p.area*m*m>225 ||
      p.box[0]>r || p.box[2]<l || p.box[1]>b || p.box[3]<t || !compact(p,m,true)) return false;
    if (p.props.colour && court.props.colour && p.props.colour!==court.props.colour) return false;
    const ring=outline(p), solid=[ring,...p.polygon.slice(1).map(h=>h.map(({x,y}):Pt=>[x,y]))];
    if (clearance(...centre(p),[perimeter])>0 || monuments.some(q=>clearance(...q,solid)>0) ||
      points.some(q=>q.kind!=='castle' && clearance(q.x,q.y,solid)>0)) return false;
    // At least one exact joint and a second contact a metre away. Allow
    // half a metre of quantisation on the curved parts of the outline.
    const gap=(q:Pt)=>Math.min(...perimeter.map((a,i)=>segmentDistance(...q,a,perimeter[(i+1)%perimeter.length])))*m;
    const joint=ring.find(q=>gap(q)<.01);
    return joint && ring.some(q=>dist(joint,q)*m>=1 && gap(q)<.5);
  });
  return towers.filter(p=>p.area*m*m>=25).length>=2 ? towers : [];
}

function twin(a:Candidate,b:Candidate,m:number) {
  if (b.area<a.area*.82 || dist(centre(a),centre(b))*m>.85) return false;
  const ring=outline(a);
  return outline(b).every(([x,y])=>ring.some((p,i)=>segmentDistance(x,y,p,ring[(i+1)%ring.length])*m<1));
}

export function planCastles(parts:Candidate[],points:VenuePoint[],gates:Pt[],extent:number,m:number,
  blocked:(x:number,z:number,top:number)=>boolean,monuments:Pt[]=[]) {
  const ids=new Set<string>();
  const perimeters: Pt[][]=[];
  if (!points.some(p=>p.kind==='castle')) return {ids,parts,perimeters};
  const removed=new Set<string>();
  const walls:Candidate[]=[];
  let order=parts.reduce((n,p)=>Math.max(n,p.order+1),0);
  for (const point of points) {
    if (point.kind!=='castle') continue;
    const origin:Pt=[point.x,point.y];
    if (Math.min(...origin,extent-origin[0],extent-origin[1])*m<42) continue;
    const mapped=mappedCurtain(parts.filter(p=>!ids.has(p.id) && !removed.has(p.id)),origin,extent,m,points,monuments);
    if (mapped) {
      perimeters.push(mapped.hull);
      for (const {p} of mapped.strips) {
        p.props={...p.props,castleEdge:'wall'};
        if (p.height===5) p.height=9;
        ids.add(p.id);
      }
      for (const p of mapped.towers) {
        p.props={...p.props,castleEdge:'tower'};
        if (p.height===5) p.height=12+Math.min(4,Math.sqrt(p.area)*m*.43);
        ids.add(p.id);
      }
      continue;
    }
    const nearby=parts.filter(p=>dist(origin,centre(p))*m<39 && !ids.has(p.id) && !removed.has(p.id));
    const keep=nearby.find(p=>p.height>=12 && p.height<=50 && p.area*m*m>=72 && p.area*m*m<525
      && compact(p,m) && clearance(...origin,[outline(p)])>0);
    if (!keep || venueAt(points,outline(keep))!=='castle') continue;
    const middle=centre(keep);
    const radius=(p:Candidate)=>dist(middle,centre(p))*m;
    const statues=monuments.filter(p=>dist(p,middle)*m<46);
    const pedestal=(p:Candidate)=>statues.some(q=>clearance(...q,[outline(p)])>0);
    if (pedestal(keep)) continue;
    const possible=nearby.filter(p=>p!==keep && radius(p)>=11 && radius(p)<=36
      && p.area*m*m<=125 && p.height<=keep.height && compact(p,m) && !pedestal(p)
      && !points.some(q=>q.kind!=='castle' && clearance(q.x,q.y,[outline(p)])>0)).sort((a,b)=>b.area-a.area);
    if (possible.length<5 || possible.length>20) continue;

    const towers:Candidate[]=[], twins=new Map<Candidate,Candidate>();
    for (const p of possible) {
      const bigger=towers.find(other=>twin(other,p,m));
      if (bigger) twins.set(p,bigger);
      else towers.push(p);
    }
    // The hull is the path of a taut rope, with the original corner
    // references retained. A neighbour inside it stays a separate house.
    const owner=new Map<Pt,Candidate>();
    for(const tower of towers) for(const p of outline(tower)) owner.set(p,tower);
    const hull=convexHull([...owner.keys()]);
    if (hull.length<3 || clearance(...middle,[hull])*m<10) continue;
    const supports=new Set(hull.map(pt=>owner.get(pt)!));
    if (supports.size<5 || supports.size>12) continue;
    const inset=(p:Pt):Pt=>{
      const c=centre(owner.get(p)!);
      const t=Math.min(.48,.65/(dist(p,c)*m));
      return [p[0]+(c[0]-p[0])*t,p[1]+(c[1]-p[1])*t];
    };
    const links=hull.flatMap((p,i)=>{
      const q=hull[(i+1)%hull.length];
      if (owner.get(p)===owner.get(q)) return [];
      const a=inset(p),b=inset(q);
      return [{a,b,length:dist(a,b)*m}];
    });
    if (!links.length || links.some(s=>s.length>36 || s.length<1)) continue;
    const gate=gates.find(([x,y])=>links.some(s=>segmentDistance(x,y,s.a,s.b)*m<9));
    // Without a marked entrance require a substantial ring, isolated from
    // ordinary blocks. Do not wall off a street, another house or a bridge.
    if (!gate && (supports.size<6 || nearby.length>18)) continue;
    // Test by bounds as a long building may have its centre far outside
    // the ring. Cache the outlines for the metre-by-metre wall checks.
    const xs=hull.map(p=>p[0]),ys=hull.map(p=>p[1]);
    const l=Math.min(...xs)-1.1/m,r=Math.max(...xs)+1.1/m;
    const t=Math.min(...ys)-1.1/m,b=Math.max(...ys)+1.1/m;
    const outsiders=parts.filter(p=>!supports.has(p) && !twins.has(p) && p.area*m*m>10
      && p.box[0]<r && p.box[2]>l && p.box[1]<b && p.box[3]>t).map(outline);
    const height=Math.min(11,keep.height*.41);
    const entrance=links.filter(s=>s.length>=16).sort((a,b)=>gate
      ? segmentDistance(...gate,a.a,a.b)-segmentDistance(...gate,b.a,b.b) : b.length-a.length)[0];
    if (!entrance) continue;
    const proposed:Candidate[]=[];
    let conflict=false;
    for (const link of links) {
      const {a,b,length}=link;
      const dx=(b[0]-a[0])/length,dz=(b[1]-a[1])/length;
      const at=(s:number,t:number):Pt=>[a[0]+s*dx-t*dz,a[1]+s*dz+t*dx];
      const span=(from:number,to:number)=>{
        const pts=[at(from,-1.05),at(to,-1.05),at(to,1.05),at(from,1.05)];
        for(let i=0;i<=Math.ceil(to-from);i++) for(const t of [-1,0,1]) {
          const [x,z]=at(Math.min(from+i,to),t);
          if (blocked(x,z,height) || outsiders.some(ring=>clearance(x,z,[ring])>0)
            || statues.some(p=>dist([x,z],p)*m<2.8)) { conflict=true; return; }
        }
        const ring=pts.map(([x,y])=>({x,y}));
        ring.push(ring[0]);
        const [cx,cy]=at((from+to)/2,0), xs=pts.map(p=>p[0]),ys=pts.map(p=>p[1]);
        proposed.push({id:'curtain:'+keep.id+':'+proposed.length,order:order++,height,base:0,
          props:{castleEdge:'wall'},ring,polygon:[ring],cx,cy,area:(to-from)*2.1/(m*m),
          box:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]});
      };
      if (link===entrance) {
        const projection=gate ? ((gate[0]-a[0])*dx+(gate[1]-a[1])*dz)*m*m : length/2;
        const mid=Math.min(length-7,Math.max(7,projection));
        span(0,mid-2.5);
        span(mid+2.5,length);
      } else span(0,length);
    }
    if (conflict) continue;
    perimeters.push(hull);
    for(const [inner,outer] of twins) if (supports.has(outer)) {
      removed.add(inner.id);
      outer.height=Math.max(inner.height,outer.height);
    }
    ids.add(keep.id);
    for(const tower of supports) {
      ids.add(tower.id);
      tower.props={...tower.props,castleEdge:'tower'};
      if (tower.height===5) tower.height=height+3+Math.min(4,Math.sqrt(tower.area)*m*.43);
    }
    for(const wall of proposed) ids.add(wall.id);
    walls.push(...proposed);
  }
  return {ids,perimeters,parts:walls.length ? parts.filter(p=>!removed.has(p.id)).concat(walls) : parts};
}

/** Use the actual enclosure, including its open courts. A radius around a
 * map pin would also collect houses across the street or outside a bend. */
export function castleGrounds(perimeters: Pt[][], courts: Candidate[]) {
  const outlines = perimeters.concat(courts.map(outline)).map(ring=>{
    const xs=ring.map(p=>p[0]), ys=ring.map(p=>p[1]);
    return {ring,l:Math.min(...xs),r:Math.max(...xs),t:Math.min(...ys),b:Math.max(...ys)};
  });
  return (x:number,y:number)=>outlines.some(({ring,l,r,t,b})=>
    x>l && x<r && y>t && y<b && clearance(x,y,[ring])>0);
}

/** A tall, compact, otherwise unclassified block in a confirmed court.
 * This only changes its facing. Never extend the curtain or raise the roof. */
export function innerTower(p:Candidate, courts:Candidate[], m:number, points:VenuePoint[], monuments:Pt[]) {
  const area=p.area*m*m;
  if (p.height<14 || area<25 || area>200 || p.height<1.7*Math.sqrt(area) || !compact(p,m)
    || p.props['building:levels'] || p.props.levels || p.props.windows==='yes') return false;
  const ring=outline(p);
  if (points.some(q=>q.kind!=='castle' && clearance(q.x,q.y,[ring])>0)) return false;
  // An artwork pin can stand in an occupied room. Only accept that case
  // when the block actually shares a run of the mapped inner wall.
  if (!monuments.some(q=>clearance(...q,[ring])>0)) return true;
  return courts.some(court=>court.height===p.height && p.props.colour && p.props.colour===court.props.colour
    && court.polygon.slice(1).some(hole=>{
      const joints=hole.filter(q=>ring.some(([x,y])=>q.x===x && q.y===y));
      return joints.some(q=>Math.hypot(q.x-joints[0].x,q.y-joints[0].y)*m>=2);
    }));
}
