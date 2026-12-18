import * as THREE from 'three';

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();

/**
 * Where along its length (world z) the middle of a model's outline seen from above lies: every
 * visible triangle weighs by the area it covers from above, so walls weigh nothing and a long thin
 * spike little. An instanced or skinned part weighs as its box. `fallback` when nothing covers any.
 */
export function outlineMiddle(model: THREE.Object3D, fallback: number) {
  model.updateMatrixWorld(true);
  let weight = 0, sum = 0;
  model.traverseVisible((part) => {
    if (!(part instanceof THREE.Mesh)) return;
    if (part instanceof THREE.InstancedMesh || part instanceof THREE.SkinnedMesh) {
      const bounds = new THREE.Box3().setFromObject(part);
      if (bounds.isEmpty()) return;
      // a box seen from above and from below, as a closed body's triangles are
      const area = 2 * (bounds.max.x - bounds.min.x) * (bounds.max.z - bounds.min.z);
      weight += area;
      sum += area * (bounds.min.z + bounds.max.z) / 2;
      return;
    }
    const vertices = part.geometry.getAttribute('position');
    if (!vertices) return;
    const index = part.geometry.index;
    const count = index ? index.count : vertices.count;
    for (let i = 0; i + 2 < count; i += 3) {
      part.getVertexPosition(index ? index.getX(i) : i, a).applyMatrix4(part.matrixWorld);
      part.getVertexPosition(index ? index.getX(i + 1) : i + 1, b).applyMatrix4(part.matrixWorld);
      part.getVertexPosition(index ? index.getX(i + 2) : i + 2, c).applyMatrix4(part.matrixWorld);
      const area = Math.abs((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2;
      weight += area;
      sum += area * (a.z + b.z + c.z) / 3;
    }
  });
  return weight > 0 ? sum / weight : fallback;
}
