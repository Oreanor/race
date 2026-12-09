import { METERS_PER_DEGREE, type Position } from './VehicleController.ts';
import { roofClearanceAt, type RoofProfile } from './buildings/RoofGenerator.ts';


type Point = [number, number];
export type Polygon = Point[][];

/** One building for collisions: footprint + roof skin (`crest` already exaggerated). */
export type BuildingSolid = {
  rings: Polygon;
  crest: number;
  roof: RoofProfile;
  /** a raised part (min_height): open below this height over the crest (m) */
  base?: number;
  /**
   * Absolute bottom and top at the two ends of a bridge obstacle. `deck`: the slab cars ride on
   * (not a parapet, a retaining wall or a pier).
   */
  bridge?: { bottom: Point; top: Point; deck?: boolean };
};

/**
 * How high a body stands against the walls around it. A bare number: its altitude, 1.8 m tall.
 * `ground`: a car that keeps no level of its own (traffic) — the ground under it, whether it
 * drives there or on a deck above. The full form: the player's car, with its pitch and size.
 */
export type WallClearance = number | { ground: number } | {
  stepAltitude: number;
  altitude: number;
  height: number;
  pitch: number;
  width?: number;
  length?: number;
};

/** a car drives under a raised part whose underside is this high over its wheels (m) */
const UNDER_CLEARANCE = 3;

/** The clearance is an altitude alone, with the default body around it. */
const bare = (clearance: WallClearance): clearance is number | { ground: number } => typeof clearance === 'number' || 'ground' in clearance;

const NONE: never[] = [];

type CollisionPolygon = {
  rings: Polygon;
  bounds: number[];
  crest: number;
  roof: RoofProfile;
  base: number;
  bridge?: NonNullable<BuildingSolid['bridge']> & { origin: Point; gradient: Point };
};

function inside(point: Point, ring: Point[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if (((a[1] > point[1]) !== (b[1] > point[1]))
      && point[0] < (b[0] - a[0]) * (point[1] - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

function distanceSquared(point: Point, a: Point, b: Point) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return (point[0] - a[0] - t * dx) ** 2 + (point[1] - a[1] - t * dy) ** 2;
}

/** Inside the outer ring and in none of the holes (no copy of the rings: this runs per probe). */
function insideSolid(point: Point, rings: Polygon) {
  if (!inside(point, rings[0] ?? [])) return false;
  for (let i = 1; i < rings.length; i++) if (inside(point, rings[i])) return false;
  return true;
}

export function polygonPenetrationDepth(point: Point, radius: number, polygon: Polygon) {
  let nearestSquared = Infinity;
  for (const ring of polygon) {
    for (let i = 0; i < ring.length; i++) {
      nearestSquared = Math.min(nearestSquared, distanceSquared(point, ring[i], ring[(i + 1) % ring.length]));
    }
  }
  if (!Number.isFinite(nearestSquared)) return 0;

  const distance = Math.sqrt(nearestSquared);
  if (insideSolid(point, polygon)) return radius + distance;
  return distance < radius ? radius - distance : 0;
}

export function circleHitsPolygon(point: Point, radius: number, polygon: Polygon) {
  if (insideSolid(point, polygon)) return true;
  for (const ring of polygon) {
    for (let i = 0; i < ring.length; i++) {
      if (distanceSquared(point, ring[i], ring[(i + 1) % ring.length]) <= radius * radius) return true;
    }
  }
  return false;
}

/** Flat infinite-height stand-in when only rings are known (tests / spawn search). */
function flatSolid(rings: Polygon): BuildingSolid {
  return { rings, crest: 0, roof: { eaves: 1e9, peak: 1e9, half: 0, ridgeA: null, ridgeB: null } };
}

/** grid cell (m) of the polygon index */
const CELL = 20;
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);

function solidsOf(buildings: BuildingSolid[] | Polygon[]): BuildingSolid[] {
  return buildings.length && buildings[0] != null && 'roof' in (buildings[0] as BuildingSolid)
    ? buildings as BuildingSolid[]
    : (buildings as Polygon[]).map(flatSolid);
}

/** The polygons by the CELL-metre cells their bounds touch. */
function gridOf(polygons: CollisionPolygon[]) {
  const grid = new Map<number, CollisionPolygon[]>();
  for (const polygon of polygons) {
    const [x0, y0, x1, y1] = polygon.bounds;
    if (!Number.isFinite(x0 + y0 + x1 + y1)) continue;
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
      for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
        const key = cellKey(cx, cy);
        const list = grid.get(key);
        if (list) list.push(polygon); else grid.set(key, [polygon]);
      }
    }
  }
  return grid;
}

export class BuildingCollisions {
  origin: Position = [0, 0];
  polygons: CollisionPolygon[] = [];
  private cos = 1;
  /**
   * The polygons by the CELL-metre cells their bounds touch. A probe looked at every
   * building around (thousands in an old town), three probes a step, several steps a car,
   * for every car of the traffic every frame: an eighth of the frame went there.
   */
  private grid = new Map<number, CollisionPolygon[]>();

  /** The polygons whose cells a circle of `radius` round `point` touches (one may come twice). */
  private near(point: Point, radius: number): CollisionPolygon[] {
    const x0 = Math.floor((point[0] - radius) / CELL), x1 = Math.floor((point[0] + radius) / CELL);
    const y0 = Math.floor((point[1] - radius) / CELL), y1 = Math.floor((point[1] + radius) / CELL);
    if (x0 === x1 && y0 === y1) return this.grid.get(cellKey(x0, y0)) ?? NONE;
    const out: CollisionPolygon[] = [];
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) {
      const list = this.grid.get(cellKey(cx, cy));
      if (list) for (const polygon of list) out.push(polygon);
    }
    return out;
  }

  private localXZ(at: { x: number; z: number }) {
    const [x, z] = this.local([at.x, at.z]);
    return { x, z };
  }

  local(position: Position): Point {
    return [
      (position[0] - this.origin[0]) * METERS_PER_DEGREE * this.cos,
      (position[1] - this.origin[1]) * METERS_PER_DEGREE,
    ];
  }

  private world(point: Point): Position {
    return [this.origin[0] + point[0] / (METERS_PER_DEGREE * this.cos), this.origin[1] + point[1] / METERS_PER_DEGREE];
  }

  /** Absolute roof altitude at a local-metre point. */
  private roofAlt(point: Point, polygon: CollisionPolygon) {
    return polygon.crest + roofClearanceAt(point[0], point[1], polygon.roof);
  }

  /** Belly clears this building at `point` (small margin so we don't clip the skin). */
  private clears(point: Point, polygon: CollisionPolygon, clearance: WallClearance, shift: number) {
    const body = bare(clearance) ? null : clearance;
    const flat = typeof clearance === 'number' ? clearance : 'ground' in clearance ? clearance.ground : 0;
    if (polygon.bridge) {
      const { bottom, top, origin, gradient, deck } = polygon.bridge;
      const altitude = body ? body.altitude + Math.tan(body.pitch) * shift : flat;
      if (!Number.isFinite(altitude)) return true;
      // Traffic rides the deck with only the ground under it for an altitude: on a low approach
      // that reads as a body inside the slab. The slab lets it by; parapets, walls and piers
      // still stop it.
      if (deck && typeof clearance === 'object' && 'ground' in clearance) return true;
      const t = Math.max(0, Math.min(1, (point[0] - origin[0]) * gradient[0] + (point[1] - origin[1]) * gradient[1]));
      const underside = bottom[0] + (bottom[1] - bottom[0]) * t;
      const surface = top[0] + (top[1] - top[0]) * t;
      const height = body ? body.height : 1.8;
      return altitude >= surface - 0.06 || altitude + height <= underside;
    }
    const altitude = body ? body.stepAltitude : flat;
    // under a raised part (a building on posts, a passage through a block): room to drive below it
    // (no altitude given: we are on the ground it stands on)
    if (polygon.base > 0 && polygon.crest + polygon.base > (Number.isFinite(altitude) ? altitude : polygon.crest) + UNDER_CLEARANCE) return true;
    return altitude > this.roofAlt(point, polygon) - 0.05;
  }

  /**
   * A bus shelter or dumpster just knocked aside: drop the small solids (a few metres across, no
   * roof slope, not a bridge) whose middle is within `radius` m of `at`, from the set and its grid.
   * Rebuilding the whole set for that (every house within 260 m) was a spike in the physics step
   * each time one was hit; the next regular refresh rebuilds it anyway.
   */
  dropSmallAt(at: Position, radius = 5) {
    const [px, py] = this.local(at);
    const gone = new Set<CollisionPolygon>();
    for (const polygon of this.polygons) {
      const [x0, y0, x1, y1] = polygon.bounds;
      if (polygon.bridge || polygon.base > 0 || polygon.roof.half > 0 || Math.max(x1 - x0, y1 - y0) > 8) continue;
      if (Math.hypot((x0 + x1) / 2 - px, (y0 + y1) / 2 - py) <= radius) gone.add(polygon);
    }
    if (!gone.size) return false;
    this.polygons = this.polygons.filter((polygon) => !gone.has(polygon));
    for (const [key, list] of this.grid) {
      const kept = list.filter((polygon) => !gone.has(polygon));
      if (kept.length === list.length) continue;
      if (kept.length) this.grid.set(key, kept); else this.grid.delete(key);
    }
    return true;
  }

  update(origin: Position, buildings: BuildingSolid[] | Polygon[]) {
    this.origin = [...origin];
    this.cos = Math.cos(this.origin[1] * Math.PI / 180);
    this.polygons = solidsOf(buildings).map((building) => this.toPolygon(building));
    this.grid = gridOf(this.polygons);
  }

  /**
   * update() spread over frames, `perStep` buildings a step: a few hundred metres of an old
   * town in one go was a hitch every ~90 m of driving. The walls in force stay as they are
   * until the new set is whole, then it takes over at once.
   */
  *updateSteps(origin: Position, buildings: BuildingSolid[] | Polygon[], perStep = 200): Generator<null, void> {
    const staged = new BuildingCollisions();
    staged.origin = [...origin];
    staged.cos = Math.cos(staged.origin[1] * Math.PI / 180);
    const solids = solidsOf(buildings);
    const polygons: CollisionPolygon[] = [];
    for (let i = 0; i < solids.length; i++) {
      polygons.push(staged.toPolygon(solids[i]));
      if ((i + 1) % perStep === 0 && i + 1 < solids.length) yield null;
    }
    const grid = gridOf(polygons);
    this.origin = staged.origin;
    this.cos = staged.cos;
    this.polygons = polygons;
    this.grid = grid;
  }

  private toPolygon(building: BuildingSolid): CollisionPolygon {
    const localRings = building.rings.map(ring => ring.map(point => this.local(point)));
    const outer = localRings[0] ?? [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of outer) {
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
    const roof: RoofProfile = building.roof.half > 0 && building.roof.ridgeA && building.roof.ridgeB
      ? {
        eaves: building.roof.eaves,
        peak: building.roof.peak,
        half: building.roof.half,
        ridgeA: this.localXZ(building.roof.ridgeA),
        ridgeB: this.localXZ(building.roof.ridgeB),
      }
      : { eaves: building.roof.eaves, peak: building.roof.peak, half: 0, ridgeA: null, ridgeB: null };
    let bridge: CollisionPolygon['bridge'];
    if (building.bridge && outer.length === 4) {
      const origin: Point = [(outer[0][0] + outer[3][0]) / 2, (outer[0][1] + outer[3][1]) / 2];
      const dx = (outer[1][0] + outer[2][0]) / 2 - origin[0];
      const dy = (outer[1][1] + outer[2][1]) / 2 - origin[1];
      const length2 = dx * dx + dy * dy || 1;
      bridge = { ...building.bridge, origin, gradient: [dx / length2, dy / length2] };
    }
    return { rings: localRings, bounds: [x0, y0, x1, y1], crest: building.crest, roof, base: building.base ?? 0, bridge };
  }

  /** Highest roof within the contact patch and below the given altitude. */
  supportAt(position: Position, ceiling = Infinity, radius = 0): number | null {
    const point = this.local(position);
    let best: number | null = null;
    for (const polygon of this.near(point, radius)) {
      if (polygon.bridge) continue; // the road surface supplies the actual drivable deck
      const [x0, y0, x1, y1] = polygon.bounds;
      if (point[0] + radius < x0 || point[0] - radius > x1 || point[1] + radius < y0 || point[1] - radius > y1) continue;
      if (polygon.crest + polygon.roof.eaves > ceiling) continue;
      const covered = insideSolid(point, polygon.rings);
      let contact = covered ? point : null;
      if (!contact && radius > 0) {
        let nearest = radius * radius;
        for (const ring of polygon.rings) {
          for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length];
            const dx = b[0] - a[0], dy = b[1] - a[1];
            const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
            const x = a[0] + t * dx, y = a[1] + t * dy;
            const distance = (point[0] - x) ** 2 + (point[1] - y) ** 2;
            if (distance > nearest) continue;
            nearest = distance;
            contact = [x, y];
          }
        }
      }
      if (!contact) continue;
      const top = this.roofAlt(contact, polygon);
      if (top <= ceiling && (best == null || top > best)) best = top;
    }
    return best;
  }

  /**
   * One step of the swept test. The three body probes span the car plus its
   * widest scale, so `step` must stay below the narrowest façade the engine can
   * ever put in this set — otherwise a long leap (frame hitch, tow, launch) can
   * land all probes on the far side of a wall and read as clear air.
   */
  private static readonly STEP = 0.3;

  private samples(from: Point, to: Point, step = BuildingCollisions.STEP) {
    const distance = Math.hypot(to[0] - from[0], to[1] - from[1]);
    return Math.max(1, Math.ceil(distance / step));
  }

  /** A building stands on the straight line between two points (for shots). */
  sightBlocked(from: Position, to: Position) {
    const a = this.local(from), b = this.local(to);
    const count = this.samples(a, b, 2);
    for (let step = 1; step < count; step++) {
      const t = step / count;
      const point: Point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      for (const polygon of this.near(point, 0)) {
        if (polygon.bridge) continue;
        const [x0, y0, x1, y1] = polygon.bounds;
        if (point[0] < x0 || point[0] > x1 || point[1] < y0 || point[1] > y1) continue;
        if (insideSolid(point, polygon.rings)) return true;
      }
    }
    return false;
  }

  blocked(from: Position, to: Position, heading: number, scale = 1, altitude: WallClearance = -Infinity) {
    return this.hits(this.local(from), this.local(to), heading, scale, altitude);
  }

  /** Glancing hits slide along the wall; head-on stops. Corners skim instead of snagging. */
  resolve(from: Position, to: Position, heading: number, scale = 1, altitude: WallClearance = -Infinity) {
    const start = this.local(from);
    const end = this.local(to);
    if (!this.hits(start, end, heading, scale, altitude)) return { position: to, stopped: false, slid: false };
    const startDepth = this.depth(start, heading, scale, altitude);
    if (startDepth > 0 && this.depth(end, heading, scale, altitude) < startDepth - 1e-6 && !this.deepens(start, end, heading, scale, altitude)) {
      return { position: to, stopped: false, slid: false };
    }
    const slid = this.slide(start, end, heading, scale, altitude);
    if (slid) {
      const slidDepth = this.depth(slid, heading, scale, altitude);
      // Accept slides that skim or ease out — including corner grazes that still touch.
      if (slidDepth <= startDepth + 0.12 && !this.deepens(start, slid, heading, scale, altitude)) {
        return { position: this.world(slid), stopped: false, slid: true };
      }
    }
    const clamped = this.clamp(start, end, heading, scale, altitude);
    const moved = Math.hypot(clamped[0] - start[0], clamped[1] - start[1]) > 0.05;
    return { position: moved ? this.world(clamped) : from, stopped: true, slid: false };
  }

  private hits(from: Point, to: Point, heading: number, scale: number, altitude: WallClearance) {
    const count = this.samples(from, to);
    const startDepth = this.depth(from, heading, scale, altitude);
    // step 0 is `from` and the last step is `to`: neither is measured twice
    let depth = startDepth;
    for (let step = 1; step <= count; step++) {
      const center: Point = step === count ? to : [from[0] + (to[0] - from[0]) * step / count, from[1] + (to[1] - from[1]) * step / count];
      depth = this.depth(center, heading, scale, altitude);
      if (startDepth === 0 && depth > 0) return true;
      if (startDepth > 0 && depth > startDepth + 1e-4) return true;
    }
    return startDepth > 0 && depth >= startDepth - 1e-4;
  }

  private deepens(from: Point, to: Point, heading: number, scale: number, altitude: WallClearance) {
    const start = this.depth(from, heading, scale, altitude);
    const count = this.samples(from, to);
    for (let step = 1; step <= count; step++) {
      const t = step / count;
      const point: Point = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      if (this.depth(point, heading, scale, altitude) > start + 1e-6) return true;
    }
    return false;
  }

  private depth(center: Point, heading: number, scale: number, altitude: WallClearance) {
    let deepest = 0;
    const radius = bare(altitude) || altitude.width == null ? 1.2 * scale : altitude.width / 2;
    const reach = bare(altitude) || altitude.length == null ? 1.1 * scale : Math.max(0, altitude.length / 2 - radius);
    for (let shift = -1; shift <= 1; shift++) {
      const scaledShift = shift * reach;
      const point: Point = [center[0] + Math.sin(heading) * scaledShift, center[1] + Math.cos(heading) * scaledShift];
      for (const polygon of this.near(point, radius)) {
        const [x0, y0, x1, y1] = polygon.bounds;
        if (point[0] + radius < x0 || point[0] - radius > x1 || point[1] + radius < y0 || point[1] - radius > y1) continue;
        if (this.clears(point, polygon, altitude, scaledShift)) continue;
        deepest = Math.max(deepest, polygonPenetrationDepth(point, radius, polygon.rings));
      }
    }
    return deepest;
  }

  private contact(center: Point, heading: number, scale: number, altitude: WallClearance) {
    const radius = bare(altitude) || altitude.width == null ? 1.2 * scale : altitude.width / 2;
    const reach = bare(altitude) || altitude.length == null ? 1.1 * scale : Math.max(0, altitude.length / 2 - radius);
    let best: { point: Point; polygon: CollisionPolygon; depth: number } | null = null;
    for (let shift = -1; shift <= 1; shift++) {
      const scaledShift = shift * reach;
      const point: Point = [center[0] + Math.sin(heading) * scaledShift, center[1] + Math.cos(heading) * scaledShift];
      for (const polygon of this.near(point, radius)) {
        const [x0, y0, x1, y1] = polygon.bounds;
        if (point[0] + radius < x0 || point[0] - radius > x1 || point[1] + radius < y0 || point[1] - radius > y1) continue;
        if (this.clears(point, polygon, altitude, scaledShift)) continue;
        const depth = polygonPenetrationDepth(point, radius, polygon.rings);
        if (depth <= 0) continue;
        if (!best || depth > best.depth) best = { point, polygon, depth };
      }
    }
    return best;
  }

  /** Unit outward normal at `point`; near vertices, blend both edges so corners don't snag. */
  private outward(point: Point, polygon: CollisionPolygon): Point {
    type EdgeHit = { ax: number; ay: number; bx: number; by: number; t: number; dist: number };
    let best: EdgeHit | null = null;
    let ring = polygon.rings[0] ?? [];
    let index = 0;
    for (const candidate of polygon.rings) {
      for (let i = 0; i < candidate.length; i++) {
        const a = candidate[i];
        const b = candidate[(i + 1) % candidate.length];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const span2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / span2));
        const cx = a[0] + t * dx, cy = a[1] + t * dy;
        const dist = Math.hypot(point[0] - cx, point[1] - cy);
        if (!best || dist < best.dist) {
          best = { ax: a[0], ay: a[1], bx: b[0], by: b[1], t, dist };
          ring = candidate;
          index = i;
        }
      }
    }
    if (!best) return [0, 1];

    const edgeNormal = (ax: number, ay: number, bx: number, by: number): Point => {
      const dx = bx - ax, dy = by - ay;
      const span = Math.hypot(dx, dy) || 1;
      // outward for CCW rings: right-hand perpendicular
      let nx = dy / span, ny = -dx / span;
      const mid: Point = [(ax + bx) / 2, (ay + by) / 2];
      if (inside([mid[0] + nx * 0.35, mid[1] + ny * 0.35], polygon.rings[0] ?? [])) {
        nx = -nx;
        ny = -ny;
      }
      return [nx, ny];
    };

    let nx: number;
    let ny: number;
    const corner = 0.22; // metres along the edge — blend so sharp corners feel rounded
    if (best.t <= corner || best.t >= 1 - corner) {
      const prev = ring[(index - 1 + ring.length) % ring.length];
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      const next = ring[(index + 2) % ring.length];
      const n0 = edgeNormal(prev[0], prev[1], a[0], a[1]);
      const n1 = edgeNormal(a[0], a[1], b[0], b[1]);
      const n2 = edgeNormal(b[0], b[1], next[0], next[1]);
      const blend = best.t <= corner ? (corner - best.t) / corner : (best.t - (1 - corner)) / corner;
      const left = best.t <= corner ? n0 : n1;
      const right = best.t <= corner ? n1 : n2;
      nx = left[0] * blend + right[0] * (1 - blend);
      ny = left[1] * blend + right[1] * (1 - blend);
      // At the vertex itself, average both faces (rounded corner).
      if (best.t < 0.02 || best.t > 0.98) {
        nx = left[0] + right[0];
        ny = left[1] + right[1];
      }
      const len = Math.hypot(nx, ny) || 1;
      nx /= len;
      ny /= len;
    } else {
      const closest: Point = [
        best.ax + best.t * (best.bx - best.ax),
        best.ay + best.t * (best.by - best.ay),
      ];
      nx = point[0] - closest[0];
      ny = point[1] - closest[1];
      const length = Math.hypot(nx, ny);
      if (length < 0.001) {
        [nx, ny] = edgeNormal(best.ax, best.ay, best.bx, best.by);
      } else {
        nx /= length;
        ny /= length;
      }
      const solid = insideSolid(point, polygon.rings);
      if (solid || inside([closest[0] + nx * 0.35, closest[1] + ny * 0.35], polygon.rings[0] ?? [])) {
        nx = -nx;
        ny = -ny;
      }
    }
    return [nx, ny];
  }

  private slide(from: Point, to: Point, heading: number, scale: number, altitude: WallClearance) {
    const count = this.samples(from, to);
    let normal: Point | null = null;
    let sink = 0;
    for (let step = 0; step <= count; step++) {
      const t = step / count;
      const center: Point = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      const hit = this.contact(center, heading, scale, altitude);
      if (!hit) continue;
      normal = this.outward(hit.point, hit.polygon);
      sink = hit.depth;
      break;
    }
    if (!normal) return null;
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const into = dx * normal[0] + dy * normal[1];
    // Remove only the component pushing into the wall; keep the tangent.
    let sx = into < 0 ? dx - normal[0] * into : dx;
    let sy = into < 0 ? dy - normal[1] * into : dy;
    // Ease off the face a hair so the next frame does not re-catch the same corner.
    const lift = Math.min(0.18, sink + 0.04);
    sx += normal[0] * lift;
    sy += normal[1] * lift;
    if (Math.hypot(sx, sy) < 1e-8) return null;
    return [from[0] + sx, from[1] + sy] as Point;
  }

  private clamp(from: Point, to: Point, heading: number, scale: number, altitude: WallClearance) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      const point: Point = [from[0] + (to[0] - from[0]) * mid, from[1] + (to[1] - from[1]) * mid];
      if (this.hits(from, point, heading, scale, altitude)) hi = mid;
      else lo = mid;
    }
    if (lo < 0.04) return from;
    return [from[0] + (to[0] - from[0]) * lo, from[1] + (to[1] - from[1]) * lo] as Point;
  }
}
