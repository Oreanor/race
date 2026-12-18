import { offsetPosition, type Position, type VehicleController } from '../VehicleController.ts';
import { DRAGON_FLY_CRUISE, DRAGON_FLY_MAX, DRAGON_FLY_MIN, DRAGON_LENGTH, DRAGON_RUN_S, DRAGON_SCALE, DRAGON_SPEED, DRAGON_STRIDE,
  DRAGON_TAKEOFF } from './MechSpec.ts';

/** What the dragon flies over: the ground, and the top of whatever stands on it (a roof). */
export type DragonSky = {
  ground: (p: Position) => number | null;
  roof: (p: Position) => number | null;
};

/** How high over the roofs it keeps unless it is coming down to land (m). */
const CLEARANCE = 0.12 * DRAGON_LENGTH;
/** It climbs this high over the ground after the takeoff run (m). */
const TAKEOFF_CLIMB = 0.3 * DRAGON_LENGTH;
const CEILING = 1.6 * DRAGON_LENGTH;
const CLIMB_RATE = 34;
const SINK_RATE = 30;
const TURN_RATE = 0.42;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (x: number, from: number, to: number) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); };

/**
 * The dragon on the wing. From a standstill W sends it off on a run, its steps quickening and
 * lengthening into a gallop, and up into the air; it stays up until brought down:
 * W faster, S slower, A/D bank and turn; up and down with the mouse (the cursor high or low on
 * the screen) or Space/Shift. Brought down onto open ground, it lands.
 */
export class DragonFlight {
  airborne = false;
  /** bank (rad, + to the right) and climb angle (rad, + nose up), for the model */
  bank = 0;
  pitch = 0;
  /** metres a second up (+) or down */
  climb = 0;
  private lift = 0;
  /** the run-up: how long it has been running (s; -1: not), how far round its stride (cycles) */
  private runTime = -1;
  private runPhase = 0;

  reset() {
    this.airborne = false;
    this.bank = this.pitch = this.climb = this.lift = 0;
    this.runTime = -1;
    this.runPhase = 0;
  }

  /** On its run-up. */
  get running() { return this.runTime >= 0; }
  /** Off its feet's own stepping: flying, or on its run-up. */
  get aloft() { return this.airborne || this.runTime >= 0; }
  /** For the legs on the run-up: how far round the stride (cycles), its length (model units), and
   * how far it has gone from a walk into a gallop (0…1). */
  get runMotion() {
    if (this.runTime < 0) return undefined;
    const k = Math.min(1, this.runTime / DRAGON_RUN_S);
    return { phase: this.runPhase, stride: lerp(DRAGON_STRIDE[0], DRAGON_STRIDE[1], k), gallop: smoothstep(k, 0.15, 0.65) };
  }

  /** On foot: W (not backing up) sends it off on its run-up. */
  startRun(keys: ReadonlySet<string>) {
    if (this.aloft || !keys.has('KeyW') || keys.has('KeyS')) return false;
    this.runTime = 0;
    this.runPhase = 0;
    return true;
  }

  /** One step of the run-up: with W held, faster and with a longer stride, and at the end of it up
   * into the air; W let go, it slows twice as fast as it sped up and walks again ('stop'). */
  run(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>, sky: DragonSky, tooDeep = false): { altitude: number; event?: 'stop' | 'takeoff' } {
    const pressing = keys.has('KeyW') && !keys.has('KeyS');
    // in deep water the run is over at once
    this.runTime = tooDeep ? 0 : this.runTime + (pressing ? dt : -2 * dt);
    this.pitch = 0;
    if (this.runTime <= 0) {
      this.runTime = -1;
      body.speed = Math.min(body.speed, DRAGON_SPEED);
      return { altitude: sky.ground(body.position) ?? altitude, event: 'stop' };
    }
    const k = Math.min(1, this.runTime / DRAGON_RUN_S);
    body.speed = lerp(DRAGON_SPEED, DRAGON_TAKEOFF, k);
    body.strafe = 0;
    body.heading += (Number(keys.has('KeyD')) - Number(keys.has('KeyA'))) * (0.9 - 0.5 * k) * dt;
    const move = body.speed * dt;
    body.position = offsetPosition(body.position, Math.sin(body.heading) * move, Math.cos(body.heading) * move);
    body.distance += move;
    // round the stride as far as it went over the ground: the feet down keep their place
    this.runPhase += move / DRAGON_SCALE / lerp(DRAGON_STRIDE[0], DRAGON_STRIDE[1], k);
    const ground = sky.ground(body.position) ?? altitude;
    if (k < 1) return { altitude: ground };
    // up, its wings carrying it on
    this.runTime = -1;
    this.airborne = true;
    this.lift = TAKEOFF_CLIMB;
    this.climb = 0;
    return { altitude: ground, event: 'takeoff' };
  }

  /** One step on the wing; returns the new altitude and 'landing' when its feet touch down. */
  step(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>, sky: DragonSky, mouse = 0): { altitude: number; event?: 'landing' } {
    const faster = keys.has('KeyW') && !keys.has('KeyS');
    const slower = keys.has('KeyS') && !keys.has('KeyW');
    const goal = faster ? DRAGON_FLY_MAX : slower ? DRAGON_FLY_MIN : Math.max(DRAGON_FLY_CRUISE, Math.min(body.speed, DRAGON_FLY_CRUISE));
    const rate = goal > body.speed ? 9 : 12;
    body.speed += Math.max(-rate * dt, Math.min(rate * dt, goal - body.speed));
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    this.bank += (steer * 0.55 - this.bank) * (1 - Math.exp(-dt * 2.5));
    body.heading += TURN_RATE * Math.sin(this.bank) / Math.sin(0.55) * dt;
    body.strafe = 0;
    const before = [...body.position] as Position;
    // the ground under it and a little ahead (it lifts over a tower before it reaches it)
    const ahead = (k: number) => offsetPosition(before, Math.sin(body.heading) * DRAGON_LENGTH * k, Math.cos(body.heading) * DRAGON_LENGTH * k) as Position;
    const ground = sky.ground(before) ?? altitude - 50;
    let top = ground;
    for (const k of [0, 0.25, 0.5, 0.8]) {
      const p = ahead(k);
      top = Math.max(top, sky.roof(p) ?? -Infinity, sky.ground(p) ?? -Infinity);
    }
    // up (+1) … down (-1): the keys win over the mouse; slowest with S held, it sinks too
    // just off the ground it climbs away first: no coming straight back down (the cursor low to aim)
    const asked = keys.has('Space') ? 1 : keys.has('ShiftLeft') || keys.has('ShiftRight') ? -1
      : mouse !== 0 ? mouse : slower && body.speed <= DRAGON_FLY_MIN + 0.5 ? -1 : 0;
    const lift = this.lift > 0 ? Math.max(0, asked) : asked;
    const landing = lift < 0;
    // down to land only where it can stand: open ground, nothing tall under it
    const floor = landing && top - ground < 2 ? ground : top + CLEARANCE;
    let climb = 0;
    if (this.lift > 0) climb = CLIMB_RATE;
    if (lift > 0) climb = Math.max(climb, CLIMB_RATE * lift);
    else if (lift < 0) climb = SINK_RATE * lift;
    if (altitude < floor) climb = Math.max(climb, Math.min(CLIMB_RATE * 2.5, (floor - altitude) * 2));
    if (altitude > ground + CEILING) climb = Math.min(climb, 0);
    this.climb += (climb - this.climb) * (1 - Math.exp(-dt * 3));
    let next = altitude + this.climb * dt;
    if (this.lift > 0) this.lift -= Math.max(0, this.climb) * dt;
    this.pitch += (Math.atan2(this.climb, Math.max(8, body.speed)) * 0.8 - this.pitch) * (1 - Math.exp(-dt * 3));
    const move = body.speed * dt;
    body.position = offsetPosition(before, Math.sin(body.heading) * move, Math.cos(body.heading) * move);
    body.distance += move;
    if (landing && next <= ground + 0.3) {
      next = ground;
      this.airborne = false;
      this.bank = this.pitch = this.climb = this.lift = 0;
      body.speed = Math.min(body.speed, DRAGON_SPEED);
      return { altitude: next, event: 'landing' };
    }
    return { altitude: next };
  }
}
