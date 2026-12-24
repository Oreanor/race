import { BurningHouse, type FirePaneSpec } from './BurningHouse.ts';
import { WindowFires, type FireIncident } from './WindowFires.ts';
import { TireTracks } from './TireTracks.ts';
import { massHeight, type CarSideRide } from '@/game/CarSideRide';
import { WaterWake } from './WaterWake.ts';
import { createCarParachute } from './effects/CarParachute.ts';
import { WinchCable } from './effects/WinchCable.ts';
import { DragonPortal } from './effects/dragonPortal.ts';
import { DragonDeath, dragonFallSeconds } from './effects/dragonDeath.ts';
import { WorldParticles, type Enu, type Surface } from './effects/WorldParticles.ts';
import { HullSparks } from './effects/HullSparks.ts';
import { JetDebris } from './effects/JetDebris.ts';
import { modelFloor } from './vehicleLayer/modelFloor.ts';
import { releaseParts, type WreckPiece } from './mech/wreckParts.ts';
import { WalkerSurface } from './mech/walkerSurface.ts';
import { RigSurface } from './mech/rigSurface.ts';
import { DEFAULT_LOADOUT } from '@/game/mech/MechSpec';
import { aimedHose, directHose, hosePoint, HOSE_TIME_SCALE, type HosePath } from './effects/hoseTrajectory.ts';
import { WreckFire } from './effects/WreckFire.ts';
import { blastLight, flicker, glowLights } from './effects/glowLights.ts';
import { JUDGMENT_DAY } from '../world3d/map/judgmentDay.ts';
import { chargeFeed, fireBall, FireBurst, FirePillarFx, FLASH_GONE, flashTop, PILLAR_GONE } from './effects/fireFx.ts';
import * as THREE from 'three';
import { FallingPanels } from './effects/FallingPanels.ts';
import type { ThreeMap } from '@/world3d/map/ThreeMap';
import type { BuildingRef } from '@/world3d/map/destruction';
import { mercatorPerMeter, mercatorX01, mercatorY01 } from '@/world3d/map/camera';
import { isLowRoadCar, isRobot, isWheeledCar, SERVICE_IDS, STORY_BEAST_IDS, type Car } from '@/config/vehicle.config';
import { METERS_PER_DEGREE, offsetPosition, resolveVehicleCollision, vehicleWidth, type Position } from '@/game/VehicleController';
import { BATMOBILE_ID, hasEmergencySiren, isEmergencyResponse, isPatrolCar, MISSION_COLORS } from '@/game/tuning';
import { buildJetFlame, playerJetHaze } from './effects/JetFlame.ts';
import { advanceLightning, intersectUfo, lightningContact, lightningDistance, ufoHullDistance, UFO_HP, UFO_RADIUS, type BallLightning } from '@/game/events/Invasion';
import { FIGHTER_GUN_RANGE, FIGHTER_ID, FIGHTER_PAINT, FIGHTER_ROLL_AXIS, FIGHTER_WIDTH_SCALE, ROCKET_DOUBLE_CLICK_MS } from '@/game/Fighter';
import { isWallWalker, LIZARD_ID, LIZARD_SCALE, SPIDER_ID } from '@/game/Spider';
import { LIGHTNING_DAMAGE, LIGHTNING_HOLD_MS, LIGHTNING_RADIUS, SAUCER_HULL_LIFT, SAUCER_ID, SAUCER_LIGHTNING_DIAMETER, SAUCER_LIGHTNING_SPEED, TIME_MACHINE_ID, saucerBeamSurface } from '@/game/Saucer';
import { metersBetween } from '@/game/meters';
import { buildSpider, spiderShaderSample, SpiderRig, type SpiderMotion } from './vehicleLayer/spiderModel.ts';
import { buildLizard } from './vehicleLayer/lizardModel.ts';
import { trafficShaderSamples } from './vehicleLayer/trafficShaderSamples.ts';
import { FarCars } from './vehicleLayer/farCars.ts';
import { primeTrafficFade, useTrafficDither } from './vehicleLayer/trafficFade.ts';
import { batchDragonParts } from './vehicleLayer/dragonBatches.ts';
import { deckRise } from '../game/mech/craterRim.ts';
import { buildDragon, DRAGON_BITE_SNAP, DRAGON_SWEEP_PEAK, DRAGON_TAIL_HIT, type DragonModel } from './vehicleLayer/dragonModel.ts';
import { buildCrater, buildWorm, fitCraterToDeck, WormRig } from './vehicleLayer/wormModel.ts';
import { WORM_CRATER_RADIUS, WORM_CRATERS } from '@/game/mech/MechSpec';
import type { SharedHole } from '@/game/Trains';
import { dragonRetort } from './vehicleLayer/dragonRetort.ts';
import { biteAt, BITE_INSET } from './vehicleLayer/dragonBite.ts';
import type { TrafficShot, WormPose } from '@/net/protocol';
import type { WorldFire } from '@/net/worldDamage';
import type { TrainAction } from '@/game/Trains';
import { WORM_ARCH_BITE, WORM_ARCH_SPAN, WORM_SLAM_HIT, WORM_SLAM_S, WORM_SWIPE_HIT, WORM_SWIPE_S, swipeSide, type WormSlam, type WormSwipe } from '@/game/mech/Worm';
import { LizardShadow, prepareSilhouette, type ShadowReceiver } from './vehicleLayer/lizardShadow.ts';
import { buildUfo, buildUfoShadow } from './mech/Ufo.ts';
import { BATTLE_PAINT, factionPaint } from '@/game/events/Battle';
import { loadCarDecals, loadCarInsignia, loadCarPaint, loadCarStance, onCarDecals, onCarInsignia, onCarPaint, onCarStance } from '@/game/save';
import { carStance } from './vehicleLayer/carStance.ts';
import { garagePaint, type GaragePaint } from './vehicleLayer/garagePaint.ts';
import { setTones } from './vehicleLayer/savedTones.ts';
import { decalsByDefault, paintWeight } from './vehicleLayer/bodyPaint.ts';
import { buildFighter, buildFighterShadow, FIGHTER_HARDPOINTS, fighterJets, FIGHTER_SHADOW_LENGTH, FIGHTER_SHADOW_WIDTH, placeFighterRollPivot, setFighterGear, updateFighterJets, updateFighterRockets } from './vehicleLayer/fighterModel.ts';
import { mountTimeMachineJets, timeMachineFlames, updateTimeMachineJets } from './vehicleLayer/timeMachineJets.ts';
import { exhaustOf } from './vehicleLayer/carFinishes.ts';

import type { Pose } from '@/game/VehiclePose';
import type { DinoFootContact } from '@/game/mech/DinoFootContacts';
import { CITY_MINE_MS, DINO_ROAR_STAMPS, DRAGON_FALL_FROM, DRAGON_LANDS, DRAGON_PORTAL_FROM, DRAGON_PORTAL_SHUT, futureShield, isCityRaider, stillArriving } from '@/game/traffic/CityPatrol';
import { hasWalkerHull, MECH_SHIELD_HEIGHT, MECH_SHIELD_RADIUS, shieldHitRay, walkerHitRay, walkerHullDistance } from '@/game/WalkerHitbox';
import { MechShield } from '@/game/ai/MechShield';
import { carAxles, carStepRise, fallingVehicle, roadCarPose, tankWreckRise, type CarAxles } from '../game/groundSupport.ts';
import { t } from '@/i18n';
import {
  DROP_MS,
  type AimPoint,
  type PickupVisual,
  type MissionBeaconSpec,
  type RemoteCar,
  type TargetVehicle,
  type GroundObstacle,
  type VehicleSceneLayer,
  type WormMotion,
} from './vehicleLayer/types.ts';
import {
  WATER_TRUCK_ID,
  applyBeaconPower,
  carDetail,
  lighterBody,
  showsNear,
  showsFar,
  disposeObject,
  faceHalos,
  fallbackCar,
  loadCar,
  loadFarCar,
  loadMidCar,
  fetchCarModels,
  NearCarBudget,
  retryFailedModel,
  onNearModel,
  paintSample,
  sculptureOf,
  setCarLodScale,
} from './vehicleLayer/carModel.ts';
import { holdStartup } from './startupAssets.ts';
import { StartupVehicles, modelDeadline } from './startupVehicles.ts';
import { forgetWheels, placeSideRide, rollWheels, wheelSpots } from './vehicleLayer/wheel/carWheels.ts';
import { eastNorth, puffField, smokeTexture } from './vehicleLayer/geo.ts';
import { MECH_ARM_RANGE, MECH_COLLAPSE_MS, MECH_FLAME_RANGE, MECH_ID, MECH_SALVO_STEP_MS, MECH_SINGLE_ROCKET_MS, mechRocketDamage, mechShotInterval, resolveLoadout, type MechLoadout, type ShouldersPart } from '@/game/mech/MechSpec';
import { buildDinoMech, buildMech, replaceArms } from './mech/mechModel.ts';
import { buildTank } from './mech/tankModel.ts';
import { buildBattleTank } from './mech/battleTankModel.ts';
import { buildCopter } from './mech/copterModel.ts';
import { loadSculptureParts, type Sculpture } from './mech/walkerParts.ts';
import { buildPoliceCopter, loadPoliceCopter } from './mech/policeCopter.ts';
import { HUNTER_ID, POLICE_COPTER_ID, isCopter, hullHeight } from '@/game/mech/MechSpec';
import { BATTLE_TANK_ID, BATTLE_TANK_MG_DAMAGE, BATTLE_TANK_MG_MS, DINO_FLAME_POWER, DINO_FLAME_RANGE, DINO_GROWTH, DINO_ID, DINO_STEP_HEIGHT, drownDepth, robotVoiceFor, standHeight, TANK_ID, trackedOf } from '@/game/mech/MechSpec';
import { DRAGON_BITE_DAMAGE, DRAGON_BITE_RADIUS, DRAGON_CHARGE_BLAST, DRAGON_CHARGE_DAMAGE, DRAGON_CHARGE_MS, DRAGON_CHARGE_RANGE, DRAGON_CHARGE_SIZE, DRAGON_CHARGE_SPEED, DRAGON_PILLAR_RISE_MS, DRAGON_PILLAR_STAND,
  DRAGON_PILLAR_DAMAGE, DRAGON_PILLAR_FROM, DRAGON_PILLAR_HEIGHT, DRAGON_PILLAR_MS, DRAGON_PILLAR_TICK_MS, DRAGON_PILLAR_WIDTH, dragonBreathGlance, DRAGON_FIREBALL_MS, DRAGON_FIREBALL_RANGE, DRAGON_FIREBALL_SCALE, DRAGON_FIREBALL_SPEED,
  DRAGON_ARRIVAL_MS, DRAGON_REAR_MS, DRAGON_REAR_ROAR_MS, DRAGON_REAR_TOUCHDOWN_HEIGHT, DRAGON_REAR_VOLLEY_MS, DRAGON_SPIRAL_DAMAGE, DRAGON_SPIRAL_DIP, DRAGON_SPIRAL_LEAD_MS, DRAGON_SPIRAL_MS, DRAGON_SPIRAL_SPLAY, DRAGON_SPIRAL_RANGE, DRAGON_SPIRAL_SCALE, DRAGON_SPIRAL_SPEED, DRAGON_SPIRAL_TICK_MS, DRAGON_FIREBALL_SPREAD, DRAGON_FLAME_RANGE, DRAGON_ID, DRAGON_SCALE, DRAGON_STEP_HEIGHT, DRAGON_TAIL_DAMAGE, DRAGON_TOUCHDOWN_ECHO, DRAGON_TOUCHDOWN_ECHO_MS, DRAGON_TOUCHDOWN_KICK,
  WORM_BURST_DAMAGE, WORM_BURST_RADIUS, WORM_FIREBALL_MS, WORM_FIREBALL_RANGE, WORM_FIREBALL_SCALE, WORM_FIREBALL_SPEED, WORM_ID, WORM_RADIUS, WORM_SCALE, WORM_SLAM_DAMAGE, WORM_SLAM_RADIUS, WORM_SWIPE_DAMAGE, WORM_SWIPE_RADIUS } from '@/game/mech/MechSpec';
import { cityDamage, DRAGON_VOLLEY_RANGE, type CityPose, type CityShot, type WebSource } from '@/game/traffic/CityPatrol';
import { DINO_PRONE_PITCH, MechRig } from './mech/MechRig.ts';
import { groundBoxes, isLorry, standsOnFeet, within, type GroundBox } from '@/game/vehicleContact';
import { groundHull, wormHull } from './vehicleLayer/groundHull.ts';
import { deathCourse } from '@/game/deathFall';
import { nightPanorama, nightSteelSamples } from './mech/nightSteel.ts';
import { eyeLampPose } from './effects/eyeHeadlights.ts';
import { placeRoadHeadlights, roadLampPose } from './vehicleLayer/roadHeadlights.ts';
import { beamGeometry, beamMaterial, beamMesh } from './effects/headlampBeam.ts';
import { FIREBALL_RADIUS, Rockets, rocketWarmMeshes, type RocketContact, type RocketSurface, type RocketWalker, type RocketWorld } from './mech/Rockets.ts';
import { COIN_RADIUS, colorsForBeacon, makeBeacon, makeBox, makeCash, makeCoinInstances } from './vehicleLayer/missionVisuals.ts';
import { bindCityHaze, cityHaze, hazeObject } from './cityHaze.ts';
import { darkDecal } from '@/world3d/map/darkDecal';
import { VehicleScene } from '@/world3d/map/frameMatrices';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fitShield, ShieldBubble } from './effects/shieldBubble.ts';

export type { LootKind, PickupKind, PickupVisual, TargetVehicle, VehicleSceneLayer } from './vehicleLayer/types.ts';
export { DROP_MS } from './vehicleLayer/types.ts';
export { disposeObject, loadCar } from './vehicleLayer/carModel.ts';

/** a fighter's undercarriage, looked up once per model (by name it was a walk of the whole model every frame) */
const fighterGears = new WeakMap<THREE.Object3D, THREE.Object3D | null>();
function fighterGear(holder: THREE.Object3D): THREE.Object3D | null {
  const model = holder.children[0];
  if (!model) return null;
  let gear = fighterGears.get(model);
  if (gear === undefined) fighterGears.set(model, gear = model.getObjectByName('fighter-gear') ?? null);
  return gear;
}

type HitRig = Pick<MechRig, 'hitRay' | 'hitDistance' | 'aimPoint'>;
/** whichever rig a vehicle is drawn with (a mech or tank, a spider or beast, a worm), for its hit shape */
const rigOf = (v: { rig?: MechRig; spiderRig?: SpiderRig; wormRig?: WormRig }): HitRig | undefined => v.rig ?? v.spiderRig ?? v.wormRig;
/** a worm drawn live, ours to others or a boss: where it is, and what was last heard and seen of it */
type LiveWorm = { position: Position; heading: number; altitude?: number | null; speed?: number; cityBreathUntil?: number; wormPeekSeq?: number; wormDustAt?: number;
  wormSlam?: WormSlam | null; wormSlamSeq?: number; wormSwipe?: WormSwipe | null; wormSwipeSeq?: number };
const hasRigHull = (id: string) => id === MECH_ID || id === DINO_ID || id === DRAGON_ID || id === WORM_ID || isWallWalker(id);

function walkerShape(id: string, heading: number, pitch: number, rig?: HitRig, roll = 0): RocketWalker | undefined {
  if (hasRigHull(id) && rig) return { id, heading, pitch, trace: rig.hitRay };
  if (id === SAUCER_ID) return { id, heading, pitch, trace: traceSaucer };
  if (hasWalkerHull(id)) return { id, heading, pitch, roll };
}

function traceSaucer(origin: Enu, direction: Enu, _heading: number, min: number, max: number, padding: number) {
  const start = { e: origin.e + direction.e * min, n: origin.n + direction.n * min, u: origin.u + direction.u * min - SAUCER_HULL_LIFT };
  if (max < min) return null;
  if (ufoHullDistance(start.e, start.n, start.u) === 0) return min;
  const hit = intersectUfo(start, direction, { e: 0, n: 0, u: 0 }, padding);
  return hit != null && hit + min <= max ? hit + min : null;
}

function traceWalker(shape: RocketWalker, origin: Enu, direction: Enu, min: number, max: number) {
  return shape.trace ? shape.trace(origin, direction, shape.heading, min, max, 0)
    : walkerHitRay(shape.id, origin, direction, shape.heading, shape.pitch, min, max, 0, shape.roll);
}

function hullDistance(id: string, point: Enu, heading: number, pitch: number, roll = 0, rig?: HitRig) {
  if (hasRigHull(id) && rig) return rig.hitDistance(point, heading);
  if (id === SAUCER_ID) return ufoHullDistance(point.e, point.n, point.u - SAUCER_HULL_LIFT);
  return hasWalkerHull(id) ? walkerHullDistance(id, point, heading, pitch, roll) : null;
}

type DeathPhase = 'tumble' | 'burn' | 'wreck' | 'debris' | 'shattered';
type CharMat = { material: THREE.MeshPhongMaterial | THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; r: number; g: number; b: number };
/** how far up its hips the water must come before a walker trails a wake behind it, not only rings off its feet */
const WAIST_DEEP = 0.8;
const DINO_WRECK_MS = 90_000;
/** a live beast's footprint is measured anew this often (ms), a wreck's until it has surely settled */
const HULL_KEEP_MS = 30;
const WRECK_SETTLES_MS = 9000;
/** the fire-call house's windows, told to the other players: each burns this long there (ms; the most a window fire may)… */
const HOUSE_FIRE_TELL_MS = 90_000;
/** …and is told again this often while it burns here, so it never goes out there on its own */
const HOUSE_FIRE_TOLD_MS = 60_000;
const DINO_COLLAPSE_MS = 1850;
const UFO_BLASTS = [
  { ms: 0, e: 31, n: -9, u: 3, size: 7 },
  { ms: 230, e: -22, n: 25, u: 0, size: 9 },
  { ms: 500, e: 8, n: 34, u: -3, size: 7.5 },
  { ms: 790, e: -36, n: -11, u: 4, size: 11 },
  { ms: 1080, e: 22, n: -29, u: -3, size: 10 },
  { ms: 1650, e: 0, n: 0, u: 0, size: 25 },
];
type TargetState = TargetVehicle & {
  root: THREE.Group;
  surface?: WalkerSurface | null;
  /** its small parts drawn together, one call a finish (see RigSurface) */
  stitched?: RigSurface;
  /** when to look again for parts to stitch: a sculpture finishes loading after its rig stands */
  stitchAt?: number;
  headlights?: THREE.Group;
  /** soft shadow on the ground under it */
  shadow: THREE.Mesh;
  hp: number;
  destroyed: boolean;
  deathPhase: DeathPhase | null;
  explodedAt: number;
  flashUntil: number;
  flashing: boolean;
  spinX: number;
  spinY: number;
  spinZ: number;
  velUp: number;
  blastsLeft: number;
  charMats: CharMat[];
  /** Scene orientation of the wreck at landing; yaw is compensated when the player turns. */
  wreckQuat: THREE.Quaternion | null;
  wreckBakeHeading: number;
  wreckRestY: number;
  crushed?: boolean;
  lastCityShot?: number;
  lastSharedShot?: number;
  recentShot?: TrafficShot;
  cityBreathUntil?: number;
  beamRetort?: import('../game/TractorBeam.ts').DragonRetort;
  flameSoundUntil?: number;
  rearVolley?: number;
  /** The city dragon's last spiral and volley drawn. */
  spiralSeq?: number;
  spiralRound?: number;
  /** balls growing at a city dragon's mouths while it gathers a terror strike */
  chargeBalls?: THREE.Object3D[];
  dragonAnnounced?: boolean;
  /** a dragon has come down out of its portal (its landing shook the ground) */
  dragonLanded?: boolean;
  dragonPortal?: DragonPortal;
  dragonDeath?: DragonDeath;
  prepareShadow?: () => boolean;
  /** after the landing roar: the forepaws are down, headlights may come on */
  dragonOnPaws?: boolean;
  dragonLampsAt?: number;
  battleBreath?: CityShot;
  /** a rig turns its head to its last city shot (its seq) only for a while after it (this frame's clock) */
  aimSeq?: number;
  aimUntil?: number;
  webLine?: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  wreckFall?: { from: number; to: number };
  wreckClearance?: number;
  fallAxis?: THREE.Vector3;
  /** Keel-over once the legs have given way (rad): along the last movement, nudged by the shot. */
  fallPitch?: number;
  fallRoll?: number;
  wreckMotion?: { origin: Position; east: number; north: number; burst: boolean };
  rotorStart?: { pitch: number; roll: number; spin: number; legs: number };
  looseParts?: WreckPiece[];
  detachedWreck?: boolean;
  axles?: CarAxles;
  /** where it was found at rest on dry ground (settleTarget) */
  rest?: Stand;
  /** how it lies on the road where it stands (trafficPose) */
  lie?: Stand & { heading: number; axles: CarAxles | undefined; pose: ReturnType<typeof roadCarPose> };
  /** the ground under it (m), its own: a bot under a bridge stays under it */
  altitude: number | null;
  /** knocked flying (by the dragon's tail): its speed over the ground (m/s east, north), up, since when, for how long (s) */
  fling?: { e: number; n: number; up: number; at: number; seconds: number };
  fallVelocity: number;
  waterSink: number | null;
  /** its model is in (the real one, or the stand-in if that failed) */
  loaded: boolean;
  /** fading in: since when (null until it has settled on its ground) */
  shownAt: number | null;
  /** materials being faded in, with what they were; null once fully there */
  fadeMats: FadeMat[] | null;
  /** a mech among the targets (an arena rival): its legs walk and its cabin turns to us */
  rig?: MechRig;
  spiderRig?: SpiderRig;
  /** a mech worm: its rings lie along the path it has crawled */
  wormRig?: WormRig;
  /** a boss worm's last roar out of the ground, and when it last heaved the earth over its head */
  wormPeekSeq?: number;
  wormDustAt?: number;
  ufoModel?: ReturnType<typeof buildUfo>;
  rocketPoseUntil?: number;
  nextRocketTube?: number;
  enemySalvo?: { next: number; remaining: number; position: Position; altitude: number };
  nextGunArm?: number;
  laserPulses?: ReturnType<typeof createLaserPulses>;
  /** visitors from the future: their shield while they arrive (on the scene, so it shows before they do) */
  spawnShield?: ShieldBubble;
  guard?: MechShield;
  guardBubble?: ShieldBubble;
};

/**
 * Where a car stood when the ground under it was looked up. Three cars in four stand, parked or at the
 * lights, and are not looked up again until they move or the ground itself changes (ThreeMap.groundRevision).
 */
type Stand = { lng: number; lat: number; altitude: number | null; ground: number };

/** Keep the boss alive for the mission, but out of hit tests until its health bar appears. */
function canBeHit(target: TargetState) {
  return !target.destroyed && !(target.car.id === DRAGON_ID && stillArriving(target.city));
}

const guardCenter = new THREE.Vector3(0, MECH_SHIELD_HEIGHT, 0);
const guardShape: RocketWalker = { id: MECH_ID, heading: 0, pitch: 0, trace: shieldHitRay };

function enemyMech(target: TargetState) {
  return target.car.id === MECH_ID && !target.destroyed && !target.parked && !target.ufo && !target.fighter
    && (target.battle ? target.battle.team === 'red' : target.hostile === true) && !stillArriving(target.city);
}

function shielded(target: TargetState, now: number) {
  return !!(target.sharedShield || target.guard?.up(now)) && enemyMech(target);
}

function targetShape(target: TargetState, now: number) {
  return shielded(target, now) ? guardShape : walkerShape(target.fighter ? FIGHTER_ID : target.car.id, target.heading,
    target.fighter?.pitch ?? target.city?.pitch ?? 0, rigOf(target), target.fighter?.roll);
}

function guardBubble(target: TargetState) {
  if (!target.guardBubble) {
    const bubble = target.guardBubble = new ShieldBubble();
    bubble.mesh.userData.ownMaterial = true; // disposed with the target root
    target.root.add(bubble.mesh);
  }
  return target.guardBubble;
}

type FadeMat = { material: THREE.Material; transparent: boolean; opacity: number; depthWrite: boolean; hashed: boolean };
/** a car comes in out of thin air over this long (ms) */
const FADE_IN_MS = 600;

const FIGHTER_ROCKETS: ShouldersPart = { id: 'jet-rockets', name: 'Wing rockets', weapon: 'rockets', tubes: [1, 2], damage: 200, blast: 9, reload: 2300 };
/** the Batmobile's four: slid out of the flanks over BAT_ROCKET_SLIDE_S s, one BAT_ROCKET_NEAR_M m off it and one
 * BAT_ROCKET_FAR_M m, all in a line, noses on the target; then lit together, straight at it, far slower than the jet's */
const BAT_ROCKET_SLIDE_S = 0.32;
const BAT_ROCKET_NEAR_M = 0.9;
const BAT_ROCKET_FAR_M = 2.1;
const BAT_ROCKET_SHAPE = { start: 25, top: 170, boost: 130, scale: 0.5 };
const FIGHTER_SALVO_GAP_MS = 85;
/** the rocket lock: the box's crawl onto a foe (ms), the reach it locks at (m: the jet's, the others'), how often it looks for foes */
const LOCK_MS = 850;
const LOCK_RANGE_JET = 1400;
const LOCK_SCAN_MS = 120;

/** Make every own material of `root` see-through for a fade-in; beacons share theirs: left alone. */
function startFade(root: THREE.Object3D): FadeMat[] {
  const out: FadeMat[] = [];
  // once per material: a mech's armour is one material on dozens of parts, and taking it a
  // second time recorded the 0 just set as its opacity — it faded in to nothing
  const seen = new Set<THREE.Material>();
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || child.userData.beacon) return;
    for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
      if (seen.has(material)) continue;
      seen.add(material);
      const hashed = useTrafficDither(material);
      out.push({ material, transparent: material.transparent, opacity: material.opacity, depthWrite: material.depthWrite, hashed });
      if (!hashed) {
        material.transparent = true;
        material.needsUpdate = true;
      }
      material.opacity = 0;
    }
  });
  return out;
}

function stepFade(mats: FadeMat[], k: number) {
  for (const f of mats) f.material.opacity = f.opacity * k;
}

function endFade(mats: FadeMat[]) {
  for (const f of mats) {
    f.material.opacity = f.opacity;
    if (f.hashed) continue; // alpha hash at full opacity draws solid: nothing to switch back
    f.material.transparent = f.transparent;
    f.material.depthWrite = f.depthWrite;
    f.material.needsUpdate = true;
  }
}

/** how long a taken coin hops and falls before it is gone (ms) */
const POP_MS = 640;
const LASER_PULSE_LENGTH = 15; // metres
const LASER_PULSE_TRAVEL_MS = 120;
/** The battle tank's shell in flight (m/s): slower than a real one, and a little slower still, so the streak is a shell and not a snap. */
const SHELL_SPEED = 480;
/** The spider's twin lasers: a pair every this long (ms), each beam doing SPIDER_LASER_DAMAGE (its old guns' pace of hurt). */
const SPIDER_LASER_MS = 180;
const SPIDER_LASER_DAMAGE = 55;
const DINO_EYE_INTERVAL_MS = 180;
/** The dinosaur's breath as drawn: about this wide at the mouth (radius, m), widening this much a metre (its fire's spread). */
const DINO_FLAME_CORE_M = 1.5;
const DINO_FLAME_FLARE = 0.16;
/**
 * The dinosaur's jet as drawn: fewer, bigger, faster particles than its power alone would emit
 * (as wide as before). A held jet of the old many small ones filled the particle pool, which
 * then dropped the far end and its splash: the flame stuck in the mouth until let go.
 */
/** how far off (m) a T-rex stamping as it roars still shakes the ground under us */
const STAMP_FELT_M = 260;
const DINO_JET_SPEED = 104 * DINO_GROWTH * 2;
const DINO_JET_POWER = 1.2;
const DINO_JET_WIDTH = 2 * DINO_GROWTH * Math.sqrt(DINO_FLAME_POWER / DINO_JET_POWER);
/** the T-rex's own jet (ours and theirs): twice as thick as that, for a body its size */
const TREX_JET_WIDTH = DINO_JET_WIDTH * 2;
const LIZARD_ROCKETS: ShouldersPart = { id: 'lizard-rockets', name: 'Lizard rocket pod', weapon: 'rockets', tubes: [2, 2], damage: 200, blast: 6, reload: 2400 };
const LIZARD_FIREBALL: ShouldersPart = { ...LIZARD_ROCKETS, id: 'lizard-fireball', damage: 85, blast: 3.5 };
/** The dragon's fireball, spat from the air: a house-sized ball of fire that bursts on what it meets. */
const DRAGON_FIREBALL: ShouldersPart = { ...LIZARD_ROCKETS, id: 'dragon-fireball', damage: 1800, blast: 70 };
/** Hostile volleys use the boss's damage, without the playable dragon's fire pillars. */
const CITY_TERROR_BALL: ShouldersPart = { ...DRAGON_FIREBALL, id: 'dragon-terror', damage: cityDamage(DRAGON_ID, 'fireball') };
/** the fire spiral's fireballs: many, smaller, each a lighter blow */
const DRAGON_SPIRAL_BALL: ShouldersPart = { ...LIZARD_ROCKETS, id: 'dragon-fireball', damage: DRAGON_SPIRAL_DAMAGE, blast: 40 };
const DRAGON_ROAR_BALL: ShouldersPart = { ...LIZARD_ROCKETS, id: 'dragon-roar-ball', damage: 420, blast: 18 };
const DRAGON_ROAR_BALL_FLIGHT = { scale: 16, range: 650, speed: 460 };
/** The worm's fireball, spat from its jaws: smaller than the dragon's, bigger than the lizard's. */
const WORM_FIREBALL: ShouldersPart = { ...LIZARD_ROCKETS, id: 'worm-fireball', damage: 650, blast: 20 };

/** The sight on the ground where the worm would come up: a ring and four ticks, seen through houses. */
function buildEmergeRing() {
  const group = new THREE.Group();
  const material = new THREE.MeshBasicMaterial({ color: '#ffb02e', transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  const ring = new THREE.Mesh(new THREE.RingGeometry(WORM_RADIUS * 1.35, WORM_RADIUS * 1.55, 48).rotateX(-Math.PI / 2), material);
  group.add(ring);
  for (let k = 0; k < 4; k++) {
    const tick = new THREE.Mesh(new THREE.PlaneGeometry(0.5 * WORM_SCALE, WORM_RADIUS * 0.7).rotateX(-Math.PI / 2), material);
    const a = k * Math.PI / 2;
    tick.position.set(Math.sin(a) * WORM_RADIUS * 1.85, 0, Math.cos(a) * WORM_RADIUS * 1.85);
    tick.rotation.y = a;
    group.add(tick);
  }
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.6 * WORM_SCALE, 16).rotateX(-Math.PI / 2), material);
  group.add(dot);
  group.traverse(part => { part.renderOrder = 995; part.frustumCulled = false; });
  group.visible = false;
  return group;
}
/** The lizard's mine, as a blast: what one does when it goes off. */
const LIZARD_MINE: ShouldersPart = { id: 'lizard-mine', name: 'Lizard mine', weapon: 'rockets', tubes: [1, 1], damage: 320, blast: 9, reload: 0 };
/** Mines down at once, at most; a mine left alone goes off by itself after this long (ms). */
const MINE_LIMIT = 10;
const MINE_FUSE_MS = 60_000;
type Mine = { group: THREE.Group; lamp: THREE.Object3D; point: Position; altitude: number; normal: Enu; placedAt: number; blowAt?: number; hostile: boolean };
/** A detonation runs down the mines in the order they were laid, one this long after another (ms). */
const MINE_CHAIN_MS = 200;

/** A mine: a two-tier puck, dark below and light grey above, with a red lamp that blinks. */
let mineParts: { base: THREE.Mesh; top: THREE.Mesh; lamp: THREE.Mesh } | null = null;
const mineKit = () => mineParts ??= (() => {
  const dark = cityHaze(new THREE.MeshPhongMaterial({ color: '#3a3d42', shininess: 50, flatShading: true }));
  const light = cityHaze(new THREE.MeshPhongMaterial({ color: '#c3c5c8', shininess: 40, flatShading: true }));
  const lamp = new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 0.2, 0.1) });
  return {
    base: new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.56, 0.14, 10).translate(0, 0.07, 0), dark),
    top: new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.35, 0.12, 10).translate(0, 0.2, 0), light),
    lamp: new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6).translate(0, 0.28, 0), lamp),
  };
})();
function mineMesh() {
  const group = new THREE.Group();
  const kit = mineKit();
  const lamp = kit.lamp.clone();
  group.add(kit.base.clone(), kit.top.clone(), lamp);
  group.traverse(child => { child.frustumCulled = false; child.castShadow = true; });
  // about two metres across: big enough to see from the lizard's camera
  group.scale.setScalar(1.8);
  return { group, lamp };
}

type ShotPoint = { position: Position; altitude: number };
type LaserPulse = { from: ShotPoint; to: ShotPoint; firedAt: number; width?: number };
type LaserScorch = ShotPoint & {
  startsAt: number; until: number; outward: { e: number; n: number };
  /** its burst and smoke, relative to the dinosaur's (1 when left out is the dinosaur's own) */
  size?: number;
  nextSmokeAt?: number;
  moving?: { read: () => ShotPoint; offset: Enu };
};

/** A rocket left this tube: its warhead goes until the tube has reloaded. */
function emptyTube(tube: THREE.Object3D, now: number, reloadMs: number) {
  tube.userData.loadedAt = now + reloadMs;
  const warhead = tube.userData.warhead as THREE.Object3D | undefined;
  if (warhead) warhead.visible = false;
}

/** Tubes that have reloaded show their warhead again. */
function armTubes(tubes: readonly THREE.Object3D[] | undefined, now: number) {
  for (const tube of tubes ?? []) {
    const warhead = tube.userData.warhead as THREE.Object3D | undefined;
    if (warhead && !warhead.visible && now >= (tube.userData.loadedAt ?? 0)) warhead.visible = true;
  }
}

/** The player's laser pulses: a pale red-hot core inside a deep red beam, drawn nearly solid.
 * Additive red let the grass show through, and ACES turned that green-and-red mix orange.
 * The core is drawn after the beam so the hot centre stays on top. */
function createLaserPulses(scene: THREE.Scene) {
  return [0, 1].map(() => {
    const group = new THREE.Group();
    const unit = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0);
    const core = new THREE.Mesh(unit, new THREE.MeshBasicMaterial({ color: new THREE.Color(4.2, 0.18, 0.16), transparent: true, opacity: 1, depthWrite: false }));
    core.scale.set(0.08, 1, 0.08);
    const glow = new THREE.Mesh(unit, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 0.015, 0.03), transparent: true, opacity: 0.97, depthWrite: false }));
    glow.scale.set(0.26, 1, 0.26);
    group.add(glow, core);
    group.visible = false;
    group.traverse((child) => { child.frustumCulled = false; });
    glow.renderOrder = 7;
    core.renderOrder = 8;
    scene.add(group);
    return { group, pulse: null as LaserPulse | null };
  });
}

export function vehicleLayer(
  car: Car,
  vehicle: Pose,
  height: () => number,
  pitch: () => number,
  roll: () => number,
  status: (text: string) => void,
  resolveShot: ThreeMap['raycastBuildings'] = () => null,
  markGround: (point: Position, altitude: number, scale?: number, scorch?: number) => void = () => {},
  /** a train car along a shot (from → to): where, and whether it is a vintage one that pays out */
  resolveTrain: (from: Position, fromAlt: number, to: Position, toAlt: number) => { point: Position; altitude: number; vintage: boolean; douse?: () => boolean; impact?: (action: TrainAction) => boolean } | null = () => null,
  spiderMotion: () => SpiderMotion = () => ({ crouch: 0, airborne: false }),
  dinoMotion: () => { crouch: number; airborne: boolean; canAttack?: boolean } = () => ({ crouch: 0, airborne: false }),
  timeMachineThrust: () => number = () => 0,
  wormMotion: () => WormMotion = () => ({ under: false, seq: 0, flipSeq: 0, rear: 0, speed: 0, peek: 0, peekSeq: 0, arch: null, archSeq: 0, slam: null, slamSeq: 0, swipe: null, swipeSeq: 0, emerge: null }),
  carAirRoll: () => number = () => 0,
  parachuteSize: () => number = () => 0,
  /** the bed of a river or a lake under a foot (null: no water there) */
  waterBed: (p: Position, altitude: number) => number | null = () => null,
  /** Shared rotor and gear pose, plus the police helicopter's swing and water cannon. */
  hunterMotion: () => { rotor: number; legs: number; dodging?: boolean; water?: boolean } = () => ({ rotor: 0, legs: 1 }),
  sideRide?: CarSideRide,
): VehicleSceneLayer {
  /** the Hunter's rotors: how far round (rad), and how fast at full speed (rad/s) */
  let hunterRotorAngle = 0;
  const HUNTER_ROTOR_RATE = 46;
  /** Height of the rotor above water (m) at which its wash dies out. */
  const HUNTER_WATER_REACH = 19;
  /**
   * Another player's or a bot's Hunter: its lean (nose down, right side down +), its rotors turning
   * while it is off the ground and its legs folded once it is a few metres up (they keep no rotor
   * speed of their own: they spin up and down in a moment)
   */
  const copterTracks = new WeakMap<MechRig, { heading: number; speed: number; pitch: number; roll: number }>();
  function poseCopterRig(rig: MechRig, pitch: number, roll: number, position: Position, altitude: number, dt: number) {
    const copter = rig.model.copter;
    if (!copter) return;
    const ground = map?.groundAt(position, altitude) ?? altitude;
    const up = altitude - ground;
    const spin = (copter.lastSpin ?? 0) + dt * HUNTER_ROTOR_RATE * Math.min(1, Math.max(0.2, up));
    copter.pose({ pitch, roll, spin, legs: up < 7 ? 1 : 0 });
  }
  const scene = new VehicleScene();
  const camera = new THREE.Camera();
  let renderer: THREE.WebGLRenderer | null = null;
  let fused = false;
  const placement = new THREE.Matrix4();
  const placeMatrix = new THREE.Matrix4();
  const placeScale = new THREE.Vector3();
  const placeRotX = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  const placeRotY = new THREE.Matrix4();
  const clipToLocal = new THREE.Matrix4();
  const vehicleFrustum = new THREE.Frustum();
  const rigBounds = new THREE.Sphere(new THREE.Vector3(), 100);
  const coinBounds = new THREE.Sphere(new THREE.Vector3(), COIN_RADIUS + 0.1);
  const clipEye = new THREE.Vector4();
  const clipLens = new THREE.Vector4();
  const lensAt = new THREE.Vector3();
  const eyeAt = new THREE.Vector3();
  const shadowOffset = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);
  let disposed = false;
  let releaseStartup: (() => void) | undefined;
  let map: ThreeMap;
  function nextAssetFrame() {
    return new Promise<void>(resolve => {
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
      else setTimeout(resolve, 0);
    });
  }
  /**
   * Keep the prepared materials alive. Disposing them would free the shader
   * programs shared by the player, traffic and effects.
   */
  const warmKept: THREE.Object3D[] = [];
  const startup = new StartupVehicles();
  /** The traffic far off, all in one draw. */
  const farCars = new FarCars();
  /** For the loading bar: the pieces of work under the loader, a set of shaders counting for several files. */
  const warmed = { done: 0, total: 1 };
  const SET_WEIGHT = 8, FIGHTER_WEIGHT = 3;
  async function warmCars(near: readonly Car[], far: readonly Car[], needed = 1) {
    const group = new THREE.Group();
    // The sculpted bodies are the largest files of the garage (up to 1.3 MB). Fetch them
    // at once, side by side: in the queue they come after every wheeled car.
    for (const car of near.slice(0, needed)) {
      const body = sculptureOf(car.path);
      if (body) void loadSculptureParts(body).catch(() => {}); // its turn in the queue retries
    }
    // GLB parsing, wheel construction and texture setup run on the main thread.
    // Yield even for cache hits. Keep each compile small and don't start the next
    // model while this one's textures are still uploading.
    warmKept.push(group);
    const traffic = new Set(far.map(car => car.id));
    warmed.done = 0;
    warmed.total = 2 * near.length + far.length + 3 * SET_WEIGHT + FIGHTER_KINDS * FIGHTER_WEIGHT;
    /**
     * The bodies' paints, each a shader of its own that takes the driver on Windows seconds. All of
     * them at once, when the models were in, took every core for half a minute, and the drive waited
     * for just that. They need no model: from the first moment some at a time, beside everything else,
     * the longest right after the car we drive, so that none of those is what is waited for at the end.
     */
    async function linkPaints() {
      const [own, ...rest] = near, side = Math.max(2, Math.min(8, Math.round((navigator.hardwareConcurrency || 8) / 2)));
      const queue = [own, ...rest.sort((a, b) => paintWeight(b.path) - paintWeight(a.path))];
      await Promise.all(Array.from({ length: side }, async () => {
        for (let car = queue.shift(); car && !disposed; car = queue.shift()) {
          await nextAssetFrame();
          const sample = disposed ? null : paintSample(car.path);
          if (sample) {
            hazeObject(sample);
            group.add(sample);
            await startup.run(car.name, 'gpu', () => {
              const controller = new AbortController();
              return modelDeadline(map.prepareObject(sample, controller.signal), () => controller.abort());
            });
          }
          warmed.done++;
        }
      }));
    }
    const paints = linkPaints().catch(error => console.warn('Vehicle preloading', error));
    async function warm(car: Car, distant: boolean) {
      await nextAssetFrame();
      if (disposed) return;
      const model = await startup.run(car.name, 'model', retry => {
        if (retry) retryFailedModel(car, distant ? 'far' : 'near');
        return distant ? loadFarCar(car) : loadCar(car);
      });
      if (!model) return; // unavailable or a procedural vehicle without a far asset
      if (disposed) { disposeObject(model); return; }
      if (!distant && playerFallback && car.id === currentCar.id) loadPlayerCar(currentCar, false);
      hazeObject(model);
      group.add(model);
      await startup.run(car.name, 'gpu', () => {
        const controller = new AbortController();
        const prepare = async () => {
          if (!distant) await map.prepareObject(model, controller.signal);
          // Parked jets on bases still fade in, unlike the flying formation.
          if ((!traffic.has(car.id) && car.id !== FIGHTER_ID) || disposed || controller.signal.aborted) return;
          primeTrafficFade(model);
          await map.prepareObject(model, controller.signal);
          if (traffic.has(car.id) && !disposed && !controller.signal.aborted) map.prepareTrafficBuffers(model, 0);
        };
        return modelDeadline(prepare(), () => controller.abort());
      });
    }
    /**
     * The same for a batch of cars whose files are already in: their shaders link side by side
     * and the frames are waited for once a batch, not once a car (a car at a time under the
     * loader was ~0.35 s each, half a minute for the fleet).
     */
    async function warmSet(cars: readonly Car[], level: 'near' | 'mid' | 'far') {
      await nextAssetFrame();
      if (disposed) return;
      const distant = level !== 'near';
      const loaded = await Promise.all(cars.map(car => startup.run(car.name, 'model', retry => {
        if (retry) retryFailedModel(car, level);
        return level === 'mid' ? loadMidCar(car) : distant ? loadFarCar(car) : loadCar(car);
      }).then(model => model ? { car, model } : null)));
      const models = loaded.filter(entry => entry != null);
      if (disposed) { for (const { model } of models) disposeObject(model); return; }
      if (!models.length) return;
      const batch = new THREE.Group();
      for (const { model } of models) {
        hazeObject(model);
        batch.add(model);
      }
      group.add(batch);
      let ready = false;
      await startup.run(cars.map(car => car.name).join(', '), 'gpu', () => {
        const controller = new AbortController();
        const prepare = async () => {
          if (!distant) await map.prepareObject(batch, controller.signal);
          const fading = models.filter(({ car }) => traffic.has(car.id) || car.id === FIGHTER_ID);
          if (!fading.length || disposed || controller.signal.aborted) return;
          for (const { model } of fading) primeTrafficFade(model);
          await map.prepareObject(batch, controller.signal);
          for (const { car, model } of fading) {
            if (disposed || controller.signal.aborted) return;
            if (traffic.has(car.id)) map.prepareTrafficBuffers(model, 0);
          }
          ready = true;
        };
        return modelDeadline(prepare(), () => controller.abort());
      });
      // (left undone, on a machine too slow for it, the far cars are drawn one by one)
      if (level === 'far' && ready) {
        packing = startup.run('far cars', 'gpu', async () => {
          const packed = await farCars.build(map, models.map(({ car, model }) => ({ path: car.path, root: model })), nextAssetFrame, () => disposed);
          if (packed && !disposed) scene.add(farCars.batch!);
        });
      }
    }
    let packing: Promise<void> | undefined;

    // The drive waits for every vehicle: the car we drive and the garage first, then the shop and
    // the traffic, whose far models come in beside the garage.
    // Left to the first seconds of driving, the traffic's ~50 files and ~30 shaders froze a frame
    // for up to a second and held the street at 37-50 fps for ~15 s.
    // The bots' shaders link beside all of it: left to the end, one kind after another, they
    // alone took ten seconds more.
    const fighters = prepareFighters().catch(error => console.warn('Vehicle preloading', error));
    // One after another the rest took ~1 s a car (fetch, parse, wheels, then the shaders):
    // ~13 s past the street. Their files come in side by side, a few at a time; only the
    // copies and the shaders stay on the queue below.
    async function fetchAll(cars: readonly Car[], levels: { near?: boolean; lower?: boolean }) {
      const queue = [...cars];
      await Promise.all(Array.from({ length: 4 }, async () => {
        for (let car = queue.shift(); car && !disposed; car = queue.shift()) {
          await fetchCarModels(car, levels);
          warmed.done++;
        }
      }));
    }
    async function inTurn(cars: readonly Car[]) {
      for (const car of cars) {
        if (disposed) return;
        await warm(car, false);
        warmed.done++;
      }
    }
    async function asSet(cars: readonly Car[], level: 'near' | 'mid' | 'far') {
      await warmSet(cars, level);
      warmed.done += SET_WEIGHT;
    }
    await inTurn(near.slice(0, 1));
    // The far models come right after the car we drive. Packing them into one (farCars) is some four
    // seconds of waiting for frames, not of work: left to the end, it held up the drive for as long.
    const lower = fetchAll(far, { lower: true });
    const distant = Promise.all([lower, paints]).then(() => asSet(far, 'far'));
    await inTurn(near.slice(1, needed));
    await lower;
    await fetchAll(near.slice(needed), { near: true });
    // A set at a time: their shaders already link side by side within one, and all the sets at
    // once took every core from the streets being built and from the map the player moves.
    await distant;
    await asSet(near.slice(needed), 'near');
    await asSet(far, 'mid');
    await packing;
    await fighters;
    warmed.done = warmed.total;
  }
  /** Built under the loading screen: the first of each takes long, the later ones reuse its shapes. */
  let beastSamples: { dino: THREE.Object3D; lizard: THREE.Object3D } | null = null;
  /** Bots are drawn a finish at a time (RigSurface): the shaders for it, while nobody is fighting yet. */
  const FIGHTER_KINDS = 10;
  async function prepareFighters() {
    const dressed = (model: THREE.Object3D) => { hazeObject(model); return model; };
    // the ones that walk in fade in first, and keep the shader of the fade
    const fading = (model: THREE.Object3D) => { primeTrafficFade(dressed(model)); return model; };
    const kinds: [build: () => THREE.Object3D, body?: Sculpture | 'policeCopter'][] = [
      [() => dressed(buildFighter(FIGHTER_PAINT)).userData.airframe as THREE.Object3D],
      [() => fading(buildMech().root), 'walker'],
      [() => fading(buildTank(FIGHTER_PAINT).root), 'tank'],
      [() => fading(buildBattleTank(FIGHTER_PAINT).root), 'battleTank'],
      [() => fading(buildCopter(FIGHTER_PAINT).root), 'copter'],
      [() => dressed(beastSamples?.dino ?? buildDinoMech(FIGHTER_PAINT).root)],
      [() => dressed(buildSpider(FIGHTER_PAINT).root)],
      [() => dressed(beastSamples?.lizard ?? buildLizard(FIGHTER_PAINT).root)],
      // The police helicopter patrols every town: some fade in, some are there already. Its own model's
      // paint is a shader nobody else wears, and it was linked in the middle of the street (0.2-0.45 s).
      [() => dressed(buildPoliceCopter(FIGHTER_PAINT).root), 'policeCopter'],
      [() => fading(buildPoliceCopter(FIGHTER_PAINT).root), 'policeCopter'],
    ];
    // built one a frame; their shaders link side by side
    const linking: Promise<void>[] = [];
    for (const [build, body] of kinds) {
      // a battle that began first needs the graphics card for itself: its bots are drawn part by part till it's over
      while (!disposed && [...targets.values()].some(target => target.battle)) await new Promise(resolve => setTimeout(resolve, 2000));
      if (body && !await (body === 'policeCopter' ? loadPoliceCopter() : loadSculptureParts(body)).catch(() => null)) continue;
      await nextAssetFrame();
      if (disposed) return;
      const model = build();
      linking.push(link(model, body).catch(error => console.warn('Vehicle preloading', error))
        .then(() => { warmed.done += FIGHTER_WEIGHT; }));
      // The outline its shadow is drawn from, too: robots of a kind share their shapes, and the first
      // of each to come near held a frame for 15-45 ms.
      const outline = prepareSilhouette(model, 4);
      while (!disposed && !outline()) await nextAssetFrame();
    }
    beastSamples = null;
    await Promise.all(linking);

    async function link(model: THREE.Object3D, body?: Sculpture | 'policeCopter') {
      const finishes = new Set<THREE.Material>();
      model.traverse(part => { if (part instanceof THREE.Mesh && !part.userData.beacon) for (const finish of [part.material].flat()) finishes.add(finish); });
      await map.prepareObject(model); // as it's drawn until its parts are put together
      // The walker, tank and Hunter use one articulated skin each (WalkerSurface).
      const panel = body !== 'battleTank' && model.getObjectsByProperty('isMesh', true)
        .find((part): part is THREE.Mesh => part.userData.shared && Array.isArray((part as THREE.Mesh).material));
      if (panel) await map.prepareObject(new THREE.SkinnedMesh(panel.geometry, panel.material));
      for (const finish of await RigSurface.warm(model, surface => map.prepareSkinnedDraw(surface))) finishes.add(finish);
      // a disposed material would take its shaders with it
      const kept = new THREE.Group();
      for (const finish of finishes) kept.add(new THREE.Mesh(undefined, finish));
      for (const sample of kept.children) sample.userData.shared = true; // their textures are the cached models'
      warmKept.push(kept);
    }
  }
  let releaseDestruction: (() => void) | undefined;
  async function prewarmDestruction() {
    // Let the first camera update choose the map's winding before copying street materials.
    await nextAssetFrame();
    if (disposed || !map.world?.destructionSamples) return;
    const group = map.world.destructionSamples();
    warmKept.push(group);
    panels ??= new FallingPanels(scene);
    const fire = panels.prepareFire();
    await Promise.all([map.prepareObject(group), map.prepareObject(panels.mesh), map.prepareObject(fire)]);
    if (!disposed && !fire.parent) map.prepareTrafficBuffers(fire, 0);
  }
  async function prewarm() {
    const group = new THREE.Group();
    if (disposed) return;
    const samples = trafficShaderSamples();
    primeTrafficFade(samples);
    group.add(spiderShaderSample(), samples);
    if (JUDGMENT_DAY.enabled) group.add(nightSteelSamples(panorama ??= nightPanorama()));
    // The rocket samples include the round ball. Its feed from the jaws has a separate shader.
    group.add(WreckFire.shaderSample(), rocketWarmMeshes(), chargeFeed(0), new FireBurst().group, new FirePillarFx().group);
    const jet = buildJetFlame();
    jet.flame.visible = jet.core.visible = true; // built unlit; only what shows is drawn below
    group.add(jet.flame, jet.core);
    // What the drive puts up as it begins (the missions' beacons) or later (pickups, the race's
    // finish, a ramp): linked on first sight, the beacons held the frame the fly-in ended 70-140 ms.
    // Their shaders depend on the kind of material, not on its colour: one of each.
    const beacon = makeBeacon('#ffffff', '#ffffff', '#ffffff').group;
    beacon.visible = true;
    group.add(beacon, makeBox(), makeCash(), new THREE.Mesh(pickupGeometry, pickupMaterial('#ffffff')),
      ...[finishPole, finishFlag, rampMesh].map(part => new THREE.Mesh(part.geometry, part.material)));
    if (fused) beastSamples = { dino: buildDinoMech(FIGHTER_PAINT).root, lizard: buildLizard(FIGHTER_PAINT).root };
    warmKept.push(group);
    await map.prepareObject(group);
    // and drawn once: a shader linked but never drawn still cost the driver ~100 ms on its first sight
    if (!disposed) map.prepareTrafficBuffers(group, 0);
  }
  const root = new THREE.Group();
  root.add(fallbackCar(car.color));
  scene.add(root);
  // Soft shade under the cars, where the sun casts none: a dark rectangle with blurred edges lying
  // on the ground, one texture and one material for all (see layBodyShadow for when it shows)
  // the texture: a rectangle filling all but a thin rim, its edge fading over that rim
  // (drawn pixel by pixel: canvas blur filters are not everywhere)
  const SHADOW_RIM = 0.07; // share of the texture each side that is the soft edge
  const shadowTexture = (() => {
    const w = 64, h = 128;
    const data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = Math.min(x + 0.5, w - x - 0.5) / w, v = Math.min(y + 0.5, h - y - 0.5) / h;
      const edge = Math.min(u / SHADOW_RIM, v / (SHADOW_RIM * w / h), 1);
      const i = (y * w + x) * 4;
      // alphaMap reads the green channel: the same value in all four
      data[i] = data[i + 1] = data[i + 2] = data[i + 3] = Math.round(255 * edge * edge * (3 - 2 * edge));
    }
    const texture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
  })();
  const shadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadowMaterial = darkDecal(new THREE.MeshBasicMaterial({
    alphaMap: shadowTexture, color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false,
    // pull slightly toward the camera so a low plane doesn't z-fight the ground
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  }));
  /** the shadow's size for a car: its footprint plus a hand's width of soft edge round it */
  const shadowScale = (mesh: THREE.Object3D, length: number, width: number) => {
    mesh.scale.set(width + 0.3, 1, length + 0.24);
    mesh.userData.mark = { width: mesh.scale.x, length: mesh.scale.z };
  };
  /** a shadow for a car `length` m long and `width` wide */
  const makeShadow = (length: number, width: number) => {
    const mesh = new THREE.Mesh(shadowGeometry, shadowMaterial.clone());
    shadowScale(mesh, length, width);
    mesh.renderOrder = 1;
    // culled like the car (a blot per car within 1600 m was drawn off screen too); a draped one
    // moves its vertices, so its bounds are not to be trusted: see where drape is set
    mesh.frustumCulled = true;
    scene.add(mesh);
    return mesh;
  };
  /** how dark the shade right under a body is */
  const CONTACT_SHADE = 0.42;
  /**
   * Lay `shadow` on the ground at `ground` (m relative to our car), fading the higher the body is
   * over it for its size; `lean`: as the body stands on a slope (a flat plane sank half into it).
   */
  const layShadow = (shadow: THREE.Mesh, x: number, ground: number, z: number, yaw: number, lift: number, weight = 1, lean?: THREE.Euler) => {
    const { width, length } = shadow.userData.mark as { width: number; length: number };
    const material = shadow.material as THREE.MeshBasicMaterial;
    // its own silhouette may have been drawn on this plane before (Low, in the sun)
    material.alphaMap = shadow.userData.markMap ?? shadowTexture;
    shadow.scale.set(width, 1, length);
    // keep the plane near the dirt so it doesn't cut through big tyres (was 0.21)
    shadow.position.set(x, ground + 0.04, z);
    const slope = lean && !shadow.userData.drape && Math.max(Math.abs(lean.x), Math.abs(lean.z)) < 0.4 ? lean : null;
    shadow.rotation.set(slope?.x ?? 0, yaw, slope?.z ?? 0, 'YXZ');
    const fade = weight * Math.max(0, 1 - Math.max(0, lift) / (1.4 * length));
    material.opacity = CONTACT_SHADE * fade;
    shadow.visible = fade > 0.02;
    if (shadow.visible && shadow.userData.drape) drapeShadow(shadow);
  };
  /**
   * A saucer's shadow is a hundred metres across: a flat plane at the height under its middle
   * sank into a hillside (the slope cut a side off it). It lies on the ground instead, a grid
   * each point of which is at the ground's own height there.
   */
  const DRAPE_CELLS = 24;
  type Drape = { heights: Float32Array; key: string };
  const drapes = new WeakMap<THREE.Mesh, Drape>();
  const drapeShadow = (shadow: THREE.Mesh) => {
    if (shadow.geometry === shadowGeometry) shadow.geometry = new THREE.PlaneGeometry(1, 1, DRAPE_CELLS, DRAPE_CELLS).rotateX(-Math.PI / 2);
    const positions = shadow.geometry.getAttribute('position') as THREE.BufferAttribute;
    const here = vehicle.position, heading = vehicle.heading, carAlt = height();
    const sin = Math.sin(heading), cos = Math.cos(heading);
    // the scene turns with our car: back to east / north round it
    const toEastNorth = (x: number, z: number) => ({ e: -x * cos + z * sin, n: x * sin + z * cos });
    const middle = toEastNorth(shadow.position.x, shadow.position.z);
    const centre = offsetPosition(here, middle.e, middle.n);
    // the ground is sampled again only once the shadow has moved over it (or turned under the view)
    const key = `${centre[0].toFixed(5)},${centre[1].toFixed(5)},${heading.toFixed(3)},${shadow.rotation.y.toFixed(3)},${shadow.scale.x},${shadow.scale.z}`;
    let drape = drapes.get(shadow);
    if (!drape || drape.key !== key) {
      const heights = drape?.heights ?? new Float32Array(positions.count);
      const rs = Math.sin(shadow.rotation.y), rc = Math.cos(shadow.rotation.y);
      // (the unit grid's own x / z, kept apart from the heights written into it)
      const grid = (shadow.geometry.userData.grid ??= Float32Array.from({ length: positions.count * 2 }, (_, i) => i % 2 ? positions.getZ(i >> 1) : positions.getX(i >> 1))) as Float32Array;
      const centreAlt = carAlt + shadow.position.y;
      for (let i = 0; i < positions.count; i++) {
        const lx = grid[i * 2] * shadow.scale.x, lz = grid[i * 2 + 1] * shadow.scale.z;
        const { e, n } = toEastNorth(shadow.position.x + lx * rc + lz * rs, shadow.position.z - lx * rs + lz * rc);
        heights[i] = map.groundAt(offsetPosition(here, e, n), centreAlt) ?? centreAlt;
      }
      drape = { heights, key };
      drapes.set(shadow, drape);
    }
    // a little over the ground between the samples, so a crest between two of them does not poke through
    const base = carAlt + shadow.position.y - 0.4;
    for (let i = 0; i < positions.count; i++) positions.setY(i, drape.heights[i] - base);
    positions.needsUpdate = true;
  };
  /** back to the flat shared plane (a shadow that no longer drapes, or is going away) */
  const flattenShadow = (shadow: THREE.Mesh) => {
    if (shadow.geometry === shadowGeometry) return;
    shadow.geometry.dispose();
    shadow.geometry = shadowGeometry;
    drapes.delete(shadow);
  };
  const playerShadow = makeShadow(car.length, car.length * 0.44);
  /** sinking in a river (Ground.tickPlunge): no shadow on the water */
  let sinkingUntil = 0;
  let lastBubbles = 0;
  let fighterShadow: THREE.CanvasTexture | undefined;
  let ufoShadow: THREE.DataTexture | undefined;
  /**
   * A shadow the shape of the vehicle, for ours, other players' and every target alike: a jet's
   * swept wings, a saucer's disc, a car's rounded footprint (walkers, tanks and beasts cast
   * theirs from their own silhouette instead, see layBodyShadow).
   */
  const shapeShadow = (shadow: THREE.Mesh, id: string, length: number, width: number) => {
    const material = shadow.material as THREE.MeshBasicMaterial;
    // only the saucer is wide enough to need laying over the hills
    shadow.userData.drape = id === SAUCER_ID;
    shadow.frustumCulled = !shadow.userData.drape;
    if (id !== SAUCER_ID) flattenShadow(shadow);
    if (id === FIGHTER_ID) {
      shadow.userData.markMap = fighterShadow ??= buildFighterShadow();
      shadowScale(shadow, FIGHTER_SHADOW_LENGTH, FIGHTER_SHADOW_WIDTH);
    } else if (id === SAUCER_ID) {
      shadow.userData.markMap = ufoShadow ??= buildUfoShadow();
      shadowScale(shadow, length, length);
    } else {
      shadow.userData.markMap = shadowTexture;
      shadowScale(shadow, length, width);
    }
    material.alphaMap = shadow.userData.markMap;
    material.needsUpdate = true;
  };
  const lizardShadows = new Map<THREE.Mesh, LizardShadow>();
  const dropLizardShadow = (mesh: THREE.Mesh) => {
    lizardShadows.get(mesh)?.dispose();
    lizardShadows.delete(mesh);
  };
  const burningHouse = new BurningHouse();
  /** windows rockets set on fire (each burns a minute where it was hit) */
  const windowFires = new WindowFires();
  const fireResponseJets: {
    incident: FireIncident; from: Position; path: HosePath; reachesFire: boolean;
    until: number; next: number; arrives: number;
  }[] = [];
  /** what the façades show burning: the fire call's house and the rockets' windows */
  /** the windows burning now, for the light they throw on the street (see glowLights) */
  let litPanes: FirePaneSpec[] = [];
  const pushFires = () => {
    const panes = [...burningHouse.fireMarkers(), ...windowFires.markers()];
    litPanes = panes.filter((pane) => pane.lit);
    map?.setFirePanes(panes);
  };
  /**
   * The fire-call house burns for the players round us too: its windows go out to them as window fires
   * (net/worldDamage), told again while they burn (a fire there lasts HOUSE_FIRE_TOLD_MS and a little
   * more), and put out when we douse them or the call ends.
   */
  let houseFireToldAt = -Infinity;
  const tellHouseFires = (duration: number) => {
    houseFireToldAt = performance.now();
    for (const pane of burningHouse.fireMarkers()) {
      if (pane.lit) worldEffectHandler({ kind: 'window-fire', at: [pane.at[0], pane.at[1]], altitude: pane.altitude, duration });
    }
  };
  scene.add(new THREE.HemisphereLight(0xfff6ec, 0x8a8172, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(6, 16, 8);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xfff8ee, 2.2);
  rim.position.set(-4, 12, -8);
  scene.add(rim);
  // fire's light on the cars and robots: a fixed few point lights, given to the strongest fires
  // near the camera each frame (always there, dark when unused: the shaders never recompile)
  const fireLights = Array.from({ length: JUDGMENT_DAY.fire.vehicleLights }, () => {
    const light = new THREE.PointLight(0xff6a20, 0, 10, 2);
    scene.add(light);
    return light;
  });
  let worldNight: { value: number } | undefined;
  let panorama: THREE.DataTexture | undefined;
  const fireLightColor = [0, 0, 0];
  /** The glow pool's picks onto the point lights (positions are the layer's frame). */
  function lightFires(now: number, here: Position, heading: number, carAlt: number, eye: THREE.Vector3) {
    WreckFire.glow(now, scene);
    panels?.glow(now);
    const f = JUDGMENT_DAY.fire;
    // burning windows light the street in front of them (close ones merge into one light)
    for (let i = 0; i < Math.min(48, litPanes.length); i++) {
      const pane = litPanes[i];
      const o = eastNorth(here, pane.at);
      const e = o.east + pane.oe * 1.5, n = o.north + pane.on * 1.5;
      glowLights.add(n * Math.sin(heading) - e * Math.cos(heading), pane.altitude - carAlt, n * Math.cos(heading) + e * Math.sin(heading),
        f.color, 0.45 * flicker(now, i * 0.61), f.range * 0.8);
    }
    if (mech?.model.jets.length) {
      const lit = playerShown && !playerBroken && root.visible && now >= sinkingUntil;
      glowLights.lightJets(mech.model.jets, scene, lit ? (worldNight?.value ?? night) : 0, vehicle.boost ?? 0, now);
    }
    glowLights.apply(eye, fireLights);
  }
  const haze = smokeTexture();
  const puffCloud = puffField(haze, 64);
  scene.add(puffCloud.mesh);
  const puffMatrix = new THREE.Matrix4();
  const puffs = Array.from({ length: 64 }, () => {
    return { place: [0, 0] as Position, east: 0, north: 0, up: 0, rise: 0.7, born: 0, life: 1, size: 0.4, active: false };
  });
  let cursor = 0;
  let lastSpawn = 0;
  let lastDust = 0;
  let lastStagingSmoke = 0;
  let lastLaunchSmoke = 0;
  let stagingHeat = 0;
  let lastHouseFx = 0;
  let surface: Surface = 'paved';
  let surfaceAt = 0;
  let lastFrame = 0;
  const tireTracks = new TireTracks(scene);
  /** where our model's tyres stand (wheelSpots), and the model they were found on */
  let tyreSpots: ReturnType<typeof wheelSpots> = [];
  let tyreSpotsOf: THREE.Object3D | undefined;
  let playerAxles: CarAxles | undefined;
  const waterWake = new WaterWake(scene);
  /** a walker gliding on its jets: each sole cuts its own wedge */
  const soleWakes: WaterWake[] = [];
  /** the player's feet that were over the water's surface a frame ago */
  const feetOver: boolean[] = [];
  /** the walker is in to its waist: its body trails the wedge, and its feet make no more rings */
  let walkerWake = false;
  /** The water's surface cuts whoever is in it. A foot that comes down through it sends out a ring;
   * a body moving in it (a car, a tank, the worm, a walker in to its waist) trails two waves. */
  function wadeWaves(here: Position, heading: number, carAlt: number, now: number) {
    const walker = mech && !mech.model.tracks && !mech.model.copter ? mech : null;
    // Mech footfalls are handled at plant time. Only the dragon needs crossing tests.
    if (spider && dragon && now >= sinkingUntil) {
      for (let i = 0; i < dragon.feet.length; i++) {
        const { e, n, u } = spider.partEnu(dragon.feet[i], heading);
        const level = openWaterLevel(offsetPosition(here, e, n));
        const over = level == null || carAlt + u > level;
        if (!over && feetOver[i]) {
          fx.altitude = carAlt;
          fx.waterRing(here, level - carAlt, 2.2 * DRAGON_SCALE, now, e, n);
        }
        feetOver[i] = over;
      }
    } else feetOver.length = 0;
    // a walker's legs make rings; in to its waist its body trails the wedge instead
    const hips = walker ? standHeight(walker.gaitChassis) : 0;
    const level = !spider && !mech?.model.copter && now >= sinkingUntil ? openWaterLevel(here) : null;
    walkerWake = level != null && carAlt < level && hips > 0 && level - carAlt >= hips * WAIST_DEEP;
    // a body driving the bed with its roof under the surface parts no water
    const top = playerModel?.userData.height ?? (level != null ? hullHeight(currentCar.id, isLorry(currentCar)) : 0);
    const parts = level != null && carAlt < level && level - carAlt < top && (!walker || walkerWake);
    waterWake.update(here, heading, carAlt, parts ? level : null,
      trackedOf(currentCar.id)?.width ?? (worm ? WORM_RADIUS * 2 : carWidth), worm ? WORM_RADIUS * 2 : currentCar.length, vehicle.speed ?? 0, now, onWater);
    // gliding on its jets it takes no steps, so no rings: in shallow water each sole trails a wedge, in to its waist the body's alone
    const gliding = walker?.skating && !walkerWake && now >= sinkingUntil ? walker.soles() : null;
    if (!gliding && !soleWakes.length) return;
    const footWidth = mech?.gaitChassis.footWidth ?? 1, footLength = mech?.gaitChassis.footLength ?? 2;
    const count = Math.max(gliding?.length ?? 0, soleWakes.length);
    for (let i = 0; i < count; i++) {
      const wake = soleWakes[i] ??= new WaterWake(scene);
      const sole = gliding?.[i];
      const under = sole ? openWaterLevel(sole.position) : null;
      wake.update(here, heading, carAlt, sole && under != null && sole.altitude <= under + 0.15 ? under : null,
        footWidth, footLength, vehicle.speed ?? 0, now, onWater, sole?.position);
    }
  }
  /** water there, and not a bridge over it: wheels wading in it leave no marks and raise no dust */
  const openWaterLevel = (p: Position) => {
    const level = map.waterLevelAt(p);
    if (level == null) return null;
    const ground = map.drawnGroundAt(p);
    return ground == null || !map.isDeckAt(p, ground) ? level : null;
  };
  const onWater = (p: Position) => openWaterLevel(p) != null;
  const targets = new Map<string, TargetState>();
  let playerWreckSerial = 0;
  const pickups = new Map<string, { position: Position; mesh: THREE.Object3D; phase: number; coin: boolean; instanced: boolean; ground: number | null; drop?: { from: Position; at: number; up?: number } }>();
  const pickupGeometry = new THREE.SphereGeometry(0.38, 16, 12);
  const pickupMaterials = new Map<string, THREE.MeshStandardMaterial>();
  const missionBeacons = new Map<string, {
    kind?: 'arena' | 'race' | 'bounty' | 'fire' | 'impound' | 'taxi' | 'bus' | 'ambulance';
    position: Position;
    altitude?: number;
    visual: ReturnType<typeof makeBeacon>;
  }>();
  let onFireWindowOut: (left: number) => void = () => {};
  const raceFinish = new THREE.Group();
  const finishPole = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.1, 3.2, 8),
    new THREE.MeshStandardMaterial({ color: '#f4f6e9', metalness: 0.2, roughness: 0.45 }),
  );
  finishPole.position.y = 1.6;
  finishPole.frustumCulled = false;
  const finishFlag = new THREE.Mesh(
    new THREE.PlaneGeometry(1.4, 0.9),
    new THREE.MeshStandardMaterial({ color: '#ffd447', emissive: '#c9a227', emissiveIntensity: 0.35, side: THREE.DoubleSide }),
  );
  finishFlag.position.set(0.7, 2.7, 0);
  finishFlag.frustumCulled = false;
  raceFinish.add(finishPole, finishFlag);
  raceFinish.visible = false;
  raceFinish.frustumCulled = false;
  scene.add(raceFinish);
  let raceFinishGoal: Position | null = null;
  const cable = new WinchCable();
  scene.add(cable.root);
  let cableTo: Parameters<VehicleSceneLayer['setCable']>[0] = null;
  const playerWebStrand = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.12, 1, 6),
    new THREE.MeshBasicMaterial({ color: '#edfaff' }),
  );
  playerWebStrand.name = 'player-web-strand';
  playerWebStrand.frustumCulled = false;
  playerWebStrand.visible = false;
  scene.add(playerWebStrand);
  const webUp = new THREE.Vector3(0, 1, 0);
  const webEnd = new THREE.Vector3();
  let playerWeb: (WebSource & { until: number }) | null = null;
  let carried: Parameters<VehicleSceneLayer['setCarried']>[0] = null;
  const shocks = new Map<string, HullSparks>();
  function shock(id: string) {
    const body = id === 'player' ? root : targets.get(id)?.root ?? remotes.get(id)?.root;
    if (body) shocks.set(id, new HullSparks(body, performance.now() + LIGHTNING_HOLD_MS));
  }
  const isShocked = (id: string, now: number) => now < (shocks.get(id)?.until ?? 0);
  function immobilized(id: string, now: number) {
    if (carried?.id === id) return true;
    return isShocked(id, now) && isRobot(id === 'player' ? currentCar.id : targets.get(id)?.car.id ?? '');
  }
  // muzzle flash, impact sparks and explosions
  const fx = new WorldParticles(scene);
  // a shot-down jet: the black trail it draws falling, the pieces it bursts into, the fire where it went in
  const jetDebris = new JetDebris(scene);
  let panels: FallingPanels | undefined;
  let collapseFxAt = 0;
  const carDebris = new JetDebris(scene, true);
  let playerSmoking = false, playerBroken = false;
  let smokeTrail: { position: Position; altitude: number; left: number; flameAt: number } | null = null;
  // where our jet went in: `hit` the height it hit at (a wall face up in the air), `ground` the ground under it

  // whatever blows up or lands hard takes the fences round it down (machine-gun fire does not:
  // see fire). Hooked in here, so every blast and stomp there is does it, and any added later.
  const fenceBlast = (here: Position, at: Enu, radius: number) => {
    // (a host without fences, as the tests' stand-in maps, has no such call)
    map?.blastFences?.(offsetPosition(here, at.e, at.n) as [number, number], fx.altitude + at.u, radius);
  };
  const plainExplosion = fx.explosion.bind(fx), plainStomp = fx.stomp.bind(fx);
  let blastLook: 0 | 1 | 2 = 0;
  fx.explosion = (here, at, size, now, major = true, ring = major, ringUp = at.u - 0.6, ...rest) => {
    fenceBlast(here, at, Math.max(1.5, size * 2.2));
    plainExplosion(here, at, size, now, major, ring, ringUp, ...rest);
    // High and Ultra: the ground under it is left black (this player's picture only)
    if (blastLook && major && ring && map) {
      const point = offsetPosition(here, at.e, at.n) as Position;
      if (!map.wetAt(point)) map.markBlastSoot(point, fx.altitude + ringUp, Math.min(9, 2.6 * size));
    }
  };
  fx.stomp = (here, at, size, ...rest) => { fenceBlast(here, at, Math.max(1.2, size * 0.6)); plainStomp(here, at, size, ...rest); };
  const targetDamagePerShot = 15;
  let currentCar = car;
  let carLoadToken = 0;
  let playerFallback = false;
  let aim: AimPoint | null = null;
  let firing = false;
  let playerFlame = 0;
  let playerWaterUntil = -Infinity;
  const dinoClickGap = 300;
  let dinoClickAt = -Infinity;
  let dinoTapUntil = -Infinity;
  let dinoEyesHeld = false;
  let dinoEyeRequestUntil = -Infinity;
  let lastDinoEyeShot = -Infinity;
  let nextRoarEyeShot = -Infinity;
  let lastShot = 0;
  /** The roof gun and police water cannon fire independently of the primary weapon. */
  let roofGunHeld = false;
  let lastSecondaryShot = -Infinity;
  let playerFlashUntil = 0;
  let playerFlashing = false;
  // the mech's shield: RMB held, a bubble round the vehicle sized to it when it goes up
  const shield = new ShieldBubble();
  scene.add(shield.mesh);
  const parachute = createCarParachute();
  scene.add(parachute.group);
  let shieldUp = false;
  const shieldFit = { offset: new THREE.Vector3(), radius: 0 };
  const shieldCenter = new THREE.Vector3();
  const spawnShieldAt = new THREE.Vector3();
  // the mech: its rig while we walk in one, its parts, its rockets in the air, a salvo going out
  let mech: MechRig | null = null;
  let spider: SpiderRig | null = null;
  let lizard: ReturnType<typeof buildLizard> | null = null;
  /** the dragon we ride (its rig is `spider`) */
  let dragon: DragonModel | null = null;
  /** the worm we ride: its rings, its fireballs (LMB held), the ring on the ground where it would come up */
  let worm: WormRig | null = null;
  let wormSpit = false;
  let wormSpitAt = -Infinity;
  let wormDustAt = 0;
  const wormRing = buildEmergeRing();
  /** the craters it leaves where it goes in and comes out (the oldest go first) */
  let sharedCraters: SharedHole[] | null = null;
  const wormCraters: { id?: number; position: Position; altitude: number; yaw: number; normal: { e: number; n: number; u: number }; mesh: THREE.Group; pit?: THREE.BufferGeometry; rim?: Position[]; rimRise?: number[] }[] = [];
  function removeCrater(index = 0) {
    const [crater] = wormCraters.splice(index, 1);
    scene.remove(crater.mesh);
    crater.pit?.dispose();
  }
  const craterTilt = new THREE.Quaternion();
  const craterTurn = new THREE.Quaternion();
  const craterUp = new THREE.Vector3();
  const CRATER_Y = new THREE.Vector3(0, 1, 0);
  /** the outline, the sight and the craters are first drawn only when it dives: their shaders would
   * be built then, a second's stall. So for the first few frames in the worm they are drawn too, too
   * small to see, and the shaders are ready when they are wanted. */
  let wormWarm: { group: THREE.Group; frames: number } | null = null;
  let wormWarmed = false;
  function warmWorm(rig: WormRig) {
    if (wormWarm) {
      if (--wormWarm.frames <= 0) { scene.remove(wormWarm.group); wormWarm = null; }
      return;
    }
    if (wormWarmed) return;
    wormWarmed = true;
    const ghost = rig.model.silhouette.object.clone();
    ghost.visible = true;
    // both kinds of crater (asphalt, earth), hazed as the real ones are
    const craters = [buildCrater(1, true), buildCrater(2, false)];
    for (const crater of craters) hazeObject(crater);
    const ring = wormRing.clone();
    ring.visible = true;
    const group = new THREE.Group();
    group.add(ghost, ...craters, ring);
    group.scale.setScalar(1e-4);
    group.position.set(0, -1, 0);
    group.traverse(part => { part.frustumCulled = false; });
    scene.add(group);
    wormWarm = { group, frames: 4 };
  }
  let wormPeekSeq = -1;
  /** how much of the worm had poured through its arch last frame, and how far through its slam */
  let wormArchQ = -1;
  let wormSlamSeq = -1;
  let wormSlamP = 1;
  let wormSwipeSeq = -1;
  /** stood up out of a hole or on its tail, its jaws splay right open like a palm's crown */
  const WORM_PALM = 1.9;
  /** A worm not ours (a boss, another player's): its body along its path, into the ground and out, up half way roaring, the dirt and the craters. */
  function liveWorm(target: LiveWorm, rig: WormRig, burrow: CityPose['worm'] | WormPose | undefined, rear: number, dt: number, now: number, here: Position, carAlt: number) {
    const base = target.altitude ?? carAlt;
    const peek = burrow?.peek ?? 0;
    const near = metersBetween(here, target.position) < 900;
    // Its strikes. Over the network a pose comes ten times a second, too seldom for either: each is
    // started by its count and played through here, never behind the pose.
    const sent = burrow?.slam;
    const slamWas = target.wormSlam?.p ?? 0;
    if (burrow?.slamSeq != null && burrow.slamSeq !== target.wormSlamSeq) {
      if (target.wormSlamSeq != null && near) shotHandler('wormRoar', target.position);
      target.wormSlamSeq = burrow.slamSeq;
      target.wormSlam = sent ? { ...sent } : null;
    } else if (target.wormSlam) {
      const p = Math.max(target.wormSlam.p + dt / WORM_SLAM_S, sent?.p ?? 0);
      target.wormSlam = p < 1 ? { p, bearing: target.wormSlam.bearing } : null;
    }
    const slam = target.wormSlam;
    const swipeSeq = burrow && 'swipeSeq' in burrow ? burrow.swipeSeq : undefined;
    if (swipeSeq != null && swipeSeq !== target.wormSwipeSeq) {
      const fresh = target.wormSwipeSeq != null;
      target.wormSwipeSeq = swipeSeq;
      target.wormSwipe = fresh ? { p: 0, side: swipeSide(swipeSeq) } : null;
      if (fresh && metersBetween(here, target.position) < 250) shotHandler('tail', target.position);
    } else if (target.wormSwipe) {
      const p = target.wormSwipe.p + dt / WORM_SWIPE_S;
      target.wormSwipe = p < 1 && !burrow?.under ? { p, side: target.wormSwipe.side } : null;
    }
    const swipe = target.wormSwipe;
    rig.update(dt, target.position, target.heading, base, { under: burrow?.under, seq: burrow?.seq, flipSeq: burrow && 'flipSeq' in burrow ? burrow.flipSeq : undefined, speed: target.speed ?? 0, peek, rear: slam ? 1 : rear,
      slam, swipe,
      open: peek > 0.15 || rear > 0.3 || slam ? WORM_PALM : now < (target.cityBreathUntil ?? 0) ? 1 : rig.body.headDepth > 0.02 && rig.body.headDepth < 0.98 ? 0.9 : 0 });
    for (const hole of rig.body.holes.splice(0)) {
      if (!near) continue;
      const o = eastNorth(here, hole.position);
      fx.stomp(here, { e: o.east, n: o.north, u: hole.altitude - carAlt }, (hole.out ? 10 : 7) * WORM_SCALE, now, map.surfaceAt(hole.position));
      addWormCrater(hole.position, hole.altitude, now);
      shotHandler('wormRoar', hole.position);
    }
    if (burrow && burrow.peekSeq !== target.wormPeekSeq) {
      const fresh = target.wormPeekSeq != null;
      target.wormPeekSeq = burrow.peekSeq;
      if (fresh && near) {
        const o = eastNorth(here, target.position);
        fx.stomp(here, { e: o.east, n: o.north, u: base - carAlt }, 9 * WORM_SCALE, now, map.surfaceAt(target.position));
        addWormCrater(target.position, base, now);
        shotHandler('wormRoar', target.position);
      }
    }
    if (slam && slamWas < WORM_SLAM_HIT && slam.p >= WORM_SLAM_HIT && near) {
      const jaws = rig.rings[0];
      if (jaws) {
        const o = eastNorth(here, target.position);
        fx.stomp(here, { e: o.east + jaws.e, n: o.north + jaws.n, u: base - carAlt }, 11 * WORM_SCALE, now, map.surfaceAt(target.position));
        stompHandler(1);
      }
    }
    if (swipe && near && swipe.p >= WORM_SWIPE_HIT[0] && swipe.p <= WORM_SWIPE_HIT[1] && now - (target.wormDustAt ?? 0) > 90) {
      target.wormDustAt = now;
      swipeDust(rig, target.position, base, now, here, carAlt);
    }
    // hunting under the ground: the earth heaves over its head as it comes
    if (burrow?.under && peek === 0 && near && now - (target.wormDustAt ?? 0) > 140 && Math.abs(target.speed ?? 0) > 1) {
      target.wormDustAt = now;
      const o = eastNorth(here, target.position);
      fx.stomp(here, { e: o.east, n: o.north, u: base - carAlt }, 2.6 * WORM_SCALE, now, map.surfaceAt(target.position));
    }
  }
  /** The dirt both ends of a worm throw up, snapping round into a C. */
  function swipeDust(rig: WormRig, position: Position, base: number, now: number, here: Position, carAlt: number) {
    for (const end of [rig.rings[0], rig.rings[rig.rings.length - 1]]) {
      const point = offsetPosition(position, end.e, end.n);
      const ground = map.groundAt(point, base);
      const o = eastNorth(here, point);
      if (ground != null) fx.stomp(here, { e: o.east, n: o.north, u: ground - carAlt }, 4 * WORM_SCALE, now, map.surfaceAt(point));
    }
  }
  /** A crater where a worm went in or came out (none in water), laid on the slope of the ground there. */
  function addWormCrater(position: Position, altitude: number, now: number, id?: number) {
    if (sharedCraters && id == null) return;
    const ground = map.groundAt(position, altitude) ?? altitude;
    const deck = map.isDeckAt(position, ground);
    if (!deck && map.wetAt(position)) return;
    const mesh = buildCrater(wormCraters.length + Math.floor(now), deck || map.surfaceAt(position) === 'paved');
    hazeObject(mesh);
    scene.add(mesh);
    const anchor: Position = [...position];
    if (deck) {
      const pit = fitCraterToDeck(mesh, (east, north) => {
        const p = offsetPosition(position, east, north);
        const h = map.groundAt(p, ground);
        const rise = deckRise(ground,h,east,north);
        return rise != null && h != null && map.isDeckAt(p,h) ? rise : null;
      });
      const vertices = pit.attributes.position;
      const rim: Position[] = [];
      for (let i = 1; i < vertices.count - 1; i++) rim.push([-vertices.getX(i), vertices.getZ(i)]);
      const rimRise = rim.map((_,i) => vertices.getY(i+1));
      wormCraters.push({ id, position: anchor, altitude: ground, yaw: 0, normal: { e: 0, n: 0, u: 1 }, mesh, pit, rim, rimRise });
    } else {
      const step = 3 * WORM_SCALE;
      const near = (east: number, north: number) => map.groundAt(offsetPosition(position, east, north), ground) ?? ground;
      const gE = (near(step, 0) - near(-step, 0)) / (2 * step), gN = (near(0, step) - near(0, -step)) / (2 * step);
      const tilt = Math.hypot(gE, gN, 1);
      wormCraters.push({ id, position: anchor, altitude: ground, yaw: id == null ? Math.random() * Math.PI * 2 : id,
        normal: { e: -gE / tilt, n: -gN / tilt, u: 1 / tilt }, mesh });
    }
    if (wormCraters.length > WORM_CRATERS) removeCrater();
    if (id == null) sceneLayer.onTrackHoles?.(wormCraters.map(({ position, altitude, rim, rimRise }) =>
      ({ position, altitude, radius: WORM_CRATER_RADIUS, rim, rimRise })));
  }
  function placeWormCraters(here: Position, heading: number, carAlt: number) {
    for (const crater of wormCraters) {
      const offset = scenePoint(here, crater.position, heading, crater.altitude - carAlt);
      crater.mesh.visible = Math.hypot(offset.x, offset.z) < 1500;
      crater.mesh.position.copy(offset);
      // flat on the ground under it, slope and all, turned its own way about the ground's normal
      const { e, n, u } = crater.normal;
      craterUp.set(n * Math.sin(heading) - e * Math.cos(heading), u, n * Math.cos(heading) + e * Math.sin(heading));
      craterTilt.setFromUnitVectors(CRATER_Y, craterUp);
      craterTurn.setFromAxisAngle(CRATER_Y, heading - crater.yaw);
      crater.mesh.quaternion.multiplyQuaternions(craterTilt, craterTurn);
    }
  }
  let lizardFireAt = -Infinity;
  let spiderGun = 0;
  let saucer: ReturnType<typeof buildUfo> | null = null;
  /** our vehicle drawn (the saucer's cloak flickers it out), and the cloak's interference over it */
  let playerShown = true, playerGlitch = 0;
  let playerLightning: (BallLightning & { lock?: string })[] = [];
  let lightningReload = 0;
  const roofFires = new Map<string, { position: Position; altitude: number; until: number; response?: FireIncident; building?: BuildingRef }>();
  let mechLoadout: Partial<MechLoadout> | undefined;
  const rockets = new Rockets(scene);
  const enemyRockets = new Rockets(scene, 'theirs');
  const cityRockets = new Rockets(scene);
  let clearEnemyRockets = false;
  /** the next arm to fire (they take turns), and the tubes of a salvo still to go */
  let mechArm = 0;
  const jetSalvos: { at: number; all: boolean; sight: AimPoint }[] = [];
  let jetWave = 0;
  let jetNextWaveAt = 0;
  let jetReload = 0;
  let jetTube = 0;
  let jetSingleStation = -1;
  /** the Batmobile's salvo still to leave (four jet rockets, two off each side) and when it may go again */
  let batSalvo: { sight: AimPoint; lightAt?: number } | null = null;
  let batReload = 0;
  let fighterThrust = 0;
  /** how far our jet's gear is out: it folds away once we are up and comes out again low over the ground */
  let fighterGearDown = 1;
  let salvo: { next: number; tubes: THREE.Object3D[]; single: boolean } | null = null;
  /** the tube the next single rocket leaves from (they take turns round both pods) */
  let nextTube = 0;
  /** the wait now running follows a single rocket (a salvo may still go), not a salvo */
  let afterSingle = false;
  let salvoReadyAt = 0;
  let lastJetFx = 0;
  const laserPulses = createLaserPulses(scene);
  const remoteLaserPulses = createLaserPulses(scene);
  const pendingWindowFires: { change: WorldFire; receivedAt: number }[] = [];
  let nextRemoteLaser = 0;
  let worldEffectHandler: VehicleSceneLayer['onWorldEffect'] = () => {};
  const laserScorches: LaserScorch[] = [];
  const mines: Mine[] = [];
  /** roofs that carry us (the game's building collisions): a mech walks on them too */
  let roofAt: (point: Position, ceiling?: number, radius?: number) => number | null = () => null;
  let footPose = 0;
  let climbWall: NonNullable<Parameters<VehicleSceneLayer['setRoofs']>[1]> =
    (from, to, at) => map.world.raycastBuildings(from, at, to, at, map.exaggeration);
  /**
   * What a mech's foot stands on: the ground, or a roof no higher than a step above the body
   * (the same rule the body keeps). Over a roof's edge the foot stays near the roof's level,
   * never reaching a storey down (the hips would drop after it).
   */
  /** A foot's support: terrain or a roof up to `step` above the body, never more than `down` below it. */
  const footing = (point: Position, hint: number, radius = 0, step = 0.6, down = 1.2) => {
    const terrain = waterBed(point, hint) ?? map.groundAt(point, hint);
    const roof = roofAt(point, hint + step, radius);
    const under = Math.max(terrain ?? -Infinity, roof ?? -Infinity);
    if (!Number.isFinite(under)) return null;
    return Math.max(under, hint - down);
  };
  // the dinosaur steps up onto roofs and back down to the street as far as it can reach
  const dinoFooting = (point: Position, hint: number, radius = 0) => footing(point, hint, radius, DINO_STEP_HEIGHT, DINO_STEP_HEIGHT);

  function mechSlideDust(rig: MechRig, here: Position, carAlt: number, dt: number, now: number, boost: number, jetUp = 0) {
    const trail = rig.slideDust(boost, jetUp);
    if (!trail) return;
    fx.altitude = carAlt;
    for (const foot of trail.feet) {
      const water = map.waterLevelAt(foot.position);
      if (water != null && foot.altitude <= water + 0.15) continue;
      const at = eastNorth(here, foot.position);
      fx.footSlideDust(here, { e: at.east, n: at.north, u: foot.altitude - carAlt + 0.11 },
        trail, dt, now, map.surfaceAt(foot.position));
    }
  }

  function pickupMaterial(color: string) {
    let material = pickupMaterials.get(color);
    if (!material) {
      material = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.28,
        metalness: 0.05,
        roughness: 0.32,
      });
      pickupMaterials.set(color, material);
    }
    return material;
  }

  /** all road coins in one instanced mesh; each coin pickup keeps a bare transform */
  const COIN_CAPACITY = 2048;
  const coinParts = makeCoinInstances(COIN_CAPACITY);
  for (const part of coinParts) scene.add(part);

  function setPickups(next: PickupVisual[]) {
    const active = new Set(next.map(pickup => pickup.id));
    for (const [id, pickup] of pickups) {
      if (active.has(id)) continue;
      scene.remove(pickup.mesh);
      pickups.delete(id);
    }
    for (const pickup of next) {
      if (pickups.has(pickup.id)) continue;
      // coins and cash bundles share the hover / bounce; balls are the old score orbs
      const coin = pickup.kind === 'coin' || pickup.kind === 'cash' || pickup.kind === 'box';
      // a coin is drawn by the shared instances: here only its transform (not in the scene)
      const instanced = pickup.kind === 'coin';
      const mesh = instanced ? new THREE.Object3D()
        : pickup.kind === 'cash' ? makeCash() : pickup.kind === 'box' ? makeBox() : new THREE.Mesh(pickupGeometry, pickupMaterial(pickup.color));
      if (!instanced) {
        mesh.frustumCulled = false;
        mesh.renderOrder = 8;
        scene.add(mesh);
      }
      pickups.set(pickup.id, {
        position: [...pickup.position],
        mesh,
        phase: Math.random() * Math.PI * 2,
        coin,
        instanced,
        ground: null,
        drop: pickup.drop ? { from: [...pickup.drop.from] as Position, at: pickup.drop.at, up: pickup.drop.up } : undefined,
      });
    }
  }

  const pickupHover = (now: number, phase: number) => 0.78 + Math.sin(now * 0.0018 + phase) * 0.08;

  function setMissionBeacons(beacons: MissionBeaconSpec[]) {
    const active = new Set(beacons.map(beacon => beacon.id));
    for (const [id, entry] of missionBeacons) {
      if (active.has(id)) continue;
      scene.remove(entry.visual.group);
      missionBeacons.delete(id);
    }
    for (const beacon of beacons) {
      let entry = missionBeacons.get(beacon.id);
      if (!entry) {
        const colors = colorsForBeacon(beacon);
        const visual = makeBeacon(colors.pole, colors.glow, colors.orb);
        scene.add(visual.group);
        entry = { kind: beacon.kind, position: [...beacon.position], visual };
        missionBeacons.set(beacon.id, entry);
      }
      entry.kind = beacon.kind;
      entry.position = [...beacon.position];
      entry.altitude = beacon.altitude;
      entry.visual.group.scale.setScalar(beacon.altitude == null ? 1 : 3.5);
      entry.visual.group.visible = true;
    }
    map?.triggerRepaint();
  }

  // kicker ramp: unit wedge (scaled to charged length / 30% grade)
  const rampSize = { length: 3.2, width: 3.2, height: 1.0 };
  const rampMesh = (() => {
    const side = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(rampSize.length, 0), new THREE.Vector2(rampSize.length, rampSize.height)]);
    const geometry = new THREE.ExtrudeGeometry(side, { depth: rampSize.width, bevelEnabled: false })
      .rotateY(-Math.PI / 2)
      .translate(rampSize.width / 2, 0, 0);
    const mesh = new THREE.Mesh(geometry, [
      new THREE.MeshStandardMaterial({ color: '#d98a2b', roughness: 0.75 }), // sides
      new THREE.MeshStandardMaterial({ color: '#f2b544', roughness: 0.6 }), // deck
    ]);
    mesh.rotation.order = 'YXZ';
    mesh.visible = false;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  })();
  let ramp: { position: Position; heading: number; ground: number; tilt: number; length: number; height: number; width: number } | null = null;
  let rampShown = 0;
  let rampTarget = 0;
  function setRamp(next: typeof ramp) {
    if (next) {
      const first = !ramp;
      ramp = { ...next, position: [...next.position] as Position };
      if (first) rampShown = 0;
    }
    rampTarget = next ? 1 : 0;
    map?.triggerRepaint();
  }

  function setRaceFinish(goal: Position | null) {
    raceFinishGoal = goal ? [...goal] as Position : null;
    raceFinish.visible = Boolean(raceFinishGoal);
    map?.triggerRepaint();
  }


  function captureCharMats(root: THREE.Group, includeLights = false) {
    const mats: CharMat[] = [];
    const seen = new Set<THREE.Material>();
    root.traverse(child => {
      if (!(child instanceof THREE.Mesh) || child.userData.beacon) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshPhongMaterial || includeLights && (material instanceof THREE.MeshBasicMaterial || material instanceof THREE.MeshStandardMaterial))
          || seen.has(material)) continue;
        seen.add(material);
        mats.push({ material, r: material.color.r, g: material.color.g, b: material.color.b });
      }
    });
    return mats;
  }

  function applyChar(target: TargetState, amount: number, fire = 0) {
    const black = 0.08 + amount * 0.04;
    for (const entry of target.charMats) {
      entry.material.color.setRGB(
        entry.r * (1 - amount) + black * amount,
        entry.g * (1 - amount) + black * amount,
        entry.b * (1 - amount) + (black * 0.95) * amount,
      );
      if ('emissive' in entry.material) {
        entry.material.emissive.set(fire > 0.05 ? '#ff4a12' : '#000000');
        entry.material.emissiveIntensity = fire > 0.05 ? fire * 0.22 : 1;
      }
    }
  }

  /**
   * A target's ground relative to our car (m). Each keeps its last height as the hint
   * (the same rule as the car and the trains): on a bridge it stays on the deck,
   * under it on the road below. A wreck stays where it fell.
   */
  function targetLift(target: TargetState) {
    if (carried?.id === target.id) return carried.up;
    if (target.ufo) return target.ufo.altitude - height();
    if (target.fighter) return target.fighter.altitude - height();
    if (target.altitude == null) {
      // first look: our own height as the hint (targets appear near us)
      const ground = map.groundAt(target.position, target.roadAltitude ?? null);
      if (ground != null) target.altitude = ground;
    }
    return target.altitude == null ? 0 : target.altitude - height();
  }

  function stands(at: Stand, { position, altitude }: TargetState) {
    return at.lng === position[0] && at.lat === position[1] && at.altitude === altitude && at.ground === map.groundRevision;
  }

  function standAt(at: Stand, { position, altitude }: TargetState) {
    at.lng = position[0];
    at.lat = position[1];
    at.altitude = altitude;
    at.ground = map.groundRevision;
  }

  const wheelAt: Position = [0, 0];

  /** Traffic keeps its centre altitude for physics and bridge selection.
   * Fit the visible car to that same level of the road. */
  function trafficPose(target: TargetState) {
    const { altitude, position, heading } = target;
    if (!target.loaded || altitude == null || target.fallVelocity || !map.exaggeration || !isWheeledCar(target.car.id)) return null;
    if (!target.axles && showsNear(target.root)) {
      target.axles = carAxles(target.car.length, wheelSpots(target.root));
    }
    const lie = target.lie ??= { lng: NaN, lat: NaN, altitude: null, ground: NaN, heading: NaN, axles: undefined, pose: null };
    if (stands(lie, target) && lie.heading === heading && lie.axles === target.axles) return lie.pose;
    standAt(lie, target);
    lie.heading = heading;
    lie.axles = target.axles;
    const axles = target.axles ?? carAxles(target.car.length);
    const { front, rear, track } = axles;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    return lie.pose = roadCarPose(altitude, axles, roadUnder(position, altitude, sin, cos, front, -track), roadUnder(position, altitude, sin, cos, front, track),
      roadUnder(position, altitude, sin, cos, -rear, -track), roadUnder(position, altitude, sin, cos, -rear, track));
  }

  /** The road at a wheel `along` and `side` metres from the middle of a car. */
  function roadUnder(middle: Position, altitude: number, sin: number, cos: number, along: number, side: number) {
    return map.groundAt(offsetPosition(middle, along * sin + side * cos, along * cos - side * sin, wheelAt), altitude);
  }

  function burstExplosion(target: TargetState, here: Position, now: number, size: number) {
    const o = eastNorth(here, target.position);
    const jitter = () => (Math.random() - 0.5) * 1.6;
    fx.altitude = height();
    fx.explosion(here, { e: o.east + jitter(), n: o.north + jitter(), u: targetLift(target) + 0.6 + Math.random() * 0.8 }, 0.75 * size, now, size > 1);
  }

  /**
   * A walking robot is a hundred and sixty parts, each a draw call, however far it is. Past
   * FAR_COPY_AT (m) it shows this instead: its parts as they stand at that moment, merged into
   * one mesh a material (the same materials: a hit's flash and the haze reach it). The copy
   * turns and leans with the body; its legs no longer step, which cannot be seen from there.
   * null: a model that cannot be merged (instanced or many-material parts) stays as it is.
   */
  const FAR_COPY_AT = 600;
  const farCopies = new WeakMap<TargetState, THREE.Group | null>();
  const farCopyInverse = new THREE.Matrix4(), farCopyPlace = new THREE.Matrix4();
  /** what of it is made in one frame (ms): merged at one go, a walker held the frame for 40-70 */
  const FAR_COPY_SLICE = 2;
  const farCopyJobs = new WeakMap<TargetState, Generator<void, THREE.Group | null>>();
  /** The copy, once it is made (a slice a call); null till then, and for what cannot be merged. */
  function farCopyOf(target: TargetState, live: THREE.Object3D): THREE.Group | null {
    const known = farCopies.get(target);
    if (known !== undefined) return known;
    let job = farCopyJobs.get(target);
    if (!job) farCopyJobs.set(target, job = farCopySteps(live));
    const until = performance.now() + FAR_COPY_SLICE;
    do {
      const step = job.next();
      if (!step.done) continue;
      farCopyJobs.delete(target);
      farCopies.set(target, step.value);
      return step.value;
    } while (performance.now() < until);
    return null;
  }
  function* farCopySteps(live: THREE.Object3D): Generator<void, THREE.Group | null> {
    live.updateWorldMatrix(true, true);
    farCopyInverse.copy(live.matrixWorld).invert();
    const groups = new Map<string, { material: THREE.Material; shadow: boolean; parts: { source: THREE.BufferGeometry; at: THREE.Matrix4 }[] }>();
    let mergeable = true;
    // the whole pose at once: its parts are moving on while the copy is made
    const walk = (part: THREE.Object3D) => {
      if (!part.visible || !mergeable) return;
      const mesh = part as THREE.Mesh;
      if (mesh.isMesh) {
        if ((mesh as unknown as THREE.InstancedMesh).isInstancedMesh || (mesh as unknown as THREE.SkinnedMesh).isSkinnedMesh || Array.isArray(mesh.material)) { mergeable = false; return; }
        // glow cards, beams and flames: not from that far
        if (!mesh.userData.halo && !mesh.material.transparent) {
          const names = Object.keys(mesh.geometry.attributes).sort();
          const key = mesh.material.uuid + '|' + names.map((name) => name + mesh.geometry.attributes[name].itemSize).join(',');
          let group = groups.get(key);
          if (!group) groups.set(key, group = { material: mesh.material, shadow: false, parts: [] });
          group.parts.push({ source: mesh.geometry, at: farCopyPlace.multiplyMatrices(farCopyInverse, mesh.matrixWorld).clone() });
          group.shadow ||= mesh.castShadow;
        }
      }
      for (const child of part.children) walk(child);
    };
    walk(live);
    if (!mergeable || !groups.size) return null;
    yield;
    const copy = new THREE.Group();
    for (const { material, shadow, parts } of groups.values()) {
      const placed: THREE.BufferGeometry[] = [];
      for (const { source, at } of parts) {
        const geometry = source.index ? source.toNonIndexed() : source.clone();
        geometry.morphAttributes = {};
        // moved along with the vertices, the bounds of every part took half of all the time
        geometry.boundingBox = geometry.boundingSphere = null;
        geometry.applyMatrix4(at);
        placed.push(geometry);
        yield;
      }
      const merged = mergeGeometries(placed, false);
      for (const geometry of placed) geometry.dispose();
      if (!merged) { disposeObject(copy); return null; }
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = shadow;
      copy.add(mesh);
      yield;
    }
    copy.visible = false;
    live.parent?.add(copy);
    return copy;
  }

  /** how big a burning thing is against an ordinary car (its largest side over 4.5 m): the smoke is that much bigger and wider */
  const burnScales = new WeakMap<TargetState, number>();
  const burnBox = new THREE.Box3(), burnSize = new THREE.Vector3();
  function burnScale(target: TargetState) {
    let scale = burnScales.get(target);
    if (scale === undefined) {
      if (target.car.id === DRAGON_ID) {
        burnBox.makeEmpty();
        target.root.traverse(part => {
          if (part instanceof THREE.Mesh && !part.userData.beacon) burnBox.expandByObject(part);
        });
      } else burnBox.setFromObject(target.root);
      burnBox.getSize(burnSize);
      const side = Math.max(burnSize.x, burnSize.y, burnSize.z);
      scale = Number.isFinite(side) && side > 0 ? Math.max(1, side / 4.5) : 1;
      // not before its model is in: an empty holder measures nothing
      if (target.loaded) burnScales.set(target, scale);
    }
    return scale;
  }
  /** when each burning wreck last put out a puff of smoke */
  const fireAt = new WeakMap<TargetState, number>();
  /** the flames on each burning wreck */
  const fires = new Map<TargetState, WreckFire>();
  const vehicleFires = new Map<TargetState, { until: number; nextDamage?: number }>();
  const crushedTargets = new Set<TargetState>();
  let lastFlameIgnition = -Infinity;
  let lastFlameScorchAt = -Infinity;
  let lastTreeScorchAt = -Infinity;
  type FlameContact = ShotPoint & { arrival: number; owner?: BuildingRef };
  const flameScorches: (FlameContact & { normal: [number, number, number]; size: number })[] = [];
  const flameContacts: (FlameContact & { from?: Position })[] = [];
  function surfaceGone(hit: FlameContact) {
    return hit.owner && (map.world.destruction?.remaining(hit.owner) ?? 0) <= 0;
  }
  function putOut(target: TargetState) {
    for (const part of target.looseParts ?? []) part.putOut();
    if (target.wreckMotion) target.wreckMotion.burst = false;
    fires.get(target)?.dispose();
    fires.delete(target);
    vehicleFires.delete(target);
  }
  const heatPoints = new WeakMap<TargetState, { mount: THREE.Object3D; local: THREE.Vector3 }>();
  /** Centre of the chest panels in their own joint. On beasts this pivot can sit well below the road. */
  function wreckHeat(target: TargetState, out: THREE.Vector3) {
    let point = heatPoints.get(target);
    if (!point) {
      const model = target.rig?.model;
      const mount = (model?.tracks ? model.pelvis : model?.copter?.tilt ?? model?.cabin)
        ?? target.spiderRig?.model.hull ?? target.wormRig?.model.rings[0].group;
      if (!mount) return out.copy(target.root.position);
      const box = new THREE.Box3(), panel = new THREE.Box3();
      for (const child of mount.children) {
        if (!(child instanceof THREE.Mesh) || !child.visible || child.userData.beacon || child.userData.noContact) continue;
        child.updateMatrix();
        if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
        box.union(panel.copy(child.geometry.boundingBox).applyMatrix4(child.matrix));
      }
      point = { mount, local: box.getCenter(new THREE.Vector3()) };
      heatPoints.set(target, point);
    }
    return scene.worldToLocal(point.mount.localToWorld(out.copy(point.local)));
  }

  function wreckFire(target: TargetState, here: Position, heading: number, now: number, strength: number) {
    const mount = rigOf(target);
    const scale = mount ? THREE.MathUtils.clamp(target.car.length / 14, 1, 10) : 1;
    let fire = fires.get(target);
    if (!fire) {
      fire = new WreckFire(mount ? 3.8 : target.car.length);
      fires.set(target, fire);
      scene.add(fire.group);
    }
    const p = fire.group.position;
    if (mount) {
      wreckHeat(target, p);
      p.y += scale * 0.3;
    } else {
      p.copy(target.root.position);
      p.y -= target.wreckRestY * 0.6;
    }
    fire.group.rotation.y = heading - target.heading;
    fire.group.scale.setScalar(scale * (0.45 + 0.55 * strength));
    fire.strength = strength;
    if (now - (fireAt.get(target) ?? 0) > 45) {
      fireAt.set(target, now);
      fx.altitude = height();
      fx.burning(here, { e: p.z * Math.sin(heading) - p.x * Math.cos(heading),
        n: p.z * Math.cos(heading) + p.x * Math.sin(heading), u: p.y }, strength, now, mount ? scale : burnScale(target));
    }
  }

  const wreckYawScratch = new THREE.Quaternion();
  const wreckEulerScratch = new THREE.Euler(0, 0, 0, 'XYZ');

  function collapseMech(target: TargetState, rig: MechRig, offset: THREE.Vector3, heading: number, t: number) {
    if (rig.model.dino) {
      // On a flank the lower knee has to give before the weight rolls onto it.
      const clearance = wreckClearance(target, rig);
      const fold = THREE.MathUtils.smoothstep(t, 0, 1);
      const pitch = target.fallPitch ?? 0, roll = target.fallRoll ?? 0;
      rig.collapse(fold, -Math.sign(roll) || 1, pitch > 0);
      target.root.position.copy(offset);
      target.root.rotation.set(pitch * fold, heading - target.heading, roll * fold * fold, 'YXZ');
      restOnSurface(target, offset, rig.wreckFloor(), clearance * (1 - fold));
      return;
    }
    const clearance = wreckClearance(target, rig);
    const copter = rig.model.copter, start = target.rotorStart;
    target.root.position.copy(offset);
    target.root.rotation.set(0, heading - target.heading, 0, 'YXZ');
    if (copter && start) {
      const fall = THREE.MathUtils.smoothstep(t, 0, 0.8);
      const contact = THREE.MathUtils.smoothstep(t, 0.72, 1);
      const spin = start.spin + HUNTER_ROTOR_RATE * 0.52 * (2 * t - t * t);
      const pose = {
        pitch: THREE.MathUtils.lerp(start.pitch, 0.26 - 0.21 * contact, fall),
        roll: THREE.MathUtils.lerp(start.roll, (target.fallRoll ?? 0) * (1 - 0.76 * contact), fall),
        spin, legs: start.legs * (1 - contact),
      };
      copter.pose(pose);
      if (t === 1) copter.pose(pose); // stop rotor blur even if the last frame was skipped
    } else {
      const axis = target.fallAxis!;
      const fold = THREE.MathUtils.smoothstep(t, 0, 0.56);
      const side = -Math.sign(axis.z) || 1;
      if (fold === 1 && target.fallPitch == null) {
        rig.collapse(1, side, axis.x > 0, axis.x);
        target.fallPitch = rig.restTip(axis);
      }
      rig.collapse(fold, side, axis.x > 0, axis.x, THREE.MathUtils.smoothstep(t, 0.24, 0.94));
      const tip = t < 0.56 ? 0.4 * (t / 0.56) ** 2
        : THREE.MathUtils.lerp(0.4, target.fallPitch!, 1 - ((1 - t) / 0.44) ** 1.45);
      target.root.rotateOnAxis(axis, tip);
    }
    restOnSurface(target, offset, rig.wreckFloor(true), clearance * (1 - t));
  }

  function wreckClearance(target: TargetState, rig: MechRig | SpiderRig) {
    if (target.wreckClearance == null) {
      const floor = rig instanceof MechRig ? rig.wreckFloor(true) : rig.wreckFloor();
      target.wreckClearance = Number.isFinite(floor) ? floor - target.root.position.y : 0;
    }
    return target.wreckClearance;
  }

  function restOnSurface(target: TargetState, offset: THREE.Vector3, floor: number, clearance: number, minimumLift = -Infinity) {
    target.wreckRestY = Math.max(Number.isFinite(floor) ? offset.y + clearance - floor : 0, minimumLift);
    target.root.position.y += target.wreckRestY;
  }

  function collapseWallWalker(target: TargetState, rig: SpiderRig, offset: THREE.Vector3, heading: number, t: number) {
    const clearance = wreckClearance(target, rig);
    const slump = THREE.MathUtils.smoothstep(t, 0, 1);
    rig.collapseBelly(slump, { pitch: target.fallPitch ?? 0, roll: target.fallRoll ?? 0 });
    target.root.position.copy(offset);
    target.root.rotation.set(0, heading - target.heading, 0, 'YXZ');
    restOnSurface(target, offset, rig.wreckFloor(), clearance * (1 - slump));
  }

  function bakeWreckPose(target: TargetState, playerHeading: number) {
    wreckEulerScratch.set(target.spinX, playerHeading - target.heading + target.spinY, target.spinZ, 'XYZ');
    target.wreckQuat = new THREE.Quaternion().setFromEuler(wreckEulerScratch);
    target.wreckBakeHeading = playerHeading;
    // Model origin sits near the wheels; a tipped/rolled car needs a higher rest height.
    const tip = Math.max(Math.abs(Math.sin(target.spinX)), Math.abs(Math.sin(target.spinZ)));
    const roof = Math.max(0, -Math.cos(target.spinX), -Math.cos(target.spinZ));
    target.wreckRestY = 0.45 + tip * 0.85 + roof * 0.55;
  }

  function applyWreckPose(target: TargetState, playerHeading: number) {
    if (target.crushed) {
      target.root.rotation.set(0, playerHeading - target.heading, 0);
      return;
    }
    if (!target.wreckQuat) return;
    wreckYawScratch.setFromAxisAngle(new THREE.Vector3(0, 1, 0), playerHeading - target.wreckBakeHeading);
    target.root.quaternion.copy(target.wreckQuat).premultiply(wreckYawScratch);
  }

  function crushCar(target: TargetState, altitude: number, now: number) {
    putOut(target);
    tintTarget(target, false);
    target.altitude = altitude;
    target.hp = 0;
    target.destroyed = target.crushed = true;
    target.deathPhase = 'burn';
    target.explodedAt = now;
    target.wreckRestY = 0.03;
    target.charMats = captureCharMats(target.root);
    target.root.traverse(child => { if (child.userData.beacon) child.visible = false; });
    crushedTargets.add(target);
    targetDestroyedHandler(target.id, target.position, false);
  }

  let planted: DinoFootContact[] = [];
  function dinoRunOver(feet: DinoFootContact[], now: number, player = false) {
    if (player && map.world.destruction) {
      for (const foot of feet) {
        if (planted.some(p => metersBetween(p.position, foot.position) < 0.3 && Math.abs(foot.altitude - p.altitude) < 0.5)) continue;
        const radius = (foot.width ?? foot.length) * 0.45;
        const reach = Math.max(0, foot.length / 2 - radius);
        for (const offset of reach > 0 ? [-reach, 0, reach] : [0]) {
          const at = offsetPosition(foot.position, Math.sin(foot.heading) * offset, Math.cos(foot.heading) * offset);
          map.world.destruction.hit({ at, altitude: foot.altitude, radius, power: 1, arrival: now,
            contact: { kind: 'foot', bottom: foot.altitude - 0.6, top: foot.altitude + 0.6 } });
        }
      }
      planted = feet;
    }
    if (!feet.length) return;
    for (const target of targets.values()) {
      if (target.destroyed || target.battle?.team === 'blue' || !isWheeledCar(target.car.id) || target.fighter || target.ufo
        || carried?.id === target.id || (!player && target.sharedHp != null)) continue;
      const car = { position: target.position, heading: target.heading, speed: 0, length: target.car.length };
      for (const foot of feet) {
        if (metersBetween(foot.position, target.position) > (foot.length + car.length) * 0.65) continue;
        const base = target.altitude ?? map.groundAt(target.position, null);
        if (base == null || foot.altitude - base > 1.9 || base - foot.altitude > 0.65) continue;
        if (!resolveVehicleCollision(foot, car)) continue;
        if (target.sharedHp != null) targetHitHandler(target.id, target.hp);
        else crushCar(target, base, now);
        break;
      }
    }
  }

  function updateHostility(target: TargetState, hostile: boolean | undefined) {
    if (target.hostile === hostile) return;
    target.hostile = hostile;
    if (isPatrolCar(target.car.id) && !hasEmergencySiren(target.id)) {
      applyBeaconPower(target.root, !!hostile && !target.destroyed);
    }
  }

  const shatters = (car: Car) => isWheeledCar(car.id) && Math.random() < 2 / 3;

  /** Unit direction to keel over: last movement first, then a smaller push away from the shot. */
  function keelOf(target: TargetState, here: Position, strafe: number) {
    const walker = target.car.id === MECH_ID || target.car.id === DINO_ID || target.car.id === DRAGON_ID || isWallWalker(target.car.id);
    let e = 0, n = 0;
    const moving = target.rig?.velocity();
    if (moving && Math.hypot(moving.e, moving.n) > 0.45) {
      e = moving.e;
      n = moving.n;
    } else {
      const speed = target.speed ?? 0;
      e = Math.sin(target.heading) * speed + Math.cos(target.heading) * strafe;
      n = Math.cos(target.heading) * speed - Math.sin(target.heading) * strafe;
    }
    const away = eastNorth(here, target.position);
    const course = deathCourse(e, n, away.east, away.north, walker);
    if (course.e === 0 && course.n === 0) {
      const angle = Math.random() * Math.PI * 2;
      course.e = Math.sin(angle);
      course.n = Math.cos(angle);
    }
    const forward = course.e * Math.sin(target.heading) + course.n * Math.cos(target.heading);
    const side = course.e * Math.cos(target.heading) - course.n * Math.sin(target.heading);
    const mag = Math.hypot(forward, side) || 1;
    // Friction absorbs most of the kick. Travel already underway carries the body farther.
    const east = e * 0.72 + course.e * 0.28, north = n * 0.72 + course.n * 0.28;
    const slide = Math.min(0.23, Math.max(0.8, target.car.length * 0.29) / (Math.hypot(east, north) || 1));
    return { forward: forward / mag, side: side / mag, east: east * slide, north: north * slide };
  }

  function releaseSurface(target: TargetState) {
    target.surface?.release();
    target.surface = undefined;
    target.stitched?.release();
    target.stitched = undefined;
  }

  /** the node a fighting machine's parts are posed from; null: not one, or not standing yet */
  function rigFrame(target: TargetState): THREE.Object3D | null {
    if (target.fighter) return (target.root.children[0]?.userData.airframe as THREE.Object3D | undefined) ?? null;
    return target.spiderRig?.model.root ?? target.rig?.model.root ?? null;
  }

  let stitchedAt = 0;
  // Creating a distant copy also walks and merges the entire model. Share
  // one slot with rig preparation; keep drawing the live model meanwhile.
  let canPrepareRig = false;
  /** Draw a bot's parts together, one call a finish. One model at a time: putting one together takes a few ms. */
  function stitchParts(target: TargetState, now: number) {
    const frame = rigFrame(target);
    const look = !map.flightTurning && now >= (target.stitchAt ?? 0);
    if (look && target.stitched) target.stitchAt = now + 2500;
    if (target.stitched && (target.stitched.stale || look && target.stitched.behind)) {
      target.stitched.release();
      target.stitched = undefined;
      target.stitchAt = 0;
    }
    // Prepare rigs behind the fighter too, before they enter the camera on the return pass.
    if (canPrepareRig && !target.stitched && frame?.visible && fused && target.loaded && !target.destroyed && !target.fadeMats
      && (target.root.visible || target.root.userData.farCulled) && now >= (target.stitchAt ?? 0) && now - stitchedAt > 100) {
      canPrepareRig = false;
      stitchedAt = now;
      target.stitchAt = now + 2500;
      const stitched = RigSurface.create(frame);
      if (stitched) {
        target.stitched = stitched;
        scene.add(stitched);
        // the parts go on being drawn one by one until its shaders are linked: no wait in a frame
        void map.prepareObject(stitched).then(() => { if (target.stitched === stitched) stitched.activate(); });
      }
    }
    target.stitched?.follow(target.root.visible && !!frame?.visible);
  }

  function destroyTarget(target: TargetState, now: number, here: Position, heading: number, reward = true, source: Position = here, notify = true, strafe = 0, split = shatters(target.car)) {
    if (target.car.id !== FIGHTER_ID && pendingRigs.delete(target)) installRig(target);
    putOut(target);
    releaseSurface(target);
    target.destroyed = true;
    if (hasEmergencySiren(target.id) || isPatrolCar(target.car.id)) applyBeaconPower(target.root, false);
    if (target.fighter) {
      target.explodedAt = now;
      const keel = keelOf(target, source, strafe);
      target.fallRoll = 0.58 * (Math.sign(target.fighter.roll || keel.side) || 1);
      const d = eastNorth(here, target.position);
      fx.altitude = height();
      fx.explosion(here, { e: d.east, n: d.north, u: targetLift(target) + 1.4 }, 4.5, now, true, false);
      shotHandler('rocket', target.position);
      return;
    }
    if (target.ufo) {
      target.explodedAt = now;
      target.blastsLeft = UFO_BLASTS.length;
      return;
    }
    // a wreck's police lights go out
    target.spiderRig?.model.setHeadlights?.(0);
    target.rig?.model.dino?.setHeadlights(0);
    target.root.traverse((child) => { if (child.userData.beacon) child.visible = false; });
    const dragon = target.car.id === DRAGON_ID && !!target.spiderRig;
    if (notify && !dragon) targetDestroyedHandler(target.id, [...target.position] as Position, reward);
    const keel = keelOf(target, source, strafe);
    if (split) {
      target.deathPhase = 'shattered';
      target.explodedAt = now;
      target.root.visible = target.shadow.visible = false;
      burstExplosion(target, here, now, 1.35);
      carDebris.burstCar(target.position, height() + targetLift(target), target.heading, target.car.color, keel);
      return;
    }
    target.deathPhase = 'tumble';
    target.root.visible = true;
    target.explodedAt = now;
    const dino = target.car.id === DINO_ID;
    const model = target.rig?.model;
    const articulated = !!rigOf(target);
    const burst = !dragon && (!!(model?.tracks || model?.copter) || Math.random() < (model && !dino ? 0.65 : 0.36));
    target.wreckMotion = { origin: [...target.position], burst,
      east: target.wormRig ? 0 : keel.east, north: target.wormRig ? 0 : keel.north };
    if (articulated) {
      target.spinX = target.spinY = target.spinZ = 0;
      const base = scenePoint(here, target.position, heading, targetLift(target));
      const yaw = heading - target.heading;
      target.root.position.copy(base);
      target.root.rotation.set(0, yaw, 0, 'YXZ');
      if (!target.wormRig && target.altitude != null) {
        let landing = target.position;
        const flight = target.city?.flying;
        if (dragon && flight?.east != null && flight.north != null) {
          // Keep the flight's actual course as the wings brake the horizontal motion.
          const ground = map.groundAt(target.position, target.altitude) ?? target.altitude;
          const coast = dragonFallSeconds(target.altitude - ground) / 2;
          target.wreckMotion.east = flight.east * coast;
          target.wreckMotion.north = flight.north * coast;
          landing = offsetPosition(target.position, target.wreckMotion.east, target.wreckMotion.north);
        }
        const roof = roofAt(landing, target.altitude + 0.9, dino ? 6 * DINO_GROWTH : undefined)
          ?? (dino ? map?.world?.roofAt(target.position[0], target.position[1], map.exaggeration) : null);
        let floor = map.groundAt(landing, target.altitude);
        if (roof != null && roof <= target.altitude + 0.9) floor = Math.max(floor ?? -Infinity, roof);
        if (floor != null && floor !== target.altitude) target.wreckFall = { from: target.altitude, to: floor };
      }
      if (model) {
        for (const beam of model.beams) beam.visible = false;
        for (const jet of model.jets) jet.flame.visible = jet.core.visible = false;
        if (dino) {
          // A backward shove topples it onto the weighted leg. The long tail braces the back.
          const forward = keel.forward > Math.abs(keel.side);
          const side = Math.abs(keel.side) > 0.05 ? keel.side : model.pelvis.rotation.z;
          target.fallPitch = forward ? DINO_PRONE_PITCH : 0;
          target.fallRoll = forward ? 0 : (Math.sign(side) || (Math.random() < 0.5 ? -1 : 1)) * Math.PI / 2;
        } else if (model.copter) {
          const tilt = model.copter.tilt.rotation;
          target.rotorStart = { pitch: tilt.x, roll: tilt.z, spin: model.copter.lastSpin ?? 0, legs: model.copter.legs };
          target.fallRoll = keel.side * 0.34;
        } else if (!model.tracks) {
          target.fallAxis = new THREE.Vector3(keel.forward, 0, keel.side);
        }
        if (!dino && burst && (model.tracks || model.copter || Math.random() < 0.64)) {
          const floor = target.wreckFall ? target.wreckFall.to - target.wreckFall.from : 0;
          target.looseParts = releaseParts(target.root, model, base, yaw, keel.side, keel.forward, floor);
        }
      } else if (target.wormRig) {
        target.fallRoll = Math.atan2(keel.side, keel.forward) * 0.38;
      } else if (dragon && target.spiderRig) {
        const fall = target.wreckFall;
        const height = fall ? Math.max(0, fall.from - fall.to) : 0;
        target.dragonDeath = new DragonDeath(target.spiderRig.model as DragonModel, height, Math.sign(keel.side) || 1);
        if (notify) targetDestroyedHandler(target.id, [...target.position], reward, target.dragonDeath.roarSeconds);
        for (const ball of target.chargeBalls ?? []) ball.visible = false;
        dropPortal(target);
        tintTarget(target, false);
        return;
      } else if (target.spiderRig) {
        const lean = target.car.id === LIZARD_ID ? 0.12 : 0.36;
        target.fallPitch = keel.forward * lean;
        target.fallRoll = keel.side * lean;
      }
    } else {
      // A low car usually rocks on its suspension. Only a broadside blast can put it on a door.
      target.spinZ = burst && Math.abs(keel.side) > 0.7 && Math.random() < 0.42 ? Math.sign(keel.side) * Math.PI / 2 : 0;
      target.spinX = keel.forward * 0.12;
      target.spinY = keel.side * 0.15;
      target.velUp = burst ? 0.4 : 0.08;
    }
    target.wreckQuat = null;
    target.wreckBakeHeading = heading;
    target.wreckRestY = 0;
    tintTarget(target, false);
    target.charMats = captureCharMats(target.root, articulated);
    target.blastsLeft = 0;
    if (burst) {
      const at = articulated ? wreckHeat(target, new THREE.Vector3()) : scenePoint(here, target.position, heading, targetLift(target) + 1);
      const size = THREE.MathUtils.clamp(target.car.length * 0.085, 1.25, 12);
      fx.altitude = height();
      fx.explosion(here, { e: at.z * Math.sin(heading) - at.x * Math.cos(heading),
        n: at.z * Math.cos(heading) + at.x * Math.sin(heading), u: at.y }, size, now, true, false);
    }
  }

  // ---- other players ------------------------------------------------------
  const remotes = new Map<string, { spec: RemoteCar; root: THREE.Group; body: THREE.Group; headlights?: THREE.Group; shadow: THREE.Mesh; path: string; flashUntil: number; flashing: boolean; rig?: MechRig; spiderRig?: SpiderRig;
    tyres?: ReturnType<typeof wheelSpots>;
    wormRig?: WormRig; worm?: LiveWorm; shield?: { bubble: ShieldBubble; up: boolean; center: THREE.Vector3; radius: number; flashSeen: number } }>();
  /** Another player's shield, as their pose says: the bubble on their vehicle, white where our shots strike it. */
  function updateRemoteShield(remote: { spec: RemoteCar; root: THREE.Group; body: THREE.Group; flashUntil: number; shield?: { bubble: ShieldBubble; up: boolean; center: THREE.Vector3; radius: number; flashSeen: number } },
    now: number, dt: number) {
    const up = remote.spec.walker?.shield === true && remote.spec.hp !== 0;
    if (!up && !remote.shield) return false;
    if (!remote.shield) {
      const bubble = new ShieldBubble();
      remote.root.add(bubble.mesh);
      remote.shield = { bubble, up: false, center: new THREE.Vector3(), radius: 0, flashSeen: remote.flashUntil };
    }
    const shield = remote.shield;
    if (up && !shield.up) shield.radius = fitShield(remote.body, remote.root, shield.center);
    shield.up = up;
    if (up && remote.flashUntil !== shield.flashSeen) shield.bubble.hit(now);
    shield.flashSeen = remote.flashUntil;
    shield.bubble.update(now, dt, up && remote.root.visible, shield.center, shield.radius);
    return up;
  }
  /** Visitors from the future: the shield inflates empty, they appear inside, it melts. */
  function updateSpawnShield(target: TargetState, offset: THREE.Vector3, now: number) {
    const arrival = target.city?.arrival;
    const incoming = arrival != null && !target.city?.portal && !target.destroyed;
    if (!incoming) {
      if (target.spawnShield) {
        scene.remove(target.spawnShield.mesh);
        target.spawnShield.dispose();
        target.spawnShield = undefined;
      }
      return;
    }
    const pose = futureShield(arrival);
    if (!pose.shown) {
      target.root.visible = false;
      target.shadow.visible = false;
    } else {
      target.root.visible = true;
      if (target.fadeMats) { endFade(target.fadeMats); target.fadeMats = null; }
    }
    if (!pose.up) {
      target.spawnShield?.present(now, offset, 1, 0);
      return;
    }
    if (!target.spawnShield) {
      const bubble = new ShieldBubble('arrival');
      scene.add(bubble.mesh);
      target.spawnShield = bubble;
    }
    // The 4.2 m walker is over 8 m tall. A bubble fitted to its length stops at its knees.
    const walker = target.car.id === MECH_ID;
    const radius = walker ? MECH_SHIELD_RADIUS : Math.max(target.car.length * 0.62, 2.4);
    spawnShieldAt.copy(offset);
    spawnShieldAt.y += walker ? MECH_SHIELD_HEIGHT : radius * 0.55;
    target.spawnShield.present(now, spawnShieldAt, radius, pose.size, pose.melt, pose.flash);
  }
  /** set by the game: our bullet hit another player's car */
  let remoteHitHandler: VehicleSceneLayer['onRemoteHit'] = () => false;
  /** set by the game: our bullet hit a target */
  let targetHitHandler: VehicleSceneLayer['onTargetHit'] = () => {};

  /** Only the owner spends charge and decides when to raise the shield. */
  function shieldAbsorbs(target: TargetState, damage: number, now: number, player = true) {
    if (!enemyMech(target)) return false;
    if (target.sharedHp != null) {
      if (!target.sharedShield) return false;
      if (player) targetHitHandler(target.id, damage);
    } else if (!(target.guard ??= new MechShield()).absorb(now, damage, target.car.maxHp)) return false;
    guardBubble(target).hit(now);
    return true;
  }
  let carShoveHandler: VehicleSceneLayer['onCarShove'] = () => {};
  let playerShotHandler: VehicleSceneLayer['onPlayerShot'] = () => {};
  let targetDestroyedHandler: VehicleSceneLayer['onTargetDestroyed'] = () => {};
  let enemyRocketHitHandler: (damage: number) => void = () => {};
  let shotHandler: VehicleSceneLayer['onShot'] = () => {};
  let stompHandler: (strength: number, kick?: number, wet?: boolean) => void = () => {};
  let dragonTouchdownHandler: VehicleSceneLayer['onDragonTouchdown'] = () => {};
  let lizardStepHandler: (onWall: boolean, wet?: boolean) => void = () => {};
  /** a rocket went off here (the game knocks trains off their rails) */
  let blastHandler: VehicleSceneLayer['onBlast'] = () => {};
  let trainImpactHandler: VehicleSceneLayer['onTrainImpact'] = () => false;
  /** burning derailed train cars, by id: their flames */
  const trainFires = new Map<string, { fire: WreckFire; spec: { position: Position; altitude: number; heading: number; strength: number; length: number } }>();
  let trainSmokeAt = 0;
  /** pickups just taken: hop up, spin, fall to the road and vanish */
  const popping: { position: Position; mesh: THREE.Object3D; ground: number | null; born: number; phase: number; instanced: boolean }[] = [];
  let hoodSmokeAt = 0;
  let trainCoinHandler: (point: Position, altitude: number) => void = () => {};
  let shotCoinHandler: (from: Position, fromAlt: number, to: Position, toAlt: number) => void = () => {};
  /** 0 by day … 1 at night */
  let night = 0;
  let playerLights = 0;
  const roadBeamGeometry = beamGeometry(0.035, 4.1, 21);
  const roadBeamMaterial = beamMaterial();
  const playerBeamMaterial = beamMaterial();
  function makeRoadHeadlights(material: THREE.MeshBasicMaterial) {
    const pair = new THREE.Group();
    pair.visible = false;
    for (let i = 0; i < 2; i++) {
      const beam = beamMesh(roadBeamGeometry, material);
      beam.visible = true;
      beam.userData.shared = true;
      beam.rotation.x = 0.1;
      beam.scale.y = 0.74;
      pair.add(beam);
    }
    // Keep beams outside the model so they don't affect its bounds, material effects or LOD.
    scene.add(pair);
    return pair;
  }
  const playerHeadlights = makeRoadHeadlights(playerBeamMaterial);

  function setRemotes(next: RemoteCar[]) {
    const seen = new Set<string>();
    for (const spec of next) {
      seen.add(spec.id);
      let remote = remotes.get(spec.id);
      if (!remote || remote.path !== spec.car.path) {
        if (remote) { remote.headlights?.removeFromParent(); scene.remove(remote.root); disposeObject(remote.body); remote.shield?.bubble.dispose(); }
        const root = new THREE.Group();
        const body = new THREE.Group();
        body.add(fallbackCar(spec.car.color));
        root.add(body);
        const headlights = isWheeledCar(spec.car.id) ? makeRoadHeadlights(roadBeamMaterial) : undefined;
        scene.add(root);
        if (remote) { dropLizardShadow(remote.shadow); flattenShadow(remote.shadow); scene.remove(remote.shadow); (remote.shadow.material as THREE.Material).dispose(); }
        remote = { spec, root, body, headlights, shadow: makeShadow(spec.car.length, spec.car.length * 0.44), path: spec.car.path, flashUntil: 0, flashing: false };
        remotes.set(spec.id, remote);
        const mine = remote;
        const install = (model: THREE.Group) => {
          if (disposed || remotes.get(spec.id) !== mine) { disposeObject(model); return; }
          disposeObject(mine.body);
          mine.body.clear();
          mine.body.add(model);
          mine.tyres = undefined;
          if (spec.car.id === TIME_MACHINE_ID) {
            mountTimeMachineJets(model);
          }
          hazeObject(model);
          applyBeaconPower(model, false); // other players' police lights stay off
          shapeShadow(mine.shadow, spec.car.id, spec.car.length, typeof model.userData.width === 'number' ? model.userData.width : spec.car.length * 0.44);
          dropLizardShadow(mine.shadow);
          map?.triggerRepaint();
        };
        if (spec.car.id === DINO_ID) {
          mine.rig = new MechRig(buildDinoMech(factionPaint(spec.car.id) ?? spec.car.color));
          install(mine.rig.model.root);
        } else if (spec.car.id === MECH_ID) {
          mine.rig = new MechRig(buildMech({ paint: factionPaint(spec.car.id) ?? spec.car.color }));
          install(mine.rig.model.root);
        } else if (isCopter(spec.car.id)) {
          mine.rig = new MechRig(spec.car.id === POLICE_COPTER_ID ? buildPoliceCopter(spec.car.color)
            : buildCopter(factionPaint(spec.car.id) ?? spec.car.color));
          install(mine.rig.model.root);
        } else if (trackedOf(spec.car.id)) {
          const paint = factionPaint(spec.car.id) ?? spec.car.color;
          mine.rig = new MechRig(spec.car.id === TANK_ID ? buildTank(paint) : buildBattleTank(paint));
          install(mine.rig.model.root);
        } else if (spec.car.id === WORM_ID) {
          const rig = mine.wormRig = new WormRig(buildWorm());
          rig.ghost = false;
          rig.body.ground = p => map.groundAt(p, mine.spec.altitude);
          mine.worm = { position: spec.position, heading: spec.heading };
          install(rig.model.root);
          mine.shadow.visible = false;
        } else if (spec.car.id === DRAGON_ID) {
          mine.spiderRig = new SpiderRig(buildDragon());
          install(mine.spiderRig.model.root);
        } else if (isWallWalker(spec.car.id)) {
          const paint = factionPaint(spec.car.id) ?? spec.car.color;
          mine.spiderRig = new SpiderRig(spec.car.id === LIZARD_ID ? buildLizard(paint) : buildSpider(paint));
          install(mine.spiderRig.model.root);
        } else {
          const paint = factionPaint(spec.car.id);
          loadCar(paint ? { ...spec.car, color: paint } : spec.car, true).then(install).catch((error: unknown) => console.error(`Failed to load player car ${spec.car.path}`, error));
        }
      }
      if (spec.hp != null && remote.spec.hp != null && spec.hp < remote.spec.hp) {
        remote.flashUntil = Math.max(remote.flashUntil, performance.now() + 160);
      }
      remote.spec = spec;
    }
    for (const [id, remote] of remotes) {
      if (seen.has(id)) continue;
      remote.headlights?.removeFromParent();
      scene.remove(remote.root);
      flattenShadow(remote.shadow);
      scene.remove(remote.shadow);
      dropLizardShadow(remote.shadow);
      (remote.shadow.material as THREE.Material).dispose();
      disposeObject(remote.body);
      remote.shield?.bubble.dispose();
      remotes.delete(id);
    }
  }

  /**
   * Targets that live beside the missions' (shared traffic, test cars): they come
   * and go by id, and missions neither count nor clear them.
   */
  const extraIds = new Set<string>();

  function removeTarget(id: string) {
    shocks.delete(id);
    const target = targets.get(id);
    if (!target) return;
    putOut(target);
    crushedTargets.delete(target);
    releaseSurface(target);
    dropPortal(target);
    target.headlights?.removeFromParent();
    scene.remove(target.root);
    disposeObject(target.root);
    flattenShadow(target.shadow);
    scene.remove(target.shadow);
    dropLizardShadow(target.shadow);
    (target.shadow.material as THREE.Material).dispose();
    if (target.webLine) {
      scene.remove(target.webLine);
      target.webLine.geometry.dispose();
      target.webLine.material.dispose();
    }
    for (const { group } of target.laserPulses ?? []) {
      scene.remove(group);
      disposeObject(group);
    }
    if (target.spawnShield) {
      scene.remove(target.spawnShield.mesh);
      target.spawnShield.dispose();
      target.spawnShield = undefined;
    }
    for (const ball of target.chargeBalls ?? []) {
      scene.remove(ball);
      ball.traverse(child => {
        if (!(child instanceof THREE.Mesh)) return;
        child.geometry.dispose();
        (child.material as THREE.Material).dispose();
      });
    }
    pendingRigs.delete(target);
    targets.delete(id);
  }

  /** The missions' targets, all replaced at once (the extra ones stay). */
  function setTargets(next: TargetVehicle[]) {
    if (!next.length) clearEnemyRockets = true;
    // Keep existing ids (and wreck poses) — full wipe/rebuild stood upright ambulance props back up.
    const keep = new Set(next.map((spec) => spec.id));
    for (const [id, target] of targets) {
      if (extraIds.has(id) || keep.has(id)) continue;
      if (target.destroyed && target.deathPhase !== 'shattered' && rigOf(target)) {
        target.detachedWreck = true;
        extraIds.add(id);
      } else removeTarget(id);
    }
    for (const spec of next) {
      let target = targets.get(spec.id);
      if (target?.detachedWreck) {
        removeTarget(spec.id);
        extraIds.delete(spec.id);
        target = undefined;
      }
      if (target) {
        if (!target.destroyed) {
          target.position = [...spec.position];
          target.heading = spec.heading;
          target.parked = spec.parked;
          target.driver = spec.driver;
          target.boost = spec.boost;
        }
        continue;
      }
      addTarget(spec, next.length > 1);
    }
    map?.triggerRepaint();
  }

  /** The extra targets: new ids come in, missing ones go, the rest move on. */
  function setExtraTargets(next: TargetVehicle[]) {
    const keep = new Set(next.map((spec) => spec.id));
    const now = performance.now();
    for (const id of extraIds) {
      if (keep.has(id)) continue;
      const target = targets.get(id);
      // A paused or slow frame must not expire the wreck before the farewell and burst.
      if (target?.dragonDeath) continue;
      if (target?.destroyed && (rigOf(target) || id.startsWith('player-wreck-'))) {
        const age = now - target.explodedAt;
        const keepTime = target.car.id === DINO_ID ? DINO_WRECK_MS : 15_000;
        if (age < 8500 || age < keepTime && metersBetween(vehicle.position, target.position) < 700) continue;
      }
      removeTarget(id);
      extraIds.delete(id);
    }
    for (const spec of next) {
      const target = targets.get(spec.id);
      if (target) {
        if (!target.destroyed) {
          const p = target.position;
          p[0] = spec.position[0];
          p[1] = spec.position[1];
          target.heading = spec.heading;
          target.parked = spec.parked;
          target.lean = spec.lean ?? 0;
          target.speed = spec.speed;
          target.city = spec.city;
          target.battle = spec.battle;
          target.sharedShield = spec.sharedShield;
          target.fighter = spec.fighter;
          target.ufo = spec.ufo;
          target.roadAltitude = spec.roadAltitude;
          updateHostility(target, spec.hostile);
          target.altitude = spec.city?.altitude ?? spec.battle?.altitude ?? spec.roadAltitude ?? null;
        }
      } else {
        extraIds.add(spec.id);
        addTarget(spec, next.length > 1);
      }
      if (spec.sharedHp != null) {
        setTargetHp(spec.id, spec.sharedHp, false);
      }
      const replica = targets.get(spec.id);
      const shot = spec.sharedShot;
      if (replica && shot && replica.lastSharedShot !== shot.seq) {
        replica.lastSharedShot = shot.seq;
        if (metersBetween(vehicle.position, spec.position) < 2000) sceneLayer.battleShot(spec.id, shot.point, shot.altitude, shot.kind, shot.hit);
      }
    }
  }

  function setTargetHp(id: string, hp: number, reward = true) {
    const target = targets.get(id);
    if (!target || !canBeHit(target)) return;
    if (hp <= 0) {
      target.hp = 0;
      destroyTarget(target, performance.now(), vehicle.position, vehicle.heading, reward);
    } else if (Math.abs(target.hp - hp) >= 1) {
      if (hp < target.hp) target.flashUntil = Math.max(target.flashUntil, performance.now() + 160);
      target.hp = Math.min(target.ufo ? UFO_HP : target.car.maxHp, hp);
    }
  }

  // A traffic car's own model comes in late (loadCar's nearLater): it gets what the car's copy
  // got when it was put in (the haze, the fade still under way, a wreck's char), its wheels are
  // looked for again and the shadow's outline is made anew from it.
  const unsubscribeNear = onNearModel((model, near) => {
    for (const target of targets.values()) {
      if (model.parent !== target.root) continue;
      hazeObject(near);
      forgetWheels(target.root);
      dropLizardShadow(target.shadow);
      if (target.fadeMats) target.fadeMats.push(...startFade(near));
      // The stand-in can finish fading before the detailed car is requested.
      // Use the prewarmed traffic variant even when there is no fade left to run.
      else if (!target.destroyed) primeTrafficFade(near);
      if (target.destroyed) {
        target.charMats.push(...captureCharMats(near as THREE.Group));
        if (target.deathPhase === 'wreck') applyChar(target, 1, 0);
        else if (target.deathPhase === 'burn') applyChar(target, 0.7, 0.4);
      }
      if (target.flashing) tintVehicle(target.root, true);
      return;
    }
  });

  // Register the whole encounter synchronously for simulation and replication.
  // Build its expensive articulated models nearest first, one per draw.
  const nearCars = new NearCarBudget();
  const pendingRigs = new Set<TargetState>();
  function buildNextRig() {
    let next: TargetState | undefined;
    let nearest = Infinity;
    for (const target of pendingRigs) {
      if (targets.get(target.id) !== target) { pendingRigs.delete(target); continue; }
      const distance = metersBetween(vehicle.position, target.position);
      if (distance < nearest) { nearest = distance; next = target; }
    }
    if (!next) return;
    pendingRigs.delete(next);
    if (next.car.id === FIGHTER_ID) loadTargetCar(next);
    else installRig(next);
  }

  function installRig(target: TargetState) {
    const { root } = target;
    // every unit in its own paint, on a mission or in a battle as well (no team colours)
    const paint = factionPaint(target.car.id) ?? target.car.color;
    if (target.car.id === DINO_ID) {
      const model = buildDinoMech(paint);
      root.add(model.root);
      hazeObject(model.root);
      target.rig = new MechRig(model);
      shadowScale(target.shadow, target.car.length, model.root.userData.width);
      target.loaded = true;
      return;
    }
    if (target.car.id === MECH_ID || trackedOf(target.car.id) || isCopter(target.car.id)) {
      // built here with its rig, like ours: it walks on its own legs
      const model = target.car.id === TANK_ID ? buildTank(paint) : target.car.id === BATTLE_TANK_ID ? buildBattleTank(paint)
        : target.car.id === POLICE_COPTER_ID ? buildPoliceCopter(paint)
        : target.car.id === HUNTER_ID ? buildCopter(paint)
        : buildMech(target.battle || target.city ? { ...target.mechLoadout, paint } : target.mechLoadout);
      root.add(model.root);
      hazeObject(model.root);
      target.rig = new MechRig(model);
      shadowScale(target.shadow, target.car.length, model.root.userData.width as number);
      target.loaded = true;
      if (!stillArriving(target.city) || target.city?.portal) target.fadeMats = startFade(root);
      return;
    }
    if (target.car.id === WORM_ID) {
      target.wormRig = new WormRig(buildWorm());
      target.wormRig.ghost = false;
      target.wormRig.body.ground = p => map.groundAt(p, target.altitude ?? undefined);
      root.add(target.wormRig.model.root);
      hazeObject(target.wormRig.model.root);
      target.shadow.visible = false;
      target.loaded = true;
      return;
    }
    if (target.car.id === DRAGON_ID) {
      target.spiderRig = new SpiderRig(buildDragon());
      root.add(target.spiderRig.model.root);
      hazeObject(target.spiderRig.model.root);
      if (target.city?.portal) {
        target.prepareShadow = prepareSilhouette(target.spiderRig.model.root);
        // The music starts five seconds before the gate opens, ten before
        // the first wings appear. Link both while they're still hidden.
        const gate = target.dragonPortal = new DragonPortal(root);
        gate.visible = false;
        scene.add(gate);
        if (fused) {
          void Promise.all([map.prepareObject(gate), map.prepareObject(root)])
            .catch(error => console.warn('Dragon arrival', error));
        }
      }
      shadowScale(target.shadow, target.car.length, target.spiderRig.model.root.userData.width);
      target.loaded = true;
      return;
    }
    if (isWallWalker(target.car.id)) {
      target.spiderRig = new SpiderRig(target.car.id === LIZARD_ID ? buildLizard(paint) : buildSpider(paint));
      root.add(target.spiderRig.model.root);
      hazeObject(target.spiderRig.model.root);
      shadowScale(target.shadow, target.car.length, target.spiderRig.model.root.userData.width);
      target.loaded = true;
      return;
    }
  }

  function addTarget(spec: TargetVehicle, stagger = false) {
    {
      // nothing until the model is in (a box first, then the car, was a jolt); then it fades in
      const root = new THREE.Group();
      scene.add(root);
      const maxHp = spec.ufo ? UFO_HP : spec.car.maxHp;
      const target: TargetState = {
        ...spec, root, shadow: makeShadow(spec.car.length, spec.car.length * 0.44),
        hp: spec.sharedHp != null && spec.sharedHp > 0 ? Math.min(spec.sharedHp, maxHp) : maxHp,
        destroyed: false, deathPhase: null, explodedAt: 0, flashUntil: 0, flashing: false,
        spinX: 0, spinY: 0, spinZ: 0, velUp: 0, blastsLeft: 0, charMats: [],
        wreckQuat: null, wreckBakeHeading: 0, wreckRestY: 0.45, altitude: spec.city?.altitude ?? spec.battle?.altitude ?? spec.roadAltitude ?? null, fallVelocity: 0, waterSink: null,
        loaded: false, shownAt: null, fadeMats: null,
      };
      targets.set(spec.id, target);
      if (spec.ufo) {
        const model = buildUfo(undefined, 4);
        root.add(model.hull, model.beam, ...model.lightning);
        target.ufoModel = model;
        target.loaded = true;
        shadowScale(target.shadow, UFO_RADIUS * 2, UFO_RADIUS * 2);
        target.shadow.userData.drape = true;
        target.shadow.frustumCulled = false;
        target.shadow.userData.markMap = ufoShadow ??= buildUfoShadow();
        return;
      }
      const id = spec.car.id;
      if (id === DINO_ID || id === MECH_ID || trackedOf(id) || isCopter(id) || id === WORM_ID || id === DRAGON_ID || isWallWalker(id)) {
        if (stagger) pendingRigs.add(target);
        else installRig(target);
        return;
      }
      // a jet is built on the spot too: a battle's whole flight of them at once was a hitch
      if (stagger && id === FIGHTER_ID) pendingRigs.add(target);
      else loadTargetCar(target);
    }
  }

  function loadTargetCar(target: TargetState) {
    const spec = target, { root } = target;
    loadCar(spec.car, true, undefined, true).then(model => {
      if (disposed || targets.get(spec.id) !== target) { disposeObject(model); return; }
      shapeShadow(target.shadow, spec.car.id, spec.car.length, typeof model.userData.width === 'number' ? model.userData.width : spec.car.length * 0.44);
      dropLizardShadow(target.shadow);
      disposeObject(root);
      root.clear();
      root.add(model);
      hazeObject(model);
      applyBeaconPower(root, !target.destroyed && (hasEmergencySiren(spec.id) || !!target.hostile && isPatrolCar(spec.car.id)));
      target.loaded = true;
      // Airborne jets are shown solid from their first frame. Starting and
      // ending a fade before that draw left a separate alpha-hash shader on
      // every part instead of reusing the player's programs.
      if (!target.destroyed && !target.fighter) target.fadeMats = startFade(root);
      if (target.destroyed) {
        target.charMats = captureCharMats(root);
        if (target.deathPhase === 'wreck') applyChar(target, 1, 0);
        else if (target.deathPhase === 'burn') applyChar(target, 0.7, 0.4);
      }
      map.triggerRepaint();
    }).catch((error: unknown) => {
      if (disposed || targets.get(spec.id) !== target) return;
      console.error(`Failed to load target vehicle model ${spec.car.path}`, error);
      // the stand-in box then, faded in like the real one
      root.add(fallbackCar(spec.car.color));
      target.loaded = true;
      if (!target.destroyed) target.fadeMats = startFade(root);
    });
  }

  function updateTargets(next: TargetVehicle[]) {
    // no triggerRepaint — the game tick already asks for a frame
    for (const spec of next) {
      const target = targets.get(spec.id);
      if (!target || target.destroyed) continue;
      const p = target.position;
      p[0] = spec.position[0];
      p[1] = spec.position[1];
      target.heading = spec.heading;
      target.driver = spec.driver;
      target.speed = spec.speed;
      target.ufo = spec.ufo;
      target.fighter = spec.fighter;
      target.boost = spec.boost;
      target.parked = spec.parked;
      target.lean = spec.lean ?? 0;
      updateHostility(target, spec.hostile);
      target.battle = spec.battle;
      target.city = spec.city;
      target.roadAltitude = spec.roadAltitude;
      if (spec.roadAltitude != null && target.waterSink == null && !target.fallVelocity) target.altitude = spec.roadAltitude;
      if (spec.city) target.altitude = spec.city.altitude;
      if (spec.battle) target.altitude = spec.battle.altitude;
      if (target.rig && spec.mechLoadout && target.rig.model.build.arms.id !== spec.mechLoadout.arms) {
        replaceArms(target.rig.model, resolveLoadout(spec.mechLoadout).arms);
      }
    }
  }

  /** Height of the ground at a point relative to the car's frame (0 where not known yet). */
  function groundLift(point: Position) {
    const ground = map.groundAt(point);
    return ground == null ? 0 : ground - height();
  }

  /**
   * A shot-down jet, every frame: falling, clubs of fire torn off its tail that hang in the
   * sky and cool into smoke (with a little smoke already coming off each club); once it has
   * gone in, its pieces flying and lying about, and the fire where it went in, dying down to smoke.
   */
  function updateShotDown(now: number, dt: number, here: Position, heading: number, carAlt: number) {
    if (playerSmoking && currentCar.id === FIGHTER_ID) {
      const p = pitch(), back = currentCar.length * 0.45;
      const tail = { e: -Math.sin(heading) * Math.cos(p) * back, n: -Math.cos(heading) * Math.cos(p) * back, u: FIGHTER_ROLL_AXIS - Math.sin(p) * back };
      const tailAt = offsetPosition(here, tail.e, tail.n), tailAlt = carAlt + tail.u;
      if (smokeTrail) {
        const from = eastNorth(here, smokeTrail.position);
        const de = tail.e - from.east, dn = tail.n - from.north, du = tail.u - (smokeTrail.altitude - carAlt);
        const length = Math.hypot(de, dn, du);
        if (length > 300) smokeTrail = null;
        else {
          let s = smokeTrail.left, puffs = 0;
          const airSpeed = Math.max(dt > 1e-4 ? length / dt : 0, Math.abs(vehicle.speed ?? 0));
          for (; s <= length && puffs < 40; s += 1.2, puffs++) {
            const t = length > 0 ? s / length : 1;
            fx.wreckFlame(here, { e: from.east + de * t, n: from.north + dn * t, u: smokeTrail.altitude - carAlt + du * t },
              1.35, now - (1 - t) * dt * 1000, airSpeed);
          }
          smokeTrail.left = Math.max(0, s - length);
          smokeTrail.position = tailAt;
          smokeTrail.altitude = tailAlt;
        }
      }
      smokeTrail ??= { position: tailAt, altitude: tailAlt, left: 0, flameAt: 0 };
      if (now >= smokeTrail.flameAt) {
        smokeTrail.flameAt = now + 40;
        fx.wreckFlame(here, tail, 1.25, now, Math.abs(vehicle.speed ?? 0));
      }
    }
    for (const debris of [jetDebris, carDebris]) {
      if (!debris.active) continue;
      debris.update(now, dt, here, heading, carAlt, (position, from) => {
        const floor = map?.groundAt(position, from) ?? null;
        if (debris === carDebris) return floor;
        const roof = roofAt(position, from);
        return roof != null && roof <= from ? Math.max(floor ?? -Infinity, roof) : floor;
      },
        (e, n, u, flame = 0) => {
          fx.altitude = carAlt;
          if (flame > 0) fx.wreckFlame(here, { e, n, u }, flame * 0.7, now, 0);
          fx.blackSmoke(here, { e, n, u }, now, 0.75, 2500);
        });
    }
  }

  function scenePoint(here: Position, point: Position, heading: number, up: number, out = new THREE.Vector3()) {
    const offset = eastNorth(here, point);
    return out.set(
      offset.north * Math.sin(heading) - offset.east * Math.cos(heading),
      up,
      offset.north * Math.cos(heading) + offset.east * Math.sin(heading),
    );
  }

  function spiderFooting(p: Position, approx: number, facing: number, slope: number, size = 1) {
    const floor = waterBed(p, approx) ?? map.groundAt(p, approx);
    const top = map.world.roofAt(p[0], p[1], map.exaggeration);
    const roof = top != null && Math.abs(top - approx) < 4.2 * size ? top : null;
    const flat = roof ?? (top == null && floor != null && Math.abs(floor - approx) < 5 * size ? floor : null);
    const flatContact = flat == null ? null : { position: p, altitude: flat, normal: new THREE.Vector3(0, 1, 0) };
    const incline = Math.abs(slope);
    if (incline < 0.15) return flatContact;
    const inward = facing + (slope < 0 ? Math.PI : 0);
    const e = Math.sin(inward), n = Math.cos(inward);
    const from = offsetPosition(p, -e * 6.5 * size, -n * 6.5 * size), to = offsetPosition(p, e * 4.8 * size, n * 4.8 * size);
    if (roof != null && Math.abs(roof - approx) < 0.3 && incline < 1.25) return flatContact;
    let hit = climbWall(from, to, approx, footPose);
    if (!hit && incline > 0.55) {
      const rim = offsetPosition(p, e * 1.6 * size, n * 1.6 * size);
      for (const direction of [-1, 1]) {
        const edge = offsetPosition(rim, n * direction * 4.4 * size, -e * direction * 4.4 * size);
        const other = offsetPosition(rim, -n * direction * 2.5 * size, e * direction * 2.5 * size);
        const side = climbWall(edge, other, approx, footPose);
        if (side && side.normal[1] === 0 && (!hit || metersBetween(p, side.point) < metersBetween(p, hit.point))) hit = side;
      }
    }
    if (!hit || hit.normal[1] !== 0 || metersBetween(p, hit.point) > 5 * size) return flatContact;
    return { position: hit.point, altitude: hit.altitude, normal: new THREE.Vector3(...hit.normal) };
  }
  /** footprints of posed rigs, kept a moment: a live beast's for a couple of frames, a wreck's till it has settled and then for good */
  const hulls = new WeakMap<object, { until: number; boxes: readonly GroundBox[] }>();
  function hullOf(of: { rig?: MechRig; spiderRig?: SpiderRig; wormRig?: WormRig; root: THREE.Object3D }, car: Car, heading: number, altitude: number, explodedAt: number | null) {
    const now = performance.now(), kept = hulls.get(of);
    if (kept && now < kept.until) return kept.boxes;
    const posed = of.rig ?? of.spiderRig;
    let boxes = of.wormRig ? wormHull(of.wormRig.rings, heading)
      : posed && (explodedAt != null || !of.rig?.model.tracks) ? groundHull(posed.hullParts(), of.root, vehicle.heading, heading, altitude - height())
        : groundBoxes(car);
    if (!of.wormRig && !boxes.length) boxes = groundBoxes(car);
    hulls.set(of, { until: explodedAt == null ? now + HULL_KEEP_MS : now - explodedAt < WRECK_SETTLES_MS ? now + 250 : Infinity, boxes });
    return boxes;
  }

  function obstaclesNear(position: Position, reach: number, known: (id: string) => boolean) {
    const out: GroundObstacle[] = [];
    for (const target of targets.values()) {
      const { car } = target;
      if (!within(position, target.position, reach + car.length * 0.6) || target.ufo || target.fighter || target.crushed
        || target.waterSink != null || carried?.id === target.id || !target.loaded || known(target.id)) continue;
      const wreck = target.destroyed;
      if (wreck && (target.deathPhase === 'shattered' || target.deathPhase === 'debris' || target.deathPhase === 'tumble') || !wreck && stillArriving(target.city)) continue;
      const altitude = target.altitude ?? map.groundAt(target.position, null);
      if (altitude == null) continue;
      const rigged = target.rig ?? target.spiderRig ?? target.wormRig;
      out.push({ id: target.id, car, position: target.position, altitude, speed: wreck ? 0 : target.speed ?? 0, wreck, shared: target.sharedHp != null,
        // (a wheeled wreck lies turned by its tumble)
        heading: wreck && !rigged ? target.heading - target.spinY : target.heading,
        boxes: rigged ? hullOf(target, car, target.heading, altitude, wreck ? target.explodedAt : null) : groundBoxes(car) });
    }
    // other players' cars meet ours in NetPlayers; what stands on feet, or is a worm, is known only here
    for (const remote of remotes.values()) {
      const { spec } = remote;
      if (!standsOnFeet(spec.car.id) || spec.hp === 0 || !within(position, spec.position, reach + spec.car.length * 0.6)) continue;
      out.push({ id: `net:${spec.id}`, car: spec.car, position: spec.position, altitude: spec.altitude, heading: spec.heading, speed: spec.speed ?? 0,
        wreck: false, shared: false, boxes: hullOf(remote, spec.car, spec.heading, spec.altitude, null) });
    }
    return out;
  }

  /** The back of a car at `at` under a foot at `point`, or null: the foot is beside it, or on another storey. */
  function carBack(point: Position, altitude: number, at: Position, base: number | null, heading: number, car: Car, model?: THREE.Object3D, crushed = false) {
    if (base == null || altitude < base - 0.6 || altitude > base + 5) return null;
    const { east, north } = eastNorth(at, point);
    const sin = Math.sin(heading), cos = Math.cos(heading);
    const width = (model?.userData.width as number | undefined) ?? vehicleWidth(car.length);
    const height = crushed ? 0.72 : Math.min(3, (model?.userData.height as number | undefined) ?? 1.55);
    const rise = carStepRise(east * sin + north * cos, east * cos - north * sin, car.length, width, height);
    return rise > 0.03 ? base + rise : null;
  }

  function lizardCarSupport(point: Position, altitude: number) {
    let top: number | null = null;
    // (every foot asks about every car: most are told off by their latitude alone)
    const reach = 4.01 / METERS_PER_DEGREE;
    for (const target of targets.values()) {
      if (Math.abs(target.position[1] - point[1]) > reach || !isLowRoadCar(target.car) || target.destroyed && !target.crushed
        || target.waterSink != null || carried?.id === target.id || metersBetween(point, target.position) > 4) continue;
      const back = carBack(point, altitude, target.position, target.altitude ?? map.groundAt(target.position, altitude), target.heading,
        target.car, target.root.children[0], target.crushed);
      if (back != null) top = Math.max(top ?? -Infinity, back);
    }
    for (const remote of remotes.values()) {
      const { spec } = remote;
      if (!isLowRoadCar(spec.car) || metersBetween(point, spec.position) > 4) continue;
      const back = carBack(point, altitude, spec.position, spec.altitude, spec.heading, spec.car, remote.body.children[0]);
      if (back != null) top = Math.max(top ?? -Infinity, back);
    }
    return top;
  }

  function lizardFooting(point: Position, approx: number, facing: number, slope: number) {
    const contact = spiderFooting(point, approx, facing, slope, LIZARD_SCALE);
    if (Math.abs(slope) > 0.15) return contact;
    const top = lizardCarSupport(point, approx);
    if (top == null || top - approx > 2.8 || approx - top > 1.6 || contact && contact.altitude >= top) return contact;
    return { position: point, altitude: top, normal: new THREE.Vector3(0, 1, 0), onVehicle: true };
  }

  /** The dragon's foot: on the ground, or on a roof no more than a step above the body; never a step below it. */
  function dragonFooting(p: Position, approx: number) {
    const floor = waterBed(p, approx) ?? map.groundAt(p, approx);
    const top = map.world.roofAt(p[0], p[1], map.exaggeration);
    const roof = top != null && top - approx < DRAGON_STEP_HEIGHT ? top : null;
    const under = Math.max(roof ?? -Infinity, floor ?? -Infinity);
    if (!Number.isFinite(under)) return null;
    return { position: p, altitude: Math.max(under, approx - DRAGON_STEP_HEIGHT), normal: new THREE.Vector3(0, 1, 0) };
  }
  const wallWalkerFooting = (id: string) => {
    footPose++;
    return id === DRAGON_ID ? dragonFooting : id === LIZARD_ID ? lizardFooting : spiderFooting;
  };

  /** How much bigger than the lizard the dinosaur is, for its silhouette shadow's probes. */
  const DINO_SHADOW_SIZE = 8;
  /** Bodies that cast a shadow of their own silhouette, and their size against the lizard (the probes scale with it). */
  const SILHOUETTE_SIZE: Partial<Record<string, number>> = { [LIZARD_ID]: 1, [SPIDER_ID]: 1.5, [MECH_ID]: 1.4, [TANK_ID]: 2.6, [BATTLE_TANK_ID]: 1.4, [DINO_ID]: DINO_SHADOW_SIZE,
    [DRAGON_ID]: 25, [WORM_ID]: 6 * WORM_SCALE, [HUNTER_ID]: 2, [POLICE_COPTER_ID]: 1.4 };
  /** Past this (m, times the body's size) nobody makes out the shade under a body: not drawn. */
  const CONTACT_FAR = 220;
  /** On Low a body this near (m) draws its own silhouette in the sun: a small picture, made anew as it moves. */
  const SILHOUETTE_NEAR = 60;
  /** Past this (m) a car's shadow is cast by its middle model. */
  const LIGHTER_SHADOW = 30;
  const silhouetteReach = (size: number) => 105 * Math.max(1, size);
  const STRAIGHT_DOWN: readonly [number, number, number] = [0, 1, 0];
  /** A low sun's silhouette is drawn no longer than this (the sine of its height): six times as long as the body is tall. */
  const LOWEST_LIGHT = 0.17;
  /** The receiver last found for a shadow, kept while its body has not moved (a parked car casts its rays once). */
  const shadowRays = new WeakMap<THREE.Mesh, { key: string; receiver: ShadowReceiver | null }>();
  /** The lie of the ground round a point: east, up, north. Level where it breaks off (a kerb wall, a deck's edge). */
  function groundNormal(at: Position, altitude: number, reach: number): readonly [number, number, number] {
    const height = (east: number, north: number) => map.groundAt(offsetPosition(at, east, north), altitude) ?? altitude;
    const east = (height(reach, 0) - height(-reach, 0)) / (2 * reach), north = (height(0, reach) - height(0, -reach)) / (2 * reach);
    const steep = Math.hypot(east, north);
    if (steep > 0.4) return STRAIGHT_DOWN;
    const up = 1 / Math.hypot(steep, 1);
    return [-east * up, up, -north * up];
  }
  /**
   * The one rule for the shadow of everything that moves.
   * - The sun's shadow comes from the map of what moves, as the houses' and posts' do from theirs:
   *   the same way, as long and as dark. It weakens with a low sun; by night there is none.
   * - What the sun does not give (night, dusk, past the map) is left to a soft shade right under
   *   the body. Near us some of it stays in the sun as well: a street in the houses' shade takes no
   *   other shadow, and a car stood on it as if in the air (most of a town on a winter morning).
   *   High over the ground, on a wall, or far from us it is not drawn.
   * - On Low there are no maps: near us a body draws its silhouette down the sun's rays instead.
   * `size`: against the lizard; `high`: how far above the ground it still casts (what flies: 90);
   * `mark`: how the body leans, for one whose shade is the ready picture of its shape (a car, a jet,
   * a saucer) and not its own outline.
   */
  function layBodyShadow(shadow: THREE.Mesh, root: THREE.Group,
    at: Position, altitude: number, heading: number, tilt: number, offset: THREE.Vector3, yaw: number, size = 1, high = 5.5 * size,
    animated = true, mark?: THREE.Euler) {
    shadow.visible = false;
    // The fallback captures the list of meshes once. Wait for the loaded hull.
    if (root.userData.shadowPending) return;
    const flies = high > 5.5 * size + 0.1;
    let ground = flies ? map.groundAt(at, altitude) : null;
    const lift = ground == null ? 0 : Math.max(0, altitude - ground);
    const away = offset.length(), sun = map.shadowSun();
    const share = map.castMovingShadow(root, lift, mark && away > LIGHTER_SHADOW ? lighterBody(root) : null);
    const sunlit = !map.shadowMaps && sun.share >= 0.5 && away < SILHOUETTE_NEAR * Math.max(1, size);
    const onWall = !flies && Math.abs(tilt) > 0.30;
    let weight = sunlit ? sun.share : 0;
    if (!sunlit && !onWall) {
      const far = CONTACT_FAR * Math.max(1, size);
      // (only what stands on the ground: under a jet in the air it was a second shadow, far from the sun's)
      const near = (1 - THREE.MathUtils.smoothstep(away, 40, 70)) * (1 - THREE.MathUtils.smoothstep(lift, 0.5, 3));
      const given = map.shadowMaps ? share * (1 - near * (mark ? 0.7 : 0.4)) : sun.share * 0.5;
      weight = (1 - given) * (1 - THREE.MathUtils.smoothstep(away, far * 0.7, far));
      if (!mark) weight *= Math.max(0, 1 - lift / (6 * size));
    }
    if (weight < 0.05) return;
    if (!sunlit && mark) {
      if (lift > 0.5 && onWater(at)) return;
      layShadow(shadow, offset.x, offset.y - lift, offset.z, yaw, lift, weight, mark);
      return;
    }
    layOutline(shadow, root, at, altitude, heading, tilt, offset, yaw, size, high, animated, sunlit ? sun.dir : null, onWall, ground, weight);
  }

  /** The body's own outline on what is under it: down the sun's rays, or straight down without them. */
  function layOutline(shadow: THREE.Mesh, root: THREE.Group, at: Position, altitude: number, heading: number, tilt: number,
    offset: THREE.Vector3, yaw: number, size: number, high: number, animated: boolean,
    sunlit: readonly [number, number, number] | null, onWall: boolean, ground: number | null, weight: number) {
    let light = STRAIGHT_DOWN;
    if (sunlit) {
      const [x, y, z] = sunlit, flat = Math.sqrt(1 - LOWEST_LIGHT ** 2) / Math.max(1e-6, Math.hypot(x, z));
      light = y >= LOWEST_LIGHT ? sunlit : [x * flat, LOWEST_LIGHT, z * flat];
    }
    // the same pose under the same light finds the same receiver: skip the rays (~0.3 m, 0.6°)
    const key = `${Math.round(at[0] * 3e5)},${Math.round(at[1] * 3e5)},${Math.round(altitude * 4)},${Math.round(heading * 100)},`
      + `${Math.round(tilt * 100)},${light.map(v => Math.round(v * 200)).join(',')},${size},${high}`;
    let cached = shadowRays.get(shadow);
    if (cached?.key !== key) shadowRays.set(shadow, cached = { key, receiver: findReceiver() });
    if (!cached.receiver) return;
    // straight down a leg's swing hardly shows: only a worm's bends are worth painting again
    const repaint = !animated || !sunlit && size !== SILHOUETTE_SIZE[WORM_ID] ? Infinity : sunlit ? 1000 / 30 : 250;
    let drawing = lizardShadows.get(shadow);
    if (!drawing) lizardShadows.set(shadow, drawing = new LizardShadow(root, repaint));
    drawing.repaint = repaint;
    drawing.draw(shadow, { position: at, altitude, heading }, cached.receiver, light, offset, yaw, CONTACT_SHADE * weight);

    function findReceiver(): ShadowReceiver | null {
      ground ??= map.groundAt(at, altitude);
      const chest = -Math.sin(tilt) * 1.75 * size;
      const start = offsetPosition(at, Math.sin(heading) * chest, Math.cos(heading) * chest);
      const startAlt = altitude + 1.75 * size * Math.cos(tilt);
      const reach = 27 * size;
      if (onWall) {
        const toward = offsetPosition(start, light[0] * reach, -light[2] * reach);
        if (map.world.raycastBuildings(start, startAlt, toward, startAlt + light[1] * reach, map.exaggeration)) return null;
      }
      let receiver: ShadowReceiver | null = null;
      // On the street the ground takes it, and a wall in its way hides the rest. Only on a roof or a
      // wall are the houses asked.
      if (onWall || ground == null || altitude - ground > 1.5) {
        // Give the vertical probe a small horizontal component so it can cross a roof face.
        const end = offsetPosition(start, -light[0] * reach + (sunlit ? 0 : 0.56 * size), light[2] * reach);
        receiver = map.world.raycastBuildings(start, startAlt, end, startAlt - light[1] * reach, map.exaggeration, true);
      }
      if (!receiver) {
        if (ground == null || altitude - ground >= high) return null;
        // under the feet, or where the rays from a body in the air come down
        const along = Math.max(0, altitude - ground) / light[1];
        const point = along > 1 ? offsetPosition(at, -light[0] * along, light[2] * along) : at;
        const floor = along > 1 ? map.groundAt(point, altitude) ?? ground : ground;
        receiver = { point, altitude: floor, normal: groundNormal(point, floor, (sunlit ? 3 : 1.6) * size) };
      }
      // neither the silhouette nor the shade belongs on the water
      if (receiver.normal[1] > 0.5 && (onWater(receiver.point) || altitude - receiver.altitude > high)) return null;
      return receiver;
    }
  }

  function cameraPose(here: Position, carAlt: number) {
    const center = map.getCenter();
    const pitchRad = map.getPitch() * Math.PI / 180;
    const bearingRad = map.getBearing() * Math.PI / 180;
    const heightPx = map.viewSize().height || 1;
    const cos = Math.cos(center.lat * Math.PI / 180);
    const mercPerMeter = 1 / (2 * Math.PI * 6378137 * Math.max(0.05, cos));
    const pixelsPerMeter = mercPerMeter * 512 * 2 ** map.getZoom();
    const distance = (0.5 / Math.tan(0.6435011087932844 / 2) * heightPx) / Math.max(1e-6, pixelsPerMeter);
    const ground = map.groundAt(center) ?? carAlt;
    const camAlt = ground + Math.cos(pitchRad) * distance;
    const horiz = Math.sin(pitchRad) * distance;
    const camPos: Position = [
      center.lng - Math.sin(bearingRad) * horiz / (METERS_PER_DEGREE * Math.max(0.05, cos)),
      center.lat - Math.cos(bearingRad) * horiz / METERS_PER_DEGREE,
    ];
    const offset = eastNorth(here, camPos);
    return { position: camPos, altitude: camAlt, east: offset.east, north: offset.north, up: camAlt - carAlt };
  }

  const carAimRadius = 2.15;

  function hoseTargetMotion(target: { speed?: number; heading: number }) {
    const speed = target.speed ?? 0;
    return { e: Math.sin(target.heading) * speed, n: Math.cos(target.heading) * speed };
  }

  /** One ribbon per nozzle. Only the player's water pushes cars. */
  function fireHose(here: Position, carAlt: number, path: HosePath, now: number, nozzle: 'truck' | THREE.Object3D, pushCars = false) {
    const muzzleAt = path.from;
    fx.altitude = carAlt;
    // Follow the lob until it reaches a train, a burning vehicle, or a façade fire.
    let houseHit: { e: number; n: number; u: number; fresh: boolean; at: Position; altitude: number } | null = null;
    let missionFire = false;
    let trainHit: Enu | null = null;
    let trainDoused = false;
    let carHit: Enu | null = null;
    const burningCars = [...vehicleFires.keys(), ...fires.keys()].map((target) => {
      const d = eastNorth(here, target.position);
      const u = targetLift(target) + (target.destroyed ? target.wreckRestY + 0.5 : target.rig ? 3.2 : 0.95);
      return { target, e: d.east, n: d.north, u };
    });
    let prevPos = offsetPosition(here, muzzleAt.e, muzzleAt.n);
    let prevAlt = carAlt + muzzleAt.u;
    const samples = path.gravity === 0 ? Math.max(28, Math.ceil(Math.hypot(path.velocity.e, path.velocity.n, path.velocity.u) * path.duration / 2)) : 28;
    let duration = path.duration;
    for (let i = 1; i <= samples; i++) {
      const time = path.duration * i / samples;
      const pt = hosePoint(muzzleAt, path.velocity, time, path.gravity);
      const at = offsetPosition(here, pt.e, pt.n);
      const alt = carAlt + pt.u;
      const train = resolveTrain(prevPos, prevAlt, at, alt);
      if (train) {
        trainDoused = train.douse?.() ?? false;
        const d = eastNorth(here, train.point);
        trainHit = { e: d.east, n: d.north, u: train.altitude - carAlt };
        duration = time;
        break;
      }
      const car = burningCars.find((candidate) => {
        const motion = path.gravity === 0 && !candidate.target.destroyed ? hoseTargetMotion(candidate.target) : { e: 0, n: 0 };
        return Math.hypot(pt.e - candidate.e - motion.e * time / HOSE_TIME_SCALE,
          pt.n - candidate.n - motion.n * time / HOSE_TIME_SCALE, pt.u - candidate.u) < 1.9;
      });
      if (car) {
        carHit = pt;
        duration = time;
        putOut(car.target);
        if (car.target.deathPhase === 'burn') {
          car.target.deathPhase = 'wreck';
          applyChar(car.target, 1, 0);
        }
        break;
      }
      const hit = burningHouse.douseAt(here, carAlt, pt, now, 1.85);
      if (hit) {
        if (hit.fresh) worldEffectHandler({ kind: 'window-fire', at: [hit.at[0], hit.at[1]], altitude: hit.altitude, duration: 0 });
        houseHit = hit; missionFire = true; duration = time; break;
      }
      const windowHit = windowFires.douseAt(here, carAlt, pt, now, 1.85);
      if (windowHit) { houseHit = windowHit; duration = time; break; }
      for (const [id, fire] of roofFires) {
        const offset = eastNorth(here, fire.position);
        if (Math.hypot(pt.e - offset.east, pt.n - offset.north, pt.u + carAlt - fire.altitude) > 3) continue;
        roofFires.delete(id);
        houseHit = { ...pt, fresh: true, at: fire.position, altitude: fire.altitude };
        duration = time;
        break;
      }
      if (houseHit) break;
      prevPos = at;
      prevAlt = alt;
    }
    const clip = houseHit ?? trainHit ?? carHit;
    const flatSquared = path.velocity.e ** 2 + path.velocity.n ** 2;
    if (clip && path.gravity === 0) {
      const v = path.velocity;
      const along = (clip.e - muzzleAt.e) * v.e + (clip.n - muzzleAt.n) * v.n + (clip.u - muzzleAt.u) * v.u;
      duration = Math.max(path.duration / samples, Math.min(path.duration, along / (flatSquared + v.u * v.u)));
    } else if (clip && flatSquared > 1) {
      const along = (clip.e - muzzleAt.e) * path.velocity.e + (clip.n - muzzleAt.n) * path.velocity.n;
      duration = Math.max(path.duration / samples, Math.min(path.duration, along / flatSquared));
    }
    const splashAt = clip ?? path.impact;
    if (pushCars && flatSquared > 0.01) {
      // Use the jet's line of action and the offset where it actually meets the car.
      // A steep jet from above may only reach roof height at the very end.
      const v = path.velocity;
      for (const target of targets.values()) {
        if (target.destroyed || target.fighter || target.ufo || !isWheeledCar(target.car.id)) continue;
        const d = eastNorth(here, target.position);
        const motion = path.gravity === 0 ? hoseTargetMotion(target) : { e: 0, n: 0 };
        const ve = v.e - motion.e / HOSE_TIME_SCALE, vn = v.n - motion.n / HOSE_TIME_SCALE;
        const along = ((d.east - muzzleAt.e) * ve + (d.north - muzzleAt.n) * vn) / (ve * ve + vn * vn || 1);
        const time = Math.max(0, Math.min(duration, along));
        const at = hosePoint(muzzleAt, v, time, path.gravity);
        const reach = Math.max(carAimRadius, target.car.length / 2 + 0.6);
        const base = targetLift(target);
        const hit = at.u > base + 3 ? splashAt : at;
        if (hit.u < base - 0.5 || hit.u > base + 3) continue;
        const hitTime = hit === splashAt ? duration : time;
        const east = d.east + motion.e * hitTime / HOSE_TIME_SCALE;
        const north = d.north + motion.n * hitTime / HOSE_TIME_SCALE;
        if (path.gravity !== 0 && (d.east - at.e) ** 2 + (d.north - at.n) ** 2 > reach * reach) continue;
        // Extend the sight's hit circle only along the vehicle, never into the next lane.
        const e = hit.e - east, n = hit.n - north;
        const sin = Math.sin(target.heading), cos = Math.cos(target.heading);
        const side = e * cos - n * sin;
        const end = Math.max(0, Math.abs(e * sin + n * cos) - (reach - carAimRadius));
        if (side * side + end * end > carAimRadius ** 2 + 1e-6) continue;
        carShoveHandler(target.id, v, { e, n }, 'water');
      }
    }
    const splashNormal: Enu = clip
      ? { e: muzzleAt.e - splashAt.e, n: muzzleAt.n - splashAt.n, u: 0.35 }
      : { e: 0, n: 0, u: 1 };
    const widthScale = nozzle === 'truck' ? 1 : 1.75;
    const flightMs = fx.hose(here, path, duration, now, nozzle, { at: splashAt, normal: splashNormal, scale: clip ? 1.05 : 0.85 }, widthScale);
    const doused = carHit ?? (trainDoused ? trainHit : null);
    if (doused) fx.windowSteam(here, doused, { e: 0, n: 0 }, 1, now + flightMs);
    if (houseHit?.fresh) {
      const de = splashAt.e - muzzleAt.e, dn = splashAt.n - muzzleAt.n;
      const hl = Math.hypot(de, dn) || 1;
      fx.windowSteam(here, splashAt, { e: de / hl, n: dn / hl }, 1, now + flightMs);
      // cracked / sooty glass on the real façade
      {
        const from = offsetPosition(here, splashAt.e - (de / hl) * 1.4, splashAt.n - (dn / hl) * 1.4);
        map?.raycastBuildings(from, carAlt + splashAt.u, houseHit.at, houseHit.altitude, true);
      }
      pushFires();
      if (missionFire) onFireWindowOut(burningHouse.burningLeft());
    }
  }

  /** The jet in a loop or a reversal holds its fire till it is out of it. */
  let holdFire = false;
  function fire(now: number, dt: number, heading: number, here: Position, secondary?: 'eyes' | 'roof' | 'water') {
    if (holdFire) return;
    const eyes = secondary === 'eyes', roof = secondary === 'roof';
    const waterNozzle = secondary === 'water' ? mech?.model.copter?.waterNozzle : undefined;
    if (secondary === 'water' && !waterNozzle) return;
    const roofGun = roof ? mech?.model.roofGun : undefined;
    if (roof && !roofGun) return;
    // the six-legged spider's two barrels are lasers (the lizard and the dragon have their own fire)
    const spiderLasers = !mech && spider != null && currentCar.id === SPIDER_ID;
    const weapon = waterNozzle ? 'water' : eyes ? 'laser' : roof ? 'mg' : spiderLasers ? 'laser' : mech?.model.build.arms.weapon;
    const water = currentCar.id === WATER_TRUCK_ID || weapon === 'water';
    const laser = weapon === 'laser';
    const flame = weapon === 'flame';
    // the tank's beams are drawn twice as thick, as they hit twice as hard (TANK_LASER);
    // the battle tank's one cannon beam thicker still
    const cannonBeam = currentCar.id === BATTLE_TANK_ID && !roof;
    const tankGuns = currentCar.id === TANK_ID || currentCar.id === HUNTER_ID || cannonBeam;
    const gap = eyes ? DINO_EYE_INTERVAL_MS : roof ? BATTLE_TANK_MG_MS : waterNozzle ? 14 : mech ? mechShotInterval(mech.model.build.arms)
      : spiderLasers ? SPIDER_LASER_MS : water ? 14 : 50;
    // hose drip / guns
    if (!aim || !map) return;
    const dino = mech?.model.dino;
    if (eyes && !dino) return;
    const dinoDir = dino && mech ? mech.muzzleDir(mech.model.mgMuzzles[0], heading) : null;
    const roarBreathing = mech?.roarBreathing === true;
    const rageEyes = eyes && roarBreathing;
    if (dino && dinoDir && ((!mech?.canBreathe && !roarBreathing) || (flame && dino.jaw.rotation.x < 0.22))) return;
    const last = eyes ? lastDinoEyeShot : secondary ? lastSecondaryShot : lastShot;
    const shotDue = rageEyes ? now >= nextRoarEyeShot : now - last >= gap;
    if (!flame && !shotDue) return;
    if (shotDue) {
      if (eyes) {
        lastDinoEyeShot = now;
        dinoEyeRequestUntil = -Infinity;
        if (rageEyes) nextRoarEyeShot = now + 145 + Math.random() * 140;
      }
      else if (secondary) lastSecondaryShot = now;
      else lastShot = now;
      if (!flame) {
        // the tracked tank's guns are lasers and zap as lasers do; the battle tank's beam is a cannon's
        const sound = water ? 'water' : cannonBeam ? 'heavyCannon' : eyes ? 'laserEyes'
          : laser && (currentCar.id === TANK_ID || currentCar.id === HUNTER_ID) ? 'tankLaser' : laser ? 'laser' : 'gun';
        shotHandler(sound);
      }
    }
    const carAlt = height();

    const coin = !water && !laser && !flame ? aim.coin : undefined;
    const groundAlt = coin?.altitude ?? aim.altitude ?? map.groundAt(aim.ground) ?? carAlt;
    const ground = eastNorth(here, coin?.point ?? aim.ground);
    const radius = carAimRadius;
    /** first car (target or another player) an upright-cylinder test finds along a ray, before maxT */
    const firstCar = (oe: number, ou: number, on: number, ue: number, uu: number, un: number, maxT: number) => {
      let best: { t: number; up: number; lead?: Pick<Enu, 'e' | 'n'> } | null = null;
      const test = (position: Position, rel: number, tall = false, lead?: Pick<Enu, 'e' | 'n'>) => {
        const delta = eastNorth(here, position);
        const ox = oe - delta.east, oz = on - delta.north;
        const a = ue * ue + un * un;
        if (a < 1e-8) return;
        const b = 2 * (ox * ue + oz * un), c = ox * ox + oz * oz - radius * radius;
        const disc = b * b - 4 * a * c;
        if (disc < 0) return;
        const t = (-b - Math.sqrt(disc)) / (2 * a);
        // allow close-in hits (kerb / beside the hood) — was 1.2 and blocked “at my feet”
        if (t < 0.35 || t > (best?.t ?? maxT)) return;
        const up = ou + uu * t;
        if (up < rel - 0.4 || up > rel + (tall ? 5.5 : 2.6)) return;
        best = { t, up: water ? up : Math.max(rel + 0.35, Math.min(rel + 1.6, up)), lead };
      };
      for (const target of targets.values()) {
        if ((water || target.battle?.team !== 'blue') && !target.ufo && !target.fighter && (canBeHit(target) || (water && fires.has(target)))) test(target.position, targetLift(target), water && Boolean(target.rig),
          waterNozzle && !target.destroyed && isWheeledCar(target.car.id) ? hoseTargetMotion(target) : undefined);
      }
      for (const remote of remotes.values()) test(remote.spec.position, remote.spec.altitude - carAlt, Boolean(remote.rig));
      return best as { t: number; up: number; lead?: Pick<Enu, 'e' | 'n'> } | null;
    };

    // 1. Cursor pick is already 3D (façade height from map.pickScreen). Only steal
    //    the aim if a car sits closer on that same ray.
    let aimE = ground.east, aimN = ground.north, aimU = groundAlt - carAlt, aimGround = !coin && !aim.wall && !aim.air;
    let waterLead: Pick<Enu, 'e' | 'n'> | undefined;
    {
      const view = cameraPose(here, carAlt);
      const vx = aimE - view.east, vy = aimU - view.up, vz = aimN - view.north;
      const vl = Math.hypot(vx, vy, vz);
      if (vl > 1) {
        const car = firstCar(view.east, view.up, view.north, vx / vl, vy / vl, vz / vl, vl);
        if (car) {
          aimE = view.east + vx / vl * car.t; aimN = view.north + vz / vl * car.t; aimU = car.up;
          aimGround = false;
          waterLead = car.lead;
        }
      }
    }

    if (currentCar.id === WATER_TRUCK_ID) {
      const gunFwd = currentCar.length * 0.28;
      const gunUp = 1.15;
      const p = pitch(), r = roll();
      const cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(r), sr = Math.sin(r);
      const f1 = gunFwd * cp - gunUp * sp, u1 = gunFwd * sp + gunUp * cp;
      const f2 = f1, u2 = u1 * cr, r2 = u1 * sr;
      const gunEast = Math.sin(heading) * f2 + Math.cos(heading) * r2;
      const gunNorth = Math.cos(heading) * f2 - Math.sin(heading) * r2;
      const muzzleAt: Enu = { e: gunEast, n: gunNorth, u: u2 };
      const path = aimedHose(muzzleAt, { e: aimE, n: aimN, u: aimU });
      if (path) {
        fireHose(here, carAlt, path, now, 'truck', true);
        playerWaterUntil = now + gap + 65;
      }
      return;
    }

    if (weapon === 'water' && mech) {
      const cursor = { e: aimE, n: aimN, u: aimU };
      for (const tube of waterNozzle ? [waterNozzle] : mech.model.mgMuzzles) {
        const muzzle = mech.muzzleEnu(tube, heading);
        const path = waterNozzle ? directHose(muzzle, cursor, waterLead) : aimedHose(muzzle, cursor);
        if (path) {
          fireHose(here, carAlt, path, now, tube, true);
          playerWaterUntil = now + gap + 65;
        }
      }
      return;
    }

    // 2. Bullets leave the nose — Batmobile: twin guns just aft of the headlights (~2× DPS);
    //    the mech: the muzzle of the arm whose turn it is, wherever the cabin has it pointed.
    const bat = currentCar.id === BATMOBILE_ID;
    const carPort = (side: number, fwd: number): Enu => ({
      e: Math.sin(heading) * fwd + Math.cos(heading) * side,
      n: Math.cos(heading) * fwd - Math.sin(heading) * side,
      u: 0.85,
    });
    let ports: Enu[];
    let damage = targetDamagePerShot;
    if (eyes && dino && mech) {
      ports = dino.eyes.map(muzzle => mech!.muzzleEnu(muzzle, heading));
      damage = 120;
    } else if (roofGun && mech) {
      ports = [mech.muzzleEnu(roofGun.muzzle, heading)];
      damage = BATTLE_TANK_MG_DAMAGE;
    } else if (mech && (laser || flame)) {
      ports = mech.model.mgMuzzles.map((muzzle) => mech!.muzzleEnu(muzzle, heading));
      damage = dino ? Math.round(mech.model.build.arms.damage * DINO_FLAME_POWER) : mech.model.build.arms.damage;
    } else if (mech) {
      const arm = mechArm;
      mechArm = 1 - mechArm;
      mech.kick(arm);
      ports = [mech.muzzleEnu(mech.model.mgMuzzles[arm], heading)];
      damage = mech.model.build.arms.damage;
    } else if (spiderLasers && spider) {
      // both barrels at once, as the walker's red lasers
      ports = spider.model.guns.map((_, index) => spider!.muzzle(index, heading));
      damage = SPIDER_LASER_DAMAGE;
    } else if (spider) {
      ports = [spider.muzzle(spiderGun, heading)];
      spiderGun = 1 - spiderGun;
      damage = 30;
    } else ports = bat ? [carPort(-0.58, currentCar.length * 0.38), carPort(0.58, currentCar.length * 0.38)] : [carPort(0, 1.7)];
    const jet = currentCar.id === FIGHTER_ID;
    if (jet) {
      ports = [fighterPort(heading, pitch(), roll(), 0.8 * FIGHTER_WIDTH_SCALE, 5.85, 1.32)];
      damage = 30;
    }
    if (!coin && aim.aircraftId) {
      const plane = targets.get(aim.aircraftId);
      if (plane?.fighter && !plane.destroyed) {
        const d = eastNorth(here, plane.position);
        aimE = d.east; aimN = d.north; aimU = targetLift(plane) + 1.6; aimGround = false;
      }
    }
    if (eyes && dinoDir && mech) {
      // Both eyes converge on the centreline of the head, even on a close target.
      const mouth = mech.muzzleEnu(mech.model.mgMuzzles[0], heading);
      if (rageEyes) {
        // Break up the sweep with a different direction for each pair of pulses.
        const yaw = Math.atan2(dinoDir.e, dinoDir.n) + (Math.random() - 0.5) * 0.50;
        const elevation = Math.atan2(dinoDir.u, Math.hypot(dinoDir.e, dinoDir.n)) + (Math.random() - 0.68) * 0.47;
        const horizontal = MECH_ARM_RANGE * Math.cos(elevation);
        aimE = mouth.e + horizontal * Math.sin(yaw);
        aimN = mouth.n + horizontal * Math.cos(yaw);
        aimU = mouth.u + MECH_ARM_RANGE * Math.sin(elevation);
        aimGround = false;
      } else {
        const distance = Math.max(5, Math.hypot(aimE - mouth.e, aimN - mouth.n, aimU - mouth.u));
        aimE = mouth.e + dinoDir.e * distance;
        aimN = mouth.n + dinoDir.n * distance;
        aimU = mouth.u + dinoDir.u * distance;
      }
    }
    const baseAimE = aimE, baseAimN = aimN, baseAimU = aimU;
    const baseAimGround = aimGround;
    // the mech's guns are heavier: bigger holes
    const holeScale = eyes ? 0.9 : laser ? (cannonBeam ? 0.6 : 0.35) : roof ? 1.2 : mech ? 2 : jet ? 1.6 : 1;
    // how hard the shot breaks a tree: a gun drops the top, a cannon throws it a short way
    const treeForce = cannonBeam ? 0.86 : eyes ? 0.58 : mech ? 0.74 : jet ? 0.5 : roof ? 0.32 : laser ? 0.22 : 0.2;
    // …and twice the sparks, chips, clods and splashes (a laser: a fizz of sparks)
    const hitFx = eyes ? 1.2 : laser ? (cannonBeam ? 0.8 : 0.45) : roof ? 1.2 : mech ? 2 : 1;
    const igniteNow = flame && now - lastFlameIgnition >= (dino ? 90 : 200);
    const scorchTrees = flame && now - lastTreeScorchAt >= 160;
    if (scorchTrees) lastTreeScorchAt = now;
    for (const [portIndex, port] of ports.entries()) {
      let shotE = baseAimE, shotN = baseAimN, shotU = baseAimU;
      const shotGround = baseAimGround;
      const gunEast = port.e;
      const gunNorth = port.n;
      const gunUp = port.u;
      const gunAlt = gunUp;

      // Spread: a cone, the same angle at any distance (it grew with the square of it, ~4 m
      // at 200 m: a big target out there was missed). Averaged randoms keep most shots near
      // centre. (A laser goes where it is pointed.)
      if (!laser && !flame) {
        const d = Math.hypot(shotE - gunEast, shotN - gunNorth);
        const scatter = jet ? 0.12 + d * 0.00085 : 0.1 + d * Math.min(0.008, 0.6 / Math.max(d, 1) + 0.0015);
        const r = scatter * (Math.random() + Math.random());
        const angle = Math.random() * Math.PI * 2;
        const side = d > 1e-3 ? { e: -(shotN - gunNorth) / d, n: (shotE - gunEast) / d } : { e: 1, n: 0 };
        const across = Math.cos(angle) * r, other = Math.sin(angle) * r * 0.5;
        shotE += side.e * across;
        shotN += side.n * across;
        if (shotGround) { shotE += side.n * other; shotN -= side.e * other; } else shotU += other;
      }
      const groundMark = shotGround ? offsetPosition(here, shotE, shotN) as Position : aim.ground;
      // the ground's height where this shot actually lands (the scatter moves it up to a
      // metre): the aim point's height buried marks and clods on a slope under the ground
      const markAlt = shotGround ? (map.groundAt(groundMark) ?? groundAlt) : groundAlt;
      if (shotGround && !eyes) shotU = markAlt - carAlt;
      const cam = { position: offsetPosition(here, gunEast, gunNorth) as Position, altitude: carAlt + gunAlt, east: gunEast, north: gunNorth, up: gunAlt };
      const dx = shotE - cam.east;
      // shotU may sit below the muzzle (negative uy) so we can hit the kerb beside us
      const dy = shotU - cam.up;
      const dz = shotN - cam.north;
      const rayLen = Math.hypot(dx, dy, dz);
      // was 1 m — skipped every steep shot into the road next to the nose
      if (rayLen < 0.12) continue;
      const breath = flame ? dinoDir : null;
      const ux = breath?.e ?? dx / rayLen;
      const uy = breath?.u ?? dy / rayLen;
      const uz = breath?.n ?? dz / rayLen;
      // what the player sees, the player can hit: guns and beams reach the haze (the jets of
      // fire and water stay jets)
      const sight = map.sightRange();
      const range = jet ? Math.max(FIGHTER_GUN_RANGE, sight) : flame ? dino ? DINO_FLAME_RANGE : MECH_FLAME_RANGE : sight;
      const reach = shotGround && !dinoDir ? Math.min(Math.max(rayLen * 1.02, 4), range) : range;
      const far = offsetPosition(here, cam.east + ux * reach, cam.north + uz * reach) as Position;
      const farAlt = carAlt + cam.up + uy * reach;

      const terrain = coin || eyes || (dinoDir && uy < 0) ? map.pickGround(cam.position, cam.altitude, far, farAlt, eyes) : null;
      let bestT = terrain ? terrain.t * reach : reach;
      let hit: TargetState | null = null;
      let hitUp = cam.up + uy * bestT;
      const minHit = 0.35;
      for (const target of targets.values()) {
        if (!canBeHit(target) || target.battle?.team === 'blue' || target.ufo?.hidden) continue;
        if (target.ufo) {
          const delta = eastNorth(here, target.position);
          const t = intersectUfo({ e: cam.east, n: cam.north, u: cam.up }, { e: ux, n: uz, u: uy },
            { e: delta.east, n: delta.north, u: targetLift(target) });
          if (t != null && t >= minHit && t <= bestT) { bestT = t; hit = target; hitUp = cam.up + uy * t; }
          continue;
        }
        const shape = targetShape(target, now);
        if (shape) {
          const d = eastNorth(target.position, cam.position);
          const t = traceWalker(shape, { e: d.east, n: d.north, u: cam.altitude - carAlt - targetLift(target) },
            { e: ux, n: uz, u: uy }, minHit, bestT);
          if (t != null) { bestT = t; hit = target; hitUp = cam.up + uy * t; }
          continue;
        }
        const delta = eastNorth(here, target.position);
        const ox = cam.east - delta.east;
        const oz = cam.north - delta.north;
        const a = ux * ux + uz * uz;
        if (a < 1e-8) continue;
        const b = 2 * (ox * ux + oz * uz);
        const c = ox * ox + oz * oz - radius * radius;
        const disc = b * b - 4 * a * c;
        if (disc < 0) continue;
        const tHit = (-b - Math.sqrt(disc)) / (2 * a);
        if (tHit < minHit || tHit > bestT) continue;
        const up = cam.up + uy * tHit;
        const rel = targetLift(target);
        if (up < rel - 0.4 || up > rel + 2.6) continue;
        bestT = tHit;
        hit = target;
        hitUp = Math.max(rel + 0.35, Math.min(rel + 1.6, up));
      }

      let remoteHit: string | null = null;
      for (const remote of remotes.values()) {
        const shape = walkerShape(remote.spec.car.id, remote.spec.heading, remote.spec.pitch, rigOf(remote), remote.spec.roll);
        if (shape) {
          const d = eastNorth(remote.spec.position, cam.position);
          const t = traceWalker(shape, { e: d.east, n: d.north, u: cam.altitude - remote.spec.altitude },
            { e: ux, n: uz, u: uy }, minHit, bestT);
          if (t != null) { bestT = t; hit = null; remoteHit = remote.spec.id; hitUp = cam.up + uy * t; }
          continue;
        }
        const delta = eastNorth(here, remote.spec.position);
        const ox = cam.east - delta.east;
        const oz = cam.north - delta.north;
        const a = ux * ux + uz * uz;
        if (a < 1e-8) continue;
        const b = 2 * (ox * ux + oz * uz);
        const c = ox * ox + oz * oz - radius * radius;
        const disc = b * b - 4 * a * c;
        if (disc < 0) continue;
        const tHit = (-b - Math.sqrt(disc)) / (2 * a);
        if (tHit < minHit || tHit > bestT) continue;
        const rel = remote.spec.altitude - carAlt;
        const up = cam.up + uy * tHit;
        if (up < rel - 0.4 || up > rel + 2.6) continue;
        bestT = tHit;
        hit = null;
        remoteHit = remote.spec.id;
        hitUp = Math.max(rel + 0.35, Math.min(rel + 1.6, up));
      }

      // machine guns leave fences alone (the bullets go through); lasers and the rest break them
      const bullets = !laser && !flame && !water;
      const wall = resolveShot(cam.position, cam.altitude, far, farAlt, false, undefined, undefined, bullets);
      let wallHit = false;
      let glassHit = false;
      let groundHit = false;
      let wetHit = false;
      if (wall) {
        const wallDelta = eastNorth(here, wall.point);
        const wallT = (wallDelta.east - cam.east) * ux + (wall.altitude - carAlt - cam.up) * uy + (wallDelta.north - cam.north) * uz;
        if (wallT > minHit && wallT < bestT) {
          hit = null;
          remoteHit = null;
          bestT = wallT;
          hitUp = wall.altitude - carAlt;
          wallHit = true;
          glassHit = Boolean(wall.glass);
        }
      }
      let trainHit: ReturnType<typeof resolveTrain> = null;
      const train = resolveTrain(cam.position, cam.altitude, far, farAlt);
      if (train) {
        const td = eastNorth(here, train.point);
        const tt = (td.east - cam.east) * ux + (train.altitude - carAlt - cam.up) * uy + (td.north - cam.north) * uz;
        if (tt > minHit && tt < bestT) {
          hit = null; remoteHit = null; wallHit = false; glassHit = false;
          bestT = tt;
          hitUp = train.altitude - carAlt;
          trainHit = train;
          if (!flame && train.vintage) trainCoinHandler(train.point, train.altitude);
          // a laser sets it alight as flame does; the mech's and the T-rex's beams blow it apart
          if (!flame && laser) train.impact?.(eyes || mech ? 'blast' : 'fire');
        }
      }
      if (wallHit && !flame) {
        const marked = resolveShot(cam.position, cam.altitude, far, farAlt, true, holeScale, laser ? 0.9 : 0, bullets, treeForce);
        glassHit = Boolean(marked?.glass ?? glassHit);
      }
      const closestIsSurface = !hit && !wallHit && !remoteHit && !trainHit;
      if (terrain && closestIsSurface) {
        hitUp = terrain.altitude - carAlt;
        groundHit = true;
        wetHit = map.wetAt(terrain.point);
        if ((coin || eyes) && !wetHit) markGround(terrain.point, terrain.altitude, holeScale, eyes ? 0.9 : 0);
      }
      if (!dinoDir && closestIsSurface && shotGround && (!(jet || flame) || rayLen <= reach)) {
        bestT = Math.min(bestT, rayLen);
        hitUp = markAlt - carAlt;
        groundHit = true;
        // water takes no mark: it only splashes
        wetHit = map.wetAt(groundMark);
        if (!wetHit && !flame) markGround(groundMark, markAlt, holeScale, laser ? 0.9 : 0);
      }

      const blocked = hit && shotDue && shieldAbsorbs(hit, damage, now);
      if (blocked && hit) {
        // The shot that made the mech raise its shield also stops at the new surface.
        const d = eastNorth(hit.position, cam.position);
        const t = shieldHitRay({ e: d.east, n: d.north, u: cam.up - targetLift(hit) },
          { e: ux, n: uz, u: uy }, 0, minHit, bestT, 0);
        if (t != null) { bestT = t; hitUp = cam.up + uy * t; }
      }
      const end = offsetPosition(here, cam.east + ux * bestT, cam.north + uz * bestT);
      const muzzleAt: Enu = mech ? port : { e: gunEast + Math.sin(heading) * 0.2, n: gunNorth + Math.cos(heading) * 0.2, u: gunUp };
      const endEn = eastNorth(here, end);
      const hitAt: Enu = { e: endEn.east, n: endEn.north, u: hitUp };
      const shotLen = Math.hypot(hitAt.e - muzzleAt.e, hitAt.n - muzzleAt.n, hitAt.u - muzzleAt.u) || 1;
      const shotDir: Enu = { e: (hitAt.e - muzzleAt.e) / shotLen, n: (hitAt.n - muzzleAt.n) / shotLen, u: (hitAt.u - muzzleAt.u) / shotLen };
      if (shotDue && !water) {
        const car = hit?.car ?? (remoteHit ? remotes.get(remoteHit)?.spec.car : undefined);
        playerShotHandler(wallHit || !!car && isWheeledCar(car.id));
      }
      if (shotDue && !water) worldEffectHandler({ kind: 'trace', at: offsetPosition(here, gunEast, gunNorth), altitude: carAlt + gunUp,
        end, endAltitude: carAlt + hitUp, weapon: cannonBeam ? 'shell' : flame ? 'flame' : laser ? 'laser' : 'gun' });
      const bounce: Enu = { e: -shotDir.e, n: -shotDir.n, u: Math.max(0.35, -shotDir.u) };
      fx.altitude = carAlt;
      /** when what the shot strikes shows it: at once, or as the battle tank's shell arrives */
      let strikeAt = now;

      if (flame) {
        playerFlame = dino ? 1 : 0.73;
        let arrival: number | undefined;
        if (dino) {
          const normal = wallHit ? wall?.normal : undefined;
          const surface = groundHit ? { e: 0, n: 0, u: 1 }
            : normal ? { e: normal[0], n: normal[2], u: normal[1] }
              : hit || remoteHit || wallHit || trainHit ? { e: -ux, n: -uz, u: -uy } : undefined;
          arrival = fx.flameJet(here, muzzleAt, hitAt, now, dt, DINO_JET_SPEED, DINO_JET_POWER, TREX_JET_WIDTH, surface, muzzleAt);
        } else arrival = fx.flameJet(here, muzzleAt, hitAt, now, dt);
        const owner = wallHit && wall?.building ? map.world.buildingRef?.(wall.building) : undefined;
        if (trainHit && shotDue) flameContacts.push({ position: trainHit.point, altitude: trainHit.altitude, arrival: arrival ?? now });
        if (arrival != null && scorchTrees) map.world.scorchTrees(cam.position, cam.altitude, end, carAlt + hitUp, dino ? 4.8 * DINO_GROWTH : 1.65, map.exaggeration);
        const scorchNormal = wallHit ? wall?.normal : groundHit && !wetHit ? [0, 1, 0] as [number, number, number] : undefined;
        if (scorchNormal && arrival != null && now - lastFlameScorchAt >= 145) {
          lastFlameScorchAt = now;
          flameScorches.push({ position: end, altitude: carAlt + hitUp, normal: scorchNormal, size: dino ? 24 * DINO_GROWTH : 7.8, arrival, owner });
        }
        if (wallHit && wall && igniteNow) {
          lastFlameIgnition = now;
          if (wall.building || !map.world.destruction) flameContacts.push({
            position: wall.point, altitude: wall.altitude, from: [...cam.position], arrival: arrival ?? now, owner,
          });
        }
        if (!shotDue) continue;
      } else {
        const muzzle = offsetPosition(here, gunEast, gunNorth);
        // every laser sets the windows it strikes alight (the mech's, the tanks', the T-rex's eyes),
        // the battle tank's roof gun now and then
        if ((laser || roof) && shotDue && wallHit && wall && (!roof || now - lastFlameIgnition >= 200)) {
          lastFlameIgnition = now;
          igniteFacade(wall.point, wall.altitude, cam.position, now, true, true);
        }
        if (cannonBeam && shotDue) {
          // the battle tank's cannon fires a shell: the blast at the muzzle and the gun's recoil, the
          // shell's flight, and its burst where it strikes when it gets there
          mech?.kick(0);
          const under = (map.groundAt(muzzle) ?? carAlt) - carAlt;
          fx.cannonBlast(here, muzzleAt, shotDir, under, now, map.pavedAt(muzzle) ? 'paved' : map.surfaceAt(muzzle));
          const flight = fx.shell(here, muzzleAt, hitAt, now, SHELL_SPEED);
          strikeAt = now + flight;
          // into the water it only splashes (below), its blow still lands
          if (wetHit && !(hit || remoteHit || wallHit || trainHit)) blastHandler(end, carAlt + hitUp, 9);
          else if (hit || remoteHit || wallHit || trainHit || groundHit) {
            // the blast backed off the struck face toward the gun, so the wall does not hide it
            const blastAt: Enu = { e: hitAt.e - shotDir.e * 0.8, n: hitAt.n - shotDir.n * 0.8, u: hitAt.u - shotDir.u * 0.8 + 0.2 };
            fx.explosion(here, blastAt, 1.5, strikeAt, true, !!groundHit, hitUp + 0.09);
            const struck = end;
            blastHandler(struck, carAlt + hitUp, 9);
            window.setTimeout(() => shotHandler('impact', struck), flight);
          }
        } else if (laser && !cannonBeam) {
          // …and the trees its beam passes through
          if (shotDue) map.world.scorchTrees(cam.position, cam.altitude, end, carAlt + hitUp, eyes ? 2 * DINO_GROWTH : cannonBeam ? 1.4 : 1, map.exaggeration);
          laserPulses[portIndex].pulse = {
            from: { position: muzzle, altitude: carAlt + gunUp },
            to: { position: end, altitude: carAlt + hitUp },
            firedAt: now,
            width: eyes ? 6 * DINO_GROWTH : tankGuns ? 2 : undefined,
          };
          const glow = eyes ? 4 * DINO_GROWTH : tankGuns ? 2.2 : 1.1;
          fx.laserFlash(here, { e: gunEast + shotDir.e * 0.15, n: gunNorth + shotDir.n * 0.15, u: gunUp + shotDir.u * 0.15 }, glow, now);
          const burn = eyes ? DINO_GROWTH : tankGuns ? 0.7 : 0.45;
          // a strike next to a spot still burning keeps that one going (the fast guns would bury the street in smoke)
          const burning = laserScorches.find(other => !other.moving && now < other.until && (other.size ?? DINO_GROWTH) === burn
            && Math.hypot(eastNorth(other.position, end).east, eastNorth(other.position, end).north, other.altitude - carAlt - hitUp) < 2.5 * burn);
          if (burning && !hit && !remoteHit) burning.until = Math.max(burning.until, now + LASER_PULSE_TRAVEL_MS + (eyes ? 5000 : 2500));
          // (the water takes no burn: there the beam only splashes, below)
          else if (!blocked && (hit || remoteHit || wallHit || trainHit || groundHit && !wetHit)) {
            const startsAt = now + LASER_PULSE_TRAVEL_MS;
            const scorch: LaserScorch = {
              position: end, altitude: carAlt + hitUp, startsAt, until: startsAt + (eyes ? 5000 : 2500),
              outward: { e: bounce.e, n: bounce.n }, size: burn,
            };
            const struckTarget = hit;
            const struckPlayer = remoteHit ? remotes.get(remoteHit) : undefined;
            const read = struckTarget ? () => ({ position: struckTarget.position, altitude: height() + targetLift(struckTarget) })
              : struckPlayer ? () => struckPlayer.spec : null;
            if (read) {
              const base = read(), offset = eastNorth(base.position, end);
              scorch.moving = { read, offset: { e: offset.east, n: offset.north, u: scorch.altitude - base.altitude } };
            }
            if (laserScorches.length >= 48) laserScorches.shift();
            laserScorches.push(scorch);
          }
        }
        if (!laser) {
          fx.muzzle(here, muzzleAt, shotDir, now);
          fx.tracer(here, muzzleAt, hitAt, now);
        }
        // a shot takes the coins it passes
        shotCoinHandler(
          offsetPosition(here, gunEast, gunNorth) as Position,
          carAlt + gunUp,
          end,
          carAlt + hitUp,
        );
      }
      // The dinosaur's breath is a widening cone, as thick as it is drawn: whatever it swallows
      // burns, not only what its axis meets. It stops where the axis met a wall or the ground.
      if (flame && dino) {
        const thickness = (t: number) => DINO_FLAME_CORE_M + t * DINO_FLAME_FLARE;
        const inside = (e: number, n: number, u: number, size: number) => {
          const re = e - cam.east, rn = n - cam.north, ru = u - cam.up;
          const t = re * ux + rn * uz + ru * uy;
          if (t < minHit || t > bestT + size) return false;
          return Math.hypot(re - ux * t, rn - uz * t, ru - uy * t) <= thickness(t) + size;
        };
        for (const target of targets.values()) {
          if (target === hit || !canBeHit(target) || target.ufo || target.battle?.team === 'blue') continue;
          const d = eastNorth(here, target.position);
          if (!inside(d.east, d.north, targetLift(target) + 1, target.car.length * 0.35)) continue;
          if (shieldAbsorbs(target, damage, now)) continue;
          targetHitHandler(target.id, damage);
          if (target.sharedHp != null) continue;
          target.hp = Math.max(0, target.hp - damage);
          if (target.hp === 0) { destroyTarget(target, now, here, heading); continue; }
          target.flashUntil = now + 130;
          const fire = vehicleFires.get(target);
          if (fire) fire.until = Math.max(fire.until, now + 2400);
          else vehicleFires.set(target, { until: now + 2400 });
        }
        for (const remote of remotes.values()) {
          if (remote.spec.id === remoteHit) continue;
          const d = eastNorth(here, remote.spec.position);
          if (!inside(d.east, d.north, remote.spec.altitude - carAlt + 1, remote.spec.car.length * 0.35)) continue;
          if (remoteHitHandler(remote.spec.id)) remote.flashUntil = now + 130;
        }
      }
      if (remoteHit) {
        if (!flame) fx.impact(here, hitAt, bounce, strikeAt, { scale: hitFx });
        const struck = remotes.get(remoteHit);
        if (remoteHitHandler(remoteHit) && struck) struck.flashUntil = now + 130;
      } else if (hit) {
        if (!flame) fx.impact(here, hitAt, bounce, strikeAt, { scale: hitFx });
        if (blocked) continue;
        targetHitHandler(hit.id, damage);
        if (isWheeledCar(hit.car.id) && !hit.fighter) {
          const at = eastNorth(hit.position, end);
          carShoveHandler(hit.id, { e: ux, n: uz }, { e: at.east, n: at.north },
            cannonBeam ? 'shell' : laser ? 'laser' : 'gun');
        }
        if (hit.sharedHp == null) hit.hp = Math.max(0, hit.hp - damage);
        if (hit.hp === 0) {
          destroyTarget(hit, now, here, heading);
        } else {
          hit.flashUntil = now + 130;
          // flame and lasers set a car they strike alight
          if ((flame || laser) && !hit.ufo && hit.sharedHp == null) {
            const fire = vehicleFires.get(hit);
            if (fire) fire.until = Math.max(fire.until, now + 2400);
            else vehicleFires.set(hit, { until: now + 2400 });
          }
        }
      } else if (flame) {
        continue;
      } else if (trainHit) {
        if (!trainHit.vintage) fx.impact(here, hitAt, bounce, strikeAt, { scale: 0.8 * hitFx });
      } else if (glassHit) {
        fx.glassShatter(here, hitAt, bounce, strikeAt);
      } else if (wetHit) {
        // a shell as big as its burst would have been, a bullet a little plop
        waterStrike(end, cannonBeam ? 1.5 : 0.35 * hitFx, strikeAt);
      } else if (wallHit || groundHit) {
        const normal: Enu = groundHit ? { e: bounce.e * 0.4, n: bounce.n * 0.4, u: 1 } : bounce;
        // the ground: paved chips and sparks, grass, earth and sand throw clods; a wall is stone
        const hard = !groundHit || (map?.pavedAt(end) ?? false);
        fx.impact(here, hitAt, normal, strikeAt, { scale: (groundHit ? 0.7 : 0.9) * hitFx, material: hard ? 'hard' : 'soil', surface: hard ? 'paved' : map?.surfaceAt(end) });
      }
    }
  }

  function igniteFacade(point: Position, altitude: number, from: Position, now: number, relight = false, player = false, owner?: BuildingRef) {
    const spread = player && map.world?.destruction;
    if (spread && owner && windowFires.hitBurningBuilding(owner, point, altitude, now)) return;
    const before = windowFires.burning;
    if (spread || !windowFires.hit(point, altitude, now, relight, player)) {
      const o = eastNorth(from, point);
      const len = Math.max(1, Math.hypot(o.east, o.north));
      const inside = offsetPosition(point, o.east / len * 0.6, o.north / len * 0.6);
      const house = map.fireFacadesNear(inside, spread ? 3 : 30, spread ? 'building' : 400);
      if (owner && (house?.structure?.tile !== owner.tile || house.structure.key !== owner.key)) return;
      if (house?.structure) windowFires.igniteBuilding(house, point, altitude, now);
      else if (house) windowFires.ignite(house.panes as FirePaneSpec[], point, altitude, now, relight,
        house.middle.map(value => value.toFixed(5)).join(','), player);
    }
    if (windowFires.burning !== before) pushFires();
  }

  // ── the dragon: a click bites with the nearest head, a hold breathes fire from all three, RMB whips the tail
  /** Longer than this, a press is a hold: fire, not a bite. */
  const DRAGON_HOLD_MS = 230;
  const DRAGON_FLAME_TICK_MS = 65;
  /** The breath's cone: this thick at the mouth (m), widening this much per metre. */
  const DRAGON_FLAME_CORE_M = 9;
  const DRAGON_FLAME_FLARE = 0.18;
  /** Each of the three jets does this much a tick to whatever it swallows. */
  const DRAGON_FLAME_DAMAGE = 120;
  let dragonDownAt = -Infinity;
  /** on the wing (fireballs, not bites and breath), and when the next three may go */
  let dragonAir = false;
  let dragonVolleyAt = -Infinity;
  /** since when LMB, held on the wing, has been growing the three at the mouths (−∞: it is not), and how far through their throb they are */
  let dragonChargeAt = -Infinity;
  let dragonChargeThrob = 0;
  /** the three being grown, drawn at the mouths (let go, the rockets fly their own) */
  const dragonChargeBalls: THREE.Group[] = [];
  /** how far a grown volley's warhead grew (0…1); a plain one is not in here */
  const dragonCharges = new WeakMap<ShouldersPart, number>();
  /** when the last pillar of each grown volley rose: the next of its balls raises its own that much later */
  const dragonPillarLast = new WeakMap<ShouldersPart, number>();
  /** One grown volley's pillars rise one after another, this far apart (ms). */
  const DRAGON_PILLAR_STEP_MS = 300;
  /** How long after its burst a pillar bursts out of it (ms): the burst swells white first. */
  const DRAGON_PILLAR_AFTER_MS = 160;
  /** the pillars of fire standing where grown fireballs burst */
  /** (`base`: how high above the ground it shows, m: below that it is lost in the burst it rises through) */
  /**
   * Where the dragon's fire burns (a pillar burning out, its breath where it lands): black smoke going up there
   * for `ms`, a puff every `every` (`next`: when the next puff goes).
   */
  let pillarSmokes: { position: Position; altitude: number; born: number; width: number; next: number; ms: number; every: number }[] = [];
  /** How long the smoke goes up where a pillar burnt out, the last part of it dying down (ms). */
  const PILLAR_SMOKE_MS = 9000;
  const PILLAR_SMOKE_EVERY_MS = 140;
  /** The breath's smoke: a new spot of it per head this often, each going up this long (ms). */
  const BREATH_SMOKE_GAP_MS = 400, BREATH_SMOKE_MS = 4500;
  const breathSmokeAt = new WeakMap<object, number>();
  let firePillars: { position: Position; altitude: number; born: number; height: number; width: number; tickAt: number; fx?: FirePillarFx; smoked?: boolean;
    /** The white flash it rises out of: when it went off, how big a ball made it, how far up its middle is (m). */
    flash: { born: number; radius: number; over: number } }[] = [];
  /** the dragon's fireballs bursting: billows of fire swelling out where each struck (`floor`: how far below them the ground is, m) */
  let fireBursts: { position: Position; altitude: number; born: number; radius: number; floor: number; fx: FireBurst }[] = [];
  const FIRE_BURST_MS = 1600;
  /** a burst told by another player bigger than this is a dragon's fireball (a plain one is 6.4, the worm's 6) */
  const DRAGON_BURST_TOLD = 6.2;
  let dragonRoared = false;
  let dragonRearVolley = 0;
  /** the fire spiral: when it began, when the next fireballs go, how many rounds so far */
  let dragonSpiralAt = -Infinity;
  let dragonSpiralNext = 0;
  let dragonSpiralRound = 0;
  let dragonLanded = true;
  /** when the softer second shock of a roar landing is due */
  let dragonEchoAt = Infinity;
  let dragonBreathTick = 0;
  let dragonBiteDone = true;
  const dragonTailStruck = new Set<string>();
  let dragonTailTip: ShotPoint | null = null;
  const tailContacts: ShotPoint[] = [];
  let dragonTailDustAt = 0;

  /** Whatever is near `point` (ENU from us) within `reach` (plus its own size): targets and other players. */
  /** How fast the dragon's tail sends what it kills flying (m/s across, up) and how hard it comes down. */
  const DRAGON_FLING_SPEED = 70, DRAGON_FLING_UP = 32, DRAGON_FLING_GRAVITY = 16;

  function dragonStrike(point: Enu, reach: number, damage: number, now: number, here: Position, heading: number,
    strike?: 'bite' | { skip: Set<string>; push: (target: TargetState) => { e: number; n: number } }) {
    const bite = strike === 'bite';
    const { skip, push } = typeof strike === 'object' ? strike : {};
    let struck = false;
    for (const target of targets.values()) {
      if (!canBeHit(target) || target.ufo && (!bite || target.ufo.hidden) || target.battle?.team === 'blue' || skip?.has(target.id)) continue;
      const d = eastNorth(here, target.position);
      // An aimed bite can catch a raised head or a wing far from the footprint.
      const at = { e: point.e - d.east, n: point.n - d.north, u: point.u - targetLift(target) };
      const hull = !bite ? null : target.ufo ? ufoHullDistance(at.e, at.n, at.u)
        : hullDistance(target.fighter ? FIGHTER_ID : target.car.id, at, target.heading,
          target.fighter?.pitch ?? target.city?.pitch ?? 0, target.fighter?.roll, rigOf(target));
      const size = target.wormRig ? WORM_RADIUS * 2 : target.rig || target.spiderRig ? target.car.length * 0.3 : target.car.length * 0.5;
      if ((hull ?? Math.hypot(at.e, at.n, at.u - 1) - size) > reach) continue;
      skip?.add(target.id);
      if (shieldAbsorbs(target, damage, now)) { struck = true; continue; }
      targetHitHandler(target.id, damage);
      if (target.sharedHp != null) { struck = true; continue; }
      target.hp = Math.max(0, target.hp - damage);
      if (target.hp === 0) {
        destroyTarget(target, now, here, heading);
        if (push && !rigOf(target) && target.deathPhase === 'tumble') {
          const away = push(target);
          const speed = DRAGON_FLING_SPEED * (0.8 + Math.random() * 0.4);
          const up = DRAGON_FLING_UP * (0.8 + Math.random() * 0.4);
          target.fling = { e: away.e * speed, n: away.n * speed, up, at: now, seconds: 2 * up / DRAGON_FLING_GRAVITY };
          target.spinZ = Math.sign(target.spinY || 1) * Math.PI / 2;
        }
      } else target.flashUntil = now + 160;
      struck = true;
    }
    for (const remote of remotes.values()) {
      if (skip?.has(remote.spec.id)) continue;
      const d = eastNorth(here, remote.spec.position);
      const at = { e: point.e - d.east, n: point.n - d.north, u: point.u + height() - remote.spec.altitude };
      const hull = bite ? hullDistance(remote.spec.car.id, at, remote.spec.heading, remote.spec.pitch, remote.spec.roll, rigOf(remote)) : null;
      if ((hull ?? Math.hypot(at.e, at.n, at.u - 1) - remote.spec.car.length * 0.4) > reach) continue;
      skip?.add(remote.spec.id);
      if (remoteHitHandler(remote.spec.id)) remote.flashUntil = now + 160;
      struck = true;
    }
    return struck;
  }

  /** Parts of a sweeping body (the dragon's tail, the worm snapping round): each thing they pass is hit once a strike. */
  function sweepHits(points: Enu[], reach: number, damage: number, push: (target: TargetState) => { e: number; n: number },
    now: number, here: Position, heading: number, carAlt: number) {
    let struck = false;
    let previous: Position | undefined;
    for (const [index, point] of points.entries()) {
      const at = offsetPosition(here, point.e, point.n);
      const altitude = carAlt + point.u;
      if (map.world.destruction) {
        // Sample the arc swept between frames, including a fast airborne strike.
        const last = tailContacts[index];
        const distance = last ? Math.hypot(metersBetween(last.position, at), altitude - last.altitude) : 0;
        if (!last || distance >= reach * 0.45) {
          const steps = Math.max(1, Math.min(8, Math.ceil(distance / reach)));
          for (let i = 1; i <= steps; i++) {
            const t = i / steps;
            const p: Position = i === steps ? at : [last.position[0] * (1 - t) + at[0] * t, last.position[1] * (1 - t) + at[1] * t];
            const h = i === steps ? altitude : last.altitude * (1 - t) + altitude * t;
            map.world.destruction.hit({ at: p, altitude: h, radius: reach, power: 1.4, arrival: now,
              contact: { kind: 'tail', bottom: h - reach, top: h + reach } });
          }
          tailContacts[index] = { position: at, altitude };
        }
      }
      struck = dragonStrike(point, reach, damage, now, here, heading, { skip: dragonTailStruck, push }) || struck;
      struck = trainImpactHandler(at, altitude, reach, 'push') || struck;
      map.blastFences?.(at, altitude, reach);
      if (previous) map.knockDown(previous, at, altitude, reach, 40);
      previous = at;
    }
    return struck;
  }

  function dragonBite(heading: number) {
    if (!dragon || !spider || dragon.biteState()) return;
    if (aim && map) {
      const carAlt = height();
      biteAt(dragon, spider, vehicle.position, heading, carAlt, aim.ground, aim.altitude ?? map.groundAt(aim.ground) ?? carAlt);
    } else dragon.bite(1);
    dragonBiteDone = false;
    sceneLayer.onDragonAttack();
    shotHandler('bite');
  }

  /** Grown fireballs let go with no sight on the ground dive this steeply (the sine of the slant below level). */
  const DRAGON_CHARGE_DIVE = 0.34;
  /** How many times a plain fireball's size one grown this far is (0…1). */
  const dragonGrown = (charge: number) => 1 + (DRAGON_CHARGE_SIZE - 1) * charge;

  function dragonChargeEnd() {
    dragonChargeAt = -Infinity;
    for (const ball of dragonChargeBalls) ball.visible = false;
  }

  /**
   * Where a fireball grown this far sits at a mouth: out in front of the jaws by as far as its fire reaches
   * (its billows go a third past its radius: any nearer and, grown big, it swallows the head).
   */
  function dragonBallAt(rig: SpiderRig, head: DragonModel['heads'][number], heading: number, radius: number): Enu {
    const mouth = rig.partEnu(head.mouth, heading), facing = rig.partEnu(head.mouth, heading, 0, true);
    const out = radius * 1.35;
    return { e: mouth.e + facing.e * out, n: mouth.n + facing.n * out, u: mouth.u + facing.u * out };
  }

  const chargeFeedZ = new THREE.Vector3(0, 0, 1), chargeFeedAim = new THREE.Vector3();
  function seatChargeFeed(ball: THREE.Object3D, head: DragonModel['heads'][number], facing: Enu, sin: number, cos: number) {
    chargeFeedAim.set(facing.n * sin - facing.e * cos, facing.u, facing.n * cos + facing.e * sin).normalize();
    const feed = ball.children[2] as THREE.Mesh<THREE.BoxGeometry, THREE.ShaderMaterial>;
    feed.quaternion.setFromUnitVectors(chargeFeedZ, chargeFeedAim);
    feed.position.copy(chargeFeedAim).multiplyScalar(-0.6 * FIREBALL_RADIUS);
    // The ball grows, the depth of the open jaw stays constant.
    const depth = (head.mouth.position.z - head.throat.position.z) * DRAGON_SCALE;
    feed.scale.z = (0.75 * FIREBALL_RADIUS + depth / ball.scale.x) / feed.material.uniforms.uTail.value;
  }
  /**
   * LMB held on the wing: a ball of fire builds at each mouth with a slow, shallow pulse, a short stream of
   * flame from the jaws feeding it (fixed to the ball: no wind blows it about).
   */
  function dragonGather(model: DragonModel, rig: SpiderRig, dt: number, now: number, heading: number, carAlt: number, charge: number) {
    const sin = Math.sin(heading), cos = Math.cos(heading);
    dragonChargeThrob += dt * (3 + 2 * charge);
    // out of nothing in a moment, not popped in whole
    const swell = Math.min(1, 0.25 + (now - dragonChargeAt) / 160);
    fx.altitude = carAlt;
    for (const [index, head] of model.heads.entries()) {
      let ball = dragonChargeBalls[index];
      if (!ball) {
        ball = dragonChargeBalls[index] = fireBall(FIREBALL_RADIUS, 0.21 + index * 0.31);
        ball.children[1].scale.setScalar(FIREBALL_RADIUS * 1.4);
        // (its feed from the jaws: child 2; a fifth of the ball round, its round end 0.6 of the way in)
        const feed = chargeFeed(0.53 + index * 0.27);
        feed.scale.setScalar(FIREBALL_RADIUS * 0.18);
        ball.add(feed);
        scene.add(ball);
      }
      const throb = 1 + (0.012 + 0.018 * charge) * Math.sin(dragonChargeThrob + index * 2.1);
      const scale = DRAGON_FIREBALL_SCALE * dragonGrown(charge) * swell * throb;
      const radius = FIREBALL_RADIUS * scale;
      const at = dragonBallAt(rig, head, heading, radius);
      ball.visible = true;
      ball.scale.setScalar(scale);
      ball.position.set(at.n * sin - at.e * cos, at.u, at.n * cos + at.e * sin);
      seatChargeFeed(ball, head, rig.partEnu(head.mouth, heading, 0, true), sin, cos);
    }
  }

  /** The same balls, on a dragon of the city: it is not the car we sit in, so they are placed out in the world. */
  function cityDragonGather(target: TargetState, model: DragonModel, rig: SpiderRig, here: Position, playerHeading: number, carAlt: number, charge: number) {
    const sin = Math.sin(playerHeading), cos = Math.cos(playerHeading);
    const balls = target.chargeBalls ??= [];
    const throbT = performance.now() / 280;
    const base = target.altitude ?? carAlt;
    fx.altitude = carAlt;
    for (const [index, head] of model.heads.entries()) {
      let ball = balls[index];
      if (!ball) {
        ball = balls[index] = fireBall(FIREBALL_RADIUS, 0.21 + index * 0.31);
        ball.children[1].scale.setScalar(FIREBALL_RADIUS * 1.4);
        const feed = chargeFeed(0.53 + index * 0.27);
        feed.scale.setScalar(FIREBALL_RADIUS * 0.18);
        ball.add(feed);
        scene.add(ball);
      }
      const throb = 1 + (0.012 + 0.018 * charge) * Math.sin(throbT + index * 2.1);
      const scale = DRAGON_FIREBALL_SCALE * dragonGrown(charge) * throb;
      const radius = FIREBALL_RADIUS * scale;
      const at = dragonBallAt(rig, head, target.heading, radius);
      const o = eastNorth(here, offsetPosition(target.position, at.e, at.n));
      ball.visible = true;
      ball.scale.setScalar(scale);
      ball.position.set(o.north * sin - o.east * cos, base + at.u - carAlt, o.north * cos + o.east * sin);
      seatChargeFeed(ball, head, rig.partEnu(head.mouth, target.heading, 0, true), sin, cos);
    }
  }

  /**
   * Three fireballs at once, one from each mouth: the middle one at the sight, the outer two off to either side.
   * `charge` (0…1): how far they were grown first: that much bigger, the blow harder, the blast wider, the reach longer.
   */
  function dragonVolley(model: DragonModel, rig: SpiderRig, now: number, here: Position, heading: number, carAlt: number, charge = 0) {
    const grown = dragonGrown(charge);
    let warhead = DRAGON_FIREBALL;
    if (charge > 0.1) {
      warhead = { ...DRAGON_FIREBALL, damage: Math.round(DRAGON_FIREBALL.damage * (1 + (DRAGON_CHARGE_DAMAGE - 1) * charge)),
        blast: DRAGON_FIREBALL.blast * (1 + (DRAGON_CHARGE_BLAST - 1) * charge) };
      dragonCharges.set(warhead, charge);
    }
    const middle = rig.partEnu(model.heads[1].mouth, heading);
    let aimDir = rig.partEnu(model.heads[1].mouth, heading, 0, true);
    if (aim) {
      const off = eastNorth(here, aim.ground);
      const e = off.east - middle.e, n = off.north - middle.n, u = (aim.altitude ?? map.groundAt(aim.ground) ?? carAlt) - carAlt - middle.u;
      const length = Math.hypot(e, n, u);
      if (length > 1) aimDir = { e: e / length, n: n / length, u: u / length };
    }
    // grown ones are for the ground: with no sight on it (none at all, or out on the open sky) they go
    // down ahead at a slant, not off level into the distance to die out
    if (charge > 0.1 && (!aim || aim.air && !aim.aircraftId) && aimDir.u > -DRAGON_CHARGE_DIVE) {
      const flat = Math.hypot(aimDir.e, aimDir.n) || 1, level = Math.sqrt(1 - DRAGON_CHARGE_DIVE * DRAGON_CHARGE_DIVE);
      aimDir = { e: aimDir.e / flat * level, n: aimDir.n / flat * level, u: -DRAGON_CHARGE_DIVE };
    }
    for (const head of model.heads) {
      // from where it was grown: out in front of the jaws
      const mouth = dragonBallAt(rig, head, heading, FIREBALL_RADIUS * DRAGON_FIREBALL_SCALE * grown);
      // the outer heads: the same line turned out to their own side (+side is the dragon's left)
      const turn = -head.side * DRAGON_FIREBALL_SPREAD;
      const c = Math.cos(turn), s = Math.sin(turn);
      const dir = { e: aimDir.e * c + aimDir.n * s, n: -aimDir.e * s + aimDir.n * c, u: aimDir.u };
      rockets.launchFireball(offsetPosition(here, mouth.e, mouth.n), carAlt + mouth.u, dir, now, warhead,
        // Double the launch speed including the boost from the dragon's forward motion.
        { scale: DRAGON_FIREBALL_SCALE * grown, range: DRAGON_FIREBALL_RANGE * (1 + (DRAGON_CHARGE_RANGE - 1) * charge),
          speed: DRAGON_FIREBALL_SPEED * (1 + (DRAGON_CHARGE_SPEED - 1) * charge) + 2 * Math.max(0, vehicle.speed ?? 0) });
      fx.altitude = carAlt;
      fx.flameJet(here, mouth, { e: mouth.e + dir.e * 40 * grown, n: mouth.n + dir.n * 40 * grown, u: mouth.u + dir.u * 40 * grown }, now, 0.08, 120, 1.2, 4 * grown);
    }
    sceneLayer.onDragonAttack();
    playerShotHandler(false);
    shotHandler('fireball');
  }

  /**
   * A dragon's fireball bursting where it struck (`at`: the blast's centre in the layer's frame): billows of fire
   * as wide as a ball grown `grown` times, cooling to smoke unless a pillar of fire is to rise through them.
   */
  /** A burst where a dragon's fireball struck: how high its middle is (m), if it is drawn. */
  function addFireBurst(point: Position, altitude: number, at: Enu, grown: number, smoke: boolean, now: number) {
    if (!map) return undefined;
    const here = vehicle.position, carAlt = height();
    const burst = new FireBurst(Math.random(), smoke ? 1 : 0);
    scene.add(burst.group);
    // its boom, heard far off: the dragon's balls land a kilometre away
    shotHandler('fireballBlast', point);
    const radius = FIREBALL_RADIUS * DRAGON_FIREBALL_SCALE * grown;
    const burstAltitude = carAlt + at.u + radius * 0.5;
    fireBursts.push({ position: offsetPosition(here, at.e, at.n), altitude: burstAltitude,
      floor: burstAltitude - (map.groundAt(point, altitude) ?? -Infinity), born: now, radius, fx: burst });
    return burstAltitude;
  }

  /** The dragon's fireballs bursting, each where it struck. */
  function updateFireBursts(now: number, here: Position, heading: number, carAlt: number) {
    if (!fireBursts.length) return;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    fireBursts = fireBursts.filter((burst) => {
      const t = (now - burst.born) / FIRE_BURST_MS;
      if (t >= 1) { burst.fx.dispose(); return false; }
      const o = eastNorth(here, burst.position);
      burst.fx.group.position.set(o.north * sin - o.east * cos, burst.altitude - carAlt, o.north * cos + o.east * sin);
      burst.fx.set(burst.radius, Math.max(0, t), burst.floor);
      // its light: a flash, orange, red (as a blast's)
      if (t >= 0) {
        const reach = blastLight(t, fireLightColor);
        const p = burst.fx.group.position, size = Math.min(6, burst.radius);
        glowLights.add(p.x, p.y, p.z, fireLightColor, JUDGMENT_DAY.blast.strength * size, JUDGMENT_DAY.blast.range * Math.sqrt(size) * 1.5 * reach);
      }
      return true;
    });
  }

  /** Charged impacts leave a rising column of fire that turns to smoke from the top down. */
  function updateFirePillars(now: number, here: Position, heading: number, carAlt: number) {
    updateFireBursts(now, here, heading, carAlt);
    if (!firePillars.length && !pillarSmokes.length) return;
    fx.altitude = carAlt;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    pillarSmokes = pillarSmokes.filter((smoke) => {
      const age = now - smoke.born;
      if (age >= smoke.ms) return false;
      if (age < 0) return true;
      // (puffs at a steady beat whatever the frame rate; after a long stall only the last few)
      smoke.next = Math.max(smoke.next, now - smoke.every * 3);
      if (now < smoke.next) return true;
      const o = eastNorth(here, smoke.position);
      // (growing in over its first second, dying down over its second half)
      const strength = (1 - THREE.MathUtils.smoothstep(age, smoke.ms * 0.45, smoke.ms)) * (0.3 + 0.7 * THREE.MathUtils.smoothstep(age, 0, 1100));
      for (; smoke.next <= now; smoke.next += smoke.every) {
        fx.pillarSmoke(here, { e: o.east, n: o.north, u: smoke.altitude - carAlt }, smoke.width, strength, smoke.next, smoke.next - smoke.born < 450);
      }
      return true;
    });
    firePillars = firePillars.filter((pillar) => {
      const flash = pillar.flash;
      // it burns out once the flash it rises out of has gone up into it: nothing left to feed it
      // (one that rose late in a volley stands a little while first)
      const sinkFrom = Math.max(flash.born + FIRE_BURST_MS * FLASH_GONE, pillar.born + DRAGON_PILLAR_RISE_MS + 200);
      const sink = Math.max(0, (now - sinkFrom) / (DRAGON_PILLAR_MS * (1 - DRAGON_PILLAR_STAND)));
      // as the flash shrinks the last of the way into it, thick black smoke starts growing where it was, going up
      // and on after the pillar has gone (it shrinks from 0.32 to 0.72 of its life: see burstReach)
      if (!pillar.smoked && now >= flash.born + FIRE_BURST_MS * 0.6) {
        pillar.smoked = true;
        pillarSmokes.push({ position: pillar.position, altitude: pillar.altitude, born: now, width: pillar.width, next: now,
          ms: PILLAR_SMOKE_MS, every: PILLAR_SMOKE_EVERY_MS });
      }
      if (sink >= PILLAR_GONE) { pillar.fx?.dispose(); return false; }
      // (after the burst's own cloud)
      if (now < pillar.born) return true;
      const rise = Math.min(1, (now - pillar.born) / DRAGON_PILLAR_RISE_MS);
      // (bursting out at once, slowing as it gets up there)
      const height = pillar.height * (1 - Math.pow(1 - rise, 2.5));
      const o = eastNorth(here, pillar.position);
      const foot: Enu = { e: o.east, n: o.north, u: pillar.altitude - carAlt };
      if (!pillar.fx) scene.add((pillar.fx = new FirePillarFx()).group);
      pillar.fx.group.position.set(o.north * sin - o.east * cos, foot.u, o.north * cos + o.east * sin);
      // (its foot just inside the flash's top, going up with it as it goes into the pillar)
      const base = flash.over + flashTop(flash.radius, Math.min(FLASH_GONE, (now - flash.born) / FIRE_BURST_MS)) * 0.85;
      pillar.fx.set(height, pillar.width, rise, sink, base);
      // the column lights the street round it, dying down as it burns out
      glowLights.add(pillar.fx.group.position.x, foot.u + Math.min(height * 0.3, 12), pillar.fx.group.position.z, JUDGMENT_DAY.fire.color,
        2.5 * Math.sqrt(pillar.width) * (1 - sink / PILLAR_GONE) * flicker(now, pillar.born), JUDGMENT_DAY.fire.range * Math.sqrt(pillar.width));
      if (now >= pillar.tickAt) {
        pillar.tickAt = now + DRAGON_PILLAR_TICK_MS;
        dragonStrike({ e: foot.e, n: foot.n, u: foot.u + 1 }, pillar.width * 0.6, DRAGON_PILLAR_DAMAGE, now, here, heading);
      }
      return true;
    });
  }

  function rearVolleyIndex(progress = 0) {
    const elapsed = progress * DRAGON_REAR_MS;
    return elapsed < DRAGON_REAR_ROAR_MS ? Math.floor(elapsed / DRAGON_REAR_VOLLEY_MS) : 0;
  }

  function roarVolley(heads: DragonModel['heads'], rig: SpiderRig, from: Position, altitude: number, heading: number, now: number, launcher: Rockets) {
    for (const head of heads) {
      const direction = rig.partEnu(head.mouth, heading, 0, true);
      const mouth = rig.partEnu(head.mouth, heading, FIREBALL_RADIUS * DRAGON_ROAR_BALL_FLIGHT.scale / DRAGON_SCALE);
      launcher.launchFireball(offsetPosition(from, mouth.e, mouth.n), altitude + mouth.u, direction, now, DRAGON_ROAR_BALL, DRAGON_ROAR_BALL_FLIGHT);
    }
  }

  /** One round of a fire spiral: from each mouth a fireball out along the way that head faces, dipping toward the ground. */
  function spiralRound(model: DragonModel, rig: SpiderRig, from: Position, base: number, heading: number, now: number,
    launcher: Rockets, here: Position, carAlt: number) {
    model.heads.forEach((head, i) => {
      const mouth = rig.partEnu(head.mouth, heading);
      const angle = heading - head.side * DRAGON_SPIRAL_SPLAY;
      const dip = DRAGON_SPIRAL_DIP[i % DRAGON_SPIRAL_DIP.length];
      const flat = Math.cos(dip);
      const dir = { e: Math.sin(angle) * flat, n: Math.cos(angle) * flat, u: Math.sin(dip) };
      launcher.launchFireball(offsetPosition(from, mouth.e, mouth.n), base + mouth.u, dir, now, DRAGON_SPIRAL_BALL,
        { scale: DRAGON_SPIRAL_SCALE, range: DRAGON_SPIRAL_RANGE, speed: DRAGON_SPIRAL_SPEED });
      const at = eastNorth(here, from);
      const origin = { e: at.east + mouth.e, n: at.north + mouth.n, u: base + mouth.u - carAlt };
      fx.altitude = carAlt;
      const throat = rig.partEnu(head.throat, heading);
      fx.flameJet(here, origin, { e: origin.e + dir.e * 30, n: origin.n + dir.n * 30, u: origin.u + dir.u * 30 }, now, 0.06, 120, 1.2, 3, undefined,
        { e: at.east + throat.e, n: at.north + throat.n, u: base + throat.u - carAlt });
    });
  }

  /** The city's dragon turning its fire spiral (the game times it and counts the hits; this draws the fireballs as it goes). */
  function cityDragonSpiral(target: TargetState, here: Position, carAlt: number, now: number) {
    const spiral = target.city?.spiral;
    const model = target.spiderRig?.model as DragonModel | undefined;
    if (!spiral || !target.spiderRig || !model?.dragon) return;
    if (target.spiralSeq !== spiral.seq) {
      target.spiralSeq = spiral.seq;
      target.spiralRound = 0;
      if (metersBetween(here, target.position) < 2500) shotHandler('dragonSpiralRoar', target.position);
    }
    if (spiral.round > (target.spiralRound ?? 0)) {
      target.spiralRound = spiral.round;
      spiralRound(model, target.spiderRig, target.position, target.altitude ?? carAlt, target.heading, now, cityRockets, here, carAlt);
      shotHandler('fireball', target.position);
    }
  }

  /** The fire spiral, a round at a time. */
  function dragonSpiral(model: DragonModel, rig: SpiderRig, now: number, here: Position, heading: number, carAlt: number) {
    const spinning = now - dragonSpiralAt < DRAGON_SPIRAL_MS;
    model.breathe(spinning);
    if (!spinning || now < dragonSpiralNext) return spinning;
    dragonSpiralNext = Math.max(now, dragonSpiralNext + DRAGON_SPIRAL_TICK_MS);
    spiralRound(model, rig, here, carAlt, heading, now, rockets, here, carAlt);
    playerShotHandler(false);
    // the spit's sound every few rounds, not every one
    if (dragonSpiralRound++ % 3 === 0) shotHandler('fireball');
    return true;
  }

  function crushUnderPaw(at: Position, altitude: number, now: number) {
    map.world.destruction?.hit({ at, altitude, radius: DRAGON_SCALE * 1.15, power: 1, arrival: now,
      contact: { kind: 'foot', bottom: altitude - DRAGON_SCALE * 0.6, top: altitude + DRAGON_STEP_HEIGHT } });
  }

  function dragonForefootDust(model: Pick<DragonModel, 'feet'>, rig: SpiderRig, heading: number, here: Position, carAlt: number,
    now: number, position: Position, altitude: number) {
    const offset = eastNorth(here, position);
    fx.altitude = carAlt;
    for (const foot of model.feet.slice(0, 2)) {
      const at = rig.partEnu(foot, heading);
      const e = offset.east + at.e, n = offset.north + at.n;
      const paw = offsetPosition(here, e, n);
      fx.footDustCloud(here, { e, n, u: altitude - carAlt + at.u }, DRAGON_SCALE, now, map.surfaceAt(paw));
      if (model === dragon) crushUnderPaw(paw, altitude + at.u, now);
    }
  }

  function updateDragon(model: DragonModel, rig: SpiderRig, dt: number, now: number, here: Position, heading: number, carAlt: number) {
    if (now >= dragonEchoAt) {
      dragonEchoAt = Infinity;
      stompHandler(DRAGON_TOUCHDOWN_KICK * DRAGON_TOUCHDOWN_ECHO);
    }
    if (now - dragonSpiralAt < DRAGON_SPIRAL_MS + 200) {
      dragonSpiral(model, rig, now, here, heading, carAlt);
      return;
    }
    if (dragonAir) {
      // on the wing: a press spits three fireballs; held, they grow at the mouths first and go when it is let go
      model.breathe(false);
      const growing = dragonChargeAt > -Infinity && now >= dragonChargeAt;
      if (growing && firing) dragonGather(model, rig, dt, now, heading, carAlt, Math.min(1, (now - dragonChargeAt) / DRAGON_CHARGE_MS));
      else if (growing) {
        const charge = Math.min(1, (now - dragonChargeAt) / DRAGON_CHARGE_MS);
        dragonChargeEnd();
        dragonVolleyAt = now + DRAGON_FIREBALL_MS;
        dragonVolley(model, rig, now, here, heading, carAlt, charge);
      } else if (!firing) dragonChargeEnd();
    } else if (dragonChargeAt > -Infinity) dragonChargeEnd();
    model.gather(dragonAir && firing && dragonChargeAt > -Infinity && now >= dragonChargeAt);
    const rear = model.rearState();
    if (rear) {
      // Reared up, all three heads launch a fireball on each beat of the volley.
      if (!dragonRoared) { dragonRoared = true; shotHandler('dragonRearRoar'); stompHandler(1); }
      if (rear.height > 0.6) dragonLanded = false;
      model.breathe(false);
    } else dragonRoared = false;
    const round = rearVolleyIndex(rear?.progress);
    if (round > dragonRearVolley) {
      roarVolley(model.heads, rig, here, carAlt, heading, now, rockets);
      shotHandler('dragonRearVolley');
    }
    dragonRearVolley = round;
    if (!dragonLanded && (rear?.height ?? 0) <= DRAGON_REAR_TOUCHDOWN_HEIGHT) {
      dragonLanded = true;
      stompHandler(DRAGON_TOUCHDOWN_KICK);
      dragonEchoAt = now + DRAGON_TOUCHDOWN_ECHO_MS;
      dragonTouchdownHandler();
      dragonForefootDust(model, rig, heading, here, carAlt, now, here, carAlt);
    }
    const breathing = !dragonAir && !rear && firing && now - dragonDownAt >= DRAGON_HOLD_MS && !model.biteState();
    if (!rear) model.breathe(breathing);
    if (breathing) dragonBreath(model, rig, dt, now, here, heading, carAlt);
    // the jaws close: whatever is between them takes the bite, a wall loses a mouthful
    const bite = model.biteState();
    if (bite && !dragonBiteDone && bite.progress >= DRAGON_BITE_SNAP) {
      dragonBiteDone = true;
      const head = model.heads[bite.index];
      const jaws = rig.partEnu(head.mouth, heading, BITE_INSET);
      const struck = dragonStrike(jaws, DRAGON_BITE_RADIUS, DRAGON_BITE_DAMAGE, now, here, heading, 'bite');
      const train = trainImpactHandler(offsetPosition(here, jaws.e, jaws.n), carAlt + jaws.u, DRAGON_BITE_RADIUS, 'push');
      const back = rig.partEnu(head.head, heading, -0.6);
      const ahead = rig.partEnu(head.mouth, heading);
      const wall = resolveShot(offsetPosition(here, back.e, back.n), carAlt + back.u, offsetPosition(here, ahead.e, ahead.n), carAlt + ahead.u, true, 9, 0);
      fx.altitude = carAlt;
      if (struck || wall || train) {
        const at = wall ? (() => { const d = eastNorth(here, wall.point); return { e: d.east, n: d.north, u: wall.altitude - carAlt }; })() : jaws;
        fx.impact(here, at, { e: back.e - jaws.e, n: back.n - jaws.n, u: 0.6 }, now, { scale: 7 });
        stompHandler(0.8);
      }
    }
    // the tail: every part of it that passes something hits it, once a strike
    const tail = model.tailState();
    if (tail && (tail.under ? tail.progress >= DRAGON_TAIL_HIT[0] && tail.progress <= DRAGON_TAIL_HIT[1] + 0.12
      : tail.progress >= 0.04 && tail.progress <= DRAGON_SWEEP_PEAK + 0.15)) {
      const last = model.tail[model.tail.length - 1];
      const points = model.tail.filter((_, i) => i >= 2).map(segment => rig.partEnu(segment, heading, -(segment.userData.tailReach as number) * 0.5));
      const tip = rig.partEnu(last, heading, -(last.userData.tailReach as number) - 2.4);
      points.push(tip);
      // what it hits goes flying: out from the dragon, and swept on the way the tail swings (under it, ahead)
      const sweep = tail.under ? { e: Math.sin(heading), n: Math.cos(heading) }
        : { e: Math.cos(heading) * tail.side, n: -Math.sin(heading) * tail.side };
      const push = (target: TargetState) => {
        const d = eastNorth(here, target.position);
        const length = Math.hypot(d.east, d.north) || 1;
        const e = d.east / length + sweep.e, n = d.north / length + sweep.n;
        const both = Math.hypot(e, n) || 1;
        return { e: e / both, n: n / both };
      };
      const reach = (tail.under ? 3 : 1.7) * DRAGON_SCALE;
      const struck = sweepHits(points, reach, DRAGON_TAIL_DAMAGE, push, now, here, heading, carAlt);
      const tipAt: ShotPoint = { position: offsetPosition(here, tip.e, tip.n), altitude: carAlt + tip.u };
      if (dragonTailTip) {
        // through walls and over the street furniture it sweeps
        resolveShot(dragonTailTip.position, dragonTailTip.altitude, tipAt.position, tipAt.altitude, true, 10, 0);
        map.knockDown(dragonTailTip.position, tipAt.position, tipAt.altitude, 1.6 * DRAGON_SCALE, 40);
      }
      dragonTailTip = tipAt;
      const ground = map.groundAt(tipAt.position, tipAt.altitude);
      if (ground != null && tipAt.altitude - ground < 3 * DRAGON_SCALE && now - dragonTailDustAt > 70) {
        dragonTailDustAt = now;
        fx.altitude = carAlt;
        fx.stomp(here, { e: tip.e, n: tip.n, u: ground - carAlt }, 9, now, map.surfaceAt(tipAt.position));
      }
      if (struck) stompHandler(1);
    } else if (!tail) dragonTailTip = null;
  }

  /** Three jets in a flat broom on the sight: each head a little to its own side, and drifting on its own. */
  function dragonBreath(model: DragonModel, rig: SpiderRig, dt: number, now: number, here: Position, heading: number, carAlt: number) {
    const tick = now - dragonBreathTick >= DRAGON_FLAME_TICK_MS;
    if (tick) {
      if (now - dragonBreathTick > 350) sceneLayer.onDragonAttack();
      dragonBreathTick = now;
      playerShotHandler(false);
    }
    const ignite = tick && now - lastFlameIgnition >= 120;
    if (ignite) lastFlameIgnition = now;
    const scorchTrees = now - lastTreeScorchAt >= 160;
    if (scorchTrees) lastTreeScorchAt = now;
    const scorch = now - lastFlameScorchAt >= 145;
    if (scorch) lastFlameScorchAt = now;
    playerFlame = 1;
    fx.altitude = carAlt;
    const sight = aim ? eastNorth(here, aim.ground) : null;
    const sightUp = aim ? (aim.altitude ?? map.groundAt(aim.ground) ?? carAlt) - carAlt : 0;
    const sightFlat = sight ? Math.hypot(sight.east, sight.north) || 1 : 1;
    const leftE = sight ? -sight.north / sightFlat : 0, leftN = sight ? sight.east / sightFlat : 0;
    for (const [index, head] of model.heads.entries()) {
      const mouth = rig.partEnu(head.mouth, heading);
      let dir = rig.partEnu(head.mouth, heading, 0, true);
      if (sight) {
        // each mouth at its own spot beside the sight, so the three stay a flat broom instead of meeting on it
        const glance = dragonBreathGlance(head.side, index, rig.seconds);
        const e = sight.east + leftE * glance.side - mouth.e, n = sight.north + leftN * glance.side - mouth.n;
        const u = sightUp + glance.up - mouth.u;
        const length = Math.hypot(e, n, u);
        if (length > 1) dir = { e: e / length, n: n / length, u: u / length };
      }
      const from = offsetPosition(here, mouth.e, mouth.n), fromAlt = carAlt + mouth.u;
      const range = DRAGON_FLAME_RANGE;
      const far = offsetPosition(here, mouth.e + dir.e * range, mouth.n + dir.n * range), farAlt = fromAlt + dir.u * range;
      let reach = range;
      let surface: Enu | undefined;
      let normal: [number, number, number] | undefined;
      let facade: ReturnType<typeof resolveShot> = null;
      const terrain = dir.u < 0 ? map.pickGround(from, fromAlt, far, farAlt, false) : null;
      if (terrain) { reach = terrain.t * range; surface = { e: 0, n: 0, u: 1 }; normal = [0, 1, 0]; }
      // The ground already terminates the jet. Avoid searching tiles beyond it for each head.
      const wall = resolveShot(from, fromAlt, terrain?.point ?? far, terrain?.altitude ?? farAlt, false);
      if (wall) {
        const d = eastNorth(from, wall.point);
        const t = d.east * dir.e + d.north * dir.n + (wall.altitude - fromAlt) * dir.u;
        if (t > 0.3 && t < reach) {
          reach = t;
          normal = wall.normal;
          surface = wall.normal ? { e: wall.normal[0], n: wall.normal[2], u: wall.normal[1] } : { e: -dir.e, n: -dir.n, u: -dir.u };
          facade = wall;
        }
      }
      const trainEnd = offsetPosition(from, dir.e * reach, dir.n * reach);
      const train = resolveTrain(from, fromAlt, trainEnd, fromAlt + dir.u * reach);
      if (train) {
        const d = eastNorth(from, train.point);
        reach = Math.hypot(d.east, d.north, train.altitude - fromAlt);
        surface = { e: -dir.e, n: -dir.n, u: -dir.u };
        facade = null;
        normal = undefined;
      }
      const hitAt: Enu = { e: mouth.e + dir.e * reach, n: mouth.n + dir.n * reach, u: mouth.u + dir.u * reach };
      const end = offsetPosition(here, hitAt.e, hitAt.n), endAlt = carAlt + hitAt.u;
      // fewer, bigger particles than the dinosaur's (the same look, thicker): three jets this long would
      // otherwise overrun the particle pool and lose their far ends
      const arrival = fx.flameJet(here, mouth, hitAt, now, dt, 104 * DINO_GROWTH * 2.6, 0.2, 28, surface, rig.partEnu(head.throat, heading), head.mouth);
      if (tick && train) flameContacts.push({ position: train.point, altitude: train.altitude, arrival: arrival ?? now });
      if (tick && surface && !train && !facade && map.world.destruction) {
        map.world.destruction.hit({ at: end, altitude: endAlt, radius: Math.min(22, 9 + reach * 0.1), power: 0.18, fire: true, arrival: arrival ?? now });
      }
      if (scorchTrees) map.world.scorchTrees(from, fromAlt, end, endAlt, 9 * DINO_GROWTH, map.exaggeration);
      // Only a direct hit on a small house bypasses the window spread. Its own
      // rubble supplies the ground scorch and smoke once the jet gets there.
      const smoke = surface && arrival != null && now >= (breathSmokeAt.get(head) ?? 0);
      const small = facade?.building && (tick || scorch || smoke) ? map.world.smallHouse(facade.building) : undefined;
      const owner = !small && facade?.building && (ignite || scorch) ? map.world.buildingRef?.(facade.building) : undefined;
      if (scorch && !small && normal && arrival != null && !map.wetAt(end)) {
        flameScorches.push({ position: end, altitude: endAlt, normal, size: 40 * DINO_GROWTH, arrival, owner });
      }
      if (facade && tick) {
        if (small) map.world.destruction?.incinerate(small, facade.point, facade.altitude, arrival ?? now);
        else if (ignite && (facade.building || !map.world.destruction)) flameContacts.push({
          position: facade.point, altitude: facade.altitude, from, arrival: arrival ?? now, owner,
        });
      }
      // where it lands it burns: black smoke goes up there a while (a spot every so often, not every frame)
      if (smoke) {
        breathSmokeAt.set(head, now + BREATH_SMOKE_GAP_MS);
        if (!small) pillarSmokes.push({ position: end, altitude: endAlt, born: arrival, width: 40 * DINO_GROWTH, next: arrival,
          ms: BREATH_SMOKE_MS, every: 300 });
      }
      if (!tick) continue;
      // the cone, as wide as it is drawn: whatever it swallows burns
      const inside = (e: number, n: number, u: number, size: number) => {
        const re = e - mouth.e, rn = n - mouth.n, ru = u - mouth.u;
        const t = re * dir.e + rn * dir.n + ru * dir.u;
        if (t < 0.3 || t > reach + size) return false;
        return Math.hypot(re - dir.e * t, rn - dir.n * t, ru - dir.u * t) <= DRAGON_FLAME_CORE_M + t * DRAGON_FLAME_FLARE + size;
      };
      for (const target of targets.values()) {
        if (!canBeHit(target) || target.ufo || target.battle?.team === 'blue') continue;
        const d = eastNorth(here, target.position);
        if (!inside(d.east, d.north, targetLift(target) + 1, target.car.length * 0.35)) continue;
        if (shieldAbsorbs(target, DRAGON_FLAME_DAMAGE, now)) continue;
        targetHitHandler(target.id, DRAGON_FLAME_DAMAGE);
        if (target.sharedHp != null) continue;
        target.hp = Math.max(0, target.hp - DRAGON_FLAME_DAMAGE);
        if (target.hp === 0) { destroyTarget(target, now, here, heading); continue; }
        target.flashUntil = now + 130;
        const fire = vehicleFires.get(target);
        if (fire) fire.until = Math.max(fire.until, now + 2400);
        else vehicleFires.set(target, { until: now + 2400 });
      }
      for (const remote of remotes.values()) {
        const d = eastNorth(here, remote.spec.position);
        if (!inside(d.east, d.north, remote.spec.altitude - carAlt + 1, remote.spec.car.length * 0.35)) continue;
        if (remoteHitHandler(remote.spec.id)) remote.flashUntil = now + 130;
      }
    }
  }

  /** A foot came down: dust under the feet on the ground, cars under any of them flattened. */
  function dragonFootfall(model: DragonModel, rig: SpiderRig, here: Position, heading: number, carAlt: number, now: number) {
    fx.altitude = carAlt;
    let lowest = Infinity;
    const feet = model.feet.map(foot => {
      const at = rig.partEnu(foot, heading);
      lowest = Math.min(lowest, at.u);
      return at;
    });
    for (const at of feet) {
      if (at.u > lowest + 0.6 * DRAGON_SCALE) continue;
      const position = offsetPosition(here, at.e, at.n);
      fx.stomp(here, at, 7, now, map.surfaceAt(position));
      if (!dragonAir) crushUnderPaw(position, carAlt + at.u, now);
      for (const target of targets.values()) {
        if (target.destroyed || !isWheeledCar(target.car.id) || target.fighter || target.ufo) continue;
        if (metersBetween(position, target.position) > 1.4 * DRAGON_SCALE + target.car.length * 0.4) continue;
        const base = target.altitude ?? map.groundAt(target.position, null);
        if (base == null || Math.abs(base - (carAlt + at.u)) > 0.5 * DRAGON_SCALE) continue;
        crushCar(target, base, now);
      }
    }
    stompHandler(1);
  }

  /** All three heads light the street together for seven seconds, then rest for three. */
  function cityDragonLamps(target: TargetState, grounded: boolean, now: number) {
    if (!grounded || night <= 0.02) {
      target.dragonLampsAt = undefined;
      return 0;
    }
    target.dragonLampsAt ??= now;
    const phase = (now - target.dragonLampsAt) % 10_000;
    return night * THREE.MathUtils.smoothstep(Math.min(phase, 7000 - phase), 0, 300);
  }

  /** The portal over a dragon on its way down, and the quake when it lands. */
  function dragonArrival(target: TargetState, here: Position, heading: number, carAlt: number, now: number) {
    const arrival = target.city?.arrival;
    const portal = target.city?.portal;
    if (arrival != null && !target.dragonAnnounced && !target.dragonLanded) {
      const remaining = (DRAGON_LANDS - arrival) * DRAGON_ARRIVAL_MS;
      // Leave room for the slowest voice preset. Skip a late join instead of talking over the roar.
      if (remaining <= 3000 && remaining >= 2600) {
        target.dragonAnnounced = true;
        sceneLayer.onDragonArrival(target.position);
      }
    }
    if (arrival != null && arrival >= DRAGON_LANDS && !target.dragonLanded) {
      target.dragonLanded = true;
      const d = eastNorth(here, target.position);
      fx.altitude = carAlt;
      for (let i = 0; i < 6; i++) {
        const angle = i / 6 * Math.PI * 2;
        fx.stomp(here, { e: d.east + Math.sin(angle) * 6 * DRAGON_SCALE, n: d.north + Math.cos(angle) * 6 * DRAGON_SCALE,
          u: (target.altitude ?? carAlt) - carAlt }, 14, now, map.surfaceAt(target.position));
      }
      if (metersBetween(here, target.position) < 1500) stompHandler(1);
      // down: up on its hind legs, one great roar over the city
      const beast = target.spiderRig?.model as DragonModel | undefined;
      if (beast?.dragon) beast.rearUp();
      if (metersBetween(here, target.position) < 4000) shotHandler('dragonRearRoar', target.position);
    }
    if (!portal || arrival == null || arrival >= DRAGON_PORTAL_SHUT[1]) {
      dropPortal(target);
      return;
    }
    if (arrival < DRAGON_PORTAL_FROM) return;
    // A remote unit can first receive its portal pose after installation.
    if (!target.dragonPortal) scene.add(target.dragonPortal = new DragonPortal(target.root));
    const gate = target.dragonPortal;
    gate.visible = true;
    gate.position.copy(scenePoint(here, portal.position, heading, portal.altitude - carAlt));
    // Tilt the underside towards the player. The dragon crosses the plane through the centre of the torus.
    gate.rotation.set(-0.7, Math.atan2(-gate.position.x, -gate.position.z), 0, 'YXZ');
    gate.update(arrival, now, scene.matrixWorld);
  }

  function dropPortal(target: TargetState) {
    if (!target.dragonPortal) return;
    target.dragonPortal.releaseDragon();
    target.dragonPortal.removeFromParent();
    disposeObject(target.dragonPortal);
    target.dragonPortal = undefined;
  }

  /** A dragon of the city's: three jets from its mouths for a breath, a lunge of one head for a bite. */
  function dragonCityFire(target: TargetState, shot: CityShot, fresh: boolean, here: Position, carAlt: number, now: number, dt: number) {
    const rig = target.spiderRig;
    const model = rig?.model as DragonModel | undefined;
    if (!rig || !model?.dragon || model.rearState()) return;
    const base = target.altitude ?? carAlt;
    if (fresh && shot.kind !== 'tail') sceneLayer.onDragonAttack(target.position);
    if (shot.kind === 'tail') {
      if (!fresh) return;
      const goal = eastNorth(target.position, shot.point);
      const side = Math.sin(Math.atan2(goal.east, goal.north) - target.heading) >= 0 ? 1 : -1;
      model.tailStrike(side);
      shotHandler('dragonTailRoar', target.position);
      return;
    }
    if (shot.kind === 'fireball') {
      if (!fresh) return;
      const charge = shot.charge ?? 0;
      const grown = dragonGrown(charge);
      const rockets = shot.victim === 'player' ? enemyRockets : cityRockets;
      const to = eastNorth(target.position, shot.point);
      for (const head of model.heads) {
        const mouth = dragonBallAt(rig, head, target.heading, FIREBALL_RADIUS * DRAGON_FIREBALL_SCALE * grown);
        const e = to.east - mouth.e, n = to.north - mouth.n, u = shot.altitude - base - mouth.u;
        const length = Math.hypot(e, n, u) || 1;
        const turn = -head.side * DRAGON_FIREBALL_SPREAD;
        const c = Math.cos(turn), s = Math.sin(turn);
        const dir = { e: (e * c + n * s) / length, n: (-e * s + n * c) / length, u: u / length };
        rockets.launchFireball(offsetPosition(target.position, mouth.e, mouth.n), base + mouth.u, dir, now, CITY_TERROR_BALL,
          { scale: DRAGON_FIREBALL_SCALE * grown, range: DRAGON_FIREBALL_RANGE * (1 + (DRAGON_CHARGE_RANGE - 1) * charge),
            speed: DRAGON_FIREBALL_SPEED * (1 + (DRAGON_CHARGE_SPEED - 1) * charge) });
      }
      shotHandler('fireball', target.position);
      return;
    }
    if (shot.kind === 'bite') {
      if (!fresh) return;
      biteAt(model, rig, target.position, target.heading, base, shot.point, shot.altitude);
      return;
    }
    target.flameSoundUntil = now + 90;
    fx.altitude = carAlt;
    const from0 = eastNorth(here, target.position);
    const to = eastNorth(here, shot.point);
    const de = to.east - from0.east, dn = to.north - from0.north;
    const flat = Math.hypot(de, dn) || 1;
    for (const [index, head] of model.heads.entries()) {
      const mouth = rig.partEnu(head.mouth, target.heading);
      const origin: Enu = { e: from0.east + mouth.e, n: from0.north + mouth.n, u: base + mouth.u - carAlt };
      // The turning neck trails the sight. Aim each stream at its own patch of
      // ground, otherwise a moving jaw can leave the fire hanging above the hit.
      const glance = dragonBreathGlance(head.side, index, rig.seconds);
      const e = -dn / flat * glance.side, n = de / flat * glance.side;
      const ground = map.groundAt(offsetPosition(shot.point, e, n), null);
      const landed = ground != null && Math.abs(ground - shot.altitude) < 4;
      const end = { e: to.east + e, n: to.north + n, u: (landed ? ground : shot.altitude + glance.up) - carAlt };
      const throat = rig.partEnu(head.throat, target.heading);
      fx.flameJet(here, origin, end,
        now, dt, DINO_JET_SPEED * 1.3, DINO_JET_POWER * 0.5, DINO_JET_WIDTH * 1.8 * Math.sqrt(2), landed ? { e: 0, n: 0, u: 1 } : undefined,
        { e: from0.east + throat.e, n: from0.north + throat.n, u: base + throat.u - carAlt }, head.mouth);
    }
    if (!fresh) return;
    const mouth = rig.partEnu(model.heads[1].mouth, target.heading);
    const from = offsetPosition(target.position, mouth.e, mouth.n), fromAlt = base + mouth.u;
    const offset = eastNorth(from, shot.point);
    const length = Math.hypot(offset.east, offset.north, shot.altitude - fromAlt) || 1;
    const probe = offsetPosition(shot.point, offset.east / length * 0.8, offset.north / length * 0.8);
    const probeAlt = shot.altitude + (shot.altitude - fromAlt) / length * 0.8;
    map.world.scorchTrees(from, fromAlt, shot.point, shot.altitude, 9 * DINO_GROWTH, map.exaggeration);
    const wall = map.raycastBuildings(from, fromAlt, probe, probeAlt, false);
    if (wall?.normal) {
      igniteFacade(wall.point, wall.altitude, from, now, true);
      map.markFlameScorch(wall.point, wall.altitude, wall.normal, 20 * DINO_GROWTH);
    } else if (!map.wetAt(shot.point)) map.markFlameScorch(shot.point, shot.altitude, [0, 1, 0], 16 * DINO_GROWTH);
    for (const other of targets.values()) {
      if (other.destroyed || !isWheeledCar(other.car.id) || metersBetween(other.position, shot.point) > 10) continue;
      const old = vehicleFires.get(other);
      vehicleFires.set(other, { until: now + 8500, nextDamage: old?.nextDamage ?? now + 750 });
    }
  }

  function robotContact(target: TargetState) {
    const voice = robotVoiceFor(target.car.id);
    if (voice) sceneLayer.onRobotContact(voice, target.position);
  }

  function cityFire(target: TargetState, here: Position, carAlt: number, now: number, dt: number) {
    const shot = target.city?.shot ?? target.battleBreath;
    if (!shot) return;
    const id = target.car.id;
    const fresh = target.lastCityShot !== shot.seq;
    const eyes = id === DINO_ID && shot.kind === 'eyes';
    const dragonShot = id === DRAGON_ID;
    if (!fresh && (id !== DINO_ID && !dragonShot || eyes || now >= (target.cityBreathUntil ?? 0))) return;
    if (metersBetween(here, target.position) > (dragonShot ? DRAGON_VOLLEY_RANGE : 370)) {
      if (dragonShot) target.lastCityShot = shot.seq;
      return;
    }
    if (fresh) robotContact(target);
    // the T-rex's roar before it charges (heard, not drawn), and what its charge runs down (its feet do the rest)
    if (shot.kind === 'rocket' && fresh && target.rig && !target.enemySalvo) {
      target.lastCityShot = shot.seq;
      target.enemySalvo = { next: now + 160, remaining: 1, position: shot.point, altitude: shot.altitude };
      target.rocketPoseUntil = now + 390 + MECH_SALVO_STEP_MS;
      return;
    }
    if (shot.kind === 'mine' && fresh) {
      target.lastCityShot = shot.seq;
      plantMine(shot.point, shot.altitude, { e: 0, n: 0, u: 1 }, now, true);
      return;
    }
    if (shot.kind === 'roar' || shot.kind === 'ram' || shot.kind === 'slam') {
      if (fresh) {
        target.lastCityShot = shot.seq;
        // (and roars with its jaws open, stamping: each stamp shakes the ground)
        if (shot.kind === 'roar') {
          shotHandler('roar', target.position);
          target.rig?.startDinoRoar();
          target.rig?.stampDino(DINO_ROAR_STAMPS.count, DINO_ROAR_STAMPS.seconds);
        }
      }
      return;
    }
    if (fresh) {
      target.lastCityShot = shot.seq;
      if (id === DINO_ID) target.cityBreathUntil = eyes ? 0 : now + 180;
      if (dragonShot) target.cityBreathUntil = shot.kind == null ? now + 560 : 0;
    }
    if (dragonShot) { dragonCityFire(target, shot, fresh, here, carAlt, now, dt); return; }
    const base = target.altitude ?? carAlt;
    if (target.wormRig) {
      const mouth = target.wormRig.mouth(target.heading);
      const from = offsetPosition(target.position, mouth.at.e, mouth.at.n);
      const fromAlt = base + mouth.at.u;
      const to = eastNorth(from, shot.point);
      const length = Math.hypot(to.east, to.north, shot.altitude - fromAlt);
      if (length < 0.1) return;
      target.cityBreathUntil = now + 450;
      if ((target.city?.worm?.peek ?? 0) > 0.5) {
        cityRockets.lobFireball(from, fromAlt, { position: shot.point, altitude: shot.altitude }, now, WORM_FIREBALL, { scale: WORM_FIREBALL_SCALE * 0.8, round: true });
        shotHandler('fireball', from);
        return;
      }
      cityRockets.launchFireball(from, fromAlt, { e: to.east / length, n: to.north / length, u: (shot.altitude - fromAlt) / length }, now,
        WORM_FIREBALL, { scale: WORM_FIREBALL_SCALE * 0.8, range: Math.max(200, length + 40), speed: WORM_FIREBALL_SPEED * 0.8, round: true });
      shotHandler('fireball', from);
      return;
    }
    const muzzle = target.rig?.model.mgMuzzles[0];
    const mouth = target.spiderRig?.model.root.getObjectByName('lizard-fire-exit');
    const at = id === LIZARD_ID && mouth && target.spiderRig ? target.spiderRig.partEnu(mouth, target.heading)
      : target.rig && muzzle ? target.rig.muzzleEnu(muzzle, target.heading, 'body')
      : target.spiderRig?.model.guns.length ? target.spiderRig.muzzle(0, target.heading)
      : { e: 0, n: 0, u: 2 };
    const from = offsetPosition(target.position, at.e, at.n);
    const fromAlt = base + at.u;
    const offset = eastNorth(from, shot.point);
    const length = Math.hypot(offset.east, offset.north, shot.altitude - fromAlt);
    if (length < 0.1) return;
    fx.altitude = carAlt;
    const start = eastNorth(here, from), end = eastNorth(here, shot.point);
    const origin = { e: start.east, n: start.north, u: fromAlt - carAlt };
    const impact = { e: end.east, n: end.north, u: shot.altitude - carAlt };
    if (eyes && target.rig?.model.dino) {
      const rig = target.rig;
      const pulses = target.laserPulses ??= createLaserPulses(scene);
      rig.model.dino!.eyes.forEach((eye, index) => {
        const nozzle = rig.muzzleEnu(eye, target.heading, 'body');
        pulses[index].pulse = { from: { position: offsetPosition(target.position, nozzle.e, nozzle.n), altitude: base + nozzle.u },
          to: { position: shot.point, altitude: shot.altitude }, firedAt: now, width: 4 * DINO_GROWTH };
      });
      if (laserScorches.length >= 48) laserScorches.shift();
      const startsAt = now + LASER_PULSE_TRAVEL_MS;
      if (!shot.victim && intoWater(shot.point, shot.altitude)) waterStrike(shot.point, 1.2, startsAt);
      else laserScorches.push({ position: shot.point, altitude: shot.altitude, startsAt, until: startsAt + 5000,
        outward: { e: -offset.east / length, n: -offset.north / length } });
      return;
    }
    if (id === LIZARD_ID) {
      cityRockets.launchFireball(from, fromAlt, { e: offset.east / length, n: offset.north / length, u: (shot.altitude - fromAlt) / length }, now, LIZARD_FIREBALL);
      shotHandler('fireball', from);
      return;
    }
    const probe = offsetPosition(shot.point, offset.east / length * 0.8, offset.north / length * 0.8);
    const probeAlt = shot.altitude + (shot.altitude - fromAlt) / length * 0.8;
    // the spider shoots from its eyes, as the T-rex does (a web is still thrown from its gun)
    const spiderEyes = id === SPIDER_ID && shot.kind !== 'web' ? target.spiderRig?.model.eyeLamps : undefined;
    if (spiderEyes && target.spiderRig) {
      const rig = target.spiderRig;
      const pulses = target.laserPulses ??= createLaserPulses(scene);
      spiderEyes.forEach((eye, index) => {
        const nozzle = rig.partEnu(eye, target.heading);
        pulses[index].pulse = { from: { position: offsetPosition(target.position, nozzle.e, nozzle.n), altitude: base + nozzle.u },
          to: { position: shot.point, altitude: shot.altitude }, firedAt: now, width: 1.3 };
      });
      if (laserScorches.length >= 48) laserScorches.shift();
      const startsAt = now + LASER_PULSE_TRAVEL_MS;
      // the water takes no burn: a beam into it only splashes
      if (!shot.victim && intoWater(shot.point, shot.altitude)) waterStrike(shot.point, 0.6, startsAt);
      else laserScorches.push({ position: shot.point, altitude: shot.altitude, startsAt, until: startsAt + 3000,
        outward: { e: -offset.east / length, n: -offset.north / length } });
      shotHandler('laserEyes', target.position, target.car.mass);
      map.raycastBuildings(from, fromAlt, probe, probeAlt, true);
      return;
    }
    // mechs and the tracked tank shoot the lasers they carry; the battle tank fires its shell
    if ((id === MECH_ID || id === TANK_ID || id === HUNTER_ID) && target.rig) {
      const rig = target.rig;
      const tank = id === TANK_ID || id === HUNTER_ID;
      const pulses = target.laserPulses ??= createLaserPulses(scene);
      const dir = { e: offset.east / length, n: offset.north / length, u: (shot.altitude - fromAlt) / length };
      rig.model.mgMuzzles.forEach((muzzle, index) => {
        const pulse = pulses[index];
        if (!pulse) return;
        const nozzle = rig.muzzleEnu(muzzle, target.heading, 'body');
        pulse.pulse = {
          from: { position: offsetPosition(target.position, nozzle.e, nozzle.n), altitude: base + nozzle.u },
          to: { position: shot.point, altitude: shot.altitude },
          firedAt: now, width: tank ? 2 : undefined,
        };
        const muzzleEn = eastNorth(here, offsetPosition(target.position, nozzle.e, nozzle.n));
        fx.laserFlash(here, { e: muzzleEn.east + dir.e * 0.15, n: muzzleEn.north + dir.n * 0.15, u: base + nozzle.u - carAlt + dir.u * 0.15 }, tank ? 2.2 : 1.1, now);
      });
      if (laserScorches.length >= 48) laserScorches.shift();
      const startsAt = now + LASER_PULSE_TRAVEL_MS;
      if (!shot.victim && intoWater(shot.point, shot.altitude)) waterStrike(shot.point, tank ? 0.7 : 0.45, startsAt);
      else laserScorches.push({
        position: shot.point, altitude: shot.altitude, startsAt, until: startsAt + 2500,
        outward: { e: -dir.e, n: -dir.n }, size: tank ? 0.7 : 0.45,
      });
      shotHandler(tank ? 'tankLaser' : 'laser', target.position, target.car.mass);
      map.world.scorchTrees(from, fromAlt, shot.point, shot.altitude, tank ? 1.4 : 1, map.exaggeration);
      map.raycastBuildings(from, fromAlt, probe, probeAlt, true);
      return;
    }
    if (id === BATTLE_TANK_ID && shot.kind === 'mg' && target.rig) {
      const dir = { e: offset.east / length, n: offset.north / length, u: (shot.altitude - fromAlt) / length };
      fx.muzzle(here, origin, dir, now);
      fx.tracer(here, origin, impact, now);
      shotHandler('gun', target.position, target.car.mass);
      return;
    }
    if (id === BATTLE_TANK_ID && target.rig) {
      const dir = { e: offset.east / length, n: offset.north / length, u: (shot.altitude - fromAlt) / length };
      target.rig.kick(0);
      const muzzleAt = offsetPosition(target.position, at.e, at.n);
      fx.cannonBlast(here, origin, dir, (map.groundAt(muzzleAt) ?? base) - carAlt, now,
        map.pavedAt(muzzleAt) ? 'paved' : map.surfaceAt(muzzleAt));
      const flight = fx.shell(here, origin, impact, now, SHELL_SPEED);
      shotHandler('heavyCannon', target.position, target.car.mass);
      // into the water: only a splash
      if (!shot.victim && intoWater(shot.point, shot.altitude)) {
        waterStrike(shot.point, 1.5, now + flight);
        return;
      }
      fx.explosion(here, { e: impact.e - dir.e * 0.8, n: impact.n - dir.n * 0.8, u: impact.u - dir.u * 0.8 + 0.2 },
        1.5, now + flight, true, false, impact.u);
      window.setTimeout(() => shotHandler('impact', shot.point), flight);
      return;
    }
    if (id !== DINO_ID) {
      fx.tracer(here, origin, impact, now);
      // (a web is a thread thrown, not a shot: it marks nothing)
      if (shot.kind === 'web') return;
      if (id === SPIDER_ID) {
        shotHandler('gun', target.position, target.car.mass);
        map.raycastBuildings(from, fromAlt, probe, probeAlt, true);
      }
      return;
    }
    // Sample the animated mouth on each frame of the burst so it follows the head.
    target.flameSoundUntil = now + 90;
    const arrival = fx.flameJet(here, origin, impact, now, dt, DINO_JET_SPEED, DINO_JET_POWER * 0.8, TREX_JET_WIDTH, undefined, origin);
    if (!fresh) return;
    map.world.scorchTrees(from, fromAlt, shot.point, shot.altitude, 5 * DINO_GROWTH, map.exaggeration);
    const wall = map.raycastBuildings(from, fromAlt, probe, probeAlt, false);
    if (wall?.normal) {
      igniteFacade(wall.point, wall.altitude, from, now, true);
      map.markFlameScorch(wall.point, wall.altitude, wall.normal, 11 * DINO_GROWTH);
    } else if (arrival != null && !map.wetAt(shot.point)) map.markFlameScorch(shot.point, shot.altitude, [0, 1, 0], 8 * DINO_GROWTH);
    for (const other of targets.values()) {
      if (other.destroyed || !isWheeledCar(other.car.id)) continue;
      const byImpact = metersBetween(other.position, shot.point) < 4;
      const byDino = metersBetween(other.position, target.position) < 26 * DINO_GROWTH;
      if (!byImpact && !byDino) continue;
      const ground = other.altitude ?? map.groundAt(other.position, base);
      if (ground == null) continue;
      if (!(byImpact && Math.abs(ground - shot.altitude) < 4) && !(byDino && Math.abs(ground - base) <= 5)) continue;
      const old = vehicleFires.get(other);
      vehicleFires.set(other, { until: now + 8500, nextDamage: old?.nextDamage ?? now + 750 });
    }
  }

  function cityCivilianTargets() {
    return [...targets.values()].filter(target => !target.destroyed && isWheeledCar(target.car.id)
      && !target.battle && !isEmergencyResponse(target.id)).map(target => ({
      id: target.id, position: target.position, altitude: (target.altitude ?? map.groundAt(target.position) ?? height()) + 1.15,
    }));
  }

  function ufoCityTarget(near: Position) {
    let car: TargetState | undefined;
    let best = 36;
    for (const target of targets.values()) {
      if (target.ufo || !canBeHit(target)) continue;
      const d = eastNorth(near, target.position);
      const distance = Math.hypot(d.east, d.north);
      if (distance < best) { car = target; best = distance; }
    }
    if (car) {
      const aim = saucerTarget(car);
      return { position: [...aim.position] as Position, altitude: aim.altitude };
    }
    const house = map.fireFacadesNear(near, 55, 1);
    return house ? { position: house.middle, altitude: house.top } : null;
  }

  /** One short discharge. Measure to the actual hull, including a giant's head and raised limbs. */
  function strikeLightning(point: Position, altitude: number, player = false) {
    const now = performance.now(), here = vehicle.position, base = height();
    fx.altitude = base;
    fx.sphericalShockwave(point, altitude, LIGHTNING_RADIUS, now);
    shotHandler('impact', point);
    const touches = (position: Position, floor: number, car: Car, yaw: number, pitch: number, roll: number, rig?: HitRig) => {
      const d = eastNorth(position, point), up = altitude - floor;
      if (Math.hypot(d.east, d.north) > LIGHTNING_RADIUS + car.length) return false;
      const distance = hullDistance(car.id, { e: d.east, n: d.north, u: up }, yaw, pitch, roll, rig);
      return (distance ?? Math.hypot(d.east, d.north, up - 1)) <= LIGHTNING_RADIUS;
    };
    for (const target of targets.values()) {
      if (!canBeHit(target) || stillArriving(target.city) || target.ufo?.hidden || target.ufo && !player
        || player && target.battle?.team === 'blue') continue;
      const at = carried?.id === target.id ? carried.position : target.position;
      if (target.ufo) {
        const d = eastNorth(at, point);
        if (ufoHullDistance(d.east, d.north, altitude - target.ufo.altitude) > LIGHTNING_RADIUS) continue;
      } else if (!touches(at, base + targetLift(target), target.car, target.heading,
        target.fighter?.pitch ?? target.city?.pitch ?? 0, target.fighter?.roll ?? 0, rigOf(target))) continue;
      if (shieldAbsorbs(target, LIGHTNING_DAMAGE, now, player)) continue;
      if (player) targetHitHandler(target.id, LIGHTNING_DAMAGE, true);
      if (target.sharedHp == null) {
        target.hp = Math.max(0, target.hp - LIGHTNING_DAMAGE);
        if (!target.hp) { destroyTarget(target, now, here, vehicle.heading, player, point); continue; }
      } else if (!player) continue;
      shock(target.id);
    }
    if (player) for (const remote of remotes.values()) {
      const s = remote.spec;
      if (touches(s.position, s.altitude, s.car, s.heading, s.pitch, s.roll, rigOf(remote))
        && remoteHitHandler(s.id, true) && !s.walker?.shield) shock(s.id);
    }
    return !player && touches(here, base, currentCar, vehicle.heading, pitch(), roll(), mech ?? spider ?? worm ?? undefined);
  }

  /** A car thrown down by the invader still crashes and burns. */
  function strikeUfo(point: Position, bottom: number, top: number, radius: number, player = false) {
    const now = performance.now();
    const here = vehicle.position;
    const carAlt = height();
    map.world.scorchTrees(point, bottom, point, top, radius, map.exaggeration);
    fx.altitude = carAlt;
    const d = eastNorth(here, point);
    // into the water: only a splash
    if (intoWater(point, bottom)) waterStrike(point, radius / 5, now);
    else {
      fx.explosion(here, { e: d.east, n: d.north, u: bottom - carAlt + 1 }, radius / 5, now, true, radius > 10, bottom - carAlt + 0.09);
      if (radius > 10) markGround(point, bottom, 2, 7);
      shotHandler('impact', point);
    }

    const houses = new Set<string>();
    for (let i = 0; i < 7; i++) {
      const angle = i * Math.PI / 3;
      const reach = i === 0 ? 0 : radius * 0.72;
      const sample = offsetPosition(point, reach * Math.cos(angle), reach * Math.sin(angle));
      const house = map.fireFacadesNear(sample, Math.max(14, radius), player && map.world.destruction ? 'building' : 36);
      if (!house || houses.has(house.middle.join())) continue;
      houses.add(house.middle.join());
      const rooftop = map.world.roofAt(sample[0], sample[1], map.exaggeration);
      const nearHouse = metersBetween(point, house.middle) < radius + 6;
      if (rooftop != null && (rooftop < top + 2 || radius <= 10) || nearHouse && house.crest < top) {
        const position = rooftop != null ? sample : house.middle;
        const altitude = rooftop ?? map.world.roofAt(position[0], position[1], map.exaggeration) ?? house.top;
        const key = house.middle.map(value => value.toFixed(5)).join(',');
        const old = roofFires.get(key);
        const until = now + (player ? 90_000 : 55_000);
        let response = old?.response;
        if (player && !response) {
          const outward = eastNorth(house.middle, here);
          const length = Math.hypot(outward.east, outward.north) || 1;
          response = {
            house: key, started: now, windows: 1, roof: true,
            pane: { at: position, altitude, oe: outward.east / length, on: outward.north / length },
          };
        }
        if (old) { old.until = Math.max(old.until, until); old.response = response; }
        else {
          if (roofFires.size >= 24) roofFires.delete(roofFires.keys().next().value!);
          roofFires.set(key, { position, altitude, until, response, building: house.structure });
        }
      }
      const panes = house.panes.filter(pane => {
        const delta = eastNorth(point, pane.at);
        return pane.altitude <= top && Math.hypot(delta.east, delta.north) <= radius;
      }).slice(0, 5);
      const first = panes[0];
      if (!first) continue;
      if (house.structure) {
        for (const pane of panes) windowFires.igniteBuilding(house, pane.at, pane.altitude, now);
        continue;
      }
      windowFires.ignite(panes as FirePaneSpec[], first.at, first.altitude, now, true, house.middle.map(value => value.toFixed(5)).join(','), player);
      for (const pane of panes.slice(1)) windowFires.hit(pane.at, pane.altitude, now, true, player);
    }
    pushFires();
    for (const target of targets.values()) {
      if ((target.ufo && !player) || !canBeHit(target) || player && target.battle?.team === 'blue') continue;
      const delta = eastNorth(point, target.position);
      const altitude = targetLift(target) + carAlt + (target.ufo ? 0 : 1);
      if (target.ufo) {
        const nearestAltitude = Math.max(bottom, Math.min(top, altitude));
        if (ufoHullDistance(delta.east, delta.north, nearestAltitude - altitude) > radius) continue;
      } else if (Math.hypot(delta.east, delta.north) > radius || altitude < bottom - 2 || altitude > top) continue;
      const damage = radius > 10 ? 620 : 330;
      if (shieldAbsorbs(target, damage, now, player)) continue;
      if (player) targetHitHandler(target.id, damage);
      if (target.sharedHp != null) continue;
      target.hp = Math.max(0, target.hp - damage);
      if (target.hp === 0) destroyTarget(target, now, here, vehicle.heading, player, point);
      else {
        target.flashUntil = now + 200;
        if (!target.ufo) vehicleFires.set(target, { until: now + 8000, nextDamage: now + 750 });
      }
    }
    if (player) for (const remote of remotes.values()) {
      const up = remote.spec.altitude + (remote.spec.car.id === SAUCER_ID ? SAUCER_HULL_LIFT : 1);
      if (up >= bottom - 2 && up <= top && metersBetween(point, remote.spec.position) <= radius
          && remoteHitHandler(remote.spec.id)) remote.flashUntil = now + 200;
    }
  }

  function renderLightning(model: ReturnType<typeof buildUfo>, bolts: readonly BallLightning[],
    here: Position, heading: number, carAlt: number, offset: THREE.Vector3, now: number) {
    model.lightning.forEach((mesh, i) => {
      const ball = bolts[i];
      mesh.visible = ball != null;
      if (!ball) return;
      mesh.position.copy(scenePoint(here, ball.position, heading, ball.altitude - carAlt)).sub(offset);
      mesh.rotation.set(now * 0.007, now * 0.004 + ball.phase, now * 0.005);
      mesh.scale.setScalar(ball.diameter);
    });
  }

  function saucerTarget(target: TargetState) {
    // a beast or a mech: at its body, as the rockets' lock
    if (bodyAim(target, performance.now())) return lockPoint(target);
    return { position: target.position, altitude: height() + targetLift(target) + (target.ufo ? 0 : 1.3) };
  }

  function fireLightning() {
    const now = performance.now();
    if (!saucer || !map || !aim || now < lightningReload || playerLightning.length >= saucer.lightning.length) return false;
    const here = vehicle.position, alt = height();
    const sight = { position: aim.ground, altitude: aim.altitude ?? map.groundAt(aim.ground) ?? alt };
    let lock = aim.aircraftId;
    let goal = sight;
    if (!lock) {
      const ray = eastNorth(here, sight.position);
      const rayUp = sight.altitude - alt;
      const rayLength = Math.hypot(ray.east, ray.north, rayUp) || 1;
      let best = Infinity;
      for (const target of targets.values()) {
        if (!canBeHit(target) || target.battle?.team === 'blue') continue;
        const candidate = saucerTarget(target);
        const d = eastNorth(here, candidate.position), up = candidate.altitude - alt;
        const distance = Math.hypot(d.east, d.north, up);
        if (distance < 5 || distance > 410) continue;
        const along = (d.east * ray.east + d.north * ray.north + up * rayUp) / rayLength;
        const miss = Math.sqrt(Math.max(0, distance * distance - along * along));
        const near = lightningDistance(sight, candidate);
        if (near > 12 && (aim.wall || along < 0 || miss > 9 + along * 0.22 || distance > rayLength + 80)) continue;
        if (map.world.raycastBuildings(here, alt, candidate.position, candidate.altitude, map.exaggeration)) continue;
        const score = Math.min(near, miss + 5 + Math.abs(rayLength - along) * 0.14);
        if (score < best) { best = score; lock = target.id; goal = candidate; }
      }
    }
    if (!lock && !aim.wall) {
      const house = map.fireFacadesNear(sight.position, 36, 1);
      if (house && metersBetween(here, house.middle) < 380) goal = { position: house.middle, altitude: house.top };
    }
    const d = eastNorth(here, goal.position);
    const horizontal = Math.hypot(d.east, d.north);
    const length = Math.hypot(horizontal, goal.altitude - alt) || 1;
    const origin = offsetPosition(here, d.east / (horizontal || 1) * Math.min(10, horizontal * 0.25),
      d.north / (horizontal || 1) * Math.min(10, horizontal * 0.25));
    const launchSpeed = SAUCER_LIGHTNING_SPEED * 0.77;
    playerLightning.push({ position: origin, altitude: alt + 1, diameter: SAUCER_LIGHTNING_DIAMETER * (1 + Math.random()), age: 0, lock,
      velocity: { e: d.east / length * launchSpeed, n: d.north / length * launchSpeed, u: (goal.altitude - alt) / length * launchSpeed },
      phase: Math.random() * Math.PI * 2, target: goal, coasting: false });
    lightningReload = now + 450;
    shotHandler('bolt');
    return true;
  }

  function updatePlayerSaucer(dt: number, now: number, here: Position, carAlt: number, heading: number) {
    if (!saucer) return;
    const terrain = map.groundAt(here, carAlt) ?? map.waterLevelAt(here) ?? carAlt;
    const roof = map.world.roofAt(here[0], here[1], map.exaggeration);
    const surface = saucerBeamSurface(terrain, roof, carAlt);
    const beam = firing && carAlt - surface > 0.65;
    // the beam no longer burns: it takes a car up (the game's TractorBeam)
    saucer.update(now, surface - carAlt - SAUCER_HULL_LIFT, beam ? 'beam' : 'hover', false, carried != null);
    // the cloak: the hull (its beam too) flickers out under the field's interference
    saucer.setGlitch(playerGlitch, now);
    saucer.hull.visible = playerShown;
    if (!playerShown) saucer.beam.visible = false;
    playerLightning = playerLightning.filter(ball => {
      ball.age += dt;
      if (ball.age > 15 || !ball.target) return false;
      const locked = ball.lock ? targets.get(ball.lock) : null;
      // (a cloaked saucer is lost: the bolt goes on to where it was aimed)
      const target = locked && canBeHit(locked) && !locked.ufo?.hidden ? saucerTarget(locked) : ball.target;
      if (locked?.fighter && ball.age > 6) ball.coasting = true;
      const step = advanceLightning(ball, target, dt, SAUCER_LIGHTNING_SPEED);
      const contact = lightningContact(ball, step, target, Math.min(LIGHTNING_RADIUS - 1, ball.diameter / 2));
      const next = contact ?? step;
      const wall = map.raycastBuildings(ball.position, ball.altitude, next.position, next.altitude);
      const floor = map.groundAt(next.position, next.altitude);
      const d = eastNorth(target.position, next.position);
      const hitsHull = locked?.ufo && ufoHullDistance(d.east, d.north, next.altitude - target.altitude) <= Math.min(LIGHTNING_RADIUS, ball.diameter / 2);
      const hit = wall ? { position: wall.point, altitude: wall.altitude } : (floor != null && next.altitude <= floor ? { position: next.position, altitude: floor }
        : hitsHull || contact ? next : null);
      if (hit) {
        strikeLightning(hit.position, hit.altitude, true);
        return false;
      }
      ball.position = next.position;
      ball.altitude = next.altitude;
      return true;
    });
    renderLightning(saucer, playerLightning, here, heading, carAlt, new THREE.Vector3(0, SAUCER_HULL_LIFT, 0), now);
  }

  /** A rocket went off: a blast, and every car within its reach hurt (the nearer, the worse). */
  /** RMB on the lizard: a mine under its belly, flat on the ground or a roof, stuck to a wall it climbs. */
  function plantMine(point: Position, altitude: number, normal: Enu, now: number, hostile = false) {
    if (!map) return;
    const { group, lamp } = mineMesh();
    scene.add(group);
    mines.push({ group, lamp, point: [...point] as Position, altitude, normal, placedAt: now, hostile,
      blowAt: hostile ? now + CITY_MINE_MS : undefined });
    shotHandler('mine', point);
  }

  function layMine() {
    if (currentCar.id !== LIZARD_ID || !map || mines.filter(m => !m.hostile).length >= MINE_LIMIT) return false;
    const carAlt = height(), h = vehicle.heading;
    const onWall = Math.abs(pitch()) > 0.8;
    const reach = 0.77;
    const point: Position = onWall ? offsetPosition(vehicle.position, Math.sin(h) * reach, Math.cos(h) * reach) : [...vehicle.position];
    const normal: Enu = onWall ? { e: -Math.sin(h), n: -Math.cos(h), u: 0 } : { e: 0, n: 0, u: 1 };
    plantMine(point, onWall ? carAlt + 0.5 : carAlt, normal, performance.now());
    return true;
  }

  /** A mine goes off: the blast (damage, a scorched wall or ground), then fire on whatever burns round it. */
  function blowMine(mine: Mine, now: number) {
    scene.remove(mine.group);
    if (!map) return;
    const came: ShotPoint = { position: offsetPosition(mine.point, mine.normal.e * 2, mine.normal.n * 2), altitude: mine.altitude + mine.normal.u * 2 };
    if (mine.hostile) {
      // CityPatrol resolves this hit. Never credit the player or deal the damage twice.
      showRocketExplosion(mine.point, mine.altitude, 'ground', came, 1.6, now);
      return;
    }
    const onWall = mine.normal.u < 0.5;
    rocketBlast(mine.point, mine.altitude, onWall ? 'wall' : 'ground', LIZARD_MINE, came);
    map.world.scorchTrees(came.position, came.altitude, mine.point, mine.altitude, LIZARD_MINE.blast * 0.7, map.exaggeration);
    for (const target of targets.values()) {
      if (!canBeHit(target) || target.ufo || target.fighter || shielded(target, now) || metersBetween(target.position, mine.point) > LIZARD_MINE.blast) continue;
      const fire = vehicleFires.get(target);
      if (fire) fire.until = Math.max(fire.until, now + 4000);
      else vehicleFires.set(target, { until: now + 4000 });
    }
    if (!onWall && !map.world.destruction) {
      const house = map.fireFacadesNear(mine.point, LIZARD_MINE.blast + 3, 1);
      if (house) igniteFacade(house.middle, Math.min(house.top, mine.altitude + 3), mine.point, now, true, true);
    }
  }

  /** Double RMB on the lizard: every mine goes off, oldest first, one after another. */
  function detonateMines() {
    const now = performance.now();
    let next = now;
    for (const mine of mines) {
      if (mine.blowAt != null) continue;
      mine.blowAt = next;
      next += MINE_CHAIN_MS;
    }
  }

  /** A shot coming down at `point`, `altitude` falls into the water there (not onto a bridge or a boat over it). */
  function intoWater(point: Position, altitude: number) {
    if (!map?.wetAt(point)) return false;
    const level = map.waterLevelAt(point) ?? map.groundAt(point) ?? altitude;
    return altitude <= level + 1.5;
  }

  /**
   * Any shot into the water (user, 2026-12-18): it only splashes, with rings and a plop, at `when`;
   * no blast, no fire, no scorch, whatever it would have done on land. `size` as that blast's.
   */
  function waterStrike(point: Position, size: number, when = performance.now()) {
    if (!map) return;
    const here = vehicle.position, carAlt = height();
    const o = eastNorth(here, point);
    const level = map.waterLevelAt(point) ?? map.groundAt(point) ?? carAlt;
    fx.altitude = carAlt;
    fx.waterHit(here, { e: o.east, n: o.north, u: level - carAlt }, size, when);
    const sound = () => shotHandler('splash', point, size);
    if (when > performance.now() + 5) window.setTimeout(sound, when - performance.now());
    else sound();
  }

  function showRocketExplosion(point: Position, altitude: number, on: RocketSurface, came: ShotPoint, size: number, now: number,
    normal?: [number, number, number], smoke = true, fire = true) {
    const here = vehicle.position, carAlt = height();
    const offset = eastNorth(here, point);
    const at = { e: offset.east, n: offset.north, u: altitude - carAlt + 0.3 };
    if (on === 'ground' && intoWater(point, altitude)) {
      waterStrike(point, size, now);
      return at;
    }
    if (on === 'wall') {
      // Move the center of the explosion out of the struck surface so depth testing doesn't hide it.
      const back = eastNorth(point, came.position);
      const length = Math.hypot(back.east, back.north, came.altitude - altitude) || 1;
      const [e, u, n] = normal ?? [back.east / length, (came.altitude - altitude) / length, back.north / length];
      const clearance = Math.min(3, size * 0.7);
      at.e += e * clearance;
      at.n += n * clearance;
      at.u += u * clearance;
    }
    fx.altitude = carAlt;
    fx.explosion(here, at, size, now, true, on === 'ground', altitude - carAlt + 0.09, smoke, fire);
    shotHandler('impact', point);
    return at;
  }

  function rocketBlast(point: Position, altitude: number, on: RocketSurface, shoulders: ShouldersPart, came: ShotPoint & {contact?: RocketContact},
    normal?: [number, number, number], hostile = false) {
    if (!map) return;
    if (!hostile && on === 'wall') playerShotHandler(true);
    const now = performance.now();
    const here = vehicle.position, heading = vehicle.heading;
    const carAlt = height();
    const o = eastNorth(here, point);
    const at: Enu = { e: o.east, n: o.north, u: altitude - carAlt + 0.3 };
    const fireball = shoulders === LIZARD_FIREBALL;
    fx.altitude = carAlt;
    // our own bursts, for the players round us to see and hear (an enemy's they see by its shots)
    const tell = (size: number, fire?: true) => {
      if (!hostile) worldEffectHandler({ kind: 'blast', at: [point[0], point[1]], altitude, on, size,
        from: [came.position[0], came.position[1]], fromAltitude: came.altitude, fire });
    };
    // into the water it only splashes: no fire, no blast, no pillar, nothing scorched (its blow still lands)
    const wet = on === 'ground' && intoWater(point, altitude);
    if (fireball) {
      tell(0.87, true);
      if (wet) waterStrike(point, 0.87, now);
      else fx.explosion(here, at, 0.87, now, false);
      map.world.scorchTrees(came.position, came.altitude, point, altitude, 3.5, map.exaggeration);
      if (on === 'wall') igniteFacade(point, altitude, came.position, now, true, !hostile);
      if (on === 'ground' && !map.wetAt(point)) map.markFlameScorch(point, altitude, [0, 1, 0], 3.2);
    } else {
      // a big one: the fireball, a second burst just after, a ring of dust thrown out low
      // the flat shockwave only on the ground: on a wall the blast throws chips back off it
      // a dragon's fireball grown before it was let go: everything about its burst as much bigger
      const charge = dragonCharges.get(shoulders);
      const grown = dragonGrown(charge ?? 0);
      const dragonBall = shoulders === DRAGON_FIREBALL || charge != null;
      const mine = shoulders === LIZARD_MINE;
      const rocket = currentCar.id === DINO_ID && shoulders === mech?.model.build.shoulders;
      if (!hostile && !wet && (mine || rocket && on === 'wall')) {
        map.world.destruction?.hit({ at: point, altitude, radius: mine ? shoulders.blast : 1, power: 1,
          arrival: now, direct: mine ? 'mine' : 'rocket' });
      }
      if (!hostile && !wet && (dragonBall || shoulders === DRAGON_SPIRAL_BALL || shoulders === DRAGON_ROAR_BALL)) {
        map.world.destruction?.hit({ at: point, altitude, radius: dragonBall ? Math.min(48, 23 * grown) : 16,
          power: dragonBall ? 1.1 + (charge ?? 0) : 0.7, fire: true, arrival: now });
      }
      const wormBall = shoulders === WORM_FIREBALL;
      const size = dragonBall ? 16 * grown : wormBall ? 6 : shoulders === FIGHTER_ROCKETS ? 2.8 : on === 'wall' ? 2.2 : 1.6;
      // (one that raises a pillar bursts without smoke: that comes off the pillar as it dies, not over it as it leaps up)
      const pillar = !wet && charge != null && charge >= DRAGON_PILLAR_FROM;
      tell(dragonBall ? size * 0.4 : size, dragonBall || wormBall ? true : undefined);
      // a dragon's ball: its fire and smoke are the burst's own (below), the particles only the embers and the ring
      const blast = showRocketExplosion(point, altitude, on, came, dragonBall ? size * 0.4 : size, now, normal, !pillar && !dragonBall, !dragonBall);
      const flashAt = dragonBall && !wet ? addFireBurst(point, altitude, blast, grown, !pillar, now) : undefined;
      if ((dragonBall || wormBall) && !wet) {
        map.world.scorchTrees(came.position, came.altitude, point, altitude, dragonBall ? 30 * grown : 11, map.exaggeration);
        if (on === 'wall') igniteFacade(point, altitude, came.position, now, true, !hostile);
        if (on === 'ground' && !map.wetAt(point)) map.markFlameScorch(point, altitude, [0, 1, 0], dragonBall ? 26 * grown : 9);
      }
      if (pillar) {
        // through the burst at once a pillar of fire from the ground under it
        const share = (charge - DRAGON_PILLAR_FROM) / (1 - DRAGON_PILLAR_FROM);
        // the volley's balls each their own, one after another: a step after the last one rose, or at once
        // (the first once the flash has swelled to its widest: it bursts out of it)
        const born = Math.max(now + DRAGON_PILLAR_AFTER_MS, (dragonPillarLast.get(shoulders) ?? -Infinity) + DRAGON_PILLAR_STEP_MS);
        dragonPillarLast.set(shoulders, born);
        const ground = map.groundAt(point, altitude) ?? altitude;
        firePillars.push({ position: [...point] as Position, altitude: ground, born, tickAt: 0,
          height: DRAGON_PILLAR_HEIGHT * (0.5 + 0.5 * share), width: DRAGON_PILLAR_WIDTH * (0.6 + 0.4 * share),
          // out of the middle of its flash, not standing in front of it or behind it
          flash: { born: now, radius: FIREBALL_RADIUS * DRAGON_FIREBALL_SCALE * grown, over: (flashAt ?? ground) - ground } });
        // and it leaves the ground under it burnt black, wider than the pillar was
        if (!map.wetAt(point)) {
          flameScorches.push({ position: [...point] as Position, altitude: ground, normal: [0, 1, 0],
            size: DRAGON_PILLAR_WIDTH * (0.6 + 0.4 * share) * 1.3, arrival: born });
        }
      }
      if (on === 'wall') {
        const back = eastNorth(point, came.position);
        const bl = Math.hypot(back.east, back.north, came.altitude - altitude) || 1;
        fx.impact(here, at, { e: back.east / bl, n: back.north / bl, u: Math.max(0.2, (came.altitude - altitude) / bl) }, now, { scale: 3, material: 'hard' });
      }
      const spread = dragonBall ? 30 * grown : wormBall ? 9 : 1.5;
      if (!dragonBall && !wet) fx.explosion(here, { e: blast.e + (Math.random() - 0.5) * spread, n: blast.n + (Math.random() - 0.5) * spread, u: blast.u + spread * 0.5 }, wormBall ? 4 : size * 0.65, now + 90, false, false, 0, !pillar);
      if (on === 'ground' && !map.wetAt(point)) fx.stomp(here, { e: at.e, n: at.n, u: at.u - 0.3 }, dragonBall ? 22 * grown : wormBall ? 8 : 3.2, now, map.surfaceAt(point));
      if (hostile) {
        const shift = came.contact?.body === vehicle ? came.contact : undefined;
        const playerCenter = carAlt - (shift?.u ?? 0) + (mech ? 3 : currentCar.id === FIGHTER_ID ? 1.4 : 0.8);
        const local = { e: o.east + (shift?.e ?? 0), n: o.north + (shift?.n ?? 0), u: altitude - carAlt + (shift?.u ?? 0) };
        const distance = hullDistance(currentCar.id, local, heading, pitch(), roll(), mech ?? spider ?? worm ?? undefined);
        const damage = distance == null ? mechRocketDamage(shoulders, Math.hypot(local.e, local.n), altitude - playerCenter)
          : mechRocketDamage(shoulders, distance, 0);
        const atHit = shift ? offsetPosition(here,-shift.e,-shift.n) : here;
        if (damage && (on === 'car' && distance != null || !map.raycastBuildings(point, altitude + 0.3, atHit, playerCenter))) enemyRocketHitHandler(damage);
        return;
      }
      blastHandler(point, altitude, Math.max(4, shoulders.blast));
      if (on === 'ground') {
        if (!map.wetAt(point)) markGround(point, altitude, 1.5, 4.5);
      }
      if (on === 'wall') {
        // the mark along its own flight (it dives: a level ray from our side skimmed over roofs),
        // from a couple of metres back to a metre past the hit
        const step = eastNorth(came.position, point);
        const length = Math.max(0.01, Math.hypot(step.east, step.north, altitude - came.altitude));
        const k = 2 / length;
        const start = offsetPosition(point, -step.east * k, -step.north * k);
        const end = offsetPosition(point, step.east / length, step.north / length);
        resolveShot(start, altitude - (altitude - came.altitude) * k, end, altitude + (altitude - came.altitude) / length, true, 1.5, 4.5);
        if (!map.world.destruction || !mine && !rocket) igniteFacade(point, altitude, came.position, now, false, true);
      }
    }
    for (const target of targets.values()) {
      if (!canBeHit(target) || target.battle?.team === 'blue') continue;
      const shift = came.contact?.body === target ? came.contact : undefined;
      const position = shift ? offsetPosition(target.position,-shift.e,-shift.n) : target.position;
      const d = eastNorth(point, position);
      const base = targetLift(target) + carAlt - (shift?.u ?? 0);
      const center = base + (target.ufo ? 0 : target.rig ? 3 : target.fighter ? 1.4 : 0.8);
      if ((target.car.id === MECH_ID || isWallWalker(target.car.id)) && Math.hypot(d.east, d.north) > shoulders.blast + 14) continue;
      const up = altitude - base;
      const distance = shielded(target, now) ? Math.max(0, Math.hypot(d.east, d.north, up - MECH_SHIELD_HEIGHT) - MECH_SHIELD_RADIUS)
        : hullDistance(target.fighter ? FIGHTER_ID : target.car.id, { e: -d.east, n: -d.north, u: up }, target.heading,
          target.fighter?.pitch ?? target.city?.pitch ?? 0, target.fighter?.roll, rigOf(target));
      const damage = target.ufo ? mechRocketDamage(shoulders, ufoHullDistance(d.east, d.north, altitude - center), 0)
        : distance != null ? mechRocketDamage(shoulders, Math.max(0, distance - (fireball ? FIREBALL_RADIUS : 0)), 0)
          : mechRocketDamage(shoulders, Math.hypot(d.east, d.north), altitude - center);
      if (!damage || (target.car.id === MECH_ID && on !== 'car' && map.raycastBuildings(point, altitude + 0.3, target.position, center))) continue;
      if (shieldAbsorbs(target, damage, now)) continue;
      if (!hostile && isWheeledCar(target.car.id)) playerShotHandler(true);
      if (isWheeledCar(target.car.id) && !target.fighter) {
        const away = d;
        const at = eastNorth(position, point);
        carShoveHandler(target.id, { e: away.east, n: away.north }, { e: at.east, n: at.north }, 'rocket');
      }
      targetHitHandler(target.id, damage);
      if (target.sharedHp != null) continue;
      target.hp = Math.max(0, target.hp - damage);
      if (target.hp === 0) destroyTarget(target, now, here, heading, true, point);
      else {
        target.flashUntil = now + 200;
        if (fireball && !target.ufo && !target.fighter) {
          const fire = vehicleFires.get(target);
          if (fire) fire.until = Math.max(now + 2400, fire.until);
          else vehicleFires.set(target, { until: now + 2400 });
        }
      }
    }
    for (const remote of remotes.values()) {
      const shift = came.contact?.body === remote ? came.contact : undefined;
      const d = eastNorth(point, shift ? offsetPosition(remote.spec.position,-shift.e,-shift.n) : remote.spec.position);
      const base = remote.spec.altitude - (shift?.u ?? 0);
      if ((remote.spec.car.id === MECH_ID || isWallWalker(remote.spec.car.id)) && Math.hypot(d.east, d.north) > shoulders.blast + 14) continue;
      const hull = hullDistance(remote.spec.car.id, { e: -d.east, n: -d.north, u: altitude - base },
        remote.spec.heading, remote.spec.pitch, remote.spec.roll, rigOf(remote));
      const distance = hull == null ? Math.hypot(d.east, d.north, base + 0.8 - altitude)
        : hull - (fireball ? FIREBALL_RADIUS : 0);
      if (distance > shoulders.blast) continue;
      if (!hostile && isWheeledCar(remote.spec.car.id)) playerShotHandler(true);
      if (remoteHitHandler(remote.spec.id)) remote.flashUntil = now + 200;
    }
  }

  function scatterRocket(from: Position, target: ShotPoint) {
    const off = eastNorth(from, target.position);
    const spread = Math.min(6, 1.5 + Math.hypot(off.east, off.north) * 0.04);
    const a = Math.random() * Math.PI * 2, r = spread * Math.sqrt(Math.random());
    const position = offsetPosition(target.position, Math.cos(a) * r, Math.sin(a) * r);
    const ground = map.groundAt(position, target.altitude);
    return { position, altitude: ground ?? target.altitude };
  }

  // Acquire visible enemies automatically. Tab can pin any eligible target until it is lost.
  let lockCyclePending = false;
  let rocketLock: { id: string; from: [number, number]; startedAt: number; picked: boolean; locked: boolean; x: number; y: number; distance: number } | null = null;
  let lockSeq = 0;
  let lockScanAt = 0;
  const blockedInScan = new Set<TargetState>();

  /**
   * Where a lock aims on a body with a hit shape (a mech, a tank, a beast, a worm), ENU from its spot:
   * on what the rockets hit, not its spot on the ground (a worm's head is down a hole, its body arched
   * behind). Looked at again every 50 ms. undefined: no hit shape; null: none of it out to hit.
   */
  const bodyAims = new WeakMap<TargetState, { at: number; aim: Enu | null }>();
  function bodyAim(target: TargetState, now: number): Enu | null | undefined {
    const rig = rigOf(target);
    if (!rig || !target.loaded) return undefined;
    const cached = bodyAims.get(target);
    if (cached && now - cached.at < 50) return cached.aim;
    const aim = rig.aimPoint(target.heading);
    bodyAims.set(target, { at: now, aim });
    return aim;
  }

  /**
   * Height of a large body's middle, in the model's own frame (m): a bus, a saucer (a rig's body
   * answers for itself, above). The box itself stays the usual size.
   */
  type FigureFrame = { at: number; ready: boolean; y: number };
  const figureFrames = new WeakMap<TargetState, FigureFrame>();
  const figureBox = new THREE.Box3(), figurePart = new THREE.Box3();
  const figureToRoot = new THREE.Matrix4(), figureInv = new THREE.Matrix4();
  const figureSize = new THREE.Vector3(), figureCenter = new THREE.Vector3();
  /** A bus, a beast, a saucer: long enough that a bracket on the axle misses the body. Not the jet. */
  const largeLockBody = (target: TargetState) => target.car.id !== FIGHTER_ID && target.car.length >= 10;
  /** Its middle's height until the meshes have been measured. */
  function nominalFigure(target: TargetState): number | null {
    if (!largeLockBody(target)) return null;
    if (target.car.id === SAUCER_ID || target.ufo) return 0;
    return Math.min(3.2, target.car.length * 0.18);
  }
  /** Glow, beams and the saucer's column: not part of the figure. */
  function figureMesh(mesh: THREE.Mesh) {
    if (mesh.userData.beacon || mesh.userData.halo) return false;
    const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    return !(material && material.transparent && material.depthWrite === false);
  }
  function figureFrame(target: TargetState, now: number): FigureFrame | null {
    const cached = figureFrames.get(target);
    if (cached && now - cached.at < 100) return cached.ready ? cached : null;
    if (!target.loaded) return null;
    target.root.updateWorldMatrix(true, true);
    figureInv.copy(target.root.matrixWorld).invert();
    figureBox.makeEmpty();
    target.root.traverseVisible(child => {
      if (!(child instanceof THREE.Mesh) || !figureMesh(child)) return;
      const geometry = child.geometry;
      if (!geometry?.boundingBox) geometry?.computeBoundingBox();
      if (!geometry?.boundingBox || geometry.boundingBox.isEmpty()) return;
      figureToRoot.multiplyMatrices(figureInv, child.matrixWorld);
      figureBox.union(figurePart.copy(geometry.boundingBox).applyMatrix4(figureToRoot));
    });
    if (figureBox.isEmpty()) {
      figureFrames.set(target, { at: now, ready: false, y: 0 });
      return null;
    }
    figureBox.getSize(figureSize);
    figureBox.getCenter(figureCenter);
    const ready = Math.max(figureSize.x, figureSize.y, figureSize.z) > 4;
    const frame = { at: now, ready, y: figureCenter.y };
    figureFrames.set(target, frame);
    return ready ? frame : null;
  }

  function lockPoint(target: TargetState): ShotPoint {
    const base = height() + targetLift(target);
    const now = performance.now();
    const aim = bodyAim(target, now);
    if (aim) return { position: offsetPosition(target.position, aim.e, aim.n), altitude: base + aim.u };
    const body = target.ufo ? 0 : target.fighter ? 1.6 : target.rig ? 1.5 : 1.1;
    if (!largeLockBody(target)) return { position: target.position, altitude: base + body };
    const frame = figureFrame(target, now);
    if (frame) return { position: target.position, altitude: base + frame.y };
    const nom = nominalFigure(target);
    return { position: target.position, altitude: base + (nom ?? body) };
  }

  function canLock() {
    return currentCar.id === FIGHTER_ID || currentCar.id === BATMOBILE_ID || Boolean((lizard?.rocketMuzzles ?? mech?.model.rocketMuzzles)?.length);
  }

  function isLockEnemy(target: TargetState) {
    return target.battle?.team === 'red' || Boolean(target.ufo || target.hostile);
  }

  function lockView(target: TargetState, here: Position, altitude: number, range: number) {
    if (!target.loaded || !canBeHit(target) || target.deathPhase || target.battle?.team === 'blue'
      || target.parked || target.propWreck || target.ufo?.hidden) return null;
    // a body with nothing of it out to hit (a worm all down its hole): nothing to lock on. Half way
    // up out of its hole, or with its tail still going in, the worm is there to lock on.
    if (bodyAim(target, performance.now()) === null) return null;
    const point = lockPoint(target);
    const d = eastNorth(here, point.position);
    const distance = Math.hypot(d.east, d.north, point.altitude - altitude);
    if (distance < 6 || distance > range) return null;
    const screen = map.project(point.position, point.altitude);
    const view = map.viewSize();
    if (!Number.isFinite(screen.x) || !Number.isFinite(screen.y) || screen.x < view.width * 0.03 || screen.x > view.width * 0.97
      || screen.y < view.height * 0.03 || screen.y > view.height * 0.97) return null;
    return { distance, x: screen.x, y: screen.y };
  }

  function startLock(id: string, now: number, picked: boolean) {
    const view = map.viewSize();
    const from: [number, number] = rocketLock ? [rocketLock.x, rocketLock.y] : aim ? [...aim.screen] : [view.width / 2, view.height / 2];
    rocketLock = { id, from, startedAt: now, picked, locked: false, x: from[0], y: from[1], distance: 0 };
  }

  function updateRocketLock(now: number, here: Position, altitude: number) {
    if (!map || !canLock()) { rocketLock = null; lockCyclePending = false; lockScanAt = 0; blockedInScan.clear(); return; }
    // rockets lock on whatever is in sight
    const sight = map?.sightRange() ?? LOCK_RANGE_JET;
    const range = currentCar.id === FIGHTER_ID ? Math.max(LOCK_RANGE_JET, sight) : sight;
    if (lockCyclePending || now >= lockScanAt) {
      const cycling = lockCyclePending;
      lockCyclePending = false;
      lockScanAt = now + LOCK_SCAN_MS;
      type Candidate = { id: string; distance: number; enemy: boolean; target: TargetState };
      const near: Candidate[] = [];
      for (const target of targets.values()) {
        const enemy = isLockEnemy(target);
        if (!enemy && !cycling && !(rocketLock?.picked && rocketLock.id === target.id)) continue;
        const seen = lockView(target, here, altitude, range);
        if (seen) near.push({ id: target.id, distance: seen.distance, enemy, target });
      }
      near.sort((a, b) => a.distance - b.distance);
      // On the return pass the entire formation can appear behind rooftops
      // together. Continue the automatic scan next frame, skipping rejected
      // targets, but always use current positions and honour Tab immediately.
      let rays = !cycling && currentCar.id === FIGHTER_ID ? 2 : Infinity;
      let resume = false;
      const open = ({ target }: Candidate) => {
        if (!cycling && blockedInScan.has(target)) return false;
        if (!rays) { resume = true; return false; }
        rays--;
        const point = lockPoint(target);
        if (!map.world.raycastBuildings(here, altitude + 2, point.position, point.altitude, map.exaggeration)) return true;
        blockedInScan.add(target);
        return false;
      };
      const held = near.find(c => c.id === rocketLock?.id);
      if (cycling) {
        const candidates = near.filter(open);
        const currentIndex = candidates.findIndex(c => c.id === held?.id);
        if (currentIndex < 0) rocketLock = null;
        if (candidates.length) {
          const next = candidates[(currentIndex + 1) % candidates.length];
          if (rocketLock?.id === next.id) rocketLock.picked = true;
          else startLock(next.id, now, true);
        }
      } else {
        const current = held && open(held) ? held : undefined;
        if (!current) rocketLock = null;
        if (!rocketLock?.picked) {
          const reach = current ? current.distance * 0.75 : Infinity;
          const nearest = near.find(c => c.enemy && c.distance < reach && c !== current && open(c));
          if (nearest) startLock(nearest.id, now, false);
        }
      }
      if (resume) lockScanAt = now;
      else blockedInScan.clear();
    }
    if (!rocketLock) return;
    const target = targets.get(rocketLock.id);
    const seen = target && lockView(target, here, altitude, range * 1.05);
    if (!seen) { rocketLock = null; return; }
    const t = Math.min(1, (now - rocketLock.startedAt) / LOCK_MS);
    const k = 1 - (1 - t) ** 3;
    rocketLock.x = rocketLock.from[0] + (seen.x - rocketLock.from[0]) * k;
    rocketLock.y = rocketLock.from[1] + (seen.y - rocketLock.from[1]) * k;
    rocketLock.distance = seen.distance;
    if (t >= 1 && !rocketLock.locked) { rocketLock.locked = true; lockSeq++; }
  }

  /** the foe the rockets are locked on, and a way to follow it in flight */
  function lockedOn() {
    const target = rocketLock?.locked ? targets.get(rocketLock.id) : undefined;
    if (!target || !canBeHit(target)) return null;
    return { point: lockPoint(target), homing: () => canBeHit(target) ? lockPoint(target) : null };
  }

  function fighterPort(heading: number, pitch: number, roll: number, side: number, forward: number, up: number): Enu {
    const height = up - FIGHTER_ROLL_AXIS;
    const right = side * Math.cos(roll) + height * Math.sin(roll);
    const high = height * Math.cos(roll) - side * Math.sin(roll);
    const ahead = forward * Math.cos(pitch) - high * Math.sin(pitch);
    return { e: Math.cos(heading) * right + Math.sin(heading) * ahead,
      n: -Math.sin(heading) * right + Math.cos(heading) * ahead, u: FIGHTER_ROLL_AXIS + high * Math.cos(pitch) + forward * Math.sin(pitch) };
  }

  function stepJetSalvo(now: number, here: Position, heading: number, carAlt: number, speed: number) {
    const queued = jetSalvos[0];
    if (holdFire || !queued || now < Math.max(queued.at, jetNextWaveAt, jetReload)) return;
    jetSalvos.shift();
    const { all, sight } = queued;
    const target = { position: sight.ground, altitude: sight.altitude ?? carAlt, wall: sight.wall };
    const plane = sight.aircraftId ? targets.get(sight.aircraftId) : null;
    if (plane?.ufo && !plane.destroyed) { target.position = plane.position; target.altitude = plane.ufo.altitude; }
    if (plane?.fighter && !plane.destroyed) { target.position = plane.position; target.altitude = plane.fighter.altitude + 1.6; }
    const locked = lockedOn();
    if (locked) { target.position = locked.point.position; target.altitude = locked.point.altitude; target.wall = undefined; }
    const p = pitch(), bank = roll();
    const dir = { e: Math.sin(heading) * Math.cos(p), n: Math.cos(heading) * Math.cos(p), u: Math.sin(p) };
    const available = FIGHTER_HARDPOINTS.filter(point => all ? point.wave === jetWave : point.wave >= jetWave);
    const stations = all ? available : [available[jetTube++ % available.length]];
    jetSingleStation = all ? -1 : FIGHTER_HARDPOINTS.indexOf(stations[0]);
    for (const { x, y, z } of stations) {
      const at = fighterPort(heading, p, bank, -x, z, y);
      rockets.launch(offsetPosition(here, at.e, at.n), carAlt + at.u, dir, target, now, FIGHTER_ROCKETS,
        all ? -x * 0.075 : 0, true, bank, locked?.homing, speed);
      fx.altitude = carAlt;
      fx.muzzle(here, at, dir, now);
    }
    shotHandler('jetLaunch');
    if (!all) {
      jetReload = now + MECH_SINGLE_ROCKET_MS;
    } else if (jetWave === 0) {
      jetWave = 1;
      jetNextWaveAt = now + FIGHTER_SALVO_GAP_MS;
    } else {
      jetWave = 0;
      jetReload = now + FIGHTER_ROCKETS.reload;
    }
  }

  /**
   * The Batmobile's salvo: the jet's rockets, two off each flank, all four at once. They slide out sideways without
   * flame, one to a place close by the flank and one a little further out, all four in one line across the car and
   * keeping up with it; there they light together and go straight at the sight, or chase the locked foe.
   */
  function stepBatSalvo(now: number, here: Position, heading: number, carAlt: number, speed: number) {
    if (!batSalvo) return;
    if (holdFire || currentCar.id !== BATMOBILE_ID) { batSalvo = null; return; }
    if (batSalvo.lightAt == null) {
      const { sight } = batSalvo;
      const sin = Math.sin(heading), cos = Math.cos(heading);
      const enu = (side: number, ahead: number, up: number): Enu => ({ e: sin * ahead + cos * side, n: cos * ahead - sin * side, u: up });
      const length = currentCar.length;
      const target = { position: sight.ground, altitude: sight.altitude ?? map.groundAt(sight.ground) ?? carAlt, wall: sight.wall };
      const plane = sight.aircraftId ? targets.get(sight.aircraftId) : null;
      if (plane?.ufo && !plane.destroyed) { target.position = plane.position; target.altitude = plane.ufo.altitude; target.wall = undefined; }
      if (plane?.fighter && !plane.destroyed) { target.position = plane.position; target.altitude = plane.fighter.altitude + 1.6; target.wall = undefined; }
      const locked = lockedOn();
      if (locked) { target.position = locked.point.position; target.altitude = locked.point.altitude; target.wall = undefined; }
      // forward and a touch up, as they light
      const k = Math.hypot(1, 0.12);
      const dir = enu(0, 1 / k, 0.12 / k);
      const carry = enu(0, speed, 0);
      for (const side of [-1, 1]) {
        for (const far of [false, true]) {
          // out of the flank (the near one from further forward, the far one from further back), into one line
          const at = enu(side * 0.95, length * (far ? -0.22 : -0.02), 1.05);
          const place = enu(side * (0.95 + (far ? BAT_ROCKET_FAR_M : BAT_ROCKET_NEAR_M)), -length * 0.12, 1.45);
          const offset = { e: place.e - at.e, n: place.n - at.n, u: place.u - at.u };
          const shape = { ...BAT_ROCKET_SHAPE, pop: { offset, seconds: BAT_ROCKET_SLIDE_S, carry } };
          rockets.launch(offsetPosition(here, at.e, at.n), carAlt + at.u, dir, target, now, FIGHTER_ROCKETS,
            side * (far ? 1 : 0.5), true, 0, locked?.homing, 0, shape);
        }
      }
      playerShotHandler(false);
      batSalvo.lightAt = now + BAT_ROCKET_SLIDE_S * 1000;
      batReload = now + FIGHTER_ROCKETS.reload;
    }
    if (now >= batSalvo.lightAt) {
      shotHandler('jetLaunch');
      batSalvo = null;
    }
  }

  function fireSalvo(all = false) {
    const now = performance.now();
    if (currentCar.id === BATMOBILE_ID) {
      if (!aim || holdFire || batSalvo || now < batReload) return false;
      batSalvo = { sight: aim };
      return true;
    }
    if (currentCar.id === FIGHTER_ID) {
      if (!aim || holdFire || now < jetReload) return false;
      const last = jetSalvos[jetSalvos.length - 1];
      if (last && !last.all) {
        if (!all) return false;
        // The next click turns the delayed single shot into a salvo.
        last.at = now;
        last.all = true;
        last.sight = aim;
        return true;
      }
      if (jetWave + jetSalvos.length >= 2) return false;
      jetSalvos.push({ at: now + (all ? 0 : ROCKET_DOUBLE_CLICK_MS), all, sight: aim });
      return true;
    }
    if (!aim && !lockedOn()) return false;
    const tubes = lizard?.rocketMuzzles ?? mech?.model.rocketMuzzles ?? [];
    if (!tubes.length) return false;
    if (all) {
      if (salvo && !salvo.single) return false;
      // the wait after a single rocket does not hold back the salvo (the second click of a
      // double click lands in it); the wait after a salvo does
      if (!salvo && now < salvoReadyAt && !afterSingle) return false;
      // the rest of the tubes, starting where the single shots left off (not the one just fired)
      const queued = new Set(salvo?.tubes ?? []);
      if (!salvo && afterSingle) queued.add(tubes[(nextTube + tubes.length - 1) % tubes.length]);
      const order = tubes.map((_, i) => tubes[(nextTube + i) % tubes.length]).filter((t) => !queued.has(t));
      salvo = { next: salvo?.next ?? now, tubes: [...(salvo?.tubes ?? []), ...order], single: false };
      nextTube = 0;
      return true;
    }
    if (salvo || now < salvoReadyAt) return false;
    salvo = { next: now, tubes: [tubes[nextTube % tubes.length]], single: true };
    nextTube = (nextTube + 1) % tubes.length;
    return true;
  }

  function stepSalvo(now: number, here: Position, heading: number, carAlt: number, speed = 0) {
    if (!salvo) return;
    const tubes = lizard?.rocketMuzzles ?? mech?.model.rocketMuzzles;
    const warhead = lizard ? LIZARD_ROCKETS : mech?.model.build.shoulders;
    if (!tubes?.length || !warhead) { salvo = null; return; }
    while (salvo.tubes.length && now >= salvo.next) {
      const tube = salvo.tubes.shift()!;
      emptyTube(tube, now, warhead.reload);
      const at = lizard && spider ? spider.partEnu(tube, heading, 0.2) : mech!.muzzleEnu(tube, heading);
      // the tube's way, for the flash; the flight itself goes up and over (Rockets)
      const dir = lizard && spider ? spider.partEnu(tube, heading, 0, true) : mech!.muzzleDir(tube, heading);
      // the salvo fans out in the air, each rocket its own side, and meets at the target
      const fan = salvo.tubes.length / tubes.length * 2 - 1 + (Math.random() - 0.5) * 0.3;
      let target: { position: Position; altitude: number; wall?: boolean } | null = aim ? { position: aim.ground, altitude: aim.altitude ?? map.groundAt(aim.ground) ?? carAlt, wall: Boolean(aim.wall) } : null;
      const ufo = aim?.aircraftId ? targets.get(aim.aircraftId) : null;
      if (ufo?.ufo && !ufo.destroyed) target = { position: ufo.position, altitude: ufo.ufo.altitude };
      const locked = lockedOn();
      if (locked) target = locked.point;
      else if (target && aim && !aim.wall && !aim.air) {
        // each one comes down a little off the sight, wider the further it flies: a salvo
        // lands as a spread of hits, not one hole (a wall aim stays a wall aim)
        target = scatterRocket(here, target);
      }
      if (target) {
        // the Hunter's drop off its pylons and fly as an aircraft's, the same rockets that hung there
        const air = Boolean(mech?.model.copter);
        rockets.launch(offsetPosition(here, at.e, at.n), carAlt + at.u, dir, target, now, warhead, fan, air, 0, locked?.homing, air ? speed : 0);
        fx.altitude = carAlt;
        fx.muzzle(here, at, dir, now);
        playerShotHandler(false);
        shotHandler('launch');
      }
      salvo.next += MECH_SALVO_STEP_MS;
    }
    if (!salvo.tubes.length) {
      // a single rocket: the next may go a moment later; a full salvo: the pods reload
      salvoReadyAt = now + (salvo.single ? MECH_SINGLE_ROCKET_MS : warhead.reload);
      afterSingle = salvo.single;
      salvo = null;
    }
  }

  function fireLizard(now: number, here: Position, heading: number, altitude: number) {
    if (!lizard || !spider || !aim || now < lizardFireAt) return;
    lizardFireAt = now + 230;
    const muzzle = spider.partEnu(lizard.fireMuzzle, heading);
    let direction = spider.partEnu(lizard.fireMuzzle, heading, 0, true);
    const off = eastNorth(here, aim.ground);
    const e = off.east - muzzle.e, n = off.north - muzzle.n, u = (aim.altitude ?? altitude) - altitude - muzzle.u;
    const distance = Math.hypot(e, n, u);
    if (distance > 1 && (direction.e * e + direction.n * n + direction.u * u) / distance > 0.82) {
      direction = { e: e / distance, n: n / distance, u: u / distance };
    }
    rockets.launchFireball(offsetPosition(here, muzzle.e, muzzle.n), altitude + muzzle.u, direction, now, LIZARD_FIREBALL);
    lizard.spit();
    fx.altitude = altitude;
    fx.muzzle(here, muzzle, direction, now);
    playerShotHandler(false);
    shotHandler('fireball');
  }

  function stepEnemySalvo(target: TargetState, now: number, here: Position, heading: number, carAlt: number) {
    const { enemySalvo, rig } = target;
    if (!enemySalvo || !rig || target.destroyed || now < enemySalvo.next) return;
    const tubes = rig.model.rocketMuzzles;
    const index = target.nextRocketTube ?? 0;
    const tube = tubes[index];
    emptyTube(tube, now, rig.model.build.shoulders.reload);
    target.nextRocketTube = (index + 1) % tubes.length;
    const at = rig.muzzleEnu(tube, heading);
    const dir = rig.muzzleDir(tube, heading);
    const aim = scatterRocket(target.position, enemySalvo);
    aim.altitude = Math.max(aim.altitude, enemySalvo.altitude);
    const fan = enemySalvo.remaining / tubes.length * 2 - 1;
    enemyRockets.launch(offsetPosition(here, at.e, at.n), carAlt + at.u, dir, aim, now, rig.model.build.shoulders, fan, Boolean(rig.model.copter), 0, undefined, target.speed ?? 0);
    fx.altitude = carAlt;
    fx.muzzle(here, at, dir, now);
    shotHandler('launch');
    enemySalvo.remaining--;
    if (!enemySalvo.remaining) target.enemySalvo = undefined;
    else enemySalvo.next += MECH_SALVO_STEP_MS;
  }

  function tintTarget(target: TargetState, active: boolean) {
    if (target.flashing === active) return;
    target.flashing = active;
    tintVehicle(target.root, active);
  }

  // The finish a shot painted red, so it can be put back even after night steel has
  // taken those materials off the body. Day and night share one emissive colour, and a
  // refitted barrel keeps the daytime material beside the night joints: snapshotting
  // the colour again would store the red just applied and leave it there.
  type LitFinish = THREE.MeshPhongMaterial | THREE.MeshStandardMaterial;
  const hitFlash = new WeakMap<THREE.Object3D, { material: LitFinish; color: THREE.Color | null; intensity: number }[]>();
  function tintVehicle(vehicleRoot: THREE.Group, active: boolean) {
    const saved = hitFlash.get(vehicleRoot) ?? [];
    if (!active) {
      for (const entry of saved) {
        if (entry.color) entry.material.emissive.copy(entry.color);
        entry.material.emissiveIntensity = entry.intensity;
      }
      hitFlash.delete(vehicleRoot);
      return;
    }
    const known = new Set(saved.map(entry => entry.material));
    vehicleRoot.traverse(child => {
      if (!(child instanceof THREE.Mesh) || child.userData.beacon) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshPhongMaterial || material instanceof THREE.MeshStandardMaterial) || known.has(material)) continue;
        known.add(material);
        const shared = saved.some(entry => entry.color != null && entry.material.emissive === material.emissive);
        saved.push({ material, color: shared ? null : material.emissive.clone(), intensity: material.emissiveIntensity });
        material.emissive.set('#ff160b');
        material.emissiveIntensity = 2.2;
      }
    });
    hitFlash.set(vehicleRoot, saved);
  }

  const spawn = (side: number, now: number) => {
    const lean = pitch();
    // the car's own pipes where it has them (a stack's smoke rises); else from under the back corners
    const exhaust = exhaustOf(currentCar.path);
    const stacks = !!exhaust?.up;
    const len = currentCar.length;
    let back = -len * 0.56, rise = 0.55, x = side * (0.62 + Math.random() * 0.12);
    if (exhaust) {
      // a pipe on this side (or in the middle); a car with its pipes to one side puffs from them all
      const near = exhaust.pipes.filter(([, , z]) => z * side >= 0);
      const pipes = near.length ? near : exhaust.pipes;
      const [px, py, pz] = pipes[Math.floor(Math.random() * pipes.length)];
      back = len * (0.5 - px / 1000);
      rise = len * py / 1000;
      // +z is the car's left, as in its file
      x = len * pz / 1000;
    }
    // nose-up lean lowers the tail pipe / tips the stacks
    const y = rise * Math.cos(lean) + back * Math.sin(lean);
    const z = -rise * Math.sin(lean) + back * Math.cos(lean);
    const heading = vehicle.heading;
    const puff = puffs[cursor % puffs.length];
    cursor += 1;
    puff.active = true;
    offsetPosition(vehicle.position, -x * Math.cos(heading) + z * Math.sin(heading), x * Math.sin(heading) + z * Math.cos(heading), puff.place);
    if (stacks) {
      // only rise — motion leaves the plume behind
      puff.east = (Math.random() - 0.5) * 0.08;
      puff.north = (Math.random() - 0.5) * 0.08;
      puff.rise = 3.2 + Math.random() * 1.2;
      puff.life = 1400 + Math.random() * 500;
      puff.size = 1.15 + Math.random() * 0.45;
    } else {
      const backPush = 0.7 + Math.random() * 0.5;
      puff.east = -Math.sin(heading) * backPush + (Math.random() - 0.5) * 0.1;
      puff.north = -Math.cos(heading) * backPush + (Math.random() - 0.5) * 0.1;
      puff.rise = 0.7;
      puff.life = 1100 + Math.random() * 400;
      puff.size = (0.9 + Math.random() * 0.35) * (exhaust?.size ?? 1);
    }
    puff.up = y;
    puff.born = now;
  };
  /** our body's width (m): the tyre tracks sit under its wheels */
  let carWidth = 1.9;
  /** our police lights (F): off until switched on — lights mean a chase, not a paint job */
  let beaconsOn = false;
  function applyBeacons() {
    applyBeaconPower(root, beaconsOn);
    map?.triggerRepaint();
  }
  let carRollHalfHeight = 0.75;
  let playerPaint: GaragePaint | undefined;
  // The player model can already be installed while the menu or dealership is open.
  const unsubscribePaint = onCarPaint((id, color) => {
    if (!playerPaint) return;
    if (currentCar.id === id) playerPaint.color.set(color ?? playerPaint.stock);
    // a beast's other two paints, saved under their own keys
    else if (id.startsWith(currentCar.id + '/')) setTones(playerPaint, currentCar.id);
    else return;
    map?.triggerRepaint();
  });
  const unsubscribeInsignia = onCarInsignia((id, key) => {
    if (!playerPaint || currentCar.id !== id) return;
    playerPaint.insignia?.set(key);
    map?.triggerRepaint();
  });
  const unsubscribeDecals = onCarDecals((id, on) => {
    if (!playerPaint || currentCar.id !== id) return;
    playerPaint.decals.value = on ? 1 : 0;
    map?.triggerRepaint();
  });
  // the ride height and track picked in the showroom
  let playerModel: THREE.Object3D | undefined;
  const unsubscribeStance = onCarStance((id, stance) => {
    if (!playerModel || currentCar.id !== id) return;
    carStance(playerModel)?.set(stance);
    // the track moved the tyres in or out
    tyreSpotsOf = undefined;
    // rims put on now have new materials: they need the haze the rest of the car has
    hazeObject(playerModel);
    map?.triggerRepaint();
  });
  function installCarModel(model: THREE.Group) {
    for (const child of [...root.children]) {
      root.remove(child);
      disposeObject(child);
    }
    root.clear();
    playerPaint = garagePaint(saucer?.hull ?? model);
    if (playerPaint) {
      // a service car keeps its livery, whatever an older save painted it
      playerPaint.color.set((SERVICE_IDS.has(currentCar.id) ? undefined : loadCarPaint(currentCar.id)) ?? playerPaint.stock);
      playerPaint.decals.value = loadCarDecals(currentCar.id, decalsByDefault(currentCar.path)) ? 1 : 0;
      playerPaint.insignia?.set(loadCarInsignia(currentCar.id));
      setTones(playerPaint, currentCar.id);
    }
    if (isWheeledCar(currentCar.id)) {
      carRollHalfHeight = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3()).y / 2;
    }
    parachute.fit(currentCar, carRollHalfHeight);
    root.add(model);
    if (currentCar.id === TIME_MACHINE_ID) {
      mountTimeMachineJets(model);
    }
    playerModel = model;
    carStance(model)?.set(loadCarStance(currentCar.id));
    applyBeacons();
    hazeObject(model);
    if (typeof model.userData.width === 'number') carWidth = model.userData.width;
    if (sideRide && isWheeledCar(currentCar.id)) {
      sideRide.width = carWidth;
      sideRide.height = model.userData.height ?? carRollHalfHeight * 2;
    }
    dropLizardShadow(playerShadow);
    playerShadow.rotation.set(0, 0, 0);
    shapeShadow(playerShadow, currentCar.id, currentCar.length, carWidth);
    map?.triggerRepaint();
  }

  // ── the worm: its rings along its path, the dirt where it goes in and comes out, its fireballs
  function updatePlayerWorm(rig: WormRig, dt: number, now: number, here: Position, heading: number, carAlt: number) {
    warmWorm(rig);
    const motion = wormMotion();
    const going = rig.body.headDepth;
    const sight = aim ? { position: aim.ground, altitude: aim.altitude ?? map.groundAt(aim.ground) ?? carAlt } : null;
    const sightEnu = sight ? eastNorth(here, sight.position) : null;
    rig.update(dt, here, heading, carAlt, { under: motion.under, seq: motion.seq, flipSeq: motion.flipSeq, speed: motion.speed, rear: motion.rear, peek: motion.peek,
      arch: motion.arch, archSeq: motion.archSeq, slam: motion.slam, swipe: motion.swipe,
      aim: sight && sightEnu ? { e: sightEnu.east, n: sightEnu.north, u: sight.altitude - carAlt } : null,
      open: motion.peek > 0.15 || motion.rear > 0.3 ? WORM_PALM : wormSpit && !motion.under ? 1 : going > 0.02 && going < 0.98 ? 0.9 : 0 });
    if (!wormRing.parent) scene.add(wormRing);
    fx.altitude = carAlt;
    // where it bit into the ground or burst out of it: dirt thrown up, a crater, a quake
    for (const hole of rig.body.holes.splice(0)) {
      const o = eastNorth(here, hole.position);
      const at = { e: o.east, n: o.north, u: hole.altitude - carAlt };
      const surface = map.surfaceAt(hole.position);
      fx.stomp(here, at, (hole.out ? 10 : 7) * WORM_SCALE, now, surface);
      fx.stomp(here, { e: at.e + 2.5 * WORM_SCALE, n: at.n - 2 * WORM_SCALE, u: at.u }, (hole.out ? 7 : 5) * WORM_SCALE, now + 140, surface);
      addWormCrater(hole.position, hole.altitude, now);
      stompHandler(hole.out ? 1 : 0.75);
      if (hole.out) dragonStrike({ e: at.e, n: at.n, u: at.u + 2 * WORM_SCALE }, WORM_BURST_RADIUS, WORM_BURST_DAMAGE, now, here, heading);
    }
    // RMB let go under the ground: up out of it half way, with a roar, the earth thrown up round it
    if (motion.peekSeq !== wormPeekSeq) {
      const fresh = wormPeekSeq >= 0;
      wormPeekSeq = motion.peekSeq;
      if (fresh) {
        const surface = map.surfaceAt(here);
        fx.stomp(here, { e: 0, n: 0, u: 0 }, 9 * WORM_SCALE, now, surface);
        fx.stomp(here, { e: 2.5 * WORM_SCALE, n: -2 * WORM_SCALE, u: 0 }, 6 * WORM_SCALE, now + 140, surface);
        addWormCrater(here, map.groundAt(here, carAlt) ?? carAlt, now);
        stompHandler(1);
        shotHandler('wormRoar');
      }
    }
    // arching over from half way up: the jaws bite into the ground ahead, roaring, a new hole there
    const archQ = motion.arch?.q ?? -1;
    if (motion.arch && wormArchQ < WORM_ARCH_BITE && archQ >= WORM_ARCH_BITE) {
      const { at, heading: way } = motion.arch;
      const bite = offsetPosition(at, Math.sin(way) * WORM_ARCH_SPAN, Math.cos(way) * WORM_ARCH_SPAN);
      const ground = map.groundAt(bite, carAlt) ?? carAlt;
      const o = eastNorth(here, bite);
      const surface = map.surfaceAt(bite);
      fx.stomp(here, { e: o.east, n: o.north, u: ground - carAlt }, 9 * WORM_SCALE, now, surface);
      fx.stomp(here, { e: o.east + 2 * WORM_SCALE, n: o.north - 2.5 * WORM_SCALE, u: ground - carAlt }, 6 * WORM_SCALE, now + 140, surface);
      addWormCrater(bite, ground, now);
      stompHandler(0.85);
      shotHandler('wormRoar');
    }
    wormArchQ = archQ;
    // up on its tail, RMB: a roar, the column comes crashing down and its jaws slam the ground
    if (motion.slamSeq !== wormSlamSeq) {
      if (wormSlamSeq >= 0) shotHandler('wormRoar');
      wormSlamSeq = motion.slamSeq;
      wormSlamP = 0;
    }
    if (motion.slam && wormSlamP < WORM_SLAM_HIT && motion.slam.p >= WORM_SLAM_HIT) {
      const jaws = rig.rings[0];
      if (jaws) {
        const point = offsetPosition(here, jaws.e, jaws.n);
        const ground = map.groundAt(point, carAlt) ?? carAlt;
        const at = { e: jaws.e, n: jaws.n, u: ground - carAlt };
        const surface = map.surfaceAt(point);
        fx.stomp(here, at, 11 * WORM_SCALE, now, surface);
        fx.stomp(here, { e: at.e + 2.5 * WORM_SCALE, n: at.n - 2 * WORM_SCALE, u: at.u }, 7 * WORM_SCALE, now + 120, surface);
        stompHandler(1);
        dragonStrike({ e: at.e, n: at.n, u: at.u + 2 * WORM_SCALE }, WORM_SLAM_RADIUS, WORM_SLAM_DAMAGE, now, here, heading);
      }
    }
    wormSlamP = motion.slam?.p ?? 1;
    // flat on the ground, RMB tapped: it snaps into a C, and whatever its body sweeps over goes flying
    if (motion.swipeSeq !== wormSwipeSeq) {
      if (wormSwipeSeq >= 0) shotHandler('tail');
      wormSwipeSeq = motion.swipeSeq;
      dragonTailStruck.clear();
      tailContacts.length = 0;
    }
    if (motion.swipe && motion.swipe.p >= WORM_SWIPE_HIT[0] && motion.swipe.p <= WORM_SWIPE_HIT[1]) {
      const middle = rig.rings[(rig.rings.length - 1) / 2];
      const push = (target: TargetState) => {
        const d = eastNorth(here, target.position);
        const e = d.east - middle.e, n = d.north - middle.n, length = Math.hypot(e, n) || 1;
        return { e: e / length, n: n / length };
      };
      if (sweepHits([...rig.rings], WORM_SWIPE_RADIUS, WORM_SWIPE_DAMAGE, push, now, here, heading, carAlt)) stompHandler(1);
      if (now - dragonTailDustAt > 90) {
        dragonTailDustAt = now;
        swipeDust(rig, here, carAlt, now, here, carAlt);
      }
    }
    // the rings going down into the hole or coming up out of it throw the dirt about
    if (now - wormDustAt > 110) {
      wormDustAt = now;
      for (const ring of rig.rings) {
        if (ring.depth < 0.08 || ring.depth > 0.75 || Math.random() > 0.45) continue;
        const point = offsetPosition(here, ring.e, ring.n);
        const ground = map.groundAt(point, carAlt);
        if (ground != null) fx.stomp(here, { e: ring.e, n: ring.n, u: ground - carAlt }, 3.2 * WORM_SCALE, now, map.surfaceAt(point));
      }
      // under the ground, crawling: the earth heaves over the head
      if (motion.under && going > 0.9 && Math.abs(motion.speed) > 1 && Math.random() < 0.6) {
        const head = rig.rings[0];
        if (head) fx.stomp(here, { e: head.e, n: head.n, u: 0 }, 2.2 * WORM_SCALE, now, map.surfaceAt(here));
      }
    }
    // the sight where it would come up
    wormRing.visible = Boolean(motion.emerge);
    if (motion.emerge) {
      const pulse = 1 + 0.08 * Math.sin(now * 0.008);
      const { ahead } = motion.emerge, spot = offsetPosition(here, Math.sin(heading) * ahead, Math.cos(heading) * ahead);
      wormRing.position.set(0, (map.groundAt(spot, carAlt) ?? carAlt) - carAlt + 0.35, ahead);
      wormRing.scale.setScalar(pulse);
      wormRing.rotation.y = now * 0.0006;
      ((wormRing.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(motion.emerge.ok ? '#ffb02e' : '#ff2a1a');
    }
    // LMB held (not under the ground, but half way up out of it too): fireballs out of its jaws at the sight
    if (wormSpit && (motion.under ? motion.peek > 0.85 : going < 0.05) && now >= wormSpitAt) {
      wormSpitAt = now + WORM_FIREBALL_MS;
      const mouth = rig.mouth(heading);
      let dir = mouth.dir;
      const goal = aim ? { position: aim.ground, altitude: aim.altitude ?? map.groundAt(aim.ground) ?? carAlt } : null;
      if (goal) {
        const d = eastNorth(here, goal.position);
        const to = { e: d.east - mouth.at.e, n: d.north - mouth.at.n, u: goal.altitude - carAlt - mouth.at.u };
        const length = Math.hypot(to.e, to.n, to.u);
        if (length > 2) dir = { e: to.e / length, n: to.n / length, u: to.u / length };
      }
      const from = offsetPosition(here, mouth.at.e, mouth.at.n);
      // stood up (half way out of the ground, or on its tail) it spits them up and over, to come down
      // on the sight (with none, a good way ahead)
      if (motion.under || motion.rear > 0.5) {
        const ahead = offsetPosition(here, Math.sin(heading) * 150, Math.cos(heading) * 150);
        rockets.lobFireball(from, carAlt + mouth.at.u, goal ?? { position: ahead, altitude: map.groundAt(ahead, carAlt) ?? carAlt }, now,
          WORM_FIREBALL, { scale: WORM_FIREBALL_SCALE, round: true });
      }
      else rockets.launchFireball(from, carAlt + mouth.at.u, dir, now, WORM_FIREBALL,
        { scale: WORM_FIREBALL_SCALE, range: WORM_FIREBALL_RANGE, speed: WORM_FIREBALL_SPEED, round: true });
      playerShotHandler(false);
      shotHandler('fireball');
    }
  }

  function loadPlayerCar(next: Car, announce: boolean) {
    if (fused && !releaseDestruction && STORY_BEAST_IDS.includes(next.id)) {
      releaseDestruction = holdStartup(prewarmDestruction());
    }
    playerPaint = undefined;
    playerModel = undefined;
    if (currentCar.id === TIME_MACHINE_ID) updateTimeMachineJets(root.children[0], 0);
    currentCar = next;
    playerFlame = 0;
    playerWaterUntil = -Infinity;
    lastSecondaryShot = -Infinity;
    dinoClickAt = dinoTapUntil = -Infinity;
    dinoEyesHeld = roofGunHeld = shieldUp = false;
    dinoEyeRequestUntil = lastDinoEyeShot = -Infinity;
    fighterThrust = 0;
    fighterGearDown = 1;
    jetSalvos.length = 0;
    jetReload = jetTube = jetWave = jetNextWaveAt = 0;
    jetSingleStation = -1;
    batSalvo = null;
    batReload = 0;
    playerFallback = false;
    const token = ++carLoadToken;
    mech = null;
    spider = null;
    lizard = null;
    dragon = null;
    dragonRoared = false;
    dragonLanded = true;
    dragonRearVolley = 0;
    dragonChargeEnd();
    worm?.dispose();
    worm = null;
    if (wormWarm) { scene.remove(wormWarm.group); wormWarm = null; wormWarmed = false; }
    wormSpit = false;
    wormRing.visible = false;
    lizardFireAt = -Infinity;
    saucer = null;
    playerLightning = [];
    lightningReload = 0;
    spiderGun = 0;
    salvo = null;
    for (const laser of laserPulses) laser.pulse = null;
    const primary = factionPaint(next.id) ?? next.color;
    if (next.id === MECH_ID || trackedOf(next.id) || next.id === DINO_ID || isCopter(next.id)) {
      // built here from its parts, with its rig: it walks and turns its cabin
      const model = next.id === DINO_ID ? buildDinoMech(primary) : next.id === TANK_ID ? buildTank(primary)
        : next.id === POLICE_COPTER_ID ? buildPoliceCopter(primary)
        : next.id === HUNTER_ID ? buildCopter(primary)
        : next.id === BATTLE_TANK_ID ? buildBattleTank(primary)
        : buildMech({ ...mechLoadout, paint: primary });
      mech = new MechRig(model);
      installCarModel(model.root);
      if (announce) status(t('status.ready'));
      return;
    }
    if (next.id === WORM_ID) {
      worm = new WormRig(buildWorm());
      worm.body.ground = p => map.groundAt(p, height());
      installCarModel(worm.model.root);
      if (announce) status(t('status.ready'));
      return;
    }
    if (next.id === DRAGON_ID) {
      dragon = buildDragon();
      spider = new SpiderRig(dragon);
      batchDragonParts(dragon.root);
      installCarModel(dragon.root);
      if (announce) status(t('status.ready'));
      return;
    }
    if (isWallWalker(next.id)) {
      lizard = next.id === LIZARD_ID ? buildLizard(primary) : null;
      spider = new SpiderRig(lizard ?? buildSpider(primary));
      installCarModel(spider.model.root);
      if (announce) status(t('status.ready'));
      return;
    }
    if (next.id === SAUCER_ID) {
      saucer = buildUfo();
      const model = new THREE.Group();
      model.userData.width = next.length;
      model.position.y = SAUCER_HULL_LIFT;
      model.add(saucer.hull, saucer.beam, ...saucer.lightning);
      installCarModel(model);
      if (announce) status(t('status.ready'));
      return;
    }
    loadCar(next, false).then((model) => {
      if (disposed || token !== carLoadToken) { disposeObject(model); return; }
      installCarModel(model);
      if (announce) status(t('status.ready'));
    }).catch((error: unknown) => {
      if (disposed || token !== carLoadToken) return;
      console.error('Failed to load vehicle model', error);
      playerFallback = true;
      installCarModel(fallbackCar(next.color));
      if (announce) status(t('car.fallback'));
    });
  }

  // The parts of a frame (see render) that go through every car, coin and puff, each in a function of
  // its own. In one piece with the rest the frame was longer than V8 optimises at all (60 KB of
  // bytecode): it ran as plain code for good, and each number on the way was a piece of garbage.

  /** A car in the air comes down to the ground, one on the water goes under. */
  function settleTarget(target: TargetState, now: number, dt: number) {
    target.guard?.tick(now, dt);
    if (target.ufo || target.fighter || target.battle || target.city || carried?.id === target.id) return;
    if (target.car.id === POLICE_COPTER_ID) return; // pad or flight controller supplies altitude
    if (target.waterSink != null) {
      const depth = drownDepth(target.car.id, isLorry(target.car));
      target.altitude = Math.max(target.waterSink - depth, (target.altitude ?? target.waterSink) - dt * Math.max(2, depth * 0.45));
      return;
    }
    if (target.destroyed || target.altitude == null) return;
    if (target.rest && !target.fallVelocity && stands(target.rest, target)) return;
    const from = target.altitude, ground = map.groundAt(target.position, from);
    const fall = fallingVehicle(from, target.fallVelocity, ground, dt);
    target.altitude = fall.altitude;
    target.fallVelocity = fall.velocity;
    const water = map.waterLevelAt(target.position);
    if (water != null && ground != null && ground <= water + 0.15 && target.altitude <= water + 0.15) {
      // A water landing is a sunken wreck, without an explosion or shot coins.
      target.waterSink = water;
      releaseSurface(target);
      target.destroyed = true;
      target.hp = 0;
      target.deathPhase = 'wreck';
      target.wreckRestY = 0;
      target.root.traverse(child => { if (child.userData.beacon) child.visible = false; });
    } else if (ground === from && !target.fallVelocity) {
      standAt(target.rest ??= { lng: 0, lat: 0, altitude: null, ground: 0 }, target);
    }
  }

  /** The bolts of a laser on their way. */
  function drawLaserPulses(pulses: ReturnType<typeof createLaserPulses>, now: number, here: Position, heading: number, carAlt: number) {
    pulses.forEach(({ group, pulse }, i) => {
      group.visible = false;
      if (!pulse) return;
      const progress = (now - pulse.firedAt) / LASER_PULSE_TRAVEL_MS;
      if (progress >= 1) return;
      const from = scenePoint(here, pulse.from.position, heading, pulse.from.altitude - carAlt);
      const span = scenePoint(here, pulse.to.position, heading, pulse.to.altitude - carAlt).sub(from);
      const distance = span.length();
      if (distance < 0.05) return;
      const length = Math.min(LASER_PULSE_LENGTH, distance);
      const direction = span.divideScalar(distance);
      group.position.copy(from).addScaledVector(direction, (distance - length) * progress);
      group.quaternion.setFromUnitVectors(upAxis, direction);
      const w = (pulse.width ?? 1) * (1 + 0.25 * Math.sin(now * 0.05 + i * 2));
      group.scale.set(w, length, w);
      group.visible = true;
    });
  }

  /** where the car being drawn stands in the scene: one point for all of them, one after another */
  const targetAt = new THREE.Vector3();

  function drawTarget(target: TargetState, now: number, dt: number, gaitDt: number, here: Position, heading: number, carAlt: number) {
    if (target.headlights) target.headlights.visible = false;
    if (target.deathPhase === 'shattered') {
      target.root.visible = target.shadow.visible = false;
      if (target.webLine) target.webLine.visible = false;
      return;
    }
    // Restore last frame's draw cull before posing this frame's models.
    if (target.root.userData.farCulled) { target.root.userData.farCulled = false; target.root.visible = true; }
    if (target.laserPulses) drawLaserPulses(target.laserPulses, now, here, heading, carAlt);
    const web = !target.destroyed && target.city?.web;
    if (web) {
      if (!target.webLine) {
        const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
        const material = new THREE.LineBasicMaterial({ color: '#edfaff', transparent: true, opacity: 0.94 });
        target.webLine = new THREE.Line(geometry, material);
        target.webLine.frustumCulled = false;
        scene.add(target.webLine);
      }
      const strand = target.webLine.geometry.attributes.position;
      const start = scenePoint(here, target.position, heading, targetLift(target) + 2.7);
      const end = scenePoint(here, web.point, heading, web.altitude - carAlt);
      strand.setXYZ(0, start.x, start.y, start.z);
      strand.setXYZ(1, end.x, end.y, end.z);
      strand.needsUpdate = true;
      target.webLine.visible = true;
    } else if (target.webLine) target.webLine.visible = false;
    // held by the hauler: where it is put, not on its own ground
    const held = carried && carried.id === target.id && !target.destroyed ? carried : null;
    const offset = held ? scenePoint(here, held.position, heading, held.up, targetAt) : scenePoint(here, target.position, heading, targetLift(target), targetAt);
    if (target.fighter) {
      const age = target.destroyed ? (now - target.explodedAt) / 1000 : 0;
      const dive = 1 - Math.exp(-age * 1.2);
      const pitch = THREE.MathUtils.lerp(target.fighter.pitch, -0.66, dive);
      const roll = THREE.MathUtils.lerp(target.fighter.roll, target.fallRoll ?? 0, dive);
      if (target.destroyed) {
        const speed = target.speed ?? 75;
        const distance = speed * (1 - Math.exp(-age * 0.34)) / 0.34;
        const at = offsetPosition(target.position, Math.sin(target.heading) * distance, Math.cos(target.heading) * distance);
        const altitude = target.fighter.altitude - 17 * age ** 2;
        const road = map.groundAt(at, altitude) ?? 0;
        const roof = roofAt(at, altitude + 8);
        const floor = Math.max(road, roof ?? -Infinity);
        offset.copy(scenePoint(here, at, heading, altitude - carAlt));
        map.castMovingShadow(target.root, Math.max(0, altitude - floor));
        if (altitude <= floor + 3.5 * dive) {
          jetDebris.burst(at, Math.max(floor, altitude), target.heading, speed * Math.exp(-age * 0.34),
            undefined, target.root.children[0], pitch, roll, floor);
          const o = eastNorth(here, at);
          fx.altitude = carAlt;
          fx.explosion(here, { e: o.east, n: o.north, u: floor - carAlt + 1.2 }, 3.2, now, true, false);
          target.deathPhase = 'shattered';
          target.root.visible = target.shadow.visible = false;
          return;
        }
      }
      target.root.position.copy(offset);
      target.root.rotation.set(-pitch, heading - target.heading, roll, 'YXZ');
      placeFighterRollPivot(target.root);
      target.root.visible = target.loaded;
      const gear = fighterGear(target.root);
      if (gear?.visible) setFighterGear(gear, 0);
      target.shadow.visible = false;
      if (!target.destroyed && target.loaded) {
        layBodyShadow(target.shadow, target.root, target.position, target.altitude ?? carAlt, target.heading, target.fighter.pitch, offset, heading - target.heading, 1, 90, false, target.root.rotation);
      }
      if (target.fadeMats) { endFade(target.fadeMats); target.fadeMats = null; }
      updateFighterJets(target.root.children[0], target.destroyed ? 0 : 0.72);
      tintTarget(target, now < target.flashUntil || (target.destroyed && age < 0.12));
      return;
    }
    if (target.ufo && target.ufoModel) {
      const pose = target.ufo, model = target.ufoModel;
      target.root.position.copy(offset);
      const age = Math.max(0, now - target.explodedAt);
      model.update(now, pose.ground - pose.altitude, target.destroyed ? 'hover' : pose.phase, true, carried != null);
      if (target.destroyed) {
        const progress = Math.min(1, age / UFO_BLASTS[UFO_BLASTS.length - 1].ms);
        const tilt = 0.58 * progress;
        const phase = age * (0.008 + 0.005 * progress);
        model.hull.rotation.set(tilt * Math.cos(phase), model.hull.rotation.y + age * 0.0025, tilt * Math.sin(phase), 'YXZ');
        while (target.blastsLeft > 0) {
          const blast = UFO_BLASTS[UFO_BLASTS.length - target.blastsLeft];
          if (!blast || age < blast.ms) break;
          target.blastsLeft--;
          const position = offsetPosition(pose.position, blast.e, blast.n);
          const delta = eastNorth(here, position);
          const altitude = pose.altitude + blast.u;
          fx.altitude = carAlt;
          fx.explosion(here, { e: delta.east, n: delta.north, u: altitude - carAlt }, blast.size, now, true, false);
          shotHandler('rocket', position);
          if (target.blastsLeft === 0) fx.sphericalShockwave(position, altitude, 155, now);
        }
      }
      // its cloak: flickering out under the field's interference, then nothing (not even a shadow)
      const visible = (!target.destroyed || target.blastsLeft > 0) && (target.destroyed || pose.shown !== false);
      model.setGlitch(target.destroyed ? 0 : pose.glitch ?? 0, now);
      model.hull.visible = visible;
      if (!visible) model.beam.visible = false;
      const lift = pose.altitude - pose.ground;
      const shade = visible ? 1 - map.castMovingShadow(model.hull, lift) : 0;
      if (shade > 0.05) layShadow(target.shadow, offset.x, pose.ground - carAlt, offset.z, 0, lift, shade);
      else target.shadow.visible = false;
      tintTarget(target, target.destroyed || now < target.flashUntil);
      renderLightning(model, target.destroyed ? [] : pose.lightning, here, heading, carAlt, offset, now);
      return;
    }
    carDetail(target.root, offset.length(), nearCars);
    if (!target.destroyed && !target.parked && showsNear(target.root)) rollWheels(target.root, target.speed ?? 0, target.heading, dt);
    // The depth pass draws a solid body even at zero opacity. Fade the ground
    // decal with the car, then switch to its full shadow once it is opaque.
    if (target.fadeMats && !target.destroyed && !held && !target.city?.worm?.under && SILHOUETTE_SIZE[target.car.id] == null) {
      layShadow(target.shadow, offset.x, offset.y, offset.z, heading - target.heading, 0, 1, target.root.rotation);
    } else target.shadow.visible = false;
    // on the hook, in the beam, or a wreck: the sun shades it as anything else
    if (target.loaded && target.root.visible && (held || target.destroyed && target.deathPhase !== 'debris')) {
      const at = held ? carAlt + held.up : 0;
      map.castMovingShadow(target.root, held ? Math.max(0, at - (map.groundAt(held.position, at) ?? at)) : 0);
    }
    // fade in once the model is in and it stands on its own ground; a wreck is just there
    if (target.fadeMats && (target.destroyed || held)) { endFade(target.fadeMats); target.fadeMats = null; }
    if (!target.destroyed && !held) {
      let k = target.loaded ? 1 : 0;
      if (target.fadeMats) {
        if (target.shownAt == null && target.altitude != null) target.shownAt = now;
        k = target.shownAt == null ? 0 : Math.min(1, (now - target.shownAt) / FADE_IN_MS);
        if (k >= 1) { endFade(target.fadeMats); target.fadeMats = null; } else stepFade(target.fadeMats, k);
      }
      (target.shadow.material as THREE.MeshBasicMaterial).opacity *= k;
      if (k <= 0) target.shadow.visible = false;
    }
    if (target.destroyed) {
      const age = now - target.explodedAt;
      const dino = target.car.id === DINO_ID;
      if (target.deathPhase === 'debris') {
        target.root.position.copy(offset);
        target.root.rotation.set(0, heading - target.heading, 0, 'YXZ');
        return;
      }
      if (target.dragonDeath) {
        const death = target.dragonDeath;
        const { clearance, travel, impact, farewell, burst } = death.step(gaitDt);
        const drift = target.wreckMotion;
        if (travel && drift) {
          target.position = offsetPosition(drift.origin, travel * drift.east, travel * drift.north);
          offset.copy(scenePoint(here, target.position, heading, 0));
        }
        const floor = target.wreckFall?.to ?? target.altitude ?? carAlt;
        target.altitude = floor + clearance;
        target.root.position.set(offset.x, target.altitude - carAlt, offset.z);
        target.root.rotation.set(0, heading - target.heading, 0, 'YXZ');
        if (impact) {
          dragonTouchdownHandler(target.position);
          const rig = target.spiderRig!;
          dragonForefootDust(rig.model as DragonModel, rig, target.heading, here, carAlt, now, target.position, floor);
          const delta = eastNorth(here, target.position);
          fx.stomp(here, { e: delta.east, n: delta.north, u: floor - carAlt }, 7, now, map.surfaceAt(target.position));
        }
        if (farewell) sceneLayer.onDragonFarewell(target.position);
        if (burst) {
          shotHandler('dragonDeathBlast', target.position);
          fx.sphericalShockwave(target.position, floor + 3 * DRAGON_SCALE, 200, now);
        }
        if (death.done) {
          target.dragonDeath = undefined;
          target.deathPhase = 'debris';
          target.explodedAt = now;
        }
        return;
      }
      const tumbleMs = target.crushed ? 0 : target.rig?.model.tracks ? 640 : dino ? DINO_COLLAPSE_MS
        : target.rig?.model.copter ? 1850 : target.rig ? MECH_COLLAPSE_MS
        : target.spiderRig || target.wormRig ? 1550 : target.fling ? target.fling.seconds * 1000 : 1100;
      const motion = target.wreckMotion;
      if (motion && !target.fling && target.deathPhase === 'tumble') {
        const t = tumbleMs ? Math.min(1, age / tumbleMs) : 1;
        const slide = 1 - (1 - t) ** 2.4;
        target.position = offsetPosition(motion.origin, slide * motion.east, slide * motion.north);
        const fall = target.wreckFall;
        if (fall) {
          // Touch down before the last joint settles, even from cruising height.
          const landing = tumbleMs / 1000 * 0.78;
          const drop = Math.max(10, (fall.from - fall.to) / landing ** 2);
          target.altitude = fall.to <= fall.from ? Math.max(fall.to, fall.from - drop * (age / 1000) ** 2)
            : THREE.MathUtils.lerp(fall.from, fall.to, THREE.MathUtils.smoothstep(age, 0, 450));
        }
        offset.copy(scenePoint(here, target.position, heading, targetLift(target)));
      }
      if (target.crushed) target.root.scale.y = 1 - 0.53 * THREE.MathUtils.smoothstep(age, 0, 180);
      if (target.deathPhase === 'tumble') {
        const t = tumbleMs ? Math.min(1, age / tumbleMs) : 1;
        target.root.visible = true;
        if (target.rig?.model.tracks) {
          target.root.position.copy(offset);
          target.root.rotation.set(0, heading - target.heading, 0);
          target.wreckRestY = 0;
        } else if (target.rig) {
          collapseMech(target, target.rig, offset, heading, t);
        } else if (target.spiderRig) {
          collapseWallWalker(target, target.spiderRig, offset, heading, t);
        } else if (target.wormRig) {
          // it slumps where it lies: the rings stop, the jaws hang open
          target.root.position.copy(offset);
          target.root.rotation.set(0, heading - target.heading, 0, 'YXZ');
          target.wormRig.update(dt, target.position, target.heading, target.altitude ?? carAlt,
            { dead: true, fall: t, bearing: target.heading + (target.fallRoll ?? 0) });
        } else {
          const rock = Math.sin(t * Math.PI) * (1 - t);
          const turn = THREE.MathUtils.smoothstep(t, 0, 0.9);
          const roll = target.spinZ ? target.spinZ * turn : target.spinY * rock;
          let arc = target.velUp * rock;
          const fling = target.fling;
          if (fling) {
            // knocked flying: across the ground at its speed, up and down its arc, over the ground below it
            if (t < 1) {
              const moved = offsetPosition(target.position, fling.e * dt, fling.n * dt);
              target.position[0] = moved[0];
              target.position[1] = moved[1];
              const below = map.groundAt(target.position, target.altitude ?? undefined);
              if (below != null) target.altitude = below;
              offset.copy(scenePoint(here, target.position, heading, targetLift(target)));
            }
            const seconds = Math.min(fling.seconds, (now - fling.at) / 1000);
            arc = Math.max(0, fling.up * seconds - 0.5 * DRAGON_FLING_GRAVITY * seconds * seconds);
            if (t >= 1) target.fling = undefined;
          }
          target.root.position.copy(offset);
          target.root.rotation.set(target.spinX * rock, heading - target.heading + target.spinY * turn, roll, 'YXZ');
          restOnSurface(target, offset, modelFloor(target.root, false), arc);
        }
        applyChar(target, t * 0.35, motion?.burst === false ? 0 : 0.55 * (1 - t));
        if (t >= 1) {
          target.wreckQuat = target.root.quaternion.clone();
          target.wreckBakeHeading = heading;
          target.deathPhase = 'burn';
          target.root.position.copy(offset);
          target.root.position.y += target.wreckRestY;
          applyWreckPose(target, heading);
          if (dino) {
            fx.altitude = carAlt;
            const delta = eastNorth(here, target.position);
            fx.stomp(here, { e: delta.east, n: delta.north, u: offset.y }, 4, now, map.surfaceAt(target.position));
          }
        }
      } else if (target.deathPhase === 'burn') {
        // a couple of seconds of real fire on the wreck, then it smoulders out
        const burn = Math.min(1, (age - tumbleMs) / 2800);
        target.root.position.copy(offset);
        target.root.position.y += target.wreckRestY;
        applyWreckPose(target, heading);
        applyChar(target, 0.35 + burn * 0.65, 0);
        if (burn >= 1) {
          putOut(target);
          target.deathPhase = 'wreck';
          applyChar(target, 1, 0);
        }
      } else {
        target.root.position.copy(offset);
        target.root.position.y += target.wreckRestY;
        applyWreckPose(target, heading);
      }
      if (motion && target.looseParts) {
        const fall = target.wreckFall;
        const base = scenePoint(here, motion.origin, heading, fall ? fall.from - carAlt : offset.y);
        for (const part of target.looseParts) {
          part.place(base, heading - target.heading);
          part.pose(age * 0.001, fall ? fall.to - fall.from : 0);
          if (motion.burst) part.burn(scene, age * 0.001, p => {
            fx.altitude = carAlt;
            fx.blackSmoke(here, { e: p.z * Math.sin(heading) - p.x * Math.cos(heading),
              n: p.z * Math.cos(heading) + p.x * Math.sin(heading), u: p.y }, now, 0.55, 1800);
          });
        }
        // The final relative transforms now follow the baked pose and the camera together.
        if (age >= 4100) target.looseParts = undefined;
      }
      if (target.deathPhase !== 'wreck' && (motion ? motion.burst : target.deathPhase === 'burn')) {
        const strength = 1 - THREE.MathUtils.smoothstep(age - tumbleMs, 1050, 2800);
        wreckFire(target, here, heading, now, strength);
      }
      return;
    }
    target.root.position.copy(offset);
    // a held car leans with the truck under it (pitch > 0: nose up)
    const road = held ? null : trafficPose(target);
    if (road) target.root.position.y = road.altitude - carAlt;
    const lean = held ? 0 : target.lean ?? 0;
    if (lean) {
      const lift = Math.abs(Math.sin(lean)) * 0.4 + Math.max(0, -Math.cos(lean)) * 0.75;
      if (lift > 0.05) target.root.position.y += lift;
    }
    target.root.rotation.set(-(held?.pitch ?? road?.pitch ?? 0), heading - (held?.heading ?? target.heading),
      held?.roll ?? (road?.roll ?? 0) + lean, 'YXZ');
    if (night > 0.02 && target.loaded && target.root.visible && !target.parked && !held
      // (the height counts: from a plane at 370 m every car under it had its two beams, two draws each)
      && target.root.children[0]?.userData.roadModel === target.car.path && Math.hypot(offset.x, offset.y, offset.z) < 225) {
      target.headlights ??= makeRoadHeadlights(roadBeamMaterial);
      placeRoadHeadlights(target.headlights, target.root, target.car, !showsFar(target.root));
    }
    if (held?.struggle != null) {
      // The beam owns the body transform. Animate the joints in the air, without planting
      // the feet on the street below or firing from a stale aim.
      const at = carAlt + held.up;
      target.wormRig?.update(dt, held.position, held.heading, target.altitude ?? at, { struggle: held.struggle });
      target.rig?.update(gaitDt, held.position, held.heading, at, 0, target.rig.model.dino ? dinoFooting : footing, null,
        { boost: 0, up: 0, night, airborne: true, struggle: held.struggle });
      if (target.spiderRig) {
        (target.spiderRig.model as Partial<DragonModel>).fly?.(false, 0);
        target.spiderRig.update(dt, held.position, held.heading, at, 0, wallWalkerFooting(target.car.id), null,
          { airborne: true, crouch: 0, struggle: held.struggle });
      }
    }
    if (target.spiderRig && !held) {
      if (target.prepareShadow?.()) target.prepareShadow = undefined;
      const targetAltitude = target.altitude ?? carAlt;
      const size = SILHOUETTE_SIZE[target.car.id] ?? 1.5;
      // a dragon still dropping out of its portal hangs its legs
      const falling = target.city?.arrival != null && target.city.arrival < DRAGON_LANDS;
      // …and before it starts down it is not there at all: only the music, then the portal
      const unborn = target.car.id === DRAGON_ID && target.city?.arrival != null && target.city.arrival < DRAGON_FALL_FROM;
      target.root.visible = !unborn;
      const beast = target.spiderRig.model as Partial<DragonModel>;
      const rear = beast.rearState?.();
      beast.breathe?.(!rear && now < (target.cityBreathUntil ?? 0));
      // down out of the portal upright on slow wingbeats, legs hanging, the heads looking about;
      // landed, it tips forward onto all fours
      // and now and then it takes wing across town (or after the player): wings out, legs tucked
      const flying = target.car.id === DRAGON_ID && target.city?.flying != null;
      if (target.car.id === DRAGON_ID) { beast.fly?.(falling || flying, target.city?.flying?.bank ?? 0, falling); beast.descend?.(falling); }
      const gathering = target.car.id === DRAGON_ID ? target.city?.gather ?? 0 : 0;
      beast.gather?.(gathering > 0.02);
      if (gathering > 0.02 && beast.heads && target.spiderRig) {
        cityDragonGather(target, beast as DragonModel, target.spiderRig, here, heading, carAlt, gathering);
      } else if (target.chargeBalls) for (const ball of target.chargeBalls) ball.visible = false;
      // headlights wait until it is down on all fours, not the landing roar on its hind legs
      const waitForPaws = target.car.id === DRAGON_ID && !target.dragonOnPaws
        && (falling || target.city?.arrival != null || target.dragonLanded);
      const lampLevel = target.parked ? 0 : target.car.id === DRAGON_ID
        ? cityDragonLamps(target, !falling && !flying && !waitForPaws, now) : night;
      const clearance = target.car.id === DRAGON_ID && lampLevel > 0.02
        ? targetAltitude - (map.groundAt(target.position, null) ?? targetAltitude) : 0;
      target.spiderRig.model.setHeadlights?.(lampLevel, clearance);
      target.spiderRig.update(dt, target.position, target.heading, targetAltitude,
        target.city?.pitch ?? 0, wallWalkerFooting(target.car.id),
        beast.biteState?.()?.target ?? target.city?.look ?? (target.city?.shot ? { position: target.city.shot.point, altitude: target.city.shot.altitude } : target.battle?.aim ?? null),
        target.city ? { airborne: falling || flying, crouch: 0, wallGrip: target.city.grip } : undefined);
      const rearAfter = beast.rearState?.();
      if (beast.heads) {
        const round = rearVolleyIndex(rearAfter?.progress);
        if (round > (target.rearVolley ?? 0) && metersBetween(here, target.position) < 1500) {
          roarVolley(beast.heads, target.spiderRig, target.position, targetAltitude, target.heading, now, cityRockets);
          shotHandler('dragonRearVolley', target.position);
        }
        target.rearVolley = round;
      }
      if (beast.feet && (rear?.height ?? 0) > DRAGON_REAR_TOUCHDOWN_HEIGHT && (rearAfter?.height ?? 0) <= DRAGON_REAR_TOUCHDOWN_HEIGHT) {
        target.dragonOnPaws = true;
        dragonTouchdownHandler(target.position);
        if (metersBetween(here, target.position) < 1500) {
          dragonForefootDust({ feet: beast.feet }, target.spiderRig, target.heading, here, carAlt, now, target.position, targetAltitude);
        }
      } else if (target.car.id === DRAGON_ID && target.dragonLanded && !rearAfter) {
        target.dragonOnPaws = true;
      }
      if (!unborn && Math.hypot(offset.x, offset.z) < silhouetteReach(size)) layBodyShadow(target.shadow, target.spiderRig.model.root, target.position,
        targetAltitude, target.heading, 0, offset, heading - target.heading, size);
      if (target.car.id === DRAGON_ID) { dragonArrival(target, here, heading, carAlt, now); cityDragonSpiral(target, here, carAlt, now); }
    }
    // Even a quick tap gets a response. Finish the strike after an early release.
    if (target.spiderRig && (held?.retort || target.beamRetort)) {
      if (held?.retort) {
        if (!target.beamRetort || held.retort.age < target.beamRetort.age) sceneLayer.onDragonAttack(held.position);
        target.beamRetort = { ...held.retort };
      } else if (target.beamRetort) target.beamRetort.age += dt;
      const attack = target.beamRetort;
      if (attack && !target.destroyed && attack.age < 0.88) {
        dragonRetort(target.spiderRig, attack, held?.position ?? target.position, held?.heading ?? target.heading,
          targetLift(target), fx, here, carAlt, now, dt);
        if (attack.kind === 'fire' && attack.age > 0.5) target.flameSoundUntil = now + 90;
      } else target.beamRetort = undefined;
    }
    if (target.wormRig && !held) {
      liveWorm(target, target.wormRig, target.city?.worm, 0, dt, now, here, carAlt);
      if (!target.destroyed && !target.city?.worm?.under && Math.hypot(offset.x, offset.z) < silhouetteReach(SILHOUETTE_SIZE[WORM_ID] ?? 1)) {
        layBodyShadow(target.shadow, target.wormRig.model.root, target.position, target.altitude ?? carAlt, target.heading, 0, offset, heading - target.heading, SILHOUETTE_SIZE[WORM_ID]);
      }
    }
    if (target.rig && !held) {
      const standsAt = target.altitude ?? carAlt;
      target.rig.launching = now < (target.rocketPoseUntil ?? 0);
      const lastShot = target.city?.shot ?? target.battleBreath;
      if (lastShot && lastShot.seq !== target.aimSeq) { target.aimSeq = lastShot.seq; target.aimUntil = now + 1500; }
      // (it looks at what it shoots at, while it does: not at a shot long gone, nor at its own feet when it roars or kicks)
      const cityAim = lastShot && lastShot.kind !== 'roar' && lastShot.kind !== 'ram' && now < (target.aimUntil ?? 0) ? lastShot : undefined;
      const breathing = Boolean(cityAim && cityAim.kind !== 'eyes' && target.rig.model.dino
        && (cityAim.seq !== target.lastCityShot || now < (target.cityBreathUntil ?? 0)));
      const look = target.city?.look;
      target.rig.update(gaitDt, target.position, target.heading, standsAt, target.speed ?? 0,
        target.rig.model.dino ? dinoFooting : footing, target.parked ? null : cityAim ? { position: cityAim.point, altitude: cityAim.altitude }
          : look ? look : target.battle ? target.battle.aim : target.city ? null : { position: here, altitude: carAlt + (mech ? 4 : 1) }, { boost: target.boost ?? 0, up: 0, night: target.parked ? 0 : night, breathing });
      mechSlideDust(target.rig, here, carAlt, dt, now, target.boost ?? 0);
      if (target.rig.model.copter && !target.parked) {
        // a bot's Hunter leans from how it moves: nose down as it speeds up and at speed, banked into its turns
        const track = copterTracks.get(target.rig) ?? { heading: target.heading, speed: target.speed ?? 0, pitch: 0, roll: 0 };
        const speedNow = target.speed ?? 0, step = Math.max(1e-3, gaitDt);
        const turn = Math.atan2(Math.sin(target.heading - track.heading), Math.cos(target.heading - track.heading)) / step;
        const ease = 1 - Math.exp(-step * 3);
        track.pitch += (Math.max(-0.3, Math.min(0.3, 0.1 * speedNow / 125 + 0.012 * (speedNow - track.speed) / step)) - track.pitch) * ease;
        track.roll += (Math.max(-0.45, Math.min(0.45, turn * Math.abs(speedNow) * 0.02)) - track.roll) * ease;
        track.heading = target.heading;
        track.speed = speedNow;
        copterTracks.set(target.rig, track);
        poseCopterRig(target.rig, track.pitch, track.roll, target.position, standsAt, gaitDt);
      }
      const size = SILHOUETTE_SIZE[target.car.id] ?? 1;
      if (!target.destroyed && Math.hypot(offset.x, offset.z) < silhouetteReach(size)) layBodyShadow(target.shadow,
        target.rig.model.root, target.position, standsAt, target.heading, 0, offset, heading - target.heading, size, target.rig.model.copter ? 90 : undefined);
      if (!immobilized(target.id, now)) stepEnemySalvo(target, now, here, heading, carAlt);
      armTubes(target.rig.model.rocketMuzzles, now);
      if (target.rig.stomp) {
        const o = eastNorth(here, target.rig.stomp.position);
        fx.altitude = carAlt;
        const stamp = target.rig.stomp.stamp === true;
        fx.stomp(here, { e: o.east, n: o.north, u: target.rig.stomp.altitude - carAlt }, stamp ? 2.4 * DINO_GROWTH : 1.2, now, map.surfaceAt(target.rig.stomp.position));
        // a stamp of the roaring T-rex: a thud and the ground shaking under us, harder the nearer it is
        const near = stamp ? 1 - Math.hypot(o.east, o.north) / STAMP_FELT_M : 0;
        if (near > 0.05) stompHandler(near, near);
      }
    }
    // A parked car can slide or spin after a bump while still marked parked.
    // Keep its shadow with the other vehicles, out of the cached street shadows.
    if (!held && !target.destroyed && !target.spiderRig && !target.wormRig && !target.rig && !target.fadeMats && target.loaded) {
      layBodyShadow(target.shadow, target.root, target.position, target.altitude ?? carAlt, target.heading, 0, offset, heading - target.heading, 1,
        undefined, false, target.root.rotation);
    }
    if (!held) updateSpawnShield(target, offset, now);
    const guarded = shielded(target, now);
    if (guarded || target.guardBubble) {
      guardBubble(target).update(now, dt, guarded, guardCenter, MECH_SHIELD_RADIUS);
    }
    tintTarget(target, !guarded && now < target.flashUntil);
    if (target.loaded && !target.destroyed && !held && !target.flashing) farCars.take(target.root);
    if ((target.city || target.battleBreath) && !immobilized(target.id, now)) cityFire(target, here, carAlt, now, dt);
  }

  /** Past the fog, or behind us: not drawn. A walking robot far off is drawn as its far copy. */
  function cullTarget(target: TargetState, now: number, here: Position) {
    if (target.ufo) return;
    if (target.car.id === DRAGON_ID || target.car.id === DINO_ID) { stitchParts(target, now); return; }
    const away = metersBetween(here, target.position);
    // a walking robot far off: its far copy, one mesh a material (see farCopyOf), standing as its body stands
    const live = target.spiderRig?.model.root ?? target.rig?.model.root;
    if (live) {
      // Both sculptures finish loading asynchronously. Their finish switch
      // is installed only once all the panels have been attached.
      if (fused && !target.destroyed && target.surface === undefined && target.rig?.model.setNightSteel) {
        target.surface = WalkerSurface.create(live);
        if (target.surface) scene.add(target.surface);
      }
      const far = target.loaded && !target.destroyed && !target.fadeMats && away > (live.userData.farShown ? FAR_COPY_AT - 40 : FAR_COPY_AT);
      let copy = farCopies.get(target);
      if (far && copy === undefined && canPrepareRig) {
        canPrepareRig = false;
        copy = farCopyOf(target, live);
      }
      if (copy) {
        copy.visible = far;
        if (far) { copy.position.copy(live.position); copy.quaternion.copy(live.quaternion); copy.scale.copy(live.scale); }
      }
      if (far && copy) { live.visible = false; live.userData.farShown = true; }
      else if (live.userData.farShown) { live.visible = true; live.userData.farShown = false; }
    }
    // Walkers disable per-part culling. Reject the whole distant rig,
    // leaving room for its moving parts, beams and nearby shadows.
    let culled = away >= 1600;
    if (!culled && live && !target.destroyed && away >= 300) {
      rigBounds.center.copy(target.root.position);
      culled = !vehicleFrustum.intersectsSphere(rigBounds);
    }
    if (target.root.visible && culled) {
      target.root.visible = false;
      target.root.userData.farCulled = true;
      target.shadow.visible = false;
    }
    // VehicleScene skips hidden branches, so restore the draw sibling
    // here, before the traversal that uploads the new pose.
    if (target.surface) target.surface.visible = target.root.visible && !!live?.visible;
    stitchParts(target, now);
  }

  function drawPickups(now: number, here: Position, heading: number, carAlt: number) {
    // Three only tests the aggregate bounds of an InstancedMesh.
    const sinHeading = Math.sin(heading), cosHeading = Math.cos(heading);
    const northScale = Math.PI / 180 * 6378137, eastScale = northScale * Math.cos(here[1] * Math.PI / 180);
    let coinCount = 0;
    const placePickup = (holder: THREE.Object3D, at: Position, up: number, yaw: number, instanced: boolean) => {
      const east = (at[0] - here[0]) * eastScale, north = (at[1] - here[1]) * northScale;
      holder.position.set(north * sinHeading - east * cosHeading, up, north * cosHeading + east * sinHeading);
      if (instanced) {
        coinBounds.center.copy(holder.position);
        if (coinCount >= COIN_CAPACITY || !vehicleFrustum.intersectsSphere(coinBounds)) return;
      }
      holder.rotation.y = yaw;
      if (!instanced) return;
      holder.updateMatrix();
      for (const part of coinParts) part.setMatrixAt(coinCount, holder.matrix);
      coinCount++;
    };
    for (const pickup of pickups.values()) {
      // stand on the ground under the pickup, not at the car's height
      if (pickup.ground == null) pickup.ground = map.groundAt(pickup.position);
      const lift = (pickup.ground ?? carAlt) - carAlt;
      if (pickup.coin && pickup.drop && now < pickup.drop.at + DROP_MS) {
        // thrown out of a wreck: rolls out a couple of metres, three bounces getting lower
        const t = Math.max(0, (now - pickup.drop.at) / DROP_MS);
        const roll = 1 - (1 - t) ** 3;
        const { from } = pickup.drop;
        const at: Position = [from[0] + (pickup.position[0] - from[0]) * roll, from[1] + (pickup.position[1] - from[1]) * roll];
        const hop = 1.5 * Math.abs(Math.sin(Math.PI * 3 * t)) * (1 - t) ** 1.6
          // thrown from up on a train car: falls from there first
          + Math.max(0, (pickup.drop.up ?? 0) - 0.78) * Math.max(0, 1 - t * 3) ** 2;
        placePickup(pickup.mesh, at, lift + 0.78 + hop, now * 0.012 + pickup.phase, pickup.instanced);
      } else if (pickup.coin) {
        // 1 m coin hovering just above the road, turning about its upright axis
        placePickup(pickup.mesh, pickup.position, lift + pickupHover(now, pickup.phase), now * 0.0032 + pickup.phase, pickup.instanced);
      } else {
        placePickup(pickup.mesh, pickup.position, lift + 0.42 + Math.sin(now * 0.002 + pickup.phase) * 0.07, now * 0.0007, false);
      }
    }
    // a taken coin: jumps ~1.2 m up spinning fast and vanishes on the way down (POP_MS in
    // all), before it is back at its hover
    for (let i = popping.length - 1; i >= 0; i--) {
      const pop = popping[i];
      const t = (now - pop.born) / 1000;
      if (t * 1000 >= POP_MS) {
        scene.remove(pop.mesh);
        popping.splice(i, 1);
        continue;
      }
      if (pop.ground == null) pop.ground = map.groundAt(pop.position);
      const lift = (pop.ground ?? height()) - height();
      const up = Math.max(0.05, 0.78 + 6.5 * t - 9 * t * t);
      const fade = Math.min(1, Math.max(0, (POP_MS / 1000 - t) / 0.22));
      pop.mesh.scale.setScalar(Math.max(0.001, fade));
      placePickup(pop.mesh, pop.position, lift + up, pop.phase + t * 22, pop.instanced);
    }
    for (const part of coinParts) {
      part.count = coinCount;
      part.instanceMatrix.clearUpdateRanges();
      if (coinCount) {
        part.instanceMatrix.addUpdateRange(0, coinCount * 16);
        part.instanceMatrix.needsUpdate = true;
      }
    }
  }

  function driftPuffs(now: number, dt: number, heading: number) {
    let livePuffs = 0;
    for (const puff of puffs) {
      if (!puff.active) continue;
      const age = now - puff.born;
      if (age >= puff.life) {
        puff.active = false;
        continue;
      }
      offsetPosition(puff.place, puff.east * dt, puff.north * dt, puff.place);
      puff.up += dt * puff.rise;
      puff.east *= 1 - 0.4 * dt;
      puff.north *= 1 - 0.4 * dt;
      const offset = eastNorth(vehicle.position, puff.place);
      const fade = 1 - age / puff.life;
      const puffScale = puff.size * (1 + (1 - fade) * 2.2);
      puffMatrix.makeScale(puffScale, puffScale, puffScale)
        .setPosition(offset.north * Math.sin(heading) - offset.east * Math.cos(heading), puff.up, offset.north * Math.cos(heading) + offset.east * Math.sin(heading));
      puffCloud.mesh.setMatrixAt(livePuffs, puffMatrix);
      puffCloud.fade.array[livePuffs++] = 0.82 * fade;
    }
    // the live puffs stand first in the buffers: the dead ones are not drawn at all
    puffCloud.mesh.count = livePuffs;
    puffCloud.mesh.visible = livePuffs > 0;
    if (livePuffs) {
      const matrices = puffCloud.mesh.instanceMatrix;
      matrices.clearUpdateRanges();
      matrices.addUpdateRange(0, livePuffs * 16);
      puffCloud.fade.clearUpdateRanges();
      puffCloud.fade.addUpdateRange(0, livePuffs);
      matrices.needsUpdate = puffCloud.fade.needsUpdate = true;
    }
  }

  const sceneLayer: VehicleSceneLayer = {
    id: 'vehicle',
    type: 'custom',
    get playerAxles() { return tyreSpotsOf === root.children[0] ? playerAxles : undefined; },
    setAim(next) { aim = next; },
    playerFireIncidents() {
      const byHouse = new Map(windowFires.playerIncidents().map(incident => [incident.house, incident]));
      for (const { response } of roofFires.values()) {
        if (!response) continue;
        const windows = byHouse.get(response.house);
        if (windows) {
          windows.started = Math.min(windows.started, response.started);
          windows.windows++;
        } else byHouse.set(response.house, response);
      }
      return [...byHouse.values()];
    },
    sprayFire(from, incident, now) {
      const { pane } = incident;
      const current = fireResponseJets.find(jet => jet.incident.pane === pane);
      if (current) return current.reachesFire;
      const base = map.groundAt(from, null);
      if (base == null) return false;
      const impact = eastNorth(from, pane.at);
      const fromEnu = { e: 0, n: 0, u: base + 3.2 };
      const hit = { e: impact.east + pane.oe * 0.30, n: impact.north + pane.on * 0.30, u: pane.altitude + (incident.roof ? 0.45 : 0) };
      const path = aimedHose(fromEnu, hit, 70);
      if (!path) return false;
      let reachesFire = Math.hypot(path.impact.e - hit.e, path.impact.n - hit.n, path.impact.u - hit.u) <= 0.35;
      let previous = from, altitude = base + 3.2;
      const duration = path.duration;
      for (let i = 1; i <= 8; i++) {
        const p = hosePoint(path.from, path.velocity, duration * i / 8);
        const next = offsetPosition(from, p.e, p.n), nextAltitude = p.u;
        const wall = map.raycastBuildings(previous, altitude, next, nextAltitude);
        if (wall) {
          const d = eastNorth(from, wall.point);
          const speed = Math.hypot(path.velocity.e, path.velocity.n);
          path.duration = speed > 0.01 ? Math.max(0.06, Math.hypot(d.east, d.north) / speed) : duration * i / 8;
          path.impact = { e: d.east, n: d.north, u: wall.altitude };
          reachesFire = Math.hypot(d.east - hit.e, d.north - hit.n, wall.altitude - hit.u) < 0.85;
          break;
        }
        previous = next;
        altitude = nextAltitude;
      }
      const until = now + (reachesFire ? 2300 : 1550);
      fireResponseJets.push({ incident, from: [...from], path, reachesFire, until, next: now, arrives: until });
      return reachesFire;
    },
    aimTarget() {
      if (!aim || !map) return null;
      const altitude = aim.altitude ?? map.groundAt(aim.ground) ?? height();
      return { position: [...aim.ground] as Position, altitude, wall: Boolean(aim.wall) };
    },
    setHoldFire(on) {
      holdFire = on;
      if (on) { jetSalvos.length = 0; batSalvo = null; }
    },
    setFiring(value) {
      // the worm spits fireballs, it has no gun
      wormSpit = value && worm != null;
      if (worm) { firing = false; return; }
      // the dragon: a click bites, a hold breathes fire; on the wing the button down starts its fireballs
      // growing (as soon as the last three allow), and letting it go sends them
      if (dragon && value && !firing) {
        dragonDownAt = performance.now();
        if (dragonAir) { dragonChargeAt = Math.max(dragonDownAt, dragonVolleyAt); dragonChargeThrob = 0; }
      }
      if (dragon && !dragonAir && !dragon.rearState() && !value && firing && performance.now() - dragonDownAt < DRAGON_HOLD_MS) dragonBite(vehicle.heading);
      firing = value;
      if (!value) {
        dinoTapUntil = -Infinity;
        if (currentCar.id !== POLICE_COPTER_ID) playerWaterUntil = -Infinity;
      }
    },
    wormHole() {
      // in or out, it roars as it bites through the ground
      shotHandler('wormRoar');
    },
    dragonTail(side, under = false) {
      if (!dragon || dragon.tailState() || dragon.rearState()) return false;
      dragon.tailStrike(side, under);
      dragonTailStruck.clear();
      tailContacts.length = 0;
      dragonTailTip = null;
      shotHandler('tail');
      // a short roar with it, on the ground or in the air
      shotHandler('dragonTailRoar');
      return true;
    },
    flameIntensity: () => playerFlame,
    waterSpraying: (now) => !holdFire && aim != null && now < playerWaterUntil
      && (currentCar.id === POLICE_COPTER_ID ? !!hunterMotion().water : firing),
    flameSources(now) {
      const active: ReturnType<VehicleSceneLayer['flameSources']> = [];
      for (const target of targets.values()) {
        if (target.destroyed || now >= (target.flameSoundUntil ?? 0)) continue;
        const large = target.car.id === DINO_ID || target.car.id === DRAGON_ID;
        active.push({ position: target.position, strength: large ? 1 : 0.73 });
      }
      return active;
    },
    dinoPrimaryDown() {
      if (!mech?.model.dino || mech.roaring) return;
      const now = performance.now();
      if (now - dinoClickAt < dinoClickGap) {
        dinoClickAt = dinoTapUntil = -Infinity;
        firing = false;
        if (mech.startDinoRoar()) {
          nextRoarEyeShot = now + 260;
          shotHandler('roar');
          // stamping as it roars, as the city's T-rexes do
          mech.stampDino(DINO_ROAR_STAMPS.count, DINO_ROAR_STAMPS.seconds);
        }
      } else {
        dinoClickAt = now;
        firing = true;
      }
    },
    dinoPrimaryUp() {
      if (mech?.model.dino && !mech.roaring && performance.now() - dinoClickAt < dinoClickGap) {
        dinoTapUntil = dinoClickAt + dinoClickGap + 145;
      }
    },
    flashPlayer(duration) { playerFlashUntil = Math.max(playerFlashUntil, performance.now() + duration); },
    setShield(on) {
      // the offset from the root, in the scene's axes (the bubble is not turned with the root)
      if (on && !shieldUp) {
        shieldFit.radius = fitShield(root, scene, shieldFit.offset);
        shieldFit.offset.sub(root.position);
      }
      shieldUp = on;
    },
    shieldHit() { shield.hit(); },
    burnPlayer() {
      const now = performance.now();
      if (now - hoodSmokeAt < 40 || !map) return;
      hoodSmokeAt = now;
      const h = vehicle.heading;
      fx.altitude = height();
      fx.burning(vehicle.position, { e: Math.sin(h) * 1.5, n: Math.cos(h) * 1.5, u: 0.95 }, 0.8, now);
    },
    onRobotContact() {},
    onDragonArrival() {},
    onDragonFarewell() {},
    onDragonAttack() {},
    enemyShot(fromId, hit, secondHit) {
      const target = targets.get(fromId);
      if (!target || target.destroyed || !map || (target.rig && target.rig.aimError > 0.4)) return false;
      robotContact(target);
      const now = performance.now();
      const here = vehicle.position;
      const o = eastNorth(here, target.position);
      const lift = targetLift(target);
      const carAlt = height();
      const rig = target.rig;
      const weapon = rig?.model.build.arms.weapon;
      if (weapon === 'water' && rig) {
        for (const tube of rig.model.mgMuzzles) {
          const nozzle = rig.muzzleEnu(tube, vehicle.heading);
          const path = aimedHose(nozzle, { e: 0, n: 0, u: 0 });
          if (path) fireHose(here, carAlt, path, now, tube);
        }
        return true;
      }
      // the battle tank's one cannon fires shells (its arms part is a laser's in the rules)
      const shellGun = target.car.id === BATTLE_TANK_ID && Boolean(rig);
      const laser = weapon === 'laser' && !shellGun;
      const flame = weapon === 'flame';
      if (flame) target.flameSoundUntil = now + 240;
      else if (shellGun) shotHandler('heavyCannon', target.position, target.car.mass);
      else if (!laser) shotHandler('gun', target.position, target.car.mass);
      const paired = laser || flame;
      const firstArm = paired ? 0 : target.nextGunArm ?? 0;
      if (!paired) target.nextGunArm = 1 - firstArm;
      for (const [index, landed] of (paired ? [hit, secondHit] : [hit]).entries()) {
        const arm = firstArm + index;
        const muzzleAt: Enu = rig
          ? rig.muzzleEnu(rig.model.mgMuzzles[arm], vehicle.heading)
          : { e: o.east + Math.sin(target.heading) * (target.fighter ? 5.8 : 1.9),
            n: o.north + Math.cos(target.heading) * (target.fighter ? 5.8 : 1.9), u: lift + 1.2 };
        const spread = landed ? 0.3 : (2 + Math.random() * 2.5) * (Math.random() < 0.5 ? -1 : 1);
        const len = Math.hypot(muzzleAt.e, muzzleAt.n) || 1;
        const hitAt: Enu = {
          e: (Math.random() - 0.5) * 0.8 + (muzzleAt.n / len) * spread,
          n: (Math.random() - 0.5) * 0.8 - (muzzleAt.e / len) * spread,
          u: landed ? (mech ? 3.2 : 0.5) + Math.random() * 0.6 : 0.05,
        };
        const spot = offsetPosition(here, hitAt.e, hitAt.n);
        const shotLen = Math.hypot(hitAt.e - muzzleAt.e, hitAt.n - muzzleAt.n, hitAt.u - muzzleAt.u) || 1;
        const dir: Enu = { e: (hitAt.e - muzzleAt.e) / shotLen, n: (hitAt.n - muzzleAt.n) / shotLen, u: (hitAt.u - muzzleAt.u) / shotLen };
        fx.altitude = carAlt;
        let strikeAt = now;
        if (shellGun && rig) {
          rig.kick(0);
          const muzzle = offsetPosition(here, muzzleAt.e, muzzleAt.n);
          fx.cannonBlast(here, muzzleAt, dir, (map.groundAt(muzzle) ?? carAlt + lift) - carAlt, now,
            map.pavedAt(muzzle) ? 'paved' : map.surfaceAt(muzzle));
          strikeAt = now + fx.shell(here, muzzleAt, hitAt, now, SHELL_SPEED);
          // short of us into the water: only a splash (below)
          if (landed || !map.wetAt(spot)) {
            fx.explosion(here, hitAt, landed ? 1 : 1.3, strikeAt, true, !landed, hitAt.u - 0.5);
            window.setTimeout(() => shotHandler('impact', spot), strikeAt - now);
          }
        } else if (laser) {
          const pulses = target.laserPulses ??= createLaserPulses(scene);
          pulses[index].pulse = {
            from: { position: offsetPosition(here, muzzleAt.e, muzzleAt.n), altitude: carAlt + muzzleAt.u },
            to: { position: spot, altitude: carAlt + hitAt.u }, firedAt: now,
          };
        } else if (flame) {
          const ratio = Math.min(1, MECH_FLAME_RANGE / shotLen);
          fx.flameJet(here, muzzleAt, {
            e: muzzleAt.e + (hitAt.e - muzzleAt.e) * ratio,
            n: muzzleAt.n + (hitAt.n - muzzleAt.n) * ratio,
            u: muzzleAt.u + (hitAt.u - muzzleAt.u) * ratio,
          }, now);
        } else {
          rig?.kick(arm);
          fx.muzzle(here, muzzleAt, dir, now);
          fx.tracer(here, muzzleAt, hitAt, now);
        }
        if (flame) continue;
        if (landed) fx.impact(here, hitAt, { e: -dir.e, n: -dir.n, u: Math.max(0.35, -dir.u) }, strikeAt, { scale: 0.9 });
        else if (target.fighter) continue;
        else if (map.wetAt(spot)) waterStrike(spot, shellGun ? 1.3 : 0.3, strikeAt);
        else {
          const hard = map.pavedAt(spot);
          fx.impact(here, hitAt, { e: 0, n: 0, u: 1 }, strikeAt, { scale: 0.6, material: hard ? 'hard' : 'soil', surface: map.surfaceAt(spot) });
        }
        if (shellGun) break;
      }
      return true;
    },
    enemyRocket(fromId, position, altitude, all = false) {
      const target = targets.get(fromId);
      if (target?.fighter && !target.destroyed && map) {
        const now = performance.now();
        if (target.battle) target.recentShot = { seq: now, point: position, altitude, kind: 'rocket', hit: true };
        const { pitch, roll } = target.fighter;
        const dir = { e: Math.sin(target.heading) * Math.cos(pitch), n: Math.cos(target.heading) * Math.cos(pitch), u: Math.sin(pitch) };
        const tube = target.nextRocketTube ?? 0;
        const stations = all ? FIGHTER_HARDPOINTS : [FIGHTER_HARDPOINTS[tube % FIGHTER_HARDPOINTS.length]];
        if (!all) target.nextRocketTube = tube + 1;
        for (const { x, y, z } of stations) {
          const at = fighterPort(target.heading, pitch, roll, -x, z, y);
          enemyRockets.launch(offsetPosition(target.position, at.e, at.n), target.fighter.altitude + at.u,
            dir, { position, altitude }, now, FIGHTER_ROCKETS, all ? -x * 0.075 : 0, true, roll);
        }
        shotHandler('jetLaunch', target.position);
        return true;
      }
      const rig = target?.rig;
      if (!target || !rig || target.destroyed || target.enemySalvo || !map) return false;
      const now = performance.now();
      if (target.battle) target.recentShot = { seq: now, point: position, altitude, kind: 'rocket', hit: true };
      const remaining = all ? rig.model.rocketMuzzles.length : 1;
      target.enemySalvo = { next: now + 160, remaining, position, altitude };
      target.rocketPoseUntil = now + 390 + remaining * MECH_SALVO_STEP_MS;
      return true;
    },
    set onEnemyRocketHit(handler: (damage: number) => void) { enemyRocketHitHandler = handler; },
    get onRemoteHit() { return remoteHitHandler; },
    set onRemoteHit(handler: VehicleSceneLayer['onRemoteHit']) { remoteHitHandler = handler; },
    explodePlayer(size = 1, source) {
      const here = vehicle.position;
      const now = performance.now();
      if (size < 1) {
        // the burning trail of a falling wreck
        fx.altitude = height();
        fx.explosion(here, { e: Math.random() * 2 - 1, n: Math.random() * 2 - 1, u: 0.6 }, size, now, false, false);
        playerFlashUntil = Math.max(playerFlashUntil, now + 200);
        return;
      }
      const car = isWheeledCar(currentCar.id);
      if (mech || spider || worm || car && !shatters(currentCar)) {
        const id = `player-wreck-${++playerWreckSerial}`;
        addTarget({ id, car: currentCar, driver: '', position: [...here], heading: vehicle.heading,
          mechLoadout: { ...DEFAULT_LOADOUT, ...mechLoadout, paint: currentCar.color } });
        const wreck = targets.get(id);
        if (wreck) {
          extraIds.add(id);
          wreck.altitude = height();
          wreck.speed = vehicle.speed;
          if (mech) wreck.rig?.copyPose(mech);
          if (spider) wreck.spiderRig?.copyPose(spider);
          wreck.hp = 0;
          if (worm) wreck.wormRig?.copyPose(worm);
          playerBroken = true;
          destroyTarget(wreck, now, here, vehicle.heading, false, source, false, vehicle.strafe, false);
          if (wreck.dragonDeath) return { id, roarSeconds: wreck.dragonDeath.roarSeconds };
          return;
        }
      }
      fx.altitude = height();
      if (car) {
        const away = eastNorth(source ?? here, here);
        const speed = vehicle.speed ?? 0;
        const course = deathCourse(Math.sin(vehicle.heading) * speed, Math.cos(vehicle.heading) * speed,
          away.east, away.north, false);
        const scale = Math.min(0.2, 1.4 / (Math.hypot(course.e, course.n) || 1));
        carDebris.burstCar(here, height(), vehicle.heading, currentCar.color, { east: course.e * scale, north: course.n * scale });
        playerBroken = true;
      }
      fx.explosion(here, { e: 0, n: 0, u: 0.9 }, 2.2 * size, now, true);
    },
    smokePlayer(on) {
      playerSmoking = on;
      if (!on) smokeTrail = null;
    },
    shatterPlayer(speed, wall) {
      const here = vehicle.position;
      const ground = map?.groundAt(here, height() + 4) ?? height();
      // into a wall the jet goes to pieces up where it hit, and they come down from there
      const hit = Math.max(ground, height());
      jetDebris.burst(here, hit, vehicle.heading, speed, wall, playerModel, pitch(), roll(), ground);
      playerBroken = true;
      playerSmoking = false;
      smokeTrail = null;
    },
    restorePlayer() {
      shocks.delete('player');
      playerBroken = false;
      playerSmoking = false;
      smokeTrail = null;
    },
    plungeSplash(ms, scale, splash = true, level = height()) {
      const here = vehicle.position;
      const now = performance.now();
      fx.altitude = height();
      if (splash) fx.carSplash(here, { e: 0, n: 0, u: level - fx.altitude + 0.25 }, now, scale);
      if (ms > 0) sinkingUntil = now + ms;
    },
    waterRing(level, width) {
      fx.altitude = height();
      fx.waterRing(vehicle.position, level - height(), width, performance.now());
    },
    setCar(next) {
      if (next.id !== currentCar.id) shocks.delete('player');
      if (next.id === currentCar.id && next.path === currentCar.path && next.color === currentCar.color) return;
      playerBroken = playerSmoking = false;
      smokeTrail = null;
      if (spider && currentCar.id === SPIDER_ID && next.id === SPIDER_ID) {
        currentCar = next;
        spider.model.armor.color.set(loadCarPaint(next.id) ?? factionPaint(next.id) ?? next.color);
        if (playerPaint) setTones(playerPaint, next.id);
        map?.triggerRepaint();
        return;
      }
      loadPlayerCar(next, false);
    },
    fireRockets: fireSalvo,
    rocketLock: () => rocketLock && { x: rocketLock.x, y: rocketLock.y, locked: rocketLock.locked, seq: lockSeq,
      size: Math.max(30, Math.min(64, 2600 / Math.max(1, rocketLock.distance))) },
    cycleRocketLock() {
      if (canLock()) lockCyclePending = true;
    },
    layMine,
    detonateMines,
    dinoSecondaryDown() {
      if (!mech?.model.dino) return;
      dinoEyesHeld = true;
      if (!mech.roaring) dinoEyeRequestUntil = performance.now() + 200;
    },
    /** RMB held in the battle tank: the roof machine gun. */
    setRoofGun(on: boolean) { roofGunHeld = on && Boolean(mech?.model.roofGun); },
    dinoSecondaryUp(cancel = false) {
      dinoEyesHeld = false;
      if (cancel) dinoEyeRequestUntil = -Infinity;
    },
    dinoRoarShake: () => mech?.roarShake ?? 0,
    dragonRear() {
      if (!dragon || dragonAir || dragon.rearState() || dragon.tailState()) return false;
      dragon.rearUp();
      return true;
    },
    dragonSpiral() {
      const now = performance.now();
      if (!dragon || dragonAir || dragon.rearState() || dragon.tailState() || now - dragonSpiralAt < DRAGON_SPIRAL_MS) return false;
      dragonSpiralAt = now;
      // a beat to draw breath (and the roar), then the fireballs
      dragonSpiralNext = now + DRAGON_SPIRAL_LEAD_MS;
      dragonSpiralRound = 0;
      shotHandler('dragonSpiralRoar');
      return true;
    },
    dragonShake: () => {
      const rear = dragon?.rearState();
      return rear ? Math.min(1, rear.height * 1.4) * (0.6 + 0.4 * Math.abs(Math.sin(performance.now() / 90))) : 0;
    },
    fireLightning,
    recentBattleShot(id) {
      const shot = targets.get(id)?.recentShot;
      return shot && performance.now() - shot.seq <= 250 ? shot : undefined;
    },
    battleShot(id, position, altitude, kind, hit) {
      const unit = targets.get(id);
      if (!unit || unit.destroyed || !map) return;
      robotContact(unit);
      const now = performance.now();
      if (unit.sharedHp == null) unit.recentShot = { seq: now, point: position, altitude, kind, hit };
      if (kind === 'eyes' || kind === 'flame' || kind === 'fireball' || (kind === 'laser' && unit.car.id === SPIDER_ID)) {
        unit.battleBreath = { point: hit ? position : offsetPosition(position, 6 * (Math.random() - 0.5), 6 * (Math.random() - 0.5)),
          altitude: altitude + (hit ? 0 : 1.5), seq: now, kind: kind === 'eyes' ? 'eyes' : undefined };
        return;
      }
      const here = vehicle.position;
      const carAltitude = height();
      const a = eastNorth(here, unit.position), b = eastNorth(here, position);
      const muzzle = unit.rig?.model.mgMuzzles[0];
      const from = muzzle && unit.rig ? unit.rig.muzzleEnu(muzzle, vehicle.heading)
        : { e: a.east + Math.sin(unit.heading) * 2.2, n: a.north + Math.cos(unit.heading) * 2.2,
          u: targetLift(unit) + (unit.spiderRig ? 2.9 : 1.5) };
      let to = { e: b.east + (hit ? 0 : 4 * (Math.random() - 0.5)), n: b.north + (hit ? 0 : 4 * (Math.random() - 0.5)), u: altitude - carAltitude };
      if (kind === 'rocket') {
        const start = { position: offsetPosition(here, from.e, from.n), altitude: carAltitude + from.u };
        const end = offsetPosition(here, to.e, to.n);
        const ground = map.pickGround(start.position, start.altitude, end, altitude, true);
        const wall = resolveShot(start.position, start.altitude, ground?.point ?? end, ground?.altitude ?? altitude);
        const impact = wall ?? ground;
        if (impact) {
          const offset = eastNorth(here, impact.point);
          to = { e: offset.east, n: offset.north, u: impact.altitude - carAltitude };
        }
        shotHandler('launch', unit.position);
        if (impact || hit) showRocketExplosion(impact?.point ?? end, impact?.altitude ?? altitude,
          wall ? 'wall' : ground ? 'ground' : 'car', start, 1.65, now, wall?.normal);
      }
      const d = Math.hypot(to.e - from.e, to.n - from.n, to.u - from.u) || 1;
      const dir = { e: (to.e - from.e) / d, n: (to.n - from.n) / d, u: (to.u - from.u) / d };
      fx.altitude = carAltitude;
      if (kind === 'laser') {
        const pulses = unit.laserPulses ??= createLaserPulses(scene);
        pulses[0].pulse = { from: { position: offsetPosition(here, from.e, from.n), altitude: carAltitude + from.u },
          to: { position: offsetPosition(here, to.e, to.n), altitude }, firedAt: now };
      } else {
        if (kind === 'gun') shotHandler('gun', unit.position, unit.car.mass);
        fx.muzzle(here, from, dir, now);
        fx.tracer(here, from, to, now);
      }
      if (hit && kind !== 'rocket') fx.impact(here, to, dir, now);
    },
    focusLamps() {
      if (!playerShown || playerBroken || !root.visible) return null;
      const heading = vehicle.heading;
      if (playerHeadlights.visible) return roadLampPose(playerHeadlights, heading);
      if (dragon?.headlightPairs && spider && !dragonAir) {
        const rig = spider;
        return dragon.headlightPairs.map(({ lamps: [left, right], lampRange }) => ({
          ...eyeLampPose(rig.partEnu(left, heading), rig.partEnu(right, heading), rig.partEnu(left, heading, 0, true), Math.max(1, lampRange / 42)),
          power: 3.2,
          narrow: 0.35,
        }));
      }
      return spider?.headlights(heading) ?? mech?.lamps(heading) ?? null;
    },
    mechLanded(strength) {
      mech?.land(strength);
      // down off the jets: the dust it blows off the ground round its feet
      if (!map) return;
      const here = vehicle.position, carAlt = height();
      if (map.wetAt(here)) { fx.altitude = carAlt; fx.carSplash(here, { e: 0, n: 0, u: 0.2 }, performance.now()); return; }
      fx.altitude = carAlt;
      fx.landingDust(here, { e: 0, n: 0, u: 0 }, strength, performance.now(), map.surfaceAt(here));
    },
    setRoofs(fn, wallAt) { roofAt = fn; if (wallAt) climbWall = wallAt; },
    walkerAim(from, altitude, direction, max) {
      const now = performance.now();
      let first: number | null = null;
      const scan = (point: Position, base: number, shape?: RocketWalker) => {
        if (!shape || metersBetween(point, from) > max + 75) return;
        const d = eastNorth(point, from);
        const hit = traceWalker(shape, { e: d.east, n: d.north, u: altitude - base }, direction, 0.1, first ?? max);
        if (hit != null) first = hit;
      };
      for (const target of targets.values()) {
        if (canBeHit(target) && !target.fighter && !target.ufo && target.battle?.team !== 'blue' && target.altitude != null)
          scan(target.position, target.altitude, targetShape(target, now));
      }
      for (const remote of remotes.values()) {
        const { spec } = remote;
        scan(spec.position, spec.altitude, walkerShape(spec.car.id, spec.heading, spec.pitch, rigOf(remote), spec.roll));
      }
      return first;
    },
    coinAim(from, altitude, direction, max) {
      const now = performance.now();
      // Cover the spinning rim at every angle with a sphere centred on the hovering coin.
      const radius = COIN_RADIUS + 0.01;
      let first: number | null = null;
      for (const pickup of pickups.values()) {
        if (!pickup.instanced || pickup.drop && now < pickup.drop.at + DROP_MS) continue;
        const { east, north } = eastNorth(from, pickup.position);
        const limit = first ?? max;
        if (east * east + north * north > (limit + radius) ** 2) continue;
        pickup.ground ??= map.groundAt(pickup.position);
        const up = (pickup.ground ?? height()) + pickupHover(now, pickup.phase) - altitude;
        const along = east * direction.e + north * direction.n + up * direction.u;
        const offsetSq = east * east + north * north + up * up - along * along;
        const chordSq = radius * radius - offsetSq;
        if (chordSq < 0 || along < -radius || along > limit + radius) continue;
        const entry = Math.sqrt(chordSq);
        if (along + entry < 0) continue;
        const t = Math.max(0, along - entry);
        if (t <= limit) first = t;
      }
      return first;
    },
    setMechLoadout(loadout) {
      const before = resolveLoadout(mechLoadout), after = resolveLoadout(loadout);
      mechLoadout = loadout ? { ...loadout } : undefined;
      if (trackedOf(currentCar.id) || currentCar.id === DINO_ID) return;
      const onlyArms = before.chassis === after.chassis && before.cabin === after.cabin && before.shoulders === after.shoulders && before.paint === after.paint;
      if (mech && onlyArms) {
        if (before.arms !== after.arms) {
          replaceArms(mech.model, after.arms);
          for (const laser of laserPulses) laser.pulse = null;
        }
        map?.triggerRepaint();
        return;
      }
      // in it now: rebuilt with the new parts on the spot
      if (mech) loadPlayerCar(currentCar, false);
    },
    setTargets,
    setExtraTargets,
    plantPropWreck(id, opts = {}) {
      const target = targets.get(id);
      if (!target) return;
      const overturned = opts.overturned !== false;
      const burning = Boolean(opts.burning);
      releaseSurface(target);
      target.destroyed = true;
      target.root.traverse((child) => { if (child.userData.beacon) child.visible = false; });
      target.root.visible = true;
      target.blastsLeft = 0;
      target.velUp = 0;
      if (overturned) {
        const flip = (Math.random() < 0.5 ? 1 : -1) * Math.PI * (0.85 + Math.random() * 0.3);
        if (Math.random() < 0.5) {
          target.spinX = flip;
          target.spinZ = (Math.random() * 2 - 1) * 0.45;
        } else {
          target.spinZ = flip;
          target.spinX = (Math.random() * 2 - 1) * 0.45;
        }
        target.spinY = (Math.random() * 2 - 1) * 0.55;
      } else {
        // nosed into a wall / ditch: upright enough, slight lean
        target.spinX = (Math.random() * 2 - 1) * 0.22;
        target.spinZ = (Math.random() * 2 - 1) * 0.18;
        target.spinY = (Math.random() * 2 - 1) * 0.12;
      }
      target.charMats = captureCharMats(target.root);
      tintTarget(target, false);
      const heading = vehicle.heading;
      bakeWreckPose(target, heading);
      const now = performance.now();
      if (burning) {
        target.deathPhase = 'burn';
        // mid-burn: skip tumble, keep flames for a couple of seconds
        target.explodedAt = now - 1100;
        applyChar(target, 0.55, 0);
      } else {
        target.deathPhase = 'wreck';
        target.explodedAt = now - 5000;
        applyChar(target, 1, 0);
        putOut(target);
      }
    },
    setTargetHp,
    extraHealth: () => [...extraIds].map((id) => targets.get(id)).filter((t): t is TargetState => Boolean(t && canBeHit(t)))
      .map((t) => ({ id: t.id, driver: t.driver, color: (isCityRaider(t.car.id) ? BATTLE_PAINT.red : factionPaint(t.car.id)) ?? (t.city ? (isCityRaider(t.car.id) ? BATTLE_PAINT.red : BATTLE_PAINT.blue) : t.car.color),
        hp: t.hp, maxHp: t.ufo ? UFO_HP : t.car.maxHp, car: t.car, position: t.position, city: Boolean(t.city),
        altitude: t.ufo?.altitude ?? t.fighter?.altitude ?? t.altitude ?? undefined })),
    targetHp: (id) => {
      const target = targets.get(id);
      return target ? (target.destroyed ? 0 : target.hp) : null;
    },
    targetShield(id) {
      const target = targets.get(id);
      return !!target && shielded(target, performance.now());
    },
    get onTargetHit() { return targetHitHandler; },
    get onPlayerShot() { return playerShotHandler; },
    set onPlayerShot(handler: VehicleSceneLayer['onPlayerShot']) { playerShotHandler = handler; },
    set onTargetHit(handler: VehicleSceneLayer['onTargetHit']) { targetHitHandler = handler; },
    set onCarShove(handler: VehicleSceneLayer['onCarShove']) { carShoveHandler = handler; },
    get onTrainCoin() { return trainCoinHandler; },
    set onTrainCoin(handler: (point: Position, altitude: number) => void) { trainCoinHandler = handler; },
    get onShotCoins() { return shotCoinHandler; },
    set onShotCoins(handler: (from: Position, fromAlt: number, to: Position, toAlt: number) => void) { shotCoinHandler = handler; },
    get onTargetDestroyed() { return targetDestroyedHandler; },
    set onTargetDestroyed(handler: VehicleSceneLayer['onTargetDestroyed']) { targetDestroyedHandler = handler; },
    setRemotes,
    updateTargets,
    flashTarget(id, duration) {
      const target = targets.get(id);
      if (target && canBeHit(target)) target.flashUntil = Math.max(target.flashUntil, performance.now() + duration);
    },
    damageTarget(id, amount, reward = true, source) {
      const target = targets.get(id);
      if (!target || !canBeHit(target) || target.sharedHp != null || amount <= 0) return false;
      const now = performance.now();
      if (shieldAbsorbs(target, amount, now)) return false;
      target.hp = Math.max(0, target.hp - amount);
      target.flashUntil = Math.max(target.flashUntil, now + 160);
      if (target.hp === 0) {
        const here = vehicle.position;
        destroyTarget(target, now, here, vehicle.heading, reward, source);
      }
      return true;
    },
    tankRunOver(position, heading, speed, altitude) {
      if (!map) return false;
      const size = trackedOf(currentCar.id) ?? trackedOf(TANK_ID)!;
      const tank = { position, heading, speed, length: size.length, width: size.width };
      let crushed = false;
      for (const target of targets.values()) {
        if (target.destroyed || target.battle?.team === 'blue' || target.rig || target.spiderRig || target.wormRig || target.fighter || target.ufo || target.car.length > 6.4
          || carried?.id === target.id || metersBetween(position, target.position) > 9) continue;
        const base = map.groundAt(target.position, target.altitude ?? altitude);
        if (base == null || altitude - base > 1.45 || base - altitude > 0.9) continue;
        if (!resolveVehicleCollision(tank, { position: target.position, heading: target.heading, speed: 0, length: target.car.length })) continue;
        if (target.sharedHp != null) targetHitHandler(target.id, target.hp);
        else crushCar(target, base, performance.now());
        crushed = true;
      }
      return crushed;
    },
    tankWreckSupport(position, altitude) {
      let top: number | null = null;
      for (const target of crushedTargets) {
        const base = target.altitude;
        if (base == null || Math.abs(base - altitude) > 2 || metersBetween(position, target.position) > 4) continue;
        const { east, north } = eastNorth(target.position, position);
        const sin = Math.sin(target.heading), cos = Math.cos(target.heading);
        const rise = tankWreckRise(east * sin + north * cos, east * cos - north * sin, target.car.length);
        if (rise > 0) top = Math.max(top ?? -Infinity, base + rise);
      }
      return top;
    },
    lizardCarSupport,
    dinoRunOver,
    obstaclesNear,
    pushWreck(id, position) {
      const target = targets.get(id);
      if (!target?.destroyed) return;
      target.position = position;
      target.altitude = map.groundAt(position, target.altitude) ?? target.altitude;
    },
    aliveTargetCount: () => [...targets.values()].filter(target => !target.destroyed && !extraIds.has(target.id)).length,
    playingDeath: id => !!targets.get(id)?.dragonDeath,
    isTargetAlive: id => {
      const target = targets.get(id);
      return Boolean(target && !target.destroyed);
    },
    targetHealth: () => [...targets.values()].filter(target => !extraIds.has(target.id)).map(target => ({
      id: target.id,
      driver: target.driver,
      color: target.ufo ? MISSION_COLORS.invasion.main : target.car.color,
      hp: target.destroyed ? 0 : target.hp,
      maxHp: target.ufo ? UFO_HP : target.car.maxHp,
      car: target.car,
      position: target.position,
      altitude: target.ufo?.altitude ?? target.fighter?.altitude ?? target.altitude ?? undefined,
      team: target.battle?.team,
      arriving: stillArriving(target.city),
    })),
    cityCivilianTargets,
    shock,
    isShocked,
    immobilized,
    tractorTargets(point, reach) {
      // The city patrols, mission units and practice targets live outside the road traffic list.
      const out: ReturnType<VehicleSceneLayer['tractorTargets']> = [];
      for (const target of targets.values()) {
        if (!(target.city || target.battle || extraIds.has(target.id)) || target.ufo || target.sharedHp != null
          || target.battle?.team === 'blue' || !canBeHit(target) || stillArriving(target.city) || target.city?.worm?.under
          || metersBetween(point, target.position) > reach) continue;
        out.push({ id: target.id, car: target.car, position: target.position, heading: target.heading,
          altitude: height() + targetLift(target) });
      }
      return out;
    },
    abductTarget(id) {
      const target = targets.get(id);
      if (!target || !canBeHit(target)) return;
      // Defeated for the mission, with no wreck, explosion or second reward on the street.
      target.hp = 0;
      target.destroyed = true;
      target.deathPhase = 'shattered';
      target.root.visible = target.shadow.visible = false;
      shocks.delete(id);
      releaseSurface(target);
      putOut(target);
    },
    strikeLightning,
    strikeUfo,
    ufoCityTarget,
    setPickups,
    popPickup(id) {
      const pickup = pickups.get(id);
      if (!pickup) return;
      pickups.delete(id);
      popping.push({ position: [...pickup.position] as Position, mesh: pickup.mesh, ground: pickup.ground, born: performance.now(), phase: pickup.phase, instanced: pickup.instanced });
      map?.triggerRepaint();
    },
    get onBlast() { return blastHandler; },
    set onBlast(handler: VehicleSceneLayer['onBlast']) { blastHandler = handler; },
    get onTrainImpact() { return trainImpactHandler; },
    set onTrainImpact(handler: VehicleSceneLayer['onTrainImpact']) { trainImpactHandler = handler; },
    setSharedCraters(holes) {
      if (holes === sharedCraters) return;
      sharedCraters = holes;
      for (let i = wormCraters.length - 1; i >= 0; i--) {
        if (!holes?.some(h => h.id === wormCraters[i].id)) removeCrater(i);
      }
      sceneLayer.onTrackHoles?.([]);
      for (const hole of holes ?? []) {
        if (!wormCraters.some(c => c.id === hole.id)) addWormCrater(hole.position, hole.altitude, hole.id, hole.id);
      }
    },
    setTrainFires(list) {
      const seen = new Set<string>();
      for (const spec of list) {
        seen.add(spec.id);
        let entry = trainFires.get(spec.id);
        if (!entry) {
          const fire = new WreckFire(spec.length * 0.7, 2.4);
          scene.add(fire.group);
          entry = { fire, spec };
          trainFires.set(spec.id, entry);
        }
        entry.spec = { ...spec, position: [...spec.position] as Position };
      }
      for (const [id, entry] of trainFires) {
        if (seen.has(id)) continue;
        entry.fire.dispose();
        trainFires.delete(id);
      }
    },
    get onStomp() { return stompHandler; },
    set onStomp(handler: (strength: number, kick?: number, wet?: boolean) => void) { stompHandler = handler; },
    get onDragonTouchdown() { return dragonTouchdownHandler; },
    set onDragonTouchdown(handler: VehicleSceneLayer['onDragonTouchdown']) { dragonTouchdownHandler = handler; },
    get onLizardStep() { return lizardStepHandler; },
    set onLizardStep(handler: (onWall: boolean, wet?: boolean) => void) { lizardStepHandler = handler; },
    get onShot() { return shotHandler; },
    set onShot(handler: VehicleSceneLayer['onShot']) { shotHandler = handler; },
    get onWorldEffect() { return worldEffectHandler; },
    set onWorldEffect(handler: VehicleSceneLayer['onWorldEffect']) {
      worldEffectHandler = handler;
      windowFires.onChange = handler;
    },
    showRemoteEffect(trace) {
      const here = vehicle.position;
      if (!map) return;
      const now = performance.now(), carAlt = height();
      if (trace.kind === 'window-fire') {
        if (pendingWindowFires.length >= 400) pendingWindowFires.shift();
        pendingWindowFires.push({ change: trace, receivedAt: now });
        map.triggerRepaint();
        return;
      }
      if (trace.kind === 'blast') {
        // another player's rocket or fireball going off: seen and heard from where it is
        if (metersBetween(here, trace.at) > 2000) return;
        if (trace.on === 'ground' && intoWater(trace.at, trace.altitude)) {
          // into the water: only a splash, as ours
          waterStrike(trace.at, trace.size, now);
        } else if (trace.fire && trace.size < 1) {
          const o = eastNorth(here, trace.at);
          fx.altitude = carAlt;
          fx.explosion(here, { e: o.east, n: o.north, u: trace.altitude - carAlt + 0.3 }, trace.size, now, false);
          shotHandler('impact', trace.at);
        } else if (trace.fire && trace.size > DRAGON_BURST_TOLD) {
          // a dragon's fireball (told at 0.4 of its burst's size, 16 m a plain ball): its billows of fire, as ours
          const came = { position: trace.from, altitude: trace.fromAltitude };
          const at = showRocketExplosion(trace.at, trace.altitude, trace.on, came, trace.size, now, undefined, false, false);
          addFireBurst(trace.at, trace.altitude, at, trace.size / (16 * 0.4), true, now);
          shotHandler('rocket', trace.at);
        } else {
          showRocketExplosion(trace.at, trace.altitude, trace.on, { position: trace.from, altitude: trace.fromAltitude }, trace.size, now);
          shotHandler('rocket', trace.at);
        }
        map.triggerRepaint();
        return;
      }
      if (metersBetween(here, trace.at) > 1600) return;
      const start = eastNorth(here, trace.at), end = eastNorth(here, trace.end);
      const from = { e: start.east, n: start.north, u: trace.altitude - carAlt };
      const to = { e: end.east, n: end.north, u: trace.endAltitude - carAlt };
      fx.altitude = carAlt;
      if (trace.weapon === 'shell') {
        const distance = Math.hypot(to.e - from.e, to.n - from.n, to.u - from.u) || 1;
        const dir = { e: (to.e - from.e) / distance, n: (to.n - from.n) / distance, u: (to.u - from.u) / distance };
        fx.cannonBlast(here, from, dir, (map.groundAt(trace.at) ?? trace.altitude - 2.5) - carAlt, now,
          map.pavedAt(trace.at) ? 'paved' : map.surfaceAt(trace.at));
        fx.shell(here, from, to, now, SHELL_SPEED);
        shotHandler('heavyCannon', trace.at);
      } else if (trace.weapon === 'laser') {
        const laser = remoteLaserPulses[nextRemoteLaser++ % remoteLaserPulses.length];
        laser.pulse = { from: { position: trace.at, altitude: trace.altitude },
          to: { position: trace.end, altitude: trace.endAltitude }, firedAt: now };
        fx.laserFlash(here, from, 1.1, now);
      } else if (trace.weapon === 'flame') fx.flameJet(here, from, to, now, 0.1);
      else {
        const distance = Math.hypot(to.e - from.e, to.n - from.n, to.u - from.u) || 1;
        const dir = { e: (to.e - from.e) / distance, n: (to.n - from.n) / distance, u: (to.u - from.u) / distance };
        fx.muzzle(here, from, dir, now);
        fx.tracer(here, from, to, now);
        shotHandler('gun', trace.at);
      }
      map.triggerRepaint();
    },
    movePickup(id, position) {
      const pickup = pickups.get(id);
      if (!pickup) return;
      pickup.position = [...position] as Position;
      pickup.ground = null;
      pickup.drop = undefined;
    },
    setMissionBeacons,
    setRaceFinish,
    setFireHouse(site) {
      if (!site) {
        // the call is over (put out, or dropped): what still burns goes out for the others too
        tellHouseFires(0);
        burningHouse.clear();
        pushFires();
        return;
      }
      burningHouse.ignite(site.panes, site.available ?? site.panes.length);
      tellHouseFires(HOUSE_FIRE_TELL_MS);
      pushFires();
    },
    /** Skin swap mid-fire: snap burning panes onto the new façade grid, keep ~the same burn %. */
    remeshFireHouse(candidates, seed) {
      if (!burningHouse.placed || !candidates.length) return;
      burningHouse.remesh(candidates, seed);
      pushFires();
    },
    fireWindowsLeft() { return burningHouse.placed ? burningHouse.burningLeft() : null; },
    fireWindowsTotal() { return burningHouse.placed ? burningHouse.total : null; },
    get onFireWindowOut() { return onFireWindowOut; },
    set onFireWindowOut(handler: (left: number) => void) { onFireWindowOut = handler; },
    setBeacons(on) { beaconsOn = on; applyBeacons(); },
    setPlayerShown(shown, glitch = 0) { playerShown = shown; playerGlitch = glitch; },
    setCarried(pose) { carried = pose ? { ...pose, position: [...pose.position] as Position } : null; map?.triggerRepaint(); },
    carriedPose() { return carried; },
    setCable(to) { cableTo = to ? { ...to, position: [...to.position] } : null; map?.triggerRepaint(); },
    setPlayerWeb(source) { playerWeb = source; map?.triggerRepaint(); },
    setRamp,
    scene,
    placement,
    warmCars,
    warmShare: () => Math.min(1, warmed.done / warmed.total),
    fuse(world?: { uNight?: { value: number }; uCameraPos: { value: THREE.Vector3 }; uFogColor: { value: THREE.Color }; uFogNear: { value: number }; uFogFar: { value: number } }) {
      worldNight = world?.uNight;
      fused = true;
      if (world) { bindCityHaze(world); hazeObject(scene); }
    },
    setHeadlights(level, player = level) {
      night = level;
      playerLights = player;
      fx.light = 1 - 0.75 * Math.min(1, level); // smoke and dust are not lit by the scene: dim them at night
    },
    setGraphicsLook(carLodScale, particleScale, debrisScale, blast = 0) {
      setCarLodScale(carLodScale);
      blastLook = blast;
      fx.setBlast(blast);
      fx.setDensity(particleScale);
      jetDebris.setDensity(debrisScale);
      carDebris.setDensity(debrisScale);
    },
    onAdd(nextMap, gl) {
      map = nextMap;
      if (!fused) {
        renderer = new THREE.WebGLRenderer({ canvas: nextMap.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
        renderer.autoClear = false;
        // a dragon coming out of its portal is cut off at it
        renderer.localClippingEnabled = true;
      }
      loadPlayerCar(currentCar, true);
      if (fused) releaseStartup = holdStartup(prewarm());
    },
    render(_gl, args) {
      canPrepareRig = !map.flightTurning && !pendingRigs.size;
      if (pendingRigs.size) buildNextRig();
      const now = performance.now();
      const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 0;
      // the legs keep time with the body: the game moves it up to 0.1 s a frame, and legs held to
      // 0.05 s fell behind it below 20 fps (the body pulled ahead, the steps dragged and it sagged)
      const gaitDt = lastFrame ? Math.min(0.1, (now - lastFrame) / 1000) : 0;
      lastFrame = now;
      glowLights.begin();
      glowLights.frame = scene;
      farCars.begin();
      const here = vehicle.position;
      const heading = vehicle.heading;
      const carAlt = height();
      targets.forEach(target => settleTarget(target, now, dt));
      fx.altitude = carAlt;
      // façade smoke is throttled — every window every frame was killing FPS
      for (let i = fireResponseJets.length - 1; i >= 0; i--) {
        const jet = fireResponseJets[i];
        const { incident, from, path } = jet;
        const { pane } = incident;
        if (now >= jet.next && now < jet.until) {
          jet.next = now + 65;
          const local = { ...path, from: { ...path.from, u: path.from.u - carAlt }, impact: { ...path.impact, u: path.impact.u - carAlt } };
          const flight = fx.hose(from, local, path.duration, now, jet, { at: local.impact, normal: { e: pane.oe, n: pane.on, u: 0.3 }, scale: 1.15 });
          jet.arrives = Math.max(jet.arrives, now + flight);
        }
        if (now < jet.arrives) continue;
        if (jet.reachesFire) {
          if (incident.roof) {
            if (roofFires.get(incident.house)?.response === incident) roofFires.delete(incident.house);
          } else {
            const hit = eastNorth(here, pane.at);
            if (windowFires.douseAt(here, carAlt, { e: hit.east, n: hit.north, u: pane.altitude - carAlt }, now, 0.4)?.fresh) pushFires();
          }
        }
        fireResponseJets.splice(i, 1);
      }
      // the façade shader runs the flames and the soot by its own clock: tell it only of changes
      let fireChanged = false;
      for (let i = 0; i < pendingWindowFires.length;) {
        const { change, receivedAt } = pendingWindowFires[i];
        const age = now - receivedAt;
        if (age < 30_000 && !map.world.loadedAround(change.at, 0)) { i++; continue; }
        pendingWindowFires.splice(i, 1);
        if (age >= 30_000) continue;
        const panes = change.duration ? map.fireFacadesNear(change.at, 16, 32)?.panes ?? [] : [];
        fireChanged = windowFires.applyRemote({ ...change, age: (change.age ?? 0) + age }, panes, now) || fireChanged;
      }
      if (windowFires.update(now, map.world?.destruction) || fireChanged) pushFires();
      if (burningHouse.placed && now - houseFireToldAt > HOUSE_FIRE_TOLD_MS) tellHouseFires(HOUSE_FIRE_TELL_MS);
      // derailed train cars on fire: flames on each, black smoke rising off them
      if (trainFires.size) {
        const smoke = now - trainSmokeAt > 40;
        if (smoke) trainSmokeAt = now;
        for (const { fire, spec } of trainFires.values()) {
          fire.group.position.copy(scenePoint(here, spec.position, heading, spec.altitude - carAlt + 0.4));
          fire.group.rotation.y = heading - spec.heading;
          fire.strength = spec.strength;
          if (smoke) {
            const o = eastNorth(here, spec.position);
            fx.altitude = carAlt;
            fx.burning(here, { e: o.east, n: o.north, u: spec.altitude - carAlt + 1.2 }, spec.strength, now);
          }
        }
      }
      for (let i = laserScorches.length - 1; i >= 0; i--) {
        const scorch = laserScorches[i];
        if (now >= scorch.until) { laserScorches.splice(i, 1); continue; }
        if (now < (scorch.nextSmokeAt ?? scorch.startsAt)) continue;
        if (scorch.nextSmokeAt == null) {
          const hit = eastNorth(here, scorch.position);
          fx.explosion(here, {
            e: hit.east + scorch.outward.e * 0.5, n: hit.north + scorch.outward.n * 0.5,
            u: scorch.altitude - carAlt + 0.25,
          }, 2.1 * (scorch.size ?? DINO_GROWTH), now, false);
        }
        scorch.nextSmokeAt = now + 90;
        const base = scorch.moving?.read();
        const offset = scorch.moving?.offset;
        const position = base && offset ? offsetPosition(base.position, offset.e, offset.n) : scorch.position;
        const altitude = base && offset ? base.altitude + offset.u : scorch.altitude;
        const d = eastNorth(here, position);
        if (Math.hypot(d.east, d.north) <= 1000) {
          fx.scorchSmoke(here, { e: d.east, n: d.north, u: altitude - carAlt }, scorch.outward, now, scorch.until - now, scorch.size ?? DINO_GROWTH);
        }
      }
      for (let i = flameContacts.length - 1; i >= 0; i--) {
        const contact = flameContacts[i];
        if (now < contact.arrival) continue;
        flameContacts.splice(i, 1);
        if (surfaceGone(contact)) continue;
        if (contact.from) igniteFacade(contact.position, contact.altitude, contact.from, now, true, true, contact.owner);
        // A train can move under the jet before the flame gets there.
        else trainImpactHandler(contact.position, contact.altitude, 1, 'fire');
      }
      for (let i = flameScorches.length - 1; i >= 0; i--) {
        const scorch = flameScorches[i];
        if (now < scorch.arrival) continue;
        if (!surfaceGone(scorch)) map.markFlameScorch(scorch.position, scorch.altitude, scorch.normal, scorch.size);
        flameScorches.splice(i, 1);
      }
      if (now - lastHouseFx > 90) {
        lastHouseFx = now;
        const puffs = burningHouse.placed ? [...burningHouse.fxEmitters(here, carAlt, now)] : [];
        puffs.push(...windowFires.fxEmitters(here, carAlt, now));
        for (const puff of puffs) {
          if (puff.mode === 'smoke') {
            fx.windowSmoke(here, puff, { e: puff.oe * 1.45, n: puff.on * 1.45 }, now, { size: 3.2, opacity: 1.25 });
            fx.windowSparks(here, puff, { e: puff.oe, n: puff.on }, now);
          } else fx.windowSteam(here, puff, { e: puff.oe, n: puff.on }, puff.strength, now);
        }
        for (const [id, fire] of roofFires) {
          if (now >= fire.until || fire.building && map.world.destruction && map.world.destruction.remaining(fire.building) < Infinity) {
            roofFires.delete(id);
            continue;
          }
          const d = eastNorth(here, fire.position);
          if (Math.hypot(d.east, d.north) > 1250) continue;
          const at = { e: d.east, n: d.north, u: fire.altitude - carAlt + 0.45 };
          fx.altitude = carAlt;
          fx.windowSmoke(here, at, { e: 0.5, n: 0.2 }, now, { size: 3.3 });
          fx.flameJet(here, at, { ...at, u: at.u + 3.5 }, now, 0.24, 4.2);
        }
        for (const [target, fire] of vehicleFires) {
          if (now >= fire.until || !canBeHit(target)) { vehicleFires.delete(target); continue; }
          const d = eastNorth(here, target.position);
          const at = { e: d.east, n: d.north, u: targetLift(target) + (target.rig ? 3.2 : 0.95) };
          fx.flameJet(here, at, { ...at, u: at.u + 1.7 }, now, 0.09, 5);
          fx.burning(here, at, Math.min(1, (fire.until - now) / 900), now, burnScale(target));
          if (target.sharedHp == null && fire.nextDamage != null && now >= fire.nextDamage) {
            fire.nextDamage = now + 750;
            if (shielded(target, now) && shieldAbsorbs(target, 45, now)) continue;
            target.hp = Math.max(0, target.hp - 45);
            if (target.hp === 0) destroyTarget(target, now, here, heading, false, target.position);
          }
        }
      }
      // tailpipes, tyre smoke and tyre dust: wheeled cars only (not walkers, beasts, the worm, tanks, aircraft)
      const wheeled = isWheeledCar(currentCar.id) && !saucer;
      const onTyres = wheeled && !onWater(here);
      if (wheeled && vehicle.throttle && now - lastSpawn > 45) {
        lastSpawn = now;
        // a tail pipe under the water blows bubbles and no smoke (the stacks of the Howler and the Optimus stand clear of it)
        const exhaust = exhaustOf(currentCar.path);
        const pipe = exhaust ? currentCar.length * Math.min(...exhaust.pipes.map(([, y]) => y)) / 1000 : 0.3;
        const tail = offsetPosition(here, -Math.sin(heading) * currentCar.length * 0.52, -Math.cos(heading) * currentCar.length * 0.52);
        const level = openWaterLevel(tail);
        if (level != null && carAlt + pipe < level) {
          fx.altitude = carAlt;
          const at = eastNorth(here, tail);
          for (const side of [-0.65, 0.65]) fx.bubbles(here, { e: at.east + Math.cos(heading) * side, n: at.north - Math.sin(heading) * side, u: level - carAlt }, 0.22, 1, now);
        } else {
          spawn(1, now);
          spawn(-1, now);
        }
      }
      // going down, the air comes out of it
      if (now < sinkingUntil && now - lastBubbles > 45) {
        const level = map.waterLevelAt(here);
        if (level != null) {
          lastBubbles = now;
          fx.altitude = carAlt;
          fx.bubbles(here, { e: 0, n: 0, u: level - carAlt }, Math.min(8, currentCar.length * 0.3), 3, now);
        }
      }
      const drift = vehicle.slip ?? 0, speed = vehicle.speed ?? 0;
      const staging = Math.abs(speed) < 1 ? vehicle.staging ?? 0 : 0;
      stagingHeat = Math.max(0, Math.min(1, stagingHeat + dt * (staging > 0 ? 0.45 : -2.5)));
      if (onTyres && staging > 0.04 && now - lastStagingSmoke > 70 - 45 * staging) {
        lastStagingSmoke = now;
        const rear = offsetPosition(here, -Math.sin(heading) * currentCar.length * 0.36, -Math.cos(heading) * currentCar.length * 0.36);
        fx.altitude = height();
        fx.stagingSmoke(here, heading, currentCar.length, staging * (0.25 + stagingHeat * 0.75), now, map?.surfaceAt(rear) ?? 'paved');
      }
      // a clutch launch: the rear tyres light up — puffs twice as big, twice as often
      const launching = vehicle.launching ?? 0;
      if (onTyres && launching > 0.05 && now - lastLaunchSmoke > 22) {
        lastLaunchSmoke = now;
        const rear = offsetPosition(here, -Math.sin(heading) * currentCar.length * 0.36, -Math.cos(heading) * currentCar.length * 0.36);
        fx.altitude = height();
        fx.launchSmoke(here, heading, currentCar.length, launching, now, map?.surfaceAt(rear) ?? 'paved');
      }
      const slip = Math.abs(drift);
      if (onTyres && slip > 0.28 && Math.abs(speed) > 3) {
        const dustGap = 45 - Math.min(25, slip * 20);
        if (now - lastDust > dustGap) {
          lastDust = now;
          // what the rear wheels are on, looked up a few times a second
          if (now - surfaceAt > 150) {
            surfaceAt = now;
            const rear = offsetPosition(here, -Math.sin(heading) * currentCar.length * 0.36, -Math.cos(heading) * currentCar.length * 0.36);
            surface = map?.surfaceAt(rear) ?? 'paved';
          }
          fx.altitude = height();
          fx.driftDust(here, heading, drift, speed, currentCar.length, now, surface);
        }
      }
      if (spider) {
        const target = aim ? { position: aim.ground, altitude: aim.altitude ?? map.groundAt(aim.ground) ?? carAlt } : null;
        const motion = spiderMotion();
        if (dragon) {
          dragonAir = Boolean(motion.flying);
          dragon.fly(dragonAir, motion.bank ?? 0, Boolean(motion.hover));
        }
        const dragonLamps = !dragon || !dragonAir ? playerLights : 0;
        const clearance = dragon && dragonLamps > 0.02 ? carAlt - (map.groundAt(here, null) ?? carAlt) : 0;
        spider.model.setHeadlights?.(dragonLamps, clearance);
        const footfall = spider.update(dt, here, heading, carAlt, pitch(), wallWalkerFooting(currentCar.id), dragon?.biteState()?.target ?? target, motion);
        const slap = lizard && footfall && motion.swim ? spider.runFootfall : null;
        if (slap) {
          // afloat every foot slaps the water: a spray off each, more than a swimmer would raise
          const level = map.waterLevelAt(slap.position) ?? slap.altitude;
          const o = eastNorth(here, slap.position);
          fx.altitude = carAlt;
          const at = { e: o.east, n: o.north, u: level - carAlt };
          fx.splash(here, at, { e: 0, n: 0, u: 1 }, now, 0.75);
          fx.splash(here, at, { e: -Math.sin(heading) * 0.6, n: -Math.cos(heading) * 0.6, u: 1 }, now + 30, 0.55);
          fx.waterRing(here, level - carAlt, 1.2, now, o.east, o.north);
          lizardStepHandler(false, true);
        } else if (lizard && footfall) lizardStepHandler(footfall === 'wall');
        if (dragon && footfall) dragonFootfall(dragon, spider, here, heading, carAlt, now);
      }
      if (worm) updatePlayerWorm(worm, dt, now, here, heading, carAlt);
      const dinoPose = mech?.model.dino ? dinoMotion() : null;
      // A tap waits for the double-click window before committing to ordinary aim.
      const primaryFire = dinoPose && mech
        ? dinoPose.canAttack !== false && (mech.roaring ? mech.roarBreathing
          : Number.isFinite(dinoClickAt) && now - dinoClickAt >= dinoClickGap && (firing || now < dinoTapUntil))
        : firing;
      const motion = mech?.model.copter ? hunterMotion() : null;
      if (mech) {
        const target = aim ? { position: aim.ground, altitude: aim.altitude ?? map.groundAt(aim.ground) ?? carAlt } : null;
        const boost = vehicle.boost ?? 0, jetUp = vehicle.jetUp ?? 0;
        mech.launching = salvo != null;
        const dino = mech.model.dino;
        // Aim the guns, lamp and water nozzle in this frame's moving airframe.
        if (motion && mech.model.copter) {
          hunterRotorAngle += dt * motion.rotor * HUNTER_ROTOR_RATE;
          mech.model.copter.pose({ pitch: -pitch(), roll: roll(), spin: hunterRotorAngle, legs: motion.legs });
        }
        mech.update(gaitDt, here, heading, carAlt, speed, dino ? dinoFooting : footing, target, {
          boost, up: jetUp, night: playerLights, strafe: vehicle.strafe ?? 0, breathing: primaryFire,
          ...dinoPose,
        });
        mechSlideDust(mech, here, carAlt, dt, now, boost, jetUp);
        if (motion && mech.model.copter) {
          // Sample each rotor separately: one can already be over land. No wash once submerged.
          if (motion.rotor > 0.5 && now >= sinkingUntil && now - lastJetFx >= 180) {
            lastJetFx = now;
            fx.altitude = carAlt;
            let wet = false;
            for (const ring of mech.model.copter.rings) {
              const { e, n, u } = mech.muzzleEnu(ring, heading);
              const level = openWaterLevel(offsetPosition(here, e, n));
              if (level == null) continue;
              wet = true;
              const over = carAlt + u - level;
              if (over > 0 && over < HUNTER_WATER_REACH) {
                const strength = (motion.rotor * 2 - 1) * (1 - over / HUNTER_WATER_REACH);
                fx.rotorWash(here, { e, n, u: level - carAlt }, strength, now);
              }
            }
            if (!wet && !onWater(here)) {
              const under = map.groundAt(here, carAlt);
              if (under != null && carAlt - under < 14) {
                const a = now * 0.0071;
                fx.stomp(here, { e: Math.sin(a) * 6, n: Math.cos(a) * 6, u: under - carAlt }, 1.8 * (1 - (carAlt - under) / 14), now, map.surfaceAt(here));
              }
            }
          }
        }
        if (mech.stomp) {
          const step = mech.stomp;
          const level = openWaterLevel(step.position);
          const o = eastNorth(here, step.position);
          fx.altitude = carAlt;
          // the sole stays under past the knee: a ring on every plant, not only the frame it breaks the surface;
          // in to its waist, only the wedge behind it
          const wet = level != null && step.altitude <= level + 0.15;
          if (wet) { if (!walkerWake && now >= sinkingUntil) fx.waterRing(here, level - carAlt, mech.gaitChassis.footLength, now, o.east, o.north); }
          else fx.stomp(here, { e: o.east, n: o.north, u: step.altitude - carAlt },
            (1.2 + step.strength * 0.6) * (dino ? DINO_GROWTH : 1), now, map.surfaceAt(step.position));
          // a landing has its own, heavier sound (the game's touchdown): only the ring here.
          // in the water the step is a rustle, not the road's thud
          if (!step.landing) stompHandler(step.strength, step.stamp ? 1 : undefined, wet);
        }
        // the jets: fire and smoke out of both bells, and dust blown off the ground under them
        if (mech.model.jets.length && boost > 0.08 && now - lastJetFx > 16) {
          lastJetFx = now;
          fx.altitude = carAlt;
          for (let i = 0; i < mech.model.jets.length; i++) {
            const { at, dir } = mech.jetExhaust(i, heading);
            // flame only: smoke from the jets was more to draw and nothing to see
            fx.rocketTrail(here, at, { e: -dir.e, n: -dir.n, u: -dir.u }, now, false);
          }
          const under = map.groundAt(here, carAlt);
          if (under != null && carAlt - under < 6 && jetUp > 0.4 && Math.random() < 0.35 * boost) {
            fx.stomp(here, { e: 0, n: 0, u: under - carAlt }, 1.4, now, map.surfaceAt(here));
          }
        }
      }
      updateRocketLock(now, here, carAlt);
      stepSalvo(now, here, heading, carAlt, vehicle.speed ?? 0);
      stepJetSalvo(now, here, heading, carAlt, vehicle.speed ?? 0);
      stepBatSalvo(now, here, heading, carAlt, vehicle.speed ?? 0);
      {
        const collision: Pick<RocketWorld, 'ground' | 'wall'> = {
          ground: (p, hint) => {
            const ground = map.groundAt(p, hint);
            const water = map.waterLevelAt(p);
            return water == null ? ground : Math.max(ground ?? -Infinity, water);
          },
          wall: (from, fromAlt, to, toAlt) => {
            const wall = resolveShot(from, fromAlt, to, toAlt, false);
            return resolveTrain(from, fromAlt, wall?.point ?? to, wall?.altitude ?? toAlt) ?? wall;
          },
        };
        rockets.update(dt, now, here, heading, carAlt, {
          ...collision,
          cars: () => [
            ...[...targets.values()].filter(canBeHit).map((target) => {
              const altitude = targetLift(target) + carAlt;
              if (target.sharedHp == null && enemyMech(target) && rockets.incoming(target.position, altitude + MECH_SHIELD_HEIGHT)) {
                (target.guard ??= new MechShield()).react(now, true);
              }
              const walker = target.ufo ? undefined : targetShape(target, now);
              return { body: target, position: target.position, altitude: altitude + (target.rig && !walker ? 1.5 : 0),
                ufo: Boolean(target.ufo), radius: target.fighter ? 4 : undefined, walker };
            }),
            ...[...remotes.values()].map((remote) => ({ body: remote, position: remote.spec.position, altitude: remote.spec.altitude,
              walker: walkerShape(remote.spec.car.id, remote.spec.heading, remote.spec.pitch, rigOf(remote), remote.spec.roll) })),
          ],
          explode: rocketBlast,
        }, fx);
        if (clearEnemyRockets) { enemyRockets.dispose(); clearEnemyRockets = false; }
        enemyRockets.update(dt, now, here, heading, carAlt, {
          ...collision,
          cars: () => {
            const walker = walkerShape(currentCar.id, heading, pitch(), mech ?? spider ?? worm ?? undefined, roll());
            return [{ body: vehicle, position: here, altitude: carAlt + (!walker && (mech || currentCar.id === FIGHTER_ID) ? 1.5 : 0),
              radius: currentCar.id === FIGHTER_ID ? 4 : undefined, walker, dodging: motion?.dodging }];
          },
          explode: (p, alt, on, warhead, from, normal) => rocketBlast(p, alt, on, warhead, from, normal, true),
        }, fx);
        cityRockets.update(dt, now, here, heading, carAlt, {
          ...collision, cars: () => cityCivilianTargets().map(car => ({
            body: targets.get(car.id), position: car.position, altitude: car.altitude - 1.15,
          })),
          explode: (point, altitude, on, _warhead, from, normal) => {
            showRocketExplosion(point, altitude, on, from, 2.8, now, normal);
            if (on === 'wall') {
              igniteFacade(point, altitude, from.position, now, true);
              map.raycastBuildings(from.position, from.altitude, point, altitude, true, 1, 3);
            }
          },
        }, fx);
        updateFirePillars(now, here, heading, carAlt);
        const damage = map.world.destruction;
        if (damage) {
          map.world.updateDestruction(now);
          fx.altitude = carAlt;
          if (damage.collapses.length) {
            panels ??= new FallingPanels(scene);
            panels.shedBatch(damage.collapses);
          }
          for (const collapse of damage.collapses) {
            if (now < collapseFxAt) continue;
            collapseFxAt = now + 90;
            const { east: e, north: n } = eastNorth(here, collapse.at);
            const floor = collapse.floor - carAlt;
            fx.explosion(here, { e, n, u: floor + Math.min(collapse.height * 0.55, 24) },
              collapse.full ? 3.4 : 1.9, now, false, true, floor);
            shotHandler('fireballBlast', collapse.at);
          }
          damage.collapses.length = 0;
          for (const patch of damage.groundFires) {
            panels ??= new FallingPanels(scene);
            panels.igniteGround(patch.at, patch.floor, patch.radius);
          }
          damage.groundFires.length = 0;
          panels?.update(dt, now, here, heading, carAlt, p => map.groundAt(p), fx, map.world.detailBoost);
        }
      }
      playerFlame = 0;
      if (saucer) updatePlayerSaucer(dt, now, here, carAlt, heading);
      else if (dragon && spider) updateDragon(dragon, spider, dt, now, here, heading, carAlt);
      else if (primaryFire) {
        if (lizard) fireLizard(now, here, heading, carAlt);
        else fire(now, dt, heading, here);
      }
      const fireEyes = mech?.roaring ? mech.roarBreathing : dinoEyesHeld || now <= dinoEyeRequestUntil;
      if (dinoPose?.canAttack !== false && fireEyes) fire(now, dt, heading, here, 'eyes');
      if (roofGunHeld && mech?.model.roofGun) fire(now, dt, heading, here, 'roof');
      if (motion?.water) fire(now, dt, heading, here, 'water');
      drawLaserPulses(laserPulses, now, here, heading, carAlt);
      drawLaserPulses(remoteLaserPulses, now, here, heading, carAlt);
      armTubes(lizard?.rocketMuzzles ?? mech?.model.rocketMuzzles, now);
      // the mines: lying where they were left, blinking, faster in their last ten seconds; a minute on, off they go
      for (let i = mines.length - 1; i >= 0; i--) {
        const mine = mines[i];
        if (now - mine.placedAt >= MINE_FUSE_MS || mine.blowAt != null && now >= mine.blowAt) { mines.splice(i, 1); blowMine(mine, now); continue; }
        const at = scenePoint(here, mine.point, heading, mine.altitude - carAlt);
        const tip = scenePoint(here, offsetPosition(mine.point, mine.normal.e, mine.normal.n), heading, mine.altitude - carAlt + mine.normal.u).sub(at).normalize();
        mine.group.position.copy(at);
        mine.group.quaternion.setFromUnitVectors(upAxis, tip);
        const left = (mine.blowAt ?? mine.placedAt + MINE_FUSE_MS) - now;
        mine.lamp.visible = Math.floor(now / (left < 10_000 ? 150 : 450)) % 2 === 0;
      }
      const flashPlayer = now < playerFlashUntil;
      if (playerFlashing !== flashPlayer) {
        playerFlashing = flashPlayer;
        tintVehicle(root, flashPlayer);
      }
      roadBeamMaterial.opacity = 0.32 * night;
      playerBeamMaterial.opacity = 0.32 * playerLights;
      for (const remote of remotes.values()) {
        const { spec, root: car, headlights } = remote;
        // past the fog there is nothing to see
        const offset = scenePoint(here, spec.position, heading, spec.altitude - height());
        car.visible = Math.hypot(offset.x, offset.z) < 1600;
        car.position.copy(offset);
        // far off: the simplified stand-in (the camera is about where our car is)
        carDetail(remote.body, Math.hypot(offset.x, offset.y, offset.z), nearCars);
        if (car.visible && showsNear(remote.body)) rollWheels(remote.body, spec.speed ?? 0, spec.heading, dt);
        remote.shadow.visible = false;
        // hit: a red flash (their health is the overhead meter, as for bots); on a shield up, the bubble flares instead
        const shielded = updateRemoteShield(remote, now, dt);
        const flashing = now < remote.flashUntil && !shielded;
        if (flashing !== remote.flashing) { remote.flashing = flashing; tintVehicle(remote.body, flashing); }
        if (!remote.flashing) farCars.take(remote.body);
        if (car.visible && spec.hp === 0 && Math.hypot(offset.x, offset.z) < 800) {
          const toCar = eastNorth(here, spec.position);
          fx.altitude = height();
          fx.burning(here, { e: toCar.east, n: toCar.north, u: offset.y + 0.9 }, 0.7, now);
        }
        // yaw, then the lean on slopes: pitch about the car's side, roll about its length
        car.rotation.order = 'YXZ';
        const walker = remote.rig || remote.spiderRig || remote.wormRig;
        car.rotation.set(walker ? 0 : -spec.pitch, heading - spec.heading, walker ? 0 : spec.roll);
        if (spec.walker?.sideRoll && isWheeledCar(spec.car.id)) {
          const model = remote.body.children[0].userData;
          placeSideRide(car, remote.tyres ??= wheelSpots(remote.body), spec.walker.sideRoll, model.width ?? 1.9, model.height ?? 1.5);
        }
        if (remote.rig && car.visible) {
          const pose = spec.walker;
          remote.rig.update(gaitDt, spec.position, spec.heading, spec.altitude, spec.speed ?? 0,
            remote.rig.model.dino ? dinoFooting : footing, null,
            { boost: pose?.boost ?? 0, up: pose?.jetUp ?? 0, night, strafe: pose?.strafe, crouch: pose?.crouch, airborne: pose?.airborne });
          poseCopterRig(remote.rig, -spec.pitch, spec.roll, spec.position, spec.altitude, gaitDt);
          const size = SILHOUETTE_SIZE[spec.car.id] ?? 1;
          if (Math.hypot(offset.x, offset.z) < silhouetteReach(size)) layBodyShadow(remote.shadow, remote.rig.model.root,
            spec.position, spec.altitude, spec.heading, 0, offset, heading - spec.heading, size, remote.rig.model.copter ? 90 : undefined);
        }
        if (remote.spiderRig && car.visible) {
          const dragonLamps = spec.car.id === DRAGON_ID && spec.walker?.airborne ? 0 : night;
          const clearance = spec.car.id === DRAGON_ID && dragonLamps > 0.02
            ? spec.altitude - (map.groundAt(spec.position, null) ?? spec.altitude) : 0;
          remote.spiderRig.model.setHeadlights?.(dragonLamps, clearance);
          const size = SILHOUETTE_SIZE[spec.car.id] ?? 1.5;
          remote.spiderRig.update(dt, spec.position, spec.heading, spec.altitude, spec.pitch,
            wallWalkerFooting(spec.car.id), null, spec.walker);
          if (Math.hypot(offset.x, offset.z) < silhouetteReach(size)) layBodyShadow(remote.shadow, remote.spiderRig.model.root, spec.position,
            spec.altitude, spec.heading, spec.pitch, offset, heading - spec.heading, size);
        }
        if (remote.wormRig && remote.worm && car.visible) {
          const worm = remote.worm;
          worm.position = spec.position; worm.heading = spec.heading; worm.altitude = spec.altitude; worm.speed = spec.speed;
          liveWorm(worm, remote.wormRig, spec.walker?.worm, spec.walker?.crouch ?? 0, dt, now, here, height());
          if (!spec.walker?.worm?.under) layBodyShadow(remote.shadow, remote.wormRig.model.root,
            spec.position, spec.altitude, spec.heading, 0, offset, heading - spec.heading, SILHOUETTE_SIZE[WORM_ID]);
        } else if (car.visible && !remote.rig && !remote.spiderRig) {
          layBodyShadow(remote.shadow, remote.body, spec.position, spec.altitude, spec.heading, spec.pitch, offset, heading - spec.heading, 1,
            90, false, car.rotation);
        }
        if (spec.car.id === FIGHTER_ID) placeFighterRollPivot(car);
        if (spec.car.id === TIME_MACHINE_ID && car.visible) {
          updateTimeMachineJets(remote.body.children[0], spec.walker?.boost ?? 0, dt);
        }
        if (headlights) {
          headlights.visible = false;
          if (car.visible && night > 0.02 && remote.body.children[0]?.userData.roadModel === spec.car.path) {
            placeRoadHeadlights(headlights, car, spec.car, !showsFar(remote.body));
          }
        }
      }
      if (playerWeb && now >= playerWeb.until) playerWeb = null;
      playerWebStrand.visible = Boolean(playerWeb);
      if (playerWeb) {
        const source = targets.get(playerWeb.id);
        const start = scenePoint(here, source?.position ?? playerWeb.position, heading,
          (source?.city?.altitude ?? playerWeb.altitude) + 2.7 - carAlt);
        webEnd.set(0, 1.4, 0);
        playerWebStrand.position.copy(start).lerp(webEnd, 0.5);
        const span = webEnd.sub(start);
        playerWebStrand.scale.y = span.length();
        playerWebStrand.quaternion.setFromUnitVectors(webUp, span.normalize());
      }
      targets.forEach(target => drawTarget(target, now, dt, gaitDt, here, heading, carAlt));
      // Other players and enemy worms can add craters during their updates too.
      if (wormCraters.length) placeWormCraters(here, heading, carAlt);
      // The current camera in vehicle-local metres, shared by rigs and pickups.
      const meters = mercatorPerMeter(here[1]);
      placeScale.set(meters, -meters, meters);
      placeRotY.makeRotationY(-heading + Math.PI);
      placeMatrix.makeTranslation(mercatorX01(here[0]), mercatorY01(here[1]), carAlt * meters)
        .scale(placeScale).multiply(placeRotX).multiply(placeRotY);
      clipToLocal.fromArray(args.defaultProjectionData.mainMatrix).multiply(placeMatrix);
      vehicleFrustum.setFromProjectionMatrix(clipToLocal);
      // past the fog there is nothing to see (as the other players' cars): a mission's mech far
      // across town was a hundred and sixty draw calls a frame. The giants and the saucer show from afar.
      targets.forEach(target => cullTarget(target, now, here));
      drawPickups(now, here, heading, carAlt);
      if (ramp) {
        // grow in / shrink away over a quarter second instead of popping
        rampShown += Math.sign(rampTarget - rampShown) * Math.min(Math.abs(rampTarget - rampShown), 0.06);
        rampMesh.visible = rampShown > 0.001;
        const appear = Math.max(0.001, rampShown);
        rampMesh.scale.set(
          (ramp.width / rampSize.width) * appear,
          (ramp.height / rampSize.height) * appear,
          (ramp.length / rampSize.length) * appear,
        );
        rampMesh.position.copy(scenePoint(here, ramp.position, heading, ramp.ground - height()));
        rampMesh.rotation.set(-ramp.tilt, heading - ramp.heading, 0);
        if (!rampTarget && rampShown <= 0.001) ramp = null;
      } else rampMesh.visible = false;
      let beaconIndex = 0;
      for (const entry of missionBeacons.values()) {
        if (!entry.visual.group.visible) continue;
        const bob = Math.sin(now * 0.0022 + beaconIndex) * 0.08;
        // stand on the ground under the beacon, not at the car's height
        const lift = entry.altitude == null ? groundLift(entry.position) : entry.altitude - carAlt;
        scenePoint(here, entry.position, heading, lift + bob, entry.visual.group.position);
        entry.visual.group.rotation.set(0, heading - now * 0.0012, 0);
        entry.visual.tip.scale.setScalar(1 + Math.sin(now * 0.004 + beaconIndex) * 0.08);
        beaconIndex++;
      }
      if (raceFinishGoal && raceFinish.visible) {
        raceFinish.position.copy(scenePoint(here, raceFinishGoal, heading, groundLift(raceFinishGoal)));
        raceFinish.rotation.set(0, heading - now * 0.0008, 0);
        finishFlag.rotation.y = Math.sin(now * 0.003) * 0.15;
      }
      // wheels sit a little in from the body's sides
      const hoverThrust = timeMachineThrust();
      const tracked = hoverThrust === 0 ? trackedOf(currentCar.id) : null;
      const hasTyres = !tracked && isWheeledCar(currentCar.id) && !saucer && hoverThrust === 0;
      wadeWaves(here, heading, carAlt, now);
      // the model's own tyres, looked up again when another model comes in
      if (hasTyres && tyreSpotsOf !== root.children[0]) {
        tyreSpotsOf = root.children[0];
        tyreSpots = wheelSpots(root).sort((a, b) => b.axle - a.axle);
        playerAxles = carAxles(currentCar.length, tyreSpots);
        sideRide?.fitTyres(tyreSpots);
      }
      const bank = hasTyres ? sideRide?.angle ?? 0 : 0;
      const bankX = Math.sin(bank) * massHeight(sideRide?.height ?? 0);
      tireTracks.update(here, heading, 1, currentCar.length, carAlt, p => onWater(p) ? null : map.drawnGroundAt(p),
        tracked ? tracked.trackHalf : Math.max(0.55, carWidth / 2 - 0.2), Boolean(tracked) || hasTyres,
        tracked ? { pitch: tracked.trackPitch, shoe: tracked.trackShoe, width: tracked.trackWidth, rear: tracked.trackRear } : null,
        hasTyres ? tyreSpots : null, bank, bankX);
      driftPuffs(now, dt, heading);
      const ground = (map.groundAt(vehicle.position) ?? height()) - height();
      {
        // ours, by the same rule as everybody's
        if (lizard && spider) layBodyShadow(playerShadow, spider.model.root, here, carAlt, heading, pitch(), shadowOffset.set(0, 0, 0), 0);
        else if (spider) layBodyShadow(playerShadow, spider.model.root, here, carAlt, heading, pitch(), shadowOffset.set(0, 0, 0), 0,
          SILHOUETTE_SIZE[currentCar.id] ?? SILHOUETTE_SIZE[SPIDER_ID]);
        else if (mech) layBodyShadow(playerShadow, mech.model.root, here, carAlt, heading, 0, shadowOffset.set(0, 0, 0), 0, SILHOUETTE_SIZE[currentCar.id] ?? 1, mech.model.copter ? 90 : undefined);
        else if (worm && wormMotion().under) playerShadow.visible = false;
        else if (worm) layBodyShadow(playerShadow, worm.model.root, here, carAlt, heading, 0, shadowOffset.set(0, 0, 0), 0, SILHOUETTE_SIZE[WORM_ID]);
        else layBodyShadow(playerShadow, root, here, carAlt, heading, 0, shadowOffset.set(0, 0, 0), 0, 1, 90, false, root.rotation);
        if (now < sinkingUntil || saucer && !playerShown || playerBroken) playerShadow.visible = false;
        root.visible = !playerBroken;
        const gear = fighterGear(root);
        if (gear) {
          const goal = ground > -10 ? 1 : 0;
          fighterGearDown = goal > fighterGearDown ? Math.min(goal, fighterGearDown + dt / 1.5) : Math.max(goal, fighterGearDown - dt / 1.5);
          setFighterGear(gear, fighterGearDown);
        }
      }
      if (currentCar.id === FIGHTER_ID) {
        // in the air the engines always burn; the throttle only drives them harder
        const aloft = ground < -3;
        const thrust = aloft ? 0.45 + 0.55 * Math.max(0, vehicle.throttle) : vehicle.throttle;
        fighterThrust += (thrust - fighterThrust) * (1 - Math.exp(-dt * 10));
        updateFighterJets(root.children[0], fighterThrust);
        const reloading = now < jetReload;
        const spentWaves = reloading && jetSingleStation < 0 ? 2 : jetWave;
        updateFighterRockets(root.children[0], spentWaves, reloading ? jetSingleStation : -1);
      }
      if (currentCar.id === TIME_MACHINE_ID) updateTimeMachineJets(root.children[0], hoverThrust, dt);
      playerJetHaze.jets = currentCar.id === FIGHTER_ID ? fighterJets(root.children[0])
        : currentCar.id === TIME_MACHINE_ID ? timeMachineFlames(root.children[0])
        : mech?.model.jets ?? [];
      if (hasTyres) rollWheels(root, vehicle.speed ?? 0, vehicle.heading, dt, vehicle.steer ?? 0);
      root.rotation.order = 'XYZ';
      // Engine vibration belongs to the drawn chassis, not its wheel supports or
      // camera altitude. Mostly heave, with only a very small angular tremor.
      // The driver's nervous blips on the handbrake: each flare of the revs twists the body over on
      // its springs and lifts the nose a touch, then it settles as they fall — a jerk with the sound.
      const blip = staging > 0 ? vehicle.fidget ?? 0 : 0;
      root.position.set(0, staging * (0.025 + 0.018 * Math.sin(now * 0.071) + 0.007 * Math.sin(now * 0.113)) + blip * 0.02, 0);
      root.rotation.x = -pitch() + Math.cos(now * 0.073) * staging * 0.003 - blip * 0.006;
      root.rotation.z = roll() + Math.sin(now * 0.055) * staging * 0.004 + blip * 0.016;
      if (bank && sideRide) placeSideRide(root, tyreSpots, bank, carWidth, sideRide.height);
      const airRoll = carAirRoll();
      if (airRoll !== 0) {
        root.rotation.z += airRoll;
        const c = Math.cos(airRoll), s = Math.sin(airRoll);
        const belowAxle = Math.abs(s) * carWidth / 2 + Math.max(0, -c) * carRollHalfHeight * 2;
        // Keep the chassis visible while it finishes rotating after touchdown.
        root.position.x += s * carRollHalfHeight;
        root.position.y += Math.max(carRollHalfHeight * (1 - c), Math.min(0, ground) + belowAxle);
      }
      if (currentCar.id === FIGHTER_ID) placeFighterRollPivot(root);
      parachute.update(playerShown && !playerBroken && now >= sinkingUntil ? parachuteSize() : 0, now);
      // the mech stands on its own feet: no tilt of the body with the ground
      if (mech && !mech.model.tracks || spider || worm) { root.position.y = 0; root.rotation.set(0, 0, 0); }
      if (cableTo) {
        const up = 'altitude' in cableTo ? cableTo.altitude - carAlt : cableTo.up;
        cable.update(scenePoint(here, cableTo.position, heading, up), root, currentCar.length, carWidth,
          spider?.model.hull, now, cableTo.wave, cableTo.slack);
      } else cable.root.visible = false;
      shield.update(now, dt, shieldUp && playerShown && !playerBroken, shieldCenter.copy(root.position).add(shieldFit.offset), shieldFit.radius);
      playerHeadlights.visible = false;
      if (wheeled && playerLights > 0.02 && playerShown && root.visible && now >= sinkingUntil
        && root.children[0]?.userData.roadModel === currentCar.path) {
        placeRoadHeadlights(playerHeadlights, root, currentCar);
      }
      placement.copy(placeMatrix);
      // camera position in this layer's local frame, for camera-facing particles
      clipToLocal.invert();
      clipEye.set(0, 0, -1, 1).applyMatrix4(clipToLocal);
      {
        // every lamp's glow faces the camera itself (the point the projection sends to
        // infinity, w = 0), not the middle of the near plane: round from any side
        clipLens.set(0, 0, 1, 0).applyMatrix4(clipToLocal);
        const at = Math.abs(clipLens.w) > 1e-9
          ? lensAt.set(clipLens.x / clipLens.w, clipLens.y / clipLens.w, clipLens.z / clipLens.w)
          : lensAt.set(clipEye.x / clipEye.w, clipEye.y / clipEye.w, clipEye.z / clipEye.w);
        faceHalos(scene, at, worldNight?.value ?? night, now);
        // the worm under the ground: its outline as the eye sees it
        worm?.model.silhouette.trace(at);
      }
      fx.altitude = height();
      updateShotDown(now, dt, here, heading, fx.altitude);
      eyeAt.set(clipEye.x / clipEye.w, clipEye.y / clipEye.w, clipEye.z / clipEye.w);
      glowLights.eye.copy(eyeAt);
      if (shocks.size) for (const [id, effect] of shocks) {
        if (now >= effect.until || !effect.root.parent || targets.get(id)?.destroyed) shocks.delete(id);
      }
      fx.update(now, dt, here, heading, eyeAt, shocks.size ? shocks.values() : undefined);
      WreckFire.tick(now);
      lightFires(now, here, heading, fx.altitude, eyeAt);
      const steel = JUDGMENT_DAY.enabled && (worldNight?.value ?? night) >= JUDGMENT_DAY.metal.onset;
      const env = steel ? (panorama ??= nightPanorama()) : null;
      if (panorama) {
        mech?.model.setNightSteel?.(env);
        for (const target of targets.values()) target.rig?.model.setNightSteel?.(env);
        for (const remote of remotes.values()) remote.rig?.model.setNightSteel?.(env);
      }
      nearCars.flush();
      farCars.flush();
      if (fused || !renderer) return;
      camera.projectionMatrix.fromArray(args.defaultProjectionData.mainMatrix).multiply(placeMatrix);
      renderer.resetState();
      renderer.render(scene, camera);
      renderer.resetState();
    },
    onRemove() {
      disposed = true;
      for (const target of targets.values()) putOut(target);
      startup.dispose();
      farCars.dispose();
      waterWake.dispose();
      for (const wake of soleWakes) wake.dispose();
      unsubscribeNear();
      unsubscribePaint();
      unsubscribeDecals();
      unsubscribeInsignia();
      unsubscribeStance();
      releaseStartup?.();
      while (wormCraters.length) removeCrater();
      sceneLayer.onTrackHoles?.([]);
      releaseDestruction?.();
      for (const { fire } of trainFires.values()) fire.dispose();
      trainFires.clear();
      for (const object of warmKept) disposeObject(object);
      warmKept.length = 0;
      fighterShadow?.dispose();
      ufoShadow?.dispose();
      for (const shadow of lizardShadows.values()) shadow.dispose();
      for (const mine of mines) scene.remove(mine.group);
      mines.length = 0;
      lizardShadows.clear();
      shield.dispose();
      parachute.dispose();
      for (const target of targets.values()) {
        target.spawnShield?.dispose();
        releaseSurface(target);
      }
      disposeObject(scene);
      panorama?.dispose();
      roadBeamGeometry.dispose();
      roadBeamMaterial.dispose();
      playerBeamMaterial.dispose();
      rockets.dispose();
      for (const pillar of firePillars) pillar.fx?.dispose();
      firePillars = [];
      pillarSmokes = [];
      for (const burst of fireBursts) burst.fx.dispose();
      fireBursts = [];
      enemyRockets.dispose();
      cityRockets.dispose();
      fx.dispose();
      jetDebris.dispose();
      panels?.dispose();
      carDebris.dispose();
      renderer?.dispose();
    },
  };
  return sceneLayer;
}
