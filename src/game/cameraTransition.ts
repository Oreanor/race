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
const TAN_HALF_FOV = Math.tan(DEFAULT_FOV * Math.PI / 360);

/** Eye to map centre, in scene metres. */
export function chaseSlant(view: CameraView, height: number) {
  return height / (2 * TAN_HALF_FOV * 512 * 2 ** view.zoom * mercatorPerMeter(view.center[1]));
}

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
  ahead = 0,
): number {
  if (viewHeight < 1 || view.pitch < 25 || view.pitch > 88) return 0;
  const slant = chaseSlant(view, viewHeight);
  const pitch = view.pitch * Math.PI / 180;
  const back = Math.sin(pitch) * slant - ahead;
  const up = Math.cos(pitch) * slant;
  if (!(back > 3) || !(up > 1)) return 0;
  const bearing = view.bearing * Math.PI / 180;
  const east = -Math.sin(bearing);
  const north = -Math.cos(bearing);
  // The sight line starts at the vehicle. Taper the clearance towards it
  // and scale it down for close views to avoid lifting over small bumps.
  let deficit = 0;
  for (const t of EYE_SAMPLES) {
    const along = ahead + back * t;
    const ground = groundAt(offsetPosition(view.center, east * along, north * along));
    if (ground == null) continue;
    const clearance = Math.min(EYE_CLEARANCE, up * t * 0.5);
    deficit = Math.max(deficit, ground + clearance - (view.elevation + up * t));
  }
  return Math.max(0, Math.min(EYE_LIFT_MAX, deficit));
}

/** Rotate around the eye, keeping it at its current position plus any terrain lift. */
export function pivotChaseView(view: CameraView, slant: number, pitch: number, lift = 0): CameraView {
  const before = view.pitch * Math.PI / 180, after = pitch * Math.PI / 180;
  const along = slant * (Math.sin(after) - Math.sin(before));
  const bearing = view.bearing * Math.PI / 180;
  return {
    ...view, pitch,
    center: offsetPosition(view.center, Math.sin(bearing) * along, Math.cos(bearing) * along),
    elevation: view.elevation + lift + slant * (Math.cos(before) - Math.cos(after)),
  };
}
