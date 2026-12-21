import { cars as carsConfig, carPrice, vehicleConfig, vehicleName, type Car } from '@/config/vehicle.config';
import type { GameAudio } from '@/audio/GameAudio';
import type { VehicleSceneLayer } from '@/rendering/VehicleLayer';
import type { ThreeMap } from '@/world3d/map/ThreeMap';
import { formatNumber, t } from '@/i18n';
import { BuildingCollisions } from '../BuildingCollisions.ts';
import type { WaterCollisionController } from '../WaterCollisionController.ts';
import type { FuelTank } from '../Fuel.ts';
import type { SharedTraffic } from '../net/SharedTraffic.ts';
import type { EventResult } from '../offers.ts';
import type { CivicKind, Station } from '../poi.ts';
import { createTrafficBot, type TrafficBot, type TrafficRoadNetwork } from '../TrafficBots.ts';
import { offsetPosition, type Position, type VehicleController } from '../VehicleController.ts';
import type { VehiclePose } from '../VehiclePose.ts';
import { metersBetween } from '../meters.ts';
import { kmhToMs } from '../units.ts';
import type { ActivePickup } from '../Coins.ts';
import { POLICE_COPTER_ID } from '../mech/MechSpec.ts';
import { SAUCER_ID } from '../Saucer.ts';
import {
  ARREST_COSTS, ARREST_FINE, BANK_CRACK_MS, BLACK_MARKET_SHARE, carShootsGuns, POLICE_GIVE_UP_MS, POLICE_IDS, PURSUIT_ESCAPE_M,
} from '../tuning.ts';

// Crime: robbing a bank (shoot it open, grab the cash), hijacking a parked car, and the
// police chase that follows — get 2 km ahead of every car to keep the loot, or be arrested.

/** on the run: how often a patrol in the traffic may join the chase (ms) */
const POLICE_JOIN_MS = 20_000;
/** the odds of a patrol joining at each POLICE_JOIN_MS check */
const POLICE_JOIN_CHANCE = 0.25;
/** no patrol joins once the nearest police car is this far behind (m): we are getting away */
const POLICE_JOIN_NEAR_M = 350;
/** the patrol car's top speed (Fleetline, m/s): a stolen car slower than this draws one patrol car at a time */
const POLICE_CAR_SPEED = kmhToMs(150);
const POLICE_START_RADII = [150, 120, 180, 105, 195];
const POLICE_REINFORCE_RADII = [550, 480, 620, 450, 650];
const MAX_HIJACK_SPAWN_SCALE = 2;
const HIJACK_REACH = 8;
/** a hijack fails this often: the alarm trips, and you stay in your own car */
export const HIJACK_ALARM_CHANCE = 0.1;
/** …and this often the parked car wakes up and shoots */
export const HIJACK_HOSTILE_CHANCE = 0.1;
/** how long the tripped alarm keeps screaming (ms) */
export const HIJACK_ALARM_MS = 30_000;

/** What one roll of a hijack does: take the car, trip its alarm, or wake it. */
export function hijackOutcome(roll: number): 'alarm' | 'hostile' | 'take' {
  if (roll < HIJACK_ALARM_CHANCE) return 'alarm';
  if (roll < HIJACK_ALARM_CHANCE + HIJACK_HOSTILE_CHANCE) return 'hostile';
  return 'take';
}

/** the car we took in a hijack, and ours waiting for us (with its fuel) */
export type StolenCar = { carId: string; previousId: string; owned: boolean; fuel: number };

/**
 * A chase in progress (mode 'arena' for the guns and contacts): cash picked up so far,
 * patrols on the way, a touch or a wrecked car = arrest.
 */
export type HeistState = { cash: number; reinforce: number; sent: number; caught: boolean; joined?: number; joinAt?: number; stolen?: StolenCar; alarm?: boolean };

/**
 * The police drive their own cars honestly: that car's pickup and top speed, no rubber band
 * to ours; the boost like ours on the straights. They got the call and pull away from a standstill.
 */
export function policePace(bot: { car: Car }) {
  return { ...vehicleConfig, acceleration: bot.car.acceleration, maxSpeed: bot.car.maxSpeed };
}

/** What a chase needs from the game. */
export interface HeistHost {
  mode: 'roam' | 'arena' | 'race';
  readonly bountyFight: boolean;
  readonly driving: boolean;
  readonly paused: boolean;
  onMission(): boolean;
  readonly banks: Map<string, Station>;
  readonly vehicle: VehicleController;
  readonly renderVehicle: VehiclePose;
  altitude: number;
  bearing: number;
  accumulator: number;
  readonly car: Car;
  readonly fuel: FuelTank;
  readonly garage: Set<string>;
  setCar(car: Car): void;
  onCarBought(car: Car): void;
  /** a mission vehicle (or a stolen plane) joins the garage: its name, or undefined if it was there */
  unlockMissionVehicle(id: string): string | undefined;
  readonly collisions: BuildingCollisions;
  readonly water: WaterCollisionController;
  readonly map: ThreeMap;
  readonly mapLoaded: boolean;
  readonly combatLayer: VehicleSceneLayer | null;
  readonly sharedTraffic: SharedTraffic;
  readonly trafficNetwork: TrafficRoadNetwork;
  trafficBots: TrafficBot[];
  readonly pickups: Map<string, ActivePickup>;
  nextDropId(): number;
  refreshPickups(): void;
  /** mission bots came or went: their markers and the shooting layer's targets */
  botsChanged(): void;
  forgetContacts(): void;
  hideEventBeacons(): void;
  showEventBeacons(): void;
  clearEventBots(): void;
  playerHp: number;
  readonly playerMaxHp: number;
  playerMoney: number;
  onEventResult(result: EventResult | null): void;
  readonly audio: GameAudio;
  nearestCivic(): { station: Station; kind: CivicKind; distance: number } | null;
  nearbyRoadSpot(): Position | null;
  placeCarAt(position: Position): void;
  queueDrop(position: Position): void;
  say(text: string, toast?: boolean): void;
}

/** A bank job or a hijack, and the police after us. */
export class Heist {
  /** the chase on now, if any */
  heist: HeistState | null = null;
  /** a robbed bank stays shut until this time (ms) */
  readonly bankShut = new Map<string, number>();
  /** shots landing on a bank right now: which one and for how long */
  private bankShots: { id: string; ms: number; last: number } | null = null;
  /** when each police car fell that far behind (it gives up after POLICE_GIVE_UP_MS) */
  readonly policeFar = new Map<string, number>();
  /** the parked car we last told the player about (H to hijack) */
  private hijackHintFor: string | null = null;
  /** a tripped alarm still screaming on the car we failed to take, or shot */
  private carAlarm: { id: string; position: Position; until: number } | null = null;
  /** parked cars whose first shot has already been rolled */
  private shotAt = new Set<string>();
  /** parked cars whose first fast crash has already been rolled */
  private ramAt = new Set<string>();

  constructor(private host: HeistHost) {}

  /** A bullet hit a wall: on a bank's house, three seconds of fire crack it open. */
  bankShot(point: [number, number]) {
    if (this.host.mode !== 'roam' || this.host.bountyFight || !this.host.driving || this.host.onMission()) return;
    const now = performance.now();
    let bank: Station | null = null;
    for (const candidate of this.host.banks.values()) {
      if (metersBetween(point, candidate.place ?? candidate.position) > 22) continue;
      if (metersBetween(this.host.vehicle.position, candidate.place ?? candidate.position) > 36) continue;
      if ((this.bankShut.get(candidate.id) ?? 0) > now) { this.host.say(t('heist.shut')); return; }
      bank = candidate;
      break;
    }
    if (!bank) return;
    const shots = this.bankShots;
    if (!shots || shots.id !== bank.id || now - shots.last > 450) {
      this.bankShots = { id: bank.id, ms: 0, last: now };
      this.host.say(t('heist.cracking'), true);
      return;
    }
    shots.ms += now - shots.last;
    shots.last = now;
    if (shots.ms >= BANK_CRACK_MS) {
      this.bankShots = null;
      this.startHeist(bank);
    }
  }

  /** The bank gives: 3–5 bundles fly out of the door, and three police cars come from three sides. */
  private startHeist(bank: Station) {
    const now = performance.now();
    this.bankShut.set(bank.id, now + 15 * 60_000);
    const from = (bank.place ?? bank.position) as [number, number];
    const count = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const r = 1.5 + Math.random() * 3;
      let rest = offsetPosition(bank.position, Math.sin(angle) * r, Math.cos(angle) * r) as [number, number];
      if (this.host.collisions.sightBlocked(bank.position, rest)) rest = [...bank.position] as [number, number];
      this.host.pickups.set(`cash:${this.host.nextDropId()}`, { position: rest, color: '#3f8f4e', kind: 'cash', drop: { from: [...from] as [number, number], at: now } });
    }
    this.host.refreshPickups();
    this.startChase();
    this.host.say(t('heist.alarm'), true);
  }

  /** A car we got away with, waiting on our word: into the garage, or to the black market (and back into our own). */
  spoils: { carId: string; previousId: string; fuel: number; price: number } | null = null;

  get pendingHijack() { return this.heist?.stolen ?? this.spoils; }

  /** After escaping, offer to keep the stolen car or sell it. A duplicate can only be sold. */
  private offerSpoils(stolen: { carId: string; previousId: string; fuel: number }) {
    const car = carsConfig.find((entry) => entry.id === stolen.carId);
    if (!car) return;
    // the fence pays half its price and we split it with the crew
    const price = Math.round(carPrice(car) * BLACK_MARKET_SHARE);
    this.spoils = { ...stolen, price };
    const owned = this.host.garage.has(car.id);
    const name = vehicleName(car);
    this.host.onEventResult({ kind: 'hijack', won: true, name, spoils: { carId: car.id, price, owned },
      text: t(owned ? 'hijack.spoils.owned' : 'hijack.spoils', { car: name }) });
  }

  /** Keep the stolen car: into the garage, and we drive on in it. True when it is new there. */
  keepSpoils() {
    const spoils = this.spoils;
    if (!spoils) return false;
    this.spoils = null;
    const fresh = !this.host.garage.has(spoils.carId);
    this.host.unlockMissionVehicle(spoils.carId);
    this.host.garage.add(spoils.carId);
    this.host.onCarBought(this.host.car);
    return fresh;
  }

  /** Sell the stolen car on the black market: the money, and we are back in our own car. */
  sellSpoils() {
    const spoils = this.spoils;
    if (!spoils) return;
    this.spoils = null;
    this.host.playerMoney += spoils.price;
    this.restoreOwnCar(spoils);
  }

  /** Leaving the run forfeits an unclaimed vehicle, including one awaiting the trophy decision. */
  abandon() {
    const pending = this.pendingHijack;
    this.heist = null;
    this.spoils = null;
    this.carAlarm = null;
    if (pending) this.restoreOwnCar(pending);
  }

  private restoreOwnCar(stolen: Pick<StolenCar, 'previousId' | 'fuel'>) {
    const previous = carsConfig.find((car) => car.id === stolen.previousId);
    if (!previous) return;
    this.host.setCar(previous);
    this.host.onCarBought(previous);
    this.host.fuel.level = Math.min(this.host.fuel.spec.tank, stolen.fuel);
  }

  /** Three police cars come for us (a bank job or a hijack); `stolen`: the car we took. `alarm`: we never got in. */
  private startChase(stolen?: { carId: string; previousId: string; owned: boolean; fuel: number }, alarm = false) {
    this.host.trafficBots = [];
    this.heist = { cash: 0, reinforce: 0, sent: 0, caught: false, stolen, alarm };
    this.host.mode = 'arena';
    this.host.forgetContacts();
    this.host.hideEventBeacons();
    this.sendPolice(3);
  }

  /**
   * H beside a parked car (ours or somebody else's), a jet or a tank on a base: get in and drive off.
   * Taking a vehicle starts a police chase. Keep or sell it once we get away.
   * One try in ten the alarm trips and we stay in our own car; another, the car wakes up and shoots.
   * `roll` is 0…1 (tests pass a fixed one).
   */
  tryHijack(roll = Math.random()) {
    if (!this.host.driving || this.host.paused || this.host.mode !== 'roam' || this.host.bountyFight) return;
    if (this.host.onMission()) { this.host.say(t('mission.busy'), true); return; }
    const near = this.hijackTarget();
    if (!near) { this.host.say(t('hijack.none'), true); return; }
    if (Math.abs(this.host.vehicle.speed) > 2.5) { this.host.say(t('hijack.slow'), true); return; }
    if (this.spoils) return;
    // Reaching the helipad earns the take. The usual chase follows.
    const outcome = near.car.id === POLICE_COPTER_ID ? 'take' : hijackOutcome(roll);
    if (outcome === 'alarm') {
      this.carAlarm = { id: near.id, position: [...near.position] as Position, until: performance.now() + HIJACK_ALARM_MS };
      this.startChase(undefined, true);
      this.host.say(t('hijack.alarm'), true);
      return;
    }
    if (outcome === 'hostile') {
      if (!this.host.sharedTraffic.rouse(near.id, this.host.vehicle.position)) {
        this.host.say(t('hijack.none'), true);
        return;
      }
      const armed = carShootsGuns(near.car.id);
      this.host.say(t(armed ? 'hijack.hostile' : 'hijack.hostile.ram', { car: vehicleName(near.car) }), true);
      return;
    }
    this.host.sharedTraffic.takeParked(near.id);
    const previous = this.host.car;
    // our own tank waits with our car; the stolen one has whatever its owner left in it
    const ourFuel = this.host.fuel.level;
    const owned = this.host.garage.has(near.car.id);
    this.host.setCar(near.car);
    this.host.fuel.level = this.host.fuel.spec.tank * (0.25 + Math.random() * 0.6);
    // we sit in it where it stood; our own car waits in the garage
    this.host.vehicle.position = [...near.position] as [number, number];
    this.host.vehicle.heading = near.heading;
    if (near.altitude != null) this.host.altitude = near.altitude;
    this.host.vehicle.speed = 0;
    this.host.vehicle.throttle = 0;
    this.host.bearing = this.host.vehicle.heading * 180 / Math.PI;
    this.host.renderVehicle.reset(this.host.vehicle);
    this.host.accumulator = 0;
    const stolen = { carId: near.car.id, previousId: previous.id, owned, fuel: ourFuel };
    this.startChase(stolen);
    this.host.say(t('hijack.started', { car: vehicleName(near.car) }), true);
  }

  private hijackTarget() {
    // Measure from the driver's vehicle centre, so a long hull needs extra reach.
    const extra = Math.max(0, (this.host.car.length - 4.5) / 2);
    const at = this.host.vehicle.position;
    const near = this.host.sharedTraffic.parkedNear(at, HIJACK_REACH + extra);
    if (near?.car.id === POLICE_COPTER_ID && near.altitude != null
      && this.host.map.world.raycastBuildings(at, this.host.altitude + 1, near.position, near.altitude + 1, this.host.map.exaggeration)) return null;
    return near;
  }

  /** A word when we stop beside a parked car. */
  hijackHint() {
    // (the saucer lifts cars with its beam: no word about H for it)
    if (!this.host.driving || this.host.car.id === SAUCER_ID || this.host.mode !== 'roam' || this.host.onMission() || Math.abs(this.host.vehicle.speed) > 2.5) return;
    const near = this.hijackTarget();
    if (!near || near.id === this.hijackHintFor) return;
    this.hijackHintFor = near.id;
    this.host.say(t('hijack.hint', { car: vehicleName(near.car) }), true);
  }

  /**
   * Find clear ground around the requested radius, roughly toward `angle`.
   */
  private policeSpawn(me: [number, number], angle: number, taken: [number, number][], radii: readonly number[]): [number, number] | null {
    for (const r of radii) {
      for (const turn of [0, 0.35, -0.35, 0.7, -0.7, 1.05, -1.05]) {
        const a = angle + turn;
        const spot = offsetPosition(me, Math.sin(a) * r, Math.cos(a) * r) as [number, number];
        // The local collision set can be centred behind us. Check farther spawns against nearby buildings.
        let walls = this.host.collisions;
        if (r > 200) {
          walls = new BuildingCollisions();
          walls.update(spot, this.host.map.world.buildingsNear(spot, 30, this.host.map.exaggeration));
        }
        if (walls.blocked(spot, spot, a + Math.PI) || this.host.water.covers(spot, true)) continue;
        if (taken.some((other) => metersBetween(other, spot) < 12)) continue;
        taken.push(spot);
        return spot;
      }
    }
    return null;
  }

  /** Slow stolen cars get a longer initial head start against each patrol model. */
  private sendPolice(count: number, far = false) {
    const heist = this.heist;
    if (!heist) return;
    const me = this.host.vehicle.position as [number, number];
    const used = new Set<string>();
    const base = Math.random() * Math.PI * 2;
    const police = carsConfig.filter((car) => POLICE_IDS.has(car.id));
    const spots: [number, number][] = [];
    for (let k = 0; k < count && heist.sent < 14; k++) {
      const angle = base + (k / count) * Math.PI * 2;
      const car = police[(heist.sent + k) % police.length] ?? carsConfig[0];
      const spawnScale = (heist.stolen || heist.alarm) && !far
        ? Math.max(1, Math.min(MAX_HIJACK_SPAWN_SCALE, car.maxSpeed / this.host.car.maxSpeed))
        : 1;
      const radii = far ? POLICE_REINFORCE_RADII : POLICE_START_RADII.map(r => r * spawnScale);
      const spot = this.policeSpawn(me, angle, spots, radii);
      const radius = radii[0];
      const around = spot ?? offsetPosition(me, Math.sin(angle) * radius, Math.cos(angle) * radius) as [number, number];
      const bot = createTrafficBot(`police-${heist.sent}`, t('heist.police'), car, this.host.trafficNetwork, around, angle + Math.PI, used, 'hunt', (heist.sent + 1) * 7919, { min: 0, max: 70 });
      if (spot) {
        // stand exactly there, facing us; the first path is found from here
        const heading = Math.atan2(
          (me[0] - spot[0]) * Math.cos(spot[1] * Math.PI / 180),
          me[1] - spot[1],
        );
        bot.controller.position = [...spot];
        bot.controller.heading = heading;
        bot.controller.speed = 0;
        bot.position = [...spot];
        bot.heading = heading;
        bot.route = [];
        bot.routeIndex = 1;
        bot.repathAt = 0;
      }
      heist.sent++;
      this.host.trafficBots.push(bot);
    }
    this.host.botsChanged();
  }

  /** A collision with police or a wreck ends the chase in arrest. Lose every patrol to escape. */
  update() {
    const heist = this.heist!;
    if (heist.reinforce > 0) {
      // reinforcements drive in from farther, not out of thin air beside us
      this.sendPolice(heist.reinforce, true);
      heist.reinforce = 0;
    }
    // on the run, a patrol out in the traffic may spot us and join in: every 20 s one
    // chance in four (a slow stolen car is a long chase), 1–3 cars at a time, up to 6 after us at once (14 in a chase at most, see sendPolice)
    const nowJoin = performance.now();
    heist.joinAt ??= nowJoin + POLICE_JOIN_MS;
    if (nowJoin >= heist.joinAt) {
      heist.joinAt = nowJoin + POLICE_JOIN_MS;
      const hunters = this.host.trafficBots.filter((bot) => bot.car.id !== POLICE_COPTER_ID && bot.id.startsWith('police') && this.host.combatLayer?.isTargetAlive(bot.id) !== false);
      const after = hunters.length;
      // pulling away from them (the nearest well behind): nobody new takes it up
      const nearest = Math.min(...hunters.map((bot) => metersBetween(this.host.vehicle.position, bot.position)));
      if (after > 0 && after < 6 && nearest < POLICE_JOIN_NEAR_M && Math.random() < POLICE_JOIN_CHANCE) {
        heist.joined = (heist.joined ?? 0) + 1;
        // a patrol is one to three cars at a time; one in a car slower than theirs
        const slow = this.host.car.maxSpeed < POLICE_CAR_SPEED;
        const patrol = slow ? 1 : 1 + Math.floor(Math.random() * 3);
        this.sendPolice(Math.min(patrol, 6 - after), true);
        this.host.say(t('heist.joined'), true);
      }
    }
    if (this.host.playerHp > 0 && this.host.playerHp <= this.host.playerMaxHp * 0.35) this.host.combatLayer?.burnPlayer();
    if (heist.caught || this.host.playerHp <= 0) {
      this.arrest();
      return;
    }
    // police left far behind give up
    const me = this.host.vehicle.position;
    const chasing = this.host.trafficBots.filter((bot) => this.host.combatLayer?.isTargetAlive(bot.id) !== false);
    const now = performance.now();
    for (const bot of chasing) {
      if (metersBetween(bot.position, me) > PURSUIT_ESCAPE_M) { if (!this.policeFar.has(bot.id)) this.policeFar.set(bot.id, now); }
      else this.policeFar.delete(bot.id);
    }
    const behind = chasing.filter((bot) => now - (this.policeFar.get(bot.id) ?? now) > POLICE_GIVE_UP_MS);
    if (behind.length) {
      const gone = new Set(behind.map((bot) => bot.id));
      this.host.trafficBots = this.host.trafficBots.filter((bot) => !gone.has(bot.id));
      this.host.botsChanged();
      if (this.host.trafficBots.some((bot) => this.host.combatLayer?.isTargetAlive(bot.id))) this.host.say(t('heist.lost'), true);
    }
    if (!this.host.trafficBots.some((bot) => this.host.combatLayer?.isTargetAlive(bot.id) !== false)) this.endHeist();
  }

  /**
   * The first shot into a parked car. One time in ten its alarm screams for half a minute
   * (the patrol is already on its way). One time in ten the car starts up and shoots.
   * `survives`: the shot did not destroy it, so it can still fight.
   */
  shotParked(id: string, survives: boolean, roll = Math.random()) {
    if (this.shotAt.has(id)) return;
    const parked = this.host.sharedTraffic.parkedCar(id);
    if (!parked) return;
    this.shotAt.add(id);
    const outcome = hijackOutcome(roll);
    if (outcome === 'alarm') this.blare(parked);
    else if (outcome === 'hostile' && survives) this.wake(parked);
  }

  /** A crash at speed into a parked car: one time in ten it attacks. */
  ramParked(id: string, roll = Math.random()) {
    if (this.ramAt.has(id)) return;
    const parked = this.host.sharedTraffic.parkedCar(id);
    if (!parked) return;
    this.ramAt.add(id);
    if (roll >= HIJACK_HOSTILE_CHANCE) return;
    if (this.host.combatLayer?.isTargetAlive(id) === false) return;
    this.wake(parked);
  }

  private blare(parked: { id: string; position: Position }) {
    this.carAlarm = { id: parked.id, position: [...parked.position] as Position, until: performance.now() + HIJACK_ALARM_MS };
    this.host.say(t('parked.alarm'), true);
  }

  private wake(parked: { id: string; car: Car }) {
    if (!this.host.sharedTraffic.rouse(parked.id, this.host.vehicle.position)) return;
    const armed = carShootsGuns(parked.car.id);
    this.host.say(t(armed ? 'hijack.hostile' : 'hijack.hostile.ram', { car: vehicleName(parked.car) }), true);
  }

  /** The tripped alarm, still within its half minute: where it screams from. */
  alarmSource(now: number) {
    const alarm = this.carAlarm;
    if (!alarm || now >= alarm.until) return null;
    return { id: `alarm:${alarm.id}`, position: alarm.position, velocity: [0, 0] as [number, number], kind: 'alarm' as const };
  }

  /** Flash the car whose alarm is still going. The sound keeps the clock. */
  tickAlarm(now: number) {
    const alarm = this.carAlarm;
    if (!alarm) return;
    if (now >= alarm.until) { this.carAlarm = null; return; }
    if ((now / 280 | 0) % 2 === 0) this.host.combatLayer?.flashTarget(alarm.id, 150);
  }

  /** Got away: keep the cash. An alarm chase has no loot — we never left our own car. */
  private endHeist() {
    const cash = this.heist?.cash ?? 0;
    const stolen = this.heist?.stolen;
    const alarm = this.heist?.alarm;
    this.heist = null;
    this.host.mode = 'roam';
    this.host.clearEventBots();
    this.host.showEventBeacons();
    // got away in a stolen car: keep it or sell it
    if (stolen) this.offerSpoils(stolen);
    else if (alarm) this.host.say(t('hijack.alarm.escaped'), true);
    else this.host.onEventResult({ kind: 'heist', won: true, cash });
  }

  /** Arrested: car blows up; wake at the nearest police / prison / court / hospital with a fat bill. */
  private arrest() {
    const heist = this.heist!;
    const stolen = heist.cash;
    if (heist.stolen) this.restoreOwnCar(heist.stolen);
    this.heist = null;
    this.host.mode = 'roam';
    this.host.clearEventBots();
    this.host.showEventBeacons();
    // the cash still lying about goes back to the bank
    for (const [id, pickup] of this.host.pickups) if (pickup.kind === 'cash') this.host.pickups.delete(id);
    this.host.refreshPickups();
    this.host.combatLayer?.explodePlayer();
    this.host.audio.explosion(null);
    const drop = this.host.nearestCivic();
    const kind = drop?.kind ?? null;
    const fine = (kind ? ARREST_COSTS[kind] : ARREST_FINE) + stolen;
    this.host.playerMoney = Math.max(0, this.host.playerMoney - fine);
    this.host.playerHp = this.host.playerMaxHp;
    this.host.vehicle.speed = 0;
    this.host.vehicle.throttle = 0;
    const arrestSpot = drop ? drop.station.position : this.host.nearbyRoadSpot();
    if (arrestSpot && this.host.mapLoaded) this.host.queueDrop(arrestSpot);
    else {
      this.host.combatLayer?.restorePlayer();
      this.host.renderVehicle.reset(this.host.vehicle);
      this.host.accumulator = 0;
    }
    const messages = {
      police: 'heist.arrested.police',
      prison: 'heist.arrested.prison',
      court: 'heist.arrested.court',
      hospital: 'heist.arrested.hospital',
    } as const;
    const message = t(kind ? messages[kind] : 'heist.arrested', { fine: formatNumber(fine) });
    this.host.onEventResult({ kind: 'arrest', won: false, cash: fine, name: message });
  }
}
