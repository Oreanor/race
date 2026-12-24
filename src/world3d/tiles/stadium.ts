// Stadiums: stepped stands round the field instead of a round apartment house.
//
// The tiles say where a stadium is (landuse `stadium`), where its field is (`pitch`,
// `track`) and what stands round it (`building`, mostly one ring with the field in its
// hole). From the field's edge rays go out to the far side of those buildings; between
// two rays lies a sector of the stand, rising in steps from the field to the rim.
// - a bowl: buildings all round the field. Open gateways lead in under the seats.
// - separate stands: a long building beside the field, its rows facing it.
// - a small ground with nothing built on it: low bleachers along the field.
// Anything else (a hall, an arena under a roof, a field in a park) is left alone.

import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import { surfaceBounds, surfaceIndexType, type SurfaceBounds } from './surfaceGeometry.ts';
import { outlinePoints, outlinesOf } from './tileReader.ts';

type Pt = [number, number];
type Rgb = [number, number, number];
export type StadiumSource = { vt: VectorTile; dx: number; dy: number };

/** seat: rows of seats; aisle: the stairs between blocks; gate: open below, seats above; open: nothing */
export type SectorKind = 'seat' | 'aisle' | 'gate' | 'open';
export type Stand = {
  /** the stand's foot and its far side along each ray (tile-local mercator metres) */
  inner: Pt[]; outer: Pt[];
  /** sector i lies between rays i and i + 1 (closed: the last one back to ray 0) */
  kinds: SectorKind[];
  closed: boolean;
  bowl: boolean;
  /** heights over the field (m) of the plane through the steps: at the foot and at the rim */
  low: number; high: number; steps: number;
  /** rays in the middle of a corner: the floodlights */
  masts: number[];
};
export type Stadium = { centre: Pt; scale: number; seed: number; stands: Stand[]; /** this tile's building parts (`feature:polygon`) the stands replace */ replaced: Set<string>; area: Pt[][];
  /** a field the map lacks, to be drawn: its middle, long way and size (m) */ field: { c: Pt; u: Pt; length: number; width: number } | null };

/** One sector as the collisions know it: a roof falling from its rim to its foot. */
export type StandFootprint = { ring: Pt[]; eaves: number; peak: number; ridge: [Pt, Pt]; half: number; base: number; crest: number };
export type StandMesh = { positions: Float32Array; ground: Float32Array; colors: Uint8Array; index: Uint16Array | Uint32Array; bounds?: SurfaceBounds };

/** the underside of the seats over a gateway, m over the field */
export const GATE_HEIGHT = 5.4;
const GATE_HALF = 5;
/** free ground between the field and the first row (m) */
const MARGIN = 3;
/** a building starting farther from the field than this is not its stand (m) */
const REACH = 35;
const MAX_DEPTH = 65;
/**
 * How high a stand this deep is (m). The map's height is no guide: it is often that of the
 * floodlights or the roof (30 m on a stand 35 m deep), or just the default 5.
 */
export const standHeight = (depth: number) => Math.min(24, 1.2 + depth * 0.4);
/** from this height a stand has gateways under it, ribs and galleries outside */
const TALL = 9;

const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mix = (a: Pt, b: Pt, t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const median = (list: number[]) => list.length ? list.slice().sort((a, b) => a - b)[Math.floor(list.length / 2)] : 0;

function inRing(x: number, z: number, ring: Pt[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
const inPolygon = (x: number, z: number, rings: Pt[][]) => rings.reduce((hit, ring) => hit !== inRing(x, z, ring), false);

function ringArea(ring: Pt[]) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum / 2);
}

export function convexHull(points: Pt[]): Pt[] {
  const sorted = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: Pt[]) => {
    const out: Pt[] = [];
    for (const p of list) {
      while (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** The smallest box round a convex ring; `u` along its long side. */
type Box = { c: Pt; u: Pt; length: number; width: number };
function boxOf(hull: Pt[]): Box | null {
  let best: Box | null = null;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length], len = dist(a, b);
    if (len < 1e-6) continue;
    const u: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of hull) {
      const p = x * u[0] + z * u[1], q = -x * u[1] + z * u[0];
      u0 = Math.min(u0, p); u1 = Math.max(u1, p); v0 = Math.min(v0, q); v1 = Math.max(v1, q);
    }
    if (best && (u1 - u0) * (v1 - v0) >= best.length * best.width - 1e-6) continue;
    const p = (u0 + u1) / 2, q = (v0 + v1) / 2, c: Pt = [p * u[0] - q * u[1], p * u[1] + q * u[0]];
    best = u1 - u0 >= v1 - v0 ? { c, u, length: u1 - u0, width: v1 - v0 } : { c, u: [-u[1], u[0]], length: v1 - v0, width: u1 - u0 };
  }
  return best;
}

/** One map object, put together from the tiles it is cut across. */
type Area = { rings: Pt[][]; hull: Pt[]; box: Box };
type Block = { id: string | null; rings: Pt[][]; box: [number, number, number, number]; height: number; base: number };

/**
 * The tiles merge separate objects of a class into one feature (two running tracks with one id),
 * so ids do not tell what belongs together: pieces from different tiles that overlap along the
 * edge are one object, and those of one tile are separate.
 */
function readAreas(sources: StadiumSource[], span: number, test: (cls: string) => boolean): Area[] {
  type Piece = { ring: Pt[]; tile: string; box: [number, number, number, number]; group: number };
  const pieces: Piece[] = [];
  for (const { vt, dx, dy } of sources) {
    const layer = vt.layers.landuse;
    if (!layer) continue;
    const k = span / layer.extent;
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i);
      if (f.type !== 3 || !test(String(f.properties.class ?? ''))) continue;
      for (const [outer] of classifyRings(f.loadGeometry())) {
        if (!outer || outer.length < 4) continue;
        const ring = outer.map((p): Pt => [p.x * k + dx * span, p.y * k + dy * span]);
        const box: Piece['box'] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const [x, z] of ring) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], z); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], z); }
        pieces.push({ ring, tile: `${dx},${dy}`, box, group: pieces.length });
      }
    }
  }
  // the middle of the edge one piece is cut along lies well inside the other
  const reaches = (a: Pt[], b: Pt[]) => a.some((p, i) => inRing(...mix(p, a[(i + 1) % a.length], 0.5), b));
  for (let i = 0; i < pieces.length; i++) for (let j = 0; j < i; j++) {
    const a = pieces[i], b = pieces[j];
    if (a.tile === b.tile || a.group === b.group || a.box[0] > b.box[2] || b.box[0] > a.box[2] || a.box[1] > b.box[3] || b.box[1] > a.box[3]) continue;
    if (!reaches(a.ring, b.ring) && !reaches(b.ring, a.ring)) continue;
    const from = a.group;
    for (const piece of pieces) if (piece.group === from) piece.group = b.group;
  }
  const groups = new Map<number, Pt[][]>();
  for (const { group, ring } of pieces) { const list = groups.get(group); if (list) list.push(ring); else groups.set(group, [ring]); }
  const out: Area[] = [];
  for (const rings of groups.values()) {
    const hull = convexHull(rings.flat()), box = hull.length > 2 ? boxOf(hull) : null;
    if (box) out.push({ rings, hull, box });
  }
  return out;
}

function readBlocks(sources: StadiumSource[], span: number, near: (box: [number, number, number, number]) => boolean): Block[] {
  const out: Block[] = [];
  for (const { vt, dx, dy } of sources) {
    const layer = vt.layers.building, shapes = outlinesOf(vt);
    if (!layer || !shapes) continue;
    const k = span / layer.extent, x0 = dx * span, z0 = dy * span;
    for (let f = 0; f < layer.length; f++) for (let p = shapes.polygons[f]; p < shapes.polygons[f + 1]; p++) {
      const first = shapes.rings[p], last = shapes.rings[p + 1];
      if (shapes.points[first + 1] - shapes.points[first] < 4) continue;
      const box: Block['box'] = [shapes.boxes[p * 4] * k + x0, shapes.boxes[p * 4 + 1] * k + z0, shapes.boxes[p * 4 + 2] * k + x0, shapes.boxes[p * 4 + 3] * k + z0];
      if (!near(box)) continue;
      const tags = layer.feature(f).properties;
      if (tags.hide_3d === true || tags.hide_3d === 'true') continue;
      const base = Math.max(0, Number(tags.render_min_height ?? tags.min_height ?? 0) || 0);
      const height = Number(tags.render_height ?? tags.height) || 5;
      const rings: Pt[][] = [];
      for (let r = first; r < last; r++) rings.push(outlinePoints(shapes, r).map((q): Pt => [q.x * k + x0, q.y * k + z0]));
      out.push({ id: dx || dy ? null : `${f}:${p - shapes.polygons[f]}`, rings, box, height, base });
    }
  }
  return out;
}

type Ray = { p: Pt; n: Pt; /** the side it starts from: 0, 2 the long ones, 1, 3 the ends, -1 a corner */ side: number; /** along the side from its middle, m */ u: number };

/** Rays outward from a rounded box, and what lies between each and the next. */
function raysRound(box: Box, scale: number, corner: number) {
  const rays: Ray[] = [], kinds: SectorKind[] = [], masts: number[] = [];
  const hl = box.length / 2, hw = box.width / 2;
  const at = (u: number, v: number): Pt => [box.c[0] + (box.u[0] * u - box.u[1] * v) * scale, box.c[1] + (box.u[1] * u + box.u[0] * v) * scale];
  const way = (a: number): Pt => [box.u[0] * Math.cos(a) - box.u[1] * Math.sin(a), box.u[1] * Math.cos(a) + box.u[0] * Math.sin(a)];
  const add = (p: Pt, n: Pt, side: number, u: number, kind: SectorKind) => { rays.push({ p, n, side, u }); kinds.push(kind); };
  for (let q = 0; q < 4; q++) {
    // the four sides in order round the field, starting with the long one at +v
    const angle = Math.PI / 2 + q * Math.PI / 2, n = way(angle);
    const run = (q % 2 ? hw : hl) - corner, out = q % 2 ? hl : hw;
    const dir = angle + Math.PI / 2;
    const point = (s: number): Pt => at(Math.cos(angle) * out + Math.cos(dir) * s, Math.sin(angle) * out + Math.sin(dir) * s);
    const blocks = Math.max(1, Math.round((run - GATE_HALF) / 10)), step = (run - GATE_HALF) / blocks;
    const stair = Math.min(1.5, step * 0.3);
    for (let i = 0; i < blocks; i++) {
      add(point(-run + i * step), n, q, -run + i * step, 'aisle');
      add(point(-run + i * step + stair), n, q, -run + i * step + stair, 'seat');
    }
    add(point(-GATE_HALF), n, q, -GATE_HALF, 'gate');
    for (let i = 0; i < blocks; i++) {
      add(point(GATE_HALF + i * step), n, q, GATE_HALF + i * step, 'seat');
      add(point(GATE_HALF + (i + 1) * step - stair), n, q, GATE_HALF + (i + 1) * step - stair, 'aisle');
    }
    // the corner after this side, a quarter circle in three blocks
    const turn = [Math.cos(angle) * (out - corner) + Math.cos(dir) * run, Math.sin(angle) * (out - corner) + Math.sin(dir) * run];
    for (let i = 0; i < 3; i++) for (const [t, kind] of [[0, 'seat'], [0.3, 'seat'], [0.6, 'seat'], [0.9, 'aisle']] as const) {
      const a = angle + (i + t) / 3 * Math.PI / 2;
      if (i === 1 && t === 0.6) masts.push(rays.length);
      add(at(turn[0] + Math.cos(a) * corner, turn[1] + Math.sin(a) * corner), way(a), -1, 0, kind);
    }
  }
  return { rays, kinds, masts };
}

/** Where a ray is inside a polygon, as pairs of distances (true m). */
function crossings(ray: Ray, rings: Pt[][], scale: number, limit: number): [number, number][] {
  const cuts: number[] = inPolygon(ray.p[0], ray.p[1], rings) ? [0] : [];
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], det = ray.n[0] * ez - ray.n[1] * ex;
    if (Math.abs(det) < 1e-12) continue;
    const px = a[0] - ray.p[0], pz = a[1] - ray.p[1];
    const t = (px * ez - pz * ex) / det, s = (px * ray.n[1] - pz * ray.n[0]) / det;
    if (t > 0 && s >= 0 && s < 1) cuts.push(t / scale);
  }
  cuts.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i < cuts.length; i += 2) if (cuts[i] < limit) out.push([cuts[i], cuts[i + 1] ?? limit]);
  return out;
}

export type PlanOptions = {
  span: number;
  /** true metres a mercator metre is at this z: the same in both tiles a stadium stands in */
  metersAt: (z: number) => number;
  /** a street for cars here: it passes under the stand, or the stand stops short of it */
  streetAt?: (x: number, z: number) => boolean;
  /** the same for the neighbouring tile: from its corner on the map, so both choose one colour */
  corner: Pt;
};

/**
 * The stadiums in and near this tile. All of it follows from the sources round the stadium,
 * so the tiles it is cut across plan the same stands, and each draws its own sectors.
 */
export function planStadiums(sources: StadiumSource[], options: PlanOptions): Stadium[] {
  const { span, metersAt, streetAt, corner } = options;
  const grounds = readAreas(sources, span, cls => cls === 'stadium');
  const pitches = readAreas(sources, span, cls => cls === 'pitch');
  // (most tiles have no field big enough for a stand: no building is read for them)
  if (!grounds.length && !pitches.some(p => p.box.length * metersAt(p.box.c[1]) > 75)) return [];
  const tracks = readAreas(sources, span, cls => cls === 'track');
  const reach = 420;
  const nearTile = ([x, z]: Pt) => x > -reach && z > -reach && x < span + reach && z < span + reach;
  const fieldsNear = [...grounds, ...pitches.filter(p => p.box.length * metersAt(p.box.c[1]) > 75)].filter(a => nearTile(a.box.c));
  if (!fieldsNear.length) return [];
  const blocks = readBlocks(sources, span, box => fieldsNear.some(({ box: b }) =>
    box[2] > b.c[0] - reach && box[0] < b.c[0] + reach && box[3] > b.c[1] - reach && box[1] < b.c[1] + reach));

  const out: Stadium[] = [];
  const used = new Set<Area>();
  const place = (candidates: Block[], pitch: Area | null, holes: boolean, ground: Area | null) => {
    let field: Box | null = pitch?.box ?? null;
    let round = false;
    const scaleOf = (c: Pt) => metersAt(c[1]);
    // a running track round the field: the stands stand outside it
    const within = field ? field.c : ground!.box.c;
    const metres = scaleOf(within);
    const track = tracks.filter(t => dist(t.box.c, within) * metres < 25 && t.box.length * metres > 60 && (!field || t.box.length > field.length))
      .sort((a, b) => b.box.length - a.box.length)[0];
    if (track) { field = track.box; round = true; }
    if (!field && holes) {
      // no field on the map: the ring's own courtyard is one
      let best = 0;
      for (const block of candidates) for (const hole of block.rings.slice(1)) {
        const box = boxOf(convexHull(hole)), area = ringArea(hole);
        if (box && area > best && box.length * metres >= 60 && box.width * metres >= 35) {
          best = area;
          field = { ...box, length: box.length - 8 / metres, width: box.width - 8 / metres };
        }
      }
    }
    if (!field) return;
    const scale = 1 / metres;
    const box: Box = { c: field.c, u: field.u, length: field.length * metres, width: field.width * metres };
    if (box.length < 45 || box.width < 25 || box.length > 260) return;
    // the tiles on both sides must start from the same end of the field
    if (box.u[0] < -1e-9 || (Math.abs(box.u[0]) <= 1e-9 && box.u[1] < 0)) box.u = [-box.u[0], -box.u[1]];
    const cut = clamp(round ? box.width / 2 - GATE_HALF - 3 : 6, 1, Math.min(box.length, box.width) / 2 - GATE_HALF - 3);
    const { rays, kinds, masts } = raysRound(box, scale, cut);
    const count = rays.length;
    const limit = REACH + MAX_DEPTH * 2;

    type Hit = { from: number; to: number; blocks: Block[] } | null;
    const hitsOf = (list: Block[]): Hit[] => rays.map(ray => {
      const runs: { a: number; b: number; block: Block }[] = [];
      for (const block of list) for (const [a, b] of crossings(ray, block.rings, scale, limit)) runs.push({ a, b, block });
      runs.sort((p, q) => p.a - q.a);
      let hit: Hit = null;
      for (const { a, b, block } of runs) {
        if (!hit) {
          if (a > REACH) break;
          hit = { from: a, to: b, blocks: [block] };
        } else if (a <= hit.to + 6) {
          hit.to = Math.max(hit.to, b); hit.blocks.push(block);
        } else break;
      }
      return hit;
    });
    const share = (hits: Hit[]) => hits.filter(h => h && h.to - Math.max(h.from, MARGIN) >= 6).length / count;
    // an arch or a tower over the stadium says nothing of its stands
    const mass = candidates.filter(b => b.height <= 75);
    // the stands themselves rather than the low podium they stand on
    let hits = hitsOf(mass.filter(b => b.height >= 12));
    if (share(hits) < 0.6) hits = hitsOf(mass);
    const stands: Stand[] = [];
    const replaced = new Set<string>();
    const take = (hit: Hit) => { for (const block of hit?.blocks ?? []) if (block.id) replaced.add(block.id); };
    const ends = (from: number[], to: number[]) => ({
      inner: rays.map((r, i): Pt => [r.p[0] + r.n[0] * from[i] * scale, r.p[1] + r.n[1] * from[i] * scale]),
      outer: rays.map((r, i): Pt => [r.p[0] + r.n[0] * to[i] * scale, r.p[1] + r.n[1] * to[i] * scale]),
    });
    const bowl = (from: number, to: number[]) => {
      const valid = to.map(d => d - from >= 5);
      // a gap of a ray or two is a stair or a notch in the outline
      for (let i = 0; i < count; i++) if (!valid[i]) {
        const before = [1, 2].find(d => valid[(i + count - d) % count]), after = [1, 2].find(d => valid[(i + d) % count]);
        if (before && after) to[i] = (to[(i + count - before) % count] + to[(i + after) % count]) / 2;
      }
      const there = to.map(d => d - from >= 5);
      for (let pass = 0; pass < 2; pass++) {
        const old = to.slice();
        for (let i = 0; i < count; i++) {
          const a = (i + count - 1) % count, b = (i + 1) % count;
          if (there[i] && there[a] && there[b]) to[i] = (old[a] + old[i] * 2 + old[b]) / 4;
        }
      }
      const foot = to.map(d => Math.max(from, d - MAX_DEPTH));
      const depth = median(to.map((d, i) => d - foot[i]).filter((_, i) => there[i]));
      const high = standHeight(depth);
      const low = high >= TALL ? 1.3 : 0.7;
      stands.push({ ...ends(foot, to), closed: true, bowl: true, low, high, masts: high >= TALL ? masts : [],
        steps: high >= TALL ? clamp(Math.round((high - low) / 1.15), 6, 22) : clamp(Math.round((high - low) / 0.65), 4, 10),
        kinds: kinds.map((kind, i) => there[i] && there[(i + 1) % count] ? kind : 'open') });
    };
    /** Runs of rays into separate stands; `kept` tells which sectors stand. */
    const rows = (from: number[], to: number[], kept: boolean[]) => {
      const start = kept.findIndex((k, i) => k && !kept[(i + count - 1) % count]);
      if (start < 0) return;
      for (let i = 0; i < count; i++) {
        const first = (start + i) % count;
        if (!kept[first]) continue;
        const list: number[] = [first];
        while (i + 1 < count && kept[(start + i + 1) % count]) { i++; list.push((start + i) % count); }
        if (list.length < 2) continue;
        // straight rows, whatever notches and slanting ends the building's outline has
        const near = median(list.map(k => from[k])), far = median(list.map(k => to[k]));
        const { inner, outer } = ends(rays.map(() => near), rays.map(() => Math.max(far, near + 3.2)));
        const high = standHeight(far - near), low = Math.min(0.7, high * 0.4);
        stands.push({ inner: list.map(k => inner[k]), outer: list.map(k => outer[k]), closed: false, bowl: false, masts: [],
          low, high, steps: clamp(Math.round((high - low) / 0.6), 3, 14), kinds: list.slice(0, -1).map(k => kinds[k] === 'gate' ? 'seat' : kinds[k]) });
      }
    };

    if (share(hits) >= 0.6) {
      const from = clamp(median(hits.flatMap(h => h ? [h.from] : [])), MARGIN, MARGIN + 6);
      hits.forEach(take);
      bowl(from, hits.map(h => h ? h.to : 0));
    } else if (ground) {
      // long buildings beside the field: each a stand of its own, if it has a stand's proportions
      const from = hits.map(h => h ? Math.max(h.from, MARGIN) : 0), to = hits.map(h => h ? Math.min(h.to, h.from + 40) : 0);
      const fits = hits.map((h, i) => !!h && h.from <= 20 && to[i] - from[i] >= 3.5 && h.to - h.from <= 24);
      const kept: boolean[] = new Array(count).fill(false);
      for (let i = 0; i < count; i++) {
        if (!fits[i] || fits[(i + count - 1) % count]) continue;
        const list: number[] = [];
        for (let k = 0; k < count && fits[(i + k) % count]; k++) list.push((i + k) % count);
        let length = 0;
        for (let k = 1; k < list.length; k++) length += dist(rays[list[k]].p, rays[list[k - 1]].p) / scale;
        if (length >= 20) for (const k of list) { kept[k] = true; take(hits[k]); }
      }
      if (kept.some(Boolean)) rows(from, to, kept);
      else if (box.length >= 60) {
        // nothing built: how much of the stadium's own ground is free beyond the field's edge
        const everything = blocks;
        const free = rays.map(ray => {
          let room = Math.max(0, ...ground.rings.flatMap(ring => crossings(ray, [ring], scale, limit).filter(([a]) => a < 1).map(([, b]) => b)));
          for (const block of everything) for (const [a] of crossings(ray, block.rings, scale, limit)) room = Math.min(room, a - 2);
          for (let d = 2; streetAt && d < room; d += 1.5) if (streetAt(ray.p[0] + ray.n[0] * d * scale, ray.p[1] + ray.n[1] * d * scale)) room = d - 3;
          return room;
        });
        const others = pitches.filter(p => p !== pitch && p.box.length * metres > 60 && dist(p.box.c, field!.c) * metres > 30 && ground.rings.some(r => inRing(...p.box.c, r)));
        if (!others.length && free.filter(d => d >= 28).length >= count * 0.85) bowl(MARGIN + 2, free.map(d => Math.min(d - 2, 48)));
        else {
          const from = rays.map(() => MARGIN), kept: boolean[] = new Array(count).fill(false), to = rays.map(() => 0);
          for (const side of [0, 2]) {
            const list = rays.flatMap((ray, i) => ray.side === side && Math.abs(ray.u) <= box.length * 0.36 ? [i] : []);
            const depth = Math.min(9, Math.min(...list.map(i => free[i])) - 1.5 - MARGIN);
            if (list.length < 3 || depth < 3.2) continue;
            for (const i of list) { kept[i] = true; to[i] = MARGIN + depth; }
          }
          rows(from, to, kept);
        }
      }
    }
    if (!stands.length) return;
    // a street through a stand: under the seats of a tall one, through a gap in a low one
    for (const stand of stands) for (let i = 0; i < stand.kinds.length; i++) {
      const j = (i + 1) % stand.inner.length;
      const a = mix(stand.inner[i], stand.inner[j], 0.5), b = mix(stand.outer[i], stand.outer[j], 0.5);
      if (stand.kinds[i] === 'open') continue;
      if (streetAt) for (let t = 0.05; t < 1; t += 0.1) if (streetAt(...mix(a, b, t))) { stand.kinds[i] = 'gate'; break; }
      if (stand.kinds[i] === 'gate' && stand.high < TALL) stand.kinds[i] = 'open';
    }
    const mixed = Math.imul(Math.round((corner[0] + field.c[0]) / 40), 0x9e3779b1) ^ Math.imul(Math.round((corner[1] - field.c[1]) / 40), 0x85ebca77);
    const seed = Math.imul(mixed ^ (mixed >>> 15), 0x2c1b3c6d) >>> 8;
    const inner = round ? { length: box.length - 70, width: box.width - 20 } : box;
    out.push({ centre: field.c, scale, seed, stands, replaced,
      field: pitch ? null : { c: field.c, u: box.u, length: Math.min(105, inner.length), width: Math.min(68, inner.width) },
      area: stands.map(stand => stand.bowl ? stand.outer : [...stand.inner, ...stand.outer.slice().reverse()]) });
  };

  for (const ground of grounds) {
    if (!nearTile(ground.box.c)) continue;
    const metres = metersAt(ground.box.c[1]);
    const contains = (x: number, z: number) => ground.rings.some(ring => inRing(x, z, ring));
    const edge = 3 / metres;
    // (every corner of every house of nine tiles is asked, and hardly one is near the ground: the
    // box round it answers for the rest. A hair to spare, for what rounding could decide)
    let west = Infinity, north = Infinity, east = -Infinity, south = -Infinity;
    for (const ring of ground.rings) for (const p of ring) {
      west = Math.min(west, p[0]); east = Math.max(east, p[0]);
      north = Math.min(north, p[1]); south = Math.max(south, p[1]);
    }
    const reach = edge + 1e-3;
    const touches = (p: Pt) => {
      const x = p[0], z = p[1];
      if (x < west - reach || x > east + reach || z < north - reach || z > south + reach) return false;
      return contains(x, z) || contains(x + edge, z) || contains(x - edge, z) || contains(x, z + edge) || contains(x, z - edge);
    };
    const own = pitches.filter(p => contains(...p.box.c)).sort((a, b) => b.box.length * b.box.width - a.box.length * a.box.width);
    own.forEach(p => used.add(p));
    const main = own[0] && own[0].box.length * metres >= 45 ? own[0] : null;
    const [cx, cz] = (main ?? ground).box.c;
    const mine = blocks.filter(block => {
      const ring = block.rings[0];
      // (the building is often drawn wider than the stadium's ground)
      return ring.filter(touches).length >= ring.length * 0.6 || block.rings.slice(1).some(hole => inRing(cx, cz, hole) && ringArea(hole) * metres ** 2 > 3000);
    });
    place(mine, main, true, ground);
  }
  // a ring building with a full-size field in its courtyard, and no stadium on the map
  for (const pitch of pitches) {
    const metres = metersAt(pitch.box.c[1]), [x, z] = pitch.box.c;
    if (used.has(pitch) || !nearTile(pitch.box.c) || pitch.box.length * metres < 75 || pitch.box.width * metres < 45) continue;
    const ring = blocks.find(b => b.rings.slice(1).some(hole => inRing(x, z, hole) && pitch.box.length * pitch.box.width > ringArea(hole) * 0.45));
    if (!ring) continue;
    used.add(pitch);
    place(blocks.filter(b => b === ring || b.rings[0].every(([a, c]) => inRing(a, c, ring.rings[0]))), pitch, false, null);
  }
  return out;
}

/** How far from the middle the stands of a stadium go at most: measured once, asked for every house. */
const areaReaches = new WeakMap<Stadium, number>();
function areaReach(stadium: Stadium) {
  let reach = areaReaches.get(stadium);
  if (reach === undefined) {
    reach = 0;
    for (const area of stadium.area) for (const p of area) reach = Math.max(reach, dist(p, stadium.centre));
    areaReaches.set(stadium, reach);
  }
  return reach;
}

/** Does a stand take this building part's place? `ring` in tile-local mercator metres. */
export function standsReplace(stadiums: Stadium[], id: string, ring: Pt[]) {
  return stadiums.some(stadium => {
    if (stadium.replaced.has(id)) return true;
    const pad = 2.5 * stadium.scale, reach = areaReach(stadium) + pad + 1e-3;
    return stadium.area.some(area => {
      let inside = 0;
      for (const p of ring) {
        // (parts along the rim reach a little past the smoothed outline)
        const x = p[0], z = p[1], d = dist(p, stadium.centre), t = d > pad ? 1 - pad / d : 1;
        if (d > reach) continue; // most of a tile's houses: past every corner of the stands
        if (inRing(stadium.centre[0] + (x - stadium.centre[0]) * t, stadium.centre[1] + (z - stadium.centre[1]) * t, area)) inside++;
      }
      return inside >= ring.length * 0.7;
    });
  });
}

const CONCRETE: Rgb = [216, 208, 194], STONE: Rgb = [194, 186, 172], DARK: Rgb = [74, 80, 92], STEEL: Rgb = [150, 156, 164], LAMP: Rgb = [250, 244, 222];
/** the seats, and the band along the rim */
const SEATS: [Rgb, Rgb][] = [
  [[86, 138, 190], [232, 226, 210]], [[200, 96, 80], [240, 224, 196]], [[222, 172, 84], [120, 142, 168]],
  [[92, 164, 156], [238, 230, 206]], [[152, 118, 170], [236, 214, 160]], [[110, 156, 108], [240, 226, 190]],
];
const shade = (c: Rgb, f: number): Rgb => [Math.round(c[0] * f), Math.round(c[1] * f), Math.round(c[2] * f)];

/** The stands' mesh and collision footprints: the sectors whose middle is in this tile. */
export function buildStands(stadiums: Stadium[], span: number, groundAt: (x: number, z: number) => number): { mesh: StandMesh | null; footprints: StandFootprint[] } {
  const positions: number[] = [], ground: number[] = [], colors: number[] = [], index: number[] = [];
  const footprints: StandFootprint[] = [];
  type Corner = [number, number, number, number]; // x, z, ground, y
  /** A flat face, its front toward (nx, ny, nz). */
  const quad = (a: Corner, b: Corner, c: Corner, d: Corner, rgb: Rgb, n: [number, number, number]) => {
    const first = ground.length;
    for (const [x, z, g, y] of [a, b, c, d]) { positions.push(x, y, z); ground.push(g); colors.push(...rgb); }
    const p = (q: Corner) => [q[0], q[2] + q[3], q[1]];
    const [p0, p1, p2, p3] = [a, b, c, d].map(p);
    const ux = p2[0] - p0[0], uy = p2[1] - p0[1], uz = p2[2] - p0[2], vx = p3[0] - p1[0], vy = p3[1] - p1[1], vz = p3[2] - p1[2];
    const front = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] > 0;
    if (front) index.push(first, first + 1, first + 2, first, first + 2, first + 3);
    else index.push(first, first + 2, first + 1, first, first + 3, first + 2);
  };
  for (const { stands, scale, seed, centre } of stadiums) {
    const [seats, accent] = SEATS[seed % SEATS.length];
    for (const stand of stands) {
      const { inner, outer, kinds, low, high, steps, bowl } = stand;
      const n = inner.length, tall = high >= TALL;
      // one level for the whole stand: the ground along its foot, the higher quarter of it
      const feet = inner.map(([x, z]) => groundAt(x, z)).filter(Number.isFinite).sort((a, b) => a - b);
      if (!feet.length) continue;
      const level = feet[Math.floor((feet.length - 1) * 0.75)];
      const rim = high + (tall ? 1.3 : 0.9);
      const plane = (t: number) => low + (high - low) * t;
      const row = (j: number) => plane((j + 0.5) / steps);
      // the first row with the gateway's beam under it
      const over = Math.min(steps - 1, Math.max(0, Math.ceil(((GATE_HEIGHT + 0.7 - low) / (high - low)) * steps - 0.5)));
      const kindAt = (i: number): SectorKind => stand.closed ? kinds[(i + n) % n] : kinds[i] ?? 'open';
      for (let i = 0; i < kinds.length; i++) {
        const kind = kinds[i];
        if (kind === 'open') continue;
        const j = (i + 1) % n;
        const a0 = inner[i], a1 = inner[j], b0 = outer[i], b1 = outer[j];
        const mx = (a0[0] + a1[0] + b0[0] + b1[0]) / 4, mz = (a0[1] + a1[1] + b0[1] + b1[1]) / 4;
        if (mx < 0 || mz < 0 || mx >= span || mz >= span) continue;
        const gate = kind === 'gate', first = gate ? over : 0;
        const along = dist(b0, b1) || 1;
        // out from the field, square to the rim
        let nx = (b1[1] - b0[1]) / along, nz = -(b1[0] - b0[0]) / along;
        if ((mix(b0, b1, 0.5)[0] - mix(a0, a1, 0.5)[0]) * nx + (mix(b0, b1, 0.5)[1] - mix(a0, a1, 0.5)[1]) * nz < 0) { nx = -nx; nz = -nz; }
        const at = (p: Pt, y: number): Corner => [p[0], p[1], level, y];
        const foot = (p: Pt, deep: number): Corner => [p[0], p[1], Math.min(level + 1, groundAt(p[0], p[1])), -deep];
        const stair = kind === 'aisle';
        for (let s = first; s < steps; s++) {
          const t0 = s / steps, t1 = (s + 1) / steps, y = row(s);
          const p0 = mix(a0, b0, t0), p1 = mix(a1, b1, t0), q0 = mix(a0, b0, t1), q1 = mix(a1, b1, t1);
          // a level gangway half-way up a tall stand, and the upper tier lighter
          const walk = tall && s === Math.floor(steps * 0.55);
          const top: Rgb = stair || walk ? CONCRETE : tall && s > steps * 0.55 ? shade(seats, 1.1).map(c => Math.min(255, c)) as Rgb : seats;
          quad(at(p0, y), at(p1, y), at(q1, y), at(q0, y), top, [0, 1, 0]);
          const riser: Rgb = s === first ? CONCRETE : shade(top, stair || walk ? 0.86 : 0.78);
          if (s === first) {
            const beam = gate ? [at(p0, GATE_HEIGHT), at(p1, GATE_HEIGHT)] : [foot(p0, 1.5), foot(p1, 1.5)];
            quad(beam[0], beam[1], at(p1, y), at(p0, y), gate ? accent : riser, [-nx, 0, -nz]);
          } else quad(at(p0, row(s - 1)), at(p1, row(s - 1)), at(p1, y), at(p0, y), riser, [-nx, 0, -nz]);
        }
        // the parapet behind the last row, and the outside
        quad(at(b0, row(steps - 1)), at(b1, row(steps - 1)), at(b1, rim), at(b0, rim), CONCRETE, [-nx, 0, -nz]);
        const band = tall ? 1.8 : 0.5;
        const wall = (y0: number, y1: number, rgb: Rgb) => quad(at(b0, y0), at(b1, y0), at(b1, y1), at(b0, y1), rgb, [nx, 0, nz]);
        let y = gate ? GATE_HEIGHT : Math.min(GATE_HEIGHT, rim - band);
        if (!gate) quad(foot(b0, 3), foot(b1, 3), at(b1, y), at(b0, y), STONE, [nx, 0, nz]);
        else { wall(y, y + 1.4, accent); y += 1.4; }
        // open galleries behind the seats, storey by storey
        while (tall && y + 4.4 < rim - band) {
          wall(y, y + 1.5, CONCRETE);
          wall(y + 1.5, y + 3.7, DARK);
          y += 3.7;
        }
        if (y < rim - band) wall(y, rim - band, CONCRETE);
        wall(rim - band, rim, accent);
        if (gate) {
          const p0 = mix(a0, b0, over / steps), p1 = mix(a1, b1, over / steps);
          quad(at(p0, GATE_HEIGHT), at(p1, GATE_HEIGHT), at(b1, GATE_HEIGHT), at(b0, GATE_HEIGHT), STONE, [0, -1, 0]);
        }
        // the stand's ends, and the walls of the gateways
        for (const [here, far, next, flip] of [[a0, b0, kindAt(i - 1), 1], [a1, b1, kindAt(j === 0 && stand.closed ? 0 : i + 1), -1]] as const) {
          if (next !== 'open' && (gate || next !== 'gate')) continue;
          const side = flip > 0 ? [a0[0] - a1[0] + b0[0] - b1[0], a0[1] - a1[1] + b0[1] - b1[1]] : [a1[0] - a0[0] + b1[0] - b0[0], a1[1] - a0[1] + b1[1] - b0[1]];
          for (let s = first; s < steps; s++) {
            const p = mix(here, far, s / steps), q = mix(here, far, (s + 1) / steps), y = next === 'gate' ? Math.min(row(s), row(over)) : row(s);
            quad(gate ? at(p, GATE_HEIGHT) : foot(p, 1.5), gate ? at(q, GATE_HEIGHT) : foot(q, 1.5), at(q, y), at(p, y), STONE, [side[0], 0, side[1]]);
          }
        }
        // ribs up the outside of a tall stand, at the stairs
        if (tall && (stair || gate)) for (const p of gate ? [b0, b1] : [b0]) {
          const tx = -nz * 0.55 * scale, tz = nx * 0.55 * scale, ox = nx * 1.1 * scale, oz = nz * 1.1 * scale;
          const l: Pt = [p[0] - tx, p[1] - tz], r: Pt = [p[0] + tx, p[1] + tz], fl: Pt = [l[0] + ox, l[1] + oz], fr: Pt = [r[0] + ox, r[1] + oz];
          quad(foot(fl, 3), foot(fr, 3), at(fr, rim), at(fl, rim), CONCRETE, [nx, 0, nz]);
          quad(foot(l, 3), foot(fl, 3), at(fl, rim), at(l, rim), STONE, [-tx, 0, -tz]);
          quad(foot(r, 3), foot(fr, 3), at(fr, rim), at(r, rim), STONE, [tx, 0, tz]);
          quad(at(l, rim), at(r, rim), at(fr, rim), at(fl, rim), CONCRETE, [0, 1, 0]);
        }
        if (bowl && stand.masts.includes(i)) {
          // a floodlight over the rim, turned to the middle of the field
          const dx = centre[0] - b0[0], dz = centre[1] - b0[1], d = Math.hypot(dx, dz) || 1, fx = dx / d, fz = dz / d;
          const top = rim + 11;
          const post = (w: number, deep: number, y0: number, y1: number, rgb: Rgb, face: Rgb) => {
            const c = (u: number, v: number, y: number): Corner => at([b0[0] + (-fz * u + fx * v) * scale, b0[1] + (fx * u + fz * v) * scale], y);
            quad(c(-w, deep, y0), c(w, deep, y0), c(w, deep, y1), c(-w, deep, y1), face, [fx, 0, fz]);
            quad(c(-w, 0, y0), c(w, 0, y0), c(w, 0, y1), c(-w, 0, y1), rgb, [-fx, 0, -fz]);
            for (const s of [-1, 1]) quad(c(s * w, 0, y0), c(s * w, deep, y0), c(s * w, deep, y1), c(s * w, 0, y1), rgb, [-fz * s, 0, fx * s]);
            quad(c(-w, 0, y1), c(w, 0, y1), c(w, deep, y1), c(-w, deep, y1), rgb, [0, 1, 0]);
            quad(c(-w, 0, y0), c(w, 0, y0), c(w, deep, y0), c(-w, deep, y0), rgb, [0, -1, 0]);
          };
          post(0.45, 0.9, high - 1, top, STEEL, STEEL);
          post(3.6, 1, top, top + 3.4, STEEL, LAMP);
        }
        const t = gate ? over / steps : 0;
        const f0 = mix(a0, b0, t), f1 = mix(a1, b1, t);
        const away = (p: Pt) => Math.abs((p[0] - b0[0]) * nx + (p[1] - b0[1]) * nz) / scale;
        footprints.push({ ring: [f0, f1, b1, b0], eaves: plane(t), peak: high, ridge: [b0, b1], half: Math.max(0.5, (away(f0) + away(f1)) / 2),
          base: gate ? GATE_HEIGHT : 0, crest: level });
      }
    }
  }
  if (!index.length) return { mesh: null, footprints };
  const p = new Float32Array(positions), g = new Float32Array(ground);
  const Index = surfaceIndexType(g.length);
  return { mesh: { positions: p, ground: g, colors: new Uint8Array(colors), index: new Index(index), bounds: surfaceBounds(p, g) }, footprints };
}
