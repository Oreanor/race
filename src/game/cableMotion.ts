import { eastNorth, offsetMeters } from './meters.ts';
import { vehicleWidth, type Position, type VehicleController } from './VehicleController.ts';
import { HAUL_REEL_MS } from './tuning.ts';

const clamp = (x: number, limit = 1) => Math.max(-limit, Math.min(limit, x));
const smooth = (t: number) => t * t * (3 - 2 * t);
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Freeze the contact plane and the nearest face of the car when the winch starts. */
export function wallPull(body: VehicleController, length: number, altitude: number, hook: Position,
  hookAltitude: number, normal?: readonly [number, number, number]) {
  const { east, north } = eastNorth(hook, body.position);
  const wall = normal && Math.hypot(normal[0], normal[2]) > 0.5;
  const inward = wall ? Math.atan2(-normal[0], -normal[2]) : Math.atan2(-east, -north);
  const e = Math.sin(inward), n = Math.cos(inward);
  const quarter = Math.PI / 2;
  const face = Math.round(angle(body.heading - inward) / quarter) * quarter;
  const turn = angle(inward + face - body.heading);
  const half = length / 2, side = vehicleWidth(length) / 2;
  const end = Math.abs(Math.cos(face)) > 0.5;
  const arm = end ? half : side;
  const gap = arm + 0.06;
  const away = -(east * e + north * n), across = east * n - north * e;
  const rise = hookAltitude - 2.1 - altitude;
  const distance = Math.hypot(away - gap, across, rise);
  const duration = Math.min(1, HAUL_REEL_MS / 1000 * (0.52 + distance / 25));
  const drift = clamp(body.speed * Math.sin(body.heading - body.slip - inward) * 0.09, 1.25);
  const heading = body.heading;

  return (elapsed: number, groundAt: (at: Position) => number | null) => {
    const t = Math.min(1, Math.max(0, elapsed / duration));
    const after = Math.max(0, elapsed - duration);
    // Arrive with a little speed, compress once, then settle under the hook.
    const pull = smooth(t) - 0.22 * t * t * (1 - t);
    const spring = Math.exp(-7 * after) * Math.sin(17 * after) * Math.min(1, distance / 6);
    const yaw = heading + turn * smooth(Math.min(1, t / 0.85));
    const extent = Math.abs(Math.cos(yaw - inward)) * half + Math.abs(Math.sin(yaw - inward)) * side;
    const out = Math.max(extent + 0.04, away + (gap - away) * pull + 0.17 * spring);
    const along = across * (1 - pull) + drift * 4 * t * (1 - t) ** 2;
    const position = offsetMeters(hook, n * along - e * out, -e * along - n * out);
    // Pivot around the loaded end. At a low hook the far axle stays on the road.
    const floor = groundAt(position) ?? -Infinity;
    const contact = Math.max(floor, altitude + rise * pull - 0.16 * spring);
    const lean = (end ? 0.32 : 0.22) * pull + 0.1 * Math.sin(Math.PI * t) + 0.14 * spring;
    const drop = Math.min(arm * Math.sin(lean), (contact - floor) * 0.5);
    const tilt = Math.asin(drop / arm);
    const pitch = end ? Math.cos(face) * tilt : 0;
    const roll = end ? 0 : Math.sin(face) * tilt;
    const inset = Math.abs(Math.cos(yaw - inward)) * half * (1 - Math.cos(pitch));
    return { position: inset ? offsetMeters(position, e * inset, n * inset) : position,
      heading: yaw, height: contact - drop, pitch, roll, arrived: t === 1 };
  };
}

/** Inertial motion in world metres. The cable can pull but never push. */
export class TrainTow {
  private east: number;
  private north: number;
  private yawRate = 0;
  private anchor: Position;
  private reach: number;
  slack = 0;

  constructor(body: VehicleController, anchor: Position, reach: number) {
    const direction = body.heading - body.slip;
    this.east = Math.sin(direction) * body.speed;
    this.north = Math.cos(direction) * body.speed;
    this.anchor = anchor;
    this.reach = reach;
  }

  /**
   * `side`: the train's flank beside the anchor, `depth` metres back from it along `-normal`.
   * The body is kept off it (no corner through it) and loses its speed into it, as against a wall.
   */
  advance(body: VehicleController, hook: Position, reach: number, halfLength: number, dt: number,
    side?: { east: number; north: number; depth: number }) {
    if (dt <= 0) return;
    const start = eastNorth(body.position, this.anchor);
    const delta = eastNorth(this.anchor, hook);
    const reel = (this.reach - reach) / dt;
    // Interpolate the moving end as well as the winch over the small integration steps.
    const steps = Math.ceil(dt * 120), h = dt / steps;
    const halfWidth = vehicleWidth(halfLength * 2) / 2;
    let x = 0, y = 0;
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      const dx = start.east + delta.east * t - x, dy = start.north + delta.north * t - y;
      const distance = Math.hypot(dx, dy) || 0.001;
      const e = dx / distance, n = dy / distance;
      const stretch = distance - (this.reach - reel * t * dt);
      const separation = (delta.east / dt - this.east) * e + (delta.north / dt - this.north) * n;
      // Limit catch-up speed as well as acceleration: a hard bite at line speed
      // must not slingshot the car past the wagon, slacken, then bite again.
      const catchUp = Math.min(4.5, stretch * 4);
      const pull = stretch < 0 ? 0 : Math.max(0, Math.min(55, 15 * (separation + reel + catchUp)));
      // Turn the nose first. Tyres bleed off sideways momentum after the bend.
      const steer = angle(Math.atan2(e, n) - body.heading);
      const grip = Math.min(1, pull * 0.2 + Math.max(0, stretch) * 2);
      this.yawRate += (clamp(steer * 5, 2.8) * grip - this.yawRate) * (1 - Math.exp(-h * 10));
      body.heading += this.yawRate * h;
      const rightE = Math.cos(body.heading), rightN = -Math.sin(body.heading);
      const skid = (this.east * rightE + this.north * rightN) * (1 - Math.exp(-h * 3.5));
      const drag = Math.exp(-h * (stretch < -0.1 ? 1.5 : 0.24));
      this.east = (this.east - rightE * skid + e * pull * h) * drag;
      this.north = (this.north - rightN * skid + n * pull * h) * drag;
      // Brake before the bumper can run into the coupler when the train stops.
      const closing = (this.east - delta.east / dt) * e + (this.north - delta.north / dt) * n;
      const brake = Math.max(0, closing - Math.max(0, distance - halfLength - 1.2) * 5);
      this.east -= e * brake;
      this.north -= n * brake;
      x += this.east * h;
      y += this.north * h;
      if (side) {
        const ax = start.east + delta.east * (i + 1) / steps, ay = start.north + delta.north * (i + 1) / steps;
        const across = angle(body.heading - Math.atan2(side.east, side.north));
        const extent = Math.abs(Math.cos(across)) * halfLength + Math.abs(Math.sin(across)) * halfWidth;
        const into = extent - side.depth - ((x - ax) * side.east + (y - ay) * side.north);
        if (into > 0) {
          x += side.east * into;
          y += side.north * into;
          const closing = (this.east - delta.east / dt) * side.east + (this.north - delta.north / dt) * side.north;
          if (closing < 0) {
            this.east -= side.east * closing;
            this.north -= side.north * closing;
          }
        }
      }
    }
    this.slack = Math.max(0, reach - Math.hypot(start.east + delta.east - x, start.north + delta.north - y));
    this.anchor = hook;
    this.reach = reach;
    body.position = offsetMeters(body.position, x, y);
    body.speed = Math.hypot(this.east, this.north);
    body.slip = body.speed > 0.1 ? angle(body.heading - Math.atan2(this.east, this.north)) : 0;
    body.steer = clamp(this.yawRate * 0.5);
  }
}
