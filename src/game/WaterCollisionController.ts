import { circleHitsPolygon, type Polygon } from './BuildingCollisions.ts';
import { type Position, metersBetween, METERS_PER_DEGREE } from './VehicleController.ts';

type Point = [number, number];
type LocalPolygon = { rings: Polygon; bounds: number[]; kind: string };
type LocalBridge = { ax: number; ay: number; bx: number; by: number; half: number };
type BridgeSupport = boolean | ((at: Position, reach: number) => boolean);

export type MapFeature = {
  id?: string | number;
  geometry: { type: string; coordinates: unknown };
  properties?: Record<string, unknown> | null;
};

const METERS = METERS_PER_DEGREE;
const REACH = 900;
/** The shore is looked for this far (m): beyond it the water is as deep as it gets. */
const SHORE_REACH = 250;

/**
 * How deep the water is (m) this far from its nearest shore. The map has no depths, so each kind of
 * water has an average bed: a river falls off at 15% to 10 m, a lake at 10% to 25 m, and the sea
 * has a long shallow beach (3% for 60 m) before it goes down.
 */
export function bedDepth(kind: string, shore: number) {
  if (kind === 'swimming_pool') return Math.min(1.8, shore * 0.5);
  if (kind === 'dock') return Math.min(10, 4 + shore * 0.2);
  if (kind === 'ocean') return Math.min(60, shore) * 0.03 + Math.max(0, shore - 60) * 0.4;
  if (kind === 'lake' || kind === 'pond') return Math.min(25, shore * 0.1);
  return Math.min(10, shore * 0.15);
}

function inside(point: Point, ring: Point[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if ((a[1] > point[1]) !== (b[1] > point[1]) && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

function contained(point: Point, rings: Polygon) {
  if (!rings[0] || !inside(point, rings[0])) return false;
  return !rings.slice(1).some((ring) => inside(point, ring));
}

function distanceToSegment(point: Point, a: Point, b: Point) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(point[0] - a[0] - t * dx, point[1] - a[1] - t * dy);
}

function bboxNear(origin: Position, ring: Point[], meters: number) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]);
    minY = Math.min(minY, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxY = Math.max(maxY, point[1]);
  }
  const x = Math.max(minX, Math.min(origin[0], maxX));
  const y = Math.max(minY, Math.min(origin[1], maxY));
  return metersBetween(origin, [x, y]) <= meters;
}

function polygonsOf(geometry: MapFeature['geometry']): Polygon[] {
  if (geometry.type === 'Polygon') return [geometry.coordinates as Polygon];
  if (geometry.type === 'MultiPolygon') return geometry.coordinates as Polygon[];
  return [];
}

function linesOf(geometry: MapFeature['geometry']): Position[][] {
  if (geometry.type === 'LineString') return [geometry.coordinates as Position[]];
  if (geometry.type === 'MultiLineString') return geometry.coordinates as Position[][];
  return [];
}

function deckHalf(kind: string) {
  // a little generous — OSM centreline ribbons were narrower than the drawn deck
  if (kind === 'motorway' || kind === 'trunk') return 18;
  if (kind === 'primary') return 14;
  if (kind === 'secondary' || kind === 'tertiary') return 11;
  return 9;
}

function isBridge(properties: Record<string, unknown> | null | undefined) {
  const brunnel = properties?.brunnel;
  const bridge = properties?.bridge;
  return brunnel === 'bridge' || bridge === 'yes' || bridge === true || bridge === 1;
}

export class WaterCollisionController {
  private origin: Position = [0, 0];
  private anchor: Position = [0, 0];
  private ready = false;
  private polygons: LocalPolygon[] = [];
  private bridges: LocalBridge[] = [];

  /** True when water polygons around the car are loaded near `position`. */
  near(position: Position, meters = 220) {
    return this.ready && metersBetween(this.anchor, position) < meters;
  }

  /**
   * True when `position` sits in water.
   * `elevated`: car is on a bridge deck — only then the deck ribbon counts as dry.
   * Under a bridge (same XY, river below) must stay wet.
   */
  covers(position: Position, elevated: BridgeSupport = false) {
    if (!this.ready) return false;
    return this.wet(this.local(position), 1.1, elevated) != null;
  }

  /**
   * How deep the water is at `position` (m), by the distance to the nearest shore. Null on dry land.
   * An edge with water on both sides is no shore: there a tile cut the polygon, or one feature runs
   * into another.
   */
  depthAt(position: Position): number | null {
    if (!this.ready) return null;
    const p = this.local(position);
    const under = this.polygonAt(p);
    if (!under) return null;
    let best = SHORE_REACH;
    for (const { rings, bounds } of this.polygons) {
      if (p[0] + best < bounds[0] || p[0] - best > bounds[2] || p[1] + best < bounds[1] || p[1] - best > bounds[3]) continue;
      for (const ring of rings) {
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], b = ring[i + 1 < ring.length ? i + 1 : 0];
          if (Math.min(a[0], b[0]) > p[0] + best || Math.max(a[0], b[0]) < p[0] - best
            || Math.min(a[1], b[1]) > p[1] + best || Math.max(a[1], b[1]) < p[1] - best) continue;
          const dx = b[0] - a[0], dy = b[1] - a[1];
          const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
          let ox = a[0] + t * dx - p[0], oy = a[1] + t * dy - p[1];
          const d = Math.hypot(ox, oy);
          if (d >= best) continue;
          if (d > 1e-3) { ox /= d; oy /= d; } else {
            // right on the line: out is whichever side of it is dry
            const length = Math.hypot(dx, dy) || 1;
            ox = -dy / length; oy = dx / length;
            if (this.polygonAt([p[0] + ox * 0.6, p[1] + oy * 0.6])) { ox = -ox; oy = -oy; }
          }
          if (this.polygonAt([p[0] + ox * (d + 0.6), p[1] + oy * (d + 0.6)])) continue;
          best = d;
        }
      }
    }
    return bedDepth(under.kind, best);
  }

  private polygonAt(point: Point) {
    return this.polygons.find(({ rings, bounds }) => point[0] >= bounds[0] && point[0] <= bounds[2]
      && point[1] >= bounds[1] && point[1] <= bounds[3] && contained(point, rings));
  }

  /**
   * Beacon / mission placement: wet if our loaded polygons say so, else fall back
   * to the map's water features (spots can be far beyond the car's water cache).
   */
  inSea(position: Position, water: Iterable<MapFeature>) {
    if (this.ready && metersBetween(this.origin, position) < REACH) {
      // map queries: bridge ribbons stay dry (no altitude — same as before)
      return this.wet(this.local(position), 0.8, true) != null;
    }
    const point = position as Point;
    for (const feature of water) {
      for (const shape of polygonsOf(feature.geometry)) {
        if (contained(point, shape)) return true;
      }
    }
    return false;
  }

  collect(origin: Position, water: Iterable<MapFeature>, roads: Iterable<MapFeature>) {
    for (const _ of this.collectSteps(origin, water, roads)) { /* synchronous spawn */ }
  }

  *collectSteps(at: Position, water: Iterable<MapFeature>, roads: Iterable<MapFeature>) {
    const origin: Position = [...at];
    const seen = new Set<string>();
    const polygons: Polygon[] = [], kinds: string[] = [];
    let scanned = 0;
    for (const feature of water) {
      if (++scanned % 32 === 0) yield null;
      for (const shape of polygonsOf(feature.geometry)) {
        const outer = shape[0];
        if (!outer || outer.length < 3 || !bboxNear(origin, outer, REACH)) continue;
        const key = `${feature.id ?? ''}:${outer[0][0].toFixed(5)}:${outer[0][1].toFixed(5)}:${outer.length}`;
        if (seen.has(key)) continue;
        seen.add(key);
        polygons.push(shape);
        kinds.push(String(feature.properties?.class ?? ''));
      }
    }
    const bridges: { line: Position[]; half: number }[] = [];
    yield null;
    for (const feature of roads) {
      if (++scanned % 128 === 0) yield null;
      if (!isBridge(feature.properties)) continue;
      const half = deckHalf(String(feature.properties?.class ?? ''));
      for (const line of linesOf(feature.geometry)) {
        if (line.length >= 2 && line.some(point => metersBetween(origin, point) < REACH)) bridges.push({ line, half });
      }
    }
    yield null;
    yield* this.projectSteps(origin, polygons, bridges, kinds);
  }

  update(origin: Position, polygons: Polygon[], bridges: { line: Position[]; half: number }[], kinds: string[] = []) {
    for (const _ of this.projectSteps(origin, polygons, bridges, kinds)) { /* synchronous replacement */ }
  }

  private *projectSteps(origin: Position, polygons: Polygon[], bridges: { line: Position[]; half: number }[], kinds: string[]) {
    const nextPolygons: LocalPolygon[] = [];
    const nextBridges: LocalBridge[] = [];
    const cos = Math.cos(origin[1] * Math.PI / 180);
    const project = (p: Point): Point => [(p[0] - origin[0]) * METERS * cos, (p[1] - origin[1]) * METERS];
    let count = 0;
    for (const [index, polygon] of polygons.entries()) {
      if (!polygon[0] || polygon[0].length < 3) continue;
      const rings: Polygon = [];
      const bounds = [Infinity, Infinity, -Infinity, -Infinity];
      for (const ring of polygon) {
        const points: Point[] = [];
        for (const point of ring) {
          if (++count % 512 === 0) yield null;
          const p = project(point);
          points.push(p);
          if (!rings.length) {
            bounds[0] = Math.min(bounds[0], p[0]);
            bounds[1] = Math.min(bounds[1], p[1]);
            bounds[2] = Math.max(bounds[2], p[0]);
            bounds[3] = Math.max(bounds[3], p[1]);
          }
        }
        rings.push(points);
      }
      nextPolygons.push({ rings, bounds, kind: kinds[index] ?? '' });
    }
    for (const { line, half } of bridges) {
      if (line.length < 2) continue;
      let a = project(line[0]);
      for (let i = 1; i < line.length; i++) {
        if (++count % 512 === 0) yield null;
        const b = project(line[i]);
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.2) nextBridges.push({ ax: a[0], ay: a[1], bx: b[0], by: b[1], half });
        a = b;
      }
    }
    // Every query sees a complete set in one coordinate system, even if a job is cancelled.
    this.origin = [...origin];
    this.anchor = [...origin];
    this.polygons = nextPolygons;
    this.bridges = nextBridges;
    this.ready = true;
  }

  /** `along`: the share of the step that ran along the shore (1: clear of it, or moving off), as BuildingCollisions gives it for a wall. */
  resolve(from: Position, to: Position, heading: number, scale = 1, elevated: BridgeSupport = false) {
    const start = this.local(from);
    const end = this.local(to);
    const size = Math.max(0.35, scale);
    if (!this.hits(start, end, heading, size, elevated)) return { position: to, stopped: false, along: 1 };
    const startDepth = this.depth(start, heading, size, elevated);
    if (startDepth > 0 && this.depth(end, heading, size, elevated) < startDepth - 1e-6 && !this.deepens(start, end, heading, size, elevated)) return { position: to, stopped: false, along: 1 };
    const slid = this.slide(start, end, heading, size, elevated);
    if (slid && (!this.hits(start, slid.position, heading, size, elevated) ||
      (this.hits(start, start, heading, size, elevated) && !this.deepens(start, slid.position, heading, size, elevated)))) {
      return { position: this.world(slid.position), stopped: false, along: slid.along };
    }
    const clamped = this.clamp(start, end, heading, size, elevated);
    const moved = Math.hypot(clamped[0] - start[0], clamped[1] - start[1]) > 0.05;
    return { position: moved ? this.world(clamped) : from, stopped: true, along: 0 };
  }

  private local(point: Position): Point {
    const cos = Math.cos(this.origin[1] * Math.PI / 180);
    return [(point[0] - this.origin[0]) * METERS * cos, (point[1] - this.origin[1]) * METERS];
  }

  private world(point: Point): Position {
    const cos = Math.cos(this.origin[1] * Math.PI / 180);
    return [this.origin[0] + point[0] / (METERS * cos), this.origin[1] + point[1] / METERS];
  }

  private steps(from: Point, to: Point) {
    return Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / 0.4));
  }

  private footprint(center: Point, heading: number, scale: number) {
    return [-1.5, 0, 1.5].map((along): Point => [center[0] + Math.sin(heading) * along * scale, center[1] + Math.cos(heading) * along * scale]);
  }

  private onBridge(point: Point, elevated: BridgeSupport, reach: number) {
    if (typeof elevated === 'function') return elevated(this.world(point), reach);
    // XY ribbon alone is not enough — under-river traffic shares that footprint
    if (!elevated) return false;
    return this.bridges.some((bridge) => distanceToSegment(point, [bridge.ax, bridge.ay], [bridge.bx, bridge.by]) <= bridge.half);
  }

  private wet(point: Point, radius: number, elevated: BridgeSupport = false) {
    for (const polygon of this.polygons) {
      const [x0, y0, x1, y1] = polygon.bounds;
      if (point[0] + radius < x0 || point[0] - radius > x1 || point[1] + radius < y0 || point[1] - radius > y1) continue;
      if (!circleHitsPolygon(point, radius, polygon.rings)) continue;
      const reach = typeof elevated === 'function' && !contained(point, polygon.rings) ? radius : 0;
      if (!this.onBridge(point, elevated, reach)) return polygon;
    }
    return null;
  }

  private hits(from: Point, to: Point, heading: number, scale: number, elevated: BridgeSupport = false) {
    const count = this.steps(from, to);
    const radius = 1.1 * scale;
    for (let step = 0; step <= count; step++) {
      const t = step / count;
      const center: Point = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      for (const sample of this.footprint(center, heading, scale)) if (this.wet(sample, radius, elevated)) return true;
    }
    return false;
  }

  private depth(center: Point, heading: number, scale: number, elevated: BridgeSupport = false) {
    let best = 0;
    for (const sample of this.footprint(center, heading, scale)) {
      for (const polygon of this.polygons) {
        const within = contained(sample, polygon.rings);
        let edge = Infinity;
        for (const ring of polygon.rings) for (let i = 0; i < ring.length; i++) edge = Math.min(edge, distanceToSegment(sample, ring[i], ring[(i + 1) % ring.length]));
        if (edge === Infinity) continue;
        const depth = 1.1 * scale + (within ? edge : -edge);
        if (depth > best && !this.onBridge(sample, elevated, within ? 0 : 1.1 * scale)) best = depth;
      }
    }
    return best;
  }

  private deepens(from: Point, to: Point, heading: number, scale: number, elevated: BridgeSupport = false) {
    const start = this.depth(from, heading, scale, elevated);
    const count = this.steps(from, to);
    for (let step = 1; step <= count; step++) {
      const t = step / count;
      const point: Point = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      if (this.depth(point, heading, scale, elevated) > start + 1e-6) return true;
    }
    return false;
  }

  private outward(point: Point, polygon: LocalPolygon): Point {
    let best = Infinity;
    let ax = 0;
    let ay = 0;
    let bx = 0;
    let by = 0;
    for (const ring of polygon.rings) {
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i];
        const b = ring[(i + 1) % ring.length];
        const distance = distanceToSegment(point, a, b);
        if (distance < best) {
          best = distance;
          ax = a[0];
          ay = a[1];
          bx = b[0];
          by = b[1];
        }
      }
    }
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((point[0] - ax) * dx + (point[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
    const closest: Point = [ax + t * dx, ay + t * dy];
    let nx = point[0] - closest[0];
    let ny = point[1] - closest[1];
    const length = Math.hypot(nx, ny);
    if (length < 0.001) {
      const span = Math.hypot(dx, dy) || 1;
      nx = -dy / span;
      ny = dx / span;
    } else {
      nx /= length;
      ny /= length;
    }
    if (!contained(point, polygon.rings) && contained([closest[0] + nx * 0.4, closest[1] + ny * 0.4], polygon.rings)) {
      nx = -nx;
      ny = -ny;
    }
    if (contained(point, polygon.rings)) {
      nx = -nx;
      ny = -ny;
    }
    return [nx, ny];
  }

  private slide(from: Point, to: Point, heading: number, scale: number, elevated: BridgeSupport = false) {
    const count = this.steps(from, to);
    const radius = 1.1 * scale;
    let normal: Point | null = null;
    for (let step = 0; step <= count && !normal; step++) {
      const t = step / count;
      const center: Point = [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
      for (const sample of this.footprint(center, heading, scale)) {
        const polygon = this.wet(sample, radius, elevated);
        if (!polygon) continue;
        normal = this.outward(sample, polygon);
        break;
      }
    }
    if (!normal) return null;
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const into = dx * normal[0] + dy * normal[1];
    const sx = into < 0 ? dx - normal[0] * into : dx;
    const sy = into < 0 ? dy - normal[1] * into : dy;
    const left = Math.hypot(sx, sy);
    if (left < 1e-8) return null;
    const along = into < 0 ? Math.min(1, left / Math.hypot(dx, dy)) : 1;
    // Off the bank a hair, as off a wall: touching it again on every step would rub the speed away.
    const lift = 0.04;
    return { position: [from[0] + sx + normal[0] * lift, from[1] + sy + normal[1] * lift] as Point, along };
  }

  private clamp(from: Point, to: Point, heading: number, scale: number, elevated: BridgeSupport = false) {
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      const point: Point = [from[0] + (to[0] - from[0]) * mid, from[1] + (to[1] - from[1]) * mid];
      if (this.hits(from, point, heading, scale, elevated)) hi = mid;
      else lo = mid;
    }
    if (lo < 0.04) return from;
    return [from[0] + (to[0] - from[0]) * lo, from[1] + (to[1] - from[1]) * lo] as Point;
  }
}
