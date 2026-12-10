import type { Position } from './VehicleController.ts';
import { carPrice, isWheeledCar, vehicleName, type Car } from '@/config/vehicle.config';
import { metersBetween, offsetMeters } from './meters.ts';
import { BLACK_MARKET_SHARE } from './tuning.ts';
import { formatNumber, t } from '@/i18n';
import type { HaulHost } from './Hauler.ts';

// The saucer's beam (LMB held): it takes the car under the saucer up into it. A car that
// reaches the hull is gone and pays like a stolen one; let go before that and it drops.
// Only cars: beasts, mechs, tanks and the other heavy things are too much for it.

/** how far from straight under the saucer the beam catches a car (m, along the ground) */
export const TRACTOR_REACH_M = 16;
/** how fast a caught car rises (m/s) */
export const TRACTOR_LIFT_MPS = 11;
/** a dropped car falls this hard (m/s²) */
const TRACTOR_FALL = 14;
/** the car's top this close under the hull (m): taken in */
const TRACTOR_TAKEN_M = 1.5;
/** "too heavy" said at most this often (ms) */
const TOO_HEAVY_EVERY_MS = 4000;

export interface TractorHost extends HaulHost {
  playerMoney: number;
}

type Caught = {
  id: string; kind: 'bot' | 'shared'; car: Car;
  position: Position; heading: number;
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
  /** a car it threw has come down: there, at that height */
  crashed?: (id: string, at: Position, altitude: number) => void;
};

export class TractorBeam {
  private caught: Caught | null = null;
  private heavySaidAt = -Infinity;

  constructor(private host: TractorHost, private owner?: TractorOwner) {}

  /** the saucer: ours, or the owner's */
  private get saucer() { return this.owner?.source() ?? { position: this.host.vehicle.position, altitude: this.host.altitude }; }

  /** the car in the beam, if any */
  get holding() { return this.caught?.id ?? null; }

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
    if (!caught || caught.falling != null) return false;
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
    const caught = this.caught;
    if (!caught) {
      if (beaming) this.catchBelow(now);
      return;
    }
    const { position: saucer, altitude: hull } = this.saucer;
    if (beaming && caught.falling == null) {
      // up the beam, drawn in under the saucer's middle and turning slowly as it goes
      caught.altitude += TRACTOR_LIFT_MPS * dt;
      const pull = Math.min(1, dt * 1.6);
      const d = metersBetween(caught.position, saucer);
      if (d > 0.05) {
        const toE = (saucer[0] - caught.position[0]), toN = (saucer[1] - caught.position[1]);
        caught.position = [caught.position[0] + toE * pull, caught.position[1] + toN * pull];
      }
      caught.heading += 0.7 * dt;
      if (caught.altitude + 1.6 >= hull - TRACTOR_TAKEN_M) { this.takeIn(caught); return; }
    } else {
      // let go (or out of the saucer): it drops where it is
      caught.falling = (caught.falling ?? 0) + TRACTOR_FALL * dt;
      caught.altitude -= caught.falling * dt;
      if (caught.thrown) {
        caught.position = offsetMeters(caught.position, caught.thrown.e * dt, caught.thrown.n * dt);
        caught.heading += 2.4 * dt;
      }
      const ground = this.host.map.groundAt(caught.position, caught.altitude) ?? caught.ground;
      caught.ground = ground;
      if (caught.altitude <= ground) { this.land(caught); return; }
    }
    this.place(caught);
    this.host.combatLayer?.setCarried({ id: caught.id, position: caught.position, heading: caught.heading, up: caught.altitude - this.host.altitude, pitch: 0 });
  }

  /** Out of the saucer with a car in the beam: it falls to the ground at once. */
  drop() {
    const caught = this.caught;
    if (!caught) return;
    caught.altitude = this.host.map.groundAt(caught.position, caught.altitude) ?? caught.ground;
    this.land(caught);
  }

  private candidates() {
    const layer = this.host.combatLayer;
    return [
      ...this.host.trafficBots
        .filter(bot => !layer || layer.isTargetAlive(bot.id))
        .map(bot => ({ id: bot.id, kind: 'bot' as const, car: bot.car, position: bot.position as Position, heading: bot.heading })),
      ...this.host.sharedTraffic.holdable().map(c => ({ id: c.id, kind: 'shared' as const, car: c.car, position: c.position, heading: c.heading })),
    ];
  }

  private catchBelow(now: number) {
    const { position: here, altitude: hull } = this.saucer;
    let best: ReturnType<TractorBeam['candidates']>[number] | null = null;
    let bestDistance = this.owner?.reach ?? TRACTOR_REACH_M;
    let heavy = false;
    for (const candidate of this.candidates()) {
      const d = metersBetween(candidate.position, here);
      if (d > bestDistance) continue;
      if (!isWheeledCar(candidate.car.id)) { heavy = true; continue; }
      best = candidate;
      bestDistance = d;
    }
    if (!best) {
      if (heavy && !this.owner && now - this.heavySaidAt > TOO_HEAVY_EVERY_MS) {
        this.heavySaidAt = now;
        this.host.say(t('ufo.tooHeavy'), true);
      }
      return;
    }
    const ground = this.host.map.groundAt(best.position, null) ?? hull - 20;
    // under a roof the saucer floats over: the beam does not reach it
    if (ground >= hull - 2) return;
    this.caught = { id: best.id, kind: best.kind, car: best.car, position: [...best.position] as Position, heading: best.heading, altitude: ground, ground, falling: null };
    if (best.kind === 'shared') this.host.sharedTraffic.hold(best.id);
  }

  /** The catch's place in the world (so it is shot at and seen where it is). */
  private place(caught: Caught) {
    if (caught.kind === 'shared') { this.host.sharedTraffic.place(caught.id, caught.position, caught.heading, 0); return; }
    const bot = this.host.trafficBots.find(entry => entry.id === caught.id);
    if (!bot) return;
    bot.controller.position = [...caught.position] as Position;
    bot.controller.heading = caught.heading;
    bot.controller.speed = 0;
    bot.position = [...caught.position] as Position;
    bot.heading = caught.heading;
  }

  /** Into the saucer: gone from the street, and the fence pays for it as for a stolen car. */
  private takeIn(caught: Caught) {
    this.caught = null;
    this.host.combatLayer?.setCarried(null);
    if (caught.kind === 'shared') this.host.sharedTraffic.drop(caught.id);
    else {
      this.host.trafficBots = this.host.trafficBots.filter(bot => bot.id !== caught.id);
      this.host.refreshTargets();
    }
    if (this.owner) { this.owner.taken(caught.car); return; }
    const cash = Math.round(carPrice(caught.car) * BLACK_MARKET_SHARE);
    this.host.playerMoney += cash;
    this.host.say(t('ufo.abducted', { car: vehicleName(caught.car), cash: formatNumber(cash) }), true);
  }

  /** Down on the ground: it finds its way again from there. */
  private land(caught: Caught) {
    this.caught = null;
    this.place(caught);
    this.host.combatLayer?.setCarried(null);
    if (caught.thrown) this.owner?.crashed?.(caught.id, caught.position, caught.altitude);
    if (caught.kind === 'shared') { this.host.sharedTraffic.hold(null); return; }
    const bot = this.host.trafficBots.find(entry => entry.id === caught.id);
    if (bot) { bot.route = []; bot.routeIndex = 1; bot.repathAt = 0; bot.lastRouteRevision = -1; }
  }
}
