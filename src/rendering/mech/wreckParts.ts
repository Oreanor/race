import * as THREE from 'three';
import type { MechModel } from './mechModel.ts';
import { modelFloor } from '../vehicleLayer/modelFloor.ts';

/** Replace the illuminated atlas as well as the paint, leaving live tanks untouched. */
export function blackenTank(model: MechModel) {
  for (const beam of model.beams) beam.visible = false;
  const soot = new THREE.MeshPhongMaterial({
    color: 0x242426, specular: 0x111111, shininess: 8, side: THREE.DoubleSide,
  });
  const old = new Set<THREE.Material>();
  model.root.traverse(child => {
    if (!(child instanceof THREE.Mesh) || model.beams.includes(child)) return;
    for (const mat of Array.isArray(child.material) ? child.material : [child.material]) old.add(mat);
    child.material = soot;
  });
  for (const mat of old) mat.dispose();
}

/** Once the whole walker has landed, slide the torso along the fall and the arms outwards. */
function settleWalker(frame: THREE.Group, model: MechModel, axis: THREE.Vector3) {
  frame.rotateY(Math.atan2(-axis.z, axis.x));
  const [left, right] = model.arms;
  for (const part of [left, right, model.cabin, model.root]) frame.attach(part);
  // Measure each detached piece in the fall frame, including a turned cabin and bent elbows.
  const inverse = frame.matrixWorld.clone().invert();
  const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
  function bounds(part: THREE.Object3D) {
    const box = new THREE.Box3();
    part.updateWorldMatrix(true, true);
    part.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh)) return;
      matrix.multiplyMatrices(inverse, mesh.matrixWorld);
      const vertices = mesh.geometry.attributes.position;
      for (let i = 0; i < vertices.count; i++) box.expandByPoint(point.fromBufferAttribute(vertices, i).applyMatrix4(matrix));
    });
    return box.isEmpty() ? box.expandByPoint(part.position) : box;
  }
  const lower = bounds(model.root), upper = bounds(model.cabin);
  const torso = lower.clone().union(upper);
  const a = bounds(left), b = bounds(right);
  const sign = a.min.x + a.max.x >= b.min.x + b.max.x ? 1 : -1;
  const gap = 0.18;
  function slide(part: THREE.Object3D, box: THREE.Box3, dx: number, dz: number) {
    const start = part.position.clone();
    const travel = 0.38 + Math.hypot(dx, dz) * 0.08;
    const fall = Math.sqrt(Math.max(0, box.min.y) / 4.9);
    return (seconds: number) => {
      const t = Math.min(1, seconds / travel);
      const s = t * (2 - t);
      part.position.set(start.x + dx * s, start.y - Math.min(box.min.y, 4.9 * seconds ** 2), start.z + dz * s);
      return t === 1 && seconds >= fall;
    };
  }
  function arm(part: THREE.Object3D, box: THREE.Box3, side: number) {
    const overlap = side > 0 ? torso.max.x - box.min.x : box.max.x - torso.min.x;
    return slide(part, box, side * Math.max(0.85, overlap + gap), 0.25 + Math.random() * 0.45);
  }
  const motions = [
    arm(left, a, sign), arm(right, b, -sign),
    slide(model.cabin, upper, 0, Math.max(0.8, lower.max.z - upper.min.z + gap)),
    slide(model.root, lower, 0, -0.22),
  ];
  return stagger(motions);
}

/** Keep the original meshes and their burn materials under the wreck for cleanup. */
export function separateParts(root: THREE.Group, model: MechModel, yaw: number, ground: number, axis?: THREE.Vector3) {
  const frame = new THREE.Group();
  frame.quaternion.copy(root.quaternion).invert();
  frame.position.set(0, ground - root.position.y, 0).applyQuaternion(frame.quaternion);
  frame.rotateY(yaw);
  root.add(frame);
  if (axis) return settleWalker(frame, model, axis);
  const parts: { part: THREE.Object3D; dx: number; dz: number; roll: number }[] = [];
  const side = Math.random() < 0.5 ? -1 : 1;
  if (model.tracks) {
    const edge = model.root.userData.width / 2;
    if (model.roofGun) parts.push({ part: model.roofGun.mount, dx: -side * (edge + 0.8), dz: -0.75, roll: side * 0.85 });
    parts.push({ part: model.cabin, dx: side * (edge + 1.25), dz: -0.35, roll: -side * 1.12 });
  } else {
    model.arms.forEach((part, i) => {
      const sign = i === 0 ? 1 : -1;
      parts.push({ part, dx: sign * (1.1 + Math.random() * 0.5), dz: Math.random() - 0.5, roll: -sign * 0.55 });
    });
    if (model.dino) parts.push({ part: model.dino.neck, dx: side * 0.55, dz: 1.2, roll: -side * 0.18 });
    parts.push({ part: model.cabin, dx: side * 0.35, dz: 0.7, roll: -side * 0.16 });
  }
  const motions = parts.map(({ part, dx, dz, roll }) => {
    frame.attach(part);
    const start = part.position.clone(), rotation = part.quaternion.clone();
    if (model.tracks) part.rotateOnWorldAxis(new THREE.Vector3(0, 0, 1), roll);
    else part.rotateZ(roll);
    const end = part.quaternion.clone();
    const floor = modelFloor(part, true);
    const drop = Number.isFinite(floor) ? ground - floor : 0;
    part.quaternion.copy(rotation);
    if (model.tracks) {
      // Slide across the deck before tipping over the edge and dropping beside the tracks.
      const across = Math.abs(dx) / 8;
      const fall = Math.max(0.35, Math.sqrt(2 * Math.abs(drop) / 9.8));
      return (seconds: number) => {
        const t = THREE.MathUtils.clamp((seconds - across * 0.65) / fall, 0, 1);
        const slide = THREE.MathUtils.smoothstep(seconds, 0, across * 0.65 + fall);
        part.position.set(start.x + dx * slide, start.y + drop * t * t, start.z + dz * slide);
        part.quaternion.slerpQuaternions(rotation, end, t * (2 - t));
        return t === 1;
      };
    }
    // torn off during the fall: slide out and drop, without hopping back up
    const up = model.tracks ? 2.8 : 0.35;
    const duration = model.tracks
      ? (up + Math.sqrt(Math.max(0, up * up - 19.6 * drop))) / 9.8
      : 0.55 + Math.sqrt(Math.max(0.05, Math.abs(drop) / 9.8));
    return (seconds: number) => {
      const t = Math.min(1, seconds / duration);
      const slide = t * (1.5 - 0.5 * t);
      const hop = model.tracks ? up * duration * t * (1 - t) : up * t * (1 - t);
      part.position.set(start.x + dx * slide, start.y + drop * t * t + hop, start.z + dz * slide);
      part.quaternion.slerpQuaternions(rotation, end, t);
      return t === 1;
    };
  });
  return stagger(motions);
}

/** Parts leave one after another, from the blast, not all at the moment of impact. */
const PART_STEP_S = 0.2;
function stagger(motions: ((seconds: number) => boolean)[]) {
  return (seconds: number) => {
    let done = true;
    for (let i = 0; i < motions.length; i++) {
      const gone = seconds - i * PART_STEP_S;
      if (gone < 0 || !motions[i](gone)) done = false;
    }
    return done;
  };
}
