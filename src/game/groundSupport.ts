import { vehicleWidth } from './VehicleController.ts';
import { GRAVITY } from './units.ts';

export type GroundSample = { along: number; side: number; height: number };

/** The compressed roof rises gently from the ends and sides as a track rolls over it. */
export function tankWreckRise(along: number, side: number, length: number) {
  const inset = Math.min(length * 0.5 + 0.25 - Math.abs(along), vehicleWidth(length) * 0.5 + 0.25 - Math.abs(side));
  const t = Math.max(0, Math.min(1, inset / 0.78));
  return 0.78 * t * t * (3 - 2 * t);
}

/** A continuous surface from the bumpers and sides up to the roof. */
export function carStepRise(along: number, side: number, length: number, width: number, height: number) {
  const end = length / 2 + 0.25 - Math.abs(along);
  const flank = width / 2 + 0.15 - Math.abs(side);
  const t = Math.max(0, Math.min(1, end / 1.65, flank / 0.6));
  return height * t * t * (3 - 2 * t);
}

/** Losing a large support drop is a fall even at rest or at walking speed. */
export function leavesSupport(altitude: number, ground: number, velocity: number, dt: number, speed: number, ramp: boolean) {
  const predicted = altitude + velocity * dt - 0.5 * GRAVITY * dt * dt;
  return ground < predicted - 0.3 && (altitude - ground > 0.75 || speed > 5 || ramp);
}

/** Gravity for other vehicles, rather than snapping them to a new ground height. */
export function fallingVehicle(altitude: number, velocity: number, ground: number | null, dt: number) {
  if (ground == null) return { altitude, velocity, falling: false, landed: false };
  if (altitude - ground <= 0.3 && velocity >= 0) return { altitude: ground, velocity: 0, falling: false, landed: false };
  const next = altitude + velocity * dt - 0.5 * GRAVITY * dt * dt;
  if (next <= ground) return { altitude: ground, velocity: 0, falling: false, landed: true };
  return { altitude: next, velocity: velocity - GRAVITY * dt, falling: true, landed: false };
}

export type CarAxles = { front: number; rear: number; track: number };

/** Distances from the model origin in metres. The axles need not be
 * symmetric, especially on buses. Use estimates until the model loads. */
export function carAxles(length: number, tyres?: readonly { x: number; z: number }[]): CarAxles {
  let front = 0, rear = 0, width = 0;
  if (tyres) for (const { x, z } of tyres) {
    front = Math.max(front, z);
    rear = Math.max(rear, -z);
    width += Math.abs(x);
  }
  if (tyres && front && rear && width) return { front, rear, track: width / tyres.length };
  return { front: length * 0.29, rear: length * 0.29, track: 0.85 };
}

/** Four road heights at horizontal offsets from the centre. A missing tile or
 * a probe on a different storey cannot describe a continuous road. */
export function roadCarPose(center: number | null, { front, rear, track }: CarAxles,
  frontLeft: number | null, frontRight: number | null, rearLeft: number | null, rearRight: number | null) {
  if (center == null || frontLeft == null || frontRight == null || rearLeft == null || rearRight == null) return null;
  const limit = Math.tan(0.42);
  if (Math.max(Math.abs(frontLeft - center), Math.abs(frontRight - center)) > Math.hypot(front, track) * limit ||
      Math.max(Math.abs(rearLeft - center), Math.abs(rearRight - center)) > Math.hypot(rear, track) * limit) return null;
  const grade = (frontLeft + frontRight - rearLeft - rearRight) / (2 * (front + rear));
  const cross = (frontLeft + rearLeft - frontRight - rearRight) / (4 * track);
  // Local +Z points forward, +X left. Roll is applied before pitch, so
  // the plane's cross slope is tan(roll) / cos(pitch).
  const pitch = Math.atan(grade);
  const roll = Math.atan(cross * Math.cos(pitch));
  if (Math.abs(pitch) > 0.42 || Math.abs(roll) > 0.42) return null;
  // Lift just enough to clear all four tyres and the belly on a crest.
  const altitude = Math.max(center,
    Math.max(frontLeft - track * cross, frontRight + track * cross) - front * grade,
    Math.max(rearLeft - track * cross, rearRight + track * cross) + rear * grade);
  return { altitude, pitch, roll, grade };
}

// Local +Z is forward and +X is left after the map heading transform.
export function supportAltitude(samples: GroundSample[], pitch: number, roll: number) {
  let minimum = -Infinity;
  for (const sample of samples) {
    const wheelRise = sample.along * Math.sin(pitch) - sample.side * Math.sin(roll) * Math.cos(pitch);
    minimum = Math.max(minimum, sample.height - wheelRise);
  }
  return minimum;
}
