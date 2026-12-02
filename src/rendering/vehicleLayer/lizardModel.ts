import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { drum, facet, wedge, wedgeTaper } from '../mech/facets.ts';
import { LIZARD_BODY_EXTENSION, LIZARD_BODY_LENGTH, LIZARD_SCALE, LIZARD_TAIL_LENGTH } from '../../game/Spider.ts';
import { BEAST_BODY_PAINT, BEAST_PANEL, BEAST_TRIM } from '../../game/mech/MechSpec.ts';
import { solveTwoBone } from '../../game/mech/legIK.ts';
import { headlampBeam } from '../mech/mechModel.ts';
import { cityHaze } from '../cityHaze.ts';
import { spiderHip, spiderPartMatrix, type SpiderLeg, type SpiderModel } from './spiderModel.ts';
import { setEyeBeams } from '../effects/eyeHeadlights.ts';

/** Bones, feet and reach: a fifth shorter than the first cut, which read as too leggy. */
const LEG_SCALE = 0.67;
const BODY_EXTENSION = LIZARD_BODY_EXTENSION / 2;
/** Low to the ground, belly almost on it. */
const BODY_DROP = 1.55;
/** The torso (chest and rear) and the tail, shortened from the first design. */
const BODY = LIZARD_BODY_LENGTH;
const TAIL = LIZARD_TAIL_LENGTH;

function lizardMaterials() {
  const phong = (color: string, extra: THREE.MeshPhongMaterialParameters = {}) =>
    cityHaze(new THREE.MeshPhongMaterial({ color, shininess: 34, specular: new THREE.Color('#5a5650'), ...extra }));
  return {
    // dark grey hull, light grey and yellow panels, charcoal belly, black joints
    armor: phong(BEAST_BODY_PAINT),
    panel: phong(BEAST_PANEL),
    dark: phong('#34373b', { shininess: 46 }),
    joint: phong('#1d1f23', { shininess: 70, specular: new THREE.Color('#7d838a') }),
    stripe: phong(BEAST_TRIM, { emissive: new THREE.Color('#2a1f00'), shininess: 50 }),
    tube: phong('#101113'),
    nose: phong('#e2261b', { emissive: new THREE.Color('#4a0802'), shininess: 90, specular: new THREE.Color('#ffd2c8') }),
    // the slits along the flanks and under the eyes glow (bloom takes values above 1)
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.7, 0.42, 0.1) }),
    eye: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 0.16, 0.06) }),
    pupil: new THREE.MeshBasicMaterial({ color: '#120d04' }),
  };
}

/** The lizard keeps its own livery whatever the faction paint: the team shows on its markers. */
export function buildLizard(_paint?: string, _accent?: string) {
  const mats = lizardMaterials();
  const root = new THREE.Group();
  root.name = 'car-model';
  root.scale.setScalar(LIZARD_SCALE);
  root.userData.width = 11.6 * LIZARD_SCALE;
  const joint = (parent: THREE.Group, name: string, z: number, y = 0) => {
    const group = new THREE.Group();
    group.name = name;
    group.rotation.order = 'YXZ';
    group.position.set(0, y, z);
    parent.add(group);
    return group;
  };
  const place = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x, y, z);
    part.castShadow = part.receiveShadow = true;
    parent.add(part);
    return part;
  };
  const block = (parent: THREE.Object3D, material: THREE.Material, w: number, h: number, d: number,
    x: number, y: number, z: number, chamfer = 0.2, back = 1, front = 1) =>
    place(parent, facet(w, h, d, chamfer, back, front), material, x, y, z);
  /** A yellow plate or glowing slit laid flat on a flank, facing out along x. */
  const decal = (parent: THREE.Object3D, material: THREE.Material, side: number, x: number, y: number, z: number, h: number, d: number) =>
    block(parent, material, 0.07, h, d, side * x, y, z, 0.03);
  /** Vent slats on a dark hatch. */
  const vents = (parent: THREE.Object3D, y: number, z: number, width: number, count: number, step: number) => {
    for (let i = 0; i < count; i++) block(parent, mats.joint, width, 0.07, 0.09, 0, y, z + (i - (count - 1) / 2) * step, 0.02);
  };

  // ── body: chest and rear, joined by a dark ring
  const hull = joint(root, 'lizard-chest', 0, -BODY_DROP);
  const rear = joint(hull, 'lizard-spine', -1.35 * BODY, 2.55);
  const neck = joint(hull, 'lizard-neck', (2.68 + BODY_EXTENSION) * BODY, 2.45);
  const head = joint(neck, 'lizard-head', 0.95);
  const chestZ = (0.92 + BODY_EXTENSION / 2) * BODY, chestLength = (4.1 + BODY_EXTENSION) * BODY;
  block(hull, mats.armor, 3.1, 1.5, chestLength, 0, 2.72, chestZ, 0.38, 1, 0.94);
  block(hull, mats.panel, 2.65, 0.7, chestLength - 0.5, 0, 1.86, chestZ, 0.2);
  block(hull, mats.stripe, 0.75, 0.12, chestLength - 0.9, 0, 3.49, chestZ, 0.05);
  for (const side of [-1, 1]) {
    decal(hull, mats.panel, side, 1.54, 2.8, chestZ - 0.95, 0.58, 1.2);
    decal(hull, mats.panel, side, 1.52, 2.8, chestZ + 0.95, 0.58, 1.2);
    decal(hull, mats.glow, side, 1.53, 2.4, chestZ + 0.1, 0.09, 1.3);
  }

  place(rear, drum(1.22, 1.05), mats.joint, 0, 0, -0.1);
  const rearZ = (-2.06 - BODY_EXTENSION / 2) * BODY, rearLength = (3.55 + BODY_EXTENSION) * BODY;
  block(rear, mats.armor, 3.1, 1.52, rearLength, 0, 0.08, rearZ, 0.38, 0.82, 1);
  block(rear, mats.panel, 2.6, 0.55, rearLength - 0.6, 0, -0.75, rearZ, 0.18);
  block(rear, mats.stripe, 0.72, 0.1, rearLength - 0.9, 0, 0.84, rearZ, 0.05);
  for (const side of [-1, 1]) {
    decal(rear, mats.panel, side, 1.53, 0.16, rearZ + 0.2, 0.75, 1.4);
    decal(rear, mats.glow, side, 1.47, -0.2, rearZ - 1.05, 0.08, 0.95);
    decal(rear, mats.glow, side, 1.47, 0.06, rearZ - 1.05, 0.08, 0.95);
  }

  // ── neck and head: a level crown, a slope from the eyes to the nose, wide upright cheeks,
  // a broad yellow stripe on the crown, slit eyes under the head's own edge and yellow cheek plates; a short dark neck
  place(neck, drum(0.82, 1.15), mats.joint, 0, 0.05, 0.32);
  // no bulkier than the pelvis: 3.1 long from z -0.5 to 2.6, 2.7 wide over the cheeks, 1.5 tall and
  // level over the brain case to z 0.86, then a short slope to a nose half as tall; underside level at -0.62
  const HEAD = { back: -0.5, length: 3.1, width: 2.7, height: 1.5, floor: -0.62,
    frontWidth: 0.4, frontHeight: 0.4, holdWidth: 0.549, holdTop: 0.439 };
  const headAt = (z: number) => {
    const t = THREE.MathUtils.clamp((z - HEAD.back) / HEAD.length, 0, 1);
    return { half: HEAD.width / 2 * wedgeTaper(t, HEAD.holdWidth, HEAD.frontWidth),
      top: HEAD.floor + HEAD.height * wedgeTaper(t, HEAD.holdTop, HEAD.frontHeight) };
  };
  place(head, wedge(HEAD.width, HEAD.height, HEAD.length, 0.36, HEAD.frontWidth, HEAD.frontHeight, HEAD.holdWidth, HEAD.holdTop),
    mats.armor, 0, HEAD.floor + HEAD.height / 2, HEAD.back + HEAD.length / 2);
  // the stripe runs along the level crown, then down the forehead halfway to the nose,
  // narrowing toward the front as the face does
  const crease = HEAD.back + HEAD.length * HEAD.holdTop;
  const noseSlope = Math.atan(HEAD.height * (1 - HEAD.frontHeight) / (HEAD.length * (1 - HEAD.holdTop)));
  const foreheadEnd = (crease + HEAD.back + HEAD.length) / 2;
  block(head, mats.stripe, 0.95, 0.08, crease + 0.17, 0, headAt(0).top + 0.035, (crease - 0.17) / 2, 0.03);
  const forehead = block(head, mats.stripe, 0.95, 0.08, (foreheadEnd - crease) / Math.cos(noseSlope), 0,
    headAt((crease + foreheadEnd) / 2).top + 0.035, (crease + foreheadEnd) / 2, 0.03, 1, 0.76);
  forehead.rotation.x = noseSlope;
  for (const side of [-1, 1]) {
    block(head, mats.stripe, 0.07, 0.42, 0.85, side * (headAt(0.35).half + 0.01), -0.08, 0.35, 0.04);
  }
  // the light grey lower jaw continues the head: hinged back at the throat, flush under the head's level
  // underside, as wide as the face all along and closing in with it, its chin rising to the front
  // as wide as the head's flat underside (inside its bevels), so the bevels read as the mouth line
  const JAW = { back: -0.35, front: 2.45, height: 0.4, width: 1.72, chin: 0.5, holdChin: 0.3 };
  const jaw = joint(head, 'lizard-jaw', JAW.back + 0.15, HEAD.floor - 0.01);
  const jawLength = JAW.front - JAW.back;
  const jawWidth = JAW.width;
  const jawHold = THREE.MathUtils.clamp((HEAD.back + HEAD.length * HEAD.holdWidth - JAW.back) / jawLength, 0, 1);
  const jawFront = headAt(JAW.front).half * 2 / HEAD.width;
  // a wedge turned over: its level face on top against the head, its slope underneath
  place(jaw, wedge(jawWidth, JAW.height, jawLength, 0.16, jawFront, JAW.chin, jawHold, JAW.holdChin).rotateZ(Math.PI),
    mats.panel, 0, 0.01 - JAW.height / 2, (JAW.back + JAW.front) / 2 - jaw.position.z);
  const muzzle = joint(head, 'lizard-fire-muzzle', 2.42, -0.53);
  block(head, mats.tube, 0.5, 0.18, 0.22, 0, -0.47, 2.56, 0.05);
  const fireExit = joint(muzzle, 'lizard-fire-exit', 0.34);
  const eyeLight = new THREE.Color().setRGB(2.8, 2.45, 1.95);
  const eyeBase = mats.eye.color.clone();
  const makeEye = (side: number) => {
    const socket = new THREE.Group();
    socket.position.set(side * headAt(1.05).half, 0.3, 1.05);
    socket.rotation.y = -side * 0.08;
    head.add(socket);
    block(socket, mats.joint, 0.12, 0.46, 0.84, side * 0.02, 0, 0, 0.06);
    block(socket, mats.eye, 0.1, 0.34, 0.66, side * 0.06, -0.01, 0.02, 0.08);
    block(socket, mats.pupil, 0.06, 0.3, 0.09, side * 0.1, -0.01, 0.06, 0.02);
    const beam = headlampBeam(6);
    beam.name = 'lizard-eye-headlight';
    beam.position.set(side * headAt(1.05).half, 0.2, 1.3);
    beam.rotation.x = 0.24;
    beam.scale.set(0.85, 0.85, 1.5);
    head.add(beam);
    return beam;
  };
  const eyeLamps: [ReturnType<typeof headlampBeam>, ReturnType<typeof headlampBeam>] = [makeEye(-1), makeEye(1)];

  // ── rocket pod on a turret: dark mount and trunnion, grey box, yellow chevrons, red noses
  const launcher = joint(hull, 'lizard-launcher', 0.15, 3.6);
  block(launcher, mats.joint, 1.3, 0.66, 1.3, 0, 0.33, -0.16, 0.22);
  place(launcher, toCreasedNormals(new THREE.CylinderGeometry(0.42, 0.42, 2.0, 8).rotateZ(Math.PI / 2), Math.PI / 7), mats.dark, 0, 1.05, -0.16);
  const pod = joint(launcher, 'lizard-rocket-pod', 0, 1.05);
  block(pod, mats.armor, 2.5, 1.7, 2.9, 0, 0, 0, 0.34);
  block(pod, mats.dark, 2.18, 1.4, 0.3, 0, 0, 1.38, 0.14);
  block(pod, mats.panel, 1.3, 0.1, 1.1, 0, 0.87, -0.5, 0.05);
  vents(pod, 0.94, -0.5, 0.85, 3, 0.22);
  for (const side of [-1, 1]) for (const z of [-0.05, 0.45]) {
    decal(pod, mats.stripe, side, 1.25, 0.05, z, 0.8, 0.26).rotation.x = -0.5;
  }
  const rocketMuzzles: THREE.Group[] = [];
  const port = toCreasedNormals(new THREE.CylinderGeometry(0.31, 0.31, 0.2, 8).rotateX(Math.PI / 2), Math.PI / 7);
  const noseShape = new THREE.ConeGeometry(0.22, 0.34, 8).rotateX(Math.PI / 2);
  for (const x of [-0.51, 0.51]) for (const y of [-0.35, 0.35]) {
    const tube = joint(pod, 'lizard-rocket-tube', 1.67, y);
    tube.position.x = x;
    const nose = new THREE.Mesh(noseShape, mats.nose);
    nose.position.z = 0.085;
    tube.add(new THREE.Mesh(port, mats.tube), nose);
    rocketMuzzles.push(tube);
  }

  // ── tail: seven tapering plates on dark rings, a yellow tag on each flank
  const tail: THREE.Group[] = [];
  let parent = rear;
  let previousLength = 0;
  for (let i = 0; i < 7; i++) {
    const length = (1.74 - i * 0.14) * 1.29 * TAIL, width = 2.64 - i * 0.32, height = 1.51 - i * 0.18;
    const segment = joint(parent, `lizard-tail-${i + 1}`, i === 0 ? (-3.68 - BODY_EXTENSION) * BODY : -previousLength, i === 0 ? -0.2 : 0);
    place(segment, drum(Math.min(width, height) * 0.42, length * 0.22), mats.joint, 0, 0, -0.08);
    block(segment, mats.armor, width, height, length * 0.84, 0, 0.03, -length * 0.56, Math.min(0.3, height * 0.3), 0.86, 1);
    block(segment, mats.stripe, width * 0.3, 0.07, length * 0.62, 0, 0.03 + height * 0.48, -length * 0.56, 0.03);
    block(segment, mats.panel, width * 0.62, 0.08, length * 0.66, 0, 0.03 - height * 0.48, -length * 0.56, 0.03);
    for (const side of [-1, 1]) decal(segment, mats.panel, side, width * 0.47, 0.04, -length * 0.5, height * 0.46, length * 0.42);
    segment.userData.tailReach = length * 0.98;
    segment.userData.tailUnder = height / 2 - 0.03;
    tail.push(segment);
    parent = segment;
    previousLength = length;
  }

  // ── legs: grey bones with yellow plates, dark knuckles, splayed five-toed feet
  const knuckle = toCreasedNormals(new THREE.DodecahedronGeometry(1, 0), Math.PI / 7);
  const bone = (w: number, length: number, d: number, chamfer: number) => facet(w, d, length, chamfer).rotateX(Math.PI / 2);
  /** A limb in two halves along its length: the upper half dark grey, the lower half light. */
  const twoTone = (part: THREE.Group, w: number, length: number, d: number, chamfer: number) => {
    place(part, bone(w / 2, length, d, chamfer).translate(w / 4, 0, 0), mats.armor, 0, 0, 0);
    place(part, bone(w / 2, length, d, chamfer).translate(-w / 4, 0, 0), mats.panel, 0, 0, 0);
  };
  const legs = [false, true].flatMap((hind, row) => [-1, 1].map((side, column) => {
    const hipZ = (hind ? -2.55 : 2.14) * BODY;
    const hipOffset = (hind ? -BODY_EXTENSION : BODY_EXTENSION) * BODY;
    const hipX = side * 1.65;
    const homeX = side * (hind ? 5.45 : 5.3);
    const homeZ = (hind ? -3.73 : 3.52) * BODY;
    const spec: SpiderLeg = { group: (row + column) % 2, side, thigh: 2.70 * LEG_SCALE, shin: 3.15 * LEG_SCALE,
      hip: new THREE.Vector3(hipX, hind ? -0.03 : 2.47, hipZ + hipOffset),
      home: new THREE.Vector3(THREE.MathUtils.lerp(hipX, homeX, LEG_SCALE), hind ? -2.55 : 0,
        THREE.MathUtils.lerp(hipZ, homeZ, LEG_SCALE) + hipOffset),
      frame: hind ? rear : hull };
    const upper = joint(root, 'lizard-thigh', 0);
    const lower = joint(root, 'lizard-shin', 0);
    twoTone(upper, 1.12, 2.15, 1.08, 0.2);
    block(upper, mats.stripe, 0.07, 0.95, 0.5, 0.57, 0.15, 0, 0.03);
    twoTone(lower, 0.9, 2.5, 0.88, 0.17);
    place(lower, bone(0.98, 0.42, 0.96, 0.1), mats.dark, 0, -0.85, 0);
    const hinge = place(root, knuckle, mats.joint, 0, 0, 0);
    hinge.scale.setScalar(0.5 * LEG_SCALE);
    const socket = place(root, knuckle, mats.joint, 0, 0, 0);
    socket.scale.setScalar(0.8 * LEG_SCALE);
    const foot = joint(root, 'lizard-toes', 0);
    block(foot, mats.dark, 1.2, 0.44, 1.1, 0, 0.28, 0, 0.16);
    block(foot, mats.panel, 0.86, 0.3, 0.78, 0, 0.6, -0.02, 0.12);
    for (let digit = 0; digit < 5; digit++) {
      // five toes fanned over 160°, outer ones nearly sideways
      const angle = (digit - 2) * THREE.MathUtils.degToRad(40);
      const toe = new THREE.Group();
      toe.position.set(Math.sin(angle) * 0.42, 0.2, Math.cos(angle) * 0.42);
      toe.rotation.y = angle;
      foot.add(toe);
      block(toe, mats.panel, 0.36, 0.3, 1.0, 0, 0, 0.55, 0.1, 1, 0.85);
      block(toe, mats.dark, 0.44, 0.26, 0.4, 0, -0.03, 1.12, 0.1);
    }
    for (const section of [upper, lower, foot]) section.scale.setScalar(LEG_SCALE);
    return { spec, upper, lower, hinge, socket, foot, hind };
  }));
  const up = new THREE.Vector3(0, 1, 0);
  const pose = (index: number, point: THREE.Vector3, normal: THREE.Vector3) => {
    const leg = legs[index];
    const hip = spiderHip(leg.spec, hull, root);
    const bend = new THREE.Vector3(leg.spec.side * 0.82, -0.18, leg.hind ? 0.75 : -0.75).transformDirection(spiderPartMatrix(leg.spec.frame ?? hull, root));
    const ankleHeight = 0.56 * LEG_SCALE;
    const { knee, ankle } = solveTwoBone(hip, point.clone().addScaledVector(normal, ankleHeight), leg.spec.thigh, leg.spec.shin, bend);
    const k = new THREE.Vector3(knee.x, knee.y, knee.z), a = new THREE.Vector3(ankle.x, ankle.y, ankle.z);
    const link = (part: THREE.Group, from: THREE.Vector3, to: THREE.Vector3) => {
      part.position.copy(from).lerp(to, 0.5);
      const along = to.clone().sub(from).normalize();
      part.quaternion.setFromUnitVectors(up, along);
      const top = up.clone().addScaledVector(along, -along.y);
      if (top.lengthSq() > 1e-4) {
        const x = new THREE.Vector3(1, 0, 0).applyQuaternion(part.quaternion);
        const roll = Math.atan2(x.clone().cross(top.normalize()).dot(along), x.dot(top));
        part.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(along, roll));
      }
    };
    link(leg.upper, hip, k);
    link(leg.lower, k, a);
    leg.hinge.position.copy(k);
    leg.socket.position.copy(hip);
    leg.foot.position.copy(a).addScaledVector(normal, -ankleHeight);
    leg.foot.quaternion.setFromUnitVectors(up, normal);
    leg.foot.rotateY(leg.spec.side * 0.25);
  };
  legs.forEach(({ spec }, index) => {
    const home = spec.home.clone().applyMatrix4(spiderPartMatrix(spec.frame ?? hull, hull));
    pose(index, home, up);
  });
  let backPitch = 0;
  let spit = 0;
  const model = {
    root, hull, armor: mats.armor, legData: legs.map(leg => leg.spec), guns: [], rocketMuzzles,
    bodyDrop: BODY_DROP, legScale: LEG_SCALE, swingLimit: 2, fireMuzzle: fireExit, rear, neck, head, tail, eyeLamps,
    setHeadlights(night) {
      mats.eye.color.copy(eyeBase).lerp(eyeLight, THREE.MathUtils.smoothstep(night, 0.03, 0.45));
      setEyeBeams(eyeLamps, night, 0.10);
    },
    spit() { spit = 1; },
    pose,
    articulate({ dt, time, travel, turn, pitch, aim, gripping }) {
      const ease = (current: number, target: number, response = 9) => current + (target - current) * (1 - Math.exp(-dt * response));
      const pace = Math.min(1, Math.abs(travel) / 17);
      const wave = time * (5.3 + pace * 3.2);
      const steer = THREE.MathUtils.clamp(turn * 0.69, -0.56, 0.56);
      backPitch = gripping ? pitch : ease(backPitch, pitch, 4);
      rear.rotation.y = ease(rear.rotation.y, gripping ? 0 : steer + Math.sin(wave) * pace * 0.14);
      rear.rotation.x = ease(rear.rotation.x, gripping ? 0 : Math.max(-0.54, Math.min(0.54, pitch - backPitch)) + Math.cos(wave) * pace * 0.10);
      rear.rotation.z = ease(rear.rotation.z, gripping ? 0 : Math.sin(wave) * pace * 0.08);
      const look = aim?.clone().applyMatrix4(spiderPartMatrix(hull, root).invert()).sub(neck.position);
      const yaw = look ? THREE.MathUtils.clamp(Math.atan2(look.x, look.z), -1.38, 1.38) : -steer * 0.58;
      const tilt = look ? THREE.MathUtils.clamp(-Math.atan2(look.y, Math.hypot(look.x, look.z)), -0.9, 0.86) : 0;
      neck.rotation.y = ease(neck.rotation.y, yaw * 0.48 - steer * 0.13, 13);
      neck.rotation.x = ease(neck.rotation.x, tilt * 0.42 - Math.cos(wave) * pace * 0.08, 13);
      head.rotation.y = ease(head.rotation.y, yaw * 0.52 + Math.sin(wave) * pace * 0.09, 15);
      head.rotation.x = ease(head.rotation.x, tilt * 0.58, 15);
      spit = Math.max(0, spit - dt * 5.5);
      jaw.rotation.x = ease(jaw.rotation.x, spit * 0.56, 36);
      launcher.rotation.y = ease(launcher.rotation.y, yaw, 14);
      pod.rotation.x = ease(pod.rotation.x, tilt * 0.7, 14);
      tail.forEach((segment, i) => {
        segment.rotation.y = ease(segment.rotation.y, steer * (0.42 - i * 0.035) + Math.sin(wave - i * 0.66) * (0.05 + pace * 0.11));
        const relaxedCurve = i < 3 ? -0.082 : 0.035;
        segment.rotation.x = ease(segment.rotation.x, relaxedCurve + (pitch - backPitch) * (0.25 - i * 0.027) + Math.sin(wave - i * 0.52) * 0.06 * pace);
        segment.rotation.z = ease(segment.rotation.z, Math.sin(wave - i * 0.40) * 0.055 * pace);
      });
    },
  } satisfies SpiderModel & { fireMuzzle: THREE.Group; rear: THREE.Group; neck: THREE.Group; head: THREE.Group; tail: THREE.Group[]; spit: () => void };
  return model;
}
