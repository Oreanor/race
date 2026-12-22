import type { Quality } from './buildings/BuildingStyles.ts';

// The previous High is the desktop baseline. Keep existing players on the same
// picture until they explicitly opt in to the longer view.
export const QUALITY_VERSION = 2;
export const DEFAULT_QUALITY: Quality = 'medium';
export const BASE_REACH = 1000;

export type ShadowMapLook = { size: number; half: number; steps: number; reach: number };
export type ShadowLook = { wide: ShadowMapLook; near: ShadowMapLook; moving: ShadowMapLook; taps: 1 | 4 | 8 };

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
  shadow: ShadowLook;
};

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
    // At 1x, High and Ultra render a larger canvas for the browser to downsample.
    pixelRatio: low ? 0.85 : ultra ? Math.min(3, Math.max(2.5, dpr)) : high ? Math.min(1.75, Math.max(1.5, dpr)) : Math.min(dpr, 1.25),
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
    bloomDivisor: ultra ? 1 : 4,
    shadow: low || !rich ? SHADOW_MEDIUM : ultra ? SHADOW_ULTRA : SHADOW_HIGH,
  };
}
