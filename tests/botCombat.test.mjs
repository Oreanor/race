import assert from 'node:assert/strict';
import { test } from 'node:test';
import './register-game.mjs';

const { cars } = await import('../src/config/vehicle.config.ts');
const { MECH_ID, TANK_ID, BATTLE_TANK_ID } = await import('../src/game/mech/MechSpec.ts');
const { LIZARD_ID, SPIDER_ID } = await import('../src/game/Spider.ts');
const { CityPatrol, CITY_MINE_MS } = await import('../src/game/traffic/CityPatrol.ts');
const { TrafficRoadNetwork, createTrafficBot } = await import('../src/game/TrafficBots.ts');
const { metersBetween, offsetMeters, eastNorth } = await import('../src/game/meters.ts');
const { Squad } = await import('../src/game/ai/Squad.ts');

const origin = [-8.8, 40.15];
const at = (e, n) => offsetMeters(origin, e, n);
const network = new TrafficRoadNetwork();
const world = { ground: () => 0, roof: () => null, wall: () => null, breakProps() {} };
const dt = 1 / 30;

function unit(id) {
  const bot = createTrafficBot('bot', 'bot', cars.find(c => c.id === id), network, origin, 0, new Set());
  bot.routeSeed = 7;
  return { bot, patrol: new CityPatrol(bot, 0, true) };
}

test('a squad hands off a blocked turn early and never has two holders during the handoff', () => {
  const squad = new Squad({ attackers: 1, call: 300, turnMs: 8000 });
  const report = (now, id, visible) => squad.report(now, {
    id, position: at(0, 40), standoff: 20, reach: 80, fights: true, pressed: false,
    target: { id: 'enemy', position: origin, visible },
  });
  report(0, 'a', true);
  assert.ok(squad.order(0, 'a').attack);
  report(1100, 'a', false);
  report(1100, 'b', true);
  assert.ok(!squad.order(1100, 'b').attack);
  assert.ok(!squad.order(1150, 'a').attack);
  assert.ok(squad.order(1200, 'b').attack);
});

test('ground units keep moving and use their different abilities against a visible target', () => {
  for (const [id, ability] of [[MECH_ID, 'rocket'], [TANK_ID, 'rocket'], [BATTLE_TANK_ID, 'mg'], [SPIDER_ID, 'web']]) {
    const { bot, patrol } = unit(id);
    const range = patrol.brain.temper.standoff;
    const player = { id: 'player', position: at(0, range), altitude: 2, heading: 0, speed: 12, player: true };
    const kinds = new Set();
    let path = 0, idle = 0;
    for (let frame = 0; frame < 600; frame++) {
      const before = bot.position;
      patrol.step(dt, 1000 + frame * dt * 1000, network, world, [], () => player);
      if (patrol.pose.shot) kinds.add(patrol.pose.shot.kind ?? 'primary');
      const travel = metersBetween(bot.position, before);
      path += travel;
      idle = travel < 0.01 ? idle + dt : 0;
      assert.ok(idle < 2.5, id + ' is stationary');
      assert.ok(metersBetween(bot.position, player.position) > range * 0.7);
    }
    assert.ok(path > 45 && kinds.has('primary') && kinds.has(ability), id);
  }
});

test('a low wall across a clear view is skirted even without a road graph', () => {
  const { bot, patrol } = unit(MECH_ID);
  const player = { id: 'player', position: at(0, 125), altitude: 2, player: true };
  const inside = p => {
    const { east, north } = eastNorth(origin, p);
    return Math.abs(east) < 9 && north > 9 && north < 16;
  };
  const town = { ...world, roof: p => inside(p) ? 1.3 : null, wall: (a, b, height) => {
    if (height > 1.3) return null;
    for (let i = 1; i <= 40; i++) {
      const p = [a[0] + (b[0] - a[0]) * i / 40, a[1] + (b[1] - a[1]) * i / 40];
      if (inside(p)) return { point: p, altitude: 1.3, normal: [0, 0, -1] };
    }
    return null;
  } };
  for (let frame = 0; frame < 450; frame++) {
    patrol.step(dt, 1000 + frame * dt * 1000, network, town, [], () => player);
    assert.ok(!inside(bot.position));
  }
  assert.ok(eastNorth(origin, bot.position).north > 24);
});

test('the lizard drops a mine on a close pass, with one delayed hit that can be evaded', () => {
  for (const evade of [false, true]) {
    const { patrol } = unit(LIZARD_ID);
    const player = { id: 'player', position: at(0, 60), altitude: 2, player: true, heading: Math.PI, speed: 0 };
    let planted, hits = 0;
    for (let frame = 0; frame < 500; frame++) {
      const now = 1000 + frame * dt * 1000;
      const action = patrol.step(dt, now, network, world, [], () => player);
      if (!planted && patrol.pose.shot?.kind === 'mine') {
        planted = now;
        if (evade) player.position = at(30, 60);
      }
      if (planted && action.hit) {
        assert.ok(now - planted >= CITY_MINE_MS);
        hits++;
      }
      if (planted && now - planted > CITY_MINE_MS + 250) break;
    }
    assert.ok(planted);
    assert.equal(hits, evade ? 0 : 1);
  }
});
