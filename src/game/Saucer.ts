import { offsetPosition, type Position, type VehicleController } from './VehicleController.ts';
import { GRAVITY, kmhToMs } from './units.ts';

export const SAUCER_ID = '33';
export const TIME_MACHINE_ID = '07';
export const SAUCER_PATH = 'ufo:saucer';
export const SAUCER_SPEED = kmhToMs(900);
export const TIME_MACHINE_SPEED = kmhToMs(160);
export const SAUCER_RADIUS = 50;
export const SAUCER_MASS = 180_000;
export const SAUCER_HULL_LIFT = 12.5;
export const SAUCER_CEILING = 350;
export const SAUCER_LIGHTNING_SPEED = 105;
export const SAUCER_LIGHTNING_DIAMETER = 10;
export const LIGHTNING_DAMAGE = 30;
export const LIGHTNING_RADIUS = 9;
export const LIGHTNING_HOLD_MS = 3000;

type HoverMotion = {
  speed: number; takeoffSpeed: number; acceleration: number;
  driveResponse: number; coastResponse: number; liftSpeed: number; liftResponse: number;
  followTerrain: boolean;
  /** how hard S takes the speed off (m/s²; the acceleration's when not given) */
  braking?: number;
  /** backwards, this share of the top speed (0.6 when not given) */
  reverse?: number;
};

const SAUCER_MOTION: HoverMotion = {
  speed: SAUCER_SPEED, takeoffSpeed: 12, acceleration: Infinity,
  driveResponse: 1.85, coastResponse: 7.8, liftSpeed: 36, liftResponse: 7,
  followTerrain: false,
};

/**
 * The Hunter: it gathers speed (some eight seconds to its 450 km/h), S brakes it hard and then backs it
 * slowly; it cannot taxi, it lifts off first. Let go of W, it slows down by itself, but not at once.
 */
export const HUNTER_MOTION: HoverMotion = {
  speed: kmhToMs(450), takeoffSpeed: 0, acceleration: 16, braking: 34, reverse: 0.12,
  driveResponse: 0.45, coastResponse: 0.35, liftSpeed: 20, liftResponse: 2.6,
  followTerrain: false,
};

export const TIME_MACHINE_MOTION: HoverMotion = {
  speed: TIME_MACHINE_SPEED, takeoffSpeed: TIME_MACHINE_SPEED, acceleration: 12,
  driveResponse: 1.1, coastResponse: 4.5, liftSpeed: 12, liftResponse: 3.5,
  followTerrain: true,
};

/** Clearance above the central landing surface at a given radius, just inside the curved hull. */
export function saucerHullClearance(radius: number) {
  return Math.max(0, (radius - 12.5) * 0.25);
}

export function saucerBeamSurface(terrain: number, roof: number | null, altitude: number) {
  return roof != null && roof <= altitude + 0.3 ? Math.max(terrain, Math.min(altitude, roof)) : terrain;
}

export function saucerSpawnAltitude(ground: number, roofs: Iterable<number>) {
  let altitude = ground + 65;
  for (const roof of roofs) altitude = Math.max(altitude, roof + 16);
  return altitude;
}

export class Saucer {
  /** Actual climb in m/s after the floor and ceiling limit the requested lift. */
  climb = 0;
  private lift = 0;
  private vertical = 0;
  private timeMachineReleased = false;
  private ground: number | null = null;
  get airborne() { return this.lift > 0.25; }
  /** Metres above the landing surface, including roofs. */
  get clearance() { return this.lift; }
  get landed() { return this.lift <= 0.001; }
  heightAboveGround(altitude: number) { return Math.max(0, altitude - (this.ground ?? altitude)); }
  /** Lift requested by the controls, used for the time machine's exhaust even at the ceiling. */
  get verticalSpeed() { return this.vertical; }

  reset(ground: number | null = null, altitude = ground ?? 0) {
    this.lift = ground == null ? 0 : Math.max(0, altitude - ground);
    this.climb = this.vertical = 0;
    this.timeMachineReleased = false;
    this.ground = ground;
  }

  step(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>,
    support: (position: Position, altitude: number) => { ground: number | null; roof: number },
    blocked?: (from: Position, to: Position, altitude: number) => boolean,
    motion: HoverMotion = SAUCER_MOTION, powered = true, terrain?: (position: Position) => number | null) {
    const forward = powered ? Number(keys.has('KeyW')) - Number(keys.has('KeyS')) : 0;
    const steer = powered ? Number(keys.has('KeyD')) - Number(keys.has('KeyA')) : 0;
    // held Space climbs, held Shift (Shift+Space on the saucer, its Shift alone is the cloak) goes down; let go, it hovers
    const space = keys.has('Space');
    // Releasing Space after takeoff arms the time machine's next hold for landing.
    if (motion === TIME_MACHINE_MOTION && !space && this.airborne) this.timeMachineReleased = true;
    const land = motion === TIME_MACHINE_MOTION && this.timeMachineReleased && space;
    const climb = land || keys.has('ShiftLeft') || keys.has('ShiftRight') ? -1 : space ? 1 : 0;
    body.heading += steer * 1.7 * dt;
    body.boost = body.slip = body.strafe = 0;
    body.throttle = Number(forward !== 0);
    const speed = forward * (this.airborne ? motion.speed : motion.takeoffSpeed) * (forward < 0 ? motion.reverse ?? 0.6 : 1);
    const response = powered ? (forward ? motion.driveResponse : motion.coastResponse) : 0.3;
    // S against the way it goes brakes (at its own rate), and only then backs it
    const braking = forward < 0 && body.speed > 0;
    const speedChange = braking && motion.braking != null ? speed - body.speed
      : (speed - body.speed) * (1 - Math.exp(-dt * response));
    const limit = forward ? dt * (braking ? motion.braking ?? motion.acceleration : motion.acceleration) : Infinity;
    body.speed += Math.max(-limit, Math.min(limit, speedChange));
    if (!forward && Math.abs(body.speed) < 0.2) body.speed = 0;
    if (powered) {
      this.vertical += (climb * motion.liftSpeed - this.vertical) * (1 - Math.exp(-dt * (climb ? motion.liftResponse : 13)));
      if (Math.abs(this.vertical) < 0.08) this.vertical = 0;
    } else this.vertical -= GRAVITY * dt;
    const distance = body.speed * dt;
    const next = offsetPosition(body.position, Math.sin(body.heading) * distance, Math.cos(body.heading) * distance);
    const current = support(body.position, altitude);
    const beside = distance === 0 ? current : support(next, altitude);
    const ground = current.ground ?? this.ground ?? altitude;
    const besideGround = beside.ground ?? ground;
    const followsTerrain = powered && motion.followTerrain;
    const altitudeHere = followsTerrain ? altitude + (ground - (this.ground ?? ground)) : altitude;
    const ceiling = Math.max(altitudeHere, ground + SAUCER_CEILING);
    const wantedHere = Math.min(ceiling, altitudeHere + this.vertical * dt);
    const wantedBeside = followsTerrain ? wantedHere + (besideGround - ground) : wantedHere;
    const sweepAltitude = Math.max(altitude, wantedBeside);
    const wall = distance !== 0 && (beside.roof > Math.max(sweepAltitude, current.roof) + 0.03
      || blocked?.(body.position, next, sweepAltitude));
    const supportHere = wall ? current : beside;
    // the hull is 100 m across: a hillside under its rim, or just ahead of it, lifts it so it rides
    // up the slope instead of ploughing into it (the centre alone saw the ground only under itself)
    let rim = -Infinity;
    if (terrain && !followsTerrain && !wall) {
      const dir = body.speed >= 0 ? body.heading : body.heading + Math.PI;
      const reach = SAUCER_RADIUS + Math.min(120, Math.abs(body.speed) * 0.6);
      for (const r of [SAUCER_RADIUS * 0.5, SAUCER_RADIUS, reach]) {
        for (const turn of [0, 0.7, -0.7]) {
          const g = terrain(offsetPosition(next, Math.sin(dir + turn) * r, Math.cos(dir + turn) * r));
          if (g != null) rim = Math.max(rim, g - saucerHullClearance(Math.min(r, SAUCER_RADIUS)));
        }
      }
    }
    const under = Math.max(supportHere.ground ?? ground, supportHere.roof);
    const floor = Math.max(under, rim);
    const nextAltitude = Math.max(floor, wall ? wantedHere : wantedBeside);
    this.climb = dt > 0 ? (nextAltitude - altitude) / dt : 0;
    if (nextAltitude === floor && this.vertical < 0) this.vertical = 0;
    if (!wall) {
      body.position = next;
      body.distance += Math.abs(distance);
    } else {
      body.speed = 0;
    }
    this.ground = supportHere.ground ?? ground;
    // (over the ground under its middle: carried up a slope by its rim it is still flying, not landed)
    this.lift = Math.max(0, nextAltitude - under);
    return nextAltitude;
  }
}
