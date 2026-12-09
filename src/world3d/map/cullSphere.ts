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

/**
 * geometry.computeBoundingSphere() for a plain position buffer, as three works it out (the
 * middle of the box, the farthest point from it) but in two bare loops over the array:
 * three reads every point through an accessor into a vector, up to 4 ms a mesh on the main
 * thread as a tile comes in.
 */
export function plainSphere(geometry: THREE.BufferGeometry) {
  const attribute = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  const p = attribute?.array;
  if (!attribute || !p || attribute.itemSize !== 3 || (attribute as unknown as { isInterleavedBufferAttribute?: boolean }).isInterleavedBufferAttribute || !p.length) {
    geometry.computeBoundingSphere();
    return;
  }
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5, cz = (z0 + z1) * 0.5;
  let far = 0;
  for (let i = 0; i < p.length; i += 3) {
    const dx = cx - p[i], dy = cy - p[i + 1], dz = cz - p[i + 2];
    const d = dx * dx + dy * dy + dz * dz;
    if (d > far) far = d;
  }
  const radius = Math.sqrt(far);
  if (!Number.isFinite(radius)) { geometry.computeBoundingSphere(); return; }
  const sphere = geometry.boundingSphere ?? (geometry.boundingSphere = new THREE.Sphere());
  sphere.center.set(cx, cy, cz);
  sphere.radius = radius;
}
