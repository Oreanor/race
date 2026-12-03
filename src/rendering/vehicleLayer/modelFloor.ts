import * as THREE from 'three';

const bounds = new THREE.Box3();
const parentInverse = new THREE.Matrix4();
const toParent = new THREE.Matrix4();

/**
 * Project the visible geometry onto the vertical axis after posing the wreck. The height is in
 * the frame of the nearest scene above `root` (the layer's own), the one targets are placed in:
 * the layer's scene sits inside the map's, lifted to the car's height, so world heights would be
 * off by that much.
 */
export function modelFloor(root: THREE.Object3D, precise: boolean) {
  root.updateWorldMatrix(true, true);
  let scene = root.parent;
  while (scene && !(scene as THREE.Scene).isScene) scene = scene.parent;
  if (scene) parentInverse.copy(scene.matrixWorld).invert();
  else parentInverse.identity();
  let lowest = Infinity;
  root.traverseVisible(part => {
    if (!(part instanceof THREE.Mesh) || part.userData.beacon) return;
    const geometry = part.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return;
    toParent.multiplyMatrices(parentInverse, part.matrixWorld);
    const boxFloor = bounds.copy(geometry.boundingBox).applyMatrix4(toParent).min.y;
    if (boxFloor >= lowest) return;
    if (!precise) { lowest = boxFloor; return; }
    const vertices = geometry.getAttribute('position');
    const matrix = toParent.elements;
    for (let i = 0; i < vertices.count; i++) {
      const y = matrix[1] * vertices.getX(i) + matrix[5] * vertices.getY(i) + matrix[9] * vertices.getZ(i) + matrix[13];
      lowest = Math.min(lowest, y);
    }
  });
  return lowest;
}
