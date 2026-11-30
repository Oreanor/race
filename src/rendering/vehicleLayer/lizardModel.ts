import * as THREE from 'three';
import { LIZARD_SCALE } from '../../game/Spider.ts';
import { solveTwoBone } from '../../game/mech/legIK.ts';
import { dinoMaterials, plate } from '../mech/mechModel.ts';
import { spiderHip, spiderPartMatrix, type SpiderLeg, type SpiderModel } from './spiderModel.ts';

export function buildLizard(paint: string, accent?: string) {
  const mats = dinoMaterials(paint, accent);
  for (const material of [mats.armor, mats.panel, mats.dark]) {
    const pattern = material.userData.armor as THREE.Vector4;
    pattern.w = 0;
  }
  const root = new THREE.Group();
  root.name = 'car-model';
  root.scale.setScalar(LIZARD_SCALE);
  root.userData.width = 12 * LIZARD_SCALE;
  const joint = (parent: THREE.Group, name: string, z: number, y = 0) => {
    const group = new THREE.Group();
    group.name = name;
    group.rotation.order = 'YXZ';
    group.position.set(0, y, z);
    parent.add(group);
    return group;
  };
  const shell = (parent: THREE.Group, material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, bevel = 0.20) => {
    const part = new THREE.Mesh(plate(w, h, d, bevel), material);
    part.position.set(x, y, z);
    part.castShadow = part.receiveShadow = true;
    parent.add(part);
    return part;
  };
  const centerPanel = (parent: THREE.Group, width: number, length: number, surface: number, z: number) => {
    const frame = shell(parent, mats.joint, width, 0.05, length, 0, surface + 0.014, z, 0.014);
    frame.name = 'lizard-center-panel';
    shell(parent, mats.panel, width - 0.075, 0.04, length - 0.075, 0, surface + 0.030, z, 0.013);
  };
  const sphere = new THREE.SphereGeometry(1, 12, 8);
  const ball = (parent: THREE.Group, material: THREE.Material, size: number, x: number, y: number, z: number) => {
    const part = new THREE.Mesh(sphere, material);
    part.scale.setScalar(size);
    part.position.set(x, y, z);
    part.castShadow = true;
    parent.add(part);
    return part;
  };
  const hull = joint(root, 'lizard-chest', 0, -0.77);
  const rear = joint(hull, 'lizard-spine', -1.35, 2.55);
  const neck = joint(hull, 'lizard-neck', 2.68, 2.45);
  const head = joint(neck, 'lizard-head', 1.25);
  shell(hull, mats.armor, 3.55, 2.05, 4.1, 0, 2.55, 0.92, 0.42);
  centerPanel(hull, 1.76, 2.5, 3.575, 0.9);
  ball(rear, mats.joint, 1.05, 0, 0, -0.10).scale.set(1.25, 0.92, 1.2);
  shell(rear, mats.armor, 3.15, 1.78, 3.55, 0, -0.05, -2.06, 0.36);
  centerPanel(rear, 1.56, 1.94, 0.84, -2.06);
  ball(neck, mats.joint, 0.8, 0, 0, 0.28).scale.set(1.03, 0.76, 1.18);
  shell(neck, mats.panel, 1.84, 1.27, 1.62, 0, 0.08, 0.48, 0.28);
  shell(head, mats.armor, 2.89, 1.48, 1.75, 0, -0.13, 0.32, 0.33);
  const jaw = joint(head, 'lizard-jaw', 0.23, -0.63);
  const outline = new THREE.Shape();
  outline.moveTo(-1.30, 0.37);
  outline.lineTo(1.30, 0.37);
  outline.lineTo(1.40, 0.97);
  outline.lineTo(0.47, 2.97);
  outline.quadraticCurveTo(0.39, 3.14, 0.27, 3.17);
  outline.lineTo(-0.27, 3.17);
  outline.quadraticCurveTo(-0.39, 3.14, -0.47, 2.97);
  outline.lineTo(-1.40, 0.97);
  outline.closePath();
  const snout = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, {
    depth: 0.62, bevelEnabled: true, bevelThickness: 0.20, bevelSize: 0.13, bevelSegments: 3, curveSegments: 4,
  }).rotateX(Math.PI / 2).translate(0, 0.26, 0), mats.panel);
  snout.castShadow = snout.receiveShadow = true;
  head.add(snout);
  const lowerJaw = new THREE.Mesh(new THREE.ExtrudeGeometry(outline, {
    depth: 0.23, bevelEnabled: true, bevelThickness: 0.09, bevelSize: 0.09, bevelSegments: 3, curveSegments: 4,
  }).scale(0.82, 0.93, 1).rotateX(Math.PI / 2).translate(0, 0, -0.17), mats.dark);
  lowerJaw.castShadow = lowerJaw.receiveShadow = true;
  jaw.add(lowerJaw);
  const muzzle = joint(head, 'lizard-fire-muzzle', 3.0, -0.53);
  shell(head, mats.tube, 0.83, 0.24, 0.23, 0, -0.48, 3.08, 0.10);
  const fireExit = joint(muzzle, 'lizard-fire-exit', 0.34);
  for (const side of [-1, 1]) {
    const eye = shell(head, mats.redLamp, 0.12, 0.24, 0.64, side * 1.29, 0.08, 1.38, 0.05);
    eye.rotation.x = -0.23;
    eye.rotation.y = -side * 0.38;
    const brow = shell(head, mats.joint, 0.22, 0.16, 0.80, side * 1.31, 0.29, 1.35, 0.07);
    brow.rotation.set(-0.25, -side * 0.38, 0);
    shell(hull, mats.visor, 0.08, 0.22, 1.45, side * 1.76, 2.61, 0.68, 0.035);
    shell(rear, mats.visor, 0.09, 0.32, 1.22, side * 1.56, 0.03, -2.3, 0.035);
    for (let i = 0; i < 4; i++) shell(hull, mats.joint, 0.17, 0.48, 0.12, side * 1.77, 2.46, -0.62 + i * 0.21, 0.045);
  }
  const launcher = joint(hull, 'lizard-launcher', 0.15, 3.74);
  shell(launcher, mats.joint, 1.35, 0.72, 1.32, 0, 0.36, -0.16);
  const pod = joint(launcher, 'lizard-rocket-pod', 0, 1.05);
  shell(pod, mats.armor, 2.56, 1.78, 2.95, 0, 0, 0, 0.32);
  shell(pod, mats.dark, 2.19, 1.44, 0.23, 0, 0, 1.43, 0.12);
  centerPanel(pod, 1.18, 1.55, 0.89, -0.23);
  const rocketMuzzles: THREE.Group[] = [];
  for (const x of [-0.51, 0.51]) for (const y of [-0.35, 0.35]) {
    const tube = joint(pod, 'lizard-rocket-tube', 1.67, y);
    tube.position.x = x;
    const port = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.17, 10).rotateX(Math.PI / 2), mats.tube);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.23, 0.34, 9).rotateX(Math.PI / 2), mats.redLamp);
    nose.position.z = 0.085;
    tube.add(port, nose);
    rocketMuzzles.push(tube);
  }
  const tail: THREE.Group[] = [];
  let parent = rear;
  let previousLength = 0;
  for (let i = 0; i < 7; i++) {
    const length = (1.74 - i * 0.14) * 1.29, width = 2.64 - i * 0.32, height = 1.51 - i * 0.18;
    const segment = joint(parent, `lizard-tail-${i + 1}`, i === 0 ? -3.68 : -previousLength, i === 0 ? -0.2 : 0);
    ball(segment, mats.joint, width * 0.36, 0, 0, -0.09);
    shell(segment, i % 2 ? mats.panel : mats.armor, width, height, length * 0.93, 0, 0.02, -length * 0.55, Math.min(0.27, height * 0.33));
    if (i === 0 || i === 3) centerPanel(segment, width * 0.45, length * 0.52, 0.02 + height * 0.5, -length * 0.55);
    for (const side of [-1, 1]) shell(segment, mats.visor, 0.06, height * 0.29, length * 0.45, side * width * 0.495, 0, -length * 0.57, 0.022);
    tail.push(segment);
    parent = segment;
    previousLength = length;
  }
  const legs = [false, true].flatMap((hind, row) => [-1, 1].map((side, column) => {
    const spec: SpiderLeg = { group: (row + column) % 2, side, thigh: 2.70, shin: 3.15,
      hip: new THREE.Vector3(side * 1.65, hind ? -0.03 : 2.47, hind ? -2.55 : 2.14),
      home: new THREE.Vector3(side * (hind ? 4.4 : 4.22), hind ? -2.55 : 0, hind ? -3.73 : 3.52),
      frame: hind ? rear : hull };
    const upper = joint(root, 'lizard-thigh', 0);
    const lower = joint(root, 'lizard-shin', 0);
    shell(upper, mats.armor, 1.15, 2.03, 1.13, 0, 0, 0, 0.19);
    shell(lower, mats.panel, 0.91, 2.39, 0.94, 0, 0, 0, 0.17);
    shell(lower, mats.visor, 0.09, 1.44, 0.39, side * 0.456, 0.1, 0, 0.04);
    const hinge = ball(root, mats.steel, 0.46, 0, 0, 0);
    const socket = ball(root, mats.joint, 0.77, 0, 0, 0);
    const foot = joint(root, 'lizard-toes', 0);
    shell(foot, mats.dark, 1.17, 0.49, 1.17, 0, 0.3, 0);
    for (let digit = 0; digit < 4; digit++) {
      const angle = (digit - 1.5) * 0.46;
      const toe = shell(foot, mats.panel, 0.40, 0.31, 1.21, Math.sin(angle) * 0.98, 0.19, Math.cos(angle) * 0.89, 0.12);
      toe.rotation.y = angle;
    }
    return { spec, upper, lower, hinge, socket, foot, hind };
  }));
  const up = new THREE.Vector3(0, 1, 0);
  const pose = (index: number, point: THREE.Vector3, normal: THREE.Vector3) => {
    const leg = legs[index];
    const hip = spiderHip(leg.spec, hull, root);
    const bend = new THREE.Vector3(leg.spec.side * 0.82, -0.18, leg.hind ? 0.75 : -0.75).transformDirection(spiderPartMatrix(leg.spec.frame ?? hull, root));
    const { knee, ankle } = solveTwoBone(hip, point.clone().addScaledVector(normal, 0.56), leg.spec.thigh, leg.spec.shin, bend);
    const k = new THREE.Vector3(knee.x, knee.y, knee.z), a = new THREE.Vector3(ankle.x, ankle.y, ankle.z);
    const link = (part: THREE.Group, from: THREE.Vector3, to: THREE.Vector3) => {
      part.position.copy(from).lerp(to, 0.5);
      part.quaternion.setFromUnitVectors(up, to.clone().sub(from).normalize());
    };
    link(leg.upper, hip, k);
    link(leg.lower, k, a);
    leg.hinge.position.copy(k);
    leg.socket.position.copy(hip);
    leg.foot.position.copy(a).addScaledVector(normal, -0.56);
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
    bodyDrop: 0.77, swingLimit: 2, fireMuzzle: fireExit, rear, neck, head, tail,
    spit() { spit = 1; },
    pose,
    articulate({ dt, time, travel, turn, pitch, aim }) {
      const ease = (current: number, target: number, response = 9) => current + (target - current) * (1 - Math.exp(-dt * response));
      const pace = Math.min(1, Math.abs(travel) / 17);
      const wave = time * (5.3 + pace * 3.2);
      const steer = THREE.MathUtils.clamp(turn * 0.69, -0.56, 0.56);
      backPitch = ease(backPitch, pitch, 4);
      rear.rotation.y = ease(rear.rotation.y, steer + Math.sin(wave) * pace * 0.14);
      rear.rotation.x = ease(rear.rotation.x, Math.max(-0.54, Math.min(0.54, pitch - backPitch)) + Math.cos(wave) * pace * 0.10);
      rear.rotation.z = ease(rear.rotation.z, Math.sin(wave) * pace * 0.08);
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
