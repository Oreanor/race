import { MathUtils, Quaternion, Vector3 } from 'three';
import { eastNorth } from '../../game/meters.ts';
import type { Position } from '../../game/VehicleController.ts';
import type { DragonHead, DragonModel } from './dragonModel.ts';
import type { SpiderRig } from './spiderModel.ts';

/** The point between the teeth where the game tests contact, in model units. */
export const BITE_INSET = -0.9;
const forward = new Vector3(0, 0, 1), up = new Vector3(0, 1, 0);

/** Prefer a head that can reach the point, then the jaws closest to it. */
export function biteAt(model: DragonModel, rig: SpiderRig, position: Position, heading: number, altitude: number,
  point: Position, height: number) {
  const goal = eastNorth(position, point);
  const distance = (at: { e: number; n: number; u: number }) => Math.hypot(at.e - goal.east, at.n - goal.north, at.u + altitude - height);
  let best = 1, miss = Infinity, travel = Infinity;
  model.heads.forEach((head, index) => {
    const gap = Math.max(0, distance(rig.partEnu(head.base, heading)) - model.biteReach(index));
    const movement = distance(rig.partEnu(head.mouth, heading, BITE_INSET));
    if (gap < miss || gap === miss && movement < travel) {
      best = index;
      miss = gap;
      travel = movement;
    }
  });
  model.bite(best, { position: point, altitude: height });
}

/** One chain per head. The six rigid links and the distance from the skull
 * pivot to the teeth define its reach. All coordinates here are relative
 * to the socket on the chest, before any turn for the current strike. */
export class DragonBitePose {
  private readonly joints;
  private readonly rest;
  private readonly links;
  readonly reach: number;
  private posed = false;
  private readonly tangent = new Vector3();
  private readonly normal = new Vector3();
  private readonly hinge = new Vector3();
  private readonly first = new Quaternion();
  private readonly turn = new Quaternion();
  private readonly inverse = new Quaternion();
  private readonly frame = new Quaternion();
  private readonly local = new Quaternion();
  private readonly twist = new Quaternion();
  private readonly arch = new Vector3();
  private lastTime = Infinity;
  private lastRoll = 0;

  constructor(head: DragonHead) {
    this.joints = [head.base, ...head.segments, head.head];
    this.rest = this.joints.map(() => new Quaternion());
    this.links = [...head.segments.slice(1), head.head, head.mouth].map(part => {
      const offset = part.position.clone();
      if (part === head.mouth) offset.z += BITE_INSET;
      return { length: offset.length(), halfAngle: 0, align: new Quaternion().setFromUnitVectors(offset.normalize(), forward) };
    });
    this.reach = this.links.reduce((sum, link) => sum + link.length, 0);
  }

  /** Restore the ordinary pose before the next gait step, even after an interrupted attack. */
  release() {
    if (!this.posed) return;
    this.joints.forEach((joint, i) => joint.quaternion.copy(this.rest[i]));
    this.posed = false;
  }

  /** Each rigid link is a chord of the same circle. With k = 1 / diameter,
   * its half-angle is asin(length * k). Solve the chord spanning the entire
   * chain, including the longer links at the skull, all the way to a loop. */
  private arc(distance: number) {
    let low = 0, high = Math.PI / this.reach;
    let total = 0;
    for (let pass = 0; pass < 18; pass++) {
      const k = (low + high) / 2;
      total = 0;
      for (const link of this.links) {
        link.halfAngle = Math.asin(link.length * k);
        total += link.halfAngle;
      }
      if (Math.sin(total) > distance * k) low = k;
      else high = k;
    }
    return total;
  }

  /** The motion travels from chest to skull. At the snap every joint is
   * exactly on the solved arc. Roll is shared equally by the neck plates. */
  pose(goal: Vector3, side: number, time: number, windup: number, recovery: number) {
    this.release();
    const distance = goal.length();
    this.posed = true;
    const d = distance > 1e-6 ? this.tangent.copy(goal).divideScalar(distance) : this.tangent.copy(forward);
    // Keep the arc outside the chest for targets below or behind the shoulder.
    // Keep the side of the bend even if the body sways across the vertical.
    if (time <= this.lastTime) {
      this.lastRoll = 0;
      this.arch.copy(up);
      if (d.y > 0.85) this.arch.copy(forward);
      else if (d.z < -0.25 || d.y < -0.85) this.arch.set(side || Math.sign(d.x) || 1, 0.45, 0.5).normalize();
    }
    this.lastTime = time;
    const lift = this.normal.copy(this.arch);
    if (Math.abs(lift.dot(d)) > 0.9999) lift.copy(Math.abs(d.y) < 0.9 ? up : forward);
    lift.addScaledVector(d, -lift.dot(d)).normalize();
    const total = this.arc(Math.min(distance, this.reach));
    const start = total - this.links[0].halfAngle;
    const axis = this.hinge.crossVectors(lift, d).normalize();
    const first = this.first.setFromUnitVectors(forward, d.applyAxisAngle(axis, -start));
    const count = this.links.length - 1;
    const frame = this.frame.setFromAxisAngle(axis, start + total - this.links[count].halfAngle).multiply(first);
    // Transport the jaw hinge along the bend, then level it. A bite back
    // over the crown needs a half turn, a forward bite hardly any roll.
    const last = lift.copy(forward).applyQuaternion(frame);
    const right = this.tangent.crossVectors(up, last);
    if (last.y < -0.6 && goal.z > 0) right.crossVectors(up, goal);
    right.applyQuaternion(frame.invert());
    const delta = Math.atan2(right.y, right.x) - this.lastRoll;
    this.lastRoll += Math.atan2(Math.sin(delta), Math.cos(delta));
    const weight = (i: number) => {
      const lag = i / this.links.length;
      return MathUtils.smootherstep(time / windup - 0.22 * lag, -1, -0.22)
        * (1 - MathUtils.smootherstep(time / recovery - 0.22 * lag, 0.14, 0.78));
    };
    this.joints.forEach((joint, i) => this.rest[i].copy(joint.quaternion));
    // Share the first swing between the socket and the first vertebra.
    const half = this.inverse.identity().slerp(first, 0.5);
    this.joints[0].quaternion.multiply(this.local.identity().slerp(half, weight(0)));
    half.invert();
    frame.copy(first);
    for (let i = 0; i < this.links.length; i++) {
      if (i) frame.premultiply(this.turn.setFromAxisAngle(axis, this.links[i - 1].halfAngle + this.links[i].halfAngle));
      const absolute = this.local.copy(frame)
        .multiply(this.twist.setFromAxisAngle(forward, this.lastRoll * Math.min(i + 1, count) / count))
        .multiply(this.links[i].align);
      this.joints[i + 1].quaternion.slerp(this.inverse.multiply(absolute), weight(i + 1));
      this.inverse.copy(absolute).invert();
    }
  }
}
