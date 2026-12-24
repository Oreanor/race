import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { WorldFeed } = await import('../src/game/world/WorldFeed.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { TrafficRoadNetwork } = await import('../src/game/TrafficBots.ts');
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { packLayer } = await import('../src/world3d/tiles/packedLayer.ts');
const { metersBetween, offsetPosition } = await import('../src/game/VehicleController.ts');
const { holdStartup, startupAssetsReady, startupAssetsShare } = await import('../src/rendering/startupAssets.ts');

test('an empty garage still warms the full shop and releasing a city drops only its own hold', async () => {
  const { cars, compareFleet, isShopCar } = await import('../src/config/vehicle.config.ts');
  const list = cars.filter(c => isShopCar(c.id)).sort(compareFleet);
  const old = Promise.withResolvers(), live = Promise.withResolvers();
  let selected, standIns;
  const game = {
    garage: new Set(), car: list[0],
    combatLayer: {warmCars(near, far) { selected = near; standIns = far; return old.promise; }},
  };
  GameEngine.prototype.preloadStartupModels.call(game);
  assert.deepEqual(selected, [...list, ...standIns.filter(car => !isShopCar(car.id))]);
  assert.ok(standIns.length > 3);
  assert.equal(startupAssetsReady(), false);
  holdStartup(live.promise);
  assert.equal(startupAssetsReady(true), false);
  game.releaseStartupCars();
  game.releaseStartupCars();
  assert.equal(startupAssetsReady(), false);
  assert.equal(startupAssetsReady(true), true);
  live.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(startupAssetsReady(), true);
  old.resolve();
});

test('startup prepares the selected vehicle, whole garage and remaining shop exactly once', async () => {
  const { cars, compareFleet, isShopCar } = await import('../src/config/vehicle.config.ts');
  const { MECH_ID, TANK_ID, BATTLE_TANK_ID, DRAGON_ID } = await import('../src/game/mech/MechSpec.ts');
  const garage = new Set([MECH_ID, TANK_ID, BATTLE_TANK_ID, DRAGON_ID, '09', '15', '17']);
  const owned = cars.filter(c => garage.has(c.id)).sort(compareFleet);
  const shop = cars.filter(c => isShopCar(c.id) && !garage.has(c.id)).sort(compareFleet);
  for (const car of [shop[3], owned.find(c => c.id === MECH_ID)]) {
    let ids, needed;
    const game = {
      car, garage,
      combatLayer: { async warmCars(near, far, count) { ids = near.map(c => c.id); needed = ids.slice(0, count); } },
    };
    GameEngine.prototype.preloadStartupModels.call(game);
    game.releaseStartupCars();
    const { roadTraffic } = await import('../src/game/net/SharedTraffic.ts');
    assert.deepEqual(ids, [...new Set([car.id, ...[...owned, ...shop, ...roadTraffic].map(c => c.id)])]);
    assert.deepEqual(new Set(needed), new Set([car.id, ...garage]), 'the loader waits for the whole garage and no more');
  }
});

test('boot waits for stable terrain, streets, collisions, shader samples and the last covered draw, not for vehicles', async () => {
  const events = [], progress = [];
  let height = null, streets = 0, linked = false, drawReady = false;
  const game = {
    ready: false, bootAt: performance.now(), settings: { terrain: true }, ground: {}, groundHits: 0,
    vehicle: { position: [1, 2], heading: 0 }, distance: 10, spawn: { spawnResolved: false },
    say() {}, preloadStartupModels() { events.push('models'); }, onLoadProgress(p) { progress.push(p); },
    map: {
      hasGround: () => height !== null, groundAt: () => height,
      beginStreamBurst() { events.push('burst'); },
      jumpTo(view) { events.push(view); },
      startupProgramsReady: () => linked, startupShare: () => streets,
      startupUploadsPending: () => true,
      finishStartup(covered) { assert.equal(covered, true); events.push('covered'); },
      bootDrawReady: () => drawReady,
    },
    camera: {
      frameIntroMap() { events.push('overhead'); },
      revealMap() { game.mapShown = true; events.push('visible'); },
    },
  };
  const feed = new WorldFeed(game);
  function frames(count = 1) {
    for (let i = 0; i < count; i++) feed.settleBoot();
  }
  frames();
  game.ready = true;
  frames();
  assert.deepEqual(events, []);
  game.spawn.spawnResolved = true;
  frames();
  height = 10;
  frames(6);
  height = 20;
  frames(6);
  assert.deepEqual(events, []);
  frames(10);
  assert.equal(events[0], 'burst');
  assert.deepEqual(events[1].center, [1, 2]);
  assert.equal(events[1].elevation, 20);
  streets = 0.9;
  frames(5);
  assert.equal(events.length, 2, 'the vehicles leave the processor to the streets');
  streets = 1;
  frames(2);
  assert.deepEqual(events.slice(2), ['models'], 'and begin, once, when these stand');
  assert.equal(game.collisionDirty, true);
  game.syncedAt = [1, 2];
  frames(30);
  assert.equal(feed.settleFrames, 0);
  game.collisionDirty = false;
  frames(30);
  assert.equal(events.length, 3);
  const sample = Promise.withResolvers(), vehicles = Promise.withResolvers();
  holdStartup(sample.promise);
  let share = 0.25;
  holdStartup(vehicles.promise, { required: true, share: () => share });
  game.bootAt -= 80000;
  linked = true;
  frames(2);
  assert.equal(events.length, 3);
  sample.resolve();
  await new Promise(resolve => setImmediate(resolve));
  frames(10);
  assert.equal(events.length, 3, 'pending local uploads stay covered after the street timeout');
  game.map.startupUploadsPending = () => false;
  frames(10);
  assert.deepEqual(events.slice(3), ['covered']);
  drawReady = true;
  frames(6);
  assert.deepEqual(events.slice(4, 9).map(v => v.bearing), [60, 120, 180, 240, 300]);
  assert.equal(events.at(-1), 'overhead');
  drawReady = false;
  frames(3);
  assert.equal(game.mapShown, undefined);
  drawReady = true;
  frames(3);
  assert.deepEqual(events.slice(9), ['overhead', 'visible']);
  assert.equal(startupAssetsReady(true), false, 'the drive still waits for the vehicles');
  assert.equal(startupAssetsShare(), 0.25);
  share = 0.5;
  assert.equal(startupAssetsShare(), 0.5);
  vehicles.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(startupAssetsReady(true), true);
  assert.equal(startupAssetsShare(), 1);
  assert.equal(progress.at(-1), 1);
  assert.ok(progress.every((p, i) => !i || p > progress[i - 1]));
});

test('a hidden tab consumes neither the terrain timeout nor the final wait for the shader samples', t => {
  let now = 0, ground = false, covered = false;
  t.mock.method(performance, 'now', () => now);
  globalThis.document = Object.assign(new EventTarget(), { hidden: true });
  t.after(() => { delete globalThis.document; });
  function hide(hidden) {
    document.hidden = hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  }
  const changes = [];
  const game = {
    ready: true, bootAt: 0, bootChaseWarmed: true, settings: { terrain: true }, ground: {}, groundHits: 0,
    vehicle: { position: [1, 2] }, spawn: { spawnResolved: true }, syncedAt: [1, 2],
    say() {}, preloadStartupModels() {}, onLoadProgress() {}, onTerrainStalled(value) { changes.push(value); },
    map: { hasGround: () => ground, groundAt: () => 0, world: { retryStartup() { changes.push('retry'); } },
      startupShare: () => 1, startupProgramsReady: () => true, startupUploadsPending: () => false, finishStartup() { covered = true; } },
  };
  const feed = new WorldFeed(game);
  t.after(feed.bootClock.watch());
  now += 60_000;
  hide(false);
  feed.settleBoot();
  assert.deepEqual(changes, []);
  now += 45_001;
  feed.settleBoot();
  feed.retryTerrain();
  hide(true);
  now += 60_000;
  hide(false);
  feed.settleBoot();
  assert.deepEqual(changes, [true, false, 'retry']);
  ground = true;
  feed.settleFrames = 24;
  const release = holdStartup(new Promise(() => {}));
  t.after(release);
  feed.settleBoot();
  now += 1_500;
  hide(true);
  now += 60_000;
  hide(false);
  now += 499;
  feed.settleBoot();
  assert.equal(covered, false);
  now++;
  feed.settleBoot();
  assert.equal(covered, true);
});

test('a stalled local GPU queue cannot keep the loader open indefinitely after the road timeout', t => {
  let now = 80000;
  t.mock.method(performance, 'now', () => now);
  let covered = false;
  const game = {
    ready: true, bootAt: 0, bootChaseWarmed: true, settings: { terrain: false },
    vehicle: { position: [1, 2] }, spawn: { spawnResolved: true }, syncedAt: [1, 2],
    say() {}, preloadStartupModels() {}, onLoadProgress() {},
    map: { startupShare: () => 0.4, startupProgramsReady: () => false, startupUploadsPending: () => true,
      finishStartup() { covered = true; } },
  };
  const feed = new WorldFeed(game);
  feed.settleFrames = 24;
  feed.settleBoot();
  assert.equal(covered, false);
  now += 30001;
  feed.settleBoot();
  assert.equal(covered, true);
});

test('a late terrain tile gives one retry and cannot start a car over a missing surface', () => {
  const changes = [];
  let ground = null;
  const game = {
    ready: true, bootAt: performance.now() - 80000, settings: { terrain: true }, ground: {},
    spawn: { spawnResolved: true }, vehicle: { position: [1,2], heading: 0 }, distance: 10,
    say() {}, preloadStartupModels() {}, onLoadProgress() {}, onTerrainStalled(value) { changes.push(value); },
    map: { hasGround: () => true, groundAt: () => ground, world: { retryStartup() { changes.push('retry'); } },
      beginStreamBurst() {}, jumpTo() { changes.push('start'); } },
  };
  const feed = new WorldFeed(game);
  feed.settleBoot();
  feed.settleBoot();
  assert.deepEqual(changes, [true]);
  feed.retryTerrain();
  feed.retryTerrain();
  feed.settleBoot();
  assert.deepEqual(changes, [true, false, 'retry']);
  ground = 0; // a valid zero height
  feed.settleBoot();
  assert.deepEqual(changes, [true, false, 'retry', 'start']);
});

test('boot timeout without roads or dry land still initializes the saved run at the original position', () => {
  const targets = [], pins = [];
  const game = {
    ready: true, bootAt: performance.now() - 13000, vehicle: { position: [1, 2], heading: 1 },
    say() {}, preloadStartupModels() {}, onLoadProgress() {}, setTargetVehicles(p, h) { targets.push([p, h]); },
    spawn: { findFreeRoad: () => null, dryLand: () => null, placeSpawnMarker(p) { pins.push(p); } },
    map: { features: () => [] },
  };
  new WorldFeed(game).settleBoot();
  game.vehicle.position[0] = 3;
  assert.equal(game.spawn.spawnResolved, true);
  assert.deepEqual(targets, [[[1, 2], 1]]);
  assert.deepEqual(pins, [[1, 2]]);
});

test('world refresh debounces new tiles, follows the car while driving and the map while browsing', t => {
  t.mock.method(performance, 'now', () => 0);
  const refreshes = [];
  const game = {
    driving: true, overview: 0, mapLoaded: true, tilesIngested: true, collisionTime: 0, focusTime: 0,
    vehicle: { position: [0, 0] }, syncedAt: [0, 0], water: { near: () => true },
    map: { getCenter: () => ({ lng: 1, lat: 1 }) },
    *collectWorldSteps(full) { refreshes.push(full); yield null; },
  };
  const feed = new WorldFeed(game);
  feed.pendingIngest.add('14/1/1');
  feed.pumpWorld(300);
  assert.deepEqual(refreshes, []);
  feed.pumpWorld(400);
  feed.pendingIngest.clear();
  feed.pumpWorld(600);
  assert.deepEqual(refreshes, [true]);
  game.driving = false;
  feed.pumpWorld(610);
  feed.pumpWorld(620);
  assert.deepEqual(refreshes, [true, false]);
  game.driving = true;
  game.water.near = () => false;
  feed.pumpWorld(810);
  assert.deepEqual(refreshes, [true, false, false]);
});

test('first refresh indexes resident layers before any tile event, then only ingests new tiles', t => {
  t.mock.method(performance, 'now', () => 1000);
  const reads = [], traffic = [], rails = [], water = [], stations = [];
  const first = '14/8192/8192', next = '14/8193/8192';
  const resident = [first, '14/1/1'];
  let prunes = 0, markers = 0;
  const game = Object.assign(Object.create(GameEngine.prototype), {
    driving: true, vehicle: { position: [0, 0] }, tilesIngested: false,
    cachedRoads: [], cachedWater: [], cachedLanduse: [], scoopRoads: 0, scoopWater: 0,
    featureReadFailures: new Set(), spawn: { spawnResolved: true, ensureDefaultSpawnClear() {} },
    map: {
      getCenter: () => ({ lng: 5, lat: 5 }),
      features(layer) { reads.push(layer); return [layer]; },
      world: {
        options: { featureRadius: 2400 }, tileKeys: () => resident.slice(),
        buildingsNear: () => [], hasTile: key => resident.includes(key),
        featuresOf: (key, layer) => { reads.push(layer); return [key === first ? layer : key + layer]; },
      },
    },
    collisions: { *updateSteps() {} },
    trafficNetwork: { *pruneSteps() { prunes++; }, addFeatures(batch) { traffic.push(...batch); }, *flushSteps() { return true; } },
    rails: { prune() {}, addFeatures(batch) { rails.push(...batch); } },
    water: { near: () => true, *collectSteps(at, lakes, roads) { water.push([[...at], [...lakes], [...roads]]); } },
    coins: { *syncRoadPickupSteps() {} }, travel: { refreshMarkers() { markers++; } },
    places: { *collectStationsSteps(batch) { stations.push(batch); }, *paintFuelStationsSteps() {}, labelServices() {} },
  });
  game.feed = new WorldFeed(game);
  const boot = game.collectWorldSteps(true);
  while (!reads.length) assert.equal(boot.next().done, false);
  resident.push(next);
  game.feed.pendingIngest.add(next);
  Array.from(boot);
  assert.ok(game.feed.pendingIngest.has(next));
  assert.deepEqual(water, [[[0, 0], ['water'], ['transportation']]]);
  assert.deepEqual([...game.feed.ingestedTiles.keys()], [first]);
  game.feed.pendingIngest.add(first).add(next);
  Array.from(game.collectWorldSteps(true));
  assert.deepEqual(reads.sort(), ['landuse', 'poi', 'transportation', 'water'].flatMap(x => [x, x]));
  assert.deepEqual(traffic, ['transportation', next + 'transportation']);
  assert.deepEqual(rails, traffic);
  assert.deepEqual(stations, [['poi'], [next + 'poi']]);
  assert.deepEqual(game.cachedLanduse, ['landuse', next + 'landuse']);
  game.driving = false;
  Array.from(game.collectWorldSteps(false));
  assert.deepEqual(game.syncedAt, [5, 5]);
  assert.deepEqual(water.at(-1), [[0, 0], ['water', next + 'water'], traffic]);
  game.feed.pendingIngest.add(first);
  Array.from(game.collectWorldSteps(true));
  assert.deepEqual([prunes, markers, water.length], [1, 2, 2]);
  // A tile already in memory moves into range without another load event.
  const distant = '14/8193/8193';
  resident.push(distant);
  game.driving = true;
  game.vehicle.position = [0.009, -0.009];
  Array.from(game.collectWorldSteps(false));
  assert.ok(game.feed.pendingIngest.has(distant));
  Array.from(game.collectWorldSteps(true));
  assert.equal(traffic.at(-1), distant + 'transportation');
  assert.equal(water.at(-1)[1].at(-1), distant + 'water');
  game.vehicle.position = [0.1, 0];
  Array.from(game.collectWorldSteps(false));
  assert.equal(game.cachedRoads.length, 0);
  game.vehicle.position = [0, 0];
  Array.from(game.collectWorldSteps(false));
  assert.deepEqual(game.cachedRoads, ['transportation']);
});

const tileKey = '14/8192/8192';
const point = east => offsetPosition([0.002, -0.002], east, 0);
const road = (xs, properties = {}) => ({ type: 'Feature',
  geometry: { type: 'LineString', coordinates: xs.map(point) }, properties: { class: 'primary', ...properties },
});

function roadUpgrade() {
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    options: { featureRadius: 2400 }, tiles: new Map(), buildingsNear: () => [],
  });
  const net = new TrafficRoadNetwork();
  const game = Object.assign(Object.create(GameEngine.prototype), {
    driving: true, vehicle: { position: point(-200) }, tilesIngested: false,
    map: { world, getCenter: () => ({ lng: 0, lat: 0 }) },
    cachedRoads: [], cachedWater: [], cachedLanduse: [], trafficNetwork: net,
    spawn: { spawnResolved: true, ensureDefaultSpawnClear() {} },
    collisions: { *updateSteps() {} }, rails: { prune() {}, addFeatures() {} },
    water: { near: () => true, *collectSteps() {} }, coins: { *syncRoadPickupSteps() {} },
    places: { *collectStationsSteps() {}, *paintFuelStationsSteps() {}, labelServices() {} },
    travel: { refreshMarkers() {} },
  });
  const feed = game.feed = new WorldFeed(game);
  const load = (repairedRoads, lite = !repairedRoads) => {
    const transportation = packLayer([road(repairedRoads ? [-200, -90, 0] : [-200, -90]), road([0, 200], { brunnel: 'bridge' })]);
    world.tiles.set(tileKey, { data: { lite, repairedRoads, features: { transportation } }, extra: new Map([
      ['water', [{}]], ['landuse', [{}]], ['poi', []],
    ]) });
    if (feed.needsIngest(tileKey)) feed.pendingIngest.add(tileKey);
  };
  const refresh = () => Array.from(game.collectWorldSteps(true));
  const path = () => net.route(net.nearest(point(-200)).id, Math.PI / 2, 1, point(200));
  return { game, net, feed, load, refresh, path };
}

test('a completed approach replaces the lite road without rereading water, doubling lines or losing the ramp', () => {
  const fresh = roadUpgrade();
  fresh.load(true);
  fresh.refresh();
  assert.ok(metersBetween(fresh.path().at(-1), point(200)) <= 40);
  const { game, feed, net, load, refresh, path } = roadUpgrade();
  load(false);
  refresh();
  assert.ok(metersBetween(path().at(-1), point(200)) > 200);
  const water = game.cachedWater[0], land = game.cachedLanduse[0];
  load(false, false);
  assert.equal(feed.pendingIngest.size, 0, 'an unchanged full tile needs no new read');
  load(true);
  assert.ok(feed.pendingIngest.has(tileKey));
  refresh();
  assert.deepEqual(game.cachedRoads, fresh.game.cachedRoads);
  assert.deepEqual(path(), fresh.path());
  assert.deepEqual(new Set(net.lines.keys()), new Set(fresh.net.lines.keys()));
  assert.equal(game.cachedWater.length, 1);
  assert.equal(game.cachedWater[0], water);
  assert.equal(game.cachedLanduse[0], land);
  const revision = net.revision;
  load(true);
  refresh();
  assert.equal(net.revision, revision);
  load(false);
  refresh();
  assert.ok(metersBetween(path().at(-1), point(200)) > 200);
  load(true);
  game.tilesIngested = false;
  refresh();
  assert.deepEqual(path(), fresh.path());
  assert.equal(net.lines.size, 2, 'a full snapshot must drop the superseded line too');
});

test('a tile upgraded between the first spawn and the first snapshot leaves no duplicate street', () => {
  const { net, feed, load, refresh, path } = roadUpgrade();
  load(false);
  feed.indexSpawnRoads();
  net.flushRebuild();
  assert.ok(metersBetween(path().at(-1), point(200)) > 200);
  load(true);
  refresh();
  assert.equal(net.lines.size, 2);
  assert.ok(metersBetween(path().at(-1), point(200)) <= 40);
});

test('an upgrade during a staged read survives committing that read', () => {
  const { game, feed, net, load, refresh, path } = roadUpgrade();
  load(false);
  const snapshot = game.collectWorldSteps(true);
  while (!game.map.world.tiles.get(tileKey).extra.has('transportation')) assert.equal(snapshot.next().done, false);
  load(true);
  Array.from(snapshot);
  assert.ok(feed.pendingIngest.has(tileKey));
  refresh();
  assert.equal(net.lines.size, 2);
  assert.ok(metersBetween(path().at(-1), point(200)) <= 40);
});

test('eviction at the road read cannot reserve an empty range over the next tile', () => {
  const { game, feed, load } = roadUpgrade();
  load(false);
  const read = feed.absorbTile(tileKey);
  assert.equal(read.next().done, false);
  game.map.world.tiles.delete(tileKey);
  assert.equal(read.next().done, true);
  load(true);
  assert.ok(!feed.ingestedTiles.has(tileKey));
  Array.from(feed.absorbTile(tileKey));
  assert.equal(game.cachedRoads.length, 2);
  assert.equal(game.cachedRoads[0].geometry.coordinates.length, 3);
});

test('replacing shorter and longer road ranges preserves the following tile', () => {
  const { game, feed, net } = roadUpgrade();
  const streets = { a: [], b: [road([300,400])] };
  const repaired = new Set();
  Object.assign(game.map.world, { hasTile: () => true, hasRepairedRoads: k => repaired.has(k),
    featuresOf: (k, layer) => layer === 'transportation' ? streets[k] : [] });
  const read = key => { Array.from(feed.absorbTile(key)); net.flushRebuild(); };
  read('a');
  read('b');
  repaired.add('a');
  streets.a = [road([0,100]),road([100,200])];
  read('a');
  assert.deepEqual(game.cachedRoads, [...streets.a, ...streets.b]);
  repaired.add('b');
  streets.b = [road([300,400,500])];
  read('b');
  assert.deepEqual(game.cachedRoads, [...streets.a, ...streets.b]);
  repaired.delete('a');
  streets.a = [];
  read('a');
  assert.deepEqual(game.cachedRoads, streets.b);
  assert.equal(net.lines.size, 1);
});

test('a budgeted graph update keeps the existing street routable until the replacement is joined', () => {
  const { net, load, refresh, path } = roadUpgrade();
  load(false);
  refresh();
  const original = path();
  net.addFeatures([road([-200, -90, 0]), road([0, 200], { brunnel: 'bridge' })], { key: tileKey, repaired: true });
  assert.deepEqual(path(), original);
  const work = net.flushSteps(-1);
  assert.equal(work.next().done, false);
  assert.ok(net.nearest(point(-200)));
  net.flushRebuild();
  assert.equal(net.lines.size, 2);
  assert.ok(metersBetween(path().at(-1), point(200)) <= 40);
});

test('replacing a tile preserves a shared reversed line and pruning releases its owners', () => {
  const net = new TrafficRoadNetwork();
  const other = { key: 'other', repaired: false };
  const source = { key: tileKey, repaired: false };
  net.addFeatures([road([-200, -90])], source);
  net.addFeatures([road([-90, -200])], other);
  net.flushRebuild();
  net.addFeatures([road([-200, -90, 0])], { ...source, repaired: true });
  net.flushRebuild();
  assert.equal(net.lines.size, 2);
  net.prune([1, 0], 200);
  assert.equal(net.lines.size, 0);
  assert.equal(net.tileRoads.size, 0);
});

test('vehicles asked for before the run is read in take the garage from the save', () => {
  let ids, needed;
  const game = { garage: new Set(), runReady: false, car: { id: '09' }, carry: { garage: ['09', '15'] },
    combatLayer: { async warmCars(near, far, count) { ids = near.map(c => c.id); needed = count; } } };
  GameEngine.prototype.preloadStartupModels.call(game);
  game.releaseStartupCars();
  assert.deepEqual(ids.slice(0, 2), ['09', '15']);
  assert.equal(needed, 2);
});

test('the detail that comes up after the streets does not hold the landing map again', () => {
  let covered = false, streets = 0.5;
  const game = {
    ready: true, bootAt: performance.now(), bootChaseWarmed: true, settings: { terrain: false }, collisionDirty: true,
    vehicle: { position: [1, 2] }, spawn: { spawnResolved: true }, syncedAt: [1, 2],
    say() {}, preloadStartupModels() {}, onLoadProgress() {},
    map: { startupShare: () => streets, startupProgramsReady: () => true, startupUploadsPending: () => false,
      finishStartup() { covered = true; } },
  };
  const feed = new WorldFeed(game);
  feed.settleFrames = 23;
  feed.settleBoot();
  streets = 1;
  feed.settleBoot();
  assert.equal(feed.settleFrames, 23, 'the blocks are not in');
  game.collisionDirty = false;
  feed.settleBoot();
  assert.equal(feed.settleFrames, 24);
  streets = 0.9; // a tile is being replaced by its full one
  game.collisionDirty = true;
  feed.settleBoot();
  assert.equal(covered, true);
});

test('an arrival by ticket drives off at once, so its loader waits for the vehicles, half a minute at most', t => {
  let now = 80000;
  t.mock.method(performance, 'now', () => now);
  let covered = false, streets = 0.5, asked = 0;
  const said = [];
  const game = {
    ready: true, bootAt: 80000, bootChaseWarmed: true, arriving: true, settings: { terrain: false },
    vehicle: { position: [1, 2] }, spawn: { spawnResolved: true }, syncedAt: [1, 2],
    say(text) { said.push(text); }, preloadStartupModels() { asked++; }, onLoadProgress() {},
    map: { startupShare: () => streets, startupProgramsReady: () => true, startupUploadsPending: () => false,
      finishStartup() { covered = true; } },
  };
  const feed = new WorldFeed(game);
  feed.settleFrames = 24;
  t.after(holdStartup(new Promise(() => {}), { required: true, share: () => 0.4 }));
  feed.settleBoot();
  assert.equal(asked, 1, 'they come in beside its streets');
  streets = 1;
  feed.settleBoot();
  assert.equal(covered, false);
  assert.match(said.at(-1), /40/);
  now += 29_999;
  feed.settleBoot();
  assert.equal(covered, false);
  now++;
  feed.settleBoot();
  assert.equal(covered, true);
});
