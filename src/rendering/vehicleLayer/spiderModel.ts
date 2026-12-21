import { BEAST_PANEL, BEAST_TRIM } from '../../game/mech/MechSpec.ts';
import { registerBeastPaint } from './garagePaint.ts';
import { SPIDER_EYE, SPIDER_GUN, SPIDER_STANCE, spiderShapes, type SpiderPaint, type SpiderShape } from './spiderParts.ts';
import * as THREE from 'three';
import { eastNorth, metersBetween } from '../../game/meters.ts';
import { offsetPosition, type Position } from '../../game/VehicleController.ts';
import { solveTwoBone } from '../../game/mech/legIK.ts';
import { LIZARD_GRIP_TIME, LIZARD_SWIM, SPIDER_BODY_DROP, type LizardWallGrip } from '../../game/Spider.ts';
import type { FocusLamps } from '@/world3d/map/ThreeMap';
import type { Enu } from '../effects/WorldParticles.ts';
import { boxesAim, rigToEnu } from '../mech/bodyAim.ts';
import { eyeLampPose, setEyeBeams } from '../effects/eyeHeadlights.ts';
import { headlampBeam } from '../mech/mechModel.ts';
import { eyeGlow } from '../mech/eyeSockets.ts';
import { modelFloor } from './modelFloor.ts';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';

type Contact = { position: Position; altitude: number; normal: THREE.Vector3; unsupported?: boolean; onVehicle?: boolean };
type Footing = (position: Position, altitude: number, heading: number, pitch: number) => Contact | null;
type Foot = { planted: Contact; from: Contact; target: Contact; t: number; duration: number; searchingFor?: number };
const UP = new THREE.Vector3(0, 1, 0);
const GUN_LENGTH = SPIDER_GUN.length;
const FRONT_GRIP_LANDS = 0.36;
const HIND_GRIP_LANDS = 0.93;

export type SpiderLeg = {
  group: number; side: number; thigh: number; shin: number;
  /** Height of this leg's ankle joint above the sole, in model units. */
  ankle?: number;
  hip: THREE.Vector3; home: THREE.Vector3; frame?: THREE.Group;
};

export type SpiderMotion = { crouch: number; airborne: boolean; jumpSpread?: number; wallGrip?: LizardWallGrip;
  /** Lifted by a tractor beam, 0 at touchdown and 1 while struggling. */
  struggle?: number;
  /** the dragon on the wing (not a jump or a fall), rolled `bank` into its turn */
  flying?: boolean;
  /** the dragon hanging in the air (taking off, coming down to land): its wings beat quick and deep */
  hover?: boolean;
  /** the dragon on its run-up: its legs go round a stride by themselves (see SpiderModel.runPhases) */
  run?: { phase: number; stride: number; gallop: number }; bank?: number;
  /** the lizard afloat: its legs thrash round a run (`run`), its body and tail wave like a snake's */
  swim?: boolean };

export type SpiderModel = {
  root: THREE.Group; hull: THREE.Group; armor: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial; guns: THREE.Group[];
  legData: SpiderLeg[]; pose: (index: number, foot: THREE.Vector3, normal: THREE.Vector3) => void;
  /** Actual soles in the root frame when the model overrides the gait (e.g. in flight). */
  feet?: THREE.Group[];
  bodyDrop?: number; legScale?: number; gunLength?: number; rocketMuzzles?: THREE.Group[]; swingLimit?: number;
  eyeLamps?: readonly [THREE.Object3D, THREE.Object3D];
  setHeadlights?: (night: number, groundClearance?: number) => void;
  articulate?: (motion: { dt: number; time: number; travel: number; turn: number; pitch: number; aim: THREE.Vector3 | null; gripping: boolean; swim?: boolean }) => void;
  /** How fast the body pitch catches the pose (1/s). A long tail on a wall has to level as it meets the ground. */
  pitchFollow?: number;
  /** A tail of segments, root first; each carries `tailReach` and `tailUnder` (its plate's length and underside) in userData. */
  tail?: THREE.Group[];
  /** Whatever the model's scale, a step takes this long (s); otherwise steps slow down as the model grows. */
  stepSeconds?: number;
  /** How far from its middle (model units, around y 2) any part of it reaches: hits beyond it are not looked for. */
  hitRadius?: number;
  /** Where its middle stands, in model units over the ground. */
  hitCenter?: number;
  /** Dead: how far the body sinks (model units, down), whether the feet stay where they stood
   * (it settles onto bent legs rather than sprawling), and what else goes limp with it (0…1). */
  slumpDrop?: number;
  slumpFootY?: number;
  /** A four-legged animal's walk: the legs (by index) one after another in this order, each
   * setting off as the one before comes down, instead of the spider's alternating tripods. */
  gaitOrder?: number[];
  /** How much the body shifts and rolls over the feet it stands on (1: a spider's). */
  sway?: number;
  /** On a run (SpiderMotion.run): when in the stride each leg sets down (0…1), walking and galloping. */
  runPhases?: { walk: number[]; gallop: number[] };
  slumpKeepsFeet?: boolean;
  /** Dead, the body comes down over this share of the slump (the rest is the limbs settling round it). */
  slumpBodyShare?: number;
  /** Dead (without slumpKeepsFeet), how far out from the hip each foot comes to rest, a share of the leg's length. */
  slumpReach?: number;
  /** Dead, the feet slide back under the body instead of out to the sides: how far out they go per unit back. */
  slumpBack?: number;
  slump?: (amount: number, body: number, ground: number) => void;
};

export function spiderPartMatrix(part: THREE.Object3D, root: THREE.Object3D, matrix = new THREE.Matrix4()) {
  matrix.identity();
  for (let object: THREE.Object3D | null = part; object && object !== root; object = object.parent) {
    object.updateMatrix();
    matrix.premultiply(object.matrix);
  }
  return matrix;
}

const hullMatrix = new THREE.Matrix4(), hullInverse = new THREE.Matrix4();
const hullRay = new THREE.Ray(), hullPartRay = new THREE.Ray();
const hullPoint = new THREE.Vector3(), hullNearest = new THREE.Vector3(), hullScale = new THREE.Vector3();
const hullBox = new THREE.Box3();

function hullLocal(result: THREE.Vector3, v: Enu, heading: number) {
  const c = Math.cos(heading), s = Math.sin(heading);
  return result.set(v.n * s - v.e * c, v.u, v.e * s + v.n * c);
}

export function spiderHip(leg: SpiderLeg, hull: THREE.Group, root: THREE.Group) {
  return leg.hip.clone().applyMatrix4(spiderPartMatrix(leg.frame ?? hull, root));
}

const armorMaterial = (color: string) => metalSheen(cityHaze(new THREE.MeshStandardMaterial({
  color, metalness: 0.48, roughness: 0.42, flatShading: true,
})), 0.5);
const blackMaterial = () => cityHaze(new THREE.MeshStandardMaterial({
  color: '#141617', metalness: 0.4, roughness: 0.55, flatShading: true,
}));

/** Compile both flat-shaded finishes during loading without building a rig.
 * Three compiles every material in the list. This mesh is never drawn. */
export function spiderShaderSample() {
  return new THREE.Mesh(new THREE.PlaneGeometry(), [armorMaterial('#ffffff'), blackMaterial()]);
}

export function buildSpider(color: string, _accent?: string) {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  hull.position.y = -SPIDER_BODY_DROP;
  root.add(hull);
  root.userData.width = 14;
  const armor = armorMaterial(color);
  const dark = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color: '#252a2c', metalness: 0.68, roughness: 0.46, flatShading: true })), 0.55);
  /** The underside of the abdomen and the head: light grey, as on the lizard and the dinosaur. */
  const belly = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color: BEAST_PANEL, metalness: 0.35, roughness: 0.5, flatShading: true })), 0.45);
  const hardware = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color: '#6a6c6e', metalness: 0.75, roughness: 0.36, flatShading: true })), 0.65);
  const black = blackMaterial();
  const eyes = new THREE.MeshBasicMaterial({ color: eyeGlow() });
  const eyeLamps: ReturnType<typeof headlampBeam>[] = [];
  const marking = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color: BEAST_TRIM, metalness: 0.3, roughness: 0.5, flatShading: true })), 0.35);
  const paints: Record<SpiderPaint, THREE.Material> = { armor, dark, belly, trim: marking, steel: hardware, black, eyes };
  registerBeastPaint(root, armor.color, belly.color, marking.color);
  const mesh = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const item = new THREE.Mesh(geometry, material);
    item.castShadow = item.receiveShadow = true;
    parent.add(item);
    return item;
  };
  /** A part's pieces: the first (its armour) a mesh under `parent`, the rest under it (they move and stretch with it). */
  const part = (parent: THREE.Object3D, shape: SpiderShape) => {
    const [[paint, geometry], ...rest] = shape;
    const first = mesh(parent, geometry, paints[paint]);
    for (const [other, piece] of rest) mesh(first, piece, paints[other]);
    return first;
  };
  const lay = (parent: THREE.Object3D, shape: SpiderShape) => { for (const [paint, geometry] of shape) mesh(parent, geometry, paints[paint]); };
  const shapes = spiderShapes();
  // the body: the abdomen first (its armour is the hull's first mesh), then the thorax and the head
  lay(hull, shapes.abdomen);
  lay(hull, shapes.thorax);
  lay(hull, shapes.head);
  for (const side of [-1, 1]) {
    const beam = headlampBeam(6);
    beam.name = 'spider-eye-headlight';
    beam.position.set(side * SPIDER_EYE.x, SPIDER_EYE.y, SPIDER_EYE.z);
    beam.rotation.x = 0.27;
    // as wide as the light it casts on the ground (the shader's cone: ~24° across, ~20° up and down)
    beam.scale.set(4.66, 3.8, 1.7);
    hull.add(beam);
    eyeLamps.push(beam);
  }
  const guns = [-1, 1].map(side => {
    const gun = new THREE.Group();
    gun.position.set(side * SPIDER_GUN.x, SPIDER_GUN.y, SPIDER_GUN.z);
    hull.add(gun);
    lay(gun, shapes.gun);
    return gun;
  });
  const legData = SPIDER_STANCE.flatMap((spec, row) => [-1, 1].map((side, index) => ({
    group: (row + index) % 2, side, thigh: spec.thigh, shin: spec.shin,
    hip: new THREE.Vector3(side * spec.hip[0], spec.hip[1], spec.hip[2]),
    home: new THREE.Vector3(side * spec.foot[0], spec.foot[1], spec.foot[2]),
    upper: part(root, shapes.thigh), lower: part(root, shapes.shin), spike: part(root, shapes.spike), hinge: part(root, shapes.knee),
  })));
  // each bone's y from its start to its end, its +z the way the knee bends out (its yellow face), x the hinges' axis
  const boneX = new THREE.Vector3(), boneY = new THREE.Vector3(), boneZ = new THREE.Vector3(), basis = new THREE.Matrix4();
  const bendOut = new THREE.Vector3(), middle = new THREE.Vector3();
  const segment = (item: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) => {
    boneY.subVectors(to, from);
    const length = boneY.length();
    boneY.divideScalar(length || 1);
    boneZ.copy(bendOut).addScaledVector(boneY, -bendOut.dot(boneY));
    if (boneZ.lengthSq() < 1e-8) boneZ.set(0, 0, 1).addScaledVector(boneY, -boneY.z);
    if (boneZ.lengthSq() < 1e-8) boneZ.set(1, 0, 0).addScaledVector(boneY, -boneY.x);
    boneZ.normalize();
    boneX.crossVectors(boneY, boneZ);
    item.quaternion.setFromRotationMatrix(basis.makeBasis(boneX, boneY, boneZ));
    item.position.copy(from).lerp(to, 0.5);
    item.scale.y = length;
  };
  const pose = (index: number, foot: THREE.Vector3, normal: THREE.Vector3) => {
    const leg = legData[index];
    const contact = foot.clone().addScaledVector(normal, 0.56);
    const hip = leg.hip.clone().applyEuler(hull.rotation).add(hull.position);
    const bend = new THREE.Vector3(leg.side * 0.33, 1, 0).applyEuler(hull.rotation);
    const { knee, ankle } = solveTwoBone(hip, contact, leg.thigh, leg.shin, bend);
    const k = new THREE.Vector3(knee.x, knee.y, knee.z), a = new THREE.Vector3(ankle.x, ankle.y, ankle.z);
    const toe = a.distanceToSquared(contact) < 0.003 ? foot : a.clone().addScaledVector(normal, -0.56);
    bendOut.subVectors(k, middle.copy(hip).add(a).multiplyScalar(0.5));
    if (bendOut.lengthSq() < 1e-6) bendOut.copy(bend);
    segment(leg.upper, hip, k);
    segment(leg.lower, k, a);
    segment(leg.spike, a, toe);
    leg.hinge.position.copy(k);
    leg.hinge.quaternion.copy(leg.lower.quaternion);
  };
  legData.forEach((leg, index) => pose(index, leg.home, UP));
  return { root, hull, armor, guns, legData, pose, slumpDrop: 2.64, slumpBodyShare: 0.78, slumpReach: 0.98, eyeLamps: [eyeLamps[0], eyeLamps[1]] as const,
    setHeadlights(night: number) {
      eyeGlow(THREE.MathUtils.smoothstep(night, 0.03, 0.45), eyes.color);
      setEyeBeams(eyeLamps, night, 0.1);
    },
  };
}

/** How long the feet take to go from where they stand into a run's stride (s). */
const RUN_BLEND_S = 0.3;

export class SpiderRig {
  private feet: Foot[] = [];
  private origin: Position | null = null;
  private originUp = 0;
  private tripod = 0;
  /** in a gaitOrder walk: which of the order steps next */
  private gaitNext = 0;
  /** on a run: how far round its own stride each leg was last frame */
  private runAt: number[] = [];
  /** on a run: where the feet were as it set off (they blend from there into the stride over RUN_BLEND_S) */
  private runFrom: THREE.Vector3[] | null = null;
  private runBlend = 0;
  private retry = 0;
  private pitch = 0;
  private crouch = 0;
  private lean = 0;
  private shift = 0;
  private time = 0;
  /** Seconds the gait has been running. */
  get seconds() { return this.time; }
  private heading: number | null = null;
  private lastPose: Contact[] = [];
  /** On a run (SpiderMotion.run): where the last foot came down, for its splash (models with `articulate`). */
  runFootfall: Contact | null = null;
  private grip: { edge: Position; from: Contact[]; to: Contact[]; time: number } | null = null;
  private wasAirborne = false;
  private airTime = 0;
  private touchdownTime = Infinity;
  private touchdownStrength = 0;
  private downwardSpeed = 0;
  private readonly renderedFeet: { point: THREE.Vector3; normal: THREE.Vector3 }[];
  private collapseStart?: { position: THREE.Vector3; rotation: THREE.Quaternion; guns: THREE.Quaternion[] };
  /** Extra drop (model units) so the belly, not the feet, is what rests on the ground. */
  private bellySink = 0;
  private bellyReady = false;
  private readonly collisionMeshes: THREE.Mesh[] = [];

  constructor(readonly model: SpiderModel) {
    this.renderedFeet = model.legData.map(leg => ({
      point: leg.frame ? leg.home.clone().applyMatrix4(spiderPartMatrix(leg.frame, model.hull)) : leg.home.clone(),
      normal: UP.clone(),
    }));
    model.root.traverse(part => {
      if (!(part instanceof THREE.Mesh) || part.userData.beacon) return;
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
      this.collisionMeshes.push(part);
    });
  }

  copyPose(source: SpiderRig) {
    const parts: THREE.Object3D[] = [];
    source.model.root.traverse(part => { parts.push(part); });
    let i = 0;
    this.model.root.traverse(part => {
      const from = parts[i++];
      part.position.copy(from.position);
      part.quaternion.copy(from.quaternion);
      part.scale.copy(from.scale);
    });
    for (const [index, foot] of this.renderedFeet.entries()) {
      foot.point.copy(source.renderedFeet[index].point);
      foot.normal.copy(source.renderedFeet[index].normal);
    }
  }

  collapseBelly(amount: number, lean?: { pitch: number; roll: number }, heightAboveGround = 0) {
    const { hull, root, legData, articulate } = this.model;
    if (!this.collapseStart && this.model.feet) {
      // Flight and rearing override the gait after the foot targets were recorded.
      this.model.feet.forEach((sole, i) => {
        this.renderedFeet[i].point.copy(sole.position);
        this.renderedFeet[i].normal.copy(UP).applyQuaternion(sole.quaternion);
      });
    }
    const start = this.collapseStart ??= { position: hull.position.clone(), rotation: hull.quaternion.clone(),
      guns: this.model.guns.map(gun => gun.quaternion.clone()) };
    // At low altitude a downstroke can already reach the ground on the very first frame.
    if (amount <= 0 && !this.model.slump) return;
    const drop = this.model.slumpDrop ?? (articulate ? (this.model.bodyDrop ?? 1.12) + 0.5 : 2.96);
    // the body first (the legs giving way under it as it comes down), then the rest settles
    const share = this.model.slumpBodyShare ?? 1;
    const body = share < 1 ? THREE.MathUtils.smoothstep(amount, 0, share) : amount;
    hull.position.copy(start.position).lerp(new THREE.Vector3(0, -drop, 0), body);
    hull.position.y -= this.bellySink * body;
    // The impact-side legs fold first. The chest settles while the extremities are still moving.
    this.model.guns.forEach((gun, i) => gun.quaternion.copy(start.guns[i]).slerp(new THREE.Quaternion(), body));
    const tilt = share < 1 ? 1 - body : 1;
    const tipped = new THREE.Quaternion().setFromEuler(new THREE.Euler((lean?.pitch ?? 0) * tilt, 0, (lean?.roll ?? 0) * tilt, 'YXZ'));
    hull.quaternion.copy(start.rotation).slerp(tipped, body);
    const settleLegs = () => {
      legData.forEach((leg, index) => {
        const { point, normal } = this.renderedFeet[index];
        if (this.model.slumpKeepsFeet) {
          this.model.pose(index, point.clone(), normal.clone().lerp(UP, body).normalize());
          return;
        }
        const hip = spiderHip(leg, hull, root);
        const home = leg.frame ? leg.home.clone().applyMatrix4(spiderPartMatrix(leg.frame, hull)) : leg.home;
        const back = this.model.slumpBack;
        const along = back != null ? new THREE.Vector3(leg.side * back, 0, -1).normalize()
          : new THREE.Vector3(home.x - hip.x, 0, home.z - hip.z).normalize();
        const foot = hip.addScaledVector(along, (leg.thigh + leg.shin) * (this.model.slumpReach ?? 0.96));
        foot.y = back != null ? 0.12 : this.model.slumpFootY ?? 0;
        const delay = (leg.side * (lean?.roll ?? 0) > 0 ? 0.12 : 0) + (index % 3) * 0.04;
        const fold = back != null ? body : THREE.MathUtils.smoothstep(amount, delay, 0.8 + delay);
        this.model.pose(index, point.clone().lerp(foot, fold), normal.clone().lerp(UP, fold).normalize());
      });
    };
    const ground = -heightAboveGround / root.scale.y;
    this.model.slump?.(amount, body, ground);
    settleLegs();
    // once it is down, sink or lift the torso until it actually meets the ground
    if (amount > 0.98 && !this.bellyReady) {
      const gap = this.bodyClearance() - 0.05;
      this.bellyReady = true;
      if (Number.isFinite(gap) && gap > 0.03) {
        this.bellySink += gap;
        hull.position.y -= gap;
        this.model.slump?.(amount, body, ground);
        settleLegs();
      }
    }
  }

  /** How far the belly still sits above the root's ground (model units). */
  bodyClearance() {
    return modelFloor(this.model.hull, false, this.model.root);
  }

  wreckFloor() { return modelFloor(this.model.root, true); }

  hitRay = (origin: Enu, direction: Enu, heading: number, min: number, max: number, padding = 0) => {
    if (max < min) return null;
    const root = this.model.root, size = root.scale.x, start = min / size, end = max / size;
    hullLocal(hullRay.origin, origin, heading).divideScalar(size);
    hullLocal(hullRay.direction, direction, heading);
    hullRay.origin.addScaledVector(hullRay.direction, start);
    hullPoint.set(0, this.model.hitCenter ?? 2, 0).sub(hullRay.origin);
    const approach = Math.min(end - start, Math.max(0, hullPoint.dot(hullRay.direction)));
    if (hullPoint.addScaledVector(hullRay.direction, -approach).lengthSq() > ((this.model.hitRadius ?? 17) + padding / size) ** 2) return null;
    let first = Infinity;
    for (const mesh of this.collisionMeshes) {
      if (!mesh.geometry.boundingBox) continue;
      spiderPartMatrix(mesh, root, hullMatrix);
      hullPartRay.copy(hullRay).applyMatrix4(hullInverse.copy(hullMatrix).invert());
      const box = hullBox.copy(mesh.geometry.boundingBox);
      if (padding > 0) {
        hullScale.setFromMatrixScale(hullMatrix);
        hullScale.set(padding / (size * hullScale.x), padding / (size * hullScale.y), padding / (size * hullScale.z));
        box.min.sub(hullScale);
        box.max.add(hullScale);
      }
      if (box.containsPoint(hullPartRay.origin)) return min;
      if (hullPartRay.intersectBox(box, hullPoint)) {
        first = Math.min(first, hullPoint.applyMatrix4(hullMatrix).distanceTo(hullRay.origin) + start);
      }
    }
    return first <= end ? first * size : null;
  };

  /** Every solid part with its box, as it stands or lies now (see groundHull). */
  *hullParts(): Generator<[THREE.Object3D, THREE.Box3]> {
    for (const mesh of this.collisionMeshes) if (mesh.geometry.boundingBox) yield [mesh, mesh.geometry.boundingBox];
  }

  hitDistance(point: Enu, heading: number) {
    const root = this.model.root, size = root.scale.x;
    hullLocal(hullPoint, point, heading).divideScalar(size);
    let nearest = Infinity;
    for (const mesh of this.collisionMeshes) {
      const box = mesh.geometry.boundingBox;
      if (!box) continue;
      spiderPartMatrix(mesh, root, hullMatrix);
      hullNearest.copy(hullPoint).applyMatrix4(hullInverse.copy(hullMatrix).invert());
      box.clampPoint(hullNearest, hullNearest).applyMatrix4(hullMatrix);
      nearest = Math.min(nearest, hullNearest.distanceTo(hullPoint));
    }
    return nearest * size;
  }

  /** Where a lock aims (ENU from its spot on the ground): on the posed body, nearest its middle. */
  aimPoint(heading: number): Enu | null {
    const root = this.model.root;
    const at = boxesAim(add => {
      for (const mesh of this.collisionMeshes) {
        if (mesh.geometry.boundingBox) add(mesh.geometry.boundingBox, spiderPartMatrix(mesh, root, hullMatrix));
      }
    }, hullPoint);
    return at && rigToEnu(at.multiplyScalar(root.scale.x), heading);
  }

  muzzle(index: number, heading: number) {
    return this.partEnu(this.model.guns[index], heading, this.model.gunLength ?? GUN_LENGTH);
  }

  headlights(heading: number): FocusLamps | null {
    const eyes = this.model.eyeLamps;
    if (!eyes) return null;
    return eyeLampPose(this.partEnu(eyes[0], heading), this.partEnu(eyes[1], heading), this.partEnu(eyes[0], heading, 0, true));
  }

  partEnu(joint: THREE.Object3D, heading: number, forward = 0, direction = false) {
    const matrix = spiderPartMatrix(joint, this.model.root);
    const point = direction ? new THREE.Vector3(0, 0, 1).transformDirection(matrix)
      : new THREE.Vector3(0, 0, forward).applyMatrix4(matrix).multiplyScalar(this.model.root.scale.x);
    return {
      e: -Math.cos(heading) * point.x + Math.sin(heading) * point.z,
      n: Math.sin(heading) * point.x + Math.cos(heading) * point.z,
      u: point.y,
    };
  }

  update(dt: number, here: Position, heading: number, altitude: number, pitch: number, ground: Footing,
    aim: { position: Position; altitude: number } | null, motion: SpiderMotion = { crouch: 0, airborne: false }) {
    let footfall: 'ground' | 'wall' | undefined;
    const landed = this.wasAirborne && !motion.airborne;
    this.wasAirborne = motion.airborne;
    this.time += dt;
    const scale = this.model.root.scale.x;
    // off a run the feet come down where they are (below), not all at once back home
    const leftRun = this.runFrom != null && !motion.run;
    const reset = this.origin
      ? metersBetween(this.origin, here) > Math.max(30, 4 * scale) || Math.abs(this.originUp - altitude) > Math.max(18, 3 * scale)
      : !leftRun;
    const pitchFollow = this.model.pitchFollow ?? 12;
    // The lizard's distance from the wall already follows its pitch.
    // A second delay here drives the snout through the concrete.
    const climbing = this.model.articulate && !motion.airborne && (motion.wallGrip || Math.abs(pitch) > 0.1);
    this.pitch = reset || climbing ? pitch : this.pitch + (pitch - this.pitch) * (1 - Math.exp(-dt * pitchFollow));
    this.crouch += (motion.crouch - this.crouch) * (1 - Math.exp(-dt * (motion.airborne ? 45 : 25)));
    // The feet support the landing. Only the sprung body rebounds, so it
    // neither starts another jump nor slides the contacts along the floor.
    const walker = !('dragon' in this.model) && !motion.swim && !motion.wallGrip && Math.abs(pitch) < 0.6;
    const lizard = !!this.model.articulate;
    const vertical = dt > 0 ? (altitude - this.originUp) / dt : 0;
    if (!walker || motion.airborne || motion.crouch > 0 || (reset && !landed)) {
      this.touchdownTime = Infinity;
    } else if (landed) {
      this.touchdownStrength = THREE.MathUtils.smoothstep(this.downwardSpeed, 2, lizard ? 32 : 26);
      this.touchdownTime = 0;
    }
    this.touchdownTime += dt;
    const t = this.touchdownTime;
    const spring = t < 0.6 ? this.touchdownStrength * Math.sin(t * 21) * Math.exp(-t * 9) : 0;
    this.airTime = motion.airborne && walker ? this.airTime + dt : 0;
    this.downwardSpeed = this.airTime > 0 ? Math.max(0, -vertical) : 0;
    const smooth = THREE.MathUtils.smoothstep;
    // Open the spider's legs in time for the actual surface, including
    // landings on roofs. Stagger the pairs so the front feet reach out first.
    let clearance = 0;
    if (this.airTime > 0 && !lizard) {
      // spiderFooting looks only 4.2 m either side of the probe on a roof
      // (5 m on terrain). Centre that window on the 0–8 m reach below us.
      const support = ground(here, altitude - 4, heading, 0);
      clearance = support ? altitude - support.altitude : Infinity;
    }
    const spread = motion.jumpSpread ?? 0;
    const kick = lizard && this.airTime > 0
      ? smooth(this.airTime, 0, 0.12) * (1 - smooth(this.airTime, 0.48, 0.92)) * smooth(spread, 0, 0.5) : 0;
    // The front pair extends first. The chest leads the hips up, levels
    // at the apex, then pitches down until the toes reach for the ground.
    const extension = this.airTime > 0 ? (1 - smooth(this.airTime, 0.04, 0.18)) * smooth(vertical, 0, 18) : 0;
    const flightPitch = this.airTime > 0 ? THREE.MathUtils.clamp(vertical / 32, -1, 1)
      * (lizard ? 0.17 * spread : 0.14 * smooth(clearance, 0, 3)) + 0.075 * extension : 0;
    const { hull, guns, legData, root } = this.model;
    const size = root.scale.x;
    const legScale = this.model.legScale ?? 1;
    const ankleHeight = (leg: SpiderLeg) => leg.ankle ?? 0.56 * legScale;
    const stanceRotation = new THREE.Euler(-this.pitch, 0, 0);
    const stroke = motion.swim && motion.run ? motion.run.phase * Math.PI * 2 : 0;
    const buoyancy = motion.swim ? 0.20 + 0.055 * Math.sin(stroke * 2) : 0;
    hull.rotation.set(-this.pitch - flightPitch + spring * 0.055 - (motion.swim ? 0.085 : 0),
      0, this.lean + (motion.swim ? 0.06 * Math.sin(stroke) : 0));
    const drop = (this.model.bodyDrop ?? SPIDER_BODY_DROP) + this.crouch * 1.06 + spring * (lizard ? 0.57 : 1.65) - buoyancy;
    hull.position.set(this.shift, -drop * Math.cos(this.pitch), drop * Math.sin(this.pitch));
    const s = Math.sin(heading), c = Math.cos(heading);
    const toLocal = (position: Position, up: number) => {
      const { east, north } = eastNorth(here, position);
      return new THREE.Vector3(north * s - east * c, up - altitude, east * s + north * c).divideScalar(size);
    };
    const toWorld = (point: THREE.Vector3) => offsetPosition(here, (-c * point.x + s * point.z) * size, (s * point.x + c * point.z) * size);
    const localNormal = (normal: THREE.Vector3) => new THREE.Vector3(normal.z * s - normal.x * c, normal.y, normal.z * c + normal.x * s);
    const travel = this.origin && !reset ? toLocal(this.origin, this.originUp).z * size / -Math.max(dt, 0.01) : 0;
    if (this.model.articulate) {
      const yaw = heading - (this.heading ?? heading);
      this.model.articulate({ dt, time: this.time, travel, turn: reset ? 0 : Math.atan2(Math.sin(yaw), Math.cos(yaw)) / Math.max(dt, 0.01),
        pitch: this.pitch + flightPitch, aim: aim ? toLocal(aim.position, aim.altitude) : null, gripping: motion.wallGrip !== undefined, swim: motion.swim });
      // the tail swings to its animation; where its tip would go under the ground or a roof, lift it to lie on top
      const tail = this.model.tail;
      if (tail && !motion.airborne && !motion.wallGrip && Math.abs(this.pitch) < 0.5) {
        const clearance = 0.06 / size;
        for (const segment of tail) {
          const reach = segment.userData.tailReach as number | undefined, under = segment.userData.tailUnder as number | undefined;
          if (reach == null || under == null) continue;
          const matrix = spiderPartMatrix(segment, root);
          const pivot = new THREE.Vector3().setFromMatrixPosition(matrix);
          const tip = new THREE.Vector3(0, -under, -reach).applyMatrix4(matrix);
          const contact = ground(toWorld(tip), altitude + tip.y * size, heading, this.pitch);
          if (!contact) continue;
          const floor = (contact.altitude - altitude) / size + clearance;
          if (tip.y >= floor) continue;
          const arm = Math.max(0.2, Math.hypot(tip.x - pivot.x, tip.y - pivot.y, tip.z - pivot.z));
          segment.rotation.x += Math.min(0.7, Math.asin(Math.min(1, (floor - tip.y) / arm)));
          segment.updateMatrix();
        }
      }
    }
    this.heading = heading;
    const hips = legData.map(leg => spiderHip(leg, hull, root));
    const homeAt = (leg: SpiderLeg) => leg.frame ? leg.home.clone().applyMatrix4(spiderPartMatrix(leg.frame, hull)) : leg.home.clone();
    const pose = (i: number, point: THREE.Vector3, normal: THREE.Vector3) => {
      this.model.pose(i, point, normal);
      this.renderedFeet[i].point.copy(point);
      this.renderedFeet[i].normal.copy(normal);
      if (this.model.articulate) this.lastPose[i] = { position: toWorld(point), altitude: altitude + point.y * size,
        normal: new THREE.Vector3(normal.z * s - normal.x * c, normal.y, normal.z * c + normal.x * s) };
    };
    const fallbackNormal = new THREE.Vector3(-s * Math.sin(this.pitch), Math.cos(this.pitch), -c * Math.sin(this.pitch));
    const find = (i: number, lead: THREE.Vector3) => {
      const leg = legData[i];
      const base = homeAt(leg);
      const home = base.clone().add(lead);
      home.x = leg.side * Math.max(2 * legScale, leg.side * home.x);
      const probe = (local: THREE.Vector3) => {
        const point = local.clone().applyEuler(stanceRotation);
        const contact = ground(toWorld(point), altitude + point.y * size, heading, this.pitch);
        if (!contact) return null;
        const ankle = toLocal(contact.position, contact.altitude).addScaledVector(localNormal(contact.normal), ankleHeight(leg));
        return ankle.distanceTo(hips[i]) <= leg.thigh + leg.shin - 0.36 * legScale ? contact : null;
      };
      const direct = probe(home);
      if (motion.jumpSpread !== undefined && Math.abs(this.pitch) < 0.15) {
        let vehicleTop = direct?.onVehicle ? direct : null;
        for (const z of [home.z, base.z, base.z - Math.sign(base.z)]) {
          for (const inset of [0.4, 0.24]) {
            const contact = probe(new THREE.Vector3(home.x * inset, home.y, z));
            if (contact?.onVehicle && (!vehicleTop || contact.altitude > vehicleTop.altitude + 0.1)) vehicleTop = contact;
          }
        }
        if (vehicleTop) return vehicleTop;
      }
      if (direct) return direct;
      // If the usual step extends past a roof, keep its direction and find the lip.
      // Try longitudinal offsets first so the toes spread along a narrow roof.
      const inner = new THREE.Vector3(leg.side * 0.24, 0, leg.frame ? base.z : leg.hip.z);
      let best: Contact | null = null;
      let nearest = Infinity;
      for (const turn of [0, 1.7, -1.7, 3.1, -3.1]) {
        const end = home.clone();
        end.z += turn;
        const start = inner.clone();
        start.z += turn * 0.7;
        // The unshifted end already failed the direct probe above.
        const edge = turn === 0 ? null : probe(end);
        let contact = edge ?? probe(start);
        if (!contact) continue;
        if (!edge) {
          let good = 0, bad = 1;
          for (let step = 0; step < 5; step++) {
            const k = (good + bad) / 2;
            const sampled = probe(start.clone().lerp(end, k));
            if (sampled) { good = k; contact = sampled; } else bad = k;
          }
        }
        const error = toLocal(contact.position, contact.altitude).distanceTo(home.clone().applyEuler(stanceRotation));
        if (error < nearest) { nearest = error; best = contact; }
      }
      return best;
    };
    const zero = new THREE.Vector3();
    const homes = legData.map(leg => homeAt(leg).applyEuler(stanceRotation));
    const wallGrip = motion.wallGrip;
    if (wallGrip) {
      if (!this.grip || this.grip.edge[0] !== wallGrip.edge[0] || this.grip.edge[1] !== wallGrip.edge[1]) {
        const east = Math.sin(wallGrip.heading), north = Math.cos(wallGrip.heading);
        const normal = new THREE.Vector3(-east, 0, -north);
        const to = legData.map(leg => {
          const front = leg.home.z > 0;
          const height = THREE.MathUtils.clamp(front ? wallGrip.entryAltitude + 3 : wallGrip.hangAltitude - 3.1,
            wallGrip.base + 0.16, wallGrip.top - 0.10);
          for (const width of [1, 0.65, 0.35, 0]) {
            const across = leg.home.x * size * 0.72 * width;
            const at = offsetPosition(wallGrip.edge, -north * across, east * across);
            const contact = ground(at, height, wallGrip.heading, Math.PI / 2);
            if (contact && contact.normal.dot(normal) > 0.5) return contact;
          }
          return { position: wallGrip.edge, altitude: height, normal };
        });
        const from = homes.map((home, i) => this.lastPose[i] ?? { position: toWorld(home), altitude: altitude + home.y * size, normal: UP });
        this.grip = { edge: wallGrip.edge, to, from, time: 0 };
        this.feet = to.map(contact => ({ planted: contact, target: contact, from: contact, t: 1, duration: 0.2 }));
        this.retry = 0;
      }
      const { from, to, time: previousTime } = this.grip;
      const time = wallGrip.elapsed / LIZARD_GRIP_TIME;
      if ([FRONT_GRIP_LANDS, HIND_GRIP_LANDS].some(when => previousTime < when && time >= when)) footfall = 'wall';
      this.grip.time = time;
      for (const [i, leg] of legData.entries()) {
        const front = leg.home.z > 0;
        const mix = THREE.MathUtils.smoothstep(time, front ? 0 : 0.47, front ? FRONT_GRIP_LANDS : HIND_GRIP_LANDS);
        const targetNormal = localNormal(to[i].normal);
        const point = toLocal(from[i].position, from[i].altitude).lerp(toLocal(to[i].position, to[i].altitude), mix);
        point.addScaledVector(targetNormal, 0.48 * Math.sin(Math.PI * mix));
        pose(i, point, localNormal(from[i].normal).lerp(targetNormal, mix).normalize());
      }
    } else {
      this.grip = null;
    }
    if (leftRun) {
      this.runFrom = null;
      if (!wallGrip && !motion.airborne) {
        // each foot from where the stride left it down onto the ground under it
        this.feet = legData.map((_, i) => {
          const point = this.renderedFeet[i].point.clone();
          const air: Contact = { position: toWorld(point), altitude: altitude + point.y * size, normal: fallbackNormal };
          const under = ground(air.position, air.altitude + legScale * size, heading, this.pitch) ?? find(i, zero);
          if (!under) return { planted: air, from: air, target: air, t: 1, duration: 0.2 };
          const high = air.altitude - under.altitude > 0.15 * legScale * size;
          return { planted: high ? air : under, from: air, target: under, t: high ? 0 : 1, duration: 0.22 };
        });
      }
    }
    if (!wallGrip && !motion.airborne && reset) {
      this.feet = legData.map((_, i) => {
        const contact = find(i, zero) ?? { position: toWorld(homes[i]), altitude: altitude + homes[i].y * size, normal: fallbackNormal, unsupported: true };
        return { planted: contact, from: contact, target: contact, t: 1, duration: 0.2 };
      });
    }
    const lead = this.origin && !reset
      ? toLocal(this.origin, this.originUp).applyAxisAngle(new THREE.Vector3(1, 0, 0), this.pitch)
        .multiplyScalar((this.model.gaitOrder ? -0.42 : -0.18) * size / Math.max(dt, 0.01))
      : new THREE.Vector3();
    lead.y = 0;
    lead.x = THREE.MathUtils.clamp(lead.x, -1.3 * legScale, 1.3 * legScale);
    lead.z = THREE.MathUtils.clamp(lead.z, (this.model.articulate ? -3.4 : -1.8) * legScale, (this.model.articulate ? 5 : 2.1) * legScale);
    this.origin = [...here];
    this.originUp = altitude;
    this.retry -= dt;
    if (!wallGrip && !motion.airborne) {
      for (const foot of this.feet) {
        if (!foot.target.onVehicle) continue;
        const contact = ground(foot.target.position, foot.target.altitude, heading, this.pitch);
        foot.target = contact ?? { ...foot.target, onVehicle: false, unsupported: true };
        if (foot.t >= 1) foot.planted = foot.target;
      }
    }
    const inFlight = this.feet.filter(foot => foot.t < 1).length;
    const swingLimit = this.model.swingLimit ?? 3;
    const order = this.model.gaitOrder;
    // At rest all three probes would search the same patch of ground.
    const reachFor = (i: number) => {
      if (lead.lengthSq() < 1e-6) return find(i, zero);
      return find(i, lead) ?? (order && find(i, lead.clone().multiplyScalar(0.5))) ?? find(i, zero);
    };
    if (order && !wallGrip && !motion.airborne && this.retry <= 0) {
      // the walk of a cat: one foot at a time round the order; faster, the next sets off sooner
      // (the swings overlap) and each is quicker. Standing, a foot moves only when well out of place.
      // (speeds here in its own body units a second, so the gait suits its size)
      const speed = Math.abs(travel);
      const pace = THREE.MathUtils.smoothstep(speed / size, 0.6, 9);
      const overlap = 0.8 - 0.45 * pace;
      const ready = this.feet.every(foot => foot.t >= overlap);
      // how far a foot is out of place along the ground under the body: a home is only where to look
      // for the ground, its height no matter (a body standing low has its homes under the ground)
      const bodyUp = new THREE.Vector3(0, 1, 0).applyEuler(stanceRotation);
      const i = order[this.gaitNext % order.length];
      const foot = this.feet[i], leg = legData[i];
      if (ready && foot && foot.t >= 1) {
        const at = toLocal(foot.planted.position, foot.planted.altitude);
        const reach = at.clone().addScaledVector(localNormal(foot.planted.normal), ankleHeight(leg)).distanceTo(hips[i]);
        const urgent = foot.planted.unsupported || reach >= leg.thigh + leg.shin - 1.05 * legScale;
        const off = at.clone().sub(homes[i]);
        const lag = off.addScaledVector(bodyUp, -off.dot(bodyUp)).length();
        if (urgent || lag > (speed > 2 ? 0.35 : 1.48) * legScale) {
          const target = reachFor(i);
          if (target && (foot.planted.unsupported || Math.hypot(metersBetween(foot.planted.position, target.position), foot.planted.altitude - target.altitude) >= 0.2 * size)) {
            foot.from = foot.planted;
            foot.target = target;
            foot.t = 0;
            foot.duration = (this.model.stepSeconds ?? 0.6) * (1 - 0.5 * pace) * (urgent ? 0.8 : 1);
          }
        }
        // whether it stepped or had no need to, the turn passes on round the order
        this.gaitNext = (this.gaitNext + 1) % order.length;
      }
      this.retry = 0.03;
    } else if (!wallGrip && !motion.airborne && this.retry <= 0 && inFlight < swingLimit) {
      const available = this.feet.map((foot, i) => {
        const leg = legData[i];
        const at = toLocal(foot.planted.position, foot.planted.altitude);
        const reach = at.clone().addScaledVector(localNormal(foot.planted.normal), ankleHeight(leg)).distanceTo(hips[i]);
        const urgent = foot.planted.unsupported || reach >= leg.thigh + leg.shin - 1.05 * legScale;
        return { foot, i, urgent, lag: at.distanceTo(homes[i]), group: leg.group };
      }).filter(candidate => candidate.foot.t >= 1 && (candidate.urgent || candidate.lag > 1.48 * legScale))
        .sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.lag - a.lag);
      const group = available.some(entry => entry.group === this.tripod) ? this.tripod : 1 - this.tripod;
      let moved = 0;
      for (const { foot, i, urgent, group: footGroup } of available) {
        if (inFlight + moved >= swingLimit) break;
        if (!urgent && (inFlight || footGroup !== group)) continue;
        const target = reachFor(i);
        if (!target || !foot.planted.unsupported && Math.hypot(metersBetween(foot.planted.position, target.position), foot.planted.altitude - target.altitude) < 0.34 * size) continue;
        foot.from = foot.planted;
        foot.target = target;
        foot.t = 0;
        const sprint = this.model.articulate ? 1 - 0.26 * THREE.MathUtils.smoothstep(Math.abs(travel), 40, 55) : 1;
        const stepSeconds = this.model.stepSeconds;
        foot.duration = stepSeconds ? stepSeconds * (urgent ? 0.75 : 1)
          : (this.model.articulate ? urgent ? 0.105 : 0.14 : urgent ? 0.135 : 0.19) * size * legScale * sprint;
        moved++;
      }
      if (moved) this.tripod = 1 - group;
      this.retry = this.model.stepSeconds ? this.model.stepSeconds * 0.06 : 0.04 * size;
    }
    if (motion.run) {
      // the run: each leg round the stride by itself. Down, a foot sweeps back as far as the body
      // goes forward (it keeps its place on the ground); up, it swings forward, higher the faster.
      // A gallop has the feet down for less of the stride and its legs in pairs.
      this.origin = null;
      const { phase, stride, gallop } = motion.run;
      // setting off: from where the feet stood into the stride, not a jump
      if (!this.runFrom) { this.runFrom = this.renderedFeet.map(foot => foot.point.clone()); this.runBlend = 0; }
      this.runBlend = Math.min(1, this.runBlend + dt / RUN_BLEND_S);
      const blend = this.runBlend * this.runBlend * (3 - 2 * this.runBlend);
      const phases = this.model.runPhases;
      const duty = THREE.MathUtils.lerp(0.62, 0.4, gallop);
      const sweep = stride * duty;
      const lift = THREE.MathUtils.lerp(0.9, 1.8, gallop) * legScale;
      const normal = UP.clone().applyEuler(stanceRotation);
      legData.forEach((leg, i) => {
        // In water each foot breaks the surface separately. Offset hind
        // strokes by a quarter turn so the two splashes never coincide.
        const offset = motion.swim ? (i % 2) * 0.5 + (leg.home.z < 0 ? 0.25 : 0)
          : phases ? THREE.MathUtils.lerp(phases.walk[i], phases.gallop[i], gallop) : (i % 2) * 0.5;
        const u = ((phase - offset) % 1 + 1) % 1;
        const foot = homeAt(leg);
        if (motion.swim) {
          const angle = 2 * Math.PI * u;
          const pull = Math.sin(angle);
          foot.z += stride * 0.48 * Math.cos(angle);
          foot.x += leg.side * (0.25 + 0.44 * pull);
          foot.y = LIZARD_SWIM / size - pull * (pull > 0 ? 0.95 : 0.80);
        } else if (u < duty) foot.z += sweep / 2 - sweep * (u / duty);
        else {
          const s = (u - duty) / (1 - duty);
          foot.z += -sweep / 2 + sweep * s * s * (3 - 2 * s);
          foot.y += lift * Math.sin(Math.PI * s);
        }
        const fell = this.runAt[i] !== undefined && u < this.runAt[i];
        if (fell) footfall = 'ground';
        this.runAt[i] = u;
        foot.applyEuler(stanceRotation);
        pose(i, blend < 1 ? this.runFrom![i].clone().lerp(foot, blend) : foot, normal);
        if (fell) this.runFootfall = this.lastPose[i] ?? null;
      });
    } else if (motion.airborne) {
      this.runAt = [];
      this.origin = null;
      const up = new THREE.Vector3(0, 1, 0).applyEuler(hull.rotation);
      legData.forEach((leg, i) => {
        const foot = homeAt(leg);
        if (motion.struggle != null) {
          // Opposite paws paddle past one another, reaching out, sweeping down and back.
          const beat = this.time * 10 + leg.group * Math.PI + Math.floor(i / 2) * 0.53;
          const reach = (leg.thigh + leg.shin) * motion.struggle * (leg.home.z > 0 ? 0.26 : 0.17);
          foot.x += leg.side * reach * 0.35 * Math.sin(beat + 0.8);
          foot.y += reach * (0.65 + 0.85 * Math.sin(beat));
          foot.z += reach * Math.cos(beat);
        } else if (walker && !lizard) {
          const row = Math.abs(leg.home.z) < 1 ? 0 : Math.sign(leg.home.z);
          const tuck = smooth(this.airTime, 0.055 - row * 0.03, 0.38 - row * 0.055) * smooth(clearance, 0.35, 6.5 + row * 1.5);
          foot.x *= 1 - 0.58 * tuck;
          foot.z *= 1 - 0.45 * tuck;
          foot.y += 0.66 * tuck - (row < 0 ? 0.3 : 0) * extension;
        } else if (motion.jumpSpread === undefined) {
          foot.x *= 0.77;
          foot.y += 1.2;
        } else {
          // The hind pair trails after the push, then fans out to land.
          const hind = leg.home.z < 0;
          foot.x += leg.side * (0.85 * spread - (hind ? 1.15 : 0.20) * kick);
          foot.y += 1.05 * spread - (hind ? 0.52 : 0) * kick;
          foot.z += Math.sign(leg.home.z) * 0.85 * spread - (hind ? 1.75 : 0.32) * kick;
        }
        foot.applyEuler(hull.rotation);
        if (walker && !lizard) foot.y = Math.max(foot.y, -Math.max(0, clearance) / size);
        pose(i, foot, up);
      });
    }
    let supportSide = 0, supports = 0;
    for (let i = 0; !wallGrip && !motion.airborne && i < this.feet.length; i++) {
      const foot = this.feet[i];
      const leg = legData[i];
      const normal = localNormal(foot.target.normal);
      const wasSwinging = foot.t < 1;
      foot.t = Math.min(1, foot.t + dt / foot.duration);
      if (foot.t >= 1) foot.planted = foot.target;
      const q = foot.t * foot.t * (3 - 2 * foot.t);
      const target = toLocal(foot.target.position, foot.target.altitude);
      const hip = hips[i];
      const reached = !foot.target.unsupported && target.clone().addScaledVector(normal, ankleHeight(leg)).distanceTo(hip) < leg.thigh + leg.shin;
      // Probe briefly, then hold a tucked pose. Keep looking for support independently
      // and start the recovery step from that same pose when a surface comes into reach.
      if (!reached) foot.searchingFor = (foot.searchingFor ?? 0) + dt;
      const amplitude = 1 - THREE.MathUtils.smoothstep(foot.searchingFor ?? 0, 0.08, 0.55);
      const folded = homeAt(leg);
      const searching = this.time * 10 + i * 1.3;
      folded.x *= 0.72 + Math.sin(searching) * 0.08 * amplitude;
      folded.y = 0.8 + 0.24 * Math.cos(searching) * amplitude;
      folded.z += Math.sin(searching * 0.8) * 0.62 * amplitude;
      folded.applyEuler(stanceRotation);
      if (!reached) {
        pose(i, folded, UP.clone().applyEuler(stanceRotation));
        continue;
      }
      const previous = toLocal(foot.from.position, foot.from.altitude);
      const wasReached = !foot.from.unsupported && previous.distanceTo(hip) < leg.thigh + leg.shin + 0.5;
      const point = (wasReached ? previous : folded).lerp(target, q);
      point.addScaledVector(normal, 0.93 * legScale * Math.sin(Math.PI * foot.t));
      pose(i, point, normal);
      if (foot.t >= 1) {
        foot.searchingFor = undefined;
        if (wasSwinging || landed) footfall = Math.abs(foot.target.normal.y) < 0.5 ? 'wall' : 'ground';
        supportSide += target.x;
        supports++;
      }
    }
    const balance = supports ? supportSide / supports : 0;
    const sway = this.model.sway ?? 1;
    const shift = THREE.MathUtils.clamp(balance * 0.16, -0.52, 0.52) * sway;
    const lean = THREE.MathUtils.clamp(-balance * 0.065, -0.23, 0.23) * sway;
    const ease = 1 - Math.exp(-dt * 6);
    this.shift += (shift - this.shift) * ease;
    this.lean += (lean - this.lean) * ease;
    for (const gun of guns) {
      const d = aim && toLocal(aim.position, aim.altitude).applyMatrix4(spiderPartMatrix(gun.parent ?? hull, root).invert()).sub(gun.position);
      const yaw = d ? THREE.MathUtils.clamp(Math.atan2(d.x, d.z), -1.35, 1.35) : 0;
      const elevation = d ? THREE.MathUtils.clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), -1.25, 1.25) : 0;
      const blend = 1 - Math.exp(-dt * 14);
      gun.rotation.order = 'YXZ';
      gun.rotation.y += (yaw - gun.rotation.y) * blend;
      gun.rotation.x += (-elevation - gun.rotation.x) * blend;
    }
    return footfall;
  }
}
