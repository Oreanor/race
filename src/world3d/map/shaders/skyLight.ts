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
};

/** One sky for everything drawn in the world: the host sets it each frame (map/sky.ts). */
export const skyUniforms: SkyUniforms = {
  uSkyZenith: { value: new THREE.Color(0.1, 0.3, 0.7) },
  uSkyGlow: { value: new THREE.Color(0, 0, 0) },
  uSkySun: { value: new THREE.Vector4(0, 1, 0, 7) },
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
vec3 skyLight(vec3 ray) {
  vec3 color = mix(uSkyZenith, pow(uFogColor, vec3(2.2)), exp(-max(ray.y, 0.0) * uSkySun.w));
  float s = max(dot(ray, uSkySun.xyz), 0.0);
  s *= s; s *= s; s *= s;
  float tight = s * s; tight *= tight;
  return color + uSkyGlow * (0.3 * s + 0.7 * tight);
}
`;
