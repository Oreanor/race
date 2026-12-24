import { prepareRing } from './buildTile.ts';
import { partTop } from './buildingForm.ts';
import { venueAt, venuePoints, type Venue, type VenuePoint } from './venueSites.ts';
import type { TileId } from '../mercator.ts';
import { outlinePoints, outlinesOf, readVectorTile } from './tileReader.ts';

type Point = [number, number];
export type BuildingAssembly = { key: string; height: number; base: number; contours: Point[][]; local?: Map<string, Point[]>; tiles?: TileId[]; outline?: Point[]; crest?: number; venue?: Venue; /** A part has a courtyard inside. */ holes?: boolean };
type Part = { tile: TileId; id: string; ring: Point[]; height: number; base: number; parent: number; holes: boolean };
export type BuildingSource = { tile: TileId; buffer: ArrayBuffer };
/** A building part cut by its tile's edge, clipped to the tile and in its own units. */
type CutPart = { id: string; height: number; base: number; holes: boolean; local: Point[];
  /** its walls along the edge: from corner i to the next; the coordinate that stays; which side of the cut it stands on */
  cuts: { i: number; axis: 0 | 1; side: number }[] };
// Neighbour tiles participate in several assemblies. Look through their polygons once;
// weak keys let the worker's bounded vector cache control their lifetime.
// Only what an edge cuts can go on in the next tile, a few of a tile's thousands of houses:
// the rest is part of no assembly and is left out here.
const decodedSources = new WeakMap<ArrayBuffer, { extent: number; venues: VenuePoint[]; parts: CutPart[] }>();

function decodeSource(buffer: ArrayBuffer) {
  const cached = decodedSources.get(buffer);
  if (cached) return cached;
  const vt = readVectorTile(buffer);
  const layer = vt.layers.building, shapes = outlinesOf(vt), extent = layer?.extent ?? 4096;
  const decoded = { extent, venues: venuePoints(vt), parts: [] as CutPart[] };
  if (layer && shapes) for (let f = 0; f < layer.length; f++) for (let p = shapes.polygons[f]; p < shapes.polygons[f + 1]; p++) {
    const { boxes, rings } = shapes;
    if (boxes[p * 4] >= 0.01 && boxes[p * 4 + 1] >= 0.01 && boxes[p * 4 + 2] <= extent - 0.01 && boxes[p * 4 + 3] <= extent - 0.01) continue;
    const props = layer.feature(f).properties;
    if (props.hide_3d === true || props.hide_3d === 'true') continue;
    const local = prepareRing(outlinePoints(shapes, rings[p]), extent);
    if (local.length < 3) continue;
    const area = local.reduce((sum, p, i) => { const q = local[(i + 1) % local.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0);
    if (Math.abs(area) < 0.01) continue; // buffered neighbours may clip to a line
    const cuts: CutPart['cuts'] = [];
    for (let i = 0; i < local.length; i++) {
      const a = local[i], b = local[(i + 1) % local.length];
      const vertical = Math.abs(a[0] - b[0]) < 0.01 && (Math.abs(a[0]) < 0.01 || Math.abs(a[0] - extent) < 0.01);
      const horizontal = Math.abs(a[1] - b[1]) < 0.01 && (Math.abs(a[1]) < 0.01 || Math.abs(a[1] - extent) < 0.01);
      if (!vertical && !horizontal) continue;
      const axis = vertical ? 0 : 1;
      cuts.push({ i, axis, side: a[axis] < extent / 2 ? -1 : 1 });
    }
    if (!cuts.length) continue;
    const reported = Number(props.render_height ?? props.height);
    const base = Math.max(0, Number(props.render_min_height ?? props.min_height ?? 0) || 0);
    decoded.parts.push({ id: `${f}:${p - shapes.polygons[f]}`, height: partTop(reported, base), base, holes: rings[p + 1] - rings[p] > 1, local, cuts });
  }
  decodedSources.set(buffer, decoded);
  return decoded;
}

/** weldCuts has already aligned the two sides of a tile crossing. Only
 * allow numerical noise here. Even a shallow bend may have a solid wall
 * on one side and glazing on the other, so it ends the window run. */
function followsLine(a: Point, b: Point, p: Point, q: Point) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const tolerance = 1e-5 * Math.hypot(dx, dy);
  return tolerance > 0 && Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) <= tolerance
    && Math.abs((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) <= tolerance;
}

/** Continuous wall span in the assembled footprint, measured from its local start. */
export function assembledWall(assembly: BuildingAssembly, a: Point, b: Point) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 1e-6) return { length, offset: 0 };
  const ux = (b[0] - a[0]) / length, uy = (b[1] - a[1]) / length;
  const intervals: [number, number][] = [[0, length]];
  for (const ring of assembly.contours) for (let i = 0; i < ring.length; i++) {
    const p = ring[i], q = ring[(i + 1) % ring.length];
    if (!followsLine(a, b, p, q) || !followsLine(p, q, a, b)) continue;
    const s = (p[0] - a[0]) * ux + (p[1] - a[1]) * uy;
    const t = (q[0] - a[0]) * ux + (q[1] - a[1]) * uy;
    intervals.push([Math.min(s, t), Math.max(s, t)]);
  }
  intervals.sort((p, q) => p[0] - q[0]);
  let lo = intervals[0][0], hi = intervals[0][1];
  for (let i = 1; i < intervals.length; i++) {
    const next = intervals[i];
    if (next[0] > hi + 0.25) {
      if (lo <= 0 && hi >= length) break;
      lo = next[0]; hi = next[1];
    } else hi = Math.max(hi, next[1]);
  }
  return { length: hi - lo, offset: -lo };
}

/** Assemble clipped fragments in a common integer world grid before choosing a recipe.
 * Source IDs are deliberately ignored: OpenFreeMap aggregates unrelated buildings.
 * Only positive-length shared tile cuts connect fragments, never point contacts.
 */
export function assembleBuildings(sources: BuildingSource[], target: TileId, needed?: TileId[]): Map<string, BuildingAssembly> {
  const parts: Part[] = [];
  const venues: VenuePoint[] = [];
  const seams = new Map<string, { part: number; lo: number; hi: number; side: number }[]>();
  for (const { tile, buffer } of sources) {
    if (!buffer.byteLength) continue;
    const decoded = decodeSource(buffer);
    for (const p of decoded.venues) venues.push({x:tile.x*4096+p.x,y:tile.y*4096+p.y,kind:p.kind});
    const scale = 4096 / decoded.extent;
    for (const { id, height, base, holes, local, cuts } of decoded.parts) {
      const index = parts.length;
      // (the weld below moves these points: every assembly needs its own)
      const ring: Point[] = local.map(([x, y]) => [tile.x * 4096 + x * scale, tile.y * 4096 + y * scale]);
      parts.push({ tile, id, ring, height, base, parent: index, holes });
      for (const { i, axis, side } of cuts) {
        const other = 1 - axis;
        const at = Math.round(ring[i][axis]);
        const lo = Math.min(ring[i][other], ring[(i + 1) % ring.length][other]);
        const hi = Math.max(ring[i][other], ring[(i + 1) % ring.length][other]);
        const key = `${axis}:${at}`;
        let list = seams.get(key); if (!list) seams.set(key, list = []);
        list.push({ part: index, lo, hi, side });
      }
    }
  }
  const root = (i: number): number => {
    let r = i; while (parts[r].parent !== r) r = parts[r].parent;
    while (i !== r) { const next = parts[i].parent; parts[i].parent = r; i = next; }
    return r;
  };
  for (const edges of seams.values()) {
    edges.sort((a, b) => a.lo - b.lo);
    for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length && edges[j].lo < edges[i].hi; j++) {
      const a = edges[i], b = edges[j], pa = parts[a.part], pb = parts[b.part];
      if (a.side === b.side || Math.min(a.hi, b.hi) - Math.max(a.lo, b.lo) < 0.5) continue;
      if (Math.abs(pa.height - pb.height) > 0.5 || Math.abs(pa.base - pb.base) > 0.5) continue;
      parts[root(b.part)].parent = root(a.part);
    }
  }
  const groups = new Map<number, Part[]>();
  parts.forEach((p, i) => { const r = root(i); let g = groups.get(r); if (!g) groups.set(r, g = []); g.push(p); });
  const result = new Map<string, BuildingAssembly>();
  const loaded = new Set(sources.map(s => `${s.tile.x}/${s.tile.y}`));
  const missing = new Set<string>();
  for (const group of groups.values()) {
    if (!group.some(p => p.tile.x === target.x && p.tile.y === target.y)) continue;
    for (const p of group) for (let i = 0; i < p.ring.length; i++) {
      const a = p.ring[i], b = p.ring[(i + 1) % p.ring.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) continue;
      let dx = 0, dy = 0;
      if (a[0] === b[0] && a[0] === p.tile.x * 4096) dx = -1;
      if (a[0] === b[0] && a[0] === (p.tile.x + 1) * 4096) dx = 1;
      if (a[1] === b[1] && a[1] === p.tile.y * 4096) dy = -1;
      if (a[1] === b[1] && a[1] === (p.tile.y + 1) * 4096) dy = 1;
      if (!dx && !dy) continue;
      const x = p.tile.x + dx, y = p.tile.y + dy, key = `${x}/${y}`, size = 2 ** target.z;
      if (x < 0 || y < 0 || x >= size || y >= size || loaded.has(key) || missing.has(key)) continue;
      missing.add(key); needed?.push({ z: target.z, x, y });
    }
    if (group.length < 2) continue;
    // Each worker starts with its own tile. Make both the weld and the
    // incomplete-outline fallback independent of that traversal order.
    group.sort((a, b) => a.tile.y - b.tile.y || a.tile.x - b.tile.x || a.id.localeCompare(b.id));
    weldCuts(group);
    const contours = group.map(p => p.ring);
    const local = new Map<string, Point[]>();
    for (const p of group) if (p.tile.x === target.x && p.tile.y === target.y) local.set(p.id, p.ring);
    // Canonical global geometry, independent of which tile requested this assembly.
    const vertices = [...new Set(contours.flat().map(([x, y]) => `${Math.round(x * 16)},${Math.round(y * 16)}`))].sort();
    const outline = exterior(contours);
    const assembly = { key: `assembled:${vertices.join(';')}`, height: Math.max(...group.map(p => p.height)), base: Math.min(...group.map(p => p.base)), contours, local, outline, holes: group.some(p => p.holes), tiles: group.map(p => p.tile),
      venue: outline && venueAt(venues,outline) };
    for (const p of group) if (p.tile.x === target.x && p.tile.y === target.y && p.tile.z === target.z) result.set(p.id, assembly);
  }
  return result;
}

/** Use the actual corners across the whole footprint. Artificial cuts in a
 * straight wall must not turn a hill halfway along it into a new roof height. */
export function foundationHeight(assembly: BuildingAssembly,
  sample: (tile: TileId, u: number, v: number) => number | undefined) {
  if (!assembly.tiles) return;
  // the corners' y by their x: exact, and without a string for every corner of an airport
  let corners: Map<number, number[]> | undefined;
  if (assembly.outline) {
    corners = new Map();
    for (const [x, y] of assembly.outline) { const list = corners.get(x); if (list) list.push(y); else corners.set(x, [y]); }
  }
  let crest = -Infinity;
  for (const [i, ring] of assembly.contours.entries()) {
    const tile = assembly.tiles[i];
    for (const p of ring) {
      if (corners && !corners.get(p[0])?.includes(p[1])) continue;
      const h = sample(tile, p[0]/4096-tile.x, p[1]/4096-tile.y);
      if (h == null || !Number.isFinite(h)) return;
      crest = Math.max(crest, h);
    }
  }
  return Number.isFinite(crest) ? crest : undefined;
}

// Adjacent vector tiles can round the same crossing to different pixels,
// or insert a vertex on only one side. Snap the ends on the shared line,
// then subdivide the shorter runs so reverse edges cancel exactly. This also
// fixes the actual wall positions, not just the key used to colour them.
function weldCuts(parts: Part[]) {
  type End = { p: Point; next: Point; side: number };
  const lines = new Map<number, End[]>();
  for (const { ring } of parts) {
    for (let i = 0; i < ring.length; i++) {
      const p = ring[i];
      for (const axis of [0, 1]) {
        if (p[axis] % 4096 !== 0) continue;
        const key = p[axis] + axis;
        let ends = lines.get(key);
        if (!ends) lines.set(key, ends = []);
        const prev = ring[(i + ring.length - 1) % ring.length], after = ring[(i + 1) % ring.length];
        const next = prev[axis] !== p[axis] ? prev : after;
        ends.push({ p, next, side: Math.sign(next[axis] - p[axis]) });
      }
    }
  }
  for (const [key, ends] of lines) {
    const axis = key % 2, along = 1 - axis;
    ends.sort((a, b) => a.p[along] - b.p[along]);
    for (let i = 1; i < ends.length; i++) {
      const a = ends[i - 1], b = ends[i];
      if (a.side * b.side !== -1 || b.p[along] - a.p[along] > 1) continue;
      if (a.p[along] % 4096 === 0 || b.p[along] % 4096 === 0) continue;
      const mid = (a.p[along] + b.p[along]) / 2;
      // Preserve the phase and normal of an oblique straight wall. A real
      // corner at the cut stays a corner.
      const t = (a.p[axis] - a.next[axis]) / (b.next[axis] - a.next[axis]);
      const cross = a.next[along] + t * (b.next[along] - a.next[along]);
      a.p[along] = b.p[along] = Math.abs(cross - mid) <= 0.6 ? cross : mid;
      i++;
    }
  }
  for (const part of parts) {
    const src = part.ring, ring: Point[] = [];
    for (let i = 0; i < src.length; i++) {
      const p = src[i], q = src[(i + 1) % src.length];
      ring.push(p);
      const axis = p[0] === q[0] && p[0] % 4096 === 0 ? 0 : p[1] === q[1] && p[1] % 4096 === 0 ? 1 : -1;
      if (axis === -1) continue;
      const along = 1 - axis, a = p[along], b = q[along];
      const cuts = lines.get(p[axis] + axis)!;
      const step = a < b ? 1 : -1;
      for (let j = step > 0 ? 0 : cuts.length - 1; j >= 0 && j < cuts.length; j += step) {
        const c = cuts[j].p;
        if ((c[along] - a) * (b - c[along]) > 0 && c[along] !== ring[ring.length - 1][along]) ring.push(c);
      }
    }
    part.ring = ring;
  }
}

// Cancel reverse pairs on the cut. Only claim a complete exterior if the
// remaining edges form one simple loop. Disconnected parts keep flat caps.
function exterior(contours: Point[][]): Point[] | undefined {
  const edges = new Map<string, [Point, Point]>();
  for (const ring of contours) for (let i=0; i<ring.length; i++) {
    const p = ring[i], q = ring[(i+1)%ring.length];
    if (p[0] === q[0] && p[1] === q[1]) continue;
    if (!edges.delete(q+'|'+p)) edges.set(p+'|'+q, [p,q]);
  }
  const next = new Map<string, Point>();
  let first: Point | undefined;
  for (const [p,q] of edges.values()) {
    if (next.has(String(p))) return;
    next.set(String(p), q);
    if (!first || p[0] < first[0] || (p[0] === first[0] && p[1] < first[1])) first = p;
  }
  if (!first) return;
  const ring: Point[] = [];
  let p = first;
  while (next.size) {
    const q = next.get(String(p));
    if (!q) return;
    next.delete(String(p));
    ring.push(p);
    p = q;
  }
  if (String(first) !== String(p)) return;
  const corners = ring.filter((p,i) => {
    const a = ring[(i+ring.length-1)%ring.length], b = ring[(i+1)%ring.length];
    return Math.abs((a[0]-p[0])*(b[1]-p[1]) - (a[1]-p[1])*(b[0]-p[0])) > 1e-6;
  });
  return corners.length >= 3 ? corners : undefined;
}
