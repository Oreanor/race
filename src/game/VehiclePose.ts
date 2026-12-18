import type { Position } from './VehicleController.ts';

export type Pose = { position: Position; heading: number; throttle: number; slip?: number; speed?: number; staging?: number; fidget?: number; launching?: number; boost?: number; jetUp?: number; strafe?: number; steer?: number };

// Rendering stays one physics step behind, so it never predicts through a wall.
export class VehiclePose {
  position: Position = [0, 0];
  heading = 0;
  throttle = 0;
  slip = 0;
  speed = 0;
  staging = 0;
  /** the driver's nervous blips on the handbrake: 1 = foot lifted (see VehicleController.fidget) */
  fidget = 0;
  launching = 0;
  /** the mech's heel jets, 0…1 */
  boost = 0;
  /** where its jets point: 0 back … 1 down */
  jetUp = 0;
  /** the mech's sideways slide on its jets (m/s, + right) */
  strafe = 0;
  /** the driver's hand on the wheel: −1 left … 1 right */
  steer = 0;
  private previous: Position = [0, 0];
  private previousHeading = 0;

  capture(vehicle: Pose) {
    this.previous[0] = vehicle.position[0];
    this.previous[1] = vehicle.position[1];
    this.previousHeading = vehicle.heading;
  }

  reset(vehicle: Pose) {
    this.capture(vehicle);
    this.update(vehicle, 1);
  }

  update(vehicle: Pose, alpha: number) {
    const t = Math.max(0, Math.min(1, alpha));
    this.position[0] = this.previous[0] + (vehicle.position[0] - this.previous[0]) * t;
    this.position[1] = this.previous[1] + (vehicle.position[1] - this.previous[1]) * t;
    const turn = vehicle.heading - this.previousHeading;
    this.heading = this.previousHeading + Math.atan2(Math.sin(turn), Math.cos(turn)) * t;
    this.throttle = vehicle.throttle;
    this.slip = vehicle.slip ?? 0;
    this.speed = vehicle.speed ?? 0;
    this.staging = vehicle.staging ?? 0;
    this.fidget = vehicle.fidget ?? 0;
    this.launching = vehicle.launching ?? 0;
    this.boost = vehicle.boost ?? 0;
    this.jetUp = vehicle.jetUp ?? 0;
    this.strafe = vehicle.strafe ?? 0;
    this.steer = vehicle.steer ?? 0;
  }
}
