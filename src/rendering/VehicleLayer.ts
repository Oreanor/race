import { BurningHouse } from './BurningHouse.ts';
import { WindowFires } from './WindowFires.ts';
import { TireTracks } from './TireTracks.ts';
import { WorldParticles, type Enu, type Surface } from './effects/WorldParticles.ts';
import { fireEye, WreckFire } from './effects/WreckFire.ts';
import * as THREE from 'three';
import type { ThreeMap } from '@/world3d/map/ThreeMap';
import { mercatorPerMeter, mercatorX01, mercatorY01 } from '@/world3d/map/camera';
import type { Car } from '@/config/vehicle.config';
import { METERS_PER_DEGREE, offsetPosition, type Position } from '@/game/VehicleController';
import { BATMOBILE_ID } from '@/game/tuning';

import type { Pose } from '@/game/VehiclePose';
import { fallingVehicle } from '../game/groundSupport.ts';
import { t } from '@/i18n';
import {
  DROP_MS,
  type AimPoint,
  type PickupVisual,
  type RemoteCar,
  type TargetHealth,
  type TargetVehicle,
  type VehicleSceneLayer,
} from './vehicleLayer/types.ts';
import {
  WATER_TRUCK_ID,
  applyBeaconPower,
  carDetail,
  disposeObject,
  faceHalos,
  fallbackCar,
  loadCar,
} from './vehicleLayer/carModel.ts';
import { eastNorth, puffMesh, smokeTexture } from './vehicleLayer/geo.ts';
import { MECH_ARM_RANGE, MECH_COLLAPSE_MS, MECH_ID, MECH_SALVO_STEP_MS, MECH_SINGLE_ROCKET_MS, mechRocketDamage, mechShotInterval, resolveLoadout, standHeight, type MechLoadout, type ShouldersPart } from '@/game/mech/MechSpec';
import { buildMech, replaceArms } from './mech/mechModel.ts';
import { MechRig } from './mech/MechRig.ts';
import { Rockets, type RocketWorld } from './mech/Rockets.ts';
import { colorsForBeacon, makeBeacon, makeBox, makeCash, makeCoinInstances } from './vehicleLayer/missionVisuals.ts';

export type { PickupVisual, TargetVehicle, VehicleSceneLayer } from './vehicleLayer/types.ts';
export { DROP_MS } from './vehicleLayer/types.ts';
export { disposeObject, loadCar } from './vehicleLayer/carModel.ts';

type DeathPhase = 'tumble' | 'burn' | 'wreck';
type CharMat = { material: THREE.MeshPhongMaterial; r: number; g: number; b: number };
type TargetState = TargetVehicle & {
  root: THREE.Group;
  /** soft shadow on the ground under it */
  shadow: THREE.Mesh;
  explosion: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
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
  nextBlastAt: number;
  charMats: CharMat[];
  /** Scene orientation of the wreck at landing; yaw is compensated when the player turns. */
  wreckQuat: THREE.Quaternion | null;
  wreckBakeHeading: number;
  wreckRestY: number;
  /** the ground under it (m), its own: a bot under a bridge stays under it */
  altitude: number | null;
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
  rocketPoseUntil?: number;
  nextRocketTube?: number;
  enemySalvo?: { next: number; remaining: number; position: Position; altitude: number };
  nextGunArm?: number;
  laserPulses?: ReturnType<typeof createLaserPulses>;
};

type FadeMat = { material: THREE.Material; transparent: boolean; opacity: number; depthWrite: boolean };
/** a car comes in out of thin air over this long (ms) */
const FADE_IN_MS = 600;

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
      out.push({ material, transparent: material.transparent, opacity: material.opacity, depthWrite: material.depthWrite });
      material.transparent = true;
      material.opacity = 0;
      material.needsUpdate = true;
    }
  });
  return out;
}

function stepFade(mats: FadeMat[], k: number) {
  for (const f of mats) f.material.opacity = f.opacity * k;
}

function endFade(mats: FadeMat[]) {
  for (const f of mats) {
    f.material.transparent = f.transparent;
    f.material.opacity = f.opacity;
    f.material.depthWrite = f.depthWrite;
    f.material.needsUpdate = true;
  }
}

/** how long a taken coin hops and falls before it is gone (ms) */
const POP_MS = 640;
const LASER_PULSE_LENGTH = 15; // metres
const LASER_PULSE_TRAVEL_MS = 120;

type ShotPoint = { position: Position; altitude: number };
type LaserPulse = { from: ShotPoint; to: ShotPoint; firedAt: number };

function createLaserPulses(scene: THREE.Scene) {
  return [0, 1].map(() => {
    const group = new THREE.Group();
    const unit = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true).translate(0, 0.5, 0);
    const core = new THREE.Mesh(unit, new THREE.MeshBasicMaterial({ color: new THREE.Color(2.6, 0.45, 0.35), transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
    core.scale.set(0.05, 1, 0.05);
    const glow = new THREE.Mesh(unit, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 0.03, 0.02), transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.set(0.2, 1, 0.2);
    group.add(glow, core);
    group.visible = false;
    group.traverse((child) => { child.frustumCulled = false; child.renderOrder = 7; });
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
  resolveShot: (cam: Position, camAlt: number, ground: Position, groundAlt: number, mark?: boolean, holeScale?: number, scorch?: number) => { point: Position; altitude: number; glass?: boolean } | null = () => null,
  markGround: (point: Position, altitude: number, scale?: number, scorch?: number) => void = () => {},
  /** a train car along a shot (from → to): where, and whether it is a vintage one that pays out */
  resolveTrain: (from: Position, fromAlt: number, to: Position, toAlt: number) => { point: Position; altitude: number; vintage: boolean } | null = () => null,
): VehicleSceneLayer {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  let renderer: THREE.WebGLRenderer | null = null;
  let fused = false;
  const placement = new THREE.Matrix4();
  let disposed = false;
  let map: ThreeMap;
  const root = new THREE.Group();
  root.add(fallbackCar(car.color));
  scene.add(root);
  // Soft shadows under the cars: a dark rectangle with blurred edges lying on the ground,
  // one texture and one material for all (no shadow maps)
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
  const shadowMaterial = new THREE.MeshBasicMaterial({
    alphaMap: shadowTexture, color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false,
    // pull slightly toward the camera so a low plane doesn't z-fight the ground
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  });
  /** the shadow's size for a car: its footprint plus a hand's width of soft edge round it */
  const shadowScale = (mesh: THREE.Object3D, length: number, width: number) => mesh.scale.set(width + 0.3, 1, length + 0.24);
  /** a shadow for a car `length` m long and `width` wide */
  const makeShadow = (length: number, width: number) => {
    const mesh = new THREE.Mesh(shadowGeometry, shadowMaterial.clone());
    shadowScale(mesh, length, width);
    mesh.renderOrder = 1;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  };
  /** lay `shadow` on the ground at `ground` (m relative to our car), fading the higher the car is over it */
  const layShadow = (shadow: THREE.Mesh, x: number, ground: number, z: number, yaw: number, lift: number) => {
    // keep the plane near the dirt so it doesn't cut through big tyres (was 0.21)
    shadow.position.set(x, ground + 0.04, z);
    shadow.rotation.y = yaw;
    const fade = Math.max(0, 1 - Math.max(0, lift) / 6);
    (shadow.material as THREE.MeshBasicMaterial).opacity = 0.42 * fade;
    shadow.visible = fade > 0.02;
  };
  const playerShadow = makeShadow(car.length, car.length * 0.44);
  const burningHouse = new BurningHouse();
  /** windows rockets set on fire (each burns a minute where it was hit) */
  const windowFires = new WindowFires();
  /** what the façades show burning: the fire call's house and the rockets' windows */
  const pushFires = () => map?.setFirePanes([...burningHouse.fireMarkers(), ...windowFires.markers(performance.now())]);
  /** last time the rockets' fires were sent to the façades (their soot grows as they burn) */
  let firesSentAt = 0;
  scene.add(new THREE.HemisphereLight(0xfff6ec, 0x8a8172, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(6, 16, 8);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0xfff8ee, 2.2);
  rim.position.set(-4, 12, -8);
  scene.add(rim);
  const haze = smokeTexture();
  const puffs = Array.from({ length: 64 }, () => {
    const mesh = puffMesh(haze);
    scene.add(mesh);
    return { mesh, place: [0, 0] as Position, east: 0, north: 0, up: 0, rise: 0.7, born: 0, life: 1, size: 0.4, active: false };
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
  const targets = new Map<string, TargetState>();
  const pickups = new Map<string, { position: Position; mesh: THREE.Object3D; phase: number; coin: boolean; instanced: boolean; ground: number | null; drop?: { from: Position; at: number; up?: number } }>();
  const pickupGeometry = new THREE.SphereGeometry(0.38, 16, 12);
  const pickupMaterials = new Map<string, THREE.MeshStandardMaterial>();
  const missionBeacons = new Map<string, {
    kind?: 'arena' | 'race' | 'bounty' | 'fire' | 'impound' | 'taxi' | 'bus' | 'ambulance';
    position: Position;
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
  const tracerPositions = new Float32Array(12);
  const tracerGeometry = new THREE.BufferGeometry();
  tracerGeometry.setAttribute('position', new THREE.BufferAttribute(tracerPositions, 3).setUsage(THREE.DynamicDrawUsage));
  tracerGeometry.setDrawRange(0, 0);
  const tracerMaterial = new THREE.LineBasicMaterial({ color: 0xffd074, transparent: true, opacity: 1, depthWrite: false });
  const tracer = new THREE.LineSegments(tracerGeometry, tracerMaterial);
  tracer.frustumCulled = false;
  tracer.visible = false;
  scene.add(tracer);
  // the hauler's cable: a thin line like a web thread, from our car's middle to its hook;
  // it whips in a wave as it flies and goes straight once it bites
  const CABLE_POINTS = 28;
  const cablePositions = new Float32Array(CABLE_POINTS * 3);
  const cableGeometry = new THREE.BufferGeometry();
  cableGeometry.setAttribute('position', new THREE.BufferAttribute(cablePositions, 3).setUsage(THREE.DynamicDrawUsage));
  const cable = new THREE.Line(cableGeometry, new THREE.LineBasicMaterial({ color: '#000000' }));
  cable.frustumCulled = false;
  cable.visible = false;
  scene.add(cable);
  let cableTo: { position: Position; up: number; wave: number } | null = null;
  let carried: { id: string; position: Position; heading: number; up: number; pitch?: number } | null = null;
  // muzzle flash, impact sparks and explosions
  const fx = new WorldParticles(scene);
  const explosionGeometry = new THREE.SphereGeometry(1, 10, 8);
  const targetMaxHp = 1000;
  const targetDamagePerShot = 15;
  let currentCar = car;
  let carLoadToken = 0;
  let aim: AimPoint | null = null;
  let firing = false;
  let lastShot = 0;
  let tracerUntil = 0;
  let playerFlashUntil = 0;
  let playerFlashing = false;
  // the mech: its rig while we walk in one, its parts, its rockets in the air, a salvo going out
  let mech: MechRig | null = null;
  let mechLoadout: Partial<MechLoadout> | undefined;
  const rockets = new Rockets(scene);
  const enemyRockets = new Rockets(scene);
  let clearEnemyRockets = false;
  /** the next arm to fire (they take turns), and the tubes of a salvo still to go */
  let mechArm = 0;
  let salvo: { next: number; tubes: THREE.Object3D[]; single: boolean } | null = null;
  /** the tube the next single rocket leaves from (they take turns round both pods) */
  let nextTube = 0;
  /** the wait now running follows a single rocket (a salvo may still go), not a salvo */
  let afterSingle = false;
  let salvoReadyAt = 0;
  let lastJetFx = 0;
  const laserPulses = createLaserPulses(scene);
  /** roofs that carry us (the game's building collisions): a mech walks on them too */
  let roofAt: (point: Position) => number | null = () => null;
  /**
   * What a mech's foot stands on: the ground, or a roof no higher than a step above the body
   * (the same rule the body keeps). Over a roof's edge the foot stays near the roof's level,
   * never reaching a storey down (the hips would drop after it).
   */
  const footing = (point: Position, hint: number) => {
    const terrain = map.groundAt(point, hint);
    const top = roofAt(point);
    const roof = top != null && top <= hint + 0.6 ? top : null;
    const under = Math.max(terrain ?? -Infinity, roof ?? -Infinity);
    if (!Number.isFinite(under)) return null;
    return Math.max(under, hint - 1.2);
  };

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

  /** all road coins in three instanced meshes; each coin pickup keeps a bare transform */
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

  function setMissionBeacons(beacons: {
    id: string;
    position: Position;
    kind?: 'arena' | 'race' | 'bounty' | 'fire' | 'impound' | 'taxi' | 'bus' | 'ambulance';
    colors?: { pole: string; glow: string; orb: string };
  }[]) {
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


  function captureCharMats(root: THREE.Group) {
    const mats: CharMat[] = [];
    root.traverse(child => {
      if (!(child instanceof THREE.Mesh)) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshPhongMaterial)) continue;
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
      entry.material.emissive.set(fire > 0.05 ? '#ff4a12' : '#000000');
      entry.material.emissiveIntensity = fire > 0.05 ? fire * 1.8 : 1;
    }
  }

  /**
   * A target's ground relative to our car (m). Each keeps its last height as the hint
   * (the same rule as the car and the trains): on a bridge it stays on the deck,
   * under it on the road below. A wreck stays where it fell.
   */
  function targetLift(target: TargetState) {
    if (target.altitude == null) {
      // first look: our own height as the hint (targets appear near us)
      const ground = map.groundAt(target.position, target.altitude ?? undefined);
      if (ground != null) target.altitude = ground;
    }
    return target.altitude == null ? 0 : target.altitude - height();
  }

  function burstExplosion(target: TargetState, here: Position, _heading: number, now: number, size: number) {
    const o = eastNorth(here, target.position);
    const jitter = () => (Math.random() - 0.5) * 1.6;
    fx.altitude = height();
    fx.explosion(here, { e: o.east + jitter(), n: o.north + jitter(), u: targetLift(target) + 0.6 + Math.random() * 0.8 }, 0.75 * size, now, size > 1);
  }

  /** when each burning wreck last put out a puff of smoke */
  const fireAt = new WeakMap<TargetState, number>();
  /** the flames on each burning wreck */
  const fires = new Map<TargetState, WreckFire>();
  function putOut(target: TargetState) {
    fires.get(target)?.dispose();
    fires.delete(target);
  }
  const wreckYawScratch = new THREE.Quaternion();
  const wreckEulerScratch = new THREE.Euler(0, 0, 0, 'XYZ');

  function collapseMech(target: TargetState, rig: MechRig, offset: THREE.Vector3, heading: number, t: number) {
    const fold = Math.min(1, t / 0.62);
    const roll = Math.max(0, (t - 0.19) / 0.81);
    rig.collapse(fold * fold * (3 - 2 * fold), -Math.sign(target.spinZ));
    target.root.position.copy(offset);
    target.root.rotation.set(0, heading - target.heading, target.spinZ * roll ** 1.7, 'YXZ');
    const lowest = rig.wreckFloor();
    target.wreckRestY = Number.isFinite(lowest) ? offset.y - lowest : 0;
    target.root.position.y += target.wreckRestY;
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
    if (!target.wreckQuat) return;
    wreckYawScratch.setFromAxisAngle(new THREE.Vector3(0, 1, 0), playerHeading - target.wreckBakeHeading);
    target.root.quaternion.copy(target.wreckQuat).premultiply(wreckYawScratch);
  }

  function destroyTarget(target: TargetState, now: number, here: Position, heading: number, reward = true) {
    target.destroyed = true;
    // a wreck's police lights go out
    target.root.traverse((child) => { if (child.userData.beacon) child.visible = false; });
    targetDestroyedHandler(target.id, [...target.position] as Position, reward);
    target.deathPhase = 'tumble';
    target.root.visible = true;
    target.explodedAt = now;
    if (target.rig) {
      target.altitude = map?.groundAt(target.position, target.altitude) ?? target.altitude;
      target.spinZ = (Math.random() < 0.5 ? 1 : -1) * Math.PI / 2;
    } else {
      const flip = (Math.random() < 0.5 ? 1 : -1) * Math.PI * (0.85 + Math.random() * 0.3);
      if (Math.random() < 0.5) {
        target.spinX = flip;
        target.spinZ = (Math.random() * 2 - 1) * 0.45;
      } else {
        target.spinZ = flip;
        target.spinX = (Math.random() * 2 - 1) * 0.45;
      }
      target.spinY = (Math.random() * 2 - 1) * 0.55;
      target.velUp = 3.6 + Math.random() * 1.6;
    }
    target.blastsLeft = 4 + Math.floor(Math.random() * 3);
    target.nextBlastAt = now;
    target.wreckQuat = null;
    target.wreckBakeHeading = heading;
    target.wreckRestY = 0.45;
    target.charMats = captureCharMats(target.root);
    tintTarget(target, false);
    burstExplosion(target, here, heading, now, 1.35);
    target.blastsLeft -= 1;
    target.nextBlastAt = now + 70 + Math.random() * 90;
  }

  // ---- other players ------------------------------------------------------
  const remotes = new Map<string, { spec: RemoteCar; root: THREE.Group; body: THREE.Group; beam: THREE.Mesh; shadow: THREE.Mesh; path: string; flashUntil: number; flashing: boolean }>();
  /** set by the game: our bullet hit another player's car */
  let remoteHitHandler: (id: string) => boolean = () => false;
  /** set by the game: our bullet hit a target */
  let targetHitHandler: (id: string) => void = () => {};
  let targetDestroyedHandler: (id: string, position: Position, reward?: boolean) => void = () => {};
  let enemyRocketHitHandler: (damage: number) => void = () => {};
  let shotHandler: (kind: 'gun' | 'water' | 'rocket' | 'launch' | 'laser', at?: Position) => void = () => {};
  let stompHandler: (strength: number) => void = () => {};
  /** a rocket went off here (the game knocks trains off their rails) */
  let blastHandler: (point: Position, altitude: number) => void = () => {};
  /** burning derailed train cars, by id: their flames */
  const trainFires = new Map<string, { fire: WreckFire; spec: { position: Position; altitude: number; heading: number; strength: number; length: number } }>();
  let trainSmokeAt = 0;
  /** pickups just taken: hop up, spin, fall to the road and vanish */
  const popping: { position: Position; mesh: THREE.Object3D; ground: number | null; born: number; phase: number; instanced: boolean }[] = [];
  let hoodSmokeAt = 0;
  let trainCoinHandler: (point: Position, altitude: number) => void = () => {};
  let shotCoinHandler: (from: Position, fromAlt: number, to: Position, toAlt: number) => void = () => {};
  /** 0 by day … 1 at night: other players' headlight beams */
  let night = 0;
  // one soft light cone for every other player's car: bright at the lamps, gone 18 m ahead
  const beamGeometry = (() => {
    const g = new THREE.ConeGeometry(3.4, 18, 18, 1, true);
    g.rotateX(-Math.PI / 2); // tip toward -z, opening toward +z (the car's forward)
    g.translate(0, 0, 9);
    g.rotateX(0.08); // aimed a little down the road
    const pos = g.getAttribute('position');
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const k = Math.max(0, 1 - pos.getZ(i) / 18);
      colors.set([1 * k, 0.93 * k, 0.78 * k], i * 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    return g;
  })();
  const beamMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  function setRemotes(next: RemoteCar[]) {
    const seen = new Set<string>();
    for (const spec of next) {
      seen.add(spec.id);
      let remote = remotes.get(spec.id);
      if (!remote || remote.path !== spec.car.path) {
        if (remote) { remote.root.remove(remote.beam); scene.remove(remote.root); disposeObject(remote.body); }
        const root = new THREE.Group();
        const body = new THREE.Group();
        body.add(fallbackCar(spec.car.color));
        root.add(body);
        const beam = new THREE.Mesh(beamGeometry, beamMaterial);
        beam.position.set(0, 0.7, spec.car.length * 0.5);
        beam.renderOrder = 8;
        root.add(beam);
        scene.add(root);
        if (remote) { scene.remove(remote.shadow); (remote.shadow.material as THREE.Material).dispose(); }
        remote = { spec, root, body, beam, shadow: makeShadow(spec.car.length, spec.car.length * 0.44), path: spec.car.path, flashUntil: 0, flashing: false };
        remotes.set(spec.id, remote);
        const mine = remote;
        loadCar(spec.car, true).then((model) => {
          if (disposed || remotes.get(spec.id) !== mine) { disposeObject(model); return; }
          disposeObject(mine.body);
          mine.body.clear();
          mine.body.add(model);
          applyBeaconPower(model, false); // other players' police lights stay off
          if (typeof model.userData.width === 'number') shadowScale(mine.shadow, spec.car.length, model.userData.width);
          map?.triggerRepaint();
        }).catch((error: unknown) => console.error(`Failed to load player car ${spec.car.path}`, error));
      }
      remote.spec = spec;
    }
    for (const [id, remote] of remotes) {
      if (seen.has(id)) continue;
      remote.root.remove(remote.beam);
      scene.remove(remote.root);
      scene.remove(remote.shadow);
      (remote.shadow.material as THREE.Material).dispose();
      disposeObject(remote.body);
      remotes.delete(id);
    }
  }

  /**
   * Targets that live beside the missions' (shared traffic, test cars): they come
   * and go by id, and missions neither count nor clear them.
   */
  const extraIds = new Set<string>();

  function removeTarget(id: string) {
    const target = targets.get(id);
    if (!target) return;
    putOut(target);
    scene.remove(target.root);
    disposeObject(target.root);
    scene.remove(target.shadow);
    (target.shadow.material as THREE.Material).dispose();
    scene.remove(target.explosion);
    target.explosion.material.dispose();
    for (const { group } of target.laserPulses ?? []) {
      scene.remove(group);
      disposeObject(group);
    }
    targets.delete(id);
  }

  /** The missions' targets, all replaced at once (the extra ones stay). */
  function setTargets(next: TargetVehicle[]) {
    if (!next.length) clearEnemyRockets = true;
    // Keep existing ids (and wreck poses) — full wipe/rebuild stood upright ambulance props back up.
    const keep = new Set(next.map((spec) => spec.id));
    for (const id of [...targets.keys()]) {
      if (extraIds.has(id) || keep.has(id)) continue;
      removeTarget(id);
    }
    for (const spec of next) {
      const target = targets.get(spec.id);
      if (target) {
        if (!target.destroyed) {
          target.position = [...spec.position];
          target.heading = spec.heading;
          target.boost = spec.boost;
        }
        continue;
      }
      addTarget(spec);
    }
    map?.triggerRepaint();
  }

  /** The extra targets: new ids come in, missing ones go, the rest move on. */
  function setExtraTargets(next: TargetVehicle[]) {
    const keep = new Set(next.map((spec) => spec.id));
    for (const id of [...extraIds]) if (!keep.has(id)) { removeTarget(id); extraIds.delete(id); }
    for (const spec of next) {
      const target = targets.get(spec.id);
      if (target) {
        if (!target.destroyed) {
          const p = target.position;
          p[0] = spec.position[0];
          p[1] = spec.position[1];
          target.heading = spec.heading;
        }
        continue;
      }
      extraIds.add(spec.id);
      addTarget(spec);
    }
  }

  /** the police a chase sent after us (GameEngine.sendPolice ids) */
  const chasingUs = (id: string) => id.startsWith('police-');

  function addTarget(spec: TargetVehicle) {
    {
      // nothing until the model is in (a box first, then the car, was a jolt); then it fades in
      const root = new THREE.Group();
      scene.add(root);
      const explosion = new THREE.Mesh(
        explosionGeometry,
        new THREE.MeshBasicMaterial({ color: '#ff722b', transparent: true, opacity: 0, depthWrite: false, depthTest: false }),
      );
      explosion.visible = false;
      explosion.renderOrder = 12;
      scene.add(explosion);
      const target: TargetState = {
        ...spec, root, explosion, shadow: makeShadow(spec.car.length, spec.car.length * 0.44), hp: targetMaxHp,
        destroyed: false, deathPhase: null, explodedAt: 0, flashUntil: 0, flashing: false,
        spinX: 0, spinY: 0, spinZ: 0, velUp: 0, blastsLeft: 0, nextBlastAt: 0, charMats: [],
        wreckQuat: null, wreckBakeHeading: 0, wreckRestY: 0.45, altitude: null, fallVelocity: 0, waterSink: null,
        loaded: false, shownAt: null, fadeMats: null,
      };
      targets.set(spec.id, target);
      if (spec.car.id === MECH_ID) {
        // built here with its rig, like ours: it walks on its own legs
        const model = buildMech(spec.mechLoadout);
        root.add(model.root);
        target.rig = new MechRig(model);
        shadowScale(target.shadow, spec.car.length, model.root.userData.width as number);
        target.loaded = true;
        target.fadeMats = startFade(root);
        return;
      }
      loadCar(spec.car, true).then(model => {
        if (disposed || targets.get(spec.id) !== target) { disposeObject(model); return; }
        if (typeof model.userData.width === 'number') shadowScale(target.shadow, spec.car.length, model.userData.width);
        disposeObject(root);
        root.clear();
        root.add(model);
        // police lights only on the police after us (the chase); every other car's are off
        applyBeaconPower(root, chasingUs(spec.id));
        target.loaded = true;
        // already a wreck: no fade, it is there
        if (!target.destroyed) target.fadeMats = startFade(root);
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
      target.speed = spec.speed;
      target.boost = spec.boost;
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

  function scenePoint(here: Position, point: Position, heading: number, up: number) {
    const offset = eastNorth(here, point);
    return new THREE.Vector3(
      offset.north * Math.sin(heading) - offset.east * Math.cos(heading),
      up,
      offset.north * Math.cos(heading) + offset.east * Math.sin(heading),
    );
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

  function fire(now: number, heading: number, here: Position) {
    const water = currentCar.id === WATER_TRUCK_ID;
    // Lasers fire in pairs; machine guns take turns.
    const laser = Boolean(mech && mech.model.build.arms.weapon === 'laser');
    const gap = mech ? mechShotInterval(mech.model.build.arms) : water ? 14 : 50;
    // hose drip / guns
    if (!aim || !map || now - lastShot < gap) return;
    lastShot = now;
    shotHandler(water ? 'water' : laser ? 'laser' : 'gun');
    const carAlt = height();

    // Hose: mouse Y = launch elevation; azimuth toward the aim. No auto-hit —
    // short/long means aim higher/lower or drive closer/farther.
    if (water) {
      const gunFwd = currentCar.length * 0.28;
      const gunUp = 1.15;
      const p = pitch(), r = roll();
      const cp = Math.cos(p), sp = Math.sin(p), cr = Math.cos(r), sr = Math.sin(r);
      const f1 = gunFwd * cp - gunUp * sp, u1 = gunFwd * sp + gunUp * cp;
      const f2 = f1, u2 = u1 * cr, r2 = u1 * sr;
      const gunEast = Math.sin(heading) * f2 + Math.cos(heading) * r2;
      const gunNorth = Math.cos(heading) * f2 - Math.sin(heading) * r2;
      const muzzleAt: Enu = { e: gunEast, n: gunNorth, u: u2 };
      const ground = eastNorth(here, aim.ground);
      let dirE = ground.east - gunEast, dirN = ground.north - gunNorth;
      if (Math.hypot(dirE, dirN) < 0.5) {
        dirE = Math.sin(heading);
        dirN = Math.cos(heading);
      }
      const canvasH = map.viewSize().height || 1;
      // top of screen → steep (~52°), bottom → flat (0°)
      const t = 1 - Math.max(0, Math.min(1, aim.screen[1] / canvasH));
      const elev = (t * 52) * Math.PI / 180;
      const landAlt = (map.groundAt(aim.ground) ?? carAlt) - carAlt;
      fx.altitude = carAlt;
      // walk the lob: train or burning façade stops the jet — water must not pass through cars
      let houseHit: { e: number; n: number; u: number; fresh: boolean; at: Position; altitude: number } | null = null;
      /** the water met a window a rocket lit (not the fire call's house: no pay, no count) */
      let rocketFire = false;
      let trainHit: Enu | null = null;
      let prevPos = offsetPosition(here, muzzleAt.e, muzzleAt.n);
      let prevAlt = carAlt + muzzleAt.u;
      for (const pt of fx.hoseArc(muzzleAt, dirE, dirN, elev, landAlt, 28)) {
        const at = offsetPosition(here, pt.e, pt.n);
        const alt = carAlt + pt.u;
        const train = resolveTrain(prevPos, prevAlt, at, alt);
        if (train) {
          const d = eastNorth(here, train.point);
          trainHit = { e: d.east, n: d.north, u: train.altitude - carAlt + 1.2 };
          break;
        }
        const hit = burningHouse.douseAt(here, carAlt, pt, now, 1.85);
        if (hit) { houseHit = hit; break; }
        const windowHit = windowFires.douseAt(here, carAlt, pt, now, 1.85);
        if (windowHit) { houseHit = windowHit; rocketFire = true; break; }
        prevPos = at;
        prevAlt = alt;
      }
      const clip = houseHit ?? trainHit;
      const { flightMs, land } = fx.hose(here, muzzleAt, dirE, dirN, elev, landAlt, now, clip);
      const splashAt = clip ?? land;
      const splashNormal: Enu = clip
        ? { e: muzzleAt.e - splashAt.e, n: muzzleAt.n - splashAt.n, u: 0.35 }
        : { e: 0, n: 0, u: 1 };
      if (flightMs > 0) fx.splash(here, splashAt, splashNormal, now + flightMs, clip ? 1.05 : 0.85);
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
        if (!rocketFire) onFireWindowOut(burningHouse.burningLeft());
      }
      return;
    }

    const groundAlt = aim.altitude ?? map.groundAt(aim.ground) ?? carAlt;
    const ground = eastNorth(here, aim.ground);
    const radius = 2.15;
    /** first car (target or another player) an upright-cylinder test finds along a ray, before maxT */
    const firstCar = (oe: number, ou: number, on: number, ue: number, uu: number, un: number, maxT: number) => {
      let best: { t: number; up: number } | null = null;
      const test = (position: Position, rel: number) => {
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
        if (up < rel - 0.4 || up > rel + 2.6) return;
        best = { t, up: Math.max(rel + 0.35, Math.min(rel + 1.6, up)) };
      };
      for (const target of targets.values()) if (!target.destroyed) test(target.position, targetLift(target));
      for (const remote of remotes.values()) test(remote.spec.position, remote.spec.altitude - carAlt);
      return best as { t: number; up: number } | null;
    };

    // 1. Cursor pick is already 3D (façade height from map.pickScreen). Only steal
    //    the aim if a car sits closer on that same ray.
    let aimE = ground.east, aimN = ground.north, aimU = groundAlt - carAlt, aimGround = !aim.wall;
    {
      const view = cameraPose(here, carAlt);
      const vx = aimE - view.east, vy = aimU - view.up, vz = aimN - view.north;
      const vl = Math.hypot(vx, vy, vz);
      if (vl > 1) {
        const car = firstCar(view.east, view.up, view.north, vx / vl, vy / vl, vz / vl, vl);
        if (car) {
          aimE = view.east + vx / vl * car.t; aimN = view.north + vz / vl * car.t; aimU = car.up;
          aimGround = false;
        }
      }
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
    if (mech && laser) {
      ports = mech.model.mgMuzzles.map((muzzle) => mech!.muzzleEnu(muzzle, heading));
      damage = mech.model.build.arms.damage;
    } else if (mech) {
      const arm = mechArm;
      mechArm = 1 - mechArm;
      mech.kick(arm);
      ports = [mech.muzzleEnu(mech.model.mgMuzzles[arm], heading)];
      damage = mech.model.build.arms.damage;
    } else ports = bat ? [carPort(-0.58, currentCar.length * 0.38), carPort(0.58, currentCar.length * 0.38)] : [carPort(0, 1.7)];
    const baseAimE = aimE, baseAimN = aimN, baseAimU = aimU;
    const baseAimGround = aimGround;
    // the mech's guns are heavier: bigger holes
    const holeScale = laser ? 0.35 : mech ? 2 : 1;
    // …and twice the sparks, chips, clods and splashes (a laser: a fizz of sparks)
    const hitFx = laser ? 0.45 : mech ? 2 : 1;
    for (const [portIndex, port] of ports.entries()) {
      let shotE = baseAimE, shotN = baseAimN, shotU = baseAimU;
      const shotGround = baseAimGround;
      const gunEast = port.e;
      const gunNorth = port.n;
      const gunUp = port.u;
      const gunAlt = gunUp;

      // Spread: farther aim → wider scatter. Averaged randoms keep most shots near centre.
      // (A laser goes where it is pointed.)
      if (!laser) {
        const d = Math.hypot(shotE - gunEast, shotN - gunNorth);
        const scatter = 0.1 + d * 0.008 + d * d * 0.00005;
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
      if (shotGround) shotU = markAlt - carAlt;
      const cam = { position: offsetPosition(here, gunEast, gunNorth) as Position, altitude: carAlt + gunAlt, east: gunEast, north: gunNorth, up: gunAlt };
      const dx = shotE - cam.east;
      // shotU may sit below the muzzle (negative uy) so we can hit the kerb beside us
      const dy = shotU - cam.up;
      const dz = shotN - cam.north;
      const rayLen = Math.hypot(dx, dy, dz);
      // was 1 m — skipped every steep shot into the road next to the nose
      if (rayLen < 0.12) continue;
      const ux = dx / rayLen;
      const uy = dy / rayLen;
      const uz = dz / rayLen;
      const range = mech ? MECH_ARM_RANGE : 160;
      const reach = shotGround ? Math.min(Math.max(rayLen * 1.02, 4), range) : range;
      const far = offsetPosition(here, cam.east + ux * reach, cam.north + uz * reach) as Position;
      const farAlt = carAlt + cam.up + uy * reach;

      let bestT = reach;
      let hit: TargetState | null = null;
      let hitUp = cam.up + uy * bestT;
      const minHit = 0.35;
      for (const target of targets.values()) {
        if (target.destroyed) continue;
        const chassis = target.rig?.model.build.chassis;
        const hitRadius = chassis ? chassis.hipWidth / 2 + 0.85 : radius;
        const hitHeight = chassis ? standHeight(chassis) + 2.3 : 2.6;
        const delta = eastNorth(here, target.position);
        const ox = cam.east - delta.east;
        const oz = cam.north - delta.north;
        const a = ux * ux + uz * uz;
        if (a < 1e-8) continue;
        const b = 2 * (ox * ux + oz * uz);
        const c = ox * ox + oz * oz - hitRadius * hitRadius;
        const disc = b * b - 4 * a * c;
        if (disc < 0) continue;
        const tHit = (-b - Math.sqrt(disc)) / (2 * a);
        if (tHit < minHit || tHit > bestT) continue;
        const up = cam.up + uy * tHit;
        const rel = targetLift(target);
        if (up < rel - 0.4 || up > rel + hitHeight) continue;
        bestT = tHit;
        hit = target;
        hitUp = Math.max(rel + 0.35, Math.min(rel + (chassis ? hitHeight : 1.6), up));
      }

      let remoteHit: string | null = null;
      for (const remote of remotes.values()) {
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

      const wall = resolveShot(cam.position, cam.altitude, far, farAlt, false);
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
          resolveShot(cam.position, cam.altitude, far, farAlt, true, holeScale, laser ? 0.9 : 0);
        }
      }
      let trainHit: { vintage: boolean } | null = null;
      const train = resolveTrain(cam.position, cam.altitude, far, farAlt);
      if (train) {
        const td = eastNorth(here, train.point);
        const tt = (td.east - cam.east) * ux + (train.altitude - carAlt - cam.up) * uy + (td.north - cam.north) * uz;
        if (tt > minHit && tt < bestT) {
          hit = null; remoteHit = null; wallHit = false; glassHit = false;
          bestT = tt;
          hitUp = train.altitude - carAlt;
          trainHit = { vintage: train.vintage };
          if (train.vintage) trainCoinHandler(train.point, train.altitude);
        }
      }
      if (!hit && !wallHit && !remoteHit && !trainHit && shotGround) {
        bestT = Math.min(bestT, rayLen);
        hitUp = markAlt - carAlt;
        groundHit = true;
        // water takes no mark: it only splashes
        wetHit = map.wetAt(groundMark);
        if (!wetHit) markGround(groundMark, markAlt, holeScale, laser ? 0.9 : 0);
      }

      const end = offsetPosition(here, cam.east + ux * bestT, cam.north + uz * bestT);
      const muzzleAt: Enu = mech ? port : { e: gunEast + Math.sin(heading) * 0.2, n: gunNorth + Math.cos(heading) * 0.2, u: gunUp };
      const endEn = eastNorth(here, end);
      const hitAt: Enu = { e: endEn.east, n: endEn.north, u: hitUp };
      const shotLen = Math.hypot(hitAt.e - muzzleAt.e, hitAt.n - muzzleAt.n, hitAt.u - muzzleAt.u) || 1;
      const shotDir: Enu = { e: (hitAt.e - muzzleAt.e) / shotLen, n: (hitAt.n - muzzleAt.n) / shotLen, u: (hitAt.u - muzzleAt.u) / shotLen };
      const bounce: Enu = { e: -shotDir.e, n: -shotDir.n, u: Math.max(0.35, -shotDir.u) };
      fx.altitude = carAlt;

      const muzzle = offsetPosition(here, gunEast, gunNorth);
      if (laser) {
        laserPulses[portIndex].pulse = {
          from: { position: muzzle, altitude: carAlt + gunUp },
          to: { position: end, altitude: carAlt + hitUp },
          firedAt: now,
        };
      }
      const startPoint = scenePoint(here, muzzle, heading, gunUp);
      const endPoint = scenePoint(here, end, heading, hitUp);
      const bulletLength = Math.min(2.2, Math.max(0.65, bestT * 0.12));
      const dashCount = laser ? 0 : Math.random() < 0.55 ? 1 : 2;
      for (let dash = 0; dash < dashCount; dash++) {
        const along = Math.min(bestT * 0.72, 5 + dash * 6 + Math.random() * 2);
        const from = new THREE.Vector3(
          startPoint.x + (endPoint.x - startPoint.x) * (along / Math.max(bestT, 1)),
          startPoint.y + (endPoint.y - startPoint.y) * (along / Math.max(bestT, 1)),
          startPoint.z + (endPoint.z - startPoint.z) * (along / Math.max(bestT, 1)),
        );
        const to = new THREE.Vector3(
          startPoint.x + (endPoint.x - startPoint.x) * ((along + bulletLength) / Math.max(bestT, 1)),
          startPoint.y + (endPoint.y - startPoint.y) * ((along + bulletLength) / Math.max(bestT, 1)),
          startPoint.z + (endPoint.z - startPoint.z) * ((along + bulletLength) / Math.max(bestT, 1)),
        );
        tracerPositions.set([from.x, from.y, from.z, to.x, to.y, to.z], dash * 6);
      }
      (tracerGeometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      tracerGeometry.computeBoundingSphere();
      tracerGeometry.setDrawRange(0, dashCount * 2);
      tracer.visible = true;
      tracerUntil = now + 90;
      if (!laser) {
        fx.muzzle(here, muzzleAt, shotDir, now);
        fx.tracer(here, muzzleAt, hitAt, now);
      }
      tracer.visible = false;
      // a shot takes the coins it passes
      shotCoinHandler(
        offsetPosition(here, gunEast, gunNorth) as Position,
        carAlt + gunUp,
        end,
        carAlt + hitUp,
      );
      if (remoteHit) {
        fx.impact(here, hitAt, bounce, now, { scale: hitFx });
        const struck = remotes.get(remoteHit);
        if (remoteHitHandler(remoteHit) && struck) struck.flashUntil = now + 130;
      } else if (hit) {
        targetHitHandler(hit.id);
        hit.hp = Math.max(0, hit.hp - damage);
        if (hit.hp === 0) {
          destroyTarget(hit, now, here, heading);
        } else {
          hit.flashUntil = now + 130;
          fx.impact(here, hitAt, bounce, now, { scale: hitFx });
        }
      } else if (trainHit) {
        if (!trainHit.vintage) fx.impact(here, hitAt, bounce, now, { scale: 0.8 * hitFx });
      } else if (glassHit) {
        fx.glassShatter(here, hitAt, bounce, now);
      } else if (wetHit) {
        fx.splash(here, hitAt, { e: 0, n: 0, u: 1 }, now, 0.35 * hitFx);
      } else if (wallHit || groundHit) {
        const normal: Enu = groundHit ? { e: bounce.e * 0.4, n: bounce.n * 0.4, u: 1 } : bounce;
        // the ground: paved chips and sparks, grass, earth and sand throw clods; a wall is stone
        const hard = !groundHit || (map?.pavedAt(end) ?? false);
        fx.impact(here, hitAt, normal, now, { scale: (groundHit ? 0.7 : 0.9) * hitFx, material: hard ? 'hard' : 'soil', surface: hard ? 'paved' : map?.surfaceAt(end) });
      }
    }
  }

  /** A rocket went off: a blast, and every car within its reach hurt (the nearer, the worse). */
  function rocketBlast(point: Position, altitude: number, on: 'ground' | 'wall' | 'car' | 'air', shoulders: ShouldersPart, came: ShotPoint, hostile = false) {
    if (!map) return;
    const now = performance.now();
    const here = vehicle.position, heading = vehicle.heading;
    const carAlt = height();
    const o = eastNorth(here, point);
    const at: Enu = { e: o.east, n: o.north, u: altitude - carAlt + 0.3 };
    fx.altitude = carAlt;
    // a big one: the fireball, a second burst just after, a ring of dust thrown out low
    // the flat shockwave only on the ground: on a wall the blast throws chips back off it
    fx.explosion(here, at, 1.6, now, true, on === 'ground');
    if (on === 'wall') {
      const back = eastNorth(point, came.position);
      const bl = Math.hypot(back.east, back.north, came.altitude - altitude) || 1;
      fx.impact(here, at, { e: back.east / bl, n: back.north / bl, u: Math.max(0.2, (came.altitude - altitude) / bl) }, now, { scale: 3, material: 'hard' });
    }
    fx.explosion(here, { e: at.e + (Math.random() - 0.5) * 1.5, n: at.n + (Math.random() - 0.5) * 1.5, u: at.u + 0.8 }, 1.0, now + 90, false);
    if (on === 'ground' && !map.wetAt(point)) fx.stomp(here, { e: at.e, n: at.n, u: at.u - 0.3 }, 3.2, now, map.surfaceAt(point));
    shotHandler('rocket', point);
    if (hostile) {
      const playerCenter = carAlt + (mech ? 3 : 0.8);
      const damage = mechRocketDamage(shoulders, Math.hypot(o.east, o.north), altitude - playerCenter);
      if (damage && !map.raycastBuildings(point, altitude + 0.3, here, playerCenter)) enemyRocketHitHandler(damage);
      return;
    }
    blastHandler(point, altitude);
    if (on === 'ground') {
      if (map.wetAt(point)) fx.splash(here, at, { e: 0, n: 0, u: 1 }, now, 1.2);
      else markGround(point, altitude, 1.5, 4.5);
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
      // the window it hit catches fire: one of this house's own (fetched once per house)
      if (!windowFires.hit(point, altitude, now)) {
        const len = Math.max(1, Math.hypot(o.east, o.north));
        const inside = offsetPosition(point, o.east / len * 0.6, o.north / len * 0.6) as Position;
        const house = map.fireFacadesNear(inside, 30, 400);
        if (house) windowFires.ignite(house.panes as { at: Position; altitude: number; oe: number; on: number }[], point, altitude, now);
      }
      pushFires();
    }
    for (const target of targets.values()) {
      if (target.destroyed) continue;
      const d = eastNorth(point, target.position);
      const center = targetLift(target) + carAlt + (target.rig ? 3 : 0.8);
      const damage = mechRocketDamage(shoulders, Math.hypot(d.east, d.north), altitude - center);
      if (!damage || (target.rig && map.raycastBuildings(point, altitude + 0.3, target.position, center))) continue;
      targetHitHandler(target.id);
      target.hp = Math.max(0, target.hp - damage);
      if (target.hp === 0) destroyTarget(target, now, here, heading);
      else target.flashUntil = now + 200;
    }
    for (const remote of remotes.values()) {
      const d = eastNorth(point, remote.spec.position);
      if (Math.hypot(d.east, d.north, remote.spec.altitude + 0.8 - altitude) > shoulders.blast) continue;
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

  /** RMB in the mech: every tube of both pods, one after another, at the cursor. */
  /**
   * RMB in the mech: one rocket from the next tube in turn; `all` (a double click): every
   * tube, one after another — a rocket already going out counts as the first of them.
   */
  function fireSalvo(all = false) {
    const now = performance.now();
    if (!mech || !aim) return false;
    const tubes = mech.model.rocketMuzzles;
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

  function stepSalvo(now: number, here: Position, heading: number, carAlt: number) {
    if (!salvo) return;
    if (!mech) { salvo = null; return; }
    while (salvo.tubes.length && now >= salvo.next) {
      const tube = salvo.tubes.shift()!;
      const at = mech.muzzleEnu(tube, heading);
      // the tube's way, for the flash; the flight itself goes up and over (Rockets)
      const dir = mech.muzzleDir(tube, heading);
      // the salvo fans out in the air, each rocket its own side, and meets at the target
      const fan = salvo.tubes.length / Math.max(1, mech.model.rocketMuzzles.length) * 2 - 1 + (Math.random() - 0.5) * 0.3;
      let target: { position: Position; altitude: number; wall?: boolean } | null = aim ? { position: aim.ground, altitude: aim.altitude ?? map.groundAt(aim.ground) ?? carAlt, wall: Boolean(aim.wall) } : null;
      if (target && aim && !aim.wall) {
        // each one comes down a little off the sight, wider the further it flies: a salvo
        // lands as a spread of hits, not one hole (a wall aim stays a wall aim)
        target = scatterRocket(here, target);
      }
      if (target) {
        rockets.launch(offsetPosition(here, at.e, at.n), carAlt + at.u, dir, target, now, mech.model.build.shoulders, fan);
        fx.altitude = carAlt;
        fx.muzzle(here, at, dir, now);
        shotHandler('launch');
      }
      salvo.next += MECH_SALVO_STEP_MS;
    }
    if (!salvo.tubes.length) {
      // a single rocket: the next may go a moment later; a full salvo: the pods reload
      salvoReadyAt = now + (salvo.single ? MECH_SINGLE_ROCKET_MS : mech.model.build.shoulders.reload);
      afterSingle = salvo.single;
      salvo = null;
    }
  }

  function stepEnemySalvo(target: TargetState, now: number, here: Position, heading: number, carAlt: number) {
    const { enemySalvo, rig } = target;
    if (!enemySalvo || !rig || target.destroyed || now < enemySalvo.next) return;
    const tubes = rig.model.rocketMuzzles;
    const index = target.nextRocketTube ?? 0;
    const tube = tubes[index];
    target.nextRocketTube = (index + 1) % tubes.length;
    const at = rig.muzzleEnu(tube, heading);
    const dir = rig.muzzleDir(tube, heading);
    const aim = scatterRocket(target.position, enemySalvo);
    aim.altitude = Math.max(aim.altitude, enemySalvo.altitude);
    const fan = enemySalvo.remaining / tubes.length * 2 - 1;
    enemyRockets.launch(offsetPosition(here, at.e, at.n), carAlt + at.u, dir, aim, now, rig.model.build.shoulders, fan);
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

  function tintVehicle(vehicleRoot: THREE.Group, active: boolean) {
    vehicleRoot.traverse(child => {
      if (!(child instanceof THREE.Mesh)) return;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshPhongMaterial)) continue;
        material.emissive.set(active ? '#ff160b' : '#000000');
        material.emissiveIntensity = active ? 2.2 : 1;
      }
    });
  }

  const spawn = (side: number, now: number) => {
    const lean = pitch();
    const howler = currentCar.id === '03';
    // Howler: twin stacks behind the cab, straight up; others: rear pipes
    const len = currentCar.length;
    const back = howler ? -len * 0.12 : -len * 0.56;
    const rise = howler ? 1.85 : 0.55;
    const x = side * (howler ? 0.38 + Math.random() * 0.06 : 0.62 + Math.random() * 0.12);
    // nose-up lean lowers the tail pipe / tips the stacks
    const y = rise * Math.cos(lean) + back * Math.sin(lean);
    const z = -rise * Math.sin(lean) + back * Math.cos(lean);
    const heading = vehicle.heading;
    const puff = puffs[cursor % puffs.length];
    cursor += 1;
    puff.active = true;
    puff.place = offsetPosition(vehicle.position, -x * Math.cos(heading) + z * Math.sin(heading), x * Math.sin(heading) + z * Math.cos(heading));
    if (howler) {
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
      puff.size = 0.9 + Math.random() * 0.35;
    }
    puff.up = y;
    puff.born = now;
    puff.mesh.visible = true;
  };
  /** our body's width (m): the tyre tracks sit under its wheels */
  let carWidth = 1.9;
  /** our police lights (F): off until switched on — lights mean a chase, not a paint job */
  let beaconsOn = false;
  function applyBeacons() {
    applyBeaconPower(root, beaconsOn);
    map?.triggerRepaint();
  }
  function installCarModel(model: THREE.Group) {
    for (const child of [...root.children]) {
      root.remove(child);
      disposeObject(child);
    }
    root.clear();
    root.add(model);
    applyBeacons();
    if (typeof model.userData.width === 'number') carWidth = model.userData.width;
    shadowScale(playerShadow, currentCar.length, carWidth);
    map?.triggerRepaint();
  }

  function loadPlayerCar(next: Car, announce: boolean) {
    currentCar = next;
    const token = ++carLoadToken;
    mech = null;
    salvo = null;
    for (const laser of laserPulses) laser.pulse = null;
    if (next.id === MECH_ID) {
      // built here from its parts, with its rig: it walks and turns its cabin
      const model = buildMech(mechLoadout);
      mech = new MechRig(model);
      installCarModel(model.root);
      if (announce) status(t('status.ready'));
      return;
    }
    loadCar(next).then((model) => {
      if (disposed || token !== carLoadToken) { disposeObject(model); return; }
      installCarModel(model);
      if (announce) status(t('status.ready'));
    }).catch((error: unknown) => {
      if (disposed || token !== carLoadToken) return;
      console.error('Failed to load vehicle model', error);
      installCarModel(fallbackCar(next.color));
      if (announce) status(t('car.fallback'));
    });
  }

  return {
    id: 'vehicle',
    type: 'custom',
    setAim(next) { aim = next; },
    aimTarget() {
      if (!aim || !map) return null;
      const altitude = aim.altitude ?? map.groundAt(aim.ground) ?? height();
      return { position: [...aim.ground] as Position, altitude, wall: Boolean(aim.wall) };
    },
    setFiring(value) { firing = value; },
    flashPlayer(duration) { playerFlashUntil = Math.max(playerFlashUntil, performance.now() + duration); },
    burnPlayer() {
      const now = performance.now();
      if (now - hoodSmokeAt < 40 || !map) return;
      hoodSmokeAt = now;
      const h = vehicle.heading;
      fx.altitude = height();
      fx.burning(vehicle.position, { e: Math.sin(h) * 1.5, n: Math.cos(h) * 1.5, u: 0.95 }, 0.8, now);
    },
    enemyShot(fromId, hit, secondHit) {
      const target = targets.get(fromId);
      if (!target || target.destroyed || !map || (target.rig && target.rig.aimError > 0.4)) return false;
      const now = performance.now();
      const here = vehicle.position;
      const o = eastNorth(here, target.position);
      const lift = targetLift(target);
      const carAlt = height();
      const rig = target.rig;
      const laser = Boolean(rig && secondHit !== undefined);
      const firstArm = laser ? 0 : target.nextGunArm ?? 0;
      if (!laser) target.nextGunArm = 1 - firstArm;
      for (const [index, landed] of (laser ? [hit, secondHit] : [hit]).entries()) {
        const arm = firstArm + index;
        const muzzleAt: Enu = rig
          ? rig.muzzleEnu(rig.model.mgMuzzles[arm], vehicle.heading)
          : { e: o.east + Math.sin(target.heading) * 1.9, n: o.north + Math.cos(target.heading) * 1.9, u: lift + 0.9 };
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
        if (laser) {
          const pulses = target.laserPulses ??= createLaserPulses(scene);
          pulses[index].pulse = {
            from: { position: offsetPosition(here, muzzleAt.e, muzzleAt.n), altitude: carAlt + muzzleAt.u },
            to: { position: spot, altitude: carAlt + hitAt.u }, firedAt: now,
          };
        } else {
          rig?.kick(arm);
          fx.muzzle(here, muzzleAt, dir, now);
          fx.tracer(here, muzzleAt, hitAt, now);
        }
        if (landed) fx.impact(here, hitAt, { e: -dir.e, n: -dir.n, u: Math.max(0.35, -dir.u) }, now, { scale: 0.9 });
        else if (map.wetAt(spot)) fx.splash(here, hitAt, { e: 0, n: 0, u: 1 }, now, 0.3);
        else {
          const hard = map.pavedAt(spot);
          fx.impact(here, hitAt, { e: 0, n: 0, u: 1 }, now, { scale: 0.6, material: hard ? 'hard' : 'soil', surface: map.surfaceAt(spot) });
        }
      }
      return true;
    },
    enemyRocket(fromId, position, altitude, all = false) {
      const target = targets.get(fromId);
      const rig = target?.rig;
      if (!target || !rig || target.destroyed || target.enemySalvo || !map) return false;
      const now = performance.now();
      const remaining = all ? rig.model.rocketMuzzles.length : 1;
      target.enemySalvo = { next: now + 160, remaining, position, altitude };
      target.rocketPoseUntil = now + 390 + remaining * MECH_SALVO_STEP_MS;
      return true;
    },
    set onEnemyRocketHit(handler: (damage: number) => void) { enemyRocketHitHandler = handler; },
    get onRemoteHit() { return remoteHitHandler; },
    set onRemoteHit(handler: (id: string) => boolean) { remoteHitHandler = handler; },
    explodePlayer() {
      const here = vehicle.position;
      const now = performance.now();
      fx.altitude = height();
      fx.explosion(here, { e: 0, n: 0, u: 0.9 }, 1.1, now, true);
      fx.explosion(here, { e: 0.8, n: -0.6, u: 1.2 }, 0.8, now + 140, false);
      playerFlashUntil = Math.max(playerFlashUntil, now + 600);
    },
    plungeSplash() {
      const here = vehicle.position;
      const now = performance.now();
      fx.altitude = height();
      fx.carSplash(here, { e: 0, n: 0, u: 0.25 }, now);
    },
    setCar(next) {
      if (next.id === currentCar.id && next.path === currentCar.path) return;
      loadPlayerCar(next, false);
    },
    fireRockets: fireSalvo,
    mechLamps: () => mech?.lamps() ?? null,
    mechLanded(strength) {
      mech?.land(strength);
      // down off the jets: the dust it blows off the ground round its feet
      if (!map) return;
      const here = vehicle.position, carAlt = height();
      if (map.wetAt(here)) { fx.altitude = carAlt; fx.carSplash(here, { e: 0, n: 0, u: 0.2 }, performance.now()); return; }
      fx.altitude = carAlt;
      fx.landingDust(here, { e: 0, n: 0, u: 0 }, strength, performance.now(), map.surfaceAt(here));
    },
    setRoofs(fn) { roofAt = fn; },
    setMechLoadout(loadout) {
      const before = resolveLoadout(mechLoadout), after = resolveLoadout(loadout);
      mechLoadout = loadout ? { ...loadout } : undefined;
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
      target.destroyed = true;
      target.root.traverse((child) => { if (child.userData.beacon) child.visible = false; });
      target.root.visible = true;
      target.blastsLeft = 0;
      target.explosion.visible = false;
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
    setTargetHp(id, hp) {
      const target = targets.get(id);
      if (!target || target.destroyed) return;
      if (hp <= 0) { target.hp = 0; destroyTarget(target, performance.now(), vehicle.position, vehicle.heading); return; }
      if (Math.abs(target.hp - hp) < 1) return;
      target.hp = Math.min(targetMaxHp, hp);
    },
    extraHealth: () => [...extraIds].map((id) => targets.get(id)).filter((t): t is TargetState => Boolean(t && !t.destroyed))
      .map((t) => ({ id: t.id, driver: t.driver, color: t.car.color, hp: t.hp, maxHp: targetMaxHp, position: t.position })),
    targetHp: (id) => {
      const target = targets.get(id);
      return target ? (target.destroyed ? 0 : target.hp) : null;
    },
    get onTargetHit() { return targetHitHandler; },
    set onTargetHit(handler: (id: string) => void) { targetHitHandler = handler; },
    get onTrainCoin() { return trainCoinHandler; },
    set onTrainCoin(handler: (point: Position, altitude: number) => void) { trainCoinHandler = handler; },
    get onShotCoins() { return shotCoinHandler; },
    set onShotCoins(handler: (from: Position, fromAlt: number, to: Position, toAlt: number) => void) { shotCoinHandler = handler; },
    get onTargetDestroyed() { return targetDestroyedHandler; },
    set onTargetDestroyed(handler: (id: string, position: Position, reward?: boolean) => void) { targetDestroyedHandler = handler; },
    setRemotes,
    updateTargets,
    flashTarget(id, duration) {
      const target = targets.get(id);
      if (target && !target.destroyed) target.flashUntil = Math.max(target.flashUntil, performance.now() + duration);
    },
    damageTarget(id, amount, reward = true) {
      const target = targets.get(id);
      if (!target || target.destroyed || amount <= 0) return false;
      target.hp = Math.max(0, target.hp - amount);
      target.flashUntil = Math.max(target.flashUntil, performance.now() + 160);
      if (target.hp === 0) {
        const here = vehicle.position;
        destroyTarget(target, performance.now(), here, vehicle.heading, reward);
      }
      return true;
    },
    aliveTargetCount: () => [...targets.values()].filter(target => !target.destroyed && !extraIds.has(target.id)).length,
    isTargetAlive: id => {
      const target = targets.get(id);
      return Boolean(target && !target.destroyed);
    },
    targetHealth: () => [...targets.values()].filter(target => !extraIds.has(target.id)).map(target => ({
      id: target.id,
      driver: target.driver,
      color: target.car.color,
      hp: target.destroyed ? 0 : target.hp,
      maxHp: targetMaxHp,
    })),
    setPickups,
    popPickup(id) {
      const pickup = pickups.get(id);
      if (!pickup) return;
      pickups.delete(id);
      popping.push({ position: [...pickup.position] as Position, mesh: pickup.mesh, ground: pickup.ground, born: performance.now(), phase: pickup.phase, instanced: pickup.instanced });
      map?.triggerRepaint();
    },
    get onBlast() { return blastHandler; },
    set onBlast(handler: (point: Position, altitude: number) => void) { blastHandler = handler; },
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
    set onStomp(handler: (strength: number) => void) { stompHandler = handler; },
    get onShot() { return shotHandler; },
    set onShot(handler: (kind: 'gun' | 'water' | 'rocket' | 'launch' | 'laser', at?: Position) => void) { shotHandler = handler; },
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
        burningHouse.clear();
        pushFires();
        return;
      }
      burningHouse.ignite(site.panes, site.available ?? site.panes.length);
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
    setCarried(pose) { carried = pose ? { ...pose, position: [...pose.position] as Position } : null; map?.triggerRepaint(); },
    setCable(to) { cableTo = to ? { position: [...to.position] as Position, up: to.up, wave: to.wave ?? 0 } : null; map?.triggerRepaint(); },
    setRamp,
    scene,
    placement,
    fuse() { fused = true; },
    // the beams are lit by the world shaders; no lens discs (they never sit on every model's lamps)
    setHeadlights(on) {
      night = on;
      fx.light = 1 - 0.75 * Math.min(1, on); // smoke and dust are not lit by the scene: dim them at night
    },
    onAdd(nextMap, gl) {
      map = nextMap;
      if (!fused) {
        renderer = new THREE.WebGLRenderer({ canvas: nextMap.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
        renderer.autoClear = false;
      }
      loadPlayerCar(currentCar, true);
    },
    render(_gl, args) {
      const now = performance.now();
      const dt = lastFrame ? Math.min(0.05, (now - lastFrame) / 1000) : 0;
      lastFrame = now;
      const here = vehicle.position;
      const heading = vehicle.heading;
      const carAlt = height();
      for (const target of targets.values()) {
        if (carried?.id === target.id) continue;
        if (target.waterSink != null) {
          target.altitude = Math.max(target.waterSink - 3.2, (target.altitude ?? target.waterSink) - dt * 2);
          continue;
        }
        if (target.destroyed || target.altitude == null) continue;
        const ground = map.groundAt(target.position, target.altitude);
        const fall = fallingVehicle(target.altitude, target.fallVelocity, ground, dt);
        target.altitude = fall.altitude;
        target.fallVelocity = fall.velocity;
        const water = map.waterLevelAt(target.position);
        if (water != null && ground != null && ground <= water + 0.15 && target.altitude <= water + 0.15) {
          // A water landing is a sunken wreck, without an explosion or shot coins.
          target.waterSink = water;
          target.destroyed = true;
          target.hp = 0;
          target.deathPhase = 'wreck';
          target.wreckRestY = 0;
          target.root.traverse(child => { if (child.userData.beacon) child.visible = false; });
        }
      }
      fx.altitude = carAlt;
      // façade smoke is throttled — every window every frame was killing FPS
      if (windowFires.update(now) || (windowFires.burning > 0 && now - firesSentAt > 500)) {
        firesSentAt = now;
        pushFires();
      }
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
      if (now - lastHouseFx > 90) {
        lastHouseFx = now;
        const puffs = burningHouse.placed ? [...burningHouse.fxEmitters(here, carAlt, now)] : [];
        puffs.push(...windowFires.fxEmitters(here, carAlt, now));
        for (const puff of puffs) {
          if (puff.mode === 'smoke') fx.windowSmoke(here, puff, { e: puff.oe, n: puff.on }, now);
          else fx.windowSteam(here, puff, { e: puff.oe, n: puff.on }, puff.strength, now);
        }
      }
      if (vehicle.throttle && now - lastSpawn > 45) {
        lastSpawn = now;
        spawn(1, now);
        spawn(-1, now);
      }
      const drift = vehicle.slip ?? 0, speed = vehicle.speed ?? 0;
      const staging = Math.abs(speed) < 1 ? vehicle.staging ?? 0 : 0;
      stagingHeat = Math.max(0, Math.min(1, stagingHeat + dt * (staging > 0 ? 0.45 : -2.5)));
      if (staging > 0.04 && now - lastStagingSmoke > 70 - 45 * staging) {
        lastStagingSmoke = now;
        const rear = offsetPosition(here, -Math.sin(heading) * currentCar.length * 0.36, -Math.cos(heading) * currentCar.length * 0.36);
        fx.altitude = height();
        fx.stagingSmoke(here, heading, currentCar.length, staging * (0.25 + stagingHeat * 0.75), now, map?.surfaceAt(rear) ?? 'paved');
      }
      // a clutch launch: the rear tyres light up — puffs twice as big, twice as often
      const launching = vehicle.launching ?? 0;
      if (launching > 0.05 && now - lastLaunchSmoke > 22) {
        lastLaunchSmoke = now;
        const rear = offsetPosition(here, -Math.sin(heading) * currentCar.length * 0.36, -Math.cos(heading) * currentCar.length * 0.36);
        fx.altitude = height();
        fx.launchSmoke(here, heading, currentCar.length, launching, now, map?.surfaceAt(rear) ?? 'paved');
      }
      const slip = Math.abs(drift);
      if (slip > 0.28 && Math.abs(speed) > 3) {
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
      if (mech) {
        const target = aim ? { position: aim.ground, altitude: aim.altitude ?? map.groundAt(aim.ground) ?? carAlt } : null;
        const boost = vehicle.boost ?? 0, jetUp = vehicle.jetUp ?? 0;
        mech.launching = salvo != null;
        mech.update(dt, here, heading, carAlt, speed, footing, target, { boost, up: jetUp, night, strafe: vehicle.strafe ?? 0 });
        if (mech.stomp) {
          const o = eastNorth(here, mech.stomp.position);
          fx.altitude = carAlt;
          fx.stomp(here, { e: o.east, n: o.north, u: mech.stomp.altitude - carAlt }, 1.2 + mech.stomp.strength * 0.6, now, map.surfaceAt(mech.stomp.position));
          // a landing has its own, heavier sound (the game's touchdown): only the dust here
          if (!mech.stomp.landing) stompHandler(mech.stomp.strength);
        }
        // the jets: fire and smoke out of both bells, and dust blown off the ground under them
        if (boost > 0.08 && now - lastJetFx > 16) {
          lastJetFx = now;
          fx.altitude = carAlt;
          for (let i = 0; i < 2; i++) {
            const { at, dir } = mech.jetExhaust(i, heading);
            // flame only: smoke from the jets was more to draw and nothing to see
            fx.rocketTrail(here, at, { e: -dir.e, n: -dir.n, u: -dir.u }, now, false);
          }
          const under = map.groundAt(here, carAlt);
          if (under != null && carAlt - under < 6 && jetUp > 0.4 && Math.random() < 0.35 * boost) {
            fx.stomp(here, { e: 0, n: 0, u: under - carAlt }, 1.4, now, map.surfaceAt(here));
          }
        }
        stepSalvo(now, here, heading, carAlt);
      }
      {
        const collision: Pick<RocketWorld, 'ground' | 'wall'> = {
          ground: (p, hint) => map.groundAt(p, hint),
          wall: (from, fromAlt, to, toAlt) => {
            const train = resolveTrain(from, fromAlt, to, toAlt);
            if (train) return train;
            return resolveShot(from, fromAlt, to, toAlt, false);
          },
        };
        rockets.update(dt, now, here, heading, carAlt, {
          ...collision,
          cars: () => [
            ...[...targets.values()].filter((target) => !target.destroyed).map((target) => ({ position: target.position, altitude: targetLift(target) + carAlt + (target.rig ? 1.5 : 0) })),
            ...[...remotes.values()].map((remote) => ({ position: remote.spec.position, altitude: remote.spec.altitude })),
          ],
          explode: rocketBlast,
        }, fx);
        if (clearEnemyRockets) { enemyRockets.dispose(); clearEnemyRockets = false; }
        enemyRockets.update(dt, now, here, heading, carAlt, {
          ...collision,
          cars: () => [{ position: here, altitude: carAlt + (mech ? 1.5 : 0) }],
          explode: (p, alt, on, warhead, from) => rocketBlast(p, alt, on, warhead, from, true),
        }, fx);
      }
      if (firing) fire(now, heading, here);
      const drawLaserPulses = (pulses: ReturnType<typeof createLaserPulses>) => pulses.forEach(({ group, pulse }, i) => {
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
        group.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
        const w = 1 + 0.25 * Math.sin(now * 0.05 + i * 2);
        group.scale.set(w, length, w);
        group.visible = true;
      });
      drawLaserPulses(laserPulses);
      const flashPlayer = now < playerFlashUntil;
      if (playerFlashing !== flashPlayer) {
        playerFlashing = flashPlayer;
        tintVehicle(root, flashPlayer);
      }
      tracer.visible = tracer.visible && now < tracerUntil;
      beamMaterial.opacity = 0.22 * night;
      for (const remote of remotes.values()) {
        const { spec, root: car, beam } = remote;
        // past the fog there is nothing to see
        const offset = scenePoint(here, spec.position, heading, spec.altitude - height());
        car.visible = Math.hypot(offset.x, offset.z) < 1600;
        car.position.copy(offset);
        // far off: the simplified stand-in (the camera is about where our car is)
        carDetail(remote.body, Math.hypot(offset.x, offset.y, offset.z));
        {
          const ground = (map.groundAt(spec.position) ?? spec.altitude) - height();
          layShadow(remote.shadow, offset.x, ground, offset.z, heading - spec.heading, offset.y - ground);
          remote.shadow.visible &&= car.visible;
        }
        // hit: a red flash (their health is the overhead meter, as for bots)
        const flashing = now < remote.flashUntil;
        if (flashing !== remote.flashing) { remote.flashing = flashing; tintVehicle(remote.body, flashing); }
        // yaw, then the lean on slopes: pitch about the car's side, roll about its length
        car.rotation.order = 'YXZ';
        car.rotation.set(-spec.pitch, heading - spec.heading, spec.roll);
        beam.visible = night > 0.02;
      }
      // the cable: from our car's middle (its centre of mass) to the hook, in a travelling wave
      cable.visible = Boolean(cableTo);
      if (cableTo) {
        const from = scenePoint(here, here, heading, 0.9), to = scenePoint(here, cableTo.position, heading, cableTo.up);
        const span = to.clone().sub(from);
        const length = Math.max(0.01, span.length());
        // sideways and a little up, across the line
        const side = new THREE.Vector3(-span.z, 0, span.x).normalize();
        if (!Number.isFinite(side.x)) side.set(1, 0, 0);
        const amp = Math.min(0.45, length * 0.06) * cableTo.wave;
        for (let i = 0; i < CABLE_POINTS; i++) {
          const s = i / (CABLE_POINTS - 1);
          const swing = amp * Math.sin(s * Math.PI * 2.5 - now * 0.045) * Math.sin(Math.PI * s);
          cablePositions[i * 3] = from.x + span.x * s + side.x * swing;
          cablePositions[i * 3 + 1] = from.y + span.y * s + swing * 0.35;
          cablePositions[i * 3 + 2] = from.z + span.z * s + side.z * swing;
        }
        cableGeometry.attributes.position.needsUpdate = true;
      }
      for (const target of targets.values()) {
        if (target.laserPulses) drawLaserPulses(target.laserPulses);
        // held by the hauler: where it is put, not on its own ground
        const held = carried && carried.id === target.id && !target.destroyed ? carried : null;
        const offset = held ? scenePoint(here, held.position, heading, held.up) : scenePoint(here, target.position, heading, targetLift(target));
        carDetail(target.root, Math.hypot(offset.x, offset.y, offset.z));
        // a wreck or a car up on the hauler casts none on the road
        if (target.destroyed || held) target.shadow.visible = false;
        else layShadow(target.shadow, offset.x, offset.y, offset.z, heading - target.heading, 0);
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
          const tumbleMs = target.rig ? MECH_COLLAPSE_MS : 1100;
          if (target.blastsLeft > 0 && now >= target.nextBlastAt) {
            burstExplosion(target, here, heading, now, 0.75 + Math.random() * 0.55);
            target.blastsLeft -= 1;
            target.nextBlastAt = now + 60 + Math.random() * 110;
          }
          if (target.explosion.visible) {
            const blastAge = Math.max(0, now - (target.nextBlastAt - 120));
            const fade = Math.min(1, blastAge / 180);
            target.explosion.scale.setScalar(0.35 + fade * 2.4);
            target.explosion.material.opacity = Math.max(0, 1 - fade);
            if (fade >= 1 && target.blastsLeft <= 0) target.explosion.visible = false;
          }
          if (target.deathPhase === 'tumble') {
            const t = Math.min(1, age / tumbleMs);
            target.root.visible = true;
            if (target.rig) {
              collapseMech(target, target.rig, offset, heading, t);
            } else {
              const tip = Math.max(Math.abs(Math.sin(target.spinX * t)), Math.abs(Math.sin(target.spinZ * t)));
              const rest = 0.45 + tip * 0.85;
              const arc = Math.max(rest, target.velUp * t - 7.2 * t * t + rest * t * t);
              target.root.position.copy(offset);
              target.root.position.y += arc;
              target.root.rotation.set(target.spinX * t, heading - target.heading + target.spinY * t, target.spinZ * t);
            }
            applyChar(target, t * 0.25, 0.55 * (1 - t));
            if (t >= 1) {
              if (target.rig) {
                target.wreckQuat = target.root.quaternion.clone();
                target.wreckBakeHeading = heading;
              } else bakeWreckPose(target, heading);
              target.deathPhase = 'burn';
              target.root.position.copy(offset);
              target.root.position.y += target.wreckRestY;
              applyWreckPose(target, heading);
            }
          } else if (target.deathPhase === 'burn') {
            // a couple of seconds of real fire on the wreck, then it smoulders out
            const burn = Math.min(1, (age - tumbleMs) / 2800);
            target.root.position.copy(offset);
            target.root.position.y += target.wreckRestY;
            applyWreckPose(target, heading);
            applyChar(target, 0.35 + burn * 0.65, 0);
            const strength = burn < 0.7 ? 1 : (1 - burn) / 0.3;
            // flames rooted on the wreck (a shader, they flicker in place)
            let fire = fires.get(target);
            if (!fire) {
              fire = new WreckFire(target.car.length);
              fires.set(target, fire);
              scene.add(fire.group);
            }
            fire.group.position.copy(target.root.position);
            fire.group.position.y -= target.wreckRestY * 0.6;
            fire.group.rotation.y = target.root.rotation.y;
            fire.strength = strength;
            // black smoke and a spark now and then, as particles
            if (now - (fireAt.get(target) ?? 0) > 35) {
              fireAt.set(target, now);
              const o = eastNorth(here, target.position);
              fx.altitude = height();
              fx.burning(here, { e: o.east, n: o.north, u: targetLift(target) + target.wreckRestY + 0.3 }, strength, now);
            }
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
          continue;
        }
        target.root.position.copy(offset);
        // a held car leans with the truck under it (pitch > 0: nose up)
        target.root.rotation.order = 'YXZ';
        target.root.rotation.set(held ? -(held.pitch ?? 0) : 0, heading - (held ? held.heading : target.heading), 0);
        if (target.rig && !held) {
          const standsAt = target.altitude ?? carAlt;
          target.rig.launching = now < (target.rocketPoseUntil ?? 0);
          target.rig.update(dt, target.position, target.heading, standsAt, target.speed ?? 0,
            footing, { position: here, altitude: carAlt + (mech ? 4 : 1) }, { boost: target.boost ?? 0, up: 0, night });
          stepEnemySalvo(target, now, here, heading, carAlt);
          if (target.rig.stomp) {
            const o = eastNorth(here, target.rig.stomp.position);
            fx.altitude = carAlt;
            fx.stomp(here, { e: o.east, n: o.north, u: target.rig.stomp.altitude - carAlt }, 1.2, now, map.surfaceAt(target.rig.stomp.position));
          }
        }
        tintTarget(target, now < target.flashUntil);
      }
      for (const pickup of pickups.values()) {
        // stand on the ground under the pickup, not at the car's height
        if (pickup.ground == null) pickup.ground = map.groundAt(pickup.position);
        const lift = (pickup.ground ?? height()) - height();
        if (pickup.coin && pickup.drop && now < pickup.drop.at + DROP_MS) {
          // thrown out of a wreck: rolls out a couple of metres, three bounces getting lower
          const t = Math.max(0, (now - pickup.drop.at) / DROP_MS);
          const roll = 1 - (1 - t) ** 3;
          const { from } = pickup.drop;
          const at: Position = [from[0] + (pickup.position[0] - from[0]) * roll, from[1] + (pickup.position[1] - from[1]) * roll];
          const hop = 1.5 * Math.abs(Math.sin(Math.PI * 3 * t)) * (1 - t) ** 1.6
            // thrown from up on a train car: falls from there first
            + Math.max(0, (pickup.drop.up ?? 0) - 0.78) * Math.max(0, 1 - t * 3) ** 2;
          pickup.mesh.position.copy(scenePoint(here, at, heading, lift + 0.78 + hop));
          pickup.mesh.rotation.y = now * 0.012 + pickup.phase;
        } else if (pickup.coin) {
          // 1 m coin hovering just above the road, turning about its upright axis
          pickup.mesh.position.copy(scenePoint(here, pickup.position, heading, lift + 0.78 + Math.sin(now * 0.0018 + pickup.phase) * 0.08));
          pickup.mesh.rotation.y = now * 0.0032 + pickup.phase;
        } else {
          pickup.mesh.position.copy(scenePoint(here, pickup.position, heading, lift + 0.42 + Math.sin(now * 0.002 + pickup.phase) * 0.07));
          pickup.mesh.rotation.y = now * 0.0007;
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
        pop.mesh.position.copy(scenePoint(here, pop.position, heading, lift + up));
        pop.mesh.rotation.y = pop.phase + t * 22;
        const fade = Math.min(1, Math.max(0, (POP_MS / 1000 - t) / 0.22));
        pop.mesh.scale.setScalar(Math.max(0.001, fade));
      }
      // the coins' transforms into the shared instances
      let coinCount = 0;
      const writeCoin = (holder: THREE.Object3D) => {
        if (coinCount >= COIN_CAPACITY) return;
        holder.updateMatrix();
        for (const part of coinParts) part.setMatrixAt(coinCount, holder.matrix);
        coinCount++;
      };
      for (const pickup of pickups.values()) if (pickup.instanced) writeCoin(pickup.mesh);
      for (const pop of popping) if (pop.instanced) writeCoin(pop.mesh);
      for (const part of coinParts) {
        part.count = coinCount;
        part.instanceMatrix.needsUpdate = true;
      }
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
        entry.visual.group.position.copy(scenePoint(here, entry.position, heading, groundLift(entry.position) + bob));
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
      if (!mech) tireTracks.update(here, heading, 1, currentCar.length, height(), p => map.groundAt(p), Math.max(0.55, carWidth / 2 - 0.2));
      for (const puff of puffs) {
        if (!puff.active) continue;
        const age = now - puff.born;
        if (age >= puff.life) {
          puff.active = false;
          puff.mesh.visible = false;
          continue;
        }
        puff.place = offsetPosition(puff.place, puff.east * dt, puff.north * dt);
        puff.up += dt * puff.rise;
        puff.east *= 1 - 0.4 * dt;
        puff.north *= 1 - 0.4 * dt;
        const offset = eastNorth(vehicle.position, puff.place);
        const fade = 1 - age / puff.life;
        puff.mesh.position.set(offset.north * Math.sin(heading) - offset.east * Math.cos(heading), puff.up, offset.north * Math.cos(heading) + offset.east * Math.sin(heading));
        puff.mesh.scale.setScalar(puff.size * (1 + (1 - fade) * 2.2));
        const material = (puff.mesh.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial;
        material.opacity = 0.82 * fade;
      }
      const perMeter = mercatorPerMeter(vehicle.position[1]);
      const place = { x: mercatorX01(vehicle.position[0]), y: mercatorY01(vehicle.position[1]), z: height() * perMeter };
      const meters = perMeter;
      {
        // ours: on the ground under us, fading as we fly
        const ground = (map.groundAt(vehicle.position) ?? height()) - height();
        layShadow(playerShadow, 0, ground, 0, 0, -ground);
      }
      root.rotation.order = 'XYZ';
      // Engine vibration belongs to the drawn chassis, not its wheel supports or
      // camera altitude. Mostly heave, with only a very small angular tremor.
      root.position.y = staging * (0.025 + 0.018 * Math.sin(now * 0.071) + 0.007 * Math.sin(now * 0.113));
      root.rotation.x = -pitch() + Math.cos(now * 0.073) * staging * 0.003;
      root.rotation.z = roll() + Math.sin(now * 0.055) * staging * 0.004;
      // the mech stands on its own feet: no tilt of the body with the ground
      if (mech) { root.position.y = 0; root.rotation.set(0, 0, 0); }
      const matrix = new THREE.Matrix4().makeTranslation(place.x, place.y, place.z).scale(new THREE.Vector3(meters, -meters, meters)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2)).multiply(new THREE.Matrix4().makeRotationY(-vehicle.heading + Math.PI));
      placement.copy(matrix);
      // camera position in this layer's local frame, for camera-facing particles
      const clipToLocal = new THREE.Matrix4().fromArray(Array.from(args.defaultProjectionData.mainMatrix)).multiply(matrix).invert();
      const eye = new THREE.Vector4(0, 0, -1, 1).applyMatrix4(clipToLocal);
      {
        // every lamp's glow faces the camera itself (the point the projection sends to
        // infinity, w = 0), not the middle of the near plane: round from any side
        const lens = new THREE.Vector4(0, 0, 1, 0).applyMatrix4(clipToLocal);
        const at = Math.abs(lens.w) > 1e-9
          ? new THREE.Vector3(lens.x / lens.w, lens.y / lens.w, lens.z / lens.w)
          : new THREE.Vector3(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w);
        faceHalos(scene, at);
      }
      fx.altitude = height();
      fx.update(now, dt, here, heading, new THREE.Vector3(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w));
      fireEye.value.set(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w);
      WreckFire.tick(now);
      if (fused || !renderer) return;
      camera.projectionMatrix.fromArray(Array.from(args.defaultProjectionData.mainMatrix)).multiply(matrix);
      renderer.resetState();
      renderer.render(scene, camera);
      renderer.resetState();
    },
    onRemove() {
      disposed = true;
      disposeObject(scene);
      tracerGeometry.dispose();
      tracerMaterial.dispose();
      rockets.dispose();
      enemyRockets.dispose();
      fx.dispose();
      renderer?.dispose();
    },
  };
}
