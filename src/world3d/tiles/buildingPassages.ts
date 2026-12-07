import { classifyRings, type VectorTile } from '@mapbox/vector-tile';

/** a passage through a building is short: a longer "tunnel" is a real one */
const PASSAGE_MAX_M = 80;

type Ring = { x: number; y: number }[];
type Footprint = { ring: Ring; x0: number; y0: number; x1: number; y1: number };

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
 * Patches the layer's `feature()` in place.
 */
export function openBuildingPassages(vt: VectorTile, tileMeters: number) {
  const roads = vt.layers.transportation, houses = vt.layers.building;
  if (!roads || !houses) return;
  const metres = tileMeters / roads.extent;
  const scale = roads.extent / houses.extent;
  let footprints: Footprint[] | null = null;
  let joints: Map<string, Set<string>> | null = null;
  const open = new Set<number>();
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i), p = f.properties;
    if (f.type !== 2 || p.brunnel !== 'tunnel') continue;
    if (p.layer != null && Number(p.layer) < 0) continue;
    // the tiles merge ways of the same kind into one feature: each part is a way of its own
    const lines = f.loadGeometry().filter((line) => line.length > 1);
    if (!lines.length) continue;
    footprints ??= collect(houses, scale);
    joints ??= vertices(roads);
    if (p.class === 'path') {
      // a footway under a house at ground level is a way through it (no ramps into garages on foot), and
      // the tiles' simplified footpaths often stop short of the next one: short and under a building will do
      if (lines.every((line) => length(line) * metres <= PASSAGE_MAX_M) && lines.some((line) => isPassage(line, metres, footprints!))) open.add(i);
    } else if (lines.every((line, part) => isPassage(line, metres, footprints!) && joined(line[0], i, part, joints!, roads.extent) && joined(line[line.length - 1], i, part, joints!, roads.extent))) open.add(i);
  }
  if (!open.size) return;
  const feature = roads.feature.bind(roads);
  roads.feature = (i: number) => {
    const f = feature(i);
    if (open.has(i)) delete f.properties.brunnel;
    return f;
  };
}

function length(line: Ring) {
  let sum = 0;
  for (let k = 1; k < line.length; k++) sum += Math.hypot(line[k].x - line[k - 1].x, line[k].y - line[k - 1].y);
  return sum;
}

/** Short, and half way along it is under a building. */
function isPassage(line: Ring, metres: number, footprints: Footprint[]) {
  const total = length(line);
  if (!total || total * metres > PASSAGE_MAX_M) return false;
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
function vertices(roads: VectorTile['layers'][string]) {
  const cells = new Map<string, Set<string>>();
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i);
    if (f.type !== 2) continue;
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
  if (end.x <= 0 || end.y <= 0 || end.x >= extent || end.y >= extent) return true;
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
