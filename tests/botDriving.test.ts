import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cars, vehicleConfig } from '../src/config/vehicle.config.ts';
import { advanceTrafficBot, backOff, bumpedPlayer, createTrafficBot, TrafficRoadNetwork } from '../src/game/TrafficBots.ts';
import { roadUser, type RoadUser } from '../src/game/ai/TrafficYield.ts';
import { eastNorth, metersBetween, offsetMeters } from '../src/game/meters.ts';
import type { Position } from '../src/game/VehicleController.ts';

const origin: Position = [-8.8, 40.15];
const at = (e: number, n: number) => offsetMeters(origin, e, n);
const network = new TrafficRoadNetwork();
const dt = 1 / 60;

function driver(id: string, east: number, north: number, heading: number, speed: number, car = '25') {
  const bot = createTrafficBot(id, id, cars.find(c => c.id === car)!, network, at(east, north), heading, new Set());
  bot.controller.speed = speed;
  bot.route = [bot.position, at(east + 160 * Math.sin(heading), north + 160 * Math.cos(heading))];
  return bot;
}

test('opposing drivers both keep right and pass without touching or reversing', () => {
  const a = driver('a', 0, -20, 0, 13);
  const b = driver('b', 0, 20, Math.PI, 13);
  let closest = Infinity;
  for (let frame = 0; frame < 300; frame++) {
    const users = [roadUser(a), roadUser(b)];
    for (const bot of [a, b]) {
      advanceTrafficBot(bot, dt, network, vehicleConfig, [], users, null, null, frame * dt * 1000);
      assert.ok(bot.controller.speed > 0);
    }
    closest = Math.min(closest, metersBetween(a.position, b.position));
  }
  assert.ok(closest > 3.2);
  assert.ok(a.position[1] > origin[1] && b.position[1] < origin[1]);
  assert.equal(a.passing, undefined);
  assert.equal(b.passing, undefined);
});

test('at a crossing a tie has one winner, but the player always gets priority', () => {
  for (const priority of [false, true]) {
    const a = driver('a', 0, -20, 0, 13);
    const b = driver('b', -20, 0, Math.PI / 2, 13);
    for (let frame = 0; frame < 240; frame++) {
      const users = [roadUser(a), { ...roadUser(b), priority }];
      advanceTrafficBot(a, dt, network, vehicleConfig, [], users, null, null, frame * dt * 1000);
      if (priority) b.position = offsetMeters(b.position, 13 * dt, 0);
      else advanceTrafficBot(b, dt, network, vehicleConfig, [], users, null, null, frame * dt * 1000);
      if (frame === 30) assert.equal(a.controller.speed < b.controller.speed, priority);
      assert.ok(metersBetween(a.position, b.position) > 5);
    }
    assert.ok(a.position[1] > origin[1] && b.position[0] > origin[0]);
  }
});

test('a moving queue keeps rolling and does not trigger a U-turn', () => {
  const bot = driver('follower', 0, -20, 0, 13);
  const leader: RoadUser = { id: 'player', position: origin, speed: 4, heading: 0, priority: true };
  for (let frame = 0; frame < 480; frame++) {
    advanceTrafficBot(bot, dt, network, vehicleConfig, [], [leader], null, null, frame * dt * 1000);
    leader.position = offsetMeters(leader.position, 0, 4 * dt);
    assert.ok(metersBetween(bot.position, leader.position) > 7);
    assert.ok(bot.controller.speed > 2 && !bot.backingUntil && !bot.passing);
  }
  assert.ok(Math.abs(bot.controller.speed - 4) < 0.4);
});

test('a driver passes a stopped player on the open side, but waits when boxed in', () => {
  for (const boxed of [false, true]) {
    const bot = driver('driver', 0, -20, 0, 12);
    const obstacle = { id: 'player', position: origin, priority: true };
    for (let frame = 0; frame < 330; frame++) {
      const users = [obstacle];
      if (boxed) users.push({ id: 'behind', position: offsetMeters(bot.position, 0, -7), priority: false });
      advanceTrafficBot(bot, dt, network, vehicleConfig, [], users, null, null, frame * dt * 1000,
        (_from, to) => !boxed && to[0] < origin[0]);
      assert.ok(metersBetween(bot.position, origin) > 3);
      assert.ok(!bot.backingUntil);
    }
    const { east, north } = eastNorth(origin, bot.position);
    if (boxed) assert.ok(north < -5 && Math.abs(east) < 1 && bot.controller.speed < 0.5);
    else assert.ok(north > 6 && east < -2);
  }
});

test('a hunter breaks off a blocked shortcut, reverses and preserves its target', () => {
  const bot = driver('hunter', 0, 0, 0, 0);
  bot.mood = 'hunt';
  const player = { id: 'player', position: at(0, 60), alive: true };
  backOff(bot, 1, 1000);
  const until = bot.backingUntil;
  for (let frame = 0; frame < 60; frame++) {
    const now = 1000 + frame * dt * 1000;
    advanceTrafficBot(bot, dt, network, vehicleConfig, [player], [], player.position, null, now);
    backOff(bot, -1, now);
  }
  assert.ok(eastNorth(origin, bot.position).north < -2);
  assert.ok(!bot.cutting && bot.heading < -0.2 && bot.backingUntil === until);
  assert.equal(bot.huntId, 'player');
});

test('a hunter gets past a facade even when its road leads straight back into it', () => {
  const roads = new TrafficRoadNetwork();
  roads.addFeatures([{ properties: { class: 'minor' }, geometry: {
    type: 'LineString', coordinates: [at(0, -100), at(0, 200)],
  } }]);
  const player = { id: 'player', position: at(0, 95), alive: true };
  for (const width of [10, 20, 40]) {
    const bot = driver('hunter', 0, 0, 0, 8);
    bot.mood = 'hunt';
    bot.goal = player.position;
    let contacts = 0;
    for (let frame = 0; frame < 60 * 16; frame++) {
      const now = 1000 + frame * dt * 1000;
      const previous = bot.position;
      const { east, north } = eastNorth(origin, previous);
      const hidden = north <= 20 && Math.abs(east) < width / 2 + 2;
      advanceTrafficBot(bot, dt, roads, vehicleConfig, [player], [], hidden ? null : player.position, null, now);
      const next = eastNorth(origin, bot.position);
      if (next.north >= 20 && next.north <= 24 && Math.abs(next.east) < width / 2) {
        contacts++;
        bot.position = bot.controller.position = previous;
        bot.controller.speed = 0;
        backOff(bot, undefined, now);
      }
    }
    assert.equal(contacts, 1);
    assert.ok(eastNorth(origin, bot.position).north > 40);
  }
});

test('hunters change position in range and do not keep ramming after a collision', () => {
  for (const car of ['01', '03']) {
    const bot = driver('hunter', 0, 0, 0, 0, car);
    bot.mood = 'hunt';
    const player = { id: 'player', position: at(0, car === '01' ? 42 : 24), alive: true };
    if (car === '03') bumpedPlayer(bot, 5, 1000);
    let path = 0, idle = 0;
    for (let frame = 0; frame < 35 * 60; frame++) {
      const now = 1000 + frame * dt * 1000;
      const before = bot.position;
      advanceTrafficBot(bot, dt, network, vehicleConfig, [player], [], player.position, null, now);
      path += metersBetween(before, bot.position);
      idle = Math.abs(bot.controller.speed) < 0.5 ? idle + dt : 0;
      assert.ok(idle < 2.5);
      assert.ok((bot.ram?.until ?? 0) <= now && metersBetween(bot.position, player.position) > 19);
    }
    assert.ok(path > 35);
  }
});
