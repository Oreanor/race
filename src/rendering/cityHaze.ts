import * as THREE from 'three';

type HazeUniforms = {
  uCameraPos: { value: THREE.Vector3 };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
};

const fallback: HazeUniforms = {
  uCameraPos: { value: new THREE.Vector3() },
  uFogColor: { value: new THREE.Color() },
  uFogNear: { value: 1e9 },
  uFogFar: { value: 1e9 },
};

let haze: HazeUniforms | null = null;

/** The city's fog distances, shared with every hazed material. */
export function bindCityHaze(world: HazeUniforms) {
  haze = world;
}

export function cityHazeUniforms() {
  return haze ?? fallback;
}

/**
 * The same fog as the city, measured from the camera in scene metres.
 * Mixed after the colour-space write, where `uFogColor` is already sRGB.
 */
export function cityHaze<T extends THREE.Material>(material: T): T {
  if (!haze || material.userData.cityHaze) return material;
  const lit = (material as unknown as { isMeshPhongMaterial?: boolean; isMeshStandardMaterial?: boolean });
  if (!lit.isMeshPhongMaterial && !lit.isMeshStandardMaterial) return material;
  material.userData.cityHaze = true;
  const world = haze;
  const prior = material.onBeforeCompile;
  const priorSource = prior.toString();
  material.onBeforeCompile = function (shader, renderer) {
    prior.call(this, shader, renderer);
    if (shader.vertexShader.includes('vHazeWorld')) return;
    shader.uniforms.uCameraPos = world.uCameraPos;
    shader.uniforms.uFogColor = world.uFogColor;
    shader.uniforms.uFogNear = world.uFogNear;
    shader.uniforms.uFogFar = world.uFogFar;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeWorld;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vHazeWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vHazeWorld;\nuniform vec3 uCameraPos;\nuniform vec3 uFogColor;\nuniform float uFogNear;\nuniform float uFogFar;')
      .replace('#include <dithering_fragment>', `float hazeAmt = smoothstep(uFogNear, uFogFar, distance(vHazeWorld, uCameraPos));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, hazeAmt);
        #include <dithering_fragment>`);
  };
  material.customProgramCacheKey = () => priorSource + '|haze';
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
