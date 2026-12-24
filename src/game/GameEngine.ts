import { roadStart } from './roadStart.ts';
import { graphicsQuality } from './graphicsQuality.ts';
import { cameraTransition, chaseEyeLift, chaseSlant, pivotChaseView, wrapDegrees, type CameraView } from './cameraTransition.ts';
import { CarAirRoll, TAP_WINDOW_MS } from './CarAirRoll.ts';
import { CarSideRide } from './CarSideRide.ts';
import { PreparedTransfer } from './PreparedTransfer.ts';
import { VehiclePose } from './VehiclePose.ts';
import { BuildingCollisions, skimKeep } from './BuildingCollisions.ts';
import { WaterCollisionController, type MapFeature } from './WaterCollisionController.ts';
import { Fighter, FIGHTER_GUN_RANGE, FIGHTER_ID, fighterCameraPitch, ROCKET_DOUBLE_CLICK_MS, TAKEOFF_SPEED } from './Fighter.ts';
import type { WebSource } from './traffic/CityPatrol.ts';
import { isWallWalker, LIZARD_ID, LIZARD_SWIM_RATE, LIZARD_SWIM_SPEED, LIZARD_SWIM_STRIDE, Spider, SPIDER_ID, SPIDER_WEB_RANGE } from './Spider.ts';
import type { SpiderMotion } from '@/rendering/vehicleLayer/spiderModel';
import { HUNTER_MOTION, Saucer, SAUCER_ID, TIME_MACHINE_ID, TIME_MACHINE_MOTION, saucerHullClearance, saucerSpawnAltitude } from './Saucer.ts';
import { INVASION_VIEW_DISTANCE, UFO_BEAM_RADIUS, UFO_HALF_HEIGHT, UFO_RADIUS } from './events/Invasion.ts';
import { saucerCamera } from '@/world3d/map/camera';
import { mapConfig, cars as carsConfig, carPrice, compareFleet, isShopCar, isWheeledCar, ownedVehicles, vehicleUnlockHint, stationService, STARTING_CASH, STORY_BEAST_IDS, type City, type Car, vehicleConfig, vehicleName } from '@/config/vehicle.config';
import { cameraConfig, lookAheadFor, zoomForDistance } from '@/config/camera.config';
import { VehicleController, offsetPosition, type Position } from './VehicleController.ts';
import { GameAudio } from '@/audio/GameAudio';
import { vehicleLayer, type TargetVehicle, type VehicleSceneLayer } from '@/rendering/VehicleLayer';
import type { VehicleShotKind } from '@/rendering/vehicleLayer/types';
import { facadeMarker } from '@/rendering/BurningHouse';
import { type AmbulanceSite } from './missions/ambulanceCall.ts';
import type { ChatLine, NetNotice } from '@/net/NetClient';

import { NetPlayers, type OnlinePlayer } from './net/NetPlayers.ts';
import { CITY_RAIDER_REWARD, roadTraffic, SharedTraffic } from './net/SharedTraffic.ts';
import { holdStartup, startupAssetsReady, startupAssetsShare } from '@/rendering/startupAssets';
import { HealthMeters } from './hud/HealthMeters.ts';
import { TestTargets } from './TestTargets.ts';
import type { TrafficCar } from '@/net/protocol';
import { isEffect, WORLD_KEEP_MS, type WorldDamage } from '@/net/worldDamage';
import { MARKER_PIN_METERS, placeIndicator, setText } from './hud/indicators.ts';
import { createTrafficBot, TrafficRoadNetwork, type TrafficBot } from './TrafficBots.ts';
import { formatNumber, onLangChange, t } from '@/i18n';
import { ThreeMap } from '@/world3d/map/ThreeMap';
import { NEAR_DETAIL_M } from '@/world3d/map/WorldTiles';
import { EVACUATION_COST, FuelTank } from './Fuel.ts';
import { atStation, nearestStation, servicePoint, SERVICE_REACH, type CivicKind, type Station } from './poi.ts';
import { metersBetween } from './meters.ts';
import { GRAVITY, kmhToMs, msToKmh } from './units.ts';
import { fuelStationsLayer } from '@/rendering/FuelStationsLayer';
import { landmarksLayer } from '@/rendering/LandmarksLayer';
import { trainsLayer } from '@/rendering/TrainsLayer';
import { RailNetwork, TrainTraffic } from './Trains.ts';
import { canCable, Hauler, type HaulHost } from './Hauler.ts';
import { TractorBeam } from './TractorBeam.ts';
import { Cloak } from './Cloak.ts';
import { Heist, type HeistHost } from './crime/Heist.ts';
import { MissionBotDriver, type BotDriverHost } from './traffic/MissionBots.ts';
import { EmergencyResponse } from './traffic/EmergencyResponse.ts';
import { Shops, type ShopsHost } from './economy/Shops.ts';
import { Dealership, type DealershipHost } from './economy/Dealership.ts';
import { Ramp, type RampHost } from './Ramp.ts';
import { CameraRig, CAMERA_STORE } from './CameraRig.ts';
import { SoundScene } from './SoundScene.ts';
import { WorldFeed } from './world/WorldFeed.ts';
import { Ground } from './Ground.ts';
import { Spawn, spawnHeight, spawnRoadHeight } from './world/Spawn.ts';
import { Combat } from './Combat.ts';
import { isLorry } from './vehicleContact.ts';
import { roadSideAt } from './trafficRules.ts';
import { Places } from './world/Places.ts';
import { Missions } from './events/Missions.ts';
import { PurgatoryRun } from './events/PurgatoryChase.ts';
import { Coins } from './Coins.ts';
import { jobRandom } from './jobs/jobBoard.ts';
import { Jobs } from './jobs/Jobs.ts';
import { TravelDesk, type TravelHost } from './economy/TravelDesk.ts';
import { CustomPins, type CustomPinsHost } from './hud/CustomPins.ts';
import { Race, type RaceHost } from './events/Race.ts';
import { Wanted, type WantedHost } from './events/Wanted.ts';
import { NITRO_BURN_S, Nitro } from './Nitro.ts';
import { makePlayerMarker, relabelPlayerMarker, setPinRange, type MapMarker } from './hud/mapPins.ts';
import { measureMapScale } from './hud/mapScale.ts';
import { kilometres, nearestHub } from './Travel.ts';
import { BOUNTY_RANGE_KM, saveBounty } from './Bounty.ts';
import type { GameSave } from './save.ts';
import type { EventOffer, EventResult, FuelHud, HudParticipant, MissionKind, PlayerCarry, Settings } from './offers.ts';
import { DragonFlight, dragonLift } from './mech/DragonFlight.ts';
import { HUNTER_ID, HUNTER_SPIN_UP_S, POLICE_COPTER_ID, POLICE_SWING_ANGLE, POLICE_SWING_REPEAT_DELAY, POLICE_SWING_SECONDS, isCopter, robotVoiceFor } from './mech/MechSpec.ts';
import { WORM_EXIT_AHEAD, WormDrive } from './mech/Worm.ts';
import { DINO_CHASSIS, DINO_ID, DRAGON_ID, DRAGON_REAR_HOLD_MS, DRAGON_REAR_MS, DRAGON_REAR_ROAR_MS, DRAGON_SPECIALS, DRAGON_SPIRAL_LEAD_MS, DRAGON_SPIRAL_MS, type DragonSpecial, DRAGON_TAIL_MS, DRAGON_TOUCHDOWN_ECHO, DRAGON_TOUCHDOWN_ECHO_MS, DRAGON_TOUCHDOWN_KICK, DINO_SCALE, giantOf, MECH_ID, TANK_ID, trackCeiling, trackedOf, BATTLE_TANK_ID, nextMechArmMode, resolveLoadout, WORM_DIG_HOLD_MS, WORM_ID, WORM_RAMP, WORM_SCALE, type MechLoadout, type MechSlot } from './mech/MechSpec.ts';
import { DinoFootContacts } from './mech/DinoFootContacts.ts';
import { loadMechLoadout, writeMechLoadout } from './save.ts';
import { AMBULANCE_ID, ambulanceWreckId, isAmbulanceWreckId, isEmergencyResponse, BUS_ID, BATMOBILE_ID, FIRE_TRUCK_ID, TAXI_ID, carShootsGuns, HAULER_ID, BOUNTY_CAR_IDS, POLICE_IDS, TOW_CAR_ID } from './tuning.ts';

/** Higher over the ground than this (m) we are on a roof or a bridge, not at a pump or a door. */
const STREET_LEVEL = 4;
/** how many times a car's its size against walls */
const WORM_CONTACT = 3;
/** the camera's way along the worm to its other end (ms) */
const WORM_GLIDE_MS = 800;
const crashCars = carsConfig.filter(car => isWheeledCar(car.id) && car.id !== HAULER_ID
  && car.id !== FIRE_TRUCK_ID && car.id !== BUS_ID && car.id !== AMBULANCE_ID && !POLICE_IDS.has(car.id));
/** the fly-in waits for the same streets round the spot as the drive has waited for (driveReady) */
const APPROACH_RADIUS = NEAR_DETAIL_M;
/** and stands at its first view for so long (ms) at most, till the graphics card is awake */
const APPROACH_HOLD_MS = 700;
/** a tow, a ticket, a respawn: the ground this far (m) round the arrival must be in first */
const ARRIVAL_M = 400;
/** a car the invaders' saucer throws: whoever is within this (m) of where it lands takes this much */
const UFO_THROWN_HITS = 9, UFO_THROWN_DAMAGE = 380;
/** a spider's web holds our car this long (ms), down to this speed (m/s) */
const WEB_HOLD_MS = 2600, WEB_CRAWL = 6;
/** how long a dragon's roar shakes the ground */
const ROAR_QUAKE_MS = 2200;
/** the Hunter sets down on a roof that carries this much round its middle (m), and meets walls as a car this many times its size */
const HUNTER_FOOTPRINT = 6, HUNTER_CONTACT = 3;
/** how high over the water a Hunter put down there hangs (m): low enough to ring it with its rotors */
const HUNTER_WATER_HOVER = 10;
/** a roaring T-rex's stamp right by us jolts the view this hard (as the dragon's forepaws coming down: see dragonTouchdownKick) */
const STAMP_KICK = 0.6;
/** how long each shock lasts when the forepaws come down after a roar */
const DRAGON_TOUCHDOWN_SHAKE_MS = 520;

function dragonTouchdownKick(at: number, strength: number, now: number) {
  const age = now - at;
  if (age < 0 || age >= DRAGON_TOUCHDOWN_SHAKE_MS || strength <= 0) return 0;
  const phase = age / DRAGON_TOUCHDOWN_SHAKE_MS;
  return strength * (1 - phase) ** 2 * Math.cos(phase * 3 * Math.PI);
}

/** how far off a shot of ours is heard by those listening for us (m); the kinds not here make no noise to speak of */
const SHOT_REACH: Partial<Record<VehicleShotKind, number>> = { gun: 180, cannon: 260, heavyCannon: 320, bolt: 160, laser: 120, tankLaser: 160, laserEyes: 160,
  launch: 200, jetLaunch: 300, fireball: 220, mine: 60, bite: 60, tail: 80, roar: 400, dragonRoar: 600, dragonSpiralRoar: 600, dragonRearRoar: 600, dragonTailRoar: 400, wormRoar: 300 };
/** How long the dragon roars as it strikes with its tail (s). */
const DRAGON_TAIL_ROAR_S = 0.9;
/** hit a wall faster than this (km/h) and coins jump out of it (3; 5 from 150, 10 from 200) */
const WALL_COIN_KMH = 100;
/** …when the wall takes at least this much of the speed (m/s, ~40 km/h): a hit, not a graze */
const WALL_COIN_HIT = 11;
/** never a race / arena rival: the police, the emergency and work vehicles, the robot, the monster truck */
/** RMB held this long (ms) raises the mech's shield or cloaks the saucer (a click stays a click) */
const SHIELD_HOLD_MS = 280;
/** a click in the battle tank fires its roof gun this long (ms) */
const ROOF_GUN_BURST_MS = 300;
/** two RMB clicks this close (ms) are a double click: the mech's whole salvo */
const RIVAL_EXCLUDED = new Set(['09', '16', '21', '18', '19', '20', '14', '03', MECH_ID, HUNTER_ID, POLICE_COPTER_ID, FIGHTER_ID, SPIDER_ID, SAUCER_ID, TANK_ID, BATTLE_TANK_ID, DINO_ID, DRAGON_ID, LIZARD_ID, WORM_ID]);
/** The camera as last left, within its limits; null if none was kept (or it is unreadable). */
function savedCamera(): { distance: number; pitch: number; orbit: number } | null {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(CAMERA_STORE);
    if (!raw) return null;
    const v = JSON.parse(raw) as { distance?: unknown; pitch?: unknown; orbit?: unknown };
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
    const distance = num(v.distance), pitch = num(v.pitch), orbit = num(v.orbit);
    if (distance == null || pitch == null) return null;
    return {
      distance: Math.max(cameraConfig.minDistance, Math.min(cameraConfig.maxDistance, distance)),
      pitch: Math.max(cameraConfig.minPitch, Math.min(cameraConfig.maxPitch, pitch)),
      orbit: wrapDegrees(orbit ?? 0),
    };
  } catch {
    return null;
  }
}

/** One line of the "who is online" list. Distance in meters from our car. */
export type { OnlinePlayer };

/** `drop`: thrown out of a wreck — bounces from `from` and can be picked up once it lies still */

/** Everything the game's parts ask of it, in one. */
type GameContext = HaulHost & HeistHost & BotDriverHost & ShopsHost & DealershipHost & RampHost & TravelHost & CustomPinsHost & RaceHost & WantedHost;

export class GameEngine {
  collisions = new BuildingCollisions();
  water = new WaterCollisionController();
  collisionDirty = true;
  collisionTime = 0;
  /** the map's first frame is in: layers added, features can be read */
  mapLoaded = false;
  map: ThreeMap;
  vehicle: VehicleController;
  renderVehicle = new VehiclePose();
  keys = new Set<string>();
  settings: Settings;
  driving = false;
  paused = false;
  transfer = new PreparedTransfer();
  onTransfer: (state: 'loading' | 'failed' | null) => void = () => {};
  altitude = 0;
  private fighter = new Fighter();
  private spider = new Spider();
  private readonly dinoFeet = new DinoFootContacts();
  private saucer = new Saucer();
  /**
   * The Hunter: its rotors' speed (0 still … 1 flying; Space on the ground spins them up for
   * HUNTER_SPIN_UP_S before it lifts), its lean (nose down, right side down, rad) and its legs (1 down)
   */
  private hunterRotor = 0;
  private hunterLean = { pitch: 0, roll: 0 };
  private hunterLegs = 1;
  private hunterSpeedBefore = 0;
  private copterTap: { key: 'KeyA' | 'KeyD'; at: number; heading: number; wait: number } | null = null;
  private copterSwing: { key: 'KeyA' | 'KeyD'; elapsed: number; next?: 'KeyA' | 'KeyD' } | null = null;
  private copterWater = false;
  private timeMachineFlight = false;
  private saucerPreviousAltitude = 0;
  private saucerCameraGround: number | null = null;
  /** metres the chase eye was raised so a slope behind the vehicle cannot swallow it */
  private cameraEyeLift = 0;
  private fighterStreamAt = 0;
  private streamingReverse = false;
  private fighterView = 0;
  private fighterSteadyView = 0;
  private fighterPrevious = { altitude: 0, pitch: 0, roll: 0 };
  private flightDrawAltitude: number | null = null;
  modelPitch = 0;
  modelRoll = 0;
  private carAirRoll = new CarAirRoll();
  private sideRide = new CarSideRide();
  private parachuteOpen = false;
  private parachuteSize = 0;

  private stepParachute(dt: number) {
    const airborne = this.isSpider() ? this.spider.airborne : this.ground.airborne;
    if (!airborne || this.ground.plunge || this.timeMachineFlight) this.parachuteOpen = false;
    this.parachuteSize = this.parachuteOpen
      ? Math.min(1, this.parachuteSize + dt / 0.35)
      : Math.max(0, this.parachuteSize - dt / 0.28);
  }
  frame = 0;
  disposed = false;
  ready = false;
  // the camera as the player left it (zoom, tilt, turn round the car): kept across reloads
  distance = savedCamera()?.distance ?? cameraConfig.distance;
  orbit = savedCamera()?.orbit ?? 0;
  pitch = savedCamera()?.pitch ?? cameraConfig.pitch;
  cameraSavedAt = 0;
  cameraSaved = '';
  bearing = 0;
  last = 0;
  accumulator = 0;

  /** the last step's wall hit (m/s taken off), and how many steps running the car slid along a wall without moving */
  private wallHitBefore = 0;
  /** the car's driving figures, made once a car (not every physics step) */
  private stepConfigOf: { car: unknown; acceleration: number; maxSpeed: number; config: typeof vehicleConfig } | null = null;
  private stepConfig() {
    const known = this.stepConfigOf;
    if (known && known.car === this.car && known.acceleration === this.car.acceleration && known.maxSpeed === this.car.maxSpeed) return known.config;
    const config = { ...vehicleConfig, acceleration: this.car.acceleration, maxSpeed: this.car.maxSpeed };
    this.stepConfigOf = { car: this.car, acceleration: this.car.acceleration, maxSpeed: this.car.maxSpeed, config };
    return config;
  }
  private wedgedSteps = 0;
  /** steps left in which one more touch is still the same hit, not a new one */
  private wallHeld = 0;
  /** What a slide along a wall or a shore leaves of the speed: the first touch takes what went into it. */
  skimWall(along: number) {
    const keep = skimKeep(along, this.wallHeld > 0);
    this.wallHeld = 12;
    return keep;
  }
  hudTime = 0;
  dragging = false;
  host: HTMLElement;
  mapShown = false;
  bootAt = 0;
  groundHits = 0;
  /** boot camera already parked on chase pose to finish GPU uploads before "ready" */
  bootChaseWarmed = false;
  /** Active animation time; pauses and hidden tabs do not advance it. */
  private approachElapsed = 0;
  private approachWait = 0;
  /** since when (ms) the fly-in stands at its first view; 0: it moves */
  private approachHeld = 0;
  /** Full intro→chase flight, including its gentle start and stop. */
  private approachMs = 2200;
  approachFrom: CameraView | null = null;
  onApproach: (active: boolean, loading?: boolean) => void = () => {};
  onBoot: (ready: boolean) => void = () => {};
  /** 0…1 while the loading screen is up, so its bar can show the stage. */
  onLoadProgress: (progress: number) => void = () => {};
  onTerrainStalled: (stalled: boolean) => void = () => {};
  message = '';
  cleanups: (() => void)[] = [];

  car: Car;
  /** the mech's parts (chassis, cabin, arms, shoulder pods): swapped one at a time as upgrades */
  mechLoadout: MechLoadout = (() => {
    const parts = resolveLoadout(loadMechLoadout() ?? undefined);
    return { chassis: parts.chassis.id, cabin: parts.cabin.id, arms: parts.arms.id, shoulders: parts.shoulders.id, paint: parts.paint };
  })();
  combatLayer: VehicleSceneLayer | null = null;
  syncedAt: [number, number] | null = null;
  fps = 0;
  private fpsFrames = 0;
  private fpsStamp = 0;
  featureReadFailures = new Set<string>();
  cachedWater: MapFeature[] = [];
  cachedRoads: MapFeature[] = [];
  cachedLanduse: MapFeature[] = [];
  tilesIngested = false;
  /** Bound the extent of incremental data before the 6 km graph prune can reach it. */
  private snapshotAt: [number, number] | null = null;
  private prunedAt: [number, number] | null = null;
  private coverageAt: [number, number] | null = null;
  /** how many roads / water areas the last full scoop found (the cache may grow past it a while) */
  private scoopRoads = 0;
  private scoopWater = 0;
  focusTime = 0;
  private overlayTime = 0;
  wheelSampleTime = 0;
  private aimScreen: [number, number] | null = null;
  trafficBots: TrafficBot[] = [];
  /** reused by targetVehicles() so the chase tick doesn't allocate every frame */
  targetScratch: TargetVehicle[] = [];
  trafficNetwork = new TrafficRoadNetwork();
  /** where we last asked which side they drive on */
  private sideAskedAt: Position | null = null;
  /** light traffic shared with the players around */
  sharedTraffic!: SharedTraffic;
  mode: 'roam' | 'arena' | 'race' = 'roam';
  get inCombat() { return this.mode === 'arena' || !!this.wanted.fight; }
  eventOffer: MissionKind | null = null;
  /** bounty hunt: the active job (kept across trips), the offer on screen, the fight */
  /** local pin where you drive to take a pending wanted job */
  // ---- multiplayer: other players in the same world (net/NetPlayers)
  players!: NetPlayers;
  /** our police car's lights (F) */
  /** our police lights (F): off by default */
  beaconsOn = false;
  /** Game effects and music, mixed with Web Audio. */
  audio: GameAudio;
  /** The special cars' jobs: fire calls for the fire truck, fares for the taxi, crash and fire (see Jobs) */
  readonly jobs: Jobs = new Jobs(this);
  /** Coins and cash lying about: along the roads and on open fields, out of wrecks, walls and (see Coins) */
  readonly coins: Coins = new Coins(this);
  /** The mission board: the four kinds of start on the map (race, arena, delivery, boxes), their (see Missions) */
  readonly board: Missions = new Missions(this);
  private webbedUntil = 0;
  /** The places on the map from the real data: fuel stations, car services, dealerships, banks (see Places) */
  readonly places: Places = new Places(this);
  /** Cars against cars: who is a target, bumps and rams between them, the hunters' guns, damage (see Combat) */
  readonly combat: Combat = new Combat(this);
  /** Where the car starts: the player's own spot (clicked on the menu map) or a free road near the (see Spawn) */
  readonly spawn: Spawn = new Spawn(this);
  /** Our car against the ground: the wheels planted on the terrain (height, pitch, roll), flying (see Ground) */
  readonly ground: Ground = new Ground(this);
  /** The world coming in: new tiles' roads, water, buildings and places taken into the game a (see WorldFeed) */
  readonly feed: WorldFeed = new WorldFeed(this);
  /** The world as heard each frame, and the trains on the real tracks: our engine and tyres (see SoundScene) */
  readonly sound: SoundScene = new SoundScene(this);
  /** The camera's moves outside the chase itself: the M map from above (in, free pan and zoom (see CameraRig) */
  readonly camera: CameraRig = new CameraRig(this);
  /** the game as its parts see it (see context) */
  private ctx = this.context();
  /** the nitro bar under the speedometer */
  nitro = new Nitro();
  /** the wanted car: the offer, the hunt and the fight (see Wanted) */
  readonly wanted = new Wanted(this.ctx);
  /** the race on now, or being planned (see Race) */
  race = new Race(this.ctx);
  /** the player's own pins on the M map (see CustomPins) */
  pins = new CustomPins(this.ctx);
  /** ports, airports and railway stations: a ticket to any city (see TravelDesk) */
  readonly travel = new TravelDesk(this.ctx);
  /** J: the ramp we put down (see Ramp) */
  rampTool = new Ramp(this.ctx);
  /** the car dealership and the garage swap (see Dealership) */
  readonly dealer = new Dealership(this.ctx);
  /** the fuel station, the car service and the bank: their dialogs and the loan (see Shops) */
  readonly shops = new Shops(this.ctx);
  /** the mission bots at the wheel (see MissionBotDriver) */
  readonly botDriver = new MissionBotDriver(this.ctx);
  private emergency = new EmergencyResponse(this);
  /** bank jobs, hijacks and the police after us (see Heist) */
  crime = new Heist(this.ctx);
  /** the Howler's and the Batmobile's cable (see Hauler) */
  hauler = new Hauler(this.ctx);
  /** the saucer's beam: takes the car under it up */
  tractor = new TractorBeam(this.ctx);
  /** the saucer's cloak: RMB held burns the nitro bar and the saucer goes out of sight */
  saucerCloak = new Cloak();
  /** our saucer wholly out of sight: nobody aims at it */
  playerHidden() { return this.isSaucer() && this.saucerCloak.hidden(performance.now() / 1000); }
  /** the invaders' saucer's beam (Missions drives it): it takes the cars of the city up, as ours does */
  ufoBeam = new TractorBeam(this.ctx, {
    source: () => {
      const pose = this.board.invasion?.pose;
      return pose ? { position: pose.position, altitude: pose.altitude - UFO_HALF_HEIGHT } : { position: this.vehicle.position, altitude: -Infinity };
    },
    reach: UFO_BEAM_RADIUS,
    pilot: () => this.playerHidden() || this.copterDodging || this.combat.dying || this.ground.plunge ? null : {
      id: 'player', car: this.car, position: this.vehicle.position, heading: this.vehicle.heading, altitude: this.altitude,
    },
    taken: car => this.say(t('invasion.abducted', { car: vehicleName(car) }), true),
    // a car it threw comes down: wrecked where it lands, and whoever is under it with it
    crashed: (id, at, height) => {
      this.combatLayer?.strikeUfo(at, height - 1, height + 4, 9);
      this.combatLayer?.damageTarget(id, 1e6, false);
      if (metersBetween(at, this.vehicle.position) < UFO_THROWN_HITS && Math.abs(height - this.altitude) < 12 && !this.evadesProjectiles()) this.combat.damagePlayer(UFO_THROWN_DAMAGE, 240);
    },
  });
  /** us on the map (M): a dot with an arrow along our heading */
  private selfMarker: MapMarker | null = null;
  /** a new language: every map label and marker title says it again */
  private offLang: () => void;
  /** trains and trams on the real tracks */
  rails = new RailNetwork();
  trainTraffic = new TrainTraffic(this.rails);
  trainLayer: ReturnType<typeof trainsLayer> | null = null;
  // Store the fraction so a vehicle swap never rounds or changes health.
  private playerHealthRatio = 1;
  get playerMaxHp() { return this.car.maxHp; }
  get playerHp() { return this.playerHealthRatio * this.playerMaxHp; }
  set playerHp(hp: number) { this.playerHealthRatio = Math.max(0, Math.min(1, hp / this.playerMaxHp)); }
  eventIndicatorLayer: HTMLElement | null = null;
  onEventOffer: (offer: EventOffer | null) => void = () => {};
  /** The result dialog is up, so a rescue move waits until it closes. */
  private resultOpen = false;
  private resultListener: (result: EventResult | null) => void = () => {};
  /** Where to put the car once the result dialog is dismissed. */
  private pendingDrop: Position | null = null;
  onEventResult: (result: EventResult | null) => void = (result) => {
    this.resultOpen = result != null;
    if (!result) this.pendingDrop = null;
    this.resultListener(result);
  };

  setResultListener(fn: (result: EventResult | null) => void) {
    this.resultListener = fn;
  }

  showingResult() { return this.resultOpen; }

  /** Remember a move. It happens when the result dialog closes, so that place's own dialog does not cover the outcome. */
  queueDrop(position: Position) {
    this.pendingDrop = [position[0], position[1]];
  }

  /** The result dialog was dismissed. */
  finishResult() {
    this.resultOpen = false;
    const at = this.pendingDrop;
    this.pendingDrop = null;
    if (at && this.driving) this.placeCarAt(at);
    else this.combatLayer?.restorePlayer();
  }
  /** fuel gauge data, ~10 times a second */
  onFuel: (fuel: FuelHud) => void = () => {};
  /** multiplayer: who is online (twice a second), chat lines, the connection's state */
  onOnline: (players: OnlinePlayer[]) => void = () => {};
  onChat: (line: ChatLine) => void = () => {};
  onNetNotice: (notice: NetNotice) => void = () => {};
  /** the tank ran dry and the car stopped: show the tow-truck dialog */
  onFuelOut: (out: boolean) => void = () => {};
  fuel!: FuelTank;
  fuelLayer: ReturnType<typeof fuelStationsLayer> | null = null;
  /** Category chips + world plaques: only while the M map is open. */
  onMapView: (open: boolean) => void = () => {};
  mapScale: ReturnType<typeof measureMapScale> = null;
  private mapViewUi = false;
  /** throttle M-map plaque rebuilds (were every frame → ~20 FPS) */
  mapLabelsAt = 0;
  mapLabelsAtPos: [number, number] | null = null;
  private fuelOut = false;
  private refuelling = false;
  /** after a purchase: React keeps the menu car index in sync */
  onCarBought: (car: Car) => void = () => {};
  private offeredService: string | null = null;
  /** cars we own: bought ones pile up here, none is sold back */
  private garage = new Set<string>();
  private earnedTransport = new Set<string>();
  /** key M: camera rises straight up for a ~2 × 2 km view from above (0 chase … 1 overview) */
  overview = 0;
  overviewTarget = 0;
  /** once overview is open: pan/zoom freely; blend back from here when closing */
  overviewFree = false;
  overviewLeave: { center: [number, number]; zoom: number } | null = null;
  /** the menu camera to return to after the view from above */
  menuView: { center: [number, number]; zoom: number; pitch: number; bearing: number } | null = null;

  /** Driving map mode (M): inspect the city, no gun. */
  mapInspecting() {
    return this.driving && (this.overviewTarget > 0 || this.overview > 0.4);
  }

  private carry: PlayerCarry | null = null;
  private pendingSpawnRoad: { position: Position; roadAltitude?: number; roofAltitude?: number } | null = null;

  private releaseStartupCars?: () => void;

  /** Prepare every vehicle, starting with the current one and the garage: the drive waits for them all (shop and traffic too). */
  preloadStartupModels() {
    const layer = this.combatLayer;
    if (!layer) return;
    // (asked for before the run is read in: its garage is still in the carry)
    const owned = this.runReady || !this.carry ? this.garage
      : new Set(ownedVehicles(this.carry.garage ?? [], this.carry.earnedTransport ?? []));
    const garage = carsConfig.filter(car => car.id !== this.car.id && owned.has(car.id));
    const shop = carsConfig.filter(car => car.id !== this.car.id && !owned.has(car.id) && isShopCar(car.id));
    const near = [this.car, ...garage.sort(compareFleet), ...shop.sort(compareFleet)];
    // Service vehicles outside the shop also need their full models on approach.
    const queued = new Set(near.map(car => car.id));
    for (const car of roadTraffic) if (!queued.has(car.id)) near.push(car);
    this.releaseStartupCars = holdStartup(layer.warmCars(near, roadTraffic, 1 + garage.length), { required: true, share: () => layer.warmShare() });
  }
  /** Every vehicle is prepared. */
  vehiclesReady() { return startupAssetsReady(true); }
  /** Driving off now meets no loads: the vehicles are in, and the streets round the chosen spot. */
  driveReady() { return this.vehiclesReady() && this.map.detailShare(this.spawn.getSpawnPosition()) >= 0.999; }
  /** 0…1: how far both have come. */
  driveShare() { return Math.min(startupAssetsShare(), this.map.detailShare(this.spawn.getSpawnPosition())); }
  get money() { return this.playerMoney; }
  /** where the run (re)started: saved coins without a place come back once we leave it */
  collectedFrom: Position | null = null;
  /** the menu's picture stands over the city: nothing of it is drawn meanwhile */
  covered = false;
  /** a trip by ticket: the drive begins the moment the city shows, with no map to choose a spot on */
  private straightIn = false;
  get arriving() { return this.straightIn; }
  set arriving(value) {
    this.straightIn = value;
    // with a landing map ahead the loader leaves the detail for the spot picked on it
    this.map.world.startFullRadius = value ? Infinity : 0;
  }
  /** true once the run's purse/coins/hp are in place — before that a snapshot would wipe the save */
  runReady = false;
  /** the run's purse/coins/hp have been applied (see runReady) */
  get runStarted() { return this.runReady; }
  playerMoney = 0;
  get booted() { return this.mapShown; }
  private aimingFire = false;
  /** LMB: drag to look around; hold still to aim/fire (no permanent reticle). */
  lookPointer: number | null = null;
  lookOrigin: { x: number; y: number } | null = null;
  lookDragging = false;
  mouseSkyEdge = 0;
  /** the city chosen (Ground: out at sea with no land known, back to its centre) */
  readonly city: City;
  constructor(el: HTMLElement, city: City, car: Car, settings: Settings, private hud: (speed: number, distance: number, fps: number, participants: HudParticipant[]) => void, private status: (s: string, toast?: boolean) => void, private aimHud: (x: number, y: number, visible: boolean, firing?: boolean) => void, carry: PlayerCarry | null = null) {
    this.city = city;
    this.fuel = new FuelTank(car.fuel);
    this.carry = carry;
    // Reload mid-drive: pin spawn so the first setTargetVehicles keeps money/hp/coins.
    if (carry?.at) this.spawn.customSpawn = { ...carry.at, position: [...carry.at.position] };
    // Drop leftover worldwide hunts — bounties are local (≤ 10 km) now.
    if (this.wanted.bounty) {
      const at = this.wanted.bounty.spot ?? this.wanted.bounty.place.coords;
      if (kilometres(city.coords, at) > BOUNTY_RANGE_KM) {
        this.wanted.bounty = null;
        saveBounty(null);
      }
    }
    this.host = el;
    el.style.opacity = '0';
    this.bootAt = performance.now();
    this.settings = settings;
    this.car = car;
    const startAt = carry?.at;
    this.vehicle = new VehicleController(startAt?.position ?? city.coords, startAt ? startAt.heading * 180 / Math.PI : city.heading);
    // S: stop first, a second press backs up
    this.vehicle.stopBeforeReverse = true;
    this.combat.healthMeters = new HealthMeters(el);
    const engine = this;
    this.players = new NetPlayers({
      host: el,
      view: { viewSize: () => this.map.viewSize(), project: (point) => this.map.project(point), getBearing: () => this.map.getBearing() },
      get vehicle() { return engine.vehicle; },
      layer: () => this.combatLayer ?? null,
      car: () => this.car,
      altitude: () => this.altitude,
      lean: () => ({ pitch: this.modelPitch, roll: this.modelRoll }),
      walker: () => {
        if (this.isSpider()) return this.spiderMotion();
        if (this.isDino()) return { airborne: this.ground.airborne, crouch: this.ground.dinoCrouch };
        if (this.isDragon()) return this.dragonMotion();
        if (this.isWorm()) return { airborne: false, crouch: this.worm.rear,
          worm: { under: this.worm.under, seq: this.worm.seq, peek: this.worm.peek, peekSeq: this.worm.peekSeq,
            flipSeq: this.worm.flipSeq, archQ: this.worm.arch?.q, slam: this.worm.slam, slamSeq: this.worm.slamSeq, swipeSeq: this.worm.swipeSeq } };
        if (this.isMech()) return { airborne: this.ground.airborne, crouch: 0, boost: this.vehicle.boost,
          jetUp: this.vehicle.jetUp, strafe: this.vehicle.strafe, shield: this.shieldOn || undefined };
        if (this.timeMachineFlight) return { airborne: true, crouch: 0, boost: this.timeMachineThrust() };
        if (this.sideRide.angle) return { airborne: false, crouch: 0, sideRoll: this.sideRide.angle };
      },
      driving: () => this.driving,
      mapView: () => this.mapInspecting(),
      busy: () => this.mode !== 'roam' || this.wanted.fight,
      canMove: (from, to, heading) => !this.collisions.blocked(from, to, heading, 1, this.altitude) && !this.water.resolve(from, to, heading, 1, this.ground.onBridgeDeck(to, this.altitude)).stopped,
      online: (list) => this.onOnline(list),
      chat: (line) => this.onChat(line),
      notice: (notice) => this.onNetNotice(notice),
      hitBy: (name, damage, from, lightning) => this.combat.hitByPlayer(name, damage, from, lightning),
      hp: () => this.playerHp,
      bumped: (damage) => this.combat.damagePlayer(damage, 180),
      news: (text) => this.say(text, true),
      traffic: (from, cars) => this.sharedTraffic.receive(from, cars),
      trafficHit: (id, from, damage, lightning) => this.sharedTraffic.hitByOther(id, from, damage, lightning),
      trafficTaken: (id) => this.sharedTraffic.takenByOther(id),
      missionsClaimed: (ids, reset) => this.board.receiveClaims(ids, reset),
      missionsOpen: (ids) => this.board.receiveOpen(ids),
      trains: (cars, at) => this.trainTraffic.receive(cars, at),
      worldDamaged: (changes) => {
        // shots, bursts and window fires are the vehicle layer's; marks, glass, trees and props the map's
        const damage: WorldDamage[] = [];
        for (const change of changes) {
          if (isEffect(change)) this.combatLayer?.showRemoteEffect(change);
          else damage.push(change);
        }
        if (damage.length) this.map.receiveDamage(damage);
      },
    });
    this.trainTraffic.sendAction = (id, index, action, at) => this.players.trainAction(id, index, action, at);
    this.sharedTraffic = new SharedTraffic({
      network: this.trafficNetwork,
      vehicle: { get position() { return engine.vehicle.position; }, get heading() { return engine.vehicle.heading; },
        get speed() { return engine.vehicle.speed; }, get length() { return engine.car?.length; } },
      missionCars: () => this.trafficBots.filter(bot => this.combatLayer?.isTargetAlive(bot.id) !== false),
      driving: () => this.driving && !this.paused,
      layer: () => this.combatLayer,
      myId: () => this.players.id(),
      others: () => this.players.others(),
      send: (cars) => this.players.sendTraffic(cars),
      hit: (id, damage, lightning) => this.players.hitTraffic(id, damage, lightning),
      city: {
        ground: (at, altitude) => this.map.waterLevelAt(at) != null && !this.map.isDeckAt(at, altitude) ? null : this.map.groundAt(at, altitude),
        water: at => this.map.waterLevelAt(at) != null,
        ford: (at, altitude, maxDepth) => {
          if (this.map.waterLevelAt(at) == null || this.map.isDeckAt(at, altitude)) return null;
          const depth = this.water.depthAt(at);
          const level = this.map.waterLevelAt(at);
          if (depth == null || level == null || depth > maxDepth) return null;
          return level - depth;
        },
        roof: at => this.map.world.roofAt(at[0], at[1], this.map.exaggeration),
        wall: (from, to, altitude, toAltitude = altitude) => this.map.world.raycastBuildings(from, altitude, to, toAltitude, this.map.exaggeration),
        breakProps: (from, to, altitude) => { this.map.knockDown(from, to, altitude, 5.2, 23); },
      },
      raidReward: () => {
        this.playerMoney += CITY_RAIDER_REWARD;
        this.say(`+${formatNumber(CITY_RAIDER_REWARD)} 🪙`, true);
      },
      raidHit: (damage, web, source) => {
        if (!this.driving || this.paused || this.approachFrom || this.evadesProjectiles()) return;
        if (web) this.webbed(performance.now(), web);
        else this.combat.damagePlayer(damage, 240, undefined, source);
      },
      altitude: () => this.altitude,
      extras: () => this.responseTraffic(),
      hitExtra: (id, damage, lightning) => {
        this.board.raiderAttacked(id);
        if (this.combatLayer?.damageTarget(id, damage) && lightning) this.combatLayer.shock(id);
      },
      provoke: (id) => this.combat.provoke(id),
      canPark: (at, heading) => !this.collisions.blocked(at, at, heading, 1, this.map.groundAt(at) ?? -Infinity)
        && !this.water.covers(at, this.ground.onBridgeDeck(at, this.altitude)),
      roadAt: (at, hint) => this.map.groundAt(at, hint),
      hitWalls: (from, to, heading, altitude) => this.collisions.resolve(from, to, heading, 1, { ground: altitude ?? -Infinity }),
      sightBlocked: (from, to) => this.collisions.sightBlocked(from, to),
      lots: () => [...this.places.parkingLots.values()].filter((lot) => metersBetween(lot, this.vehicle.position) < 600),
      policeStands: () => this.places.policeStands(),
      militaryStands: () => this.places.militaryStands(),
      canStandPlane: (at, heading) => {
        // our collision set reaches only a few hundred metres: ask the houses round the stand itself
        const walls = new BuildingCollisions();
        walls.update(at, this.map.world.buildingsNear(at, 30, this.map.exaggeration));
        return !walls.blocked(at, at, heading) && !this.water.covers(at, false);
      },
      take: (id) => this.players.takeTraffic(id),
    });
    this.renderVehicle.reset(this.vehicle);
    // Intro / reload: centre on the kept spot (or the city) so the map warms calmly there.
    const bootHeadingDeg = startAt ? startAt.heading * 180 / Math.PI : city.heading;
    this.bearing = bootHeadingDeg;
    this.map = new ThreeMap({
      container: el,
      center: startAt?.position ?? city.coords,
      cityCenter: city.coords,
      zoom: 16.8,
      pitch: 57,
      bearing: bootHeadingDeg - 25,
      starting: true,
      maxPitch: cameraConfig.maxPitch,
      dem: mapConfig.dem.tiles[0],
      region: city.country,
    });
    this.map.applyRich(graphicsQuality(this.settings.quality, window.devicePixelRatio || 1).rich);
    // Both subscribe to global events. A refused WebGL context must leave no listeners.
    this.audio = new GameAudio();
    this.offLang = onLangChange(() => this.relabel());
    const reportWorldDamage = this.players.worldDamage.bind(this.players);
    this.map.onDamage = reportWorldDamage;
    this.map.world.onDamage = reportWorldDamage;
    this.map.on('tile', event => {
      // gameplay data (roads, water, stations…) is read around the car: a tile arriving far
      // away (the map view streams many) is no reason to read it all again
      if (typeof event.tile !== 'string' || !this.feed.nearCar(event.tile)) return;
      // queue just this tile — full features() scoop on every upload was the hitch after M toggles
      if (this.feed.needsIngest(event.tile)) this.feed.pendingIngest.add(event.tile);
      this.collisionDirty = true;
    });
    this.map.on('error', () => this.say(t('status.mapError')));
    this.map.on('glassbreak', (event) => this.audio.glassBreak(event.point as Position, event.cracked === true));
    // a felled tree now and then drops a coin
    this.map.on('topple', (event) => {
      const point = event.point as [number, number] | undefined;
      if (point && this.driving && !this.purgatory && Math.random() < 0.3) this.coins.dropCoins(point, 1);
    });
    // key T: a tap back to local time, a hold runs the clock on, in our world only; tell the player the time
    // Alt+T: the season (trees), also only for this player
    this.map.on('seasonmode', (event) => {
      const season = event.season as 'spring' | 'summer' | 'autumn' | 'winter';
      const name = t(`seasonName.${season}`);
      this.say(event.mode === 'real' ? t('season.real', { name }) : t('season.set', { name }), true);
    });
    this.map.on('timemode', (event) => {
      // a preset comes from a double tap of T (the check stands set them too, with no messages shown)
      const { mode } = event;
      if (mode === 'real' || mode === 'held' || mode === 'morning' || mode === 'day' || mode === 'evening' || mode === 'night') {
        this.say(t(`time.${mode}`, { clock: String(event.clock ?? '') }), true);
      }
    });
    this.map.on('load', () => {
      if (this.disposed) return;
      this.mapLoaded = true;
      this.fuelLayer = fuelStationsLayer();
      this.map.addLayer(this.fuelLayer);
      this.map.addLayer(landmarksLayer());
      this.trainLayer = trainsLayer();
      this.map.addLayer(this.trainLayer);
      const layer = this.trainLayer;
      this.trainTraffic.carLength = (trainId, index, kind) => layer.carLength(trainId, index, kind);
      this.combatLayer = vehicleLayer(
        this.car,
        this.renderVehicle,
        () => this.ufoBeam.pilotAltitude ?? this.flightDrawAltitude ?? this.altitude,
        () => this.modelPitch,
        () => this.modelRoll,
        (text) => this.say(text),
        (cam, camAlt, ground, groundAlt, mark, holeScale, scorch, bullets, treeForce) => {
          const hit = this.map.raycastBuildings(cam, camAlt, ground, groundAlt, mark, holeScale, scorch, bullets, treeForce);
          if (mark && hit) this.crime.bankShot(hit.point);
          return hit;
        },
        (point, altitude, scale, scorch) => this.map.markGround(point, altitude, scale, scorch),
        (from, fromAlt, to, toAlt) => this.ground.trainShot(from, fromAlt, to, toAlt),
        () => this.isDragon() ? this.dragonMotion() : this.spiderMotion(),
        () => ({
          crouch: this.ground.dinoCrouch, airborne: this.ground.airborne,
          canAttack: this.driving && !this.paused && !this.approachFrom && !this.mapInspecting(),
        }),
        () => this.timeMachineThrust(),
        () => this.wormMotion(),
        () => this.carAirRoll.angle,
        () => this.parachuteSize,
        (p, altitude) => this.ground.bedAt(p, altitude),
        () => this.hunterMotion(),
        this.sideRide,
      );
      this.combatLayer.onRemoteHit = (id, lightning) => {
        const hit = this.players.shot(id, lightning);
        if (hit) this.emergency.recordPlayerHit(performance.now());
        return hit;
      };
      this.combatLayer.onPlayerShot = propertyHit => this.emergency.recordPlayerShot(performance.now(), propertyHit);
      this.combatLayer.onTargetHit = (id, damage, lightning) => {
        const now = performance.now();
        this.emergency.recordPlayerHit(now);
        this.board.raiderAttacked(id);
        this.combat.provoke(id);
        this.sharedTraffic.ourHit(id, damage, lightning);
        const hp = this.combatLayer?.targetHp(id);
        if (hp != null && hp > 0 && damage >= hp) this.emergency.recordPlayerWreck(id, now);
        this.crime.shotParked(id, hp != null && hp > damage);
      };
      this.combatLayer.onCarShove = (id, push, hit, kind) => this.combat.shotCar(id, push, hit, kind);
      this.combatLayer.onTrainCoin = (point, altitude) => { if (!this.purgatory) this.coins.trainCoin(point, altitude); };
      this.combatLayer.onShotCoins = (from, fromAlt, to, toAlt) => { if (!this.purgatory) this.coins.shotCollectCoins(from, fromAlt, to, toAlt); };
      this.combatLayer.onFireWindowOut = (left) => this.jobs.onFireWindowOut(left);
      this.combatLayer.onWorldEffect = reportWorldDamage;
      this.combatLayer.onShot = (kind, at, gunMass) => {
        this.shotHeard(kind, at);
        if (kind === 'rocket') this.audio.explosion(at ?? null);
        else if (kind === 'dragonDeathBlast') this.audio.explosion(at ?? null, true);
        else if (kind === 'fireballBlast') this.audio.fireballBlast(at ?? null);
        // a rocket into a wall or the ground: nothing there to blow up but the warhead
        else if (kind === 'impact') this.audio.impact(at ?? null);
        // into the water: only a plop (gunMass carries the size of the blast it spared)
        else if (kind === 'splash') this.audio.splashAt(at ?? null, gunMass);
        // something else's launch out in the world: heard from where it is
        else if (at && (kind === 'launch' || kind === 'jetLaunch' || kind === 'fireball')) this.audio.launchAt(at, kind);
        else if (kind === 'roar') this.audio.dinoRoar();
        else if (kind === 'dragonRoar' || kind === 'dragonRearRoar' || kind === 'dragonSpiralRoar') {
          // (the fire spiral's roar lasts its breath and its circle, and stops with it)
          if (kind === 'dragonSpiralRoar') this.audio.dragonRoar(at ?? null, (DRAGON_SPIRAL_LEAD_MS + DRAGON_SPIRAL_MS) / 1000, 'spiral');
          else if (kind === 'dragonRearRoar') this.audio.dragonRoar(at ?? null, DRAGON_REAR_ROAR_MS / 1000, 'rear');
          else this.audio.dragonRoar(at ?? null);
          // the enemy dragon's roar: the ground shakes under the player, harder the nearer it is
          if (at) this.roarQuake(metersBetween(this.vehicle.position, at));
        }
        // a tail strike's roar: short, under a second, and no shaking of the ground
        else if (kind === 'dragonTailRoar') this.audio.dragonRoar(at ?? null, DRAGON_TAIL_ROAR_S, 'tail');
        else if (kind === 'dragonRearVolley') this.audio.dragonRearVolley(at ?? null);
        else if (kind === 'wormRoar') this.audio.wormRoar();
        else if (kind === 'gun') this.audio.machineGun(gunMass ?? this.car.mass, at ?? null);
        else this.audio.shot(kind);
      };
      let lastPose = -1;
      let walls: ReturnType<ThreeMap['world']['footWalls']> | undefined;
      this.combatLayer.setRoofs((point, ceiling, radius) => this.collisions.supportAt(point, ceiling, radius),
        (from, to, altitude, pose) => {
          if (!walls || pose !== lastPose) {
            walls = this.map.world.footWalls(from, this.map.exaggeration);
            lastPose = pose;
          }
          return this.climbWall(from, to, altitude, walls);
        });
      // a rocket going off by the line knocks the train there off its rails
      this.combatLayer.onBlast = (point, altitude, reach) => { this.ground.trainImpact(point, altitude, reach, 'blast'); };
      this.combatLayer.onTrainImpact = (point, altitude, reach, action) => this.ground.trainImpact(point, altitude, reach, action);
      this.combatLayer.onTrackHoles = holes => this.trainTraffic.setTrackHoles(holes);
      this.trainTraffic.trackAltitude = (point, id, lead) =>
        this.map.groundAt(point, this.trainLayer?.carAltitude(id, lead) ?? null);
      this.combatLayer.onEnemyRocketHit = (damage) => {
        if (this.mode === 'arena' && !this.paused) this.combat.projectileHit(damage);
      };
      this.combatLayer.onStomp = (strength, kick, wet) => {
        if (wet) this.audio.wadeStep(strength);
        else this.audio.stomp(strength);
        // every step of thirty tonnes nudges the camera a little; a T-rex's stamp (its own or one near) jolts it, once, no rattle
        if (!kick) this.shake = Math.max(this.shake, 0.1 * strength);
        if (kick) this.stampImpact = { at: performance.now(), strength: STAMP_KICK * kick };
      };
      this.combatLayer.onDragonTouchdown = (at) => {
        const distance = at ? metersBetween(this.vehicle.position, at) : 0;
        const strength = Math.max(0, 1 - distance / 1200) * DRAGON_TOUCHDOWN_KICK;
        if (strength <= 0) return;
        const now = performance.now();
        this.dragonImpact = { at: now, strength };
        this.dragonEcho = { at: now + DRAGON_TOUCHDOWN_ECHO_MS, strength: strength * DRAGON_TOUCHDOWN_ECHO };
      };
      this.combatLayer.onLizardStep = (onWall, wet) => {
        if (!this.driving || this.paused || this.approachFrom || this.mapInspecting()) return;
        // (four feet slap the water a dozen times a second: one swish now and then is enough)
        if (wet) { if (performance.now() - this.swimSoundAt > 160) { this.swimSoundAt = performance.now(); this.audio.wadeStep(0.3); } }
        else this.audio.lizardStep(onWall);
      };
      this.combatLayer.setMechLoadout(this.mechLoadout);
      this.combatLayer.onRobotContact = (voice, at) => {
        if (this.driving && !this.paused && !this.approachFrom) this.audio.robotContact(voice, at);
      };
      this.combatLayer.onDragonArrival = at => {
        if (this.driving && !this.paused && !this.approachFrom) this.audio.dragonLine('arrival', at);
      };
      this.combatLayer.onDragonAttack = at => {
        if (this.driving && !this.paused && !this.approachFrom) this.audio.dragonLine('attack', at);
      };
      this.combatLayer.onDragonFarewell = at => {
        if (this.driving && !this.paused && !this.approachFrom) this.audio.dragonLine('death', at);
      };
      this.combatLayer.onTargetDestroyed = (id, position, reward = true, dragonRoarSeconds) => {
        if (dragonRoarSeconds == null) this.audio.explosion(position);
        else if (this.driving && !this.paused) this.audio.dragonRoar(position, dragonRoarSeconds);
        const voice = robotVoiceFor(this.car.id);
        if (reward && this.driving && voice) this.audio.robotLine(voice, 'destroyed');
        if (reward && this.driving && this.isDragon()) this.audio.dragonLine('kill');
        if (reward && this.purgatory) this.purgatory.kills++;
        else if (reward && !this.sharedTraffic.raidKilled(id)) this.coins.dropCoins(position);
      };
      this.map.addLayer(this.combatLayer);
      this.applySettings(this.settings);
      this.ready = true;
      this.collisionDirty = true;
      this.say(t('status.placing'));
      // Map click → menu spawn, or (M overview) a custom tracked pin
      this.map.on('click', (e) => {
        const lngLat = e.lngLat as { lng: number; lat: number };
        if (!this.driving && this.mapShown) this.spawn.setSpawnFromClick(lngLat);
        else if (this.mapInspecting()) this.pins.place([lngLat.lng, lngLat.lat]);
      });
    });
    const listen = (target: EventTarget, event: string, fn: EventListener, options?: AddEventListenerOptions) => {
      target.addEventListener(event, fn, options);
      this.cleanups.push(() => target.removeEventListener(event, fn, options));
    };
    // Browsers keep audio locked until a key or a click. The page has had one by now: a city is loaded
    // at the press of a button. Turning the sound on holds the page for 0.2-0.8 s, so it is done here,
    // under the loader: it used to wait for the first key of the drive, with the camera on its way down.
    if (navigator.userActivation?.hasBeenActive) this.audio.unlock();
    listen(window, 'pointerdown', (() => this.audio.unlock()) as EventListener);
    listen(window, 'keydown', ((e: KeyboardEvent) => {
      this.audio.unlock();
      // typing in a field (the city search, the name, the chat): the keys are the text's
      const target = e.target as HTMLElement | null;
      if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement || target?.isContentEditable) return;
      // M-map only while driving — intro camera stays put
      if (e.code === 'KeyM' && !e.repeat && !this.driving) {
        e.preventDefault();
        return;
      }
      if (!this.driving || this.paused) return;
      if (!e.repeat && !this.keys.has(e.code) && !this.mapInspecting()) {
        if (this.fighterAirborne() && (e.code === 'KeyA' || e.code === 'KeyD' || e.code === 'KeyS' || e.code === 'KeyW')) {
          const wasInvulnerable = this.fighterInvulnerable;
          this.fighter.tap(e.code, performance.now());
          if (!wasInvulnerable && this.fighterInvulnerable) {
            this.stopGun();
            this.lastRocketClick = 0;
            this.combatLayer?.setHoldFire(true);
          }
        } else if ((e.code === 'KeyW' || e.code === 'KeyS') && this.isWorm()) {
          this.worm.tap(e.code, performance.now());
        } else if ((e.code === 'KeyA' || e.code === 'KeyD') && this.isCopter()) {
          this.tapCopter(e.code, performance.now());
        } else if ((e.code === 'KeyA' || e.code === 'KeyD') && isWheeledCar(this.car.id)
            && !this.timeMachineFlight && !this.ground.plunge && !this.combat.dying && !this.approaching) {
          this.carAirRoll.tap(e.code, performance.now(), this.ground.airborne);
          if (!this.ground.airborne && !this.carAirRoll.rolling) this.sideRide.tap(e.code, performance.now(), this.vehicle.speed);
        }
      }
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyR', 'Tab', 'KeyM', 'KeyJ', 'KeyE'].includes(e.code)) e.preventDefault();
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) this.keys.add(e.code);
      if (e.code === 'KeyP' && this.purgatory && !e.repeat && !e.ctrlKey && !e.metaKey) {
        this.board.endPurgatory();
        return;
      }
      if (e.code === 'KeyR') this.camera.resetCamera();
      if (e.code === 'KeyJ' && !e.repeat) this.rampTool.begin();
      if (e.code === 'KeyC' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (this.crime.spoils || this.isSpider() && this.spider.climbing) this.say(t('garage.locked'), true);
        else this.dealer.swapCar(e.shiftKey ? -1 : 1);
      }
      // X picks the dragon's special: what RMB held does on the ground
      if (e.code === 'KeyX' && !e.repeat && this.isDragon()) {
        this.dragonSpecial = DRAGON_SPECIALS[(DRAGON_SPECIALS.indexOf(this.dragonSpecial) + 1) % DRAGON_SPECIALS.length];
        this.say(t(`dragon.special.${this.dragonSpecial}`), true);
      }
      // X cycles the mech's primary weapon.
      if (e.code === 'KeyX' && !e.repeat && this.isMech()) {
        const weapon = nextMechArmMode(resolveLoadout(this.mechLoadout).arms.weapon);
        this.setMechPart('arms', weapon);
        this.say(t(`mech.arms.${weapon}`), true);
      }
      if (e.code === 'KeyH' && !e.repeat && !this.fighterAirborne() && !this.hoverFlight() && !(this.isSpider() && this.spider.climbing)) this.crime.tryHijack();
      if (e.code === 'Tab' && !e.repeat) this.combatLayer?.cycleRocketLock();
      if (e.code === 'KeyF' && !e.repeat) { this.beaconsOn = !this.beaconsOn; this.combatLayer?.setBeacons(this.beaconsOn); }
      if (e.code === 'KeyL' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        this.map.toggleHeadlights();
      }
      // G is the horn on cars only; the dragon speaks instead, the rest stay silent.
      if (e.code === 'KeyG' && !e.repeat) {
        if (isWheeledCar(this.car.id)) this.audio.hornOn(true);
        else if (this.isDragon()) this.audio.dragonTaunt();
      }
      if (e.code === 'KeyM' && !e.repeat) this.camera.toggleOverview();
    }) as EventListener);
    listen(window, 'keyup', ((e: KeyboardEvent) => {
      this.keys.delete(e.code);
      this.sideRide.release(e.code);
      if (e.code === 'KeyG') this.audio.hornOn(false);
      if (e.code === 'KeyJ') this.rampTool.commit();
    }) as EventListener);
    const clear = () => {
      this.keys.clear();
      this.fighter.clearTaps();
      this.copterTap = null;
      if (this.copterSwing) this.copterSwing.next = undefined;
      this.copterWater = false;
      this.sideRide.clearInput();
      if (this.rampTool.charging) this.rampTool.commit();
      if (!this.fighterAirborne()) this.vehicle.speed = 0;
      if (this.isFighter()) {
        this.aimScreen = null;
        this.fighterPrevious = { altitude: this.altitude, pitch: this.fighter.pitch, roll: this.fighter.roll };
      }
      this.vehicle.throttle = 0;
      this.last = 0;
      this.accumulator = 0;
      this.renderVehicle.reset(this.vehicle);
      this.dragging = false;
      this.lookPointer = null;
      this.lookOrigin = null;
      this.lookDragging = false;
      this.mouseSkyEdge = 0;
      this.aimingFire = false;
      this.combatLayer?.setFiring(false);
      this.combatLayer?.dinoSecondaryUp(true);
      this.shieldPressAt = this.cloakPressAt = null;
      this.wormPressAt = null;
      this.stopRoofBurst();
      this.combatLayer?.setAim(null);
      this.aimHud(0, 0, false, false);
    };
    listen(window, 'blur', clear);
    listen(document, 'visibilitychange', clear);
    this.cleanups.push(this.feed.bootClock.watch());
    this.bindPointerControls(el, listen);
    (window as unknown as { __cityRider?: GameEngine }).__cityRider = this; // console debugging
    this.frame = requestAnimationFrame(this.tick);
  }

  private bindPointerControls(el: HTMLElement, listen: (target: EventTarget, event: string, fn: EventListener, options?: AddEventListenerOptions) => void) {
    listen(el, 'contextmenu', (e) => e.preventDefault());

    // HUD overlays are siblings of the map, so listen on their shared shell.
    const gameShell = el.closest('.game-shell') ?? el;
    const canOrbit = () => this.driving && !this.paused && !this.approachFrom && !this.mapInspecting();
    // A mouse sends pointerdown only for the first button. Also listen for a
    // wheel press during another action, and suppress browser autoscroll.
    listen(el, 'mousedown', ((e: MouseEvent) => {
      if (e.button !== 1 || !canOrbit()) return;
      e.preventDefault();
      this.dragging = true;
      this.mouseSkyEdge = 0;
    }) as EventListener);
    listen(el, 'auxclick', ((e: MouseEvent) => {
      if (e.button === 1 && canOrbit()) e.preventDefault();
    }) as EventListener);
    const canUseSecondary = (target: EventTarget | null) =>
      this.driving && !this.paused && !this.approachFrom && !this.mapInspecting() && (this.isWalker() || this.isFighter() || this.isSpider() || this.isSaucer() || this.isTank() || this.isCopter() || this.isWorm())
      && !(target instanceof Element && target.closest('input, textarea, select, [contenteditable], [role="dialog"]'));
    listen(gameShell, 'contextmenu', (e) => {
      if (canUseSecondary(e.target)) e.preventDefault();
    });
    // mousedown also receives a right click made while the left button is held.
    listen(gameShell, 'mousedown', ((e: MouseEvent) => {
      if (e.button !== 2 || !canUseSecondary(e.target) || this.fighterInvulnerable) return;
      const bounds = el.getBoundingClientRect();
      const x = e.clientX - bounds.left;
      const y = e.clientY - bounds.top;
      this.aimScreen = [x, y];
      this.updateAim(this.car.id === SPIDER_ID ? SPIDER_WEB_RANGE + 100 : this.isSaucer() ? 1500 : undefined);
      if (this.car.id === POLICE_COPTER_ID) {
        this.copterWater = true;
        this.aimHud(x, y, true, true);
        return;
      }
      if (this.car.id === BATTLE_TANK_ID) {
        // the battle tank: its roof gun fires while RMB is held, a click at least a short burst
        this.roofGunPress();
        this.aimHud(x, y, true, this.aimingFire);
        return;
      }
      if (this.hasShield()) {
        // the mech: held, the shield; a click fires a rocket on release (shieldTap),
        // so holding for the shield no longer lets a rocket go first
        this.shieldPressAt = performance.now();
        this.shieldRaisedThisPress = false;
        this.aimHud(x, y, true, this.aimingFire);
        return;
      }
      if (this.car.id === SPIDER_ID) {
        this.hauler.click();
        this.aimHud(x, y, true, this.aimingFire);
        return;
      }
      if (this.isSaucer()) {
        // the saucer: held, the cloak (stepHover); a click lets ball lightning go on release
        this.cloakPressAt = performance.now();
        this.aimHud(x, y, true, this.aimingFire);
        return;
      }
      if (this.isWorm()) {
        // the worm: held, it goes under the ground as it crawls, let go it comes out (stepWorm);
        // standing on its end a press slams its jaws down, flat on the ground a tap snaps it into a C
        this.wormPressAt = performance.now();
        this.wormTap = !this.worm.under && !this.worm.standing && this.worm.rear < 0.9;
        if (!this.worm.under && !this.wormTap) this.worm.slamSoon(this.vehicle);
        this.aimHud(x, y, true, this.aimingFire);
        return;
      }
      if (this.isDragon()) {
        // In the air: the tail down under it. On the ground: a click strikes with the tail to the
        // sight's side (on release); held a while, it rears up on its hind legs and roars.
        if (this.dragonFlight.airborne) this.combatLayer?.dragonTail(1, true);
        else {
          this.audio.prepareVoice();
          if (this.pendingTail != null) window.clearTimeout(this.pendingTail);
          this.pendingTail = window.setTimeout(() => {
            this.pendingTail = null;
            if (!this.driving || this.dragonFlight.airborne || this.dragonSpin > 0) return;
            if (this.dragonSpecial === 'spiral') { if (this.combatLayer?.dragonSpiral()) this.dragonSpin = Math.PI * 2; }
            else if (this.combatLayer?.dragonRear()) this.dragonRearUntil = performance.now() + DRAGON_REAR_MS;
          }, DRAGON_REAR_HOLD_MS);
        }
        this.aimHud(x, y, true, this.aimingFire);
        return;
      }
      if (this.isDino()) {
        // A press or a hold fires the eye lasers; a double click empties both rocket pods.
        const now = performance.now();
        const double = this.lastRocketClick > 0 && now - this.lastRocketClick < ROCKET_DOUBLE_CLICK_MS;
        if (double) {
          this.combatLayer?.dinoSecondaryUp();
          this.combatLayer?.fireRockets(true);
          this.lastRocketClick = 0;
        } else {
          this.combatLayer?.dinoSecondaryDown();
          this.lastRocketClick = now;
        }
        this.aimHud(x, y, true, this.aimingFire);
        return;
      }
      if (this.car.id === LIZARD_ID) {
        // A click lays a mine once the double-click window has passed; a double click sets every
        // mine off and lays none (its first click no longer drops one under us).
        const now = performance.now();
        const double = this.pendingMine != null && now - this.lastRocketClick < ROCKET_DOUBLE_CLICK_MS;
        if (this.pendingMine != null) { window.clearTimeout(this.pendingMine); this.pendingMine = null; }
        if (double) {
          this.combatLayer?.detonateMines();
          this.lastRocketClick = 0;
        } else {
          this.lastRocketClick = now;
          this.pendingMine = window.setTimeout(() => { this.pendingMine = null; if (this.driving) this.combatLayer?.layMine(); }, ROCKET_DOUBLE_CLICK_MS);
        }
        this.aimHud(x, y, true, this.aimingFire);
        return;
      }
      // The fighter keeps the click chain open for its second salvo.
      const now = performance.now();
      const double = this.lastRocketClick > 0 && now - this.lastRocketClick < ROCKET_DOUBLE_CLICK_MS;
      const queued = this.combatLayer?.fireRockets(double);
      this.lastRocketClick = queued && (!double || this.isFighter()) ? now : 0;
      this.aimHud(x, y, true, this.aimingFire);
    }) as EventListener, { capture: true });
    const releasePrimary = () => {
      if (this.isFighter() && this.aimingFire) this.stopGun();
      if (this.lookPointer == null) return;
      const tap = this.isDino() && this.aimingFire && !this.lookDragging;
      this.endLookPointer(false);
      if (tap) this.combatLayer?.dinoPrimaryUp();
    };
    listen(window, 'mouseup', ((e: MouseEvent) => {
      if (e.button === 1) this.dragging = false;
      // Releasing LMB while another mouse button stays down sends no pointerup.
      if (e.button === 0 && (e.buttons & 6)) releasePrimary();
      if (e.button === 2) this.combatLayer?.dinoSecondaryUp();
      if (e.button === 2) {
        if (this.copterWater) {
          this.copterWater = false;
          if (this.aimScreen) this.aimHud(...this.aimScreen, true, this.aimingFire);
        }
        this.roofHeld = false;
        // a click's burst runs its length out
        if (this.roofBurst == null) this.combatLayer?.setRoofGun(false);
      }
      if (e.button === 2 && this.shieldPressAt != null) {
        this.shieldPressAt = null;
        if (!this.shieldRaisedThisPress && this.driving && this.hasShield()) this.shieldTap();
      }
      if (e.button === 2 && this.wormPressAt != null) {
        const tap = this.wormTap && performance.now() - this.wormPressAt < WORM_DIG_HOLD_MS;
        this.wormPressAt = null;
        if (this.driving && this.isWorm()) {
          if (tap) this.worm.bodySwipe();
          else if (this.worm.under && !this.worm.exitOk) this.say(t('worm.blocked'));
        }
      }
      if (e.button === 2 && this.cloakPressAt != null) {
        const click = performance.now() - this.cloakPressAt < SHIELD_HOLD_MS;
        this.cloakPressAt = null;
        if (click && this.driving && !this.paused && this.isSaucer()) {
          this.updateAim(1500);
          this.combatLayer?.fireLightning();
        }
      }
      if (e.button === 2 && this.pendingTail != null) {
        // the dragon's RMB let go before it reared: a tail strike, the tail sweeping the sight's side
        // as the body swings the other way about (one at a time: a strike under way ignores the click)
        window.clearTimeout(this.pendingTail);
        this.pendingTail = null;
        const side = this.aimSide();
        if (this.driving && this.isDragon() && !this.dragonFlight.airborne && this.combatLayer?.dragonTail(side)) this.dragonTurn = -side * Math.PI / 2;
      }
    }) as EventListener, { capture: true });

    const pressPointer = (e: PointerEvent) => {
      // M-map: leave the pointer to ThreeMap pan/zoom — no reticle, no orbit.
      if (!canOrbit()) return;
      if (e.button === 1 && e.pointerType === 'mouse') {
        el.setPointerCapture(e.pointerId);
        return;
      }
      if (this.isFighter()) {
        if (e.button === 0 && !this.fighterInvulnerable) {
          const bounds = el.getBoundingClientRect();
          this.aimScreen = [e.clientX - bounds.left, e.clientY - bounds.top];
          this.updateAim();
          this.aimingFire = true;
          this.combatLayer?.setFiring(true);
          this.aimHud(this.aimScreen[0], this.aimScreen[1], true, true);
        }
        return;
      }
      if (e.button === 2) {
        // Batmobile (LMB stays guns): a right click lets four rockets go, two out of each flank, locking on as the
        // jet's do, once the double-click window has passed; a double right click throws the Howler cable instead.
        if (this.car.id === BATMOBILE_ID) {
          const bounds = el.getBoundingClientRect();
          const x = e.clientX - bounds.left;
          const y = e.clientY - bounds.top;
          this.aimScreen = [x, y];
          this.updateAim();
          const now = performance.now();
          const double = this.pendingBatSalvo != null && now - this.lastRocketClick < ROCKET_DOUBLE_CLICK_MS;
          if (this.pendingBatSalvo != null) { window.clearTimeout(this.pendingBatSalvo); this.pendingBatSalvo = null; }
          if (double) {
            this.hauler.click();
            this.lastRocketClick = 0;
          } else {
            this.lastRocketClick = now;
            this.pendingBatSalvo = window.setTimeout(() => {
              this.pendingBatSalvo = null;
              if (!this.driving || this.car.id !== BATMOBILE_ID) return;
              this.aimScreen = [x, y];
              this.updateAim();
              this.combatLayer?.fireRockets(true);
            }, ROCKET_DOUBLE_CLICK_MS);
          }
          this.aimHud(x, y, true, false);
          return;
        }
        return;
      }
      if (e.button !== 0) return;
      const bounds = el.getBoundingClientRect();
      const x = e.clientX - bounds.left;
      const y = e.clientY - bounds.top;
      this.lookPointer = e.pointerId;
      // a mouse keeps firing wherever it moves (the wheel button looks around);
      // a finger that slides turns to looking around instead
      this.lookOrigin = e.pointerType === 'mouse' ? null : { x, y };
      this.lookDragging = false;
      // hold to shoot; if the pointer moves, we switch to looking around
      this.aimScreen = [x, y];
      this.updateAim();
      this.aimingFire = true;
      if (this.car.id === HAULER_ID) this.hauler.click();
      else if (this.isDino()) this.combatLayer?.dinoPrimaryDown();
      else this.combatLayer?.setFiring(true);
      this.aimHud(x, y, true, true);
      el.setPointerCapture(e.pointerId);
    };
    listen(el, 'pointerdown', pressPointer as EventListener);
    listen(el, 'pointerup', ((e: PointerEvent) => {
      if (e.button === 1) this.dragging = false;
      if (e.button === 0 && (this.isFighter() || e.pointerId === this.lookPointer)) releasePrimary();
    }) as EventListener);
    const orbitBy = (e: PointerEvent) => {
      this.orbit += e.movementX * 0.22 * this.settings.sensitivity;
      this.pitch = Math.max(cameraConfig.minPitch, Math.min(cameraConfig.maxPitch, this.pitch - e.movementY * 0.12 * this.settings.sensitivity));
    };
    listen(window, 'pointermove', ((e: PointerEvent) => {
      if (!canOrbit()) return;
      if (this.dragging && e.pointerType === 'mouse') {
        if (!(e.buttons & 4)) this.dragging = false;
        else orbitBy(e);
        return;
      }
      const overMap = e.pointerType === 'mouse' && e.target instanceof Node && el.contains(e.target);
      // With RMB held, pressing LMB sends pointermove instead of a second pointerdown.
      // button identifies the change, buttons distinguishes the press from the release.
      if (overMap && e.button === 0 && (e.buttons & 3) === 3) {
        pressPointer(e);
        return;
      }
      const bounds = this.host.getBoundingClientRect();
      const x = e.clientX - bounds.left;
      const y = e.clientY - bounds.top;
      const inside = x >= 0 && y >= 0 && x <= bounds.width && y <= bounds.height;
      const band = Math.max(1, bounds.height * 0.1);
      this.mouseSkyEdge = inside && overMap
        ? Math.max(0, 1 - y / band) ** 2 - Math.max(0, 1 - (bounds.height - y) / band) ** 2
        : 0;
      if (this.isFighter()) {
        this.aimScreen = inside ? [x, y] : null;
        this.aimHud(x, y, inside, this.aimingFire);
        return;
      }
      if (this.lookPointer === e.pointerId) {
        const moved = this.lookOrigin ? Math.hypot(x - this.lookOrigin.x, y - this.lookOrigin.y) : 0;
        if (!this.lookDragging && moved > 7) {
          // drag = look around; cancel gun so the map is free to pan
          this.lookDragging = true;
          this.stopGun();
        }
        if (this.lookDragging) {
          orbitBy(e);
        } else {
          // held still: aim and fire
          this.aimScreen = [x, y];
          this.updateAim();
          if (!this.aimingFire) {
            this.aimingFire = true;
            if (this.car.id !== HAULER_ID) this.combatLayer?.setFiring(true);
          }
          this.aimHud(x, y, true, true);
        }
      }
      // the mech's cabin follows the cursor all the time, not only while firing
      if ((this.isWalker() || this.isSpider() || this.isSaucer() || this.isTank() || this.isCopter() || this.isWorm()) && this.lookPointer == null && !this.dragging) {
        this.aimScreen = [x, y];
        this.updateAim();
        this.aimHud(x, y, true, this.copterWater);
      }
    }) as EventListener);
    listen(el, 'pointerleave', () => {
      this.mouseSkyEdge = 0;
      if (this.lookPointer != null) return; // capture keeps look/fire going
      if (this.isFighter()) this.aimScreen = null;
      this.stopGun();
    });
    listen(window, 'pointercancel', ((e: PointerEvent) => {
      this.copterWater = false;
      if (e.pointerId === this.lookPointer) this.endLookPointer(true);
      this.combatLayer?.dinoSecondaryUp(true);
      this.dragging = false;
    }) as EventListener);
    listen(el, 'wheel', ((e: WheelEvent) => {
      if (!this.driving || this.paused) return;
      // M-map: ThreeMap scrollZoom owns the wheel (pan/zoom the city).
      if (this.mapInspecting()) return;
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      this.distance = Math.max(cameraConfig.minDistance, Math.min(cameraConfig.maxDistance, this.distance * Math.exp(delta * 0.001)));
    }) as EventListener, { passive: false });
  }

  /** Status line; `toast` marks event news worth a pop-up while driving. */
  say(text: string, toast = false) {
    if (this.message === text) return;
    this.message = text;
    this.status(text, toast);
  }

  stopGun(cancelSecondary = true) {
    this.aimingFire = false;
    if (cancelSecondary) this.copterWater = false;
    this.combatLayer?.setFiring(false);
    if (cancelSecondary) this.combatLayer?.dinoSecondaryUp(true);
    // the mech keeps its sight on the cursor when the trigger is let go (not on the map)
    if ((this.isWalker() || this.isFighter() || this.isSpider() || this.isSaucer() || this.isTank() || this.isCopter() || this.isWorm()) && this.driving && this.aimScreen && !this.overviewTarget) {
      this.aimHud(this.aimScreen[0], this.aimScreen[1], true, this.copterWater);
      return;
    }
    this.aimScreen = null;
    this.combatLayer?.setAim(null);
    this.aimHud(0, 0, false, false);
  }

  private endLookPointer(force: boolean) {
    this.lookPointer = null;
    this.lookOrigin = null;
    this.lookDragging = false;
    this.stopGun(force);
  }

  private updateAim(distance?: number) {
    if (!this.aimScreen || !this.driving || this.approachFrom || this.mapInspecting()) {
      this.combatLayer?.setAim(null);
      return;
    }
    const invasion = this.board.invasion;
    const pick = this.map.pickScreen(this.aimScreen[0], this.aimScreen[1], invasion && !invasion.wreckTime && !invasion.pose.hidden ? invasion.pose : undefined,
      distance ?? (this.isFighter() ? Math.max(FIGHTER_GUN_RANGE, this.map.sightRange()) : this.map.sightRange()), undefined, this.combatLayer?.walkerAim, this.combatLayer?.coinAim);
    this.combatLayer?.setAim({
      ground: pick.point,
      screen: this.aimScreen,
      altitude: pick.altitude,
      wall: pick.wall,
      air: pick.air,
      aircraftId: pick.aircraftId,
      coin: pick.coin,
    });
  }

  private lockBox: HTMLDivElement | null = null;
  private lockSeq = 0;
  private lockShown = false;

  /** the rocket lock box: green while it crawls onto a foe, red with a beep once locked */
  private placeLockBox() {
    const lock = this.driving && !this.paused && !this.mapInspecting() ? this.combatLayer?.rocketLock() ?? null : null;
    if (!lock) {
      if (this.lockBox) this.lockBox.style.display = 'none';
      this.lockShown = false;
      return;
    }
    // a foe come under the sight: the Hunter says so ("target in sight")
    if (!this.lockShown && this.car.id === HUNTER_ID) this.audio.robotLine('hunter', 'spotted');
    this.lockShown = true;
    if (!this.lockBox) {
      const box = this.lockBox = document.createElement('div');
      box.className = 'rocket-lock';
      box.setAttribute('aria-hidden', 'true');
      this.host.appendChild(box);
      this.cleanups.push(() => box.remove());
    }
    const box = this.lockBox;
    box.style.display = 'block';
    box.style.transform = `translate(${lock.x - lock.size / 2}px, ${lock.y - lock.size / 2}px)`;
    box.style.width = box.style.height = `${lock.size}px`;
    box.classList.toggle('is-locked', lock.locked);
    if (lock.locked && lock.seq !== this.lockSeq) {
      this.audio.lockOn();
      const voice = robotVoiceFor(this.car.id);
      if (voice) this.audio.robotLine(voice, 'locked');
    }
    this.lockSeq = lock.seq;
  }

  placeTargetIndicator(marker: { element: HTMLElement; arrow: HTMLElement; distance: HTMLElement }, target: [number, number], pinMeters = MARKER_PIN_METERS, altitude?: number) {
    placeIndicator(this.map, marker, this.vehicle.position, target, pinMeters, this.mapInspecting(), altitude, this.altitude);
  }

  /** `inStreet`: got into where we happen to stand; the jet then moves to a place its wings fit in. */
  setCar(car: Car, inStreet = false) {
    if (this.car.id === car.id && this.car.path === car.path && this.car.color === car.color) return;
    const prev = this.car.id;
    const changed = prev !== car.id;
    if (changed) {
      this.carAirRoll?.reset();
      this.sideRide?.reset();
      // Only transient input and flight/terrain state belong to the old vehicle.
      // The player's zoom, orbit and tilt carry over to the new framing.
      this.mouseSkyEdge = 0;
      this.cameraEyeLift = 0;
      this.fighterView = 0;
      this.flightDrawAltitude = null;
    }
    const leavingFlight = changed && this.driving
      && (this.fighterAirborne() || this.hoverFlight() || this.isDragon(prev) && this.dragonFlight.aloft);
    if (changed) {
      this.ground.resetWading();
      // The worm snaps to the surface. Other ground vehicles can fall after a swap.
      const canDrop = !this.isFighter(car.id) && !this.isSaucer(car.id) && !this.isCopter(car.id) && !this.isDragon(car.id) && !this.isWorm(car.id);
      this.parachuteOpen = this.driving && canDrop
        && (leavingFlight || !isWheeledCar(prev) || !isWheeledCar(car.id) || this.parachuteOpen);
      if (!this.parachuteOpen) this.parachuteSize = 0;
    }
    const climb = leavingFlight && this.isFighter(prev) ? this.fighter.climb : 0;
    const spiderChanged = changed && (this.isSpider(prev) || this.isSpider(car.id));
    if (this.hauler.haul && (spiderChanged || !this.canCable(car.id))) this.hauler.lose();
    if (spiderChanged) {
      this.spider.reset();
      this.ground.airborne = false;
      this.ground.wheelTargets.ready = false;
      this.modelPitch = this.modelRoll = this.vehicle.speed = 0;
    }
    if (changed && (this.isSaucer(prev) || this.isSaucer(car.id) || this.isCopter(prev) || this.isCopter(car.id) || this.timeMachineFlight)) {
      // the Hunter taken over in the air stays up there, its rotors already turning
      this.resetSaucer(this.isCopter(car.id) && leavingFlight ? this.map.groundAt(this.vehicle.position, null) : null);
      this.resetHunter(this.isCopter(car.id) && leavingFlight);
      this.ground.airborne = false;
      this.ground.climb = 0;
      this.ground.wheelTargets.ready = false;
      this.modelPitch = this.modelRoll = this.vehicle.speed = 0;
    }
    if (this.isFighter(prev) || this.isFighter(car.id)) {
      this.resetFighter();
      this.vehicle.speed = 0;
    }
    if (changed && (this.isWorm(prev) || this.isWorm(car.id))) {
      this.worm.reset();
      this.wormPressAt = null;
      this.vehicle.speed = 0;
    }
    if (changed && (giantOf(prev) || giantOf(car.id))) {
      this.resetDragon();
      this.dinoFeet.reset();
      this.ground.resetDinoJump();
      this.ground.wheelTargets.ready = false;
      this.vehicle.speed = this.vehicle.boost = this.vehicle.strafe = 0;
    }
    this.car = car;
    if (changed && this.driving && this.isSaucer()) this.spawnSaucer(leavingFlight ? this.altitude : undefined);
    if (leavingFlight && this.isFighter()) {
      this.fighter.airborne = true;
      this.fighter.climb = climb;
      this.vehicle.speed = TAKEOFF_SPEED;
    } else if (leavingFlight && this.isWorm()) {
      // the worm does not fall: it is on the ground under where it was flying, at once
      this.altitude = this.map.groundAt(this.vehicle.position, null) ?? this.altitude;
      this.ground.airborne = false;
    } else if (leavingFlight && !this.isSaucer() && !this.isSpider() && !this.isCopter()) {
      this.ground.airborne = true;
      this.ground.climb = Math.min(0, climb);
      this.ground.wasOnRamp = false;
      this.ground.wheelTargets.ready = false;
    }
    if (inStreet && changed && this.driving && !leavingFlight && this.isFighter() && this.spawn.settleJet(this.altitude)) {
      this.altitude = this.map.groundAt(this.vehicle.position, null) ?? this.altitude;
      this.ground.wheelTargets.ready = false;
    }
    this.fuel.changeSpec(car.fuel);
    this.combatLayer?.setCar(car);
    this.onSpecialVehicleChange(prev, car.id);
  }

  /** Police vehicles and the Batmobile — wanted hunts. */
  canHuntBounty(id = this.car.id) { return BOUNTY_CAR_IDS.has(id); }
  isFireTruck(id = this.car.id) { return id === FIRE_TRUCK_ID; }
  canFightFires(id = this.car.id) { return id === POLICE_COPTER_ID || this.isFireTruck(id) || this.isMech(id); }
  /** Fit a part to the mech (an upgrade): kept, and swapped on the spot if we are in it. */
  setMechPart(slot: MechSlot | 'paint', id: string) {
    this.mechLoadout = { ...this.mechLoadout, [slot]: id };
    const parts = resolveLoadout(this.mechLoadout);
    this.mechLoadout = { chassis: parts.chassis.id, cabin: parts.cabin.id, arms: parts.arms.id, shoulders: parts.shoulders.id, paint: parts.paint };
    writeMechLoadout(this.mechLoadout);
    this.combatLayer?.setMechLoadout(this.mechLoadout);
  }
  /** when the mech's RMB was last clicked (a second click soon after: a full salvo) */
  private lastRocketClick = 0;
  /** the lizard's mine waiting out the double-click window */
  private pendingMine: number | null = null;
  /** the Batmobile's salvo, let go once a right click turns out not to be the first of a double (that throws the cable) */
  private pendingBatSalvo: number | null = null;
  /** the dragon: on the wing or not; a tail strike's quarter turn still to make (rad); a single RMB waiting out the double-click window; standing reared until */
  private dragonFlight = new DragonFlight();
  /** the worm: crawling, rearing, going under and coming up */
  private worm = new WormDrive();
  /** when RMB went down in the worm (null: up), and whether letting it go soon is a tap */
  private wormPressAt: number | null = null;
  private wormTap = false;
  private dragonTurn = 0;
  private pendingTail: number | null = null;
  private dragonRearUntil = 0;
  /** what RMB held does on the ground (X picks), and the fire spiral's turn still to make (rad) */
  dragonSpecial: DragonSpecial = 'rear';
  private dragonSpin = 0;
  /** a roar out in the world shaking the ground: how hard (0…1) and when it ends */
  private quake = { strength: 0, start: 0, until: 0 };
  /** the forepaws coming down after a roar, then a second shock attenuated by 70% */
  private dragonImpact = { at: -Infinity, strength: 0 };
  private dragonEcho = { at: -Infinity, strength: 0 };
  /** the last stamp of a roaring T-rex near us */
  private stampImpact = { at: -Infinity, strength: 0 };

  roarQuake(distance: number) {
    const strength = Math.max(0, Math.min(1, 1.15 - distance / 2200));
    if (strength <= 0.05) return;
    const now = performance.now();
    this.quake = { strength: Math.max(strength, now < this.quake.until ? this.quake.strength : 0), start: now, until: now + ROAR_QUAKE_MS };
  }

  /** the camera's shake (a mech's steps and landings), 0 still … 1 hard; dies away */
  shake = 0;

  /** The mech came down from its jets at `impact` m/s: a heavy clang, the camera shakes, it squats. */
  /** how quickly the dinosaur's speed follows its pace: at once at a walk, but a run takes a while to pull up */
  private dinoPaceResponse(pace: number, keys: ReadonlySet<string>) {
    const goal = keys.has('KeyW') && !keys.has('KeyS') ? pace : 0;
    return Math.abs(this.vehicle.speed) > DINO_CHASSIS.speed * 1.1 && goal < Math.abs(this.vehicle.speed) ? 1.1 : 5.5;
  }

  mechTouchdown(impact: number, bound = false, wet = false) {
    // Plant the feet at the chosen landing spot. Only a held dash keeps skating.
    if (this.isMech() && !(this.keys.has('Space') && this.nitro.active)) {
      const { speed } = resolveLoadout(this.mechLoadout).chassis;
      this.vehicle.speed = Math.min(this.vehicle.speed, speed);
      this.vehicle.strafe = 0;
    }
    if (wet) return; // the surface entry already made the splash
    const s = Math.min(1, Math.max(0.25, impact / 14));
    // a footfall of the dinosaur's run in bounds: a solid thud, the ground shaking a little
    this.audio.mechLand(bound ? 0.55 : s);
    this.shake = Math.max(this.shake, bound ? 0.32 : (0.35 + 0.65 * s) * (this.isDino() ? 1.15 : 1));
    this.combatLayer?.mechLanded(bound ? 0.4 : s);
  }
  /** the walking mech: WASD walks it, the cabin follows the cursor, RMB fires its rockets */
  isFighter(id = this.car.id) { return id === FIGHTER_ID; }
  fighterAirborne() { return this.isFighter() && this.fighter.airborne; }
  get fighterInvulnerable() { return this.isFighter() && this.fighter.invulnerable; }
  get copterDodging() {
    return this.car.id === POLICE_COPTER_ID && this.copterSwing != null && this.copterSwing.elapsed < POLICE_SWING_SECONDS;
  }
  evadesProjectiles() {
    return this.copterDodging || this.isFighter() && this.fighter.evadesProjectiles
      || this.isWorm() && this.worm.under && this.worm.peek < 0.5;
  }
  flightReadout() {
    if (this.fighterAirborne()) return { height: this.fighter.heightAboveGround(this.altitude), verticalSpeed: this.fighter.climb };
    if (this.hoverFlight()) return { height: this.saucer.heightAboveGround(this.altitude), verticalSpeed: this.saucer.climb };
    const flight = this.isDragon() ? this.dragonFlight : this.isMech() ? this.ground : null;
    if (!flight?.airborne || this.ground.plunge) return null;
    const at = this.vehicle.position;
    const ground = this.map.groundAt(at, null) ?? this.map.waterLevelAt(at);
    if (ground == null) return null;
    return { height: Math.max(0, this.altitude - ground), verticalSpeed: flight.climb };
  }
  isMech(id = this.car.id) { return id === MECH_ID; }
  isDino(id = this.car.id) { return id === DINO_ID; }
  isDragon(id = this.car.id) { return id === DRAGON_ID; }
  isWalker(id = this.car.id) { return this.isMech(id) || this.isDino(id) || this.isDragon(id); }
  isSpider(id = this.car.id) { return isWallWalker(id); }
  isWorm(id = this.car.id) { return id === WORM_ID; }
  isSaucer(id = this.car.id) { return id === SAUCER_ID; }
  /** Both helicopters share the Hunter's flight controls and rotor physics. */
  private isCopter(id = this.car.id) { return isCopter(id); }
  private hoverFlight() { return (this.isSaucer() || this.timeMachineFlight || this.isCopter()) && this.saucer.airborne; }
  /** the Hunter's rotors (0 still … 1 flying) and its legs (1 down … 0 folded away), for its model */
  hunterMotion() { return { rotor: this.hunterRotor, legs: this.hunterLegs, dodging: this.copterDodging, water: this.copterWater }; }
  timeMachineThrust() {
    return this.timeMachineFlight && this.nitro.active
      ? Math.min(1, 0.36 + this.vehicle.throttle * 0.28 + Math.max(0, this.saucer.verticalSpeed) / 100)
      : 0;
  }
  /** the giant tank or the battle tank: driven on tracks, the turret after the sight */
  isTank(id = this.car.id) { return trackedOf(id) != null; }
  isHauler(id = this.car.id) { return id === HAULER_ID; }
  /** Howler + Batmobile: throw / yank / release the cable. */
  private canCable(id = this.car.id) { return canCable(id); }

  /** The nitro bar, for the HUD (the shield burns it too). */
  nitroState(): Readonly<{ level: number; active: boolean }> {
    return { level: this.nitro.level, active: this.nitro.active || this.shieldOn };
  }

  /** the mech: RMB held raises a shield (the battle tank has none: its RMB is the roof gun) */
  hasShield(id = this.car.id) { return this.isMech(id); }
  /** when RMB went down in a vehicle with a shield (null: not held) */
  private shieldPressAt: number | null = null;
  /** the shield went up during the RMB press now held: its release fires nothing */
  private shieldRaisedThisPress = false;
  /** when RMB went down in the saucer (null: not held) */
  private cloakPressAt: number | null = null;
  /** the battle tank's shortest roof-gun burst (a click), running out on this timer */
  private roofBurst: number | null = null;
  /** RMB is held in the battle tank: its roof gun keeps firing past the burst */
  private roofHeld = false;

  /** RMB down in the battle tank: the roof gun fires, for a burst at least and while it is held. */
  private roofGunPress() {
    this.stopRoofBurst();
    this.roofHeld = true;
    this.combatLayer?.setRoofGun(true);
    this.roofBurst = window.setTimeout(() => {
      this.roofBurst = null;
      if (!this.roofHeld) this.combatLayer?.setRoofGun(false);
    }, ROOF_GUN_BURST_MS);
  }

  /** RMB clicked (let go before the shield rose) in the mech: a rocket. */
  private shieldTap() {
    const now = performance.now();
    const double = this.lastRocketClick > 0 && now - this.lastRocketClick < ROCKET_DOUBLE_CLICK_MS;
    const queued = this.combatLayer?.fireRockets(double);
    this.lastRocketClick = queued && !double ? now : 0;
  }

  private stopRoofBurst() {
    if (this.roofBurst == null) return;
    window.clearTimeout(this.roofBurst);
    this.roofBurst = null;
    this.combatLayer?.setRoofGun(false);
  }
  /** the shield is up: hits are taken on it */
  shieldOn = false;

  /** One step: RMB held past a click raises the shield, burning the nitro bar; dry, it goes down. */
  private tickShield(dt: number) {
    const can = this.hasShield() && this.driving && !this.paused && !this.combat.dying;
    const wanted = can && this.shieldPressAt != null && performance.now() - this.shieldPressAt >= SHIELD_HOLD_MS;
    const on = this.nitro.shield(dt, wanted);
    if (on) this.shieldRaisedThisPress = true;
    if (on !== this.shieldOn) {
      this.shieldOn = on;
      if (on) this.audio.robotLine('mech', 'shield');
      this.combatLayer?.setShield(on);
    }
  }

  /** A blow on us: the shield (if up) takes it, flaring white, at a cost to the bar. True when it did. */
  shieldAbsorbs(amount: number) {
    if (!this.shieldOn) return false;
    this.nitro.absorb(amount, this.playerMaxHp);
    this.combatLayer?.shieldHit();
    return true;
  }

  private tickNitro(dt: number) {
    const mech = this.isMech();
    this.nitro.tick(dt, this.keys.has('Space') && !this.hauler.onCable && !this.combat.dying, !this.fuel.empty, mech ? NITRO_BURN_S * 2 : NITRO_BURN_S);
  }

  /** The layer the edge arrows (off-frame goals) live in, made on first need. */
  indicatorLayer() {
    if (!this.eventIndicatorLayer) {
      this.eventIndicatorLayer = document.createElement('div');
      this.eventIndicatorLayer.className = 'mission-indicators';
      this.host.appendChild(this.eventIndicatorLayer);
    }
    return this.eventIndicatorLayer;
  }

  /**
   * The game as its parts see it: one object behind every part's narrow host interface
   * (the cable, the chase, the race, the counters…), reading and writing the engine live.
   */
  private context(): GameContext {
    const game = this;
    return {
      get vehicle() { return game.vehicle; },
      get renderVehicle() { return game.renderVehicle; },
      get car() { return game.car; },
      get mechLoadout() { return game.mechLoadout; },
      get altitude() { return game.altitude; },
      set altitude(value) { game.altitude = value; },
      get modelPitch() { return game.modelPitch; },
      get modelRoll() { return game.modelRoll; },
      get map() { return game.map; },
      get combatLayer() { return game.combatLayer; },
      get aimScreen() { return game.aimScreen; },
      get pickups() { return game.coins.pickups; },
      get trainTraffic() { return game.trainTraffic; },
      trainAltitude: (car, along) => game.trainLayer?.carAltitude(car.trainId, car.index, car.reversed ? 1 - along : along),
      cableBlocked: (from, to, heading, altitude, pitch) => game.collisions.blocked(from, to, heading, 1, {
        altitude, stepAltitude: altitude, pitch, length: game.car.length * Math.cos(pitch), height: isLorry(game.car) ? 3.2 : 1.8,
      }),
      get sharedTraffic() { return game.sharedTraffic; },
      get trafficBots() { return game.trafficBots; },
      set trafficBots(bots) { game.trafficBots = bots; },
      say: (text, toast) => game.say(text, toast),
      fall: () => { game.ground.airborne = true; game.ground.climb = 0; },
      landSpiderWeb: (point, altitude, normal) => {
        const roofPoint = offsetPosition(point, -normal[0] * 1.2, -normal[2] * 1.2);
        const roof = game.map.world.roofAt(roofPoint[0], roofPoint[1], game.map.exaggeration);
        const ground = game.map.groundAt(point, null) ?? altitude - 5;
        const attached = game.spider.attachWeb(game.vehicle, point, altitude, normal, roof, ground);
        if (attached == null) return false;
        game.altitude = attached;
        game.modelPitch = game.spider.pitch;
        game.renderVehicle.reset(game.vehicle);
        return true;
      },
      refreshTargets: () => game.combatLayer?.setTargets(game.combat.targetVehicles()),
      get mode() { return game.mode; },
      set mode(mode) { game.mode = mode; },
      get bountyFight() { return game.wanted.fight; },
      get driving() { return game.driving; },
      get paused() { return game.paused; },
      onMission: () => game.board.onMission(),
      get banks() { return game.places.banks; },
      get bearing() { return game.bearing; },
      set bearing(bearing) { game.bearing = bearing; },
      get accumulator() { return game.accumulator; },
      set accumulator(value) { game.accumulator = value; },
      get fuel() { return game.fuel; },
      get garage() { return game.garage; },
      setCar: (car, inStreet?: boolean) => game.setCar(car, inStreet),
      onCarBought: (car) => game.onCarBought(car),
      unlockMissionVehicle: (id) => game.unlockMissionVehicle(id),
      get collisions() { return game.collisions; },
      get water() { return game.water; },
      get mapLoaded() { return game.mapLoaded; },
      get trafficNetwork() { return game.trafficNetwork; },
      nextDropId: () => game.coins.dropSerial++,
      refreshPickups: () => game.combatLayer?.setPickups(game.coins.pickupVisuals()),
      botsChanged: () => { game.combat.ensureTrafficMarkers(); game.combatLayer?.setTargets(game.combat.targetVehicles()); },
      forgetContacts: () => game.combat.vehicleContactTimes.clear(),
      hideEventBeacons: () => game.board.hideEventBeacons(),
      showEventBeacons: () => game.board.showEventBeacons(),
      clearEventBots: () => game.clearEventBots(),
      get playerHp() { return game.playerHp; },
      set playerHp(hp) { game.playerHp = hp; },
      get playerMaxHp() { return game.playerMaxHp; },
      get playerMoney() { return game.playerMoney; },
      set playerMoney(money) { game.playerMoney = money; },
      onEventResult: (result) => game.onEventResult(result),
      get audio() { return game.audio; },
      nearestCivic: () => game.nearestCivic(),
      nearbyRoadSpot: () => game.spawn.nearbyRoadSpot(),
      placeCarAt: (position) => game.placeCarAt(position),
      queueDrop: (position) => game.queueDrop(position),
      onBridgeDeck: (at, altitude) => game.map.isDeckAt(at, altitude, true),
      get keys() { return game.keys; },
      get runReady() { return game.runReady; },
      counterOpen: () => Boolean(game.shops.serviceOpen || game.travel.open || game.fuelOut),
      canChangeVehicle: (id: string) => game.board.canChangeVehicle(id),
      get dealerships() { return game.places.dealerships; },
      offered: (id) => { game.offeredService = id; },
      get airborne() { return game.ground.airborne; },
      get fuelOut() { return game.fuelOut; },
      mapViewOpen: () => game.mapViewOpen(),
      labelOn: (kind) => game.places.mapLabelOn(kind),
      carry: () => ({ money: game.playerMoney, fuel: game.fuel.ratio, hpRatio: game.playerHealthRatio, loan: game.shops.loanDebt,
        ...game.progress() }),
      inspecting: () => game.mapInspecting(),
      indicatorLayer: () => game.indicatorLayer(),
      changed: () => game.board.syncMissionVisuals(),
      get eventOffer() { return game.eventOffer; },
      set eventOffer(kind) { game.eventOffer = kind; },
      get disposed() { return game.disposed; },
      rivalCars: (n) => game.rivalCars(n),
      forgetBot: (id) => game.botDriver.forget(id),
      addWin: (id) => game.combat.addWin(id),
      completeActiveMission: () => game.board.completeActiveMission(),
      claimRaceStart: () => game.board.claimRaceStart(),
      syncMissionVisuals: (showWorld) => game.board.syncMissionVisuals(showWorld),
      onEventOffer: (offer) => game.onEventOffer(offer),
      canHuntBounty: () => game.canHuntBounty(),
      dialogOpen: () => game.dialogOpen(),
      errandOn: () => Boolean(game.board.errand),
      errandOrFire: () => Boolean(game.board.errand || game.jobs.fire.active),
      jobOn: () => game.board.onMission(),
      get city() { return game.city; },
      get missions() { return game.board.missions; },
      wantedJobs: (lost) => game.jobs.hooks('wanted', lost),
      isTaken: (id) => game.board.isTaken(id),
      roadNear: (at, radius) => game.jobs.roadNear(at, radius),
      placeTargetIndicator: (marker, target, pinMeters) => game.placeTargetIndicator(marker, target, pinMeters),
    };
  }

  /** Some dialog is up (an event offer, a ticket, a counter, the showroom, an empty tank). */
  dialogOpen() {
    return Boolean(this.eventOffer || this.travel.open || this.shops.serviceOpen || this.shops.bankOpen || this.dealer.open || this.fuelOut);
  }

  isTaxi(id = this.car.id) { return id === TAXI_ID; }
  isAmbulance(id = this.car.id) { return id === AMBULANCE_ID; }
  /** Parked mission props (crash wreck / tow wait) — not racers, no roster / HP / chase arrow. */
  isPropBot(id: string) { return isAmbulanceWreckId(id) || id === TOW_CAR_ID; }
  isBus(id = this.car.id) { return id === BUS_ID; }
  carShoots(id = this.car.id) { return carShootsGuns(id); }

  /** A spider's web slows the player's vehicle until the strand breaks. */
  webbed(now: number, source: WebSource) {
    if (this.combat.dying || this.evadesProjectiles()) return;
    this.webbedUntil = now + WEB_HOLD_MS;
    this.combatLayer?.setPlayerWeb({ ...source, position: [...source.position], until: this.webbedUntil });
  }

  /**
   * A shot of ours (no `at`), or something going off in the street at `at`: those listening hear it.
   * The enemy of a raid and a driver after us know from a shot where we are; the robots about
   * town come to look what it was.
   */
  private shotHeard(kind: VehicleShotKind, at?: Position) {
    const now = performance.now();
    if (at) {
      const reach = kind === 'rocket' || kind === 'dragonDeathBlast' ? 320 : kind === 'impact' ? 140 : 0;
      if (reach) this.sharedTraffic.noise(now, at, reach, true);
      return;
    }
    const reach = SHOT_REACH[kind] ?? 0;
    if (!reach) return;
    this.sharedTraffic.noise(now, this.vehicle.position, reach);
    this.board.raiderNoise(now, reach);
  }

  /** Role cars swap which special mission is on the map (police / fire / hauler / taxi). */
  private onSpecialVehicleChange(prev: string, next: string) {
    if (this.canFightFires(prev) && !this.canFightFires(next)) this.jobs.suspendFire();
    if (this.isHauler(prev) && !this.isHauler(next)) this.jobs.suspendImpound();
    if (this.isTaxi(prev) && !this.isTaxi(next)) this.jobs.suspendTaxi();
    if (this.isAmbulance(prev) && !this.isAmbulance(next)) this.jobs.suspendAmbulance();
    if (this.isBus(prev) && !this.isBus(next)) this.jobs.suspendBusTour();
    if (this.canHuntBounty(prev) && !this.canHuntBounty(next)) {
      // hide bounty offer UI; keep the saved hunt for when we're back in a cruiser
      this.jobs.cancelClaim('wanted');
      if (this.wanted.pending) this.wanted.drop();
    }
    this.board.syncArenaAvailability(prev, next);
    this.board.syncMissionVisuals(true);
  }

  applySettings(settings: Settings) {
    const terrainChanged = settings.terrain !== this.settings.terrain;
    const skinChanged = settings.skin !== this.settings.skin;
    this.settings = settings;
    this.map.setSkin(settings.skin);
    this.audio.setVolume(settings.volume);
    // mid-fire skin swap: snap flames onto the new window grid, keep ~the same burn %
    if (skinChanged && this.jobs.fire.active) this.remeshFireForSkin();
    if (!this.mapLoaded) return;
    this.map.setRelief(settings.terrain);
    const graphics = graphicsQuality(settings.quality, window.devicePixelRatio || 1);
    this.map.applyLook(graphics);
    this.combatLayer?.setGraphicsLook?.(graphics.carLodScale, graphics.particleScale, graphics.debrisScale, graphics.rich.blast);
    if (terrainChanged || skinChanged) { this.collisionDirty = true; this.syncedAt = null; }
  }

  /** After a skin change, rebuild burning panes on the façade rhythm that style draws. */
  private remeshFireForSkin() {
    if (!this.jobs.fire.active || !this.jobs.fire.spot || !this.combatLayer) return;
    const facades = this.map.fireFacadesNear(this.jobs.fire.spot, 80);
    if (!facades?.panes.length) return;
    const specs = facades.panes.map((p) => ({
      at: p.at as [number, number],
      altitude: p.altitude,
      oe: p.oe,
      on: p.on,
      hw: p.hw,
      hh: p.hh,
    }));
    const seed = this.jobs.fire.job?.seed ?? 0;
    this.combatLayer.remeshFireHouse(specs, seed);
    const total = this.combatLayer.fireWindowsTotal();
    if (total != null) this.jobs.fire.windowTotal = total;
    const left = this.combatLayer.fireWindowsLeft();
    if (left === 0) {
      this.jobs.completeFire(this.jobs.fire.windowTotal);
      return;
    }
    this.jobs.fire.spot = facadeMarker(specs, this.jobs.fire.spot) as [number, number];
    this.board.syncMissionVisuals(true);
  }

  setTargetVehicles(_position: [number, number], _heading: number) {
    this.mode = 'roam';
    this.eventOffer = null;
    this.race.goal = null;
    this.combat.wins.clear();
    this.clearEventBots();
    this.coins.pickups.clear();
    this.combatLayer?.setPickups([]);
    this.coins.pickupFocus = null;
    this.coins.pickupNetworkRevision = -1;
    // Purse / garage / collected only once per run. Spawn click / road retarget used to
    // call this again with carry already spent → STARTING_CASH and wiped progress on save.
    if (!this.runReady) {
      const carry = this.carry;
      const health = carry?.hpRatio ?? 1;
      this.playerHealthRatio = health > 0 ? health : 1 / this.playerMaxHp;
      this.coins.collectedPickups = new Map((carry?.collected?.filter((id) => typeof id === 'string') ?? []).map((id) => [id, null] as [string, Position | null]));
      this.collectedFrom = carry?.at?.position ? [...carry.at.position] as Position : null;
      this.fuel.level = this.fuel.spec.tank * (carry?.fuel ?? 1);
      this.shops.loanDebt = Math.max(0, Math.round(carry?.loan ?? 0));
      this.earnedTransport = new Set((carry?.earnedTransport ?? []).filter(id => !isShopCar(id)));
      this.garage = new Set(ownedVehicles(carry?.garage ?? [], [...this.earnedTransport]));
      this.storyWins = Math.max(0, Math.floor(carry?.story ?? 0));
      if (carry?.taken) this.board.restoreTaken(carry.taken);
      this.playerMoney = carry
        ? Math.max(0, Math.floor(carry.money))
        : STARTING_CASH;
      this.carry = null;
      this.runReady = true;
      this.fuelOut = false;
      this.onFuelOut(false);
    }
    this.feed.indexSpawnRoads();
    this.trafficNetwork.flushRebuild();
    this.combat.vehicleContactTimes.clear();
    this.board.placeEventBeacons();
    this.combat.ensureTrafficMarkers();
    this.combatLayer?.setTargets([]);
    this.combatLayer?.setRaceFinish(null);
    this.coins.syncRoadPickups();
    this.onEventOffer(null);
  }

  /** The height we stand at on a building or a monument (or are above it at), undefined over open ground. */
  private roofUnder() {
    const at = this.vehicle.position;
    const roof = this.collisions.supportAt(at, this.altitude + 0.6);
    if (roof == null || roof < (this.map.groundAt(at, null) ?? -Infinity) + 0.3) return undefined;
    return this.altitude < roof + 1 ? Math.max(roof, this.altitude) : roof;
  }

  /**
   * Buy a car in the menu at the start of a game: its full price, into the garage, as the
   * showroom sells. Only a car for sale and within the purse; the money left, or null.
   */
  buyFromGarage(carId: string): number | null {
    // (the purse and the garage are read in once a run, setTargetVehicles: not before)
    if (!this.runReady || this.driving || this.garage.has(carId) || !isShopCar(carId)) return null;
    const car = carsConfig.find(entry => entry.id === carId);
    if (!car || carPrice(car) > this.playerMoney) return null;
    this.playerMoney -= carPrice(car);
    this.garage.add(car.id);
    return this.playerMoney;
  }

  private progress() {
    return {
      garage: [...this.garage], earnedTransport: [...this.earnedTransport], story: this.storyWins,
      taken: this.board?.savedTaken?.(),
    };
  }

  purgatory: PurgatoryRun | null = null;

  beginPurgatory(id: string) {
    const save = this.snapshot(this.city);
    if (!save || !STORY_BEAST_IDS.includes(this.car.id) || this.purgatory) return false;
    this.purgatory = new PurgatoryRun(id, save);
    this.players.goOffline();
    this.sharedTraffic.goOffline();
    this.combatLayer?.setPickups?.([]);
    this.trafficBots = [];
    this.map.world.beginDestruction(streets => {
      // The collision grid reads current building heights. Only broken roads change its layout.
      this.ground.wheelTargets.ready = false;
      if (streets) this.collisionDirty = true;
    });
    return true;
  }

  /** Snapshot for localStorage so a refresh lands back mid-drive. */
  snapshot(place: { name: string; country: string; coords: [number, number] }): GameSave | null {
    if (this.purgatory) return this.purgatory.save;
    if (!this.runReady) return null;
    const pendingHijack = this.crime.pendingHijack;
    const savedCar = pendingHijack && carsConfig.find(car => car.id === pendingHijack.previousId);
    const collected = [...this.coins.collectedPickups.keys()];
    // keep the newest ids if the list grows huge (localStorage quota)
    if (collected.length > 4000) collected.splice(0, collected.length - 4000);
    return {
      money: Math.floor(this.playerMoney),
      fuel: pendingHijack && savedCar ? pendingHijack.fuel / savedCar.fuel.tank : this.fuel.ratio,
      hpRatio: this.playerHealthRatio,
      carId: savedCar ? savedCar.id : this.car.id,
      position: [...this.vehicle.position] as [number, number],
      roadAltitude: this.settings?.terrain
        ? this.map.groundAt(this.vehicle.position, this.altitude) ?? this.pendingSpawnRoad?.roadAltitude
        : undefined,
      roofAltitude: this.pendingSpawnRoad ? this.pendingSpawnRoad.roofAltitude : this.roofUnder(),
      jetParked: !savedCar && this.isFighter() && !this.fighter.airborne && !this.fighter.buried || undefined,
      heading: this.vehicle.heading,
      place: { name: place.name, country: place.country, coords: [...place.coords] as [number, number] },
      collected,
      loan: this.shops.loanDebt,
      ...this.progress(),
    };
  }

  /** Either military vehicle opens the fight against the Visitors from the Future. */
  futureOpen() {
    return this.garage.has(FIGHTER_ID) || this.garage.has(BATTLE_TANK_ID);
  }

  /**
   * …and the visitors beaten, the story against the robomonsters opens: they come as two of their
   * three kinds or all three (futureLineup), and a win leaves one of each in the garage
   */
  storyOpen() {
    return [MECH_ID, TANK_ID, HUNTER_ID].filter(id => this.garage.has(id)).length >= 2;
  }

  /** how many of the story's fights are won (see RaiderInvasion's STORY) */
  storyWins = 0;

  unlockMissionVehicle(id: string) {
    const car = carsConfig.find(entry => entry.id === id && !isShopCar(entry.id));
    if (!car || this.earnedTransport.has(id)) return undefined;
    this.earnedTransport.add(id);
    this.garage.add(id);
    return vehicleName(car);
  }

  /** Put the car back where a save left it (before setDriving from the menu). */
  resumeFrom(at: NonNullable<PlayerCarry['at']>) {
    this.spawn.customSpawn = { ...at, position: [...at.position] };
    this.vehicle.position = [...at.position];
    this.vehicle.heading = at.heading;
    this.bearing = at.heading * 180 / Math.PI;
    this.renderVehicle.reset(this.vehicle);
    // Spawn already applied money/hp/coins via carry — do not reset them again.
    // (a boot timeout can mark the spawn resolved while the saved purse is still pending)
    if (!this.spawn.spawnResolved || this.carry) {
      this.spawn.spawnResolved = true;
      this.setTargetVehicles(at.position, at.heading);
    }
  }

  /** Leave the road for the intro: drop missions, keep purse / garage / place. */
  leaveToMenu() {
    this.hauler.release(null);
    if (this.timeMachineFlight) {
      this.resetSaucer();
      this.ground.airborne = false;
    }
    if (this.board.errand) { this.board.clearErrand(); this.board.completeActiveMission(); }
    this.jobs.clear();
    if (this.wanted.pending) this.wanted.drop();
    this.board.activeMissionId = null;
    this.race.cancelPreparation();
    this.mode = 'roam';
    this.crime.abandon();
    this.race.dropFinish();
    this.clearEventBots();
    this.eventOffer = null;
    this.onEventOffer(null);
    this.onEventResult(null);
    this.jobs.onRideOffer(null);
    this.wanted.fight = false;
    this.fuelOut = false;
    this.onFuelOut(false);
    this.keys.clear();
    this.vehicle.speed = 0;
    this.vehicle.throttle = 0;
  }

  /** Wipe the purse and garage (only for a hard reset — not the usual exit). */
  resetRun() {
    this.leaveToMenu();
    this.playerHealthRatio = 1;
    this.spawn.customSpawn = null;
    this.spawn.defaultSpawn = null;
    this.spawn.spawnResolved = false;
    this.runReady = false;
    this.playerMoney = 0;
    this.carry = null;
    this.coins.collectedPickups.clear();
    this.shops.loanDebt = 0;
    this.board.restoreTaken([]);
    this.garage.clear();
    this.earnedTransport.clear();
    this.storyWins = 0;
    this.coins.pickups.clear();
    this.combatLayer?.setPickups([]);
    this.fuel.level = this.fuel.spec.tank;
    this.spawn.onSpawnSet(null);
  }

  /** A city fight is on: patrols already coming stand down, and its wreckage will not call them. */
  beginCombatQuiet() {
    this.emergency.beginCombatQuiet(performance.now());
    const left = this.trafficBots.filter(bot => !bot.id.startsWith('police-response-'));
    if (left.length !== this.trafficBots.length) this.trafficBots = left;
  }

  /** True while that fight is on: clipping a patrol car does not turn it into a chase. */
  policeHoldFire() { return !this.purgatory && this.emergency.combatQuiet; }

  clearEventBots() {
    this.tractor.drop();
    this.ufoBeam.drop();
    this.emergency.endCombatQuiet(performance.now());
    this.board.clearAirCombat();
    this.race.clear();
    this.trafficBots = [];
    this.combat.hunterGuns.clear();
    this.crime.policeFar.clear();
    this.botDriver.forget();
    this.emergency.reset();
    this.combatLayer?.setTargets([]);
    this.combat.ensureTrafficMarkers();
  }

  /** parked cars to shoot at (?testcars=N), and the giants beside them (?testgiants) */
  testCars = new TestTargets((from, at, heading) => {
    if (this.collisions.blocked(from, at, heading, 1, this.altitude) || this.water.resolve(from, at, heading, 1, this.ground.onBridgeDeck(at, this.altitude)).stopped) return false;
    // on the same surface as us (not the river beside a bridge, not a roof)
    const ground = this.map.groundAt(at, this.altitude);
    return ground != null && Math.abs(ground - this.altitude) <= 2;
  }, at => this.map.groundAt(at, null) != null && this.map.world.roofAt(at[0], at[1], this.map.exaggeration) == null
    && !this.water.covers(at, false));

  hitNoticeAt = 0;

  /** the camera keeps north up (compass double-click) until the player turns it */
  northUp = false;

  /** Is the ground round this arrival point already loaded (no wait to land there)? */
  private arrivalReady(position: Position) {
    return this.map.areTilesLoadedAround(position as [number, number], ARRIVAL_M);
  }

  /**
   * The nearest of `places` whose ground is already loaded, so a tow, a rescue or an arrest
   * lands at once; null when none is (then the car goes to a free spot on a road nearby).
   */
  private nearestReady<T>(places: Iterable<T>, at: (place: T) => Position): T | null {
    const here = this.vehicle.position;
    let ready: T | null = null, readyD = Infinity;
    for (const place of places) {
      const d = metersBetween(here, at(place));
      if (d < readyD && this.arrivalReady(at(place))) { ready = place; readyD = d; }
    }
    return ready;
  }

  /** The closest hospital or filling station to us (of those already loaded, if any). */
  nearestRescue(): { kind: 'hospital' | 'station'; position: Position } | null {
    const places: { kind: 'hospital' | 'station'; position: Position }[] = [];
    const consider = (kind: 'hospital' | 'station', position: Position) => { places.push({ kind, position }); };
    for (const civic of this.places.civics.values()) if (civic.kind === 'hospital') consider('hospital', civic.position);
    for (const station of this.places.stations.values()) consider('station', station.place ?? station.position);
    return this.nearestReady(places, (p) => p.position);
  }

  /** Our car, standing still on the road nearest `position` (or right on it). */
  placeCarAt(position: Position, after?: () => void) {
    if (this.transfer.pending) return;
    const commit = () => { this.commitCarPlacement(position); after?.(); };
    // Only the ground under the arrival has to be in (its tile and the ones touching ARRIVAL_M
    // round it, built and uploaded): the rest streams in as on any drive. Waiting for the whole
    // 2.8 km ring took tens of seconds behind a "preparing" dialog.
    if (this.map.areTilesLoadedAround(position, ARRIVAL_M)) { commit(); return; }
    this.transfer.begin(position, commit, performance.now());
    this.vehicle.speed = 0;
    this.vehicle.throttle = 0;
    this.keys.clear();
    this.stopGun();
    this.map.setStreamDestination(position, ARRIVAL_M);
    this.onTransfer('loading');
  }

  retryTransfer() {
    this.transfer.retry(performance.now());
    if (this.transfer.pending) this.map.setStreamDestination(this.transfer.pending.at, ARRIVAL_M);
    this.onTransfer(this.transfer.state);
  }

  cancelTransfer() {
    this.transfer.cancel();
    this.map.setStreamDestination(null);
    this.onTransfer(null);
  }

  private tickTransfer(now: number) {
    const pending = this.transfer.pending;
    if (!pending || this.transfer.state !== 'loading') return;
    const before = this.transfer.state;
    this.transfer.tick(now, this.map.areTilesLoadedAround(pending.at, ARRIVAL_M));
    if (this.transfer.state !== before) {
      this.map.setStreamDestination(null);
      this.onTransfer(this.transfer.state);
    }
  }

  private commitCarPlacement(position: Position) {
    if (this.webbedUntil > 0) {
      this.webbedUntil = 0;
      this.combatLayer?.setPlayerWeb(null);
    }
    this.carAirRoll?.reset();
    this.sideRide?.reset();
    this.parachuteOpen = false;
    this.parachuteSize = 0;
    // a jet that went to pieces stands whole again where it is put
    this.combatLayer?.restorePlayer();
    this.feed.worldWork = null;
    // Destination data may be far outside the old gameplay caches.
    this.tilesIngested = false;
    this.feed.pendingIngest.clear();
    this.feed.ingestedTiles.clear();
    this.coverageAt = null;
    this.cachedWater = this.map.features('water', position) as MapFeature[];
    this.cachedRoads = this.map.features('transportation', position) as MapFeature[];
    const start = this.spawn.findFreeRoad(position, 120)
      ?? roadStart(this.map, position, () => false, 120);
    this.vehicle.position = start ? [...start.position] : [...position];
    if (start) this.vehicle.heading = start.heading;
    this.vehicle.speed = 0;
    this.vehicle.throttle = 0;
    this.bearing = this.chaseBearing(this.vehicle.heading);
    this.renderVehicle.reset(this.vehicle);
    this.accumulator = 0;
    this.collisionDirty = true;
    this.syncedAt = null;
    this.ground.airborne = false;
    this.ground.climb = 0;
    this.ground.plunge = null;
    this.ground.resetWading();
    if (this.car && giantOf(this.car.id)) {
      this.resetDragon();
      this.dinoFeet.reset();
      this.ground.resetDinoJump();
    }
    if (this.car?.id === FIGHTER_ID) this.resetFighter();
    if (this.car && this.isSpider()) this.spider.reset();
    this.ground.wheelTargets.ready = false;
    this.modelPitch = 0;
    this.modelRoll = 0;
    if (this.settings.terrain) {
      const ground = spawnRoadHeight(this, this.vehicle.position);
      if (ground != null) this.altitude = ground;
    }
    // drawn where it now stands: sinking left the spider, the lizard and the worm drawn at the
    // bottom of the water they went into (only their shadow came back up on land)
    this.flightDrawAltitude = null;
    this.saucerPreviousAltitude = this.altitude;
    if (this.car?.id === SAUCER_ID) this.spawnSaucer();
    else if (this.car?.id === TIME_MACHINE_ID) this.resetSaucer();
    else if (this.car && isCopter(this.car.id)) this.spawnHunter();
    // Commit the view in the same frame as the car. The UI is still paused
    // until React closes its modal; leaving the old camera here would let the
    // next streamer frame immediately evict the destination we just prepared.
    this.overview = 0;
    this.overviewTarget = 0;
    this.overviewFree = false;
    this.overviewLeave = null;
    this.map.setScreenStream(false);
    this.setMapViewUi(false);
    this.camera.setOverviewMapNav(false);
    this.map.jumpTo(this.chaseViewAt(this.vehicle.position, this.altitude));
    this.map.setFocusCar(this.vehicle.position, this.altitude, this.vehicle.heading);
  }

  /**
   * Rivals for a race or the arena: `n` different cars priced close to ours — picked at random
   * from the nearest few by price (a ratio, so cheap and dear cars are matched alike).
   * Police, emergency and odd vehicles stay out.
   */
  rivalCars(n: number): Car[] {
    // a mech fights mechs
    if (this.isMech()) return Array.from({ length: n }, () => this.car);
    const ours = Math.max(1, carPrice(this.car));
    const pool = carsConfig
      .filter((car) => !RIVAL_EXCLUDED.has(car.id) && car.id !== this.car.id)
      .map((car) => ({ car, gap: Math.abs(Math.log(Math.max(1, carPrice(car)) / ours)) }))
      .sort((a, b) => a.gap - b.gap)
      .slice(0, Math.max(n, 6))
      .map((entry) => entry.car);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return Array.from({ length: n }, (_, i) => pool[i % pool.length] ?? carsConfig[0]);
  }

  /** Closest police station, prison, courthouse or hospital to the wreck. */
  /** The closest police station, court or prison (of those already loaded, if any). */
  private nearestCivic(): { station: Station; kind: CivicKind; distance: number } | null {
    const station = this.nearestReady(this.places.civics.values(), (s) => s.position);
    return station ? { station, kind: station.kind, distance: metersBetween(this.vehicle.position, station.position) } : null;
  }

  /** Coins fly out (ten from a wreck, one from a tree) and roll a couple of metres before they lie still. */

  /** Send a chat line to everybody. */
  chat(text: string) { this.players.say(text); }

  /** our name on the roster and in multiplayer */
  playerName = '';

  /** Join the shared world under this name (again: just a rename). */
  joinNetwork(name: string) {
    this.playerName = name.trim();
    if (!this.purgatory) this.players.join(this.playerName);
  }

  /** Where we are on the M map — same pin as the intro spawn marker. */
  private updateSelfMarker() {
    if (!this.mapInspecting()) {
      if (this.selfMarker) this.selfMarker.getElement().style.display = 'none';
      return;
    }
    if (!this.selfMarker) {
      this.selfMarker = makePlayerMarker().addTo(this.map);
    }
    const element = this.selfMarker.getElement();
    element.style.display = '';
    this.selfMarker.setLngLat(this.renderVehicle.position as [number, number]);
  }

  /** The language changed: labels made once (services, hubs, missions, pins, goals) are made again. */
  private relabel() {
    if (!this.ready) return;
    for (const marker of this.places.serviceMarkers.values()) marker.remove();
    this.places.serviceMarkers.clear();
    this.places.labelServices();
    this.travel.clearMarkers();
    this.travel.refreshMarkers();
    for (const mission of this.board.missions) mission.label = t(`mission.${mission.kind}`, { n: mission.n });
    for (const marker of this.board.errandMarkers.values()) marker.remove();
    this.board.errandMarkers.clear();
    for (const tip of this.board.errandIndicators.values()) tip.element.remove();
    this.board.errandIndicators.clear();
    this.board.syncErrandMarkers();
    this.wanted.marker?.remove();
    this.wanted.marker = null;
    for (const pin of Object.values(this.jobs.jobPins)) pin.remove();
    this.race.removeMarkers();
    this.race.syncMarkers();
    if (this.board.focusIndicator) this.board.focusIndicator.element.setAttribute('aria-label', t('marker.target'));
    if (this.selfMarker) relabelPlayerMarker(this.selfMarker.getElement());
    if (this.spawn.spawnMarker) relabelPlayerMarker(this.spawn.spawnMarker.getElement());
    this.pins.relabel();
    this.board.syncMissionVisuals();
    this.board.updateEventMarkers();
  }

  /** Live range on a map pin while driving; blank on the M map (plaque only). */
  setMapPinRange(marker: MapMarker | null | undefined, target: [number, number] | null, show: boolean, altitude?: number) {
    setPinRange(marker, this.vehicle.position, target, show && !this.mapInspecting(), (altitude ?? this.altitude) - this.altitude);
  }

  updateOffscreenMarker(
    marker: { element: HTMLElement; arrow: HTMLElement; distance: HTMLElement; title?: HTMLElement } | null,
    target: [number, number] | null,
    visible: boolean,
    titleText?: string,
    altitude?: number,
  ) {
    if (!marker) return;
    if (!visible || !target) {
      marker.element.style.display = 'none';
      return;
    }
    if (titleText && marker.title) setText(marker.title, titleText);
    // edge arrow only off-frame; in frame placeIndicator hides the HUD (map pin owns it)
    this.placeTargetIndicator(marker, target, Number.POSITIVE_INFINITY, altitude);
  }

  /**
   * `burn` — house windows on fire only (separate call type).
   * `crash` — 1–2 wrecks: roadside (often overturned), or nosed into a house with the
   * car on fire (house itself is not burning). Clear with null.
   */
  /** Plant an ambulance call's scene; all its details (cars, which way they lie) come from the call's `seed`. */
  setAmbulanceScene(kind: AmbulanceSite | null, at: Position | null, seed = 0): { site: AmbulanceSite; cars: number } | null {
    this.trafficBots = this.trafficBots.filter((b) => !isAmbulanceWreckId(b.id));
    // clear smolder unless the fire truck owns a live call
    if (!this.jobs.fire.active) this.combatLayer?.setFireHouse(null);
    if (!kind || !at) {
      this.combatLayer?.setTargets(this.combat.targetVehicles());
      return null;
    }
    if (kind === 'burn') {
      // cap pane scan — London blocks otherwise build thousands of windows in one hitch
      const facades = this.map.fireFacadesNear(at, 55, 24);
      if (facades?.panes.length && !this.jobs.fire.active) {
        const n = Math.min(facades.panes.length, 4 + (Math.abs(Math.round(at[0] * 1e4)) % 5));
        const panes = facades.panes.slice(0, n).map((p) => ({
          at: p.at as [number, number],
          altitude: p.altitude,
          oe: p.oe,
          on: p.on,
          hw: p.hw,
          hh: p.hh,
        }));
        this.combatLayer?.setFireHouse({ panes, available: Math.max(facades.panes.length, n) });
        this.combatLayer?.setTargets(this.combat.targetVehicles());
        return { site: 'burn', cars: 0 };
      }
      // no façade nearby — fall back to a roadside crash at the same pin
      return this.setAmbulanceScene('crash', at, seed);
    }
    seed >>>= 0;
    const roll = (salt: number) => jobRandom(seed, salt);
    // ~30% two-car pile-up; singles are the common roadside call
    const cars = roll(0xc1) < 0.3 ? 2 : 1;
    const facades = this.map.fireFacadesNear(at, 55, 24);
    const canHouse = Boolean(facades?.panes.length);
    // single car nosed into a house (car burns — house does not)
    const intoHouse = cars === 1 && canHouse && roll(0xc2) < 0.4;
    const baseHeading = roll(0xc3) * Math.PI * 2;
    const bots: { bot: TrafficBot; overturned: boolean; burning: boolean }[] = [];
    for (let i = 0; i < cars; i++) {
      const car = crashCars[Math.floor(roll(2 + i) * crashCars.length)];
      const heading = baseHeading + (i ? (roll(0xd0 + i) - 0.5) * 1.1 : 0);
      let pin: Position = [...at] as Position;
      if (i === 1) {
        const side = roll(0xe0) < 0.5 ? -1 : 1;
        const gap = 4.2 + roll(0xe1) * 2.2;
        pin = offsetPosition(at, Math.cos(baseHeading) * side * gap, -Math.sin(baseHeading) * side * gap);
      } else if (intoHouse && facades) {
        const pane = facades.panes[0];
        pin = offsetPosition(at, pane.oe * 2.4, pane.on * 2.4);
      }
      const id = ambulanceWreckId(i);
      const bot = createTrafficBot(id, t('ambulance.marker.crash'), car, this.trafficNetwork, pin, heading, new Set(), 'explore', seed + i, { min: 0, max: 40 });
      bot.controller.position = [...pin] as Position;
      bot.controller.heading = heading;
      bot.controller.speed = 0;
      bot.position = [...pin] as Position;
      bot.heading = heading;
      bot.route = [];
      bot.goal = null;
      bot.repathAt = Number.POSITIVE_INFINITY;
      // into house: car on fire, usually upright; roadside: often overturned, sometimes burning
      const overturned = intoHouse ? roll(0xf0 + i) < 0.25 : roll(0xf0 + i) < 0.7;
      const burning = intoHouse || roll(0xf8 + i) < 0.45;
      bots.push({ bot, overturned, burning });
    }
    this.trafficBots = [...this.trafficBots, ...bots.map((b) => b.bot)];
    this.combatLayer?.setTargets(this.combat.targetVehicles());
    for (const { bot, overturned, burning } of bots) {
      this.combatLayer?.plantPropWreck(bot.id, { overturned, burning });
    }
    return { site: 'crash', cars };
  }

  /** Map label for the fire call; HUD tip comes from the focus cycle. */

  /** Category chips + world plaques: only while the M map is open. */
  mapViewOpen() {
    return this.overviewTarget > 0 || this.overview > 0.4;
  }

  setMapViewUi(open: boolean) {
    if (this.mapViewUi === open) {
      this.places.refreshMapLabels(true);
      return;
    }
    this.mapViewUi = open;
    this.onMapView(open);
    // plaques stay in the 3D world while driving — only the chip strip is map-only
    this.places.refreshMapLabels(true);
  }

  /** A client owns its calls and chases even when it follows another player's road traffic. */
  private responseTraffic(): TrafficCar[] {
    return [...this.trafficBots
      .filter(bot => isEmergencyResponse(bot.id) || (this.crime.heist && bot.id.startsWith('police-')
        && this.combatLayer?.isTargetAlive(bot.id) !== false))
      .map(bot => ({ id: bot.id, car: bot.car.id, p: bot.position, h: bot.heading, s: bot.controller.speed,
        y: bot.car.id === POLICE_COPTER_ID ? bot.roadAltitude : undefined,
        hp: Math.round(this.combatLayer?.targetHp(bot.id) ?? bot.car.maxHp) })),
      // what we fight on a mission: the players round us see it and may join in
      ...this.board.sharedUnits()];
  }

  /** Down on the street, where a pump or a door is: not in the air, on a roof or on a bridge over it. */
  private atStreetLevel() {
    // The dragon can be standing with its feet on several different roofs.
    if (this.isDragon()) return !this.dragonFlight.aloft && !this.ground.airborne && !this.ground.plunge;
    if (this.fighterAirborne() || this.hoverFlight()) return false;
    const ground = this.map.groundAt(this.vehicle.position, null);
    return ground == null || this.altitude - ground < STREET_LEVEL;
  }

  private updateFuel(_dt: number) {
    const herePos = this.vehicle.position;
    const dragon = this.isDragon() ? giantOf(this.car.id) : null;
    const reachLimit = dragon ? dragon.track + dragon.soleRadius : 0;
    const at = (places: Iterable<Station>, reach: number) => {
      const place = atStation(herePos, places, reach, false, reachLimit);
      return place && this.atStreetLevel() ? place : null;
    };
    const station = at(this.places.stations.values(), SERVICE_REACH.fuel);
    const shop = at(this.places.repairShops.values(), SERVICE_REACH.repair);
    const dealer = at(this.places.dealerships.values(), SERVICE_REACH.dealer);
    const now = performance.now();
    const bank = at([...this.places.banks.values()].filter((b) => (this.crime.bankShut.get(b.id) ?? 0) <= now), SERVICE_REACH.bank);
    this.refuelling = false;
    // arriving (slowly) at a station, service, showroom or bank opens its dialog once per visit
    let here = station ?? shop ?? dealer ?? bank;
    if (dragon && here) {
      for (const other of [shop, dealer, bank]) {
        if (other && metersBetween(herePos, servicePoint(other)) < metersBetween(herePos, servicePoint(here))) here = other;
      }
    }
    if (!here) this.offeredService = null;
    // not before the saved run (purse, garage, health) is in: a dialog would show it empty
    else if (this.runReady && !this.resultOpen && here.id !== this.offeredService && Math.abs(this.vehicle.speed) < 7 && !this.eventOffer && !this.shops.serviceOpen && !this.dealer.open && !this.shops.bankOpen && !this.travel.open && !this.fuelOut && this.mode === 'roam') {
      this.offeredService = here.id;
      if (dealer && here.id === dealer.id) this.dealer.tryOpen(dealer);
      else if (bank && here.id === bank.id) this.shops.openBank();
      else this.shops.openService(here === station ? 'fuel' : 'repair');
    }
    // (not in a chase: dry, we sit there for the police; the tow would only carry us off)
    if (this.fuel.empty && Math.abs(this.vehicle.speed) < 0.3 && !this.fuelOut && !this.resultOpen && !station && !this.crime.heist) {
      this.fuelOut = true;
      this.keys.clear();
      this.onFuelOut(true);
    }
  }

  /**
   * No tow while the police are after us: it would carry us out of the chase. Says so and
   * answers true; false when a tow may come.
   */
  refuseTow() {
    if (!this.crime.heist && !this.purgatory) return false;
    this.say(t('tow.chase'), true);
    return true;
  }

  /** Tow truck (empty tank, or stuck — E): to the nearest known station, tank filled, for EVACUATION_COST coins. */
  evacuate() {
    if (!this.driving || this.transfer.pending || this.refuseTow()) return;
    // the nearest station whose ground is already loaded (the tow arrives at once)
    const nearStation = this.nearestReady(this.places.stations.values(), (s) => s.position);
    const near = nearStation ? { station: nearStation } : null;
    const finish = () => {
      this.playerMoney = Math.max(0, this.playerMoney - EVACUATION_COST);
      // The tow includes a full tank, charged only after arrival is ready.
      this.fuel.level = this.fuel.spec.tank;
      this.vehicle.speed = 0;
      this.vehicle.throttle = 0;
      this.bearing = this.chaseBearing(this.vehicle.heading);
      this.renderVehicle.reset(this.vehicle);
      this.accumulator = 0;
      this.collisionDirty = true;
      this.syncedAt = null;
      this.fuelOut = false;
      this.onFuelOut(false);
      this.say(near ? t('tow.done') : t(stationService(this.car.id) === 'battery' ? 'tow.charged' : 'tow.none'), true);
    };
    // no station loaded: a free spot on a road nearby (the tank is filled all the same)
    const towSpot = near ? near.station.position : this.spawn.nearbyRoadSpot();
    if (towSpot && this.mapLoaded) this.placeCarAt(towSpot, finish);
    else finish();
  }

  setPaused(value: boolean) {
    this.paused = value;
    this.audio.setMusicPaused(value);
    if (!value) return;
    // Pause simulation, never the world streamer (including a paused map blend).
    this.map.setStreamCalm(false);
    this.keys.clear();
    this.copterTap = null;
    if (this.copterSwing) this.copterSwing.next = undefined;
    this.copterWater = false;
    this.sideRide?.clearInput();
    this.dragging = false;
    this.mouseSkyEdge = 0;
    this.aimingFire = false;
    this.wormPressAt = null;
    this.combatLayer?.setFiring(false);
    this.combatLayer?.dinoSecondaryUp(true);
    this.aimHud(0, 0, false, false);
  }

  /** the camera is still flying in from the menu view (HUD waits for it) */
  get approaching() { return this.approachFrom != null; }

  /** A relocated pin may not have a tile until the fly-in. Never apply it after driving away. */
  private settleSpawnRoad() {
    const pending = this.pendingSpawnRoad;
    if (!pending) return;
    if (metersBetween(pending.position, this.vehicle.position) > 0.1) {
      this.pendingSpawnRoad = null;
      return;
    }
    const ground = spawnHeight(this, pending.position, pending);
    if (ground == null) return;
    this.pendingSpawnRoad = null;
    // the roof must carry us from the first step, before the walls around are next gathered
    if (pending.roofAltitude != null) {
      this.spawn.loadSpawnCollisions(pending.position, 120);
      this.collisionDirty = true;
    }
    this.altitude = ground;
    this.ground.wheelTargets.ready = false;
    this.ground.airborne = false;
    this.ground.climb = 0;
  }

  /** Into the car (or out). False when it could not start (the car is not affordable). */
  setDriving(value: boolean, approach = true): boolean {
    if (!value) {
      this.pendingSpawnRoad = null;
      this.cancelTransfer();
      this.race.cancelPreparation();
      if (this.driving) this.crime.abandon();
      this.carAirRoll.reset();
      this.copterTap = this.copterSwing = null;
      this.copterWater = false;
      this.sideRide.reset();
      this.parachuteOpen = false;
      this.parachuteSize = 0;
    }
    // the view from above belongs to one mode; switching modes lands back on the ground
    this.overview = 0;
    this.overviewTarget = 0;
    this.overviewFree = false;
    this.overviewLeave = null;
    this.map.setScreenStream(false);
    this.menuView = null;
    this.mouseSkyEdge = 0;
    const starting = value && !this.driving;
    this.driving = value;
    if (this.isFighter()) this.resetFighter();
    // after driving flips: keep / drop world plaques with the new mode
    this.setMapViewUi(false);
    if (starting) {
      this.northUp = false;
      this.fighterView = 0;
    }
    if (!value) {
      this.eventOffer = null;
      this.onEventOffer(null);
      this.onEventResult(null);
      this.hauler.release(null);
      // leaving the car drops an errand (its markers go with it)
      this.audio.errandMusic(false);
      if (this.board.errand) { this.board.clearErrand(); this.board.completeActiveMission(); }
      if (this.mode !== 'roam') {
        this.mode = 'roam';
        this.race.dropFinish();
        this.clearEventBots();
        this.playerHp = this.playerMaxHp;
      }
    }
    if (this.paused) this.setPaused(false);
    this.keys.clear();
    this.vehicle.speed = 0;
    this.vehicle.throttle = 0;
    this.last = 0;
    this.accumulator = 0;
    this.renderVehicle.reset(this.vehicle);
    if (!value) {
      this.aimScreen = null;
      this.aimingFire = false;
      this.combatLayer?.setFiring(false);
      this.combatLayer?.dinoSecondaryUp(true);
      this.shieldPressAt = this.cloakPressAt = null;
      this.wormPressAt = null;
      this.stopRoofBurst();
      this.combatLayer?.setAim(null);
      this.aimHud(0, 0, false, false);
      const moving = this.approachFrom != null;
      this.approachFrom = null;
      if (this.approachWait) {
        this.approachWait = 0;
        this.map.setStreamDestination(null);
      }
      if (moving) this.onApproach(false);
      if (this.mapShown) this.camera.showIntroMap();
      return true;
    }
    // Apply custom / save spawn before driving starts
    if (starting && this.spawn.customSpawn) {
      this.vehicle.position = [...this.spawn.customSpawn.position];
      this.vehicle.heading = this.spawn.customSpawn.heading;
      this.bearing = this.spawn.customSpawn.heading * 180 / Math.PI;
      this.spawn.spawnResolved = true;
      this.renderVehicle.reset(this.vehicle);
      this.accumulator = 0;
    }
    // The place may have been picked for a car, or saved in the air; where the jet stood, it stands again.
    const moved = starting && this.isFighter() && !this.spawn.customSpawn?.jetParked
      && this.spawn.settleJet(spawnHeight(this, this.vehicle.position, this.spawn.customSpawn));
    // First pull-out: buy the intro car if it isn't already in the garage
    if (starting && !this.garage.has(this.car.id)) {
      if (!isShopCar(this.car.id)) {
        this.driving = false;
        this.say(vehicleUnlockHint(this.car.id), true);
        return false;
      }
      const price = carPrice(this.car);
      if (price > this.playerMoney) {
        this.driving = false;
        this.say(t('event.broke', { fee: formatNumber(price) }), true);
        return false;
      }
      this.playerMoney -= price;
      this.garage.add(this.car.id);
    }
    if (this.spawn.spawnMarker) this.spawn.spawnMarker.getElement().style.display = 'none';
    // Disable map interactivity while driving
    this.map.setInteractive({ pan: false, rotate: false });
    const saved = moved ? null : this.spawn.customSpawn;
    if (starting && (this.settings.terrain || saved?.roofAltitude != null) && !this.isSaucer()) {
      this.pendingSpawnRoad = { position: [...this.vehicle.position], roadAltitude: saved?.roadAltitude, roofAltitude: saved?.roofAltitude };
      this.settleSpawnRoad();
    }
    if (starting && this.isSaucer()) this.spawnSaucer();
    if (starting && approach) {
      // Boot already warmed the ring. Keep upload work out of the fly-in, but
      // animate from the actual visible view instead of skipping its first half.
      this.map.endStreamBurst();
      this.map.setStreamCalm(true);
      this.feed.bootBurstUntil = 0;
      const center = this.map.getCenter();
      this.approachFrom = { center: [center.lng, center.lat], zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing(), elevation: this.map.getCenterElevation() };
      this.approachElapsed = 0;
      this.approachHeld = performance.now();
      // The menu can move the spawn outside the original boot disc. Keep
      // the overhead view until the new neighbourhood is resident.
      if (!this.map.areTilesLoadedAround(this.vehicle.position, APPROACH_RADIUS)) {
        this.approachWait = 6000;
        this.map.setStreamDestination(this.vehicle.position, APPROACH_RADIUS);
      }
      this.onApproach(true, this.approachWait > 0);
      return true;
    }
    // Save resume / arrive: sit in chase cam on the first frame (no intro fly-in)
    if (starting && this.mapShown) {
      this.map.setStreamCalm(false);
      this.map.endStreamBurst();
      this.bearing = this.chaseBearing(this.vehicle.heading);
      this.map.jumpTo(this.chaseViewAt(this.vehicle.position, this.altitude));
      this.feed.bootBurstUntil = 0;
    }
    // no fly-in this time (already driving, or straight into the chase cam): the page must
    // not wait for one
    if (this.approachFrom == null) this.onApproach(false);
    return true;
  }

  noteFrame(now: number) {
    if (!this.fpsStamp) this.fpsStamp = now;
    this.fpsFrames++;
    const span = now - this.fpsStamp;
    if (span < 400) return;
    this.fps = Math.round(this.fpsFrames * 1000 / span);
    this.fpsFrames = 0;
    this.fpsStamp = now;
  }

  /**
   * Our world: buildings are already drawn from tiles and unique per tile, so no
   * re-reading, dedup or near-set here. Collisions come straight from footprints.
   */
  private *collectWorldThree(refreshTiles: boolean): Generator<null, void> {
    const world = this.map.world;
    // a few hundred houses: read in one step, turned into walls over the next ones (the
    // old walls hold meanwhile), within the frame budget of pumpWorld
    const at: [number, number] = [this.vehicle.position[0], this.vehicle.position[1]];
    const solids = world.buildingsNear(at, 260, this.map.exaggeration);
    yield null;
    yield* this.collisions.updateSteps(at, solids);
    yield null;
    const center = this.map.getCenter();
    const focus: [number, number] = this.driving ? at : [center.lng, center.lat];
    this.syncedAt = [focus[0], focus[1]];
    yield null;
    yield* this.collectGround(refreshTiles, at);
    if (refreshTiles) this.tilesIngested = true;
    // After water + roads are in: place / re-check the default car on a free street.
    if (!this.spawn.spawnResolved && this.map.features('transportation').length) this.spawn.resolveSpawn();
    else if (this.spawn.spawnResolved) this.spawn.ensureDefaultSpawnClear();
  }

  *collectWorldSteps(refreshTiles: boolean): Generator<null, void> {
    yield* this.collectWorldThree(refreshTiles);
  }

  /** Roads, water, green areas and stations for collisions and gameplay. */
  private *collectGround(refreshTiles: boolean, focus: [number, number]): Generator<null, void> {
    if (!this.prunedAt || metersBetween(focus, this.prunedAt) >= 500) {
      yield* this.trafficNetwork.pruneSteps(focus, 6000);
      this.rails.prune(focus, 6000);
      this.prunedAt = focus;
      yield null;
    }
    // At most 2 * 1500 m between incremental reads, plus 2600 m of tile reach.
    const movedOutside = this.snapshotAt && metersBetween(focus, this.snapshotAt) >= 1500;
    if (!movedOutside && this.tilesIngested && (!this.coverageAt || metersBetween(focus, this.coverageAt) >= 180)) {
      for (const key of this.feed.residentKeys(focus)) {
        if (this.feed.needsIngest(key)) this.feed.pendingIngest.add(key);
      }
      this.coverageAt = focus;
    }
    let layersChanged = false;
    if (refreshTiles || movedOutside) {
      // Rebuild on boot, displacement or cache growth. Time alone changes no layers.
      // Bloat is measured against the last scoop: a fixed cap (8000 roads) was below what a
      // big city has in reach, so there every tile that came in re-read the whole city.
      const forceFull = !this.tilesIngested
        || movedOutside
        || this.cachedRoads.length > this.scoopRoads * 1.6 + 4000
        || this.cachedWater.length > this.scoopWater * 1.6 + 2000;

      if (forceFull) {
        const snapshot = yield* this.feed.snapshotLayers(focus);
        this.cachedWater = snapshot.water;
        this.cachedRoads = snapshot.transportation;
        this.cachedLanduse = snapshot.landuse;
        this.coverageAt = focus;
        layersChanged = true;
        this.scoopRoads = this.cachedRoads.length;
        this.scoopWater = this.cachedWater.length;
        yield null;
        for (const tile of snapshot.tiles.values()) yield* this.feed.indexRoads(tile.roads, tile);
        yield* this.places.collectStationsSteps(snapshot.poi);
        this.snapshotAt = focus;
      } else if (this.feed.pendingIngest.size) {
        let n = 0;
        for (const key of [...this.feed.pendingIngest]) {
          this.feed.pendingIngest.delete(key);
          if (this.feed.nearCar(key) && (yield* this.feed.absorbTile(key))) layersChanged = true;
          if (++n % 3 === 0) yield null;
        }
      }
    }
    if (yield* this.trafficNetwork.flushSteps()) yield null;
    // The pickup cache also expires on movement along already indexed roads.
    if (!this.purgatory) yield* this.coins.syncRoadPickupSteps();
    yield null;
    if (layersChanged) {
      yield* this.places.paintFuelStationsSteps();
      this.places.labelServices();
      this.travel.refreshMarkers();
      yield null;
    }
    if (layersChanged || !this.water.near(this.vehicle.position, 180)) {
      yield* this.water.collectSteps(this.vehicle.position, this.cachedWater, this.cachedRoads);
      yield null;
    }

  }

  private beginTrafficFrame() {
    this.trafficNetwork.beginFrame();
    if (!this.sideAskedAt || metersBetween(this.sideAskedAt, this.vehicle.position) > 1000) {
      this.sideAskedAt = [...this.vehicle.position];
      this.trafficNetwork.side = roadSideAt(this.vehicle.position[1], this.vehicle.position[0]);
    }
  }

  private updateApproach(dt: number, now: number) {
    if (!this.driving || this.paused || document.hidden || !this.approachFrom) return;
    this.accumulator = 0;
    this.renderVehicle.reset(this.vehicle);
    this.bearing = this.chaseBearing(this.vehicle.heading);
    if (this.approachWait) {
      this.approachWait = Math.max(0, this.approachWait - dt * 1000);
      if (this.approachWait && !this.map.areTilesLoadedAround(this.vehicle.position, APPROACH_RADIUS)) return;
      this.approachWait = 0;
      this.map.setStreamDestination(null);
      this.onApproach(true, false);
    }
    // The street's cars are put out while the view still stands, and drive as it comes down. Left to the
    // landing, their search for roads and kerbs and the first of each kind took ten long frames, just as
    // the player first looks round.
    this.beginTrafficFrame();
    this.combat.syncExtraTargets(dt, now);
    // The still map was drawn 20 times a second, and the card slowed down for it. Its first frames at
    // the full rate take several times as long as those a moment later, and the camera would jerk just where
    // it goes fastest. So they show the view that stands, and it sets off once the card keeps up.
    if (this.approachHeld) {
      if (performance.now() - this.approachHeld < APPROACH_HOLD_MS
        && !(this.map.gpuKeepsUp(this.approachHeld) && this.sharedTraffic.settled)) dt = 0;
      else this.approachHeld = 0;
    }
    // Advance only while this branch is active: settings, a hidden tab or a
    // suspended frame must not consume the animation and skip ahead on resume.
    this.approachElapsed = Math.min(this.approachMs, this.approachElapsed + dt * 1000);
    const raw = this.approachElapsed / this.approachMs;
    const view = cameraTransition(this.approachFrom, this.chaseViewAt(this.renderVehicle.position, this.altitude), raw);
    this.map.setStreamCalm(true);
    this.map.setScreenStream(false);
    this.map.jumpTo(view);
    this.map.setFocusCar(this.renderVehicle.position, this.altitude, this.renderVehicle.heading);
    if (raw >= 1) {
      this.approachFrom = null;
      this.onApproach(false);
      this.map.setStreamCalm(false);
      // The loader already warmed the look, the map and a short flight.
      // A burst here used an unlimited upload budget and froze the first seconds of driving.
    }
  }

  /** the camera's way from one end of the worm to the other: from where, and since when */
  private wormGlide: { from: Position; altitude: number; at: number } | null = null;
  /** where the chase camera last looked from */
  private chaseAt: { position: Position; altitude: number } | null = null;

  /** S (or W) with the worm's other end leading: that end leads now, and we are there. */
  private turnWorm(now: number) {
    const end = this.worm.turnAbout(this.vehicle, this.keys, this.altitude);
    if (!end) return;
    this.altitude = end.u;
    if (this.chaseAt) this.wormGlide = { from: this.chaseAt.position, altitude: this.chaseAt.altitude, at: now };
  }

  /** Where the camera follows: along the worm to its other end when that takes the lead, else right where we are. */
  private glideToEnd(here: Position, drawAltitude: number, now: number) {
    const glide = this.wormGlide;
    if (glide) {
      const t = (now - glide.at) / WORM_GLIDE_MS;
      if (t >= 1 || t < 0 || !this.isWorm()) this.wormGlide = null;
      else {
        const k = t * t * (3 - 2 * t);
        here = [glide.from[0] + (here[0] - glide.from[0]) * k, glide.from[1] + (here[1] - glide.from[1]) * k];
        drawAltitude = glide.altitude + (drawAltitude - glide.altitude) * k;
      }
    }
    this.chaseAt = { position: [here[0], here[1]], altitude: drawAltitude };
    return { here, drawAltitude };
  }

  /** What the worm's body is doing, for its model. */
  private wormMotion() {
    return { under: this.worm.under, seq: this.worm.seq, flipSeq: this.worm.flipSeq, rear: this.worm.rear, speed: this.vehicle.speed,
      peek: this.worm.peek, peekSeq: this.worm.peekSeq,
      arch: this.worm.arch, archSeq: this.worm.archSeq, slam: this.worm.slam, slamSeq: this.worm.slamSeq,
      swipe: this.worm.swipe, swipeSeq: this.worm.swipeSeq,
      emerge: this.isWorm() && this.worm.under && !this.worm.peeking && this.worm.peek === 0 ? { ok: this.worm.exitOk, ahead: WORM_EXIT_AHEAD } : null };
  }

  /**
   * The worm's step: RMB held takes it under the ground as it crawls, let go it comes out where there is
   * room over its head, and it does not dig under water. `idle`: dying or on the grid, RMB does nothing.
   */
  private stepWorm(keys: ReadonlySet<string>, idle: boolean) {
    this.worm.peekOk = !this.worm.under || this.wormCanSurface();
    this.worm.exitOk = !this.worm.under || this.wormCanExit();
    const wet = this.worm.under && this.wormOverWater(this.vehicle.position);
    if (this.purgatory && !this.worm.peekOk && !wet && !this.worm.peek && !this.combat.dying) {
      this.map.world.destruction?.hit({ at: [...this.vehicle.position], altitude: this.altitude, radius: 1,
        power: 1, arrival: 0, direct: 'dig' });
    }
    const { under, peek } = this.worm;
    // on an empty charge it can still crawl up out of the ground, no more
    const pressed = this.wormPressAt != null;
    if (this.fuel.empty && !idle && !pressed && (under || this.worm.passing)) keys = this.keys;
    // under the ground the button digs at once: there is no tap to tell it from
    let dig = this.wormPressAt != null && (under || performance.now() - this.wormPressAt >= WORM_DIG_HOLD_MS);
    if (dig && !under && keys.has(this.worm.lead) && this.wormOverWater(this.vehicle.position)) {
      dig = false;
      this.say(t('worm.nowater'));
    }
    this.worm.step(1 / 60, this.vehicle, keys, p => !this.worm.under || wet || !this.wormOverWater(p), idle ? null : dig, this.altitude);
    // in or out, it roars as it bites through the ground (pulled out from half way up, it has roared already)
    if (this.worm.under !== under && peek === 0) this.combatLayer?.wormHole(!this.worm.under);
  }

  /** A river, a lake or the sea under this spot (a bridge deck still counts: the water is below it). */
  private wormOverWater(at: Position) {
    return this.map.waterLevelAt(at) != null;
  }

  /** Room for it to crawl out: from where its head breaks through to where it is all the way up. */
  private wormCanExit() {
    const { position, heading } = this.vehicle;
    const walls = this.ground.wallClearance(WORM_CONTACT);
    return [WORM_EXIT_AHEAD, (WORM_EXIT_AHEAD + WORM_RAMP) / 2, WORM_RAMP].every(ahead => {
      const at = offsetPosition(position, Math.sin(heading) * ahead, Math.cos(heading) * ahead);
      // not in a house, nor with its side against one: it would stick there with its tail in the hole
      return this.wormCanSurface(at) && this.collisions.clearAt(at, heading, WORM_CONTACT, walls);
    });
  }

  /** Under, it can come up anywhere but in a house or a river. */
  private wormCanSurface(p = this.vehicle.position) {
    return this.map.world.roofAt(p[0], p[1], this.map.exaggeration) == null && this.map.waterLevelAt(p) == null;
  }

  private resetDragon() {
    // drawn at its flight height while aloft: whatever comes next stands where it really is
    if (this.dragonFlight.aloft) this.flightDrawAltitude = null;
    this.dragonFlight.reset();
    this.dragonTurn = 0;
    this.dragonRearUntil = 0;
    this.dragonSpin = 0;
    if (this.pendingTail != null) { window.clearTimeout(this.pendingTail); this.pendingTail = null; }
  }

  /** The dragon's legs and wings: flying (hanging in the air, beating hard), or on foot. */
  /** The lizard afloat: how far round its thrashing stride its legs are (cycles). Null: not swimming. */
  private lizardSwim: { phase: number } | null = null;
  private swimSoundAt = 0;

  /** Afloat (on its float height, not jumping or on a wall), the lizard's legs go round by themselves, faster with a key held. */
  private stepLizardSwim(dt: number, lizard: boolean, keys: ReadonlySet<string>) {
    const float = lizard && !this.spider.airborne && !this.spider.wallGrip ? this.ground.lizardFloat(this.vehicle.position, this.altitude) : null;
    if (float == null || Math.abs(this.altitude - float) > 0.3) {
      this.lizardSwim = null;
      return;
    }
    const going = ['KeyW', 'KeyS', 'KeyA', 'KeyD'].some(key => keys.has(key));
    this.lizardSwim ??= { phase: 0 };
    this.lizardSwim.phase += dt * (going ? LIZARD_SWIM_RATE.going : LIZARD_SWIM_RATE.idle);
  }

  /** Body and feet use the same nearest surface. A pier can end at the
   * underside of a deck, in which case climb up to the pavement above it. */
  private climbWall(from: Position, to: Position, altitude: number, walls?: ReturnType<ThreeMap['world']['footWalls']>) {
    const house = walls ? walls(from, to, altitude)
      : this.map.world.raycastBuildings(from, altitude, to, altitude, this.map.exaggeration);
    const bridge = this.collisions.bridgeWall(from, house?.point ?? to, altitude);
    if (!bridge) return house;
    const inside = offsetPosition(bridge.point, -bridge.normal[0] * 0.3, -bridge.normal[2] * 0.3);
    const deck = this.map.groundAt(inside, bridge.top);
    if (deck != null && deck > bridge.top && deck <= bridge.top + 4 && this.map.isDeckAt(inside, deck)) bridge.top = deck;
    return bridge;
  }

  /** The spider's or the lizard's motion for its legs (the dragon has its own). */
  private spiderMotion(): SpiderMotion {
    const swim = this.car.id === LIZARD_ID ? this.lizardSwim : null;
    if (swim) return { crouch: 0, airborne: true, swim: true, run: { phase: swim.phase, stride: LIZARD_SWIM_STRIDE, gallop: 1 } };
    return { crouch: this.spider.crouch, airborne: this.spider.airborne,
      jumpSpread: this.car.id === LIZARD_ID ? this.spider.jumpSpread : undefined, wallGrip: this.spider.wallGrip };
  }

  private dragonMotion() {
    const flight = this.dragonFlight;
    if (flight.airborne) return { airborne: true, crouch: 0, flying: true, hover: flight.hovering, bank: flight.bank };
    return { airborne: this.ground.airborne, crouch: 0 };
  }

  /** Which side of the dragon the sight is on: 1 right, -1 left. */
  private aimSide() {
    const target = this.combatLayer?.aimTarget();
    if (!target) return 1;
    const here = this.vehicle.position;
    const east = (target.position[0] - here[0]) * Math.cos(here[1] * Math.PI / 180), north = target.position[1] - here[1];
    const right = east * Math.cos(this.vehicle.heading) - north * Math.sin(this.vehicle.heading);
    return right < 0 ? -1 : 1;
  }

  /** The dragon on the wing, one step. */
  private stepDragonFlight(dt: number, keys: ReadonlySet<string>) {
    this.saucerPreviousAltitude = this.altitude;
    const result = this.dragonFlight.step(dt, this.vehicle, this.altitude, keys, {
      ground: p => this.map.groundAt(p, null) ?? this.map.waterLevelAt(p),
      roof: p => this.purgatory ? null : this.map.world.roofAt(p[0], p[1], this.map.exaggeration),
    });
    this.altitude = result.altitude;
    this.modelPitch = this.dragonFlight.pitch;
    if (result.event === 'landing') {
      this.ground.airborne = false;
      this.ground.climb = 0;
      this.ground.wheelTargets.ready = false;
      this.flightDrawAltitude = null;
      this.shake = Math.max(this.shake, 1);
    }
  }

  /** Out of a dead jet's fall before the move to the hospital. */
  resetFighterNow() { this.resetFighter(); }

  private resetFighter() {
    this.fighter.reset();
    this.fighterDrop = 0;
    this.fighterSteadyView = 0;
    this.fighterStreamAt = 0;
    this.map.setFlightStream(null);
    this.map.setMinimumViewDistance(this.board.invasionActive ? INVASION_VIEW_DISTANCE : 0);
    this.modelPitch = 0;
    this.modelRoll = 0;
    this.fighterPrevious = { altitude: this.altitude, pitch: 0, roll: 0 };
    this.flightDrawAltitude = null;
  }

  private resetSaucer(ground: number | null = null) {
    if (this.timeMachineFlight) this.nitro.active = false;
    this.timeMachineFlight = false;
    this.saucer.reset(ground, this.altitude);
    this.saucerPreviousAltitude = this.altitude;
    this.saucerCameraGround = null;
    this.flightDrawAltitude = null;
    this.fighterStreamAt = 0;
    this.map.setFlightStream(null);
  }

  private spawnSaucer(minAltitude = -Infinity) {
    const at = this.vehicle.position;
    const ground = this.map.groundAt(at, null) ?? this.map.waterLevelAt(at) ?? 0;
    const nearby = this.map.world.buildingsNear(at, UFO_RADIUS + 10, this.map.exaggeration);
    this.altitude = Math.max(minAltitude, saucerSpawnAltitude(ground, nearby.map(building => building.crest + building.roof.peak)));
    this.resetSaucer(ground);
    this.flightDrawAltitude = this.altitude;
    this.saucerCameraGround = ground;
  }

  private saucerViewAt(center: Position, altitude: number, dt?: number) {
    const ground = this.map.groundAt(center, null) ?? this.map.waterLevelAt(center) ?? this.saucerCameraGround ?? altitude;
    const last = this.saucerCameraGround ?? ground;
    // A passing roof stops the beam higher without pulling the camera up with it.
    this.saucerCameraGround = dt == null ? ground : Math.min(ground + 8, last + (ground - last) * (1 - Math.exp(-dt * 2.4)));
    return { center, ...saucerCamera(center[1], altitude, this.saucerCameraGround,
      UFO_RADIUS, UFO_BEAM_RADIUS, this.map.viewSize(), Math.sqrt(this.distance / cameraConfig.distance)) };
  }

  private chaseBearing(heading: number, flying = false) {
    return this.northUp && !flying ? 0 : heading * 180 / Math.PI + this.orbit;
  }

  /** Distance at the player's current zoom, grouped by the size of the model. */
  private chaseDistance() {
    const id = this.car?.id;
    if (id === FIGHTER_ID) return (38 + 22 * this.fighterView) * Math.sqrt(this.distance / cameraConfig.distance);
    if (isWallWalker(id)) return this.distance * 1.55;
    if (id === DINO_ID) return this.distance * 1.3 * DINO_SCALE;
    if (id === WORM_ID) return this.distance * 1.7 * DINO_SCALE * WORM_SCALE;
    if (id === DRAGON_ID) return this.distance * 4.6 * DINO_SCALE;
    const tracked = trackedOf(id);
    if (tracked) return this.distance * Math.max(1.35, tracked.scale) / 1.22;
    const length = this.car?.length;
    // Passenger cars, large service vehicles, hauler and double-decker.
    return this.distance * (length > 9 ? 2.5 : length > 6.4 ? 1.75 : length > 5.2 ? 1.3 : 1);
  }

  private chaseViewAt(here: Position, altitude: number, dt?: number): CameraView {
    const id = this.car?.id;
    const bearing = this.bearing;
    if (id === SAUCER_ID) {
      const view = this.saucerViewAt(here, altitude, dt);
      return this.seatChaseEye({ ...view, bearing }, 0, view.pitch, dt);
    }
    const distanceScale = id && (id === FIGHTER_ID || isWheeledCar(id)) ? cameraConfig.carAndFighterDistanceScale : 1;
    const nominalZoom = zoomForDistance(this.chaseDistance(), here[1], distanceScale);
    const ahead = lookAheadFor(nominalZoom, here[1]);
    const bearingRad = bearing * Math.PI / 180;
    const center = offsetPosition(here, Math.sin(bearingRad) * ahead, Math.cos(bearingRad) * ahead);
    let normalPitch = cameraConfig.pitch;
    if (id === FIGHTER_ID) {
      const flightPitch = 77 + fighterCameraPitch(this.modelPitch) * 14 * (1 - this.fighterSteadyView);
      normalPitch += (flightPitch - normalPitch) * this.fighterView;
    }
    return this.seatChaseEye({ center, zoom: nominalZoom, pitch: normalPitch, bearing, elevation: altitude },
      ahead, Math.max(cameraConfig.skyPivotPitch, normalPitch), dt);
  }

  /**
   * The chase eye trails behind and only a little above the vehicle. Coming down
   * a mountain, that puts it inside the slope just crossed: raise the view at
   * once, and let it settle back once the ground behind falls away.
   */
  private seatChaseEye(view: CameraView, ahead: number, pivotPitch: number, dt?: number): CameraView {
    const pitch = Math.max(cameraConfig.minPitch, Math.min(cameraConfig.maxPitch, view.pitch + this.pitch - cameraConfig.pitch));
    view.pitch = Math.min(pitch, pivotPitch);
    const height = this.map?.viewSize?.().height || cameraConfig.referenceHeight;
    // Scale map zoom with the viewport so the eye stays the same distance
    // behind the vehicle. The saucer already fits the viewport itself.
    if (ahead) view.zoom += Math.log2(height / cameraConfig.referenceHeight);
    const groundAt = this.map?.groundAt;
    const want = groundAt ? chaseEyeLift(view, height, (at) => groundAt.call(this.map, at, null), ahead) : 0;
    if (dt == null || want > this.cameraEyeLift) this.cameraEyeLift = want;
    else this.cameraEyeLift += (want - this.cameraEyeLift) * (1 - Math.exp(-dt * 2.8));
    const lift = this.cameraEyeLift >= 0.15 ? this.cameraEyeLift : 0;
    if (!lift && pitch === view.pitch) return view;
    // When the eye rises, turn it down through the change in angle to the
    // vehicle. Its screen position and any manual sky tilt are preserved.
    const slant = chaseSlant(view, height);
    const angle = view.pitch * Math.PI / 180;
    const back = slant * Math.sin(angle) - ahead, up = slant * Math.cos(angle);
    const correction = Math.atan2(up + lift, back) - Math.atan2(up, back);
    return pivotChaseView(view, slant, pitch - correction * 180 / Math.PI, lift);
  }

  private tryTimeMachineTakeoff(dt: number, gridded: boolean) {
    if (this.timeMachineFlight) return;
    const held = this.keys.has('Space');
    this.nitro.tick(dt, held, false, NITRO_BURN_S, !this.ground.airborne);
    if (!held || !this.nitro.available || this.fuel.empty || gridded
      || this.ground.plunge || this.hauler.towed || this.hauler.hangAltitude != null) return;
    this.resetSaucer(this.map.groundAt(this.vehicle.position, null));
    this.timeMachineFlight = true;
    this.vehicle.interruptClutch();
    this.ground.climb = 0;
    this.ground.wasOnRamp = false;
    this.ground.wheelTargets.ready = false;
  }

  private stepHover(dt: number, keys: ReadonlySet<string>) {
    this.saucerPreviousAltitude = this.altitude;
    if (this.isCopter()) {
      this.stepHunter(dt, keys);
      return;
    }
    const timeMachine = this.timeMachineFlight;
    const powered = !timeMachine || this.nitro.tick(dt, true, !this.fuel.empty, NITRO_BURN_S * 2, false);
    if (!timeMachine) {
      // the saucer's RMB held past a click is its cloak, and burns the nitro bar;
      // Shift+Space takes it down, Shift alone does nothing
      const shift = keys.has('ShiftLeft') || keys.has('ShiftRight');
      const down = shift && keys.has('Space');
      const cloak = this.cloakPressAt != null && performance.now() - this.cloakPressAt >= SHIELD_HOLD_MS;
      this.saucerCloak.set(this.nitro.tick(dt, cloak && this.driving && !this.paused), performance.now() / 1000);
      if (shift && !down) keys = new Set([...keys].filter(key => key !== 'ShiftLeft' && key !== 'ShiftRight'));
    }
    this.altitude = this.saucer.step(dt, this.vehicle, this.altitude, keys, (p, at) => ({
      ground: this.map.groundAt(p, timeMachine ? null : at) ?? this.map.waterLevelAt(p),
      roof: timeMachine ? Math.max(this.map.world.roofAt(p[0], p[1], this.map.exaggeration) ?? -Infinity,
        this.map.groundAt(p, at) ?? -Infinity)
        : this.map.world.roofSupportAt(p, UFO_RADIUS, this.map.exaggeration, saucerHullClearance),
    }), timeMachine ? (from, to, altitude) => this.collisions.blocked(from, to, this.vehicle.heading, 1, altitude) : undefined,
    timeMachine ? TIME_MACHINE_MOTION : undefined, powered, (p) => this.map.groundAt(p, null));
    if (timeMachine) {
      const settle = Math.exp(-dt * 10);
      this.modelPitch *= settle;
      this.modelRoll *= settle;
      this.ground.airborne = !this.saucer.landed;
      if (this.saucer.landed && (!powered || !this.keys.has('Space'))) {
        this.vehicle.speed = Math.max(-this.car.maxSpeed, Math.min(this.car.maxSpeed, this.vehicle.speed));
        this.resetSaucer();
      }
    }
  }

  /**
   * The Hunter where it is put down (a reload, a jump): on land it stands on its legs; over water
   * it comes in hanging over the surface, its rotors turning and its legs away, never in the water.
   */
  private spawnHunter() {
    const at = this.vehicle.position;
    const water = this.map.isDeckAt(at, this.altitude) ? null : this.map.waterLevelAt(at);
    if (water != null) {
      this.altitude = Math.max(this.altitude, water + HUNTER_WATER_HOVER);
      this.resetSaucer(water);
      this.resetHunter(true);
      this.flightDrawAltitude = this.altitude;
      return;
    }
    this.resetSaucer();
    this.resetHunter(false);
  }

  private resetHunter(flying: boolean) {
    this.copterTap = this.copterSwing = null;
    this.copterWater = false;
    this.hunterRotor = flying ? 1 : 0;
    this.hunterLegs = flying ? 0 : 1;
    this.hunterLean = { pitch: 0, roll: 0 };
    this.hunterSpeedBefore = this.vehicle.speed;
  }

  private tapCopter(key: 'KeyA' | 'KeyD', at: number) {
    if (this.car.id !== POLICE_COPTER_ID || !this.saucer.airborne
      || this.approaching || this.ground.plunge || this.combat.dying || this.fuel.empty
      || this.ufoBeam?.pilotAltitude != null || this.combatLayer?.immobilized?.('player', at)) return;
    if (this.copterSwing?.next) return;
    // Keep only the last direction locked for three seconds after levelling out.
    if (key === this.copterSwing?.key) {
      this.copterTap = null;
      return;
    }
    if (this.copterTap?.key !== key || at - this.copterTap.at > TAP_WINDOW_MS) {
      this.copterTap = { key, at, heading: this.vehicle.heading, wait: this.copterDodging ? TAP_WINDOW_MS / 1000 : 0 };
      return;
    }
    if (this.copterDodging && this.copterSwing) {
      this.copterSwing.next = key;
      this.copterTap = null;
      return;
    }
    // Undo the first tap's turn. The cabin hangs below the hub, so positive roll swings it left.
    this.vehicle.heading = this.copterTap.heading;
    this.copterTap = null;
    this.copterSwing = { key, elapsed: 0 };
  }

  /**
   * The Hunter: Space on the ground spins its rotors up (a second, "systems activated"), then it
   * lifts; held, it climbs, Shift takes it down, and it sets down where it meets the ground or a
   * roof, as the saucer does. W gathers speed with the nose down, S brakes with the nose up, A/D
   * turn it, banked. Its legs fold away once it is up, and come down again near the ground.
   */
  private stepHunter(dt: number, keys: ReadonlySet<string>) {
    const powered = !this.fuel.empty && !this.combat.dying;
    const landed = this.saucer.landed;
    const lifting = keys.has('Space') && powered;
    if (landed && lifting && this.hunterRotor === 0) {
      const voice = robotVoiceFor(this.car.id);
      if (voice && this.driving) this.audio.robotLine(voice, 'online');
    }
    // the rotors: up to speed in the spin-up, running on while it flies, winding down once it is set down
    const goal = powered && (!landed || lifting) ? 1 : 0;
    this.hunterRotor = goal ? Math.min(1, this.hunterRotor + dt / HUNTER_SPIN_UP_S)
      : Math.max(0, this.hunterRotor - dt * 0.3);
    // on the ground it does not move off till they are up to speed
    if (landed && this.hunterRotor < 1) keys = new Set([...keys].filter((key) => key !== 'Space'));
    // A first tap made during the swing can become a double tap just after levelling out.
    // Keep the nose steady while that tap is still eligible to chain.
    const tap = this.copterTap;
    if ((this.copterDodging || (tap && tap.wait > 0)) && (keys.has('KeyA') || keys.has('KeyD'))) {
      keys = new Set([...keys].filter(key => key !== 'KeyA' && key !== 'KeyD'));
    }
    if (tap && tap.wait > 0) tap.wait -= dt;
    this.altitude = this.saucer.step(dt, this.vehicle, this.altitude, keys, (p, at) => ({
      ground: this.map.groundAt(p, at) ?? this.map.waterLevelAt(p),
      roof: this.map.world.roofSupportAt(p, HUNTER_FOOTPRINT, this.map.exaggeration, () => 0),
    }), (from, to, altitude) => this.collisions.blocked(from, to, this.vehicle.heading, HUNTER_CONTACT, altitude),
    HUNTER_MOTION, powered);
    // the lean: nose down as it gathers speed and while W holds it on, nose up as it brakes; banked
    // into a turn the more the faster it goes
    const flying = !this.saucer.landed;
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const speed = this.vehicle.speed;
    const accel = (speed - this.hunterSpeedBefore) / dt;
    this.hunterSpeedBefore = speed;
    const top = HUNTER_MOTION.speed;
    const wantPitch = flying ? Math.max(-0.32, Math.min(0.3,
      0.06 * Math.max(0, forward) + 0.1 * Math.max(0, speed) / top + 0.014 * accel)) : 0;
    const wantRoll = flying ? steer * (0.1 + 0.32 * Math.min(1, Math.abs(speed) / (top * 0.4))) : 0;
    const ease = 1 - Math.exp(-dt * 3);
    this.hunterLean.pitch += (wantPitch - this.hunterLean.pitch) * ease;
    this.hunterLean.roll += (wantRoll - this.hunterLean.roll) * ease;
    // the model's lean as the layer reads it: nose up and right side down (+)
    this.modelPitch = -this.hunterLean.pitch;
    this.modelRoll = this.hunterLean.roll;
    const canSwing = powered && this.saucer.airborne;
    if (!canSwing) this.copterTap = null;
    const swing = this.copterSwing;
    if (swing) {
      const active = this.copterDodging;
      swing.elapsed += dt;
      if (swing.elapsed >= POLICE_SWING_SECONDS + POLICE_SWING_REPEAT_DELAY - 1e-9) {
        this.copterSwing = null;
      } else if (active && (!canSwing || swing.elapsed >= POLICE_SWING_SECONDS - 1e-9)) {
        // A touchdown ends protection and starts the same repeat delay as levelling out.
        swing.elapsed = POLICE_SWING_SECONDS;
        this.modelRoll = this.hunterLean.roll = 0;
        if (canSwing && swing.next) this.copterSwing = { key: swing.next, elapsed: 0 };
        swing.next = undefined;
      } else if (active) {
        // Ease into the full bank and settle back on course. Leave room for the low blade near a roof.
        const t = swing.elapsed / POLICE_SWING_SECONDS;
        const weight = Math.sin(Math.PI * t) ** 2 * Math.min(1, this.saucer.clearance / 3);
        const peak = swing.key === 'KeyA' ? POLICE_SWING_ANGLE : -POLICE_SWING_ANGLE;
        this.modelRoll += (peak - this.modelRoll) * weight;
      }
    }
    // the legs: folded away once it is up past a few metres, down again on the way in
    const height = this.saucer.heightAboveGround(this.altitude);
    const legs = !flying || height < 7 ? 1 : 0;
    this.hunterLegs = legs ? Math.min(1, this.hunterLegs + dt / 1.2) : Math.max(0, this.hunterLegs - dt / 1.2);
    this.ground.airborne = flying;
  }

  /**
   * The jet, the Hunter, the saucer, the spider and the worm down on the water (not flying over it, not on
   * a bridge): a splash, they sink and come back up on land. Cars, tanks and walkers do this in
   * Ground (and wade where it is shallow). A lizard, a spider and a worm walk the bed, and
   * sink once the body itself is under the water.
   */
  private sinkInWater() {
    if (this.ground.plunge || this.hauler.hangAltitude != null || this.hauler.towed) return;
    // (the time machine sets down as a car: Ground has it then)
    const saucer = this.isSaucer() || this.isCopter();
    if (!this.isFighter() && !saucer && !this.isSpider() && !this.isWorm()) return;
    const flying = this.isFighter() ? this.fighter.airborne || this.fighter.buried
      : saucer ? !this.saucer.landed
      : this.isSpider() && this.spider.climbing;
    // (underground it stays on the land side of a river: it does not dig under the water)
    if (flying || this.isWorm() && this.worm.buried) return;
    const at = this.vehicle.position;
    const level = this.map.waterLevelAt(at);
    if (level == null || this.altitude > level + 0.7) return;
    if (this.map.isDeckAt(at, this.altitude, true) || !this.water.covers(at)) return;
    // on the bed with the body still out of the water: stay, and the water drags. Under: sink.
    // The lizard never sinks: out of its depth it swims, low in the water (user, 2026-12-18)
    if (this.isSpider() || this.isWorm()) {
      const water = this.ground.waterAt(at);
      if (this.car.id === LIZARD_ID || !this.ground.bodyUnder(water)) {
        this.ground.dragWade(1 / 60, water);
        return;
      }
    }
    if (this.isFighter()) this.resetFighter();
    if (this.isSpider()) this.spider.reset();
    this.ground.beginPlunge(level);
  }

  /** how fast the jet is dropping off the edge of a roof (m/s) */
  private fighterDrop = 0;

  private stepFighter(dt: number, keys: ReadonlySet<string>, tethered = false) {
    if (tethered && !this.fighter.invulnerable && this.vehicle.speed > WEB_CRAWL) this.vehicle.speed *= Math.exp(-dt * 3.5);
    const heading = this.vehicle.heading;
    this.fighterPrevious = { altitude: this.altitude, pitch: this.fighter.pitch, roll: this.fighter.roll };
    const { width, height } = this.map.viewSize();
    const point = this.aimScreen;
    const cursor = point && !this.mapInspecting()
      ? { x: point[0] / Math.max(1, width) * 2 - 1, y: 1 - point[1] / Math.max(1, height) * 2 }
      : { x: 0, y: 0 };
    const dying = this.combat.dying;
    if (dying && this.fighter.airborne && !this.fighter.falling) this.fighter.fall();
    const result = this.fighter.step(dt, this.vehicle, this.altitude, dying ? new Set<string>() : keys, dying ? { x: 0, y: 0 } : cursor, {
      surface: p => {
        const water = this.map.waterLevelAt(p);
        // on its wheels a roof it was left on carries it; in the air a roof is an obstacle
        const roof = this.fighter.airborne ? null : this.collisions.supportAt(p, this.altitude + 0.6);
        const terrain = this.map.groundAt(p, this.altitude);
        const ground = roof == null ? terrain : Math.max(terrain ?? -Infinity, roof);
        return ground == null && water == null ? null : { ground: Math.max(ground ?? -Infinity, water ?? -Infinity), water: water != null && (ground == null || water >= ground - 0.3) };
      },
      blocked: (from, altitude, to, nextAltitude, taxiSpeed) => {
        if (this.ground.trainShot(from, altitude + 0.9, to, nextAltitude + 0.9)) return true;
        if (taxiSpeed != null) {
          return this.map.taxiProbeBlocked(from, to, altitude + 1.4, this.vehicle.heading, taxiSpeed,
            (kind, height) => this.audio.knocked(kind, taxiSpeed, height));
        }
        const hit = this.map.raycastBuildings(from, altitude + 1.4, to, nextAltitude + 1.4);
        if (!hit) return false;
        // a wall (not a roof): the pieces fly back off its face, not on into the house
        const normal = hit.normal;
        return { wall: normal && Math.abs(normal[1]) < 0.5 ? [normal[0], normal[2]] : undefined };
      },
    }, !this.fuel.empty, tethered);
    // Rolled off the edge of a roof it drops, it does not appear at the bottom.
    const drop = this.altitude - result.altitude;
    if (!this.fighter.airborne && !result.event && (drop > 0.6 || this.fighterDrop > 0 && drop > 0)) {
      this.fighterDrop += GRAVITY * dt;
      this.altitude = Math.max(result.altitude, this.altitude - this.fighterDrop * dt);
    } else {
      this.fighterDrop = 0;
      this.altitude = result.altitude;
    }
    // At the top of the half-loop, the same inverted pose is expressed on the reverse heading.
    if (Math.abs(this.vehicle.heading - heading) > Math.PI / 2) {
      this.renderVehicle.capture(this.vehicle);
      this.fighterPrevious.pitch = this.fighter.pitch;
      this.fighterPrevious.roll = this.fighter.roll;
    }
    if (result.event === 'takeoff') this.say(t('fighter.takeoff'), true);
    else if (result.event === 'landing') { this.map.setFlightStream(null); this.say(t('fighter.landed'), true); }
    else if (result.event === 'crash') {
      if (this.webbedUntil > 0) {
        this.webbedUntil = 0;
        this.combatLayer?.setPlayerWeb(null);
      }
      // down on the water, not shot down: a splash and it sinks (sinkInWater), no fireball
      const level = this.map.waterLevelAt(this.vehicle.position);
      const ditched = !dying && !this.fighter.buried && level != null && this.altitude <= level + 1
        && this.water.covers(this.vehicle.position);
      // shot down: the jet goes to pieces where it went in (the camera stays there) till the wreck is cleared
      if (!this.fighter.buried) this.resetFighter();
      const impact = result.impact ?? { speed: this.vehicle.speed };
      this.vehicle.speed = 0;
      if (ditched) return;
      if (dying) this.combat.deathImpact(impact);
      else this.combat.damagePlayer(this.playerMaxHp, undefined, result.impact);
    }
  }

  tick = (now: number) => {
    if (this.disposed) return;
    const cpuStart = performance.now();
    let reported = false;
    try {
    this.frame = requestAnimationFrame(this.tick);
    if (document.hidden || this.map.contextLost) {
      this.last = 0;
      return;
    }
    if (this.map.leaveFrameOut()) return;
    const elapsed = this.last ? (now - this.last) / 1000 : 0;
    const dt = Math.min(elapsed, 0.1);
    this.last = now;
    this.noteFrame(now);
    if (!this.ready) return;
    this.tickTransfer(now);
    // fly-in: no world scoops / traffic / physics — those were the 17 fps хрясть
    if (!this.approachFrom || this.approachWait) this.feed.pumpWorld(now);
    // The coupling, collisions and train meshes must all use this frame's wagons.
    if (!this.approachFrom) this.sound.updateTrains(dt);
    if (this.pendingSpawnRoad) this.settleSpawnRoad();
    if (this.driving && !this.paused && !document.hidden && this.approachFrom) {
      this.updateApproach(dt, now);
    } else if (this.driving && !this.paused && !this.transfer.pending && !document.hidden) {
      if (this.purgatory && !this.purgatory.finished && !this.combat.dying) this.purgatory.seconds += elapsed;
      // after a long frame at most four steps catch up (the rest of the time is let go): six
      // steps of the car, the bots and their walls made the next frame long as well, and the one after
      this.accumulator = Math.min(this.accumulator + dt, 4 / 60 + 1e-6);
      let blocked = false;
      // in the water any of them sinks (the jet, the saucer and the spider too: they once floated)
      this.ground.tickPlunge(now);
      this.ground.noteDry(now);
      const gridded = this.race.countdown(now);
      const stunned = this.combatLayer?.immobilized?.('player', now);
      const lifted = this.ufoBeam.pilotAltitude != null;
      this.beginTrafficFrame();
      const simulationStart = this.map.perfMonitor ? performance.now() : 0;
      let botMs = 0;
      while (this.accumulator >= 1 / 60) {
        // before anything looks at how far it has moved: it has not, its other end leads now
        if (this.isWorm() && !this.ground.plunge && !this.hauler.onCable && !lifted && !stunned && !gridded && !this.combat.dying) this.turnWorm(now);
        this.renderVehicle.capture(this.vehicle);
        const previous: [number, number] = [...this.vehicle.position];
        const oldHeading = this.vehicle.heading;
        // An empty tank: no throttle, no boost; the car rolls out.
        const dino = this.isDino();
        const giant = giantOf(this.car.id);
        const timeMachine = this.car.id === TIME_MACHINE_ID;
        if (timeMachine) this.tryTimeMachineTakeoff(1 / 60, gridded);
        const dragonAir = this.isDragon() && this.dragonFlight.aloft;
        const hover = this.isSaucer() || this.timeMachineFlight || dragonAir || this.isCopter();
        const worm = this.isWorm();
        const tank = trackedOf(this.car.id);
        const contactScale = giant ? giant.scale : worm ? WORM_CONTACT : tank?.scale ?? 1;
        this.tickShield(1 / 60);
        if (!stunned && !this.isFighter() && !this.isSpider() && !hover && !this.isTank() && !giant && !timeMachine && !worm) this.tickNitro(1 / 60);
        const held = hover || this.isSpider() || (!timeMachine && this.nitro.active) || !this.keys.has('Space')
          ? this.keys : new Set([...this.keys].filter(key => key !== 'Space'));
        // The dragon can still land on an empty charge. Shift+Space uses no boost.
        const dragonDown = dragonAir && dragonLift(held) < 0;
        const blockSpace = giant && !dragonAir || this.fuel.empty && !dragonDown;
        const driveKeys = this.combat.dying ? new Set<string>() : this.fuel.empty || blockSpace && held.has('Space')
          ? new Set([...held].filter(key => !(this.fuel.empty && (key === 'KeyW' || worm && key === 'KeyS')) && !(blockSpace && key === 'Space')))
          : held;
        if (this.ground.plunge || this.ground.airborne || this.hauler.onCable || hover || lifted || stunned || gridded || this.combat.dying) {
          this.sideRide.reset();
        }
        const travelled = this.vehicle.distance;
        // sinking: the body only goes down (tickPlunge), nothing drives it
        if (this.ground.plunge) {
          // The rotors coast to a stop before they go under.
          if (this.isCopter()) this.hunterRotor = Math.max(0, this.hunterRotor - 1 / 60);
        } else if (lifted || stunned) {
          // A lifted jet resumes its flight when released. Electric drives restart from rest.
          if (stunned) this.vehicle.speed = this.vehicle.boost = this.vehicle.strafe = this.vehicle.jetUp = 0;
          this.vehicle.idleOnCable(1 / 60);
          this.saucerPreviousAltitude = this.altitude;
          this.fighterPrevious.altitude = this.altitude;
        } else if (this.hauler.onCable) this.vehicle.idleOnCable(1 / 60);
        else if (this.isFighter()) this.stepFighter(1 / 60, driveKeys, now < this.webbedUntil);
        else if (this.isTank()) this.vehicle.driveTracks(1 / 60, driveKeys, this.car.maxSpeed, this.car.acceleration);
        else if (this.isWorm()) this.stepWorm(gridded ? new Set<string>() : driveKeys, gridded || this.combat.dying);
        else if (hover) {
          if (gridded) this.saucerPreviousAltitude = this.altitude;
          else if (dragonAir) this.stepDragonFlight(1 / 60, driveKeys);
          else this.stepHover(1 / 60, driveKeys);
        }
        else if (this.isSpider()) {
          if (!gridded && this.hauler.hangAltitude == null && !this.hauler.towed) {
            const lizard = this.car.id === LIZARD_ID;
            this.altitude = this.spider.step(1 / 60, this.vehicle, this.altitude, driveKeys, {
              // the bed, so they walk the bottom; sinkInWater takes them once the body is under.
              // The lizard, out of its depth, floats instead
              ground: (p, at) => (lizard ? this.ground.lizardFloat(p, at) : null) ?? this.ground.bedAt(p, at) ?? this.map.groundAt(p, at),
              roof: p => this.map.world.roofAt(p[0], p[1], this.map.exaggeration)
                ?? (this.map.isDeckAt(p, this.altitude) ? this.map.groundAt(p, this.altitude) : null),
              wall: (from, to, at) => this.climbWall(from, to, at),
              carSupport: (p, at) => this.combatLayer?.lizardCarSupport(p, at) ?? null,
            }, lizard, this.lizardSwim ? LIZARD_SWIM_SPEED : Infinity, this.lizardSwim != null);
            this.stepLizardSwim(1 / 60, lizard, driveKeys);
          }
          this.modelPitch = this.spider.pitch;
        }
        else if (this.isWalker()) {
          const legs = giant ?? resolveLoadout(this.mechLoadout).chassis;
          const jet = 'jet' in legs ? legs : null;
          const takeoff = dino && this.ground.dinoJump(1 / 60, this.keys.has('Space'),
            !this.fuel.empty && !gridded && this.hauler.hangAltitude == null && !this.hauler.towed);
          const dragon = this.isDragon();
          // the dragon: reared up it stands; a tail strike swings it a quarter turn (its own A/D wait)
          // …and turning its circle of the fire spiral it stands on the spot too
          const reared = dragon && (now < this.dragonRearUntil || this.dragonSpin > 0);
          const legKeys = reared ? new Set<string>()
            : dragon && this.dragonTurn !== 0 ? new Set([...driveKeys].filter(key => key !== 'KeyA' && key !== 'KeyD')) : driveKeys;
          if (dino && this.ground.dinoInLeap) this.vehicle.leap(1 / 60, driveKeys, this.ground.dinoLeapPace, takeoff, this.ground.dinoLeapRemaining, legs.turnRate);
          else {
            // the dinosaur's run-up: W held on, faster and longer strides, then bounds; the faster
            // it runs, the wider it has to turn
            const running = dino ? this.ground.dinoRun(1 / 60, legKeys.has('KeyW') && !legKeys.has('KeyS'),
              !this.fuel.empty && !gridded && this.hauler.hangAltitude == null && !this.hauler.towed) : legs.speed;
            // let go of W at a run: it pulls up (walk() only sheds pace over the walking one with jets)
            const pace = dino && !legKeys.has('KeyW') ? Math.max(running, Math.abs(this.vehicle.speed)) : running;
            const turnRate = dino ? legs.turnRate * Math.max(0.3, Math.min(1, legs.speed * 1.6 / Math.max(1, Math.abs(this.vehicle.speed)))) : legs.turnRate;
            const response = dino ? this.dinoPaceResponse(pace, legKeys) : dragon ? 3.2 : giant ? 1.1 : 0;
            this.vehicle.walk(1 / 60, legKeys, pace, turnRate, jet?.jet ?? 1, jet?.thrust ?? 0,
              this.ground.airborne && !dino, response, this.nitro.active);
          }
          if (dragon && this.dragonSpin > 0) {
            const turn = Math.min(this.dragonSpin, Math.PI * 2 / (DRAGON_SPIRAL_MS / 1000) / 60);
            this.vehicle.heading += turn;
            this.dragonSpin -= turn;
          }
          if (dragon && this.dragonTurn !== 0) {
            const rate = Math.PI / 2 / (0.55 * DRAGON_TAIL_MS / 1000) / 60;
            const turn = Math.sign(this.dragonTurn) * Math.min(Math.abs(this.dragonTurn), rate);
            this.vehicle.heading += turn;
            this.dragonTurn -= turn;
          }
          if (dragon && !reared && this.dragonTurn === 0 && !gridded && !this.fuel.empty && !this.combat.dying
            && this.hauler.hangAltitude == null && !this.hauler.towed && this.dragonFlight.takeOff(this.vehicle, this.keys)) {
            this.ground.airborne = true;
            this.saucerPreviousAltitude = this.altitude;
            this.flightDrawAltitude = this.altitude;
          }
          if (!giant && driveKeys.has('Space')) {
            const forward = driveKeys.has('KeyW') && !driveKeys.has('KeyS');
            this.ground.jetLift(1 / 60, this.vehicle.boost, this.vehicle.jetUp, forward);
          }
        } else this.vehicle.step(1 / 60, this.sideRide.driveKeys(driveKeys), this.stepConfig(), isWheeledCar(this.car.id));
        if (this.isWorm() && !this.worm.under && !this.ground.plunge) {
          const bed = this.ground.bedAt(this.vehicle.position, this.altitude);
          if (bed != null) this.altitude = bed;
        }
        if (!gridded) this.sinkInWater();
        if (gridded || this.ground.plunge) {
          // On the grid revs may build for a clutch launch, but the car stays put.
          this.vehicle.position = previous;
          this.vehicle.heading = oldHeading;
          this.vehicle.speed = 0;
        }
        // consumption follows the car's own distance (scale-independent)
        if (!this.purgatory) this.fuel.burn(this.vehicle.distance - travelled, 1 / 60, this.isMech() ? this.nitro.active : driveKeys.has('Space') && !dragonDown);
        else if (this.isDragon() && !this.ground.plunge && !this.combat.dying && this.map.world.destruction) {
          this.purgatory.ram(this.map.world.destruction, this.vehicle, this.altitude, dragonAir, now);
        }
        // knock trees/lamps on the bumper sweep — before walls/water rewrite the segment.
        // At ~250 km/h the centre point tunnels past trunks / skips while airborne over bumps;
        // stretch nose→tail and keep testing while still near the ground.
        const intended: [number, number] = [...this.vehicle.position];
        if (!this.isFighter() && !hover && !this.ground.plunge && !gridded && !this.hauler.onCable && Math.abs(this.vehicle.speed) > 1.5 && !(worm && this.worm.buried)) {
          const ground = this.map.groundAt(intended, this.altitude) ?? this.altitude;
          const nearGround = !this.ground.airborne || this.altitude - ground < 3.5;
          if (nearGround) {
            const len = giant ? giant.length : this.car.length;
            const se = Math.sin(this.vehicle.heading), ne = Math.cos(this.vehicle.heading);
            const from = offsetPosition(previous, -se * len * 0.2, -ne * len * 0.2) as [number, number];
            const to = offsetPosition(intended, se * len * 0.55, ne * len * 0.55) as [number, number];
            const knocked = this.map.knockDown(from, to, this.altitude, 1.7 * contactScale, Math.abs(this.vehicle.speed));
            if (knocked.kind != null) this.audio.knocked(knocked.kind, Math.abs(this.vehicle.speed), knocked.height);
            if (knocked.clearedSolid) {
              // shelter / dumpster footprint gone — drop it from the walls this step so we don't
              // stick (rebuilding every house within 260 m here was a spike each hit in a chase);
              // the regular refresh soon after rebuilds the set as it now is
              if (!knocked.clearedAt || !this.collisions.dropSmallAt(knocked.clearedAt, 5)) {
                this.collisions.update(
                  this.vehicle.position,
                  this.map.world.buildingsNear(this.vehicle.position, 260, this.map.exaggeration),
                );
              }
              this.collisionDirty = true;
            }
            if (knocked.slowKmh > 0 && this.car.id !== BATMOBILE_ID && !this.isWalker() && !this.isTank() && !worm) {
              // tree/shelter −50, bin/dumpster −10 — Batmobile shrugs it off
              const hit = kmhToMs(knocked.slowKmh);
              this.vehicle.speed = Math.sign(this.vehicle.speed) * Math.max(0, Math.abs(this.vehicle.speed) - hit);
            }
          }
        }
        // In Purgatory the chest and feet break the obstacles they touch. The
        // normal bumper sweep would stop the dragon before that contact, even
        // on a bridge. Ground.plantWheels still resolves support under each foot.
        const checksStreetCollisions = !(this.purgatory && this.isDragon()) && !this.isFighter() && !this.isSpider() && !hover
          && !this.ground.plunge && !this.hauler.onCable && !(worm && this.worm.buried);
        if (this.wallHeld > 0) this.wallHeld--;
        if (checksStreetCollisions && this.ground.airborne) {
          this.ground.resolveAirborneWall(previous, contactScale);
        }
        if (checksStreetCollisions && !this.ground.airborne) {
          const clearance = tank ? trackCeiling(tank, this.map.groundAt(previous, this.altitude), this.altitude)
            : this.altitude + (giant ? giant.step : 0);
          const building = this.sideRide.active
            ? this.ground.resolveSideRide(this.sideRide, previous, oldHeading, 1 / 60)
            : this.collisions.resolve(previous, this.vehicle.position, this.vehicle.heading, contactScale, this.ground.wallClearance(contactScale, clearance));
          // how hard the wall hit: the speed it took off our step (m/s); a head-on hit at speed
          // often comes back as a slide along the wall, so both cases are measured the same way
          const wanted = this.vehicle.position as [number, number];
          const wallHit = (building.stopped || building.slid) ? metersBetween(wanted, building.position as [number, number]) * 60 : 0;
          const fast = Math.abs(this.vehicle.speed) > kmhToMs(WALL_COIN_KMH);
          // the crash is the hit itself (or a harder one), not every step of being held against the wall
          if (wallHit > 3 && wallHit > this.wallHitBefore * 1.5) this.audio.crash(wallHit / 30);
          this.wallHitBefore = wallHit;
          // wedged: sliding along a wall and getting nowhere (a corner, the gas held down)
          const stuck = building.slid && !building.stopped && metersBetween(previous as [number, number], building.position as [number, number]) < 0.02;
          this.wedgedSteps = stuck ? this.wedgedSteps + 1 : 0;
          // faster than 100 km/h into a wall (not a graze): three coins jump out of it
          if (!this.purgatory && fast && wallHit > WALL_COIN_HIT && now - this.coins.wallCoinsAt > 1500) {
            this.coins.wallCoinsAt = now;
            // the faster, the more: 100 km/h → 3, 150 → 5, 200 → 10
            const kmh = msToKmh(Math.abs(this.vehicle.speed));
            this.coins.wallCoins(building.position as [number, number], oldHeading, kmh >= 200 ? 10 : kmh >= 150 ? 5 : 3);
          }
          if (building.stopped) {
            this.vehicle.position = building.position;
            this.vehicle.heading = oldHeading;
            this.vehicle.speed = 0;
            blocked = true;
          } else if (building.slid) {
            this.vehicle.position = building.position;
            // a shallow graze keeps its speed (heavy damping made corners sticky), a steep one loses
            // what went into the wall; a car that is not moving at all comes to rest
            this.vehicle.speed *= Math.min(this.skimWall(building.along ?? 1), this.wedgedSteps >= 5 ? 0.8 : 1);
          }
          if (this.sideRide.active) this.ground.stepSideRide(this.sideRide, driveKeys, 1 / 60);
          // (the shore is no wall: it wades in, and sinks where it is too deep, see Ground.plantWheels)
        }
        // impound car waits still on the pin until hooked; a crash wreck stays planted
        const botsStart = this.map.perfMonitor ? performance.now() : 0;
        this.botDriver.step(now, (bot) => gridded || this.combatLayer?.immobilized?.(bot.id, now) || this.emergency.isParked(bot.id) || bot.id === this.hauler.haul?.id
          || (bot.id === TOW_CAR_ID && this.jobs.impoundActive && this.hauler.haul?.id !== TOW_CAR_ID)
          || isAmbulanceWreckId(bot.id));
        if (!this.isFighter() && !hover && !this.hauler.onCable && !(this.isWorm() && this.worm.buried)) {
          const struck = this.ground.trainStrike(this.vehicle, this.altitude, this.car);
          if (struck) this.combat.struckByTrain(struck, now);
        }
        for (const bot of this.trafficBots) {
          if (bot.car.id === POLICE_COPTER_ID) continue;
          if (this.ground.trainBlock(bot.controller, bot.roadAltitude ?? this.map.groundAt(bot.position, null) ?? 0, bot.car)) bot.position = [...bot.controller.position];
        }
        if (this.map.perfMonitor) botMs += performance.now() - botsStart;
        if (giant && !dragonAir) {
          this.ground.plantWheels(1 / 60, now, this.vehicle);
          // the dragon's feet crush what they come down on in the layer (its rig knows where they land)
          if (dino && !gridded && !this.approachFrom && !this.mapInspecting() && !this.ground.plunge
            && this.hauler.hangAltitude == null && !this.hauler.towed) {
            const feet = this.dinoFeet.step(1 / 60, this.vehicle.position, this.vehicle.heading, this.altitude, this.ground.airborne, (point, radius) => {
              const terrain = this.map.groundAt(point, this.altitude);
              const roof = this.collisions.supportAt(point, this.altitude + giant.step, radius);
              if (terrain == null) return roof;
              return roof == null ? terrain : Math.max(terrain, roof);
            });
            this.combatLayer?.dinoRunOver(feet, now, true);
          } else this.dinoFeet.reset();
        }
        // These controllers resolve support on fixed ticks. A render-only frame
        // immediately after a swap must not cancel the chute before the first tick.
        if (giant || this.isSpider()) this.stepParachute(1 / 60);
        const roadContact = !this.fighterAirborne() && (!this.isSpider() || !this.spider.climbing) && !hover && !(worm && this.worm.buried);
        this.combat.resolveVehicleContacts(now, roadContact);
        if (roadContact) {
          this.players.bump(now);
          if (!this.purgatory) this.coins.collectRoadPickups();
        }
        this.accumulator -= 1 / 60;
      }
      this.map.perfMonitor?.reportStages({
        'perf.stage.sim': performance.now() - simulationStart,
        'perf.stage.bots': botMs,
      });
      if (this.mode === 'roam' || this.crime.heist) this.emergency.update(now);
      if (this.trafficBots.length) this.combatLayer?.updateTargets(this.combat.targetVehicles());
      this.combat.updateHunterGuns(now);
      // in a spider's web: the car is dragged down to a crawl till it tears free
      if (!this.isFighter() && now < this.webbedUntil && Math.abs(this.vehicle.speed) > WEB_CRAWL) this.vehicle.speed *= Math.exp(-dt * 3.5);
      this.combat.updateDeath(now);
      if (!this.hoverFlight()) this.crime.hijackHint();
      this.combat.syncExtraTargets(dt, now);
      this.crime.tickAlarm(now);
      if (!this.purgatory && !this.inCombat) {
        this.updateFuel(dt);
        if (!this.fighterAirborne()) this.travel.update();
      }
      if (blocked) this.say(t('hint.building'));
      else if (this.message === t('hint.building')) this.say('');
      this.board.updateEvents(dt);
      const blend = this.accumulator * 60;
      this.renderVehicle.update(this.vehicle, blend);
      // Move the vehicle before sampling its supports. Cargo follows the final pose.
      const pullsPlayer = this.hauler.haul?.kind === 'wall' || this.hauler.haul?.kind === 'train';
      if (pullsPlayer) this.hauler.update(now);
      // sinking: drawn where tickPlunge puts it, nose down (not where the flight left it)
      if (this.ground.plunge && (this.isFighter() || this.isSaucer() || this.isCopter() || this.isSpider() || this.isWorm())) {
        this.flightDrawAltitude = this.altitude;
        this.saucerPreviousAltitude = this.altitude;
        this.fighterPrevious = { altitude: this.altitude, pitch: this.modelPitch, roll: this.modelRoll };
      } else if (this.isFighter()) {
        const previous = this.fighterPrevious;
        const angle = (from: number, to: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * blend;
        this.flightDrawAltitude = previous.altitude + (this.altitude - previous.altitude) * blend;
        this.modelPitch = angle(previous.pitch, this.fighter.pitch);
        this.modelRoll = angle(previous.roll, this.fighter.roll);
      } else if (this.isSaucer() || this.timeMachineFlight || this.isCopter() || this.isDragon() && this.dragonFlight.aloft) this.flightDrawAltitude = this.saucerPreviousAltitude + (this.altitude - this.saucerPreviousAltitude) * blend;
      else if (this.isWorm()) {
        // on the bed where there is water, so the body lies on the bottom and not on the surface
        const bed = this.ground.bedAt(this.vehicle.position, this.altitude);
        this.altitude = bed ?? this.map.groundAt(this.vehicle.position, this.altitude) ?? this.altitude;
        this.modelPitch = this.modelRoll = 0;
      } else if (!this.isSpider() && !giantOf(this.car.id)) this.ground.plantWheels(dt, now);
      this.carAirRoll.step(dt, this.ground.airborne && !this.ground.plunge);
      if (!this.isSpider() && !giantOf(this.car.id)) this.stepParachute(dt);
      if (!pullsPlayer) this.hauler.update(now);
      if (this.isSaucer()) this.tractor.update(now, dt, this.driving && !this.paused && this.aimingFire && this.saucer.airborne);
      else { this.tractor.drop(); this.saucerCloak.set(false, now / 1000); }
      const cloaked = this.isSaucer();
      this.combatLayer?.setPlayerShown(!cloaked || this.saucerCloak.visible(now / 1000), cloaked ? this.saucerCloak.glitch(now / 1000) : 0);
      if (this.isSpider() && this.hauler.hangAltitude != null) {
        this.spider.reset();
        this.modelPitch = 0;
        this.altitude = this.hauler.hangAltitude;
      } else if (this.isSpider() && this.hauler.towed) {
        this.spider.reset();
        this.modelPitch = 0;
        this.altitude = this.map.groundAt(this.vehicle.position, this.altitude) ?? this.altitude;
      }
      this.rampTool.update(now, dt);
      this.camera.nudgeCamera(dt, this.isFighter() || this.isDragon() && this.dragonFlight.aloft);
      const flying = this.isFighter() && this.fighter.airborne;
      const hovering = this.hoverFlight();
      this.fighterView += (Number(flying) - this.fighterView) * (1 - Math.exp(-dt * 2.8));
      this.map.setFlightView(Math.max(this.fighterView, hovering ? 0.65 : 0));
      const reverseAhead = flying && this.fighter.reverseAhead;
      if ((flying || hovering) && (now - this.fighterStreamAt >= 450 || reverseAhead && !this.streamingReverse)) {
        this.fighterStreamAt = now;
        const ahead = Math.min(5000, Math.max(2400, 2100 + Math.abs(this.vehicle.speed) * 11.6));
        const direction = this.vehicle.heading + (reverseAhead ? Math.PI : 0);
        this.map.setFlightStream(offsetPosition(this.vehicle.position, Math.sin(direction) * ahead, Math.cos(direction) * ahead), direction);
      } else if (!flying && !hovering && this.fighterStreamAt !== 0) {
        this.fighterStreamAt = 0;
        this.map.setFlightStream(null);
      }
      this.streamingReverse = reverseAhead;
      this.map.setMinimumViewDistance(this.isFighter() || this.isSaucer() || hovering ? 3600
        : this.board.invasionActive && !this.purgatory ? INVASION_VIEW_DISTANCE : 0);
      // north up (compass double-click) until the player turns the view themselves
      if (this.northUp && this.orbit !== 0) {
        this.northUp = false;
        this.orbit += this.bearing - this.renderVehicle.heading * 180 / Math.PI;
      }
      // the view turns with the car (A / D swing it round behind), the player's own turn of it on top —
      // in the air too (the arrows look round the jet as they do round anything); only north up is off there
      const targetBearing = this.chaseBearing(this.renderVehicle.heading, flying);
      const delta = wrapDegrees(targetBearing - this.bearing);
      this.bearing += delta * (1 - Math.exp(-dt * 5));
      const { here, drawAltitude } = this.glideToEnd(this.renderVehicle.position, this.ufoBeam.pilotAltitude ?? this.flightDrawAltitude ?? this.altitude, now);
      this.fighterSteadyView += (Number(flying && this.fighter.steadyCamera) - this.fighterSteadyView) * (1 - Math.exp(-dt * 9));
      this.combatLayer?.setHoldFire(this.combat.dying || this.isFighter() && this.fighter.turningOver);
      // sinking: the camera stays at the surface, the body goes down out of its sight
      const plunge = this.ground.plunge;
      const chase = this.chaseViewAt(here, plunge ? Math.max(drawAltitude, plunge.waterAlt) : drawAltitude, dt);
      let { center, zoom: zoomNow, pitch: pitchNow, bearing: bearingNow } = chase;
      // map view from above: blend in, then free pan/zoom; blend out from where you were looking
      const step = dt / 1.2;
      this.overview = this.overviewTarget > this.overview ? Math.min(this.overviewTarget, this.overview + step) : Math.max(this.overviewTarget, this.overview - step);
      // open/hold: screen rectangle. closing: only while still mostly top-down —
      // mid-pitch unproject would inflate bounds; softKeep covers the rest of the blend
      this.map.setScreenStream(this.overviewTarget > 0 || this.overview > 0.65);
      // calm only during the camera blend; once the map is open keep streaming so panned tiles can appear
      const mapBlending = this.overviewTarget > 0 ? this.overview < 0.98 : this.overview > 0.02;
      this.map.setStreamCalm(mapBlending);
      if (this.overviewTarget > 0 && this.overview > 0.98) {
        if (!this.overviewFree) {
          this.overviewFree = true;
          this.camera.setOverviewMapNav(true);
          this.stopGun();
          // labels next tick — same frame as leaving calm was hitching the open
          queueMicrotask(() => { if (this.overviewFree) this.places.refreshMapLabels(true); });
        }
        const c = this.map.getCenter();
        center = [c.lng, c.lat];
        zoomNow = this.map.getZoom();
        pitchNow = 0;
        bearingNow = 0;
        this.places.refreshMapLabels();
      } else if (this.overview > 0) {
        const e = this.overview * this.overview * (3 - 2 * this.overview);
        const topZoom = this.camera.overviewZoom(this.renderVehicle.position[1]);
        const here = this.renderVehicle.position;
        if (this.overviewTarget < 1 && this.overviewLeave) {
          // leaving: from the inspected spot back to chase
          center = [
            this.overviewLeave.center[0] * e + center[0] * (1 - e),
            this.overviewLeave.center[1] * e + center[1] * (1 - e),
          ];
          zoomNow = this.overviewLeave.zoom * e + zoomNow * (1 - e);
        } else {
          center = [center[0] + (here[0] - center[0]) * e, center[1] + (here[1] - center[1]) * e];
          zoomNow += (topZoom - zoomNow) * e;
        }
        pitchNow += (0 - pitchNow) * e;
        bearingNow -= wrapDegrees(bearingNow) * e;
        if (this.overviewFree) {
          this.overviewFree = false;
          this.camera.setOverviewMapNav(false);
        }
      } else if (this.overviewLeave) {
        this.overviewLeave = null;
        this.map.setScreenStream(false);
      }
      if (this.overview <= 0.4 && this.overviewTarget <= 0 && this.mapViewUi) this.setMapViewUi(false);
      if (this.overview >= 0.8 && this.overviewTarget > 0 && !this.mapViewUi) this.setMapViewUi(true);
      if (this.shake > 0.005 && this.overview < 0.05) {
        // a short rattle: the view jolts in pitch, turn and a little sideways, fading fast
        const k = this.shake * this.shake;
        pitchNow += (Math.random() - 0.5) * 2.4 * k;
        bearingNow += (Math.random() - 0.5) * 1.6 * k;
        center = offsetPosition(center, (Math.random() - 0.5) * 0.5 * k, (Math.random() - 0.5) * 0.5 * k) as [number, number];
        this.shake *= Math.exp(-dt * 5);
      } else this.shake = 0;
      if (this.overview < 0.05) {
        const kick = dragonTouchdownKick(this.dragonImpact.at, this.dragonImpact.strength, now)
          + dragonTouchdownKick(this.dragonEcho.at, this.dragonEcho.strength, now)
          + dragonTouchdownKick(this.stampImpact.at, this.stampImpact.strength, now);
        if (kick !== 0) {
          pitchNow -= 3 * kick;
          zoomNow += 0.095 * kick;
        }
      }
      if (this.overview < 0.05 && now < this.quake.until) {
        // the roar's quake: swells in a quarter second, rumbles, fades out
        const into = now - this.quake.start, left = this.quake.until - now;
        const q = this.quake.strength * Math.min(1, into / 250) * Math.min(1, left / 900);
        const angle = bearingNow * Math.PI / 180;
        const sideways = q * 0.35 * (Math.sin(now * 0.071) + 0.5 * Math.sin(now * 0.13));
        pitchNow += q * 0.5 * (Math.sin(now * 0.083) + 0.4 * Math.sin(now * 0.157));
        bearingNow += q * 0.3 * Math.sin(now * 0.061);
        center = offsetPosition(center, Math.cos(angle) * sideways, -Math.sin(angle) * sideways);
      }
      // (the T-rex's roar does not rumble the view: its stamps jolt it, each with its thud)
      if (this.overview < 0.05 && this.isDragon()) {
        const rumble = this.combatLayer?.dragonShake() ?? 0;
        if (rumble > 0) {
          const angle = bearingNow * Math.PI / 180;
          const sideways = rumble * 0.19 * Math.sin(now * 0.049);
          pitchNow += rumble * 0.08 * Math.sin(now * 0.063);
          bearingNow += rumble * (0.28 * Math.sin(now * 0.038) + 0.09 * Math.sin(now * 0.075));
          center = offsetPosition(center, Math.cos(angle) * sideways, -Math.sin(angle) * sideways);
        }
      }
      const cameraElevation = chase.elevation + (drawAltitude - chase.elevation) * this.overview;
      this.map.jumpTo({ center, zoom: zoomNow, pitch: pitchNow, bearing: bearingNow, elevation: cameraElevation });
      this.map.setFocusCar(this.renderVehicle.position, drawAltitude, this.renderVehicle.heading);
      this.updateAim();
    } else if (!this.driving) {
      this.fighterView = 0;
      this.map.setFlightView(0);
      this.map.setFocusCar(null);
      // intro / menu: already top-down — keep labels fresh while panning
      if (this.mapShown && this.overviewTarget > 0) {
        this.map.setScreenStream(true);
        this.map.landingAt = this.spawn.getSpawnPosition();
        this.places.refreshMapLabels();
      }
      this.renderVehicle.reset(this.vehicle);
      if (!this.mapShown) {
        if (this.settings.terrain) {
          const ground = spawnHeight(this, this.vehicle.position, this.spawn.customSpawn);
          if (ground != null) this.altitude = ground;
        } else this.altitude = 0;
        const view = this.camera.introView();
        const center = this.map.getCenter();
        if (!this.bootChaseWarmed && (Math.abs(center.lng - view.center[0]) > 1e-8 || Math.abs(center.lat - view.center[1]) > 1e-8 || Math.abs(this.map.getCenterElevation() - view.elevation) > 0.25 || Math.abs(this.map.getZoom() - view.zoom) > 0.001)) this.map.jumpTo(view);
      }
    }
    this.mapScale = !this.approachFrom && this.mapInspecting() ? measureMapScale(this.map) : null;
    if (!this.approachFrom) {
      // UI pause stops simulation but not map activity population/loading.
      if (this.driving) this.board.refillMissions(3);
      // players first: the bars must sit where their cars are drawn this frame, not the last one
      this.players.update();
      if (this.map.updateDamage(now)) this.collisionDirty = true;
      this.map.world.keepDownMs = this.players.id() ? WORLD_KEEP_MS : 0;
      // Offscreen arrows must track every frame — 10 Hz made them stutter on turn
      this.combat.updateHealthMarkers(now - this.overlayTime > 100);
      this.combat.updateTrafficMarkers();
      this.board.updateEventMarkers();
      this.placeLockBox();
      if (now - this.overlayTime > 100) {
        this.overlayTime = now;
        this.updateSelfMarker();
      }
    }
    this.sound.soundFrame(now);
    if (!this.purgatory) this.coins.updateFieldCoins(now);
    if (now - this.hudTime > 100) {
      this.hudTime = now;
      if (!this.approachFrom) this.camera.saveCamera(now);
      const speed = this.isMech() && this.ground.airborne ? Math.hypot(this.vehicle.speed, this.vehicle.strafe) : this.vehicle.speed;
      this.hud(msToKmh(speed), this.vehicle.distance, this.fps, this.combat.hudParticipants());
      if (!this.approachFrom) {
        const near = this.inCombat ? null : nearestStation(this.vehicle.position, [...this.places.stations.values()]);
        const hub = this.inCombat ? null : nearestHub(this.vehicle.position, [...this.travel.hubs.values()]);
        // only hint the hub when you're close enough that it matters (not from across town)
        const hubHint = hub?.hub.kind === 'airport' ? 800 : hub?.hub.kind === 'station' ? 220 : 120;
        const hubHud = hub && hub.distance < hubHint
          ? { kind: hub.hub.kind, distance: hub.distance }
          : null;
        const service = stationService(this.car.id);
        this.onFuel({ level: this.fuel.level, tank: this.fuel.spec.tank, battery: service === 'battery',
          rpm: service === 'fuel' ? this.vehicle.revs : null, refuelling: this.refuelling,
          station: near ? near.distance : null, money: Math.floor(this.playerMoney), hub: hubHud });
      }
    }
    if (!this.mapShown) this.feed.settleBoot();
    if (!this.approachFrom) this.feed.tickStreamBurst(now);
    // the game's own share of the frame, before the draw (the draw reports itself)
    if (this.map.perfMonitor) this.map.reportUpdateCpu(performance.now() - cpuStart);
    reported = true;
    // drawn in this very frame: a repaint asked for from here came a frame late and
    // found the last one still booked, so only every other tick was ever drawn
    const resting = this.mapShown && !this.approachFrom && !this.transfer.pending && (this.paused || !this.driving);
    if (!this.covered) this.map.renderFrame(performance.now() - cpuStart, resting);
    } finally {
      if (!reported && this.map.perfMonitor) this.map.reportUpdateCpu(performance.now() - cpuStart);
    }
  };

  dispose() {
    this.jobs.cancelClaim();
    this.board.activeMissionId = null;
    const debug = globalThis as typeof globalThis & { __cityRider?: GameEngine };
    if (debug.__cityRider === this) delete debug.__cityRider;
    this.releaseStartupCars?.();
    this.race.cancelPreparation();
    this.cancelTransfer();
    this.disposed = true;
    this.audio.dispose();
    this.setMapViewUi(false);
    this.players.dispose();
    this.feed.worldWork = null;
    cancelAnimationFrame(this.frame);
    this.spawn.spawnMarker?.remove();
    this.board.clearAirCombat();
    for (const marker of this.board.missionMarkers.values()) marker.remove();
    this.board.missionMarkers.clear();
    this.pins.clear();
    this.race.removeMarkers();
    this.wanted.marker?.remove();
    for (const pin of Object.values(this.jobs.jobPins)) pin.remove();
    this.combatLayer?.setFireHouse(null);
    this.trafficBots = this.trafficBots.filter((b) => !isAmbulanceWreckId(b.id));
    this.eventIndicatorLayer?.remove();
    this.travel.clearMarkers();
    for (const marker of this.places.serviceMarkers.values()) marker.remove();
    this.places.serviceMarkers.clear();
    this.coins.pickups.clear();
    this.combatLayer?.setPickups([]);
    this.combat.trafficMarkerLayer?.remove();
    this.combat.trafficMarkers.clear();
    this.offLang();
    this.selfMarker?.remove();
    this.combat.healthMeters.dispose();
    this.cleanups.forEach((fn) => fn());
    this.map.remove();
  }
}
