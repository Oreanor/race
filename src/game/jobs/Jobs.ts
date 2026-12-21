import { cars as carsConfig, vehicleName, isWheeledCar } from '@/config/vehicle.config';
import { offsetPosition, type Position } from '../VehicleController.ts';
import { missionRoadSpotInTiles } from '../missionPopulation.ts';
import { completeFireCall, createFireCallState, onFireWindowOut as noteFireWindowOut, startFireCall, suspendFireCall, updateFireCall, type FireCallWorld } from '../missions/fireCall.ts';
import { acceptTaxiFare, createTaxiFareState, declineTaxiFare, suspendTaxiFare, updateTaxiFare, type TaxiFareWorld } from '../missions/taxiFare.ts';
import { acceptAmbulanceCall, createAmbulanceCallState, declineAmbulanceCall, suspendAmbulanceCall, updateAmbulanceCall, type AmbulanceCallWorld } from '../missions/ambulanceCall.ts';
import { createBusStopState, updateBusStops, type BusStopWorld } from '../missions/busStop.ts';
import { acceptBusTour, createBusTourState, declineBusTour, suspendBusTour, updateBusTour, type BusTourWorld } from '../missions/busTour.ts';
import { createTrafficBot } from '../TrafficBots.ts';
import { formatNumber, t } from '@/i18n';
import { atStation, nearestStation, SERVICE_REACH, type Station } from '../poi.ts';
import { metersBetween } from '../meters.ts';
import { JobPin } from '../hud/mapPins.ts';
import type { RideOffer as RideOfferType } from '../offers.ts';
import { AMBULANCE_HOSPITAL_M, isAmbulanceWreckId, BUS_ID, FIRE_TRUCK_ID, HAULER_ID, IMPOUND_ARRIVE_M, IMPOUND_REWARD, MISSION_PICKUP_M, POLICE_IDS, TOW_CAR_ID } from '../tuning.ts';
import type { GameEngine } from '../GameEngine.ts';
import type { MapFeature } from '../WaterCollisionController.ts';
import { jobRandom, tileJobs, type JobHooks, type JobKind, type JobSpot } from './jobBoard.ts';
import { tilesAround } from '@/world3d/tiles/tilePlan';

/** how far round us the board's jobs are looked for (m) */
const JOB_LOOK_M = 2500;
const towable = carsConfig.filter(car => isWheeledCar(car.id) && car.id !== HAULER_ID
  && car.id !== FIRE_TRUCK_ID && car.id !== BUS_ID && !POLICE_IDS.has(car.id));
/** a job we passed on is put to us again once we are this far from it (m) */
const JOB_PASSED_M = 150;

/** What this part reads and drives in the game. */
export type JobsGame = Pick<GameEngine, 'board' | 'canFightFires' | 'combat' | 'combatLayer' | 'dialogOpen' | 'driving' | 'hauler' | 'isAmbulance' | 'isBus' | 'isHauler' | 'isMech' | 'isTaxi' | 'map' | 'mode' | 'onEventResult' | 'places' | 'playerMoney' | 'settings' | 'say' | 'setAmbulanceScene' | 'trafficBots' | 'trafficNetwork' | 'vehicle' | 'wanted'>;

/**
 * The special cars' jobs: fire calls for the fire truck, fares for the taxi, crash and fire
 * victims for the ambulance, stops and tours for the bus, impound runs for the Howler —
 * their offers, their goals and their pins.
 */
export class Jobs {
  constructor(private game: JobsGame) {}

  /** jobs we passed on, and where they stand */
  private passed = new Map<string, Position>();

  // A single outstanding attempt for the current vehicle. Identity also distinguishes
  // a second visit to the same job from an abandoned request.
  private attempt: { job: JobSpot } | null = null;
  get claiming() { return this.attempt !== null; }
  cancelClaim(kind?: JobKind) {
    if (!kind || this.attempt?.job.kind === kind) this.attempt = null;
  }

  hooks(kind: JobKind, lost: (job: JobSpot) => void): JobHooks {
    return {
      nextJob: (fits) => this.nearestJob(kind, fits),
      take: (job, start) => {
        if (this.attempt) return;
        const attempt = this.attempt = { job };
        const current = () => this.attempt === attempt;
        const finish = (ok: boolean | null) => {
          if (!current()) return;
          this.attempt = null;
          if (ok) { start(); return; }
          if (ok === null) this.passed.set(job.id, [...job.position] as Position);
          lost(job);
          this.game.say(t(ok === null ? 'job.unavailable' : 'job.taken'), true);
        };
        const result = this.game.board.takeJob(job.id, job.position, current);
        if (typeof result === 'boolean') finish(result);
        else void result.then(finish, () => finish(null));
      },
      pass: (job) => {
        this.cancelClaim(kind);
        this.passed.set(job.id, [...job.position] as Position);
      },
    };
  }

  /** A wreck or a return to the menu must also remove pickups and staged vehicles. */
  clear() {
    const active = this.claiming || this.taxi.active || this.ambulance.active || this.busTour.active
      || this.fire.active || this.impoundActive;
    this.cancelClaim();
    if (this.taxi.active || this.taxi.pending || this.taxi.pickup) this.suspendTaxi();
    if (this.ambulance.active || this.ambulance.pending || this.ambulance.pickup) this.suspendAmbulance();
    if (this.busTour.active || this.busTour.pending || this.busTour.pickup) this.suspendBusTour();
    if (this.fire.active || this.fire.pickup) this.suspendFire();
    if (this.impoundActive || this.impoundPickup) this.suspendImpound();
    return active;
  }

  // Geometry is immutable for a tile revision. Keep a little extra around the
  // search so a moving car can reuse it without moving the actual 2.5 km cutoff.
  private nearby?: {
    center: Position; revision: number; jobs: Map<JobKind, JobSpot[]>;
    skin: JobsGame['settings']['skin']; noWindows: Set<Position>;
  };
  private candidates(kind: JobKind, here: Position) {
    const world = this.game.map.world;
    const margin = 50;
    if (!this.nearby || this.nearby.revision !== world.revision || this.nearby.skin !== this.game.settings.skin
        || metersBetween(here, this.nearby.center) > margin) {
      const jobs = new Map<JobKind, JobSpot[]>();
      for (const { key } of tilesAround(here, JOB_LOOK_M + margin, world.options.zoom)) {
        if (!world.hasTile(key)) continue;
        for (const job of tileJobs(key, world.featuresOf(key, 'transportation') as MapFeature[])) {
          const list = jobs.get(job.kind);
          if (list) list.push(job);
          else jobs.set(job.kind, [job]);
        }
      }
      this.nearby = { center: [...here], revision: world.revision, jobs, skin: this.game.settings.skin, noWindows: new Set() };
    }
    return this.nearby.jobs.get(kind) ?? [];
  }

  /** Availability and distance can change even when no new tiles arrive. */
  nearestJob(kind: JobKind, fits?: (job: JobSpot) => boolean): JobSpot | null {
    const here = this.game.vehicle.position;
    for (const [id, at] of this.passed) if (metersBetween(here, at) > JOB_PASSED_M) this.passed.delete(id);
    const found: { job: JobSpot; d: number }[] = [];
    for (const job of this.candidates(kind, here)) {
      if (this.game.board.isTaken(job.id) || this.passed.has(job.id)) continue;
      const d = metersBetween(here, job.position);
      if (d <= JOB_LOOK_M) found.push({ job, d });
    }
    found.sort((a, b) => a.d - b.d || (a.job.id < b.job.id ? -1 : 1));
    for (const { job } of found) if (!fits || fits(job)) return job;
    return null;
  }

  /** Only decide a destination using all the tiles that can contain its nearest road. */
  roadNear(at: Position, radius = 400) {
    const world = this.game.map.world;
    const tiles = tilesAround(at, radius, world.options.zoom);
    if (tiles.some(({ key }) => !world.hasTile(key))) return null;
    const roads = tiles.map(({ key }) => world.featuresOf(key, 'transportation') as MapFeature[]);
    return missionRoadSpotInTiles(roads, at, radius, () => true);
  }

  /** A job we were going to is taken by somebody else: its pin goes. */
  private takenAway(job: JobSpot | null, active: boolean) {
    return Boolean(job && !active && this.game.board.isTaken(job.id));
  }

  /** fire call (fire truck only): marker → burning house → put out every window */
  fire = createFireCallState();

  /** taxi fare (Chevy Taxi): marker → told the address → drop-off pays 100/km */
  taxi = createTaxiFareState();

  /** ambulance: crash or burned house → hospital, 1000 per victim */
  ambulance = createAmbulanceCallState();

  /** city bus: approach OSM bus stops → board/alight modal + coins */
  bus = createBusStopState();

  busStops = new Map<string, Station>();

  /** bus tour: group → named hotel/museum */
  busTour = createBusTourState();

  /** Howler: marker → load a car → any police station for a premium */
  impoundPickup: [number, number] | null = null;

  impoundActive = false;

  impoundSpot: [number, number] | null = null;

  /** the car on the board we drive to, or carry */
  impoundJob: JobSpot | null = null;

  impoundDeliveredAt = 0;

  /** the special cars' job pins on the map */
  jobPins = {
    fire: new JobPin('fire-map-marker', 'fire'),
    impound: new JobPin('impound-map-marker', 'impound'),
    taxi: new JobPin('taxi-map-marker', 'taxi'),
    ambulance: new JobPin('ambulance-map-marker', 'ambulance'),
    bus: new JobPin('bus-map-marker', 'bus'),
  };

  onRideOffer: (offer: RideOfferType | null) => void = () => {};

  fireWorld(): FireCallWorld {
    return {
      ...this.hooks('fire', (job) => { if (this.fire.job?.id === job.id) this.suspendFire(); }),
      position: this.game.vehicle.position,
      heading: this.game.vehicle.heading,
      mode: this.game.mode,
      busy: Boolean(this.game.dialogOpen()),
      bountyFight: this.game.wanted.fight,
      errand: Boolean(this.game.board.errand),
      onMission: this.game.board.onMission(),
      fireFacadesNear: (at, radius, limit) => {
        // Only the one-pane existence probe can reuse a negative result.
        const missed = limit === 1 ? this.nearby?.noWindows : undefined;
        if (missed?.has(at)) return null;
        const house = this.game.map.fireFacadesNear(at, radius, limit);
        if (!house?.panes.length) missed?.add(at);
        return house;
      },
      setFireHouse: (site) => this.game.combatLayer?.setFireHouse(site),
      syncMissionVisuals: (show) => this.game.board.syncMissionVisuals(show),
      say: (text, toast) => this.game.say(text, toast),
      addMoney: (amount) => { this.game.playerMoney += amount; },
      onResult: (cash, windows) => this.game.onEventResult({ kind: 'fire', won: true, cash, name: String(windows) }),
    };
  }

  /**
   * A fire call is offered as a marker and taken by driving to it, on the truck as on the mech. Taken, it holds us
   * to a fire-fighting vehicle (Missions.canChangeVehicle): one started by itself locked the garage of a truck
   * that was only passing through.
   */
  updateFire() {
    if (!this.game.canFightFires() || this.claiming) return;
    if (this.takenAway(this.fire.job, this.fire.active)) this.suspendFire();
    const world = this.fireWorld();
    updateFireCall(this.fire, world, true);
    if (this.fire.pickup && !world.onMission && !world.busy
        && metersBetween(world.position, this.fire.pickup) <= MISSION_PICKUP_M) startFireCall(this.fire, world);
  }

  startFire() {
    if (this.claiming) return;
    startFireCall(this.fire, this.fireWorld());
  }

  onFireWindowOut(left: number) {
    noteFireWindowOut(this.fire, this.fireWorld(), left);
  }

  completeFire(windows: number) {
    completeFireCall(this.fire, this.fireWorld(), windows);
  }

  /** Leave a fire call when swapping off the truck (progress is lost). */
  suspendFire() {
    this.cancelClaim('fire');
    suspendFireCall(this.fire, this.fireWorld());
  }

  taxiWorld(): TaxiFareWorld {
    return {
      ...this.hooks('taxi', (job) => { if (this.taxi.job?.id === job.id) this.suspendTaxi(); }),
      position: this.game.vehicle.position,
      heading: this.game.vehicle.heading,
      mode: this.game.mode,
      busy: Boolean(this.game.dialogOpen() || this.taxi.pending || this.busTour.pending),
      bountyFight: this.game.wanted.fight,
      errand: Boolean(this.game.board.errand),
      onMission: this.game.board.onMission(),
      pickDropoff: (from, meters, bearing) => this.roadNear(offsetPosition(from, Math.sin(bearing) * meters, Math.cos(bearing) * meters)),
      syncMissionVisuals: (show) => this.game.board.syncMissionVisuals(show),
      say: (text, toast) => this.game.say(text, toast),
      addMoney: (amount) => { this.game.playerMoney += amount; },
      onOffer: (offer) => this.onRideOffer(offer),
      onResult: (cash, km) => this.game.onEventResult({ kind: 'taxi', won: true, cash, name: String(km) }),
    };
  }

  updateTaxi() {
    if (!this.game.isTaxi()) return;
    if (this.takenAway(this.taxi.job, this.taxi.active)) this.suspendTaxi();
    updateTaxiFare(this.taxi, this.taxiWorld());
  }

  /** Leave a fare when swapping off the taxi (progress is lost). */
  suspendTaxi() {
    this.cancelClaim('taxi');
    suspendTaxiFare(this.taxi, this.taxiWorld());
  }

  acceptRide() {
    if (this.claiming) return;
    if (this.taxi.pending) acceptTaxiFare(this.taxi, this.taxiWorld());
    else if (this.ambulance.pending) acceptAmbulanceCall(this.ambulance, this.ambulanceWorld());
    else if (this.busTour.pending) acceptBusTour(this.busTour, this.busTourWorld());
  }

  declineRide() {
    if (this.taxi.pending) declineTaxiFare(this.taxi, this.taxiWorld());
    else if (this.ambulance.pending) declineAmbulanceCall(this.ambulance, this.ambulanceWorld());
    else if (this.busTour.pending) declineBusTour(this.busTour, this.busTourWorld());
  }

  ambulanceWorld(): AmbulanceCallWorld {
    return {
      ...this.hooks('ambulance', job => { if (this.ambulance.job === job) this.suspendAmbulance(); }),
      position: this.game.vehicle.position,
      heading: this.game.vehicle.heading,
      mode: this.game.mode,
      busy: Boolean(this.game.dialogOpen() || this.taxi.pending || this.busTour.pending || this.ambulance.pending),
      bountyFight: this.game.wanted.fight,
      errand: Boolean(this.game.board.errand),
      onMission: this.game.board.onMission(),
      nearestHospital: (from) => {
        // Victim calls need a hospital within 10 km. Prefer a 2–8 km drive when
        // one exists; otherwise the nearest inside 10 km (even if closer).
        const PREFER_MIN = 2000;
        const PREFER_MAX = 8000;
        const REACH = 10000;
        let nearId = '', bandId = '';
        let band: Position | null = null;
        let bandD = Infinity;
        let near: Position | null = null;
        let nearD = Infinity;
        for (const s of this.game.places.civics.values()) {
          if (s.kind !== 'hospital') continue;
          const at = (s.place ?? s.position) as Position;
          const d = metersBetween(from, at);
          if (d > REACH) continue;
          if (d < nearD || (d === nearD && s.id < nearId)) { nearD = d; near = at; nearId = s.id; }
          if (d >= PREFER_MIN && d <= PREFER_MAX && (d < bandD || (d === bandD && s.id < bandId))) {
            bandD = d; band = at; bandId = s.id;
          }
        }
        return band ?? near;
      },
      setScene: (kind, at, seed) => this.game.setAmbulanceScene(kind, at, seed),
      syncMissionVisuals: (show) => this.game.board.syncMissionVisuals(show),
      say: (text, toast) => this.game.say(text, toast),
      addMoney: (amount) => { this.game.playerMoney += amount; },
      onOffer: (offer) => this.onRideOffer(offer),
      onResult: (cash, victims) => this.game.onEventResult({ kind: 'ambulance', won: true, cash, name: String(victims) }),
    };
  }

  updateAmbulance() {
    if (!this.game.isAmbulance()) return;
    if (this.takenAway(this.ambulance.job, this.ambulance.active)) this.suspendAmbulance();
    // keep crash wrecks planted (same as the impound wait car)
    if (this.ambulance.pickup && this.ambulance.cars > 0) {
      for (const wreck of this.game.trafficBots) {
        if (!isAmbulanceWreckId(wreck.id)) continue;
        wreck.controller.speed = 0;
        wreck.route = [];
        wreck.goal = null;
        // leave each wreck on its own planted spot (controller.position)
        wreck.position = [...wreck.controller.position] as Position;
      }
    }
    // hospital drop only when nearly stopped
    if (this.ambulance.active && this.ambulance.goal
      && metersBetween(this.game.vehicle.position, this.ambulance.goal) <= AMBULANCE_HOSPITAL_M
      && Math.abs(this.game.vehicle.speed) > 7) return;
    updateAmbulanceCall(this.ambulance, this.ambulanceWorld());
  }

  suspendAmbulance() {
    this.cancelClaim('ambulance');
    suspendAmbulanceCall(this.ambulance, this.ambulanceWorld());
  }

  busWorld(): BusStopWorld {
    return {
      position: this.game.vehicle.position,
      mode: this.game.mode,
      busy: Boolean(this.game.dialogOpen() || this.busTour.active || this.busTour.pickup || this.busTour.pending || this.taxi.pending),
      stops: [...this.busStops.values()],
      say: (text, toast) => this.game.say(text, toast),
      addMoney: (amount) => { this.game.playerMoney += amount; },
      onResult: (cash, action, passengers) => this.game.onEventResult({ kind: 'bus', won: true, cash, name: `${action}:${passengers}` }),
    };
  }

  busTourWorld(): BusTourWorld {
    return {
      ...this.hooks('tour', job => { if (this.busTour.job === job) this.suspendBusTour(); }),
      position: this.game.vehicle.position,
      heading: this.game.vehicle.heading,
      mode: this.game.mode,
      busy: Boolean(this.game.dialogOpen() || this.taxi.pending || this.busTour.pending),
      bountyFight: this.game.wanted.fight,
      errand: Boolean(this.game.board.errand),
      onMission: this.game.board.onMission(),
      landmarks: [...this.game.places.landmarks.values()],
      syncMissionVisuals: (show) => this.game.board.syncMissionVisuals(show),
      say: (text, toast) => this.game.say(text, toast),
      addMoney: (amount) => { this.game.playerMoney += amount; },
      onOffer: (offer) => this.onRideOffer(offer),
      onResult: (cash, passengers, kind, place) =>
        this.game.onEventResult({ kind: 'bus', won: true, cash, name: `tour:${kind}:${passengers}:${place}` }),
    };
  }

  updateBus() {
    if (!this.game.isBus()) {
      this.bus.at = null;
      return;
    }
    if (this.takenAway(this.busTour.job, this.busTour.active)) this.suspendBusTour();
    updateBusTour(this.busTour, this.busTourWorld());
    updateBusStops(this.bus, this.busWorld());
  }

  suspendBusTour() {
    this.cancelClaim('tour');
    suspendBusTour(this.busTour, this.busTourWorld());
  }

  /** Nearest police station pin while hauling the impound car (any station counts). */
  impoundDropPin(): [number, number] | null {
    if (!this.carryingImpound()) return null;
    const list = [...this.game.places.civics.values()].filter((s) => s.kind === 'police');
    const near = nearestStation(this.game.vehicle.position, list);
    return near ? [...near.station.position] as [number, number] : null;
  }

  carryingImpound() {
    const haul = this.game.hauler.haul;
    // only the car on the bed counts — empty visits to police do nothing
    return Boolean(this.impoundActive && haul && haul.id === TOW_CAR_ID && haul.phase === 'carry');
  }

  /** Howler: marker → load the car → deliver to any police station for a premium. */
  updateImpound() {
    if (!this.game.isHauler() || this.claiming) return;
    const now = performance.now();
    const here = this.game.vehicle.position;
    if (this.takenAway(this.impoundJob, this.impoundActive)) {
      this.impoundJob = null;
      this.impoundPickup = null;
      this.game.board.syncMissionVisuals(true);
    }
    if (this.impoundActive) {
      // car wrecked / gone: cancel and try again later
      if (!this.game.trafficBots.some((b) => b.id === TOW_CAR_ID) && this.game.hauler.haul?.id !== TOW_CAR_ID) {
        this.failImpound();
        return;
      }
      // keep the waiting car planted until the hook takes it
      const bot = this.game.trafficBots.find((b) => b.id === TOW_CAR_ID);
      if (bot && this.game.hauler.haul?.id !== TOW_CAR_ID && this.impoundSpot) {
        bot.controller.speed = 0;
        bot.controller.position = [...this.impoundSpot] as Position;
        bot.position = [...this.impoundSpot] as Position;
      }
      // only when the car is on the bed (or hooked/pulling) — empty visits to police do nothing
      if (this.carryingImpound() && now > this.impoundDeliveredAt) {
        const police = atStation(here, [...this.game.places.civics.values()].filter((s) => s.kind === 'police'), SERVICE_REACH.civic);
        if (police && Math.abs(this.game.vehicle.speed) < 7) this.completeImpound();
      }
      return;
    }
    if (this.impoundPickup) {
      if (this.game.mode === 'roam' && !this.game.wanted.fight && !this.game.board.errand && !this.fire.active
        && metersBetween(here, this.impoundPickup) <= IMPOUND_ARRIVE_M) this.startImpound();
      return;
    }
    if (this.game.mode !== 'roam' || this.game.wanted.fight || this.game.board.errand || this.game.board.onMission()) return;
    if (this.game.dialogOpen()) return;
    const job = this.nearestJob('impound');
    if (!job) return;
    this.impoundJob = job;
    this.impoundPickup = [...job.position] as [number, number];
    this.game.board.syncMissionVisuals(true);
  }

  startImpound() {
    if (this.claiming) return;
    if (!this.impoundPickup || !this.impoundJob || this.impoundActive) return;
    const job = this.impoundJob;
    this.hooks('impound', () => { if (this.impoundJob?.id === job.id) this.suspendImpound(); }).take(job, () => this.plantImpound(job));
  }

  private plantImpound(job: JobSpot) {
    this.impoundActive = true;
    this.impoundSpot = [...job.position];
    this.impoundPickup = null;
    // the car and the way it stands are the job's own
    const heading = jobRandom(job.seed, 0) * Math.PI * 2;
    const seed = job.seed;
    const car = towable[Math.floor(jobRandom(seed, 1) * towable.length)];
    // plant a still car exactly on the pin (createTrafficBot would wander off)
    const bot = createTrafficBot(TOW_CAR_ID, t('impound.driver'), car, this.game.trafficNetwork, this.impoundSpot, heading, new Set(), 'explore', seed, { min: 0, max: 40 });
    bot.controller.position = [...this.impoundSpot] as Position;
    bot.controller.heading = heading;
    bot.controller.speed = 0;
    bot.position = [...this.impoundSpot] as Position;
    bot.heading = heading;
    bot.route = [];
    bot.goal = null;
    this.game.trafficBots = [...this.game.trafficBots.filter((b) => b.id !== TOW_CAR_ID), bot];
    this.game.combatLayer?.setTargets(this.game.combat.targetVehicles());
    this.game.board.syncMissionVisuals(true);
    this.game.say(t('impound.start', { car: vehicleName(car), reward: formatNumber(IMPOUND_REWARD) }), true);
  }

  completeImpound() {
    if (!this.impoundActive) return;
    this.impoundActive = false;
    this.impoundSpot = null;
    this.impoundDeliveredAt = performance.now() + 2000;
    // take the car off the bed and scrap it at the station
    if (this.game.hauler.haul?.id === TOW_CAR_ID) this.game.hauler.lose();
    else {
      this.game.trafficBots = this.game.trafficBots.filter((b) => b.id !== TOW_CAR_ID);
      this.game.combatLayer?.setTargets(this.game.combat.targetVehicles());
    }
    this.game.playerMoney += IMPOUND_REWARD;
    this.impoundJob = null;
    this.game.board.syncMissionVisuals(true);
    this.game.onEventResult({ kind: 'impound', won: true, cash: IMPOUND_REWARD });
  }

  failImpound() {
    this.impoundActive = false;
    this.impoundSpot = null;
    this.game.trafficBots = this.game.trafficBots.filter((b) => b.id !== TOW_CAR_ID);
    this.game.combatLayer?.setTargets(this.game.combat.targetVehicles());
    this.impoundJob = null;
    this.game.board.syncMissionVisuals(true);
    this.game.say(t('impound.lost'), true);
  }

  suspendImpound() {
    this.cancelClaim('impound');
    if (this.impoundActive) {
      if (this.game.hauler.haul?.id === TOW_CAR_ID) this.game.hauler.lose();
      this.impoundActive = false;
      this.impoundSpot = null;
      this.game.trafficBots = this.game.trafficBots.filter((b) => b.id !== TOW_CAR_ID);
      this.game.combatLayer?.setTargets(this.game.combat.targetVehicles());
      this.game.say(t('impound.aborted'), true);
    }
    this.impoundJob = null;
    this.impoundPickup = null;
    this.game.board.syncMissionVisuals(true);
  }

  /** Whether a special car's job pin is up: in that car, driving, nothing bigger on. */
  jobPinShown(inCar: boolean) {
    return inCar && this.game.driving && !this.game.board.errand && !this.game.wanted.fight;
  }

  updateFireMarkers() {
    const pin = this.fire.active ? this.fire.spot : this.fire.pickup;
    this.jobPins.fire.show(this.game.map, this.jobPinShown(this.game.canFightFires()) ? pin : null, this.fire.active ? t('fire.marker.active') : t('fire.marker'));
  }

  /** Map label for the Howler impound job; HUD tip comes from the focus cycle. */
  updateImpoundMarkers() {
    const drop = this.impoundDropPin();
    const pin = this.impoundActive ? (drop ?? this.impoundSpot) : this.impoundPickup;
    const title = drop ? t('impound.marker.drop') : this.impoundActive ? t('impound.marker.car') : t('impound.marker');
    this.jobPins.impound.show(this.game.map, this.jobPinShown(this.game.isHauler()) ? pin : null, title);
  }

  /** Map label for the taxi fare; HUD tip comes from the focus cycle. */
  updateTaxiMarkers() {
    const pin = this.taxi.active ? this.taxi.goal : this.taxi.pickup;
    this.jobPins.taxi.show(this.game.map, this.jobPinShown(this.game.isTaxi()) ? pin : null, this.taxi.active ? t('taxi.marker.drop') : t('taxi.marker'));
  }

  /** Map label for the ambulance call; HUD tip comes from the focus cycle. */
  updateAmbulanceMarkers() {
    const pin = this.ambulance.active ? this.ambulance.goal : this.ambulance.pickup;
    const title = this.ambulance.active
      ? t('ambulance.marker.drop')
      : this.ambulance.site === 'burn' ? t('ambulance.marker.burn') : t('ambulance.marker.crash');
    this.jobPins.ambulance.show(this.game.map, this.jobPinShown(this.game.isAmbulance()) ? pin : null, title);
  }

  /** Map label for the bus tour; HUD tip comes from the focus cycle. */
  updateBusTourMarkers() {
    const pin = this.busTour.active ? this.busTour.goal : this.busTour.pickup;
    this.jobPins.bus.show(this.game.map, this.jobPinShown(this.game.isBus()) ? pin : null, this.busTour.active ? (this.busTour.place || t('bus.drop')) : t('bus.marker'));
  }
}
