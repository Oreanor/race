import type { ThreeMap } from '@/world3d/map/ThreeMap';
import { metersBetween } from '../meters.ts';

/** Widest the bar may grow (twice the compass disc). */
export const MAP_SCALE_MAX_PX = 104;

const NICE = [1, 2.5, 5] as const;

/** Largest 1 / 2.5 / 5 × 10ⁿ that still fits in `maxMeters`. */
export function niceScaleMeters(maxMeters: number) {
  if (!(maxMeters > 0) || !Number.isFinite(maxMeters)) return 1;
  const exp = Math.floor(Math.log10(maxMeters));
  for (let k = exp; k >= exp - 12; k--) {
    const pow = 10 ** k;
    for (let i = NICE.length - 1; i >= 0; i--) {
      const value = NICE[i] * pow;
      if (value <= maxMeters * (1 + 1e-9)) return value;
    }
  }
  return NICE[0] * 10 ** (exp - 1);
}

export function mapScaleBar(metersPerPixel: number, maxWidthPx = MAP_SCALE_MAX_PX) {
  const safeMpp = metersPerPixel > 0 && Number.isFinite(metersPerPixel) ? metersPerPixel : 1;
  const meters = niceScaleMeters(safeMpp * maxWidthPx);
  const widthPx = Math.min(maxWidthPx, meters / safeMpp);
  return { meters, widthPx };
}

/** Measure once at the map centre so the ruler and mission pins use the same ground distance. */
export function measureMapScale(map: ThreeMap) {
  const { width, height } = map.viewSize();
  if (width < 2 || height < 2) return null;
  const a = map.unproject([(width - MAP_SCALE_MAX_PX) / 2, height / 2]);
  const b = map.unproject([(width + MAP_SCALE_MAX_PX) / 2, height / 2]);
  const span = metersBetween([a.lng, a.lat], [b.lng, b.lat]);
  return mapScaleBar(span > 1e-6 ? span / MAP_SCALE_MAX_PX : 1 / Math.max(1e-9, map.camera.pixelsPerMeter));
}
