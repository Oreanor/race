import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import { segmentDistance } from './roadNetwork.ts';

type Tags = Record<string, unknown>;
type Point = { x: number; y: number };
type Ring = Point[];
type Use = 'works' | 'stack' | 'shaft' | 'tank';
export type IndustrialPoint = Point & { use: Use };

function industrialTag(tag: unknown): Use | undefined {
  switch (tag) {
    case 'mineshaft': case 'mine_shaft': case 'headframe': case 'winding_tower': return 'shaft';
    case 'chimney': case 'smokestack': return 'stack';
    case 'storage_tank': return 'tank';
    case 'factory': case 'works': case 'industrial': case 'power_plant': return 'works';
  }
}

/** Some former shafts are now viewpoints or museums. Only names identifying
 * the shaft itself count, not the mine as a whole, a quarry or a bus stop. */
export function industrialPoint(p: Tags): Use | undefined {
  const sub = p.subclass || p.class;
  const explicit = industrialTag(p.man_made) ?? industrialTag(sub);
  if (explicit) return explicit;
  if (sub !== 'attraction' && sub !== 'viewpoint' && sub !== 'museum') return;
  for (const name of [p.name, p['name:en'], p['name:ru']]) {
    if (typeof name !== 'string') continue;
    if (/^(?:szyb|schacht|puits|headframe|pit head|mine shaft|mineshaft|winding tower|fördergerüst|förderturm|коп[её]р|шахтный ствол)(?:\s|$)|^zeche .+ schacht\s|^.+ mine shaft$|[-–] puits /iu.test(name.trim())) return 'shaft';
  }
}

function inside(x: number, y: number, ring: Ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x-a.x)*(y-a.y)/(b.y-a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** Index only industrial land. The POI and building layers need not have
 * the same extent as the ground polygons. Keep courtyards and holes out. */
function industrialLand(vt: VectorTile, extent: number) {
  const layer = vt.layers.landuse;
  if (!layer) return null;
  const scale = layer.extent / extent;
  const areas: { outer: Ring; holes: Ring[]; x0: number; x1: number; y0: number; y1: number }[] = [];
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    if (f.type !== 3 || f.properties.class !== 'industrial') continue;
    for (const [outer, ...holes] of classifyRings(f.loadGeometry())) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const { x, y } of outer) {
        x0 = Math.min(x0, x); x1 = Math.max(x1, x);
        y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      }
      areas.push({ outer, holes, x0, x1, y0, y1 });
    }
  }
  if (!areas.length) return null;
  return (u: number, v: number) => {
    const x = u * scale, y = v * scale;
    return areas.some(a => x >= a.x0 && x <= a.x1 && y >= a.y0 && y <= a.y1
      && inside(x, y, a.outer) && !a.holes.some(h => inside(x, y, h)));
  };
}

type Part = { props: Tags; base: number; height: number; ring: Ring; polygon: Ring[]; box: number[]; area: number };

export function industrialUse(vt: VectorTile, extent: number, m: number, points: IndustrialPoint[]) {
  const land = industrialLand(vt, extent);
  return (part: Part, whole?: [number,number][]): Use | undefined => {
    const { props, height, base } = part;
    if (base || part.polygon.length !== 1 || height < 4) return;
    const kind = props.man_made || props.building || props['building:part'] || props.subclass || props.class;
    const tag = industrialTag(kind);
    if (!tag && kind && kind !== 'yes' && kind !== 'building') return;
    if (!tag && !land && !points.length) return;
    let { ring, box: [l,t,r,b], area } = part;
    // Measure the welded outline, never a clipped end that could look
    // like a narrow hall. Only draw the walls owned by the current tile.
    if (whole) {
      ring = whole.map(([x,y])=>({x,y}));
      l = t = Infinity; r = b = -Infinity;
      area = 0;
      let prev = ring[ring.length-1];
      for (const p of ring) {
        l = Math.min(l,p.x); r = Math.max(r,p.x);
        t = Math.min(t,p.y); b = Math.max(b,p.y);
        area += prev.x*p.y - prev.y*p.x;
        prev = p;
      }
      area = Math.abs(area)/2;
    } else if (l <= 0 || t <= 0 || r >= extent || b >= extent) return;
    const x = (l+r)/2, y = (t+b)/2, width = (r-l)*m, depth = (b-t)*m;
    const span = Math.max(width, depth), small = Math.min(width, depth);
    area *= m*m;
    const use = tag ?? points.find(q => Math.abs(q.x-x)*m <= width*.4 && Math.abs(q.y-y)*m <= depth*.4
      && inside(q.x,q.y,ring))?.use;
    if (use === 'shaft') return !whole && span <= 58 && small >= 5 && height <= 90 ? use : undefined;
    const sample = (a: number) => Math.max(.5,Math.min(extent-.5,a));
    if (!use && !land?.(sample(x),sample(y))) return;
    if (use === 'stack') return !whole && span <= 24 && small >= 1.8 && height >= 12 ? use : undefined;
    // Unknown cylinders on industrial land: short fat ones are usually
    // tanks or silos. The common five-metre default says nothing here.
    let perimeter = 0, longest = 0;
    for (let i=0; i<ring.length; i++) {
      const a = ring[i], b = ring[(i+1)%ring.length];
      const length = Math.hypot(a.x-b.x,a.y-b.y)*m;
      perimeter += length;
      longest = Math.max(longest,length);
    }
    if (small >= .78*span && ring.length >= 8 && 4*Math.PI*area > .91*perimeter**2) {
      if (!whole && !use && height >= 32 && span <= 21 && height >= 5*span && small >= 2.2) return 'stack';
      if (use === 'tank' || (!use && small >= 8 && span <= 95 && height <= 2*small
        && small >= .9*span && 4*Math.PI*area > .955*perimeter**2)) return 'tank';
      return;
    }
    if (use === 'tank') return;
    if (height > (use ? 45 : 24) || span < 20 || area < (use ? 165 : 420) || small < 10) return;
    // A broad loading floor and at least one straight run. A rotated
    // fence, tank or an office tower does not qualify just by its bounds.
    if (longest >= 14 && area >= span*9 && (use || (height <= span*.62 && longest >= span*.33))) return 'works';
  };
}

type Pt = [number, number];
/** The machinery fits on a solid patch in the middle of the shaft house.
 * The pulleys face along the longer wall. Dimensions are in metres. */
export function shaftFrame(ring: Pt[], m: number, height: number) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  let len = 0, ux = 1, uz = 0;
  for (let i=0; i<ring.length; i++) {
    const [x,z] = ring[i], [u,v] = ring[(i+1)%ring.length];
    x0 = Math.min(x0,x); x1 = Math.max(x1,x);
    z0 = Math.min(z0,z); z1 = Math.max(z1,z);
    const length = Math.hypot(u-x,v-z);
    if (length > len) { len = length; ux = (u-x)/len; uz = (v-z)/len; }
  }
  const x = (x0+x1)/2, z = (z0+z1)/2;
  if (!inside(x,z,ring.map(([x,y]) => ({x,y})))) return;
  // Distance in the frame's aspect ratio: its long braces need more
  // room along the winding axis than across it.
  const local = ring.map(([a,b]): Pt => [((a-x)*ux+(b-z)*uz)*m/1.65, ((b-z)*ux-(a-x)*uz)*m]);
  let clearance = Infinity;
  for (let i=0; i<local.length; i++)
    clearance = Math.min(clearance,segmentDistance(0,0,local[i],local[(i+1)%local.length]));
  const half = Math.min(5.2,clearance*.83);
  if (half < 1.9) return;
  const roof = Math.min(8, height);
  return { x, z, ux, uz, half, roof, top: height >= 20 ? height : roof+11+half*3.6 };
}
export type ShaftFrame = NonNullable<ReturnType<typeof shaftFrame>>;
