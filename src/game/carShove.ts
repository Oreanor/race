/**
 * A car we ram is not just pushed out of our way: it is shoved off with our speed
 * and, hit off-centre, spins — the harder the hit, the farther and faster. Then it
 * slides out and stops turning on its own. Cheap: a velocity and a yaw rate that fade.
 * Directions are meters east / north; heading is clockwise from north (forward = sin h, cos h).
 */

/** relative speed (m/s) below which a contact only pushes the cars apart, as before */
export const SHOVE_MIN = 4;

export type Shove = {
  /** slide (m/s east, north) */
  ve: number;
  vn: number;
  /** spin (rad/s, + clockwise like heading) */
  yaw: number;
};

/**
 * The shove a hit gives the struck car.
 * `axis`: unit, from the rammer toward the struck car (the push direction);
 * `offset`: from the struck car's centre to the rammer's (m east, north).
 */
export function shoveFromHit(hit: {
  heading: number; speed: number; length: number;
  victimHeading: number; victimSpeed: number; victimLength: number;
  axis: [number, number]; offset: [number, number];
}): Shove | null {
  const fe = Math.sin(hit.heading), fn = Math.cos(hit.heading);
  // our velocity against theirs: what is left of it is the hit
  const ve = fe * hit.speed - Math.sin(hit.victimHeading) * hit.victimSpeed;
  const vn = fn * hit.speed - Math.cos(hit.victimHeading) * hit.victimSpeed;
  const closing = ve * hit.axis[0] + vn * hit.axis[1];
  const impact = Math.max(closing, Math.abs(hit.speed) - Math.abs(hit.victimSpeed));
  if (impact < SHOVE_MIN) return null;
  // a bus barely moves for a hatchback; a hatchback flies off a truck's bumper
  const weight = Math.min(1.5, Math.max(0.25, hit.length / Math.max(1, hit.victimLength)));
  const kick = Math.min(32, impact * 0.55 * weight);
  // carried on along our way, and out to the side the contact faces
  const sign = Math.sign(hit.speed) || 1;
  let de = fe * sign * 0.6 + hit.axis[0] * 0.8, dn = fn * sign * 0.6 + hit.axis[1] * 0.8;
  const len = Math.hypot(de, dn) || 1;
  de /= len; dn /= len;
  // spin: the push off its centre turns it; r × F (east/north, + is anticlockwise) → heading turns the other way
  const re = hit.offset[0] * 0.6, rn = hit.offset[1] * 0.6;
  const torque = (re * dn - rn * de) / Math.max(1, hit.victimLength * 0.5);
  let yaw = -torque * kick * 0.45;
  // from about 80 km/h it always comes round, even hit square on
  const fast = impact * 3.6 >= 80;
  if (fast && Math.abs(yaw) < impact * 0.07) yaw = (yaw < 0 || (yaw === 0 && torque < 0) ? -1 : 1) * impact * 0.07;
  yaw = Math.max(-7, Math.min(7, yaw));
  return { ve: de * kick, vn: dn * kick, yaw };
}

/**
 * One step of the slide: how far it moves (m east, north) and turns (rad), the shove
 * fading as the tyres scrub. Returns false once it has come to rest.
 */
export function stepShove(shove: Shove, dt: number, out: { de: number; dn: number; turn: number }): boolean {
  out.de = shove.ve * dt;
  out.dn = shove.vn * dt;
  out.turn = shove.yaw * dt;
  // tyres sliding sideways: ~7 m/s² of grip, and a spin winds down in about a second
  const speed = Math.hypot(shove.ve, shove.vn);
  const slow = Math.max(0, speed - 7 * dt) / (speed || 1);
  shove.ve *= slow;
  shove.vn *= slow;
  shove.yaw *= Math.exp(-dt * 1.6);
  return speed > 0.3 || Math.abs(shove.yaw) > 0.15;
}
