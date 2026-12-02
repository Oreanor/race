import { eastNorth } from '../meters.ts';
import { offsetPosition, type Position, type VehicleBody } from '../VehicleController.ts';
import { DINO_CHASSIS, DINO_SCALE } from './MechSpec.ts';
import { Gait, scaleGaitChassis } from './legIK.ts';

export type DinoFootContact = VehicleBody & { altitude: number };
const chassis = scaleGaitChassis(DINO_CHASSIS, DINO_SCALE);

/** Ground contacts for the fixed simulation clock, independent of the render pose. */
export class DinoFootContacts {
  private gait: Gait | null = null;
  private anchor: Position | null = null;
  private previous: Position | null = null;

  reset() { this.gait = null; this.anchor = this.previous = null; }

  step(dt: number, position: Position, heading: number, altitude: number, airborne: boolean,
    support: (position: Position, soleRadius: number) => number | null): DinoFootContact[] {
    const move = this.previous ? eastNorth(this.previous, position) : { east: 0, north: 0 };
    const teleport = Math.hypot(move.east, move.north) > 25;
    if (!this.anchor || teleport) this.anchor = [...position];
    let at = eastNorth(this.anchor, position);
    if (Math.hypot(at.east, at.north) > 1500) {
      this.gait?.shift(at.east, at.north);
      this.anchor = [...position];
      at = { east: 0, north: 0 };
    }
    this.previous = [...position];
    const anchor = this.anchor;
    const ground = (e: number, n: number, sole = true) => support(offsetPosition(anchor, e, n), sole ? chassis.footWidth * 0.45 : 0) ?? altitude;
    const body = { e: at.east, n: at.north, heading, ve: teleport ? 0 : move.east / dt, vn: teleport ? 0 : move.north / dt };
    if (!this.gait || teleport) this.gait = new Gait(chassis, body, ground, DINO_SCALE);
    this.gait.update(dt, body, ground, airborne ? 'air' : 'walk', altitude);
    return airborne ? [] : this.gait.feet.filter(foot => foot.swing == null).map(foot => ({
      position: offsetPosition(anchor, foot.e, foot.n), heading: foot.yaw, altitude: foot.u,
      speed: 0, length: chassis.footLength, width: chassis.footWidth,
    }));
  }
}
