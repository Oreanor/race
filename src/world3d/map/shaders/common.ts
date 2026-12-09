import * as THREE from 'three';
import { SUN_SHADOW } from '../sunShadow.ts';

/** bullet-hit windows the facade shader knows about at once */
export const MAX_SHOTS = 128;
/** burning windows the facade shader knows about at once (one fire call is enough) */
export const MAX_FIRES = 32;
/**
 * Light sources (lit windows, lamp heads) this many times as bright as they were tuned at
 * when the frame stopped at white: they now go past it, roll off in the tone curve and bloom.
 */
export const LIGHT_GLOW = 2;

export const COMMON = /* glsl */ `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
precision highp int;
#else
precision mediump float;
precision mediump int;
#endif
uniform vec3 uSun;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform float uNight;
uniform float uGlow;
// A light source's colour at its glow (uGlow): brighter, and deeper in hue by as much, since
// the tone curve whitens what is bright channel by channel (a warm window at twice the light
// would come out near white, not warm)
vec3 glowing(vec3 tone) { return pow(max(tone, vec3(0.0)), vec3(1.0 + 0.6 * (uGlow - 1.0))) * uGlow; }
uniform vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform vec3 uHeadSide;
uniform float uHeadOn;
uniform float uHeadRangeScale;
uniform float uHeadPower;
uniform float uHeadNarrow;
vec3 headBeam(vec3 world, vec3 n, vec3 lamp) {
  vec3 d = world - lamp;
  float metres = length(d);
  float dist = metres / uHeadRangeScale;
  if (dist > 42.0) return vec3(0.0);
  vec3 l = d / max(metres, 0.001);
  // a soft-edged cone, a bit wider across than up and down
  vec3 side = normalize(cross(uHeadDir, vec3(0.0, 1.0, 0.0)));
  float across = dot(l, side);
  float along = dot(l, uHeadDir);
  float cone = smoothstep(mix(0.86, 0.985, uHeadNarrow), mix(0.97, 0.997, uHeadNarrow), along - across * across * 0.35);
  float fall = 1.0 / (1.0 + dist * dist * 0.01) * smoothstep(42.0, 16.0, dist);
  float facing = clamp(dot(n, -l) * 0.85 + 0.3, 0.0, 1.0);
  return vec3(1.0, 0.92, 0.78) * cone * fall * facing;
}
// the car's two headlights, warm, fading with distance
vec3 headlight(vec3 world, vec3 n) {
  if (uHeadOn < 0.01) return vec3(0.0);
  return (headBeam(world, n, uHeadPos + uHeadSide) + headBeam(world, n, uHeadPos - uHeadSide)) * 1.35 * uHeadOn * uHeadPower;
}

uniform float uClock;
uniform float uClouds;
// precision-stable hash (avoids sin()*large patterns that break on some GPUs/drivers)
float hash2(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// smooth value noise, 0..1
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1.0, 0.0)), f.x), mix(hash2(i + vec2(0.0, 1.0)), hash2(i + vec2(1.0, 1.0)), f.x), f.y);
}
// the share of sunlight left under the clouds: big soft shadows drifting with the wind
float cloudSun(vec3 w) {
  if (uClouds < 0.01) return 1.0;
  vec2 p = w.xz / 260.0 + vec2(uClock * 0.012, uClock * 0.006);
  // light haze: one octave; heavier cover: a second for softer edges
  float c = uClouds < 0.35 ? vnoise(p) : vnoise(p) * 0.65 + vnoise(p * 2.3 + 7.1) * 0.35;
  return 1.0 - uClouds * 0.55 * smoothstep(0.5, 0.72, c);
}
${SUN_SHADOW}
// the share of sunlight reaching a point: under the clouds, out of the buildings' and trees' shadows
float sunLight(vec3 w, vec3 n) { return cloudSun(w) * sunShadow(w, n); }

uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
/** 0..1: new tiles ease in from fog colour so they don't pop onto empty ground */
uniform float uTileFade;
uniform vec3 uCameraPos;
vec3 toLinear(vec3 c) { return pow(c, vec3(2.2)); }
vec3 fogged(vec3 color, vec3 world) {
  float f = smoothstep(uFogNear, uFogFar, distance(world, uCameraPos));
  f = 1.0 - (1.0 - f) * uTileFade;
  return mix(color, toLinear(uFogColor), f);
}
`;

export function hex(value: string) {
  return new THREE.Color().setStyle(value, THREE.NoColorSpace);
}

export const AERIAL_DETAIL = /* glsl */ `
  uniform float uFlightDetail;
  float aerialDetail(float distanceToEye, float start, float end) {
    if (uFlightDetail < 0.02) return 0.0;
    float reach = mix(4.2, 1.0, uFlightDetail);
    return smoothstep(start * reach, end * reach, distanceToEye);
  }
`;

/**
 * Street light baked per tile (tiles/vegetationTile lampLight): the vertex passes
 * the tile-local position, the fragment reads the pool there. The map is set per
 * mesh just before it draws (WorldTiles.lampLit).
 */
export const LAMP_VERTEX = /* glsl */ `
  uniform float uTileSpan;
  varying vec2 vLampUv;
`;
export const LAMP_FRAGMENT = /* glsl */ `
  uniform sampler2D uLampMap;
  uniform vec3 uLampColor;
  uniform float uLampOn;
  varying vec2 vLampUv;
  vec3 lampLight() {
    if (uLampOn < 0.01) return vec3(0.0);
    return uLampColor * texture2D(uLampMap, vLampUv).r * uLampOn * 1.7;
  }
`;
/** a per-material slot for the tile's light map (filled before each mesh draws) */
export const lampMapUniform = () => ({ uLampMap: { value: null as THREE.Texture | null } });

