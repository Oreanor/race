import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { advanceTrafficBot, createTrafficBot, TrafficRoadNetwork } from '../src/game/TrafficBots.ts';
import { metersBetween, offsetPosition } from '../src/game/VehicleController.ts';
import { cars, vehicleConfig } from '../src/config/vehicle.config.ts';
import type { MapFeature } from '../src/game/WaterCollisionController.ts';

// Behaviour, not mechanics: on the real streets of a city tile, a bot left to
// itself for a minute keeps driving and keeps to the roads.

// Bots pace their route planning by the clock (a few times a second); a minute of
// driving here takes milliseconds, so the clock runs with the simulation instead.
let simulated = 0;
const realNow = performance.now.bind(performance);
performance.now = () => simulated;
process.on('exit', () => { performance.now = realNow; });
const step = (dt: number) => { simulated += dt * 1000; };

test('armed pursuers stop in firing range and back away when the player closes in', () => {
  const network = new TrafficRoadNetwork();
  const start: [number, number] = [0, 0];
  const bot = createTrafficBot('arena-0', 'Rival', cars.find(car => car.id === '01')!, network, start, 0, new Set(), 'hunt');
  const player = { id: 'player', position: offsetPosition(start, 0, 95), alive: true };
  const drive = (seconds: number) => {
    for (let frame = 0; frame < 60 * seconds; frame++) {
      step(1 / 60);
      advanceTrafficBot(bot, 1 / 60, network, vehicleConfig, [player], [], player.position);
    }
  };
  drive(12);
  const range = metersBetween(bot.position, player.position);
  assert.ok(range >= 39 && range <= 45, `stopped ${range} m from the player`);
  assert.ok(Math.abs(bot.controller.speed) < 0.6);
  player.position = offsetPosition(bot.position, 0, 10);
  drive(5);
  assert.ok(metersBetween(bot.position, player.position) >= 26, 'the bot creates space again');
});

test('a ram is a short burst with a cooldown even if the driver misses', () => {
  const network = new TrafficRoadNetwork();
  const start: [number, number] = [0, 0];
  const bot = createTrafficBot('provoked', 'Driver', cars.find(car => car.id === '03')!, network, start, 0, new Set(), 'hunt');
  const player = { id: 'player', position: offsetPosition(start, 0, 24), alive: true };
  advanceTrafficBot(bot, 1 / 60, network, vehicleConfig, [player], [], player.position);
  assert.ok(bot.ram && bot.ram.until > simulated);
  player.position = offsetPosition(start, 0, 35);
  step(2.3);
  advanceTrafficBot(bot, 1 / 60, network, vehicleConfig, [player], [], player.position);
  const firstRam = bot.ram;
  assert.ok(firstRam.until < simulated);
  player.position = offsetPosition(bot.position, 0, 24);
  for (let frame = 0; frame < 20; frame++) {
    step(1 / 60);
    advanceTrafficBot(bot, 1 / 60, network, vehicleConfig, [player], [], player.position);
  }
  assert.equal(bot.ram, firstRam);
  assert.ok(bot.controller.speed < 0, 'the driver backs away instead of starting another ram');
});

test('route planning can defer bots for a busy frame and resume on the next', () => {
  const network = new TrafficRoadNetwork();
  network.addFeatures([{ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates: [[0, 0], [0.01, 0]] } }] as MapFeature[]);
  network.beginFrame(0);
  assert.equal(network.routeForBot([0, 0], Math.PI / 2, 1, [0.009, 0]), null);
  network.beginFrame();
  assert.ok(network.routeForBot([0, 0], Math.PI / 2, 1, [0.009, 0])!.length > 2);
});

const tile = { z: 14, x: 7808, y: 6190 };

test('pruning roads keeps shared nodes and allows an old area to load again', () => {
  const network = new TrafficRoadNetwork();
  const road = (coordinates: number[][]) => ({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates } }) as MapFeature;
  const near = road([[0, 0], [0.001, 0]]);
  const far = road([[0.001, 0], [0.1, 0]]);
  network.addFeatures([near, far]);
  network.flushRebuild();
  network.prune([0, 0], 200);
  assert.ok(network.nearest([0.001, 0]));
  network.prune([1, 0], 200);
  assert.equal(network.nearest([0.001, 0]), null);
  assert.equal(network.addFeatures([near]), true);
  network.flushRebuild();
  assert.ok(network.nearest([0.001, 0]));
});
const vt = new VectorTile(new PbfReader(readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url))));

function roads(): MapFeature[] {
  const layer = vt.layers.transportation;
  const out: MapFeature[] = [];
  for (let i = 0; i < layer.length; i++) out.push(layer.feature(i).toGeoJSON(tile.x, tile.y, tile.z) as unknown as MapFeature);
  return out;
}

test('roads left behind go a slice at a time and leave the same graph as in one go', () => {
  type Graph = { nodes: Map<string, { edges: Map<string, unknown>; end: boolean }>; lines: Map<string, unknown>; spatialCells: Map<unknown, Set<unknown>>; revision: number };
  const shape = (network: TrafficRoadNetwork) => {
    const { nodes, lines, spatialCells } = network as unknown as Graph;
    return { lines: [...lines.keys()], cells: spatialCells.size, nodes: [...nodes].map(([id, node]) => id + (node.end ? '!' : '') + '>' + [...node.edges.keys()].join()) };
  };
  const [whole, sliced, dropped] = [0, 1, 2].map(() => {
    const network = new TrafficRoadNetwork();
    network.addFeatures(roads());
    network.flushRebuild();
    return network;
  });
  const here = (roads()[0].geometry.coordinates as [number, number][])[0], before = shape(whole).nodes.length;
  assert.equal(whole.prune(here, 300), true);
  assert.ok(shape(whole).nodes.length < before / 2);

  const { revision } = sliced as unknown as Graph;
  const steps = sliced.pruneSteps(here, 300, 0);
  let slices = 0, step = steps.next();
  for (; !step.done; step = steps.next()) {
    slices++;
    assert.equal((sliced as unknown as Graph).revision, revision, 'the routes are worked out again once, at the end');
    if (slices % 40 === 0) sliced.randomAway(here, new Set(), 50, 2000, slices);
  }
  assert.equal(step.value, true);
  assert.ok(slices > 20);
  assert.deepEqual(shape(sliced), shape(whole));
  assert.equal(sliced.prune(here, 300), false);

  // a run dropped half-way: the next one ends it, even when it finds nothing more to take out
  const half = dropped.pruneSteps(here, 300, 0);
  for (let i = 0; i < slices; i++) half.next();
  assert.equal(dropped.prune(here, 300), true);
  assert.deepEqual(shape(dropped), shape(whole));
});

test('a bot on real streets drives on for a minute and keeps to the roads', () => {
  const network = new TrafficRoadNetwork();
  network.addFeatures(roads());
  // the middle of the tile
  const centre: [number, number] = [(tile.x + 0.5) / 2 ** tile.z * 360 - 180, 0];
  const n = Math.PI - 2 * Math.PI * (tile.y + 0.5) / 2 ** tile.z;
  centre[1] = 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  for (const seed of [1, 7, 42]) {
    const bot = createTrafficBot(`bot-${seed}`, 'Test', cars[1], network, centre, 0, new Set(), 'explore', seed);
    const config = { ...vehicleConfig, acceleration: bot.car.acceleration, maxSpeed: bot.car.maxSpeed };
    let offRoad = 0, samples = 0;
    let travelled = 0;
    let last = [...bot.position] as [number, number];
    for (let frame = 0; frame < 60 * 60; frame++) {
      step(1 / 60);
      advanceTrafficBot(bot, 1 / 60, network, config);
      if (frame % 30 === 0) {
        travelled += metersBetween(last, bot.position);
        last = [...bot.position] as [number, number];
        samples++;
        // close to the road graph (nodes are a few meters apart along every road)
        if (!network.nearest(bot.position, new Set(), 0, 25)) offRoad++;
      }
    }
    assert.ok(travelled > 300, `seed ${seed}: only ${travelled.toFixed(0)} m in a minute`);
    assert.ok(offRoad / samples < 0.05, `seed ${seed}: off the road ${offRoad} of ${samples} times`);
  }
});

test('traffic bots never circle a point or stand still for long', () => {
  const network = new TrafficRoadNetwork();
  network.addFeatures(roads());
  const start: [number, number] = [-8.4307, 40.2085];
  for (let seed = 0; seed < 12; seed++) {
    const car = cars[seed % cars.length];
    // as the shared traffic drives them: spawned a few hundred meters away, easy on the pedal
    const bot = createTrafficBot(`t${seed}`, 'x', car, network, start, 0, new Set(), 'explore', seed * 7919, { min: 160, max: 520 });
    const config = { ...vehicleConfig, acceleration: Math.min(car.acceleration, 9), maxSpeed: Math.min(car.maxSpeed, 14) };
    const trail: [number, number][] = [];
    for (let frame = 0; frame < 60 * 120; frame++) {
      step(1 / 60);
      advanceTrafficBot(bot, 1 / 60, network, config);
      if (frame % 60) continue;
      trail.push([...bot.position] as [number, number]);
      // going round a point (or standing) keeps the car within a small circle for
      // long; a U-turn at a dead end, or driving there and back, does not
      if (trail.length > 25) {
        const anchor = trail[trail.length - 26];
        const far = Math.max(...trail.slice(-25).map((p) => metersBetween(anchor, p)));
        assert.ok(far >= 30, `seed ${seed}: within ${far.toFixed(0)} m for 25 s at ${frame / 60} s (circling or stuck)`);
      }
    }
  }
});
