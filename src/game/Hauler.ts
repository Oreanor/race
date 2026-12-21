import { offsetPosition, vehicleWidth, type Position, type VehicleController } from './VehicleController.ts';
import type { VehicleSceneLayer } from '@/rendering/VehicleLayer';
import { DROP_MS } from '@/rendering/VehicleLayer';
import type { ThreeMap } from '@/world3d/map/ThreeMap';
import type { Car } from '@/config/vehicle.config';
import type { SharedTraffic } from './net/SharedTraffic.ts';
import type { TrafficBot } from './TrafficBots.ts';
import type { CarPose, TrainTraffic } from './Trains.ts';
import type { VehiclePose } from './VehiclePose.ts';
import { eastNorth, metersBetween } from './meters.ts';
import { bedPull, loadingDistance, TrainTow, wallPull } from './cableMotion.ts';
import { SPIDER_BODY_DROP, SPIDER_ID, SPIDER_WALL_STANDOFF, SPIDER_WEB_RANGE } from './Spider.ts';
import { t } from '@/i18n';
import {
  BATMOBILE_ID, HAULER_ID, METERS_PER_DEGREE,
  HAUL_AIM_M, HAUL_COIN_PX, HAUL_COINS_MS, HAUL_DECK_BACK, HAUL_DECK_UP, HAUL_DROP_MS, HAUL_FLY_MS,
  HAUL_LOAD_M, HAUL_MISS_BACK_MS, HAUL_MISS_HOLD_MS, HAUL_MISS_OUT_MS, HAUL_PULL_MS, HAUL_REACH_M,
  HAUL_REEL_MS, HAUL_SNAP_M, HAUL_TAUT_MS, HAUL_WINCH_MS,
} from './tuning.ts';

/** The Howler (LMB) and the Batmobile and Spider (RMB) carry cables. */
export const canCable = (id: string) => id === HAULER_ID || id === BATMOBILE_ID || id === SPIDER_ID;

/**
 * The cable's state. First click: it flies out (fly) and sticks to a car (hooked) or a
 * wall (anchored), or comes back empty (miss). Second click: the car is yanked up onto
 * our back (pull → carry), or we reel ourselves up to the wall and hang there (reel →
 * hang). Third click: the car slides off behind (drop), or we let go and fall.
 */
export type Haul = {
  id: string; kind: 'bot' | 'shared' | 'wall' | 'train' | 'coins' | 'prop'; car: Car;
  phase: 'fly' | 'hooked' | 'anchored' | 'pull' | 'carry' | 'drop' | 'miss' | 'reel' | 'hang' | 'towed';
  at: number; from: Position; fromHeading: number; fromUp: number;
  /** wall: the hook (absolute height), and where we start reeling from */
  hookAlt?: number; self?: Position; selfAlt?: number;
  wallNormal?: readonly [number, number, number];
  pullToWall?: ReturnType<typeof wallPull>;
  /**
   * Train and direction at hooking; the hook stays where it bit: that wagon, that point
   * along it, on the side we shot from (0: in line with the train, on its end).
   * Rope length (m), and whether we reeled in already.
   */
  trainId?: string; trainIndex?: number; trainReversed?: boolean; trainAlong?: number; trainSide?: number;
  tow?: { motion: TrainTow; at: number; rope: number; reeled: boolean };
  prop?: NonNullable<ReturnType<ThreeMap['world']['raycastProps']>>;
  propAltitude?: number;
  propPlace?: { position: Position; altitude: number; heading: number; tip: number };
  /** coins: the ones on the hook and where each lay */
  coins?: { id: string; start: Position }[];
  /** hooked car fighting the winch: first moment the rope hit full stretch */
  tautAt?: number;
  /** last update time for hooked-car drag (ms) */
  dragAt?: number;
  winchSpeed?: number;
  backwards?: boolean;
  load?: ReturnType<typeof bedPull>;
};

/** A coin or bundle of cash lying about, as far as the hook cares. */
export type HaulPickup = { position: [number, number]; kind: string; drop?: { at: number } };

/** What the cable needs from the game: our car, the world, and the cars it can take. */
export interface HaulHost {
  readonly vehicle: VehicleController;
  readonly renderVehicle: VehiclePose;
  readonly car: Car;
  /** our height (m), and the body's pitch for a load on the bed */
  readonly altitude: number;
  readonly modelPitch: number;
  readonly modelRoll: number;
  readonly map: ThreeMap;
  readonly combatLayer: VehicleSceneLayer | null;
  /** the crosshair on screen (px), when aiming */
  readonly aimScreen: [number, number] | null;
  readonly pickups: Map<string, HaulPickup>;
  readonly trainTraffic: TrainTraffic;
  trainAltitude(car: CarPose, along: number): number | null | undefined;
  cableBlocked(from: Position, to: Position, heading: number, altitude: number, pitch: number): boolean;
  readonly sharedTraffic: SharedTraffic;
  /** our mission bots (a lost catch is taken out of them) */
  trafficBots: TrafficBot[];
  say(text: string, toast?: boolean): void;
  /** off a wall: we drop from where we hung */
  fall(): void;
  landSpiderWeb(point: Position, altitude: number, normal: readonly [number, number, number]): boolean;
  /** the bots changed: tell the shooting layer */
  refreshTargets(): void;
}

function onWagon(car: CarPose, t: number): Position {
  return [car.back[0] + (car.front[0] - car.back[0]) * t, car.back[1] + (car.front[1] - car.back[1]) * t];
}

/** Half the width of a train car (m): a hook on its side bites this far out of its middle line. */
const WAGON_HALF_WIDTH = 1.6;
/** Between our side and the wagon's while we are dragged along it (m). */
const SIDE_GAP = 0.6;

/** A point beside the wagon: `out` meters off its middle line, to the right (side 1) or left (side −1). */
function besideWagon(car: CarPose, along: number, side: number, out: number): Position {
  const at = onWagon(car, along);
  if (!side) return at;
  const { east, north } = eastNorth(car.back, car.front);
  const length = Math.hypot(east, north) || 1;
  return offsetPosition(at, north / length * out * side, -east / length * out * side);
}

/** Which side of the wagon `point` is on: 1 right, −1 left, 0 in line with it (ahead or behind). */
function wagonSide(car: CarPose, at: Position, point: Position) {
  const { east, north } = eastNorth(car.back, car.front);
  const length = Math.hypot(east, north) || 1;
  const p = eastNorth(at, point);
  const lateral = (p.east * north - p.north * east) / length;
  return Math.abs(lateral) < WAGON_HALF_WIDTH + 0.3 ? 0 : Math.sign(lateral);
}

function nearestOnWagon(car: CarPose, point: Position) {
  const { east, north } = eastNorth(car.back, car.front);
  const p = eastNorth(car.back, point);
  const along = Math.max(0, Math.min(1, (p.east * east + p.north * north) / (east * east + north * north || 1)));
  const at = onWagon(car, along);
  return { car, along, at, d: metersBetween(at, point) };
}

/**
 * The Howler's and the Batmobile's cable: throw it, hook a car, a wall, a train or coins;
 * yank the car onto the bed, reel up a wall and hang, ride behind a train; let go.
 */
export class Hauler {
  haul: Haul | null = null;
  /** towed by a train on the cable: the car's own driving is off, the rope pulls it */
  get towed() { return this.haul?.tow != null; }
  /** hanging on (or reeling up) the cable: our height, held; null on the ground or flying */
  hangAltitude: number | null = null;
  hangPitch = 0;
  hangRoll = 0;

  get onCable() { return this.towed || this.hangAltitude != null; }

  constructor(private host: HaulHost) {}

  private get cableHeight() {
    return this.host.car.id === SPIDER_ID ? (3.85 - SPIDER_BODY_DROP) * Math.cos(this.host.modelPitch) + 3.9 * Math.sin(this.host.modelPitch) : 0.9;
  }

  private get maxReach() { return this.host.car.id === SPIDER_ID ? SPIDER_WEB_RANGE : HAUL_REACH_M; }
  private get snapReach() { return this.maxReach + HAUL_SNAP_M - HAUL_REACH_M; }
  private flyTime(from: Position, to: Position) {
    return this.host.car.id === SPIDER_ID ? Math.max(HAUL_FLY_MS, metersBetween(from, to) * 2.4) : HAUL_FLY_MS;
  }

  /** Cars the cable can take: our mission bots and the traffic and parked cars we keep. `speed` is signed (m/s). */
  private candidates() {
    const layer = this.host.combatLayer;
    return [
      ...this.host.trafficBots
        .filter(bot => !layer || layer.isTargetAlive(bot.id))
        .map(bot => ({ id: bot.id, kind: 'bot' as const, car: bot.car, position: bot.position as Position, heading: bot.heading, speed: bot.controller.speed })),
      ...this.host.sharedTraffic.holdable().map(c => ({ ...c, kind: 'shared' as const })),
    ];
  }

  private target(id: string) {
    return this.candidates().find((c) => c.id === id) ?? null;
  }

  /** Throw the line, yank what it holds, or let go. Works mid-jump too. */
  click() {
    if (!canCable(this.host.car.id)) return;
    const now = performance.now();
    const haul = this.haul;
    const spider = this.host.car.id === SPIDER_ID;
    if (haul) {
      if (haul.phase === 'hooked') {
        if (haul.kind === 'prop' && haul.prop) {
          const prop = this.host.map.world.uprootForWeb(haul.prop, now);
          if (!prop) { this.release(null); return; }
          haul.from = prop.position;
          haul.propAltitude = prop.altitude;
        }
        haul.phase = 'pull';
        haul.at = now;
      }
      else if (haul.phase === 'anchored') {
        const { vehicle, altitude, car } = this.host;
        haul.phase = 'reel';
        haul.at = now;
        haul.self = [...vehicle.position];
        haul.selfAlt = this.hangAltitude = altitude;
        haul.fromHeading = vehicle.heading;
        if (!spider) haul.pullToWall = wallPull(vehicle, car.length, altitude, haul.from, haul.hookAlt!, haul.wallNormal);
        this.hangPitch = this.host.modelPitch;
        this.hangRoll = 0;
        vehicle.speed = vehicle.slip = 0;
        vehicle.interruptClutch();
      }
      else if (haul.phase === 'carry') { haul.phase = 'drop'; haul.at = now; }
      else if (spider && haul.kind === 'train' && haul.phase === 'towed') {
        if (haul.trainId && haul.trainIndex != null) this.host.trainTraffic.derail(haul.trainId, haul.trainIndex, this.host.vehicle.position);
        this.releaseTrain();
      }
      else if (haul.phase === 'towed' && haul.tow && !haul.tow.reeled) {
        haul.phase = 'reel';
        haul.at = now;
        haul.tow.reeled = true;
      }
      else if (haul.kind === 'train' && (haul.phase === 'towed' || haul.phase === 'reel')) this.releaseTrain();
      else if (haul.phase === 'hang' || haul.phase === 'reel') this.letGoWall();
      return; // flying out, or busy pulling
    }
    const here = this.host.vehicle.position;
    const heading = this.host.vehicle.heading;
    // the cable leaves from the middle of the car (its centre of mass)
    const nose = [...here] as Position;
    const noseAlt = this.host.altitude + this.cableHeight;
    const target = this.host.combatLayer?.aimTarget() ?? null;
    const maxReach = this.maxReach;
    const point = target?.position ?? offsetPosition(here, Math.sin(heading) * maxReach, Math.cos(heading) * maxReach);
    const groundUp = (at: Position) => (this.host.map.groundAt(at) ?? this.host.altitude) - this.host.altitude;
    const aimLength = metersBetween(nose, point);
    const extension = aimLength > 0.5 ? 1 + 0.8 / aimLength : 1;
    const endOfRay: Position = [nose[0] + (point[0] - nose[0]) * extension, nose[1] + (point[1] - nose[1]) * extension];
    // Cast from the vehicle, since the camera can see around corners. Extend in 3D
    // so the normal comes from the actual facade and the hook stays at aim height.
    const wall = target && (spider || target.wall) ? this.host.map.world.raycastBuildings(nose, noseAlt, endOfRay,
      noseAlt + (target.altitude - noseAlt) * extension, this.host.map.exaggeration) : null;
    const clear = (at: Position, altitude: number) => !this.host.map.world.raycastBuildings(nose, noseAlt, at, altitude, this.host.map.exaggeration);
    // a coin (or bundle of cash) right under the crosshair: the hook takes that one and
    // reels it in by itself
    if (this.host.aimScreen) {
      const [sx, sy] = this.host.aimScreen;
      let best: { id: string; at: Position; d: number } | null = null;
      for (const [id, p] of this.host.pickups) {
        if ((p.kind !== 'coin' && p.kind !== 'cash') || (p.drop && now < p.drop.at + DROP_MS)) continue;
        if (metersBetween(nose, p.position) > maxReach) continue;
        const q = this.host.map.project(p.position);
        // how many pixels a metre is there: the coin hovers ~0.6 m up (higher on screen), and
        // near ones get a catch zone as big as ~2.5 m round them
        const r = this.host.map.project(offsetPosition(p.position, 1, 0) as Position);
        const perMeter = Math.hypot(r.x - q.x, r.y - q.y);
        const d = Math.hypot(q.x - sx, q.y - perMeter * 0.5 - sy);
        if (d <= Math.max(HAUL_COIN_PX, perMeter * 2.5) && (!best || d < best.d) && clear(p.position, this.host.altitude + groundUp(p.position) + 0.6)) best = { id, at: [...p.position] as Position, d };
      }
      if (best) {
        this.haul = { id: '', kind: 'coins', car: this.host.car, phase: 'fly', at: now, from: best.at, fromHeading: heading, fromUp: groundUp(best.at) + 0.6, coins: [{ id: best.id, start: best.at }] };
        return;
      }
    }
    // a car under the crosshair (on screen, as big as the car looks there), within the
    // cable's reach of us (to its near side)
    let best: ReturnType<Hauler['candidates']>[number] | null = null;
    let bestD = Infinity;
    for (const c of this.candidates()) {
      if (metersBetween(nose, c.position) - c.car.length / 2 > maxReach) continue;
      if (this.host.aimScreen) {
        const q = this.host.map.project(c.position);
        const tip = this.host.map.project(offsetPosition(c.position, Math.sin(c.heading) * c.car.length / 2, Math.cos(c.heading) * c.car.length / 2) as Position);
        const reach = Math.max(14, Math.hypot(tip.x - q.x, tip.y - q.y) * 0.9 + 6);
        const d = Math.hypot(q.x - this.host.aimScreen[0], q.y - 10 - this.host.aimScreen[1]); // aim at the body, a little above its ground point
        if (d <= reach && d < bestD && clear(c.position, this.host.altitude + groundUp(c.position) + 0.9)) { bestD = d; best = c; }
      } else {
        const d = metersBetween(point, c.position);
        if (d <= HAUL_AIM_M && d < bestD && clear(c.position, this.host.altitude + groundUp(c.position) + 0.9)) { bestD = d; best = c; }
      }
    }
    if (best) {
      if (best.kind === 'shared') this.host.sharedTraffic.hold(best.id);
      this.haul = { id: best.id, kind: best.kind, car: best.car, phase: 'fly', at: now, from: [...best.position] as Position, fromHeading: best.heading, fromUp: groundUp(best.position) };
      return;
    }
    // a train car by the aim: the hook takes it, and the train takes us
    let train: ReturnType<typeof nearestOnWagon> | null = null;
    for (const car of this.host.trainTraffic.poses()) {
      if (car.wreck) continue;
      const hit = nearestOnWagon(car, point);
      if (hit.d >= 3 || train && hit.d >= train.d) continue;
      const alt = this.hookAltitude(car, hit.at, hit.along);
      if (Math.hypot(metersBetween(nose, hit.at), alt - noseAlt) <= maxReach && clear(hit.at, alt)) train = hit;
    }
    if (train) {
      const { car, at, along } = train;
      this.haul = { id: '', kind: 'train', car: this.host.car, phase: 'fly', at: now, from: at, fromHeading: heading, fromUp: groundUp(at) + 1.1,
        trainId: car.trainId, trainIndex: car.index, trainReversed: car.reversed, trainAlong: along,
        trainSide: wagonSide(car, at, this.host.vehicle.position) };
      return;
    }
    if (spider && target) {
      const prop = this.host.map.world.raycastProps(nose, noseAlt, endOfRay, target.altitude, this.host.map.exaggeration, 1.15, true);
      if (prop && Math.hypot(metersBetween(nose, prop.point), prop.altitude - noseAlt) <= maxReach
          && (!wall || metersBetween(nose, prop.point) < metersBetween(nose, wall.point))) {
        this.haul = { id: '', kind: 'prop', car: this.host.car, phase: 'fly', at: now, from: prop.point, fromHeading: heading,
          fromUp: prop.altitude - this.host.altitude, hookAlt: prop.altitude, prop };
        return;
      }
    }
    // a wall within reach: the hook bites into it
    if (wall || !spider && target?.wall) {
      const hit = wall ?? { point: target!.position, altitude: target!.altitude };
      const reach = Math.hypot(metersBetween(nose, hit.point), hit.altitude - noseAlt);
      if (reach <= maxReach) {
        this.haul = { id: '', kind: 'wall', car: this.host.car, phase: 'fly', at: now, from: [...hit.point],
          fromHeading: heading, fromUp: hit.altitude - this.host.altitude, hookAlt: hit.altitude, wallNormal: wall?.normal };
        return;
      }
    }
    // nothing it can hold: out to its full length toward the aim (straight ahead if the aim
    // is on the car itself), a moment there, and back
    const far = metersBetween(nose, point);
    const end: Position = far > 1
      ? [nose[0] + (point[0] - nose[0]) * maxReach / far, nose[1] + (point[1] - nose[1]) * maxReach / far]
      : offsetPosition(nose, Math.sin(heading) * maxReach, Math.cos(heading) * maxReach);
    this.haul = { id: '', kind: 'wall', car: this.host.car, phase: 'miss', at: now, from: end, fromHeading: 0, fromUp: target?.wall ? Math.min(target.altitude - this.host.altitude, 4) : groundUp(end) + 0.4 };
  }

  private hookAltitude(wagon: CarPose, at: Position, along: number) {
    return (this.host.trainAltitude(wagon, along) ?? this.host.map.groundAt(at) ?? this.host.altitude) + 1.1;
  }

  /** Our half width (m), to ride beside a wagon without touching it. */
  private get halfWidth() { return vehicleWidth(this.host.car.length) / 2; }

  /** The wagon's flank as TrainTow keeps us off it: its outward normal, and how far in from our anchor it is. */
  private flank(wagon: CarPose, side: number) {
    const { east, north } = eastNorth(wagon.back, wagon.front);
    const length = Math.hypot(east, north) || 1;
    return { east: north / length * side, north: -east / length * side, depth: this.halfWidth + SIDE_GAP - 0.05 };
  }

  private updateTow(haul: Haul, now: number, nose: Position) {
    const { vehicle, car, combatLayer: layer } = this.host;
    const wagon = this.host.trainTraffic.poses().find(c => c.trainId === haul.trainId && c.index === haul.trainIndex);
    // Reversing turns the drag around: let go.
    if (!wagon || wagon.wreck || wagon.reversed !== haul.trainReversed || haul.trainAlong == null) { this.releaseTrain(); return; }
    const half = car.length / 2;
    const along = haul.trainAlong, side = haul.trainSide ?? 0;
    // The hook stays where it bit. We are dragged by a point just outside the wagon's
    // side, so we ride along it, parallel, not into it; in line with the train we trail its end.
    const hook = besideWagon(wagon, along, side, WAGON_HALF_WIDTH);
    const anchor = side ? besideWagon(wagon, along, side, WAGON_HALF_WIDTH + this.halfWidth + SIDE_GAP) : hook;
    const hookAlt = this.hookAltitude(wagon, onWagon(wagon, along), along);
    if (haul.phase === 'fly') {
      const t = Math.max(0, Math.min(1, (now - haul.at) / this.flyTime(nose, haul.from)));
      const tip: Position = [nose[0] + (hook[0] - nose[0]) * t, nose[1] + (hook[1] - nose[1]) * t];
      const start = this.host.altitude + this.cableHeight;
      layer?.setCable({ position: tip, altitude: start + (hookAlt - start) * t, wave: 1 - t });
      if (t < 1) return;
      const distance = metersBetween(vehicle.position, anchor);
      if (distance > this.snapReach) { this.releaseTrain(); return; }
      haul.phase = 'towed';
      haul.at = now;
      const rope = Math.max(3, distance - half);
      haul.from = hook;
      haul.tow = { motion: new TrainTow(vehicle, anchor, rope + half), at: now, rope, reeled: false };
      vehicle.interruptClutch();
      return;
    }
    const tow = haul.tow;
    if (!tow) { this.releaseTrain(); return; }
    if (metersBetween(vehicle.position, anchor) > this.snapReach) { this.releaseTrain(); return; }
    const dt = Math.max(0, Math.min(0.1, (now - tow.at) / 1000));
    tow.at = now;
    if (haul.phase === 'reel') {
      tow.rope = Math.max(2.5, tow.rope - 9 * dt);
      if (tow.rope === 2.5) haul.phase = 'towed';
    }
    const previous = vehicle.position;
    tow.motion.advance(vehicle, anchor, half + tow.rope, half, dt, side ? this.flank(wagon, side) : undefined);
    if (car.id !== SPIDER_ID && this.host.cableBlocked(previous, vehicle.position, vehicle.heading, this.host.altitude, this.host.modelPitch)) {
      vehicle.position = previous;
      vehicle.speed = vehicle.slip = 0;
      this.releaseTrain();
      this.host.renderVehicle.reset(vehicle);
      return;
    }
    this.host.renderVehicle.reset(vehicle);
    haul.from = hook;
    layer?.setCable({ position: hook, altitude: hookAlt, slack: tow.motion.slack,
      wave: 0.3 * Math.exp(-(now - haul.at) / 160) });
  }

  /** Keep actual velocity and skid on release, including a release during a bend. */
  private releaseTrain() {
    this.haul = null;
    this.host.combatLayer?.setCable(null);
  }

  /** Off the wall: the cable goes, we fall. */
  private letGoWall() {
    this.haul = null;
    this.hangAltitude = null;
    this.host.combatLayer?.setCable(null);
    this.host.fall();
  }

  /** Once a frame: fly the cable, hold or yank the car, carry it, reel us up a wall, let go. */
  update(now: number) {
    const haul = this.haul;
    const layer = this.host.combatLayer;
    if (!haul) return;
    const here = this.host.renderVehicle.position as Position, heading = this.host.renderVehicle.heading;
    const ease = (k: number) => k * k * (3 - 2 * k);
    const along = (meters: number) => offsetPosition(here, Math.sin(heading) * meters, Math.cos(heading) * meters) as Position;
    const mix = (a: Position, b: Position, k: number): Position => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    const turn = (a: number, b: number, k: number) => {
      let d = (b - a) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      return a + d * k;
    };
    const nose = along(0);
    const cableHeight = this.cableHeight;
    const flyTime = this.flyTime(nose, haul.from);
    const spider = this.host.car.id === SPIDER_ID;
    const k = (ms: number) => Math.max(0, Math.min(1, (now - haul.at) / ms));
    /** a fresh bite still quivers a moment, then the line is taut */
    const quiver = (since: number) => 0.35 * Math.exp(-(now - since) / 180);

    if (haul.phase === 'miss') {
      // shoots out, hangs there a moment (still quivering), then winds back in
      const ms = now - haul.at;
      const outward = Math.max(HAUL_MISS_OUT_MS, flyTime);
      const inward = Math.max(HAUL_MISS_BACK_MS, flyTime);
      const out = ms < outward ? ms / outward
        : ms < outward + HAUL_MISS_HOLD_MS ? 1
        : Math.max(0, 1 - (ms - outward - HAUL_MISS_HOLD_MS) / inward);
      const wave = ms < outward ? 1 : 0.5;
      layer?.setCable({ position: mix(nose, haul.from, out), up: cableHeight + (haul.fromUp - cableHeight) * out, wave });
      if (ms >= outward + HAUL_MISS_HOLD_MS + inward) { layer?.setCable(null); this.haul = null; }
      return;
    }

    if (haul.kind === 'train') { this.updateTow(haul, now, nose); return; }
    if (haul.kind === 'prop') { this.updateProp(haul, now, nose, heading); return; }
    if (haul.kind === 'coins') {
      // out to them, then straight back in with them hanging on (no click needed)
      if (haul.phase === 'fly') {
        const t = k(flyTime);
        layer?.setCable({ position: mix(nose, haul.from, t), up: cableHeight + (haul.fromUp - cableHeight) * t, wave: 1 });
        if (t >= 1) { haul.phase = 'pull'; haul.at = now; }
        return;
      }
      const t = ease(k(HAUL_COINS_MS));
      const here = this.host.vehicle.position as Position;
      for (const coin of haul.coins ?? []) {
        const pickup = this.host.pickups.get(coin.id);
        if (!pickup) continue;
        const at = mix(coin.start, here, t);
        pickup.position = at;
        layer?.movePickup(coin.id, at);
      }
      layer?.setCable(t < 0.95 ? { position: mix(haul.from, here, t), up: haul.fromUp + (cableHeight - haul.fromUp) * t, wave: 0 } : null);
      // in reach of the car now: the next step picks them up as if we drove over them
      if (t >= 1) this.haul = null;
      return;
    }

    if (haul.kind === 'wall') {
      const hookUp = (haul.hookAlt ?? this.host.altitude) - this.host.altitude;
      if (haul.phase === 'fly') {
        const t = k(flyTime);
        layer?.setCable({ position: mix(nose, haul.from, t), up: cableHeight + (hookUp - cableHeight) * t, wave: 1 });
        if (t >= 1) { haul.phase = 'anchored'; haul.at = now; }
        return;
      }
      if (haul.phase === 'anchored') {
        const length = Math.hypot(metersBetween(this.host.vehicle.position, haul.from), hookUp - cableHeight);
        if (length > this.snapReach) { this.haul = null; layer?.setCable(null); return; }
        layer?.setCable({ position: haul.from, up: hookUp, wave: quiver(haul.at), slack: Math.min(0.65, length * 0.045) });
        return;
      }
      const { vehicle } = this.host;
      const previous = vehicle.position;
      if (haul.pullToWall) {
        const pose = haul.pullToWall((now - haul.at) / 1000, p => this.host.map.groundAt(p, this.host.altitude));
        if (this.host.cableBlocked(previous, pose.position, pose.heading, pose.height, pose.pitch)) {
          this.letGoWall();
          return;
        }
        this.hangPitch = pose.pitch;
        this.hangRoll = pose.roll;
        this.hangAltitude = pose.height;
        vehicle.position = pose.position;
        vehicle.heading = pose.heading;
        if (pose.arrived) haul.phase = 'hang';
      } else {
        // A spider plants its feet on the facade (or over the roof edge).
        const self = haul.self!;
        const normal = haul.wallNormal;
        const away = metersBetween(self, haul.from) || 1;
        const out = normal?.[1] ? 0 : Math.min(1, SPIDER_WALL_STANDOFF / away);
        const spot = mix(haul.from, self, out);
        const target = Math.max(this.host.map.groundAt(spot) ?? -Infinity, haul.hookAlt! + (normal?.[1] ? 0.12 : 0));
        const t = ease(k(Math.max(HAUL_REEL_MS, away * 13)));
        const toward = eastNorth(self, haul.from);
        vehicle.position = mix(self, spot, t);
        vehicle.heading = turn(haul.fromHeading, Math.atan2(toward.east, toward.north), t);
        this.hangAltitude = haul.selfAlt! + (target - haul.selfAlt!) * t;
        if (haul.phase === 'reel' && t >= 1) {
          if (normal && this.host.landSpiderWeb(haul.from, haul.hookAlt!, normal)) {
            this.haul = null;
            this.hangAltitude = null;
            layer?.setCable(null);
            return;
          }
          haul.phase = 'hang';
        }
      }
      vehicle.speed = 0;
      this.host.renderVehicle.reset(vehicle);
      layer?.setCable({ position: haul.from, up: haul.hookAlt! - this.hangAltitude });
      return;
    }

    // a car on the cable: shot to pieces or gone, it lets go
    if ((layer && !layer.isTargetAlive(haul.id)) || !this.candidates().some(c => c.id === haul.id)) {
      this.release(null);
      return;
    }
    const howler = this.host.car.id === HAULER_ID;
    // Rotate the tyre contact plane with the truck, including its offset from the axle.
    const length = this.host.car.length;
    const back = length * HAUL_DECK_BACK, height = length * HAUL_DECK_UP;
    const slope = howler ? this.host.modelPitch : 0, bank = howler ? this.host.modelRoll : 0;
    const forward = -back * Math.cos(slope) - height * Math.cos(bank) * Math.sin(slope);
    const right = height * Math.sin(bank);
    const deck = spider ? along(length * 0.37) : offsetPosition(here,
      Math.sin(heading) * forward + Math.cos(heading) * right,
      Math.cos(heading) * forward - Math.sin(heading) * right);
    const deckUp = spider ? 3.6 : height * Math.cos(bank) * Math.cos(slope) - back * Math.sin(slope);
    const pullTime = spider ? Math.max(HAUL_PULL_MS, metersBetween(nose, haul.from) * 12) : HAUL_PULL_MS;
    const groundUp = (at: Position) => (this.host.map.groundAt(at) ?? this.host.altitude) - this.host.altitude;
    let position: Position, up: number, facing: number;
    // Load whichever way is closer. Preserve that orientation over the bed and down the ramp.
    if (howler && haul.phase === 'pull') haul.backwards ??= Math.cos(haul.fromHeading - heading) < 0;
    const bedHeading = heading + (haul.backwards ? Math.PI : 0);
    const bedPitch = this.host.modelPitch * (haul.backwards ? -1 : 1);
    const bedRoll = howler ? this.host.modelRoll * (haul.backwards ? -1 : 1) : 0;
    let pitch = 0, roll = 0, heldSpeed = 0;
    if (haul.phase === 'fly' || haul.phase === 'hooked') {
      // follow the live car while the hook flies / holds (moving targets included)
      const live = this.target(haul.id);
      if (live) {
        haul.from = [...live.position] as Position;
        haul.fromHeading = live.heading;
        haul.fromUp = groundUp(live.position);
        heldSpeed = live.speed;
      }
      position = haul.from; up = haul.fromUp; facing = haul.fromHeading;
      if (haul.phase === 'fly') {
        const t = k(flyTime);
        layer?.setCable({ position: mix(nose, haul.from, t), up: cableHeight + (haul.fromUp + 0.8 - cableHeight) * t, wave: 1 });
        if (t >= 1) { haul.phase = 'hooked'; haul.at = now; haul.tautAt = undefined; haul.dragAt = now; }
      } else {
        // hooked: winch vs car speed along the rope
        const dt = Math.min(0.05, (now - (haul.dragAt ?? now)) / 1000);
        haul.dragAt = now;
        const lat = nose[1] * Math.PI / 180;
        const kx = METERS_PER_DEGREE * Math.cos(lat), ky = METERS_PER_DEGREE;
        let de = (position[0] - nose[0]) * kx, dn = (position[1] - nose[1]) * ky;
        let dist = Math.hypot(de, dn) || 0.01;
        const ue = de / dist, un = dn / dist; // nose → car
        const carSpeed = live?.speed ?? 0;
        const carVe = Math.sin(facing) * carSpeed, carVn = Math.cos(facing) * carSpeed;
        const haulVe = Math.sin(heading) * this.host.vehicle.speed, haulVn = Math.cos(heading) * this.host.vehicle.speed;
        // +sep = car fleeing along the rope (against the winch)
        const sep = (carVe - haulVe) * ue + (carVn - haulVn) * un;
        heldSpeed = carSpeed;
        if (spider) {
          if (dt > 0) position = offsetPosition(position, carVe * dt, carVn * dt);
        } else if (sep > HAUL_WINCH_MS) {
          // car wins: keep its motion, rope stretches toward max reach
          if (dt > 0) {
            position = offsetPosition(position, carVe * dt, carVn * dt) as Position;
            de = (position[0] - nose[0]) * kx; dn = (position[1] - nose[1]) * ky;
            dist = Math.hypot(de, dn) || 0.01;
          }
          if (dist >= this.maxReach) {
            const scale = this.maxReach / dist;
            position = [nose[0] + (position[0] - nose[0]) * scale, nose[1] + (position[1] - nose[1]) * scale] as Position;
            dist = this.maxReach;
            if (haul.tautAt == null) haul.tautAt = now;
            else if (now - haul.tautAt >= HAUL_TAUT_MS) {
              this.host.say(t('haul.snap'), true);
              this.release({ position, heading: facing });
              return;
            }
          } else {
            haul.tautAt = undefined;
          }
        } else {
          // winch wins: reel the car in; clear stretch timer
          haul.tautAt = undefined;
          const drive = HAUL_WINCH_MS - Math.max(0, sep);
          // Take up the slack, then accelerate against the weight on the tyres.
          const mass = Math.max(0.7, Math.min(1.7, (haul.car.mass ?? 1400) / 1400));
          const tension = howler ? ease(Math.min(1, (now - haul.at) / (270 * mass))) : 1;
          haul.winchSpeed = drive * tension;
          const close = haul.winchSpeed * dt;
          const newDist = Math.max(0.5, dist - close);
          position = [nose[0] + ue * newDist / kx, nose[1] + un * newDist / ky] as Position;
          dist = newDist;
          heldSpeed = carSpeed * Math.exp(-dt * 2.2);
          const bearing = Math.atan2(-ue, -un);
          if (howler) {
            // Let the nearest axle follow the line. A sideways catch skids before it straightens.
            const across = Math.sin(facing - bearing) * carSpeed * dt * (1 - tension);
            position = offsetPosition(position, un * -across, ue * across);
            const alignment = Math.cos(bearing - facing);
            const aim = bearing + (alignment < 0 ? Math.PI : 0);
            facing = turn(facing, aim, 1 - Math.exp(-close * Math.abs(alignment) / Math.max(2, haul.car.length)));
            const kick = 0.035 * Math.sin(Math.PI * tension);
            pitch = kick * Math.cos(bearing - facing);
            roll = -kick * Math.sin(bearing - facing);
          }
          const loadAt = howler ? loadingDistance(this.host.car.length, heading, haul.car.length, facing, bearing) : HAUL_LOAD_M;
          if (dist <= loadAt) {
            haul.from = position;
            haul.fromHeading = facing;
            haul.fromUp = groundUp(position);
            haul.phase = 'pull';
            haul.at = now;
            heldSpeed = 0;
          }
        }
        up = groundUp(position) + 0.4 * (Math.abs(pitch) * haul.car.length + Math.abs(roll) * vehicleWidth(haul.car.length));
        haul.from = position;
        haul.fromHeading = facing;
        haul.fromUp = up;
        const taut = haul.tautAt != null;
        layer?.setCable({
          position,
          up: up + 0.8,
          wave: taut ? 0.2 : quiver(haul.at),
          slack: howler && !taut ? 0.12 * Math.exp(-(now - haul.at) / 80) : 0,
        });
        // absolute fail-safe if somehow beyond snap range
        if (dist > this.snapReach) {
          this.host.say(t('haul.snap'), true);
          this.release({ position, heading: facing });
          return;
        }
      }
    } else if (haul.phase === 'pull' && howler) {
      haul.load ??= bedPull(haul.from, haul.fromHeading, this.host.altitude + haul.fromUp, haul.car.length,
        haul.car.mass ?? 1400, here, heading, this.target(haul.id)?.speed ?? 0, haul.winchSpeed ?? 0);
      const load = haul.load((now - haul.at) / 1000, deck, this.host.altitude + deckUp,
        bedHeading, bedPitch, bedRoll);
      position = load.position;
      up = load.altitude - this.host.altitude;
      facing = load.heading;
      pitch = load.pitch;
      roll = load.roll;
      layer?.setCable(load.tension > 0 ? { position, up: up + 0.8, slack: 0.12 * (1 - load.tension) } : null);
      if (load.arrived) haul.phase = 'carry';
      this.place(haul, position, facing);
      layer?.setCarried({ id: haul.id, position, heading: facing, up, pitch, roll });
      return;
    } else if (haul.phase === 'pull') {
      // yanked: a quick high arc, landing square on the deck
      const t = ease(k(pullTime));
      position = mix(haul.from, deck, t);
      up = haul.fromUp + (deckUp - haul.fromUp) * t + Math.sin(Math.PI * t) * 2.4;
      facing = turn(haul.fromHeading, heading, t);
      layer?.setCable(t < 0.9 ? { position, up: up + 0.8 } : null);
      if (t >= 1) {
        haul.phase = spider ? 'drop' : 'carry';
        if (spider) haul.at = now;
      }
    } else if (haul.phase === 'carry') {
      position = deck; up = deckUp; facing = bedHeading;
    } else {
      // slides off backwards and drops onto the road behind us
      const t = k(HAUL_DROP_MS);
      const end = along(spider ? 18 + haul.car.length * 0.5 : -(this.host.car.length / 2 + haul.car.length / 2 + 0.6));
      const endUp = (this.host.map.groundAt(end) ?? this.host.altitude) - this.host.altitude;
      position = mix(deck, end, ease(t));
      up = deckUp + (endUp - deckUp) * t * t + (spider ? 3.1 * Math.sin(Math.PI * t) : 0);
      facing = bedHeading;
      if (t >= 1) { this.release({ position: end, heading: facing }, spider ? 11 : 0); return; }
    }
    this.place(haul, position, facing, heldSpeed);
    // The last frame of the pull and the first frame of the slide share the same contact plane.
    const onBed = haul.phase === 'carry' ? 1 : haul.phase === 'pull' ? k(pullTime) : haul.phase === 'drop' ? 1 - k(HAUL_DROP_MS) : 0;
    layer?.setCarried({ id: haul.id, position, heading: facing, up,
      pitch: pitch + bedPitch * onBed, roll: roll + bedRoll * onBed });
  }

  private updateProp(haul: Haul, now: number, nose: Position, heading: number) {
    const { prop } = haul;
    const layer = this.host.combatLayer;
    if (!prop) { this.release(null); return; }
    const alt = this.host.altitude;
    const mix = (a: Position, b: Position, t: number): Position => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const progress = (duration: number) => Math.min(1, (now - haul.at) / duration);
    const ease = (t: number) => t * t * (3 - 2 * t);
    if (haul.phase === 'fly' || haul.phase === 'hooked') {
      const t = haul.phase === 'fly' ? progress(this.flyTime(nose, haul.from)) : 1;
      const hook = (haul.hookAlt ?? alt) - alt;
      layer?.setCable({ position: mix(nose, haul.from, t), up: this.cableHeight + (hook - this.cableHeight) * t, wave: 1 - t });
      if (metersBetween(nose, haul.from) > this.snapReach) { this.release(null); return; }
      if (t === 1) haul.phase = 'hooked';
      return;
    }
    const along = (distance: number) => offsetPosition(nose, Math.sin(heading) * distance, Math.cos(heading) * distance);
    const grab = along(5.2);
    const throwing = haul.phase === 'drop';
    const t = progress(throwing ? HAUL_DROP_MS : Math.max(HAUL_PULL_MS, metersBetween(nose, haul.from) * 12));
    const end = along(21);
    const landed = throwing && t >= 1;
    const landing = (this.host.map.groundAt(end) ?? alt) + 0.28;
    const startAltitude = haul.propAltitude ?? alt;
    const position = throwing ? mix(grab, end, ease(t)) : mix(haul.from, grab, ease(t));
    const altitude = throwing ? alt + 3.6 + (landing - alt - 3.6) * t * t + Math.sin(t * Math.PI) * 4.5
      : startAltitude + (alt + 3.6 - startAltitude) * ease(t) + Math.sin(t * Math.PI) * 2;
    const tip = throwing ? 0.65 + 0.9 * ease(t) : ease(t) * 0.65;
    if (!this.host.map.world.moveWebProp(prop.key, position, altitude, heading, tip, landed)) { this.release(null); return; }
    haul.propPlace = { position, altitude, heading, tip };
    if (!throwing) layer?.setCable({ position, up: altitude - alt + 1.3, wave: 0 });
    if (landed) this.release(null);
    else if (!throwing && t >= 1) { haul.phase = 'drop'; haul.at = now; layer?.setCable(null); }
  }

  /** The catch's place in the world (so it bumps, is shot at and is seen by others where it is). */
  private place(haul: Haul, position: Position, heading: number, speed = 0) {
    if (haul.kind === 'wall') return;
    if (haul.kind === 'shared') { this.host.sharedTraffic.place(haul.id, position, heading, speed); return; }
    const bot = this.host.trafficBots.find(entry => entry.id === haul.id);
    if (!bot) return;
    bot.controller.position = [...position] as Position;
    bot.controller.heading = heading;
    bot.controller.speed = speed;
    bot.position = [...position] as Position;
    bot.heading = heading;
  }

  /** Let the catch go, standing at `at` (or where it is), finding its way again from there. */
  release(at: { position: Position; heading: number } | null, speed = 0) {
    const haul = this.haul;
    this.haul = null;
    this.host.combatLayer?.setCable(null);
    this.host.combatLayer?.setCarried(null);
    // off a wall: fall from where we hang; off a train: roll on
    if (this.hangAltitude != null) { this.hangAltitude = null; this.host.fall(); }
    if (haul?.prop && haul.propPlace) {
      const { position, altitude, heading } = haul.propPlace;
      this.host.map.world.moveWebProp(haul.prop.key, position, (this.host.map.groundAt(position) ?? altitude) + 0.28, heading, 1.55, true);
    }
    if (!haul || !haul.id) return;
    if (at) this.place(haul, at.position, at.heading, speed);
    if (haul.kind === 'shared') { this.host.sharedTraffic.hold(null); return; }
    const bot = this.host.trafficBots.find(entry => entry.id === haul.id);
    if (bot) { bot.route = []; bot.routeIndex = 1; bot.repathAt = 0; bot.lastRouteRevision = -1; }
  }

  /** Out of the Howler with a car on it: that car is gone with the truck. */
  lose() {
    const haul = this.haul;
    this.release(null);
    if (!haul?.id) return;
    if (haul.kind === 'shared') this.host.sharedTraffic.drop(haul.id);
    else if (haul.kind === 'bot') {
      this.host.trafficBots = this.host.trafficBots.filter(bot => bot.id !== haul.id);
      this.host.refreshTargets();
    }
  }
}
