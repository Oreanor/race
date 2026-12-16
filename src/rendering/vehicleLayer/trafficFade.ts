import * as THREE from 'three';

/** Opaque traffic keeps the same shader during and after its fade. */
export function useTrafficDither(material: THREE.Material) {
  if (material.transparent || !(material instanceof THREE.MeshStandardMaterial ||
    material instanceof THREE.MeshPhongMaterial || material instanceof THREE.MeshLambertMaterial ||
    material instanceof THREE.MeshBasicMaterial)) return false;
  if (!material.alphaHash) {
    material.alphaHash = true;
    material.needsUpdate = true;
  }
  return true;
}

/** Used for prewarming and for detail models arriving at full opacity. Never
 * restart the fade, change glass blending or modify shared beacon materials. */
export function primeTrafficFade(model: THREE.Object3D) {
  model.traverse(child => {
    if (!(child instanceof THREE.Mesh) || child.userData.beacon) return;
    if (Array.isArray(child.material)) {
      for (const material of child.material) useTrafficDither(material);
    } else useTrafficDither(child.material);
  });
}
