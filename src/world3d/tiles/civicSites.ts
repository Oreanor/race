import { segmentDistance } from './roadNetwork.ts';

// OpenFreeMap generally keeps the name on the POI, but only the dimensions on
// the building. Work in the building layer's grid until the final placement.
export type CivicKind = 'lighthouse' | 'television' | 'water' | 'circus';
export type CivicPoint = { x: number; y: number; kind: CivicKind; viewpoint: boolean };
type Tags = Record<string, unknown>;

export function civicKind(p: Tags): CivicKind | undefined {
  const sub = p.subclass || p.class;
  if (sub === 'lighthouse' || p.man_made === 'lighthouse') return 'lighthouse';
  if (sub === 'water_tower' || p.man_made === 'water_tower') return 'water';
  if (sub === 'communication_tower' || sub === 'television_tower') return 'television';
  if (sub === 'circus') return 'circus';
  if (sub !== 'attraction' && sub !== 'viewpoint' && sub !== 'theatre' && sub !== 'museum') return;
  for (const raw of [p.name, p['name:en'], p['name:ru']]) {
    if (typeof raw !== 'string') continue;
    const name = raw.toLowerCase().trim();
    if (sub === 'theatre' || sub === 'attraction') {
      if (/(?:^|[\s-])(?:circus|cirque|circo|zirkus|цирк)(?:$|[\s-])/.test(name)) return 'circus';
    }
    if (sub === 'theatre' || /view (of|to)|mirador|lookout|panorama|вид на/.test(name)) continue;
    if (/^(?:farol(?:im)?|faro|phare|маяк|leuchtturm|lighthouse)(?:\s|$)|(?: lighthouse| leuchtturm| маяк|灯台)$/.test(name)) return 'lighthouse';
    if (sub !== 'attraction' && sub !== 'museum') continue;
    if (/water tower$|^(?:wasserturm|водонапорная башня|château d['’]eau|watertoren)(?:\s|$)/.test(name)) return 'water';
    if (sub === 'attraction' && /fernsehturm|funkturm|телебашн|телевизионная башня|(?:television|tv|broadcast|communications) tower|電波塔/.test(name)) return 'television';
  }
}

type Part = {
  id: string; box: number[]; area: number; base: number; height: number; props: Tags;
  ring: { x: number; y: number }[]; polygon: unknown[];
};
export type CivicSite = {
  kind: CivicKind | 'stack'; x: number; z: number; // centre in tile-local Mercator metres
  radius: number; height: number; // true metres
  deck: number; deckRadius: number; deckHeight: number;
  axis: number; aspect: number; // local X follows the long axis of an oval hall
};

/** Fit a circular shaft or an oval hall inside the surveyed walls. On an
 * oval the longest diameter gives the orientation, independent of how finely
 * each arc was sampled. Fit the short axis separately, then check every edge
 * in the circle's frame. Reject a hollow or deeply indented plan. */
export function profile(part: Part, x: number, y: number, oval: boolean, unit: number) {
  const ring = part.ring;
  let axis = 0, aspect = 1;
  if (oval) {
    let longest = 0;
    for (const p of ring) {
      const d = Math.hypot(p.x-x,p.y-y);
      if (d > longest) { longest = d; axis = Math.atan2(p.y-y,p.x-x); }
    }
    let short = 0;
    for (const p of ring) short = Math.max(short,Math.abs((p.y-y)*Math.cos(axis)-(p.x-x)*Math.sin(axis)));
    if (!short || longest > short*1.6) return;
    aspect = longest/short;
    if (aspect < 1.035) { axis = 0; aspect = 1; }
  }
  const c = Math.cos(axis), s = Math.sin(axis);
  const local = ring.map(p => [(c*(p.x-x)+s*(p.y-y))/aspect, c*(p.y-y)-s*(p.x-x)] as [number,number]);
  let inside = false, radius = Infinity, far = 0;
  for (let i=0; i<local.length; i++) {
    const a = local[i], b = local[(i+1)%local.length];
    if ((a[1]>0) !== (b[1]>0) && a[0] > a[1]*(b[0]-a[0])/(b[1]-a[1])) inside = !inside;
    radius = Math.min(radius,segmentDistance(0,0,a,b));
    far = Math.max(far,Math.hypot(...a));
  }
  if (!inside || radius < far*(oval ? .88 : .56)) return;
  return { radius: radius*unit, axis, aspect };
}

/** Match only a compact shaft or a round hall. A point on its own can mark a
 * little harbour light on a breakwater. Never clear a site around a name. */
export function planCivicSites(points: CivicPoint[], parts: Part[], extent: number, k: number, scale: number,
  accept: (site: CivicSite) => boolean) {
  const taken = new Set<string>();
  const unit = k * scale;
  for (const point of points) {
    const { kind, x, y } = point;
    const tv = kind === 'television', circus = kind === 'circus';
    const near: { part: Part; cx: number; cy: number; radius: number; off: number; span: number; height: number }[] = [];
    for (const part of parts) {
      const [l,t,r,b] = part.box;
      if (x < l - 10/unit || x > r + 10/unit || y < t - 10/unit || y > b + 10/unit) continue;
      const cx = (l+r)/2, cy = (t+b)/2;
      const w = (r-l)*unit, d = (b-t)*unit;
      const radius = Math.min(w,d)/2;
      const off = Math.hypot(cx-x, cy-y)*unit;
      const height = Number(part.props.render_height ?? part.props.height) || part.height;
      near.push({ part, cx, cy, radius, off, span: Math.max(w,d), height });
    }
    const shafts = near.filter(({ part, radius, off, span, height }) => {
      if (part.base || part.polygon.length !== 1 || radius < 1 || span > 3 * radius || off > Math.max(1.5, radius*.7)) return false;
      if (tv) return height >= 50 && span <= 32 && height > span * 4;
      if (!circus) return span <= (kind === 'water' ? 26 : 14) && height <= 95;
      if (radius < 9 || span > 85 || height > 32 || part.ring.length < 10) return false;
      let perimeter = 0;
      for (let i=1; i<part.ring.length; i++) {
        const a = part.ring[i-1], b = part.ring[i];
        perimeter += Math.hypot(b.x-a.x,b.y-a.y);
      }
      return 4*Math.PI*part.area > .91*perimeter**2;
    });
    // On a low service building the map may provide just the lantern's
    // footprint, well above the roof, with the label at the observation point.
    const lantern = kind === 'lighthouse' && near.find(a => a.part.base >= 10 && a.part.base <= 85
      && a.height <= 95 && a.off <= 8 && a.span <= 12 && a.radius >= 2 && a.part.ring.length >= 8
      && a.part.polygon.length === 1 && near.some(b => !b.part.base && b.height <= 7 && b.span <= 40
        && b.part.box[0] < a.cx && b.part.box[1] < a.cy && b.part.box[2] > a.cx && b.part.box[3] > a.cy));
    const shaft = shafts.sort((a,b) => b.height-a.height || a.off-b.off)[0] || lantern || undefined;
    if (!shaft && (kind !== 'lighthouse' || near.some(a => a.off < a.span*.5 + 3))) continue;
    if (point.viewpoint && !shaft) continue;
    const cx = shaft?.cx ?? x, cy = shaft?.cy ?? y;
    const shape = shaft ? profile(shaft.part,cx,cy,circus,unit) : {radius:1.85,axis:0,aspect:1};
    if (!shape || shape.radius < (circus ? 8 : 1)) continue;
    const { radius, axis, aspect } = shape;
    // Catch decks spanning several piers. Only collect other tall, slender
    // supports that actually meet such a deck, never the surrounding blocks.
    const shared = tv && shaft && near.find(a => a.part.base > shaft.height*.4
      && a.part.base < shaft.height && a.span <= 48 && a.radius > radius*2
      && Math.hypot(a.cx-cx,a.cy-cy)*unit < a.radius*.8);
    const cluster = near.filter(a => {
      if (a === shaft) return true;
      if (!shaft || circus || a.part.polygon.length !== 1) return false;
      const offset = Math.hypot(a.cx-cx,a.cy-cy)*unit;
      // Narrow ribs against the original shaft cannot stand by themselves.
      if (kind === 'water' && a.span < 2 && offset <= radius*1.1 && a.height > 15) return true;
      if (shared && Math.hypot(a.cx-shared.cx,a.cy-shared.cy)*unit < shared.radius) {
        if (a.part.base >= shared.part.base && a.span <= shared.span*1.1) return true;
        if (!a.part.base && a.height >= shared.height && a.span <= 3*radius) return true;
      }
      if (offset > Math.max(1.5,radius*.55)) return false;
      return a.span <= (tv ? 48 : radius*3) && (a.part.base > 0 || a.span <= radius*2.6);
    });
    if (cluster.some(({part}) => taken.has(part.id) || part.box.some(v => v <= 0 || v >= extent))) continue;
    const measured = Math.max(0, ...cluster.map(a => a.height));
    // Five metres is the tile default for everything from a shed to a circus.
    const height = tv ? Math.min(650,measured)
      : circus ? measured >= 8 ? measured : 6 + Math.min(11,radius*.4)
      : measured > 7 ? measured : kind === 'water' ? Math.min(40,15+2*radius)
      : shaft ? Math.min(36,10+3*radius) : 11;
    const pod = tv && cluster.filter(a => a.part.base > height*.32 && a.part.base < height*.78)
      .sort((a,b) => b.radius-a.radius)[0];
    const deck = pod ? (pod.height+pod.part.base)/2 : height*.62;
    const deckRadius = pod ? Math.max(radius,pod.radius) : radius*1.9;
    const deckHeight = pod ? pod.height-pod.part.base : deckRadius*1.5;
    const reach = (tv ? deckRadius : radius*aspect) / unit;
    if (Math.min(cx,cy,extent-cx,extent-cy) <= reach) continue;
    if (accept({ kind, x:cx*k, z:cy*k, radius, height, deck, deckRadius, deckHeight, axis, aspect })) {
      for (const a of cluster) taken.add(a.part.id);
    }
  }
  return taken;
}
