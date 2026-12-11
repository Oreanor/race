import * as THREE from 'three';

export const MAX_HEADLIGHT_PAIRS = 3;

export type HeadlightUniforms = ReturnType<typeof headlightUniforms>;

export function headlightUniforms() {
  return {
    uHeadCount: { value: 0 },
    uHeadOn: { value: 0 },
    uHeadPos: { value: Array.from({ length: MAX_HEADLIGHT_PAIRS }, () => new THREE.Vector3()) },
    uHeadDir: { value: Array.from({ length: MAX_HEADLIGHT_PAIRS }, () => new THREE.Vector3(0, 0, -1)) },
    uHeadSide: { value: Array.from({ length: MAX_HEADLIGHT_PAIRS }, () => new THREE.Vector3()) },
    uHeadShape: { value: Array.from({ length: MAX_HEADLIGHT_PAIRS }, () => new THREE.Vector3(1, 1, 0)) },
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
  if (uHeadOn < 0.01) return vec3(0.0);
  float light = 0.0;
  for (int i = 0; i < ${MAX_HEADLIGHT_PAIRS}; ++i) {
    if (i >= uHeadCount) break;
    vec3 direction = uHeadDir[i], shape = uHeadShape[i];
    vec3 side = normalize(cross(direction, vec3(0.0, 1.0, 0.0)));
    light += shape.y * (headBeam(world, n, uHeadPos[i] + uHeadSide[i], direction, side, shape)
                      + headBeam(world, n, uHeadPos[i] - uHeadSide[i], direction, side, shape));
  }
  return vec3(1.0, 0.92, 0.78) * light * 1.35 * uHeadOn;
}
`;
}
