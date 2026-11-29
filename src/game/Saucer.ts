import { offsetPosition, type Position, type VehicleController } from './VehicleController.ts';

export const SAUCER_ID = '33';
export const SAUCER_PATH = 'ufo:saucer';
export const SAUCER_SPEED = 500 / 3.6;
export const SAUCER_RADIUS = 50;
export const SAUCER_HULL_LIFT = 12.5;
export const SAUCER_CEILING = 350;
export const SAUCER_LIGHTNING_SPEED = 105;
export const SAUCER_LIGHTNING_DIAMETER = 10;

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

  reset(ground: number | null = null, altitude = ground ?? 0) {
    this.lift = ground == null ? 0 : Math.max(0, altitude - ground);
    this.vertical = 0;
    this.ground = ground;
    this.spaceHeld = false;
    this.liftCommand = this.nextLiftCommand = 1;
  }

  step(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>,
    support: (position: Position, altitude: number) => { ground: number; roof: number } | null,
    blocked: (from: Position, to: Position, altitude: number) => boolean = () => false) {
    const forward = Number(keys.has('KeyW')) - Number(keys.has('KeyS'));
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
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
    const speed = forward * (this.airborne ? SAUCER_SPEED : 12) * (forward < 0 ? 0.6 : 1);
    body.speed += (speed - body.speed) * (1 - Math.exp(-dt * (forward ? 1.85 : 7.8)));
    if (!forward && Math.abs(body.speed) < 0.2) body.speed = 0;
    this.vertical += (climb * 36 - this.vertical) * (1 - Math.exp(-dt * (climb ? 7 : 13)));
    if (Math.abs(this.vertical) < 0.08) this.vertical = 0;
    const distance = body.speed * dt;
    const next = offsetPosition(body.position, Math.sin(body.heading) * distance, Math.cos(body.heading) * distance);
    const current = support(body.position, altitude);
    const beside = support(next, altitude) ?? current;
    const ground = current?.ground ?? this.ground ?? altitude;
    const ceiling = Math.max(altitude, ground + SAUCER_CEILING);
    const wanted = Math.min(ceiling, altitude + this.vertical * dt);
    const aheadRoof = beside?.roof ?? -Infinity;
    const wall = Math.abs(distance) > 0.005 && aheadRoof > Math.max(altitude, wanted) + 0.35
      && blocked(body.position, next, Math.max(altitude, wanted) + 0.15);
    const supportHere = wall ? current : beside;
    const floor = Math.max(supportHere?.ground ?? ground, supportHere && supportHere.roof <= altitude + 0.3 ? supportHere.roof : -Infinity);
    const nextAltitude = Math.max(floor, wanted);
    if (nextAltitude === floor && this.vertical < 0) this.vertical = 0;
    if (!wall) {
      body.position = next;
      body.distance += Math.abs(distance);
    } else {
      body.speed = 0;
    }
    this.ground = supportHere?.ground ?? ground;
    this.lift = Math.max(0, nextAltitude - this.ground);
    return nextAltitude;
  }
}
