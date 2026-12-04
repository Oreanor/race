import type { ChassisPart } from './MechSpec.ts';
import { DINO_STRIDE_SCALE, standHeight } from './MechSpec.ts';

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
  /** how far past its landing (s of the body's travel) the step aims */
  beyond?: number;
};

export type GaitMode = 'walk' | 'skate' | 'air';
export type GaitBody ={ e: number; n: number; heading: number; ve: number; vn: number;
  /** speeding up (+) or slowing down (−) along its heading (m/s², from the drive's own speed, not read off the frames) */
  accel?: number };
/** absolute ground height at a point of the frame, null where not known */
export type GroundFn = (e: number, n: number, sole?: boolean) => number | null;

export function scaleGaitChassis(chassis: ChassisPart, size: number): ChassisPart {
  if (size === 1) return chassis;
  const c = chassis;
  return { ...c, thigh: c.thigh * size, shin: c.shin * size, hipWidth: c.hipWidth * size,
    ankle: c.ankle * size, footLength: c.footLength * size, footWidth: c.footWidth * size,
    stride: c.stride * size, lift: c.lift * size };
}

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
  private lastBodyU: number | undefined;
  private airFootLift = 0;
  /** in a bound: the leg reaching out ahead to land on (null: not bounding) */
  private boundFront: number | null = null;
  private lastBoundFront: number | null = null;
  /**
   * in a bound, each foot as the body carries it: ahead of the hip (m) and over the body's ground
   * height (m). Eased there, not in the world: at a run the body flies on metres a frame, and a
   * foot chasing it in the world lagged by a different amount each uneven frame — it shook.
   */
  private boundPose: { along: number; up: number }[] | null = null;
  /** in a bound, the pace the legs open for, smoothed: read off uneven frames it jumps by ±20 m/s */
  private boundSpeed = 0;
  private chassis: ChassisPart;
  private readonly size: number;
  private readonly maxStep: number;

  constructor(chassis: ChassisPart, body: GaitBody, ground: GroundFn, size = 1) {
    this.chassis = chassis;
    this.size = size;
    this.maxStep = MAX_STEP * size * (size > 1 ? DINO_STRIDE_SCALE : 1);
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
    // turning: where the hip will be once the body has turned on for `lead` seconds (a foot set
    // down where the hip was when it lifted is left behind on the outside of the turn)
    const yaw = Math.max(-0.6, Math.min(0.6, this.yawRate * lead));
    const h = body.heading + yaw;
    const re = Math.cos(h), rn = -Math.sin(h);
    // the travel turns with it
    const way = this.travel(body, lead);
    const te = way.e * Math.cos(yaw) + way.n * Math.sin(yaw), tn = way.n * Math.cos(yaw) - way.e * Math.sin(yaw);
    return { e: body.e + re * half * side + te, n: body.n + rn * half * side + tn };
  }

  /**
   * How far the body goes in `lead` seconds, speeding up or slowing down as it is now (up to
   * its pace, never past a stop). Setting off, it is at full pace a moment after the key: a foot
   * put down by the speed of the moment landed short, and the body ran on over it and sank.
   */
  private travel(body: GaitBody, lead: number) {
    const e = body.ve * lead, n = body.vn * lead;
    const accel = body.accel ?? 0;
    if (Math.abs(accel) < 2 || lead <= 0) return { e, n };
    // the change in pace ahead, along the heading: up to its pace setting off, down to a stop
    // pulling up (a foot lifted at full pace landed a stride ahead of a body that had stopped,
    // and it stood there legs apart, sunk between them); at a steady pace nothing changes
    const fe = Math.sin(body.heading), fn = Math.cos(body.heading);
    const now = Math.max(0, body.ve * fe + body.vn * fn);
    const room = accel > 0 ? Math.max(0, this.chassis.speed - now) : now;
    const until = Math.min(lead, room / Math.abs(accel));
    const gain = 0.5 * accel * until * until + accel * until * (lead - until);
    return { e: e + fe * gain, n: n + fn * gain };
  }

  /** how fast the body turns (rad/s), smoothed, for where the feet should land */
  private yawRate = 0;
  private lastHeading: number | null = null;
  private lastWay: { e: number; n: number } | null = null;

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
    this.idle = 0;
    this.lastStep = -1;
    this.lastWay = null;
    this.lastHeading = body.heading;
    this.yawRate = 0;
    this.lastBodyU = undefined;
    this.airFootLift = 0;
    this.feet.forEach((foot, i) => {
      const home = this.home(body, i === 0 ? -1 : 1, 0);
      const u = ground(home.e, home.n) ?? foot.u;
      Object.assign(foot, { e: home.e, n: home.n, u, yaw: body.heading, pitch: 0, roll: 0, swing: null });
    });
    this.pelvis = (this.feet[0].u + this.feet[1].u) / 2 + standHeight(this.chassis);
  }

  /** How long a step takes at this speed (s): quicker the faster it goes. */
  stepTime(speed: number, turning = false) {
    // unhurried, but never so slow that a stride (2 × speed × time) outreaches the legs:
    // a clipped step leaves that foot behind every time — one leg strides, the other drags
    const longestSwing = this.size > 1 ? 0.9 : 0.75;
    // On a turn the outer hip travels farther, and the next foothold curves away.
    const reach = turning ? this.maxStep * 0.6 : this.maxStep;
    return Math.max(0.2, Math.min(longestSwing, reach * 0.9 / Math.max(0.01, 2 * speed)));
  }

  /**
   * One frame. `mode`: 'walk' steps; 'skate' (the jets push it along) keeps both feet down
   * under the body, sliding, one a little ahead; 'air' follows `bodyU` with the
   * legs extended on descent.
   */
  update(dt: number, body: GaitBody, ground: GroundFn, mode: GaitMode = 'walk', bodyU?: number) {
    const c = this.chassis;
    const giant = this.size > 1;
    const speed = Math.hypot(body.ve, body.vn);
    const falling = mode === 'air' && bodyU != null && this.lastBodyU != null && this.lastBodyU - bodyU > 0.1 * dt;
    this.lastBodyU = bodyU;
    if (this.lastHeading != null && dt > 0) this.yawRate += (wrap(body.heading - this.lastHeading) / dt - this.yawRate) * (1 - Math.exp(-dt * 10));
    this.lastHeading = body.heading;
    // A reversal restarts the regular walker. The giant keeps its stepping order.
    const way = Math.hypot(body.ve, body.vn) > 0.2 ? { e: body.ve, n: body.vn } : null;
    const reversed = Boolean(way && this.lastWay && way.e * this.lastWay.e + way.n * this.lastWay.n < 0);
    const halted = giant && !way && this.lastWay != null && Math.hypot(this.lastWay.e, this.lastWay.n) > 3;
    if (reversed && !giant) this.lastStep = -1;
    if (way || halted) this.lastWay = way;
    // the hips move with the body and swing round it as it turns: the outer one faster
    const turning = giant && Math.abs(this.yawRate) > 0.12;
    const duration = this.stepTime(speed + Math.abs(this.yawRate) * this.chassis.hipWidth * 0.5, turning);
    // …and a foot in the air, still bound for where the old way would have put it, turns for
    // the new one at once (else it came down a whole stride behind)
    if ((reversed || halted) && mode === 'walk') this.feet.forEach((foot, i) => {
      if (foot.swing == null) return;
      this.step(i, body, ground, duration * 0.6, halted ? 0 : duration * 0.9);
      this.lastStep = i;
    });
    this.landed = null;
    // a run in bounds: in the air the leading leg reaches out ahead to land on, the one it pushed
    // off with trails behind, lifted; down on the leading foot, the trailing one swings straight
    // through for the next push (one foot at a time on the ground, as a runner's)
    const bounding = giant && mode === 'air' && speed > 12;
    if (bounding) {
      const fe = Math.sin(body.heading), fn = Math.cos(body.heading);
      const along = (foot: Foot) => (foot.e - body.e) * fe + (foot.n - body.n) * fn;
      // the legs take turns: the one that swung through last time is the one reaching out now
      if (this.boundFront == null) this.boundFront = this.lastBoundFront != null ? 1 - this.lastBoundFront
        : along(this.feet[0]) >= along(this.feet[1]) ? 0 : 1;
      const k = 1 - Math.exp(-dt * 14);
      const baseOf = (foot: Foot) => bodyU ?? ground(foot.e, foot.n) ?? foot.u;
      // off the ground: the feet start from where they were, as the body carries them
      if (!this.boundPose) {
        this.boundPose = this.feet.map(foot => ({ along: along(foot), up: foot.u - baseOf(foot) }));
        this.boundSpeed = speed;
      } else this.boundSpeed += (speed - this.boundSpeed) * (1 - Math.exp(-dt * 3));
      const stride = this.boundSpeed;
      let sum = 0;
      this.feet.forEach((foot, i) => {
        const front = i === this.boundFront;
        const home = this.home(body, i === 0 ? -1 : 1, 0);
        const pose = this.boundPose![i];
        // the faster, the wider the legs open
        const goal = front ? c.stride * 0.6 + stride * 0.06 : -(c.stride * 0.55 + stride * 0.09);
        pose.along += (goal - pose.along) * k;
        foot.swing = null;
        foot.e = home.e + fe * pose.along;
        foot.n = home.n + fn * pose.along;
        foot.yaw += wrap(body.heading - foot.yaw) * k;
        const lift = front ? c.lift * 0.2 : c.lift * 1.3;
        pose.up += (lift - pose.up) * k;
        foot.u = baseOf(foot) + pose.up;
        foot.pitch = front ? -0.25 : 0.5;
        foot.roll *= 1 - k;
        sum += foot.u;
      });
      this.idle = 0;
      this.pace += (1 - this.pace) * (1 - Math.exp(-dt * 6));
      this.pelvis = (bodyU ?? sum / 2) + standHeight(c);
      return;
    }
    this.boundPose = null;
    if (this.boundFront != null && mode === 'walk') {
      // down on the leading foot: it takes the weight, the trailing one comes through
      const front = this.boundFront, rear = 1 - front;
      this.boundFront = null;
      this.lastBoundFront = front;
      const under = ground(this.feet[front].e, this.feet[front].n);
      if (under != null) this.feet[front].u = under;
      this.feet[front].pitch = 0;
      this.landed = front;
      this.lastStep = rear;
      this.step(rear, body, ground, 0.28, 0.5);
    } else if (mode !== 'walk') this.boundFront = null;
    // walking on, the bounds' order starts afresh
    if (mode === 'walk' && speed < 12) this.lastBoundFront = null;
    if (mode !== 'walk') {
      const k = 1 - Math.exp(-dt * 12);
      if (mode === 'air') {
        this.airFootLift += ((falling ? 0 : 0.5) - this.airFootLift) * (1 - Math.exp(-dt * (falling ? 26 : 12)));
      }
      // Track the hips faster at high speed to keep horizontal lag near one metre or less.
      const maxGlideLag = 1;
      const follow = 1 - Math.exp(-dt * Math.max(12, speed / maxGlideLag));
      const fe = Math.sin(body.heading), fn = Math.cos(body.heading);
      let sum = 0;
      this.feet.forEach((foot, i) => {
        const home = this.home(body, i === 0 ? -1 : 1, 0);
        const lead = mode === 'skate' ? (i === 0 ? 0.5 : -0.4) : falling ? 0 : 0.15;
        foot.swing = null;
        foot.e += (home.e + fe * lead - foot.e) * follow;
        foot.n += (home.n + fn * lead - foot.n) * follow;
        foot.yaw += wrap(body.heading - foot.yaw) * k;
        const under = (mode === 'air' ? bodyU : null) ?? ground(foot.e, foot.n) ?? foot.u;
        foot.u = mode === 'skate' ? under : under + this.airFootLift;
        foot.pitch *= 1 - k;
        foot.roll *= 1 - k;
        sum += foot.u;
      });
      this.idle = 0;
      this.pace += (0 - this.pace) * (1 - Math.exp(-dt * 6));
      if (mode === 'air') this.pelvis = (bodyU ?? sum / 2) + standHeight(c);
      else {
        this.airFootLift = 0;
        // crouched over the sliding feet, ready to take the push
        const wanted = sum / 2 + standHeight(c) - 0.45;
        this.pelvis += (wanted - this.pelvis) * (1 - Math.exp(-dt * 10));
      }
      return;
    }
    this.airFootLift = 0;
    this.idle = speed < 0.2 ? this.idle + dt : 0;
    // the giant's foot in the air keeps aiming for where the body will be when it lands: the
    // body speeds up, pulls up, turns or sidesteps mid-stride, and a foot bound for where it
    // was going to be came down far behind or ahead of it (it stumbled and sank between them)
    if (giant) this.feet.forEach((foot, i) => {
      if (foot.swing == null) return;
      const left = (1 - foot.swing) * foot.duration;
      const home = this.home(body, i === 0 ? -1 : 1, left + (foot.beyond ?? 0));
      let de = home.e - foot.from.e, dn = home.n - foot.from.n;
      const reach = Math.hypot(de, dn);
      if (reach > this.maxStep) { de *= this.maxStep / reach; dn *= this.maxStep / reach; }
      const k = 1 - Math.exp(-dt * 6);
      foot.to.e += (foot.from.e + de - foot.to.e) * k;
      foot.to.n += (foot.from.n + dn - foot.to.n) * k;
      foot.to.yaw += wrap(body.heading - foot.to.yaw) * k;
      const u = ground(foot.to.e, foot.to.n);
      if (u != null) foot.to.u = u;
    });
    // swing the feet in the air
    this.feet.forEach((foot, i) => {
      if (foot.swing == null) return;
      foot.swing = Math.min(1, foot.swing + dt / foot.duration);
      const s = smooth(foot.swing);
      foot.e = foot.from.e + (foot.to.e - foot.from.e) * s;
      foot.n = foot.from.n + (foot.to.n - foot.from.n) * s;
      foot.yaw = foot.from.yaw + wrap(foot.to.yaw - foot.from.yaw) * s;
      const terrain = ground(foot.e, foot.n);
      const under = giant && terrain != null ? Math.min(terrain, Math.max(foot.from.u, foot.to.u) + c.lift * 0.65) : terrain;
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
      const needs = [0, 0];
      const moving = speed > 0.2;
      this.feet.forEach((foot, i) => {
        const home = this.home(body, i === 0 ? -1 : 1, 0);
        const off = Math.hypot(foot.e - home.e, foot.n - home.n);
        const turned = Math.abs(wrap(body.heading - foot.yaw)) * c.footLength * 0.6;
        const need = Math.max(off, turned);
        needs[i] = need;
        // walking: a stride's lag; standing: tidy up a sloppy stance after a moment
        const limit = turning ? c.stride * 0.30 : moving ? c.stride * 0.5 : this.idle > 0.25 ? 0.18 : Infinity;
        if (need > limit && need > worst) { worst = need; best = i; }
      });
      // walking, the feet take turns: the other one goes as soon as this one is down, so
      // each lands half a stride ahead of the body and leaves half a stride behind it
      // (the first step goes at once, the moment it sets off, so the rhythm starts even)
      if (moving) {
        // setting off (or after a change of way): the foot furthest back along the way it goes
        const behind = (f: Foot) => (f.e - body.e) * body.ve + (f.n - body.n) * body.vn;
        let pick = this.lastStep >= 0 ? 1 - this.lastStep : behind(this.feet[0]) <= behind(this.feet[1]) ? 0 : 1;
        // The regular walker can recover an overdue foot on a turn.
        if (!giant && needs[1 - pick] > needs[pick] + 0.5) pick = 1 - pick;
        best = pick;
      }
      if (giant && best >= 0 && best === this.lastStep) {
        const other = 1 - best;
        best = turning || needs[other] > 0.18 ? other : -1;
      }
      if (best >= 0) {
        // setting off: a half step first (half the time, landing half as far ahead), so the
        // other foot is not left a whole stride behind and both stride evenly from the start
        const first = speed > 0.2 && this.lastStep < 0;
        // Keep the dinosaur's full step while travelling straight. Tight turns can still
        // hurry an overdue foot so it catches up with the moving hip.
        const overdue = needs[best] > c.stride * (giant ? 1.45 : 1);
        const hurry = overdue && (!giant || turning || !moving) ? (giant ? 0.82 : 0.7) : 1;
        this.step(best, body, ground, first ? duration * 0.5 : duration * hurry, first ? duration : duration * 1.5 * hurry);
        this.lastStep = best;
      }
    } else if (!giant && speed <= 0.2 && this.idle > 1) this.lastStep = -1;
    const swinging = this.feet.some((foot) => foot.swing != null);
    this.pace += ((swinging ? Math.min(1, speed / 4 + 0.35) : 0) - this.pace) * (1 - Math.exp(-dt * 6));
    // the pelvis: the stance height over the feet, lowered as far as either leg must to reach
    const reach = (c.thigh + c.shin) * (this.size > 1 ? 0.96 : 0.985);
    let top = Infinity, sum = 0;
    // the giant's foot in the air bends its knee as it comes through: only a foot on the ground
    // holds the hips down (a running stride's back foot, far behind, pulled it to its knees)
    const planted = this.feet.filter(foot => foot.swing == null).length;
    this.feet.forEach((foot, i) => {
      const half = c.hipWidth * 0.5 * (i === 0 ? -1 : 1);
      if (giant && planted === 1 && foot.swing != null && speed > 12) {
        sum += foot.to.u;
        return;
      }
      const he = body.e + Math.cos(body.heading) * half, hn = body.n - Math.sin(body.heading) * half;
      const flat = Math.hypot(foot.e - he, foot.n - hn);
      const ankle = (foot.swing == null ? foot.u : Math.min(foot.u, foot.to.u)) + c.ankle;
      top = Math.min(top, ankle + Math.sqrt(Math.max(0.5, reach * reach - flat * flat)));
      sum += foot.swing == null ? foot.u : foot.to.u;
    });
    const bob = 0.22 * this.pace * Math.abs(Math.cos(Math.PI * (this.feet[0].swing ?? this.feet[1].swing ?? 0)));
    // never more than half a metre down: a foot still out of reach straightens its leg (and
    // steps next) instead of the whole mech kneeling to it
    const level = sum / 2 + standHeight(c);
    // One foot over a depression must not pull the entire chassis through the surface.
    // With both feet on the same level, keep their exact reach while turning and walking.
    const heightFloor = !giant ? level - 0.5 : bodyU != null && bodyU - sum / 2 > 2.4 ? bodyU + standHeight(c) - 1.8 : -Infinity;
    const wanted = Math.max(heightFloor, Math.min(level - bob, top));
    // down at once if a leg would come short, up gently
    this.pelvis = wanted < this.pelvis ? wanted + (this.pelvis - wanted) * Math.exp(-dt * 30) : this.pelvis + (wanted - this.pelvis) * (1 - Math.exp(-dt * 8));
    if (giant) this.pelvis = Math.max(heightFloor, Math.min(top, this.pelvis));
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
    if (reach > this.maxStep) { de *= this.maxStep / reach; dn *= this.maxStep / reach; }
    const e = foot.e + de, n = foot.n + dn;
    const u = ground(e, n) ?? foot.u;
    // the slope under the sole: toe against heel, outside against inside
    const fe = Math.sin(body.heading), fn = Math.cos(body.heading);
    const re = Math.cos(body.heading), rn = -Math.sin(body.heading);
    const half = c.footLength * 0.45, side = c.footWidth * 0.45;
    const toe = ground(e + fe * half, n + fn * half, false), heel = ground(e - fe * half, n - fn * half, false);
    const right = ground(e + re * side, n + rn * side, false), left = ground(e - re * side, n - rn * side, false);
    const clamp = (a: number) => Math.max(-0.45, Math.min(0.45, a));
    const pitch = toe != null && heel != null ? clamp(Math.atan2(toe - heel, half * 2)) : 0;
    const roll = right != null && left != null ? clamp(Math.atan2(left - right, side * 2)) : 0;
    foot.from = { e: foot.e, n: foot.n, u: foot.u, yaw: foot.yaw };
    foot.to = { e, n, u, yaw: body.heading, pitch, roll };
    foot.duration = duration;
    foot.beyond = Math.max(0, lead - duration);
    foot.swing = 0;
  }
}
