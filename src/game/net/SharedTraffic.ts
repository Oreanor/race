import type { PoliceStand } from '../world/policeStand.ts';
import { cars as carsConfig, isWheeledCar, vehicleConfig, SERVICE_IDS, type Car } from '@/config/vehicle.config';
import { activeHorn, type HornCall } from '../../audio/trafficHorn.ts';
import { FIGHTER_ID } from '../Fighter.ts';
import { LIZARD_ID, SPIDER_ID } from '../Spider.ts';
import { SAUCER_ID } from '../Saucer.ts';
import { DINO_GROWTH, DINO_ID, DRAGON_ID, HUNTER_ID, POLICE_COPTER_ID, MECH_ID, TANK_ID, BATTLE_TANK_ID, WORM_ID } from '../mech/MechSpec.ts';
import { HIT_DAMAGE, NET_HZ, TRAFFIC_MAX, TRAFFIC_PEER_RANGE, type TrafficCar } from '@/net/protocol';
import type { TargetVehicle, VehicleSceneLayer } from '@/rendering/VehicleLayer';
import { advanceTrafficBot, backOff, createTrafficBot, followRoad, hornSignal, type TrafficBot, type TrafficGround, type TrafficRoadNetwork } from '../TrafficBots.ts';
import { METERS_PER_DEGREE, metersBetween, offsetPosition, VehicleController, type Position } from '../VehicleController.ts';
import { CityPatrol, cityDamage, isCityRaider, type CityPose, type CityThreat, type CityWorld, type WebSource } from '../traffic/CityPatrol.ts';
import { carShootsGuns, emergencySirenKind, hasEmergencySiren, isPatrolCar, PURSUIT_ESCAPE_M } from '../tuning.ts';
import { commonCar } from '../trafficRules.ts';
import { Hunters } from '../ai/Hunters.ts';
import { roadUser, type RoadUser } from '../ai/TrafficYield.ts';

export const CITY_RAIDER_REWARD = 1000;
/** the cars city traffic is made of */
export const roadTraffic = carsConfig.filter(c => isWheeledCar(c.id));

// Light traffic everybody around sees and can shoot at. Among players near each
// other, the one who joined first drives it: a couple of cars going about their
// business a few hundred meters around, sent to the others like players are.
// Their bullets reach the driver, who keeps the cars' health; a car blown up is
// replaced after a while. Playing alone, you drive your own.

/** cars driven at a time (only the nearest go out to the others: TRAFFIC_MAX a message) */
const COUNT = 30;
/** players closer than this share one driver */
const LEAD_RANGE = 1500;
/** new cars appear this far away (m), out of the way */
// the way on is planned by the traffic's own share of a frame: at once it held one for 10-35 ms
const SPAWN = { min: 160, max: 520, routeLater: true };
/** cars farther than this (m) are moved every third frame */
const FAR_STEP = 350;
/** a car this far behind is dropped for a new one nearby (m) */
const DROP = 1100;
/** a wreck stays this long before a new car comes (ms) */
const RESPAWN_MS = 10_000;
/** a lone lizard or spider in the traffic, now and then (ms between one gone and the next) */
const RAIDER_GAP = { min: 90_000, max: 200_000 };
const raiderCars = carsConfig.filter(c => c.id === LIZARD_ID || c.id === SPIDER_ID);
/** others' traffic not heard of for this long is gone (ms) */
const STALE_MS = 2500;
/** traffic takes it easy */
const TOP_SPEED = 14;
/** parked cars: kept this close (m); new ones only farther than PARK_NEAR so none appears in view */
const PARK_KEEP = 900;
const PARK_NEAR = 250;
const PARK_MAX = 24;
const PARK_A_FRAME = 2;
/** a parked car this far behind us (m) gives its place to one ahead */
const PARK_BEHIND = 150;
/** new parked cars no farther than this (m) */
const PARK_FAR = 700;
/** about one kerb spot in three has a car */
const PARK_SHARE = 0.35;
/** planes at an airfield: put there this far out (m), kept to twice that; they stand whichever way we go */
const PLANE_FAR = 2500;
/** other people's mission cars never stand parked (police and service cars do: they are stolen there) */
const NOT_PARKED = new Set(['14', MECH_ID, HUNTER_ID, POLICE_COPTER_ID, FIGHTER_ID, SPIDER_ID, SAUCER_ID, TANK_ID, BATTLE_TANK_ID, DINO_ID, DRAGON_ID, LIZARD_ID, WORM_ID]);

/** Stable 0..1 from a spot id. */
const spotHash = (text: string) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10000) / 10000;
};

export type TrafficHost = {
  network: TrafficRoadNetwork;
  /** `length`: of our vehicle (m), so traffic stops short of all of it (a plane's nose and wings), not only its middle */
  vehicle: { position: Position; heading: number; speed?: number; length?: number };
  driving(): boolean;
  layer(): VehicleSceneLayer | null;
  /** our id on the server; null offline */
  myId(): string | null;
  others(): readonly { id: string; position: Position; altitude?: number; heading?: number; speed?: number }[];
  missionCars?(): readonly TrafficBot[];
  send(cars: TrafficCar[]): void;
  hit(id: string, damage: number, lightning?: boolean): void;
  city?: CityWorld;
  raidReward?(): void;
  raidHit?(damage: number, web?: WebSource, source?: Position): void;
  altitude?(): number;
  /** Our emergency and chase vehicles, with ids still local to this client. */
  extras(): TrafficCar[];
  /** somebody's bullet hit one of those */
  hitExtra(id: string, damage: number, lightning?: boolean): void;
  /** a driven car was attacked — leave the route and chase the player */
  provoke(id: string): void;
  /** a car could stand at `at` facing `heading` (no wall, no water) */
  canPark(at: Position, heading: number): boolean;
  /** a move from → to against the houses: where the car ends up, and whether a wall stopped or turned it */
  roadAt?: TrafficGround;
  hitWalls(from: Position, to: Position, heading: number, altitude?: number): { position: Position; stopped: boolean; slid: boolean };
  sightBlocked(from: Position, to: Position): boolean;
  /** parking lots nearby (POIs) */
  lots(): Position[];
  policeStands?(): PoliceStand[];
  /** what stands on the military bases about us (jets, tanks) */
  militaryStands(): { id: string; position: Position; heading: number; carId: string }[];
  /** a plane or a tank could stand at `at` (no hangar there): asks the houses round the spot itself, it may be far off */
  canStandPlane(at: Position, heading: number): boolean;
  /** tell the player who parked `id` that we took it */
  take(id: string): void;
};

/** A car we parked: it stands still until hit or hijacked. */
type HijackTarget = { id: string; car: Car; position: Position; heading: number; altitude?: number };
type Parked = { id: string; spot: string; car: Car; controller: VehicleController; plane?: boolean; padAltitude?: number };

type DriveConfig = Parameters<typeof advanceTrafficBot>[3];
type Driven = { bot: TrafficBot; farPhase?: number; farDt?: number; deadAt: number; patrol?: CityPatrol; killer?: string; calmConfig?: DriveConfig; huntConfig?: DriveConfig };
type Seen = { from: string; car: Car; position: Position; heading: number; goal: Position; goalHeading: number; speed: number; hp: number; at: number; parked: boolean; city?: CityPose;
  shield?: boolean;
  horn?: HornCall;
  roadAltitude?: number; team?: TrafficCar['team']; fighter?: TrafficCar['fighter']; ufo?: TrafficCar['ufo']; shot?: TrafficCar['shot']; hasThreatenedPlayer?: boolean };

/** a driver of traffic not heard from for this long (ms: a tab in the background) leaves it to us */
const SILENT_LEAD_MS = 1500;
/** others' cars are carried on along their heading at most this long past the last word (s) */
const COAST_S = 0.6;

const playerNumber = (id: string) => Number(id.replace(/\D/g, '')) || 0;
/** how much farther than a car's the middle of a long one is from its end (m) */
const longer = (car: Car) => Math.max(0, car.length / 2 - 2.5);
const carOf = (id: string) => carsConfig.find((c) => c.id === id) ?? carsConfig[0];

export class SharedTraffic {
  private driven: Driven[] = [];
  private obstacles: RoadUser[] = [];
  private seen = new Map<string, Seen>();
  private serial = 0;
  private claimedRaids = new Set<string>();
  private spawnAt = 0;
  /** when the next lone raider may come (the first some time after the start) */
  private raiderAt = performance.now() + 45_000 + Math.random() * 60_000;
  private sentAt = 0;
  private sentCars = false;
  private parked: Parked[] = [];
  /** spots chosen whose cars are still to come, a couple a frame: a street's worth at once held it for 0.1-0.15 s */
  private toPark: Parked[] = [];
  /** spots that had a car which got hijacked or wrecked (they stay empty while we are around) */
  private spent = new Map<string, Position>();
  private parkAt = 0;
  private parkedOnce = false;
  /** where and when the kerb was last walked */
  private parkedFrom: Position | null = null;
  private parkedWhen = 0;
  /** frames counted for the far cars, which move every third frame */
  private frame = 0;
  /** the cars that have turned on the player: what each knows of them and makes of the chase */
  private hunters = new Hunters(carShootsGuns);
  /** the last noise the robots about town were told of (ms): a burst is one noise */
  private noiseAt = 0;
  private nextFarPhase = 0;
  /** others' parked cars we took: hidden until their owner stops sending them */
  private taken = new Set<string>();
  /** the car of ours the hauler holds: nothing drives it, it stands where it is put */
  private held: string | null = null;
  /** when each other player last sent traffic, and when we first met them (performance.now) */
  private heardAt = new Map<string, number>();
  private metAt = new Map<string, number>();

  constructor(private host: TrafficHost) {}

  /**
   * No player who joined before us is near, or the one who is sends no traffic (their tab
   * in the background draws nothing and sends nothing): we drive the traffic here. Their
   * cars stood still, or jumped a few times a second, while ours had nobody to drive them.
   */
  leading() {
    const me = this.host.myId();
    if (!me) return true;
    const mine = playerNumber(me);
    const here = this.host.vehicle.position;
    const now = performance.now();
    return !this.host.others().some((p) => {
      if (playerNumber(p.id) >= mine || metersBetween(p.position, here) >= LEAD_RANGE) return false;
      if (!this.metAt.has(p.id)) this.metAt.set(p.id, now);
      // a player just met has as long to start sending as a driver has to keep it up
      return now - (this.heardAt.get(p.id) ?? this.metAt.get(p.id)!) < SILENT_LEAD_MS;
    });
  }

  responseSirens(now: number) {
    const sources: { id: string; position: Position; velocity: Position; kind: ReturnType<typeof emergencySirenKind> }[] = [];
    for (const { bot, deadAt } of this.driven) {
      if (deadAt || bot.mood !== 'hunt' || !isPatrolCar(bot.car.id) || this.host.layer()?.isTargetAlive(bot.id) === false) continue;
      sources.push({ id: bot.id, position: bot.position, kind: 'police',
        velocity: [Math.sin(bot.heading) * bot.controller.speed, Math.cos(bot.heading) * bot.controller.speed] });
    }
    for (const [id, car] of this.seen) {
      if (car.hp <= 0 || now - car.at > STALE_MS || !hasEmergencySiren(id)) continue;
      sources.push({ id, position: car.position,
        velocity: [Math.sin(car.heading) * car.speed, Math.cos(car.heading) * car.speed],
        kind: emergencySirenKind(car.car.id) });
    }
    return sources;
  }

  remoteHorns(now: number) {
    const sources = [];
    for (const [id, car] of this.seen) {
      if (!car.horn || car.hp <= 0 || car.parked || now - car.at > STALE_MS) continue;
      const horn = activeHorn(car.horn, now);
      if (horn) sources.push({ id, position: car.position, ...horn,
        velocity: [Math.sin(car.heading) * car.speed, Math.cos(car.heading) * car.speed] as Position });
    }
    return sources;
  }

  /** The cars we drive (for bumping into them). */
  bots(): TrafficBot[] {
    const layer = this.host.layer();
    return this.driven.filter((d) => !d.deadAt && layer?.isTargetAlive(d.bot.id) !== false).map((d) => d.bot);
  }

  hudThreatIds(now: number) {
    const ids = new Set<string>();
    for (const { bot, deadAt, patrol } of this.driven) {
      if (!deadAt && (bot.mood === 'hunt' || patrol?.hasThreatenedPlayer)) ids.add(bot.id);
    }
    for (const [id, car] of this.seen) {
      if (car.hp <= 0 || now - car.at > STALE_MS || !car.hasThreatenedPlayer) continue;
      if (metersBetween(car.position, this.host.vehicle.position) <= PURSUIT_ESCAPE_M) ids.add(id);
      else car.hasThreatenedPlayer = false;
    }
    return ids;
  }

  /** Driven traffic only (for bumper contacts — parked are handled separately). */
  drivenBodies() {
    return this.bots().filter(bot => !isCityRaider(bot.car.id))
      .map(bot => ({ id: bot.id, controller: bot.controller, car: bot.car, ram: bot.ram, bot }));
  }

  /** Parked props that still stand (player/movers bump them; they do not bump each other). */
  parkedBodies(): { id: string; controller: VehicleController; car: Car }[] {
    const layer = this.host.layer();
    // A helicopter on its pad is a fixed obstacle at the pad height. The
    // scene handles it in obstaclesNear, never as movable traffic on the road below.
    return this.parked
      .filter((p) => p.padAltitude == null && layer?.isTargetAlive(p.id) !== false)
      .map((p) => ({ id: p.id, controller: p.controller, car: p.car }));
  }

  /** Everything of ours that bumps: the traffic we drive and the cars we parked. */
  bodies(): { id: string; controller: VehicleController; car: Car }[] {
    return [...this.drivenBodies(), ...this.parkedBodies()];
  }

  /** The nearest parked car (ours or somebody else's) still standing within `reach` m (of its body: a plane is long). */
  parkedNear(at: Position, reach: number): HijackTarget | null {
    const layer = this.host.layer();
    let best: HijackTarget | null = null;
    let bestD = reach;
    const consider = (id: string, car: Car, pose: { position: Position; heading: number }, altitude?: number) => {
      const d = metersBetween(at, pose.position) - (car.id === POLICE_COPTER_ID ? 0 : longer(car));
      if (d >= bestD || layer?.isTargetAlive(id) === false) return;
      if (car.id === POLICE_COPTER_ID && (altitude == null || Math.abs((this.host.altitude?.() ?? 0) - altitude) > 2)) return;
      bestD = d;
      best = { id, car, position: [...pose.position], heading: pose.heading, altitude };
    };
    for (const p of this.parked) consider(p.id, p.car, p.controller, p.padAltitude);
    for (const [id, s] of this.seen) {
      if (s.parked && !this.taken.has(id)) consider(id, s.car, s, s.roadAltitude);
    }
    return best;
  }

  /** The victim of a player's shot can belong to the local driver or a peer. */
  trafficCar(id: string) {
    return this.seen.get(id)?.car ?? this.driven.find(d => d.bot.id === id)?.bot.car
      ?? this.parked.find(p => p.id === id)?.car;
  }

  /** A parked car still standing, ours or somebody else's. */
  parkedCar(id: string): { id: string; car: Car; position: Position } | null {
    const layer = this.host.layer();
    const own = this.parked.find((p) => p.id === id);
    if (own && layer?.isTargetAlive(own.id) !== false) {
      return { id, car: own.car, position: [...own.controller.position] as Position };
    }
    const remote = this.seen.get(id);
    if (remote?.parked && !this.taken.has(id) && layer?.isTargetAlive(id) !== false) {
      return { id, car: remote.car, position: [...remote.position] as Position };
    }
    return null;
  }

  /**
   * A hijack woke the parked car: it leaves its spot and comes after the player, guns if it has them.
   * Ours keeps its id. Somebody else's is taken, and a local copy hunts in its place.
   */
  rouse(id: string, toward: Position) {
    const own = this.parked.find((p) => p.id === id);
    const remote = own ? undefined : this.seen.get(id);
    if (!own && (!remote?.parked || this.taken.has(id))) return false;
    const car = own ? own.car : remote!.car;
    if (car.id === POLICE_COPTER_ID) return false; // no road driver on the helipad
    const spot = [...(own ? own.controller.position : remote!.position)] as Position;
    const heading = Math.atan2(
      (toward[0] - spot[0]) * Math.cos(spot[1] * Math.PI / 180),
      toward[1] - spot[1],
    );
    if (own) {
      this.spent.set(own.spot, spot);
      this.parked = this.parked.filter((p) => p !== own);
    } else {
      this.seen.delete(id);
      this.taken.add(id);
      this.host.take(id);
    }
    const me = this.host.myId() ?? 'me';
    const bot = createTrafficBot(
      own ? id : `${me}:wake${this.serial++}`,
      car.name, car, this.host.network, spot, heading, new Set(), 'hunt',
      Math.floor(Math.random() * 1e6), { min: 0, max: 40 },
    );
    bot.controller.position = [...spot];
    bot.controller.heading = heading;
    bot.controller.speed = 0;
    bot.position = [...spot];
    bot.heading = heading;
    bot.route = [];
    bot.routeIndex = 1;
    bot.repathAt = 0;
    bot.goal = [...toward] as Position;
    bot.huntId = 'player';
    bot.huntRange = metersBetween(spot, toward);
    bot.mood = 'hunt';
    this.driven.push({ bot, deadAt: 0 });
    return true;
  }

  /** We hijack parked car `id`: ours goes at once; somebody else's, we tell them and hide it. */
  takeParked(id: string) {
    const own = this.parked.find((p) => p.id === id);
    if (own) {
      this.spent.set(own.spot, [...own.controller.position] as Position);
      this.parked = this.parked.filter((p) => p !== own);
      return;
    }
    if (this.seen.delete(id)) {
      this.taken.add(id);
      this.host.take(id);
    }
  }

  /** Our cars the hauler can pick up: the traffic we drive and the cars we parked, still in one piece. */
  holdable(): { id: string; car: Car; position: Position; heading: number; speed: number }[] {
    const layer = this.host.layer();
    return [
      ...this.bots().filter(bot => !this.driven.some(entry => entry.bot === bot && entry.patrol)).map((bot) => ({ id: bot.id, car: bot.car, position: bot.position, heading: bot.heading, speed: bot.controller.speed })),
      ...this.parked.filter((p) => p.padAltitude == null && layer?.isTargetAlive(p.id) !== false).map((p) => ({ id: p.id, car: p.car, position: p.controller.position, heading: p.controller.heading, speed: 0 })),
    ];
  }

  /** The hauler holds car `id` (null: lets go). */
  hold(id: string | null) { this.held = id; }

  /** Put a car of ours here (the hauler carries it); a driven one finds its way again from there. */
  place(id: string, position: Position, heading: number, speed = 0) {
    const bot = this.driven.find((d) => d.bot.id === id)?.bot;
    if (bot) {
      bot.controller.position = [...position] as Position;
      bot.controller.heading = heading;
      bot.controller.speed = speed;
      bot.position = [...position] as Position;
      bot.roadAltitude = undefined;
      bot.spawnLevel = undefined;
      bot.heading = heading;
      bot.route = [];
      bot.routeIndex = 1;
      bot.repathAt = 0;
      bot.lastRouteRevision = -1;
      return;
    }
    const parked = this.parked.find((p) => p.id === id);
    if (parked) {
      parked.controller.position = [...position] as Position;
      parked.controller.heading = heading;
    }
  }

  /** Car `id` is gone for good (the hauler drove off in another car with it). */
  drop(id: string) {
    this.driven = this.driven.filter((d) => d.bot.id !== id);
    const parked = this.parked.find((p) => p.id === id);
    if (parked) {
      this.spent.set(parked.spot, [...parked.controller.position] as Position);
      this.parked = this.parked.filter((p) => p !== parked);
    }
    if (this.held === id) this.held = null;
  }

  /** Somebody hijacked a car we parked. */
  takenByOther(id: string) {
    const own = this.parked.find((p) => p.id === id);
    if (!own) return;
    this.spent.set(own.spot, [...own.controller.position] as Position);
    this.parked = this.parked.filter((p) => p !== own);
  }

  /** Do not keep another driver's targets or authority when going solo. */
  goOffline() {
    this.seen.clear();
    this.parkedOnce = false;
  }

  /** Once a frame: drive or follow, and the cars to show as targets. */
  /** The kerbs round us have their first cars (another player's cars come over the net). */
  get settled() { return !this.leading() || this.parkedOnce && !this.toPark.length; }

  update(dt: number, now: number): TargetVehicle[] {
    if (!this.host.driving()) { this.driven = []; this.parked = []; this.toPark = []; this.parkedOnce = false; this.seen.clear(); return []; }
    if (this.leading()) {
      const first = !this.driven.length && !this.parkedOnce;
      this.drive(dt, now);
      // the first cars on the road and the first at the kerbs not in one frame
      if (first && this.driven.length) this.parkAt = now + 100;
      this.park(now);
      this.parked.push(...this.toPark.splice(0, PARK_A_FRAME));
    } else {
      this.driven = [];
      this.parked = [];
      this.toPark = [];
      this.parkedOnce = false;
    }
    this.broadcast(now);
    return [...this.drivenTargets(), ...this.follow(dt, now)];
  }

  /**
   * Cars standing at the kerb (about one spot in three, every ~160 m) and in parking lots,
   * from spots everybody computes the same. Only farther than PARK_NEAR once we are going,
   * so none pops up in view; dropped beyond PARK_KEEP.
   */
  private park(now: number) {
    if (now < this.parkAt) return;
    this.parkAt = now + 1000;
    const here = this.host.vehicle.position;
    // the kerb is walked again only after 40 m on (or 3 s): standing still it changes nothing
    if (this.parkedFrom && metersBetween(this.parkedFrom, here) < 40 && now - this.parkedWhen < 3000) return;
    this.parked.push(...this.toPark.splice(0));
    this.parkedFrom = [...here] as Position;
    this.parkedWhen = now;
    const me = this.host.myId() ?? 'me';
    const layer = this.host.layer();
    const heading = this.host.vehicle.heading;
    const cos = Math.cos(here[1] * Math.PI / 180);
    /** metres ahead of us along our heading (negative: behind) */
    const sinH = Math.sin(heading), cosH = Math.cos(heading);
    const ahead = (p: Position) => (p[0] - here[0]) * METERS_PER_DEGREE * cos * sinH + (p[1] - here[1]) * METERS_PER_DEGREE * cosH;
    const pads = this.host.policeStands?.() ?? [];
    const nearPad = (at: Position) => pads.some(p => metersBetween(p.position, at) < 9);
    this.parked = this.parked.filter((p) => {
      if (layer && !layer.isTargetAlive(p.id) && layer.targetHp(p.id) === 0) this.spent.set(p.spot, [...p.controller.position] as Position);
      const d = metersBetween(p.controller.position, here);
      if (p.padAltitude != null) {
        // Relief may have changed since we placed it.
        p.padAltitude = pads.find(pad => pad.id === p.spot)?.altitude ?? p.padAltitude;
        return d < PARK_KEEP * 2;
      }
      if (p.plane) return d < PLANE_FAR * 2;
      if (nearPad(p.controller.position)) return false;
      // Distant spots are chosen before their local collision geometry is available.
      if (d <= PARK_NEAR && !this.host.canPark(p.controller.position, p.controller.heading)) return false;
      // left well behind (out of the chase camera's view): its place goes to a kerb ahead
      return d < PARK_KEEP && !(d > PARK_BEHIND && ahead(p.controller.position) < -PARK_BEHIND * 0.7);
    });
    for (const [spot, at] of this.spent) if (metersBetween(at, here) > PARK_KEEP * 2) this.spent.delete(spot);
    const used = new Set(this.parked.map((p) => p.spot));
    for (const stand of pads) {
      if (used.has(stand.id) || this.spent.has(stand.id)) continue;
      used.add(stand.id);
      this.parked.push({ id: `${me}:k${this.serial++}`, spot: stand.id, car: carOf(POLICE_COPTER_ID),
        controller: new VehicleController(stand.position, stand.heading * 180 / Math.PI), padAltitude: stand.altitude });
    }
    const near = this.parkedOnce ? PARK_NEAR : 30;
    const add = (spot: string, position: Position, heading: number) => {
      if (this.parked.length + this.toPark.length >= PARK_MAX || used.has(spot) || this.spent.has(spot)) return;
      const d = metersBetween(position, here);
      if (d < near || d > PARK_FAR) return;
      if (!this.host.canPark(position, heading) || nearPad(position)) return;
      // about one kerb in three holds a service car: the only way to get one is to steal it
      const pick = spotHash(spot + ':car'), service = pick < 1 / 3;
      const choices = carsConfig.filter((car) => !NOT_PARKED.has(car.id) && SERVICE_IDS.has(car.id) === service);
      const car = service ? choices[Math.floor(pick * 3 * choices.length)] ?? carsConfig[0] : commonCar(choices, (pick - 1 / 3) * 1.5);
      used.add(spot);
      this.toPark.push({ id: `${me}:k${this.serial++}`, spot, car, controller: new VehicleController(position, heading * 180 / Math.PI) });
    };
    // jets and tanks on the military bases: always there, in groups
    const standing: Position[] = this.parked.filter((p) => p.plane).map((p) => p.controller.position);
    for (const stand of this.host.militaryStands()) {
      const car = carsConfig.find((c) => c.id === stand.carId);
      if (!car || used.has(stand.id) || this.spent.has(stand.id) || metersBetween(stand.position, here) > PLANE_FAR) continue;
      // a base's middle may be under a hangar: a few steps out until it fits, clear of the others
      const reach = stand.carId === FIGHTER_ID ? [-6.5, 0, 6.5] : [-3.5, 0, 3.5];
      const room = stand.carId === FIGHTER_ID ? 14 : 8;
      let position: Position | null = null;
      for (const r of [0, 25, 50, 80]) {
        for (const a of r ? [0, 1, 2, 3, 4, 5, 6, 7] : [0]) {
          const at: Position = r ? [stand.position[0] + Math.sin(a * Math.PI / 4) * r / (METERS_PER_DEGREE * cos), stand.position[1] + Math.cos(a * Math.PI / 4) * r / METERS_PER_DEGREE] : stand.position;
          if (standing.some((p) => metersBetween(p, at) < room)) continue;
          if (reach.every((m) => this.host.canStandPlane([at[0] + Math.sin(stand.heading) * m / (METERS_PER_DEGREE * cos), at[1] + Math.cos(stand.heading) * m / METERS_PER_DEGREE], stand.heading))) { position = at; break; }
        }
        if (position) break;
      }
      if (!position) continue;
      used.add(stand.id);
      standing.push(position);
      this.parked.push({ id: `${me}:k${this.serial++}`, spot: stand.id, car, controller: new VehicleController(position, stand.heading * 180 / Math.PI), plane: true });
    }
    // the nearest spots ahead of us first: the cars stand where we are going
    this.parkedOnce = true;
    if (this.parked.length >= PARK_MAX) return;
    const spots = [];
    for (const spot of this.host.network.kerbSpots(here, PARK_FAR)) {
      if (used.has(spot.id) || this.spent.has(spot.id) || spotHash(spot.id) >= PARK_SHARE) continue;
      const front = ahead(spot.position);
      spots.push({ spot, score: metersBetween(spot.position, here) - Math.max(0, front) * 0.7 + Math.max(0, -front) });
    }
    spots.sort((a, b) => a.score - b.score);
    for (const { spot } of spots) {
      if (this.parked.length + this.toPark.length >= PARK_MAX) break;
      // a narrow street: the kerb is nearer the middle (else the spot lands in a house)
      let position = spot.position;
      for (const pull of [1, 3.4 / 4.4, 2.8 / 4.4]) {
        position = [spot.on[0] + (spot.position[0] - spot.on[0]) * pull, spot.on[1] + (spot.position[1] - spot.on[1]) * pull];
        if (this.host.canPark(position, spot.heading)) break;
      }
      add(spot.id, position, spot.heading);
    }
    // parking lots: two or three in a row
    if (this.parked.length + this.toPark.length >= PARK_MAX) return;
    this.host.lots().forEach((lot, n) => {
      const count = 2 + Math.floor(spotHash(`${lot[0].toFixed(5)}:${lot[1].toFixed(5)}`) * 2);
      for (let k = 0; k < count; k++) {
        const at: Position = [lot[0] + (k - (count - 1) / 2) * 2.8 / (METERS_PER_DEGREE * Math.cos(lot[1] * Math.PI / 180)), lot[1]];
        add(`lot${n}:${lot[0].toFixed(4)}:${lot[1].toFixed(4)}:${k}`, at, 0);
      }
    });
  }

  /** Send our emergency vehicles even when someone else drives the ordinary traffic. */
  private broadcast(now: number) {
    const me = this.host.myId();
    if (!me || now - this.sentAt < 1000 / NET_HZ) return;
    this.sentAt = now;
    // Avoid even sorting and serialising the fleet when nobody can see it. Withdraw the
    // previous list once so the relay stops accepting actions against cars left behind.
    if (!this.host.others().some(p => metersBetween(p.position, this.host.vehicle.position) <= TRAFFIC_PEER_RANGE)) {
      if (this.sentCars) this.host.send([]);
      this.sentCars = false;
      return;
    }
    const layer = this.host.layer();
    const r = (v: number, k = 1000) => Math.round(v * k) / k;
    const at = (p: Position): [number, number] => [r(p[0], 1e7), r(p[1], 1e7)];
    // Emergency vehicles take priority under the server's traffic cap.
    const cars: TrafficCar[] = [
      ...this.host.extras().map((c) => ({ ...c, id: `${me}:${c.id}`, p: at(c.p), h: r(c.h), s: r(c.s, 100),
        shield: c.car === MECH_ID && layer?.targetShield(c.id) || undefined })),
      // the nearest first: past TRAFFIC_MAX the server keeps none
      ...[...this.driven].sort((a, b) => metersBetween(a.bot.position, this.host.vehicle.position) - metersBetween(b.bot.position, this.host.vehicle.position)).map(({ bot, patrol, killer }) => ({
        id: bot.id, car: bot.car.id, p: at(bot.position), h: r(bot.heading), s: r(bot.controller.speed, 100),
        y: bot.roadAltitude == null ? undefined : r(bot.roadAltitude, 100),
        horn: hornSignal(bot, now),
        hp: Math.round(layer?.targetHp(bot.id) ?? bot.car.maxHp),
        city: patrol?.pose,
        by: killer,
      })),
      ...this.parked.map((p) => ({
        id: p.id, car: p.car.id, p: at(p.controller.position), h: r(p.controller.heading), s: 0, y: p.padAltitude,
        hp: Math.round(layer?.targetHp(p.id) ?? p.car.maxHp), pk: 1 as const,
      })),
    ];
    // the server drops the connection on an oversized message
    if (cars.length || this.sentCars) this.host.send(cars.slice(0, TRAFFIC_MAX));
    this.sentCars = cars.length > 0;
  }

  /** Another player's traffic, as they last sent it. */
  receive(from: string, cars: TrafficCar[]) {
    const now = performance.now();
    // Emergency vehicles alone do not make a client the driver of ordinary traffic.
    if (cars.some((c) => /:[tk]\d+$/.test(c.id))) this.heardAt.set(from, now);
    const ids = new Set(cars.map((c) => c.id));
    for (const [id, s] of this.seen) if (s.from === from && !ids.has(id)) this.seen.delete(id);
    for (const c of cars) {
      const known = this.seen.get(c.id);
      if (this.taken.has(c.id)) continue; // we drove off in it; the owner hasn't heard yet
      if (c.hp === 0 && c.city && c.by && c.by === this.host.myId() && isCityRaider(c.car) && !this.claimedRaids.has(c.id)) {
        this.claimedRaids.add(c.id);
        if (this.claimedRaids.size > 1024) this.claimedRaids.delete(this.claimedRaids.values().next().value!);
        this.host.raidReward?.();
      }
      const city = c.city;
      const shot = city?.shot;
      const targetsPlayer = c.hp > 0 && shot?.victim && shot.victim === this.host.myId() && shot.seq !== known?.city?.shot?.seq;
      if (known && city && targetsPlayer && metersBetween(shot.point, this.host.vehicle.position) < 12) {
        if (shot.kind === 'web') {
          if (Math.abs(shot.altitude - (this.host.altitude?.() ?? shot.altitude)) < 12) {
            this.host.raidHit?.(0, { id: c.id, position: c.p, altitude: city.altitude });
          }
        } else this.host.raidHit?.(cityDamage(c.car, shot.kind), undefined, c.p);
      }
      // The same call spans several packets. Keep its original local start time.
      const horn = c.horn && (!known?.horn || now - known.horn.at >= 5000)
        ? { kind: c.horn, at: now } : known?.horn;
      if (known) {
        known.horn = horn;
        if (targetsPlayer) known.hasThreatenedPlayer = true;
        known.goal = c.p; known.goalHeading = c.h; known.speed = c.s; known.hp = c.hp; known.at = now; known.parked = c.pk === 1; known.city = c.city;
        known.roadAltitude = c.y;
        known.shield = c.shield;
        known.team = c.team; known.fighter = c.fighter; known.ufo = c.ufo; known.shot = c.shot;
        continue;
      }
      this.seen.set(c.id, { from, car: carOf(c.car), position: c.p, heading: c.h, goal: c.p, goalHeading: c.h, speed: c.s, hp: c.hp, at: now, parked: c.pk === 1, city: c.city,
        roadAltitude: c.y, horn, team: c.team, shield: c.shield, fighter: c.fighter, ufo: c.ufo, shot: c.shot, hasThreatenedPlayer: Boolean(targetsPlayer) });
    }
  }

  /** Somebody's bullet hit one of the cars we drive, parked, or the police after us. */
  hitByOther(id: string, shooter?: string, damage = HIT_DAMAGE, lightning?: boolean) {
    const driven = this.driven.find(d => d.bot.id === id);
    if (driven) {
      const layer = this.host.layer();
      const raid = Boolean(driven.patrol) && isCityRaider(driven.bot.car.id);
      if (layer?.damageTarget(id, damage, !raid)) {
        if (lightning) layer.shock(id);
        if (raid && layer.targetHp(id) === 0) driven.killer = shooter;
      }
      if (shooter) driven.patrol?.attackedBy(shooter, performance.now(), damage / Math.max(1, driven.bot.car.maxHp));
      if (!this.hunters.ranOff(id)) this.host.provoke(id);
      return;
    }
    if (this.parked.some((p) => p.id === id)) {
      const layer = this.host.layer();
      if (layer?.damageTarget(id, damage) && lightning) layer.shock(id);
      return;
    }
    const me = this.host.myId();
    if (me && id.startsWith(me + ':')) this.host.hitExtra(id.slice(me.length + 1), damage, lightning);
  }

  /** Our bullet hit a target: if somebody else drives it, they keep its health. */
  ourHit(id: string, damage = HIT_DAMAGE, lightning?: boolean) {
    if (this.seen.has(id)) { this.host.hit(id, damage, lightning); return; }
    const driven = this.driven.find(d => d.bot.id === id);
    if (driven?.patrol) driven.patrol.attackedBy('player', performance.now());
    else if (driven) this.hunters.struck(id, 0.06);
  }

  /** a car that ran from the player for good: it is not to be set on them again */
  ranOff(id: string) { return this.hunters.ranOff(id); }

  /** a car after the player may shoot now (it sees them, and it is its turn or it is being shot at); the rest are not ours to say */
  mayFire(id: string) { return this.hunters.last(id)?.fire ?? true; }

  /**
   * The player makes a noise heard `reach` m off (a shot; or, `blast`, something going off at `at`):
   * a driver after them knows where they are, the robots about town come to look what it was.
   */
  noise(now: number, at: Position, reach: number, blast = false) {
    if (!blast) this.hunters.hear(now, { position: at, reach, source: { id: 'player', position: at, altitude: this.host.altitude?.() ?? 0, player: true } });
    if (now - this.noiseAt < 250) return;
    this.noiseAt = now;
    for (const d of this.driven) if (d.patrol && !d.deadAt) d.patrol.hears(now, { position: at, reach });
  }

  raidKilled(id: string) {
    if (this.driven.some(d => d.bot.id === id && d.patrol && isCityRaider(d.bot.car.id))) {
      this.host.raidReward?.();
      return true;
    }
    const remote = this.seen.get(id);
    return Boolean(remote?.city && isCityRaider(remote.car.id));
  }

  private trafficSnapshot(here: Position) {
    const users = this.obstacles;
    users.length = 0;
    const { heading, speed, length } = this.host.vehicle;
    const altitude = this.host.altitude?.();
    users.push({ id: 'player', position: here, altitude, heading, speed, length, priority: true });
    // Wide vehicles also block the lanes under their wings.
    if (length && length > 6) {
      for (const k of [-1, -0.5, 0.5, 1]) {
        const side = length * 0.38 * k;
        const position = offsetPosition(here, Math.cos(heading) * side, -Math.sin(heading) * side);
        users.push({ id: 'wing' + k, position, altitude, heading, speed, priority: true });
      }
    }
    for (const other of this.host.others()) users.push({ ...other, priority: true });
    for (const d of this.driven) if (!d.deadAt && d.bot.id !== this.held) {
      if (!d.patrol && this.host.roadAt) followRoad(d.bot, this.host.roadAt);
      users.push(roadUser(d.bot));
    }
    for (const bot of this.host.missionCars?.() ?? []) users.push(roadUser(bot));
    for (const { id, controller, car, padAltitude } of this.parked) {
      users.push({ id, position: controller.position, altitude: padAltitude, heading: controller.heading, length: car.length, speed: controller.speed });
    }
    return users;
  }

  private drive(dt: number, now: number) {
    const layer = this.host.layer();
    const here = this.host.vehicle.position;
    const me = this.host.myId() ?? 'me';
    // wrecks go after a while; cars left far behind go at once
    this.driven = this.driven.filter((d) => {
      if (!d.deadAt && layer && !layer.isTargetAlive(d.bot.id) && layer.targetHp(d.bot.id) === 0) {
        d.deadAt = now;
        d.patrol?.dies(now);
        this.hunters.forget(d.bot.id, now, true);
      }
      if (d.deadAt) return now - d.deadAt < RESPAWN_MS;
      const pursuit = d.bot.mood === 'hunt' || d.patrol?.hasThreatenedPlayer;
      const kept = metersBetween(d.bot.position, here) < (pursuit ? PURSUIT_ESCAPE_M : DROP);
      if (!kept) this.hunters.forget(d.bot.id, now, false);
      return kept;
    });
    // a new car now and then, out of sight down some road
    if (this.driven.length < COUNT && now >= this.spawnAt) {
      this.spawnAt = now + 600;
      const car = commonCar(roadTraffic, Math.random());
      const taken = new Set<string>();
      const bot = createTrafficBot(`${me}:t${this.serial++}`, car.name, car, this.host.network, here, this.host.vehicle.heading, taken, 'explore', Math.floor(Math.random() * 1e6), SPAWN);
      // no road found: it would sit on top of us
      if (metersBetween(bot.position, here) >= SPAWN.min * 0.6) this.driven.push({ bot, deadAt: 0 });
    }
    // a lone lizard or spider about town: it prowls, climbs the houses and sets them and the cars
    // alight; fighting them is the missions' job, this one only shows they are here
    if (this.host.city && raiderCars.length && this.driven.some(d => d.patrol)) this.raiderAt = now + RAIDER_GAP.min + Math.random() * (RAIDER_GAP.max - RAIDER_GAP.min);
    else if (this.host.city && raiderCars.length && now >= this.raiderAt) {
      this.raiderAt = now + 5000;
      const car = raiderCars[Math.floor(Math.random() * raiderCars.length)];
      const bot = createTrafficBot(`${me}:t${this.serial++}`, car.name, car, this.host.network, here, this.host.vehicle.heading, new Set<string>(), 'explore', Math.floor(Math.random() * 1e6), SPAWN);
      const base = this.host.city.ground(bot.position, this.host.altitude?.() ?? 0);
      if (base != null && metersBetween(bot.position, here) >= SPAWN.min * 0.6) {
        this.driven.push({ bot, deadAt: 0, patrol: new CityPatrol(bot, base) });
      }
    }
    this.frame++;
    const npc = (entry: Driven): CityThreat | undefined => entry.patrol && !entry.deadAt && layer?.isTargetAlive(entry.bot.id) !== false
      ? { id: entry.bot.id, position: entry.bot.position, altitude: entry.patrol.pose.altitude + (entry.bot.car.id === DINO_ID ? 22 * DINO_GROWTH : 2) } : undefined;
    const patrolling = this.host.city != null && this.driven.some(d => d.patrol);
    const enemies = patrolling ? this.driven.flatMap(d => { const target = isCityRaider(d.bot.car.id) && npc(d); return target ? [target] : []; }) : [];
    const defenders = patrolling ? this.driven.flatMap(d => { const target = !isCityRaider(d.bot.car.id) && npc(d); return target ? [target] : []; }) : [];
    const civilians = patrolling ? layer?.cityCivilianTargets?.() ?? [] : [];
    const threat = (id: string): CityThreat | undefined => {
      if (id === 'player') return { id, position: here, altitude: (this.host.altitude?.() ?? 0) + 1.5, player: true, heading: this.host.vehicle.heading, speed: this.host.vehicle.speed };
      const local = this.driven.find(entry => entry.bot.id === id);
      if (local) return npc(local);
      const peer = this.host.others().find(other => other.id === id);
      return peer && { id, position: peer.position, altitude: (peer.altitude ?? this.host.city?.ground(peer.position, 0) ?? 0) + 1.5, player: true };
    };
    const left = (bot: TrafficBot) => { const hp = layer?.targetHp(bot.id); return hp == null ? 1 : hp / Math.max(1, bot.car.maxHp); };
    const us: CityThreat = { id: 'player', position: here, altitude: (this.host.altitude?.() ?? 0) + 1.5, player: true };
    const hidden = (from: Position, to: Position) => this.host.sightBlocked(from, to);
    const obstacles = this.driven.some(d => !d.deadAt && !d.patrol && d.bot.id !== this.held) ? this.trafficSnapshot(here) : [];
    const clearLane = (from: Position, to: Position, h: number) => !hidden(from, to) && this.host.canPark(to, h);
    for (const d of this.driven) {
      if (d.deadAt || d.bot.id === this.held) { d.farDt = 0; continue; }
      if (layer?.immobilized?.(d.bot.id, now)) {
        d.bot.controller.speed = d.farDt = 0;
        continue;
      }
      let hunting = d.bot.mood === 'hunt';
      // Assign a stable slot on first entering the distant set. Keep elapsed time
      // on the entry itself so a replacement bot never inherits a pending step.
      const far = !hunting && metersBetween(d.bot.position, here) > FAR_STEP;
      if (far) {
        d.farPhase ??= this.nextFarPhase++ % 3;
        if (this.frame % 3 !== d.farPhase) { d.farDt = (d.farDt ?? 0) + dt; continue; }
      }
      const step = far || d.farDt ? Math.min((d.farDt ?? 0) + dt, 0.1) : dt;
      d.farDt = 0;
      if (d.patrol && this.host.city) {
        if (layer?.targetHp(d.bot.id) === 0) continue;
        const raider = isCityRaider(d.bot.car.id);
        const action = d.patrol.step(step, now, this.host.network, this.host.city, raider ? defenders : enemies, threat, raider ? civilians : [], left(d.bot));
        // its guns are heard: those against it in earshot know where it is
        if (action.noise) {
          const source = npc(d);
          for (const other of this.driven) {
            if (other !== d && other.patrol && !other.deadAt && isCityRaider(other.bot.car.id) !== raider) other.patrol.hears(now, { position: d.bot.position, reach: action.noise, source });
          }
        }
        if (action.stomp?.length) layer?.dinoRunOver(action.stomp, now);
        const damage = cityDamage(d.bot.car.id, d.patrol.pose.shot?.kind);
        if (action.hit?.id === 'player') this.host.raidHit?.(damage, d.patrol.pose.shot?.kind === 'web'
          ? { id: d.bot.id, position: d.bot.position, altitude: d.patrol.pose.altitude } : undefined, d.bot.position);
        else if (action.hit && !action.hit.player && layer?.damageTarget(action.hit.id, damage, false, d.bot.position)) {
          const struck = this.driven.find(entry => entry.bot.id === action.hit?.id);
          struck?.patrol?.attackedBy(d.bot.id, now, damage / Math.max(1, struck.bot.car.maxHp));
        }
        continue;
      }
      // turned on the player: its own head says how it goes about that (chase, look for them, go round, give up)
      const chase = hunting ? this.hunters.drive(now, d.bot, us, left(d.bot), hidden) : null;
      if (chase?.over) hunting = false;
      // provoked cars push harder so they can catch up and return fire
      // (made once a car, not every frame)
      const config = hunting
        ? d.huntConfig ??= { ...vehicleConfig, acceleration: Math.max(d.bot.car.acceleration, 11), maxSpeed: Math.max(Math.min(d.bot.car.maxSpeed, 22), 18) }
        : d.calmConfig ??= { ...vehicleConfig, acceleration: Math.min(d.bot.car.acceleration, 9), maxSpeed: Math.min(d.bot.car.maxSpeed, TOP_SPEED) };
      const peers = hunting && chase?.prey
        ? [{ id: 'player', position: chase.prey as [number, number], alive: true }]
        : [];
      const before: Position = [...d.bot.position] as Position;
      const direct = hunting && chase?.direct ? ([...chase.direct] as Position) : null;
      if (hunting && chase?.hold && now >= (d.bot.backingUntil ?? 0)) {
        // where it wants to be (on a flank, where it lost them): it stops and waits
        const speed = d.bot.controller.speed;
        d.bot.controller.step(step, new Set(Math.abs(speed) > 0.4 ? [speed > 0 ? 'KeyS' : 'KeyW'] : []), config);
        d.bot.position = [...d.bot.controller.position];
        d.bot.heading = d.bot.controller.heading;
      } else advanceTrafficBot(d.bot, step, this.host.network, config, peers, obstacles, direct, null, now, clearLane);
      // never through a house (going round us or turning about it may leave the road)
      const hit = this.host.hitWalls(before, d.bot.controller.position, d.bot.controller.heading, d.bot.roadAltitude);
      if (hit.stopped || hit.slid) {
        d.bot.controller.position = [...hit.position] as Position;
        d.bot.controller.speed *= hit.stopped ? -0.3 : 0.7;
        d.bot.position = [...hit.position] as Position;
        if (hit.stopped) backOff(d.bot, undefined, now);
      }
      if (this.host.roadAt) followRoad(d.bot, this.host.roadAt);
    }
  }

  private drivenTargets(): TargetVehicle[] {
    return [
      ...this.driven.map(({ bot, patrol }) => ({ id: bot.id, driver: bot.driver, car: bot.car, position: bot.position,
        heading: bot.heading, speed: bot.controller.speed, roadAltitude: bot.roadAltitude, city: patrol?.pose,
        hostile: bot.mood === 'hunt' || patrol?.hasThreatenedPlayer })),
      ...this.parked.map((p) => ({ id: p.id, driver: p.car.name, car: p.car, position: p.controller.position, heading: p.controller.heading, roadAltitude: p.padAltitude, parked: true })),
    ];
  }

  /**
   * Others' cars glide toward where they are now: the last reported place carried on along
   * their heading at their speed for the time since (a little while at most), so between
   * two words a car keeps going instead of stopping and jumping. Health is the driver's word.
   */
  private follow(dt: number, now: number): TargetVehicle[] {
    const out: TargetVehicle[] = [];
    const k = 1 - Math.exp(-dt * 8);
    for (const [id, s] of this.seen) {
      if (now - s.at > STALE_MS) { this.seen.delete(id); continue; }
      const ahead = s.parked || s.city && Math.abs(s.city.pitch) > 0.1 ? 0 : s.speed * Math.min(COAST_S, (now - s.at) / 1000);
      const cos = Math.max(0.05, Math.cos(s.goal[1] * Math.PI / 180));
      const goal: Position = [
        s.goal[0] + Math.sin(s.goalHeading) * ahead / (METERS_PER_DEGREE * cos),
        s.goal[1] + Math.cos(s.goalHeading) * ahead / METERS_PER_DEGREE,
      ];
      s.position = [s.position[0] + (goal[0] - s.position[0]) * k, s.position[1] + (goal[1] - s.position[1]) * k];
      let turn = (s.goalHeading - s.heading) % (Math.PI * 2);
      if (turn > Math.PI) turn -= Math.PI * 2;
      if (turn < -Math.PI) turn += Math.PI * 2;
      s.heading += turn * k;
      const altitude = s.fighter?.altitude ?? s.city?.altitude;
      out.push({ id, driver: s.car.name, car: s.car, position: s.position, heading: s.heading, speed: s.speed,
        roadAltitude: s.parked || s.car.id === POLICE_COPTER_ID || s.roadAltitude == null ? s.roadAltitude : this.host.roadAt?.(s.position, s.roadAltitude) ?? s.roadAltitude,
        city: s.city, sharedHp: s.hp, sharedShield: s.shield, parked: s.parked, fighter: s.fighter, sharedShot: s.shot,
        ufo: s.ufo && { ...s.ufo, position: s.position, lightning: [] },
        battle: s.team && altitude != null ? { team: s.team, altitude, aim: null } : undefined,
        hostile: s.team === 'red' || s.hasThreatenedPlayer && metersBetween(s.position, this.host.vehicle.position) <= PURSUIT_ESCAPE_M });
    }
    return out;
  }
}
