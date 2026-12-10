import { eastNorth, metersBetween } from '../meters.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';

/** What a bot asks of the town to pick a spot: is there a wall between two places, and can it stand at one. */
export type TacticalWorld = { blocked: (from: Position, to: Position) => boolean; open: (at: Position) => boolean };

/** rings looked over round the bot (m) and how many ways round each */
const RINGS = [16, 30, 48, 70];
const WAYS = 12;
/** a spot is a corner if a step this far to either side of it sees what the spot does not (m) */
const PEEK = 7;

const candidates = (self: Position, facing: number) => RINGS.flatMap(radius => Array.from({ length: WAYS }, (_, i) => {
  const angle = facing + i * Math.PI * 2 / WAYS;
  return offsetPosition(self, Math.sin(angle) * radius, Math.cos(angle) * radius);
}));

/**
 * Somewhere near to get out of `threat`'s sight: behind a house, the nearer the better, and best
 * at its corner (a step to the side sees the threat again: to come back out from). Not through
 * the threat to get there. Null: nothing in reach hides it.
 */
export function coverFrom(self: Position, threat: Position, world: TacticalWorld): Position | null {
  const away = eastNorth(threat, self);
  const facing = Math.atan2(away.east, away.north);
  const gap = Math.hypot(away.east, away.north);
  let best: Position | null = null, bestScore = -Infinity;
  for (const spot of candidates(self, facing)) {
    // (not nearer the threat than it stands now, nor round behind it)
    if (metersBetween(spot, threat) < gap * 0.8) continue;
    if (!world.open(spot) || !world.blocked(spot, threat)) continue;
    const d = eastNorth(spot, threat);
    const side = Math.atan2(d.east, d.north) + Math.PI / 2;
    const corner = [1, -1].some(way => {
      const peek = offsetPosition(spot, Math.sin(side) * PEEK * way, Math.cos(side) * PEEK * way);
      return world.open(peek) && !world.blocked(peek, threat);
    });
    const score = -metersBetween(self, spot) + (corner ? 18 : 0) - (world.blocked(self, spot) ? 12 : 0);
    if (score > bestScore) { best = spot; bestScore = score; }
  }
  return best;
}

/**
 * Somewhere near with a clear line to `target`, about `standoff` m off it and inside `reach`:
 * the nearest such to `near` (the place the squad wants it, or where it stands), and rather one it
 * can go straight to than one round behind a house. Null: none.
 */
export function vantageOn(self: Position, target: Position, near: Position, standoff: number, reach: number, world: TacticalWorld): Position | null {
  const from = eastNorth(self, target);
  let best: Position | null = null, bestScore = -Infinity;
  const facing = Math.atan2(from.east, from.north);
  for (const spot of [near, ...candidates(near, facing), ...candidates(self, facing)]) {
    const range = metersBetween(spot, target);
    if (range > reach || range < standoff * 0.5) continue;
    if (!world.open(spot) || world.blocked(spot, target)) continue;
    const score = -metersBetween(near, spot) - Math.abs(range - standoff) * 0.5 - metersBetween(self, spot) * 0.25 - (world.blocked(self, spot) ? 45 : 0);
    if (score > bestScore) { best = spot; bestScore = score; }
  }
  return best;
}
