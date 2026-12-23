import { eastNorth } from '../meters.ts';
import { offsetPosition, type Position, type VehicleController } from '../VehicleController.ts';
import { WORM_CREEP, WORM_DEPTH, WORM_LENGTH, WORM_RADIUS, WORM_RAMP, WORM_REAR_S, WORM_SCALE, WORM_SPEED, WORM_TURN_RATE } from './MechSpec.ts';

// The mech worm. Its rings do not move on their own: each lies on the path the head has crawled
// (so turning, the body follows the head round, and every ring rests on the ground under it),
// bunching and stretching a little as a wave of contraction runs back along it. Where it has
// gone into the ground its path dips down; where it came up again, the path climbs back out.

/** The segments from the front end back: their length along the body (joint included) and their radius (m). */
export const WORM_RINGS: readonly { length: number; radius: number }[] = [
  // о0ООО0о
  { length: 6, radius: 2.7 },
  { length: 7, radius: 3.6 },
  { length: 8, radius: 4.4 },
  { length: 8, radius: 4.4 },
  { length: 8, radius: 4.4 },
  { length: 7, radius: 3.6 },
  { length: 6, radius: 2.7 },
].map(({ length, radius }) => ({ length: length * WORM_SCALE, radius: radius * WORM_SCALE }));
/** Where each ring's middle is, back from the tips of the jaws (m). */
export const WORM_STATIONS = WORM_RINGS.reduce<number[]>((at, ring, i) => {
  at.push(i === 0 ? ring.length / 2 : at[i - 1] + WORM_RINGS[i - 1].length / 2 + ring.length / 2);
  return at;
}, []);
/** How much of the body stands up when it rears on its tail (m from the jaws): all but the last two segments, which it stands on. */
const FOOT = WORM_RINGS.length - 2;
const REAR_PIVOT = WORM_STATIONS[FOOT] - WORM_RINGS[FOOT].length / 2;
/** The bend at the bottom of the reared column (m). */
const REAR_BEND = 12 * WORM_SCALE;
const BELLY = 0.9 * WORM_RADIUS;
/** The contraction wave: its length along the body (m) and how far a ring slides with it (m). */
const WAVE = 24 * WORM_SCALE;
const SLIDE = 0.32 * WORM_SCALE;
/** Up out of the ground half way (S under the ground): this much of it, from the jaws, stands up out of the hole (m). */
const PEEK_SPAN = 18 * WORM_SCALE;
/** how long it takes to come up out of the ground half way, or to sink back (s) */
export const WORM_PEEK_S = 0.55;
/** stood up half way, the rings close up on one another (no gaps between them): of their spacing */
const PEEK_PRESS = 0.92;
/**
 * RMB half way up: it arches forward over the top and bites back into the ground ahead, the whole of
 * it pouring through the arch into the new hole. How far it rises out of the old hole before the
 * arch, and the arch's radius (m).
 */
const ARCH_RISE = 6 * WORM_SCALE;
const ARCH_R = 6 * WORM_SCALE;
const SHAFT_RADIUS = WORM_DEPTH * 0.72;
/** where the new hole is: this far ahead of the one it stood up out of (m) */
export const WORM_ARCH_SPAN = 2 * ARCH_R;
/** the arch's length over the ground, hole to hole (m) */
const ARCH_OVER = 2 * ARCH_RISE + Math.PI * ARCH_R;
/** how far along the arch from the old hole (m) the ring at station `c` is, once `q` m of the body has poured through */
const archAlong = (c: number, q: number) => (PEEK_SPAN - c) * PEEK_PRESS + q;
/** the jaws reach the ground ahead once this much has poured through (m): the new hole opens */
export const WORM_ARCH_BITE = ARCH_OVER - archAlong(0, 0);
/** all of it has gone down the new hole (m poured through) */
const ARCH_END = ARCH_OVER + 9 * WORM_SCALE - archAlong(WORM_STATIONS[WORM_STATIONS.length - 1], 0);
/** The drive resumes about 60 m past the bite. Keep the steering and water checks independent
 * of how far the tail needs to sink before its pincers clear the surface. */
const ARCH_ADVANCE = WORM_ARCH_SPAN + 0.6 * WORM_LENGTH;
/** Distance from the moving drive point to the fixed second shaft. */
export const archBiteAhead = (q: number) => WORM_ARCH_SPAN - q * ARCH_ADVANCE / ARCH_END;
/** how long the column takes to bow over into the arch (s), and how fast the body pours through it (m/s): as long a pour however big it is */
const ARCH_BEND_S = 0.3;
const ARCH_FLOW = 26 * WORM_SCALE;
/** Turn from a vertical shaft into the horizontal tunnel at depth. */
function shaftPoint(down: number, side: number) {
  const radius = SHAFT_RADIUS;
  const along = Math.max(0, down - (WORM_DEPTH - radius));
  const turn = Math.min(Math.PI / 2, along / radius);
  return { x: side * (radius * (1 - Math.cos(turn)) + along - radius * turn),
    y: -down + along - radius * Math.sin(turn) };
}
/** The standing column and its arch are the same path. Increase curvature while bowing, keeping arc length. */
function archPoint(a: number, bow: number) {
  if (a < 0) return shaftPoint(-a, -1);
  if (a > ARCH_OVER) {
    const below = shaftPoint(a - ARCH_OVER, 1);
    return { x: WORM_ARCH_SPAN + below.x, y: below.y };
  }
  if (a <= ARCH_RISE || bow < 1e-6) return { x: 0, y: a };
  if (a >= ARCH_OVER - ARCH_RISE) return { x: WORM_ARCH_SPAN, y: ARCH_OVER - a };
  const radius = ARCH_R / bow, turn = (a - ARCH_RISE) / radius;
  return { x: radius * (1 - Math.cos(turn)), y: ARCH_RISE + radius * Math.sin(turn) };
}
/** an arch dive under way: how far the column has bowed over (0…1), how much has poured through (m), from where and which way */
export type WormArch = { bend: number; q: number; at: Position; heading: number };
/**
 * RMB up on its tail: a bite slammed down onto the ground like the crack of a whip, somewhere across
 * the fan ahead (rad wide): the column unrolls onto the ground from its foot up, each segment
 * coming down in turn along a curve, the jaws last and hardest; then it rolls back up. How long all
 * of it takes (s), and the share of that when the jaws hit the ground.
 */
const SLAM_FAN = (240 * Math.PI) / 180;
export const WORM_SLAM_S = 0.6;
export const WORM_SLAM_HIT = 0.42;
/** a slam under way: how far through it (0…1) and which way it falls (rad, like a heading) */
export type WormSlam = { p: number; bearing: number };
/** The strike gathers speed, rests briefly on impact and curls back up. */
function slamLaid(p: number) {
  if (p < WORM_SLAM_HIT) return smooth(p / WORM_SLAM_HIT);
  const release = WORM_SLAM_HIT + 0.05;
  return 1 - smooth((p - release) / (1 - release));
}
/** A boss strikes from its hole. Roll the exposed neck down, feeding the bend from below. */
function peekStrike(a: number, laid: number) {
  const start = SHAFT_RADIUS - WORM_DEPTH;
  const radius = BELLY - start;
  const turn = laid * Math.PI / 2;
  const along = a - start + laid * radius * (Math.PI / 2 - 1);
  if (along < 0) return shaftPoint(-start - along, -1);
  const angle = Math.min(turn, along / radius);
  const rest = along - radius * angle;
  return { x: radius * (1 - Math.cos(angle)) + rest * Math.sin(angle),
    y: start + radius * Math.sin(angle) + rest * Math.cos(angle) };
}
/**
 * RMB tapped flat on the ground: the whole of it snaps round into a letter C, both ends to one side
 * and the middle bulging to the other, then squirms back into line; the next tap bends it the other
 * way. How long it takes (s), the share of that when it hits, and how far each end turns (rad).
 */
export const WORM_SWIPE_S = 0.75;
export const WORM_SWIPE_HIT = [0.2, 0.72] as const;
const SWIPE_ARC = (105 * Math.PI) / 180;
const SWIPE_MIDDLE = (WORM_RINGS.length - 1) / 2;
const SWIPE_LAG = 0.18;
const SWIPE_HOP = 1.2 * WORM_SCALE;
/** a C strike under way: how far through it (0…1), and to which side its ends go (1 right, -1 left) */
export type WormSwipe = { p: number; side: number };
/** Which way the strike of this count goes: this way and that by turns. */
export const swipeSide = (seq: number) => seq % 2 ? 1 : -1;
/** Drawn back a little the other way, whipped round, then eased home. */
function swipeSwing(t: number) {
  if (t < 0.2) return -0.15 * smooth(t / 0.2);
  if (t < 0.55) return mix(-0.15, 1, smooth((t - 0.2) / 0.35));
  return 1 - smooth((t - 0.55) / 0.45);
}
/** What the body is doing beyond crawling, rearing and standing up half way: arching into the ground, slamming it, snapping into a C. */
export type WormMoves = { arch?: WormArch | null; slam?: WormSlam | null; swipe?: WormSwipe | null };

export type WormKeys = ReadonlySet<string>;

/** the second press of W (or S) this soon after the first stands it up on its other end (ms) */
const STAND_TAP_MS = 320;

/**
 * Driving it. It has a head at either end: W crawls one way, S the other, at one pace, and nothing
 * else moves it (A/D alone creep on as they turn). Turning about, the end that leads is where it is
 * driven from. RMB only says how deep: held, it goes into the ground as it crawls and stays there;
 * let go, it comes out as it crawls. No key, and it stays as it is, half in the ground too.
 * WW or SS (the second press held) stands that end up: on the ground, or with RMB held out of the
 * ground, its other end staying under. The key let go then, it arches over into the ground ahead.
 */
export class WormDrive {
  /** underground (it went in and has not come up yet) */
  under = false;
  /** 0 flat … 1 up on its tail */
  rear = 0;
  /** RMB let go under the ground: up out of it half way, jaws wide, roaring (0 under … 1 up) */
  peek = 0;
  /** it is coming up half way, or standing there (until W pulls it out or RMB takes it back under) */
  peeking = false;
  /** counts each time it comes up half way, so what draws it roars once */
  peekSeq = 0;
  /** there is room over its head to come up (no house, no water): set each step by what drives it */
  peekOk = true;
  /** there is room ahead, where it would crawl out: set each step by what drives it */
  exitOk = true;
  /** RMB let go with its key held: straight on through the top of the shaft. */
  private pullingOut = false;
  /** the key of the end that leads, W or S */
  lead: 'KeyW' | 'KeyS' = 'KeyW';
  /** counts the times it turned about, so what draws it turns its body round once each */
  flipSeq = 0;
  /** the key pressed twice and still held: this end up */
  private stand: string | null = null;
  private tapped = { key: '', at: -Infinity };
  /** where it has crawled: which of it is in the ground, and where its other end lies */
  private path = new WormBody();
  /** the count of dives and surfacings, so the body that draws it sees each one once */
  seq = 0;
  /** RMB half way up: arching over into the ground ahead */
  arch: WormArch | null = null;
  /** counts the arch dives done, so the body lays itself out under the ground ahead once each */
  archSeq = 0;
  /** RMB up on its tail: a bite slammed down onto the ground */
  slam: WormSlam | null = null;
  /** counts the slams, so what draws it roars once each */
  slamSeq = 0;
  /** RMB pressed while it was still rising (or slamming): the next slam comes as soon as it can */
  private slamWanted = false;
  /** RMB tapped flat on the ground: the body snapping into a C */
  swipe: WormSwipe | null = null;
  /** counts those strikes, so what draws them sounds each once; each goes the other way from the last */
  swipeSeq = 0;

  reset() {
    this.path = new WormBody();
    this.lead = 'KeyW';
    this.stand = null;
    this.under = false;
    this.rear = 0;
    this.peek = 0;
    this.peeking = false;
    this.pullingOut = false;
    this.arch = null;
    this.slam = null;
    this.slamWanted = false;
    this.swipe = null;
    this.seq++;
  }

  /** W or S pressed (ms): the second time soon after the first, that end stands up while it is held. */
  tap(key: string, now: number) {
    if (this.tapped.key === key && now - this.tapped.at < STAND_TAP_MS) {
      this.stand = key;
      this.tapped.at = -Infinity;
    } else this.tapped = { key, at: now };
  }

  /** the end that leads is to stand up */
  get standing() { return this.stand === this.lead; }

  /**
   * The key of its other end alone held: that end leads now, and the car is there, facing out.
   * Says where (false: it leads already, or it is up, arching or striking: that is done first).
   */
  turnAbout(body: VehicleController, keys: WormKeys, altitude = 0) {
    const other = this.lead === 'KeyW' ? 'KeyS' : 'KeyW';
    if (keys.has(this.lead) || !keys.has(other) || this.arch || this.slam || this.swipe || this.rear > 0) return null;
    if (this.peek > 0) { this.peeking = false; return null; }
    this.path.follow(0, body.position, body.heading, altitude, this.under, this.seq, 0, 0, this.archSeq);
    const end = this.path.flip();
    if (end.under !== this.under) {
      this.under = end.under;
      this.path.seq = ++this.seq;
    }
    this.lead = other;
    this.flipSeq++;
    body.position = [...end.p] as Position;
    body.heading = end.heading;
    body.speed = 0;
    return end;
  }

  /** Up on its tail: slam a bite down onto the ground somewhere across the fan ahead (false if not up, or slamming). */
  slamDown(body: VehicleController) {
    if (this.under || this.rear < 0.9 || this.slam) return false;
    this.slam = { p: 0, bearing: body.heading + (Math.random() - 0.5) * SLAM_FAN };
    this.slamSeq++;
    return true;
  }

  /** RMB pressed as it stands: slam now, or once it is up and the last slam is over. */
  slamSoon(body: VehicleController) {
    this.slamWanted = !this.slamDown(body);
  }

  /** Flat on the ground, all of it out: snap into a C, this way and that by turns. */
  bodySwipe() {
    if (this.under || this.passing || this.rear > 0 || this.swipe) return false;
    this.swipe = { p: 0, side: swipeSide(++this.swipeSeq) };
    return true;
  }

  /**
   * Half way up out of the ground: over in an arch and back into the ground ahead (false if not up,
   * or where `open` is false — it does not bite down into water).
   */
  archDive(body: VehicleController, open: (p: Position) => boolean = () => true) {
    if (!this.under || !this.peeking || this.peek < 0.5 || this.arch) return false;
    for (let m = 0; m < ARCH_ADVANCE; m += 4) {
      const along = Math.min(m + 4, ARCH_ADVANCE);
      if (!open(offsetPosition(body.position, Math.sin(body.heading) * along, Math.cos(body.heading) * along))) return false;
    }
    this.pullingOut = false;
    this.arch = { bend: 0, q: 0, at: [...body.position] as Position, heading: body.heading };
    return true;
  }

  /** The arch under way: it bows over, then pours through, its head's spot moving on ahead under the ground. */
  private stepArch(dt: number, body: VehicleController, arch: WormArch, open: (p: Position) => boolean) {
    body.strafe = body.slip = body.throttle = 0;
    this.peek = Math.min(1, this.peek + dt / WORM_PEEK_S);
    // Feed the body into the bend as it forms. Integrate the linear speed ramp even
    // on a frame that straddles the end of the bow.
    const before = arch.bend;
    arch.bend = Math.min(1, before + dt / ARCH_BEND_S);
    const bending = (arch.bend - before) * ARCH_BEND_S;
    const flow = Math.min(ARCH_FLOW * (dt - bending + bending * (before + arch.bend) / 2), ARCH_END - arch.q);
    const move = flow * ARCH_ADVANCE / ARCH_END;
    const next = offsetPosition(body.position, Math.sin(arch.heading) * move, Math.cos(arch.heading) * move);
    if (!open(next)) { body.speed = 0; return; }
    arch.q += flow;
    body.speed = arch.bend * ARCH_FLOW * ARCH_ADVANCE / ARCH_END;
    body.distance += move;
    body.position = next;
    if (arch.q >= ARCH_END) {
      // all of it down the new hole: a worm under the ground again, crawling on from here
      this.arch = null;
      this.peeking = false;
      this.peek = 0;
      this.archSeq++;
    }
  }

  /** Under the ground: up out of it half way where the head is (false if it cannot). */
  peekUp() {
    if (!this.under || this.passing || this.peek > 0 || !this.peekOk) return false;
    this.peeking = true;
    this.peekSeq++;
    return true;
  }

  /** its head is in the ground, on its way out too: no house or tree stops it there */
  get buried() { return this.under || this.path.tipDepth > 0.5; }

  /** some of it is still on the other side of a hole */
  get passing() { return this.path.straddles(this.under); }

  /** Into the ground where the head is; false while reared, snapping round or already under. */
  dive() {
    if (this.under || this.rear > 0.05 || this.swipe) return false;
    this.under = true;
    this.seq++;
    return true;
  }

  /** Up out of the ground where the head is. */
  surface() {
    // not while it is sinking back from half way up; from half way up it is pulled right out
    if (!this.under || this.peek > 0 && !this.peeking) return false;
    this.under = false;
    this.stand = null;
    this.peeking = false;
    this.pullingOut = false;
    this.seq++;
    return true;
  }

  /** RMB held (`dig`): down as it crawls (`go`), or its end up out of the ground. Let go: out as it crawls, where there is room. */
  private burrow(body: VehicleController, dig: boolean, go: boolean, dropped: boolean, open: (p: Position) => boolean) {
    if (dig) {
      // half way out of a hole its head comes right out first: down again from there it would break its back
      if (!this.under) { if (go && !this.standing && this.path.tipDepth < 0.01) this.dive(); }
      else if (this.standing) this.peekUp();
      // its key let go: over into the ground ahead (no room, water there: straight back down the hole)
      else if (this.peeking && (dropped || go) && !this.archDive(body, open)) this.peeking = false;
      return;
    }
    // the head has to be all the way down first, or the hole in and the hole out run together
    if (go && this.under && !this.peeking && this.exitOk && this.path.tipDepth > 0.99) this.surface();
  }

  /**
   * `open`: where the head may go while it is under the ground (false over water: it does not dig there).
   * `dig`: RMB held or not; null leaves it above or under the ground as it is. `altitude`: of the ground here.
   */
  step(dt: number, body: VehicleController, keys: WormKeys, open: (p: Position) => boolean = () => true, dig: boolean | null = null, altitude = 0) {
    this.path.follow(dt, body.position, body.heading, altitude, this.under, this.seq, body.speed, this.peek, this.archSeq);
    if (this.arch) { this.stepArch(dt, body, this.arch, open); return; }
    // a slam under way keeps it up on its tail till it is done
    if (this.slam && (this.slam.p += dt / WORM_SLAM_S) >= 1) this.slam = null;
    if (this.swipe && (this.swipe.p += dt / WORM_SWIPE_S) >= 1) this.swipe = null;
    const go = keys.has(this.lead), stood = this.standing;
    if (this.stand && !keys.has(this.stand)) this.stand = null;
    const rearing = (this.standing || this.slam != null) && !this.under && !this.passing && !this.swipe;
    this.rear = Math.max(0, Math.min(1, this.rear + (rearing ? 1 : -1) * dt / WORM_REAR_S));
    if (this.slamWanted && (!this.standing || this.slamDown(body))) this.slamWanted = false;
    if (dig != null) this.burrow(body, dig, go, stood && !this.standing, open);
    if (this.arch) return;
    // Both the tunnel and its exit ramp meet the vertical pose. Switching paths before it
    // gets there would move the partly raised head by the full depth of the tunnel in one frame.
    this.pullingOut = this.peeking && go && dig === false;
    if (this.pullingOut && this.peek === 1) this.surface();
    if (!this.under) this.peeking = false;
    this.peek = Math.max(0, Math.min(1, this.peek + (this.peeking ? 1 : -1) * dt / WORM_PEEK_S));
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const still = this.rear > 0 || this.peeking;
    const crawl = still ? 0 : go ? 1 : steer !== 0 ? WORM_CREEP : 0;
    // one pace, reached at once and dropped at once
    const goal = WORM_SPEED * crawl;
    body.speed = goal + (body.speed - goal) * Math.exp(-dt * 14);
    if (goal === 0 && body.speed < 0.05) body.speed = 0;
    // it turns as it crawls (the body follows the head round), not on the spot
    if (this.rear === 0) body.heading += steer * WORM_TURN_RATE * Math.min(1, body.speed / (WORM_SPEED * WORM_CREEP)) * dt;
    const move = body.speed * dt;
    const next = offsetPosition(body.position, Math.sin(body.heading) * move, Math.cos(body.heading) * move);
    // water ahead: it stays where it is and can turn along the bank (the pace is kept, so the turn still happens)
    if (move === 0 || open(next)) {
      body.distance += move;
      body.position = next;
    }
    body.strafe = body.slip = body.throttle = 0;
    body.revs += ((body.speed > 0.5 ? 0.4 : 0.08) - body.revs) * (1 - Math.exp(-dt * 6));
  }
}

type TrailPoint = { p: Position; s: number; u: number };
export type WormRingPose = {
  /** its middle, from the head's spot on the ground (m east, north, up) */
  e: number; n: number; u: number;
  /** which way along the body it faces, toward the head (a unit vector) */
  dir: { e: number; n: number; u: number };
  radius: number;
  /** how far into the ground (0 out … 1 deep under) */
  depth: number;
};

const smooth = (x: number) => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };

/**
 * Where on a ramp into the ground (m along it from where it starts to dip) the body goes through
 * the ground: the thickest ring's middle half its radius under it. The hole is there, not where
 * the ramp starts (the body still on the ground) nor where it ends (all of it deep under).
 */
const HOLE_ALONG = (() => {
  const r = Math.max(...WORM_RINGS.map(ring => ring.radius));
  // how deep the path is there (0…1): a ring's middle sinks by depth × (0.9 r + WORM_DEPTH) from 0.9 r up
  const wanted = (r * 0.9 + 0.5 * r) / (r * 0.9 + WORM_DEPTH);
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (smooth(mid) < wanted) lo = mid; else hi = mid; }
  return lo * WORM_RAMP;
})();
/** Crawling out of the ground, its head breaks through this far ahead (m), and is all the way up at the ramp's end. */
export const WORM_EXIT_AHEAD = WORM_RAMP - HOLE_ALONG;
type SpinePoint = { e: number; n: number; u: number; depth: number; /** where on the path */ s?: number };
const JOINTS = [0, ...WORM_RINGS.map((ring, i) => WORM_STATIONS[i] + ring.length / 2)];
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const shaftDepth = (u: number) => smooth(-u / (WORM_RADIUS * 1.6));

/**
 * The path the head has crawled and where the body lies on it. Feed it where the head is every
 * frame (`follow`); `pose` puts the rings down along it.
 */
export class WormBody {
  /** newest first; `s`: how far along the path, `u`: the ground there */
  private trail: TrailPoint[] = [];
  private head = 0;
  /** spans of the path that run underground: from where it went in to where it came up (open: Infinity) */
  private tunnels: { from: number; to: number; shaft?: number }[] = [];
  private phase = 0;
  private stir = 0;
  seq = -1;
  private archSeq = -1;
  /** where it last went into the ground or came out of it, once each, for the dirt flying */
  holes: { position: Position; altitude: number; out: boolean }[] = [];
  /** holes on the path ahead of the head (`s`), given out once the head has got there */
  private coming: { s: number; out: boolean }[] = [];

  /** The ground's height at a spot, where it is known: the body laid out behind the head rests on it. */
  ground: ((p: Position) => number | null | undefined) | null = null;
  /** the body is still only laid out behind the head (it has not crawled yet): laid again as the head settles */
  private laid = false;

  /** A player wreck keeps its own path when the driver respawns. */
  copyPath(source: WormBody) {
    this.trail = structuredClone(source.trail);
    this.tunnels = structuredClone(source.tunnels);
    this.head = source.head;
    this.phase = source.phase;
    this.stir = source.stir;
  }

  /** Lay the body out straight behind the head, on the ground under it (or, `under`, all of it in a tunnel under the ground). */
  reset(position: Position, heading: number, altitude: number, under = false) {
    const back = WORM_LENGTH + 30 * WORM_SCALE;
    this.head = back;
    this.trail = [];
    for (let d = 0; d <= back; d += 2) {
      const p = offsetPosition(position, -Math.sin(heading) * d, -Math.cos(heading) * d);
      this.trail.push({ p, s: back - d, u: d === 0 ? altitude : this.ground?.(p) ?? altitude });
    }
    this.tunnels = under ? [{ from: -Infinity, to: Infinity }] : [];
    this.holes = [];
    this.coming = [];
    this.laid = !under;
  }

  get ready() { return this.trail.length > 0; }

  /**
   * The head has come to `position` (its ground at `altitude`); `under`: it is underground (a
   * change opens or closes a tunnel here); `seq` changes with each dive or surfacing, `archSeq` with
   * each arch dive done (all of it down the new hole: it lies under the ground behind the head).
   */
  follow(dt: number, position: Position, heading: number, altitude: number, under: boolean, seq: number, speed: number, peek = 0, archSeq = 0) {
    if (!this.trail.length) this.reset(position, heading, altitude);
    if (archSeq !== this.archSeq) {
      const first = this.archSeq < 0;
      this.archSeq = archSeq;
      if (!first) { this.reset(position, heading, altitude, true); this.seq = seq; return; }
    }
    // not crawled yet (the car is still being put down, turned, the ground streaming in): lay it out
    // again where the head is now, so it never has to catch up with a body left lying the old way
    const d = eastNorth(this.trail[0].p, position);
    const step = Math.hypot(d.east, d.north);
    if (this.laid && !under && !this.tunnels.length && step < 1e-5) {
      this.reset(position, heading, altitude);
    }
    const last = this.trail[0];
    if (step > 60 * WORM_SCALE) { this.reset(position, heading, altitude, under); this.seq = seq; return; }
    if (step >= 1e-5) {
      this.laid = false;
      this.head += step;
      // Keep the tip current even at a crawl, without saving a point for every fraction of a metre.
      if (last.s - this.trail[1].s < 0.35) this.trail.shift();
      this.trail.unshift({ p: [...position] as Position, s: this.head, u: altitude });
    } else {
      // standing: the head turns on the spot, and its last point moves with it
      last.u = altitude;
    }
    const open = this.tunnels.length > 0 && this.tunnels[this.tunnels.length - 1].to === Infinity;
    if (seq !== this.seq) {
      this.seq = seq;
      if (under && !open) {
        this.tunnels.push({ from: this.head, to: Infinity });
        this.coming.push({ s: this.head + HOLE_ALONG, out: false });
      } else if (!under && open) {
        if (peek > 0.3) {
          // A boss can turn to face the opposite way while standing in the shaft. Its submerged
          // approach no longer defines the exit ramp, which runs in the new direction.
          this.reset(position, heading, altitude, true);
          this.tunnels[0].shaft = this.head;
          this.tunnels[0].to = this.head + HOLE_ALONG;
        } else {
          this.tunnels[this.tunnels.length - 1].to = this.head + WORM_RAMP;
          this.coming.push({ s: this.head + WORM_RAMP - HOLE_ALONG, out: true });
        }
      }
    }
    // the head has come to where the body breaks through the ground: the hole opens there
    while (this.coming.length && this.coming[0].s <= this.head) {
      const { s, out } = this.coming.shift()!;
      const spot = this.at(s);
      this.holes.push({ position: [...spot.p] as Position, altitude: spot.u, out });
    }
    // keep a body and a bit
    const keep = this.head - WORM_LENGTH - WORM_RAMP * 3;
    while (this.trail.length > 2 && this.trail[this.trail.length - 2].s < keep) this.trail.pop();
    this.tunnels = this.tunnels.filter(t => t.to > keep);
    const moving = Math.min(1, Math.abs(speed) / 4);
    this.stir += (moving - this.stir) * (1 - Math.exp(-dt * 3));
    this.phase += dt * (2.4 + 6.4 * this.stir);
  }

  /** How far underground the path is at `s` (0…1). */
  depthAt(s: number) {
    let deep = 0;
    for (const { from, to, shaft } of this.tunnels) {
      // Roll out of a standing peek with the nose above ground, even if stopped. As it
      // advances, settle the ramp at the existing crater so the tail comes through it too.
      const remaining = shaft == null ? 0 : Math.max(0, 1 - (this.head - shaft) / (2 * HOLE_ALONG));
      const end = to - HOLE_ALONG * remaining * remaining;
      deep = Math.max(deep, smooth((s - from) / WORM_RAMP) * smooth((end - s) / WORM_RAMP));
    }
    return deep;
  }

  /** How deep the very tip of it is. */
  get tipDepth() { return this.depthAt(this.head); }

  /** Whether some of it is not yet where the head is going (`under` or out). */
  straddles(under: boolean) {
    return JOINTS.some(c => { const deep = this.depthAt(this.head - c); return under ? deep < 0.999 : deep > 0.001; });
  }

  /**
   * It turns about: its other end is the head now, and the path runs back the way it came, tunnels
   * and all. Says where that end is and which way it faces, and whether it is under the ground.
   * `to`: where it is known to be (another player's worm: as they sent it).
   */
  flip(to?: { position: Position; altitude: number; under: boolean; seq: number }) {
    const old = this.trail, head = this.head;
    const tip = old[0], next = old[1];
    const tail = this.crawlSpine(tip.p, tip.u, 0)[JOINTS.length - 1].s!;
    // the path the other way round: what was at `tail` is at `head`, and the other way about
    const back = (s: number) => head + tail - s;
    const end = this.at(tail), inner = this.at(tail + 3), way = eastNorth(inner.p, end.p);
    const ahead = eastNorth(next.p, tip.p), run = Math.hypot(ahead.east, ahead.north) || 1;
    const p = to?.position ?? end.p, u = to?.altitude ?? end.u;
    this.trail = [{ p: [...p] as Position, s: head, u }];
    for (let i = old.length - 1; i >= 0; i--) if (old[i].s > tail + 0.2) this.trail.push({ ...old[i], s: back(old[i].s) });
    // and a bit more path past what was the head, for the body to slide on
    for (let d = 2; d <= WORM_RAMP * 3; d += 2) {
      const beyond = offsetPosition(tip.p, ahead.east / run * d, ahead.north / run * d);
      this.trail.push({ p: beyond, s: tail - d, u: this.ground?.(beyond) ?? tip.u });
    }
    this.tunnels = this.tunnels.map(({ from, to: end, shaft }) => {
      const left = shaft == null ? 0 : Math.max(0, 1 - (head - shaft) / (2 * HOLE_ALONG));
      return { from: back(end - HOLE_ALONG * left * left), to: back(from) };
    });
    // what lies ahead of it is not its path any more; on a slope it goes on the way the slope does:
    // up out of the hole it went in by, or back down the one it was coming out of
    this.tunnels = this.tunnels.filter(t => t.from < head);
    const deep = this.tipDepth;
    const under = to?.under ?? (deep > 0.999 || deep > 0.001 && this.depthAt(head + 0.5) > deep);
    const last = this.tunnels.findIndex(t => t.to > head);
    if (last >= 0) {
      const [tunnel] = this.tunnels.splice(last, 1);
      this.tunnels.push(under ? { from: tunnel.from, to: Infinity } : { from: tunnel.from, to: Math.min(tunnel.to, head + WORM_RAMP) });
    } else if (under) this.tunnels.push({ from: head, to: Infinity });
    this.coming = [];
    this.laid = false;
    if (to) this.seq = to.seq;
    return { p, u, heading: Math.atan2(way.east, way.north), under };
  }

  /** Of the head: how deep it is now (0…1). */
  get headDepth() { return this.depthAt(this.head - WORM_STATIONS[0]); }

  /** The spot on the path at `s`, and its ground. */
  private at(s: number): { p: Position; u: number } {
    const trail = this.trail;
    if (s >= trail[0].s) return trail[0];
    for (let i = 1; i < trail.length; i++) {
      const b = trail[i];
      if (b.s > s) continue;
      const a = trail[i - 1];
      const k = (s - b.s) / Math.max(1e-6, a.s - b.s);
      const d = eastNorth(b.p, a.p);
      return { p: offsetPosition(b.p, d.east * k, d.north * k), u: b.u + (a.u - b.u) * k };
    }
    return trail[trail.length - 1];
  }

  /**
   * Walk backwards along the recorded trail once, measuring the distance in 3D. A metre of
   * horizontal travel can cost considerably more than a metre of body on a tunnel ramp.
   * Use a common spine for the whole animal. The tapered shells sit lower on it at the ends.
   */
  private crawlSpine(origin: Position, base: number, strength: number): SpinePoint[] {
    const trail = this.trail;
    let index = 0, distance = 0;
    const height = (p: TrailPoint) => p.u - base + BELLY - this.depthAt(p.s) * (BELLY + WORM_DEPTH);
    let front = trail[0], back = trail[1];
    let u0 = height(front), u1 = height(back);
    let span = Math.hypot(front.s - back.s, u0 - u1);
    return JOINTS.map(c => {
      const wave = SLIDE * strength * Math.sin(this.phase - c * Math.PI * 2 / WAVE);
      const wanted = c + (c === 0 ? 0 : wave);
      while (distance + span < wanted && index + 2 < trail.length) {
        distance += span;
        front = back;
        u0 = u1;
        index++;
        back = trail[index + 1];
        u1 = height(back);
        span = Math.hypot(front.s - back.s, u0 - u1);
      }
      const t = Math.min(1, (wanted - distance) / Math.max(1e-6, span));
      const a = eastNorth(origin, front.p), b = eastNorth(origin, back.p);
      return { e: mix(a.east, b.east, t), n: mix(a.north, b.north, t), u: mix(u0, u1, t),
        depth: this.depthAt(mix(front.s, back.s, t)), s: mix(front.s, back.s, t) };
    });
  }

  /** Lift the links from the foot up. Rotate each link through its share of the bend, so
   * even midway through rising from a turn the column keeps its length. */
  private rearSpine(points: SpinePoint[], rise: number, slam: WormSlam | null, laid: number) {
    const foot = points[FOOT], tail = points[FOOT + 1];
    const facing = Math.atan2(foot.e - tail.e, foot.n - tail.n);
    const swing = slam ? wrap(slam.bearing - facing) : 0;
    let original = foot;
    for (let i = FOOT - 1; i >= 0; i--) {
      const front = points[i], back = points[i + 1];
      const e = front.e - original.e, n = front.n - original.n, u = front.u - original.u;
      original = front;
      const t = REAR_PIVOT - WORM_STATIONS[i];
      const yaw = Math.atan2(e, n);
      const strike = facing + swing * Math.min(1, t / (REAR_PIVOT * 0.8)) * Math.sin(laid * Math.PI / 2);
      const way = yaw + wrap(strike - yaw) * rise;
      // The base rolls down first and the tip follows it, last to touch and first to lift.
      const bend = Math.min(Math.PI / 2, t / REAR_BEND) * (1 - laid ** (0.8 + 0.6 * t / REAR_PIVOT));
      const pitch = mix(Math.atan2(u, Math.hypot(e, n)), bend, rise);
      const length = mix(Math.hypot(e, n, u), WORM_RINGS[i].length, rise);
      points[i] = { e: back.e + Math.sin(way) * Math.cos(pitch) * length,
        n: back.n + Math.cos(way) * Math.cos(pitch) * length,
        u: back.u + Math.sin(pitch) * length, depth: front.depth };
    }
  }

  /** Bend the links into a C from the middle one out, the ends last and furthest, resting on the ground they sweep over. */
  private swipeSpine(points: SpinePoint[], origin: Position, base: number, { p, side }: WormSwipe) {
    const flat = points.map(point => ({ ...point }));
    const swingOf = (link: number) => {
      const k = Math.abs(link - SWIPE_MIDDLE) / SWIPE_MIDDLE;
      return swipeSwing(Math.max(0, Math.min(1, (p - SWIPE_LAG * k) / (1 - SWIPE_LAG)))) * k;
    };
    // out along the body from the middle link: `near` is the joint already placed
    const bend = (link: number, near: number, far: number, way: number) => {
      const turn = way * side * SWIPE_ARC * swingOf(link);
      const de = flat[far].e - flat[near].e, dn = flat[far].n - flat[near].n;
      points[far].e = points[near].e + de * Math.cos(turn) + dn * Math.sin(turn);
      points[far].n = points[near].n + dn * Math.cos(turn) - de * Math.sin(turn);
    };
    for (let i = SWIPE_MIDDLE - 1; i >= 0; i--) bend(i, i + 1, i, 1);
    for (let i = SWIPE_MIDDLE + 1; i < WORM_RINGS.length; i++) bend(i, i, i + 1, -1);
    // nothing holds it: as its ends go one way its middle goes the other
    const drift = (axis: 'e' | 'n') => points.reduce((sum, point, i) => sum + point[axis] - flat[i][axis], 0) / points.length;
    const east = drift('e'), north = drift('n');
    const swung = Math.min(1, Math.abs(swingOf(0)) * 5);
    points.forEach((point, i) => {
      point.e -= east;
      point.n -= north;
      const ground = this.ground?.(offsetPosition(origin, point.e, point.n));
      if (ground != null) point.u = mix(point.u, ground - base + BELLY, swung);
      point.u += SWIPE_HOP * Math.abs(swingOf(Math.min(i, WORM_RINGS.length - 1)));
    });
  }

  /** The peek, the boss's bite and the arch all start from the same vertical shaft. */
  private peekPath(origin: Position, base: number, heading: number, arch: WormArch | null, slam: WormSlam | null, laid: number) {
    const from = arch ? eastNorth(origin, arch.at) : { east: 0, north: 0 };
    const bow = arch ? smooth(arch.bend) : 0;
    const way = arch?.heading ?? (slam ? heading + wrap(slam.bearing - heading) * laid : heading);
    const east = Math.sin(way), north = Math.cos(way);
    // Span the ground between the two holes. A bump under the arch must not kink it midair.
    const start = arch ? this.ground?.(arch.at) ?? base : base;
    const end = arch ? this.ground?.(offsetPosition(arch.at, east * WORM_ARCH_SPAN, north * WORM_ARCH_SPAN)) ?? base : base;
    return (c: number) => {
      const a = archAlong(c, arch?.q ?? 0);
      const { x, y } = slam ? peekStrike(a, laid) : archPoint(a, bow);
      const e = from.east + east * x, n = from.north + north * x;
      const ground = slam ? this.ground?.(offsetPosition(origin, e, n)) ?? base : mix(start, end, smooth(x / WORM_ARCH_SPAN));
      return { e, n, u: y + (ground - base), depth: shaftDepth(y) };
    };
  }

  /** Unfold from the head down. Blending positions directly would collapse a link that
   * turns from horizontal to vertical and leave the last visible one pointing into the hole. */
  private liftSpine(flat: SpinePoint[], raised: SpinePoint[], lift: number) {
    return flat.reduce<SpinePoint[]>((points, p, i) => {
      const q = raised[i];
      const depth = mix(p.depth, q.depth, lift);
      if (i === 0) {
        points.push({ e: mix(p.e, q.e, lift), n: mix(p.n, q.n, lift), u: mix(p.u, q.u, lift), depth });
      } else {
        const a = flat[i - 1], b = raised[i - 1], tip = points[i - 1];
        const e = mix(p.e - a.e, q.e - b.e, lift);
        const n = mix(p.n - a.n, q.n - b.n, lift);
        const u = mix(p.u - a.u, q.u - b.u, lift);
        const length = mix(Math.hypot(p.e - a.e, p.n - a.n, p.u - a.u), Math.hypot(q.e - b.e, q.n - b.n, q.u - b.u), lift);
        const k = length / Math.max(1e-6, Math.hypot(e, n, u));
        points.push({ e: tip.e + e * k, n: tip.n + n * k, u: tip.u + u * k, depth });
      }
      return points;
    }, []);
  }

  /** Each shell runs from one shared joint to the next. The same pose drives rendering,
   * firing and collision tests, including during transitions. */
  pose(origin: Position, base: number, heading: number, rear: number, peek = 0, { arch = null, slam = null, swipe = null }: WormMoves = {}): WormRingPose[] {
    if (!this.trail.length) return [];
    const lift = smooth(peek), rise = lift > 0 ? 0 : smooth(rear);
    const laid = slam ? slamLaid(slam.p) : 0;
    const strength = (0.3 + 0.7 * this.stir) * (1 - rise) * (1 - lift);
    const path = lift > 0 ? this.peekPath(origin, base, heading, arch, slam, laid) : null;
    const raised = path && JOINTS.map(path);
    let points: SpinePoint[];
    if (raised && lift === 1) points = raised;
    else {
      points = this.crawlSpine(origin, base, strength);
      if (raised) points = this.liftSpine(points, raised, lift);
      else if (rise > 0) this.rearSpine(points, rise, slam, laid);
      else if (swipe) this.swipeSpine(points, origin, base, swipe);
    }
    return WORM_RINGS.map(({ radius }, i) => {
      const front = points[i], back = points[i + 1];
      const de = front.e - back.e, dn = front.n - back.n, du = front.u - back.u;
      const length = Math.hypot(de, dn, du) || 1;
      const dir = { e: de / length, n: dn / length, u: du / length };
      // The chord aims the shell, but its centre rides on the outside of a tight bend.
      // Placing it halfway along the chord would bury the armour in the adjacent rings.
      let e = (front.e + back.e) / 2, n = (front.n + back.n) / 2;
      let u = (front.u + back.u) / 2, depth = (front.depth + back.depth) / 2;
      if (path && raised) {
        const mid = path(WORM_STATIONS[i]), a = raised[i], b = raised[i + 1];
        e += (mid.e - (a.e + b.e) / 2) * lift;
        n += (mid.n - (a.n + b.n) / 2) * lift;
        u += (mid.u - (a.u + b.u) / 2) * lift;
        depth = mix(depth, mid.depth, lift);
      }
      const resting = (1 - depth) * (1 - lift * (1 - laid)) * Math.hypot(dir.e, dir.n);
      u += (radius * 0.9 - BELLY) * resting;
      if (rise && laid && i < FOOT && this.ground) {
        const ground = this.ground(offsetPosition(origin, e, n));
        if (ground != null) {
          const rest = ground - base + radius * 0.9;
          u = Math.max(rest, u + (ground - base - (points[FOOT].u - BELLY)) * laid);
        }
      }
      return { e, n, u, dir, radius, depth };
    });
  }
}
