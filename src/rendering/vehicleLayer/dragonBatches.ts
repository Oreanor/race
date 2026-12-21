import * as THREE from 'three';

/** Keep the rig intact for aim, footsteps and the canvas silhouette. Only the
 * player uses this path: wrecks and remote dragons can shed individual pieces. */
export function batchDragonParts(root: THREE.Group) {
  const groups = new Map<string, THREE.Mesh[]>();
  root.traverse(part => {
    // Named skins deform on the CPU, and a wing web can turn inside out.
    if (!(part instanceof THREE.Mesh) || part.name || part.parent?.name === 'dragon-wing-web'
      || part.children.length || Array.isArray(part.material) || part.material.transparent
      || !part.visible || !part.castShadow || !part.receiveShadow) return;
    const geometry = part.geometry;
    const key = [part.material.uuid, !!geometry.index, ...Object.keys(geometry.attributes).sort()].join('/');
    const group = groups.get(key) ?? [];
    group.push(part);
    groups.set(key, group);
  });

  const inverse = new THREE.Matrix4(), local = new THREE.Matrix4();
  const batches: { mesh: THREE.BatchedMesh; parts: THREE.Mesh[] }[] = [];
  for (const parts of groups.values()) {
    if (parts.length < 3) continue;
    const geometries = new Map<THREE.BufferGeometry, number>();
    let vertices = 0, indices = 0;
    for (const { geometry } of parts) {
      if (geometries.has(geometry)) continue;
      geometries.set(geometry, -1);
      vertices += geometry.attributes.position.count;
      indices += geometry.index?.count ?? 0;
    }
    const material = parts[0].material;
    if (Array.isArray(material)) continue;
    const mesh = new THREE.BatchedMesh(parts.length, vertices, indices, material);
    mesh.castShadow = mesh.receiveShadow = true;
    // The local player stays in view. Avoid stale bounds on moving wings.
    mesh.frustumCulled = mesh.perObjectFrustumCulled = mesh.sortObjects = false;
    for (const geometry of geometries.keys()) geometries.set(geometry, mesh.addGeometry(geometry));
    for (const part of parts) {
      mesh.addInstance(geometries.get(part.geometry)!);
      part.layers.disableAll();
    }
    batches.push({ mesh, parts });
  }

  // Last sibling: the renderer has just updated every joint, before either
  // shadow or colour pass. Do not traverse or re-pose the rig a second time.
  const draws = new THREE.Group();
  draws.updateMatrixWorld = function (force) {
    THREE.Group.prototype.updateMatrixWorld.call(this, force);
    inverse.copy(this.matrixWorld).invert();
    for (const { mesh, parts } of batches) {
      for (let i = 0; i < parts.length; i++) {
        mesh.setMatrixAt(i, local.multiplyMatrices(inverse, parts[i].matrixWorld));
      }
    }
  };
  for (const { mesh } of batches) draws.add(mesh);
  root.add(draws);
  return batches;
}
