import { CLASSIC, FUTURE, clearance, type Venue } from './venueSites.ts';
import { isPublicUse } from './publicSites.ts';
import { publicColours, publicWall } from './publicModels.ts';

type Pt = [number,number];
type Vec = [number,number,number];
type Draw = (points: Vec[], normal: Vec, colour: Vec, material?: number) => void;
const stone: Vec = [177,158,132], chalk: Vec = [247,235,204], trim: Vec = [217,196,160];
const slate: Vec = [59,78,92], shade: Vec = [41,54,63], oak: Vec = [111,62,40], gold: Vec = [226,165,68];
const glass: Vec = [78,139,160], dark: Vec = [30,47,80], aqua: Vec = [89,224,225], coral: Vec = [194,65,41];
const copper: Vec = [155,97,74];
export const PALACE_ROOF_MATERIAL = 8; // metal panels in the building atlas
const frontNormal: Vec = [0,0,1];

export function venueColours(kind: Venue,seed: number): [Vec,Vec] {
  if (isPublicUse(kind)) return publicColours[kind];
  switch (kind) {
    case 'castle': return [stone,[135,122,103]];
    case 'palace': {
      // Pale sky blue is an occasional accent among warm limestone and ochre.
      const wall: Vec = (seed & 7) === 7 ? [172,203,227] : seed & 1 ? [224,183,135] : [231,202,163];
      return [wall,copper];
    }
    case 'museum': return [[218,200,170],[104,133,132]];
    case 'theatre': return [[193,113,91],slate];
    case 'mall': return [[231,223,203],[138,156,163]];
  }
}

/** The two courses at the parapet and the darker stone along the foot. */
export function castleBands(top:number,foot:number,draw:(low:number,high:number,depth:number,colour:Vec)=>void) {
  draw(top-.28,top,.05,stone);
  draw(top-.4,top-.28,.04,[121,105,87]);
  if (top-foot>5) draw(foot-.35,foot+.48,.028,[147,129,106]);
}

/** In wall coordinates +X runs to the viewer's right, +Z is outwards.
 * The backing wall, foundations and door positions are shared by all skins. */
export function venueWall(kind: Venue, width: number, top: number, high: number, front: boolean,
  face: {wall: Vec; roof: Vec; windows: boolean; fireLevels?:number}, draw: Draw, clear: (a:number,b:number,door:boolean)=>boolean,
  floorAt: (a:number,b:number)=>number|null, mask: (bits:number)=>void) {
  if (width<.45 || top-high<1) return;
  if (isPublicUse(kind)) return publicWall(kind,width,top,high,front,draw,clear,floorAt,mask,face.fireLevels);
  const panel = (a:number,b:number,l:number,h:number,z:number,c:Vec) => {
    if (b>a && h>l) draw([[a,l,z],[b,l,z],[b,h,z],[a,h,z]],frontNormal,c);
  };
  // A projection is closed on the ends and the underside, even at eye level.
  const block = (a:number,b:number,l:number,h:number,z:number,c:Vec) => {
    panel(a,b,l,h,z,c);
    for (const s of [-1,1]) {
      const x=s>0?b:a, y=s>0?h:l;
      draw([[x,l,0],[x,l,z],[x,h,z],[x,h,0]],[s,0,0],c);
      draw([[a,y,0],[b,y,0],[b,y,z],[a,y,z]],[0,s,0],c);
    }
  };
  const band = (a:number,b:number,z:number,c:Vec) => panel(0,width,top-b,top-a,z,c);
  const mall=kind==='mall', castle=kind==='castle', theatre=kind==='theatre', museum=kind==='museum';
  const changes = theatre || museum;
  const bays=Math.min(48,Math.floor((width-1)/(mall?8:castle?3.9:3.55)));
  const step=(width-1)/Math.max(1,bays);
  let mid=width/2, half=0, floor=0;
  // Search for a complete entrance on a level stretch. A blocked bay must
  // never leave a sign, portico or canopy with no doorway beneath it.
  if (front && top-high>=3.9) {
    const side=Math.min((width-1)/2,castle?2.45:mall?10:theatre?9:7);
    if (side >= (castle?2:4)) for(let j=0;j<=Math.min(32,Math.ceil(width/2));j++) {
      const x=width/2+(j%2?-(j+1):j)*1.25;
      if (x-side<.45 || x+side>width-.45 || !clear(x-side,x+side,true)) continue;
      const y=floorAt(x-Math.min(side,2.6),x+Math.min(side,2.6));
      if (y===null) continue;
      mid=x; half=side; floor=y;
      break;
    }
  }
  const lintel=Math.min(top-.85,floor+(mall?3.3:3.6));
  if (half) {
    const d=castle?1.58:mall?2.55:1.55;
    panel(mid-d-.18,mid+d+.18,floor-.42,lintel+.18,.115,shade);
    panel(mid-d,mid+d,floor-.4,lintel,.14,mall?glass:oak);
    if (mall || theatre || museum) {
      for (const s of [-1,1]) {
        const x=mid+s*d/2;
        panel(x-d*.43,x+d*.43,floor+.37,lintel-.14,.16,glass);
        panel(mid+s*.22-.045,mid+s*.22+.045,floor+.82,floor+1.48,.19,gold);
      }
    }
    panel(mid-.055,mid+.055,floor-.38,lintel,.18,shade);
    if (castle) for (const y of [floor+.55,lintel-.6]) panel(mid-d,mid+d,y,y+.12,.19,shade);
  }
  const eachBay = (paint:(x:number,s:number)=>void) => {
    for(let i=0;i<bays;i++) {
      const x=.5+(i+.5)*step, side=Math.min(step*.44,mall?4.5:1.55);
      if ((!castle && half && Math.abs(x-mid)<half+side) || !clear(x-side,x+side,false)) continue;
      paint(x,side);
    }
  };
  if (castle) {
    castleBands(top,high,(lo,hi,z,c)=>panel(0,width,lo,hi,z,c));
    if (face.windows) eachBay(x=>{
      for(let y=top-2.95;y>high+1.7;y-=4.6) {
        if (half && Math.abs(x-mid)<half+.38 && y<lintel+1.55) continue;
        panel(x-.36,x+.36,y-.15,y+1.65,.045,trim);
        panel(x-.2,x+.2,y,y+1.5,.075,shade);
      }
    });
    if (half) {
      const y=lintel-.3, rise=Math.min(1.38,top-.58-y);
      for (const s of [-1,1]) block(mid+s*1.95-.17,mid+s*1.95+.17,floor-.4,y,.24,trim);
      for(let i=0;i<10;i++) {
        const a=i*Math.PI/10,b=a+Math.PI/10;
        const p=(angle:number,r:number):Vec=>[mid+2.12*r*Math.cos(angle),y+rise*r*Math.sin(angle),.25];
        draw([[mid,y,.25],p(a,.84),p(b,.84)],frontNormal,oak);
        draw([p(a,.84),p(b,.84),p(b,1),p(a,1)],frontNormal,trim);
      }
    }
    return;
  }
  if (mall) {
    const h=Math.min(top-1.08,high+4.3);
    band(0,.34,.08,shade);
    band(.34,.65,.065,coral);
    eachBay((x,s)=>{
      if (h-high<1.6) return;
      panel(x-s,x+s,high+.35,h,.04,shade);
      for(let i=0;i<3;i++) {
        const u=x-s+i*s*2/3;
        panel(u+.09,u+s*2/3-.09,high+.52,h-.14,.065,i===1?[96,164,177]:glass);
      }
      panel(x-s,x+s,h-.63,h-.52,.09,slate);
      if (top-h>4) panel(x-s,x+s,top-2.8,top-1.55,.06,slate);
    });
    if (!half) return;
    const a=mid-half,b=mid+half;
    const cap=Math.min(top-.08,lintel+Math.max(1.5,(top-lintel)*.82));
    panel(a,b,floor-.45,cap,.075,shade);
    for(const s of [-1,1]) {
      const x=mid+s*(half+2.85)/2, w=(half-3.1)/2;
      panel(x-w,x+w,floor+.22,lintel,.1,glass);
      panel(x-.07,x+.07,floor+.18,lintel,.12,slate);
    }
    block(a,b,lintel+.05,lintel+.32,1.14,slate);
    const size=Math.min(2.8,(cap-lintel-.38)*.65,half/2.35);
    const cy=cap-(cap-lintel-.32)/2;
    panel(a,b,lintel+.32,cap,.12,coral);
    // Four strokesets for a short sign; always upright and reading outside.
    const letters=[[[0,0],[0,1],[.38,.47],[.76,1],[.76,0]],
      [[0,0],[.35,1],[.7,0]],[[0,1],[0,0],[.64,0]],[[0,1],[0,0],[.64,0]]];
    const stroke=(x:number,y:number,u:number,v:number)=>{
      const len=Math.hypot(u-x,v-y), dx=(y-v)*.077/len, dy=(u-x)*.077/len;
      const p=(a:number,b:number,s:number):Vec=>[mid+(a+s*dx-1.94)*size,cy+(b+s*dy-.5)*size,.15];
      draw([p(x,y,-1),p(u,v,-1),p(u,v,1),p(x,y,1)],frontNormal,chalk);
    };
    letters.forEach((path,j)=>path.slice(1).forEach(([x,y],i)=>stroke(j*1.05+path[i][0],path[i][1],j*1.05+x,y)));
    stroke(1.18,.36,1.62,.36);
    return;
  }
  if (changes) mask(CLASSIC);
  band(0,.42,.09,chalk);
  band(.42,.71,.065,trim);
  eachBay(x=>{
    const rows=Math.max(1,Math.min(4,Math.floor((top-high-.6)/4)));
    const rise=(top-high-.65)/rows;
    if (rise<2.6) return;
    for(let j=0;j<rows;j++) {
      if (museum && j===0 && rows>1) continue;
      const hi=top-.65-j*rise-.48, lo=Math.max(high+.8,hi-Math.min(3.1,rise*.68));
      panel(x-.94,x+.94,lo-.16,hi+.18,.055,chalk);
      panel(x-.76,x+.76,lo,hi,.08,theatre?shade:slate);
      panel(x-.05,x+.05,lo,hi,.1,trim);
      panel(x-.77,x+.77,hi-.64,hi-.56,.1,trim);
      if (kind==='palace') panel(x-1.09,x+1.09,hi+.18,hi+.36,.1,chalk);
    }
  });
  if (half) {
    const a=mid-half,b=mid+half;
    const peak=Math.min(top-.12,floor+16), depth=Math.min(2.8,half*.32);
    const head=Math.max(lintel+.25,peak-depth-.5);
    // Keep the bases clear of both door leaves and the theatre canopy.
    // Space the columns on either side of the entrance independently.
    const pairs=half>6?3:2, inner=theatre?2.7:2.3;
    const spacing=(half-.5-inner)/(pairs-1);
    // Let the actual facade show between the columns. The tympanum
    // continues the same plaster, including the building's colour variation.
    for (const s of [-1,1]) for(let j=0;j<pairs;j++) {
      const x=mid+s*(inner+j*spacing);
      block(x-.38,x+.38,floor-.4,floor+.5,.8,trim);
      block(x-.26,x+.26,floor+.5,head-.36,.68,chalk);
      block(x-.4,x+.4,head-.36,head,.83,chalk);
    }
    block(a,b,head,head+.32,1.02,chalk);
    if (peak>head+.4) {
      const base=head+.32;
      draw([[a,base,.9],[b,base,.9],[mid,peak,.9]],frontNormal,chalk);
      if (peak>base+.41)
        draw([[a+.88,base+.18,.93],[b-.88,base+.18,.93],[mid,peak-.23,.93]],frontNormal,face.wall);
      const slope=Math.hypot(half,peak-base);
      for(const x of [a,b]) draw([[x,base,0],[x,base,.9],[mid,peak,.9],[mid,peak,0]],
        [Math.sign(x-mid)*(peak-base)/slope,half/slope,0],face.roof,kind==='palace' ? PALACE_ROOF_MATERIAL : 0);
    }
    if (theatre) block(mid-2.3,mid+2.3,lintel,lintel+.22,1.1,coral);
  }
  if (!changes) return;
  mask(FUTURE);
  if (top>high+.5) panel(0,width,high-.45,top,.035,dark);
  band(0,.23,.09,aqua);
  eachBay((x,s)=>{
    const lo=high+.55, hi=top-.62;
    if (hi-lo<1.2) return;
    const skew=Math.min(.57,s*.4);
    draw([[x-s,lo,.06],[x+s-skew,lo,.06],[x+s,hi,.06],[x-s+skew,hi,.06]],frontNormal,
      theatre?[112,86,160]:glass);
    draw([[x-s,lo,.08],[x-s+.1,lo,.08],[x-s+skew+.1,hi,.08],[x-s+skew,hi,.08]],frontNormal,aqua);
  });
  if (half) {
    for(const s of [-1,1]) {
      const x=mid+s*(half-.48);
      block(x-.45,x+.45,floor-.38,top-.3,.64,slate);
      panel(x-.12,x+.12,floor+.25,top-.36,.68,aqua);
    }
    for(let i=0;i<3;i++) {
      const w=half*(1-i*.135), y=lintel+i*Math.min(.6,(top-lintel-.35)/3);
      block(mid-w,mid+w,y,y+.22,1.15-i*.23,i===1?glass:aqua);
    }
  }
  mask(31);
}

export const MERLON_HEIGHT = 1.2;

/** Anchor a merlon on every sharp corner before dividing up the intervening
 * runs. A smooth arc is one run even if it has dozens of short edges. */
export function battlements(rings: Pt[][], path: Pt[], scale: number, base: number,
  draw: (points: Vec[], normal: Vec, centre: Pt) => void) {
  if (path.length<2) return;
  const closed=path.length>2;
  const edges: {a:Pt; start:number; end:number; u:number; v:number}[]=[];
  let length=0;
  for(let i=0;i<(closed?path.length:1);i++) {
    const a=path[i], b=path[(i+1)%path.length];
    const len=Math.hypot(b[0]-a[0],b[1]-a[1])*scale;
    if (!len) continue;
    edges.push({a,start:length,end:length+len,u:(b[0]-a[0])/len,v:(b[1]-a[1])/len});
    length+=len;
  }
  if (length<1.6) return;
  const corners=closed ? edges.filter(({u,v},i)=>{
    const prev=edges[(i+edges.length-1)%edges.length];
    return (prev.u*u+prev.v*v)*scale*scale<.55;
  }).map(e=>e.start) : [.72,length-.72];
  const top=base+MERLON_HEIGHT, pitch=Math.max(2.1,length/512);
  const placed: Pt[]=[];
  const place=(s:number,corner:boolean)=>{
    const {a,start,u,v}=edges.find(e=>e.end>s)!;
    const x=a[0]+u*(s-start), z=a[1]+v*(s-start);
    if (placed.some(p=>(x-p[0])**2+(z-p[1])**2<(1.4/scale)**2)) return;
    const room=clearance(x,z,rings)*scale;
    if (room<.23) return;
    const block=(depth:number)=>[[-.6,-depth],[.6,-depth],[.6,depth],[-.6,depth]]
      .map(([along,across]): Vec=>[x+u*along-v*across,top,z+v*along+u*across]);
    // On a thin curtain the circumscribed circle can overhang the wall
    // even when the entire rectangular block has solid support.
    const fits=(cap:Vec[])=>cap.every(([px,,pz])=>clearance(px,pz,rings)>0);
    let cap=block(corner ? .6 : .34);
    if (corner && !fits(cap)) cap=block(.34);
    if (room<Math.hypot(.6,.34) && !fits(cap)) {
      cap=block(.22);
      if (!fits(cap)) return;
    }
    const centre:Pt=[x,z];
    placed.push(centre);
    for (let k=0;k<4;k++) {
      const p=cap[k],q=cap[(k+1)%4], side=Math.hypot(q[0]-p[0],q[2]-p[2]);
      draw([[p[0],base,p[2]],[q[0],base,q[2]],q,p],[(q[2]-p[2])/side,0,(p[0]-q[0])/side],centre);
    }
    draw(cap,[0,1,0],centre);
  };
  if (!corners.length) {
    const count=Math.max(1,Math.round(length/pitch));
    for(let i=0;i<count;i++) place((i+.5)*length/count,false);
    return;
  }
  for(const s of corners) place(s,closed);
  for(let i=0;i<(closed?corners.length:1);i++) {
    const from=corners[i],run=(corners[i+1]??corners[0]+length)-from;
    const count=Math.max(1,Math.round(run/pitch));
    for(let j=1;j<count;j++) place((from+j*run/count)%length,false);
  }
}

/** Place rooftop details in true metres on uninterrupted masonry. The
 * enclosing circle of each addition must clear every courtyard and wall. */
export function venueRoof(kind: Exclude<Venue,'castle'>, rings: Pt[][], scale: number, base: number,
  blocked: ((h:number)=>boolean)|undefined, draw: Draw) {
  if (isPublicUse(kind) && kind!=='terminal' && kind!=='station') return;
  const outer=rings[0];
  const at=([x,z]:Pt,h:number):Vec=>[x,h,z];
  const offset=([x,z]:Pt,u:number,v:number):Pt=>[x+u/scale,z+v/scale];
  const room=(p:Pt)=>clearance(p[0],p[1],rings)*scale;
  const edges=outer.map((a,i)=>{
    const b=outer[(i+1)%outer.length], dx=b[0]-a[0], dz=b[1]-a[1], len=Math.hypot(dx,dz);
    return {a,ux:dx/len,uz:dz/len,length:len*scale};
  }).filter(e=>e.length>.01);
  if (!edges.length) return;
  // A glazed roof lantern over a shopping gallery, stage or exhibition hall.
  if (kind==='palace') return;
  const xs=outer.map(p=>p[0]),zs=outer.map(p=>p[1]);
  const l=Math.min(...xs),t=Math.min(...zs),w=Math.max(...xs)-l,h=Math.max(...zs)-t;
  let c:Pt=[0,0],best=0;
  for(let i=1;i<8;i++) for(let j=1;j<8;j++) {
    const p:Pt=[l+w*i/8,t+h*j/8],r=room(p);
    if (r>best) { c=p; best=r; }
  }
  if (best<7) return;
  const {ux,uz}=edges.reduce((a,b)=>a.length>b.length?a:b);
  const run=Math.min(45,best*.86), side=Math.min(8,best*.39), peak=base+side*.4;
  if (blocked?.(peak)) return;
  const pos=(u:number,v:number)=>offset(c,ux*u-uz*v,uz*u+ux*v);
  const a=pos(-run,0),b=pos(run,0);
  const count=Math.ceil(run/2.4);
  for (const s of [-1,1]) {
    const x=-uz*s,z=ux*s;
    for (let i=0;i<count;i++) {
      const u=run*(i*2/count-1), v=u+2*run/count;
      const pane=(u:number,v:number,col:Vec)=>draw([at(pos(u,side*s),base),at(pos(v,side*s),base),
        at(pos(v,0),peak),at(pos(u,0),peak)],[x*.371,.928,z*.371],col);
      pane(u,v-.18,glass);
      pane(v-.18,v,slate);
    }
    draw([at(pos(run*s,side),base),at(pos(run*s,-side),base),at(pos(run*s,0),peak)],[ux*s,0,uz*s],shade);
  }
  return {a,b,peak,half:side};
}
