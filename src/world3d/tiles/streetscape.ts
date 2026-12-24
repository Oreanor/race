// Planted streets: avenue trees, hedges and street lamps along roads.
// A street is planted, not grown: one species per street with an even spacing,
// chosen per district and road class, so neighbouring streets match (a quarter
// of plane trees, another of stone pines, cypress rows, clipped hedges). Parks
// keep their free planting from game/Vegetation. Lamps stand closer to the kerb,
// half a step off the trees.

import type { MapFeature } from '../../game/WaterCollisionController.ts';
import type { Furniture, Spot, StreetFixture } from './furniture.ts';
import { MONUMENTS, monumentAt } from './monuments.ts';
import { builtUpAt, type BuiltUp } from './roadside.ts';
import { hypot } from './hypot.ts';
import { segmentDistance } from './roadNetwork.ts';
import type { Lane } from './buildTile.ts';
import type { MeshData } from './worldTile.ts';
import { PARAPET_WIDTH } from './parapets.ts';
import { surfaceHeight, type RoadSurfaceData } from './roadSurface.ts';
import { WALK_WIDTH, ZEBRA_HALF } from './streetKerbs.ts';
import { mercatorX, mercatorY } from '../mercator.ts';
import { isPedestrian, isPedestrianPaving, railKind, roadDeckHalf, roadStyle, TRACK_HALF } from './roadStyle.ts';

type Pt = [number, number];

export type StreetTreeSpecies = 'plane' | 'pine' | 'cypress' | 'jacaranda';
export type StreetSpecies = StreetTreeSpecies | 'hedge';

export type StreetPlant = {
  /** tile-local mercator meters */
  x: number; z: number;
  species: StreetSpecies;
  /** size factor, the same along one street */
  s: number;
  yaw: number;
  /** a hedge section's length, as a share of the standard one (HEDGE_SECTION): sections are fitted to their run */
  len?: number;
};
/** a hedge section's standard pitch, m (the model is a little longer and overlaps the next) */
export const HEDGE_SECTION = 6.8, HEDGE_HALF = 3.6;
/** Leave the paving and its sloped back clear, including the edge of the lawn. */
export const LAWN_HALF = 0.75;
// Three free metres past a courtyard bed (1.25 m half-width, sampled every metre).
const BED_CLEARANCE = 3 + Math.hypot(1.25, .5);
const HEDGE_OUT = 2 * WALK_WIDTH + LAWN_HALF + 0.12;
export type Lamp = { x: number; z: number; yaw: number };

// District planting palettes. Only a few long residential streets get a row.
const TABLE: Record<'major' | 'mid' | 'minor', [number, StreetSpecies][]> = {
  major: [[0.18, 'plane'], [0.12, 'pine'], [0.06, 'jacaranda'], [0.09, 'hedge']],
  mid: [[0.14, 'plane'], [0.05, 'jacaranda'], [0.08, 'cypress'], [0.08, 'hedge']],
  minor: [[0.06, 'plane'], [0.04, 'cypress']],
};

/** A number in [0, 1) for a place in a tile: the same planting for every player. */
export function hash(a: number, b: number, salt: number) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b ^ salt, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2d);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function pickStyle(group: keyof typeof TABLE, roll: number): StreetSpecies | null {
  let cursor = roll;
  for (const [w, style] of TABLE[group]) { cursor -= w; if (cursor <= 0) return style; }
  return null;
}

/** Simple uniform grid over tile-local points/segments. */
class Grid<T> {
  // Every lamp, tree, door and wall asks here, half a million times a tile: the cells of the tile
  // and of half a tile round it are one plain list. What lies farther off goes by its number.
  private cells: (T[] | undefined)[];
  private far = new Map<number, T[]>();
  private size: number;
  private first: number;
  private side: number;
  private none: readonly T[] = [];
  constructor(size: number, span: number) {
    this.size = size;
    this.first = Math.floor(-span / 2 / size);
    this.side = Math.ceil(span * 2 / size) + 1;
    this.cells = new Array(this.side * this.side);
  }
  addBox(x0: number, z0: number, x1: number, z1: number, item: T) {
    const { size, first, side, cells, far } = this;
    const toX = Math.floor(x1 / size), fromZ = Math.floor(z0 / size), toZ = Math.floor(z1 / size);
    for (let gx = Math.floor(x0 / size); gx <= toX; gx++)
      for (let gz = fromZ; gz <= toZ; gz++) {
        const cx = gx - first, cz = gz - first;
        if (cx >= 0 && cz >= 0 && cx < side && cz < side) {
          const k = cx * side + cz, list = cells[k];
          if (list) list.push(item); else cells[k] = [item];
        } else {
          const k = gx * 65536 + gz, list = far.get(k);
          if (list) list.push(item); else far.set(k, [item]);
        }
      }
  }
  at(x: number, z: number): readonly T[] {
    const { size, first, side } = this, gx = Math.floor(x / size), gz = Math.floor(z / size), cx = gx - first, cz = gz - first;
    return (cx >= 0 && cz >= 0 && cx < side && cz < side ? this.cells[cx * side + cz] : this.far.get(gx * 65536 + gz)) ?? this.none;
  }
}

/** Certainly farther from the line from a to b than `reach`: all of it is that far to one side.
 * Of a cell's streets nine in ten are, and need no closer look. (The hair more than `reach` leaves
 * whatever rounding could decide to the exact distance.) */
function beyond(x: number, z: number, a: Pt, b: Pt, reach: number) {
  const far = reach + 1e-5, ax = x - a[0], bx = x - b[0];
  if (ax > far ? bx > far : ax < -far && bx < -far) return true;
  const az = z - a[1], bz = z - b[1];
  return az > far ? bz > far : az < -far && bz < -far;
}

/** Nearer than `reach` to the line from a to b. */
function within(x: number, z: number, a: Pt, b: Pt, reach: number) {
  if (beyond(x, z, a, b, reach)) return false;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return hypot(x - a[0] - t * dx, z - a[1] - t * dz) < reach;
}

/** The outline of a house, a square or a pond, and the box round it. */
type Block = { ring: Pt[]; x0: number; z0: number; x1: number; z1: number };

/** Inside a block. A cell has a dozen of them and the box alone rules nearly all out (a hair past
 * its east and west sides the outline still has the last word: rounding could decide there). */
function insideBlock(x: number, z: number, { ring, x0, z0, x1, z1 }: Block) {
  return x > x0 - 1e-6 && x < x1 + 1e-6 && z >= z0 && z <= z1 && insideRing(x, z, ring);
}

function insideRing(x: number, z: number, ring: Pt[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

type Road = { line: Pt[]; half: number; cls: string; bridge: boolean; ramp: boolean; shoulder: number };

// Tile data often splits a boulevard at every junction, sometimes reversing
// the next piece. Continue only through unambiguous, nearly straight joins.
function continuousRoads(roads: Road[]) {
  type End = { road: Road; first: boolean; dx: number; dz: number };
  const nodes = new Map<string, End[]>();
  const key = (r: Road, p: Pt) => [r.cls, r.bridge, p[0], p[1]].join('/');
  for (const road of roads) {
    if (road.ramp) continue;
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

/** Intersect consecutive offsets before measuring a planted row. Offsetting
 * individual section centres leaves wedges on the outside of every bend. */
function vergeLine(line: Pt[], offset: number): Pt[] {
  const normals: Pt[] = [];
  for (let i = 1; i < line.length; i++) {
    const dx = line[i][0] - line[i - 1][0], dz = line[i][1] - line[i - 1][1];
    const len = Math.hypot(dx, dz) || 1;
    normals.push([dz / len, -dx / len]);
  }
  return line.map(([x, z], i) => {
    const a = normals[i - 1] ?? normals[i], b = normals[i] ?? a;
    // At a hairpin stay close to the road. The clearance test splits
    // the row where there is not enough room to turn it.
    const d = offset / Math.max(1, 1 + a[0] * b[0] + a[1] * b[1]);
    return [x + (a[0] + b[0]) * d, z + (a[1] + b[1]) * d];
  });
}

type StreetContext = {
  stationCover?: (tags: Record<string, unknown>, ring: Pt[]) => boolean;
  builtUp?: BuiltUp;
  landings?: [Pt, Pt][];
  furniture?: Pick<Furniture, 'monuments' | 'fountains'>;
  bridge?: { surface: RoadSurfaceData; solids: Float32Array };
};

/** Two parallel spans or a mapped bridge outline can put a wall on
 * what looks like a clear shoulder from the road centreline alone. */
function bridgePosts({ surface, solids }: NonNullable<StreetContext['bridge']>, toMerc: number, span: number) {
  const pad = 0.3 * toMerc, walls = new Grid<{ ring: Pt[]; low: number; high: number }>(12 * toMerc, span);
  for (let i = 0; i < solids.length; i += 13) {
    if (solids[i+12]) continue;
    const ring: Pt[] = [];
    for (let j = i; j < i + 8; j += 2) ring.push([solids[j], solids[j+1]]);
    const x = ring.map(p => p[0]), z = ring.map(p => p[1]);
    walls.addBox(Math.min(...x) - pad, Math.min(...z) - pad, Math.max(...x) + pad, Math.max(...z) + pad,
      { ring, low: Math.min(solids[i+8], solids[i+10]), high: Math.max(solids[i+9], solids[i+11]) });
  }
  return (p: Lamp) => {
    const h = surfaceHeight(surface, p.x, p.z, undefined, 'deck');
    // Only walls and supports intersecting the foot of the lamp.
    return h != null && !walls.at(p.x, p.z).some(({ ring, low, high }) => low <= h + 1 && high >= h &&
      (insideRing(p.x, p.z, ring) || ring.some((a, j) => segmentDistance(p.x, p.z, a, ring[(j+1) % 4]) < pad)));
  };
}

/** The streets houses have to leave open, as drawn: at a sharp turn the rounded
 * centre can be several metres inside the mapped corner. */
export function streetLanes(toMerc: number, span: number) {
  const lanes = new Grid<Lane>(12 * toMerc, span);
  const before = (p: Lane, q: Lane) => {
    for (const [u, v] of [[p.a, q.a], [p.b, q.b]]) for (const i of [0, 1])
      if (Math.abs(u[i] - v[i]) > 1e-6) return u[i] < v[i];
    return false;
  };
  return {
    add(a: Pt, b: Pt, carriage: number, main: boolean, passage: boolean) {
      lanes.addBox(Math.min(a[0], b[0]) - carriage, Math.min(a[1], b[1]) - carriage,
        Math.max(a[0], b[0]) + carriage, Math.max(a[1], b[1]) + carriage, { a, b, carriage, main, passage });
    },
    /** A main street here. A house it runs through goes, see onElevatedBridge. So does one over a
     * passage: a house has no gateway to drive through, its wall would close the street. */
    main: (x: number, z: number) => lanes.at(x, z).some(lane =>
      lane.main && within(x, z, lane.a, lane.b, lane.carriage)),
    at(x: number, z: number) {
      let nearest: Lane | undefined, overlap = 0;
      for (const lane of lanes.at(x, z)) {
        if (beyond(x, z, lane.a, lane.b, lane.carriage)) continue;
        const depth = lane.carriage - segmentDistance(x, z, lane.a, lane.b);
        // The street joining a passage ends at the same wall.
        if (depth > 0 && lane.passage) return lane;
        // Neighbouring tiles list the streets in a different order. Where two
        // pieces are equally deep, both have to pick the same one.
        const tie = nearest && Math.abs(depth - overlap) < 1e-6;
        if (tie ? before(lane, nearest!) : depth > overlap) { nearest = lane; overlap = depth; }
      }
      return nearest;
    },
  };
}

export function planStreets(
  corner: [number, number],
  span: number,
  metersScale: number,
  features: Record<string, MapFeature[]>,
  stops: Spot[] = [],
  fixtures: StreetFixture[] = [],
  pavedAt?: (x: number, z: number, deckOnly?: boolean) => boolean,
  context: StreetContext = {},
) {
  const toMerc = 1 / metersScale;
  const builtUp = context.builtUp ?? builtUpAt(features, corner, span, toMerc);
  // Like the pavement: a street in a town is one all along, not only where a house stands.
  const urban = (p: Lamp) => builtUp(p.x, p.z, -Math.sin(p.yaw), -Math.cos(p.yaw)) || builtUp.settled(p.x, p.z);
  const local = (p: number[]): Pt => [mercatorX(p[0]) - corner[0], corner[1] - mercatorY(p[1])];
  const inTile = (x: number, z: number) => x >= 0 && z >= 0 && x < span && z < span;

  // Keep the open space of squares, platforms and sports fields clear too.
  const blocks = new Grid<Block>(40 * toMerc, span);
  // A mapped artwork may be a relief on a wall. Only freestanding pieces
  // have room for the generic statue, its pedestal and their collision.
  const buildings = new Map<Pt[], Pt[][]>();
  const railAccess = new Set<Pt[]>();
  const paved = (features.transportation ?? []).filter(f => f.geometry.type.endsWith('Polygon'));
  const facilities = (features.landuse ?? []).filter(f => /^(pitch|playground|stadium|parking)$/.test(String(f.properties?.class)));
  const blockArea = (f: MapFeature, building = false) => {
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? g.coordinates as number[][][][] : [];
    for (const poly of polys) {
      const ring = (poly[0] ?? []).map(local);
      if (ring.length < 3) continue;
      // Platform paving and unoccupied station outlines reserve space
      // against street furniture, but may carry the railway's own masts.
      const tags = f.properties;
      if (building && context.furniture?.monuments.length && !tags?.hide_3d)
        buildings.set(ring, poly.length > 1 ? poly.slice(1).map(hole => hole.map(local)) : []);
      if (tags && (tags.subclass === 'platform' || tags.hide_3d || poly.length === 1 && context.stationCover?.(tags, ring))) railAccess.add(ring);
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of ring) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      const pad = BED_CLEARANCE * toMerc;
      blocks.addBox(x0 - pad, z0 - pad, x1 + pad, z1 + pad, { ring, x0, z0, x1, z1 });
    }
  };
  for (const f of features.building ?? []) blockArea(f, true);
  for (const f of [...(features.water ?? []), ...paved, ...facilities]) blockArea(f);

  // roads: lines with their half width (mercator meters)
  const roads: Road[] = [];
  const segs = new Grid<{ a: Pt; b: Pt; half: number; street: boolean; pedestrianStreet: boolean; foot: boolean; walk: boolean; }>(30 * toMerc, span);
  const tracks = new Grid<{ a: Pt; b: Pt; half: number }>(30 * toMerc, span);
  for (const f of features.transportation ?? []) {
    const p = f.properties ?? {};
    if (p.brunnel === 'tunnel') continue;
    const cls = String(p.class ?? ''), sub = String(p.subclass ?? '');
    // Reserve room for the future road without treating it as an open street.
    const style = roadStyle(cls.replace(/_construction$/, ''), sub, Number(p.ramp) === 1);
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
      // Service drives, tracks and construction ways exclude objects but
      // never generate a row of lamps or planting of their own.
      const foot = isPedestrian(cls, sub);
      const street = !foot && /^(motorway|trunk|primary|secondary|tertiary|minor|residential|unclassified|living_street)$/.test(cls);
      const bridge = p.brunnel === 'bridge', ramp = Number(p.ramp) === 1;
      const shoulder = roadDeckHalf(style) - PARAPET_WIDTH - style.width / 2;
      if (street) roads.push({ line, half, cls, bridge, ramp, shoulder });
      const frontage = street && !bridge && !ramp && !/motorway|trunk/.test(cls);
      // Pedestrian streets also have front doors and windows. Keep ordinary
      // footpaths and pavements from turning a side wall into a frontage.
      const pedestrianStreet = !bridge && !ramp && (cls === 'pedestrian' || sub === 'pedestrian');
      const walk = !ramp && foot && isPedestrianPaving(p);
      const pad = half + (frontage || pedestrianStreet ? 18 : walk ? 11 : 5) * toMerc;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i];
        segs.addBox(Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad, Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad, { a, b, half, street: frontage, pedestrianStreet, foot, walk });
      }
    }
  }

  const clearOfRails = (x: number, z: number, radius: number) => tracks.at(x, z)
    .every(({ a, b, half }) => !within(x, z, a, b, half + radius * toMerc));

  // Cast outward from the wall. A street running past the end of a block
  // serves its short front, even when both of the long sides are party walls.
  const facesStreet = (x: number, z: number, nx: number, nz: number, clearView = false) => {
    for (const { a, b, half, street, pedestrianStreet } of segs.at(x, z)) {
      if (!street && !pedestrianStreet) continue;
      const dx = b[0] - a[0], dz = b[1] - a[1];
      const cross = nx * dz - nz * dx;
      if (Math.abs(cross) < 1e-6) continue;
      const ax = a[0] - x, az = a[1] - z;
      const t = (ax * nz - az * nx) / cross;
      if (t < 0 || t > 1) continue;
      const distance = (ax * dz - az * dx) / cross;
      if (distance <= 0 || distance > half + 18 * toMerc) continue;
      if (clearView) {
        // Frontage signs must see the kerb, not another house across a courtyard.
        let blocked = false;
        for (let d = .35 * toMerc; d < distance - half; d += toMerc) {
          const px = x + d * nx, pz = z + d * nz;
          if (blocks.at(px, pz).some(block => insideBlock(px, pz, block))) { blocked = true; break; }
        }
        if (blocked) continue;
      }
      return true;
    }
    return false;
  };

  const clear = (x: number, z: number, kerb: number, radius: number, yaw?: number, requireFrontage = false, footGap = kerb, mast = false) => {
    // Leave the corners of crossing streets open. The normal kerb setback
    // still applies to the host road and parallel carriageways.
    const nx = Math.sin(yaw ?? 0), nz = Math.cos(yaw ?? 0);
    let frontage = false;
    // (no street farther off than this decides anything below)
    const reach = Math.max(kerb, footGap, (requireFrontage ? 18 : 5) * toMerc);
    for (const s of segs.at(x, z)) {
      if (beyond(x, z, s.a, s.b, s.half + reach)) continue;
      const gap = segmentDistance(x, z, s.a, s.b) - s.half;
      if (gap < (s.foot ? footGap : kerb)) return false;
      if (s.street && gap <= 18 * toMerc) frontage = true;
      if (yaw === undefined || gap >= 5 * toMerc) continue;
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1];
      if (Math.abs(dx * nx + dz * nz) > 0.6 * Math.hypot(dx, dz)) return false;
    }
    if (requireFrontage && !frontage) return false;
    for (const { ring, x0, z0, x1, z1 } of blocks.at(x, z)) {
      if (x + radius < x0 || x - radius > x1 || z + radius < z0 || z - radius > z1 || mast && railAccess.has(ring)) continue;
      if (insideRing(x, z, ring)) return false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j], b = ring[i];
        if (x + radius < Math.min(a[0], b[0]) || x - radius > Math.max(a[0], b[0])
          || z + radius < Math.min(a[1], b[1]) || z - radius > Math.max(a[1], b[1])) continue;
        if (within(x, z, a, b, radius)) return false;
      }
    }
    return true;
  };

  const plants: StreetPlant[] = [], lamps: (Lamp & { heightScale: number })[] = [];
  const bins: Lamp[] = [], dumpsters: Lamp[] = [], shelters: Spot[] = [];
  // Clearance radii in ground metres. Reserve the boarding area and mapped
  // fixtures before fitting lighting and planting into the remaining space.
  const occupied = new Grid<{ a: Pt; b: Pt; r: number; loose: boolean }>(12 * toMerc, span);
  // `loose`: room kept round something a railing can simply pass by.
  const reserveLine = (a: Pt, b: Pt, r: number, loose = false) => {
    const pad = (r + 4) * toMerc;
    occupied.addBox(Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad,
      Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad, { a, b, r, loose });
  };
  const reserve = (p: { x: number; z: number }, r: number, loose = false) => reserveLine([p.x, p.z], [p.x, p.z], r, loose);
  const roomAt = (x: number, z: number, r: number) => occupied.at(x, z).every(o => !within(x, z, o.a, o.b, (o.r + r) * toMerc));
  // Only bridge lights and railway masts are meant to stand on a deck. (The paving is asked last,
  // here and below: it goes through every triangle of the road surface in its cell.)
  const available = (x: number, z: number, r: number, deck = false) => roomAt(x, z, r) && (deck || !pavedAt?.(x, z));
  for (const [a, b] of context.landings ?? []) reserveLine(a, b, ZEBRA_HALF);
  // Mapped pedestals and basins can stand in a pedestrian plaza, never in a
  // traffic lane. Use the same accepted list for geometry and collision.
  const fixed = (p: Spot, r: number) => {
    if (!inTile(p.x, p.z) || !clearOfRails(p.x, p.z, r) || !available(p.x, p.z, r)) return false;
    if (segs.at(p.x, p.z).some(s => !s.foot && within(p.x, p.z, s.a, s.b, s.half + r * toMerc))) return false;
    reserve(p, r);
    return true;
  };
  const monuments = (context.furniture?.monuments ?? []).filter(p => {
    const radius = Math.hypot(...MONUMENTS[monumentAt(p.seed)].half);
    // Include projecting lintels and canopies. Keep open courtyards and
    // pedestrian plazas available, even inside a closed outer outline.
    const gap = (radius + 1.2) * toMerc;
    const near = (ring: Pt[]) => ring.some((a, i) =>
      segmentDistance(p.x, p.z, a, ring[(i + 1) % ring.length]) < gap);
    for (const { ring } of blocks.at(p.x, p.z)) {
      const holes = buildings.get(ring);
      if (!holes) continue;
      if (near(ring)) return false;
      if (insideRing(p.x, p.z, ring) && !holes.some(h => insideRing(p.x, p.z, h) && !near(h))) return false;
    }
    return fixed(p, radius);
  });
  const fountains = (context.furniture?.fountains ?? []).filter(p => fixed(p, 3.1));
  const fits = (p: Lamp, r: number, kerb: number, width: number, deck = false, footGap = kerb) =>
    inTile(p.x, p.z) && roomAt(p.x, p.z, r) && clearOfRails(p.x, p.z, width)
    && clear(p.x, p.z, kerb * toMerc, width * toMerc, p.yaw, false, footGap * toMerc) && (deck || !pavedAt?.(p.x, p.z));
  // +Z faces the carriageway, +X runs along the pavement.
  const beside = (p: Lamp, along: number, inward = 0) => ({
    x: p.x + (Math.cos(p.yaw) * along + Math.sin(p.yaw) * inward) * toMerc,
    z: p.z + (-Math.sin(p.yaw) * along + Math.cos(p.yaw) * inward) * toMerc,
    yaw: p.yaw,
  });
  // Spacing between like objects is independent of their physical footprint.
  const spacing = (metres: number) => {
    const gap = metres * toMerc;
    const grid = new Grid<Lamp>(gap, span);
    return (p: Lamp) => {
      if (grid.at(p.x, p.z).some(q => Math.hypot(p.x - q.x, p.z - q.z) < gap)) return false;
      grid.addBox(p.x - gap, p.z - gap, p.x + gap, p.z + gap, p);
      return true;
    };
  };
  const spacedLight = spacing(14), spacedWaste = spacing(30);
  const clearOfWalls = context.bridge && bridgePosts(context.bridge, toMerc, span);
  // A stop stands by itself: first look along the kerb for a place with room all round
  // (lamps, trees, houses, the next corner), then for any place it fits at all.
  const openSite = (p: Lamp) => fits(p, 4.5, 1.9, 3.2) && [-6, 6].every(d => fits(beside(p, d), 0.8, 1, 0.8));
  for (const stop of stops) {
    const sites = [0, 3, -3, 6, -6, 9, -9, 12, -12].map(shift => ({ ...stop, ...beside(stop, shift) }))
      .filter(p => fits(p, 2.5, 1.9, 1.9) && [-1.7, 1.7].every(d => fits(beside(p, d), 0.8, 1, 0.8)));
    const p = sites.find(openSite) ?? sites.find(p => Math.hypot(p.x - stop.x, p.z - stop.z) < 6.5 * toMerc);
    if (!p) continue;
    shelters.push(p);
    // A bin belongs to the stop, outside the boarding area. Vary the
    // preferred end deterministically and try the other end if blocked.
    const along = (p.seed & 1 ? 1 : -1) * (3.3 + ((p.seed >>> 1) % 8) * 0.1);
    const bin = urban(p) && [along, -along].map(d => beside(p, d, 0.8)).find(b => fits(b, 0.55, 0.5, 0.5) && spacedWaste(b));
    reserve(p, 4, true);
    if (bin) { bins.push(bin); reserve(bin, 0.55, true); }
  }
  // Retain actual mapped furniture where it fits. Several POIs may mark a
  // single collection point.
  for (const p of fixtures) {
    const large = p.kind === 'dumpster';
    const r = large ? 1.3 : 0.55;
    const width = large ? 1.2 : 0.5;
    if (!builtUp(p.x, p.z, 0, 0) || !inTile(p.x, p.z) || !available(p.x, p.z, r) || !clearOfRails(p.x, p.z, width)
      || !clear(p.x, p.z, width * toMerc, width * toMerc, large ? p.yaw : undefined)) continue;
    if (!spacedWaste(p)) continue;
    (large ? dumpsters : bins).push(p);
    reserve(p, r);
  }
  const hedgeFree = (p: Lamp) => urban(p) && fits(p, 0.85, 2 * WALK_WIDTH + LAWN_HALF, LAWN_HALF, false, 1);
  // Measure along the joined centre line, so a change of segment or a blocked
  // position never restarts the pattern. All horizontal lengths here are Mercator.
  const pathOf = (road: Road) => {
    const { line } = road, cum = [0];
    for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const at = (s: number, side: number, out: number): Lamp => {
      let i = 1, high = line.length - 1;
      while (i < high) {
        const mid = (i + high) >>> 1;
        if (cum[mid] <= s) i = mid + 1;
        else high = mid;
      }
      const a = line[i - 1], b = line[i];
      const len = cum[i] - cum[i - 1] || 1;
      const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
      const d = s - cum[i - 1], offset = (road.half + out * toMerc) * side;
      return { x: a[0] + ux * d + uz * offset, z: a[1] + uz * d - ux * offset,
        yaw: Math.atan2(-uz * side, ux * side) };
    };
    return { at, total: cum[cum.length - 1] };
  };
  type Path = ReturnType<typeof pathOf>;
  const district = 360 * toMerc;
  const rows: { path: Path; size: number; side: number; species: StreetSpecies; step: number; first: number }[] = [];
  const rank = (r: Road) => /motorway|trunk|primary/.test(r.cls) ? 0 : /secondary|tertiary/.test(r.cls) ? 1 : 2;
  for (const road of continuousRoads(roads).sort((a, b) => rank(a) - rank(b))) {
    const group = (['major', 'mid', 'minor'] as const)[rank(road)];
    const { line } = road;
    const a = line[0], b = line[line.length - 1];
    const gx = Math.floor((corner[0] + (a[0] + b[0]) / 2) / district);
    const gz = Math.floor((corner[1] - (a[1] + b[1]) / 2) / district);
    const quiet = group === 'minor' && hash(gx, gz, 11) < 0.5;
    const highway = road.ramp || /motorway|trunk/.test(road.cls);
    const major = group === 'major' && !highway;
    const path = pathOf(road);
    const lampSide = hash(gx, gz, 5) < 0.5 ? 1 : -1;
    const species = road.bridge || highway || quiet || (group === 'minor' && path.total < 100 * toMerc)
      ? null : pickStyle(group, hash(gx, gz, group === 'minor' ? 119 : group.length * 7919));
    // Both sides use one style and station grid. Only physical clearances
    // and the presence of buildings on that side can interrupt a row.
    const heightScale = highway ? 1.16 : major ? 1.08 : group === 'minor' ? 0.84 : 1;
    // A whole number of equal bays from end to end, half a bay before the first lamp.
    const bay = (highway ? 60 : major ? 44 : group === 'minor' ? 90 : 64) * toMerc;
    const pitch = path.total / Math.max(1, Math.round(path.total / bay));
    if (species) for (const side of [-lampSide, lampSide]) {
      const row = species === 'hedge'
        ? pathOf({ ...road, line: vergeLine(line, side * (road.half + HEDGE_OUT * toMerc)), half: 0 }) : path;
      rows.push({ path: row, side, size: 0.9 + hash(gx, gz, 31) * 0.25, species,
        // single trees on the lamps' own grid: halfway between two lamps, or at the quarters
        step: major ? pitch : pitch / 2, first: major ? pitch : pitch / 4 });
    }
    for (let j = 0; (j + 0.5) * pitch < path.total; j++) {
      const side = j % 2 ? -lampSide : lampSide;
      const station = (j + 0.5) * pitch;
      // Preserve bridge and highway lighting. Outside settlements a through
      // road gets occasional lights, on the same chainage as its town section.
      if (!road.bridge && !highway && (group === 'minor' || j % 3 !== 0) && !urban(path.at(station, side, 0.85))) continue;
      // A driveway or a stop in the way moves the post a few steps, it does not
      // leave a dark gap in the row.
      for (const shift of [0, 2, -2, 4, -4, 6, -6]) {
        const s = station + shift * toMerc;
        if (s < 0 || s > path.total) continue;
        // Centre the post between the traffic lane and the inner parapet.
        const p = path.at(s, side, road.bridge ? road.shoulder / 2 : 0.85);
        if (road.bridge && pavedAt) {
          // A taper or a skewed abutment can take away the usable shoulder.
          if (![0, -0.55].every(d => { const q = beside(p, 0, d); return pavedAt(q.x, q.z, true); })) continue;
        }
        if (road.bridge && clearOfWalls && !clearOfWalls(p)) continue;
        if (!fits(p, 1.5, 0.5, 0.4, road.bridge) || !spacedLight(p)) continue;
        lamps.push({ ...p, yaw: p.yaw - Math.PI / 2, heightScale });
        reserve(p, 1, true);
        break;
      }
    }
  }

  for (const { path, size, side, species, step, first } of rows) {
    if (species === 'hedge' || path.total < 2 * step + 12 * toMerc) continue;
    // Single trees at an even step. A street has its row or goes without:
    // a couple of trees left over between driveways are not planted.
    let row: Lamp[] = [], sites = 0, missed = 0;
    const finish = () => {
      if (row.length >= 4 && row.length >= 0.6 * (sites - missed)) for (const p of row) {
        plants.push({ ...p, species, s: size, yaw: hash(Math.round(p.x * 10), Math.round(p.z * 10), 3) * 6.28 });
        reserve(p, 4, true);
      }
      row = []; sites = missed = 0;
    };
    for (let s = first; s < path.total - 6 * toMerc; s += step) {
      if (!urban(path.at(s, side, 2 * WALK_WIDTH + 0.35))) { finish(); continue; }
      const p = [0, 2, -2].map(d => path.at(s + d * toMerc, side, 2 * WALK_WIDTH + 0.35))
        .find(p => fits(p, 4, 2 * WALK_WIDTH + 0.25, 1.9, false, 2));
      sites++;
      if (p) { row.push(p); missed = 0; } else if (++missed === 3) finish();
    }
    finish();
  }
  // One continuous verge, split at crossings, stops and other obstructions.
  for (const { path, size, side, species } of rows) {
    if (species !== 'hedge' || path.total < 12 * toMerc) continue;
    const at = (s: number) => path.at(s, side, 0);
    const free = (s: number) => hedgeFree(at(s));
    const step = 0.85 * toMerc, count = Math.ceil(path.total / step);
    const edge = (blocked: number, open: number) => {
      for (let k = 0; k < 5; k++) { const m = (blocked + open) / 2; if (free(m)) open = m; else blocked = m; }
      return open;
    };
    const emit = (s0: number, s1: number) => {
      // The 7.2 m model extends past both ends of a 6.8 m pitch.
      // Keep that overlap within the clear interval, including at a gate.
      const inset = 0.24 * toMerc;
      const length = s1 - s0 - 2 * inset;
      if (length < 11.5 * toMerc) return;
      const n = Math.ceil(length / (7.5 * toMerc)), pitch = length / n;
      let start = plants.length, accepted = 0;
      const finish = () => {
        if (accepted < 11.5 * toMerc - 1e-6) plants.length = start;
        accepted = 0;
        for (let i = start; i < plants.length; i++) {
          const p = plants[i], half = HEDGE_HALF * p.len!;
          const a = beside(p, -half), b = beside(p, half);
          reserveLine([a.x, a.z], [b.x, b.z], 0.8);
        }
        start = plants.length;
      };
      // Adjacent chords share an endpoint. Check the actual straight
      // model, not just its midpoint on the curve. A bad chord only
      // interrupts the row locally, leaving complete runs on either side.
      const section = (a: Lamp, b: Lamp, s: number, run: number) => {
        const dx = b.x - a.x, dz = b.z - a.z, chord = Math.hypot(dx, dz);
        const p = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, yaw: Math.atan2(-dz * side, dx * side) };
        if (run > 2.5 * toMerc) {
          const mid = at(s + run / 2);
          if (Math.hypot(p.x - mid.x, p.z - mid.z) > 0.08 * toMerc) {
            section(a, mid, s, run / 2);
            section(mid, b, s + run / 2, run / 2);
            return;
          }
        }
        const len = chord / (HEDGE_SECTION * toMerc);
        const half = HEDGE_HALF * len;
        const samples = Math.ceil(2 * half);
        let ok = chord >= 0.94 * run;
        for (let i = 0; ok && i <= samples; i++) ok = hedgeFree(beside(p, half * (2 * i / samples - 1)));
        if (ok) {
          plants.push({ ...p, species: 'hedge', s: size, len });
          accepted += run;
        } else finish();
      };
      for (let j = 0; j < n; j++) {
        const s = s0 + inset + pitch * j;
        section(at(s), at(s + pitch), s, pitch);
      }
      finish();
    };
    let from = 0, before = 0, open = false, town = 0;
    const runs: Pt[] = [];
    for (let k = 0; k <= count; k++) {
      const s = Math.min(path.total, k * step), now = free(s);
      if (now || urban(at(s))) town += step;
      if (now && !open) from = k === 0 ? 0 : edge(before, s);
      if (!now && open) runs.push([from, edge(s, before)]);
      before = s; open = now;
    }
    if (open) runs.push([from, path.total]);
    // A hedge lines the street or is not there: no odd bushes between driveways.
    const whole = runs.filter(([a, b]) => b - a >= 11.5 * toMerc);
    if (whole.reduce((sum, [a, b]) => sum + b - a, 0) >= 0.5 * town) for (const [a, b] of whole) emit(a, b);
  }
  /** Room for a park railing: behind the pavement and the back of a bus shelter. Lamps, bins
   * and street trees leave it alone. Null where no street runs past. */
  const fenceFits = (x: number, z: number) => {
    if (!segs.at(x, z).some(s => s.street && !beyond(x, z, s.a, s.b, s.half + 10 * toMerc)
      && segmentDistance(x, z, s.a, s.b) - s.half <= 10 * toMerc)) return null;
    for (const s of shelters) {
      const dx = (x - s.x) / toMerc, dz = (z - s.z) / toMerc;
      if (Math.abs(dx) + Math.abs(dz) > 6) continue;
      const sin = Math.sin(s.yaw), cos = Math.cos(s.yaw);
      if (Math.abs(dx * cos - dz * sin) < 3.6 && Math.abs(dx * sin + dz * cos) < 1.9) return false;
    }
    return occupied.at(x, z).every(o => o.loose || !within(x, z, o.a, o.b, (o.r + 0.5) * toMerc)) && clearOfRails(x, z, 1)
      && clear(x, z, (2 * WALK_WIDTH + 0.2) * toMerc, 0.5 * toMerc, undefined, false, 1.5 * toMerc) && !pavedAt?.(x, z);
  };
  // The cantilever can face either way. Check the existing street and rail grids
  // before reserving its foot, including the other track of a double line.
  const placeMast = (p: Lamp, margin: number) => {
    if (!inTile(p.x, p.z) || !clearOfRails(p.x, p.z, margin) || !available(p.x, p.z, 0.65, true)
      || !clear(p.x, p.z, 0.35 * toMerc, 0.25 * toMerc, undefined, false, undefined, true)) return false;
    reserve(p, 0.65);
    return true;
  };
  // Only connect to sidewalks actually built. Follow the back of their
  // flat top (streetKerbs.profile), so the join is hidden under its slope.
  const sidewalks = new Grid<{ a: Pt; b: Pt; half: number; walk: boolean }>(24 * toMerc, span);
  const prepareCourts = ({ positions: p, index, colors }: MeshData) => {
    // Special uses take precedence over a residential district underneath.
    // Apply this only after the station, street and park plans are complete.
    for (const f of features.landuse ?? []) {
      if (/^(industrial|commercial|retail|railway|military|construction|cemetery|track)$/.test(String(f.properties?.class))
          || f.properties?.subclass === 'parking') blockArea(f);
    }
    for (const { properties, geometry: g } of features.waterway ?? []) {
      if (properties?.brunnel === 'tunnel') continue;
      const lines = g.type === 'LineString' ? [g.coordinates as number[][]] : g.type === 'MultiLineString' ? g.coordinates as number[][][] : [];
      for (const line of lines) for (let i = 1; i < line.length; i++) {
        reserveLine(local(line[i-1]), local(line[i]), properties?.class === 'canal' ? 4 : 1.3);
      }
    }
    if (!colors) return;
    const pad = 11 * toMerc;
    for (let i = 0; i < index.length; i += 3) {
      for (let j = i + 2, k = i; k < i + 3; j = k++) {
        const u = index[j] * 3, v = index[k] * 3;
        if (colors[u] !== 128 || colors[v] !== 128 || colors[u+1] < 252 || colors[v+1] < 252 || colors[u+2] || colors[v+2] ||
            p[u+1] < .07 || p[v+1] < .07) continue;
        // The level walk and the slope share this edge. Index the slope only.
        if (colors[index[3 * i + 3 - j - k] * 3] <= 128) continue;
        const a: Pt = [p[u], p[u+2]], b: Pt = [p[v], p[v+2]];
        sidewalks.addBox(Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad,
          Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad, { a, b, half: 0, walk: true });
      }
    }
  };
  // Connect an actual entrance to a nearby mapped footway. A path must meet
  // the full width of the landing. Stop beneath its near edge, never at the
  // road centreline, and skip ground that is already paved or obstructed.
  // Stop at the first traffic lane. On a skew footway let the whole
  // width meet the higher paving so no wedge of lawn cuts the exit.
  const forecourt = (x:number,z:number,nx:number,nz:number,width:number,grade:(x:number,z:number)=>number) => {
    const half=width*.5*toMerc, samples=Math.ceil(width/.7);
    let end=0;
    for(let i=1;i<=32;i++) {
      const d=i*.25*toMerc, px=x+nx*d, pz=z+nz*d;
      if(!clearOfRails(px,pz,width/2) || !available(px,pz,width/2,true)) break;
      let blocked=false, traffic=false, covered=true;
      for(let j=0;j<=samples;j++) {
        const side=half*(2*j/samples-1);
        const qx=px+nz*side, qz=pz-nx*side;
        if(!inTile(qx,qz) || blocks.at(qx,qz).some(block=>insideBlock(qx,qz,block)) ||
          Math.abs(grade(qx,qz)-grade(x+nz*side,z-nx*side))>.05+.15*i*.25) {
          blocked=true;
          break;
        }
        let walk=false;
        for(const s of segs.at(qx,qz)) {
          if(segmentDistance(qx,qz,s.a,s.b)>s.half) continue;
          if(s.walk) walk=true;
          else traffic=true;
        }
        covered &&= walk;
      }
      if(blocked) break;
      end=d;
      if(traffic || covered) break;
    }
    return end<.5*toMerc ? null : {x:x+nx*end,z:z+nz*end,half};
  };
  const entranceWalk = (x: number, z: number, nx: number, nz: number, width: number, court = false) => {
    const half = width * .5 * toMerc;
    let end = Infinity, edge = Infinity;
    const nearby = segs.at(x, z);
    const targets = court ? [...nearby, ...sidewalks.at(x, z)] : nearby;
    for (const { a, b, walk, half: radius } of targets) {
      if (!walk) continue;
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      const cross = nx * dz - nz * dx;
      if (!len || Math.abs(cross) < .8 * len) continue;
      const ax = a[0] - x, az = a[1] - z;
      const t = (ax * nz - az * nx) / cross;
      if (Math.min(t, 1 - t) * Math.abs(cross) < half) continue;
      const dist = (ax * dz - az * dx) / cross;
      if (dist <= 0 || dist > (court ? 11 : 5) * toMerc || dist >= end) continue;
      const skew = Math.abs(nx * dx + nz * dz) * half;
      edge = dist - (radius * len + skew) / Math.abs(cross);
      end = radius ? dist - Math.max(0, (radius * len - skew) / Math.abs(cross) - .08 * toMerc)
        : dist + skew / Math.abs(cross);
    }
    if (!Number.isFinite(end) || edge <= (court ? 1.4 : .38) * toMerc) return null;
    const step = .35 * toMerc;
    for (let d = step; d < end + step; d += step) {
      const px = x + nx * Math.min(end, d), pz = z + nz * Math.min(end, d);
      if (!clearOfRails(px, pz, width / 2) || !available(px, pz, width / 2, true)) return null;
      if (segs.at(px, pz).some(s => !s.walk && within(px, pz, s.a, s.b, s.half + half))) return null;
      for (const side of [-half, 0, half]) {
        const qx = px + nz * side, qz = pz - nx * side;
        if (!inTile(qx, qz) || blocks.at(qx, qz).some(block => insideBlock(qx, qz, block))) return null;
        if (court && d < edge && pavedAt?.(qx, qz)) return null;
      }
    }
    return { x: x + nx * end, z: z + nz * end, half };
  };
  // A continuous strip with room to pass on both sides, even in an
  // unmapped alley. Distances include half a sampling interval.
  const bedFits = (x: number, z: number) =>
    x > 4 * toMerc && x < span - 4 * toMerc && z > 4 * toMerc && z < span - 4 * toMerc
    && clear(x, z, 4.5 * toMerc, BED_CLEARANCE * toMerc, undefined, false, 2.4 * toMerc)
    && clearOfRails(x, z, 3) && available(x, z, 2.1);
  return { plants, lamps, shelters, bins, dumpsters, monuments, fountains,
    clearOfRails, available, reserveLine, placeMast, fenceFits, facesStreet, entranceWalk, forecourt, prepareCourts, bedFits };
}
