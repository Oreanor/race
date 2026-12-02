import { eastNorth, offsetMeters as offsetPosition } from '../meters.ts';
import type { Position } from '../VehicleController.ts';
import { SAUCER_RADIUS } from '../Saucer.ts';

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
export type BallLightning = VecTarget & { diameter: number; age: number; velocity: Vec; phase: number; target: VecTarget | null; coasting: boolean };
export type UfoPose = { position: Position; altitude: number; ground: number; phase: UfoPhase; lightning: BallLightning[] };

export function lightningDistance(ball: VecTarget, target: VecTarget) {
  const { east, north } = eastNorth(ball.position, target.position);
  return Math.hypot(east, north, target.altitude - ball.altitude);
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
  return {
    position: offsetPosition(ball.position, ball.velocity.e * dt, ball.velocity.n * dt),
    altitude: ball.altitude + ball.velocity.u * dt,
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

/** Slow approach, then a lateral drift while the player fights the saucer. Time advances only in play. */
export class InvasionFlight {
  readonly pose: UfoPose;
  private readonly district: Position;
  private readonly bearing: number;
  private attention = 0;
  private elapsed = 0;
  private nextBeam: number;
  private nextLightning = 13;
  private beamEnd = 0;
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
  }

  /** True once at the start of each beam, when the affected area ignites. */
  update(dt: number, groundAt: (p: Position) => number | null, underFire: boolean) {
    this.elapsed += dt;
    if (underFire) this.attention = this.elapsed + 12;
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
    const next = offsetPosition(pose.position, (Math.cos(turn) * 7 + center.east * pull) * dt * slow,
      (-Math.sin(turn) * 7 + center.north * pull) * dt * slow);
    const nextGround = groundAt(next);
    if (nextGround != null) { pose.position = next; pose.ground = nextGround; }
    pose.ground = groundAt(pose.position) ?? pose.ground;
    const altitude = pose.ground + HOVER + Math.sin(this.elapsed * 0.75) * 2.5;
    pose.altitude += (altitude - pose.altitude) * (1 - Math.exp(-dt * 1.15));
    return started;
  }

  updateLightning(dt: number, player: Position, playerAltitude: number, cityTarget: () => VecTarget,
    collision: (from: VecTarget, to: VecTarget) => VecTarget | null, impact: (point: VecTarget) => void) {
    const pose = this.pose;
    if (this.elapsed >= this.nextLightning && pose.phase === 'hover' && pose.lightning.length < 2) {
      this.nextLightning = this.elapsed + 8 + this.random() * 8;
      const nearby = eastNorth(pose.position, player);
      const aimAtPlayer = Math.hypot(nearby.east, nearby.north) < 260 && this.random() < (this.elapsed < this.attention ? 0.35 : 0.12);
      const target = aimAtPlayer ? null : cityTarget();
      const toward = eastNorth(pose.position, target?.position ?? player);
      const length = Math.hypot(toward.east, toward.north) || 1;
      pose.lightning.push({
        position: offsetPosition(pose.position, toward.east / length * 16, toward.north / length * 16),
        altitude: pose.altitude - 13, diameter: 1 + this.random(), age: 0,
        velocity: { e: toward.east / length * 12, n: toward.north / length * 12, u: -12 },
        phase: this.random() * Math.PI * 2, target, coasting: false,
      });
    }
    let hits = 0;
    pose.lightning = pose.lightning.filter(ball => {
      ball.age += dt;
      if (ball.age > 15) return false;
      const controlled = { position: player, altitude: playerAltitude };
      if (lightningDistance(ball, controlled) <= 2 + ball.diameter / 2) {
        hits++; impact(ball); return false;
      }
      const target = ball.target ?? controlled;
      const distance = lightningDistance(ball, target);
      if (ball.target && distance <= 2) { impact(ball); return false; }
      if (!ball.target && (distance < 28 || ball.age > 2.5)) ball.coasting = true;
      const next = advanceLightning(ball, target, dt);
      const struck = collision(ball, next);
      if (struck) { impact(struck); return false; }
      ball.position = next.position;
      ball.altitude = next.altitude;
      return true;
    });
    return hits;
  }
}
