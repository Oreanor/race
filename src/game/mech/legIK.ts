import type { ChassisPart } from './MechSpec.ts';
import { standHeight } from './MechSpec.ts';

/**
 * The mech's legs: a two-bone IK (hip → knee → ankle) and the gait that plants the feet
 * on the ground one at a time. Pure maths in a flat metric frame (e east, n north, u up,
 * all metres from some fixed anchor), so it is tested without a map or a renderer.
 */

export type V3 = { x: number; y: number; z: number };

const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a: V3) => Math.hypot(a.x, a.y, a.z);

/**
 * Where the knee goes for a hip at `hip` reaching for an ankle at `target`, the knee
 * bending toward `bend`. Out of reach the leg straightens toward the target and the
 * ankle stops short of it (returned as `ankle`).
 */
export function solveTwoBone(hip: V3, target: V3, thigh: number, shin: number, bend: V3) {
  const toTarget = sub(target, hip);
  const far = len(toTarget) || 1e-6;
  const axis = { x: toTarget.x / far, y: toTarget.y / far, z: toTarget.z / far };
  const d = Math.min(thigh + shin - 1e-4, Math.max(Math.abs(thigh - shin) + 1e-4, far));
  // along the hip–ankle line to the knee's foot, then out sideways by `h`
  const along = (thigh * thigh - shin * shin + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, thigh * thigh - along * along));
  // the bend direction square to the leg; a bend along the leg falls back to "up the leg's front"
  const k = dot(bend, axis);
  let side = { x: bend.x - axis.x * k, y: bend.y - axis.y * k, z: bend.z - axis.z * k };
  let sideLen = len(side);
  if (sideLen < 1e-6) { side = { x: 0, y: 0, z: 1 }; sideLen = 1; }
  side = { x: side.x / sideLen, y: side.y / sideLen, z: side.z / sideLen };
  const knee = { x: hip.x + axis.x * along + side.x * h, y: hip.y + axis.y * along + side.y * h, z: hip.z + axis.z * along + side.z * h };
  const ankle = { x: hip.x + axis.x * d, y: hip.y + axis.y * d, z: hip.z + axis.z * d };
  return { knee, ankle, reached: far <= thigh + shin };
}

export type Foot = {
  /** where the sole is (centre), and its yaw (radians from north, like a heading) */
  e: number; n: number; u: number; yaw: number;
  /** the slope it stands on: nose up (rad) and right side down (rad) */
  pitch: number; roll: number;
  /** a step in progress: 0…1, or null planted */
  swing: number | null;
  from: { e: number; n: number; u: number; yaw: number };
  to: { e: number; n: number; u: number; yaw: number; pitch: number; roll: number };
  duration: number;
};

export type GaitMode = 'walk' | 'skate' | 'air';
export type GaitBody ={ e: number; n: number; heading: number; ve: number; vn: number };
/** absolute ground height at a point of the frame, null where not known */
export type GroundFn = (e: number, n: number) => number | null;

/** the most a foot reaches out per step (m), whatever the speed */
const MAX_STEP = 3.8;
const smooth = (t: number) => t * t * (3 - 2 * t);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Two feet that stay where they were put and step, one at a time, to keep up with the body. */
export class Gait {
  feet: [Foot, Foot];
  /** hip height above the anchor's zero, smoothed */
  pelvis: number;
  /** 0 standing still … 1 swinging hard: for the body's bob and the sound */
  pace = 0;
  /** a step just put a foot down (index), read once per landing */
  landed: number | null = null;
  /** standing still this long (s): the feet tidy up after a short pause */
  private idle = 0;
  /** the foot that stepped last: walking, the other one goes next (never the same twice) */
  private lastStep = -1;
  private chassis: ChassisPart;

  constructor(chassis: ChassisPart, body: GaitBody, ground: GroundFn) {
    this.chassis = chassis;
    const make = (side: number): Foot => {
      const home = this.home(body, side, 0);
      const u = ground(home.e, home.n) ?? 0;
      const spot = { e: home.e, n: home.n, u, yaw: body.heading };
      return { ...spot, pitch: 0, roll: 0, swing: null, from: { ...spot }, to: { ...spot, pitch: 0, roll: 0 }, duration: 0.4 };
    };
    this.feet = [make(-1), make(1)];
    this.pelvis = this.feet[0].u + standHeight(chassis);
  }

  /** Swap the chassis (an upgrade): the feet stay where they stand, the stance changes. */
  setChassis(chassis: ChassisPart) { this.chassis = chassis; }

  /** The rest spot of a foot (side −1 left, +1 right), `lead` seconds of travel ahead. */
  home(body: GaitBody, side: number, lead: number) {
    const half = this.chassis.hipWidth * 0.5;
    const re = Math.cos(body.heading), rn = -Math.sin(body.heading);
    return { e: body.e + re * half * side + body.ve * lead, n: body.n + rn * half * side + body.vn * lead };
  }

  /** Move the anchor of the frame by (de, dn): everything shifts the other way. */
  shift(de: number, dn: number) {
    for (const foot of this.feet) {
      foot.e -= de; foot.n -= dn;
      foot.from.e -= de; foot.from.n -= dn;
      foot.to.e -= de; foot.to.n -= dn;
    }
  }

  /** Put every foot straight under the body (a teleport, a respawn, a fresh chassis). */
  reset(body: GaitBody, ground: GroundFn) {
    this.feet.forEach((foot, i) => {
      const home = this.home(body, i === 0 ? -1 : 1, 0);
      const u = ground(home.e, home.n) ?? foot.u;
      Object.assign(foot, { e: home.e, n: home.n, u, yaw: body.heading, pitch: 0, roll: 0, swing: null });
    });
    this.pelvis = (this.feet[0].u + this.feet[1].u) / 2 + standHeight(this.chassis);
  }

  /** How long a step takes at this speed (s): quicker the faster it goes. */
  stepTime(speed: number) {
    // unhurried: a long stride rather than a quick patter
    // unhurried, but never so slow that a stride (2 × speed × time) outreaches the legs:
    // a clipped step leaves that foot behind every time — one leg strides, the other drags
    return Math.max(0.2, Math.min(0.75, MAX_STEP * 0.9 / Math.max(0.01, 2 * speed)));
  }

  /**
   * One frame. `mode`: 'walk' steps; 'skate' (the jets push it along) keeps both feet down
   * under the body, sliding, one a little ahead; 'air' (the jets hold it up) tucks them
   * under the body at `bodyU` (the body's ground height as it flies).
   */
  update(dt: number, body: GaitBody, ground: GroundFn, mode: GaitMode = 'walk', bodyU?: number) {
    const c = this.chassis;
    const speed = Math.hypot(body.ve, body.vn);
    const duration = this.stepTime(speed);
    this.landed = null;
    if (mode !== 'walk') {
      const k = 1 - Math.exp(-dt * 12);
      const fe = Math.sin(body.heading), fn = Math.cos(body.heading);
      let sum = 0;
      this.feet.forEach((foot, i) => {
        const home = this.home(body, i === 0 ? -1 : 1, 0);
        const lead = mode === 'skate' ? (i === 0 ? 0.5 : -0.4) : 0.15;
        foot.swing = null;
        foot.e += (home.e + fe * lead - foot.e) * k;
        foot.n += (home.n + fn * lead - foot.n) * k;
        foot.yaw += wrap(body.heading - foot.yaw) * k;
        const under = ground(foot.e, foot.n) ?? foot.u;
        foot.u = mode === 'skate' ? under : foot.u + ((bodyU ?? under) + 0.5 - foot.u) * k;
        foot.pitch *= 1 - k;
        foot.roll *= 1 - k;
        sum += foot.u;
      });
      this.idle = 0;
      this.pace += (0 - this.pace) * (1 - Math.exp(-dt * 6));
      if (mode === 'air') this.pelvis = (bodyU ?? sum / 2) + standHeight(c) - 0.05;
      else {
        // crouched over the sliding feet, ready to take the push
        const wanted = sum / 2 + standHeight(c) - 0.45;
        this.pelvis += (wanted - this.pelvis) * (1 - Math.exp(-dt * 10));
      }
      return;
    }
    this.idle = speed < 0.2 ? this.idle + dt : 0;
    // swing the feet in the air
    this.feet.forEach((foot, i) => {
      if (foot.swing == null) return;
      foot.swing = Math.min(1, foot.swing + dt / foot.duration);
      const s = smooth(foot.swing);
      foot.e = foot.from.e + (foot.to.e - foot.from.e) * s;
      foot.n = foot.from.n + (foot.to.n - foot.from.n) * s;
      foot.yaw = foot.from.yaw + wrap(foot.to.yaw - foot.from.yaw) * s;
      const under = ground(foot.e, foot.n);
      const line = foot.from.u + (foot.to.u - foot.from.u) * s;
      foot.u = Math.max(line, under ?? -Infinity) + c.lift * Math.sin(Math.PI * foot.swing);
      foot.pitch = foot.to.pitch * s;
      foot.roll = foot.to.roll * s;
      if (foot.swing >= 1) {
        foot.swing = null;
        foot.u = foot.to.u;
        foot.pitch = foot.to.pitch;
        foot.roll = foot.to.roll;
        this.landed = i;
      }
    });
    // a planted foot whose ground came in late (or moved: a tile's finer mesh) settles onto it
    for (const foot of this.feet) {
      if (foot.swing != null) continue;
      const under = ground(foot.e, foot.n);
      if (under != null && Math.abs(under - foot.u) > 0.35) foot.u = under;
    }
    // start a step: only with both feet down, the one furthest from where it should be
    if (this.feet[0].swing == null && this.feet[1].swing == null) {
      let best = -1, worst = 0;
      this.feet.forEach((foot, i) => {
        const home = this.home(body, i === 0 ? -1 : 1, 0);
        const off = Math.hypot(foot.e - home.e, foot.n - home.n);
        const turned = Math.abs(wrap(body.heading - foot.yaw)) * c.footLength * 0.6;
        const need = Math.max(off, turned);
        // walking: a stride's lag; standing: tidy up a sloppy stance after a moment
        const limit = speed > 0.2 ? c.stride * 0.5 : this.idle > 0.25 ? 0.18 : Infinity;
        if (need > limit && need > worst) { worst = need; best = i; }
      });
      // walking, the feet take turns: the other one goes as soon as this one is down, so
      // each lands half a stride ahead of the body and leaves half a stride behind it
      // (the first step goes at once, the moment it sets off, so the rhythm starts even)
      if (speed > 0.2) best = this.lastStep >= 0 ? 1 - this.lastStep : best >= 0 ? best : 0;
      if (best >= 0) {
        // setting off: a half step first (half the time, landing half as far ahead), so the
        // other foot is not left a whole stride behind and both stride evenly from the start
        const first = speed > 0.2 && this.lastStep < 0;
        this.step(best, body, ground, first ? duration * 0.5 : duration, first ? duration : duration * 1.5);
        this.lastStep = best;
      }
    } else if (speed <= 0.2 && this.idle > 1) this.lastStep = -1;
    const swinging = this.feet.some((foot) => foot.swing != null);
    this.pace += ((swinging ? Math.min(1, speed / 4 + 0.35) : 0) - this.pace) * (1 - Math.exp(-dt * 6));
    // the pelvis: the stance height over the feet, lowered as far as either leg must to reach
    const reach = (c.thigh + c.shin) * 0.985;
    let top = Infinity, sum = 0;
    this.feet.forEach((foot, i) => {
      const half = c.hipWidth * 0.5 * (i === 0 ? -1 : 1);
      const he = body.e + Math.cos(body.heading) * half, hn = body.n - Math.sin(body.heading) * half;
      const flat = Math.hypot(foot.e - he, foot.n - hn);
      const ankle = (foot.swing == null ? foot.u : Math.min(foot.u, foot.to.u)) + c.ankle;
      top = Math.min(top, ankle + Math.sqrt(Math.max(0.5, reach * reach - flat * flat)));
      sum += foot.swing == null ? foot.u : foot.to.u;
    });
    const bob = 0.22 * this.pace * Math.abs(Math.cos(Math.PI * (this.feet[0].swing ?? this.feet[1].swing ?? 0)));
    const wanted = Math.min(sum / 2 + standHeight(c) - bob, top);
    // down at once if a leg would come short, up gently
    this.pelvis = wanted < this.pelvis ? wanted + (this.pelvis - wanted) * Math.exp(-dt * 30) : this.pelvis + (wanted - this.pelvis) * (1 - Math.exp(-dt * 8));
  }

  /** Lift foot `i` for a step of `duration` s, to land where the body will be `lead` s from now. */
  private step(i: number, body: GaitBody, ground: GroundFn, duration: number, lead: number) {
    const foot = this.feet[i];
    const c = this.chassis;
    // land a little ahead of where the body will be when the foot comes down
    const home = this.home(body, i === 0 ? -1 : 1, lead);
    // never further than a step from where it stands
    let de = home.e - foot.e, dn = home.n - foot.n;
    const reach = Math.hypot(de, dn);
    if (reach > MAX_STEP) { de *= MAX_STEP / reach; dn *= MAX_STEP / reach; }
    const e = foot.e + de, n = foot.n + dn;
    const u = ground(e, n) ?? foot.u;
    // the slope under the sole: toe against heel, outside against inside
    const fe = Math.sin(body.heading), fn = Math.cos(body.heading);
    const re = Math.cos(body.heading), rn = -Math.sin(body.heading);
    const half = c.footLength * 0.45, side = c.footWidth * 0.45;
    const toe = ground(e + fe * half, n + fn * half), heel = ground(e - fe * half, n - fn * half);
    const right = ground(e + re * side, n + rn * side), left = ground(e - re * side, n - rn * side);
    const clamp = (a: number) => Math.max(-0.45, Math.min(0.45, a));
    const pitch = toe != null && heel != null ? clamp(Math.atan2(toe - heel, half * 2)) : 0;
    const roll = right != null && left != null ? clamp(Math.atan2(left - right, side * 2)) : 0;
    foot.from = { e: foot.e, n: foot.n, u: foot.u, yaw: foot.yaw };
    foot.to = { e, n, u, yaw: body.heading, pitch, roll };
    foot.duration = duration;
    foot.swing = 0;
  }
}
