import * as THREE from 'three';
import { SUN_SHADOW } from '../sunShadow.ts';
import { headlightShader } from './headlights.ts';
import { JUDGMENT_DAY } from '../judgmentDay.ts';
import { SKY_LIGHT } from './skyLight.ts';

/** bullet-hit windows the facade shader knows about at once */
export const MAX_SHOTS = 128;
/** burning windows the facade shader knows about at once (one fire call is enough) */
export const MAX_FIRES = 32;
/** a burning window has blackened the wall above it for good after this long (s) */
export const FIRE_SOOT_S = 40;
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
// Reduce pigment only in moon/sky light. Lamps, headlights and fire still
// reveal the original paint, even on red tile and green grass.
vec3 moonSurface(vec3 pigment) {
  float grey = dot(pigment, vec3(0.2126, 0.7152, 0.0722));
  return mix(pigment, vec3(grey), uNight * ${(JUDGMENT_DAY.enabled ? JUDGMENT_DAY.night.surfaceDesaturation : 0).toFixed(3)});
}
uniform float uGlow;
// A light source's colour at its glow (uGlow): brighter, and deeper in hue by as much, since
// the tone curve whitens what is bright channel by channel (a warm window at twice the light
// would come out near white, not warm)
vec3 glowing(vec3 tone) { return pow(max(tone, vec3(0.0)), vec3(1.0 + 0.6 * (uGlow - 1.0))) * uGlow; }
${headlightShader(42, 16, 0.01)}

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
  // light haze: one octave; heavier cover brings in a second for softer edges, gradually
  float c = vnoise(p);
  float soft = smoothstep(0.25, 0.45, uClouds);
  if (soft > 0.0) c = mix(c, c * 0.65 + vnoise(p * 2.3 + 7.1) * 0.35, soft);
  return 1.0 - uClouds * 0.32 * smoothstep(0.5, 0.72, c);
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
${SKY_LIGHT}
// into the sky that is behind it, not into one colour: see skyLight
vec3 fogged(vec3 color, vec3 world) {
  float far = distance(world, uCameraPos);
  float f = 1.0 - (1.0 - smoothstep(uFogNear, uFogFar, far)) * uTileFade;
  return f > 0.0 ? mix(color, skyLight((world - uCameraPos) / max(far, 0.01)), f) : color;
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

