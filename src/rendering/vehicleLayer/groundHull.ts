import * as THREE from 'three';
import type { GroundBox } from '@/game/vehicleContact';

/** A solid piece of a rig: the object that carries it and its box in that object's own frame. */
export type HullPart = readonly [THREE.Object3D, THREE.Box3];

/** nothing that hangs higher than this over the ground meets anybody down there (m) */
const OVERHEAD = 12;
/** lying lower than this it is gone over without a bump (m) */
const FLAT = 0.3;
const matrix = new THREE.Matrix4();
const center = new THREE.Vector3(), size = new THREE.Vector3();
const edges = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];

/**
 * The parts of a posed rig, standing or fallen, as seen from above: one box each in the body's own
 * frame, turned along its longest edge, with how high over the body's ground it begins and ends.
 * `root` is the group the body hangs in, in the layer's scene (+z ahead of `view`, +x to its left);
 * `ground` is that ground's height there.
 */
export function groundHull(parts: Iterable<HullPart>, root: THREE.Object3D, view: number, heading: number, ground: number): GroundBox[] {
  const out: GroundBox[] = [];
  const sin = Math.sin(view - heading), cos = Math.cos(view - heading);
  for (const [part, box] of parts) {
    if (box.isEmpty()) continue;
    matrix.identity();
    for (let object: THREE.Object3D | null = part; object && !(object as THREE.Scene).isScene; object = object.parent) {
      object.updateMatrix();
      matrix.premultiply(object.matrix);
    }
    box.getCenter(center).applyMatrix4(matrix);
    box.getSize(size).multiplyScalar(0.5);
    const tall = [0, 1, 2].reduce((sum, i) => {
      edges[i].setFromMatrixColumn(matrix, i).multiplyScalar(size.getComponent(i));
      return sum + Math.abs(edges[i].y);
    }, 0);
    const bottom = center.y - tall - ground, top = center.y + tall - ground;
    if (bottom > OVERHEAD || top < FLAT) continue;
    let longest = edges[0];
    for (const edge of edges) if (Math.hypot(edge.x, edge.z) > Math.hypot(longest.x, longest.z)) longest = edge;
    const run = Math.hypot(longest.x, longest.z) || 1, dx = longest.x / run, dz = longest.z / run;
    let length = 0, width = 0;
    for (const edge of edges) {
      length += Math.abs(edge.x * dx + edge.z * dz);
      width += Math.abs(edge.x * dz - edge.z * dx);
    }
    const x = center.x - root.position.x, z = center.z - root.position.z;
    out.push({
      along: z * cos + x * sin, side: z * sin - x * cos, length: length * 2, width: width * 2,
      yaw: Math.atan2(dz * sin - dx * cos, dz * cos + dx * sin), bottom, top,
    });
  }
  return out;
}

/** A worm's rings that are out of the ground, seen from above (they already lie in metres east and north of it). */
export function wormHull(rings: readonly { e: number; n: number; u: number; radius: number; depth: number }[], heading: number): GroundBox[] {
  const sin = Math.sin(heading), cos = Math.cos(heading);
  return rings.filter(ring => ring.depth <= 0.6 && ring.u - ring.radius < OVERHEAD).map(ring => ({
    along: ring.e * sin + ring.n * cos, side: ring.e * cos - ring.n * sin,
    length: ring.radius * 1.7, width: ring.radius * 1.7, bottom: ring.u - ring.radius, top: ring.u + ring.radius,
  }));
}
