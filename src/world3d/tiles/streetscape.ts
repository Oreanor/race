// Planted streets: avenue trees, hedges and street lamps along roads.
// A street is planted, not grown: one species per street with an even spacing,
// chosen per district and road class, so neighbouring streets match (a quarter
// of plane trees, another of stone pines, cypress rows, clipped hedges). Parks
// keep their free planting from game/Vegetation. Lamps stand closer to the kerb,
// half a step off the trees.

import type { MapFeature } from '../../game/WaterCollisionController.ts';
import type { Spot } from './furniture.ts';
import { mercatorX, mercatorY } from '../mercator.ts';
import { isPedestrian, railKind, roadStyle, TRACK_HALF } from './roadStyle.ts';

type Pt = [number, number];

export type StreetPlant = {
  /** tile-local mercator meters */
  x: number; z: number;
  species: 'plane' | 'pine' | 'cypress' | 'jacaranda' | 'hedge';
  /** size factor, the same along one street */
  s: number;
  yaw: number;
  /** a hedge section's length, as a share of the standard one (HEDGE_SECTION): sections are fitted to their run */
  len?: number;
};
/** a hedge section's standard pitch, m (the model is a little longer and overlaps the next) */
export const HEDGE_SECTION = 6.8;
/** a hedge's line beyond its road's edge, and how near any other road's edge it may come, m */
const HEDGE_OUT = 1.1, HEDGE_KEEP = 1.0;
export type Lamp = { x: number; z: number; yaw: number };

type Style = { species: StreetPlant['species'] | null; spacing: number };

// district × road-class choice; weights per class group
// Most streets stay bare; planted ones are spaced generously (not a forest).
const TABLE: Record<'major' | 'mid' | 'minor', [number, Style][]> = {
  major: [[0.18, { species: 'plane', spacing: 26 }], [0.12, { species: 'pine', spacing: 34 }], [0.06, { species: 'jacaranda', spacing: 22 }], [0.09, { species: 'hedge', spacing: 6.8 }], [0.55, { species: null, spacing: 0 }]],
  mid: [[0.14, { species: 'plane', spacing: 24 }], [0.05, { species: 'jacaranda', spacing: 20 }], [0.08, { species: 'cypress', spacing: 15 }], [0.08, { species: 'hedge', spacing: 6.8 }], [0.65, { species: null, spacing: 0 }]],
  minor: [[0.05, { species: 'hedge', spacing: 6.8 }], [0.05, { species: 'plane', spacing: 28 }], [0.04, { species: 'cypress', spacing: 16 }], [0.86, { species: null, spacing: 0 }]],
};

function hash(a: number, b: number, salt: number) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b ^ salt, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function pickStyle(group: keyof typeof TABLE, roll: number): Style {
  let cursor = roll;
  for (const [w, style] of TABLE[group]) { cursor -= w; if (cursor <= 0) return style; }
  return TABLE[group][TABLE[group].length - 1][1];
}

/** Simple uniform grid over tile-local points/segments. */
class Grid<T> {
  private cells = new Map<string, T[]>();
  private size: number;
  constructor(size: number) { this.size = size; }
  private key(x: number, z: number) { return `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`; }
  addBox(x0: number, z0: number, x1: number, z1: number, item: T) {
    for (let gx = Math.floor(x0 / this.size); gx <= Math.floor(x1 / this.size); gx++)
      for (let gz = Math.floor(z0 / this.size); gz <= Math.floor(z1 / this.size); gz++) {
        const k = `${gx},${gz}`;
        const list = this.cells.get(k);
        if (list) list.push(item); else this.cells.set(k, [item]);
      }
  }
  at(x: number, z: number) { return this.cells.get(this.key(x, z)) ?? []; }
}

function insideRing(x: number, z: number, ring: Pt[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

function segmentDistance(x: number, z: number, a: Pt, b: Pt) {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
}

type Road = { line: Pt[]; half: number; cls: string; bridge: boolean; ramp: boolean };

// Tile data often splits a boulevard at every junction, sometimes reversing
// the next piece. Continue only through unambiguous, nearly straight joins.
function continuousRoads(roads: Road[]) {
  type End = { road: Road; first: boolean; dx: number; dz: number };
  const nodes = new Map<string, End[]>();
  const key = (r: Road, p: Pt) => [r.cls, r.bridge, p[0], p[1]].join('/');
  for (const road of roads) {
    if (road.ramp || !/motorway|trunk|primary|secondary|tertiary/.test(road.cls)) continue;
    for (const first of [true, false]) {
      const line = road.line, i = first ? 0 : line.length - 1;
      const p = line[i], q = line[i + (first ? 1 : -1)];
      const dx = q[0] - p[0], dz = q[1] - p[1], length = Math.hypot(dx, dz);
      if (!length) continue;
      const k = key(road, p);
      if (!nodes.has(k)) nodes.set(k, []);
      nodes.get(k)!.push({ road, first, dx: dx / length, dz: dz / length });
    }
  }
  const used = new Set<Road>();
  const result: Road[] = [];
  for (const road of roads) {
    if (used.has(road)) continue;
    used.add(road);
    const line = road.line.slice();
    for (let side = 0; side < 2; side++) {
      let current = road;
      for (;;) {
        const ends = nodes.get(key(current, line[line.length - 1]));
        if (!ends || current.ramp) break;
        const from = ends.find(e => e.road === current);
        if (!from) break;
        const matches = (a: End) => ends.filter(b => a.dx * b.dx + a.dz * b.dz < -0.87);
        const next = matches(from);
        if (next.length !== 1 || matches(next[0]).length !== 1 || used.has(next[0].road)) break;
        current = next[0].road;
        used.add(current);
        const points = current.line;
        for (let j = 1; j < points.length; j++) line.push(points[next[0].first ? j : points.length - 1 - j]);
      }
      line.reverse();
    }
    const a = line[0], b = line[line.length - 1];
    if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) line.reverse();
    result.push({ ...road, line });
  }
  return result;
}

export function planStreets(
  corner: [number, number],
  span: number,
  metersScale: number,
  features: Record<string, MapFeature[]>,
  stops: Spot[] = [],
) {
  const toMerc = 1 / metersScale;
  const local = (p: number[]): Pt => [mercatorX(p[0]) - corner[0], corner[1] - mercatorY(p[1])];
  const inTile = (x: number, z: number) => x >= 0 && z >= 0 && x < span && z < span;

  // obstacles: building and water outlines
  const blocks = new Grid<Pt[]>(40 * toMerc);
  for (const f of [...(features.building ?? []), ...(features.water ?? [])]) {
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? g.coordinates as number[][][][] : [];
    for (const poly of polys) {
      const ring = (poly[0] ?? []).map(local);
      if (ring.length < 3) continue;
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of ring) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      const pad = 2 * toMerc;
      blocks.addBox(x0 - pad, z0 - pad, x1 + pad, z1 + pad, ring);
    }
  }

  // roads: lines with their half width (mercator meters)
  const roads: Road[] = [];
  const segs = new Grid<{ a: Pt; b: Pt; half: number }>(30 * toMerc);
  const tracks = new Grid<{ a: Pt; b: Pt; half: number }>(30 * toMerc);
  for (const f of features.transportation ?? []) {
    const p = f.properties ?? {};
    if (p.brunnel === 'tunnel') continue;
    const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
    const style = roadStyle(cls, sub, Number(p.ramp) === 1);
    const rail = railKind(p);
    if (!style && !rail) continue;
    const g = f.geometry;
    const lines = g.type === 'LineString' ? [g.coordinates as number[][]] : g.type === 'MultiLineString' ? g.coordinates as number[][][] : [];
    for (const raw of lines) {
      const line = raw.map(local);
      if (rail) {
        const half = (rail.tram ? rail.gauge + 0.25 : TRACK_HALF) * toMerc;
        // Include the breadth of the largest props we test against the track.
        const pad = half + 4 * toMerc;
        for (let i = 1; i < line.length; i++) {
          const a = line[i - 1], b = line[i];
          tracks.addBox(Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad,
            Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad, { a, b, half });
        }
        continue;
      }
      if (!style || line.length < 2) continue;
      const half = style.width / 2 * toMerc;
      if (!isPedestrian(cls, sub)) roads.push({ line, half, cls, bridge: p.brunnel === 'bridge', ramp: Number(p.ramp) === 1 });
      const pad = half + 4 * toMerc;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i];
        segs.addBox(Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad, Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad, { a, b, half });
      }
    }
  }

  const clearOfRails = (x: number, z: number, radius: number) => tracks.at(x, z)
    .every(({ a, b, half }) => segmentDistance(x, z, a, b) >= half + radius * toMerc);

  const clear = (x: number, z: number, kerb: number, radius: number, yaw?: number) => {
    // Leave the corners of crossing streets open. The normal kerb setback
    // still applies to the host road and parallel carriageways.
    const nx = Math.sin(yaw ?? 0), nz = Math.cos(yaw ?? 0);
    for (const s of segs.at(x, z)) {
      const gap = segmentDistance(x, z, s.a, s.b) - s.half;
      if (gap < kerb) return false;
      if (yaw === undefined || gap >= 3 * toMerc) continue;
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1];
      if (Math.abs(dx * nx + dz * nz) > 0.6 * Math.hypot(dx, dz)) return false;
    }
    for (const ring of blocks.at(x, z)) {
      if (insideRing(x, z, ring)) return false;
      for (const [dx, dz] of [[radius, 0], [-radius, 0], [0, radius], [0, -radius]]) if (insideRing(x + dx, z + dz, ring)) return false;
    }
    return true;
  };

  const plants: StreetPlant[] = [], lamps: Lamp[] = [];
  const bins: Lamp[] = [], dumpsters: Lamp[] = [], bollards: Lamp[] = [], shelters: Spot[] = [];
  // Clearance radii in ground metres. Reserve the boarding area first,
  // then the regular rows, then fill the remaining gaps in the verge.
  const occupied = new Grid<{ x: number; z: number; r: number }>(12 * toMerc);
  const reserve = (p: Lamp, r: number) => {
    const pad = (r + 4) * toMerc;
    occupied.addBox(p.x - pad, p.z - pad, p.x + pad, p.z + pad, { x: p.x, z: p.z, r });
  };
  const available = (x: number, z: number, r: number) => occupied.at(x, z)
    .every(o => Math.hypot(x - o.x, z - o.z) >= (o.r + r) * toMerc);
  const fits = (p: Lamp, r: number, kerb: number, width: number) =>
    inTile(p.x, p.z) && available(p.x, p.z, r) && clearOfRails(p.x, p.z, width)
    && clear(p.x, p.z, kerb * toMerc, width * toMerc, p.yaw);
  // +Z faces the carriageway, +X runs along the pavement.
  const beside = (p: Lamp, along: number, inward = 0) => ({
    x: p.x + (Math.cos(p.yaw) * along + Math.sin(p.yaw) * inward) * toMerc,
    z: p.z + (-Math.sin(p.yaw) * along + Math.cos(p.yaw) * inward) * toMerc,
    yaw: p.yaw,
  });
  const binAt = (p: Lamp) => {
    if (fits(p, 0.55, 0.45, 0.45)) { bins.push(p); reserve(p, 0.55); }
  };
  for (const stop of stops) {
    for (const shift of [0, 3, -3, 6, -6]) {
      const p = { ...stop, ...beside(stop, shift) };
      if (!fits(p, 2.5, 1.9, 1.9) || ![-1.7, 1.7].every(d => fits(beside(p, d), 0.8, 1, 0.8))) continue;
      shelters.push(p);
      reserve(p, 2.5);
      binAt(beside(p, 3.3, 0.8));
      break;
    }
  }
  const hedgeFree = (x: number, z: number) => inTile(x, z) && available(x, z, 0.8)
    && clearOfRails(x, z, 1) && clear(x, z, HEDGE_KEEP * toMerc, 0.7 * toMerc);
  /**
   * The hedges of one street. Each side is walked along the road and cut into runs that stand
   * clear: a run stops short of every crossing street (at that street's own hedge line, so the
   * two meet in a corner; they used to run on across the junction and through each other),
   * and its sections are fitted to it end to end.
   */
  const hedgeRows = (road: Road, size: number) => {
    const line = road.line;
    const cum = [0];
    for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const total = cum[cum.length - 1];
    if (total < 2.5 * toMerc) return;
    const offset = road.half + HEDGE_OUT * toMerc;
    const at = (s: number, side: number) => {
      let i = 1, high = line.length - 1;
      while (i < high) {
        const mid = (i + high) >>> 1;
        if (cum[mid] <= s) i = mid + 1;
        else high = mid;
      }
      const a = line[i - 1], b = line[i];
      const len = cum[i] - cum[i - 1] || 1;
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
      const d = Math.max(0, Math.min(len, s - cum[i - 1]));
      return { x: a[0] + ux * d + uz * offset * side, z: a[1] + uz * d - ux * offset * side, ux, uz };
    };
    const free = (s: number, side: number) => { const p = at(s, side); return hedgeFree(p.x, p.z); };
    const step = 1.7 * toMerc, count = Math.ceil(total / step);
    for (const side of [1, -1]) {
      // where a run begins or ends, between a free sample and a blocked one
      const edge = (blocked: number, open: number) => {
        for (let k = 0; k < 5; k++) { const m = (blocked + open) / 2; if (free(m, side)) open = m; else blocked = m; }
        return open;
      };
      const emit = (s0: number, s1: number) => {
        const length = s1 - s0;
        if (length < 2.5 * toMerc) return;
        const n = Math.ceil(length / (7.5 * toMerc)), pitch = length / n;
        for (let j = 0; j < n; j++) {
          const p = at(s0 + pitch * (j + 0.5), side);
          // sections lie along the street (+X of the model = road direction)
          plants.push({ x: p.x, z: p.z, species: 'hedge', s: size, yaw: Math.atan2(-p.uz, p.ux), len: pitch / (HEDGE_SECTION * toMerc) });
        }
      };
      let from = 0, before = 0, open = false;
      for (let k = 0; k <= count; k++) {
        const s = Math.min(total, k * step), now = free(s, side);
        if (now && !open) from = k === 0 ? 0 : edge(before, s);
        if (!now && open) emit(from, edge(s, before));
        before = s; open = now;
      }
      if (open) emit(from, total);
    }
  };
  const district = 360 * toMerc;
  const hedges: { road: Road; size: number }[] = [];
  const fixtures: { p: Lamp; index: number; minor: boolean }[] = [];
  const rank = (r: Road) => /motorway|trunk|primary/.test(r.cls) ? 0 : /secondary|tertiary/.test(r.cls) ? 1 : 2;
  for (const road of continuousRoads(roads).sort((a, b) => rank(a) - rank(b))) {
    const group = (['major', 'mid', 'minor'] as const)[rank(road)];
    const { line } = road;
    const a = line[0], b = line[line.length - 1];
    const gx = Math.floor((corner[0] + (a[0] + b[0]) / 2) / district);
    const gz = Math.floor((corner[1] - (a[1] + b[1]) / 2) / district);
    const highway = road.ramp || /motorway|trunk/.test(road.cls);
    const style = road.bridge || highway ? null : pickStyle(group, hash(gx, gz, group.length * 7919));
    const size = 0.9 + hash(gx, gz, 31) * 0.25;
    if (style?.species === 'hedge') hedges.push({ road, size });
    const lit = group !== 'minor' || hash(gx, gz, 11) >= 0.5;
    const lampSide = hash(gx, gz, 5) < 0.5 ? 1 : -1;
    // Short side streets often fit only one lamp. Offset the cycle so
    // they don't all start with a bin.
    const phase = group === 'minor' ? Math.floor(hash(Math.round(a[0]), Math.round(a[1]), 41) * 12) : 0;
    // Two tree positions per lighting interval on avenues. Integer station
    // numbers keep the rhythm even when an obstacle costs us a position.
    const treePitch = group === 'major' ? 24 : group === 'mid' ? 26 : style?.spacing || 28;
    const pitch = (group === 'minor' ? 68 : 2 * treePitch) * toMerc;
    let walked = 0;
    for (let i = 1; i < line.length; i++) {
      const start = line[i - 1], end = line[i];
      const dx = end[0] - start[0], dz = end[1] - start[1], len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const ux = dx / len, uz = dz / len;
      const at = (d: number, side: number, out: number) => {
        const offset = (road.half + out * toMerc) * side;
        return { x: start[0] + ux * d + uz * offset, z: start[1] + uz * d - ux * offset,
          yaw: Math.atan2(-uz * side, ux * side) };
      };
      if (lit) for (let j = Math.ceil(walked / pitch - 0.5); (j + 0.5) * pitch < walked + len; j++) {
        for (const side of group === 'major' && !highway ? [1, -1] : [lampSide]) {
          const p = at((j + 0.5) * pitch - walked, side, road.bridge ? 0.35 : 0.85);
          if (!fits(p, 3, 0.3, 0.4)) continue;
          lamps.push({ ...p, yaw: p.yaw - Math.PI / 2 });
          reserve(p, 1);
          if (!road.bridge && !highway && side === lampSide) fixtures.push({ p, index: j + phase, minor: group === 'minor' });
        }
      }
      if (style?.species && style.species !== 'hedge') {
        const step = treePitch * toMerc;
        for (let j = Math.ceil(walked / step - 0.5); (j + 0.5) * step < walked + len; j++) {
          for (const side of [1, -1]) {
            const p = at((j + 0.5) * step - walked, side, 2.6);
            if (!fits(p, 3, 1.5, 1.6)) continue;
            plants.push({ ...p, species: style.species, s: size, yaw: hash(Math.round(p.x * 10), Math.round(p.z * 10), 3) * 6.28 });
            reserve(p, 3);
          }
        }
      }
      walked += len;
    }
  }
  for (const { p, index, minor } of fixtures) {
    if (minor && index % 4 === 1) {
      const spot = beside(p, 4, -0.75);
      if (fits(spot, 1.3, 1.2, 1.2)) { dumpsters.push(spot); reserve(spot, 1.3); }
    } else if (index % 3 === 0) {
      binAt(beside(p, 1.8));
    } else if (!minor && index % 3 === 1) {
      const row = [-3.6, -1.8, 1.8, 3.6].map(d => beside(p, d, 0.4));
      if (row.every(s => fits(s, 0.4, 0.25, 0.25))) {
        for (const s of row) { bollards.push(s); reserve(s, 0.4); }
      }
    }
  }
  for (const { road, size } of hedges) {
    const first = plants.length;
    hedgeRows(road, size);
    // Keep free-growing park vegetation and subsequent hedges out of this row.
    for (let i = first; i < plants.length; i++) {
      const p = plants[i], third = (p.len ?? 1) * HEDGE_SECTION / 3;
      for (const d of [-third, 0, third]) reserve(beside(p, d), 0.8);
    }
  }
  return { plants, lamps, shelters, bins, dumpsters, bollards, clearOfRails, available };
}
