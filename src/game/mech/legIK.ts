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
  const far = len(toTarget);
  const axis = far > 1e-8 ? { x: toTarget.x / far, y: toTarget.y / far, z: toTarget.z / far } : { x: 0, y: -1, z: 0 };
  const d = Math.min(thigh + shin - 1e-4, Math.max(Math.abs(thigh - shin) + 1e-4, far));
  // along the hip–ankle line to the knee's foot, then out sideways by `h`
  const along = (thigh * thigh - shin * shin + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, thigh * thigh - along * along));
  // The bend must be perpendicular even when the ankle lies exactly on the bend axis.
  const k = dot(bend, axis);
  let side = { x: bend.x - axis.x * k, y: bend.y - axis.y * k, z: bend.z - axis.z * k };
  let sideLen = len(side);
  if (sideLen < 1e-6) {
    side = Math.abs(axis.y) > 0.5 ? { x: 0, y: axis.z, z: -axis.y } : { x: -axis.z, y: 0, z: axis.x };
    sideLen = len(side);
  }
  side = { x: side.x / sideLen, y: side.y / sideLen, z: side.z / sideLen };
  const knee = { x: hip.x + axis.x * along + side.x * h, y: hip.y + axis.y * along + side.y * h, z: hip.z + axis.z * along + side.z * h };
  const ankle = { x: hip.x + axis.x * d, y: hip.y + axis.y * d, z: hip.z + axis.z * d };
  return { knee, ankle, reached: far >= Math.abs(thigh - shin) && far <= thigh + shin };
}

type FootPose = {
  /** where the sole is (centre), and its yaw (radians from north, like a heading) */
  e: number; n: number; u: number; yaw: number;
  /** the slope it stands on: nose up (rad) and right side down (rad) */
  pitch: number; roll: number;
};

const footPose = ({ e, n, u, yaw, pitch, roll }: FootPose): FootPose => ({ e, n, u, yaw, pitch, roll });

export type Foot = FootPose & {
  /** a step in progress: 0…1, or null planted */
  swing: number | null;
  from: FootPose;
  to: FootPose;
  duration: number;
  /** how far past its landing (s of the body's travel) the step aims */
  beyond?: number;
  /** where the body asked this step to land, and how far off that the foothold picked for it is */
  aim?: { e: number; n: number };
  shift?: { e: number; n: number };
  /** the ground at the landing and the slope there, as last looked up: `to` eases onto them */
  land?: { u: number; pitch: number; roll: number };
  /** Adjustment to the swing height (m), down for small corrections, up for obstacles. */
  clearTo?: number;
  clear?: number;
  /** Ground height for the hips, interpolated without the swing arc. */
  rest?: number;
  /** hanging under the body in the air: how far it still is from its place there */
  hang?: number;
  /** in the air: how far over its arc the ground under it holds it */
  over?: number;
  /** in the air: it keeps the landing it has, whatever the body asks for by now */
  kept?: boolean;
  /**
   * shares of the swing it spends going straight up before it sets off (a wall at its toes)
   * and straight down once it has arrived (an edge at its heel): lift, carry, place
   */
  hold?: { lift: number; place: number };
  /** planted on ground that came in late or moved: easing onto it */
  settling?: boolean;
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
    stanceWidth: (c.stanceWidth ?? c.hipWidth) * size, stride: c.stride * size, lift: c.lift * size,
    bob: c.bob * size, sway: c.sway * size };
}

/** How far a regular walker can lower its hips to reach a foothold (m). */
const MAX_CROUCH = 0.5;
const smooth = (t: number) => t * t * (3 - 2 * t);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
/** a foot in the air is aimed anew until this far through its swing; after that it comes down where it is going */
const COMMIT = 0.8;
/**
 * Where a swing's way is looked at for what stands in it: this share of the way along, which
 * the foot reaches this far through its swing (the swing eases in and out: smooth() undone).
 */
const SCAN = [1, 2, 4, 6, 8, 10, 11].map(i => ({ along: i / 12, swing: 0.5 - Math.sin(Math.asin(1 - i / 6) / 3) }));
/**
 * How far a foot has come up (or down) to its landing's height, `swing` through its step: up a
 * step it is at that height before it is over it, down one it stays up until it is past the edge.
 */
const climbed = (rise: number, swing: number) =>
  rise >= 0 ? smooth(Math.min(1, swing / 0.6)) : smooth(Math.max(0, (swing - 0.4) / 0.6));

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
  /** A short trail of the body's position, to tell travel from frame-to-frame jitter. */
  private trail: { e: number; n: number };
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
  /** off the ground last frame; how far under (over) their height in the air the hips still are, coming to it */
  private wasAir = false;
  private airSag = 0;
  /** off the ground and not in a bound last frame: the feet hang under the body, each coming to that from where it was */
  private wasHanging = false;
  private chassis: ChassisPart;
  private readonly size: number;
  // One foot travels two full steps, each up to a leg length, with room for
  // uneven frames. Shortening a stride mid-swing must not shorten its reach.
  private get maxStep() {
    return (this.chassis.thigh + this.chassis.shin) * 2.25;
  }

  /** how far along the ground a planted foot may be from its hip before the leg comes short, the hips as low as they go for it (m) */
  private get farthest() {
    const c = this.chassis, giant = this.size > 1;
    const leg = c.thigh + c.shin;
    const reach = leg * (giant ? 0.96 : 0.985);
    const room = leg * 0.84 - (giant ? leg * 0.12 : 0.4);
    return Math.sqrt(Math.max(0, reach * reach - room * room));
  }

  constructor(chassis: ChassisPart, body: GaitBody, ground: GroundFn, size = 1) {
    this.chassis = chassis;
    this.trail = { e: body.e, n: body.n };
    this.size = size;
    const make = (side: number): Foot => {
      const home = this.home(body, side, 0);
      const u = ground(home.e, home.n) ?? 0;
      const spot = { e: home.e, n: home.n, u, yaw: body.heading, pitch: 0, roll: 0 };
      return { ...spot, swing: null, from: { ...spot }, to: { ...spot }, duration: 0.4 };
    };
    this.feet = [make(-1), make(1)];
    this.pelvis = this.feet[0].u + standHeight(chassis);
  }

  /** Swap the chassis (an upgrade): the feet stay where they stand, the stance changes. */
  setChassis(chassis: ChassisPart) { this.chassis = chassis; }

  /** The rest spot of a foot (side −1 left, +1 right), `lead` seconds of travel ahead. */
  home(body: GaitBody, side: number, lead: number) {
    const half = (this.chassis.stanceWidth ?? this.chassis.hipWidth) * 0.5;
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
    this.trail.e -= de; this.trail.n -= dn;
    for (const foot of this.feet) {
      foot.e -= de; foot.n -= dn;
      foot.from.e -= de; foot.from.n -= dn;
      foot.to.e -= de; foot.to.n -= dn;
      if (foot.aim) { foot.aim.e -= de; foot.aim.n -= dn; }
    }
  }

  /** Put every foot straight under the body (a teleport, a respawn, a fresh chassis). */
  reset(body: GaitBody, ground: GroundFn) {
    this.idle = 0;
    this.trail = { e: body.e, n: body.n };
    this.lastStep = -1;
    this.lastWay = null;
    this.lastHeading = body.heading;
    this.yawRate = 0;
    this.lastBodyU = undefined;
    this.airFootLift = 0;
    this.feet.forEach((foot, i) => {
      const home = this.home(body, i === 0 ? -1 : 1, 0);
      const u = ground(home.e, home.n) ?? foot.u;
      foot.shift = undefined;
      Object.assign(foot, { e: home.e, n: home.n, u, yaw: body.heading, pitch: 0, roll: 0, swing: null });
    });
    this.pelvis = (this.feet[0].u + this.feet[1].u) / 2 + standHeight(this.chassis);
  }

  /** How long a step takes at this speed (s): quicker the faster it goes. */
  stepTime(speed: number, turning = false) {
    // unhurried, but never so slow that a stride (2 × speed × time) outreaches the legs:
    // a clipped step leaves that foot behind every time — one leg strides, the other drags
    const step = 2 * this.chassis.stride;
    // On a turn the outer hip travels farther, and the next foothold curves away.
    const reach = turning ? Math.min(step, this.farthest) : step;
    const longest = Math.max(0.75, step / this.chassis.speed);
    return Math.max(0.2, Math.min(longest, reach / Math.max(0.01, speed)));
  }

  /**
   * One frame. `mode`: 'walk' steps; 'skate' (the jets push it along) keeps both feet down
   * under the body, sliding, one a little ahead; 'air' follows `bodyU` with the
   * legs extended on descent.
   */
  update(dt: number, body: GaitBody, ground: GroundFn, mode: GaitMode = 'walk', bodyU?: number) {
    const c = this.chassis;
    const giant = this.size > 1;
    // A few millimetres of movement over one short render frame can look like a walk.
    // Gate on net displacement too, keeping the full velocity for real strides and shoves.
    const de = body.e - this.trail.e, dn = body.n - this.trail.n;
    const track = 1 - Math.exp(-dt * 10);
    this.trail.e += de * track; this.trail.n += dn * track;
    if (mode === 'walk' && Math.hypot(de, dn) < 0.015 && (body.ve || body.vn)) {
      body = { ...body, ve: 0, vn: 0, accel: 0 };
    }
    const speed = Math.hypot(body.ve, body.vn);
    const falling = mode === 'air' && bodyU != null && this.lastBodyU != null && this.lastBodyU - bodyU > 0.1 * dt;
    this.lastBodyU = bodyU;
    const wasAir = this.wasAir, wasHanging = this.wasHanging;
    this.wasAir = mode === 'air';
    this.wasHanging = false;
    // off the ground the hips ride at the body's height: they come to it from where the legs
    // had them, not in one frame (a run in bounds threw them up and down at every push and landing)
    const ride = (height: number) => {
      this.airSag = wasAir ? this.airSag * Math.exp(-dt * 10) : this.pelvis - height;
      this.pelvis = height + this.airSag;
    };
    if (this.lastHeading != null && dt > 0) this.yawRate += (wrap(body.heading - this.lastHeading) / dt - this.yawRate) * (1 - Math.exp(-dt * 10));
    this.lastHeading = body.heading;
    // On a reversal the regular walker can change its stepping order.
    const way = speed > 0.2 ? { e: body.ve, n: body.vn } : null;
    const reversed = Boolean(way && this.lastWay && way.e * this.lastWay.e + way.n * this.lastWay.n < 0);
    const halted = giant && !way && this.lastWay != null && Math.hypot(this.lastWay.e, this.lastWay.n) > 3;
    if (reversed && !giant) this.lastStep = -1;
    if (way || halted) this.lastWay = way;
    // the hips move with the body and swing round it as it turns: the outer one faster
    const turning = giant && Math.abs(this.yawRate) > 0.12;
    const duration = this.stepTime(speed + Math.abs(this.yawRate) * this.chassis.hipWidth * 0.5, turning);
    // Hurry the current swing on a reversal. Restarting the arc from the airborne
    // foot added another lift each time, so repeated reversals could prevent landing.
    if ((reversed || halted) && mode === 'walk') this.feet.forEach((foot, i) => {
      if (foot.swing == null || foot.kept) return;
      foot.duration = Math.min(foot.duration, duration * 0.6);
      foot.beyond = halted ? 0 : foot.duration * 0.5;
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
        foot.shift = undefined;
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
      ride((bodyU ?? sum / 2) + standHeight(c));
      return;
    }
    this.boundPose = null;
    if (this.boundFront != null && mode === 'walk') {
      // down on the leading foot: it takes the weight, the trailing one comes through
      const front = this.boundFront, rear = 1 - front;
      this.boundFront = null;
      this.lastBoundFront = front;
      // (it settles onto its ground: from a body riding a roof's height to the street under the
      // foot is a storey, and set down there in one frame the foot fell it at once)
      this.feet[front].settling = true;
      this.feet[front].pitch = 0;
      this.landed = front;
      this.lastStep = rear;
      this.step(rear, body, ground, 0.28, 0.5);
      // The trailing foot is already lifted. Only add the part of its swing
      // still needed above the landing, instead of lifting it twice.
      const trailing = this.feet[rear];
      trailing.clear = trailing.clearTo = Math.max(0, trailing.clear ?? 0)
        - Math.min(c.lift, Math.max(0, trailing.u - trailing.to.u));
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
        foot.shift = undefined;
        foot.e += (home.e + fe * lead - foot.e) * follow;
        foot.n += (home.n + fn * lead - foot.n) * follow;
        foot.yaw += wrap(body.heading - foot.yaw) * k;
        const under = (mode === 'air' ? bodyU : null) ?? ground(foot.e, foot.n) ?? foot.u;
        if (mode === 'air') {
          // hanging under the body, from where it was: out of a bound (its speed lost in the
          // air) or a stride the foot was up at the top of its swing, and fell from there in a frame
          foot.hang = wasHanging ? (foot.hang ?? 0) * Math.exp(-dt * 16) : foot.u - under - this.airFootLift;
          foot.u = under + this.airFootLift + foot.hang;
        } else foot.u = under;
        foot.pitch *= 1 - k;
        foot.roll *= 1 - k;
        sum += foot.u;
      });
      this.idle = 0;
      this.pace += (0 - this.pace) * (1 - Math.exp(-dt * 6));
      this.wasHanging = mode === 'air';
      if (mode === 'air') ride((bodyU ?? sum / 2) + standHeight(c));
      else {
        this.airFootLift = 0;
        // crouched over the sliding feet, ready to take the push
        const wanted = sum / 2 + standHeight(c) - 0.45;
        this.pelvis += (wanted - this.pelvis) * (1 - Math.exp(-dt * 10));
      }
      return;
    }
    this.airFootLift = 0;
    this.idle = way ? 0 : this.idle + dt;
    // a foot in the air keeps aiming for where the body will be when it lands: the body speeds
    // up, pulls up, turns or sidesteps mid-stride, and a foot bound for where it was going to
    // be came down far behind or ahead of it (it stumbled and sank between them)
    this.feet.forEach((foot, i) => {
      if (foot.swing == null) return;
      const left = (1 - foot.swing) * foot.duration;
      // …sooner the less time it has left, so it is there when it lands
      const k = 1 - Math.exp(-dt * Math.max(giant ? 6 : 12, (giant && !way ? 5 : 4) / Math.max(left, dt)));
      if (foot.swing < COMMIT) foot.to.yaw += wrap(body.heading - foot.to.yaw) * k;
      if (foot.swing < COMMIT && !foot.kept) {
        // a landing a storey up or down from the one it is bound for, with no time left to get
        // there, it does not take: it keeps the one it has for this step (turning along a roof's
        // edge its landing went from the roof to the street late in the swing, and the foot fell
        // ten storeys in a frame to be there)
        // A high-stepping gait does not give the leg more time to change
        // from a roof to the street during the descent.
        const far = Math.min(c.lift, (c.thigh + c.shin) * 0.16) * (0.5 + 6 * left);
        const spot = this.landing(i, body, left + this.stanceLead(body, foot.beyond ?? 0), foot.from);
        // the body asks for somewhere else by now: the foothold there, and the way to it, looked at afresh
        const offset = foot.shift;
        const crowded = offset && (offset.e !== 0 || offset.n !== 0) &&
          this.spacing(foot, spot.e + offset.e, spot.n + offset.n, body.heading) < c.footWidth;
        if (crowded || !foot.aim || Math.hypot(spot.e - foot.aim.e, spot.n - foot.aim.n) > c.footLength * 0.25) {
          if (!this.aimAt(foot, spot, body, ground, false, far)) foot.kept = true;
        }
        const shift = foot.shift ?? { e: 0, n: 0 };
        const de = spot.e + shift.e - foot.to.e, dn = spot.n + shift.n - foot.to.n;
        // A late correction should slow down with the foot, even as the prediction
        // filter gets faster. Leave a large change of course to the next step.
        const distance = Math.hypot(de, dn);
        // Limit late corrections to the length of the actual swing, even on a fast chassis.
        const swingLength = Math.min(this.maxStep, 4 * c.stride);
        const maxMove = swingLength * 4 * (1 - foot.swing) * dt / foot.duration;
        const adjust = distance > 0 ? Math.min(k, maxMove / distance) : 0;
        if (!foot.kept && foot.land && distance * adjust > 1e-4) {
          // the landing moves: the ground under it now
          const under = ground(foot.to.e + de * adjust, foot.to.n + dn * adjust) ?? foot.land.u;
          if (Math.abs(under - foot.land.u) > far) foot.kept = true;
          else foot.land.u = under;
        }
        if (!foot.kept) {
          foot.to.e += de * adjust;
          foot.to.n += dn * adjust;
        }
      }
      if (foot.land) {
        foot.to.u += (foot.land.u - foot.to.u) * k;
        foot.to.pitch += (foot.land.pitch - foot.to.pitch) * k;
        foot.to.roll += (foot.land.roll - foot.to.roll) * k;
      }
      foot.clear = (foot.clear ?? 0) + ((foot.clearTo ?? 0) - (foot.clear ?? 0)) * (1 - Math.exp(-dt * 14));
      // a step begun at a stroll (or standing, tidying up) and the body off at full pace: it is
      // as quick as a step begun now, and aims as far past its landing as one
      if (foot.duration > duration * 1.05) {
        foot.beyond = (foot.beyond ?? 0) * duration / foot.duration;
        foot.duration = duration;
      }
      // the foot on the ground has only so long before the body is out of its leg's reach: this
      // one is down by then (a step begun at a stroll, the body off at full pace under it, left
      // the standing foot a leg and more behind)
      const other = this.feet[1 - i];
      if (other.swing == null) {
        const half = c.hipWidth * 0.5 * (i === 0 ? 1 : -1);
        const sin = Math.sin(body.heading), cos = Math.cos(body.heading);
        const pe = body.e + cos * half - other.e, pn = body.n - sin * half - other.n;
        const ve = body.ve - this.yawRate * half * sin, vn = body.vn - this.yawRate * half * cos;
        const vv = ve * ve + vn * vn;
        if (vv > 0.01) {
          const far = this.farthest;
          const pv = pe * ve + pn * vn;
          const inside = pv * pv - vv * (pe * pe + pn * pn - far * far);
          const until = inside <= 0 ? 0 : Math.max(0, (Math.sqrt(inside) - pv) / vv);
          const soonest = (1 - foot.swing) * (giant ? 0.3 : 0.16);
          const wanted = Math.max(soonest, until * 0.9);
          if (wanted < (1 - foot.swing) * foot.duration) {
            const quick = wanted / (1 - foot.swing);
            foot.beyond = (foot.beyond ?? 0) * quick / foot.duration;
            foot.duration = quick;
          }
        }
      }
    });
    // swing the feet in the air
    this.feet.forEach((foot, i) => {
      if (foot.swing == null) return;
      foot.swing = Math.min(1, foot.swing + dt / foot.duration);
      const hold = foot.hold ?? { lift: 0, place: 0 };
      const s = smooth(Math.max(0, Math.min(1, (foot.swing - hold.lift) / (1 - hold.lift - hold.place))));
      foot.e = foot.from.e + (foot.to.e - foot.from.e) * s;
      foot.n = foot.from.n + (foot.to.n - foot.from.n) * s;
      foot.yaw = foot.from.yaw + wrap(foot.to.yaw - foot.from.yaw) * s;
      const rise = foot.to.u - foot.from.u;
      const arc = Math.sin(Math.PI * foot.swing);
      const line = foot.from.u + rise * climbed(rise, foot.swing);
      foot.rest = line;
      // (the way was looked at as it lifted: this floor is only for what that missed, a post between two looks)
      const terrain = ground(foot.e, foot.n);
      const under = giant && terrain != null ? Math.min(terrain, Math.max(foot.from.u, foot.to.u) + c.lift * 0.65) : terrain;
      const plan = line + (c.lift + (foot.clear ?? 0)) * arc;
      const needed = Math.max(0, (under ?? -Infinity) + c.lift * 0.25 * arc - plan);
      // held up over what the look missed: off it in a moment, not in one frame; and the giant
      // up onto it in a moment too (out of a bound its foot is in the house already: it came
      // up through three storeys of it at once)
      const over = foot.over ?? 0;
      foot.over = needed < over ? needed + (over - needed) * Math.exp(-dt * 16)
        : giant ? over + (needed - over) * (1 - Math.exp(-dt * 20)) : needed;
      // The giant may be clearing a whole roof. Ease that extra height away
      // over the descent, before the final approach to the foothold.
      const fade = 1 - smooth(Math.max(0, 1 - (1 - foot.swing) / (giant ? 0.35 : 0.2)));
      foot.u = Math.max(plan + foot.over * fade, giant ? -Infinity : plan + needed);
      foot.pitch = foot.from.pitch + (foot.to.pitch - foot.from.pitch) * s;
      foot.roll = foot.from.roll + (foot.to.roll - foot.from.roll) * s;
      if (foot.swing >= 1) {
        foot.swing = null;
        // down on the ground itself where it came to within a hair of it (anything more it settles onto)
        foot.u = terrain != null && Math.abs(terrain - foot.to.u) < 0.05 ? terrain : foot.to.u;
        foot.pitch = foot.to.pitch;
        foot.roll = foot.to.roll;
        this.landed = i;
      }
    });
    // a planted foot whose ground came in late (or moved: a tile's finer mesh) settles onto it,
    // quickly but not in one frame (the hips stand on it)
    for (const foot of this.feet) {
      if (foot.swing != null) { foot.settling = false; continue; }
      const under = ground(foot.e, foot.n);
      if (under == null) continue;
      if (Math.abs(under - foot.u) > 0.35) foot.settling = true;
      if (!foot.settling) continue;
      // (…nor storeys of it: down from a roof that is no longer there, as fast as a foot is put down)
      const most = c.lift * 12 * dt;
      foot.u += Math.max(-most, Math.min(most, (under - foot.u) * (1 - Math.exp(-dt * 14))));
      if (Math.abs(under - foot.u) < 0.02) { foot.u = under; foot.settling = false; }
    }
    // start a step: only with both feet down, the one furthest from where it should be (and not while a stamp waits its turn)
    if (!this.holdSteps && this.feet[0].swing == null && this.feet[1].swing == null) {
      let best = -1, worst = 0;
      const needs = [0, 0];
      const moving = way != null;
      const tolerance = 0.18 * this.size;
      this.feet.forEach((foot, i) => {
        const home = moving ? this.home(body, i === 0 ? -1 : 1, 0) : this.landing(i, body, 0, foot);
        const de = foot.e - home.e, dn = foot.n - home.n;
        let off = Math.hypot(de, dn);
        // A flat foothold chosen beside a kerb is a valid resting position.
        // Trying to undo its offset picks the same spot and lifts the foot forever.
        if (!moving && foot.shift && off > tolerance && this.canRest(foot, off, foot.u)) {
          off = Math.min(off, Math.hypot(de - foot.shift.e, dn - foot.shift.n));
        }
        const turned = Math.abs(wrap(body.heading - foot.yaw)) * c.footLength * 0.6;
        const need = Math.max(off, turned);
        needs[i] = need;
        // walking: a stride's lag; standing: tidy up a sloppy stance after a moment
        const limit = turning ? c.stride * 0.30 : moving ? c.stride * 0.5 : this.idle > 0.25 ? tolerance : Infinity;
        if (need > limit && need > worst) { worst = need; best = i; }
      });
      // Walking, the other foot goes as soon as this one is down. The first
      // step starts immediately, so the rhythm starts even.
      if (moving) {
        // setting off (or after a change of way): the foot furthest back along the way it goes
        const behind = (f: Foot) => (f.e - body.e) * body.ve + (f.n - body.n) * body.vn;
        let pick = this.lastStep >= 0 ? 1 - this.lastStep : behind(this.feet[0]) <= behind(this.feet[1]) ? 0 : 1;
        // The outer foot lands farther ahead on a turn. Only step with it
        // twice if it has really fallen behind, not just because it is farther out.
        if (!giant && needs[1 - pick] > needs[pick] + 0.5 && behind(this.feet[1 - pick]) < behind(this.feet[pick])) pick = 1 - pick;
        // At a crawl let the stance open between steps. Still take the first
        // step on cue, and never hold a foot back on a turn or a reversal.
        if (this.lastStep < 0 || reversed || Math.abs(this.yawRate) > 0.12
          || speed * duration >= c.stride * 0.65 || needs[pick] > this.stanceLag(speed)) best = pick;
      }
      if (giant && best >= 0 && best === this.lastStep) {
        const other = 1 - best;
        best = turning || needs[other] > tolerance ? other : -1;
      }
      if (best >= 0) {
        // setting off: a half step first (half the time, landing half as far ahead), so the
        // other foot is not left a whole stride behind and both stride evenly from the start
        const first = moving && this.lastStep < 0;
        // Keep the dinosaur's full step while travelling straight. Tight turns can still
        // hurry an overdue foot so it catches up with the moving hip.
        // A normal trailing foot is already a stride behind, plus a frame of travel.
        const overdue = needs[best] > c.stride * (giant ? 1.45 : 1.3);
        const hurry = overdue && (!giant || turning || !moving) ? (giant ? 0.82 : 0.7) : 1;
        this.step(best, body, ground, first ? duration * 0.5 : duration * hurry, first ? duration : duration * 1.5 * hurry);
        this.lastStep = best;
      }
    }
    const swinging = this.feet.some((foot) => foot.swing != null);
    if (!giant && !swinging && this.idle > 1) this.lastStep = -1;
    this.pace += ((swinging ? Math.min(1, speed / 4 + 0.35) : 0) - this.pace) * (1 - Math.exp(-dt * 6));
    // the pelvis: the stance height over the feet, lowered as far as either leg must to reach
    const reach = (c.thigh + c.shin) * (this.size > 1 ? 0.96 : 0.985);
    let top = Infinity, sum = 0;
    // the giant's foot in the air bends its knee as it comes through: only a foot on the ground
    // holds the hips down (a running stride's back foot, far behind, pulled it to its knees)
    const planted = this.feet.filter(foot => foot.swing == null).length;
    this.feet.forEach((foot, i) => {
      const half = c.hipWidth * 0.5 * (i === 0 ? -1 : 1);
      // a foot in the air counts at its height without the arc: that runs from where it stood to
      // where it lands with no jump at either end, nor when its landing is moved (the landing's
      // own height, taken whole from the first frame, threw the hips a storey at a roof's edge)
      const stands = foot.swing == null ? foot.u : foot.rest ?? foot.to.u;
      const he = body.e + Math.cos(body.heading) * half, hn = body.n - Math.sin(body.heading) * half;
      const flat = Math.hypot(foot.e - he, foot.n - hn);
      // …but it will carry them once it is down: they come within its reach as it nears its
      // landing, not all at once the frame it lands (one foot on a roof and one in the street,
      // the hips dropped a storey at every other footfall)
      const slack = giant && planted === 1 && foot.swing != null && speed > 12 ? (1 - smooth(foot.swing)) * (c.thigh + c.shin) * 0.6 : 0;
      top = Math.min(top, stands + c.ankle + Math.sqrt(Math.max(0.5, reach * reach - flat * flat)) + slack);
      sum += stands;
    });
    const phase = Math.cos(Math.PI * (this.feet[0].swing ?? this.feet[1].swing ?? 0));
    const bob = c.bob * this.pace * (giant ? Math.abs(phase) : phase * phase);
    // never more than half a metre down: a foot still out of reach straightens its leg (and
    // steps next) instead of the whole mech kneeling to it
    const level = sum / 2 + standHeight(c);
    // One foot over a depression must not pull the entire chassis through the surface.
    // With both feet on the same level, keep their exact reach while turning and walking.
    let wanted = Math.min(level - bob, top);
    if (!giant) wanted = Math.max(level - MAX_CROUCH, wanted);
    else if (bodyU != null && bodyU > sum / 2) {
      // Blend in support from the roof as the feet cross its edge.
      const floor = bodyU + standHeight(c) - Math.max(1.8, c.bob);
      wanted += Math.max(0, floor - wanted) * smooth(Math.min(1, (bodyU - sum / 2) / 2.4));
    }
    // down quickly if a leg would come short, up gently; never in one frame (held to the legs'
    // reach to the hair, the giant's hips jumped metres whenever a foot's ground changed)
    this.pelvis = wanted < this.pelvis ? wanted + (this.pelvis - wanted) * Math.exp(-dt * 30) : this.pelvis + (wanted - this.pelvis) * (1 - Math.exp(-dt * 8));
  }

  /**
   * A stamp on the spot: foot `i` (planted, the other one too) goes up `height` m over a step's
   * lift and slams down where it stood, in `duration` s. False when a foot is in the air.
   */
  /** a stamp on the spot is due: no step of its own begins till it has had it */
  holdSteps = false;

  /** how high a step lifts the foot (m) */
  get chassisLift() { return this.chassis.lift; }

  stamp(i: number, duration: number, height = 0) {
    const foot = this.feet[i];
    if (foot.swing != null || this.feet[1 - i].swing != null) return false;
    foot.rest = foot.u;
    foot.from = footPose(foot);
    foot.to = { ...foot.from };
    // (it keeps its spot: not aimed anew after the body, which stands)
    foot.kept = true;
    foot.land = undefined;
    foot.aim = foot.shift = undefined;
    foot.hold = undefined;
    foot.over = 0;
    foot.clear = foot.clearTo = height;
    foot.duration = duration;
    foot.beyond = 0;
    foot.swing = 0;
    this.lastStep = i;
    return true;
  }

  /** Lift foot `i` for a step of `duration` s, to land where the body will be `lead` s from now. */
  private step(i: number, body: GaitBody, ground: GroundFn, duration: number, lead: number) {
    const foot = this.feet[i];
    foot.rest = foot.u;
    foot.from = footPose(foot);
    foot.over = 0;
    foot.kept = false;
    foot.land = undefined;
    const ahead = this.stanceLead(body, lead - duration);
    this.aimAt(foot, this.landing(i, body, duration + ahead, foot.from), body, ground, true);
    const land = foot.land!, shift = foot.shift!, aim = foot.aim!;
    foot.to = { e: aim.e + shift.e, n: aim.n + shift.n, u: land.u, yaw: body.heading, pitch: land.pitch, roll: land.roll };
    foot.clear = foot.clearTo ?? 0;
    foot.beyond = Math.max(0, lead - duration);
    // A small correction on level ground is quicker than a full stride.
    if (foot.clear < 0 && this.idle > 0.25) duration *= Math.sqrt(1 + foot.clear / this.chassis.lift);
    foot.duration = duration;
    foot.swing = 0;
  }

  /** Check a foothold offset against the same lower limit the hips will use at rest. */
  private canRest(foot: Foot, offset: number, height: number) {
    const c = this.chassis, other = this.feet[foot === this.feet[0] ? 1 : 0];
    const low = standHeight(c) + (height + other.u) / 2 - MAX_CROUCH;
    return Math.hypot(offset, low - height - c.ankle) <= c.thigh + c.shin;
  }

  /** Signed lateral distance from the planted foot. Negative means the legs would cross. */
  private spacing(foot: Foot, e: number, n: number, heading: number) {
    const left = foot === this.feet[0];
    const other = this.feet[left ? 1 : 0];
    if (other.swing != null) return Infinity;
    return ((e - other.e) * Math.cos(heading) - (n - other.n) * Math.sin(heading)) * (left ? -1 : 1);
  }

  private stanceLag(speed: number) {
    return this.chassis.stride * (0.28 + 0.2 * Math.min(1, speed / (0.1 * this.chassis.speed)));
  }

  /** At a crawl leave about as much room ahead of the hip as the planted foot can lag
   * behind it. Otherwise two short steps bunch up, followed by a long pause. */
  private stanceLead(body: GaitBody, seconds: number) {
    const speed = Math.hypot(body.ve, body.vn);
    if (speed <= 0.2 || seconds <= 0 || Math.abs(this.yawRate) > 0.12 || Math.abs(body.accel ?? 0) >= 2) return seconds;
    return Math.max(seconds, this.stanceLag(speed) / speed);
  }

  /** Where foot `i` should come down, within reach and without crossing the planted leg. */
  private landing(i: number, body: GaitBody, lead: number, from: { e: number; n: number }) {
    const c = this.chassis;
    const side = i === 0 ? -1 : 1;
    const home = this.home(body, side, lead);
    let de = home.e - from.e, dn = home.n - from.n;
    const reach = Math.hypot(de, dn);
    if (reach > this.maxStep) { de *= this.maxStep / reach; dn *= this.maxStep / reach; }
    let e = from.e + de, n = from.n + dn;
    const apart = this.spacing(this.feet[i], e, n, body.heading);
    const least = c.footWidth;
    if (apart < least) {
      e += Math.cos(body.heading) * side * (least - apart);
      n -= Math.sin(body.heading) * side * (least - apart);
    }
    return { e, n };
  }

  /**
   * A step is bound for `spot`: the foothold picked for it (see foothold), the ground and the
   * slope there, and what the swing has to clear on its way.
   */
  private aimAt(foot: Foot, spot: { e: number; n: number }, body: GaitBody, ground: GroundFn, lifting = false, far = Infinity) {
    const hold = this.foothold(foot, spot, body.heading, ground);
    // (in the air already, and the foothold there more than `far` up or down from the one it is bound for: not taken)
    if (foot.land && Math.abs(hold.u - foot.land.u) > far) return false;
    foot.aim = spot;
    foot.shift = { e: hold.e - spot.e, n: hold.n - spot.n };
    foot.land = { u: hold.u, pitch: hold.pitch, roll: hold.roll };
    // the way there, looked at now and not only under the foot as it goes: the foot is up
    // before a kerb, not thrown up it in a frame as it meets it
    const c = this.chassis;
    const rise = hold.u - foot.from.u;
    // (the giant's foot goes through what is taller than a step over both ends, not over it)
    const cap = this.size > 1 ? Math.max(foot.from.u, hold.u) + c.lift * 0.65 : Infinity;
    const way = SCAN.map(({ along }) => {
      const terrain = ground(foot.from.e + (hold.e - foot.from.e) * along, foot.from.n + (hold.n - foot.from.n) * along);
      return terrain == null ? null : Math.min(terrain, cap);
    });
    // a wall at its toes as it lifts, or an edge at its heel where it lands: straight up first,
    // straight down last (decided as it lifts: moved later, the foot would jump along its way)
    if (lifting) {
      const wall = (terrain: number | null, base: number) =>
        terrain == null ? 0 : 0.25 * Math.max(0, Math.min(1, (terrain - base - c.lift * 0.2) / c.lift));
      foot.hold = { lift: wall(way[0], foot.from.u), place: wall(way[way.length - 1], hold.u) };
    }
    const held = foot.hold ?? { lift: 0, place: 0 };
    // Lower a short settling step, retaining enough lift to clear the entire path.
    const distance = Math.hypot(hold.e - foot.from.e, hold.n - foot.from.n, rise);
    const settling = Math.abs(this.yawRate) < 0.12 &&
      (this.idle > 0.25 || Math.hypot(body.ve, body.vn) < c.speed * 0.3);
    let clear = settling ? c.lift * (Math.max(0.35, Math.min(1, distance / c.stride)) - 1) : 0;
    SCAN.forEach((sample, i) => {
      const terrain = way[i];
      if (terrain == null) return;
      const swing = held.lift + (1 - held.lift - held.place) * sample.swing;
      const arc = Math.sin(Math.PI * swing);
      const short = terrain + c.lift * 0.15 - (foot.from.u + rise * climbed(rise, swing) + c.lift * arc);
      clear = Math.max(clear, short / arc);
    });
    foot.clearTo = Math.min(clear, c.lift * 3);
    return true;
  }

  /**
   * The foothold for a step bound for `spot`: there, if the sole lies whole on it; half over an
   * edge (a kerb, a roof's rim: its middle off the plane through its ends), a place close by
   * where it does, shorter or longer or to one side, the nearer the better. The giant treads
   * where it treads: its sole is wider than most of what it stands on.
   */
  private foothold(foot: Foot, spot: { e: number; n: number }, heading: number, ground: GroundFn) {
    const c = this.chassis;
    const fe = Math.sin(heading), fn = Math.cos(heading);
    const re = Math.cos(heading), rn = -Math.sin(heading);
    const half = c.footLength * 0.45, side = c.footWidth * 0.45;
    const clamp = (a: number) => Math.max(-0.45, Math.min(0.45, a));
    const look = (e: number, n: number) => {
      const u = ground(e, n) ?? foot.u;
      // the slope under the sole: toe against heel, outside against inside
      const toe = ground(e + fe * half, n + fn * half, false), heel = ground(e - fe * half, n - fn * half, false);
      const right = ground(e + re * side, n + rn * side, false), left = ground(e - re * side, n - rn * side, false);
      const pitch = toe != null && heel != null ? clamp(Math.atan2(toe - heel, half * 2)) : 0;
      const roll = right != null && left != null ? clamp(Math.atan2(left - right, side * 2)) : 0;
      const rough = (toe != null && heel != null ? Math.abs(u - (toe + heel) / 2) : 0)
        + (right != null && left != null ? Math.abs(u - (right + left) / 2) : 0);
      return { e, n, u, pitch, roll, rough };
    };
    let best = look(spot.e, spot.n);
    if (this.size > 1 || best.rough <= c.footLength * 0.05) return best;
    // along the step (or the way it faces, stepping on the spot) and across it
    let ae = spot.e - foot.from.e, an = spot.n - foot.from.n;
    const far = Math.hypot(ae, an);
    if (far > 0.3) { ae /= far; an /= far; } else { ae = fe; an = fn; }
    let price = best.rough;
    for (const [along, across] of [[-0.5, 0], [0.5, 0], [0, 0.5], [0, -0.5], [-1, 0], [1, 0]]) {
      const e = spot.e + (ae * along - an * across) * c.footLength, n = spot.n + (an * along + ae * across) * c.footLength;
      if (Math.hypot(e - foot.from.e, n - foot.from.n) > this.maxStep) continue;
      // Going around an edge must not put this sole on the supporting foot.
      if (this.spacing(foot, e, n, heading) < c.footWidth) continue;
      const found = look(e, n);
      const offset = c.footLength * Math.hypot(along, across);
      if (!this.canRest(foot, offset, found.u)) continue;
      const cost = found.rough + 0.15 * offset;
      if (cost < price - 1e-6) { best = found; price = cost; }
    }
    return best;
  }
}
