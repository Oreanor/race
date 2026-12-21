import * as THREE from 'three';
import { SUN_SHADOW, type ShadowUniforms } from '@/world3d/map/sunShadow';
import { snowCover } from '@/world3d/map/simpleLit';
import { SKY_LIGHT, skyUniforms } from '@/world3d/map/shaders/skyLight';
import { bindSheenSnow } from './metalSheen.ts';

type HazeUniforms = {
  uCameraPos: { value: THREE.Vector3 };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
} & Partial<ShadowUniforms & { uSun: { value: THREE.Vector3 } }>;

const fallback: HazeUniforms = {
  uCameraPos: { value: new THREE.Vector3() },
  uFogColor: { value: new THREE.Color() },
  uFogNear: { value: 1e9 },
  uFogFar: { value: 1e9 },
};

let haze: HazeUniforms | null = null;

/** Separate metre-space scenes share vehicle factories but have their own camera, fog and shadows. */
export const localSceneRenderers = new WeakSet<THREE.WebGLRenderer>();

/** The city's fog distances, shared with every hazed material. */
export function bindCityHaze(world: HazeUniforms) {
  haze = world;
  // what the cars' polish reflects lies under the same snow as the city
  bindSheenSnow(snowCover);
}

export function cityHazeUniforms() {
  return haze ?? fallback;
}

/**
 * The same fog as the city, measured from the camera in scene metres.
 * Mixed in linear light before the colour-space write, as the city's own shaders do
 * (`uFogColor` is sRGB): the frame is linear now, and a mix after the write put an sRGB
 * colour into it.
 *
 * With the city's sun shadow map bound too, a car in a building's shadow loses the direct light
 * (the sun and the rim that follows it), keeping the sky's.
 */
export function cityHaze<T extends THREE.Material>(material: T): T {
  if (!haze || material.userData.cityHaze) return material;
  const lit = (material as unknown as { isMeshPhongMaterial?: boolean; isMeshStandardMaterial?: boolean });
  if (!lit.isMeshPhongMaterial && !lit.isMeshStandardMaterial) return material;
  material.userData.cityHaze = true;
  const world = haze;
  const prior = material.onBeforeCompile;
  // A cached showroom car can acquire haze after its paint. Keep the existing
  // program key so glass, metal and individual liveries cannot share a shader.
  const priorKey = material.customProgramCacheKey === THREE.Material.prototype.customProgramCacheKey
    ? () => prior.toString() : material.customProgramCacheKey.bind(material);
  const patch = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    if (shader.vertexShader.includes('vHazeWorld')) return;
    shader.uniforms.uCameraPos = world.uCameraPos;
    shader.uniforms.uFogColor = world.uFogColor;
    Object.assign(shader.uniforms, skyUniforms);
    shader.uniforms.uFogNear = world.uFogNear;
    shader.uniforms.uFogFar = world.uFogFar;
    const shadowed = world.uShadowMap && world.uShadowMatrix && world.uShadowArea && world.uShadowParams && world.uSun;
    if (shadowed) {
      shader.uniforms.uSun = world.uSun!;
      shader.uniforms.uShadowMap = world.uShadowMap!;
      shader.uniforms.uShadowMatrix = world.uShadowMatrix!;
      shader.uniforms.uShadowArea = world.uShadowArea!;
      shader.uniforms.uShadowParams = world.uShadowParams!;
      // the sharp map round the car (left at its defaults, x 0, it is not read)
      if (world.uNearMap && world.uNearMatrix && world.uNearArea && world.uNearParams) {
        shader.uniforms.uNearMap = world.uNearMap;
        shader.uniforms.uNearMatrix = world.uNearMatrix;
        shader.uniforms.uNearArea = world.uNearArea;
        shader.uniforms.uNearParams = world.uNearParams;
      }
      // and the map of what moves (our car, the traffic): the same way
      if (world.uMoveMap && world.uMoveMatrix && world.uMoveArea && world.uMoveParams) {
        shader.uniforms.uMoveMap = world.uMoveMap;
        shader.uniforms.uMoveMatrix = world.uMoveMatrix;
        shader.uniforms.uMoveArea = world.uMoveArea;
        shader.uniforms.uMoveParams = world.uMoveParams;
      }
    }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeWorld;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vec4 hazePosition = vec4(transformed, 1.0);
        #ifdef USE_BATCHING
          hazePosition = batchingMatrix * hazePosition;
        #endif
        vHazeWorld = (modelMatrix * hazePosition).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeWorld;\nuniform vec3 uCameraPos;\nuniform vec3 uFogColor;\nuniform float uFogNear;\nuniform float uFogFar;\n' + SKY_LIGHT)
      .replace('#include <common>', shadowed ? `#include <common>
uniform vec3 uSun;
// how much of the sun reaches this point (1 in the open), for the patches that come after (metalSheen)
float citySunSeen = 1.0;
${SUN_SHADOW}` : '#include <common>')
      .replace('#include <lights_fragment_end>', shadowed ? `#include <lights_fragment_end>
        {
          float sunVis = sunShadow(vHazeWorld, normalize(inverseTransformDirection(normal, viewMatrix)));
          reflectedLight.directDiffuse *= sunVis;
          reflectedLight.directSpecular *= sunVis;
          citySunSeen = sunVis;
        }` : '#include <lights_fragment_end>')
      .replace('#include <tonemapping_fragment>', `float hazeAmt = smoothstep(uFogNear, uFogFar, distance(vHazeWorld, uCameraPos));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, skyLight(normalize(vHazeWorld - uCameraPos)), hazeAmt);
        #include <tonemapping_fragment>`);
  };
  material.onBeforeCompile = function (shader, renderer) {
    if (localSceneRenderers.has(renderer)) {
      prior.call(this, shader, renderer);
      return;
    }
    // A sheen put on before the haze (the built wheels, the layer's own parts) takes the eye and
    // the sun's shade from it when the haze goes first: without it the sheen inverted a 4×4
    // matrix on every vertex.
    const sheenFirst = Boolean(this.userData.metalSheen);
    if (!sheenFirst) prior.call(this, shader, renderer);
    patch(shader);
    if (sheenFirst) prior.call(this, shader, renderer);
  };
  const shadowKey = world.uShadowMap ? '|sun-shadow' : '';
  material.customProgramCacheKey = () => priorKey() + '|haze-linear' + shadowKey;
  material.needsUpdate = true;
  return material;
}

export function hazeObject(root: THREE.Object3D) {
  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of list) cityHaze(material);
  });
}
