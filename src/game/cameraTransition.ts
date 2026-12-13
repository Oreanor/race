import { DEFAULT_FOV, mercatorPerMeter } from '@/world3d/map/camera';
import { offsetPosition } from './VehicleController.ts';

export type CameraView = {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
  elevation: number;
};

/** Air under the chase eye, and the most the view will rise to keep it (m). */
const EYE_CLEARANCE = 16;
const EYE_LIFT_MAX = 140;
const EYE_SAMPLES = [0.42, 0.64, 0.82, 0.94, 1];

/** An angle in degrees as −180 … 180 (the same turn, the short way). */
export const wrapDegrees = (deg: number) => ((deg + 180) % 360 + 360) % 360 - 180;

/** Starts at the visible frame, with zero speed and acceleration at both ends. */
export function cameraTransition(from: CameraView, to: CameraView, progress: number): CameraView {
  const t = Math.max(0, Math.min(1, progress));
  const eased = t * t * t * (t * (t * 6 - 15) + 10);
  const mix = (a: number, b: number) => a + (b - a) * eased;
  const turn = wrapDegrees(to.bearing - from.bearing);
  return {
    center: [mix(from.center[0], to.center[0]), mix(from.center[1], to.center[1])],
    zoom: mix(from.zoom, to.zoom),
    // Stay above the vehicle longer, then tilt into the chase view.
    pitch: from.pitch + (to.pitch - from.pitch) * eased * (0.45 + 0.55 * eased),
    bearing: from.bearing + turn * eased,
    elevation: mix(from.elevation, to.elevation),
  };
}

/**
 * How far to raise a chase view so the eye stays above the slope behind it.
 * On a descent the eye sits well behind the vehicle and only a little above it,
 * so a mountain just crossed swallows the camera.
 */
export function chaseEyeLift(
  view: CameraView,
  viewHeight: number,
  groundAt: (at: [number, number]) => number | null,
): number {
  if (viewHeight < 1 || view.pitch < 25 || view.pitch > 88) return 0;
  const slant = viewHeight / (2 * Math.tan(DEFAULT_FOV * Math.PI / 360) * 512 * 2 ** view.zoom * mercatorPerMeter(view.center[1]));
  const pitch = view.pitch * Math.PI / 180;
  const back = Math.sin(pitch) * slant;
  const up = Math.cos(pitch) * slant;
  if (!(back > 3) || !(up > 1)) return 0;
  const bearing = view.bearing * Math.PI / 180;
  const east = -Math.sin(bearing);
  const north = -Math.cos(bearing);
  let deficit = 0;
  for (const t of EYE_SAMPLES) {
    const ground = groundAt(offsetPosition(view.center, east * back * t, north * back * t));
    if (ground == null) continue;
    deficit = Math.max(deficit, ground + EYE_CLEARANCE - (view.elevation + up * t));
  }
  return Math.max(0, Math.min(EYE_LIFT_MAX, deficit));
}
