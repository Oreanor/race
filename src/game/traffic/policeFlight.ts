import type { ThreeMap } from '@/world3d/map/ThreeMap';
import type { TrafficBot } from '../TrafficBots.ts';
import { eastNorth, offsetMeters } from '../meters.ts';
import type { Position } from '../VehicleController.ts';

const clamp = (x: number, limit: number) => Math.max(-limit, Math.min(limit, x));
const flat = () => 0;
const clearance = new WeakMap<TrafficBot, { check: number; floor: number }>();

// Clear the rotor disc and the next stretch of flight. Sample the roofs at
// intervals, not once per building per physics tick.
export function flightFloor(map: ThreeMap, at: Position, radius: number) {
  return Math.max(map.groundAt(at, 'top') ?? 0, map.world.roofSupportAt(at, radius, map.exaggeration, flat));
}

/** The patrol closes from the distance, then orbits nose-in. Never drive it on a road. */
export function flyPolice(bot: TrafficBot, map: ThreeMap, player: Position, altitude: number, now: number) {
  const dt = 1 / 60;
  const { east, north } = eastNorth(bot.position, player);
  const distance = Math.hypot(east, north);
  const bearing = Math.atan2(east, north);
  const delta = bearing - bot.heading;
  bot.heading += clamp(Math.atan2(Math.sin(delta), Math.cos(delta)), dt * 1.65);
  bot.controller.heading = bot.heading;
  const forward = clamp((distance - 55) * 0.65, 43);
  const sideways = Math.max(0, Math.min(12, (115 - distance) * 0.3));
  const sin = Math.sin(bearing), cos = Math.cos(bearing);
  const vx = sin * forward + cos * sideways, vz = cos * forward - sin * sideways;
  let terrain = clearance.get(bot);
  if (!terrain || now >= terrain.check) {
    const ahead = offsetMeters(bot.position, vx * 0.55, vz * 0.55);
    terrain = { check: now + 180, floor: Math.max(flightFloor(map, bot.position, 16), flightFloor(map, ahead, 16)) };
    clearance.set(bot, terrain);
  }
  const height = bot.roadAltitude ?? terrain.floor + 40;
  const cruise = Math.max(altitude + 38, terrain.floor + 17);
  bot.roadAltitude = height + clamp((cruise - height) * 1.35, 18) * dt;
  const speed = bot.roadAltitude < terrain.floor + 6 ? 0 : Math.hypot(vx, vz);
  bot.controller.speed += clamp(speed - bot.controller.speed, 16 * dt);
  if (speed > 0) {
    const step = dt * bot.controller.speed / speed;
    bot.position = offsetMeters(bot.position, vx * step, vz * step);
    bot.controller.position = bot.position;
  }
}
