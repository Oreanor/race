import * as THREE from 'three';

// Keep the cost of a single, non-interruptible render small. The caller checks
// the frame deadline between batches and sends large geometries individually.
export const WARM_BATCH_SIZE = 4;

function slot() {
  const mesh = new THREE.Mesh<THREE.BufferGeometry, THREE.Material | THREE.Material[]>();
  const instances = new THREE.InstancedMesh(mesh.geometry, mesh.material, 0);
  for (const proxy of [mesh, instances]) {
    proxy.frustumCulled = false;
    proxy.matrixAutoUpdate = false;
  }
  return { mesh, instances, geometry: mesh.geometry, material: mesh.material,
    matrix: instances.instanceMatrix, before: mesh.onBeforeRender, count: 0 };
}

/** Draw a slice of the upload queue without reparenting tiles or changing their visibility. */
export class WarmBatch {
  private readonly slots = Array.from({ length: WARM_BATCH_SIZE }, slot);

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera,
    queue: THREE.Mesh[], start: number, end: number) {
    let prepared = 0;
    try {
      for (let i = start; i < end; i++) {
        const source = queue[i];
        const s = this.slots[prepared];
        const instanced = source instanceof THREE.InstancedMesh;
        const proxy = instanced ? s.instances : s.mesh;
        const geometry = source.geometry;
        s.count = geometry.drawRange.count;
        prepared++;
        proxy.geometry = geometry;
        proxy.material = source.material;
        proxy.matrix.copy(source.matrixWorld);
        proxy.onBeforeRender = source.onBeforeRender;
        if (instanced) {
          s.instances.instanceMatrix = source.instanceMatrix;
          s.instances.instanceColor = source.instanceColor;
          s.instances.count = Math.min(1, source.instanceMatrix.count);
        }
        // Even a culled tile needs a real triangle to trigger driver compilation.
        // Three clips this range to the actual index/position buffer length.
        geometry.drawRange.count = 3;
        scene.add(proxy);
      }
      renderer.render(scene, camera);
    } finally {
      // Reverse order also restores the original range for shared geometry.
      while (prepared) {
        const s = this.slots[--prepared];
        const proxy = queue[start + prepared] instanceof THREE.InstancedMesh ? s.instances : s.mesh;
        scene.remove(proxy);
        proxy.geometry.drawRange.count = s.count;
        // Do not dispose borrowed buffers or keep a tile alive via its light callback.
        proxy.geometry = s.geometry;
        proxy.material = s.material;
        proxy.onBeforeRender = s.before;
        s.instances.instanceMatrix = s.matrix;
        s.instances.instanceColor = null;
      }
    }
  }
}
