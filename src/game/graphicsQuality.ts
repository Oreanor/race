import type { Quality } from './buildings/BuildingStyles.ts';

// The previous High is the desktop baseline. Keep existing players on the same
// picture until they explicitly opt in to the longer view.
export const QUALITY_VERSION = 2;
export const DEFAULT_QUALITY: Quality = 'medium';
export const BASE_REACH = 1000;

export function savedQuality(value: unknown, version: unknown): Quality {
  if (value === 'low') return 'low';
  return version === QUALITY_VERSION && value === 'high' ? 'high' : DEFAULT_QUALITY;
}

export function graphicsQuality(quality: Quality, dpr: number) {
  const high = quality === 'high', low = quality === 'low';
  return {
    // At 1x, High renders a slightly larger canvas for the browser to downsample.
    pixelRatio: low ? 0.85 : high ? Math.min(1.5, Math.max(1.15, dpr)) : Math.min(dpr, 1.25),
    bloom: !low,
    precise: !low,
    shadows: low ? 'off' as const : 'soft' as const,
    reach: low ? -400 : high ? 1750 : BASE_REACH,
    anisotropy: high ? 16 : 4,
  };
}
