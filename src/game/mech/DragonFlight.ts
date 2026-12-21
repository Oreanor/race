import { offsetPosition, type Position, type VehicleController } from '../VehicleController.ts';
import { DRAGON_FLY_MAX, DRAGON_FLY_MIN, DRAGON_LENGTH, DRAGON_SPEED } from './MechSpec.ts';

/** What the dragon flies over: the ground, and the top of whatever stands on it (a roof). */
export type DragonSky = {
  ground: (p: Position) => number | null;
  roof: (p: Position) => number | null;
};

/** How high over the roofs it keeps (m). */
const CLEARANCE = 0.12 * DRAGON_LENGTH;
/** Off its feet it goes straight up this high over the ground and hangs there (m). */
const TAKEOFF_CLIMB = 0.3 * DRAGON_LENGTH;
/** Coming down this close over open ground it pulls up its pace and sinks slower, to set down softly (m). */
const LAND_ZONE = 0.3 * DRAGON_LENGTH;
const CEILING = 1.6 * DRAGON_LENGTH;
const CLIMB_RATE = 37;
const SINK_RATE = 30;
/** turning banked at speed, and on the spot hanging in the air (rad/s) */
const TURN_RATE = 0.46;
const HOVER_TURN_RATE = 1.2;
/** gathering pace with W, shedding it with S or coming in to land (m/s²) */
const SPEED_UP = 13.2;
const SLOW_DOWN = 22;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (x: number, from: number, to: number) => { const t = Math.min(1, Math.max(0, (x - from) / (to - from))); return t * t * (3 - 2 * t); };

export function dragonLift(keys: ReadonlySet<string>) {
  if (!keys.has('Space')) return 0;
  return keys.has('ShiftLeft') || keys.has('ShiftRight') ? -1 : 1;
}

/**
 * The dragon on the wing, flown like a helicopter. Space on its feet takes it straight up, no
 * run-up, and it hangs there beating its wings; W gathers pace, S sheds it down to hanging still,
 * nothing held keeps the pace it has; A/D bank and turn at speed, turn it on the spot hanging.
 * Space climbs. Shift+Space slows it over open ground and brings it down to land.
 */
export class DragonFlight {
  airborne = false;
  /** bank (rad, + to the right) and climb angle (rad, + nose up), for the model */
  bank = 0;
  pitch = 0;
  /** metres a second up (+) or down */
  climb = 0;
  private takeoffRemaining = 0;
  private waitForRelease = false;
  private pace = 0;

  reset() {
    this.airborne = false;
    this.waitForRelease = false;
    this.bank = this.pitch = this.climb = this.takeoffRemaining = this.pace = 0;
  }

  /** Off its feet. */
  get aloft() { return this.airborne; }
  /** Hanging in the air, or nearly: it beats its wings hard to hold itself up. */
  get hovering() { return this.airborne && this.pace < DRAGON_FLY_MIN; }

  /** Check every ground tick. Releasing Shift first after landing must not launch it again. */
  takeOff(body: VehicleController, keys: ReadonlySet<string>) {
    if (this.airborne) return false;
    const lift = dragonLift(keys);
    if (lift <= 0) {
      this.waitForRelease = lift < 0;
      return false;
    }
    if (this.waitForRelease) return false;
    this.airborne = true;
    this.takeoffRemaining = TAKEOFF_CLIMB;
    this.climb = this.bank = this.pitch = 0;
    body.speed = this.pace = Math.max(0, Math.min(body.speed, DRAGON_SPEED));
    body.strafe = 0;
    return true;
  }

  /** One step on the wing; returns the new altitude and 'landing' when its feet touch down. */
  step(dt: number, body: VehicleController, altitude: number, keys: ReadonlySet<string>, sky: DragonSky): { altitude: number; event?: 'landing' } {
    // (a knock may have slowed it)
    this.pace = Math.max(0, body.speed);
    const faster = keys.has('KeyW') && !keys.has('KeyS');
    const slower = keys.has('KeyS') && !keys.has('KeyW');
    const before = [...body.position] as Position;
    const lift = dragonLift(keys);
    if (lift < 0) this.takeoffRemaining = 0;
    const ground = sky.ground(before) ?? altitude - 50;
    const roof = sky.roof(before);
    const open = roof == null || roof - ground < 2;
    const landing = lift < 0 && open;
    // close over the ground on its way down it flares: the pace falls away, the sink eases
    const near = landing ? 1 - Math.min(1, Math.max(0, (altitude - ground) / LAND_ZONE)) : 0;
    let goal = faster ? DRAGON_FLY_MAX : slower ? 0 : this.pace;
    if (near > 0) goal = Math.min(goal, lerp(this.pace, DRAGON_SPEED * 0.5, near));
    const rate = goal > this.pace ? SPEED_UP : SLOW_DOWN;
    this.pace += Math.max(-rate * dt, Math.min(rate * dt, goal - this.pace));
    body.speed = this.pace;
    // At speed it lifts over obstacles ahead. As it slows to a walk, only the
    // landing spot matters, even on an uphill street facing a distant tower.
    let floor = open ? ground : roof + CLEARANCE;
    const reach = DRAGON_LENGTH * smoothstep(this.pace, DRAGON_SPEED, DRAGON_FLY_MIN) * (1 - near);
    if (reach > 0) {
      for (const k of [0.25, 0.5, 0.8]) {
        const p = offsetPosition(before, Math.sin(body.heading) * reach * k, Math.cos(body.heading) * reach * k);
        // A rise in the road ahead needs no extra roof clearance.
        const terrain = sky.ground(p) ?? ground;
        const top = sky.roof(p);
        floor = Math.max(floor, top != null && top - terrain >= 2 ? top + CLEARANCE : terrain);
      }
    }
    // banked turns at speed, a turn on the spot hanging
    const speedy = smoothstep(this.pace, 0, DRAGON_FLY_MIN);
    const steer = Number(keys.has('KeyD')) - Number(keys.has('KeyA'));
    this.bank += (steer * lerp(0.12, 0.55, speedy) - this.bank) * (1 - Math.exp(-dt * 2.5));
    body.heading += lerp(HOVER_TURN_RATE * steer, TURN_RATE * Math.sin(this.bank) / Math.sin(0.55), speedy) * dt;
    body.strafe = 0;
    let climb = this.takeoffRemaining > 0 || lift > 0 ? CLIMB_RATE : lift * SINK_RATE * (1 - 0.7 * near);
    if (altitude < floor) climb = Math.max(climb, Math.min(CLIMB_RATE * 2.5, (floor - altitude) * 2));
    if (altitude > ground + CEILING) climb = Math.min(climb, 0);
    this.climb += (climb - this.climb) * (1 - Math.exp(-dt * 3));
    let next = altitude + this.climb * dt;
    if (this.takeoffRemaining > 0) this.takeoffRemaining -= Math.max(0, this.climb) * dt;
    // nose up and down with the climb at speed; hanging it keeps level, going straight up or down
    this.pitch += (Math.atan2(this.climb, Math.max(8, this.pace)) * 0.8 * speedy - this.pitch) * (1 - Math.exp(-dt * 3));
    const move = this.pace * dt;
    body.position = offsetPosition(before, Math.sin(body.heading) * move, Math.cos(body.heading) * move);
    body.distance += move;
    if (open && lift <= 0 && this.climb < 0 && next <= ground + 0.3) {
      next = ground;
      this.airborne = false;
      this.waitForRelease = keys.has('Space');
      this.bank = this.pitch = this.climb = this.takeoffRemaining = 0;
      body.speed = Math.min(this.pace, DRAGON_SPEED);
      this.pace = 0;
      return { altitude: next, event: 'landing' };
    }
    return { altitude: next };
  }
}
