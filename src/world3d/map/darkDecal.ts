import * as THREE from 'three';

/**
 * A dark see-through mark laid over the scene (a car's soft shadow, tyre marks, a bullet
 * hole, scorch) was tuned on the 8-bit sRGB canvas, where it was blended. The frame is linear
 * light now, and there the same alpha darkens far less: a 42% black shadow left 58% of the
 * encoded value, which is about 30% of the light under it, but in linear light it leaves 58%.
 * Raising the alpha to 1 − (1 − a)^2.2 makes it darken what is under it as much as before.
 */
export const decalAlpha = (alpha: number) => 1 - Math.pow(1 - alpha, 2.2);

export function darkDecal<T extends THREE.Material>(material: T): T {
  if (material.userData.darkDecal) return material;
  material.userData.darkDecal = true;
  const prior = material.onBeforeCompile;
  const priorKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = function (shader, renderer) {
    prior.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', `#include <opaque_fragment>
      gl_FragColor.a = 1.0 - pow(1.0 - clamp(gl_FragColor.a, 0.0, 1.0), 2.2);`);
  };
  material.customProgramCacheKey = () => priorKey() + '|dark-decal';
  material.needsUpdate = true;
  return material;
}
