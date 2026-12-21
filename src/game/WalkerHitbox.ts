import { DINO_GROWTH, DINO_ID, HUNTER_ID, POLICE_COPTER_ID, POLICE_COPTER_PIVOT, TANK_ID, TANK_SCALE, BATTLE_TANK_ID, BATTLE_TANK_SCALE } from './mech/MechSpec.ts';
import { LIZARD_ID, SPIDER_ID } from './Spider.ts';
import { FIGHTER_FIN_TIP_RISE, FIGHTER_FIN_TIP_SETBACK, FIGHTER_ID, FIGHTER_ROLL_AXIS, FIGHTER_WIDTH_SCALE, FIGHTER_WING_SETBACK } from './Fighter.ts';

type Vector = { e: number; n: number; u: number };
// The walker stands over eight metres tall. Both its arrival and combat bubbles fit this sphere.
export const MECH_SHIELD_HEIGHT = 4.1;
export const MECH_SHIELD_RADIUS = 5.4;

/** Entry into the dome along a unit ray, also used for a rocket's swept segment. */
export function shieldHitRay(origin: Vector, direction: Vector, _heading: number, min: number, max: number, padding: number) {
  const u = origin.u - MECH_SHIELD_HEIGHT;
  const along = -(origin.e * direction.e + origin.n * direction.n + u * direction.u);
  const radius = MECH_SHIELD_RADIUS + padding;
  const disc = along * along - (origin.e * origin.e + origin.n * origin.n + u * u - radius * radius);
  if (disc < 0) return null;
  const half = Math.sqrt(disc);
  const enter = Math.max(min, along - half);
  return enter <= max && along + half >= min ? enter : null;
}

// Center along and up, followed by width, height and length radii in the vehicle frame.
type Volume = readonly [number, number, number, number, number, number?];
const scaled = (size: number, parts: readonly Volume[]): Volume[] =>
  parts.map(([z, y, width, tall, length]) => [z * size, y * size, width * size, tall * size, length * size]);
const volumes: Record<string, readonly Volume[]> = {
  [SPIDER_ID]: [[0, 2.1, 4.65, 2.75, 5.2]],
  [LIZARD_ID]: [[0, 1.35, 2.3, 1.75, 2.75], [3.35, 1.2, 1.4, 1.15, 1.75], [-4.25, 0.85, 0.95, 1.05, 3.3]],
  [DINO_ID]: scaled(DINO_GROWTH, [[0, 13, 12, 13, 8.5], [0, 30, 11, 12, 9.5], [14, 36, 7.2, 8.8, 11], [-19, 13, 7, 8, 18]]),
  [TANK_ID]: scaled(TANK_SCALE, [[0, 1.35, 2.65, 1.35, 3.2], [0, 4.1, 2.35, 1.35, 1.8], [-0.5, 5.85, 2.3, 0.62, 1.25]]),
  // the hull over its tracks, the turret on it (its model's measures, scripts/battle-tank-glb.mjs)
  [BATTLE_TANK_ID]: scaled(BATTLE_TANK_SCALE, [[0, 0.87, 1.64, 0.87, 3.32], [-0.6, 2.22, 1.48, 0.56, 2.2]]),
  // Police helicopter. The origin is under the rotor, well ahead of the tail.
  [POLICE_COPTER_ID]: [[0.65, 1.38, 0.92, 1.03, 2.65], [-4.3, 1.85, 0.36, 0.36, 3.55], [-7.95, 1.77, 0.24, 1.49, 0.7]],
  // the Hunter: its hull and tail boom, the wings out to the rotor rings, the rings (scripts/copter-glb.mjs)
  [HUNTER_ID]: [[1.5, 3, 1.7, 1.35, 6.5], [-7.5, 3.1, 0.9, 0.9, 4], [-0.6, 2.9, 1.9, 0.4, 1.6, 3.2], [-0.6, 2.9, 1.9, 0.4, 1.6, -3.2],
    [0, 3.3, 1.65, 0.55, 1.65, 6.6], [0, 3.3, 1.65, 0.55, 1.65, -6.6]],
  [FIGHTER_ID]: ([
    [-2.7, 1.63, 1.83, 0.83, 4.48], [2.78, 1.77, 1.16, 1.33, 2.1], [6.11, 1.5, 0.46, 0.38, 1.38],
    ...[-1, 1].flatMap((side): Volume[] => [
      [-0.73 - FIGHTER_WING_SETBACK, 1.65, 0.72, 0.25, 2.83, side * 2.21],
      [-1.4 - FIGHTER_WING_SETBACK, 1.54, 0.63, 0.23, 1.95, side * 3.55],
      [-2.16 - FIGHTER_WING_SETBACK, 1.47, 0.55, 0.22, 0.88, side * 4.74],
      [-5.37, 1.63, 0.98, 0.22, 1.01, side * 2.28],
      [-5.1 - FIGHTER_FIN_TIP_SETBACK / 2, 3 + FIGHTER_FIN_TIP_RISE / 2, 0.6,
        1.35 + FIGHTER_FIN_TIP_RISE / 2, 1.15 + FIGHTER_FIN_TIP_SETBACK / 2, side * 1.88],
    ]),
  ] satisfies Volume[]).map(([z, y, width, tall, length, x = 0]): Volume =>
    [z, y, width * FIGHTER_WIDTH_SCALE, tall, length, x * FIGHTER_WIDTH_SCALE]),
};

/** The boxes of its hull that reach below `height` m, as seen from above: what a car meets on the ground. */
export function groundVolumes(id: string, height: number) {
  return (volumes[id] ?? []).filter(([, y, , tall]) => y - tall < height)
    .map(([z, y, width, tall, length, x = 0]) => ({ along: z, side: x, length: length * 2, width: width * 2, bottom: Math.max(0, y - tall), top: y + tall }));
}

export const hasWalkerHull = (id: string) => Boolean(volumes[id]);

function local(v: Vector, heading: number, pitch: number, roll: number, pivot: number) {
  const across = v.e * Math.cos(heading) - v.n * Math.sin(heading);
  const along = v.e * Math.sin(heading) + v.n * Math.cos(heading);
  const y = (v.u - pivot) * Math.cos(pitch) - along * Math.sin(pitch);
  return {
    x: across * Math.cos(roll) - y * Math.sin(roll),
    y: across * Math.sin(roll) + y * Math.cos(roll) + pivot,
    z: (v.u - pivot) * Math.sin(pitch) + along * Math.cos(pitch),
  };
}

export function walkerHitRay(id: string, origin: Vector, direction: Vector, heading: number, pitch: number, min: number, max: number, padding = 0, roll = 0) {
  const body = volumes[id];
  if (!body) return null;
  const o = local(origin, heading, pitch, roll, id === FIGHTER_ID ? FIGHTER_ROLL_AXIS : id === POLICE_COPTER_ID ? POLICE_COPTER_PIVOT : 0);
  const d = local(direction, heading, pitch, roll, 0);
  let first = Infinity;
  for (const [z, y, width, tall, length, x = 0] of body) {
    const offsets = [o.x - x, o.y - y, o.z - z];
    const directions = [d.x, d.y, d.z], radii = [width + padding, tall + padding, length + padding];
    let enter = min, leave = max;
    for (let i = 0; i < 3 && enter <= leave; i++) {
      const v = directions[i], p = offsets[i], r = radii[i];
      if (Math.abs(v) < 1e-8) {
        if (Math.abs(p) > r) enter = Infinity;
        continue;
      }
      const a = (-r - p) / v, b = (r - p) / v;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter <= leave) first = Math.min(first, enter);
  }
  return Number.isFinite(first) ? first : null;
}

export function walkerHullDistance(id: string, point: Vector, heading: number, pitch: number, roll = 0) {
  const p = local(point, heading, pitch, roll, id === FIGHTER_ID ? FIGHTER_ROLL_AXIS : id === POLICE_COPTER_ID ? POLICE_COPTER_PIVOT : 0);
  let nearest = Infinity;
  for (const [z, y, width, tall, length, x = 0] of volumes[id] ?? []) {
    nearest = Math.min(nearest, Math.hypot(Math.max(0, Math.abs(p.x - x) - width),
      Math.max(0, Math.abs(p.y - y) - tall), Math.max(0, Math.abs(p.z - z) - length)));
  }
  return nearest;
}
