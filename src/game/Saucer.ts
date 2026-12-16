import { offsetPosition, type Position, type VehicleController } from './VehicleController.ts';
import { GRAVITY, kmhToMs } from './units.ts';

export const SAUCER_ID = '33';
export const TIME_MACHINE_ID = '07';
export const SAUCER_PATH = 'ufo:saucer';
export const SAUCER_SPEED = kmhToMs(500);
export const TIME_MACHINE_SPEED = kmhToMs(160);
export const SAUCER_RADIUS = 50;
export const SAUCER_HULL_LIFT = 12.5;
export const SAUCER_CEILING = 350;
export const SAUCER_LIGHTNING_SPEED = 105;
export const SAUCER_LIGHTNING_DIAMETER = 10;

const SAUCER_MOTION = {
  speed: SAUCER_SPEED, takeoffSpeed: 12, acceleration: Infinity,
  driveResponse: 1.85, coastResponse: 7.8, liftSpeed: 36, liftResponse: 7,
  followTerrain: false,
};

export const TIME_MACHINE_MOTION: typeof SAUCER_MOTION = {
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
  private lift = 0;
  private vertical = 0;
  private ground: number | null = null;
  private spaceHeld = false;
  private liftCommand = 1;
  private nextLiftCommand = 1;
  get airborne() { return this.lift > 0.25; }
  get landed() { return this.lift <= 0.001; }
  heightAboveGround(altitude: number) { return Math.max(0, altitude - (this.ground ?? altitude)); }
  get verticalSpeed() { return this.vertical; }

  reset(ground: number | null = null, altitude = ground ?? 0) {
    this.lift = ground == null ? 0 : Math.max(0, altitude - ground);
    this.vertical = 0;
    this.ground = ground;
    this.spaceHeld = false;
    this.liftCommand = this.nextLiftCommand = 1;
  }

  step(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>,
    support: (position: Position, altitude: number) => { ground: number | null; roof: number },
    blocked?: (from: Position, to: Position, altitude: number) => boolean,
    motion = SAUCER_MOTION, powered = true, terrain?: (position: Position) => number | null) {
    const forward = powered ? Number(keys.has('KeyW')) - Number(keys.has('KeyS')) : 0;
    const steer = powered ? Number(keys.has('KeyD')) - Number(keys.has('KeyA')) : 0;
    const held = keys.has('Space');
    if (held && !this.spaceHeld) {
      this.liftCommand = this.airborne ? this.nextLiftCommand : 1;
      this.nextLiftCommand = -this.liftCommand;
    }
    this.spaceHeld = held;
    const climb = keys.has('ShiftLeft') || keys.has('ShiftRight') ? -1 : held ? this.liftCommand : 0;
    body.heading += steer * 1.7 * dt;
    body.boost = body.slip = body.strafe = 0;
    body.throttle = Number(forward !== 0);
    const speed = forward * (this.airborne ? motion.speed : motion.takeoffSpeed) * (forward < 0 ? 0.6 : 1);
    const response = powered ? (forward ? motion.driveResponse : motion.coastResponse) : 0.3;
    const speedChange = (speed - body.speed) * (1 - Math.exp(-dt * response));
    const limit = forward ? dt * motion.acceleration : Infinity;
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
