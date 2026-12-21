import { archBiteAhead, WORM_ARCH_BITE, WormBody } from '../src/game/mech/Worm.ts';
import { WORM_CRATERS, WORM_SPEED } from '../src/game/mech/MechSpec.ts';
import { metersBetween } from '../src/game/meters.ts';
import { offsetPosition, type Position } from '../src/game/VehicleController.ts';
import type { SharedHole } from '../src/game/Trains.ts';
import type { WormPose } from '../src/net/protocol.ts';

type Trail = { body: WormBody; at: number; p: Position; pose: WormPose; lastCut: number };

/** Only feed accepted player/traffic poses here. Reconstruct the head's
 * crossings from its path. No network command can place a hole directly. */
export class WormHoles {
  readonly holes: SharedHole[] = [];
  private serial = 0;
  private trails = new Map<string, Trail>();

  forget(id: string) { this.trails.delete(id); }

  follow(id: string, now: number, p: Position, a: number, h: number, pose: WormPose) {
    const prev = this.trails.get(id);
    const dt = prev ? (now - prev.at) * 0.001 : Infinity;
    if (!prev || dt > 1.5 || dt < 0 || metersBetween(prev.p, p) > 5 + WORM_SPEED * dt * 1.6
      || pose.seq !== prev.pose.seq + Number(prev.pose.under !== pose.under)
      || pose.peekSeq < prev.pose.peekSeq || pose.peekSeq > prev.pose.peekSeq + 1) {
      const body = new WormBody();
      body.reset(p, h, a, pose.under);
      body.follow(0, p, h, a, pose.under, pose.seq, 0, pose.peek);
      this.trails.set(id, { body, at: now, p, pose, lastCut: prev?.lastCut ?? -Infinity });
      return false;
    }
    const before = this.serial;
    const add = (position: Position, altitude: number) => {
      if (now - prev.lastCut < 200) return;
      prev.lastCut = now;
      this.holes.push({ id: ++this.serial, position, altitude });
      if (this.holes.length > WORM_CRATERS) this.holes.shift();
    };
    prev.body.follow(dt, p, h, a, pose.under, pose.seq, 0, pose.peek);
    for (const cut of prev.body.holes) add(cut.position, cut.altitude);
    prev.body.holes.length = 0;
    if (pose.under && prev.pose.under && pose.peekSeq > prev.pose.peekSeq) add(p, a);
    if (pose.archQ != null && prev.pose.archQ != null && prev.pose.archQ < WORM_ARCH_BITE
      && pose.archQ >= WORM_ARCH_BITE && pose.archQ - prev.pose.archQ <= 4 + dt * 65) {
      const ahead = archBiteAhead(pose.archQ);
      add(offsetPosition(p, Math.sin(h) * ahead, Math.cos(h) * ahead), a);
    }
    prev.p = p;
    prev.at = now;
    prev.pose = pose;
    return before !== this.serial;
  }
}
