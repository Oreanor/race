// Planted streets: avenue trees, hedges and street lamps along roads.
// A street is planted, not grown: one species per street with an even spacing,
// chosen per district and road class, so neighbouring streets match (a quarter
// of plane trees, another of stone pines, cypress rows, clipped hedges). Parks
// keep their free planting from game/Vegetation. Lamps stand closer to the kerb,
// half a step off the trees.

import type { MapFeature } from '../../game/WaterCollisionController.ts';
import type { Furniture, Spot, StreetFixture } from './furniture.ts';
import { MONUMENTS, monumentAt } from './monuments.ts';
import { builtUpAt, type Frontage } from './roadside.ts';
import { segmentDistance } from './roadNetwork.ts';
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
const HEDGE_OUT = 2 * WALK_WIDTH + LAWN_HALF + 0.12;
export type Lamp = { x: number; z: number; yaw: number };

// District planting palettes. Only a few long residential streets get a row.
const TABLE: Record<'major' | 'mid' | 'minor', [number, StreetSpecies][]> = {
  major: [[0.18, 'plane'], [0.12, 'pine'], [0.06, 'jacaranda'], [0.09, 'hedge']],
  mid: [[0.14, 'plane'], [0.05, 'jacaranda'], [0.08, 'cypress'], [0.08, 'hedge']],
  minor: [[0.06, 'plane'], [0.04, 'cypress']],
};

function hash(a: number, b: number, salt: number) {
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
  builtUp?: Frontage;
  landings?: [Pt, Pt][];
  furniture?: Pick<Furniture, 'monuments' | 'fountains'>;
  bridge?: { surface: RoadSurfaceData; solids: Float32Array };
};

/** Two parallel spans or a mapped bridge outline can put a wall on
 * what looks like a clear shoulder from the road centreline alone. */
function clearBridgePost(p: Lamp, bridge: NonNullable<StreetContext['bridge']>, toMerc: number) {
  const { surface, solids } = bridge;
  const h = surfaceHeight(surface, p.x, p.z, undefined, 'deck');
  if (h == null) return false;
  const pad = 0.3 * toMerc;
  for (let i = 0; i < solids.length; i += 13) {
    // Only walls and supports intersecting the foot of the lamp.
    if (solids[i+12] || Math.min(solids[i+8], solids[i+10]) > h + 1 ||
        Math.max(solids[i+9], solids[i+11]) < h) continue;
    if (p.x < Math.min(solids[i], solids[i+2], solids[i+4], solids[i+6]) - pad ||
        p.x > Math.max(solids[i], solids[i+2], solids[i+4], solids[i+6]) + pad ||
        p.z < Math.min(solids[i+1], solids[i+3], solids[i+5], solids[i+7]) - pad ||
        p.z > Math.max(solids[i+1], solids[i+3], solids[i+5], solids[i+7]) + pad) continue;
    const ring: Pt[] = [];
    for (let j = i; j < i + 8; j += 2) ring.push([solids[j], solids[j+1]]);
    if (insideRing(p.x, p.z, ring) ||
        ring.some((a, j) => segmentDistance(p.x, p.z, a, ring[(j+1) % 4]) < pad)) return false;
  }
  return true;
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
  const urban = (p: Lamp) => builtUp(p.x, p.z, -Math.sin(p.yaw), -Math.cos(p.yaw));
  const local = (p: number[]): Pt => [mercatorX(p[0]) - corner[0], corner[1] - mercatorY(p[1])];
  const inTile = (x: number, z: number) => x >= 0 && z >= 0 && x < span && z < span;

  // Keep the open space of squares, platforms and sports fields clear too.
  const blocks = new Grid<Pt[]>(40 * toMerc);
  const railAccess = new Set<Pt[]>();
  const paved = (features.transportation ?? []).filter(f => f.geometry.type.endsWith('Polygon'));
  const facilities = (features.landuse ?? []).filter(f => /^(pitch|playground|stadium|parking)$/.test(String(f.properties?.class)));
  for (const f of [...(features.building ?? []), ...(features.water ?? []), ...paved, ...facilities]) {
    const g = f.geometry;
    const polys = g.type === 'Polygon' ? [g.coordinates as number[][][]] : g.type === 'MultiPolygon' ? g.coordinates as number[][][][] : [];
    for (const poly of polys) {
      const ring = (poly[0] ?? []).map(local);
      if (ring.length < 3) continue;
      // Platform paving and unoccupied station outlines reserve space
      // against street furniture, but may carry the railway's own masts.
      const tags = f.properties;
      if (tags && (tags.subclass === 'platform' || tags.hide_3d || poly.length === 1 && context.stationCover?.(tags, ring))) railAccess.add(ring);
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const [x, z] of ring) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
      const pad = 2 * toMerc;
      blocks.addBox(x0 - pad, z0 - pad, x1 + pad, z1 + pad, ring);
    }
  }

  // roads: lines with their half width (mercator meters)
  const roads: Road[] = [];
  const segs = new Grid<{ a: Pt; b: Pt; half: number; street: boolean; pedestrianStreet: boolean; foot: boolean; walk: boolean; carriage: boolean }>(30 * toMerc);
  const tracks = new Grid<{ a: Pt; b: Pt; half: number }>(30 * toMerc);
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
      const carriage = street && !p.brunnel && !Number(p.layer) && /^(motorway|trunk|primary|secondary|tertiary)$/.test(cls);
      // Pedestrian streets also have front doors and windows. Keep ordinary
      // footpaths and pavements from turning a side wall into a frontage.
      const pedestrianStreet = !bridge && !ramp && (cls === 'pedestrian' || sub === 'pedestrian');
      const walk = !ramp && foot && isPedestrianPaving(p);
      const pad = half + (frontage || pedestrianStreet ? 18 : 5) * toMerc;
      for (let i = 1; i < line.length; i++) {
        const a = line[i - 1], b = line[i];
        segs.addBox(Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad, Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad, { a, b, half, street: frontage, pedestrianStreet, foot, walk, carriage });
      }
    }
  }

  const clearOfRails = (x: number, z: number, radius: number) => tracks.at(x, z)
    .every(({ a, b, half }) => segmentDistance(x, z, a, b) >= half + radius * toMerc);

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
          if (blocks.at(px, pz).some(ring => insideRing(px, pz, ring))) { blocked = true; break; }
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
    for (const s of segs.at(x, z)) {
      const gap = segmentDistance(x, z, s.a, s.b) - s.half;
      if (gap < (s.foot ? footGap : kerb)) return false;
      if (s.street && gap <= 18 * toMerc) frontage = true;
      if (yaw === undefined || gap >= 5 * toMerc) continue;
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1];
      if (Math.abs(dx * nx + dz * nz) > 0.6 * Math.hypot(dx, dz)) return false;
    }
    if (requireFrontage && !frontage) return false;
    for (const ring of blocks.at(x, z)) {
      if (mast && railAccess.has(ring)) continue;
      if (insideRing(x, z, ring)) return false;
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const a = ring[j], b = ring[i];
        if (x + radius < Math.min(a[0], b[0]) || x - radius > Math.max(a[0], b[0])
          || z + radius < Math.min(a[1], b[1]) || z - radius > Math.max(a[1], b[1])) continue;
        if (segmentDistance(x, z, a, b) < radius) return false;
      }
    }
    return true;
  };

  const plants: StreetPlant[] = [], lamps: (Lamp & { heightScale: number })[] = [];
  const bins: Lamp[] = [], dumpsters: Lamp[] = [], bollards: Lamp[] = [], shelters: Spot[] = [];
  // Clearance radii in ground metres. Reserve the boarding area and mapped
  // fixtures before fitting lighting and planting into the remaining space.
  const occupied = new Grid<{ a: Pt; b: Pt; r: number }>(12 * toMerc);
  const reserveLine = (a: Pt, b: Pt, r: number) => {
    const pad = (r + 4) * toMerc;
    occupied.addBox(Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad,
      Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad, { a, b, r });
  };
  const reserve = (p: { x: number; z: number }, r: number) => reserveLine([p.x, p.z], [p.x, p.z], r);
  // Only bridge lights and railway masts are meant to stand on a deck.
  const available = (x: number, z: number, r: number, deck = false) => (deck || !pavedAt?.(x, z)) && occupied.at(x, z)
    .every(o => segmentDistance(x, z, o.a, o.b) >= (o.r + r) * toMerc);
  for (const [a, b] of context.landings ?? []) reserveLine(a, b, ZEBRA_HALF);
  // Mapped pedestals and basins can stand in a pedestrian plaza, never in a
  // traffic lane. Use the same accepted list for geometry and collision.
  const fixed = (p: Spot, r: number) => {
    if (!inTile(p.x, p.z) || !clearOfRails(p.x, p.z, r) || !available(p.x, p.z, r)) return false;
    if (segs.at(p.x, p.z).some(s => !s.foot && segmentDistance(p.x, p.z, s.a, s.b) < s.half + r * toMerc)) return false;
    reserve(p, r);
    return true;
  };
  const monuments = (context.furniture?.monuments ?? []).filter(p => fixed(p, Math.hypot(...MONUMENTS[monumentAt(p.seed)].half)));
  const fountains = (context.furniture?.fountains ?? []).filter(p => fixed(p, 3.1));
  const fits = (p: Lamp, r: number, kerb: number, width: number, deck = false, footGap = kerb) =>
    inTile(p.x, p.z) && available(p.x, p.z, r, deck) && clearOfRails(p.x, p.z, width)
    && clear(p.x, p.z, kerb * toMerc, width * toMerc, p.yaw, false, footGap * toMerc);
  // +Z faces the carriageway, +X runs along the pavement.
  const beside = (p: Lamp, along: number, inward = 0) => ({
    x: p.x + (Math.cos(p.yaw) * along + Math.sin(p.yaw) * inward) * toMerc,
    z: p.z + (-Math.sin(p.yaw) * along + Math.cos(p.yaw) * inward) * toMerc,
    yaw: p.yaw,
  });
  // Spacing between like objects is independent of their physical footprint.
  const spacing = (metres: number) => {
    const gap = metres * toMerc;
    const grid = new Grid<Lamp>(gap);
    return (p: Lamp) => {
      if (grid.at(p.x, p.z).some(q => Math.hypot(p.x - q.x, p.z - q.z) < gap)) return false;
      grid.addBox(p.x - gap, p.z - gap, p.x + gap, p.z + gap, p);
      return true;
    };
  };
  const spacedLight = spacing(14), spacedWaste = spacing(30);
  for (const stop of stops) {
    for (const shift of [0, 3, -3, 6, -6]) {
      const p = { ...stop, ...beside(stop, shift) };
      if (!fits(p, 2.5, 1.9, 1.9) || ![-1.7, 1.7].every(d => fits(beside(p, d), 0.8, 1, 0.8))) continue;
      shelters.push(p);
      reserve(p, 2.5);
      break;
    }
  }
  // Retain actual mapped furniture where it fits. Several POIs may mark a
  // single collection point. Never move a bollard out into a carriageway.
  for (const p of fixtures) {
    const large = p.kind === 'dumpster', post = p.kind === 'bollard';
    const r = large ? 1.3 : post ? 0.7 : 0.55;
    const width = large ? 1.2 : post ? 0.35 : 0.5;
    if ((!post && !builtUp(p.x, p.z, 0, 0)) || !inTile(p.x, p.z) || !available(p.x, p.z, r) || !clearOfRails(p.x, p.z, width)
      || !clear(p.x, p.z, width * toMerc, width * toMerc, large ? p.yaw : undefined)) continue;
    if (!post && !spacedWaste(p)) continue;
    (large ? dumpsters : post ? bollards : bins).push(p);
    reserve(p, r);
  }
  for (const shelter of shelters) {
    // A bin belongs to the stop, outside the boarding area. Vary the
    // preferred end deterministically and try the other end if blocked.
    if (!urban(shelter)) continue;
    const along = (shelter.seed & 1 ? 1 : -1) * (3.3 + ((shelter.seed >>> 1) % 8) * 0.1);
    for (const d of [along, -along]) {
      const p = beside(shelter, d, 0.8);
      if (!fits(p, 0.55, 0.5, 0.5) || !spacedWaste(p)) continue;
      bins.push(p); reserve(p, 0.55);
      break;
    }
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
  const rows: { path: Path; size: number; side: number; species: StreetSpecies; step: number }[] = [];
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
    const pitch = (highway ? 48 : major ? 32 : group === 'minor' ? 56 : 44) * toMerc;
    if (species) for (const side of [-lampSide, lampSide]) {
      const row = species === 'hedge'
        ? pathOf({ ...road, line: vergeLine(line, side * (road.half + HEDGE_OUT * toMerc)), half: 0 }) : path;
      rows.push({ path: row, side, size: 0.9 + hash(gx, gz, 31) * 0.25, species, step: major ? pitch : pitch / 2 });
    }
    for (let j = 0; (j + 0.5) * pitch < path.total; j++) {
      const side = j % 2 ? -lampSide : lampSide;
      // Centre the post between the traffic lane and the inner parapet.
      const p = path.at((j + 0.5) * pitch, side, road.bridge ? road.shoulder / 2 : 0.85);
      if (road.bridge && pavedAt) {
        // A taper or a skewed abutment can take away the usable shoulder.
        if (![0, -0.55].every(d => { const q = beside(p, 0, d); return pavedAt(q.x, q.z, true); })) continue;
      }
      // Preserve bridge and highway lighting. Outside settlements a through
      // road gets occasional lights, on the same chainage as its town section.
      if (!road.bridge && !highway && !urban(p) && (group === 'minor' || j % 3 !== 0)) continue;
      if (road.bridge && context.bridge && !clearBridgePost(p, context.bridge, toMerc)) continue;
      if (!fits(p, 1.5, 0.5, 0.4, road.bridge) || !spacedLight(p)) continue;
      lamps.push({ ...p, yaw: p.yaw - Math.PI / 2, heightScale });
      reserve(p, 1);
    }
  }

  for (const { path, size, side, species, step } of rows) {
    if (species === 'hedge' || path.total < 2 * step + 12 * toMerc) continue;
    const plant = (p: Lamp) => {
      plants.push({ ...p, species, s: size, yaw: hash(Math.round(p.x * 10), Math.round(p.z * 10), 3) * 6.28 });
      reserve(p, 4);
    };
    // Trees interleave across the road, clear of the lamp stations.
    // Wait for two consecutive sites before starting a row.
    let previous: Lamp | undefined, started = false;
    for (let s = step * (side > 0 ? 0.25 : 0.75); s < path.total - 6 * toMerc; s += step) {
      const p = path.at(s, side, 2 * WALK_WIDTH + 0.35);
      if (!urban(p) || !fits(p, 4, 2 * WALK_WIDTH + 0.25, 1.9, false, 2)) {
        previous = undefined; started = false; continue;
      }
      if (previous && Math.hypot(p.x - previous.x, p.z - previous.z) >= step * 0.7
        && Math.cos(p.yaw - previous.yaw) > 0.7) {
        if (!started) plant(previous);
        plant(p);
        started = true;
      } else started = false;
      previous = p;
    }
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
    let from = 0, before = 0, open = false;
    for (let k = 0; k <= count; k++) {
      const s = Math.min(path.total, k * step), now = free(s);
      if (now && !open) from = k === 0 ? 0 : edge(before, s);
      if (!now && open) emit(from, edge(s, before));
      before = s; open = now;
    }
    if (open) emit(from, path.total);
  }
  const fenceFits = (x: number, z: number) => available(x, z, 0.5) && clearOfRails(x, z, 1)
    && clear(x, z, 1.5 * toMerc, 0.5 * toMerc, undefined, true);
  // The cantilever can face either way. Check the existing street and rail grids
  // before reserving its foot, including the other track of a double line.
  const placeMast = (p: Lamp, margin: number) => {
    if (!inTile(p.x, p.z) || !clearOfRails(p.x, p.z, margin) || !available(p.x, p.z, 0.65, true)
      || !clear(p.x, p.z, 0.35 * toMerc, 0.25 * toMerc, undefined, false, undefined, true)) return false;
    reserve(p, 0.65);
    return true;
  };
  // Connect an actual entrance to a nearby mapped footway. A path must meet
  // the full width of the landing. Stop beneath its near edge, never at the
  // road centreline, and skip ground that is already paved or obstructed.
  const entranceWalk = (x: number, z: number, nx: number, nz: number, width: number) => {
    const half = width * .5 * toMerc;
    let end = Infinity, edge = Infinity;
    for (const { a, b, walk, half: radius } of segs.at(x, z)) {
      if (!walk) continue;
      const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
      const cross = nx * dz - nz * dx;
      if (!len || Math.abs(cross) < .8 * len) continue;
      const ax = a[0] - x, az = a[1] - z;
      const t = (ax * nz - az * nx) / cross;
      if (Math.min(t, 1 - t) * Math.abs(cross) < half) continue;
      const dist = (ax * dz - az * dx) / cross;
      if (dist <= 0 || dist > 5 * toMerc || dist >= end) continue;
      const skew = Math.abs(nx * dx + nz * dz) * half;
      edge = dist - (radius * len + skew) / Math.abs(cross);
      end = dist - Math.max(0, (radius * len - skew) / Math.abs(cross) - .08 * toMerc);
    }
    if (!Number.isFinite(end) || edge <= .38 * toMerc) return null;
    const step = .35 * toMerc;
    for (let d = step; d < end + step; d += step) {
      const px = x + nx * Math.min(end, d), pz = z + nz * Math.min(end, d);
      if (!clearOfRails(px, pz, width / 2) || !available(px, pz, width / 2, true)) return null;
      if (segs.at(px, pz).some(s => !s.walk && segmentDistance(px, pz, s.a, s.b) < s.half + half)) return null;
      for (const side of [-half, 0, half]) {
        const qx = px + nz * side, qz = pz - nx * side;
        if (!inTile(qx, qz) || blocks.at(qx, qz).some(ring => insideRing(qx, qz, ring))) return null;
      }
    }
    return { x: x + nx * end, z: z + nz * end, half };
  };
  // The mapped kerb may run through a facade. Reserve the central lane
  // only, leaving walkways, driveways and covered passages accessible.
  const inLane = (x: number, z: number) => segs.at(x, z).some(s =>
    s.carriage && segmentDistance(x, z, s.a, s.b) < Math.min(s.half, 2 * toMerc));
  return { plants, lamps, shelters, bins, dumpsters, bollards, monuments, fountains, inLane,
    clearOfRails, available, reserveLine, placeMast, fenceFits, facesStreet, entranceWalk };
}
