import type { Position } from './VehicleController.ts';
import { carPrice, isWheeledCar, vehicleName, type Car } from '@/config/vehicle.config';
import { metersBetween, offsetMeters } from './meters.ts';
import { DINO_ID, DRAGON_BREAK_AT, DRAGON_ID, DRAGON_SCALE, hullHeight } from './mech/MechSpec.ts';
import { SAUCER_MASS, SAUCER_RADIUS } from './Saucer.ts';
import { isCityRaider } from './traffic/CityPatrol.ts';
import { BLACK_MARKET_SHARE } from './tuning.ts';
import { formatNumber, t } from '@/i18n';
import type { HaulHost } from './Hauler.ts';

/** how far from straight under the saucer the beam catches a car (m, along the ground) */
export const TRACTOR_REACH_M = 16;
/** how fast a caught car rises (m/s) */
export const TRACTOR_LIFT_MPS = 11;
/** a dropped car falls this hard (m/s²) */
const TRACTOR_FALL = 14;
/** the car's top this close under the hull (m): taken in */
const TRACTOR_TAKEN_M = 1.5;
const SCRAP_PER_TONNE = 100;

export type DragonRetort = { kind: 'bite' | 'fire'; age: number; position: Position; altitude: number };

/** Once either limit is exceeded the load slips, even with the saucer right over it. */
export function tractorLift(car: Car) {
  const load = Math.max(car.mass / SAUCER_MASS, car.length / (SAUCER_RADIUS * 2), car.id === DINO_ID ? 1 : 0);
  return {
    speed: TRACTOR_LIFT_MPS / Math.sqrt(Math.max(1, load)),
    limit: load >= 1 ? 18 / load : Infinity,
    gravity: TRACTOR_FALL * Math.max(1, load),
  };
}

export interface TractorHost extends HaulHost {
  playerMoney: number;
}

type Candidate = {
  id: string; kind: 'bot' | 'shared' | 'unit' | 'player'; car: Car;
  position: Position; heading: number; altitude?: number;
};

type Caught = Candidate & {
  retort?: DragonRetort['kind'];
  lift: ReturnType<typeof tractorLift>;
  start: number;
  age: number;
  /** its absolute height now, and where its ground is */
  altitude: number; ground: number;
  /** let go: falling at this speed (m/s, down) */
  falling: number | null;
  /** thrown, not dropped: how it flies along the ground as it falls (m/s, east and north) */
  thrown?: { e: number; n: number };
};

/**
 * Whose beam it is, when not ours: where the saucer is, how far out from under it the beam
 * catches, and what becomes of a car taken in (the invaders' saucer steals, it does not pay us).
 */
export type TractorOwner = {
  source: () => { position: Position; altitude: number };
  reach: number;
  taken: (car: Car) => void;
  /** The pilot fighting the invasion can be lifted and shaken loose. */
  pilot?: () => Omit<Candidate, 'kind'> | null;
  /** a car it threw has come down: there, at that height */
  crashed?: (id: string, at: Position, altitude: number) => void;
};

export class TractorBeam {
  private caught: Caught | null = null;
  private slipped: string | null = null;
  private broken = false;
  get interrupted() { return this.broken; }

  constructor(private host: TractorHost, private owner?: TractorOwner) {}

  /** the saucer: ours, or the owner's */
  private get saucer() { return this.owner?.source() ?? { position: this.host.vehicle.position, altitude: this.host.altitude }; }

  /** the car in the beam, if any */
  get holding() { return this.caught?.id ?? null; }
  get pilotAltitude() { return this.caught?.kind === 'player' ? this.caught.altitude : null; }

  /** how far up the beam the car is, 0 (the street) … 1 (the hull); null with none going up */
  get lifted() {
    const caught = this.caught;
    if (!caught || caught.falling != null) return null;
    const rise = this.saucer.altitude - caught.ground;
    return rise > 1 ? Math.max(0, Math.min(1, (caught.altitude - caught.ground) / rise)) : 1;
  }

  /**
   * The car in the beam is thrown at a place on the ground (it lands about there, however fast that
   * takes it, up to `fastest` m/s along the ground). False with no car going up.
   */
  throwAt(target: Position, targetAltitude: number, fastest = 90) {
    const caught = this.caught;
    if (!caught || caught.falling != null || caught.kind === 'player' || !isWheeledCar(caught.car.id)) return false;
    const time = Math.sqrt(2 * Math.max(4, caught.altitude - targetAltitude) / TRACTOR_FALL);
    const dLat = (target[1] - caught.position[1]) * 111_320;
    const dLng = (target[0] - caught.position[0]) * 111_320 * Math.cos(caught.position[1] * Math.PI / 180);
    const speed = Math.hypot(dLng, dLat) / time, slow = speed > fastest ? fastest / speed : 1;
    caught.falling = 0;
    caught.thrown = { e: dLng / time * slow, n: dLat / time * slow };
    return true;
  }

  /** how long a car let go now would fall to that height (s) */
  fallTime(toAltitude: number) {
    return this.caught ? Math.sqrt(2 * Math.max(4, this.caught.altitude - toAltitude) / TRACTOR_FALL) : 0;
  }

  /** Every frame. `beaming`: LMB held over the ground in the saucer. */
  update(now: number, dt: number, beaming: boolean) {
    if (!beaming) { this.slipped = null; this.broken = false; }
    if (this.broken) beaming = false;
    if (!this.caught && beaming) this.catchBelow(now);
    const caught = this.caught;
    if (!caught) return;
    const layer = this.host.combatLayer;
    if (caught.kind !== 'player' && layer && !layer.isTargetAlive(caught.id)) {
      this.clear(caught);
      return;
    }
    const { position: saucer, altitude: hull } = this.saucer;
    const { speed, limit, gravity } = caught.lift;
    const beast = isCityRaider(caught.car.id);
    // Patrolling and mission units stay over their own footing, including roofs.
    const fixed = caught.kind === 'player' || caught.kind === 'unit' || Number.isFinite(limit);
    caught.age += dt;
    if (beaming && caught.falling == null) {
      // Big loads slip before the intake. Lowering the hull cannot bypass the limit.
      const top = hull - TRACTOR_TAKEN_M - (isWheeledCar(caught.car.id) ? 1.6 : hullHeight(caught.car.id));
      const peak = Number.isFinite(limit)
        ? caught.start + Math.min(limit, Math.max(1, (hull - caught.start) * 0.45))
        : Math.max(caught.start + 1, top);
      caught.altitude = Math.min(peak, caught.altitude + speed * dt);
      const pull = Math.min(1, dt * 1.6);
      const d = metersBetween(caught.position, saucer);
      if (d > 0.05 && !fixed) {
        const toE = (saucer[0] - caught.position[0]), toN = (saucer[1] - caught.position[1]);
        caught.position = [caught.position[0] + toE * pull, caught.position[1] + toN * pull];
      }
      if (!beast && caught.kind !== 'player') caught.heading += 0.7 * dt;
      const slippedAway = fixed && d > SAUCER_RADIUS;
      const counter = caught.retort && caught.age >= DRAGON_BREAK_AT;
      if (counter || slippedAway || !caught.retort && caught.altitude >= peak) {
        if (!slippedAway && !Number.isFinite(limit) && caught.kind !== 'player') { this.takeIn(caught); return; }
        caught.falling = 0;
        this.slipped = caught.id;
        if (counter) {
          this.broken = true;
          if (!this.owner) layer?.setFiring(false);
        } else if (!this.owner) this.host.say(t('ufo.tooHeavy'), true);
      }
    } else {
      // let go (or out of the saucer): it drops where it is
      caught.falling = (caught.falling ?? 0) + gravity * dt;
      caught.altitude -= caught.falling * dt;
      if (caught.thrown) {
        caught.position = offsetMeters(caught.position, caught.thrown.e * dt, caught.thrown.n * dt);
        caught.heading += 2.4 * dt;
      }
      const ground = fixed ? caught.start : this.host.map.groundAt(caught.position, caught.altitude) ?? caught.ground;
      caught.ground = ground;
      if (caught.altitude <= ground) { caught.altitude = ground; this.land(caught); return; }
    }
    if (caught.kind === 'player') return;
    this.place(caught);
    const swing = beast ? Math.max(0, Math.min(1, (caught.altitude - caught.start) / 3)) : 0;
    layer?.setCarried({ id: caught.id, position: caught.position, up: caught.altitude - this.host.altitude,
      heading: caught.heading + swing * 0.18 * Math.sin(caught.age * 3.8),
      roll: swing * 0.055 * Math.sin(caught.age * 5), pitch: swing * 0.035 * Math.sin(caught.age * 6),
      struggle: swing * (caught.falling == null ? 1 : Math.max(0, 1 - caught.falling / 9)),
      retort: caught.retort && { kind: caught.retort, age: caught.age, position: saucer, altitude: hull } });
  }

  /** Out of the saucer with a car in the beam: it falls to the ground at once. */
  drop() {
    this.broken = false;
    this.slipped = null;
    const caught = this.caught;
    if (!caught) return;
    caught.altitude = this.host.map.groundAt(caught.position, caught.altitude) ?? caught.ground;
    this.land(caught);
  }

  private candidates(reach: number): Candidate[] {
    const layer = this.host.combatLayer;
    const pilot = this.owner?.pilot?.();
    return [
      ...(pilot ? [{ ...pilot, kind: 'player' as const }] : []),
      ...this.host.trafficBots
        .filter(bot => !layer || layer.isTargetAlive(bot.id))
        .map(bot => ({ id: bot.id, kind: 'bot' as const, car: bot.car, position: bot.position as Position, heading: bot.heading, altitude: bot.roadAltitude })),
      ...this.host.sharedTraffic.holdable().map(c => ({ id: c.id, kind: 'shared' as const, car: c.car, position: c.position, heading: c.heading })),
      ...(layer?.tractorTargets?.(this.saucer.position, reach) ?? []).map(unit => ({ ...unit, kind: 'unit' as const })),
    ];
  }

  /** The invader steers towards the same targets its beam can actually catch. */
  nearest(reach: number, now: number) {
    const { position: here, altitude: hull } = this.saucer;
    let best: Candidate | null = null;
    let bestDistance = Infinity;
    for (const candidate of this.candidates(reach)) {
      if (candidate.id === this.slipped || (candidate.altitude ?? -Infinity) >= hull - 2) continue;
      const d = metersBetween(candidate.position, here);
      if (d > reach) continue;
      const score = this.host.combatLayer?.isShocked?.(candidate.id, now) ? d * 0.2 : d;
      if (score >= bestDistance) continue;
      const at = candidate.altitude ?? this.host.map.groundAt(candidate.position, null) ?? hull - 20;
      if (at >= hull - 2 || d <= (this.owner?.reach ?? TRACTOR_REACH_M)
        && this.host.map.raycastBuildings?.(candidate.position, at + 1, here, hull, false)) continue;
      best = candidate;
      bestDistance = score;
    }
    return best;
  }

  private catchBelow(now: number) {
    const best = this.nearest(this.owner?.reach ?? TRACTOR_REACH_M, now);
    if (!best) return;
    const hull = this.saucer.altitude;
    const ground = this.host.map.groundAt(best.position, null) ?? hull - 20;
    const start = best.altitude ?? ground;
    const retort = best.car.id === DRAGON_ID ? (hull - start <= 14 * DRAGON_SCALE ? 'bite' : 'fire') : undefined;
    this.caught = { ...best, position: [...best.position], altitude: start, start, ground, falling: null, age: 0, lift: tractorLift(best.car), retort };
    if (best.kind === 'shared') this.host.sharedTraffic.hold(best.id);
  }

  /** The catch's place in the world (so it is shot at and seen where it is). */
  private place(caught: Caught) {
    if (caught.kind === 'unit' || caught.kind === 'player') return;
    if (caught.kind === 'shared') { this.host.sharedTraffic.place(caught.id, caught.position, caught.heading, 0); return; }
    const bot = this.host.trafficBots.find(entry => entry.id === caught.id);
    if (!bot) return;
    bot.controller.position = [...caught.position] as Position;
    bot.controller.heading = caught.heading;
    bot.controller.speed = 0;
    bot.position = [...caught.position] as Position;
    bot.heading = caught.heading;
  }

  private clear(caught: Caught) {
    this.caught = null;
    if (caught.kind !== 'player') this.host.combatLayer?.setCarried(null);
    if (caught.kind === 'shared') this.host.sharedTraffic.hold(null);
  }

  private takeIn(caught: Caught) {
    this.clear(caught);
    if (caught.kind === 'shared') this.host.sharedTraffic.drop(caught.id);
    else if (caught.kind === 'unit') this.host.combatLayer?.abductTarget(caught.id);
    else {
      this.host.trafficBots = this.host.trafficBots.filter(bot => bot.id !== caught.id);
      this.host.refreshTargets();
    }
    if (this.owner) { this.owner.taken(caught.car); return; }
    const scrap = !isWheeledCar(caught.car.id);
    const cash = Math.round(scrap ? caught.car.mass / 1000 * SCRAP_PER_TONNE : carPrice(caught.car) * BLACK_MARKET_SHARE);
    this.host.playerMoney += cash;
    this.host.say(t(scrap ? 'ufo.scrapped' : 'ufo.abducted', { car: vehicleName(caught.car), cash: formatNumber(cash) }), true);
  }

  /** Down on the ground: it finds its way again from there. */
  private land(caught: Caught) {
    this.clear(caught);
    this.place(caught);
    if (caught.thrown) this.owner?.crashed?.(caught.id, caught.position, caught.altitude);
    if (caught.kind !== 'bot') return;
    const bot = this.host.trafficBots.find(entry => entry.id === caught.id);
    if (bot) { bot.route = []; bot.routeIndex = 1; bot.repathAt = 0; bot.lastRouteRevision = -1; }
  }
}
