/**
 * A car we ram is not just pushed out of our way: it is shoved off with our speed
 * and, hit off-centre, spins — the harder the hit, the farther and faster. Then it
 * slides out and stops turning on its own. Cheap: a velocity and a yaw rate that fade.
 * Directions are meters east / north; heading is clockwise from north (forward = sin h, cos h).
 */

import { msToKmh } from './units.ts';

/** relative speed (m/s) below which a contact only pushes the cars apart, as before */
export const SHOVE_MIN = 4;
/** From about this speed a ram always spins the other car, even hit square on. */
const SHOVE_SPIN_KMH = 80;

export type Shove = {
  /** slide (m/s east, north) */
  ve: number;
  vn: number;
  /** spin (rad/s, + clockwise like heading) */
  yaw: number;
  /** body roll being shown (rad, + lowers the right side) */
  roll?: number;
  /** rocking amplitude that dies in a couple of swings; unused once it is flipping */
  rock?: number;
  rockT?: number;
  rockSign?: number;
  /** past this, the roll keeps going over instead of swinging back */
  flip?: boolean;
  rollV?: number;
  /** shot push still to play out (m east, north, and rad of yaw), eased over several frames */
  slideE?: number;
  slideN?: number;
  slideYaw?: number;
};

/**
 * The shove a hit gives the struck car.
 * `axis`: unit, from the rammer toward the struck car (the push direction);
 * `offset`: from the struck car's centre to the rammer's (m east, north).
 */
export function shoveFromHit(hit: {
  heading: number; speed: number; length: number; mass?: number;
  victimHeading: number; victimSpeed: number; victimLength: number; victimMass?: number;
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
  const weight = Math.min(1.5, Math.max(0.25, hit.mass && hit.victimMass
    ? hit.mass / hit.victimMass : hit.length / Math.max(1, hit.victimLength)));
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
  const fast = msToKmh(impact) >= SHOVE_SPIN_KMH;
  if (fast && Math.abs(yaw) < impact * 0.07) yaw = (yaw < 0 || (yaw === 0 && torque < 0) ? -1 : 1) * impact * 0.07;
  yaw = Math.max(-7, Math.min(7, yaw));
  return { ve: de * kick, vn: dn * kick, yaw };
}

/**
 * One step of the slide: how far it moves (m east, north) and turns (rad), the shove
 * fading as the tyres scrub. Returns false once it has come to rest.
 */
/** What a shot adds. Same motion for every weapon; only the force changes. Water is two guns. */
export type ShotKind = 'shell' | 'rocket' | 'laser' | 'gun' | 'water';

/** In machine-guns. A hose is two. Past {@link FLIP_FORCE} the car turns over instead of rocking. */
const SHOT_FORCE: Record<ShotKind, number> = { gun: 1, water: 2, laser: 3, rocket: 6, shell: 7.5 };
const FLIP_FORCE = 5;
/** One machine-gun on the edge steps the car this far (m), away from the shot. */
const GUN_SHIFT = 0.23;

export type ShotBlow = {
  /** centre step this hit (m east, north), away from the shooter */
  de: number;
  dn: number;
  /** Heading change (rad, + clockwise). */
  yaw: number;
  /** rock amplitude, or a flip rate (rad/s) when `flip` */
  roll: number;
  flip: boolean;
};

/**
 * One hit on a wheeled car. The nose turns toward the side that was hit, about the far side,
 * and the car steps away from the shot. A light hit rocks once or twice; a shell or a rocket
 * starts turning it over, away from the shooter. A few multiplies, no iteration.
 */
export function shotBlow(hit: {
  heading: number; length: number;
  pushE: number; pushN: number; hitE: number; hitN: number;
  kind: ShotKind;
}): ShotBlow {
  const force = SHOT_FORCE[hit.kind];
  const shift = GUN_SHIFT * force;
  const len = Math.hypot(hit.pushE, hit.pushN) || 1;
  const pe = hit.pushE / len, pn = hit.pushN / len;
  const half = Math.max(0.75, hit.length * 0.2);
  // + is right of the nose. The pivot is the other side, so a full-edge hit yaws by shift/half.
  const side = hit.hitE * Math.cos(hit.heading) - hit.hitN * Math.sin(hit.heading);
  // Water pushes along the jet. Its signed lever arm changes sign across the centre,
  // including when spraying across the bonnet or the boot from the side.
  const lever = hit.kind === 'water' ? hit.hitN * pe - hit.hitE * pn : side;
  const edge = Math.max(-1, Math.min(1, lever / half));
  const pushSide = pe * Math.cos(hit.heading) - pn * Math.sin(hit.heading);
  const away = pushSide >= 0 ? 1 : -1;
  const flip = force >= FLIP_FORCE;
  return {
    de: pe * shift, dn: pn * shift, yaw: edge * (shift / half),
    roll: flip ? away * (1.6 + (force - FLIP_FORCE) * 0.45) : away * Math.abs(edge) * 0.12 * force,
    flip,
  };
}

/** How fast a queued shot push catches up (1/s). Soft on purpose: one frame must not spend it. */
const SLIDE_RATE = 3.2;

/** Queue the push and the yaw. They play out in stepShove, not in one jump. */
export function noteShot(motion: Shove | undefined, blow: ShotBlow): Shove {
  const slide = motion ?? { ve: 0, vn: 0, yaw: 0 };
  slide.slideE = (slide.slideE ?? 0) + blow.de;
  slide.slideN = (slide.slideN ?? 0) + blow.dn;
  slide.slideYaw = (slide.slideYaw ?? 0) + blow.yaw;
  const cap = 2.2;
  const mag = Math.hypot(slide.slideE, slide.slideN);
  if (mag > cap) {
    const scale = cap / mag;
    slide.slideE *= scale;
    slide.slideN *= scale;
  }
  if (slide.slideYaw > 1.4) slide.slideYaw = 1.4;
  else if (slide.slideYaw < -1.4) slide.slideYaw = -1.4;
  if (blow.flip) {
    slide.flip = true;
    slide.rock = 0;
    slide.rollV = Math.max(-4, Math.min(4, (slide.rollV ?? 0) + blow.roll));
  } else if (!slide.flip) {
    slide.rock = Math.min(0.5, Math.max(slide.rock ?? 0, Math.abs(blow.roll)));
    if (blow.roll) slide.rockSign = Math.sign(blow.roll);
  }
  return slide;
}

/**
 * Which side of the car's centre the blow landed on, in its own frame.
 * +1 right of the nose, -1 left, 0 on the centre line.
 * `hitE`/`hitN` are the impact minus the centre (m east, north).
 */
export function hitSide(heading: number, hitE: number, hitN: number): -1 | 0 | 1 {
  // right of the nose is east when the car faces north
  const side = hitE * Math.cos(heading) - hitN * Math.sin(heading);
  if (Math.abs(side) < 0.2) return 0;
  return side > 0 ? 1 : -1;
}

/** Rock or flip for this frame. A rock is two swings and gone; a flip goes over and stays. */
function settleShot(shove: Shove, dt: number) {
  if (shove.flip) {
    const v = shove.rollV ?? 0;
    shove.roll = (shove.roll ?? 0) + v * dt;
    const sign = Math.sign(shove.roll || v || 1);
    if (Math.abs(shove.roll) >= Math.PI) { shove.roll = sign * Math.PI; shove.rollV = 0; }
    else shove.rollV = v * Math.exp(-dt * 0.7);
    return true;
  }
  const amp = shove.rock ?? 0;
  if (amp > 0.02) {
    shove.rockT = (shove.rockT ?? 0) + dt * 16;
    shove.rock = amp * Math.exp(-dt * 3.4);
    shove.roll = Math.sin(shove.rockT) * shove.rock * (shove.rockSign ?? 1);
    return shove.rock > 0.02;
  }
  if (shove.roll) shove.roll *= Math.exp(-dt * 8);
  return false;
}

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
  // a shot's push and yaw ease out over many frames, the same soft curve for every weapon
  const se = shove.slideE ?? 0, sn = shove.slideN ?? 0, sy = shove.slideYaw ?? 0;
  let sliding = false;
  if (se || sn || sy) {
    const follow = 1 - Math.exp(-dt * SLIDE_RATE);
    out.de += se * follow;
    out.dn += sn * follow;
    out.turn += sy * follow;
    shove.slideE = Math.abs(se) < 0.008 ? 0 : se * (1 - follow);
    shove.slideN = Math.abs(sn) < 0.008 ? 0 : sn * (1 - follow);
    shove.slideYaw = Math.abs(sy) < 0.004 ? 0 : sy * (1 - follow);
    sliding = shove.slideE !== 0 || shove.slideN !== 0 || shove.slideYaw !== 0;
  }
  const rocking = settleShot(shove, dt);
  return speed > 0.3 || Math.abs(shove.yaw) > 0.15 || rocking || sliding;
}
