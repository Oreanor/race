import * as THREE from 'three';

// The colour of the open sky in any direction. The sky itself is drawn with it, and so is the
// haze far houses and land go into: they dissolve into exactly what is behind them. With one
// haze colour all round the sky had to stay as pale as the horizon a long way up, or the last
// houses stood against the blue as white ghosts.

export type SkyUniforms = {
  /** the sky overhead, linear (the horizon is uFogColor) */
  uSkyZenith: { value: THREE.Color };
  /** light scattered round the sun (at night the moon), linear */
  uSkyGlow: { value: THREE.Color };
  /** toward the sun (at night the moon), scene axes; w: how fast the haze band thins upward */
  uSkySun: { value: THREE.Vector4 };
  /** how far under level the sky's own horizon stands: at the edge of the land (haze.ts, SkyEdge) */
  uSkyDip: { value: number };
  /** how the haze thickens from uFogNear to uFogFar (haze.ts, HazeShape): lift, most, land, even */
  uHaze: { value: THREE.Vector4 };
};

/** One sky for everything drawn in the world: the host sets it each frame (map/sky.ts). */
export const skyUniforms: SkyUniforms = {
  uSkyZenith: { value: new THREE.Color(0.1, 0.3, 0.7) },
  uSkyGlow: { value: new THREE.Color(0, 0, 0) },
  uSkySun: { value: new THREE.Vector4(0, 1, 0, 7) },
  uSkyDip: { value: 0 },
  uHaze: { value: new THREE.Vector4(0, 0, 0, 3) },
};

/** Half the width of the sun's disc, radians: three times the real one, to hold its own among the clouds. */
export const SUN_RADIUS = 0.0148;
/** Half the width of the moon's disc, radians. */
export const MOON_RADIUS = 0.025;

/**
 * The soft light round the sun and the moon, which the sky shows besides skyLight. Its uniforms are
 * the sky dome's (map/sky.ts): the clouds use it too, for what they let through of the sky behind.
 */
export const SKY_HALO = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunDisc;
uniform vec3 uMoonDir;
uniform vec3 uMoon;      // x how much it shows, y night, z its halo
vec3 skyHalo(vec3 ray) {
  float d = distance(ray, uSunDir), m = distance(ray, uMoonDir);
  return uSunDisc * (0.016 * exp(-d * 46.0) + 0.0032 * exp(-d * 11.0))
    + vec3(0.5, 0.66, 1.0) * uMoon.z * (0.1 * exp(-max(m - ${MOON_RADIUS}, 0.0) * 42.0) + 0.02 * exp(-m * 9.0));
}
// 1 over the sun's and the moon's discs and a little round them, 0 further off
float nearDisc(vec3 ray) {
  float d = distance(ray, uSunDir), m = distance(ray, uMoonDir);
  return max(step(0.0001, uSunDisc.r) * smoothstep(${(SUN_RADIUS * 4).toFixed(4)}, ${(SUN_RADIUS * 1.6).toFixed(4)}, d),
    step(0.0001, uMoon.x) * smoothstep(${(MOON_RADIUS * 3).toFixed(4)}, ${(MOON_RADIUS * 1.3).toFixed(4)}, m));
}
`;

/** Needs `uniform vec3 uFogColor` (sRGB) declared before it. `ray` is a unit vector from the eye. */
export const SKY_LIGHT = /* glsl */ `
uniform vec3 uSkyZenith;
uniform vec3 uSkyGlow;
uniform vec4 uSkySun;
uniform float uSkyDip;
// the direction in the sky that is seen along a ray: the whole sky stands lower than level
vec3 skyward(vec3 ray) { return normalize(vec3(ray.x, ray.y + uSkyDip, ray.z)); }
vec3 skyAt(vec3 dir) {
  vec3 color = mix(uSkyZenith, pow(uFogColor, vec3(2.2)), exp(-max(dir.y, 0.0) * uSkySun.w));
  float s = max(dot(dir, uSkySun.xyz), 0.0);
  s *= s; s *= s; s *= s;
  float tight = s * s; tight *= tight;
  return color + uSkyGlow * (0.3 * s + 0.7 * tight);
}
vec3 skyLight(vec3 ray) { return skyAt(skyward(ray)); }
`;

/** The share of haze in front of a point `far` m from the eye and `y` high (hazeShare of haze.ts). */
export const HAZE_SHARE = /* glsl */ `
uniform float uFogNear;
uniform float uFogFar;
uniform vec4 uHaze;
float hazeShare(float far, float y) {
  float from = uFogNear + clamp((y - uHaze.z) * uHaze.x, 0.0, uHaze.y);
  float t = clamp((far - from) / max(uFogFar - from, 1.0), 0.0, 1.0);
  return t * t * (uHaze.w - (uHaze.w - 1.0) * t);
}
`;

/** For what stands in the sky, in its vertex shader: where a direction of the sky is seen, and how deep. */
export const SKY_PLACE = /* glsl */ `
uniform vec3 uEye;
uniform float uSkyDip;
uniform float uSkyReach;
// the ray along which a direction of the sky is seen: skyward the other way round
vec3 skyPlace(vec3 dir) {
  float rise = uSkyDip * dir.y;
  return dir * (rise + sqrt(1.0 - uSkyDip * uSkyDip + rise * rise)) - vec3(0.0, uSkyDip, 0.0);
}
// The depth at which the haze has closed along a ray. Land further off is nothing but haze: the sky
// goes over it, else the last tiles would stand as a flat band before the sun and the stars.
float skyDepth(vec3 ray) {
  vec4 at = projectionMatrix * viewMatrix * vec4(uEye + ray * uSkyReach, 1.0);
  return clamp(at.z / at.w, 0.0, 0.999999);
}
`;
