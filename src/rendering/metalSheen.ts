import * as THREE from 'three';

/**
 * Polished metal without an environment map: the surface reflects an approximate city around it
 * (dark street below, a skyline, bright sky above, a band of light just over the horizon), tinted
 * by its own colour as metal is, and turning white at grazing angles (Fresnel). `amount` 0…1: how
 * much of its look is that reflection rather than its paint under the lights. `mirror` 0…1: how
 * much of the paint's own lit colour is taken away altogether, leaving the reflection and the
 * lamps' glints — 1 is chrome. `coat` 0…1: a clear lacquer over the paint, which reflects the
 * city in its own colours whatever the paint's: faintly face on, strongly at a glancing angle
 * (dark paint polished to a shine shows the sky more than itself).
 *
 * Works on Phong and Standard materials and chains with any shader patch already on them (armour
 * plates, the city haze, which is mixed in after this). The map camera folds its view into the
 * projection, so the eye is found from the inverse of the scene-to-clip matrix, as for the saucer.
 */
export function metalSheen<T extends THREE.Material>(material: T, amount: number, mirror = 0, coat = 0): T {
  if (amount <= 0 && coat <= 0) return material;
  const lit = material as unknown as { isMeshPhongMaterial?: boolean; isMeshStandardMaterial?: boolean };
  if (!lit.isMeshPhongMaterial && !lit.isMeshStandardMaterial) return material;
  const existing = material.userData.metalSheen as { value: number } | undefined;
  if (existing) {
    existing.value = amount;
    (material.userData.metalMirror as { value: number }).value = mirror;
    (material.userData.metalCoat as { value: number }).value = coat;
    return material;
  }
  const uniform = { value: amount }, mirrored = { value: mirror }, coated = { value: coat };
  material.userData.metalSheen = uniform;
  material.userData.metalMirror = mirrored;
  material.userData.metalCoat = coated;
  const prior = material.onBeforeCompile;
  const priorKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = function (shader, renderer) {
    prior.call(this, shader, renderer);
    if (shader.vertexShader.includes('vSheenEye')) return;
    shader.uniforms.uSheen = uniform;
    shader.uniforms.uSheenMirror = mirrored;
    shader.uniforms.uSheenCoat = coated;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSheenEye;')
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        {
          vec4 sheenLocal = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            sheenLocal = instanceMatrix * sheenLocal;
          #endif
          vec3 sheenAt = (modelMatrix * sheenLocal).xyz;
          vec4 sheenEye = inverse(projectionMatrix * viewMatrix) * vec4(0.0, 0.0, 1.0, 0.0);
          vSheenEye = abs(sheenEye.w) > 1e-7 ? sheenEye.xyz / sheenEye.w - sheenAt : -sheenEye.xyz;
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vSheenEye;
        uniform float uSheen;
        uniform float uSheenMirror;
        uniform float uSheenCoat;
        // the city as a polished surface sees it, by the direction of the reflected ray (y up)
        vec3 sheenCity(vec3 r) {
          float azimuth = atan(r.z, r.x);
          float skyline = 0.06 + 0.035 * cos(azimuth * 7.0) + 0.02 * cos(azimuth * 19.0);
          float sky = smoothstep(skyline - 0.03, skyline + 0.05, r.y);
          float street = 1.0 - smoothstep(0.02, 0.2, abs(r.y + 0.12));
          float glow = 1.0 - smoothstep(0.03, 0.16, abs(r.y - skyline - 0.12));
          vec3 ground = vec3(0.07, 0.075, 0.08) + vec3(0.1) * street;
          vec3 heaven = mix(vec3(0.62, 0.68, 0.76), vec3(0.88, 0.92, 0.98), smoothstep(0.2, 0.9, r.y));
          return mix(ground, heaven, sky) + vec3(0.55, 0.53, 0.5) * glow;
        }`)
      .replace('#include <opaque_fragment>', /* glsl */ `{
          vec3 sheenN = normalize(inverseTransformDirection(normal, viewMatrix));
          vec3 sheenV = normalize(vSheenEye);
          vec3 sheenR = reflect(-sheenV, sheenN);
          float sheenFacing = clamp(dot(sheenN, sheenV), 0.0, 1.0);
          float sheenFresnel = pow(1.0 - sheenFacing, 5.0);
          // metal: the reflection takes the paint's colour, going white toward the edges
          vec3 sheenTint = mix(diffuseColor.rgb, vec3(1.0), sheenFresnel * 0.85);
          vec3 sheenPaint = (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * uSheenMirror;
          outgoingLight = (outgoingLight - sheenPaint) * (1.0 - 0.45 * uSheen) + sheenCity(sheenR) * sheenTint * uSheen;
          // lacquer: as glass reflects, a few parts in a hundred face on
          outgoingLight += sheenCity(sheenR) * uSheenCoat * (0.045 + 0.955 * sheenFresnel);
        }
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => priorKey() + '|sheen';
  material.needsUpdate = true;
  return material;
}
