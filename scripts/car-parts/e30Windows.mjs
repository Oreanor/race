import * as THREE from 'three';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { readAccessor } from '../glb.mjs';

const { Vector3, MathUtils: { lerp } } = THREE;
const vec = (x,y,z) => new Vector3(x,y,z);
const key = p => [p.x,p.y,p.z].map(x => x.toFixed(5)).join(',');
const steps = (n, fn) => Array.from({length:n+1}, (_,i) => fn(i/n));

// Keep the lower shell, bonnet, boot and spoiler. Three clipping planes leave
// one continuous loop to which both sills and the scuttles are welded.
function cutShell(glb, box, body, trim) {
  const mesh = glb.json.meshes[0].primitives[0];
  const node = glb.json.nodes.find(n => n.mesh === 0);
  const unit = (box.max.x - box.min.x) / 1000;
  const scale = new Vector3().fromArray(node.scale);
  const offset = new Vector3().fromArray(node.translation);
  // The wheel mounts can shift the full car's bounds sideways. Align the
  // cabin, seals and glass to the painted shell's own plane of symmetry.
  const { min, max } = glb.json.accessors[mesh.attributes.POSITION];
  const origin = vec(box.min.x, box.min.y, (min[2]+max[2])/2 * scale.z + offset.z);
  const model = p => p.clone().multiplyScalar(unit).add(origin);
  const local = p => model(p).sub(offset).divide(scale);
  const pos = readAccessor(glb, mesh.attributes.POSITION);
  const normal = readAccessor(glb, mesh.attributes.NORMAL);
  const idx = readAccessor(glb, mesh.indices);
  const vertices = Array.from({length:pos.length/3}, (_,i) => ({
    p:new Vector3().fromArray(pos,3*i).multiply(scale).add(offset).sub(origin).divideScalar(unit),
    n:new Vector3().fromArray(normal,3*i).normalize()
  }));
  const edges = new Map();
  const planes = [p=>p.y-191, p=>p.x-250, p=>905-p.x];

  // Mirror housings are separate islands even where they meet the doors.
  const mirrors = new Set();
  for (const {p} of vertices) if (p.y>205 && p.x>364 && p.x<415 && Math.abs(p.z)>177) mirrors.add(key(p));
  const triangles = Array.from({length:idx.length/3}, (_,i) => [0,1,2].map(j=>vertices[idx[i*3+j]]));
  let seen = -1;
  while (mirrors.size>seen) {
    seen = mirrors.size;
    for (const tri of triangles) {
      if (tri.some(v=>v.p.y<192 || v.p.x<355 || v.p.x>420)) continue;
      if (tri.some(v=>mirrors.has(key(v.p)))) for (const v of tri) mirrors.add(key(v.p));
    }
  }
  const housings = [new Set(),new Set()];
  for (let tri of triangles) {
    if (tri.every(v=>mirrors.has(key(v.p)))) {
      for (const v of tri) housings[v.p.z>0?1:0].add(v.p);
      continue;
    }
    if (planes.some(f=>tri.every(v=>f(v.p)<=0))) { body.polygon(tri); continue; }
    for (const f of planes) {
      if (!tri.length) break;
      const keep = [], cut = [];
      for (let i=0; i<tri.length; i++) {
        const a=tri[i], b=tri[(i+1)%tri.length], da=f(a.p), db=f(b.p);
        (da<0 ? keep : cut).push(a);
        if ((da<0)!==(db<0)) {
          const t=da/(da-db);
          const joint={p:a.p.clone().lerp(b.p,t), n:a.n.clone().lerp(b.n,t).normalize()};
          keep.push(joint); cut.push(joint);
        }
      }
      body.polygon(keep);
      tri = cut;
    }
    for (let i=0; i<tri.length; i++) {
      const a=tri[i].p, b=tri[(i+1)%tri.length].p;
      if (!planes.some(f=>Math.abs(f(a))+Math.abs(f(b))<1e-5)) continue;
      const k=[key(a),key(b)].sort().join('/');
      if (key(a)!==key(b) && !edges.delete(k)) edges.set(k,[a,b]);
    }
  }
  // Close the torn faces on each original mirror housing.
  for (const points of housings) {
    if (points.size<4) throw Error("Missing E30 mirror housing");
    const hull = new ConvexGeometry([...points].map(p=>vec(p.x+6,p.y,p.z)));
    const {position, normal} = hull.attributes;
    for (let i=0; i<position.count; i+=3) {
      trim.polygon([i,i+1,i+2].map(j=>({
        p:new Vector3().fromBufferAttribute(position,j),
        n:new Vector3().fromBufferAttribute(normal,j)
      })));
    }
  }
  // Ease the bonnet into the base of the screen without changing the wings.
  for (const p of new Set([...body.points, ...[...edges.values()].flat()])) {
    if (p.x<=250.001) p.y -= 5.3 * THREE.MathUtils.smoothstep(p.x,134,250) * THREE.MathUtils.smoothstep(p.y,191,200);
  }
  return {local, model, edges:[...edges.values()]};
}

// Work in thousandths of car length, in the coordinates used by the paint shader.
class Surface {
  points = [];
  normals = [];
  faces = [];
  corners = new Map();

  vertex({p,n}) {
    const id = key(p)+'/'+key(n);
    if (!this.corners.has(id)) {
      this.corners.set(id,this.points.length);
      this.points.push(p);
      this.normals.push(n);
    }
    return this.corners.get(id);
  }

  polygon(vertices) {
    const ids = vertices.map(v=>this.vertex(v));
    for (let i=2;i<ids.length;i++) {
      if (new Set([ids[0],ids[i-1],ids[i]]).size===3) this.faces.push(ids[0],ids[i-1],ids[i]);
    }
  }

  // Join two ordered polylines. Original scan seams have uneven vertex spacing.
  strip(a,b,normal) {
    const params = row => {
      const t=[0];
      for(let i=1;i<row.length;i++) t.push(t[i-1]+row[i].p.distanceTo(row[i-1].p));
      return t.map(v=>v/t.at(-1));
    };
    const u=params(a), v=params(b);
    let i=0, j=0;
    while(i+1<a.length || j+1<b.length) {
      const l=a[i], r=b[j];
      const next = (u[i+1]??Infinity)<(v[j+1]??Infinity) ? a[++i] : b[++j];
      const cross = r.p.clone().sub(l.p).cross(next.p.clone().sub(l.p));
      if (cross.lengthSq()<1e-12) continue;
      this.polygon(cross.dot(normal??l.n)>0 ? [l,r,next] : [r,l,next]);
    }
  }

  geometry(convert, tint) {
    const geo = new THREE.BufferGeometry();
    geo.setIndex(this.faces);
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.points.flatMap(p=>convert(p).toArray()),3));
    geo.setAttribute('normal',new THREE.Float32BufferAttribute(this.normals.flatMap(n=>n.toArray()),3));
    if (tint!=null) geo.setAttribute('color',new THREE.Float32BufferAttribute(new Float32Array(this.points.length*3).fill(tint),3));
    return geo;
  }
}

// The sheet metal, thin rubber return and recessed pane share every boundary
// vertex. Round only the corners; the long edges follow the same ruled surface.
function windowBay(body,trim,glass,surface,range,opening,span,radius,cols=16,sign=1,stations=steps(20,t=>lerp(range[0],range[1],t))) {
  const [low,high] = range;
  const [sill,head,left,right,crown=0] = opening;
  const at = (u,y,depth=0)=>{
    const p = surface(u,y);
    const n = surface(u+.0001,y).sub(surface(u-.0001,y))
      .cross(surface(u,y+.01).sub(surface(u,y-.01))).normalize().multiplyScalar(sign);
    p.addScaledVector(n,depth);
    p.y=y;
    return {p,n};
  };
  const arc = steps(6,t=>t*Math.PI/2);
  const corners = (r,lo,hi)=>[
    ...arc.map(a=>[lo+r*(1-Math.cos(a)),r*(1-Math.sin(a))]),
    ...steps(8,t=>[lerp(lo+r,hi-r,t),0]).slice(1,-1),
    ...arc.map(a=>[hi-r*(1-Math.sin(a)),r*(1-Math.cos(a))])
  ];
  function pane(inset, depth) {
    return corners(radius-inset,sill+inset,head-inset).map(([y,fillet])=>{
      const dx = (inset+fillet)/span(y);
      const x0 = left(y)===0 ? inset/span(y) : left(y)+dx;
      const x1 = right(y)===1 ? 1-inset/span(y) : right(y)-dx;
      // Follow the screen surface with both edges of the seal. The arc
      // stops at the corner fillets and fades out well above the sill.
      const rise = crown * THREE.MathUtils.smoothstep(y, head-40, head-radius);
      return steps(cols,t=>at(lerp(x0,x1,t),y+rise*4*t*(1-t),depth));
    });
  }
  const outer = pane(0,0), inner = pane(1.55,-.85);
  for (let i=1;i<inner.length;i++) glass.strip(inner[i-1],inner[i]);
  const perimeter = rows=>[rows[0],rows.map(r=>r.at(-1)),rows.at(-1),rows.map(r=>r[0])];
  // Use matching stations on adjacent pillars, independent of corner radius.
  const sides = [steps(cols,t=>at(t,low)),stations.map(y=>at(1,y)),
    steps(cols,t=>at(t,high)),stations.map(y=>at(0,y))];
  const lip = perimeter(outer), seat = perimeter(inner);
  for(let i=0;i<4;i++) {
    // At the B-pillar there is no painted strip between the seals.
    if ((i===1 && right(sill)===1) || (i===3 && left(sill)===0)) sides[i]=lip[i];
    else body.strip(sides[i],lip[i]);
    trim.strip(lip[i],seat[i]);
  }
  return sides;
}

// The screen and the door glass meet either side of one narrow painted
// A-pillar. The front roof rail is straight, with a crown behind it.
export function e30Windows(glb, box) {
  const metal = new Surface(), rubber = new Surface(), glass = new Surface();
  const {local, model, edges} = cutShell(glb, box, metal, rubber);
  const base=194, roof=299, rearBase=213, sill=197.5, head=287.5;
  const half = y => 165.5 - .375*(y-base);
  // Longitudinal stations at the A, B and C pillars.
  const a = y => 355 + 1.04*(y-base);
  const b = y => 584 + .06*(y-198);
  const c = y => 860 - 1.23*(y-base);
  const screen = (u,y) => {
    const z=2*u-1;
    return vec(a(y)-(48-.365*(y-base))*(1-z*z), y, z*half(y));
  };
  const rear = (u,y) => {
    const z=2*u-1;
    return vec(c(y)+(54-.36*(y-rearBase))*(1-z*z), y, z*half(y));
  };
  const heights = steps(4,t=>lerp(base,rearBase,t)).slice(0,-1).concat(steps(16,t=>lerp(rearBase,roof,t)));
  const frontRim=windowBay(metal,rubber,glass,screen,[base,roof],
    [sill,head,y=>4.1/half(y),y=>1-4.1/half(y),2.6],y=>2*half(y),10,32,1,heights);
  const backRim=windowBay(metal,rubber,glass,rear,[rearBase,roof],
    [rearBase+5,head,y=>7/half(y),y=>1-7/half(y)],y=>2*half(y),9,32,-1,heights.slice(4));

  const up = vec(0,1,0);
  const roofStations = [...steps(18,t=>lerp(a(roof),b(roof),t)), ...steps(16,t=>lerp(b(roof)+25,c(roof),t))];
  const cap=roofStations.map(x=>steps(32,u=>{
    const t=(x-a(roof))/(c(roof)-a(roof));
    const z=2*u-1;
    const p=screen(u,roof).lerp(rear(u,roof),t);
    const rise = 1-Math.pow(2*t-1,4);
    p.y += 8.5*(1-z**4)*rise;
    return {p,n:vec(.20*(2*t-1)**3*(1-z**4),1,.28*z**3*rise).normalize()};
  }));
  for (let j=1; j<cap.length; j++) metal.strip(cap[j-1],cap[j],up);

  const seam = [...new Map(edges.flat().map(p=>[key(p),p])).values()];
  const bonnet = seam.filter(p=>Math.abs(p.x-250)<1e-4).sort((a,b)=>a.z-b.z);
  const boot = seam.filter(p=>Math.abs(p.x-905)<1e-4).sort((a,b)=>a.z-b.z);
  const top = p=>({p,n:up});
  metal.strip(bonnet.map(top),frontRim[0].map(v=>top(v.p)),up);
  metal.strip(boot.filter(p=>p.y>=210).map(top),backRim[0].map(v=>top(v.p)),up);

  for (const sign of [-1,1]) {
    const side = vec(0,.375,sign).normalize();
    const line = (x,y)=>vec(x,y,sign*half(y));
    const between = (from,to)=>(u,y)=>line(lerp(from(y),to(y),u),y);
    const end = y=>b(y)+25;
    const doorWidth = y=>b(y)-a(y);
    const rearWidth = y=>c(y)-end(y);
    const door=windowBay(metal,rubber,glass,between(a,b),[base,roof],
      [sill,head,y=>10.5/doorWidth(y),()=>1],doorWidth,7,18,sign,heights);
    const quarter=windowBay(metal,rubber,glass,between(end,c),[base,roof],
      [sill,head,()=>0,y=>1-(60+.15*(y-base))/rearWidth(y)],rearWidth,8,16,sign,heights);
    const post=y=>[b(y),end(y)].map(x=>({p:line(x,y),n:side}));
    metal.strip(post(base),post(sill),side);
    rubber.strip(door[1],quarter[3],side);
    metal.strip(post(head),post(roof),side);
    const edge = seam.filter(p=>Math.abs(p.y-191)<.0001 && p.z*sign>0).sort((a,b)=>a.x-b.x);
    const rail = door[0].concat(quarter[0]);
    const shoulder = vec(0,.69,sign).normalize();
    metal.strip(edge.map(p=>({p,n:shoulder})),rail.map(({p})=>({p,n:shoulder})),shoulder);
    // Join the lower C-pillar to the outer edge of the boot.
    const tailEdge = boot.filter(p=>sign*p.z>150).sort((a,b)=>a.y-b.y);
    const deck = tailEdge.findIndex(p=>p.y>=210);
    if (deck<0) throw Error('E30 boot does not meet the C-pillar');
    tailEdge.length = deck+1;
    metal.strip(tailEdge.map(p=>({p,n:side})),quarter[1].slice(0,5),side);
  }
  return {body:metal.geometry(local),glass:glass.geometry(model),seal:rubber.geometry(model,.013)};
}
