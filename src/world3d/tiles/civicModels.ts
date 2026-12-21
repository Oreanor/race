import type { CivicSite } from './civicSites.ts';
import { CLASSIC, FUTURE } from './venueSites.ts';

type Triple = [number, number, number];
type Paint = Triple | ((side: number) => Triple);
const ivory: Triple = [244,232,206], red: Triple = [193,55,43], iron: Triple = [44,57,65];
const stone: Triple = [167,157,138], brass: Triple = [235,171,67], blue: Triple = [46,104,121];
const glass: Triple = [77,136,157], light: Triple = [255,227,144], silver: Triple = [197,204,199];

/** Revolve the profile in true metres. Each section closes a collision volume
 * at the same level as the visible gallery, tank, lantern or aerial. */
export function civicModel(site: CivicSite, front: number,
  face: (p: Triple[], n: Triple, rgb: Triple) => void,
  solid: (base: number, radius: number, eaves: number, peak: number, sides: number) => void,
  skirt: number, setSkin?: (mask: number) => void) {
  const { kind, radius, height: h, aspect } = site;
  // Budget the widest ledge first. Small towers have fewer facets so a
  // doorway still fits. The hall gets another pair of bays per ~8 m.
  const r = kind === 'water' ? radius/1.36 : kind === 'circus' ? radius/1.03 : radius;
  const n = kind === 'circus' ? Math.min(72,Math.max(16,2*Math.round(Math.PI*r*(1+aspect)/8)))
    : kind === 'television' ? 20 : kind === 'stack' ? (r > 4 ? 12 : 10)
    : Math.max(6,Math.min(20,2*Math.floor(Math.PI*r/1.15)));
  const step = Math.PI*2/n;
  const at = (i: number, radius: number, y: number): Triple => {
    const a = front + (i-.5)*step;
    return [Math.cos(a)*radius, y, Math.sin(a)*radius];
  };
  // Successive rings, including horizontal ledges and caps.
  let y = -skirt, previous = r, base = 0;
  function to(top: number, size: number, paint: Paint) {
    const dy = top-y, dr = previous-size;
    const length = Math.hypot(dy,dr);
    if (!length) return;
    for (let i=0; i<n; i++) {
      const a = front+i*step;
      const p = [at(i,previous,y),at(i+1,previous,y),at(i+1,size,top)];
      if (size) p.push(at(i,size,top));
      face(p, [Math.cos(a)*dy/length,dr/length,Math.sin(a)*dy/length], typeof paint === 'function' ? paint(i) : paint);
    }
    y = top;
    previous = size;
  }
  function finish(size: number, eaves = y) {
    solid(base, size, eaves, y, n);
    base = y;
  }
  // Inset the panels from both ends of a facet, following its taper.
  function panel(side: number, low: number, high: number, r0: number, r1: number, width: number, paint: Triple, lift = .035) {
    const a = front+side*step, x = Math.cos(a), z = Math.sin(a);
    const pt = (radius: number, y: number, sign: number): Triple => {
      const d = radius*Math.cos(step/2)+lift, u = radius*Math.sin(step/2)*width*sign;
      return [x*d-z*u,y,z*d+x*u];
    };
    face([pt(r0,low,-1),pt(r0,low,1),pt(r1,high,1),pt(r1,high,-1)], [x,0,z], paint);
  }
  function door(size: number, height: number) {
    const width = Math.min(.98,.74/(size*Math.sin(step/2)));
    panel(0,-.3,height+.16,size,size,width,iron);
    panel(0,-.3,height,size,size,width*.84,blue,.06);
    panel(0,height*.6,height-.14,size,size,width*.66,light,.08);
  }
  if (kind === 'stack') {
    // Brick stacks have a corbelled cap, taller concrete chimneys carry
    // warning bands and a maintenance gallery. Both have a recessed flue.
    const tall = h >= 65;
    const shaft: Triple = tall ? [203,199,186] : [160,78,53];
    const foot = Math.min(5,h*.14);
    to(foot,r,stone);
    to(foot+.32,r*.91,iron);
    const waist = h*(tall ? .55 : .83);
    to(waist,r*.69,shaft);
    if (tall) {
      to(waist,r*.95,iron);
      to(waist+.55,r*.95,brass);
      to(waist+.55,r*.69,iron);
      const stripes = h >= 110 ? 7 : 5;
      for (let i=1; i<=stripes; i++)
        to(waist+.55+(h-waist-1.1)*i/stripes,r*(.69-.16*i/stripes),i%2 ? red : ivory);
    } else {
      to(waist+.26,r*.75,iron);
      to(h-.86,r*.68,shaft);
      to(h-.55,r*.8,stone);
    }
    const mouth = r*(tall ? .54 : .8);
    to(h,mouth,iron);
    to(h,mouth*.79,stone);
    to(h-.72,mouth*.79,iron);
    to(h-.72,0,[26,28,30]);
    solid(0,r,h,h,n);
    return;
  }
  if (kind === 'circus') {
    const rim = h-Math.min(h-4.8,Math.max(h*.31,r*.4));
    to(.48,r,iron);
    to(rim*.76,r,ivory);
    to(rim-.38,r,blue);
    to(rim-.24,r,brass);
    to(rim,r,red);
    for (let i=0; i<n; i++) {
      const entry = i <= 1 || i === n-1;
      const lintel = Math.min(3.25,rim*.68);
      const bayWidth = 2*r*Math.sin(step/2)*Math.hypot(aspect*Math.sin(front+i*step),Math.cos(front+i*step));
      const width = entry ? Math.min(.87,2.7/bayWidth) : .87;
      panel(i,entry ? -.12 : .94,lintel,r,r,width,iron);
      panel(i,entry ? .1 : 1.12,lintel-.14,r,r,width*.9,entry ? red : glass,.06);
      if (entry) {
        panel(i,.82,lintel-.34,r,r,width*.75,blue,.075);
        panel(i,.1,lintel-.14,r,r,.046,brass,.09);
        panel(i,1,1.12,r,r,.29,brass,.1);
      } else {
        panel(i,lintel-.62,lintel-.54,r,r,.8,iron,.08);
        panel(i,1.08,lintel-.1,r,r,.027,iron,.08);
      }
      panel(i,rim*.8,rim-.56,r,r,.75,light);
    }
    setSkin?.(CLASSIC);
    to(rim,r*1.03,iron);
    to(rim+.22,r*1.03,brass);
    const stripe = (i: number) => i%2 ? red : ivory;
    to(h*.91,r*.18,stripe);
    to(h*.91,r*.15,brass);
    to(h*.95,r*.15,blue);
    to(h,0,red);
    if (setSkin) {
      // Both roofs meet the same drum and peak. The doors below stay
      // fixed as the striped tent changes to a faceted glass shell.
      setSkin(FUTURE);
      y = rim; previous = r;
      const neon: Triple = [94,244,235], night: Triple = [30,47,78];
      to(rim,r*1.03,night);
      to(rim+.22,r*1.03,neon);
      for (const fraction of [.24,.49,.73]) {
        const level = rim+(h-rim)*fraction;
        const width = r*(1-fraction*.91);
        to(level,width,i=>i%3 ? [47,99,141] : [98,173,201]);
        to(level+.13,width,neon);
      }
      to(h-(h-rim)*.1,r*.14,night);
      to(h,0,neon);
      setSkin(31);
    }
    finish(radius,rim);
    return;
  }
  if (kind === 'lighthouse') {
    const deck = h-Math.min(5.4,h*.3);
    const foot = Math.min(2.6,deck*.35);
    to(.55,r,stone);
    to(foot,r,ivory);
    door(r,foot-.18);
    const taper = (t: number) => r*(1-.38*t);
    const shaft = deck-foot-.6;
    for (let j=1; j<=5; j++) to(foot+shaft*j/5,taper(j/5), j%2 ? ivory : red);
    for (let j=0; j<Math.floor(shaft/3.3); j++) {
      const a = 1.05+j*3.3;
      panel((j+1)*4,foot+a,foot+a+1.04,taper(a/shaft),taper((a+1.04)/shaft),.64,iron);
    }
    to(deck-.24,r*.96,stone);
    to(deck,r*.96,iron);
    to(deck,r*.52,ivory);
    finish(r);
    const cap = deck+(h-deck)*.71;
    to(deck+.52,r*.52,red);
    to(cap,r*.52,blue);
    for (let i=0; i<n; i++) panel(i,deck+.58,cap-.08,r*.52,r*.52,.83,i%4 === 2 ? ivory : light);
    // Narrow posts and two rails around the walk, open to the lantern.
    const rail = r*.91;
    for (let i=0; i<n; i++) {
      const a = front+i*step;
      const normal: Triple = [Math.cos(a),0,Math.sin(a)];
      const bar = (u: number, v: number, lo: number, hi: number) => {
        const p = [at(u,rail,lo),at(v,rail,lo),at(v,rail,hi),at(u,rail,hi)];
        face(p,normal,iron);
        face(p,[-normal[0],0,-normal[2]],iron);
      };
      bar(i,i+.09,deck,deck+.89);
      for (const lift of [.4,.89]) bar(i,i+1,deck+lift,deck+lift+.07);
    }
    to(cap,r*.64,iron);
    to(cap+.14,r*.64,red);
    to(h-.24,r*.09,red);
    to(h,0,brass);
    finish(r*.58,cap);
    return;
  }
  if (kind === 'water') {
    const tank = radius/1.03;
    const brick: Triple = [165,93,64];
    to(.6,r,stone);
    to(h*.19,r,brick);
    door(r,Math.min(2.35,h*.19-.12));
    to(h*.58,r*.72,i => i%2 ? brick : [187,116,79]);
    for (let i=0; i<n; i+=2) {
      for (let j=0; j<3; j++) {
        const t = (j+.2)/3, bottom = h*(.19+.39*t);
        panel(i,bottom,bottom+h*.077,r*(1-.28*t),r*(1-.28*(t+.077/.39)),.31,iron);
      }
    }
    finish(r);
    to(h*.68,tank,ivory);
    to(h*.71,tank,iron);
    to(h*.83,tank,blue);
    to(h*.84,tank,brass);
    to(h*.87,tank,iron);
    for (let i=0; i<n; i++) {
      panel(i,h*.714,h*.828,tank,tank,.91,[57,122,138],.05);
      panel(i,h*.845,h*.865,tank,tank,.82,glass,.05);
    }
    to(h*.9,tank,ivory);
    to(h*.91,tank*1.03,iron);
    to(h,0,blue);
    finish(radius,h*.91);
    return;
  }
  const deck = Math.min(h*.7,Math.max(h*.4,site.deck));
  const bowl = Math.min(site.deckRadius,h*.13);
  const half = Math.min(h*.075,Math.max(2.4,site.deckHeight/2));
  const neck = Math.min(r*.55,bowl*.45);
  to(.85,r,stone);
  to(3.9,r,silver);
  door(r,2.7);
  to(deck-half,neck,i => i%4 ? silver : ivory);
  finish(r);
  to(deck-half*.76,bowl*.64,silver);
  to(deck-half*.47,bowl*.91,ivory);
  to(deck-half*.24,bowl,iron);
  to(deck+half*.23,bowl,blue);
  for (let i=0; i<n; i++) panel(i,deck-half*.21,deck+half*.2,bowl,bowl,.88,i%5 ? glass : silver,.08);
  to(deck+half*.31,bowl,iron);
  to(deck+half*.66,bowl*.84,ivory);
  to(deck+half,bowl*.38,silver);
  to(deck+half,neck,iron);
  finish(bowl,deck+half*.4);
  to(h*.79,neck*.65,silver);
  to(h*.79,neck*1.22,iron);
  to(h*.8,neck*1.22,ivory);
  to(h*.8,neck*.54,iron);
  finish(neck*1.22);
  for (let j=1; j<=9; j++) to(h*(.8+.2*j/9),neck*(.54-.46*j/9),j%2 ? red : ivory);
  to(h,0,red);
  finish(neck*.54);
}
