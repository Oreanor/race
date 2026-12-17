import { eastNorth, METERS_PER_DEGREE, offsetMeters } from '../meters.ts';
import type { Position } from '../VehicleController.ts';
import type { TrafficBot } from '../TrafficBots.ts';
import type { RoadSide } from '../trafficRules.ts';

/** Snapshot at the start of the physics step, so two drivers see the same encounter. */
export type RoadUser = {
  id: string; position: Position; heading?: number; speed?: number; length?: number;
  priority?: boolean;
  altitude?: number;
};
export type Passing = { id: string; heading: number; line: Position; until: number };
export type ClearLane = (from: Position, to: Position, heading: number) => boolean;

export function roadUser(bot: TrafficBot): RoadUser {
  return { id: bot.id, position: bot.position, heading: bot.heading, speed: bot.controller.speed,
    length: bot.car.length, altitude: bot.roadAltitude, priority: bot.mood === 'hunt' || bot.goalLocked };
}

/** Allow for the rise between two cars following the same sloping road. */
function separateLevels(bot: TrafficBot, other: RoadUser, east: number, north: number) {
  if (bot.roadAltitude == null || other.altitude == null) return false;
  const gap = Math.abs(bot.roadAltitude - other.altitude);
  return gap > 3.2 && gap > 3.2 + 0.08 * Math.hypot(east, north);
}

const along = (at: Position, h: number, front: number, side: number) =>
  offsetMeters(at, Math.sin(h) * front + Math.cos(h) * side, Math.cos(h) * front - Math.sin(h) * side);

/** Recheck the space behind us during a recovery, since a queue may have caught up. */
export function canReverse(bot: TrafficBot, users: readonly RoadUser[]) {
  const sin = Math.sin(bot.heading), cos = Math.cos(bot.heading);
  return !users.some(other => {
    if (other.id === bot.id) return false;
    const { east, north } = eastNorth(bot.position, other.position);
    if (separateLevels(bot, other, east, north)) return false;
    const behind = -east * sin - north * cos;
    return behind > 0 && behind < (bot.car.length + (other.length ?? 4.6)) / 2 + 1.5 &&
      Math.abs(east * cos - north * sin) < 2.8;
  });
}

function limitSpeed(keys: Set<string>, speed: number, limit: number, dt: number, braking: number) {
  keys.delete('Space');
  if (speed >= limit - 0.3) keys.delete('KeyW');
  if (speed > Math.max(limit + 0.35, dt * braking)) keys.add('KeyS');
}

/** Check both halves of a lane change, including traffic coming towards the free side. */
function passLine(bot: TrafficBot, users: readonly RoadUser[], obstacle: RoadUser, ahead: number, side: number,
  oncoming: boolean, clear: ClearLane | undefined, hand: RoadSide): Position | null {
  const h = bot.heading;
  const sin = Math.sin(h), cos = Math.cos(h);
  const length = Math.min(24, ahead + 6);
  const prefer = side <= 0 ? 1 : -1;
  // from an oncoming one we pull over to our own kerb
  for (const sign of oncoming ? [hand] : [prefer, -prefer]) {
    const shift = oncoming ? hand * Math.max(1.7, hand * side + (obstacle.priority ? 3.6 : 2.2)) : side + sign * 3.8;
    if (Math.abs(shift) > 5) continue;
    const start = along(bot.position, h, Math.min(9, ahead * 0.65), shift);
    const end = along(bot.position, h, length, shift);
    if (clear && (!clear(bot.position, start, h) || !clear(start, end, h))) continue;
    const busy = users.some(other => {
      if (other.id === obstacle.id || other.id === bot.id) return false;
      const { east, north } = eastNorth(bot.position, other.position);
      if (separateLevels(bot, other, east, north)) return false;
      if (Math.abs(east * cos - north * sin - shift) > 2.8) return false;
      const forward = east * sin + north * cos;
      const later = forward + (other.speed ?? 0) * Math.cos((other.heading ?? h) - h) * 1.6;
      return Math.max(forward, later) > -5 && Math.min(forward, later) < length + 4;
    });
    if (!busy) return end;
  }
  return null;
}

/** Steer onto a fixed parallel line until the obstacle is behind the rear bumper. */
function followPass(bot: TrafficBot, pass: Passing, keys: Set<string>) {
  const { east, north } = eastNorth(bot.position, pass.line);
  const side = east * Math.cos(pass.heading) - north * Math.sin(pass.heading);
  const delta = pass.heading + Math.atan2(side, 5) - bot.heading;
  const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
  keys.delete('KeyA');
  keys.delete('KeyD');
  if (Math.abs(turn) > 0.035) keys.add(turn > 0 ? 'KeyD' : 'KeyA');
}

/** Predict a crossing in the driver's frame, pace a moving queue, and only pass into a free lane. */
export function giveWay(bot: TrafficBot, users: readonly RoadUser[], keys: Set<string>, dt: number, now: number,
  braking: number, clear?: ClearLane, hand: RoadSide = 1) {
  const h = bot.heading;
  const sin = Math.sin(h), cos = Math.cos(h);
  const scale = METERS_PER_DEGREE * Math.cos(bot.position[1] * Math.PI / 180);
  const speed = Math.max(0, bot.controller.speed);
  const half = bot.car.length / 2;
  const stopping = speed * speed / (2 * braking) + speed * 0.25;
  let limit = Infinity, rearClear = true;
  let obstacle: RoadUser | undefined;
  let nearest = Infinity, offset = 0, oncoming = false;
  let pass = bot.passing;
  if (pass && now >= pass.until) pass = undefined;
  for (const other of users) {
    if (other.id === bot.id) continue;
    const east = (other.position[0] - bot.position[0]) * scale;
    const north = (other.position[1] - bot.position[1]) * METERS_PER_DEGREE;
    if (Math.abs(east) > 70 || Math.abs(north) > 70) continue;
    if (separateLevels(bot, other, east, north)) continue;
    const ahead = east * sin + north * cos;
    const side = east * cos - north * sin;
    const gap = half + (other.length ?? 4.6) / 2 + 1.6;
    if (ahead <= 0 && ahead > -gap - 4 && Math.abs(side) < 3) rearClear = false;
    if (bot.mood === 'hunt' && other.id === bot.huntId) {
      // Do not chase through the player when a shortcut closes or the road ends at their car.
      if (ahead > 0 && ahead < gap + stopping + 3 && Math.abs(side) < 3) {
        limit = Math.min(limit, Math.max(0, ahead - gap));
      }
      continue;
    }
    if (pass && pass.id === other.id) {
      if (east * Math.sin(pass.heading) + north * Math.cos(pass.heading) < -gap) pass = undefined;
      else continue;
    }
    if (ahead < 0.1 || ahead > gap + Math.max(26, stopping + 6)) continue;
    const angle = (other.heading ?? h) - h;
    const across = Math.sin(angle) * (other.speed ?? 0);
    const forward = Math.cos(angle) * (other.speed ?? 0);
    if (Math.abs(across) > 1.5) {
      const time = -side / across;
      const crossing = ahead + time * forward;
      const arrival = crossing / Math.max(speed, 4);
      // Whoever gets there first goes first. IDs settle a tie independently of update order.
      const priority = bot.mood === 'hunt' || !!bot.goalLocked;
      const yields = !!other.priority !== priority ? other.priority
        : arrival > time + 0.25 || (arrival >= time - 0.25 && bot.id > other.id);
      if (time > 0 && time < 2.2 && crossing > 0 && arrival < time + 1.1 && arrival > time - 0.9 && yields) {
        limit = Math.min(limit, Math.max(0, (crossing - gap) / (time + 0.65)));
      }
      if (Math.abs(side) > 2.7 || time < -0.12 && ahead > gap) continue;
    }
    if (Math.abs(side) > 2.65) continue;
    if (forward > 1 || Math.abs(across) > 1.5) {
      // Match the car ahead, leaving room to brake if it stops.
      limit = Math.min(limit, Math.max(0, forward + (ahead - gap - speed * 0.8) * 0.85));
    } else if (ahead < nearest && ahead < gap + Math.max(10, stopping + 5, (speed - forward) * 1.35)) {
      obstacle = other;
      nearest = ahead;
      offset = side;
      oncoming = forward < -1;
    }
  }
  if (obstacle) {
    const room = nearest - half - (obstacle.length ?? 4.6) / 2;
    if (!pass && room > 7 && speed > 1 && now >= (bot.passCheckAt ?? 0)) {
      bot.passCheckAt = now + 350;
      const line = passLine(bot, users, obstacle, nearest, offset, oncoming, clear, hand);
      if (line) pass = { id: obstacle.id, heading: h, line, until: now + 5500 };
    }
    if (pass?.id !== obstacle.id) limit = Math.min(limit, Math.max(0, (room - 2) * 0.9));
  }
  bot.passing = pass;
  if (pass) {
    followPass(bot, pass, keys);
    limit = Math.min(limit, 7);
  }
  if (limit < Infinity) limitSpeed(keys, bot.controller.speed, limit, dt, braking);
  if (!rearClear && keys.has('KeyS') && bot.controller.speed <= dt * braking) {
    keys.delete('KeyS');
    if (bot.controller.speed < -0.5) keys.add('KeyW');
  }
  bot.blockedFor = obstacle && !pass && speed < 0.7 ? (bot.blockedFor ?? 0) + dt : 0;
  // A stopped queue is not an excuse to reverse into the next driver.
  return rearClear && (bot.blockedFor ?? 0) > 1.6 ? (offset > 0 ? 1 : -1) : 0;
}
