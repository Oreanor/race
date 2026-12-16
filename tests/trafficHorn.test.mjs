import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { cars, vehicleConfig } = await import('../src/config/vehicle.config.ts');
const { activeHorn } = await import('../src/audio/trafficHorn.ts');
const { Combat } = await import('../src/game/Combat.ts');
const { SharedTraffic } = await import('../src/game/net/SharedTraffic.ts');
const { advanceTrafficBot, createTrafficBot, honk, TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { offsetMeters } = await import('../src/game/meters.ts');

const network = new TrafficRoadNetwork();
const golf = cars.find(car => car.id === '25');
const at = north => offsetMeters([0, 0], 0, north);
function driver(id, north = 0) {
  const bot = createTrafficBot(id, id, golf, network, at(north), 0, new Set());
  bot.route = [bot.position, at(160)];
  return bot;
}

test('about half the drivers react, with two distinct rhythms and no reroll on repeated contact', () => {
  const tally = { double: 0, insistent: 0, quiet: 0 };
  for (let i = 0; i < 1000; i++) {
    const bot = driver('me:t' + i);
    honk(bot, 1000);
    const first = bot.horn?.at;
    for (let now = 1300; now < 11000; now += 300) honk(bot, now);
    assert.equal(bot.horn?.at, first);
    tally[bot.horn?.kind ?? 'quiet']++;
  }
  assert.ok(tally.quiet > 450 && tally.quiet < 550);
  assert.ok(tally.double > 180 && tally.insistent > 180);
  for (const id of ['ambulance-wreck-1', 'tow-impound', 'police-response-2']) {
    assert.equal(driver(id).horn, undefined);
  }
});

test('a brief stop is quiet and a long stationary queue triggers just one call', () => {
  const bot = driver('me:t0');
  const queue = [{ id: 'player', position: at(6), length: 4 }, { id: 'rear', position: at(-6) }];
  const step = (frame, users) => advanceTrafficBot(bot, 1 / 60, network, vehicleConfig, [], users, null, null, frame * 1000 / 60);
  for (let i = 0; i < 25; i++) step(i, queue);
  assert.equal(bot.horn.at, -Infinity);
  step(25, []);
  for (let i = 26; i < 60 * 15; i++) step(i, queue);
  assert.ok(bot.horn.at > 1100 && bot.horn.at < 1600);
  assert.equal(activeHorn(bot.horn, 15000), undefined);
});

function trafficContacts(player, trafficBots) {
  return new Combat({
    car: golf, vehicle: player.controller, altitude: 0, hauler: {}, trafficBots, crime: {},
    sharedTraffic: { drivenBodies: () => [], parkedBodies: () => [] },
    map: { groundAt: () => 0 }, collisions: { blocked: () => true },
  });
}

test('both drivers can react to a crash, even when the player is elsewhere', () => {
  const a = driver('me:t0'), b = driver('me:t1', 3);
  const combat = trafficContacts(driver('player', 90), [a, b]);
  combat.resolveVehicleContacts(1000);
  assert.equal(a.horn.at, -Infinity);
  a.controller.speed = 9;
  combat.resolveVehicleContacts(1500);
  for (const bot of [a, b]) {
    assert.equal(activeHorn(bot.horn, 1500), undefined);
    assert.ok(activeHorn(bot.horn, 1900));
  }
});

test('a driver hitting the player reacts to the impact before recoiling', () => {
  const bot = driver('me:t1');
  bot.controller.speed = 6;
  trafficContacts(driver('player', 3), [bot]).resolveVehicleContacts(1500);
  assert.ok(bot.controller.speed < 0);
  assert.ok(activeHorn(bot.horn, 1900));
});

test('repeated traffic updates preserve the start of a honk and a wreck goes quiet', t => {
  let now = 1000, packet;
  t.mock.method(performance, 'now', () => now);
  const host = { vehicle: { position: at(0) }, myId: () => 'p1', others: () => [{ position: at(5) }],
    layer: () => null, extras: () => [], send: cars => { packet = cars; } };
  const owner = new SharedTraffic(host), observer = new SharedTraffic(host);
  const bot = driver('me:t0');
  owner.driven = [{ bot, deadAt: 0 }];
  honk(bot, now);
  now = bot.horn.at;
  for (let i = 0; i < 5; i++, now += 100) {
    owner.broadcast(now);
    observer.receive('p1', packet);
    assert.ok(Math.abs(observer.remoteHorns(now)[0].elapsed - i / 10) < 0.001);
  }
  assert.equal(packet[0].horn, undefined);
  observer.receive('p1', [{ ...packet[0], hp: 0 }]);
  assert.deepEqual(observer.remoteHorns(now), []);
});
