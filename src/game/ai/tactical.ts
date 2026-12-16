import { eastNorth, metersBetween } from '../meters.ts';
import { offsetPosition, type Position } from '../VehicleController.ts';

/** What a bot asks of the town to pick a spot: is there a wall between two places, and can it stand at one. */
export type TacticalWorld = { blocked: (from: Position, to: Position) => boolean; open: (at: Position) => boolean };

/** One local leg around an obstruction. Prefer a complete way around, otherwise follow
 * the same side of the wall to its next corner. Longer journeys still use the road graph. */
export function detourAround(self: Position, goal: Position, side: number, world: TacticalWorld) {
  const d = eastNorth(self, goal);
  const heading = Math.atan2(d.east, d.north);
  let fallback: Position | null = null;
  for (const turn of [0.72, 1.15, Math.PI / 2, 1.95, 2.5]) {
    for (const sign of [side, -side]) {
      const h = heading + sign * turn;
      const at = (distance: number) => offsetPosition(self, Math.sin(h) * distance, Math.cos(h) * distance);
      const first = at(12);
      if (!world.open(first) || world.blocked(self, first)) continue;
      fallback ??= first;
      if (!world.blocked(first, goal)) return first;
      if (turn > Math.PI / 2) continue;
      const far = at(32);
      if (world.open(far) && !world.blocked(first, far) && !world.blocked(far, goal)) return far;
    }
  }
  return fallback;
}

/** Step along the arc around a visible opponent without giving up a clear view of it. */
export function moveAround(self: Position, target: Position, side: number, standoff: number, world: TacticalWorld) {
  const d = eastNorth(target, self);
  const distance = Math.hypot(d.east, d.north);
  // Restore distance lost by cutting across the chord on the last leg.
  const radius = Math.max(distance, Math.min(standoff + 1, distance + 12));
  const bearing = Math.atan2(d.east, d.north);
  for (const step of [1, -1, 0.5, -0.5]) {
    const h = bearing + side * step * Math.min(0.65, 18 / radius);
    const at = offsetPosition(target, Math.sin(h) * radius, Math.cos(h) * radius);
    if (world.open(at) && !world.blocked(self, at) && !world.blocked(at, target)) return at;
  }
  return null;
}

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
