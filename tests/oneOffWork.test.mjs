import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Work that answers the same every time is done once, or a little a frame: the answers must not change by it.
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { Missions } = await import('../src/game/events/Missions.ts');
const { missionAreas } = await import('../src/game/missionPopulation.ts');
const { PreparedTransfer } = await import('../src/game/PreparedTransfer.ts');
const { offsetPosition } = await import('../src/game/VehicleController.ts');
const { lngFromMercator, latFromMercator, tileCorner } = await import('../src/world3d/mercator.ts');
const { tilesAround } = await import('../src/world3d/tiles/tilePlan.ts');
const { createTrafficBot, TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { cars } = await import('../src/config/vehicle.config.ts');

test('a shot meets the first tree or pole on its way, whichever buckets it passes', () => {
  let seed = 11;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const tile = { z: 14, x: 4825, y: 6155 }, corner = tileCorner(tile);
  const props = Array.from({ length: 1500 }, () => [random() < 0.7 ? 0 : 1, 100 + random() * 900, 100 + random() * 900, 0, 7 + random() * 8, 0, 0, 0]);
  const world = (list) => Object.assign(Object.create(WorldTiles.prototype), {
    fallen: new Map(), charredTrees: new Map(),
    tiles: new Map([['tile', { key: 'tile', tile, props: new Map([['flora0', []]]), propCells: null, data: { corner, metersScale: 0.76, vegetation: { fell: Float32Array.from(list.flat()) } } }]]),
  });
  const all = world(props), alone = props.map(prop => world([prop]));
  const at = (x, z) => [lngFromMercator(corner[0] + x), latFromMercator(corner[1] - z)];
  let hits = 0;
  for (let i = 0; i < 60; i++) {
    const x = 150 + random() * 800, z = 150 + random() * 800, a = i < 8 ? i * Math.PI / 4 : random() * Math.PI * 2, far = 40 + random() * 500;
    const from = at(x, z), to = at(x + Math.sin(a) * far, z + Math.cos(a) * far);
    for (const reach of [0, 1]) {
      const got = all.raycastProps(from, 1.5, to, 2, 1, reach);
      const nearest = alone.map(one => one.raycastProps(from, 1.5, to, 2, 1, reach)?.t ?? Infinity).reduce((p, q) => Math.min(p, q));
      assert.equal(got?.t ?? Infinity, nearest, `shot ${i}, reach ${reach}`);
      hits += got ? 1 : 0;
    }
  }
  assert.ok(hits > 30, `${hits} hits`);
});

test('mission places found over several frames are those found at once, and none show before all are', () => {
  const focus = [-8.8, 40.15];
  const sw = offsetPosition(focus, -2000, -1600), ne = offsetPosition(focus, 2000, 1600);
  const bounds = { west: sw[0], south: sw[1], east: ne[0], north: ne[1] };
  const roads = missionAreas(bounds).map(area => ({ properties: { class: 'minor' }, geometry: {
    type: 'LineString', coordinates: [offsetPosition(area.at, -100, 0), offsetPosition(area.at, 100, 0)],
  } }));
  const tiles = new Map(tilesAround(focus, 6000, 14).map(t => [t.key, [...roads]]));
  const board = () => Object.assign(new Missions({ beastsOpen: () => true,
    mode: 'roam', driving: true, paused: true, vehicle: { position: focus },
    transfer: new PreparedTransfer(), carShoots: () => true, isMech: () => false, isFighter: () => false, mapInspecting: () => true,
    map: { visibleGroundBounds: () => bounds, groundAt: () => 10, waterLevelAt: () => null,
      world: { tileKeys: () => [...tiles.keys()], featuresOf: key => tiles.get(key) } },
  }), { onMission: () => false, syncMissionVisuals() {} });
  const whole = board(), slow = board();
  whole.refillMissions();
  assert.ok(whole.missions.length);
  let frames = 0;
  const now = performance.now;
  try {
    // a clock a millisecond further at every look: one place a frame
    let clock = now.call(performance);
    performance.now = () => clock += 1;
    while (!slow.missions.length && frames < 5000) { slow.missionPopulationAt = -1e9; slow.refillMissions(2); frames++; }
  } finally { performance.now = now; }
  assert.ok(frames > 3, `${frames} frames`);
  assert.deepEqual(slow.missions.map(m => [m.id, m.position]), whole.missions.map(m => [m.id, m.position]));
});

test('a car of the street traffic appears facing along its road, its way on left to the traffic\'s share of a frame', () => {
  const from = [0, 0], line = Array.from({ length: 30 }, (_, i) => offsetPosition(from, i * 40, 0)); // due east
  const network = new TrafficRoadNetwork();
  network.addFeatures([{ geometry: { type: 'LineString', coordinates: line }, properties: { class: 'secondary' } }]);
  let routes = 0;
  const route = network.route;
  network.route = function (...of) { routes++; return route.apply(this, of); };
  const bot = createTrafficBot('t', 'T', cars[0], network, from, 0.3, new Set(), 'explore', 1, { min: 160, max: 520, routeLater: true });
  assert.equal(routes, 0);
  assert.equal(bot.route.length, 0);
  assert.ok(Math.abs(Math.abs(Math.sin(bot.heading)) - 1) < 1e-3, `along the road: ${bot.heading}`);
  assert.equal(bot.controller.heading, bot.heading);
});
