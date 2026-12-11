import { BEAST_PANEL, BEAST_TRIM } from '../../game/mech/MechSpec.ts';
import { drum, facet, wedge, wedgeTaper } from '../mech/facets.ts';
import * as THREE from 'three';
import { eastNorth, metersBetween } from '../../game/meters.ts';
import { offsetPosition, type Position } from '../../game/VehicleController.ts';
import { solveTwoBone } from '../../game/mech/legIK.ts';
import { LIZARD_GRIP_TIME, SPIDER_BODY_DROP, type LizardWallGrip } from '../../game/Spider.ts';
import type { FocusLamps } from '@/world3d/map/ThreeMap';
import type { Enu } from '../effects/WorldParticles.ts';
import { eyeLampPose, setEyeBeams } from '../effects/eyeHeadlights.ts';
import { headlampBeam } from '../mech/mechModel.ts';
import { modelFloor } from './modelFloor.ts';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';

type Contact = { position: Position; altitude: number; normal: THREE.Vector3; unsupported?: boolean; onVehicle?: boolean };
type Footing = (position: Position, altitude: number, heading: number, pitch: number) => Contact | null;
type Foot = { planted: Contact; from: Contact; target: Contact; t: number; duration: number };
const UP = new THREE.Vector3(0, 1, 0);
const GUN_LENGTH = 2.65;
const FRONT_GRIP_LANDS = 0.36;
const HIND_GRIP_LANDS = 0.93;
const stance = [
  { hip: [1.38, 3.35, 2.1], foot: [5.8, 0, 5.6], thigh: 3.8, shin: 4.25 },
  { hip: [1.74, 3.5, 0.1], foot: [7, 0, 0.45], thigh: 4.0, shin: 4.65 },
  { hip: [1.74, 3.68, -2.05], foot: [6.15, 0, -5.9], thigh: 3.95, shin: 4.5 },
] as const;

export type SpiderLeg = {
  group: number; side: number; thigh: number; shin: number;
  hip: THREE.Vector3; home: THREE.Vector3; frame?: THREE.Group;
};

export type SpiderMotion = { crouch: number; airborne: boolean; jumpSpread?: number; wallGrip?: LizardWallGrip;
  /** the dragon on the wing (not a jump or a fall), rolled `bank` into its turn */
  flying?: boolean;
  /** the dragon on its run-up: its legs go round a stride by themselves (see SpiderModel.runPhases) */
  run?: { phase: number; stride: number; gallop: number }; bank?: number };

export type SpiderModel = {
  root: THREE.Group; hull: THREE.Group; armor: THREE.MeshStandardMaterial | THREE.MeshPhongMaterial; guns: THREE.Group[];
  legData: SpiderLeg[]; pose: (index: number, foot: THREE.Vector3, normal: THREE.Vector3) => void;
  bodyDrop?: number; legScale?: number; gunLength?: number; rocketMuzzles?: THREE.Group[]; swingLimit?: number;
  eyeLamps?: readonly [THREE.Object3D, THREE.Object3D];
  setHeadlights?: (night: number, groundClearance?: number) => void;
  articulate?: (motion: { dt: number; time: number; travel: number; turn: number; pitch: number; aim: THREE.Vector3 | null; gripping: boolean }) => void;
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
  slump?: (amount: number) => void;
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

export function buildSpider(color: string, _accent?: string) {
  const root = new THREE.Group();
  const hull = new THREE.Group();
  hull.position.y = -SPIDER_BODY_DROP;
  root.add(hull);
  root.userData.width = 14;
  const armor = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color, metalness: 0.48, roughness: 0.42, flatShading: true })), 0.5);
  const dark = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color: '#252a2c', metalness: 0.68, roughness: 0.46, flatShading: true })), 0.55);
  /** The underside of the abdomen and the head: light grey, as on the lizard and the dinosaur. */
  const belly = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color: BEAST_PANEL, metalness: 0.35, roughness: 0.5, flatShading: true })), 0.45);
  const hardware = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color: '#545555', metalness: 0.75, roughness: 0.38 })), 0.65);
  const lamps = cityHaze(new THREE.MeshStandardMaterial({ color: '#ff6952', emissive: '#ff2814', emissiveIntensity: 2.2 }));
  const eyes = new THREE.MeshBasicMaterial({ color: '#ff4136' });
  const eyesOff = eyes.color.clone();
  const eyesOn = new THREE.Color().setRGB(2.8, 2.45, 1.95);
  const eyeLamps: ReturnType<typeof headlampBeam>[] = [];
  const marking = metalSheen(cityHaze(new THREE.MeshStandardMaterial({ color: BEAST_TRIM, metalness: 0.3, roughness: 0.5 })), 0.35);
  const mesh = (parent: THREE.Group, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const item = new THREE.Mesh(geometry, material);
    item.position.set(x, y, z);
    item.castShadow = item.receiveShadow = true;
    parent.add(item);
    return item;
  };
  const box = (parent: THREE.Group, material: THREE.Material, size: number[], x: number, y: number, z: number) =>
    mesh(parent, new THREE.BoxGeometry(size[0], size[1], size[2]), material, x, y, z);
  /** Faceted armour: flat faces and hard creases, as on the lizard and the dinosaur. */
  const F = (parent: THREE.Group, material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number,
    chamfer = 0.16, back = 1, front = 1) => mesh(parent, facet(w, h, d, chamfer, back, front), material, x, y, z);
  /** A yellow dash lying on a surface whose outward normal is `normal`, its length along `along`. */
  const dash = (point: THREE.Vector3, normal: THREE.Vector3, along: THREE.Vector3, length: number) => {
    const part = mesh(hull, facet(0.3, 0.1, length, 0.04), marking, 0, 0, 0);
    part.position.copy(point).addScaledVector(normal, -0.03);
    const forward = along.clone().addScaledVector(normal, -along.dot(normal)).normalize();
    const side = new THREE.Vector3().crossVectors(normal, forward);
    part.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, normal, forward));
    return part;
  };
  /** Rows of dashes that keep their share of the body's width, so they draw together where it narrows. */
  const rowsOfDashes = (rows: readonly number[], stations: readonly number[], halfWidth: (z: number) => number,
    surface: (x: number, z: number) => { point: THREE.Vector3; normal: THREE.Vector3 }, length: number) => {
    const widest = Math.max(...stations.map(halfWidth)) || 1;
    for (const share of rows) for (const z of stations) {
      const x = (z: number) => share * halfWidth(z) / widest;
      const { point, normal } = surface(x(z), z);
      const step = 0.05;
      dash(point, normal, new THREE.Vector3(x(z + step) - x(z - step), 0, step * 2), length);
    }
  };

  // ── abdomen: a faceted egg, dark grey on top and light grey underneath, a plate low on each flank
  // and three rows of yellow dashes down the back
  const ABDOMEN = { center: new THREE.Vector3(0, 5.0, -2.3), radius: new THREE.Vector3(2.6, 1.75, 3.0) };
  const BELT = Math.PI * 0.62;
  for (const [material, from, span] of [[armor, 0, BELT], [belly, BELT, Math.PI - BELT]] as const) {
    const shellGeometry = new THREE.SphereGeometry(1, 10, 8, 0, Math.PI * 2, from, span);
    const part = mesh(hull, shellGeometry, material, ABDOMEN.center.x, ABDOMEN.center.y, ABDOMEN.center.z);
    part.scale.copy(ABDOMEN.radius);
  }
  for (const side of [-1, 1]) {
    F(hull, dark, 0.26, 1.05, 3.4, side * 2.5, 4.85, -2.3, 0.1, 0.8, 0.9).rotation.z = -side * 0.12;
  }
  const { center, radius } = ABDOMEN;
  // the egg narrows toward both ends: the outer rows follow it in
  rowsOfDashes([-0.85, 0, 0.85], [center.z - 1.1, center.z, center.z + 1.1],
    z => radius.x * Math.sqrt(Math.max(0, 1 - ((z - center.z) / radius.z) ** 2)),
    (x, z) => {
      const rest = Math.max(0.05, 1 - (x / radius.x) ** 2 - ((z - center.z) / radius.z) ** 2);
      const point = new THREE.Vector3(x, center.y + radius.y * Math.sqrt(rest), z);
      const normal = new THREE.Vector3(x / radius.x ** 2, (point.y - center.y) / radius.y ** 2, (z - center.z) / radius.z ** 2).normalize();
      return { point, normal };
    }, 0.72);

  // ── waist and head: a dark collar, then a wedge level over the crown and sloping to the face,
  // light grey underneath, plated cheeks, three rows of dashes, red eyes and the mouth lamp
  mesh(hull, drum(1.05, 1.0), dark, 0, 4.45, 0.4);
  const HEAD = { back: 0.35, length: 4.3, width: 3.2, height: 1.55, floor: 3.6,
    frontWidth: 0.62, frontHeight: 0.62, holdWidth: 0.4, holdTop: 0.32 };
  const headAt = (z: number) => {
    const t = THREE.MathUtils.clamp((z - HEAD.back) / HEAD.length, 0, 1);
    return { half: HEAD.width / 2 * wedgeTaper(t, HEAD.holdWidth, HEAD.frontWidth),
      top: HEAD.floor + HEAD.height * wedgeTaper(t, HEAD.holdTop, HEAD.frontHeight) };
  };
  mesh(hull, wedge(HEAD.width, HEAD.height, HEAD.length, 0.42, HEAD.frontWidth, HEAD.frontHeight, HEAD.holdWidth, HEAD.holdTop),
    armor, 0, HEAD.floor + HEAD.height / 2, HEAD.back + HEAD.length / 2);
  F(hull, belly, 2.4, 0.26, 3.7, 0, HEAD.floor - 0.08, 2.4, 0.1, 1, 0.72);
  const front = HEAD.back + HEAD.length;
  F(hull, dark, 1.7, 0.72, 0.16, 0, HEAD.floor + 0.45, front - 0.02, 0.08);
  const crease = HEAD.back + HEAD.length * HEAD.holdTop;
  const slope = Math.atan(HEAD.height * (1 - HEAD.frontHeight) / (HEAD.length * (1 - HEAD.holdTop)));
  // the head narrows to the face: the outer rows close in toward it
  rowsOfDashes([-0.65, 0, 0.65], [1.45, 2.4, 3.35], z => headAt(z).half, (x, z) => {
    const sloped = z > crease;
    return { point: new THREE.Vector3(x, headAt(z).top, z), normal: new THREE.Vector3(0, Math.cos(sloped ? slope : 0), Math.sin(sloped ? slope : 0)) };
  }, 0.66);
  box(hull, lamps, [0.62, 0.11, 0.05], 0, HEAD.floor + 0.25, front + 0.03);
  for (const side of [-1, 1]) {
    F(hull, dark, 0.18, 0.72, 2.6, side * (headAt(2.0).half + 0.02), HEAD.floor + 0.62, 2.0, 0.07).rotation.y = -side * 0.08;
    const lamp = box(hull, eyes, [0.37, 0.12, 0.5], side * 0.45, HEAD.floor + 0.62, front + 0.02);
    lamp.rotation.y = side * 0.27;
    const beam = headlampBeam(6);
    beam.name = 'spider-eye-headlight';
    beam.position.set(side * 0.45, HEAD.floor + 0.62, front + 0.25);
    beam.rotation.x = 0.27;
    // as wide as the light it casts on the ground (the shader's cone: ~24° across, ~20° up and down)
    beam.scale.set(4.66, 3.8, 1.7);
    hull.add(beam);
    eyeLamps.push(beam);
  }
  const guns = [-1, 1].map(side => {
    const gun = new THREE.Group();
    gun.position.set(side * 0.78, 3.65, 3.95);
    hull.add(gun);
    const barrel = (r: number, length: number, z: number, material: THREE.Material) => {
      const segment = mesh(gun, new THREE.CylinderGeometry(r, r * 1.08, length, 9), material, 0, 0, z);
      segment.rotation.x = Math.PI / 2;
    };
    barrel(0.33, 0.92, 0.38, armor);
    barrel(0.21, 2.03, 1.52, hardware);
    barrel(0.28, 0.38, 2.43, dark);
    mesh(gun, new THREE.CircleGeometry(0.15, 9), dark, 0, 0, GUN_LENGTH - 0.024);
    return gun;
  });
  const joint = new THREE.DodecahedronGeometry(0.5, 0);
  const bone = (w: number, h: number, chamfer: number, start: number, end: number) =>
    facet(w, h, 1, chamfer, start, end).rotateX(-Math.PI / 2);
  // dark grey thighs thinning to the knee, dark grey shins thinning to the foot, dark claws
  const upper = bone(0.95, 0.85, 0.2, 1, 0.62);
  const lower = bone(0.92, 0.85, 0.2, 1, 0.5);
  const tip = bone(0.5, 0.5, 0.12, 1, 0.3);
  const legData = stance.flatMap((spec, row) => [-1, 1].map((side, index) => ({
    group: (row + index) % 2, side, thigh: spec.thigh, shin: spec.shin,
    hip: new THREE.Vector3(side * spec.hip[0], spec.hip[1], spec.hip[2]),
    home: new THREE.Vector3(side * spec.foot[0], spec.foot[1], spec.foot[2]),
    upper: mesh(root, upper, armor), lower: mesh(root, lower, armor), spike: mesh(root, tip, dark),
    hinge: mesh(root, joint, dark), socket: mesh(root, joint, dark),
  })));
  const segment = (part: THREE.Mesh, from: THREE.Vector3, to: THREE.Vector3) => {
    const axis = new THREE.Vector3().subVectors(to, from);
    part.position.copy(from).lerp(to, 0.5);
    part.scale.y = axis.length();
    part.quaternion.setFromUnitVectors(UP, axis.normalize());
  };
  const pose = (index: number, foot: THREE.Vector3, normal: THREE.Vector3) => {
    const leg = legData[index];
    const contact = foot.clone().addScaledVector(normal, 0.56);
    const hip = leg.hip.clone().applyEuler(hull.rotation).add(hull.position);
    const bend = new THREE.Vector3(leg.side * 0.33, 1, 0).applyEuler(hull.rotation);
    const { knee, ankle } = solveTwoBone(hip, contact, leg.thigh, leg.shin, bend);
    const k = new THREE.Vector3(knee.x, knee.y, knee.z), a = new THREE.Vector3(ankle.x, ankle.y, ankle.z);
    const toe = a.distanceToSquared(contact) < 0.003 ? foot : a.clone().addScaledVector(normal, -0.56);
    segment(leg.upper, hip, k);
    segment(leg.lower, k, a);
    segment(leg.spike, a, toe);
    leg.hinge.position.copy(k);
    leg.socket.position.copy(hip);
  };
  legData.forEach((leg, index) => pose(index, leg.home, UP));
  return { root, hull, armor, guns, legData, pose, eyeLamps: [eyeLamps[0], eyeLamps[1]] as const,
    setHeadlights(night: number) {
      eyes.color.copy(eyesOff).lerp(eyesOn, THREE.MathUtils.smoothstep(night, 0.03, 0.45));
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
  private heading: number | null = null;
  private lastPose: Contact[] = [];
  private grip: { edge: Position; from: Contact[]; to: Contact[]; time: number } | null = null;
  private wasAirborne = false;
  private readonly renderedFeet: { point: THREE.Vector3; normal: THREE.Vector3 }[];
  private collapseStart?: { position: THREE.Vector3; rotation: THREE.Quaternion };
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

  collapseBelly(amount: number) {
    const { hull, root, legData, articulate } = this.model;
    const start = this.collapseStart ??= { position: hull.position.clone(), rotation: hull.quaternion.clone() };
    if (amount <= 0) return;
    const drop = this.model.slumpDrop ?? (articulate ? (this.model.bodyDrop ?? 1.12) + 0.5 : 2.96);
    // the body first (the legs giving way under it as it comes down), then the rest settles
    const share = this.model.slumpBodyShare ?? 1;
    const body = share < 1 ? THREE.MathUtils.smoothstep(amount, 0, share) : amount;
    hull.position.copy(start.position).lerp(new THREE.Vector3(0, -drop, 0), body);
    hull.quaternion.copy(start.rotation).slerp(new THREE.Quaternion(), body);
    this.model.slump?.(amount);
    amount = body;
    legData.forEach((leg, index) => {
      const { point, normal } = this.renderedFeet[index];
      if (this.model.slumpKeepsFeet) {
        this.model.pose(index, point.clone(), normal.clone().lerp(UP, amount).normalize());
        return;
      }
      const hip = spiderHip(leg, hull, root);
      const home = leg.frame ? leg.home.clone().applyMatrix4(spiderPartMatrix(leg.frame, hull)) : leg.home;
      const back = this.model.slumpBack;
      const along = back != null ? new THREE.Vector3(leg.side * back, 0, -1).normalize()
        : new THREE.Vector3(home.x - hip.x, 0, home.z - hip.z).normalize();
      const foot = hip.addScaledVector(along, (leg.thigh + leg.shin) * (this.model.slumpReach ?? 0.96));
      foot.y = 0.12;
      this.model.pose(index, point.clone().lerp(foot, amount), normal.clone().lerp(UP, amount).normalize());
    });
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
    this.pitch = reset ? pitch : this.pitch + (pitch - this.pitch) * (1 - Math.exp(-dt * 12));
    this.crouch += (motion.crouch - this.crouch) * (1 - Math.exp(-dt * 25));
    const { hull, guns, legData, root } = this.model;
    const size = root.scale.x;
    const legScale = this.model.legScale ?? 1;
    const ankleHeight = 0.56 * legScale;
    const stanceRotation = new THREE.Euler(-this.pitch, 0, 0);
    hull.rotation.set(-this.pitch, 0, this.lean);
    const drop = (this.model.bodyDrop ?? SPIDER_BODY_DROP) + this.crouch * 0.95;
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
        pitch: this.pitch, aim: aim ? toLocal(aim.position, aim.altitude) : null, gripping: motion.wallGrip !== undefined });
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
        const ankle = toLocal(contact.position, contact.altitude).addScaledVector(localNormal(contact.normal), ankleHeight);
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
        const edge = probe(end);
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
        this.feet = legData.map((leg, i) => {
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
      this.feet = legData.map((leg, i) => {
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
    if (order && !wallGrip && !motion.airborne && this.retry <= 0) {
      // the walk of a cat: one foot at a time round the order; faster, the next sets off sooner
      // (the swings overlap) and each is quicker. Standing, a foot moves only when well out of place.
      // (speeds here in its own body units a second, so the gait suits its size)
      const speed = Math.abs(travel);
      const pace = THREE.MathUtils.smoothstep(speed / size, 0.6, 9);
      const overlap = 0.8 - 0.45 * pace;
      const ready = this.feet.every(foot => foot.t >= overlap);
      const reachFor = (i: number) => find(i, lead) ?? find(i, lead.clone().multiplyScalar(0.5)) ?? find(i, zero);
      // how far a foot is out of place along the ground under the body: a home is only where to look
      // for the ground, its height no matter (a body standing low has its homes under the ground)
      const bodyUp = new THREE.Vector3(0, 1, 0).applyEuler(stanceRotation);
      const i = order[this.gaitNext % order.length];
      const foot = this.feet[i], leg = legData[i];
      if (ready && foot && foot.t >= 1) {
        const at = toLocal(foot.planted.position, foot.planted.altitude);
        const reach = at.clone().addScaledVector(localNormal(foot.planted.normal), ankleHeight).distanceTo(hips[i]);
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
        const reach = at.clone().addScaledVector(localNormal(foot.planted.normal), ankleHeight).distanceTo(hips[i]);
        const urgent = foot.planted.unsupported || reach >= leg.thigh + leg.shin - 1.05 * legScale;
        return { foot, i, urgent, lag: at.distanceTo(homes[i]), group: leg.group };
      }).filter(candidate => candidate.foot.t >= 1 && (candidate.urgent || candidate.lag > 1.48 * legScale))
        .sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.lag - a.lag);
      const group = available.some(entry => entry.group === this.tripod) ? this.tripod : 1 - this.tripod;
      let moved = 0;
      for (const { foot, i, urgent, group: footGroup } of available) {
        if (inFlight + moved >= swingLimit) break;
        if (!urgent && (inFlight || footGroup !== group)) continue;
        const target = find(i, lead) ?? find(i, zero);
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
        const offset = phases ? THREE.MathUtils.lerp(phases.walk[i], phases.gallop[i], gallop) : (i % 2) * 0.5;
        const u = ((phase - offset) % 1 + 1) % 1;
        const foot = homeAt(leg);
        if (u < duty) foot.z += sweep / 2 - sweep * (u / duty);
        else {
          const s = (u - duty) / (1 - duty);
          foot.z += -sweep / 2 + sweep * s * s * (3 - 2 * s);
          foot.y += lift * Math.sin(Math.PI * s);
        }
        if (this.runAt[i] !== undefined && u < this.runAt[i]) footfall = 'ground';
        this.runAt[i] = u;
        foot.applyEuler(stanceRotation);
        pose(i, blend < 1 ? this.runFrom![i].clone().lerp(foot, blend) : foot, normal);
      });
    } else if (motion.airborne) {
      this.runAt = [];
      this.origin = null;
      const up = new THREE.Vector3(0, 1, 0).applyEuler(hull.rotation);
      legData.forEach((leg, i) => {
        const foot = homeAt(leg);
        if (motion.jumpSpread === undefined) {
          foot.x *= 0.77;
          foot.y += 1.2;
        } else {
          foot.x += leg.side * 0.85 * motion.jumpSpread;
          foot.y += 1.05 * motion.jumpSpread;
          foot.z += Math.sign(leg.home.z) * 0.85 * motion.jumpSpread;
        }
        pose(i, foot.applyEuler(hull.rotation), up);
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
      const folded = homeAt(leg);
      const searching = this.time * 10 + i * 1.3;
      folded.x *= 0.72 + Math.sin(searching) * 0.08;
      folded.y = 0.8 + 0.24 * Math.cos(searching);
      folded.z += Math.sin(searching * 0.8) * 0.62;
      folded.applyEuler(stanceRotation);
      const reached = !foot.target.unsupported && target.clone().addScaledVector(normal, ankleHeight).distanceTo(hip) < leg.thigh + leg.shin;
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
