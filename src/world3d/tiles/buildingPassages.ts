import { classifyRings, type VectorTile } from '@mapbox/vector-tile';
import { isPedestrian, roadStyle } from './roadStyle.ts';

/** a passage through a building is short: a longer "tunnel" is a real one */
const PASSAGE_MAX_M = 80;
/** too short for a tunnel under anything: two streets that meet with a tag between them */
const STUB_MAX_M = 12;

type Ring = { x: number; y: number }[];
type Footprint = { ring: Ring; x0: number; y0: number; x1: number; y1: number };

function street(p: Record<string, unknown>) {
  const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
  return !isPedestrian(cls, sub) && !!roadStyle(cls, sub, Number(p.ramp) === 1);
}

/** Interior intersection of two polylines. A vertex inside either polyline
 * counts, but a street meeting a portal or ending there does not. */
function crosses(line: Ring, road: Ring, n: number) {
  const c = road[n - 1], d = road[n], ex = d.x - c.x, ey = d.y - c.y;
  for (let j = 1; j < line.length; j++) {
    const a = line[j - 1], b = line[j], dx = b.x - a.x, dy = b.y - a.y;
    const det = dx * ey - dy * ex;
    if (!det) continue;
    const t = ((c.x - a.x) * ey - (c.y - a.y) * ex) / det;
    const u = ((c.x - a.x) * dy - (c.y - a.y) * dx) / det;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && (j > 1 || t > 0) && (j < line.length - 1 || t < 1)
        && (n > 1 || u > 0) && (n < road.length - 1 || u < 1)) return true;
  }
  return false;
}

/** Sometimes only the lower road is tagged. Require mapped streets at
 * both portals and a crossing strictly between them. Index just the short
 * candidate passages, so a busy tile needs only one scan of its streets. */
function findUnderpasses(roads: VectorTile['layers'][string], candidates: Map<number, Ring[]>, open: Set<number>) {
  if (!candidates.size) return;
  const cells = new Map<number, Ring[]>(), crossed = new Set<Ring>();
  const key = (p: Ring[number]) => p.y * 65536 + p.x;
  const portals = new Set<number>();
  const visit = (line: Ring, i: number, fn: (cell: number) => void) => {
    const a = line[i - 1], b = line[i];
    for (let x = Math.floor(Math.min(a.x, b.x) / 128); x <= Math.floor(Math.max(a.x, b.x) / 128); x++)
      for (let y = Math.floor(Math.min(a.y, b.y) / 128); y <= Math.floor(Math.max(a.y, b.y) / 128); y++) fn(y * 65536 + x);
  };
  for (const lines of candidates.values()) for (const line of lines) {
    portals.add(key(line[0])); portals.add(key(line[line.length - 1]));
    for (let i = 1; i < line.length; i++) visit(line, i, cell => {
      const bucket = cells.get(cell) ?? [];
      if (bucket.at(-1) !== line) bucket.push(line);
      cells.set(cell, bucket);
    });
  }
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i);
    if (f.type !== 2 || (f.properties.brunnel === 'tunnel' && !open.has(i)) || !street(f.properties)) continue;
    for (const road of f.loadGeometry()) {
      for (const p of road) portals.delete(key(p));
      for (let n = 1; n < road.length; n++) visit(road, n, cell => {
        for (const line of cells.get(cell) ?? []) if (!crossed.has(line) && crosses(line, road, n)) crossed.add(line);
      });
    }
  }
  for (const [i, lines] of candidates) {
    if (!lines.every(l => crossed.has(l) && !portals.has(key(l[0])) && !portals.has(key(l[l.length - 1])))) candidates.delete(i);
  }
}

function inside(x: number, y: number, ring: Ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/**
 * A road through a building (OSM tunnel=building_passage: a gateway through a block, a road under a
 * house on posts) comes in the tiles as `brunnel: tunnel`, like a real tunnel, and was left out: the
 * road stopped at both walls. A short one that is not underground (no negative `layer`), runs under a
 * building and joins other roads at both ends (a ramp into a garage ends inside) is a road at ground
 * level: its `brunnel` goes (a footway only needs to be short and under a building), so everything that reads the tile (road mesh, traffic, spawn) takes it as a street. `tileMeters`: the tile's width in metres.
 * So is a stub of a few metres between two streets with nothing over it: left out, it was a hole in
 * the road with the kerbs turning round both ends.
 * Also recognize short road underpasses, keeping them on a separate level.
 * Patches the layer's `feature()` in place for all consumers.
 */
export function openBuildingPassages(vt: VectorTile, tileMeters: number) {
  const roads = vt.layers.transportation, houses = vt.layers.building;
  if (!roads) return;
  const metres = tileMeters / roads.extent;
  let footprints: Footprint[] | null = null;
  let joints: Map<string, Set<string>> | null = null;
  const open = new Set<number>();
  const underpasses = new Map<number, Ring[]>();
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i), p = f.properties;
    if (f.type !== 2 || p.brunnel !== 'tunnel') continue;
    // the tiles merge ways of the same kind into one feature: each part is a way of its own
    const lines = f.loadGeometry().filter((line) => line.length > 1);
    if (!lines.length || lines.some(line => length(line) * metres > PASSAGE_MAX_M)) continue;
    if (houses && !(Number(p.layer) < 0)) {
      footprints ??= collect(houses, roads.extent / houses.extent);
      if (p.class === 'path') {
        // Simplified footpaths often stop short. There are no garage ramps on foot.
        if (lines.some(line => isPassage(line, footprints!))) open.add(i);
      } else if (lines.every(line => isPassage(line, footprints!))) {
        joints ??= vertices(roads);
        if (lines.every((line, part) => joined(line[0], i, part, joints!, roads.extent)
          && joined(line[line.length - 1], i, part, joints!, roads.extent))) open.add(i);
      }
    }
    if (!open.has(i) && street(p)) underpasses.set(i, lines);
  }
  const stubs = [...underpasses].filter(([i, lines]) => !(Number(roads.feature(i).properties.layer) < 0)
    && lines.every(line => length(line) * metres <= STUB_MAX_M));
  findUnderpasses(roads, underpasses, open);
  // On the surface at both ends: a long tunnel can come cut into pieces as short.
  const surface = stubs.length ? vertices(roads, p => p.brunnel !== 'tunnel' && street(p)) : null;
  const stubbed = new Set<number>();
  for (const [i, lines] of stubs) {
    if (!underpasses.has(i) && lines.every((line, part) => meets(line[0], i, part, surface!) && meets(line[line.length - 1], i, part, surface!))) stubbed.add(i);
  }
  if (!open.size && !stubbed.size && !underpasses.size) return;
  const feature = roads.feature.bind(roads);
  roads.feature = (i: number) => {
    const f = feature(i);
    if (open.has(i)) {
      delete f.properties.brunnel;
      // Still a street, but the house over it keeps its outline.
      f.properties.passage = true;
    }
    if (stubbed.has(i)) delete f.properties.brunnel;
    if (underpasses.has(i)) {
      f.properties.brunnel = 'underpass';
      f.properties.layer = Math.min(-1, Number(f.properties.layer) || 0);
    }
    return f;
  };
}

function length(line: Ring) {
  let sum = 0;
  for (let k = 1; k < line.length; k++) sum += Math.hypot(line[k].x - line[k - 1].x, line[k].y - line[k - 1].y);
  return sum;
}

/** Short, and half way along it is under a building. */
function isPassage(line: Ring, footprints: Footprint[]) {
  const total = length(line);
  if (!total) return false;
  let left = total / 2;
  for (let k = 1; k < line.length; k++) {
    const d = Math.hypot(line[k].x - line[k - 1].x, line[k].y - line[k - 1].y);
    if (left <= d) {
      const t = d ? left / d : 0;
      const mx = line[k - 1].x + (line[k].x - line[k - 1].x) * t, my = line[k - 1].y + (line[k].y - line[k - 1].y) * t;
      return footprints.some((h) => mx >= h.x0 && mx <= h.x1 && my >= h.y0 && my <= h.y1 && inside(mx, my, h.ring));
    }
    left -= d;
  }
  return false;
}

/** a road end within this (tile units) of another road's point meets it */
const JOIN = 3;

/** Every road's points, by grid cell: which ways (feature:part) pass there. */
function vertices(roads: VectorTile['layers'][string], wanted = (_: Record<string, unknown>) => true) {
  const cells = new Map<string, Set<string>>();
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i);
    if (f.type !== 2 || !wanted(f.properties)) continue;
    f.loadGeometry().forEach((line, part) => { for (const pt of line) {
      const key = `${Math.floor(pt.x / JOIN)},${Math.floor(pt.y / JOIN)}`;
      let set = cells.get(key);
      if (!set) cells.set(key, set = new Set());
      set.add(`${i}:${part}`);
    } });
  }
  return cells;
}

/** Another road meets this end (or it runs off the tile, where we cannot tell: taken as met). */
function joined(end: { x: number; y: number }, self: number, part: number, cells: Map<string, Set<string>>, extent: number) {
  return end.x <= 0 || end.y <= 0 || end.x >= extent || end.y >= extent || meets(end, self, part, cells);
}

function meets(end: { x: number; y: number }, self: number, part: number, cells: Map<string, Set<string>>) {
  const cx = Math.floor(end.x / JOIN), cy = Math.floor(end.y / JOIN);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const set = cells.get(`${cx + dx},${cy + dy}`);
    if (set) for (const other of set) if (other !== `${self}:${part}`) return true;
  }
  return false;
}

function collect(houses: VectorTile['layers'][string], scale: number) {
  const out: Footprint[] = [];
  for (let i = 0; i < houses.length; i++) {
    const f = houses.feature(i);
    if (f.type !== 3) continue;
    for (const polygon of classifyRings(f.loadGeometry())) {
      const ring = polygon[0]?.map((pt) => ({ x: pt.x * scale, y: pt.y * scale }));
      if (!ring || ring.length < 3) continue;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const pt of ring) { x0 = Math.min(x0, pt.x); y0 = Math.min(y0, pt.y); x1 = Math.max(x1, pt.x); y1 = Math.max(y1, pt.y); }
      out.push({ ring, x0, y0, x1, y1 });
    }
  }
  return out;
}
