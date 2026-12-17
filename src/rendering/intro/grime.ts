import * as THREE from 'three';

/** How a fighter of the battle carries the fight on its skin. */
export type GrimeLook = {
  /** 0…1: how much dust settles on it and how much of its shine it loses */
  dust: number;
  /** up to this height over the ground (m, world) the dirt thrown up from the ground reaches */
  splash: number;
  /** mottle frequency in the mesh's own units: larger bodies take larger blotches */
  scale?: number;
  /** the ground's height under it (m, world) */
  ground?: number;
};

const DUST = new THREE.Color('#b3a185');

const vertex = /* glsl */ `
  vec4 grimeAt = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    grimeAt = instanceMatrix * grimeAt;
  #endif
  vGrimeLocal = grimeAt.xyz;
  vGrimeWorld = (modelMatrix * grimeAt).xyz;`;

const common = /* glsl */ `
varying vec3 vGrimeLocal;
varying vec3 vGrimeWorld;
uniform vec4 uGrime;
uniform vec4 uGrimeSoot;
uniform vec3 uGrimeColor;
float grimeHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float grimeNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(grimeHash(i), grimeHash(i + vec3(1, 0, 0)), f.x),
      mix(grimeHash(i + vec3(0, 1, 0)), grimeHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(grimeHash(i + vec3(0, 0, 1)), grimeHash(i + vec3(1, 0, 1)), f.x),
      mix(grimeHash(i + vec3(0, 1, 1)), grimeHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`;

// Dust lies on what faces up and on what is close to the ground, in blotches
// rather than as an even film. It takes the gloss with it.
const surface = /* glsl */ `
  vec3 grimeUp = inverseTransformDirection(normal, viewMatrix);
  vec3 grimeP = vGrimeLocal * uGrime.w;
  float grimeMottle = 0.55 * grimeNoise(grimeP) + 0.3 * grimeNoise(grimeP * 2.3 + 7.1) + 0.15 * grimeNoise(grimeP * 5.1 - 3.3);
  float grimeGrain = grimeNoise(grimeP * 11.0);
  float grimeTop = smoothstep(-0.15, 0.9, grimeUp.y);
  float grimeLow = 1.0 - smoothstep(0.0, max(uGrime.y, 0.01), vGrimeWorld.y - uGrime.z);
  float grimeCover = 0.38 + 0.5 * grimeTop + 0.7 * grimeLow * grimeLow;
  float grimeDust = uGrime.x * clamp(grimeCover * smoothstep(0.2, 0.75, grimeMottle + 0.2 * grimeGrain), 0.0, 1.0);
  grimeDust = min(grimeDust, 0.86);
  float grimeSoot = 0.0;
  if (uGrimeSoot.w > 0.0) {
    vec3 grimeFrom = (vGrimeLocal - uGrimeSoot.xyz) * vec3(1.0, 0.7, 0.8);
    grimeSoot = 1.0 - smoothstep(0.2, 1.0, length(grimeFrom) / uGrimeSoot.w * (0.75 + 0.5 * grimeMottle));
  }
  float grimeMatte = clamp(max(max(grimeDust, grimeSoot), uGrime.x * (0.45 + 0.35 * grimeMottle)), 0.0, 1.0);
  diffuseColor.rgb = mix(diffuseColor.rgb, uGrimeColor * (0.8 + 0.35 * grimeGrain), grimeDust);
  diffuseColor.rgb *= 1.0 - 0.88 * grimeSoot;
  diffuseColor.a = mix(diffuseColor.a, 1.0, 0.6 * grimeDust);`;

/** The finish the light sees takes the dust: no hard glint, no polish. */
const phongMatte = /* glsl */ `
  specularStrength *= 1.0 - 0.92 * grimeMatte;`;
const phongShine = /* glsl */ `
  material.specularShininess = mix(material.specularShininess, 6.0, grimeMatte);`;
const physicalMatte = /* glsl */ `
  roughnessFactor = mix(roughnessFactor, 1.0, grimeMatte);
  metalnessFactor *= 1.0 - 0.8 * grimeMatte;`;

// The reflections other patches add after the lights (sheen, the dusk sky)
// fade where dust and soot cover the plate.
const plain = (physical: boolean) => /* glsl */ `{
    vec3 grimePlain = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse +
      reflectedLight.directSpecular + reflectedLight.indirectSpecular + totalEmissiveRadiance;
    outgoingLight = mix(outgoingLight, grimePlain, ${physical ? '0.7' : '0.9'} * grimeMatte);
  }
  #include <opaque_fragment>`;

/**
 * Dust from the fight on every lit plate under `root`. Chains with the patches the
 * materials already carry. The materials must be the intro's own: the returned
 * uniforms drive all of them at once.
 */
export function grime(root: THREE.Object3D, look: GrimeLook) {
  const uniforms = {
    uGrime: { value: new THREE.Vector4(look.dust, look.splash, look.ground ?? 0, look.scale ?? 1.1) },
    uGrimeSoot: { value: new THREE.Vector4(0, 0, 0, 0) },
    uGrimeColor: { value: DUST },
  };
  const seen = new Set<THREE.Material>();
  root.traverse(part => {
    if (!(part instanceof THREE.Mesh)) return;
    for (const mat of Array.isArray(part.material) ? part.material : [part.material]) {
      const physical = mat instanceof THREE.MeshStandardMaterial;
      if (!(physical || mat instanceof THREE.MeshPhongMaterial) || seen.has(mat)) continue;
      seen.add(mat);
      const before = mat.onBeforeCompile, key = mat.customProgramCacheKey();
      mat.customProgramCacheKey = () => key + '|grime';
      mat.onBeforeCompile = function (shader, renderer) {
        before.call(this, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        const lights = physical ? '#include <lights_physical_fragment>' : '#include <lights_phong_fragment>';
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nvarying vec3 vGrimeLocal;\nvarying vec3 vGrimeWorld;')
          .replace('#include <project_vertex>', '#include <project_vertex>\n' + vertex);
        shader.fragmentShader = shader.fragmentShader
          .replace('#include <common>', '#include <common>\n' + common)
          .replace(lights, surface + (physical ? physicalMatte : phongMatte) + '\n' + lights + (physical ? '' : phongShine))
          .replace('#include <opaque_fragment>', plain(physical));
      };
      mat.needsUpdate = true;
    }
  });
  return {
    /** 0…1, as `dust` above */
    set dust(value: number) { uniforms.uGrime.value.x = value; },
    /** Char round a point of the meshes' own space, out to `radius`; 0 for none. */
    soot(at: THREE.Vector3, radius: number) { uniforms.uGrimeSoot.value.set(at.x, at.y, at.z, radius); },
    /** Height of the ground under it, m (world). */
    set ground(value: number) { uniforms.uGrime.value.z = value; },
  };
}
