import { offsetPosition, type Position, type VehicleController } from './VehicleController.ts';
import { kmhToMs } from './units.ts';
import { FighterAerobatics, type AerobaticFigure } from './FighterAerobatics.ts';

export const FIGHTER_ID = '31';
export const FIGHTER_PATH = 'fighter:jet';
export const FIGHTER_PAINT = '#8d9eae';
export const ROCKET_DOUBLE_CLICK_MS = 320;
export const FIGHTER_MAX_SPEED = kmhToMs(800);
export const FIGHTER_GUN_RANGE = 1800;
export const FIGHTER_ROLL_AXIS = 1.64;
export const FIGHTER_WIDTH_SCALE = 0.9;
export const FIGHTER_WING_SETBACK = 0.28;
export const FIGHTER_FIN_TIP_RISE = 0.17;
export const FIGHTER_FIN_TIP_SETBACK = 0.20;
export const FIGHTER_CEILING = 350;
export const TAKEOFF_SPEED = kmhToMs(200);
export const LANDING_MIN = kmhToMs(100);
export const LANDING_MAX = kmhToMs(150);
const TAXI_KNOCK_SPEED = kmhToMs(50);
const APPROACH_SPEED = kmhToMs(125);
const DIVE_CRASH_SPEED = kmhToMs(180);
const DIVE_CRASH_SINK = 20;
const DIVE_CRASH_ANGLE = 0.15;
const BELL_CLIMB_ROOM = 30;
/** how deep (m) a shot-down jet's nose goes into the ground */
const BURIED_DEPTH = 1.6;
/** rising ground ahead: the jet climbs to keep its height over it, at least this much (m) and at most this much is held (m) */
const TERRAIN_CLEARANCE = { min: 8, max: 40 };
/** how far ahead it looks for a hillside (seconds of flight) */
const TERRAIN_LOOKAHEAD = [0.5, 1, 1.6, 2.4];
const TAP_WINDOW_MS = 330;
/**
 * Where the taxiing jet touches walls: the nose and both wingtips, metres ahead of and beside
 * its centre. Each is checked by a ray from the centre, so the ray is never too short to see a
 * wall at taxi speed (a step of a few centimetres is no ray at all).
 */
const TAXI_PROBES: readonly { ahead: number; side: number }[] = [
  { ahead: 8, side: 0 }, { ahead: -2.9, side: 6.5 }, { ahead: -2.9, side: -6.5 },
];
const TURN = 2 * Math.PI;
const LOOP_RATE = 2.35;
/** the S-S reversal's half loop is a little tighter than the W-W loop at the same speed */
const REVERSAL_TIGHTEN = 0.8;
export type FighterTapKey = 'KeyA' | 'KeyD' | 'KeyS' | 'KeyW';
type Maneuver =
  | { kind: 'roll'; side: number; angle: number; goal: number; rate: number; repeatFor: number; bank: number }
  | { kind: 'aerobatic'; figure: AerobaticFigure; ceiling?: number; trajectory?: FighterAerobatics }
  | { kind: 'reversal' | 'loop'; angle: number; start: number; radius: number | null; rate?: number };

type Surface = { ground: number; water: boolean };
/** In the way: `wall` the outward normal (east, north) of the face it hit, when it is a wall (not a roof, not a train). */
export type FlightObstacle = { wall?: [number, number] };
type FlightWorld = {
  surface: (position: Position) => Surface | null;
  /** Only the proposed ground pose can knock down trees and poles. */
  blocked: (from: Position, altitude: number, to: Position, nextAltitude: number, taxiSpeed?: number) => boolean | FlightObstacle;
};
/** A crash at `speed` m/s. `wall`: it went into a wall (its outward normal, east and north), not onto the ground or a roof. */
export type FighterImpact = { speed: number; wall?: [number, number] };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const approach = (value: number, target: number, dt: number, response: number) =>
  value + (target - value) * (1 - Math.exp(-dt * response));

export function fighterCameraPitch(pitch: number) {
  return 0.52 * Math.tanh(Math.sin(pitch) / 0.52);
}

/** Arcade flight. Pitch and roll are radians, velocity in m/s, altitude in map metres. */
export class Fighter {
  airborne = false;
  pitch = 0;
  roll = 0;
  climb = 0;
  /** Shot down: nose over, spinning, until the ground. */
  falling = false;
  private fallBank = 0;
  /** shot down and come down: stuck nose first in the ground (or a wall) where it hit, till the wreck is cleared */
  buried = false;
  private ground: number | null = null;
  private liftOff = 0;
  private webStall = false;
  private loopExitSpeed: number | null = null;
  private lastTap: { key: FighterTapKey; at: number } | null = null;
  private maneuver: Maneuver | null = null;

  heightAboveGround(altitude: number) { return Math.max(0, altitude - (this.ground ?? altitude)); }
  get looping() { return this.maneuver?.kind === 'loop'; }
  /** S-S has already committed to the opposite course before the body changes heading. */
  get reverseAhead() { return this.maneuver?.kind === 'reversal' && this.maneuver.angle < Math.PI; }
  get invulnerable() { return this.airborne && this.maneuver?.kind === 'aerobatic'; }
  get steadyCamera() { return this.looping || this.invulnerable; }
  get turningOver() { return this.steadyCamera || this.maneuver?.kind === 'reversal'; }
  get evadesProjectiles() { return this.invulnerable || this.airborne && this.maneuver?.kind === 'roll'; }

  tap(key: FighterTapKey, at: number) {
    if (!this.airborne || this.falling || this.buried) return;
    const active = this.maneuver;
    if (active) {
      if (active.kind === 'roll' && (key === 'KeyA' ? -1 : key === 'KeyD' ? 1 : 0) === active.side) active.repeatFor = 0.43;
      return;
    }
    const previous = this.lastTap?.key;
    const pitchPair = (previous === 'KeyW' || previous === 'KeyS') && (key === 'KeyW' || key === 'KeyS');
    if (!this.lastTap || at - this.lastTap.at > TAP_WINDOW_MS || (previous !== key && !pitchPair)) {
      this.lastTap = { key, at };
      return;
    }
    this.lastTap = null;
    if (pitchPair && previous !== key) {
      const figure = previous === 'KeyW' ? 'cobra' : 'bell';
      this.liftOff = 0;
      this.maneuver = { kind: 'aerobatic', figure };
      return;
    }
    this.liftOff = 0;
    if (key === 'KeyS' || key === 'KeyW') {
      const start = key === 'KeyS' ? Math.max(0, this.pitch) : this.pitch;
      this.maneuver = { kind: key === 'KeyS' ? 'reversal' : 'loop', angle: start, start, radius: null };
    } else {
      this.maneuver = { kind: 'roll', side: key === 'KeyA' ? -1 : 1, angle: 0, goal: TURN, rate: 0, repeatFor: 0, bank: this.roll };
    }
  }

  clearTaps() {
    this.lastTap = null;
    if (this.maneuver?.kind === 'roll') this.maneuver.repeatFor = 0;
  }

  private advanceManeuver(dt: number, body: VehicleController, altitude: number, ceiling: number) {
    const active = this.maneuver;
    if (!active) return;
    if (active.kind === 'aerobatic') {
      active.trajectory ??= new FighterAerobatics(active.figure, this.loopExitSpeed ?? body.speed, this.pitch,
        this.roll, this.climb, ceiling - altitude);
      this.loopExitSpeed = null;
      const motion = active.trajectory.advance(dt);
      this.pitch = motion.pitch;
      this.roll = motion.roll;
      body.speed = motion.speed;
      if (motion.done) this.maneuver = null;
      return motion;
    }
    if (active.kind !== 'roll') {
      const before = active.angle;
      const loop = active.kind === 'loop';
      const finish = loop ? active.start + TURN : TURN;
      // Fit the turn to whole physics ticks so the last tick covers a full stride.
      if (loop) active.rate ??= TURN / (Math.round(TURN / (LOOP_RATE * dt)) * dt);
      const rate = active.rate ?? (before < Math.PI ? LOOP_RATE : 5.2);
      const next = before + dt * rate;
      const angle = active.angle = next >= finish - 1e-9 ? finish : next;
      const speedRadius = loop ? body.speed / rate : Math.min(body.speed / LOOP_RATE, 72) * REVERSAL_TIGHTEN;
      active.radius ??= Math.max(0, Math.min(speedRadius, (ceiling - altitude) / (1 + Math.cos(before))));
      if (loop || angle < Math.PI) {
        this.pitch = angle;
        this.roll = approach(this.roll, 0, dt, 8);
      } else {
        if (before < Math.PI) body.heading += Math.PI;
        this.pitch = 0;
        const t = (angle - Math.PI) / Math.PI;
        this.roll = Math.PI * (1 - t * t * (3 - 2 * t));
      }
      if (angle >= finish) {
        this.pitch = loop ? active.start : 0;
        this.roll = 0;
        if (loop) this.loopExitSpeed = active.radius * rate;
        this.maneuver = null;
      }
      const end = loop ? angle : Math.min(Math.PI, angle);
      const start = loop ? before : Math.min(Math.PI, before);
      return {
        lift: active.radius * (Math.cos(start) - Math.cos(end)),
        forward: loop ? active.radius * (Math.sin(end) - Math.sin(start)) : undefined,
      };
    }
    active.repeatFor = Math.max(0, active.repeatFor - dt);
    if (active.repeatFor > 0 && active.goal - active.angle <= 1.25) active.goal += TURN;
    const remaining = active.goal - active.angle;
    active.rate = Math.min(10.4, active.rate + 54 * dt, Math.sqrt(108 * remaining));
    active.angle += Math.min(remaining, active.rate * dt);
    this.roll = active.angle * active.side + active.bank * Math.max(0, 1 - active.angle / TURN);
    if (active.goal - active.angle < 1e-4) {
      this.roll = 0;
      this.maneuver = null;
    }
  }

  reset() {
    this.airborne = false;
    this.pitch = this.roll = this.climb = this.liftOff = 0;
    this.ground = null;
    this.loopExitSpeed = null;
    this.lastTap = this.maneuver = null;
    this.falling = false;
    this.buried = false;
    this.webStall = false;
  }

  private bury() {
    this.buried = true;
    this.pitch = Math.min(this.pitch, -0.8);
    this.climb = 0;
    this.maneuver = null;
  }

  fall() {
    this.falling = true;
    const bank = Math.atan2(Math.sin(this.roll), Math.cos(this.roll));
    this.fallBank = this.roll + (Math.sign(bank) || (Math.random() < 0.5 ? -1 : 1)) * Math.max(0, 0.75 - Math.abs(bank));
    this.maneuver = null;
  }

  step(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>,
    cursor: { x: number; y: number }, world: FlightWorld, fueled = true, tethered = false): {
      altitude: number; event?: 'takeoff' | 'landing' | 'crash'; impact?: FighterImpact;
    } {
    if (this.buried) { body.speed = 0; body.throttle = 0; return { altitude }; }
    const previous = body.position;
    const fromGround = world.surface(previous)?.ground ?? this.ground ?? altitude;
    const maneuver = this.maneuver;
    let maneuverCeiling: number | undefined;
    if (maneuver?.kind === 'aerobatic' && maneuver.figure === 'bell') {
      // Give the Bell space to climb even when it starts at the normal ceiling.
      maneuverCeiling = maneuver.ceiling ??= Math.max(fromGround + FIGHTER_CEILING, altitude + BELL_CLIMB_ROOM);
    }
    const brake = keys.has('KeyS') && (!maneuver || maneuver.kind === 'roll');
    const power = fueled && keys.has('KeyW') && !brake && maneuver?.kind !== 'aerobatic';
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    body.speed = Math.max(0, body.speed);
    body.throttle = Number(power);
    body.slip = body.boost = body.strafe = 0;
    body.revs = approach(body.revs, power ? 0.95 : brake ? 0.35 : 0.55, dt, 3);
    if (maneuver?.kind !== 'loop' && maneuver?.kind !== 'aerobatic') {
      if (power) body.speed = Math.min(FIGHTER_MAX_SPEED, body.speed + (this.airborne ? 11 : 18) * dt);
      else if (brake && this.airborne) body.speed = Math.max(Math.min(body.speed, APPROACH_SPEED), body.speed - 12 * dt);
      else if (this.airborne && fueled) body.speed += Math.min(Math.max(0, TAKEOFF_SPEED - body.speed), 5.5 * dt);
      else body.speed = Math.max(0, body.speed - (brake ? 19 : this.airborne ? 0.55 : 2) * dt);
    }

    const yaw = this.airborne
      ? clamp(cursor.x * 0.85 + steer * 0.95, -1.3, 1.3) * clamp(70 / Math.max(35, body.speed), 0.45, 1)
      : steer * clamp(body.speed / 7, 0.14, 1) * clamp(23 / Math.max(23, body.speed), 0.3, 1);
    let speed = body.speed;
    if (this.loopExitSpeed != null && maneuver?.kind !== 'loop' && maneuver?.kind !== 'aerobatic') {
      speed = approach(this.loopExitSpeed, speed, dt, 3);
      this.loopExitSpeed = Math.abs(speed - body.speed) > 0.1 ? speed : null;
    }
    const arc = maneuver ? this.advanceManeuver(dt, body, altitude, maneuverCeiling ?? fromGround + FIGHTER_CEILING) : undefined;
    const headingBefore = body.heading;
    if (!maneuver) body.heading += yaw * dt;
    const distance = arc?.forward ?? speed * dt * (this.airborne ? Math.cos(this.pitch) : 1);
    const next = offsetPosition(previous, Math.sin(body.heading) * distance, Math.cos(body.heading) * distance);
    const surface = world.surface(next);
    const ground = surface?.ground ?? fromGround;
    if (!this.airborne) {
      this.pitch = this.roll = this.climb = 0;
      this.ground = fromGround;
      if (surface?.water || this.taxiBlocked(world, previous, headingBefore, next, body.heading, fromGround, ground, body.speed)) {
        body.speed = 0;
        // nor does it swing a wing or the nose into the wall standing still
        body.heading = headingBefore;
        return { altitude: fromGround };
      }
      // Do not taxi through a hole where the world tile has yet to load.
      if (!surface) return { altitude: fromGround };
      body.position = next;
      body.distance += distance;
      this.ground = ground;
      if (body.speed > TAKEOFF_SPEED) {
        this.airborne = true;
        this.liftOff = 0.9;
        this.climb = 4;
        this.pitch = 0.09;
        return { altitude: ground, event: 'takeoff' };
      }
      return { altitude: ground };
    }

    this.ground = ground;
    this.liftOff = Math.max(0, this.liftOff - dt);
    const stall = body.speed < LANDING_MIN;
    if (maneuver?.kind !== 'aerobatic') this.webStall = stall && (tethered || this.webStall);
    const limit = maneuverCeiling ?? ground + FIGHTER_CEILING;
    const headroom = clamp((limit - altitude) / 35, 0, 1);
    const pitchCommand = stall ? -0.24 : this.liftOff > 0 ? Math.max(0.11, cursor.y * 0.52) : cursor.y * 0.52;
    const pitch = pitchCommand > 0 ? pitchCommand * headroom : pitchCommand;
    if (this.falling) {
      this.pitch = approach(this.pitch, -0.95, dt, 1.1);
      this.roll = approach(this.roll, this.fallBank, dt, 1.65);
    } else if (!maneuver) {
      this.pitch = approach(this.pitch, pitch, dt, 3.2);
      this.roll = approach(this.roll, clamp(yaw * 0.73, -0.83, 0.83), dt, 4.5);
    }
    const vertical = Math.sin(this.pitch) * speed - (stall ? 12 : 0);
    this.climb = arc ? arc.lift / dt : approach(this.climb, vertical, dt, 4.4);
    // Both the nose and the flight path must be down. This forgives a scrape while pulling up.
    const contactSpeed = arc ? Math.hypot(distance / dt, this.climb) : speed;
    const crashSink = Math.max(DIVE_CRASH_SINK, contactSpeed * Math.sin(DIVE_CRASH_ANGLE));
    const hardDive = contactSpeed >= DIVE_CRASH_SPEED && -Math.sin(this.pitch) * contactSpeed >= crashSink
      && -this.climb >= crashSink;
    // Clear a rising runway while the wheels are still close to it during rotation.
    const rise = ground - fromGround;
    const runwayRise = this.liftOff > 0 && rise > 0 && rise <= distance * 0.22 ? rise : 0;
    // Rising ground ahead: a level path climbs to keep its height over it. Nose down
    // (the way onto a mountain beacon), only the slope about to arrive counts, and
    // only at the minimum clearance — holding the current height over every ridge
    // in the next few seconds pinned the jet and levelled out the descent.
    // Flat ground is left alone, so a landing still comes down.
    if (!this.falling && !maneuver && !hardDive && this.liftOff <= 0) {
      const descending = !stall && cursor.y < -0.15;
      const horizon = descending ? 2 : TERRAIN_LOOKAHEAD.length;
      let ahead = -Infinity;
      const sin = Math.sin(body.heading), cos = Math.cos(body.heading);
      for (let i = 0; i < horizon; i++) {
        const g = world.surface(offsetPosition(previous, sin * speed * TERRAIN_LOOKAHEAD[i], cos * speed * TERRAIN_LOOKAHEAD[i]))?.ground;
        if (g != null) ahead = Math.max(ahead, g);
      }
      const held = descending ? TERRAIN_CLEARANCE.min : clamp(altitude - ground, TERRAIN_CLEARANCE.min, TERRAIN_CLEARANCE.max);
      if (ahead > ground + 1 && altitude < ahead + held) {
        const need = Math.min((ahead + held - altitude) / 1.2, speed * 0.8);
        this.climb = Math.max(this.climb, need);
        // Last moment over the near slope: still raise the nose. Otherwise a
        // commanded descent keeps its pitch instead of being flattened.
        if (!descending || altitude < ahead + TERRAIN_CLEARANCE.min + 6) {
          this.pitch = Math.max(this.pitch, Math.atan2(Math.max(this.climb, 0), Math.max(1, speed)));
        }
      }
    }
    const nextAltitude = Math.min(Math.max(limit, altitude), altitude + this.climb * dt + runwayRise);
    if (nextAltitude >= limit) this.climb = Math.min(0, this.climb);
    const obstacle = world.blocked(previous, altitude, next, nextAltitude);
    if (obstacle) {
      if (this.falling) this.bury();
      // into a wall, a roof or a train: it goes to pieces there, as it would on the ground
      return { altitude, event: 'crash', impact: { speed: contactSpeed, wall: obstacle === true ? undefined : obstacle.wall } };
    }
    body.position = next;
    body.distance += arc?.forward == null ? Math.abs(distance) : Math.hypot(distance, nextAltitude - altitude);
    if (surface && nextAltitude <= ground) {
      // falling: it goes in nose first and stays there, tail up, as it hit
      if (this.falling) { this.bury(); return { altitude: ground - BURIED_DEPTH, event: 'crash' }; }
      const landed = !this.webStall && !surface.water && !hardDive;
      if (landed) body.speed = Math.min(body.speed, LANDING_MAX);
      this.reset();
      if (landed) return { altitude: ground, event: 'landing' };
      // a hard dive or a stall onto land goes to pieces; onto the water it splashes down
      return { altitude: ground, event: 'crash', impact: surface.water ? undefined : { speed: contactSpeed } };
    }
    return { altitude: nextAltitude };
  }

  /**
   * A wall newly in the way of the nose or a wingtip. One already there (the jet left inside a
   * building) does not hold it, so it can roll out again.
   */
  private taxiBlocked(world: FlightWorld, from: Position, headingFrom: number, to: Position, headingTo: number,
    fromGround: number, toGround: number, speed: number) {
    if (from[0] === to[0] && from[1] === to[1] && headingFrom === headingTo) return false;
    const reach = (at: Position, heading: number, { ahead, side }: { ahead: number; side: number }) => {
      const sin = Math.sin(heading), cos = Math.cos(heading);
      return offsetPosition(at, sin * ahead + cos * side, cos * ahead - sin * side);
    };
    const taxiSpeed = speed >= TAXI_KNOCK_SPEED ? speed : undefined;
    return TAXI_PROBES.some(probe =>
      world.blocked(to, toGround, reach(to, headingTo, probe), toGround, taxiSpeed)
      && !world.blocked(from, fromGround, reach(from, headingFrom, probe), fromGround));
  }
}
