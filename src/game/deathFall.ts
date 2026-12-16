import { kmhToMs } from './units.ts';
import { DINO_ID, DRAGON_ID, MECH_ID, WORM_ID } from './mech/MechSpec.ts';
import { LIZARD_ID, SPIDER_ID } from './Spider.ts';
import { FIGHTER_ID } from './Fighter.ts';

/** A killing shot adds about this much speed. Walkers are slow, so 25 km/h is enough to matter.
 * A car already doing 100–200 km/h is only nudged aside by ~35 km/h. */
export const WALKER_SHOT_KMH = 25;
export const VEHICLE_SHOT_KMH = 35;

const WALKER_SHOT_MS = kmhToMs(WALKER_SHOT_KMH);
const VEHICLE_SHOT_MS = kmhToMs(VEHICLE_SHOT_KMH);

/**
 * Where a wreck is thrown. Movement comes first; the shot adds a smaller push
 * away from itself (`shotE`, `shotN` point from the shooter toward the target, any length).
 * A near-zero result means there was nothing to go on: the caller picks a direction at random.
 */
export function deathCourse(moveE: number, moveN: number, shotE: number, shotN: number, walker: boolean) {
  let e = moveE, n = moveN;
  const dist = Math.hypot(shotE, shotN);
  if (dist > 1e-3) {
    const kick = (walker ? WALKER_SHOT_MS : VEHICLE_SHOT_MS) / dist;
    e += shotE * kick;
    n += shotN * kick;
  }
  if (Math.hypot(e, n) < 0.45) return { e: 0, n: 0 };
  return { e, n };
}

/** How long to leave the fight up after the last enemy dies, so the fall and the blasts can be seen. */
export function deathWatchMs(carId: string) {
  if (carId === DRAGON_ID) return 4600;
  if (carId === DINO_ID) return 3000;
  if (carId === MECH_ID || carId === SPIDER_ID || carId === LIZARD_ID || carId === WORM_ID) return 2600;
  if (carId === FIGHTER_ID) return 2400;
  return 2000;
}
