import * as THREE from 'three';
import type { Enu } from '../effects/WorldParticles.ts';

/**
 * Where a lock aims on a body built of hit boxes: its middle (the boxes' centre by their volume) if
 * that is inside one of them, else the middle of the box nearest it. Always on what a rocket can hit:
 * never the air between the legs, under an arch or the ground under the root.
 */
type Slot = { box: THREE.Box3; matrix: THREE.Matrix4 };
const slots: Slot[] = [];
const middle = new THREE.Vector3(), centre = new THREE.Vector3(), size = new THREE.Vector3();
const local = new THREE.Vector3(), inverse = new THREE.Matrix4();

/**
 * `each` hands over every hit box with its matrix into the body's frame; the answer is in that frame.
 * null: no box to aim at.
 */
export function boxesAim(each: (add: (box: THREE.Box3, matrix: THREE.Matrix4) => void) => void, out: THREE.Vector3) {
  let count = 0, total = 0;
  middle.set(0, 0, 0);
  each((box, matrix) => {
    if (box.isEmpty()) return;
    const slot = slots[count] ??= { box: new THREE.Box3(), matrix: new THREE.Matrix4() };
    slot.box.copy(box);
    slot.matrix.copy(matrix);
    box.getSize(size);
    // its own volume, scaled: a turned box's bounds would count a thin wing as a block of air
    const volume = Math.max(1e-6, size.x * size.y * size.z * Math.abs(matrix.determinant()));
    middle.addScaledVector(box.getCenter(centre).applyMatrix4(matrix), volume);
    total += volume;
    count++;
  });
  if (!count) return null;
  middle.divideScalar(total);
  let best = -1, nearest = Infinity;
  for (let i = 0; i < count; i++) {
    const { box, matrix } = slots[i];
    local.copy(middle).applyMatrix4(inverse.copy(matrix).invert());
    if (box.containsPoint(local)) return out.copy(middle);
    const d = box.clampPoint(local, centre).applyMatrix4(matrix).distanceTo(middle);
    if (d < nearest) { nearest = d; best = i; }
  }
  return slots[best].box.getCenter(out).applyMatrix4(slots[best].matrix);
}

/** From a rig's own frame (+z ahead along `heading`, +x to its left, +y up) to ENU: the inverse of the rigs' `mechLocal`/`hullLocal`. */
export function rigToEnu(v: THREE.Vector3, heading: number): Enu {
  const sin = Math.sin(heading), cos = Math.cos(heading);
  return { e: v.z * sin - v.x * cos, n: v.x * sin + v.z * cos, u: v.y };
}
