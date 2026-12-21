import { eastNorth, offsetMeters as offsetPosition } from '../meters.ts';
import type { Position } from '../VehicleController.ts';
import { SAUCER_RADIUS } from '../Saucer.ts';
import { Cloak } from '../Cloak.ts';

export const UFO_ID = 'invasion-ufo';
export const UFO_RADIUS = SAUCER_RADIUS;
export const UFO_HALF_HEIGHT = 13;
export const UFO_HP = 10_000;
export const UFO_BEAM_RADIUS = 26;
export const INVASION_PRIZE = 20_000;
export const INVASION_VIEW_DISTANCE = 2400;
export const UFO_WRECK_SECONDS = 3.2;

type Vec = { e: number; n: number; u: number };
export type UfoPhase = 'hover' | 'charge' | 'beam';
type VecTarget = { position: Position; altitude: number };
export type BallLightning = VecTarget & { diameter: number; age: number; velocity: Vec; phase: number; target: VecTarget | null; coasting: boolean;
  /** a shot that winds a light spiral about its straight line: the spiral's radius (m) */
  spiral?: number };
/** how fast a shot winds about its line (rad/s) */
const SPIRAL_TURN = 8;
export type UfoPose = { position: Position; altitude: number; ground: number; phase: UfoPhase; lightning: BallLightning[];
  /** drawn this frame (its cloak flickers it out and back), and wholly out of sight (no marker, no health) */
  shown?: boolean; hidden?: boolean; glitch?: number };

export function lightningDistance(ball: VecTarget, target: VecTarget) {
  const { east, north } = eastNorth(ball.position, target.position);
  return Math.hypot(east, north, target.altitude - ball.altitude);
}

/** Closest point on this frame's path, so a fast bolt cannot skip a small target. */
export function lightningContact(from: VecTarget, to: VecTarget, target: VecTarget, radius: number) {
  const step = eastNorth(from.position, to.position), up = to.altitude - from.altitude;
  const aim = eastNorth(from.position, target.position), rise = target.altitude - from.altitude;
  const length2 = step.east ** 2 + step.north ** 2 + up ** 2;
  const t = length2 ? Math.max(0, Math.min(1, (step.east * aim.east + step.north * aim.north + up * rise) / length2)) : 0;
  if (Math.hypot(aim.east - step.east * t, aim.north - step.north * t, rise - up * t) > radius) return null;
  return { position: offsetPosition(from.position, step.east * t, step.north * t), altitude: from.altitude + up * t };
}

export function advanceLightning(ball: BallLightning, target: VecTarget, dt: number, cruise = 29) {
  const { east, north } = eastNorth(ball.position, target.position);
  const up = target.altitude - ball.altitude;
  const distance = Math.hypot(east, north, up) || 1;
  if (!ball.coasting) {
    const weave = Math.min(1, distance / 18);
    const side = Math.sin(ball.age * 3.4 + ball.phase) * 9 * weave;
    const horizontal = Math.hypot(east, north) || 1;
    const turn = 1 - Math.exp(-dt * 2);
    ball.velocity.e += (east / distance * cruise + north / horizontal * side - ball.velocity.e) * turn;
    ball.velocity.n += (north / distance * cruise - east / horizontal * side - ball.velocity.n) * turn;
    ball.velocity.u += (up / distance * cruise + Math.sin(ball.age * 2.7 + ball.phase) * 4 * weave - ball.velocity.u) * turn;
  }
  // the spiral: a turn about the line of flight, in the plane across it (its own velocity is the line)
  let ve = ball.velocity.e, vn = ball.velocity.n, vu = ball.velocity.u;
  if (ball.spiral) {
    const v = Math.hypot(ve, vn, vu) || 1;
    const f = { e: ve / v, n: vn / v, u: vu / v };
    const side = Math.hypot(f.e, f.n) > 0.1 ? { e: f.n, n: -f.e, u: 0 } : { e: 1, n: 0, u: 0 };
    const sl = Math.hypot(side.e, side.n, side.u);
    const a = { e: side.e / sl, n: side.n / sl, u: side.u / sl };
    const b = { e: f.n * a.u - f.u * a.n, n: f.u * a.e - f.e * a.u, u: f.e * a.n - f.n * a.e };
    const angle = ball.age * SPIRAL_TURN + ball.phase, speed = ball.spiral * SPIRAL_TURN;
    const c = -Math.sin(angle) * speed, s = Math.cos(angle) * speed;
    ve += a.e * c + b.e * s; vn += a.n * c + b.n * s; vu += a.u * c + b.u * s;
  }
  return {
    position: offsetPosition(ball.position, ve * dt, vn * dt),
    altitude: ball.altitude + vu * dt,
  };
}

/** First intersection in metres along a unit ray with the flattened saucer hull. */
export function intersectUfo(origin: Vec, direction: Vec, center: Vec, padding = 0) {
  const radius = UFO_RADIUS + padding, halfHeight = UFO_HALF_HEIGHT + padding;
  const e = (origin.e - center.e) / radius;
  const n = (origin.n - center.n) / radius;
  const u = (origin.u - center.u) / halfHeight;
  const de = direction.e / radius, dn = direction.n / radius, du = direction.u / halfHeight;
  const a = de * de + dn * dn + du * du;
  const b = e * de + n * dn + u * du;
  const c = e * e + n * n + u * u - 1;
  const discriminant = b * b - a * c;
  if (a === 0 || discriminant < 0) return null;
  const near = (-b - Math.sqrt(discriminant)) / a;
  const far = (-b + Math.sqrt(discriminant)) / a;
  return near >= 0 ? near : far >= 0 ? far : null;
}

export function ufoHullDistance(e: number, n: number, u: number) {
  const length = Math.hypot(e, n, u);
  const radii = Math.hypot(e / UFO_RADIUS, n / UFO_RADIUS, u / UFO_HALF_HEIGHT);
  return radii <= 1 ? 0 : length * (1 - 1 / radii);
}

const HOVER = 74;
const CHARGE = 1.1;
const BEAM = 1.65;
/** it goes after a car within this (m) of it, at up to this speed (m/s), to take it up */
export const UFO_PREY_REACH = 450;
const PREY_SPEED = 14;
/** its lightning: a shot like a rocket's, aimed once where the target will be, straight on at this speed (m/s) */
const BOLT_SPEED = 85;
/** a shot every this many seconds and a random share of as many again, at most this many in the air */
const BOLT_EVERY = 3.2, BOLT_SPREAD = 2.4, BOLTS_MAX = 4;
/** aimed at us within this (m) of it (else at the city) */
const BOLT_AIM_REACH = 700;
/** its cloak: on every this many seconds and a random share of as many again, for this long and a share again */
const CLOAK_EVERY = 14, CLOAK_SPREAD = 8, CLOAK_FOR = 4, CLOAK_FOR_SPREAD = 3;
/** out of sight it slips away this far (m), at this speed (m/s) */
const CLOAK_SLIP = 160, CLOAK_SLIP_RANGE = 180, CLOAK_SPEED = 45;
/** shot at, it goes up out of the way by this much (m) while the fire lasts; badly hurt (under this share of its health) it stays up, and cloaks sooner */
const UFO_CLIMB = 45, UFO_HURT = 0.35;
/** it throws a car it has taken up at us, with us within this of it (m), and the car this far up its beam */
export const UFO_THROW_REACH = 320, UFO_THROW_LIFT = 0.55;

/** Slow approach, then a lateral drift while the player fights the saucer. Time advances only in play. */
export class InvasionFlight {
  readonly pose: UfoPose;
  private readonly district: Position;
  private readonly bearing: number;
  private attention = 0;
  private elapsed = 0;
  private nextBeam: number;
  private nextLightning = 6;
  private beamEnd = 0;
  /** where the target was last frame, to lead it */
  private lastTarget: (VecTarget & { at: number }) | null = null;
  /** the cloak, on its own clock (this flight's seconds) */
  readonly cloak = new Cloak();
  private cloakAt: number;
  private cloakEnd = 0;
  /** where it slips to while out of sight */
  private slipTo: Position | null = null;
  wreckTime = 0;

  constructor(origin: Position, heading: number, groundAt: (p: Position) => number | null, fallbackAltitude: number,
    private random = Math.random, isCity: (p: Position) => boolean = () => true) {
    const distance = 1000 + random() * 1000;
    const bearing = heading + (random() - 0.5) * 0.9;
    let position = offsetPosition(origin, Math.sin(bearing) * distance, Math.cos(bearing) * distance);
    let ground = groundAt(position);
    for (const turn of [0.55, -0.55, 1.1, -1.1, 2.1, -2.1, Math.PI]) {
      if (ground != null && isCity(position)) break;
      const alternate = offsetPosition(origin, Math.sin(bearing + turn) * distance, Math.cos(bearing + turn) * distance);
      const alt = groundAt(alternate);
      if (alt != null && (ground == null || isCity(alternate))) { position = alternate; ground = alt; }
    }
    this.pose = { position, ground: ground ?? fallbackAltitude, altitude: (ground ?? fallbackAltitude) + HOVER, phase: 'hover', lightning: [] };
    this.district = position;
    this.bearing = bearing;
    this.nextBeam = 5 + random() * 5;
    this.cloakAt = 20 + random() * CLOAK_SPREAD;
  }

  /** under fire these last seconds: it is after whoever shoots at it */
  get angry() { return this.elapsed < this.attention; }

  /** A car is in its beam: the beam stays on until it is taken in. */
  holdBeam() { this.beamEnd = Math.max(this.beamEnd, this.elapsed + 0.25); }
  breakBeam() { this.beamEnd = this.elapsed; this.pose.phase = 'hover'; }

  /**
   * True once at the start of each beam. `prey`: a car near it, which it drifts over (slowly
   * while its beam is on) to take it up.
   */
  update(dt: number, groundAt: (p: Position) => number | null, underFire: boolean, prey: Position | null = null, health = 1) {
    this.elapsed += dt;
    if (underFire) this.attention = this.elapsed + 12;
    const hurt = health < UFO_HURT;
    // (badly hurt, it is out of sight sooner)
    if (hurt && !this.cloak.on && underFire) this.cloakAt = Math.min(this.cloakAt, this.elapsed + 2.5);
    // the cloak: on for a few seconds now and then (not with a car in its beam), and out of sight
    // it slips off somewhere near; nobody sees where
    if (!this.cloak.on && this.elapsed >= this.cloakAt && this.elapsed >= this.beamEnd) {
      this.cloak.set(true, this.elapsed);
      this.cloakEnd = this.elapsed + CLOAK_FOR + this.random() * CLOAK_FOR_SPREAD;
      const turn = this.random() * Math.PI * 2, far = CLOAK_SLIP + this.random() * CLOAK_SLIP_RANGE;
      this.slipTo = offsetPosition(this.pose.position, Math.sin(turn) * far, Math.cos(turn) * far);
    } else if (this.cloak.on && this.elapsed >= this.cloakEnd) {
      this.cloak.set(false, this.elapsed);
      this.cloakAt = this.elapsed + CLOAK_EVERY + this.random() * CLOAK_SPREAD;
      this.slipTo = null;
    }
    const hidden = this.cloak.hidden(this.elapsed);
    this.pose.shown = this.cloak.visible(this.elapsed);
    this.pose.hidden = hidden;
    this.pose.glitch = this.cloak.glitch(this.elapsed);
    // no beam begun while cloaked: it waits to be seen again
    if (this.cloak.on && this.nextBeam - this.elapsed < CHARGE + 0.5) this.nextBeam = this.elapsed + CHARGE + 0.5;
    const started = this.elapsed >= this.nextBeam;
    if (started) {
      this.beamEnd = this.elapsed + BEAM;
      this.nextBeam = this.elapsed + 5 + this.random() * 5;
    }
    const pose = this.pose;
    pose.phase = this.elapsed < this.beamEnd ? 'beam' : this.nextBeam - this.elapsed <= CHARGE ? 'charge' : 'hover';
    const turn = this.bearing + this.elapsed * 0.034;
    const slow = pose.phase === 'beam' ? 0.25 : 1;
    const center = eastNorth(pose.position, this.district);
    const pull = Math.max(0, Math.hypot(center.east, center.north) - 145) * 0.0015;
    let driftE = Math.cos(turn) * 7 + center.east * pull, driftN = -Math.sin(turn) * 7 + center.north * pull;
    if (hidden && this.slipTo) {
      const to = eastNorth(pose.position, this.slipTo), d = Math.hypot(to.east, to.north);
      const speed = Math.min(CLOAK_SPEED, d * 2);
      driftE = d > 0.5 ? to.east / d * speed : 0;
      driftN = d > 0.5 ? to.north / d * speed : 0;
    } else if (prey && !this.cloak.on) {
      const to = eastNorth(pose.position, prey), d = Math.hypot(to.east, to.north);
      if (d < UFO_PREY_REACH && d > 0.5) {
        const speed = Math.min(PREY_SPEED, d * 1.5);
        driftE = to.east / d * speed;
        driftN = to.north / d * speed;
      }
    }
    const next = offsetPosition(pose.position, driftE * dt * slow, driftN * dt * slow);
    const nextGround = groundAt(next);
    if (nextGround != null) { pose.position = next; pose.ground = nextGround; }
    pose.ground = groundAt(pose.position) ?? pose.ground;
    // up out of the way of what is shooting at it (not with a car in its beam: that it finishes first)
    const climb = (hurt || this.elapsed < this.attention) && this.elapsed >= this.beamEnd ? UFO_CLIMB : 0;
    const altitude = pose.ground + HOVER + climb + Math.sin(this.elapsed * 0.75) * 2.5;
    pose.altitude += (altitude - pose.altitude) * (1 - Math.exp(-dt * 1.15));
    return started;
  }

  /** `playerHidden`: our own saucer is cloaked, and nothing is aimed at it */
  updateLightning(dt: number, player: Position, playerAltitude: number, cityTarget: () => VecTarget,
    collision: (from: VecTarget, to: VecTarget) => VecTarget | null, impact: (point: VecTarget) => void, playerHidden = false) {
    const pose = this.pose;
    // how the target moves, to lead it
    const last = this.lastTarget;
    const moving = last && this.elapsed > last.at
      ? (() => { const d = eastNorth(last.position, player), s = this.elapsed - last.at; return { e: d.east / s, n: d.north / s, u: (playerAltitude - last.altitude) / s }; })()
      : { e: 0, n: 0, u: 0 };
    this.lastTarget = { position: player, altitude: playerAltitude, at: this.elapsed };
    if (this.elapsed >= this.nextLightning && pose.phase !== 'beam' && !this.cloak.on && pose.lightning.length < BOLTS_MAX) {
      this.nextLightning = this.elapsed + BOLT_EVERY + this.random() * BOLT_SPREAD;
      const nearby = eastNorth(pose.position, player);
      const aimAtPlayer = !playerHidden && Math.hypot(nearby.east, nearby.north) < BOLT_AIM_REACH && this.random() < (this.elapsed < this.attention ? 0.9 : 0.7);
      const target = aimAtPlayer ? null : cityTarget();
      // out of the hull's rim toward the target, then straight at where the target will be when it gets there
      const toward = eastNorth(pose.position, target?.position ?? player);
      const length = Math.hypot(toward.east, toward.north) || 1;
      const start = { position: offsetPosition(pose.position, toward.east / length * 16, toward.north / length * 16), altitude: pose.altitude - 13 };
      let aim = { e: toward.east - toward.east / length * 16, n: toward.north - toward.north / length * 16, u: (target?.altitude ?? playerAltitude) - start.altitude };
      if (!target) {
        // the lead: twice over, the flight time of the last guess
        for (let pass = 0; pass < 2; pass++) {
          const time = Math.hypot(aim.e, aim.n, aim.u) / BOLT_SPEED;
          aim = { e: toward.east - toward.east / length * 16 + moving.e * time, n: toward.north - toward.north / length * 16 + moving.n * time, u: playerAltitude + moving.u * time - start.altitude };
        }
      }
      const reach = Math.hypot(aim.e, aim.n, aim.u) || 1;
      pose.lightning.push({
        ...start, diameter: 1 + this.random(), age: 0,
        velocity: { e: aim.e / reach * BOLT_SPEED, n: aim.n / reach * BOLT_SPEED, u: aim.u / reach * BOLT_SPEED },
        phase: this.random() * Math.PI * 2, target, coasting: true, spiral: 1.2 + this.random() * 0.8,
      });
    }
    let hits = 0;
    pose.lightning = pose.lightning.filter(ball => {
      ball.age += dt;
      if (ball.age > 8) return false;
      const controlled = { position: player, altitude: playerAltitude };
      const target = ball.target ?? controlled;
      if (!ball.target && (lightningDistance(ball, target) < 28 || ball.age > 2.5)) ball.coasting = true;
      const next = advanceLightning(ball, target, dt);
      const pilot = lightningContact(ball, next, controlled, 2 + ball.diameter / 2);
      const city = ball.target && lightningContact(ball, pilot ?? next, target, 2);
      const struck = collision(ball, city ?? pilot ?? next);
      if (struck) { impact(struck); return false; }
      if (city) { impact(city); return false; }
      if (pilot) { hits++; impact(pilot); return false; }
      ball.position = next.position;
      ball.altitude = next.altitude;
      return true;
    });
    return hits;
  }
}
