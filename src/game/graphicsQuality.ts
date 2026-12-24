import type { Quality } from './buildings/BuildingStyles.ts';

// The previous High is the desktop baseline. Keep existing players on the same
// picture until they explicitly opt in to the longer view.
export const QUALITY_VERSION = 2;
export const DEFAULT_QUALITY: Quality = 'medium';
export const BASE_REACH = 1000;

export type ShadowMapLook = { size: number; half: number; steps: number; reach: number };
export type ShadowLook = { wide: ShadowMapLook; near: ShadowMapLook; moving: ShadowMapLook; taps: 1 | 4 | 8 };

/** What High and Ultra draw that Medium does not have at all (0 or false: not compiled, no memory held). */
export type RichGraphics = {
  /** steps of a reflected ray over wet streets, water and car bodies */
  mirrorSteps: 0 | 12 | 20;
  /** reads round a pixel for ambient occlusion */
  occlusion: 0 | 8 | 16;
  /** the sun's shafts past roofs and crowns */
  shafts: boolean;
  /** how many times the glow is halved (0: Medium's single blur) */
  glowLevels: number;
  /** fires and blasts lighting the ground and walls at once */
  worldGlows: number;
  /** how far grass, flowers, stones and leaves stand round the eye (m), and how thick */
  groundCover: { radius: number; density: number };
  /** sills, flower boxes, pipes and vents on the houses within `reach` metres of the eye, `parts` at most */
  trim: { reach: number; parts: number };
  /** 0 the plain blast; 1 and 2: rolling smoke, embers that bounce, burning pieces, the air's shock */
  blast: 0 | 1 | 2;
  /** Chaos in the City: how many panels of its own walls a breaking house throws, and how many lie about at once */
  crumble: { hit: number; total: number };
};

export type GraphicsLook = {
  pixelRatio: number;
  bloom: boolean;
  precise: boolean;
  shadows: 'off' | 'soft';
  reach: number;
  anisotropy: number;
  /** Multiplies existing LOD, prop fade and road-detail distances. 1 keeps Medium. */
  lodScale: number;
  /** Full façade relief, in metres. Medium stays at 180. */
  facadeRelief: number;
  facadeKeep: number;
  facadeSwap: number;
  mappingScale: number;
  particleScale: number;
  debrisScale: number;
  carLodScale: number;
  residentMb: number;
  nearDetail: number;
  bloomDivisor: number;
  /** drawn whole however slow the frame is: the player picked this look and lowers it by hand */
  whole: boolean;
  /**
   * Four samples a pixel while the frame allows. Not on High: on a laptop's built-in graphics they
   * were a third of its frame (15 of 44 ms in a Manhattan street), more than everything that makes
   * High richer. Its edges are smoothed in the last pass, as Medium's are over a city.
   */
  multisample: boolean;
  /** bins, fences, vents and chimneys keep their full distances seen from the air */
  clutterAloft: boolean;
  shadow: ShadowLook;
  rich: RichGraphics;
};

const PLAIN: RichGraphics = { mirrorSteps: 0, occlusion: 0, shafts: false, glowLevels: 0, worldGlows: 4, groundCover: { radius: 0, density: 0 }, trim: { reach: 0, parts: 0 }, blast: 0, crumble: { hit: 0, total: 0 } };
const RICH_HIGH: RichGraphics = { mirrorSteps: 12, occlusion: 8, shafts: true, glowLevels: 5, worldGlows: 6, groundCover: { radius: 48, density: 0.5 }, trim: { reach: 90, parts: 9000 }, blast: 1, crumble: { hit: 70, total: 280 } };
const RICH_ULTRA: RichGraphics = { mirrorSteps: 20, occlusion: 16, shafts: true, glowLevels: 6, worldGlows: 8, groundCover: { radius: 85, density: 1 }, trim: { reach: 170, parts: 24000 }, blast: 2, crumble: { hit: 160, total: 700 } };

const SHADOW_MEDIUM: ShadowLook = {
  wide: { size: 3072, half: 340, steps: 6, reach: 1200 },
  near: { size: 2048, half: 45, steps: 0, reach: 500 },
  moving: { size: 3072, half: 100, steps: 0, reach: 600 },
  taps: 4,
};

const SHADOW_HIGH: ShadowLook = {
  wide: { size: 4096, half: 510, steps: 6, reach: 1600 },
  near: { size: 3072, half: 68, steps: 0, reach: 700 },
  moving: { size: 4096, half: 150, steps: 0, reach: 800 },
  taps: 4,
};

const SHADOW_ULTRA: ShadowLook = {
  wide: { size: 8192, half: 850, steps: 6, reach: 2400 },
  near: { size: 4096, half: 110, steps: 0, reach: 1100 },
  moving: { size: 6144, half: 250, steps: 0, reach: 1200 },
  taps: 8,
};

export function savedQuality(value: unknown, version: unknown): Quality {
  if (value === 'low') return 'low';
  if (version === QUALITY_VERSION && (value === 'high' || value === 'ultra')) return value;
  return DEFAULT_QUALITY;
}

export function graphicsQuality(quality: Quality, dpr: number): GraphicsLook {
  const low = quality === 'low', high = quality === 'high', ultra = quality === 'ultra';
  const rich = high || ultra;
  return {
    // At 1x, High and Ultra render a somewhat larger canvas for the browser to downsample. Not
    // more: at 2.5x the pixels alone took all of Ultra's budget, and the frame looked like Medium's.
    pixelRatio: low ? 0.85 : ultra ? Math.min(2, Math.max(1.5, dpr)) : high ? Math.min(1.5, Math.max(1.25, dpr)) : Math.min(dpr, 1.25),
    bloom: !low,
    precise: !low,
    shadows: low ? 'off' : 'soft',
    reach: low ? -400 : ultra ? 4000 : high ? 2200 : BASE_REACH,
    anisotropy: rich ? 16 : 4,
    lodScale: ultra ? 3.5 : high ? 2 : 1,
    facadeRelief: ultra ? 700 : high ? 360 : 180,
    facadeKeep: ultra ? 1200 : high ? 700 : 450,
    facadeSwap: ultra ? 1400 : high ? 850 : 550,
    mappingScale: ultra ? 3.2 : high ? 1.7 : 1,
    particleScale: ultra ? 3 : high ? 1.5 : 1,
    debrisScale: ultra ? 3 : high ? 1.5 : 1,
    carLodScale: ultra ? 3.25 : high ? 2 : 1,
    residentMb: ultra ? 1024 : high ? 576 : 384,
    nearDetail: ultra ? 3200 : high ? 1800 : 1250,
    bloomDivisor: rich ? 2 : 4,
    whole: rich,
    multisample: !high,
    clutterAloft: ultra,
    shadow: low || !rich ? SHADOW_MEDIUM : ultra ? SHADOW_ULTRA : SHADOW_HIGH,
    rich: ultra ? RICH_ULTRA : high ? RICH_HIGH : PLAIN,
  };
}
