import * as THREE from 'three';

// What wet asphalt, water, polish and glass reflect on High and Ultra: the last frame, kept at
// half size with how far each of its pixels was from the eye. A surface walks its reflected ray
// through that picture (screen space reflections). The last frame rather than this one: a road
// can then read it while it is drawn, with its own light, wetness and slope to hand, and no
// second pass over the city. Medium has none of it: the code is not compiled in (SCREEN_MIRROR).

/** distance (m) the sky is written with: further than anything drawn, and inside a half float */
export const MIRROR_SKY = 60000;

/** Steps of a ray over the ground and water, and over a car body. 0: no reflections compiled in. */
export type MirrorSteps = 0 | 12 | 20;

const empty = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
empty.needsUpdate = true;

/** The ground cover's map from above (groundCover.ts), for others that want the street light at a place (facadeTrim.ts); no map: no light. */
export const coverMap = {
  uCoverMap: { value: null as THREE.Texture | null }, uCoverAt: { value: new THREE.Vector3(0, 0, 1) }, uCoverLevel: { value: 0 },
};

/** 1 on High and Ultra: walls close by show their relief and windows reflect the sky (facadeMaterial.ts) */
export const richWalls = { value: 0 };

export const mirrorUniforms = {
  /** rgb the last frame (linear), a the distance from the eye (m) */
  uMirrorMap: { value: empty as THREE.Texture },
  /** scene metres (as they are now) → the last frame's clip space */
  uMirrorClip: { value: new THREE.Matrix4() },
  /** the last frame's eye, in scene metres as they are now */
  uMirrorEye: { value: new THREE.Vector3() },
  /** 0 until there is a last frame to read */
  uMirrorOn: { value: 0 },
  /** how wet the streets look: x a film over all of the asphalt, y the puddles */
  uWet: { value: new THREE.Vector2() },
};

export function clearMirror() {
  mirrorUniforms.uMirrorMap.value = empty;
  mirrorUniforms.uMirrorOn.value = 0;
}

let steps: MirrorSteps = 0;
/** Reflections compiled into the materials made or relinked from here on. True when it changed. */
export function setMirrorSteps(next: MirrorSteps) {
  if (next === steps) return false;
  steps = next;
  return true;
}
export const mirrorSteps = () => steps;

/**
 * GLSL: `screenMirror(from, ray, blur)`: what the ray from a point (scene metres) meets in the
 * last frame: rgb, and in a how sure that is (0: off the picture or hidden behind something).
 * `blur` 0 … 6: how smeared (mip levels). `STEPS` has to be a constant.
 */
export const mirrorGlsl = (count: number) => /* glsl */ `
uniform sampler2D uMirrorMap;
uniform mat4 uMirrorClip;
uniform vec3 uMirrorEye;
uniform float uMirrorOn;
vec4 screenMirror(vec3 from, vec3 ray, float blur) {
  if (uMirrorOn < 0.5) return vec4(0.0);
  ivec2 size = textureSize(uMirrorMap, 0);
  // the first step moved about from pixel to pixel: bands become fine grain, and the blur eats that
  float start = 0.75 + 0.5 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float reach = 0.28 * start, before = 0.0;
  vec2 last = vec2(-1.0);
  float open = 0.0;
  // fire, lamps and beams have no distance of their own in the picture: what shines past white
  // along the ray's way is taken as light hanging there, and leaves its streak
  vec3 shining = vec3(0.0);
  for (int i = 0; i < ${count}; i++) {
    vec3 at = from + ray * reach;
    vec4 clip = uMirrorClip * vec4(at, 1.0);
    if (clip.w <= 0.0) break;
    vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
    if (uv.x <= 0.0 || uv.y <= 0.0 || uv.x >= 1.0 || uv.y >= 1.0) break;
    float seen = texelFetch(uMirrorMap, ivec2(uv * vec2(size)), 0).a;
    float mine = distance(at, uMirrorEye);
    last = uv;
    open = seen >= ${(MIRROR_SKY * 0.9).toFixed(1)} ? 1.0 : 0.0;
    float behind = mine - seen;
    if (behind < 0.0) shining = max(shining, min(max(textureLod(uMirrorMap, uv, 3.4 + 0.4 * blur).rgb - 0.8, 0.0) * 0.5, 1.1) * exp(-reach * 0.05));
    if (behind > 0.02 * reach) {
      // a thing is taken to be as thick as the step was long
      if (behind > (reach - before) * 1.25 + 0.4) { before = reach; reach *= ${count > 14 ? '1.42' : '1.62'}; open = 0.0; continue; }
      // halve the step down to where the ray went in
      float near = before, far = reach;
      for (int k = 0; k < 5; k++) {
        float middle = 0.5 * (near + far);
        vec3 p = from + ray * middle;
        vec4 c = uMirrorClip * vec4(p, 1.0);
        vec2 q = c.xy / max(c.w, 1e-4) * 0.5 + 0.5;
        if (distance(p, uMirrorEye) > texelFetch(uMirrorMap, ivec2(clamp(q, 0.0, 0.9999) * vec2(size)), 0).a) { far = middle; uv = q; }
        else near = middle;
      }
      vec2 edge = smoothstep(vec2(0.0), vec2(0.09), min(uv, 1.0 - uv));
      return vec4(max(textureLod(uMirrorMap, uv, blur).rgb, shining), edge.x * edge.y);
    }
    before = reach;
    reach *= ${count > 14 ? '1.42' : '1.62'};
  }
  // nothing in the way: the sky the ray ended up in, if it did
  if (open > 0.5) {
    vec2 edge = smoothstep(vec2(0.0), vec2(0.09), min(last, 1.0 - last));
    return vec4(max(textureLod(uMirrorMap, last, blur).rgb, shining), edge.x * edge.y);
  }
  float lit = max(shining.r, max(shining.g, shining.b));
  return lit > 0.01 ? vec4(shining, min(lit, 1.0)) : vec4(0.0);
}
`;

/**
 * GLSL for the ground and roads: `wetGround(color, world, slope, paved, grain)`. The film and the puddles
 * lie in the same places for everyone: they come from the world's own noise (`anchored`).
 */
export const wetGlsl = (count = 20) => /* glsl */ `
#ifdef SCREEN_MIRROR
${mirrorGlsl(count)}
uniform vec2 uWet;
vec3 wetGround(vec3 color, vec3 world, vec3 slope, float paved, vec4 grain) {
  if (paved <= 0.01 || uWet.x + uWet.y <= 0.01) return color;
  vec3 toEye = uCameraPos - world;
  float far = length(toEye);
  float near = 1.0 - smoothstep(110.0, 260.0, far);
  if (near <= 0.0) return color;
  toEye /= far;
  vec2 at = anchored(world.xz);
  // broad hollows, broken up by a finer noise at their edges
  float hollow = 0.62 * vnoise(at * 0.13) + 0.27 * vnoise(at * 0.41 + 7.3) + 0.11 * vnoise(at * 1.7);
  float puddle = smoothstep(0.575, 0.66, hollow) * uWet.y * smoothstep(0.985, 0.998, slope.y);
  float damp = smoothstep(0.38, 0.6, hollow);
  float film = uWet.x * (0.45 + 0.55 * damp);
  float wet = max(film, puddle) * paved * near;
  if (wet <= 0.01) return color;
  // the film follows the stones, a puddle lies flat
  vec2 tilt = (grain.gb - grain.ar) * 0.055 * (1.0 - puddle);
  vec3 n = normalize(slope + vec3(tilt.x, 0.0, tilt.y));
  vec3 ray = reflect(-toEye, n);
  ray.y = max(ray.y, 0.015);
  float graze = 1.0 - max(dot(n, toEye), 0.0);
  // more than water gives from above: the street is looked down on, and is meant to gleam
  float shine = mix(mix(0.15, 0.42, puddle), 1.0, graze * graze * graze);
  vec4 seen = screenMirror(world + vec3(0.0, 0.03, 0.0), normalize(ray), mix(2.6, 0.6, puddle));
  // what is not in the picture: the sky above the roofs, house fronts under them
  vec3 around = mix(uAmbient * 0.42 + uSunColor * 0.12, skyLight(ray), smoothstep(0.35, 0.8, ray.y));
  vec3 image = mix(around, seen.rgb, seen.a);
  // wet stone is darker: the light goes into the water and stays there
  float k = wet * min(shine, 0.9);
  return color * mix(1.0, mix(0.9, 0.8, puddle), wet) * (1.0 - k) + image * k * 1.35;
}
#endif
`;

/** Compile the reflections into these shaders, or take them out. They have to hold `mirrorUniforms`. */
export function defineMirror(materials: Iterable<THREE.ShaderMaterial>, on: boolean) {
  for (const material of materials) {
    if ('SCREEN_MIRROR' in material.defines === on) continue;
    if (on) material.defines.SCREEN_MIRROR = 1;
    else delete material.defines.SCREEN_MIRROR;
    material.needsUpdate = true;
  }
}
