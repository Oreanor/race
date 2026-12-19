import { cars as carsConfig, vehicleName } from '@/config/vehicle.config';
import { FIGHTER_ID } from '../Fighter.ts';
import { isWallWalker } from '../Spider.ts';
import { SAUCER_ID } from '../Saucer.ts';
import { DINO_ID, DRAGON_ID, MECH_ID, TANK_ID, trackedOf, WORM_ID } from '../mech/MechSpec.ts';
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
import { tileCorner, tileSpan, latFromMercator, lngFromMercator } from '@/world3d/mercator';

/** how far round us the board's jobs are looked for (m) */
const JOB_LOOK_M = 2500;
/** a job we passed on is put to us again once we are this far from it (m) */
const JOB_PASSED_M = 150;

/** What this part reads and drives in the game. */
export type JobsGame = Pick<GameEngine, 'board' | 'canFightFires' | 'combat' | 'combatLayer' | 'dialogOpen' | 'driving' | 'hauler' | 'isAmbulance' | 'isBus' | 'isHauler' | 'isMech' | 'isTaxi' | 'map' | 'mode' | 'onEventResult' | 'places' | 'playerMoney' | 'say' | 'setAmbulanceScene' | 'trafficBots' | 'trafficNetwork' | 'vehicle' | 'wanted'>;

/**
 * The special cars' jobs: fire calls for the fire truck, fares for the taxi, crash and fire
 * victims for the ambulance, stops and tours for the bus, impound runs for the Howler —
 * their offers, their goals and their pins.
 */
export class Jobs {
  constructor(private game: JobsGame) {}

  /** jobs we passed on, and where they stand */
  private passed = new Map<string, Position>();

  /** The board's hooks for one kind of job; `lost`: somebody took the job before our claim got through. */
  hooks(kind: JobKind, lost: (job: JobSpot) => void): JobHooks {
    return {
      nextJob: (fits) => this.nearestJob(kind, fits),
      take: (job) => {
        void this.game.board.takeJob(job.id, job.position).then((ok) => {
          if (ok) return;
          lost(job);
          this.game.say(t('job.taken'), true);
        });
      },
      pass: (job) => { this.passed.set(job.id, [...job.position] as Position); },
    };
  }

  /** The nearest job of a kind on the board round us, free and not passed on, the first that `fits`. */
  nearestJob(kind: JobKind, fits?: (job: JobSpot) => boolean): JobSpot | null {
    const here = this.game.vehicle.position;
    for (const [id, at] of this.passed) if (metersBetween(here, at) > JOB_PASSED_M) this.passed.delete(id);
    const world = this.game.map.world;
    const found: { job: JobSpot; d: number }[] = [];
    for (const tile of world.tileKeys()) {
      const [z, x, y] = tile.split('/').map(Number);
      const [cornerX, cornerY] = tileCorner({ z, x, y }), span = tileSpan(z);
      const center: Position = [lngFromMercator(cornerX + span / 2), latFromMercator(cornerY - span / 2)];
      const half = metersBetween(center, [lngFromMercator(cornerX), latFromMercator(cornerY)]);
      if (metersBetween(here, center) > JOB_LOOK_M + half) continue;
      for (const job of tileJobs(tile, world.featuresOf(tile, 'transportation') as MapFeature[])) {
        if (job.kind !== kind || this.game.board.isTaken(job.id) || this.passed.has(job.id)) continue;
        const d = metersBetween(here, job.position);
        if (d <= JOB_LOOK_M) found.push({ job, d });
      }
    }
    found.sort((a, b) => a.d - b.d || (a.job.id < b.job.id ? -1 : 1));
    // a test of the place may be dear (a house's windows): only the nearest few
    for (const { job } of found.slice(0, 6)) if (!fits || fits(job)) return job;
    return null;
  }

  /** The nearest road to a point on the tiles loaded (the same for everybody who has them), or null. */
  roadNear(at: Position, radius = 400) {
    const world = this.game.map.world;
    return missionRoadSpotInTiles(world.tileKeys().map((tile) => world.featuresOf(tile, 'transportation') as MapFeature[]), at, radius, () => true);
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
      fireFacadesNear: (at, radius) => this.game.map.fireFacadesNear(at, radius),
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
    if (!this.game.canFightFires()) return;
    if (this.takenAway(this.fire.job, this.fire.active)) this.suspendFire();
    const world = this.fireWorld();
    updateFireCall(this.fire, world, true);
    if (this.fire.pickup && !world.onMission && !world.busy
        && metersBetween(world.position, this.fire.pickup) <= MISSION_PICKUP_M) startFireCall(this.fire, world);
  }

  startFire() {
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
    suspendTaxiFare(this.taxi, this.taxiWorld());
  }

  acceptRide() {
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
      ...this.hooks('ambulance', () => { if (this.ambulance.active || this.ambulance.pending) this.suspendAmbulance(); }),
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
        const list = [...this.game.places.civics.values()].filter((s) => s.kind === 'hospital');
        if (!list.length) return null;
        let band: Position | null = null;
        let bandD = Infinity;
        let near: Position | null = null;
        let nearD = Infinity;
        for (const s of list) {
          const at = (s.place ?? s.position) as Position;
          const d = metersBetween(from, at);
          if (d > REACH) continue;
          if (d < nearD) { nearD = d; near = at; }
          if (d >= PREFER_MIN && d <= PREFER_MAX && d < bandD) { bandD = d; band = at; }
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
      ...this.hooks('tour', () => { if (this.busTour.active) this.suspendBusTour(); }),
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
    if (!this.game.isHauler()) return;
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
    if (!this.impoundPickup || !this.impoundJob || this.impoundActive) return;
    const job = this.impoundJob;
    this.hooks('impound', () => { if (this.impoundJob?.id === job.id) this.suspendImpound(); }).take(job);
    this.impoundActive = true;
    this.impoundSpot = this.impoundPickup;
    this.impoundPickup = null;
    // the car and the way it stands are the job's own
    const heading = jobRandom(job.seed, 0) * Math.PI * 2;
    const seed = job.seed;
    const choices = carsConfig.filter((car) => car.id !== HAULER_ID && car.id !== FIRE_TRUCK_ID && car.id !== BUS_ID && car.id !== MECH_ID && car.id !== FIGHTER_ID && !isWallWalker(car.id) && car.id !== SAUCER_ID && !trackedOf(car.id) && car.id !== DINO_ID && car.id !== DRAGON_ID && car.id !== WORM_ID && !POLICE_IDS.has(car.id));
    const car = choices[Math.abs(seed) % choices.length] ?? carsConfig[0];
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
