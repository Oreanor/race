import type { VectorTile } from '@mapbox/vector-tile';
import { isPedestrian, roadStyle } from './roadStyle.ts';
import { outlinesOf } from './tileReader.ts';

/** a passage through a building is short: a longer "tunnel" is a real one */
const PASSAGE_MAX_M = 80;
/** too short for a tunnel under anything: two streets that meet with a tag between them */
const STUB_MAX_M = 12;

type Ring = { x: number; y: number }[];
/** Is there a building over this point? */
type Covered = (x: number, y: number) => boolean;

function street(p: Record<string, unknown>) {
  const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
  return !isPedestrian(cls, sub) && !!roadStyle(cls, sub, Number(p.ramp) === 1);
}

/** A railway on a bridge crosses over the streets under it just as a street does. */
function railBridge(p: Record<string, unknown>) {
  return p.brunnel === 'bridge' && (p.class === 'rail' || p.class === 'transit');
}

/** The ground is never dug, so whatever goes over an underpass is lifted a whole storey, with every
 * road that meets it there: a farm track or a lane between rows of parked cars put a crossroads in
 * an open field on a dam. The greater road keeps its place and the lesser gives way: a street, a
 * lane or a track always, a larger road where a junction would be lifted. It crosses on the ground,
 * unless a motorway, a bridge or a railway goes over it. */
const RANK = ['track', 'service', 'minor', 'tertiary', 'secondary', 'primary', 'trunk'];
const STREET = RANK.indexOf('minor'), NEVER = Infinity;
/** how far (m) from the underpass a junction still rides up with the road over it */
const JUNCTION_REACH = 60;

function rank(p: Record<string, unknown>) {
  if (p.brunnel === 'bridge' || p.class === 'motorway') return NEVER;
  return Math.max(0, RANK.indexOf(String(p.class)));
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
 * both portals and a street or a railway bridge strictly between them. Index just the short
 * candidate passages, so a busy tile needs only one scan of its streets.
 * Returns those that cross on the ground instead. */
function findUnderpasses(roads: VectorTile['layers'][string], candidates: Map<number, Ring[]>, open: Set<number>, metres: number) {
  const level = new Set<number>();
  if (!candidates.size) return level;
  const cells = new Map<number, Ring[]>(), crossed = new Map<Ring, number>();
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
    const onRoad = street(f.properties), over = rank(f.properties);
    if (f.type !== 2 || (f.properties.brunnel === 'tunnel' && !open.has(i)) || (!onRoad && !railBridge(f.properties))) continue;
    for (const road of f.loadGeometry()) {
      if (onRoad) for (const p of road) portals.delete(key(p));
      for (let n = 1; n < road.length; n++) visit(road, n, cell => {
        for (const line of cells.get(cell) ?? []) if (over > (crossed.get(line) ?? -1) && crosses(line, road, n)) crossed.set(line, over);
      });
    }
  }
  const doubtful = new Map<Ring, number>();
  for (const [i, lines] of candidates) {
    if (!lines.every(l => crossed.has(l) && !portals.has(key(l[0])) && !portals.has(key(l[l.length - 1])))) candidates.delete(i);
    else {
      const own = rank(roads.feature(i).properties), over = Math.max(...lines.map(l => crossed.get(l)!));
      if (over === NEVER || (own > STREET && own >= over)) continue;
      if (own <= STREET) level.add(i);
      else for (const line of lines) doubtful.set(line, crossed.get(line)!);
    }
  }
  const lifted = junctionsOver(roads, doubtful, JUNCTION_REACH / metres);
  for (const [i, lines] of candidates) if (lines.some(l => lifted.has(l))) level.add(i);
  for (const i of level) candidates.delete(i);
  return level;
}

/** Of these underpasses, those with a junction of the road over them within `reach`.
 * Slip roads do not count: an interchange is meant to stand in two storeys. */
function junctionsOver(roads: VectorTile['layers'][string], lines: Map<Ring, number>, reach: number) {
  const found = new Set<Ring>();
  if (!lines.size) return found;
  const arms = new Map<Ring, Map<number, { arms: number; over: boolean }>>();
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i);
    if (f.type !== 2 || f.properties.brunnel || Number(f.properties.ramp) === 1 || !street(f.properties)) continue;
    const own = rank(f.properties);
    for (const road of f.loadGeometry()) road.forEach((p, n) => {
      for (const [line, over] of lines) {
        const m = line[Math.floor(line.length / 2)];
        if (Math.abs(p.x - m.x) > reach || Math.abs(p.y - m.y) > reach) continue;
        const near = arms.get(line) ?? new Map<number, { arms: number; over: boolean }>(), key = p.y * 65536 + p.x;
        const at = near.get(key) ?? { arms: 0, over: false };
        at.arms += n > 0 && n < road.length - 1 ? 2 : 1;
        at.over ||= own === over;
        near.set(key, at);
        arms.set(line, near);
        if (at.arms > 2 && at.over) found.add(line);
      }
    });
  }
  return found;
}

/**
 * A road through a building (OSM tunnel=building_passage: a gateway through a block, a road under a
 * house on posts) comes in the tiles as `brunnel: tunnel`, like a real tunnel, and was left out: the
 * road stopped at both walls. A short one that is not underground (no negative `layer`), runs under a
 * building and joins other roads at both ends (a ramp into a garage ends inside) is a road at ground
 * level: its `brunnel` goes (a footway only needs to be short and under a building), so everything that reads the tile (road mesh, traffic, spawn) takes it as a street. `tileMeters`: the tile's width in metres.
 * So is a stub of a few metres between two streets with nothing over it: left out, it was a hole in
 * the road with the kerbs turning round both ends.
 * Also recognize short road underpasses, keeping them on a separate level (a lesser road crosses on the ground).
 * Patches the layer's `feature()` in place for all consumers.
 */
export function openBuildingPassages(vt: VectorTile, tileMeters: number) {
  const roads = vt.layers.transportation, houses = vt.layers.building;
  if (!roads) return;
  const metres = tileMeters / roads.extent;
  let covered: Covered | null = null;
  let joints: Map<number, number> | null = null;
  const open = new Set<number>();
  const underpasses = new Map<number, Ring[]>();
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i), p = f.properties;
    if (f.type !== 2 || p.brunnel !== 'tunnel') continue;
    // the tiles merge ways of the same kind into one feature: each part is a way of its own
    const lines = f.loadGeometry().filter((line) => line.length > 1);
    if (!lines.length || lines.some(line => length(line) * metres > PASSAGE_MAX_M)) continue;
    if (houses && !(Number(p.layer) < 0)) {
      covered ??= underHouses(vt, roads.extent / houses.extent);
      if (p.class === 'path') {
        // Simplified footpaths often stop short. There are no garage ramps on foot.
        if (lines.some(line => isPassage(line, covered!))) open.add(i);
      } else if (lines.every(line => isPassage(line, covered!))) {
        joints ??= vertices(roads);
        if (lines.every((line, part) => joined(line[0], i, part, joints!, roads.extent)
          && joined(line[line.length - 1], i, part, joints!, roads.extent))) open.add(i);
      }
    }
    if (!open.has(i) && street(p)) underpasses.set(i, lines);
  }
  const stubs = [...underpasses].filter(([i, lines]) => !(Number(roads.feature(i).properties.layer) < 0)
    && lines.every(line => length(line) * metres <= STUB_MAX_M));
  const level = findUnderpasses(roads, underpasses, open, metres);
  // On the surface at both ends: a long tunnel can come cut into pieces as short.
  const surface = stubs.length ? vertices(roads, p => p.brunnel !== 'tunnel' && street(p)) : null;
  const stubbed = new Set<number>();
  for (const [i, lines] of stubs) {
    if (!underpasses.has(i) && !level.has(i) && lines.every((line, part) => meets(line[0], i, part, surface!) && meets(line[line.length - 1], i, part, surface!))) stubbed.add(i);
  }
  if (!open.size && !stubbed.size && !underpasses.size && !level.size) return;
  const feature = roads.feature.bind(roads);
  roads.feature = (i: number) => {
    const f = feature(i);
    if (open.has(i)) {
      delete f.properties.brunnel;
      // Still a street, but the house over it keeps its outline.
      f.properties.passage = true;
    }
    if (stubbed.has(i) || level.has(i)) delete f.properties.brunnel;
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
function isPassage(line: Ring, covered: Covered) {
  const total = length(line);
  if (!total) return false;
  let left = total / 2;
  for (let k = 1; k < line.length; k++) {
    const d = Math.hypot(line[k].x - line[k - 1].x, line[k].y - line[k - 1].y);
    if (left <= d) {
      const t = d ? left / d : 0;
      const mx = line[k - 1].x + (line[k].x - line[k - 1].x) * t, my = line[k - 1].y + (line[k].y - line[k - 1].y) * t;
      return covered(mx, my);
    }
    left -= d;
  }
  return false;
}

/** a road end within this (tile units) of another road's point meets it */
const JOIN = 3;

/** One part of a merged feature, as a number. */
const way = (i: number, part: number) => i * 0x100000 + part;
/** More than one way passes a cell, so one of them is another way whoever asks. */
const SEVERAL = -1;

/** Every road's points, by grid cell: the only way that passes there, or SEVERAL. */
function vertices(roads: VectorTile['layers'][string], wanted = (_: Record<string, unknown>) => true) {
  const cells = new Map<number, number>();
  for (let i = 0; i < roads.length; i++) {
    const f = roads.feature(i);
    if (f.type !== 2 || !wanted(f.properties)) continue;
    f.loadGeometry().forEach((line, part) => { for (const pt of line) {
      const key = Math.floor(pt.x / JOIN) * 65536 + Math.floor(pt.y / JOIN), known = cells.get(key);
      if (known === undefined) cells.set(key, way(i, part));
      else if (known !== way(i, part)) cells.set(key, SEVERAL);
    } });
  }
  return cells;
}

/** Another road meets this end (or it runs off the tile, where we cannot tell: taken as met). */
function joined(end: { x: number; y: number }, self: number, part: number, cells: Map<number, number>, extent: number) {
  return end.x <= 0 || end.y <= 0 || end.x >= extent || end.y >= extent || meets(end, self, part, cells);
}

function meets(end: { x: number; y: number }, self: number, part: number, cells: Map<number, number>) {
  const cx = Math.floor(end.x / JOIN), cy = Math.floor(end.y / JOIN);
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const other = cells.get((cx + dx) * 65536 + cy + dy);
    if (other !== undefined && other !== way(self, part)) return true;
  }
  return false;
}

/** Inside the outline of any house, in the roads' units (`scale` of them to one of the houses'). */
function underHouses(vt: VectorTile, scale: number): Covered {
  const { rings, points, xy, boxes } = outlinesOf(vt)!;
  return (x, y) => {
    for (let p = 0; p + 1 < rings.length; p++) {
      if (x < boxes[p * 4] * scale || x > boxes[p * 4 + 2] * scale || y < boxes[p * 4 + 1] * scale || y > boxes[p * 4 + 3] * scale) continue;
      const from = points[rings[p]], to = points[rings[p] + 1];
      let hit = false;
      for (let i = from, j = to - 1; i < to; j = i++) {
        const ax = xy[i * 2] * scale, ay = xy[i * 2 + 1] * scale, bx = xy[j * 2] * scale, by = xy[j * 2 + 1] * scale;
        if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit;
      }
      if (hit) return true;
    }
    return false;
  };
}
