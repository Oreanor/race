type Point = [number, number];

// What one player does to the world, for everybody else to see the same: marks on walls and the
// ground, shelter glass, charred trees, props knocked over, windows on fire (kept by the relay
// a while for whoever comes by later), and the shots and bursts that did it (shown once).

export type WorldDamage =
  | { kind: 'surface'; at: Point; altitude: number; normal: [number, number, number]; hole?: number; scorch?: number; wall?: true }
  | { kind: 'glass' | 'tree'; at: Point; tile: string; index: number }
  | { kind: 'prop'; at: Point; tile: string; index: number; direction: [number, number]; side: number; speed: number; cut?: number; force?: number };

export type WorldTrace = {
  kind: 'trace'; at: Point; altitude: number; end: Point; endAltitude: number; weapon: 'gun' | 'laser' | 'flame' | 'shell';
};
/** Time in milliseconds. Duration zero extinguishes a fire. Age is supplied by the relay. */
export type WorldFire = { kind: 'window-fire'; at: Point; altitude: number; duration: number; age?: number };
/** A rocket's or a fireball's burst where it struck (`fire`: a fireball's), from where it came. */
export type WorldBlast = {
  kind: 'blast'; at: Point; altitude: number; on: 'ground' | 'wall' | 'car' | 'air'; size: number; from: Point; fromAltitude: number; fire?: true;
};
export type WorldEffect = WorldTrace | WorldFire | WorldBlast;
export type WorldChange = WorldDamage | WorldEffect;

/**
 * How long the relay tells newcomers of what was done to the world (ms). Online, nothing stands up
 * again sooner: within this time everybody who comes by sees a lamp down, a pane gone, as it is.
 */
export const WORLD_KEEP_MS = 5 * 60_000;

/** What stays in the world (a newcomer is told of it too), not a flash that is over at once. */
export const lasting = (change: WorldChange): change is WorldDamage | WorldFire => change.kind !== 'trace' && change.kind !== 'blast';
/** Drawn by the vehicle layer (shots, bursts, window fires), not by the map's marks and props. */
export const isEffect = (change: WorldChange): change is WorldEffect =>
  change.kind === 'trace' || change.kind === 'blast' || change.kind === 'window-fire';

const within = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

export function readWorldDamage(value: unknown): WorldChange | undefined {
  if (!value || typeof value !== 'object') return;
  const damage = value as WorldChange;
  if (!Array.isArray(damage.at) || !within(damage.at[0], -180, 180) || !within(damage.at[1], -85.1, 85.1)) return;
  const at: Point = [damage.at[0], damage.at[1]];
  if (damage.kind === 'window-fire') {
    if (!within(damage.altitude, -1000, 20000) || !within(damage.duration, 0, 90_000)) return;
    return { kind: 'window-fire', at, altitude: damage.altitude, duration: damage.duration };
  }
  if (damage.kind === 'blast') {
    const { altitude, on, size, from, fromAltitude } = damage;
    if (!within(altitude, -1000, 20000) || !within(size, 0.1, 200) || !within(fromAltitude, -1000, 20000)
      || !Array.isArray(from) || !within(from[0], -180, 180) || !within(from[1], -85.1, 85.1)
      || (on !== 'ground' && on !== 'wall' && on !== 'car' && on !== 'air')) return;
    return { kind: 'blast', at, altitude, on, size, from: [from[0], from[1]], fromAltitude, fire: damage.fire === true ? true : undefined };
  }
  if (damage.kind === 'trace') {
    const { altitude, end, endAltitude, weapon } = damage;
    if (!Array.isArray(end) || !within(end[0], -180, 180) || !within(end[1], -85.1, 85.1)
      || !within(altitude, -1000, 20000) || !within(endAltitude, -1000, 20000)
      || (weapon !== 'gun' && weapon !== 'laser' && weapon !== 'flame' && weapon !== 'shell')) return;
    return { kind: 'trace', at, altitude, end: [end[0], end[1]], endAltitude, weapon };
  }
  if (damage.kind === 'surface') {
    const { altitude, normal, hole, scorch } = damage;
    if (!within(altitude, -1000, 20000) || !Array.isArray(normal)
      || !within(normal[0], -1, 1) || !within(normal[1], -1, 1) || !within(normal[2], -1, 1)
      || Math.hypot(...normal.slice(0, 3)) < 0.9) return;
    const size = within(hole, 0.01, 100) ? hole : undefined;
    const soot = within(scorch, 0.01, 200) ? scorch : undefined;
    if (size === undefined && soot === undefined) return;
    return { kind: 'surface', at, altitude, normal: [normal[0], normal[1], normal[2]], hole: size, scorch: soot,
      wall: damage.wall === true ? true : undefined };
  }
  if (damage.kind !== 'glass' && damage.kind !== 'tree' && damage.kind !== 'prop') return;
  const { tile, index } = damage;
  if (typeof tile !== 'string' || !/^\d{1,2}\/\d{1,7}\/\d{1,7}$/.test(tile) || !Number.isInteger(index) || !within(index, 0, 500_000)) return;
  if (damage.kind !== 'prop') return { kind: damage.kind, at, tile, index };
  const { direction, side, speed } = damage;
  if (!Array.isArray(direction) || !within(direction[0], -1, 1) || !within(direction[1], -1, 1)
    || !within(side, -1, 1) || !within(speed, 0, 200)) return;
  const cut = within(damage.cut, 0.15, 80) ? damage.cut : undefined;
  const force = within(damage.force, 0, 1) ? damage.force : undefined;
  return { kind: 'prop', at, tile, index, direction: [direction[0], direction[1]], side, speed,
    ...(cut != null ? { cut, force: force ?? 0.2 } : {}) };
}
