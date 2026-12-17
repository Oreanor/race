import { eastNorth } from '../meters.ts';
import { offsetPosition, type Position, type VehicleController } from '../VehicleController.ts';
import { WORM_CREEP, WORM_DEPTH, WORM_LENGTH, WORM_RAMP, WORM_REAR_S, WORM_SCALE, WORM_SPEED, WORM_TURN_RATE } from './MechSpec.ts';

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
const REAR_PIVOT = WORM_STATIONS[WORM_RINGS.length - 2] - WORM_RINGS[WORM_RINGS.length - 2].length / 2;
/** The bend at the bottom of the reared column (m). */
const REAR_BEND = 5 * WORM_SCALE;
/** The contraction wave: its length along the body (m) and how far a ring slides with it (m). */
const WAVE = 24 * WORM_SCALE;
const SLIDE = 0.48 * WORM_SCALE;
/** Up out of the ground half way (S under the ground): this much of it, from the jaws, stands up out of the hole (m). */
const PEEK_SPAN = 18 * WORM_SCALE;
/** how long it takes to come up out of the ground half way, or to sink back (s) */
export const WORM_PEEK_S = 0.55;
/** stood up half way, the rings close up on one another (no gaps between them): of their spacing */
const PEEK_PRESS = 0.86;
/**
 * LMB half way up: it arches forward over the top and bites back into the ground ahead, the whole of
 * it pouring through the arch into the new hole. How far it rises out of the old hole before the
 * arch, and the arch's radius (m).
 */
const ARCH_RISE = 6 * WORM_SCALE;
const ARCH_R = 6 * WORM_SCALE;
/** where the new hole is: this far ahead of the one it stood up out of (m) */
export const WORM_ARCH_SPAN = 2 * ARCH_R;
/** the arch's length over the ground, hole to hole (m) */
const ARCH_OVER = 2 * ARCH_RISE + Math.PI * ARCH_R;
/** how far along the arch from the old hole (m) the ring at station `c` is, once `q` m of the body has poured through */
const archAlong = (c: number, q: number) => (PEEK_SPAN - c) * PEEK_PRESS + q;
/** the jaws reach the ground ahead once this much has poured through (m): the new hole opens */
export const WORM_ARCH_BITE = ARCH_OVER - archAlong(0, 0);
/** all of it has gone down the new hole (m poured through) */
const ARCH_END = ARCH_OVER + 6 * WORM_SCALE - archAlong(WORM_STATIONS[WORM_STATIONS.length - 1], 0);
/** then its head's spot (under the ground, crawling on as before) is this far ahead of the old hole (m) */
const ARCH_ADVANCE = WORM_ARCH_SPAN + Math.max(0, archAlong(WORM_STATIONS[0], ARCH_END) - ARCH_OVER - ARCH_RISE - WORM_DEPTH) + WORM_STATIONS[0];
/** how long the column takes to bow over into the arch (s), and how fast the body pours through it (m/s): as long a pour however big it is */
const ARCH_BEND_S = 0.3;
const ARCH_FLOW = 26 * WORM_SCALE;
/** On the arch, `a` m from the old hole: how far ahead of it (x) and how high (y, from the ground there) — under the ground on both sides. */
function archPoint(a: number) {
  if (a < ARCH_RISE) return { x: 0, y: a };
  if (a < ARCH_RISE + Math.PI * ARCH_R) {
    const turn = (a - ARCH_RISE) / ARCH_R;
    return { x: ARCH_R - ARCH_R * Math.cos(turn), y: ARCH_RISE + ARCH_R * Math.sin(turn) };
  }
  const down = a - ARCH_RISE - Math.PI * ARCH_R;
  if (down < ARCH_RISE + WORM_DEPTH) return { x: WORM_ARCH_SPAN, y: ARCH_RISE - down };
  return { x: WORM_ARCH_SPAN + down - ARCH_RISE - WORM_DEPTH, y: -WORM_DEPTH };
}
/** an arch dive under way: how far the column has bowed over (0…1), how much has poured through (m), from where and which way */
export type WormArch = { bend: number; q: number; at: Position; heading: number };
/**
 * LMB up on its tail: a bite slammed down onto the ground like the crack of a whip, somewhere across
 * the fan ahead (rad wide): the column unrolls onto the ground from its foot up, each segment
 * coming down in turn along a curve, the jaws last and hardest; then it rolls back up. How long all
 * of it takes (s), and the share of that when the jaws hit the ground.
 */
const SLAM_FAN = (240 * Math.PI) / 180;
export const WORM_SLAM_S = 0.6;
export const WORM_SLAM_HIT = 0.42;
/** a slam under way: how far through it (0…1) and which way it falls (rad, like a heading) */
export type WormSlam = { p: number; bearing: number };
/** the column, from its foot to the jaws (m along it) */
const SLAM_REACH = REAR_PIVOT - WORM_STATIONS[0];
/** over its first this many metres the struck line turns from the way it faces to the way it strikes */
const SLAM_TURN = 14 * WORM_SCALE;
/** How much of the column lies on the ground, `p` through a slam (0…1): lashed down faster and faster till the jaws hit, then straight back up. */
function slamLaid(p: number) {
  if (p < WORM_SLAM_HIT) return (p / WORM_SLAM_HIT) ** 2.2;
  return 1 - smooth((p - WORM_SLAM_HIT) / (1 - WORM_SLAM_HIT));
}
/** The struck line, `s` m out from the column's foot (m east, north) and its heading there: it sets off `from` and turns by `turn` over SLAM_TURN m. */
function slamLine(s: number, from: number, turn: number) {
  const k = turn / SLAM_TURN;
  const bent = Math.min(s, SLAM_TURN);
  const way = from + k * bent;
  const e = Math.abs(k) < 1e-4 ? Math.sin(from) * bent : (Math.cos(from) - Math.cos(way)) / k;
  const n = Math.abs(k) < 1e-4 ? Math.cos(from) * bent : (Math.sin(way) - Math.sin(from)) / k;
  const rest = Math.max(0, s - SLAM_TURN);
  return { e: e + Math.sin(way) * rest, n: n + Math.cos(way) * rest, way };
}
/** What the body is doing beyond crawling, rearing and standing up half way: arching into the ground, slamming it. */
export type WormMoves = { arch?: WormArch | null; slam?: WormSlam | null };

export type WormKeys = ReadonlySet<string>;

/**
 * Driving it: W crawls at one pace, A/D turn it (alone, it creeps on as it turns), S holds it up on
 * its tail. Going into the ground or coming out, it keeps crawling until the whole of it is through.
 */
export class WormDrive {
  /** underground (it went in and has not come up yet) */
  under = false;
  /** 0 flat … 1 up on its tail */
  rear = 0;
  /** under the ground, S: up out of it half way, jaws wide, roaring (0 under … 1 up) */
  peek = 0;
  /** it is coming up half way, or standing there (until W takes it back under) */
  peeking = false;
  /** counts each time it comes up half way, so what draws it roars once */
  peekSeq = 0;
  /** there is room over its head to come up (no house, no water): set each step by what drives it */
  peekOk = true;
  /** S was down last step (under the ground each press of it brings it up half way, or takes it back down) */
  private sHeld = false;
  /** W was down last step: half way up only a fresh press of W pulls it out, so W still held from crawling does not */
  private wHeld = false;
  /** it crawls on its own until it has gone this far (the car's distance): all of it through the hole */
  private forceUntil = -Infinity;
  /** the count of dives and surfacings, so the body that draws it sees each one once */
  seq = 0;
  /** LMB half way up: arching over into the ground ahead */
  arch: WormArch | null = null;
  /** counts the arch dives done, so the body lays itself out under the ground ahead once each */
  archSeq = 0;
  /** LMB up on its tail: a bite slammed down onto the ground */
  slam: WormSlam | null = null;
  /** counts the slams, so what draws it roars once each */
  slamSeq = 0;

  reset() {
    this.under = false;
    this.rear = 0;
    this.peek = 0;
    this.peeking = false;
    this.arch = null;
    this.slam = null;
    this.forceUntil = -Infinity;
    this.seq++;
  }

  /** Up on its tail: slam a bite down onto the ground somewhere across the fan ahead (false if not up, or slamming). */
  slamDown(body: VehicleController) {
    if (this.under || this.rear < 0.9 || this.slam) return false;
    this.slam = { p: 0, bearing: body.heading + (Math.random() - 0.5) * SLAM_FAN };
    this.slamSeq++;
    return true;
  }

  /**
   * Half way up out of the ground: over in an arch and back into the ground ahead (false if not up,
   * or where `open` is false — it does not bite down into water).
   */
  archDive(body: VehicleController, open: (p: Position) => boolean = () => true) {
    if (!this.under || !this.peeking || this.peek < 0.5 || this.arch) return false;
    for (let m = 4; m <= ARCH_ADVANCE + 1; m += 4) {
      const along = Math.min(m, ARCH_ADVANCE);
      if (!open(offsetPosition(body.position, Math.sin(body.heading) * along, Math.cos(body.heading) * along))) return false;
    }
    this.arch = { bend: 0, q: 0, at: [...body.position] as Position, heading: body.heading };
    return true;
  }

  /** The arch under way: it bows over, then pours through, its head's spot moving on ahead under the ground. */
  private stepArch(dt: number, body: VehicleController, arch: WormArch, open: (p: Position) => boolean) {
    body.strafe = body.slip = body.throttle = 0;
    if (arch.bend < 1) {
      arch.bend = Math.min(1, arch.bend + dt / ARCH_BEND_S);
      body.speed = 0;
      return;
    }
    const flow = Math.min(ARCH_FLOW * dt, ARCH_END - arch.q);
    const move = flow * ARCH_ADVANCE / ARCH_END;
    const next = offsetPosition(body.position, Math.sin(arch.heading) * move, Math.cos(arch.heading) * move);
    if (!open(next)) { body.speed = 0; return; }
    arch.q += flow;
    body.speed = ARCH_FLOW * ARCH_ADVANCE / ARCH_END;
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
    if (!this.under || this.passing || this.peeking || !this.peekOk) return false;
    this.peeking = true;
    this.peekSeq++;
    return true;
  }

  get passing() { return this.forceUntil > -Infinity; }

  /** Into the ground where the head is; false while reared or already under. */
  dive(body: VehicleController) {
    if (this.under || this.rear > 0.05) return false;
    this.under = true;
    this.seq++;
    this.forceUntil = body.distance + WORM_LENGTH + WORM_RAMP;
    return true;
  }

  /** Up out of the ground where the head is. */
  surface(body: VehicleController) {
    // not while it is sinking back from half way up; from half way up it is pulled right out
    if (!this.under || this.peek > 0 && !this.peeking) return false;
    const fromPeek = this.peeking;
    this.under = false;
    this.peeking = false;
    this.seq++;
    this.forceUntil = body.distance + WORM_LENGTH + WORM_RAMP * (fromPeek ? 1 : 2);
    return true;
  }

  /** `open`: where the head may go while it is under the ground (false over water: it does not dig there). */
  step(dt: number, body: VehicleController, keys: WormKeys, open: (p: Position) => boolean = () => true) {
    if (this.arch) { this.stepArch(dt, body, this.arch, open); return; }
    // a slam under way keeps it up on its tail till it is done
    if (this.slam && (this.slam.p += dt / WORM_SLAM_S) >= 1) this.slam = null;
    const rearing = (keys.has('KeyS') || this.slam != null) && !this.under && !this.passing;
    this.rear = Math.max(0, Math.min(1, this.rear + (rearing ? 1 : -1) * dt / WORM_REAR_S));
    if (body.distance >= this.forceUntil) this.forceUntil = -Infinity;
    // under the ground: S brings it up half way, S again takes it back down; half way up, W pulls it right out
    const press = keys.has('KeyS') && !this.sHeld;
    this.sHeld = keys.has('KeyS');
    if (this.under && press) {
      if (this.peeking) this.peeking = false;
      else this.peekUp();
    }
    const pull = keys.has('KeyW') && !this.wHeld;
    this.wHeld = keys.has('KeyW');
    if (this.under && this.peeking && pull) this.surface(body);
    if (!this.under) this.peeking = false;
    this.peek = Math.max(0, Math.min(1, this.peek + (this.peeking ? 1 : -1) * dt / WORM_PEEK_S));
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    const held = this.rear > 0 || this.peeking;
    const crawl = held ? 0 : keys.has('KeyW') || this.passing ? 1 : steer !== 0 ? WORM_CREEP : 0;
    // one pace, reached quickly; rearing, it pulls up short; let go of W, it slides to a stop
    const goal = WORM_SPEED * crawl;
    body.speed = goal + (body.speed - goal) * Math.exp(-dt * (this.rear > 0 || rearing || this.peeking ? 14 : 3));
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
/**
 * Along a curve that heads `angle(t)` above the horizontal (rad, ahead) after `t` m of it: how far
 * ahead and how high it is after `length` m. Measured along the curve, so the rings on it keep
 * their spacing however it bends: the neck never stretches.
 */
function alongCurve(length: number, angle: (t: number) => number) {
  let x = 0, y = 0;
  for (let t = 0; t < length; t += 0.5) {
    const d = Math.min(0.5, length - t);
    const a = angle(t + d / 2);
    x += Math.cos(a) * d;
    y += Math.sin(a) * d;
  }
  return { x, y };
}


/**
 * The path the head has crawled and where the body lies on it. Feed it where the head is every
 * frame (`follow`); `pose` puts the rings down along it.
 */
export class WormBody {
  /** newest first; `s`: how far along the path, `u`: the ground there */
  private trail: TrailPoint[] = [];
  private head = 0;
  /** spans of the path that run underground: from where it went in to where it came up (open: Infinity) */
  private tunnels: { from: number; to: number }[] = [];
  private phase = 0;
  private stir = 0;
  private seq = -1;
  private archSeq = -1;
  /** where it last went into the ground or came out of it, once each, for the dirt flying */
  holes: { position: Position; altitude: number; out: boolean }[] = [];
  /** holes on the path ahead of the head (`s`), given out once the head has got there */
  private coming: { s: number; out: boolean }[] = [];

  /** The ground's height at a spot, where it is known: the body laid out behind the head rests on it. */
  ground: ((p: Position) => number | null | undefined) | null = null;
  /** the body is still only laid out behind the head (it has not crawled yet): laid again as the head settles */
  private laid = false;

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
    if (this.laid && !under && !this.tunnels.length && Math.hypot(eastNorth(this.trail[0].p, position).east, eastNorth(this.trail[0].p, position).north) <= 0.35) {
      this.reset(position, heading, altitude);
    }
    const last = this.trail[0];
    const d = eastNorth(last.p, position);
    const step = Math.hypot(d.east, d.north);
    if (step > 60 * WORM_SCALE) { this.reset(position, heading, altitude); this.seq = seq; return; }
    if (step > 0.35) {
      this.laid = false;
      this.head += step;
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
        // pulled out from half way up, the front is out already: the rest follows it up out of the same hole
        if (peek > 0.3) this.tunnels[this.tunnels.length - 1].to = this.head;
        else {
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
    for (const { from, to } of this.tunnels) deep = Math.max(deep, smooth((s - from) / WORM_RAMP) * smooth((to - s) / WORM_RAMP));
    return deep;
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
   * The rings, head first: each on the path at its place, resting on the ground (or sunk where the
   * path goes under), its front part stood up into a column by `rear` (0…1). Measured from
   * `origin` (the head's spot) and `base` (the ground there).
   */
  pose(origin: Position, base: number, heading: number, rear: number, peek = 0, { arch = null, slam = null }: WormMoves = {}): WormRingPose[] {
    if (!this.trail.length) return [];
    const rise = smooth(rear);
    const lift = smooth(peek);
    const pivotS = this.head - REAR_PIVOT;
    const pivot = this.at(pivotS);
    const behind = this.at(pivotS - 3 * WORM_SCALE);
    const pd = eastNorth(behind.p, pivot.p);
    const pl = Math.hypot(pd.east, pd.north) || 1;
    const fwd = { e: pd.east / pl, n: pd.north / pl };
    const pivotAt = eastNorth(origin, pivot.p);
    // arching over into the ground ahead: the arch stands where the column was, wherever the head's spot has got to
    const bow = arch ? smooth(arch.bend) : 0;
    const archFrom = arch ? eastNorth(origin, arch.at) : null;
    const archAhead = arch ? { e: Math.sin(arch.heading), n: Math.cos(arch.heading) } : null;
    // slamming down from up on its tail: this much of the column lies on the ground, along a line
    // that sets off the way the body faces and turns to the way it strikes
    const laid = slam ? slamLaid(slam.p) : 0;
    const facing = Math.atan2(fwd.e, fwd.n);
    const swing = slam ? Math.atan2(Math.sin(slam.bearing - facing), Math.cos(slam.bearing - facing)) : 0;
    // a ring's middle at station `c` (m back from the jaws), radius `r`: crawling, under the ground, stood up
    const stance = (c: number, r: number, slide: number) => {
      const s = this.head - c - slide;
      const spot = this.at(s);
      const o = eastNorth(origin, spot.p);
      const depth = this.depthAt(s);
      const flat = { e: o.east, n: o.north, u: spot.u - base + r * 0.9 - depth * (r * 0.9 + WORM_DEPTH) };
      if (lift > 0 && c < PEEK_SPAN) {
        // half way up out of the ground: a column straight up out of the hole where the head is, like a
        // palm's trunk, pressed together (no gaps showing), the jaws spread open over the top
        const t = archAlong(c, 0);
        const up = { e: 0, n: 0, u: t - 1 };
        const shown = up.u > -r * 0.6 ? 0 : 1;
        return { e: flat.e + (up.e - flat.e) * lift, n: flat.n + (up.n - flat.n) * lift, u: flat.u + (up.u - flat.u) * lift,
          depth: depth + (shown - depth) * lift };
      }
      if (rise <= 0 || c >= REAR_PIVOT) return { ...flat, depth };
      // up on its tail: out along the ground from the pivot, round the bend and up
      const t = REAR_PIVOT - c;
      // what is down lies along the struck line; the rest rises from where that has got to, round the
      // bend and up, straight up like a palm's trunk when none of it is down, lower the more of it is
      const down = Math.min(t, laid * (SLAM_REACH + 1));
      const line = slamLine(down, facing, swing);
      const { x, y } = alongCurve(t - down, a => Math.min(a / REAR_BEND, Math.PI / 2 * (1 - laid)));
      const up = { e: pivotAt.east + line.e + Math.sin(line.way) * x, n: pivotAt.north + line.n + Math.cos(line.way) * x,
        u: pivot.u - base + r * 0.9 + y };
      // on a slope the struck line runs into the hill, or off it: what lies down rests on the ground under it,
      // and nothing of the rest dips into the ground
      if (this.ground && laid > 0) {
        const g = this.ground(offsetPosition(origin, up.e, up.n));
        if (g != null) {
          const rest = g - base + r * 0.9;
          up.u = t <= down ? rest : Math.max(up.u, rest);
        }
      }
      return { e: flat.e + (up.e - flat.e) * rise, n: flat.n + (up.n - flat.n) * rise, u: flat.u + (up.u - flat.u) * rise, depth };
    };
    const centre = (c: number, r: number, slide: number) => {
      const stood = stance(c, r, slide);
      if (!arch || !archFrom || !archAhead) return stood;
      const { x, y } = archPoint(archAlong(c, arch.q));
      const over = { e: archFrom.east + archAhead.e * x, n: archFrom.north + archAhead.n * x, u: y - 1 };
      const shown = over.u > -r * 0.6 ? 0 : 1;
      return { e: stood.e + (over.e - stood.e) * bow, n: stood.n + (over.n - stood.n) * bow, u: stood.u + (over.u - stood.u) * bow,
        depth: stood.depth + (shown - stood.depth) * bow };
    };
    const wave = (c: number) => SLIDE * Math.sin(this.phase - c * Math.PI * 2 / WAVE) * Math.min(1, c / (8 * WORM_SCALE)) * (0.3 + 0.7 * this.stir);
    return WORM_RINGS.map((ring, i) => {
      const c = WORM_STATIONS[i];
      const slide = wave(c);
      // the segments themselves keep their shape: only the gaps between them open and close
      const r = ring.radius;
      const mid = centre(c, r, slide);
      const ahead = centre(Math.max(-1.5 * WORM_SCALE, c - 1.5 * WORM_SCALE), r, slide), back = centre(c + 1.5 * WORM_SCALE, r, slide);
      const de = ahead.e - back.e, dn = ahead.n - back.n, du = ahead.u - back.u;
      const length = Math.hypot(de, dn, du) || 1;
      return { e: mid.e, n: mid.n, u: mid.u, dir: { e: de / length, n: dn / length, u: du / length },
        radius: ring.radius, depth: mid.depth };
    });
  }
}
