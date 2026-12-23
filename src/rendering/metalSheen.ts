import * as THREE from 'three';
import { JUDGMENT_DAY } from '../world3d/map/judgmentDay.ts';
import { mirrorGlsl, mirrorSteps, mirrorUniforms } from '../world3d/map/screenMirror.ts';

/** What keeps a part of a lacquered body matte (see metalSheen's `matte`). */
export type SheenMatte = {
  /** a point of the mesh (its own space) dotted with this is its height over the car's floor, m */
  floor: THREE.Vector4;
  /** up to this height (m) what is near black is rubber, not paint */
  top: number;
};

/** how much of the ground the surfaces reflect lies under snow (0 … 1); the city's own value once bound */
let snow: { value: number } = { value: 0 };

/** The snow cover the reflected ground follows (the world's uniform). */
export function bindSheenSnow(cover: { value: number }) {
  snow = cover;
}

/** every polished material made, to relink when the reflections of the street come or go */
const polished = new Set<WeakRef<THREE.Material>>();
/** High and Ultra switched on or off: what is polished takes the street's real picture, or loses it. */
export function refreshSheen() {
  for (const ref of polished) {
    const material = ref.deref();
    if (material) material.needsUpdate = true;
    else polished.delete(ref);
  }
}

/**
 * The scene's sky light at full day, as the car layer has it (VehicleLayer's hemisphere light
 * under ThreeMap.lightLayers at noon): the surroundings a surface reflects are as bright as the
 * sky light is against this, so they dim and take the sky's tint through dusk and the night.
 * Never brighter than by day (a showroom's stronger lamps leave the reflection as it was).
 */
const DAY_SKY = [1.31, 1.21, 1.1];
/** Face-on reflection. Clear lacquer lets more of the car's own colour through. (Uniforms: farCars measures the lacquer with them at 1.) */
const COAT_FACE = { value: 0.12 };
const CLEAR_FACE = { value: 0.075 };
/** how much of the paint's own light the lacquer takes where it reflects (the reflection shows on bright paint) */
export const COAT_COVER = 0.55;
/** the sun itself in the lacquer: a small spot far brighter than white, so it blooms */
const SUN_CORE = 9;
const SUN_TIGHT = 700;
/** the sky's glare round the sun, as the lacquer shows it: wide and soft */
const SUN_GLARE = 0.1;

/**
 * Polished metal without an environment map: the surface reflects an approximate city around it
 * (dark street below, a skyline, bright sky above, a band of light just over the horizon), tinted
 * by its own colour as metal is, and turning white at grazing angles (Fresnel). `amount` 0…1: how
 * much of its look is that reflection rather than its paint under the lights. `mirror` 0…1: how
 * much of the paint's own lit colour is taken away altogether, leaving the reflection and the
 * lamps' glints — 1 is chrome. `coat` 0…1: a clear lacquer over the paint, which reflects the
 * city in its own colours whatever the paint's: faintly face on, strongly at a glancing angle
 * (dark paint polished to a shine shows the sky more than itself), with the sun as a hot spot in
 * it. `matte`: the parts of a lacquered body that stay dull — tyres, which share the body's one
 * picture: near black and low on the car.
 *
 * That city is lit as the scene is: it follows the scene's sky light (the first hemisphere
 * light) down into the night, its sky and horizon band are brighter toward the sun than away
 * from it (a part turned from a low sun shows the dim side of the sky), and it lies under snow
 * when the ground does.
 *
 * Works on Phong and Standard materials and chains with any shader patch already on them (armour
 * plates, the city haze, which is mixed in after this). The map camera folds its view into the
 * projection, so the eye is found from the inverse of the scene-to-clip matrix, as for the saucer
 * — and the lights' own glints are given that eye too: three takes the view direction from the
 * view matrix, which there is the identity, and the glint sat where no one looked.
 */
export function metalSheen<T extends THREE.Material>(material: T, amount: number, mirror = 0, coat = 0, matte?: SheenMatte): T {
  if (amount <= 0 && coat <= 0) return material;
  const lit = material as unknown as { isMeshPhongMaterial?: boolean; isMeshStandardMaterial?: boolean };
  if (!lit.isMeshPhongMaterial && !lit.isMeshStandardMaterial) return material;
  const existing = material.userData.metalSheen as { value: number } | undefined;
  if (existing) {
    const reflected = material.userData.metalMirror as { value: number };
    if ((existing.value === 0 && reflected.value === 0) !== (amount === 0 && mirror === 0)) material.needsUpdate = true;
    existing.value = amount;
    reflected.value = mirror;
    (material.userData.metalCoat as { value: number }).value = coat;
    return material;
  }
  const uniform = { value: amount }, mirrored = { value: mirror }, coated = { value: coat };
  // Compile out the metal skyline and the extra point-light loop on bodies and glass.
  const lacquerOnly = () => uniform.value === 0 && mirrored.value === 0;
  const chrome = material.name === 'chrome';
  const floor = { value: matte?.floor ?? new THREE.Vector4() }, top = { value: matte?.top ?? 0 };
  material.userData.metalSheen = uniform;
  material.userData.metalMirror = mirrored;
  material.userData.metalCoat = coated;
  polished.add(new WeakRef(material));
  const prior = material.onBeforeCompile;
  const priorKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = function (shader, renderer) {
    prior.call(this, shader, renderer);
    if (shader.vertexShader.includes('vSheenEye')) return;
    const clear = lacquerOnly();
    // the street itself, from the last frame (High and Ultra; only where the city's haze gives the place)
    const seen = mirrorSteps() > 0 && shader.fragmentShader.includes('vHazeWorld');
    if (seen) Object.assign(shader.uniforms, mirrorUniforms);
    if (!clear) {
      shader.uniforms.uSheen = uniform;
      shader.uniforms.uSheenMirror = mirrored;
    }
    shader.uniforms.uSheenCoat = coated;
    shader.uniforms.uSheenFace = clear ? CLEAR_FACE : COAT_FACE;
    shader.uniforms.uSheenSnow = snow;
    if (matte) {
      shader.uniforms.uSheenFloor = floor;
      shader.uniforms.uSheenTop = top;
    }
    // the city haze, when it is on this material, has the eye in scene metres: no matrix inverted
    // on every vertex (a car is tens of thousands of them, and traffic is many cars)
    const eyeKnown = 'uCameraPos' in shader.uniforms;
    if (eyeKnown) shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uCameraPos;');
    // the city haze, when it is on this material, knows whether the sun reaches this point
    const sunSeen = shader.fragmentShader.includes('citySunSeen') ? 'citySunSeen' : '1.0';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vSheenEye;${matte ? '\nvarying float vSheenHeight;\nuniform vec4 uSheenFloor;' : ''}`)
      .replace('#include <project_vertex>', /* glsl */ `#include <project_vertex>
        {
          vec4 sheenLocal = vec4(transformed, 1.0);
          ${matte ? 'vSheenHeight = dot(uSheenFloor, sheenLocal);' : ''}
          #ifdef USE_INSTANCING
            sheenLocal = instanceMatrix * sheenLocal;
          #endif
          #ifdef USE_BATCHING
            sheenLocal = batchingMatrix * sheenLocal;
          #endif
          vec3 sheenAt = (modelMatrix * sheenLocal).xyz;
          ${eyeKnown ? 'vSheenEye = uCameraPos - sheenAt;' : `vec4 sheenEye = inverse(projectionMatrix * viewMatrix) * vec4(0.0, 0.0, 1.0, 0.0);
          vSheenEye = abs(sheenEye.w) > 1e-7 ? sheenEye.xyz / sheenEye.w - sheenAt : -sheenEye.xyz;`}
        }`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
        varying vec3 vSheenEye;
        uniform float uSheenCoat;
        uniform float uSheenFace;
        uniform float uSheenSnow;
        // how much of the lacquer this point has, for a surface of several finishes (farCars)
        #ifndef SHEEN_SHARE
          #define SHEEN_SHARE 1.0
        #endif
        ${matte ? 'varying float vSheenHeight;\nuniform float uSheenTop;' : ''}
        ${sunSide}
        ${seen ? mirrorGlsl(12) : ''}
        ${clear ? lacquerSky : metalSky}`)
      // the lights' glints from where the eye is (see above)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin
        .replace('normalize( vViewPosition )', 'normalize( mat3( viewMatrix ) * vSheenEye )'))
      .replace('#include <opaque_fragment>', /* glsl */ `{
          vec3 sheenRay = reflect(-geometryViewDir, normal);
          vec3 sheenR = inverseTransformDirection(sheenRay, viewMatrix);
          float grazing = 1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0);
          float grazing4 = pow4(grazing);
          // the surroundings are as bright as the scene's sky light, and of its tint
          vec3 sheenDay = vec3(1.0);
          #if NUM_HEMI_LIGHTS > 0
            sheenDay = min(hemisphereLights[0].skyColor / vec3(${DAY_SKY.map((v) => v.toFixed(3)).join(', ')}), vec3(1.0));
          #endif
          #if NUM_DIR_LIGHTS > 0
            vec3 sheenSun = inverseTransformDirection(directionalLights[0].direction, viewMatrix);
          #else
            vec3 sheenSun = vec3(0.0, 1.0, 0.0);
          #endif
          ${seen ? /* glsl */ `vec3 sheenOut = inverseTransformDirection(normal, viewMatrix);
          vec4 sheenStreetSeen = screenMirror(vHazeWorld + sheenOut * 0.12, sheenR, 1.6);
          sheenStreetSeen.a *= 0.85;` : ''}
          ${clear ? '' : metalReflection(chrome, seen)}
          if (uSheenCoat > 0.0) {
            float sheenCoat = uSheenCoat * SHEEN_SHARE * mix(uSheenFace, 1.0, grazing4);
            ${matte ? /* glsl */ `// rubber stays dull, and loses the lamps' glint as well
            float sheenDark = 1.0 - smoothstep(0.022, 0.06, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
            float sheenRubber = sheenDark * (1.0 - smoothstep(uSheenTop - 0.1, uSheenTop + 0.06, vSheenHeight));
            sheenCoat *= 1.0 - sheenRubber;
            outgoingLight -= reflectedLight.directSpecular * sheenRubber;` : ''}
            #ifdef USE_MAP
              // a burnt-out wreck (its picture darkened by the material's colour) has no lacquer left
              sheenCoat *= smoothstep(0.15, 0.6, max(diffuse.r, max(diffuse.g, diffuse.b)));
            #endif
            vec3 sheenSeen = ${clear ? 'sheenLacquer(sheenR, sheenSun)' : 'sheenStreet(sheenAround, sheenR, sheenSun)'} * sheenDay;
            ${seen ? 'sheenSeen = mix(sheenSeen, sheenStreetSeen.rgb, sheenStreetSeen.a);' : ''}
            #if NUM_DIR_LIGHTS > 0
              // the sun itself and the glare round it, where it is not behind a house
              float sheenToSun = max(dot(sheenR, sheenSun), 0.0);
              sheenSeen += directionalLights[0].color * ((${SUN_CORE.toFixed(1)} * pow(sheenToSun, ${SUN_TIGHT.toFixed(1)}) + ${SUN_GLARE.toFixed(2)} * pow(sheenToSun, 8.0) * step(0.0, sheenR.y)) * ${sunSeen});
            #endif
            outgoingLight = outgoingLight * (1.0 - ${COAT_COVER.toFixed(2)} * sheenCoat) + sheenSeen * sheenCoat;
          }
        }
        #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => priorKey() + (mirrorSteps() ? '|street' : '') + (lacquerOnly() ? '|lacquer' : '|sheen') + (matte ? '-matte' : '') + (chrome ? '-chrome' : '');
  material.needsUpdate = true;
  return material;
}

const sunSide = /* glsl */ `
  // The sky a surface reflects is lit by the sun: brightest round it, dimmer away from it, the
  // more so the lower the sun. At a high sun it is nearly even; at a low one the sky behind the
  // viewer's back is about half as bright, and the bright band over the horizon lies on the
  // sun's side. Overhead it evens out. x: the sky's brightness, y: the horizon band's.
  vec2 sheenSunSide(vec3 r, vec3 sun) {
    float low = 1.0 - smoothstep(0.15, 0.75, sun.y);
    float toward = 0.5 + 0.5 * dot(normalize(r.xz + vec2(1e-4)), normalize(sun.xz + vec2(1e-4)));
    float high = smoothstep(0.25, 0.95, r.y);
    return vec2(1.0 - low * (1.0 - toward) * mix(0.55, 0.3, high), mix(1.0, 0.2 + 0.8 * toward * toward, low));
  }
`;

const lacquerSky = /* glsl */ `
  // Paint and glass: broad silhouettes with a bright strip of sky above.
  // Two projections keep the roofline continuous as the car turns.
  vec3 sheenLacquer(vec3 r, vec3 sun) {
    float block = smoothstep(0.52, 0.61, abs(dot(r.xz, vec2(0.8, 0.6))));
    float tower = 1.0 - smoothstep(0.13, 0.19, abs(r.x + 0.32));
    float edge = r.y - (0.09 + 0.12 * block + 0.16 * tower);
    float width = max(0.018, 0.6 * fwidth(edge));
    float sky = smoothstep(-width, width, edge);
    // Fade the narrow rim once it is smaller than a pixel.
    float rim = 1.0 - smoothstep(0.0, 0.13, abs(edge - 0.045) + 0.4 * width);
    vec2 side = sheenSunSide(r, sun);
    vec3 heaven = mix(vec3(0.67, 0.77, 0.93), vec3(0.21, 0.32, 0.51), smoothstep(0.15, 0.95, r.y)) * side.x;
    heaven += vec3(1.16, 1.08, 0.96) * rim * side.y;
    float lit = max(-dot(r.xz, sun.xz), 0.0);
    vec3 wall = vec3(0.13, 0.15, 0.19) + vec3(0.38, 0.33, 0.26) * lit;
    vec3 ground = mix(vec3(0.065, 0.07, 0.08), vec3(0.5, 0.53, 0.58),
                      uSheenSnow * (0.35 + 0.65 * smoothstep(-0.7, -0.08, r.y)));
    return mix(mix(ground, wall, smoothstep(-0.22, 0.0, r.y)), heaven, sky);
  }
`;

/** The city in polished metal; it calls sunSide's function and reads uSheenSnow. */
export const metalCity = /* glsl */ `
  // the city as a polished surface sees it, by the direction of the reflected ray (y up)
  vec3 sheenCity(vec3 r, vec3 sun) {
    float azimuth = atan(r.z, r.x);
    float skyline = 0.06 + 0.035 * cos(azimuth * 7.0) + 0.02 * cos(azimuth * 19.0);
    float sky = smoothstep(skyline - 0.03, skyline + 0.05, r.y);
    float street = 1.0 - smoothstep(0.02, 0.2, abs(r.y + 0.12));
    float glow = 1.0 - smoothstep(0.03, 0.16, abs(r.y - skyline - 0.12));
    vec3 ground = vec3(0.07, 0.075, 0.08) + vec3(0.1) * street;
    // snow lies beside the street, not on it: brightest a little way off, toward the horizon
    ground = mix(ground, vec3(0.5, 0.53, 0.58), uSheenSnow * (0.35 + 0.65 * smoothstep(-0.7, -0.08, r.y)));
    // a real sky is palest low down and deepens toward the zenith (a white zenith lit every
    // upturned plate as if the sun were on it)
    vec2 side = sheenSunSide(r, sun);
    vec3 heaven = mix(vec3(0.68, 0.74, 0.82), vec3(0.42, 0.5, 0.62), smoothstep(0.2, 0.9, r.y)) * side.x;
    return mix(ground, heaven, sky) + vec3(0.55, 0.53, 0.5) * glow * side.y;
  }
`;

const metalSky = /* glsl */ `
  uniform float uSheen;
  uniform float uSheenMirror;
  ${metalCity}
  // Coated metal keeps its detailed skyline over the same base as the metal.
  vec3 sheenStreet(vec3 city, vec3 r, vec3 sun) {
    float tall = fract(sin(floor(atan(r.z, r.x) * 5.0) * 12.9898) * 43758.5453);
    float roof = 0.07 + 0.4 * tall * tall;
    float house = (1.0 - smoothstep(roof - 0.012, roof + 0.012, r.y)) * smoothstep(0.0, 0.03, r.y);
    float lit = max(dot(-normalize(r.xz + vec2(1e-4)), normalize(sun.xz + vec2(1e-4))), 0.0);
    return mix(city, mix(vec3(0.17, 0.18, 0.22), vec3(0.5, 0.47, 0.42), lit), house * 0.85);
  }
`;

/** What chrome makes of `sheenAround` along the ray `sheenR`. */
export const chromeWalls = /* glsl */ `// A vertical cylinder reflects a single elevation all the way around.
  // Give the street a few vertical walls and open gaps in the reflected azimuth.
  float wall = dot(sheenR.xz, vec2(0.8, 0.6));
  float width = clamp(0.55 * fwidth(wall), 0.025, 0.32);
  float shade = smoothstep(-width, width, wall + 0.32);
  float gap = 1.0 - smoothstep(0.05, 0.15 + width, abs(wall - 0.48));
  vec3 blocks = mix(vec3(0.035,0.043,0.06),vec3(0.72,0.78,0.86),shade);
  blocks = mix(blocks,vec3(1.45,1.49,1.54),gap);
  sheenAround = mix(sheenAround, blocks, 0.93 * (1.0 - smoothstep(0.67,0.95,abs(sheenR.y))));`;

const metalReflection = (chrome: boolean, seen: boolean) => /* glsl */ `
  vec3 sheenAround = sheenCity(sheenR, sheenSun);
  ${chrome ? chromeWalls : ''}
  outgoingLight -= (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * uSheenMirror;
  vec3 sheenTint = mix(diffuseColor.rgb, vec3(1.0), grazing4 * grazing * 0.85);
  outgoingLight = outgoingLight * (1.0 - 0.45 * uSheen) + ${seen ? 'mix(sheenAround * sheenDay, sheenStreetSeen.rgb, sheenStreetSeen.a)' : 'sheenAround * sheenDay'} * sheenTint * uSheen;
  #if NUM_POINT_LIGHTS > 0
  // fires near by (the point lights): seen in the polish as soft hot blots that slide over
  // the body as it turns, a sharper core inside a wide glow (no cube map: a lobe per light)
  vec3 sheenFire = vec3(0.0);
  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
    vec3 toFire = pointLights[i].position + vViewPosition;
    float fireD = length(toFire);
    float facing = max(dot(sheenRay, normalize(toFire)), 0.0);
    sheenFire += pointLights[i].color * getDistanceAttenuation(fireD, pointLights[i].distance, pointLights[i].decay)
      * (0.3 * pow(facing, 5.0) + 1.4 * pow(facing, 40.0));
  }
  outgoingLight += sheenFire * sheenTint * uSheen * ${JUDGMENT_DAY.fire.reflection.toFixed(2)};
  #endif
`;
