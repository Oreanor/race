import * as THREE from 'three';

const bounds = new THREE.Box3();

/** Project the visible geometry onto the vertical axis after posing the wreck. */
export function modelFloor(root: THREE.Object3D, precise: boolean) {
  root.updateWorldMatrix(true, true);
  let lowest = Infinity;
  root.traverseVisible(part => {
    if (!(part instanceof THREE.Mesh) || part.userData.beacon) return;
    const geometry = part.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return;
    const boxFloor = bounds.copy(geometry.boundingBox).applyMatrix4(part.matrixWorld).min.y;
    if (boxFloor >= lowest) return;
    if (!precise) { lowest = boxFloor; return; }
    const vertices = geometry.getAttribute('position');
    const matrix = part.matrixWorld.elements;
    for (let i = 0; i < vertices.count; i++) {
      const y = matrix[1] * vertices.getX(i) + matrix[5] * vertices.getY(i) + matrix[9] * vertices.getZ(i) + matrix[13];
      lowest = Math.min(lowest, y);
    }
  });
  return lowest;
}
