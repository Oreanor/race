// "Judgment Day": the night look of the early-90s action films. A cold steel-blue moon as the
// key, a weak grey-blue sky fill and near-black shadows; the warm side of every robot comes from
// fires and blasts near it (pooled point lights), never from a blue wash over the picture.
// Everything here is a look, not game logic: tune it freely.

export type RGB = [number, number, number];

export const JUDGMENT_DAY = {
  name: 'Judgment Day',
  /** off: the night as it was before (real moon, plain grade) */
  enabled: true,

  moon: {
    /** the moonlight's colour (sRGB) */
    color: '#497DBB',
    /** its strength at a full, high moon (× the colour, linear) */
    strength: 0.95,
    /** never weaker than this share of it, whatever the phase and height: the films always have a moon */
    floor: 0.7,
    /**
     * The moonlight comes from at least this high (sine of the elevation), from the real moon's side,
     * while the moon itself is low or down: the films always have a moon to light them.
     * The /mech-check stand puts its moonlight here too.
     */
    height: 0.42,
  },

  night: {
    /** the sky's fill on everything at full night (linear): weak, grey-blue, leaves the shadows deep */
    ambient: [0.037, 0.063, 0.116] as RGB,
    surfaceDesaturation: 0.64,
    /** the night haze and sky toward the horizon (sRGB): cold grey-blue, not navy */
    fog: '#223659',
    /** how far the haze takes that colour at full night */
    fogShare: 0.8,
    /** the car layer's sky light against its day strength at full night (the rest from the moon and fires) */
    vehicleFill: 0.1,
    rim: 0.16,
  },

  metal: {
    steel: { metalness: 0.88, roughness: 0.28 },
    chrome: { metalness: 0.97, roughness: 0.22 },
    joint: { metalness: 0.48, roughness: 0.59 },
    environment: 0.9,
    // The texture contains baked shadows. Recover silver on the exposed plates.
    plateLift: 0.55,
    // Switch finishes once during dusk, before the moon reaches full strength.
    onset: 0.65,
  },

  /**
   * Headlights and street lamps (linear). Blue leads and green stays under it, so a pool is
   * light blue on its own and does not turn green where it meets the night.
   */
  lights: {
    color: [0.74, 0.88, 1.04] as RGB,
  },

  grade: {
    // Display-space channel ratios at equal luminance in shadows. No black lift.
    shadowTint: [0.45, 0.96, 1.78] as RGB,
    shadowMix: 0.84,
    /**
     * Bright pools, after the tone map has pushed them toward white: how far they are taken
     * toward `lights` (0 leaves the lamp its own colour, 1 is a flat blue). Short of 1, so a
     * headlight stays a light and not a dyed disc.
     */
    poolMix: 0.48,
    /** at full night: added contrast, saturation taken away (0 … 1) */
    contrast: 0.055,
    desaturate: 0.15,
    /** film grain, in 8-bit steps either way (0 off) */
    grain: 1.6,
    /** bloom at night: its strength on top of the day's and how far the threshold drops */
    bloomNight: 0.09,
    thresholdNight: 0.02,
  },

  jets: {
    color: [1, 0.026, 0.006] as RGB,
    idleCandela: 3,
    thrustCandela: 15,
    idleRange: 3.4,
    thrustRange: 4.2,
    rimIdle: 1.3,
    rimThrust: 3.2,
  },

  fire: {
    /** point lights in the car layer (robots, cars): fixed, so no shader recompiles */
    vehicleLights: 4,
    /** lights the ground and walls get on Medium (High and Ultra: rich.worldGlows, ≤ MAX_GLOWS in the world shaders) */
    worldLights: 4,
    /** a steady fire's colour (linear, its own brightness is the strength) */
    color: [1.0, 0.21, 0.035] as RGB,
    /** reach of a fire of strength 1 (m) */
    range: 16,
    /** flicker: how deep (0 … 1) and how fast (Hz, roughly) */
    flicker: 0.17,
    flickerRate: 9,
    /** point light candela per unit of strength in the car layer */
    candela: 60,
    /** brightness on the ground and walls per unit of strength */
    worldGain: 1.1,
    /** the blurred flame seen in chrome and polish: its strength (0 off) */
    reflection: 0.9,
    /** blast lights merge with others closer than this (m) */
    merge: 4,
  },

  blast: {
    /** how long a blast lights its surroundings (ms, at size 1) */
    ms: 950,
    /** its strength at the flash, × the blast's size */
    strength: 3.2,
    /** reach (m) × size, at the flash */
    range: 14,
    /** white-yellow flash → orange → red, with the share of the life each colour is reached at */
    flash: [1.0, 0.86, 0.6] as RGB,
    orange: [1.0, 0.42, 0.08] as RGB,
    red: [0.75, 0.1, 0.02] as RGB,
    orangeAt: 0.12,
    redAt: 0.55,
  },
};

export type JudgmentDay = typeof JUDGMENT_DAY;
