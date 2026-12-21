import { METERS_PER_DEGREE, metersBetween } from './meters.ts';
import { WORM_CRATER_RADIUS, WORM_CRATER_SIDES } from './mech/MechSpec.ts';
import type { Position } from './VehicleController.ts';


// Trains and trams on the real tracks. The network is built from the
// `transportation` features (main lines only, no tunnels); trains are born and
// retired only where the player can't see them (deep in the haze or behind the
// camera), favour gentle forks and give way where their paths meet.

type Feature = { geometry: { type: string; coordinates: unknown }; properties?: Record<string, unknown> | null };
export type TrackKind = 'rail' | 'tram';
export type RailSegment = [TrackKind, Position, Position, number?, number?];
export type TrackHole = { position: Position; altitude: number; radius: number; rim?: Position[]; rimRise?: number[] };
export type SharedHole = { id: number; position: Position; altitude: number };
// The relay clips this default fan only where it has trusted deck geometry.
const deckRim: Position[] = Array.from({length: WORM_CRATER_SIDES}, (_,i) => {
  const a = i * Math.PI * 2 / WORM_CRATER_SIDES;
  return [-Math.cos(a) * WORM_CRATER_RADIUS, -Math.sin(a) * WORM_CRATER_RADIUS];
});
export function sharedTrackHole(hole: SharedHole): TrackHole {
  return { ...hole, radius: WORM_CRATER_RADIUS, rim: deckRim };
}

// Barycentric height in the fitted fan, including a cut already under the train.
function fanRise(rim: Position[], heights: number[], x: number, y: number) {
  for (let i = 0, j = rim.length - 1; i < rim.length; j = i++) {
    const [ax,ay] = rim[j], [bx,by] = rim[i], det = ax*by - ay*bx;
    if (Math.abs(det) < 1e-8) continue;
    const u = (x*by - y*bx)/det, v = (y*ax - x*ay)/det;
    if (u >= -1e-6 && v >= -1e-6 && u+v <= 1.000001) return u*heights[j] + v*heights[i];
  }
  return null;
}
type Node = { id: string; position: Position; kind: TrackKind; links: Set<string>; altitude?: number; provisional?: Set<string> };
const TRACK_LEVEL_TOLERANCE = 1.5;

function meters(a: Position, b: Position) {
  return metersBetween(a, b);
}

/** Entry along the track, in metres. The rim is the actual fitted fan in
 * east/north metres about the shaft. Its shape may be concave at a fork. */
function rimEntry(rim: Position[], x: number, y: number, ux: number, uy: number, from: number, to: number) {
  let inside = false, first = Infinity;
  for (let i = 0, j = rim.length - 1; i < rim.length; j = i++) {
    const ax = x + rim[j][0], ay = y + rim[j][1], bx = x + rim[i][0], by = y + rim[i][1];
    const a = ax * uy - ay * ux, b = bx * uy - by * ux;
    if ((a > 0) === (b > 0)) continue;
    const t = a / (a - b);
    const d = (ax + (bx - ax) * t) * ux + (ay + (by - ay) * t) * uy;
    if (d < from) inside = !inside;
    else if (d <= to) first = Math.min(first, d);
  }
  return inside ? from : first;
}

/** Track kind of a transportation feature, or null when trains don't run there. */
export function trackKind(props: Record<string, unknown> | null | undefined): TrackKind | null {
  const p = props ?? {};
  if (p.brunnel === 'tunnel' || p.service) return null; // tunnels, yards, sidings, crossovers
  const sub = String(p.subclass ?? '');
  if (p.class === 'transit' && sub === 'tram') return 'tram';
  if ((p.class === 'rail' || p.class === 'transit') && /^(rail|narrow_gauge|light_rail|preserved|subway)$/.test(sub)) return 'rail';
  return null;
}

export class RailNetwork {
  nodes = new Map<string, Node>();

  private key(p: Position) {
    // ~0.5 m: lines cut at tile borders meet again
    return `${Math.round(p[0] * 2e5)}:${Math.round(p[1] * 2e5)}`;
  }

  addFeatures(features: Iterable<Feature>) {
    for (const feature of features) {
      const kind = trackKind(feature.properties);
      if (!kind) continue;
      const g = feature.geometry;
      const lines = (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) as Position[][];
      for (const line of lines) {
        let prev: Node | null = null;
        for (const point of line) {
          const node = this.node(kind, point);
          if (!node) { prev = null; continue; }
          const { id } = node;
          if (prev && prev !== node) { prev.links.add(id); node.links.add(prev.id); }
          prev = node;
        }
      }
    }
  }

  private node(kind: TrackKind, position: Position, altitude?: number) {
    // At a shared vertex a tram can cross a railway, but cannot take its track.
    const key = (kind === 'tram' ? 'tram:' : '') + this.key(position);
    let id = key;
    let node = this.nodes.get(id);
    // A crossing in plan is not a switch between the bridge and the line below.
    // Keep the original id for tracks uploaded before terrain was available.
    if (altitude != null) {
      for (let layer = 1; node?.altitude != null && Math.abs(altitude-node.altitude) > TRACK_LEVEL_TOLERANCE; layer++) {
        // Bound work on conflicting uploads at a single coordinate.
        if (layer >= 4) return;
        id = key + '/' + layer;
        node = this.nodes.get(id);
      }
    }
    if (!node) this.nodes.set(id, node = { id, position, kind, links: new Set(), altitude });
    else node.altitude ??= altitude;
    return node;
  }

  addSegment([kind, a, b, low, high]: RailSegment) {
    const start = this.node(kind, a, low), end = this.node(kind, b, high);
    if (!start || !end || start === end) return;
    if (low == null || high == null) {
      if (start.links.has(end.id)) return;
      (start.provisional ??= new Set()).add(end.id);
      (end.provisional ??= new Set()).add(start.id);
    } else {
      // When late terrain assigns a different level, retire the temporary
      // edge. Keeping both would still create a switch to the deck below.
      const base = (n: Node) => n.id.includes('/') ? this.nodes.get(n.id.split('/')[0]) : n;
      const x = base(start), y = base(end);
      if (x && y && x.provisional?.delete(y.id)) {
        y.provisional?.delete(x.id);
        x.links.delete(y.id);
        y.links.delete(x.id);
      }
    }
    start.links.add(end.id);
    end.links.add(start.id);
  }

  *segments(around: Position, reach: number): Generator<RailSegment> {
    for (const { id, position, kind, links } of this.nodes.values()) {
      if (meters(around, position) > reach) continue;
      for (const link of links) {
        const other = this.nodes.get(link);
        if (link > id && other) yield [kind, position, other.position];
      }
    }
  }

  /** Forget track far from here (long drives). */
  prune(center: Position, radius: number) {
    this.pruneOutside([center], radius);
  }

  pruneOutside(centers: Position[], radius: number) {
    for (const [id, node] of this.nodes) {
      if (centers.some(center => meters(center, node.position) <= radius)) continue;
      for (const link of node.links) {
        const other = this.nodes.get(link);
        other?.links.delete(id);
        other?.provisional?.delete(id);
      }
      this.nodes.delete(id);
    }
  }

  /** Keep some variety between plausible exits, without searching beyond the switch. */
  next(prevId: string, atId: string): string | null {
    const at = this.nodes.get(atId);
    if (!at) return null;
    const options = [...at.links].filter((link) => link !== prevId && this.nodes.has(link));
    if (options.length < 2) return options[0] ?? null;
    const prev = this.nodes.get(prevId);
    if (!prev) return options[0];
    const [x, y] = at.position, cos = Math.cos(y * Math.PI / 180);
    const dx = (x - prev.position[0]) * cos, dy = y - prev.position[1];
    const len = Math.hypot(dx, dy);
    const gentle = options.filter(id => {
      const [nx, ny] = this.nodes.get(id)!.position;
      const ex = (nx - x) * cos, ey = ny - y;
      return dx * ex + dy * ey >= 0.7 * len * Math.hypot(ex, ey);
    });
    const exits = gentle.length ? gentle : options;
    return exits[Math.floor(Math.random() * exits.length)];
  }
}

/** Index identifies the same car in either direction. Front and back follow the direction of travel. */
/**
 * A damaged car: how far it has rolled onto its side (rad, + to its right),
 * its twist across the track (rad), and its fire (0 out … 1 ablaze).
 */
export type CarWreck = { roll: number; yaw: number; burn: number };
export type CarPose = { trainId: string; index: number; kind: TrackKind; reversed: boolean; front: Position; back: Position; wreck?: CarWreck };
export type TrainAction = 'push' | 'pull' | 'blast' | 'fire' | 'douse';
export type TrainObserver = { position: Position; hidden: (point: Position) => boolean };

/** Distance to the car's center line, in local meters. */
export function trainContact(car: CarPose, at: Position) {
  const cos = Math.cos(at[1] * Math.PI / 180);
  const ax = (car.front[0] - at[0]) * METERS_PER_DEGREE * cos, ay = (car.front[1] - at[1]) * METERS_PER_DEGREE;
  const bx = (car.back[0] - at[0]) * METERS_PER_DEGREE * cos, by = (car.back[1] - at[1]) * METERS_PER_DEGREE;
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
  const x = ax + dx * t, y = ay + dy * t;
  return { distance: Math.hypot(x, y), side: dy * x - dx * y >= 0 ? 1 : -1 };
}

type Train = {
  id: string;
  kind: TrackKind;
  path: string[];
  points: Position[];
  cum: number[];
  /** distance of the nose along the path */
  head: number;
  speed: number;
  cars: number;
  /** each car's own length (the models differ) */
  lengths: number[];
  reversed: boolean;
  gap: number;
  maxSpeed: number;
  deadEnd: boolean;
  stoppedFor: number;
  /** Remaining travel before another train's protected space, refreshed at 5 Hz. */
  clearance: number;
  giveWay: boolean;
  /** seconds spent wholly inside the haze */
  hazedFor: number;
  /** blown off the rails: since when (s), the car the blast hit, the way it fell */
  wreck?: { t: number; hit: number; side: number };
  fires: Map<number, number>;
};

/** how long a derailed car takes to go over (s), and the wait between one car and the next */
const TIP_S = 1.1;
const TIP_STAGGER = 0.14;
/** how far a fallen car lies off the track (m) */
const FALL_SHIFT = 2.4;
/** the cars this close to the hit (in cars) catch fire; they burn this long (s) */
const BURN_REACH = 1;
const BURN_S = 30;
const ease = (t: number) => {
  // over it goes, a little bounce as it lands
  const k = Math.max(0, Math.min(1, t));
  return k < 0.8 ? (k / 0.8) ** 2 : 1 + Math.sin((k - 0.8) / 0.2 * Math.PI) * 0.04;
};

const SPEC: Record<TrackKind, { carLength: number; gap: number; maxSpeed: number; cars: [number, number]; max: number }> = {
  rail: { carLength: 13, gap: 0.35, maxSpeed: 22, cars: [4, 9], max: 2 }, // a locomotive and 3–8 wagons
  tram: { carLength: 14, gap: 0.5, maxSpeed: 14, cars: [1, 2], max: 1 }, // one (sometimes two coupled) tram cars
};
const ACCEL = 0.8;
const BRAKE = 1.3;
const MAX_BRAKE = 1.7; // some reserve when the gap shrinks between traffic checks
const PUSH_SPEED = 12; // m/s when the locomotive pushes the wagons back out
const LOOK = 400;
const GAP = 12;
const CHECK_INTERVAL = 0.2;
const APPROACH = 230; // 186 m braking at 22 m/s, plus stand-off and polling margin

/** A straight section in local metres. The unit vector also gives its lateral normal. */
type Span = { x: number; y: number; dx: number; dy: number; length: number; start: number };

/** First point along the approach inside another track's clearance, including
 * crossings between vertices and shallow merges. Parallel tracks are ~4–5 m apart. */
function distanceTo(approach: Span[], obstacles: Span[], horizon = LOOK) {
  for (const a of approach) {
    if (a.start >= horizon) break;
    let first = Infinity;
    for (const b of obstacles) {
      if (b.start >= horizon) break;
      const length = Math.min(b.length, horizon - b.start);
      const x = a.x - b.x, y = a.y - b.y;
      if (Math.abs(x) > a.length + length + 5 || Math.abs(y) > a.length + length + 5) continue;
      // Clip the moving nose to the longitudinal and lateral bounds of b.
      const along = x * b.dx + y * b.dy, side = x * b.dy - y * b.dx;
      const forward = a.dx * b.dx + a.dy * b.dy, across = a.dx * b.dy - a.dy * b.dx;
      let enter = 0, exit = a.length;
      if (Math.abs(forward) < 1e-8) {
        if (along < -1 || along > length + 1) continue;
      } else {
        const p = (-1 - along) / forward, q = (length + 1 - along) / forward;
        enter = Math.max(enter, Math.min(p, q));
        exit = Math.min(exit, Math.max(p, q));
        if (enter > exit) continue;
      }
      if (Math.abs(across) < 1e-8) {
        if (Math.abs(side) > 3.3) continue;
      } else {
        const p = (-3.3 - side) / across, q = (3.3 - side) / across;
        enter = Math.max(enter, Math.min(p, q));
        exit = Math.min(exit, Math.max(p, q));
      }
      if (enter <= exit) first = Math.min(first, enter);
    }
    if (first < Infinity) return a.start + first;
  }
  return Infinity;
}
/** where trains may appear and vanish: beyond this the haze hides them */
const HIDDEN = 1950;
const FAR = 2400;
/** behind the camera: born closer than this, retired further than the next (a gap, so they don't flicker in and out) */
const HIDDEN_SPAWN = 900;
const HIDDEN_RETIRE = 1000;
/** a train this long (s) wholly in the haze has gone off somewhere: it frees its slot */
const HAZED_RETIRE = 40;
/**
 * Online the server runs the trains and sends their cars NET_HZ times a second; we draw them this
 * far (ms of its clock) behind the newest packet, between the two either side, as the players are.
 */
const REMOTE_DELAY = 160;
const REMOTE_KEEP = 6;
const poseKey = (car: CarPose) => `${car.trainId}:${car.index}`;

export class TrainTraffic {
  trains: Train[] = [];
  private serial = 0;
  private spawnClock = 0;
  private trafficClock = 0;
  private holes: readonly TrackHole[] = [];
  trackAltitude?: (position: Position, trainId: string, lead: number) => number | null;

  setTrackHoles(holes: readonly TrackHole[]) {
    this.holes = holes;
    this.trafficClock = 0;
  }
  /** online: the server's cars as drawn now (null: we run our own trains) */
  private remote: CarPose[] | null = null;
  /** the server's last packets, by its clock (ms) */
  private snapshots: { at: number; cars: Map<string, CarPose> }[] = [];
  private lastAction = new Map<string, number>();
  sendAction?: (trainId: string, index: number, action: TrainAction, at: Position) => void;

  private network: RailNetwork;
  private limits: Record<TrackKind, number>;
  /** the length of a car as it is drawn (models differ); null: the default for its kind */
  carLength: (trainId: string, index: number, kind: TrackKind) => number | null = () => null;

  /** `limits`: how many trains / trams run at once near an observer. */
  constructor(network: RailNetwork, limits: Partial<Record<TrackKind, number>> = {}) {
    this.network = network;
    this.limits = { rail: limits.rail ?? SPEC.rail.max, tram: limits.tram ?? SPEC.tram.max };
  }

  private length(train: Train) {
    return train.lengths.reduce((sum, l) => sum + l, 0) + (train.cars - 1) * train.gap;
  }

  /** pick up each car's drawn length once its model is in (falls back until then) */
  private syncLengths(train: Train) {
    const fallback = SPEC[train.kind].carLength;
    for (let i = 0; i < train.cars; i++) train.lengths[i] = this.carLength(train.id, i, train.kind) ?? fallback;
  }

  private rebuild(train: Train) {
    train.points = train.path.map((id) => this.network.nodes.get(id)?.position ?? [0, 0]);
    train.cum = [0];
    for (let i = 1; i < train.points.length; i++) train.cum.push(train.cum[i - 1] + meters(train.points[i - 1], train.points[i]));
  }

  /** Point on the path at distance s. */
  private at(train: Train, s: number): Position {
    const { points, cum } = train;
    if (s <= 0) return points[0];
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const span = cum[i] - cum[i - 1] || 1;
    const t = Math.min(1, Math.max(0, (s - cum[i - 1]) / span));
    const a = points[i - 1], b = points[i];
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  /** Lay track ahead; drop track far behind the last car. */
  private extend(train: Train, ahead: number) {
    let total = train.cum[train.cum.length - 1];
    while (!train.deadEnd && total - train.head < ahead) {
      const n = train.path.length;
      const next = n >= 2 ? this.network.next(train.path[n - 2], train.path[n - 1]) : null;
      if (!next) { train.deadEnd = true; break; }
      const p = this.network.nodes.get(next)!.position;
      const distance = total + meters(train.points[n - 1], p);
      // A lap is fine if the last car clears the junction before the nose returns.
      const last = train.path.lastIndexOf(next);
      if (last >= 0 && distance - train.cum[last] < this.length(train) + GAP) { train.deadEnd = true; break; }
      train.path.push(next);
      train.points.push(p);
      total = distance;
      train.cum.push(total);
    }
    const tail = train.head - this.length(train) - 40;
    let drop = 0;
    while (drop + 1 < train.cum.length && train.cum[drop + 1] < tail) drop++;
    if (drop > 0) {
      const shift = train.cum[drop];
      train.path.splice(0, drop);
      train.points.splice(0, drop);
      train.cum = train.cum.slice(drop).map((c) => c - shift);
      train.head -= shift;
    }
  }

  private turnBack(train: Train) {
    const total = train.cum[train.cum.length - 1];
    const tail = train.head - this.length(train);
    train.path.reverse();
    train.points.reverse();
    train.cum = train.cum.reverse().map((distance) => total - distance);
    train.head = Math.min(total, total - tail);
    train.reversed = !train.reversed;
    train.deadEnd = false;
    train.clearance = Infinity;
    this.trafficClock = 0;
    train.stoppedFor = 0;
    train.speed = 0;
  }

  /** Every car of a train in travel order, from the leading car to the tail. */
  poses(): CarPose[] {
    if (this.remote) return this.remote;
    const out: CarPose[] = [];
    for (const train of this.trains) {
      let front = train.head;
      for (let i = 0; i < train.cars; i++) {
        const index = train.reversed ? train.cars - 1 - i : i;
        const back = front - train.lengths[index];
        const pose: CarPose = { trainId: train.id, index, kind: train.kind, reversed: train.reversed, front: this.at(train, front), back: this.at(train, back) };
        if (train.wreck) this.fallen(train, pose);
        const burn = Math.min(1, (train.fires.get(index) ?? 0) / (BURN_S * 0.25));
        if (burn > 0) pose.wreck = { roll: pose.wreck?.roll ?? 0, yaw: 0, burn };
        out.push(pose);
        front = back - train.gap;
      }
    }
    return out;
  }

  /**
   * A derailed car: from the one hit outward, each goes over in turn; most fall the blast's
   * way, every third the other (a zigzag, as wagons pile up), and slide off the track.
   */
  private fallen(train: Train, pose: CarPose) {
    const w = train.wreck!;
    const from = Math.abs(pose.index - w.hit);
    const side = w.side * (pose.index % 3 === 2 ? -1 : 1);
    const k = ease((w.t - from * TIP_STAGGER) / TIP_S);
    const cos = Math.cos(pose.front[1] * Math.PI / 180);
    const de = (pose.front[0] - pose.back[0]) * METERS_PER_DEGREE * cos, dn = (pose.front[1] - pose.back[1]) * METERS_PER_DEGREE;
    const len = Math.hypot(de, dn) || 1;
    // off the track to its right (side +1) or left
    const re = dn / len * side * FALL_SHIFT * k, rn = -de / len * side * FALL_SHIFT * k;
    const twist = (pose.index % 2 ? 1 : -1) * 0.22 * k * side;
    const shift = (p: Position, along: number): Position => [
      p[0] + (re + de / len * along) / (METERS_PER_DEGREE * cos),
      p[1] + (rn + dn / len * along) / METERS_PER_DEGREE,
    ];
    // the twist swings the ends opposite ways across the track
    pose.front = shift(pose.front, 0);
    pose.back = shift(pose.back, 0);
    const swing = Math.sin(twist) * len / 2;
    pose.front = [pose.front[0] + (dn / len) * swing / (METERS_PER_DEGREE * cos), pose.front[1] - (de / len) * swing / METERS_PER_DEGREE];
    pose.back = [pose.back[0] - (dn / len) * swing / (METERS_PER_DEGREE * cos), pose.back[1] + (de / len) * swing / METERS_PER_DEGREE];
    pose.wreck = { roll: side * Math.PI / 2 * 0.96 * k, yaw: 0, burn: 0 };
  }

  douse(trainId: string, index: number) {
    const car = this.poses().find(pose => pose.trainId === trainId && pose.index === index);
    if (!car || !car.wreck?.burn) return false;
    return this.act(trainId, index, 'douse', car.front);
  }

  /**
   * A blast at `at` (m reach): a train with a car that close goes off the rails, falling
   * away from the blast. True if one did.
   */
  blast(at: Position, reach: number) {
    let hit = false;
    for (const pose of this.poses()) {
      const train = this.trains.find((t) => t.id === pose.trainId);
      if (!train || train.wreck) continue;
      if (trainContact(pose, at).distance > reach) continue;
      hit = this.act(train.id, pose.index, 'blast', at) || hit;
    }
    return hit;
  }

  /** How fast a train runs now (m/s), the way its first car faces; the server's is read off its last packets. */
  speedOf(pose: CarPose) {
    if (!this.remote) return this.trains.find(train => train.id === pose.trainId)?.speed ?? 0;
    const b = this.snapshots.at(-1), a = this.snapshots.at(-2);
    const from = a?.cars.get(poseKey(pose)), to = b?.cars.get(poseKey(pose));
    if (!a || !b || !from || !to || to.wreck?.roll || from.reversed !== to.reversed) return 0;
    return meters(from.front, to.front) / Math.max(0.001, (b.at - a.at) / 1000);
  }

  /** A web pulls a specific train toward its anchor point. */
  derail(trainId: string, index: number, from: Position) {
    return this.act(trainId, index, 'pull', from);
  }

  act(trainId: string, index: number, action: TrainAction, at: Position) {
    const car = this.poses().find(pose => pose.trainId === trainId && pose.index === index);
    if (!car) return false;
    if (this.remote) {
      const tips = action === 'push' || action === 'pull';
      if ((action === 'fire' && car.wreck?.burn === 1) || (tips && car.wreck?.roll)) return false;
      const key = tips ? trainId : `${trainId}:${index}:${action}`;
      const now = performance.now();
      if (now - (this.lastAction.get(key) ?? -Infinity) < 280) return false;
      this.lastAction.set(key, now);
      this.sendAction?.(trainId, index, action, at);
      return true;
    }
    const train = this.trains.find(entry => entry.id === trainId)!;
    if (action === 'douse') return train.fires.delete(index);
    if (action === 'fire') {
      if ((train.fires.get(index) ?? 0) > BURN_S * 0.75) return false;
      train.fires.set(index, BURN_S);
      return true;
    }
    if (train.wreck && action !== 'blast') return false;
    if (!train.wreck) {
      const { side } = trainContact(car, at);
      train.wreck = { t: 0, hit: index, side: action === 'pull' ? side : -side };
      train.speed = 0;
    }
    if (action === 'blast') {
      for (let i = Math.max(0, index - BURN_REACH); i <= Math.min(train.cars - 1, index + BURN_REACH); i++) train.fires.set(i, BURN_S);
    }
    return true;
  }

  /** From now on the trains are the server's (online): ours go, its arrive with the next packet. */
  follow() {
    if (this.remote) return;
    this.clear();
    this.remote = [];
    this.snapshots = [];
    this.lastAction.clear();
  }

  /** The server's cars round us as it ran them at `at` (its clock, ms). */
  receive(cars: CarPose[], at: number) {
    if (!this.remote) return;
    const newest = this.snapshots.at(-1);
    if (newest && at <= newest.at) return;
    this.snapshots.push({ at, cars: new Map(cars.map(car => [poseKey(car), car])) });
    if (this.snapshots.length > REMOTE_KEEP) this.snapshots.shift();
    const now = performance.now();
    for (const [key, sent] of this.lastAction) if (now - sent >= 280) this.lastAction.delete(key);
  }

  /**
   * Place the server's cars as they were REMOTE_DELAY ms before `now` (its clock), between the packets
   * either side of that moment: every player sees a train at the same spot, gliding, not jumping.
   */
  moveRemote(now: number) {
    if (!this.remote) return;
    const list = this.snapshots;
    if (!list.length) { this.remote = []; return; }
    const t = now - REMOTE_DELAY;
    let a = list[0], b = list[list.length - 1];
    for (let i = 0; i + 1 < list.length; i++) if (list[i].at <= t && list[i + 1].at >= t) { a = list[i]; b = list[i + 1]; break; }
    // past the newest packet: hold it (a moment of lag must not run the train on)
    const k = b.at > a.at ? Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at))) : 1;
    const mix = (x: number, y: number) => x + (y - x) * k;
    const at = (p: Position, q: Position): Position => [mix(p[0], q[0]), mix(p[1], q[1])];
    const out: CarPose[] = [];
    for (const [key, to] of b.cars) {
      const from = a.cars.get(key);
      if (!from || from === to) { out.push(to); continue; }
      // front and back follow the way it runs: a train that turned back swapped them
      const [front, back] = from.reversed === to.reversed ? [from.front, from.back] : [from.back, from.front];
      const wreck = to.wreck && { roll: mix(from.wreck?.roll ?? 0, to.wreck.roll), yaw: mix(from.wreck?.yaw ?? 0, to.wreck.yaw), burn: to.wreck.burn };
      out.push({ ...to, front: at(front, to.front), back: at(back, to.back), ...(wreck ? { wreck } : {}) });
    }
    this.remote = out;
  }

  /** Back to running our own trains (offline, or out of the car). */
  local() {
    if (this.remote) this.clear();
    this.remote = null;
    this.snapshots = [];
    this.lastAction.clear();
  }

  /** derailed trains still ablaze, for the sound and the like */
  get wrecks() { return this.trains.filter((t) => t.wreck).length; }

  /** Distance from the leading nose to the first cut rail, including a hole
   * that just opened under the consist. Use the actual track through bends. */
  private holeClearance(train: Train) {
    if (!this.holes.length) return Infinity;
    const tail = train.head - this.length(train);
    const lead = train.reversed ? train.cars - 1 : 0;
    for (let k = 1; k < train.cum.length; k++) {
      const start = train.cum[k - 1], end = train.cum[k];
      if (end < tail || end <= start) continue;
      if (start - train.head > LOOK) break;
      const a = train.points[k - 1], b = train.points[k];
      const scale = METERS_PER_DEGREE * Math.cos(a[1] * Math.PI / 180);
      const dx = (b[0] - a[0]) * scale, dy = (b[1] - a[1]) * METERS_PER_DEGREE;
      const length = Math.hypot(dx, dy);
      if (!length) continue;
      let first = Infinity;
      for (const hole of this.holes) {
        const x = (hole.position[0] - a[0]) * scale, y = (hole.position[1] - a[1]) * METERS_PER_DEGREE;
        const side = (x * dy - y * dx) / length;
        const half2 = hole.radius ** 2 - side ** 2;
        if (half2 <= 0) continue;
        const along = (x * dx + y * dy) / length, half = Math.sqrt(half2);
        let enter = Math.max(0, tail - start, along - half);
        let leave = Math.min(length, along + half);
        if (enter > leave) continue;
        // Intersect the actual length of rail inside the cut with the height band.
        // On a grade the closest point to the centre may be on the wrong level.
        const fitted = hole.rim && hole.rimRise;
        if (!this.trackAltitude && !fitted) {
          const low = this.network.nodes.get(train.path[k - 1])?.altitude;
          const high = this.network.nodes.get(train.path[k])?.altitude;
          if (low != null && high != null) {
            const delta = hole.altitude - low, rise = high - low;
            if (!rise) {
              if (Math.abs(delta) > TRACK_LEVEL_TOLERANCE) continue;
            } else {
              const center = length * delta / rise, reach = length * TRACK_LEVEL_TOLERANCE / Math.abs(rise);
              enter = Math.max(enter, center - reach);
              leave = Math.min(leave, center + reach);
              if (enter > leave) continue;
            }
          }
        }
        if (hole.rim) {
          enter = rimEntry(hole.rim, x, y, dx / length, dy / length, enter, leave);
          if (!Number.isFinite(enter)) continue;
        }
        if (!this.trackAltitude && !fitted) {
          first = Math.min(first, start + enter - train.head);
          continue;
        }
        // Usually one sample at the lip suffices. If the track crosses a
        // different grade, look inside the fitted fan up to the far edge.
        const steps = fitted ? Math.ceil(leave - enter) : 0;
        for (let i = 0; i <= steps; i++) {
          const d = steps ? enter + (leave - enter) * i / steps : enter;
          const t = (fitted ? d : Math.max(enter, Math.min(leave, along))) / length;
          const rise = fitted ? fanRise(hole.rim!, fitted, dx*t-x, dy*t-y) : 0;
          if (rise == null) continue;
          let level = this.trackAltitude?.([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], train.id, lead);
          if (level == null) {
            const aHeight = this.network.nodes.get(train.path[k - 1])?.altitude;
            const bHeight = this.network.nodes.get(train.path[k])?.altitude;
            if (aHeight != null && bHeight != null) level = aHeight + (bHeight - aHeight) * t;
          }
          if (level != null && Math.abs(level - hole.altitude - rise) > TRACK_LEVEL_TOLERANCE) continue;
          first = Math.min(first, start + d - train.head);
          break;
        }
      }
      if (first < Infinity) return Math.max(0, first - 2);
    }
    return Infinity;
  }

  /** Only prepare geometry for trains close enough to interact, a few times a second. */
  private checkTraffic() {
    const trains = this.trains;
    for (const train of trains) {
      train.clearance = this.holeClearance(train);
      train.giveWay = false;
    }
    if (trains.length < 2) return;
    const heads = trains.map(t => this.at(t, t.head));
    let poses: CarPose[] | undefined;
    for (let i = 0; i < trains.length; i++) for (let j = i + 1; j < trains.length; j++) {
      const a = trains[i], b = trains[j];
      if ((a.wreck && b.wreck) || meters(heads[i], heads[j]) > LOOK * 2 + GAP) continue;
      const [ox, oy] = heads[i], scale = METERS_PER_DEGREE * Math.cos(oy * Math.PI / 180);
      const span = (p: Position, q: Position, start: number): Span => {
        const dx = (q[0] - p[0]) * scale, dy = (q[1] - p[1]) * METERS_PER_DEGREE;
        const length = Math.hypot(dx, dy) || 1e-8;
        return { x: (p[0] - ox) * scale, y: (p[1] - oy) * METERS_PER_DEGREE, dx: dx / length, dy: dy / length, length, start };
      };
      const approach = (t: Train, head: Position) => {
        const path: Span[] = [];
        if (t.wreck) return path;
        let p = head;
        for (let k = 1; k < t.cum.length; k++) {
          if (t.cum[k] <= t.head) continue;
          const start = Math.max(0, t.cum[k - 1] - t.head);
          if (start >= LOOK) break;
          const piece = span(p, t.points[k], start);
          piece.length = Math.min(piece.length, LOOK - start);
          path.push(piece);
          p = t.points[k];
        }
        return path;
      };
      const left = approach(a, heads[i]), right = approach(b, heads[j]);
      poses ??= this.poses();
      const bodyA: Span[] = [], bodyB: Span[] = [];
      for (const car of poses) {
        if (car.trainId === a.id) bodyA.push(span(car.front, car.back, 0));
        if (car.trainId === b.id) bodyB.push(span(car.front, car.back, 0));
      }
      const da = distanceTo(left, bodyB), db = distanceTo(right, bodyA);
      if (da < Infinity || db < Infinity) {
        // A train already on the crossing owns it until its tail clears.
        // On a single track split the gap and only let the newer train back out.
        const meeting = da < Infinity && db < Infinity;
        a.clearance = Math.min(a.clearance, (meeting ? da / 2 : da) - GAP);
        b.clearance = Math.min(b.clearance, (meeting ? db / 2 : db) - GAP);
        if (meeting || a.wreck) b.giveWay = true;
        if (b.wreck) a.giveWay = true;
        continue;
      }
      // Compare only the next braking distance plus a margin, before either nose
      // enters a junction. The nearer train goes first. Stable order breaks ties.
      const crossA = distanceTo(left, right, APPROACH), crossB = distanceTo(right, left, APPROACH);
      if (crossA > APPROACH || crossB > APPROACH) continue;
      if (crossA <= crossB) b.clearance = Math.min(b.clearance, crossB - GAP);
      else a.clearance = Math.min(a.clearance, crossA - GAP);
    }
  }

  /**
   * Move the trains. `hidden(p)` tells whether a point can't be seen right now
   * (behind the camera); far beyond the haze always counts as hidden.
   */
  update(dt: number, player: Position, hidden: (p: Position) => boolean) {
    this.updateAround(dt, [{ position: player, hidden }]);
  }

  updateAround(dt: number, observers: TrainObserver[]) {
    this.trafficClock -= dt;
    for (const train of this.trains) {
      this.syncLengths(train);
      if (train.wreck) continue;
      // The next tile may have arrived since we reached the edge of the graph.
      if (this.trafficClock <= 0) train.deadEnd = false;
      this.extend(train, LOOK);
    }
    if (this.trafficClock <= 0) {
      this.checkTraffic();
      this.trafficClock = CHECK_INTERVAL;
    }
    for (const train of this.trains) {
      for (const [index, time] of train.fires) {
        if (time <= dt) train.fires.delete(index);
        else train.fires.set(index, time - dt);
      }
      // off the rails: it lies where it fell
      if (train.wreck) { train.wreck.t += dt; train.speed = 0; continue; }
      const end = train.cum[train.cum.length - 1] - train.head - 6;
      const available = Math.max(0, Math.min(end, train.clearance));
      // Aim for the braking curve one step ahead and integrate the mean speed.
      const speed = train.speed;
      const target = Math.max(0, Math.sqrt(2 * BRAKE * available) - BRAKE * dt);
      const limit = train.reversed && train.kind === 'rail' ? PUSH_SPEED : train.maxSpeed;
      train.speed = Math.min(limit, speed + ACCEL * dt, Math.max(target, speed - MAX_BRAKE * dt));
      const travel = Math.min((speed + train.speed) * 0.5 * dt, available);
      train.head += travel;
      train.clearance -= travel;
      if (travel >= available) train.speed = 0;
      const terminal = train.deadEnd && end - travel < 0.1;
      if (train.speed === 0 && (terminal || train.giveWay)) {
        train.stoppedFor += dt;
        if (train.stoppedFor > (terminal ? 5 : 12)) this.turnBack(train);
      } else train.stoppedFor = 0;
    }
    // retire trains the player can't see any more
    this.trains = this.trains.filter((train) => {
      const ends = [this.at(train, train.head), this.at(train, train.head - this.length(train))];
      // behind the camera and far enough, or past the haze; a train that stays in the haze
      // (wherever the camera looks) for a while has gone away and frees its slot
      const hazed = observers.every(({ position }) => ends.every(p => meters(position, p) > HIDDEN));
      train.hazedFor = hazed ? train.hazedFor + dt : 0;
      const gone = train.hazedFor > HAZED_RETIRE || observers.every(({ position, hidden }) =>
        ends.every(p => meters(position, p) > FAR || (meters(position, p) > HIDDEN_RETIRE && hidden(p))));
      return !gone;
    });
    this.spawnClock -= dt;
    if (this.spawnClock <= 0) {
      this.spawnClock = 1.5;
      const active = this.poses();
      for (const { position, hidden } of observers) {
        for (const kind of ['rail', 'tram'] as TrackKind[]) {
          if (this.trains.filter(t => t.kind === kind && meters(this.at(t, t.head), position) < FAR).length >= this.limits[kind]) continue;
          if (this.spawn(kind, position, p => hidden(p) && observers.every(peer =>
            meters(peer.position, p) >= HIDDEN || meters(peer.position, p) > 350 && peer.hidden(p)), active)) {
            active.push(...this.poses().filter(car => car.trainId === this.trains.at(-1)?.id));
          }
        }
      }
    }
  }

  private spawn(kind: TrackKind, player: Position, hidden: (p: Position) => boolean, poses: CarPose[]) {
    const spec = SPEC[kind];
    const spots: Node[] = [];
    for (const node of this.network.nodes.values()) {
      if (node.kind !== kind || node.links.size === 0) continue;
      const d = meters(player, node.position);
      if (d > FAR) continue;
      if (d >= HIDDEN || (d > 350 && d < HIDDEN_SPAWN && hidden(node.position))) spots.push(node);
    }
    if (!spots.length) return;
    const start = spots[Math.floor(Math.random() * spots.length)];
    const links = [...start.links];
    const second = links[Math.floor(Math.random() * links.length)];
    const cars = spec.cars[0] + Math.floor(Math.random() * (spec.cars[1] - spec.cars[0] + 1));
    const train: Train = {
      id: `${kind}-${++this.serial}`, kind, path: [start.id, second], points: [], cum: [], head: 0, speed: spec.maxSpeed * 0.6,
      cars, lengths: [], reversed: false, gap: spec.gap, maxSpeed: spec.maxSpeed, deadEnd: false, stoppedFor: 0,
      clearance: Infinity, giveWay: false, hazedFor: 0, fires: new Map(),
    };
    train.lengths = Array.from({ length: cars }, () => spec.carLength);
    this.syncLengths(train);
    this.rebuild(train);
    const length = this.length(train);
    this.extend(train, length + 120);
    if (train.cum[train.cum.length - 1] < length + 60) return; // too short a stretch
    train.head = length;
    if (this.holeClearance(train) === 0) return;
    // the whole train must start out of sight, clear of other trains
    const body = [this.at(train, 0), this.at(train, length / 2), this.at(train, length)];
    if (!body.every((p) => meters(player, p) >= HIDDEN || (meters(player, p) > 350 && meters(player, p) < HIDDEN_SPAWN && hidden(p)))) return;
    for (const p of body) if (poses.some((car) => meters(car.front, p) < 400 || meters(car.back, p) < 400)) return;
    this.trains.push(train);
    this.trafficClock = 0;
    return true;
  }

  clear() {
    this.trains = [];
  }
}
