/**
 * How a street prop goes down when a car hits it: below FLY_KMH it tips over,
 * pushed forward and aside (away from the car's path); from FLY_KMH up a light
 * prop breaks off its base and is thrown ahead of the car and aside, tumbling,
 * lands and skids to rest. Plain ballistics, no physics engine.
 * Directions are tile-local unit vectors (x east, z south), speeds in m/s.
 */

import { GRAVITY, kmhToMs } from '../../game/units.ts';
import { PROP_KIND } from '../tiles/propKind.ts';

export const FLY_KMH = 100;
/** lies almost flat, a bit propped (same as a toppled prop) */
export const LIE_ANGLE = Math.PI / 2 - 0.06;

export function canFly(kind: number): boolean {
  // trees have roots and riders (horse statues) are too heavy: they only tip
  return kind !== PROP_KIND.tree && kind !== PROP_KIND.rider;
}

/** How far and high a thrown prop goes, 1 = all the way: a bus shelter flies low and short, a dumpster a bit less far. */
export function heftOf(kind: number): number {
  return kind === PROP_KIND.shelter ? 0.45 : kind === PROP_KIND.dumpster ? 0.7 : 1;
}

/**
 * The direction it goes: the car's way, turned toward the side of the car's path
 * the prop stood on. `side` is +1 / -1 (left / right of the path, see raycastProps).
 * Faster hits push it more along the car, slower ones more aside.
 */
export function knockDirection(dirX: number, dirZ: number, side: number, speed: number, flying: boolean): [number, number] {
  // perpendicular toward the prop: side · (-dirZ, dirX)
  const px = -dirZ * side, pz = dirX * side;
  const aside = flying ? Math.max(0.16, 0.42 - speed * 0.004) : 0.55; // radians
  const c = Math.cos(aside), s = Math.sin(aside);
  const x = dirX * c + px * s, z = dirZ * c + pz * s;
  const len = Math.hypot(x, z) || 1;
  return [x / len, z / len];
}

export type Flight = {
  /** across the ground along the flight direction (m/s) */
  speedH: number;
  /** up (m/s) at launch */
  up: number;
  /** time in the air (s) */
  time: number;
  /** total tumble at landing (rad): lands lying, after whole turns */
  tumble: number;
  /** where it lands (m from the foot) */
  range: number;
  /** how far it skids after landing (m), and for how long (s) */
  skid: number;
  skidTime: number;
  /** the height of its middle above its foot standing, and lying */
  half: number;
  rest: number;
  /** the landing ground relative to its own foot (m, negative = lower) */
  drop: number;
};

/** Time to come down to `drop` (m, relative to launch) from `up` m/s. */
function airTime(up: number, drop: number) {
  const top = up * up / (2 * GRAVITY);
  const d = Math.min(drop, top * 0.9); // can't land on a hill higher than its arc
  return (up + Math.sqrt(up * up - 2 * GRAVITY * d)) / GRAVITY;
}

/**
 * Launch it: carried ahead at most of the car's speed, a kick aside is already in the
 * direction, up the faster the hit. `drop` is the landing ground relative to its foot;
 * `heft` (heftOf) shortens and lowers the throw of heavy things.
 */
export function planFlight(speed: number, height: number, rest: number, drop = 0, heft = 1): Flight {
  const v = Math.max(speed, kmhToMs(FLY_KMH));
  const speedH = Math.min(v * 0.8, 50) * heft;
  const up = (2.5 + v * 0.12) * Math.sqrt(heft);
  const time = airTime(up, drop);
  const spin = 3 + v * 0.12; // rad/s
  // thrown means tumbled: at least one whole turn before it lands lying
  const turns = Math.max(1, Math.round((spin * time - LIE_ANGLE) / (2 * Math.PI)));
  return {
    speedH, up, time,
    tumble: LIE_ANGLE + turns * 2 * Math.PI,
    range: speedH * time,
    skid: Math.min(10, speedH * 0.15),
    skidTime: 0.55,
    half: Math.max(0.2, height / 2),
    rest: Math.max(0.15, rest),
    drop: Math.min(drop, up * up / (2 * GRAVITY) * 0.9),
  };
}

/** Cut the flight short so it lands at `range` (a wall in the way). */
export function shortenFlight(f: Flight, range: number): Flight {
  if (range >= f.range) return f;
  const speedH = Math.max(0, range) / f.time;
  return { ...f, speedH, range: speedH * f.time, skid: Math.min(f.skid, 0.5) };
}

/**
 * Where it is `t` s after the hit: how far along (m), its middle's height above the
 * foot's ground (m), the tumble angle, and whether it has come to rest.
 */
export function flightPose(f: Flight, t: number): { along: number; y: number; angle: number; done: boolean } {
  if (t < f.time) {
    const k = t / f.time;
    const y = f.up * t - GRAVITY * t * t / 2;
    return { along: f.speedH * t, y: y + f.half + (f.rest - f.half) * k, angle: f.tumble * k, done: false };
  }
  const s = Math.min(1, (t - f.time) / f.skidTime);
  return { along: f.range + f.skid * (1 - (1 - s) * (1 - s)), y: f.drop + f.rest, angle: f.tumble, done: s >= 1 };
}
