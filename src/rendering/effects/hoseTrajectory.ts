import type { Enu } from './WorldParticles.ts';

export const HOSE_GRAVITY = 9.8;
export const HOSE_TIME_SCALE = 3;
const SPEED = 26;

export type HosePath = { from: Enu; velocity: Enu; duration: number; impact: Enu; gravity: number };

export function hosePoint(from: Enu, velocity: Enu, seconds: number, gravity = HOSE_GRAVITY): Enu {
  return {
    e: from.e + velocity.e * seconds,
    n: from.n + velocity.n * seconds,
    u: from.u + velocity.u * seconds - gravity * seconds * seconds / 2,
  };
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
  return { from, velocity, duration, impact: { e: from.e + e, n: from.n + n, u: from.u + u }, gravity: HOSE_GRAVITY };
}

/** Police water cannon: a straight jet intersecting a moving aim point at arrival. */
export function directHose(from: Enu, target: Enu, lead?: Pick<Enu, 'e' | 'n'>): HosePath | null {
  const speed = 40;
  const e = target.e - from.e, n = target.n - from.n, u = target.u - from.u;
  const distance = Math.hypot(e, n, u);
  if (distance < 0.05) return null;
  const ve = (lead?.e ?? 0) / HOSE_TIME_SCALE, vn = (lead?.n ?? 0) / HOSE_TIME_SCALE;
  const a = speed * speed - ve * ve - vn * vn;
  const b = e * ve + n * vn;
  const duration = a > 0 ? (b + Math.sqrt(b * b + a * distance * distance)) / a : distance / speed;
  const impact = a > 0 ? { e: target.e + ve * duration, n: target.n + vn * duration, u: target.u } : target;
  const velocity = { e: (impact.e - from.e) / duration, n: (impact.n - from.n) / duration, u: u / duration };
  return { from, velocity, duration, impact, gravity: 0 };
}
