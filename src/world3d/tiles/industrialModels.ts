import type { ShaftFrame } from './industrialSites.ts';
import type { StandFootprint } from './stadium.ts';

type Pt = [number, number];
type Vec = [number, number, number];
type Draw = (points: Vec[], normal: Vec, colour: Vec) => void;
type Solid = (volume: StandFootprint) => void;
const steel: Vec = [53,71,77], glass: Vec = [100,153,167], zinc: Vec = [143,159,157];
const ivory: Vec = [230,218,191], ochre: Vec = [220,151,53], oxide: Vec = [151,62,40];

export function hallColour(seed: number): Vec {
  switch (seed & 3) {
    case 0: return [178,100,72];
    case 1: return [196,140,96];
    case 2: return [147,163,158];
    default: return [219,203,177];
  }
}

/** Detail on a surviving stretch of wall. Distances along the wall are
 * true metres. The caller has already trimmed shared and covered faces. */
export function hallPanels(width: number, top: number, high: number, front: boolean,
  panel: (from: number, to: number, bottom: number, top: number, offset: number, colour: Vec) => void,
  clear: (from: number, to: number, approach: boolean) => boolean,
  gateAt: (from: number, to: number) => number | null) {
  if (width < 1 || top-high < 1) return;
  panel(0,width,top-.36,top,.045,steel);
  panel(0,width,top-.5,top-.36,.045,ivory);
  const bays = Math.min(42,Math.floor((width-.8)/5.5));
  if (!bays || top-high < 3.2) return;
  const step = (width-.8)/bays;
  const lintel = top-.88;
  const sill = Math.max(high+1.18,lintel-4.8);
  let gate = -1;
  if (front) {
    // Work out from the middle until there is level ground and space
    // for a truck. A lower neighbour may mask only some of the windows.
    for (let j=0; j<bays; j++) {
      const i = Math.floor(bays/2) + (j%2 ? -(j+1)/2 : j/2);
      const u = .4+(i+.5)*step;
      if (!clear(u-2.45,u+2.45,true)) continue;
      const floor = gateAt(u-2.35,u+2.35);
      if (floor === null) continue;
      gate = i;
      const head = Math.min(lintel,floor+4.4);
      panel(u-2.37,u+2.37,floor-.45,head,.066,steel);
      panel(u-2.14,u+2.14,floor-.45,head-.22,.094,[75,113,117]);
      panel(u-2.36,u+2.36,head-.22,head,.12,ochre);
      for (let y=floor+.66; y<head-.4; y+=.63) panel(u-2.14,u+2.14,y,y+.07,.122,steel);
      if (head+1.5 < lintel) panel(u-2.2,u+2.2,head+.54,lintel,.06,glass);
      break;
    }
  }
  for (let i=0; i<bays; i++) {
    if (i === gate) continue;
    const u = .4+(i+.5)*step, side = Math.min(3.2,step*.422);
    if (!clear(u-side,u+side,false)) continue;
    panel(u-side,u+side,sill,lintel,.04,steel);
    panel(u-side+.14,u+side-.14,sill+.16,lintel-.14,.065,glass);
    const mid = (sill+lintel)/2;
    panel(u-side,u+side,mid-.056,mid+.056,.09,steel);
    panel(u-.07,u+.07,sill,lintel,.092,steel);
    panel(u-side,u+side,sill-.14,sill,.08,ivory);
  }
}

/** Parallel sawtooth roofs with upright glazed faces. A pitch has exactly
 * one high edge, so the existing sloped collision profile describes it. */
export function shedRoof(ring: Pt[], scale: number, base: number, crest: number,
  colour: Vec, blocked: ((top: number) => boolean) | undefined, draw: Draw, solid: Solid) {
  if (ring.length !== 4) return;
  const lengths = ring.map(([x,z],i) => Math.hypot(x-ring[(i+1)%4][0],z-ring[(i+1)%4][1])*scale);
  const first = lengths.indexOf(Math.max(...lengths));
  const [a,b,c,d] = [0,1,2,3].map(i => ring[(first+i)%4]);
  const length = lengths[first], width = lengths[(first+1)%4];
  const ux = (b[0]-a[0])*scale/length, uz = (b[1]-a[1])*scale/length;
  const vx = (d[0]-a[0])*scale/width, vz = (d[1]-a[1])*scale/width;
  if (width < 12 || Math.abs(ux*vx+uz*vz) > .04 ||
    Math.hypot(c[0]-b[0]-d[0]+a[0],c[1]-b[1]-d[1]+a[1])*scale > .65) return;
  const spans = Math.max(1,Math.min(9,Math.round(width/13)));
  const run = width/spans, rise = Math.min(3.2,run*.195), top = base+rise;
  if (blocked?.(top)) return;
  const mix = (p: Pt,q: Pt,t: number): Pt => [p[0]+t*(q[0]-p[0]),p[1]+t*(q[1]-p[1])];
  const at = (p: Pt,y: number): Vec => [p[0],y,p[1]];
  const hyp = Math.hypot(rise,run);
  for (let j=0; j<spans; j++) {
    const l = mix(a,d,j/spans), r = mix(b,c,j/spans);
    const p = mix(a,d,(j+1)/spans), q = mix(b,c,(j+1)/spans);
    draw([at(l,base),at(r,base),at(q,top),at(p,top)],[-vx*rise/hyp,run/hyp,-vz*rise/hyp],zinc);
    draw([at(l,base),at(p,base),at(p,top)],[-ux,0,-uz],colour);
    draw([at(r,base),at(q,base),at(q,top)],[ux,0,uz],colour);
    const band = (lo: number,hi: number,rgb: Vec) =>
      draw([at(p,lo),at(q,lo),at(q,hi),at(p,hi)],[vx,0,vz],rgb);
    band(base,base+.24,steel);
    band(base+.24,top-.18,glass);
    band(top-.18,top,ivory);
    solid({ring:[l,r,q,p],base,eaves:base,peak:top,ridge:[p,q],half:run,crest});
  }
}

/** Steel winding tower above the existing shaft house. All dimensions in
 * the local frame are metres, including the wheels and their cross-axle. */
export function headframe(frame: ShaftFrame, k: number, scale: number, crest: number,
  draw: Draw, solid: Solid) {
  const { x,z,ux,uz,half:w,roof,top } = frame;
  const world = (u: number,v: number): Pt => [x*k+(ux*u-uz*v)/scale,z*k+(uz*u+ux*v)/scale];
  const face = (points: Vec[],normal: Vec,colour: Vec) => {
    const [a,b,c] = normal;
    draw(points.map(([u,y,v]): Vec => {
      const [px,pz] = world(u,v);
      return [px,y,pz];
    }),[a*ux-c*uz,b,a*uz+c*ux],colour);
  };
  // A beam in a longitudinal or transverse truss. Its wide faces and
  // edges share the same two endpoints, even on the sloping legs.
  function beam(x0: number,y0: number,x1: number,y1: number,z: number,thickness: number,depth: number,colour: Vec,swap = false) {
    const len = Math.hypot(x1-x0,y1-y0);
    const nx = (y0-y1)/len, ny = (x1-x0)/len;
    const turn = (x: number,y: number,z: number): Vec => swap ? [z,y,x] : [x,y,z];
    const p = (end: boolean,i: number,j: number) => turn((end?x1:x0)+nx*i*thickness/2,
      (end?y1:y0)+ny*i*thickness/2,z+j*depth/2);
    for (const s of [-1,1]) {
      face([p(false,-1,s),p(true,-1,s),p(true,1,s),p(false,1,s)],turn(0,0,s),colour);
      face([p(false,s,-1),p(true,s,-1),p(true,s,1),p(false,s,1)],turn(nx*s,ny*s,0),colour);
      const end = s>0;
      face([p(end,-1,-1),p(end,1,-1),p(end,1,1),p(end,-1,1)],turn(ny*s,-nx*s,0),colour);
    }
  }
  const radius = Math.min(3.1,w*.78,(top-roof)*.17);
  const rim = .115, hub = top-(radius+rim*Math.cos(Math.PI/16)), deck = hub-radius-.34;
  const side = w*.74, foot = w*1.35, cap = w*.48;
  const tiers = Math.max(2,Math.min(7,Math.round((deck-roof)/5)));
  const girder = Math.min(.61,w*.14);
  const box = (u: number,v: number,base: number,peak: number) => {
    const center = world(0,0);
    solid({ring:[world(-u,-v),world(u,-v),world(u,v),world(-u,v)],base,eaves:peak,peak,
      ridge:[center,center],half:u,crest});
  };
  for (const s of [-1,1]) {
    for (const t of [-1,1]) beam(foot*t,roof,cap*t,deck,side*s,girder,girder,oxide);
    for (let i=0; i<tiers; i++) {
      const a = foot+(cap-foot)*i/tiers, b = foot+(cap-foot)*(i+1)/tiers;
      const y = roof+(deck-roof)*i/tiers, h = roof+(deck-roof)*(i+1)/tiers;
      beam(-a,y,b,h,side*s,girder*.42,girder*.62,steel);
      beam(a,y,-b,h,side*s,girder*.42,girder*.62,steel);
      beam(-b,h,b,h,side*s,girder*.65,girder*.75,oxide);
      beam(-side,h,side,h,b*s,girder*.48,girder*.58,steel,true);
    }
  }
  beam(-w,deck,w,deck,0,.52,2*side+.74,steel);
  box(foot,side+girder/2,roof,deck+.26);
  for (const s of [-1,1]) {
    beam(-cap,deck,0,hub,side*s,girder,girder,oxide);
    beam(cap,deck,0,hub,side*s,girder,girder,oxide);
    const wheel = s*(side*.62);
    for (let i=0; i<16; i++) {
      const a = i*Math.PI/8, b = a+Math.PI/8;
      const u = radius*Math.cos(a), v = hub+radius*Math.sin(a);
      beam(u,v,radius*Math.cos(b),hub+radius*Math.sin(b),wheel,2*rim,.32,steel);
      if (!(i%2)) beam(0,hub,u,v,wheel,.115,.14,ochre);
    }
  }
  beam(-side-girder,hub,side+girder,hub,0,.49,.5,oxide,true);
  box(radius+rim,side+girder/2,deck+.26,top);
}
