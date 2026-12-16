import * as THREE from 'three';
import { surfaceBounds, type SurfaceBounds } from '../tiles/surfaceGeometry.ts';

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

/** Use worker bounds for tile surfaces, with a local fallback for plain position buffers. */
export function plainSphere(geometry: THREE.BufferGeometry, bounds?: SurfaceBounds) {
  if (!bounds) {
    const attribute = geometry.getAttribute('position');
    if (attribute?.itemSize === 3 && !('isInterleavedBufferAttribute' in attribute)) {
      bounds = surfaceBounds(attribute.array);
    }
    if (!bounds) {
      geometry.computeBoundingSphere();
      return;
    }
  }
  const [x0, y0, z0, x1, y1, z1] = bounds.box;
  // Keep the extrema already found for the sphere. A flat tile's sphere
  // extends far above the ground and often reaches behind the camera.
  const box = geometry.boundingBox ?? (geometry.boundingBox = new THREE.Box3());
  box.min.set(x0, y0, z0);
  box.max.set(x1, y1, z1);
  const sphere = geometry.boundingSphere ?? (geometry.boundingSphere = new THREE.Sphere());
  box.getCenter(sphere.center);
  sphere.radius = bounds.radius;
  if (bounds.groundSpan) {
    geometry.userData.groundSpan = bounds.groundSpan;
    geometry.userData.baseSphere = sphere.clone();
  }
}
