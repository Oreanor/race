import { METERS_PER_DEGREE, type Position } from './VehicleController.ts';
import { hipClearance, roofClearanceAt, smoothHipClearance, type RoofProfile } from './buildings/RoofGenerator.ts';


type Point = [number, number];
export type Polygon = Point[][];

/** One building for collisions: footprint + roof skin (`crest` already exaggerated). */
export type BuildingSolid = {
  rings: Polygon;
  crest: number;
  roof: RoofProfile;
  /** Tile damage can lower a roof before the next rebuild of the local collision grid. */
  footprint?: { heights: Float32Array; index: number };
  /** a raised part (min_height): open below this height over the crest (m) */
  base?: number;
  /**
   * Absolute bottom and top at the two ends of a bridge obstacle or fence. With no bottom
   * the obstacle extends to the ground. `deck` marks the slab cars ride on.
   */
  bridge?: { bottom?: Point; top: Point; deck?: boolean; /** Bottom and top of the third vertex of a clipped slab. */ third?: Point };
};

/**
 * How high a body stands against the walls around it. A bare number: its altitude, 1.8 m tall.
 * `ground` gives the support of a traffic car without a wheel or pitch model.
 * The full form describes the player's car, with its pitch and size.
 */
export type WallClearance = number | { ground: number } | {
  stepAltitude: number;
  /** Grounded tracks must be able to sample every ledge the sweep lets them climb. */
  tracked?: boolean;
  altitude: number;
  height: number;
  pitch: number;
  /** Wheel support at the bumper, only while driving on the ground. */
  driveHeight?: (at: Position) => number | null;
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
  footprint?: BuildingSolid['footprint'];
  walkHeight?: number;
  base: number;
  bridge?: NonNullable<BuildingSolid['bridge']> & { origin: Point; gradient: Point; across?: Point };
};

/** Damage flattens the roof, or leaves only a passable outline at zero height. */
function standing(polygon: CollisionPolygon) {
  const source = polygon.footprint;
  if (!source) return true;
  const height = source.heights[source.index];
  if (height === 0) return false;
  if (polygon.roof.surface && polygon.walkHeight != null) {
    // The highest end is above the nominal wall height even when undamaged.
    const drop = polygon.walkHeight - height;
    if (drop > 0) {
      polygon.walkHeight = height;
      polygon.roof.eaves -= drop;
      polygon.roof.peak -= drop;
      for (let i=2;i<polygon.roof.surface.length;i+=3) polygon.roof.surface[i]-=drop;
    }
  } else if (height < polygon.roof.peak) {
    polygon.roof = { eaves: height, peak: height, half: 0, ridgeA: null, ridgeB: null };
    polygon.base = 0;
  }
  return true;
}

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

/** Share of a step along the wall below which the hit is head-on (within ~20° of square): it stops dead. */
const HEAD_ON = 0.35;
/** ... and from which a car held against the wall keeps skimming along it (45° and shallower). */
const SKIM = 0.7;

/**
 * What is left of the speed after a step along a wall. The hit itself takes all that went into the
 * wall. Held against it after that, a shallow skim barely rubs, and a steep one comes to rest.
 */
export function skimKeep(along: number, held: boolean) {
  if (!held) return Math.min(0.97, along);
  const t = Math.max(0, Math.min(1, (along - HEAD_ON) / (SKIM - HEAD_ON)));
  return 0.97 * t * t * (3 - 2 * t);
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
    const { roof } = polygon;
    return polygon.crest + (roof.hip ? hipClearance(point[0], point[1], polygon.rings[0], roof.peak, roof.hip)
      : roofClearanceAt(point[0], point[1], roof));
  }

  /**
   * How high a building stops a body at a local-metre point: its roof; a pyramid's face, stood on, as much
   * lower than where it is drawn as a smooth face there is over the eaves: a wall where a step begins, none on the step.
   */
  private wallAlt(point: Point, polygon: CollisionPolygon) {
    const { roof } = polygon;
    if (!roof.hip) return this.roofAlt(point, polygon);
    const smooth = smoothHipClearance(point[0], point[1], polygon.rings[0], roof);
    return this.roofAlt(point, polygon) - Math.max(0, smooth - roof.eaves);
  }

  /** Belly clears this building at `point` (small margin so we don't clip the skin). */
  private clears(point: Point, polygon: CollisionPolygon, clearance: WallClearance, shift: number, heading: number) {
    if (!standing(polygon)) return true;
    const body = bare(clearance) ? null : clearance;
    const flat = typeof clearance === 'number' ? clearance : 'ground' in clearance ? clearance.ground : 0;
    if (polygon.bridge) {
      const { bottom, top, origin, gradient, deck, third, across } = polygon.bridge;
      const altitude = body ? body.altitude + Math.tan(body.pitch) * shift : flat;
      if (!Number.isFinite(altitude)) return bottom !== undefined || altitude === Infinity;
      // Traffic tracks the surface but has no pitch to clear the uphill
      // end of a slab. Test parapets, walls and piers at its own level.
      if (deck && typeof clearance === 'object' && 'ground' in clearance) return true;
      const dx = point[0] - origin[0], dy = point[1] - origin[1];
      let t = dx * gradient[0] + dy * gradient[1];
      let u = across ? dx * across[0] + dy * across[1] : 0;
      let run = 0, contactRise = 0;
      if (!across) t = Math.max(0, Math.min(1, t));
      else if (t < 0 || u < 0 || t + u > 1) {
        // A wheel overlaps several triangles at once. Clamping barycentric
        // weights can sample the far tip of a thin triangle several metres
        // uphill. Find the actual closest point on its three edges.
        const ring = polygon.rings[0];
        let nearest = Infinity;
        for (let i = 0; i < 3; i++) {
          const a = ring[i], b = ring[(i + 1) % 3];
          const ex = b[0] - a[0], ey = b[1] - a[1];
          const x = point[0] - a[0], y = point[1] - a[1];
          const f = Math.max(0, Math.min(1, (x * ex + y * ey) / (ex * ex + ey * ey || 1)));
          const d = (x - f * ex) ** 2 + (y - f * ey) ** 2;
          if (d >= nearest) continue;
          nearest = d;
          t = i === 0 ? f : i === 1 ? 1 - f : 0;
          u = i === 0 ? 0 : i === 1 ? f : 1 - f;
        }
        run = Math.sqrt(nearest);
        if (deck && body && body.pitch) {
          // A rising approach can meet a horizontal slab. Evaluate the
          // pitched bumper at the point that touched it, including the
          // part of the probe in front of (or behind) its centre.
          const x = t * (ring[1][0] - origin[0]) + u * (ring[2][0] - origin[0]) - dx;
          const y = t * (ring[1][1] - origin[1]) + u * (ring[2][1] - origin[1]) - dy;
          contactRise = (Math.sin(heading) * x + Math.cos(heading) * y) * Math.tan(body.pitch);
        }
      }
      const surface = top[0] + (top[1] - top[0]) * t + (third ? (third[1] - top[0]) * u : 0);
      if (!bottom) return altitude >= surface;
      const underside = bottom[0] + (bottom[1] - bottom[0]) * t + (third ? (third[0] - bottom[0]) * u : 0);
      if (!deck && body?.tracked) return surface <= body.stepAltitude || altitude + body.height <= underside;
      // A tank or a giant steps over a guard as over a kerb: a parapet, or a retaining wall no
      // higher than its step. A car's step is its altitude: the wall stops it.
      if (!deck && body && body.stepAltitude > body.altitude && body.stepAltitude >= surface - 0.06) return true;
      const height = body ? body.height : 1.8;
      // Across the rest of the contact patch a continuous uphill surface
      // can rise by its grade. This applies only to the drivable plate.
      const rise = deck && run && third && across ? run * Math.min(0.13, Math.hypot(
        (top[1] - top[0]) * gradient[0] + (third[1] - top[0]) * across[0],
        (top[1] - top[0]) * gradient[1] + (third[1] - top[0]) * across[1])) : 0;
      const belly = altitude + Math.max(rise, contactRise);
      if (belly >= surface - 0.06 || altitude + height <= underside) return true;
      // The sweep reaches the next road triangle before the wheels do. Allow
      // a short step only if the wheel solver also selects this level there.
      if (!deck || !body?.driveHeight || surface - belly > 0.4) return false;
      let contact = point;
      if (!across && !inside(point, polygon.rings[0])) {
        // The probe centre may still be on the adjoining lane. Query the
        // surface at the edge it actually touched, just inside the slab.
        const ring = polygon.rings[0];
        let nearest = Infinity;
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], b = ring[(i + 1) % ring.length];
          const ex = b[0] - a[0], ey = b[1] - a[1];
          const f = Math.max(0, Math.min(1, ((point[0] - a[0]) * ex + (point[1] - a[1]) * ey) / (ex * ex + ey * ey || 1)));
          const x = a[0] + f * ex, y = a[1] + f * ey;
          const d = (point[0] - x) ** 2 + (point[1] - y) ** 2;
          if (d >= nearest) continue;
          nearest = d;
          contact = [x, y];
        }
        for (const vertex of ring) {
          contact[0] += (vertex[0] - contact[0]) * 1e-5;
          contact[1] += (vertex[1] - contact[1]) * 1e-5;
        }
      } else if (run) {
        const ring = polygon.rings[0];
        // Sample just inside the edge to survive the round trip through lng/lat.
        const a = t * 0.9999 + 1 / 30000, b = u * 0.9999 + 1 / 30000;
        contact = [
          origin[0] + a * (ring[1][0] - origin[0]) + b * (ring[2][0] - origin[0]),
          origin[1] + a * (ring[1][1] - origin[1]) + b * (ring[2][1] - origin[1]),
        ];
      }
      const support = body.driveHeight(this.world(contact));
      // On an ordinary bridge the collision solid ends at the concrete,
      // up to 18 cm below its wearing course. The bumper can meet this
      // solid uphill before the body has pitched to the new grade.
      return support != null && support >= surface - 0.06 && support <= surface + 0.18 + 1e-4 &&
        support <= belly + 0.4;
    }
    const altitude = body ? body.stepAltitude : flat;
    // under a raised part (a building on posts, a passage through a block): room to drive below it
    // (no altitude given: we are on the ground it stands on)
    if (polygon.base > 0 && polygon.crest + polygon.base > (Number.isFinite(altitude) ? altitude : polygon.crest) + UNDER_CLEARANCE) return true;
    const top = this.wallAlt(point, polygon);
    return body?.tracked ? altitude >= top : altitude > top - 0.05;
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
      if (polygon.bridge || polygon.base > 0 || polygon.roof.half > 0 || polygon.roof.surface || Math.max(x1 - x0, y1 - y0) > 8) continue;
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
    const surface = building.roof.surface?.slice();
    if (surface) for (let i=0;i<surface.length;i+=3) {
      [surface[i],surface[i+1]]=this.local([surface[i],surface[i+1]]);
    }
    const roof: RoofProfile = surface ? { ...building.roof, surface } : building.roof.hip
      ? { ...building.roof, ridgeA: building.roof.ridgeA && this.localXZ(building.roof.ridgeA), ridgeB: null }
      : building.roof.half > 0 && building.roof.ridgeA && building.roof.ridgeB
      ? {
        eaves: building.roof.eaves,
        peak: building.roof.peak,
        half: building.roof.half,
        ridgeA: this.localXZ(building.roof.ridgeA),
        ridgeB: this.localXZ(building.roof.ridgeB),
      }
      : { eaves: building.roof.eaves, peak: building.roof.peak, half: 0, ridgeA: null, ridgeB: null };
    let bridge: CollisionPolygon['bridge'];
    if (building.bridge?.third && outer.length === 3) {
      const [a, b, c] = outer;
      const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - a[0], vy = c[1] - a[1];
      const det = ux * vy - uy * vx || 1;
      bridge = { ...building.bridge, origin: a, gradient: [vy / det, -vx / det], across: [-uy / det, ux / det] };
    } else if (building.bridge && outer.length === 4) {
      const origin: Point = [(outer[0][0] + outer[3][0]) / 2, (outer[0][1] + outer[3][1]) / 2];
      const dx = (outer[1][0] + outer[2][0]) / 2 - origin[0];
      const dy = (outer[1][1] + outer[2][1]) / 2 - origin[1];
      const length2 = dx * dx + dy * dy || 1;
      bridge = { ...building.bridge, origin, gradient: [dx / length2, dy / length2] };
    }
    const walkHeight=surface && building.footprint?.heights[building.footprint.index];
    return { rings: localRings, bounds: [x0, y0, x1, y1], crest: building.crest, roof, walkHeight, footprint: building.footprint, base: building.base ?? 0, bridge };
  }

  /** Highest roof within the contact patch and below the given altitude. */
  supportAt(position: Position, ceiling = Infinity, radius = 0): number | null {
    const point = this.local(position);
    let best: number | null = null;
    for (const polygon of this.near(point, radius)) {
      if (polygon.bridge) continue; // decks have road support, and fences are too thin to land on
      const [x0, y0, x1, y1] = polygon.bounds;
      if (point[0] + radius < x0 || point[0] - radius > x1 || point[1] + radius < y0 || point[1] - radius > y1) continue;
      if (!standing(polygon) || polygon.crest + polygon.roof.eaves > ceiling) continue;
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

  /** Horizontal contacts for climbing bodies and individual feet. Test the
   * actual edge and its local height, even for a hand-width parapet. */
  bridgeWall(from: Position, to: Position, altitude: number) {
    const [x, y] = this.local(from), [u, v] = this.local(to);
    const dx = u - x, dy = v - y;
    let best = Infinity;
    let hit: { point: Position; altitude: number; top: number; normal: [number, number, number] } | null = null;
    for (const polygon of this.near([(x + u) / 2, (y + v) / 2], Math.max(Math.abs(dx), Math.abs(dy)) / 2)) {
      const bridge = polygon.bridge;
      if (!bridge?.bottom) continue; // excludes fences
      const [x0, y0, x1, y1] = polygon.bounds;
      if (Math.max(x, u) < x0 || Math.min(x, u) > x1 || Math.max(y, v) < y0 || Math.min(y, v) > y1) continue;
      const ring = polygon.rings[0];
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const ax = ring[j][0], ay = ring[j][1], ex = ring[i][0] - ax, ey = ring[i][1] - ay;
        const det = dx * ey - dy * ex;
        if (Math.abs(det) < 1e-9) continue;
        const t = ((ax - x) * ey - (ay - y) * ex) / det;
        if (t < 0 || t > 1 || t >= best) continue;
        const s = ((ax - x) * dy - (ay - y) * dx) / det;
        if (s < 0 || s > 1) continue;
        const px = x + t * dx, py = y + t * dy;
        const { origin, gradient, across, third, bottom, top } = bridge;
        const a = Math.max(0, Math.min(1, (px - origin[0]) * gradient[0] + (py - origin[1]) * gradient[1]));
        const b = across ? (px - origin[0]) * across[0] + (py - origin[1]) * across[1] : 0;
        const roof = top[0] + a * (top[1] - top[0]) + (third ? b * (third[1] - top[0]) : 0);
        const base = bottom[0] + a * (bottom[1] - bottom[0]) + (third ? b * (third[0] - bottom[0]) : 0);
        if (altitude < base || altitude > roof) continue;
        const inv = Math.sign(det) / Math.hypot(ex, ey);
        hit = { point: this.world([px, py]), altitude, top: roof, normal: [-ey * inv, 0, ex * inv] };
        best = t;
      }
    }
    return hit;
  }

  /**
   * The highest top of a bridge's walls (parapets, retaining walls, piers: no deck) within `radius`
   * of `position` and no higher than `ceiling`: what a track rides up on as it crosses one.
   */
  wallTopAt(position: Position, ceiling: number, radius = 0): number | null {
    const point = this.local(position);
    let best: number | null = null;
    for (const polygon of this.near(point, radius)) {
      const bridge = polygon.bridge;
      if (!bridge?.bottom || bridge.deck) continue;
      const [x0, y0, x1, y1] = polygon.bounds;
      if (point[0] + radius < x0 || point[0] - radius > x1 || point[1] + radius < y0 || point[1] - radius > y1) continue;
      if (!circleHitsPolygon(point, radius, polygon.rings)) continue;
      const t = Math.max(0, Math.min(1, (point[0] - bridge.origin[0]) * bridge.gradient[0] + (point[1] - bridge.origin[1]) * bridge.gradient[1]));
      const top = bridge.top[0] + (bridge.top[1] - bridge.top[0]) * t;
      if (top <= ceiling && (best == null || top > best)) best = top;
    }
    return best;
  }

  /**
   * The roof at `position` to stand on again, the one nearest to `altitude`, or null off any building. The
   * relief may read a little differently from one visit to the next, so a level that has come out inside
   * another part (a pyramid is steps within steps) goes up to the first one that is open above.
   */
  standAt(position: Position, altitude: number): number | null {
    const point = this.local(position);
    const parts: { bottom: number; top: number }[] = [];
    for (const polygon of this.near(point, 0)) {
      if (polygon.bridge || !standing(polygon) || !insideSolid(point, polygon.rings)) continue;
      parts.push({ bottom: polygon.base > 0 ? polygon.crest + polygon.base : -Infinity, top: this.roofAlt(point, polygon) });
    }
    if (!parts.length) return null;
    let level = parts.reduce((best, { top }) => Math.abs(top - altitude) < Math.abs(best - altitude) ? top : best, Infinity);
    for (const { bottom, top } of parts.sort((a, b) => a.top - b.top)) {
      if (top > level && bottom < level + UNDER_CLEARANCE) level = top;
    }
    return level;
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
        if (standing(polygon) && insideSolid(point, polygon.rings)) return true;
      }
    }
    return false;
  }

  blocked(from: Position, to: Position, heading: number, scale = 1, altitude: WallClearance = -Infinity) {
    const start = this.local(from), end = this.local(to);
    const candidates = this.sweepCandidates(start, end, heading, scale, altitude);
    if (candidates?.length === 0) return false;
    const depth = this.depth(start, heading, scale, altitude, candidates);
    return this.hits(start, end, heading, scale, altitude, depth, candidates);
  }

  /** No wall touches it standing there. */
  clearAt(at: Position, heading: number, scale: number, altitude: WallClearance) {
    return this.depth(this.local(at), heading, scale, altitude) === 0;
  }

  /** Fit the next lean of a stationary car. Below the tipping point it may
   * slide a few cm away from one face, never into the opposite wall. */
  fitLean(at: Position, heading: number, shape: WallClearance, canSlide: boolean): Position | null {
    const center = this.local(at);
    const hit = this.contact(center, heading, 1, shape);
    if (!hit) return at;
    if (!canSlide || hit.depth > 0.08) return null;
    const [nx, ny] = this.outward(hit.point, hit.polygon);
    const push = hit.depth + 0.003;
    const eased: Point = [center[0] + nx * push, center[1] + ny * push];
    return this.depth(eased, heading, 1, shape) === 0 ? this.world(eased) : null;
  }

  /** A normal wall slide needs a little lateral space. In a tight channel
   * travel parallel to the contacted face instead, in the same gear. */
  alongWall(from: Position, heading: number, travel: number, shape: WallClearance) {
    const start = this.local(from);
    const end: Point = [start[0] + Math.sin(heading) * travel, start[1] + Math.cos(heading) * travel];
    const hit = this.contact(end, heading, 1, shape);
    if (!hit) return null;
    const [nx, ny] = this.outward(hit.point, hit.polygon);
    // The tangent has two directions. Take the small correction only.
    const turn = Math.atan(Math.tan(Math.atan2(-ny, nx) - heading));
    if (Math.abs(turn) > Math.PI / 12) return null;
    const aligned = heading + turn;
    const to = this.world([start[0] + Math.sin(aligned) * travel, start[1] + Math.cos(aligned) * travel]);
    if (this.depth(start, aligned, 1, shape) > 0 || this.blocked(from, to, aligned, 1, shape)) return null;
    return { position: to, heading: aligned };
  }

  /** One grid query covers all three probes through a short, straight move.
   * Long sweeps keep the local lookup to avoid visiting a large rectangle. */
  private sweepCandidates(a: Point, b: Point, heading: number, scale: number, altitude: WallClearance) {
    const radius = bare(altitude) || altitude.width == null ? 1.2 * scale : altitude.width / 2;
    const reach = bare(altitude) || altitude.length == null ? 1.1 * scale : Math.max(0, altitude.length / 2 - radius);
    const rx = radius + Math.abs(Math.sin(heading) * reach) + 1e-8;
    const ry = radius + Math.abs(Math.cos(heading) * reach) + 1e-8;
    const left = Math.min(a[0], b[0]) - rx, right = Math.max(a[0], b[0]) + rx;
    const bottom = Math.min(a[1], b[1]) - ry, top = Math.max(a[1], b[1]) + ry;
    if (right - left > CELL || top - bottom > CELL) return undefined;
    let result: CollisionPolygon[] | undefined;
    for (let x = Math.floor(left / CELL); x <= Math.floor(right / CELL); x++) {
      for (let y = Math.floor(bottom / CELL); y <= Math.floor(top / CELL); y++) {
        const cell = this.grid.get(cellKey(x, y));
        if (!cell) continue;
        for (const polygon of cell) {
          const box = polygon.bounds;
          if (box[0] > right || box[2] < left || box[1] > top || box[3] < bottom) continue;
          if (!result) result = [polygon];
          else if (!result.includes(polygon)) result.push(polygon);
        }
      }
    }
    return result ?? NONE;
  }

  /**
   * Glancing hits slide along the wall; near head-on ones stop. `along` is the share of the step
   * that ran along the wall (1 a graze, 0 square into it): `skimKeep` turns it into speed.
   */
  resolve(from: Position, to: Position, heading: number, scale = 1, altitude: WallClearance = -Infinity) {
    const start = this.local(from);
    const end = this.local(to);
    const candidates = this.sweepCandidates(start, end, heading, scale, altitude);
    if (candidates?.length === 0) return { position: to, stopped: false, slid: false };
    const startDepth = this.depth(start, heading, scale, altitude, candidates);
    if (!this.hits(start, end, heading, scale, altitude, startDepth, candidates)) return { position: to, stopped: false, slid: false };
    if (startDepth > 0 && this.depth(end, heading, scale, altitude) < startDepth - 1e-6 && !this.deepens(start, end, heading, scale, altitude)) {
      return { position: to, stopped: false, slid: false };
    }
    const slid = this.slide(start, end, heading, scale, altitude);
    if (slid && slid.along > HEAD_ON) {
      const slidDepth = this.depth(slid.position, heading, scale, altitude);
      // Accept slides that skim or ease out — including corner grazes that still touch.
      if (slidDepth <= startDepth + 0.12 && !this.deepens(start, slid.position, heading, scale, altitude)) {
        return { position: this.world(slid.position), stopped: false, slid: true, along: slid.along };
      }
    }
    const clamped = this.clamp(start, end, heading, scale, altitude, startDepth, candidates);
    const moved = Math.hypot(clamped[0] - start[0], clamped[1] - start[1]) > 0.05;
    return { position: moved ? this.world(clamped) : from, stopped: true, slid: false };
  }

  private hits(from: Point, to: Point, heading: number, scale: number, altitude: WallClearance, startDepth: number, candidates?: CollisionPolygon[]) {
    const count = this.samples(from, to);
    // step 0 is `from` and the last step is `to`: neither is measured twice
    let depth = startDepth;
    for (let step = 1; step <= count; step++) {
      const center: Point = step === count ? to : [from[0] + (to[0] - from[0]) * step / count, from[1] + (to[1] - from[1]) * step / count];
      depth = this.depth(center, heading, scale, altitude, candidates);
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

  private depth(center: Point, heading: number, scale: number, altitude: WallClearance, candidates?: CollisionPolygon[]) {
    let deepest = 0;
    const radius = bare(altitude) || altitude.width == null ? 1.2 * scale : altitude.width / 2;
    const reach = bare(altitude) || altitude.length == null ? 1.1 * scale : Math.max(0, altitude.length / 2 - radius);
    for (let shift = -1; shift <= 1; shift++) {
      const scaledShift = shift * reach;
      const point: Point = [center[0] + Math.sin(heading) * scaledShift, center[1] + Math.cos(heading) * scaledShift];
      for (const polygon of candidates ?? this.near(point, radius)) {
        const [x0, y0, x1, y1] = polygon.bounds;
        if (point[0] + radius < x0 || point[0] - radius > x1 || point[1] + radius < y0 || point[1] - radius > y1) continue;
        if (this.clears(point, polygon, altitude, scaledShift, heading)) continue;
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
        if (this.clears(point, polygon, altitude, scaledShift, heading)) continue;
        const depth = polygonPenetrationDepth(point, radius, polygon.rings);
        if (depth <= 0) continue;
        if (!best || depth > best.depth) best = { point, polygon, depth };
      }
    }
    return best;
  }

  /**
   * Unit normal out of the wall at `point`: away from the nearest place on its outline. Round a
   * corner it turns with the bumper, so a hit off the corner's edge skims by, and one square on
   * the face meets the face all the way to its end.
   */
  private outward(point: Point, polygon: CollisionPolygon): Point {
    let best = Infinity;
    let nx = 0, ny = 1;
    let ex = 1, ey = 0;
    for (const ring of polygon.rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const span2 = dx * dx + dy * dy;
        if (span2 < 1e-10) continue; // a closed ring repeats its first point
        const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / span2));
        const ox = point[0] - a[0] - t * dx, oy = point[1] - a[1] - t * dy;
        const dist = Math.hypot(ox, oy);
        if (dist >= best) continue;
        best = dist;
        nx = ox; ny = oy;
        ex = dx; ey = dy;
      }
    }
    if (best === Infinity) return [0, 1];
    if (best < 0.001) {
      // right on the outline: square to the edge, to the side that is open
      const span = Math.hypot(ex, ey);
      nx = ey / span; ny = -ex / span;
      return insideSolid([point[0] + nx * 0.05, point[1] + ny * 0.05], polygon.rings) ? [-nx, -ny] : [nx, ny];
    }
    const sign = insideSolid(point, polygon.rings) ? -1 : 1;
    return [sign * nx / best, sign * ny / best];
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
    const total = Math.hypot(dx, dy);
    const along = into < 0 && total > 1e-8 ? Math.sqrt(Math.max(0, 1 - (into / total) ** 2)) : 1;
    return { position: [from[0] + sx, from[1] + sy] as Point, along };
  }

  private clamp(from: Point, to: Point, heading: number, scale: number, altitude: WallClearance, startDepth: number, candidates?: CollisionPolygon[]) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      const point: Point = [from[0] + (to[0] - from[0]) * mid, from[1] + (to[1] - from[1]) * mid];
      if (this.hits(from, point, heading, scale, altitude, startDepth, candidates)) hi = mid;
      else lo = mid;
    }
    if (lo < 0.04) return from;
    return [from[0] + (to[0] - from[0]) * lo, from[1] + (to[1] - from[1]) * lo] as Point;
  }
}
