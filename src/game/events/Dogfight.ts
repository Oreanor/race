import { eastNorth, offsetMeters } from '../meters.ts';
import type { Position } from '../VehicleController.ts';

export type FighterPose = { altitude: number; pitch: number; roll: number };

export type RivalFlight = {
  id: string;
  position: Position;
  heading: number;
  pose: FighterPose;
  nextShot: number;
  nextRocket: number;
  passUntil: number;
};

export class Dogfight {
  readonly rivals: RivalFlight[];
  time = 0;

  constructor(origin: Position, heading: number, altitude: number, groundAt: (p: Position) => number | null = () => null) {
    this.rivals = Array.from({ length: 3 }, (_, i) => {
      const angle = heading + i * Math.PI * 2 / 3;
      const range = 890 + i * 105;
      const position = offsetMeters(origin, Math.sin(angle) * range, Math.cos(angle) * range);
      const floor = groundAt(position);
      return { id: `fighter-rival-${i}`, position, heading: angle + Math.PI / 2, nextShot: 8 + i * 0.85,
        nextRocket: 14 + i * 2, passUntil: 0, pose: { altitude: Math.max(altitude - 20 + i * 22, (floor ?? altitude - 110) + 65), pitch: 0, roll: 0 } };
    });
  }

  move(rival: RivalFlight, dt: number, player: Position, playerAltitude: number, ground: number, airborne: boolean) {
    const d = eastNorth(rival.position, player);
    const distance = Math.hypot(d.east, d.north);
    const bearing = Math.atan2(d.east, d.north);
    if (distance < 55 && rival.passUntil <= this.time) rival.passUntil = this.time + 2.4;
    const passing = rival.passUntil > this.time;
    const targetHeading = this.time < 2.3 ? rival.heading :
      bearing + (!airborne ? 0.82 : passing ? 1.7 : 0.06 * Math.sin(this.time * 1.3));
    const delta = Math.atan2(Math.sin(targetHeading - rival.heading), Math.cos(targetHeading - rival.heading));
    const yaw = Math.max(-0.97, Math.min(0.97, delta * 2));
    rival.heading += yaw * dt;
    const speed = airborne ? Math.min(119, 68 + distance * 0.12) : 57;
    rival.position = offsetMeters(rival.position, Math.sin(rival.heading) * speed * dt, Math.cos(rival.heading) * speed * dt);
    const targetAltitude = Math.max(ground + 48, playerAltitude + (airborne ? 5 : 70)) + Math.sin(this.time + rival.nextRocket) * 5;
    const climb = Math.max(-22, Math.min(24, (targetAltitude - rival.pose.altitude) * 0.62));
    rival.pose.altitude += climb * dt;
    rival.pose.pitch += (Math.atan2(climb, speed) - rival.pose.pitch) * (1 - Math.exp(-dt * 3.2));
    rival.pose.roll += (yaw * 0.66 - rival.pose.roll) * (1 - Math.exp(-dt * 4));
    return airborne && !passing && distance < 380 && Math.cos(bearing - rival.heading) > 0.87;
  }
}
