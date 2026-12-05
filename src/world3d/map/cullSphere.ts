import * as THREE from 'three';

/**
 * Raise a world mesh's culling sphere to where the vertex shader draws it: positions
 * are above the ground, aGround·exaggeration is added on the GPU. The sphere as built
 * is kept and the ground's span (min..max) remembered, so relief on/off can refit it.
 */
export function liftSphere(geometry: THREE.BufferGeometry, exaggeration: number) {
  const data = geometry.userData as { groundSpan?: [number, number]; baseSphere?: THREE.Sphere };
  if (!data.groundSpan) {
    const ground = geometry.getAttribute('aGround') as THREE.BufferAttribute | undefined;
    if (!ground || !geometry.boundingSphere) return;
    let lo = Infinity, hi = -Infinity;
    const values = ground.array;
    for (let i = 0; i < values.length; i++) {
      const g = values[i];
      if (g < lo) lo = g;
      if (g > hi) hi = g;
    }
    if (lo > hi) lo = hi = 0;
    data.groundSpan = [lo, hi];
    data.baseSphere = geometry.boundingSphere.clone();
  }
  const [lo, hi] = data.groundSpan;
  const base = data.baseSphere!;
  const sphere = geometry.boundingSphere ?? (geometry.boundingSphere = new THREE.Sphere());
  sphere.center.copy(base.center);
  sphere.center.y += (lo + hi) / 2 * exaggeration;
  sphere.radius = base.radius + (hi - lo) / 2 * exaggeration + 10;
}
