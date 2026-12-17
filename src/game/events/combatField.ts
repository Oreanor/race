import { offsetPosition, type Position } from '../VehicleController.ts';

/** Combatants stand in a disk of about this diameter (m). */
export const FIELD_DIAMETER_M = 1000;
/** The player stays this far outside the near edge of that disk (m). */
export const FIELD_EDGE_M = 280;

/**
 * One spot in the disk ahead of the player. The disk's near edge is FIELD_EDGE_M
 * along `heading`, so whoever joins is outside the crossfire, looking at the fight.
 */
export function fieldSlot(origin: Position, heading: number, index: number, count: number): Position {
  const radius = FIELD_DIAMETER_M / 2;
  const n = Math.max(1, count);
  const cols = Math.max(1, Math.ceil(Math.sqrt(n)));
  const rows = Math.ceil(n / cols);
  const col = index % cols;
  const row = Math.floor(index / cols);
  const span = radius * 1.7;
  let side = (col - (cols - 1) / 2) * (cols > 1 ? span / (cols - 1) : 0);
  let forward = (row - (rows - 1) / 2) * (rows > 1 ? span / (rows - 1) : 0);
  const limit = radius * 0.92;
  const reach = Math.hypot(side, forward);
  if (reach > limit) {
    side *= limit / reach;
    forward *= limit / reach;
  }
  const center = radius + FIELD_EDGE_M;
  return offsetPosition(origin,
    Math.sin(heading) * (center + forward) + Math.cos(heading) * side,
    Math.cos(heading) * (center + forward) - Math.sin(heading) * side);
}

/**
 * The nearest place to `at` that is `open`, looked for in rings out to `reach` m. A side that would
 * stand in a river or the sea is put on its bank. Null if there is none (or no map there yet).
 */
export function nearestOpen(at: Position, heading: number, open: (p: Position) => boolean, reach = 1500): Position | null {
  if (open(at)) return at;
  for (let distance = 30; distance <= reach; distance *= 1.35) {
    for (let i = 0; i < 12; i++) {
      const angle = heading + i * Math.PI / 6;
      const p = offsetPosition(at, Math.sin(angle) * distance, Math.cos(angle) * distance);
      if (open(p)) return p;
    }
  }
  return null;
}
