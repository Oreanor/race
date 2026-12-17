import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { Spawn } = await import('../src/game/world/Spawn.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');
const { FIGHTER_ID } = await import('../src/game/Fighter.ts');

const M = 111319.49;
const at = (east, north) => [east / M, north / M];
const metres = ([x, y]) => [x * M, y * M];
const box = (x0, y0, x1, y1) => [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)]];
const street = (a, b) => ({ properties: { class: 'minor' }, geometry: { type: 'LineString', coordinates: [at(...a), at(...b)] } });

/** Does the line pass within a metre of the pole? */
function hit(from, to, pole) {
  const [a, b] = [metres(from), metres(to)], dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((pole[0] - a[0]) * dx + (pole[1] - a[1]) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(pole[0] - a[0] - t * dx, pole[1] - a[1] - t * dy) < 1;
}

/** Streets and houses on flat ground; the houses are the same walls the game drives against. */
function world(roads, houses, car = { id: FIGHTER_ID }, poles = [], porches = []) {
  const collisions = new BuildingCollisions();
  const game = {
    car, mapLoaded: true, settings: { terrain: true }, altitude: 0, bearing: 0, accumulator: 0,
    vehicle: { position: at(0, 0), heading: 0 },
    map: { features: () => roads, exaggeration: 1, raycastBuildings: (from, _, to) => porches.find(p => hit(from, to, p)) ?? null, world: { raycastGlass: () => null, buildingsNear: () => houses, raycastProps: (from, _, to) => poles.find(p => hit(from, to, p)) ?? null }, groundAt: () => 0 },
    collisions, water: { collect() {}, resolve: () => ({ stopped: false }) },
    renderVehicle: { reset() {} }, setTargetVehicles() {}, camera: {},
  };
  return { game, spawn: new Spawn(game) };
}

// an 8 m lane north along x = 0 between two rows of houses, and an open street 60 m east of it
const lane = street([0, -150], [0, 150]), open = street([60, -150], [60, 150]);
const rows = [box(-30, -150, -4, 150), box(4, -150, 30, 150)];

test('the jet is not put into a lane its wings do not fit in', () => {
  const { spawn } = world([lane, open], rows);
  const start = spawn.findFreeRoad(at(1, 0), 140);
  assert.ok(Math.abs(metres(start.position)[0] - 60) < 0.1, `placed at ${metres(start.position)}`);
  assert.ok(spawn.jetFits(start.position, start.heading, 70));
});

test('a car still starts right where it was pointed to', () => {
  const { spawn } = world([lane, open], rows, { id: '01' });
  assert.ok(Math.abs(metres(spawn.findFreeRoad(at(1, 0), 140).position)[0]) < 0.1);
});

test('the whole rectangle of the jet has to be empty, with room to spare at both ends', () => {
  for (const [what, house] of Object.entries({
    'left wing': box(-9, -4, -6, -2), 'right wing': box(6, -4, 9, -2), nose: box(-1, 7, 1, 10), corner: box(5, 8, 7, 9),
    'ahead of the nose': box(-1, 15, 1, 18), 'behind the tail': box(-6, -13, -4, -11),
  })) {
    const { spawn, game } = world([], [house]);
    spawn.loadSpawnCollisions(at(0, 0), 100);
    assert.equal(spawn.jetFits(at(0, 0), 0), false, what);
    assert.equal(game.collisions.blocked(at(0, 0), at(0, 0), 0), false, `${what}: a car would stand here`);
  }
  const { spawn } = world([], [box(-20, -20, -9, 20)]);
  spawn.loadSpawnCollisions(at(0, 0), 100);
  assert.equal(spawn.jetFits(at(0, 0), 0), true, 'a wall past the wingtip');
});

test('in a dead end the jet faces the way out', () => {
  // the street ends at a house 15 m north of the pin
  const { spawn } = world([street([0, -200], [0, 12])], [box(-30, 25, 30, 40)]);
  const start = spawn.findFreeRoad(at(0, 12), 140);
  assert.ok(Math.cos(start.heading) < -0.99, `heading ${start.heading}`);
});

test('swapping into the jet with a wing in a wall moves it out, a clear place is kept', () => {
  const tight = world([lane, open], rows);
  assert.equal(tight.spawn.settleJet(), true);
  assert.ok(Math.abs(metres(tight.game.vehicle.position)[0] - 60) < 0.1);

  const clear = world([lane, open], []);
  clear.game.vehicle.position = at(20, 5);
  assert.equal(clear.spawn.settleJet(), false);
  assert.deepEqual(clear.game.vehicle.position, at(20, 5));

  const car = world([lane, open], rows, { id: '01' });
  assert.equal(car.spawn.settleJet(), false);
});

test('on a roof with nothing higher around the jet stays, on a step under a wall it is moved', () => {
  const block = world([open], rows);
  block.game.vehicle.position = at(-17, 0);
  block.game.map.world.buildingsNear = () => [{ rings: box(-60, -60, 50, 60), crest: 0, base: 0, roof: { eaves: 20, peak: 20, half: 0, ridgeA: null, ridgeB: null } }];
  assert.equal(block.spawn.settleJet(20), false);
  assert.equal(block.spawn.settleJet(5), true);
});

test('a street with nothing on it is taken before one with lamps, and a lamp post alone moves no jet', () => {
  const poles = Array.from({ length: 60 }, (_, i) => [5, i * 10 - 300]);
  const lit = street([0, -150], [0, 150]);
  const start = world([lit, open], [], undefined, poles).spawn.findFreeRoad(at(1, 0), 140);
  assert.ok(Math.abs(metres(start.position)[0] - 60) < 0.1);
  const only = world([lit], [], undefined, poles);
  assert.ok(Math.abs(metres(only.spawn.findFreeRoad(at(1, 0), 140).position)[0]) < 0.1);
  assert.equal(only.spawn.settleJet(), false);
});

test('a porch that stops the taxiing jet rules the place out, though no car would touch it', () => {
  const { spawn } = world([lane, open], [], undefined, [], Array.from({ length: 60 }, (_, i) => [-6, i * 10 - 300]));
  assert.ok(Math.abs(metres(spawn.findFreeRoad(at(1, 0), 140).position)[0] - 60) < 0.1);
  assert.equal(spawn.jetFits(at(0, 0), 0), false);
});

test('a wide stretch of the same street is found when its nearest point is too narrow', () => {
  const { spawn } = world([street([0, -150], [0, 150])], [box(-30, -150, -4, 20), box(4, -150, 30, 20)]);
  const [x, y] = metres(spawn.findFreeRoad(at(1, 0), 140).position);
  assert.ok(Math.abs(x) < 0.1 && y > 30 && y < 45, `placed at ${x}, ${y}`);
});

test('with no street wide enough the jet still gets a place', () => {
  const { spawn } = world([lane], rows);
  assert.ok(spawn.findFreeRoad(at(1, 0), 140));
});
