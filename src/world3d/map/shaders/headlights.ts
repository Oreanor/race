import * as THREE from 'three';
import { JUDGMENT_DAY } from '../judgmentDay.ts';

const HEAD_COLOR = JUDGMENT_DAY.enabled
  ? JUDGMENT_DAY.lights.color.map((c) => c.toFixed(3)).join(', ')
  : '1.0, 0.92, 0.78';

export const MAX_HEADLIGHT_PAIRS = 3;
/** fires and blasts lighting the ground and walls (see glowLights) */
export const MAX_GLOWS = 4;

export type HeadlightUniforms = ReturnType<typeof headlightUniforms>;

export function headlightUniforms() {
  return {
    uHeadCount: { value: 0 },
    uHeadOn: { value: 0 },
    uHeadPos: { value: Array.from({ length: MAX_HEADLIGHT_PAIRS }, () => new THREE.Vector3()) },
    uHeadDir: { value: Array.from({ length: MAX_HEADLIGHT_PAIRS }, () => new THREE.Vector3(0, 0, -1)) },
    uHeadSide: { value: Array.from({ length: MAX_HEADLIGHT_PAIRS }, () => new THREE.Vector3()) },
    uHeadShape: { value: Array.from({ length: MAX_HEADLIGHT_PAIRS }, () => new THREE.Vector3(1, 1, 0)) },
    /** fire's light: scene xyz and reach (m), colour × strength (linear), how many */
    uGlowCount: { value: 0 },
    uGlowPos: { value: Array.from({ length: MAX_GLOWS }, () => new THREE.Vector4()) },
    uGlowColor: { value: Array.from({ length: MAX_GLOWS }, () => new THREE.Vector3()) },
  };
}

export function headlightShader(reach: number, fade: number, falloff: number) {
  return /* glsl */ `
uniform int uHeadCount;
uniform float uHeadOn;
uniform vec3 uHeadPos[${MAX_HEADLIGHT_PAIRS}];
uniform vec3 uHeadDir[${MAX_HEADLIGHT_PAIRS}];
uniform vec3 uHeadSide[${MAX_HEADLIGHT_PAIRS}];
// Range multiplier, brightness, and how narrow the cone is (0 for normal headlights).
uniform vec3 uHeadShape[${MAX_HEADLIGHT_PAIRS}];
uniform int uGlowCount;
uniform vec4 uGlowPos[${MAX_GLOWS}];
uniform vec3 uGlowColor[${MAX_GLOWS}];
// fires and blasts near by: round lights, falling off with distance, brighter on what faces them
vec3 fireGlow(vec3 world, vec3 n) {
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${MAX_GLOWS}; ++i) {
    if (i >= uGlowCount) break;
    vec3 d = uGlowPos[i].xyz - world;
    float metres = length(d), reach = uGlowPos[i].w;
    if (metres >= reach) continue;
    float fall = (1.0 - smoothstep(reach * 0.3, reach, metres)) / (1.0 + metres * metres * 0.03);
    sum += uGlowColor[i] * fall * clamp(dot(n, d / max(metres, 0.001)) * 0.8 + 0.2, 0.0, 1.0);
  }
  return sum;
}
float headBeam(vec3 world, vec3 n, vec3 lamp, vec3 direction, vec3 side, vec3 shape) {
  vec3 d = world - lamp;
  float metres = length(d);
  float dist = metres / shape.x;
  if (dist >= ${reach.toFixed(1)}) return 0.0;
  vec3 l = d / max(metres, 0.001);
  float across = dot(l, side);
  float along = dot(l, direction);
  float cone = smoothstep(mix(0.86, 0.985, shape.z), mix(0.97, 0.997, shape.z), along - across * across * 0.35);
  float fall = (1.0 - smoothstep(${fade.toFixed(1)}, ${reach.toFixed(1)}, dist)) / (1.0 + dist * dist * ${falloff});
  return cone * fall * clamp(dot(n, -l) * 0.85 + 0.3, 0.0, 1.0);
}
vec3 headlight(vec3 world, vec3 n) {
  vec3 glow = uGlowCount > 0 ? fireGlow(world, n) : vec3(0.0);
  if (uHeadOn < 0.01) return glow;
  float light = 0.0;
  for (int i = 0; i < ${MAX_HEADLIGHT_PAIRS}; ++i) {
    if (i >= uHeadCount) break;
    vec3 direction = uHeadDir[i], shape = uHeadShape[i];
    vec3 side = normalize(cross(direction, vec3(0.0, 1.0, 0.0)));
    light += shape.y * (headBeam(world, n, uHeadPos[i] + uHeadSide[i], direction, side, shape)
                      + headBeam(world, n, uHeadPos[i] - uHeadSide[i], direction, side, shape));
  }
  return vec3(${HEAD_COLOR}) * light * 1.35 * uHeadOn + glow;
}
`;
}
