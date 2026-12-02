import type { Enu } from './WorldParticles.ts';

export const HOSE_GRAVITY = 9.8;
const SPEED = 26;

export type HosePath = { from: Enu; velocity: Enu; duration: number; impact: Enu };

export function hosePoint(from: Enu, velocity: Enu, seconds: number): Enu {
  return {
    e: from.e + velocity.e * seconds,
    n: from.n + velocity.n * seconds,
    u: from.u + velocity.u * seconds - HOSE_GRAVITY * seconds * seconds / 2,
  };
}

/** The fire truck still takes a manual elevation and splashes where its arc lands. */
export function manualHose(from: Enu, dirE: number, dirN: number, elevation: number, ground: number): HosePath {
  const flat = Math.hypot(dirE, dirN) || 1;
  const horizontal = SPEED * Math.cos(elevation);
  const up = SPEED * Math.sin(elevation);
  const velocity = { e: dirE / flat * horizontal, n: dirN / flat * horizontal, u: up };
  const discriminant = up * up + 2 * HOSE_GRAVITY * (from.u - ground);
  const landing = discriminant >= 0 ? (up + Math.sqrt(discriminant)) / HOSE_GRAVITY : 0;
  const duration = Math.min(2.2, landing > 0.05 ? landing : Math.max(0.2, 2 * SPEED * Math.max(0.05, Math.sin(elevation)) / HOSE_GRAVITY));
  return { from, velocity, duration, impact: { ...hosePoint(from, velocity, duration), u: ground } };
}

/** Aim the low arc at a point, or at the farthest reachable point along that direction. */
export function aimedHose(from: Enu, target: Enu, speed = SPEED): HosePath | null {
  let e = target.e - from.e, n = target.n - from.n, u = target.u - from.u;
  const distance = Math.hypot(e, n, u);
  if (distance < 0.05) return null;
  const speedSquared = speed * speed;
  const limit = Math.min(1, speedSquared / (HOSE_GRAVITY * (distance + u)));
  e *= limit;
  n *= limit;
  u *= limit;
  const lengthSquared = e * e + n * n + u * u;
  const heightTerm = speedSquared - HOSE_GRAVITY * u;
  const discriminant = Math.max(0, heightTerm * heightTerm - HOSE_GRAVITY * HOSE_GRAVITY * lengthSquared);
  const duration = Math.sqrt(2 * lengthSquared / (heightTerm + Math.sqrt(discriminant)));
  const velocity = { e: e / duration, n: n / duration, u: (u + HOSE_GRAVITY * duration * duration / 2) / duration };
  return { from, velocity, duration, impact: { e: from.e + e, n: from.n + n, u: from.u + u } };
}
