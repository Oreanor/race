import type { HornCall } from '../audio/trafficHorn.ts';
import { isWheeledCar, type Car } from '../config/vehicle.config.ts';
import { Nitro } from './Nitro.ts';
import type { MapFeature } from './WaterCollisionController.ts';
import { VehicleController, type Position, metersBetween, METERS_PER_DEGREE, offsetPosition } from './VehicleController.ts';
import { raceCourse, RACE_CHECKPOINTS, type RaceCourse } from './RaceCourse.ts';
import { carShootsGuns, hasEmergencySiren, isAmbulanceWreckId, TOW_CAR_ID } from './tuning.ts';
import type { RoadSide } from './trafficRules.ts';
import { canReverse, giveWay, type ClearLane, type Passing, type RoadUser } from './ai/TrafficYield.ts';
import { keySeed, seededRandom } from '../world3d/map/sharedRandom.ts';
import { ROAD_CLEARANCE } from '../world3d/tiles/roadNetwork.ts';

const ROAD_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']);
const NODE_SNAP_METERS = 2.5;
const SAMPLE_METERS = 10;
const JOIN_METERS = 4.5;

// 8 m cells span just over 5 million columns around the equator.
function cellId(x: number, y: number) { return y * 8388608 + x; }

/** Right-hand lane centre (a negative offset: the left one); reversing travel direction puts traffic on the other side. */
export function trafficLanePoint(from: Position, to: Position, offset = 1.5): Position {
  const h = headingTo(from, to);
  return offsetPosition(to, Math.cos(h) * offset, -Math.sin(h) * offset);
}

type RoadVertex = { line: Position[]; index: number };
/** One link in both directions. Zero owners means a join inferred from nearby tips. */
type RoadEdge = { distance: number; owners: number; a: RoadNode; b: RoadNode };
type RoadNode = {
  id: string; position: Position; level: number; owners: number; end: boolean;
  edges: Map<string, RoadEdge>; vertices?: RoadVertex[];
  searchSlot?: number;
};
export type RoadSource = { key: string; repaired: boolean };
type TileRoads = { repaired: boolean; keys: Set<string>; previous?: Set<string> };
type QueueEntry = { id: string; distance: number };
export type RoadPickup = { id: string; position: Position };

function headingTo(a: Position, b: Position) {
  const cos = Math.cos(a[1] * Math.PI / 180);
  return Math.atan2((b[0] - a[0]) * METERS_PER_DEGREE * cos, (b[1] - a[1]) * METERS_PER_DEGREE);
}

function angleDifference(a: number, b: number) {
  const delta = a - b;
  return Math.atan2(Math.sin(delta), Math.cos(delta));
}

function linesOf(feature: MapFeature): Position[][] {
  const coordinates = feature.geometry.coordinates;
  if (feature.geometry.type === 'LineString') return [coordinates as Position[]];
  if (feature.geometry.type === 'MultiLineString') return coordinates as Position[][];
  return [];
}

function lineKey(line: Position[], level: number) {
  const pointKey = (point: Position) => `${point[0].toFixed(5)},${point[1].toFixed(5)}`;
  const forward = line.map(pointKey).join(';');
  const reverse = [...line].reverse().map(pointKey).join(';');
  const key = forward < reverse ? forward : reverse;
  return level ? key + '@' + level : key;
}

const isEnd = (v: RoadVertex) => v.index === 0 || v.index === v.line.length - 1;

/** Only mapped vertices can connect storeys. A grid cell also contains
 * interpolated samples and can represent several distinct source points. */
function sharedLanding(a: RoadNode, b: RoadNode) {
  if (!a.vertices || !b.vertices) return false;
  for (const v of a.vertices) for (const w of b.vertices) {
    if (!isEnd(v) && !isEnd(w)) continue;
    const p = v.line[v.index], q = w.line[w.index];
    if (p[0] === q[0] && p[1] === q[1]) return true;
  }
  return false;
}

class MinQueue {
  private items: QueueEntry[] = [];
  private head = { id: '', distance: 0 };
  size = 0;

  push(id: string, distance: number) {
    let index = this.size++;
    const item = this.items[index] ?? { id, distance };
    item.id = id;
    item.distance = distance;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);
      if (this.items[parent].distance <= item.distance) break;
      this.items[index] = this.items[parent];
      index = parent;
    }
    this.items[index] = item;
  }

  // The head is valid until the next pop. Reuse the vacated slot on push.
  pop(): QueueEntry {
    const first = this.items[0];
    this.head.id = first.id;
    this.head.distance = first.distance;
    const last = this.items[--this.size];
    this.items[this.size] = first;
    if (!this.size) return this.head;
    let index = 0;
    while (index * 2 + 1 < this.size) {
      let child = index * 2 + 1;
      if (child + 1 < this.size && this.items[child + 1].distance < this.items[child].distance) child++;
      if (last.distance <= this.items[child].distance) break;
      this.items[index] = this.items[child];
      index = child;
    }
    this.items[index] = last;
    return this.head;
  }
}

/** a road feature's drivable lines with their keys, worked out once */
const featureLines = new WeakMap<MapFeature, { key: string; line: Position[]; level: number }[]>();

/** a line's lng/lat box, worked out once */
const lineBoxes = new WeakMap<Position[], [number, number, number, number]>();
function lineBox(line: Position[]) {
  let box = lineBoxes.get(line);
  if (!box) {
    box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const p of line) { box[0] = Math.min(box[0], p[0]); box[1] = Math.min(box[1], p[1]); box[2] = Math.max(box[2], p[0]); box[3] = Math.max(box[3], p[1]); }
    lineBoxes.set(line, box);
  }
  return box;
}

type KerbSpot = { id: string; position: Position; heading: number; on: Position };
const kerbCache = new WeakMap<Position[], { spacing: number; side: number; scaleX: number; spots: KerbSpot[] }>();
const pickupCache = new WeakMap<Position[], { spacing: number; spots: RoadPickup[] }>();

function linePickups(line: Position[], spacing: number) {
  const cached = pickupCache.get(line);
  if (cached?.spacing === spacing) return cached.spots;
  const spots: RoadPickup[] = [];
  let traveled = 0, next = spacing / 2;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i];
    const length = metersBetween(a, b);
    while (next <= traveled + length) {
      const t = length ? (next - traveled) / length : 0;
      const position: Position = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      // Persistent keys use the latitude of the 8 m row, never the first loaded road.
      const y = Math.round(position[1] * METERS_PER_DEGREE / 8);
      const scale = METERS_PER_DEGREE * Math.cos(y * 8 / METERS_PER_DEGREE * Math.PI / 180);
      const id = `v2:${Math.round(position[0] * scale / 8)}:${y}`;
      spots.push({ id, position });
      next += spacing;
    }
    traveled += length;
  }
  pickupCache.set(line, { spacing, spots });
  return spots;
}

export class TrafficRoadNetwork {
  private lines = new Map<string, Position[]>();
  private kerbArea?: { west: number; east: number; south: number; north: number; lines: [string, Position[]][] };
  private readonly frontier = new MinQueue();
  private tileRoads = new Map<string, TileRoads>();
  private nodes = new Map<string, RoadNode>();
  // Preserve the graph's insertion order for seeded spawns. Appending a
  // streamed road is cheap, removal invalidates the order until the next pick.
  private spawnOrder?: RoadNode[] = [];
  private scaleX = METERS_PER_DEGREE;
  /** which side they drive and park on here (the game sets it by the country) */
  side: RoadSide = 1;
  private pendingLines = new Map<string, { line: Position[]; level: number }>();
  private retiring = new Set<string>();
  /** line ends taken into the graph and not yet joined to the roads they meet */
  private unstitched: RoadNode[] = [];
  private stitchedCount = 0;
  private lineNodes = new Map<string, RoadNode[]>();
  private spatialCells = new Map<number, Set<RoadNode>>();
  revision = 0;
  private routeBudget = Infinity;
  // Synchronous searches share a workspace sized by the largest search.
  // Keep only IDs here so unloading a tile can release its nodes and edges.
  private readonly search: { id: string; cost: number; previous: string; first: string; heuristic: number }[] = [];

  /** Shared by all bots and physics catch-up steps in one rendered frame. */
  beginFrame(routeBudgetMs = 2) { this.routeBudget = routeBudgetMs; }

  routeForBot(position: Position, heading: number, seed: number, destination?: Position): Position[] | null {
    if (this.routeBudget <= 0) return null;
    const started = performance.now();
    const nearest = this.nearest(position, new Set<string>(), 0, 220)
      ?? this.nearest(position, new Set<string>(), 0, 500);
    const result = nearest ? this.route(nearest.id, heading, seed, destination, started + this.routeBudget) : [];
    this.routeBudget -= performance.now() - started;
    return result;
  }

  addFeatures(features: Iterable<MapFeature>, tile?: RoadSource, last = true) {
    let source = tile && this.tileRoads.get(tile.key);
    if (tile && source?.repaired !== tile.repaired) {
      // Include a partially staged version if an earlier read was interrupted.
      if (source?.previous) for (const key of source.previous) source.keys.add(key);
      source = { repaired: tile.repaired, keys: new Set(), previous: source?.keys };
      this.tileRoads.set(tile.key, source);
    }
    let changed = false;
    for (const feature of features) {
      // A feature object is the same one on every read of its tile: its lines are cleaned and
      // keyed once (every scoop used to key every road of the city again: ~1 M toFixed a time)
      let lines = featureLines.get(feature);
      if (!lines) {
        lines = [];
        const p = feature.properties;
        if (ROAD_CLASSES.has(String(p?.class ?? ''))) {
          const level = Number(p?.layer ?? (p?.brunnel === 'bridge' ? 1 : p?.brunnel === 'tunnel' ? -1 : 0)) || 0;
          for (const rawLine of linesOf(feature)) {
            const line = rawLine.filter(point => Number.isFinite(point[0]) && Number.isFinite(point[1]));
            if (line.length >= 2) lines.push({ key: lineKey(line, level), line, level });
          }
        }
        featureLines.set(feature, lines);
      }
      for (const { key, line, level } of lines) {
        source?.keys.add(key);
        source?.previous?.delete(key);
        this.retiring.delete(key);
        if (this.lines.has(key)) continue;
        const copy = line.map(point => [point[0], point[1]] as Position);
        this.lines.set(key, copy);
        this.kerbArea = undefined;
        this.pendingLines.set(key, { line: copy, level });
        changed = true;
      }
    }
    if (!tile || !source || !last) return changed;
    if (source.previous) {
      // A neighbouring tile can still own the old line, including in reverse order.
      const owners = [...this.tileRoads.values()];
      for (const key of source.previous) {
        if (!this.lines.has(key) || owners.some(t => t.keys.has(key))) continue;
        this.retiring.add(key);
        changed = true;
      }
      source.previous = undefined;
    }
    if (!source.keys.size) this.tileRoads.delete(tile.key);
    return changed;
  }

  /**
   * The roads that have come in, taken into the graph a slice at a time (a city's worth in one
   * go was 225 ms inside a single frame): yields between slices, returns whether anything
   * changed. Until it ends, routes run over the part of the graph that is in. A run dropped
   * half-way (the car was carried elsewhere and the world's work begun again) loses nothing:
   * the next one joins the ends it left.
   */
  *flushSteps(sliceMs = 1.5): Generator<null, boolean> {
    if (!this.pendingLines.size && !this.unstitched.length && !this.retiring.size) return false;
    if (!this.nodes.size && this.pendingLines.size === this.lines.size) {
      const firstLine = this.lines.values().next().value as Position[] | undefined;
      if (firstLine?.length) this.scaleX = METERS_PER_DEGREE * Math.cos(firstLine[0][1] * Math.PI / 180);
    }
    let sliceFrom = performance.now();
    for (const [key, { line, level }] of this.pendingLines) {
      this.lineNodes.set(key, this.ingestLine(line, level));
      this.pendingLines.delete(key);
      if (performance.now() - sliceFrom > sliceMs) { yield null; sliceFrom = performance.now(); }
    }
    // once, at the end (a T-junction onto a line of a later slice would be missed), and only
    // the ends still in the graph: a prune may have run between slices
    while (this.stitchedCount < this.unstitched.length) {
      const end = this.unstitched[this.stitchedCount++];
      if (this.nodes.get(end.id) === end) this.stitch(end);
      if (this.stitchedCount % 8 === 0 && performance.now() - sliceFrom >= sliceMs) {
        yield null;
        sliceFrom = performance.now();
      }
    }
    this.unstitched.length = this.stitchedCount = 0;
    // Keep the previous street routable through every yield until its replacement is joined.
    for (const key of this.retiring) {
      const line = this.lines.get(key);
      if (line) this.removeLine(key, line);
    }
    this.retiring.clear();
    // once: coins and the bots' routes are worked out again by it
    this.revision++;
    return true;
  }

  /** The same in one go (the first load, tests). */
  flushRebuild() {
    const steps = this.flushSteps(Infinity);
    let step = steps.next();
    while (!step.done) step = steps.next();
    return step.value;
  }

  /** A query on an empty graph builds it at once; on a graph being added to, it runs over what is in. */
  private ensureBuilt() {
    if (this.pendingLines.size && !this.nodes.size) this.flushRebuild();
  }

  /** lines have gone whose tiles still name them: a run of pruneSteps was dropped half-way */
  private halfPruned = false;

  /** Retain intersecting roads, including long segments crossing the retained area. */
  prune(center: Position, radius = 6000) {
    const steps = this.pruneSteps(center, radius, Infinity);
    let step = steps.next();
    while (!step.done) step = steps.next();
    return step.value;
  }

  /**
   * The same a slice at a time: in a jet the roads of a whole district fall behind at once, and
   * taking them out in one go was 80 ms inside a single frame, every few seconds. Between slices
   * the graph is whole, only still a little larger than it has to be.
   */
  *pruneSteps(center: Position, radius = 6000, sliceMs = 1): Generator<null, boolean> {
    let sliceFrom = performance.now();
    const dx = radius / (METERS_PER_DEGREE * Math.cos(center[1] * Math.PI / 180));
    const dy = radius / METERS_PER_DEGREE;
    for (const [key, line] of this.lines) {
      if (performance.now() - sliceFrom >= sliceMs) { yield null; sliceFrom = performance.now(); }
      const [west, south, east, north] = lineBox(line);
      if (east >= center[0] - dx && west <= center[0] + dx && north >= center[1] - dy && south <= center[1] + dy) continue;
      this.removeLine(key, line);
      this.halfPruned = true;
    }
    const changed = this.halfPruned;
    if (changed) {
      for (const [tile, source] of this.tileRoads) {
        for (const key of source.keys) if (!this.lines.has(key)) source.keys.delete(key);
        if (source.previous) for (const key of source.previous) if (!this.lines.has(key)) source.previous.delete(key);
        if (!source.keys.size && !source.previous?.size) this.tileRoads.delete(tile);
      }
      this.halfPruned = false;
      this.revision++;
    }
    return changed;
  }

  private removeLine(key: string, line: Position[]) {
    this.lines.delete(key);
    this.kerbArea = undefined;
    this.pendingLines.delete(key);
    const path = this.lineNodes.get(key);
    if (!path) return;
    // Drop every traversal, including repeated ones, before rechecking the remaining joins.
    for (let i = 1; i < path.length; i++) {
      const edge = path[i - 1].edges.get(path[i].id);
      if (edge) edge.owners--;
    }
    for (const node of path) {
      const { id } = node;
      if (--node.owners > 0) {
        if (node.vertices) {
          node.vertices = node.vertices.filter(v => v.line !== line);
          node.end = node.vertices.some(isEnd);
        }
        for (const [otherId, edge] of node.edges) {
          if (edge.owners) continue;
          const other = this.nodes.get(otherId)!;
          if (this.canJoin(node, other, edge.distance)) continue;
          node.edges.delete(otherId);
          other.edges.delete(id);
        }
        continue;
      }
      for (const neighbour of node.edges.keys()) this.nodes.get(neighbour)?.edges.delete(id);
      const cellKey = this.spatialKey(node.position);
      const cell = this.spatialCells.get(cellKey);
      cell?.delete(node);
      if (!cell?.size) this.spatialCells.delete(cellKey);
      this.nodes.delete(id);
      this.spawnOrder = undefined;
    }
    this.lineNodes.delete(key);
  }

  private spatialKey(position: Position) {
    return cellId(Math.floor(position[0] * this.scaleX / 8), Math.floor(position[1] * METERS_PER_DEGREE / 8));
  }

  nearest(position: Position, excluded: Set<string> = new Set(), separation = 0, maxDistance = 70) {
    this.ensureBuilt();
    let best: RoadNode | null = null;
    let bestDistance = maxDistance;
    // ring by ring through the 8 m cells round the point (a whole city of nodes took ~7 ms)
    const rings = Math.ceil(maxDistance / 8) + 1;
    if (rings <= 64) {
      const cx = Math.floor(position[0] * this.scaleX / 8), cy = Math.floor(position[1] * METERS_PER_DEGREE / 8);
      for (let r = 0; r <= rings; r++) {
        // nothing in this ring can beat what we have
        if ((r - 1) * 8 > bestDistance) break;
        // Only the two border columns span the full height. Keep the original
        // traversal order so equidistant nodes still break ties the same way.
        for (let dx = -r; dx <= r; dx++) {
          const stride = Math.abs(dx) === r ? 1 : 2 * r;
          for (let dy = -r; dy <= r; dy += stride) {
            const cell = this.spatialCells.get(cellId(cx + dx, cy + dy));
            if (!cell) continue;
            for (const node of cell) {
              if (excluded.has(node.id)) continue;
              const distance = metersBetween(node.position, position);
              if (distance < separation || distance >= bestDistance) continue;
              best = node;
              bestDistance = distance;
            }
          }
        }
      }
      return best;
    }
    for (const node of this.nodes.values()) {
      if (excluded.has(node.id)) continue;
      const distance = metersBetween(node.position, position);
      if (distance < separation || distance >= bestDistance) continue;
      best = node;
      bestDistance = distance;
      if (bestDistance < 8) break; // close enough — don't scan the whole city
    }
    return best;
  }

  /** Random road node in a distance band — for spreading bots across the city. */
  randomAway(position: Position, excluded: Set<string>, minDistance: number, maxDistance: number, seed: number) {
    this.ensureBuilt();
    // Sample the graph instead of allocating every node in the band (race/arena maps get huge).
    const stride = Math.max(1, Math.floor(this.nodes.size / 900));
    const startAt = Math.abs(seed) % Math.max(1, stride);
    const nodes = this.spawnOrder ??= Array.from(this.nodes.values());
    if (!Number.isInteger(startAt)) return null;
    const pick = (minD: number, maxD: number, loose: boolean) => {
      const hits: RoadNode[] = [];
      for (let i = startAt; i < nodes.length; i += stride) {
        const node = nodes[i];
        if (!loose && Math.abs(node.position[1] - position[1]) * METERS_PER_DEGREE > maxD) continue;
        const distance = metersBetween(node.position, position);
        if (loose) {
          if (distance < minD) continue;
        } else if (distance < minD || distance > maxD) continue;
        if (excluded.size && excluded.has(node.id)) continue;
        // Prefer an unambiguous spawn at a shared landing.
        if (node.level !== 0 && this.nodes.has(this.nodeId(node.position, 0))) continue;
        hits.push(node);
        if (hits.length >= 48) break;
      }
      return hits.length ? hits[Math.abs(seed) % hits.length] : null;
    };
    return pick(minDistance, maxDistance, false)
      ?? pick(Math.min(90, minDistance * 0.4), maxDistance * 1.5, true);
  }

  /**
   * Places at the kerb every `spacing` m along the roads: `side` m right of the centre
   * line, facing along it. Ids come from the rounded spot, the same for everybody.
   */
  /**
   * Spots at the kerb every `spacing` m along each road, `offset` m out from its centre on the side they drive;
   * `on` is the centre point, for a narrower street to pull the spot in. Each road starts
   * at its own stable offset — short ways (a city of short blocks, Tokyo) get spots too.
   */
  kerbSpots(center: Position, radius = 600, spacing = 90, offset = 4.4): KerbSpot[] {
    const side = offset * this.side;
    const out: KerbSpot[] = [];
    const ids = new Set<string>();
    // only roads whose box reaches the circle: a big city has tens of thousands of ways
    const rx = radius / this.scaleX, ry = radius / METERS_PER_DEGREE;
    // Keep a conservative, insertion-ordered working set for nearby queries.
    // Always repeat the exact box and circle checks at the current position.
    let area = this.kerbArea;
    if (!area || center[0]-rx < area.west || center[0]+rx > area.east ||
        center[1]-ry < area.south || center[1]+ry > area.north) {
      const x = (radius+120) / this.scaleX, y = (radius+120) / METERS_PER_DEGREE;
      area = { west:center[0]-x, east:center[0]+x, south:center[1]-y, north:center[1]+y, lines:[] };
      for (const entry of this.lines) {
        const box = lineBox(entry[1]);
        if (box[0] <= area.east && box[2] >= area.west && box[1] <= area.north && box[3] >= area.south) area.lines.push(entry);
      }
      this.kerbArea = area;
    }
    for (const [key, line] of area.lines) {
      const box = lineBox(line);
      if (box[0] > center[0] + rx || box[2] < center[0] - rx || box[1] > center[1] + ry || box[3] < center[1] - ry) continue;
      // a line's spots do not depend on where we are: worked out once a line (its key, a long
      // string of coordinates, was hashed again for every line in reach each second)
      let known = kerbCache.get(line);
      if (!known || known.spacing !== spacing || known.side !== side || known.scaleX !== this.scaleX) {
        const spots: KerbSpot[] = [];
        let traveled = 0;
        let h = 2166136261;
        for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
        let next = 12 + ((h >>> 0) % 1000) / 1000 * spacing;
        for (let index = 1; index < line.length; index++) {
          const from = line[index - 1];
          const to = line[index];
          const length = metersBetween(from, to);
          const heading = headingTo(from, to);
          while (next <= traveled + length) {
            const fraction = length > 0 ? (next - traveled) / length : 0;
            const on: Position = [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
            next += spacing;
            const position: Position = [
              on[0] + Math.cos(heading) * side / this.scaleX,
              on[1] - Math.sin(heading) * side / METERS_PER_DEGREE,
            ];
            spots.push({ id: `${Math.round(position[0] * this.scaleX / 10)}:${Math.round(position[1] * METERS_PER_DEGREE / 10)}`, position, heading, on });
          }
          traveled += length;
        }
        kerbCache.set(line, known = { spacing, side, scaleX: this.scaleX, spots });
      }
      for (const spot of known.spots) {
        if (metersBetween(center, spot.on) > radius || ids.has(spot.id)) continue;
        ids.add(spot.id);
        out.push(spot);
      }
    }
    return out;
  }

  /**
   * Spots along the roads every `spacing` m (nearest `limit` within `radius`). Out of town a
   * road is all there is, so a dense row keeps the drive paying; in town `limit` caps the count.
   */
  legacyPickupId(position: Position) {
    return `${Math.round(position[0] * this.scaleX / 8)}:${Math.round(position[1] * METERS_PER_DEGREE / 8)}`;
  }

  pickupLocations(center: Position, radius = 650, limit = 110, spacing = 40): RoadPickup[] {
    const steps = this.pickupLocationSteps(center, radius, limit, spacing);
    let result = steps.next();
    while (!result.done) result = steps.next();
    return result.value;
  }

  *pickupLocationSteps(center: Position, radius: number, limit: number, spacing: number): Generator<null, RoadPickup[]> {
    if (!(spacing > 0) || limit <= 0) return [];
    let scanned = 0;
    const candidates = new Map<string, RoadPickup & { distance: number }>();
    // only roads whose box reaches the circle (as kerbSpots): the network holds the roads 6 km round
    const rx = radius / this.scaleX, ry = radius / METERS_PER_DEGREE;
    for (const line of this.lines.values()) {
      if (++scanned % 128 === 0) yield null;
      const box = lineBox(line);
      if (box[0] > center[0] + rx || box[2] < center[0] - rx || box[1] > center[1] + ry || box[3] < center[1] - ry) continue;
      for (const { id, position } of linePickups(line, spacing)) {
        const distance = metersBetween(center, position);
        if (distance > radius) continue;
        const prev = candidates.get(id);
        if (!prev || distance < prev.distance) candidates.set(id, { id, position, distance });
      }
    }
    const spacingSquared = spacing * spacing;
    const cos = Math.cos(center[1] * Math.PI / 180);
    const nearby = new Map<number, Position[]>();
    const selected: RoadPickup[] = [];
    yield null;
    const ordered = [...candidates.values()]
      .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id));

    let checked = 0;
    for (const candidate of ordered) {
      if (checked++ % 64 === 0) yield null;
      const x = (candidate.position[0] - center[0]) * METERS_PER_DEGREE * cos;
      const y = (candidate.position[1] - center[1]) * METERS_PER_DEGREE;
      const cellX = Math.floor(x / spacing);
      const cellY = Math.floor(y / spacing);
      let tooClose = false;
      for (let dx = -1; dx <= 1 && !tooClose; dx++) {
        for (let dy = -1; dy <= 1 && !tooClose; dy++) {
          for (const point of nearby.get(cellId(cellX + dx, cellY + dy)) ?? []) {
            const pointX = (point[0] - center[0]) * METERS_PER_DEGREE * cos;
            const pointY = (point[1] - center[1]) * METERS_PER_DEGREE;
            if ((pointX - x) ** 2 + (pointY - y) ** 2 < spacingSquared * 0.998) {
              tooClose = true;
              break;
            }
          }
        }
      }
      if (tooClose) continue;
      const key = cellId(cellX, cellY);
      const points = nearby.get(key) ?? [];
      points.push(candidate.position);
      nearby.set(key, points);
      selected.push({ id: candidate.id, position: [...candidate.position] });
      if (selected.length >= limit) break;
    }

    return selected;
  }

  destinationAhead(position: Position, heading: number, seed: number) {
    const start = this.nearest(position, new Set<string>(), 0, 500);
    if (!start) return null;
    const route = this.route(start.id, heading, seed);
    return route.length > 1 ? [...route[route.length - 1]] as Position : null;
  }

  /** One bounded search per yield: preparing a long race does not stall a frame. */
  *planRace(position: Position, heading: number, seed: number, available: (p: Position) => boolean = () => true): Generator<null, RaceCourse | null> {
    this.ensureBuilt();
    const start = this.nearest(position, new Set(), 0, 120);
    if (!start) return null;
    // Pick one representative per 100 m square. A graph's insertion order
    // depends on streaming, and must not choose the checkpoints of a race.
    const cells = new Map<number, RoadNode>();
    const sx = METERS_PER_DEGREE * Math.cos(position[1] * Math.PI / 180);
    for (const node of this.nodes.values()) {
      const x = Math.floor(node.position[0] * sx / 100);
      const y = Math.floor(node.position[1] * METERS_PER_DEGREE / 100);
      const key = cellId(x, y);
      const prev = cells.get(key);
      if (!prev || node.position[0] < prev.position[0] ||
          (node.position[0] === prev.position[0] && node.position[1] < prev.position[1])) cells.set(key, node);
    }
    const pool = [...cells].map(([key, node]) => ({ node, noise: keySeed(seed + ':' + key) / 2 ** 32 }));
    const network = this;
    let searches = 0;
    function* extend(cursor: RoadNode, incoming: number, legs: Position[][], gates: Position[], zigzag: boolean, bend: number): Generator<null, RaceCourse | null> {
      if (legs.length === RACE_CHECKPOINTS + 1) return raceCourse(position, legs);
      const leg = legs.length;
      const sign = zigzag && leg % 2 === 0 ? -bend : bend;
      const desired = leg === 0 ? heading : incoming + sign * (zigzag ? 1.95 : 1.15);
      const ranked: { node: RoadNode; score: number }[] = [];
      pool.forEach(({ node, noise }) => {
        const d = metersBetween(cursor.position, node.position);
        if (d < 900 || d > 1400 || gates.some(p => metersBetween(p, node.position) < 300)) return;
        const bearing = headingTo(cursor.position, node.position);
        const turn = angleDifference(bearing, incoming) * sign;
        if (leg === 0 ? Math.cos(angleDifference(bearing, heading)) < 0.1
          : turn < (zigzag ? 1.35 : 0.5) || turn > (zigzag ? 2.55 : 2.15)) return;
        ranked.push({ node, score: Math.abs(angleDifference(bearing, desired)) * 2 + Math.abs(d - 1050) / 900 + noise * 0.25 });
      });
      ranked.sort((a, b) => a.score - b.score || a.node.position[0] - b.node.position[0] || a.node.position[1] - b.node.position[1]);
      const tried: Position[] = [];
      for (const { node: goal } of ranked) {
        if (searches >= 160 || tried.length >= 10) break;
        if (tried.some(p => metersBetween(p, goal.position) < 180) || !available(goal.position)) continue;
        tried.push(goal.position);
        searches++;
        yield null;
        // route already caps expansions. Time-based cutoffs would change a
        // checkpoint on a slower machine. Yield between searches instead.
        const route = network.route(cursor.id, incoming, seed, goal.position);
        const end = route[route.length - 1];
        if (!end || metersBetween(end, goal.position) > 40 || metersBetween(cursor.position, end) < 850 || !route.every(available)) continue;
        const next = network.nearest(end, new Set(), 0, 10);
        if (!next) continue;
        const course = yield* extend(next, headingTo(cursor.position, end), [...legs, route], [...gates, end], zigzag, bend);
        if (course) return course;
      }
      return null;
    }
    const bend = (seed & 2) === 0 ? 1 : -1;
    const course = yield* extend(start, heading, [], [position], (seed & 1) === 0, bend);
    if (course) return course;
    searches = 0;
    return yield* extend(start, heading, [], [position], false, -bend);
  }

  route(startId: string, heading: number, seed: number, destination?: Position, deadline = Infinity) {
    this.ensureBuilt();
    const start = this.nodes.get(startId);
    if (!start) return [];
    const records = this.search;
    let used = 0;
    const visit = (node: RoadNode) => {
      // Old slots can be assigned to different roads on the next search.
      const slot = node.searchSlot;
      if (slot != null && slot < used && records[slot].id === node.id) return records[slot];
      node.searchSlot = used;
      const record = records[used++] ??= { id: '', cost: Infinity, previous: '', first: '', heuristic: 0 };
      record.id = node.id;
      record.heuristic = destination ? metersBetween(node.position, destination) : 0;
      record.cost = Infinity;
      record.previous = record.first = '';
      return record;
    };
    const origin = visit(start);
    origin.cost = 0;
    const queue = this.frontier;
    queue.size = 0;
    // With a finish line: A* toward goal in ~2 km chunks (full 5 km Dijkstra kills race FPS).
    // Without: cheap wander Dijkstra.
    const maxDist = destination ? 2200 : 4200;
    const maxExpand = destination ? 1400 : 1600;
    queue.push(startId, origin.heuristic);
    const wander: string[] = [];
    let bestId: string | null = null;
    let bestScore = Infinity;
    let expanded = 0;
    // a small loaded network (its edge, an island) may have nothing 700 m away:
    // then the farthest place ahead, so the bot keeps driving instead of standing
    let farId: string | null = null;
    let farG = 10;

    while (queue.size) {
      const current = queue.pop();
      const node = this.nodes.get(current.id);
      if (!node) continue;
      const state = records[node.searchSlot!];
      const g = state.cost;
      // Priority is f = g+h; skip stale heap entries.
      if (current.distance !== g + state.heuristic) continue;
      if (g > maxDist || ++expanded > maxExpand) break;
      if (deadline !== Infinity && (expanded & 31) === 0 && performance.now() >= deadline) break;

      if (destination) {
        if (current.id !== startId) {
          const d = state.heuristic;
          const score = d + g * 0.04;
          if (score < bestScore) { bestScore = score; bestId = current.id; }
          if (d <= 40) break;
        }
      } else if (current.id !== startId && (g >= 700 ? g <= 4200 && wander.length < 40 : g > farG)) {
        const firstStep = state.first;
        const next = firstStep ? this.nodes.get(firstStep) : undefined;
        if (!next || Math.cos(angleDifference(headingTo(start.position, next.position), heading)) > -0.55) {
          if (g >= 700) {
            wander.push(current.id);
            // Only the first 40 settled destinations participate in the
            // choice. Positive edge costs cannot improve their paths later.
            if (wander.length === 40) break;
          }
          else { farId = current.id; farG = g; }
        }
      }
      // Iterate values directly: no temporary [id, edge] pairs or global
      // string lookups for the thousands of links inspected per route.
      for (const edge of node.edges.values()) {
        const nextG = g + edge.distance;
        const nextNode = edge.a === node ? edge.b : edge.a;
        const neighbor = nextNode.id;
        const next = visit(nextNode);
        if (nextG >= next.cost) continue;
        next.cost = nextG;
        next.previous = current.id;
        next.first = current.id === startId ? neighbor : state.first;
        queue.push(neighbor, nextG + next.heuristic);
      }
    }

    const target = destination
      ? bestId
      : (wander.length ? wander[Math.abs(seed) % wander.length] : farId);
    if (!target) return [];
    const routeIds = [target];
    while (routeIds[routeIds.length - 1] !== startId) {
      const node = this.nodes.get(routeIds[routeIds.length - 1])!;
      const parent = records[node.searchSlot!].previous;
      if (!parent) return [];
      routeIds.push(parent);
    }
    routeIds.reverse();
    // A transfer at a shared landing is one waypoint in the driving path.
    const path: Position[] = [];
    for (const id of routeIds) {
      const p = this.nodes.get(id)!.position, prev = path.at(-1);
      if (!prev || p[0] !== prev[0] || p[1] !== prev[1]) path.push(p);
    }
    return path;
  }

  private nodeId(position: Position, level: number) {
    const x = Math.round(position[0] * this.scaleX / NODE_SNAP_METERS);
    const y = Math.round(position[1] * METERS_PER_DEGREE / NODE_SNAP_METERS);
    return level ? `${x}:${y}:${level}` : `${x}:${y}`;
  }

  private addNode(position: Position, level: number, vertex?: RoadVertex) {
    const id = this.nodeId(position, level);
    let node = this.nodes.get(id);
    const fresh = !node;
    if (!node) {
      node = { id, position: [...position], level, owners: 0, end: false, edges: new Map() };
      this.nodes.set(id, node);
      this.spawnOrder?.push(node);
      const key = this.spatialKey(position);
      let cell = this.spatialCells.get(key);
      if (!cell) this.spatialCells.set(key, cell = new Set());
      cell.add(node);
    }
    if (vertex) {
      if (node.vertices) node.vertices.push(vertex);
      else node.vertices = [vertex];
    }
    // An earlier endpoint may now meet a real vertex in a previously sampled cell.
    if ((fresh || vertex) && (this.revision || this.stitchedCount)) this.stitch(node, true);
    return node;
  }

  private canJoin(a: RoadNode, b: RoadNode, distance: number) {
    return distance <= JOIN_METERS && (a.end || b.end) && (a.level === b.level || sharedLanding(a, b));
  }

  private connect(a: RoadNode, b: RoadNode, mapped: boolean) {
    if (a === b) return;
    const existing = a.edges.get(b.id);
    if (existing) {
      if (mapped) existing.owners++;
      return;
    }
    const distance = metersBetween(a.position, b.position);
    if (distance < 0.1 && a.level === b.level) return;
    if (!mapped && !this.canJoin(a, b, distance)) return;
    const edge = { distance, owners: mapped ? 1 : 0, a, b };
    a.edges.set(b.id, edge);
    b.edges.set(a.id, edge);
  }

  private ingestLine(line: Position[], level: number) {
    const path: RoadNode[] = [];
    for (let index = 1; index < line.length; index++) {
      const from = line[index - 1];
      const to = line[index];
      const length = metersBetween(from, to);
      const steps = Math.max(1, Math.ceil(length / SAMPLE_METERS));
      for (let step = index === 1 ? 0 : 1; step <= steps; step++) {
        const fraction = step / steps;
        const point = step === 0 ? index - 1 : step === steps ? index : -1;
        const position: Position = point >= 0 ? line[point] : [from[0] + (to[0] - from[0]) * fraction, from[1] + (to[1] - from[1]) * fraction];
        const vertex = point >= 0 ? { line, index: point } : undefined;
        const node = this.addNode(position, level, vertex);
        node.owners++;
        if (path.length) this.connect(path[path.length - 1], node, true);
        path.push(node);
        if (vertex && isEnd(vertex)) {
          node.end = true;
          this.unstitched.push(node);
        }
      }
    }
    return path;
  }

  private stitch(endpoint: RoadNode, endsOnly = false) {
    const x = endpoint.position[0] * this.scaleX, y = endpoint.position[1] * METERS_PER_DEGREE;
    const east = Math.floor((x + JOIN_METERS) / 8), north = Math.floor((y + JOIN_METERS) / 8);
    for (let i = Math.floor((x - JOIN_METERS) / 8); i <= east; i++) {
      for (let j = Math.floor((y - JOIN_METERS) / 8); j <= north; j++) {
        const cell = this.spatialCells.get(cellId(i, j));
        if (!cell) continue;
        for (const nearby of cell) {
          if (endsOnly && !nearby.end) continue;
          this.connect(endpoint, nearby, false);
        }
      }
    }
  }
}

export type BotMood = 'explore' | 'hunt';
export type TrafficPeer = { id: string; position: Position; alive: boolean };

/** Pick once per driver. Waiting longer must not turn a quiet driver into a noisy one. */
function driverHorn(id: string, car: Car, seed: number) {
  if (!isWheeledCar(car.id) || hasEmergencySiren(id) || id === TOW_CAR_ID || isAmbulanceWreckId(id)) return;
  const random = seededRandom(keySeed(id) ^ seed);
  if (random() >= 0.5) return;
  const kind: HornCall['kind'] = random() < 0.5 ? 'double' : 'insistent';
  return { kind, delay: 140 + random() * 230, at: -Infinity, readyAt: -Infinity };
}

/** Repeated contact extends the quiet period without restarting the current call. */
export function honk(bot: TrafficBot, now: number) {
  const horn = bot.horn;
  if (!horn) return;
  if (now >= horn.readyAt) horn.at = now + horn.delay;
  horn.readyAt = now + 6000;
}

/** Announce the start over several traffic snapshots. Peers play the rhythm locally. */
export function hornSignal(bot: TrafficBot, now: number) {
  const horn = bot.horn;
  return horn && now >= horn.at && now - horn.at < 350 ? horn.kind : undefined;
}

export type TrafficBot = {
  id: string;
  /** Seed the very first query from the route, then follow this car's wheels. */
  spawnLevel?: number;
  roadAltitude?: number;
  driver: string;
  car: Car;
  controller: VehicleController;
  position: Position;
  heading: number;
  route: Position[];
  /** Destination used to plan this route. The live goal can move a little every frame. */
  routeGoal?: Position;
  routeIndex: number;
  routeSeed: number;
  lastRouteRevision: number;
  retryFrames: number;
  /** ms timestamp — throttle expensive route() calls */
  repathAt: number;
  goal: Position | null;
  /** An ordered race gate stays the goal even near traffic or inside the approach radius. */
  goalLocked?: boolean;
  money: number;
  /** traffic: how long somebody has stood in its way (s) */
  blockedFor?: number;
  horn?: ReturnType<typeof driverHorn>;
  passing?: Passing;
  passCheckAt?: number;
  /** After a wall contact, finish backing and turning before trying a shortcut again. */
  noCutUntil?: number;
  escapeHeading?: number;
  /** Short changes of position between bursts, with the player still in view. */
  shiftAt?: number;
  shiftSide?: number;
  /** driving straight at something it can see, off the roads */
  cutting?: boolean;
  /** backing out (ms timestamp): reverse with the wheel turned, then turn about */
  backingUntil?: number;
  backingSide?: number;
  /** the next route starts the other way (it gave up on the road ahead) */
  turnBack?: boolean;
  /** how long the gas has been down with the car not moving (s) */
  stalledFor?: number;
  /** its nitro bar: the same rules as ours (made on its first boost) */
  nitro?: Nitro;
  mood: BotMood;
  huntId: string | null;
  huntRange: number;
  ram?: { until: number; readyAt: number };
  /** it ran into a player (ms timestamp), how far apart their middles were then (m: a plane is wide) */
  bumpedAt?: number;
  bumpRange?: number;
  /** after running into a player: backing off till then (ms), the wheel this way */
  recoilUntil?: number;
  recoilSide?: number;
};

/** after it ran into a player a car backs off this long (ms), and keeps this much further off for a while (ms, m) */
const RECOIL_MS = 1300, KEEP_OFF_MS = 9000, KEEP_OFF_M = 9;
/** a car that has rammed a player does not ram again for this long (ms) */
const RAM_AGAIN_MS = 45000;

/**
 * The car ran into a player (`range`: from its middle to theirs): it loses its way on, and is to
 * back off (see advanceTrafficBot) rather than press on into them. Not a heist officer: they are after contact.
 */
export function bumpedPlayer(bot: TrafficBot, range: number, now = performance.now()) {
  if (isHeistPursuer(bot.id)) return;
  const fresh = bot.bumpedAt == null || now - bot.bumpedAt > RECOIL_MS + 400;
  bot.bumpedAt = now;
  bot.bumpRange = range;
  // one ram is its revenge: after that it stands off (and shoots, if it has guns), not at them again for a good while
  if (!carShootsGuns(bot.car.id)) {
    bot.ram ??= { until: now, readyAt: 0 };
    bot.ram.readyAt = Math.max(bot.ram.readyAt, now + RAM_AGAIN_MS);
  }
  if (fresh) {
    bot.recoilUntil = now + RECOIL_MS;
    bot.recoilSide = (bot.routeSeed || 0) % 2 ? 1 : -1;
  }
}

// Heist officers have to make contact to arrest the player.
export const isHeistPursuer = (id: string) => /^police-\d+$/.test(id);
export const ROAD_HUNTER_RANGE = 70;

export function createTrafficBot(
  id: string,
  driver: string,
  car: Car,
  network: TrafficRoadNetwork,
  fallbackPosition: Position,
  fallbackHeading: number,
  unavailable: Set<string>,
  mood: BotMood = 'explore',
  spawnSeed = 0,
  band: { min: number; max: number; departToward?: Position; routeLater?: boolean } = { min: 200, max: 1600 },
): TrafficBot {
  const start = network.randomAway(fallbackPosition, unavailable, band.min, band.max, spawnSeed)
    ?? network.randomAway(fallbackPosition, unavailable, Math.max(60, band.min * 0.5), band.max * 1.2, spawnSeed + 17)
    ?? network.nearest(fallbackPosition, unavailable, 40, Math.max(400, band.max));
  const position = start ? [...start.position] as Position : [...fallbackPosition] as Position;
  const provisional: TrafficBot = {
    id, driver, car,
    horn: driverHorn(id, car, spawnSeed),
    controller: new VehicleController(position, fallbackHeading * 180 / Math.PI),
    position, heading: fallbackHeading, spawnLevel: start?.level,
    route: [] as Position[], routeIndex: 1, routeSeed: (id.charCodeAt(id.length - 1) || 0) + spawnSeed,
    lastRouteRevision: network.revision, retryFrames: 0,
    repathAt: performance.now() + (Math.abs(spawnSeed) % 450), // stagger first paths
    goal: null, money: 0,
    mood, huntId: null, huntRange: Infinity,
  };
  if (start) {
    unavailable.add(start.id);
    // Dispatch replaces a wander path immediately. Face a connected road
    // toward the call, then let the regular frame budget plan the trip.
    // A car of the street traffic does the same with no call to go to: it faces the road it is on.
    if (band.departToward || band.routeLater) {
      const toward = band.departToward ? headingTo(position, band.departToward) : fallbackHeading;
      let best = -Infinity;
      for (const edge of start.edges?.values() ?? []) {
        const next = edge.a === start ? edge.b : edge.a;
        if (edge.distance < 0.1) continue;
        const angle = headingTo(position, next.position);
        const score = Math.cos(angle - toward);
        if (score > best) { best = score; provisional.heading = angle; }
      }
      provisional.controller.heading = provisional.heading;
      return provisional;
    }
    provisional.route = network.route(start.id, fallbackHeading, provisional.routeSeed);
    if (provisional.route.length > 1) {
      provisional.heading = headingTo(provisional.route[0], provisional.route[1]);
      provisional.controller.heading = provisional.heading;
      provisional.routeIndex = 1;
    }
  }
  return provisional;
}

export type TrafficGround = (position: Position, hint: number | null) => number | null;

/** An explicit null asks for street level. An omitted hint in ThreeMap
 * follows the camera car, which can be on a different floor altogether. */
export function followRoad(bot: TrafficBot, ground: TrafficGround) {
  let hint = bot.roadAltitude ?? null;
  if (hint == null && bot.spawnLevel && bot.spawnLevel > 0) {
    const street = ground(bot.position, null);
    if (street != null) hint = street + bot.spawnLevel * ROAD_CLEARANCE;
  }
  const support = ground(bot.position, hint);
  if (support != null) {
    bot.roadAltitude = support;
    bot.spawnLevel = undefined;
  }
  return bot.roadAltitude;
}

/** Prefer the player a bit so arena bots come for you, not only each other. */
function huntScore(peer: TrafficPeer, distance: number) {
  return peer.id === 'player' ? distance * 0.82 : distance;
}

export function steerTrafficBot(bot: TrafficBot, network: TrafficRoadNetwork, peers: TrafficPeer[]) {
  if (bot.goalLocked && bot.goal) {
    bot.huntId = null;
    bot.huntRange = Infinity;
    return;
  }
  // Arena/bounty: chase across the whole loaded city. Explore: only bump nearby traffic.
  const engage = bot.mood === 'hunt' ? 16000 : 110;
  let prey: TrafficPeer | null = null;
  let best = engage;
  let bestScore = engage;
  for (const peer of peers) {
    if (!peer.alive || peer.id === bot.id) continue;
    const north = Math.abs(bot.position[1] - peer.position[1]) * METERS_PER_DEGREE;
    if (north > engage || huntScore(peer, north) >= bestScore) continue;
    const distance = metersBetween(bot.position, peer.position);
    if (distance > engage) continue;
    const score = bot.mood === 'hunt' ? huntScore(peer, distance) : distance;
    if (score < bestScore) {
      prey = peer;
      best = distance;
      bestScore = score;
    }
  }
  if (prey) {
    // Far targets: update goal, but don't trash the route every few metres (route() is expensive).
    const slack = best < 220 ? 35 : best < 800 ? 120 : 280;
    const planned = bot.routeGoal ?? bot.goal;
    const moved = !planned || metersBetween(planned, prey.position) > slack;
    bot.goal = [...prey.position] as Position;
    bot.huntId = prey.id;
    bot.huntRange = best;
    if (moved && performance.now() >= bot.repathAt) {
      bot.route = [];
      bot.routeIndex = 1;
    }
    return;
  }

  bot.huntId = null;
  bot.huntRange = Infinity;
  const atGoal = Boolean(bot.goal && metersBetween(bot.position, bot.goal) < 60);
  if (atGoal) bot.goal = null;
  // Wander far across districts when idle (race finish goals stay until reached).
  const idle = bot.routeIndex >= bot.route.length || bot.route.length < 2;
  if (bot.mood === 'explore' && !bot.goal && idle) {
    const away = network.randomAway(bot.position, new Set(), 1400, 5600, bot.routeSeed)
      ?? network.randomAway(bot.position, new Set(), 700, 7500, bot.routeSeed + 19);
    if (away) {
      bot.goal = [...away.position] as Position;
      bot.route = [];
      bot.routeIndex = 1;
    }
  }
}

/**
 * No route yet (roads still loading, nowhere to go): roll on slowly for about a
 * second, then brake and wait. Driving on blind at full speed took bots off the
 * road and out of town.
 */
function cruiseKeys(bot: TrafficBot) {
  const keys = new Set<string>();
  const speed = bot.controller.speed;
  if (bot.retryFrames < 60 && speed < 6) keys.add('KeyW');
  else if (speed > 0.3) keys.add('KeyS'); // brake (never into reverse: only while rolling forward)
  return keys;
}

/** the boost raises the top speed this much (VehicleController, Space) */
const BOOST = 1.5;

/** `huntTop` (m/s): a paced driver's top speed — the police, a racer (boost on the straights) (the police); without it hunters keep the old town pace */
export function trafficBotKeys(bot: TrafficBot, network: TrafficRoadNetwork, huntTop: number | null = null) {
  // Keep following the current path when the road graph grows (tile loads).
  // Repathing all bots on every revision was the race FPS killer.
  const routeDone = bot.route.length < 2 || bot.routeIndex >= bot.route.length;
  if (!routeDone) bot.lastRouteRevision = network.revision;
  else {
    const now = performance.now();
    if (bot.route.length < 2) {
      bot.retryFrames++;
      // Don't freeze — keep rolling while roads/path catch up.
      if (bot.retryFrames < 18 && now < bot.repathAt) return cruiseKeys(bot);
    }
    if (now < bot.repathAt) return cruiseKeys(bot);
    bot.routeSeed = (bot.routeSeed * 48271 + 1) % 2147483647;
    if (!bot.goal && bot.mood === 'explore') {
      const away = network.randomAway(bot.position, new Set(), 1400, 5600, bot.routeSeed)
        ?? network.randomAway(bot.position, new Set(), 700, 7500, bot.routeSeed + 7);
      if (away) bot.goal = [...away.position] as Position;
    }
    const route = network.routeForBot(bot.position, bot.turnBack ? bot.heading + Math.PI : bot.heading, bot.routeSeed, bot.goal ?? undefined);
    if (route == null) return cruiseKeys(bot);
    bot.turnBack = false;
    bot.route = route;
    bot.routeGoal = bot.goal ? [...bot.goal] : undefined;
    bot.routeIndex = 1;
    bot.lastRouteRevision = network.revision;
    // Stagger bots (~3–5 Hz max) so three racers don't Dijkstra the same frame.
    bot.repathAt = now + 280 + (Math.abs(bot.routeSeed) % 220);
    if (bot.route.length < 2) {
      bot.retryFrames = Math.max(bot.retryFrames, 1);
      return cruiseKeys(bot);
    }
    bot.retryFrames = 0;
  }

  // the last point counts too: past it the route is done and a new one is found
  // (circling a missed end point kept bots busy in one spot)
  // a point is passed when close, or when it is already behind us (else bots circled it)
  const passed = (point: Position) => {
    const d = metersBetween(bot.position, point);
    return d < 9 || (d < 25 && Math.abs(angleDifference(headingTo(bot.position, point), bot.heading)) > 1.9);
  };
  while (bot.routeIndex < bot.route.length && passed(bot.route[bot.routeIndex])) bot.routeIndex++;
  if (bot.routeIndex >= bot.route.length) return cruiseKeys(bot);
  const keys = new Set<string>();
  const target = bot.route[bot.routeIndex];
  const laneTarget = bot.cutting ? target : trafficLanePoint(bot.route[bot.routeIndex - 1] ?? bot.position, target, 1.5 * network.side);
  const desiredHeading = headingTo(bot.position, laneTarget);
  const error = angleDifference(desiredHeading, bot.heading);
  let turnAngle = 0;
  if (bot.routeIndex + 1 < bot.route.length) {
    const nextHeading = headingTo(target, bot.route[bot.routeIndex + 1]);
    turnAngle = Math.abs(angleDifference(nextHeading, headingTo(bot.route[bot.routeIndex - 1] ?? bot.position, target)));
  }
  const hunting = Boolean(bot.huntId);
  const closing = hunting && bot.huntRange < 70;
  const farHunt = hunting && bot.huntRange > 250;
  // a paced driver (the police after us, a racer): its own top speed and the boost on the straights
  const paced = huntTop != null;
  let targetSpeed = paced
    ? (turnAngle > 0.55 ? 12 : huntTop * BOOST)
    : hunting
      ? (closing ? 15 : farHunt ? 20 : turnAngle > 0.55 ? 10 : 16)
      : (turnAngle > 0.5 ? 8 : 15);
  // facing well away from the next point: slow down to turn onto it (at speed the
  // turning circle is wider than the street and the bot orbits the point)
  const off = Math.abs(error);
  if (off > 1.1) targetSpeed = Math.min(targetSpeed, 4);
  else if (off > 0.5) targetSpeed = Math.min(targetSpeed, 8);
  // ease in to the end of the route instead of overshooting it
  if (bot.routeIndex === bot.route.length - 1 && !hunting && !paced) targetSpeed = Math.min(targetSpeed, Math.max(3, metersBetween(bot.position, target) * 0.45));
  if (bot.controller.speed < targetSpeed) keys.add('KeyW');
  else if (bot.controller.speed > targetSpeed + 1.4) keys.add('KeyS');
  if (paced && keys.has('KeyW') && targetSpeed > huntTop) keys.add('Space');
  if (error > 0.04) keys.add('KeyD');
  else if (error < -0.04) keys.add('KeyA');
  return keys;
}

function hunterKeys(bot: TrafficBot, aim: Position, clear: boolean, now: number): Set<string> | null {
  const range = bot.huntRange;
  if (range > ROAD_HUNTER_RANGE || !clear) {
    bot.shiftAt = undefined;
    if (bot.ram) bot.ram.until = Math.min(now, bot.ram.until);
    return null;
  }
  const armed = carShootsGuns(bot.car.id);
  const error = angleDifference(headingTo(bot.position, aim), bot.heading);
  const off = Math.abs(error);
  const speed = bot.controller.speed;
  const ready = now >= (bot.ram?.readyAt ?? 0);
  if (!armed && ready && range >= 19 && range <= 25 && off < 0.2) {
    bot.ram = { until: now + 1900, readyAt: now + 22000 };
  }
  if (bot.ram && off > 0.55) bot.ram.until = Math.min(now, bot.ram.until);
  const ramming = now < (bot.ram?.until ?? 0);
  // it ran into them a moment ago: their body reaches further than their middle (a plane's wings), it keeps off that
  const keepOff = bot.bumpedAt != null && now - bot.bumpedAt < KEEP_OFF_MS ? (bot.bumpRange ?? 0) + KEEP_OFF_M : 0;
  const preferred = Math.max(armed ? 42 : ready ? 23 : 34, keepOff);
  if (ramming || Math.abs(range - preferred) > 13 || off > 0.75) bot.shiftAt = undefined;
  if (bot.shiftAt == null && !ramming && range < preferred + 3 && range >= preferred - 10 && Math.abs(speed) < 1) bot.shiftAt = now + 850;
  if (bot.shiftAt != null && now >= bot.shiftAt + 1650) {
    bot.shiftAt = undefined;
    bot.shiftSide = -(bot.shiftSide ?? (bot.routeSeed % 2 ? 1 : -1));
  }
  const shifting = now >= (bot.shiftAt ?? Infinity);
  const retreat = shifting || range < Math.max(armed ? 32 : ready ? 18 : 29, keepOff - 3);
  const reverse = retreat && off <= Math.PI / 2;
  const gap = range - preferred;
  const targetSpeed = ramming ? 24 : retreat ? (reverse ? -5 : 6) : off > 0.35
    ? 4 : Math.min(12, Math.max(0, gap * 0.95));
  const keys = new Set<string>();
  const turn = shifting ? error + (bot.shiftSide ?? (bot.routeSeed % 2 ? 1 : -1)) * 0.42
    : retreat && !reverse ? angleDifference(error + Math.PI, 0) : error;
  if (Math.abs(turn) > 0.045) {
    keys.add(turn * (speed < -0.3 || (speed <= 0.3 && reverse) ? -1 : 1) > 0 ? 'KeyD' : 'KeyA');
  }
  if (speed < targetSpeed - 0.4) keys.add('KeyW');
  if (speed > targetSpeed + 0.4) keys.add('KeyS');
  if (ramming && keys.has('KeyW')) keys.add('Space');
  return keys;
}

export function advanceTrafficBot(
  bot: TrafficBot,
  dt: number,
  network: TrafficRoadNetwork,
  config: Parameters<VehicleController['step']>[2],
  peers: TrafficPeer[] = [],
  obstacles: readonly RoadUser[] | readonly Position[] = [],
  /** in plain sight: drive straight here across lawns, squares and yards, not round by the roads */
  direct: Position | null = null,
  /** pursuit speed on the straights (m/s), see trafficBotKeys */
  huntTop: number | null = null,
  now = performance.now(),
  clearLane?: ClearLane,
) {
  steerTrafficBot(bot, network, peers);
  if (now < (bot.noCutUntil ?? 0)) direct = null;
  if (direct) {
    bot.route = [[...bot.position] as Position, [...direct] as Position];
    bot.routeIndex = 1;
    bot.repathAt = now + 300;
    bot.cutting = true;
    bot.retryFrames = 0;
  } else if (bot.cutting) {
    // lost sight: back onto the roads
    bot.cutting = false;
    bot.route = [];
    bot.routeIndex = 1;
    bot.repathAt = 0;
  }
  const calm = bot.mood !== 'hunt';
  const users = Array.isArray(obstacles[0])
    ? (obstacles as Position[]).map((position, i) => ({ id: 'obstacle-' + i, position, priority: true }))
    : obstacles as readonly RoadUser[];
  // it ran into a player: calm traffic gives up the way ahead; one after them backs off a car's length first
  if (bot.recoilUntil && now < bot.recoilUntil && calm) { bot.recoilUntil = 0; backOff(bot, bot.recoilSide ?? 1, now); }
  const recoil = now < (bot.recoilUntil ?? 0);
  if (recoil || now < (bot.backingUntil ?? 0)) {
    if (bot.ram) bot.ram.until = now;
    const side = (recoil ? bot.recoilSide : bot.backingSide) ?? 1;
    const back = new Set([side > 0 ? 'KeyD' : 'KeyA']);
    if (canReverse(bot, users) || bot.controller.speed > config.braking * dt) back.add('KeyS');
    else if (bot.controller.speed < -config.braking * dt) back.add('KeyW');
    bot.controller.step(dt, back, { ...config, reverseSpeed: Math.min(config.reverseSpeed, recoil ? 5 : 4) });
    bot.position = [...bot.controller.position];
    bot.heading = bot.controller.heading;
    return;
  }
  const aim = bot.goal;
  let keys = !calm && bot.huntId && aim && !isHeistPursuer(bot.id)
    ? hunterKeys(bot, aim, direct != null, now) : null;
  keys ??= trafficBotKeys(bot, network, huntTop);
  // Follow the facade for a few car lengths. Immediately resuming the same road
  // can steer straight back into the same building on a misaligned map.
  if (bot.escapeHeading != null && now < (bot.noCutUntil ?? 0)) {
    const turn = angleDifference(bot.escapeHeading, bot.heading);
    keys = new Set<string>();
    if (Math.abs(turn) > 0.045) keys.add(turn * (bot.controller.speed < 0 ? -1 : 1) > 0 ? 'KeyD' : 'KeyA');
    if (bot.controller.speed < (Math.abs(turn) > 0.2 ? 5 : 8)) keys.add('KeyW');
  }
  if (obstacles.length && !isHeistPursuer(bot.id) && now >= (bot.ram?.until ?? 0)) {
    const waited = bot.blockedFor ?? 0;
    const reverse = giveWay(bot, users, keys, dt, now, config.braking, clearLane, network.side);
    if (waited < 0.7 && (bot.blockedFor ?? 0) >= 0.7) honk(bot, now);
    if (reverse) backOff(bot, reverse, now);
  } else {
    bot.passing = undefined;
    bot.blockedFor = 0;
  }
  // gas down and going nowhere (a wall, a kerb post, a car it can't see): back out and turn about
  if (keys.has('KeyW') && Math.abs(bot.controller.speed) < 0.6) {
    bot.stalledFor = (bot.stalledFor ?? 0) + dt;
    if (bot.stalledFor > 0.85) backOff(bot, undefined, now);
  } else if (bot.stalledFor) bot.stalledFor = Math.max(0, bot.stalledFor - dt);
  // the boost is the nitro, as for us: it burns a bar and refills; empty, no boost
  bot.nitro ??= new Nitro();
  if (!bot.nitro.tick(dt, keys.has('Space'))) keys.delete('Space');
  bot.controller.step(dt, keys, config);
  bot.position = [...bot.controller.position];
  bot.heading = bot.controller.heading;
}

/**
 * Reverse against the steering lock, then take a fresh road route. Keep mission goals.
 * Repeated contact while reversing must not restart the timer.
 */
export function backOff(bot: TrafficBot, side?: number, now = performance.now()) {
  if (bot.backingUntil && now < bot.backingUntil) return;
  bot.backingUntil = now + 1750;
  bot.backingSide = side ?? (bot.backingSide ? -bot.backingSide : bot.routeSeed % 2 ? 1 : -1);
  bot.escapeHeading = bot.heading - bot.backingSide * 1.75;
  bot.noCutUntil = bot.backingUntil + 4750;
  bot.passing = undefined;
  bot.shiftAt = undefined;
  if (bot.ram) bot.ram.until = now;
  if (bot.mood === 'explore' && !bot.goalLocked) bot.goal = null;
  bot.turnBack = true;
  bot.blockedFor = 0;
  bot.stalledFor = 0;
  bot.cutting = false;
  bot.route = [];
  bot.routeIndex = 1;
  bot.retryFrames = 0;
  bot.repathAt = 0;
}
