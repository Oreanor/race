import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const { Missions } = await import('../src/game/events/Missions.ts');
const { Wanted } = await import('../src/game/events/Wanted.ts');
const { futureLineup } = await import('../src/game/events/RaiderInvasion.ts');
const { offsetPosition, metersBetween } = await import('../src/game/VehicleController.ts');
const { Jobs } = await import('../src/game/jobs/Jobs.ts');
const { jobKind, jobSeed } = await import('../src/game/jobs/jobBoard.ts');
const { updateAmbulanceCall, acceptAmbulanceCall, createAmbulanceCallState } = await import('../src/game/missions/ambulanceCall.ts');
const { pickBurningCount } = await import('../src/rendering/BurningHouse.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { Dealership } = await import('../src/game/economy/Dealership.ts');
const { lotLook } = await import('../src/game/economy/lotLook.ts');
const { decalsByDefault } = await import('../src/rendering/vehicleLayer/bodyPaint.ts');
const { dealershipCars, carPrice, isWheeledCar, ownedVehicles, STARTING_CASH } = await import('../src/config/vehicle.config.ts');
const { tileCorner, tileSpan, lngFromMercator, latFromMercator } = await import('../src/world3d/mercator.ts');
const save = await import('../src/game/save.ts');
const noop = () => {};
const [x0, y0] = tileCorner({ z: 14, x: 7808, y: 6190 }), span = tileSpan(14);
const bounds = { west: lngFromMercator(x0), east: lngFromMercator(x0 + span),
  south: latFromMercator(y0 - span), north: latFromMercator(y0) };
const position = [(bounds.west + bounds.east) / 2, (bounds.south + bounds.north) / 2];
const tile = new VectorTile(new PbfReader(readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url))));
const layer = tile.layers.transportation;
const roads = Array.from({ length: layer.length }, (_, i) => layer.feature(i).toGeoJSON(7808, 6190, 14));

function storage(t) {
  const data = new Map();
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key),
  } });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else delete globalThis.localStorage;
  });
  return data;
}

function starts(id) {
  const board = new Missions({
    players: { id: () => id }, mode: 'roam', vehicle: { position }, transfer: {}, carShoots: () => true,
    isMech: () => false, isFighter: () => false, mapInspecting: () => true,
    map: { visibleGroundBounds: () => bounds, groundAt: () => 10, waterLevelAt: () => null,
      world: { tileKeys: () => ['14/7808/6190'], featuresOf: () => roads } },
  });
  Object.assign(board, { onMission: () => false, syncMissionVisuals: noop });
  board.refillMissions();
  return board.missions.map(({ id, position }) => [id, ...position]).sort();
}

test('the same roads, camera and vehicle give the same board before and after connecting', () => {
  const online = starts('p1'), local = starts(null);
  assert.ok(online.length && local.length);
  const matches = local.filter(m => online.some(n => n[1] === m[1] && n[2] === m[2]));
  assert.equal(local.length, online.length, `local ${local.length}, online ${online.length}, same coordinates ${matches.length}`);
  assert.deepEqual(local, online);
});

// Draw from actual board cells. Arbitrary test seeds can never expose correlations with jobKind.
function* jobs(kind) {
  for (let x = 7800; x < 7830; x++) for (let y = 6180; y < 6200; y++) for (let slot = 0; slot < 16; slot++) {
    if (jobKind(x, y, slot) === kind) yield { id: `m:${kind}:14/${x}/${y}:${slot}`, seed: jobSeed(x, y, slot), kind, position };
  }
}

test('both ambulance scenes can be requested when the hospital and facades are available', () => {
  const counts = { crash: 0, burn: 0 };
  for (const job of jobs('ambulance')) {
    updateAmbulanceCall(createAmbulanceCallState(), {
      position, mode: 'roam', nearestHospital: () => position, nextJob: fits => fits(job) ? job : null,
      setScene(site) { counts[site]++; return { site, cars: 1 }; }, syncMissionVisuals: noop,
    });
  }
  assert.ok(counts.crash && counts.burn, JSON.stringify(counts));
});

test('a building with 16 available windows uses the full range of fire sizes', () => {
  const counts = [...jobs('fire')].map(job => pickBurningCount(16, job.seed));
  assert.equal(new Set(counts).size, 16, JSON.stringify(Object.fromEntries(
    Object.entries(Object.groupBy(counts, n => n)).map(([size, list]) => [size, list.length]))));
});

test('ambulance wrecks and tow jobs use road vehicles', () => {
  const game = Object.assign(Object.create(GameEngine.prototype), {
    trafficBots: [], map: { fireFacadesNear: () => null }, trafficNetwork: { randomAway: () => null, nearest: () => null },
    board: { takeJob: () => true, syncMissionVisuals: noop }, say: noop,
  });
  game.jobs = new Jobs(game);
  const found = new Map();
  for (const kind of ['ambulance', 'impound']) for (const job of jobs(kind)) {
    game.trafficBots = [];
    if (kind === 'ambulance') game.setAmbulanceScene('crash', position, job.seed);
    else {
      Object.assign(game.jobs, { impoundPickup: position, impoundJob: job, impoundActive: false });
      game.jobs.startImpound();
    }
    for (const { car } of game.trafficBots) if (!isWheeledCar(car.id)) {
      const key = kind + '/' + car.id;
      if (!found.has(key)) found.set(key, job.id);
    }
  }
  assert.equal(found.size, 0, JSON.stringify(Object.fromEntries(found)));
});

test('a rejected fire claim cannot pay even if the last window goes out before the reply', async () => {
  const reply = Promise.withResolvers();
  const game = {
    vehicle: { position }, mode: 'roam', playerMoney: 0, dialogOpen: () => false, wanted: {}, crime: {},
    map: { fireFacadesNear: () => ({ panes: [{ at: position, altitude: 4, oe: 0, on: 1 }] }) },
    players: { id: () => 'p1', claimMission: () => reply.promise }, say: noop, onEventResult: noop,
  };
  game.board = new Missions(game);
  game.board.syncMissionVisuals = noop;
  game.jobs = new Jobs(game);
  Object.assign(game.jobs.fire, { job: jobs('fire').next().value, pickup: position });
  game.jobs.startFire();
  game.jobs.onFireWindowOut(0);
  reply.resolve(false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.playerMoney, 0);
  assert.equal(game.jobs.fire.active, false);
});

test('a wreck ends each active service job', () => {
  const survivors = [];
  for (const name of ['taxi', 'ambulance', 'busTour', 'fire', 'impound']) {
    const game = { mode: 'roam', wanted: {}, crime: {}, say: noop, vehicle: { position }, dialogOpen: () => false,
      hauler: {}, trafficBots: [], setAmbulanceScene: noop, places: { landmarks: new Map() } };
    game.board = new Missions(game);
    game.board.syncMissionVisuals = noop;
    game.jobs = new Jobs(game);
    if (name === 'impound') game.jobs.impoundActive = true;
    else game.jobs[name].active = true;
    game.board.failMission();
    if (name === 'impound' ? game.jobs.impoundActive : game.jobs[name].active) survivors.push(name);
  }
  assert.deepEqual(survivors, []);
});

test('dealer stripes match the preview after a purchase for every stock scheme', t => {
  storage(t);
  const wrong = [];
  for (const car of dealershipCars) {
    const host = { car: { id: 'outside' }, canChangeVehicle: () => true, garage: new Set(),
      playerMoney: 1e6, setCar: noop, onCarBought: noop };
    const dealer = new Dealership(host);
    const lotId = 'coimbra';
    Object.assign(dealer, { lotId, open: true });
    dealer.buy(car.id);
    assert.ok(host.garage.has(car.id));
    const shown = lotLook(lotId, car.id);
    assert.equal(save.loadCarPaint(car.id), shown.color);
    if (save.loadCarDecals(car.id, decalsByDefault(car.path)) !== shown.decals) wrong.push(car.id);
  }
  assert.deepEqual(wrong, []);
});

function session(carry) {
  const car = dealershipCars.toSorted((a, b) => carPrice(a) - carPrice(b))[0];
  const game = Object.assign(Object.create(GameEngine.prototype), {
    car, carry, vehicle: { position, heading: 0 }, crime: {}, roofUnder: noop,
    fuel: { spec: car.fuel, ratio: 1 }, shops: {}, race: {}, coins: { pickups: new Map(), syncRoadPickups: noop },
    combat: { wins: new Set(), vehicleContactTimes: new Map(), ensureTrafficMarkers: noop },
    clearEventBots: noop, board: { placeEventBeacons: noop }, feed: { indexSpawnRoads: noop },
    trafficNetwork: { flushRebuild: noop }, onFuelOut: noop, onEventOffer: noop,
  });
  game.board = new Missions(game);
  game.board.placeEventBeacons = noop;
  game.setTargetVehicles(position, 0);
  return game;
}

test('a city change before purchase does not confer ownership of the preview vehicle', () => {
  const game = session({ money: STARTING_CASH, garage: [], at: { position, heading: 0 } });
  assert.equal(game.playerMoney, STARTING_CASH);
  assert.deepEqual([...game.garage], ownedVehicles([], []));
});

const place = { name: 'Coimbra', country: 'Portugal', coords: position };

test('each of the four future lineups opens the story, including after reload', t => {
  storage(t);
  for (let key = 0; key < 4; key++) {
    const game = session();
    assert.equal(game.storyOpen(), false);
    for (const { carId } of futureLineup(key)) {
      assert.ok(game.unlockMissionVehicle(carId));
      assert.equal(game.unlockMissionVehicle(carId), undefined);
    }
    assert.ok(game.storyOpen());
    save.writeSave(game.snapshot(place));
    const restored = session(save.loadSave());
    assert.ok(restored.storyOpen());
    assert.deepEqual(restored.earnedTransport, game.earnedTransport);
  }
});

test('a local job remains taken after saving and recreating the engine', async t => {
  storage(t);
  const game = session();
  const job = jobs('taxi').next().value;
  game.board = new Missions(game);
  assert.ok(await game.board.takeJob(job.id, position));
  assert.ok(game.board.isTaken(job.id));
  save.writeSave(game.snapshot(place));
  const restored = session(save.loadSave());
  assert.ok(restored.board.isTaken(job.id));
  restored.board.receiveClaims([], true);
  assert.ok(restored.board.isTaken(job.id), 'server history cannot erase local play');
});

test('a wanted target waits for local roads instead of snapping to a street by the player', t => {
  storage(t);
  // Only one road loaded, 1 km from the pickup. The planned hideout is at least 2.5 km away.
  const job = jobs('wanted').next().value;
  const street = offsetPosition(position, 1000, 0);
  const host = {
    mode: 'roam', vehicle: { position }, city: place, canHuntBounty: () => true,
    wantedJobs: () => ({ nextJob: () => job, take: (_job, start) => start() }), roadNear: () => null,
    dialogOpen: () => false, jobOn: () => false, say: noop, syncMissionVisuals: noop,
    trafficNetwork: { nearest: (p, _excluded, _min, max) => metersBetween(p, street) <= max ? { position: street } : null },
  };
  const hunt = new Wanted(host);
  hunt.update();
  hunt.accept();
  const planned = hunt.bounty.place.coords;
  hunt.update();
  const moved = hunt.bounty.spot ? metersBetween(planned, hunt.bounty.spot) : 0;
  assert.ok(moved <= 400, `moved ${Math.round(moved)} m from the planned target`);
});

test('a ray crossing two walls in one sample interval hits the nearer wall in either order', async () => {
  const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
  const { buildTile } = await import('../src/world3d/tiles/buildTile.ts');
  const bytes = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
  const buildings = buildTile(bytes, { z: 14, x: 7808, y: 6190 }, {
    chunks: 4, windows: false, detailed: { region: 'Portugal' },
  });
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles: new Map([['14/7808/6190', { data: { buildings } }]]), footprintQuery: 0,
  });
  // Query 486 from bench-footprints. The ray travels east, so the smaller longitude wins.
  const from = [-8.416113414922275, 40.20946859208761], to = [-8.41598050549601, from[1]];
  const cast = () => world.raycastBuildings(from, 1, to, 1, 1);
  const production = cast();
  const items = [];
  const scan = world.eachFootprint.bind(world);
  world.eachFootprint = (center, radius, _visit, accept) =>
    scan(center, radius, (...args) => items.push(args), accept);
  cast();
  const trace = candidates => {
    world.eachFootprint = (_center, _radius, visit) => candidates.forEach(args => visit(...args));
    return cast();
  };
  const hits = items.map(item => trace([item])).filter(Boolean).sort((a, b) => a.point[0] - b.point[0]);
  assert.equal(hits.length, 2);
  const reverse = trace(items.toReversed());
  assert.deepEqual(production, hits[0]);
  assert.deepEqual(reverse, hits[0]);
});

test('cancelling while a job is being confirmed releases it and cannot cancel the next job', async () => {
  const replies = [], done = [], started = [], lost = [];
  const game = {
    players: {
      id: () => 'p1',
      claimMission() {
        const response = Promise.withResolvers();
        replies.push(response);
        return response.promise;
      },
      missionDone: (id, hold) => done.push([id, hold]),
    },
    say: noop,
  };
  game.jobs = new Jobs(game);
  game.board = new Missions(game);
  const a = jobs('taxi').next().value, b = jobs('fire').next().value;
  const request = job => game.jobs.hooks(job.kind, () => lost.push(job.id)).take(job, () => started.push(job.id));
  request(a);
  request(a);
  assert.equal(replies.length, 1, 'double input makes one request');
  game.jobs.clear();
  request(b);
  replies[0].resolve(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(game.jobs.claiming, true);
  assert.deepEqual(done, [[a.id, false]]);
  assert.deepEqual(started, []);
  assert.equal(game.board.isTaken(a.id), false);
  replies[1].resolve(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(done, [[a.id, false], [b.id, true]]);
  assert.deepEqual(started, [b.id]);
  assert.deepEqual(lost, []);
  assert.deepEqual(game.board.savedTaken(), [b.id]);
  assert.equal(game.jobs.claiming, false);
});

test('a timeout is retryable, while a confirmed rival claim hides the marker until release', async () => {
  const job = jobs('taxi').next().value;
  const responses = [null, false, true];
  const board = new Missions({ players: {
    id: () => 'p1', claimMission: async () => responses.shift(), missionDone: noop,
  } });
  assert.equal(await board.takeJob(job.id, position), null);
  assert.equal(board.isTaken(job.id), false);
  assert.equal(await board.takeJob(job.id, position), false);
  assert.equal(board.isTaken(job.id), true);
  assert.equal(board.savedTaken(), undefined);
  board.receiveOpen([job.id]);
  assert.equal(await board.takeJob(job.id, position), true);
  assert.deepEqual(board.savedTaken(), [job.id]);
});

test('the socket ignores late replies from a previous attempt for the same marker', async t => {
  const { SocketNet } = await import('../src/net/NetClient.ts');
  const sent = [];
  const previous = globalThis.WebSocket;
  let socket;
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor() { socket = this; }
    send(data) { sent.push(JSON.parse(data)); }
    receive(message) { this.onmessage({ data: JSON.stringify(message) }); }
    close() { this.onclose(); }
  };
  const client = new SocketNet('ws://test', 'A', '01');
  t.after(() => { client.close(); globalThis.WebSocket = previous; });
  socket.receive({ t: 'welcome', id: 'a' });
  const { id } = jobs('taxi').next().value;
  const first = client.claimMission(id, position);
  const attempt = sent.at(-1).attempt;
  socket.receive({ t: 'claim-result', id, attempt, ok: false, unavailable: true });
  assert.equal(await first, null);
  const second = client.claimMission(id, position);
  socket.receive({ t: 'claim-result', id, attempt, ok: false });
  socket.receive({ t: 'claim-result', id, attempt: sent.at(-1).attempt, ok: true });
  assert.equal(await second, true);
  const interrupted = client.claimMission(id, position);
  client.close();
  assert.equal(await interrupted, null);
  assert.deepEqual(sent.at(-1), { t: 'mission-done', id, hold: false });
});

test('city selection, reload, first purchase and reload before driving preserve the exact balance', t => {
  storage(t);
  const preview = session();
  const nextPlace = { name: 'Porto', country: 'Portugal', coords: [-8.61, 41.15] };
  const entry = preview.snapshot(nextPlace);
  save.writeSave({ ...entry, position: nextPlace.coords });
  const first = save.savedCarry(save.loadSave());
  assert.deepEqual(first.at.position, nextPlace.coords);
  const menu = session(first);
  assert.equal(menu.garage.size, 0);
  assert.equal(menu.playerMoney, STARTING_CASH);
  const { car } = menu;
  const balance = STARTING_CASH - carPrice(car);
  assert.equal(menu.buyFromGarage(car.id), balance);
  save.writeSave(menu.snapshot(nextPlace));
  const bought = save.loadSave();
  const again = session(save.savedCarry(bought));
  assert.equal(bought.carId, car.id);
  assert.deepEqual([...again.garage], [car.id]);
  assert.equal(again.buyFromGarage(car.id), null);
  const expensive = dealershipCars.find(other => carPrice(other) > balance && other.id !== car.id);
  assert.equal(again.buyFromGarage(expensive.id), null);
  assert.equal(again.playerMoney, balance);
});

test('the ambulance keeps the hospital that was picked when the scene was planted', () => {
  const state = createAmbulanceCallState(), job = jobs('ambulance').next().value;
  const destination = offsetPosition(position, 3200, 0);
  let queries = 0;
  const world = {
    position, mode: 'roam', nearestHospital: () => ++queries === 1 ? destination : position,
    nextJob: fits => fits(job) ? job : null, take: (_job, start) => start(),
    setScene: noop, syncMissionVisuals: noop, onOffer: noop, say: noop,
  };
  updateAmbulanceCall(state, world);
  updateAmbulanceCall(state, world);
  acceptAmbulanceCall(state, world);
  assert.equal(state.active, true);
  assert.equal(queries, 1);
  assert.deepEqual(state.goal, destination);
});

test('delivery addresses and boxes are independent of player pose and road load order', () => {
  const run = (east, reverse) => {
    const streets = reverse ? [...roads].reverse() : roads;
    const game = {
      vehicle: { position: offsetPosition(position, east, 0), heading: east },
      map: { world: { options: { zoom: 14 }, hasTile: () => true,
        featuresOf: key => key === '14/7808/6190' ? streets : [] } },
      say: noop, onEventOffer: noop,
    };
    game.jobs = new Jobs(game);
    const board = new Missions(game);
    board.syncMissionVisuals = board.syncErrandMarkers = noop;
    const offer = board.offerFor({ id: 'm:delivery:14/7808/6190:4', kind: 'delivery', position });
    board.startErrand('collect', { id: 'm:collect:14/7808/6190:4', position });
    return { offer, goal: board.offeredDelivery?.goal, boxes: board.errand.boxes };
  };
  const forward = run(0, false);
  assert.ok(forward.goal);
  assert.equal(forward.boxes.length, 10);
  assert.deepEqual(run(10, true), forward);
});

test('a loaded hideout on water searches back along the fixed route and saves the resolved road', t => {
  storage(t);
  const target = offsetPosition(position, 4000, 0);
  const road = offsetPosition(position, 3550, 0);
  const host = {
    mode: 'roam', vehicle: { position: offsetPosition(position, 2400, 0) },
    map: { world: { revision: 1 }, areTilesLoadedAround: () => false },
    canHuntBounty: () => true, syncMissionVisuals: noop,
    roadNear: (p, max) => metersBetween(p, road) < max ? road : null,
  };
  const hunt = new Wanted(host);
  hunt.bounty = { id: 'target', place: { coords: target }, origin: position, reward: 1050 };
  hunt.update();
  assert.equal(hunt.bounty.spot, undefined);
  assert.deepEqual(hunt.bounty.place.coords, target);
  host.map.world.revision++;
  host.map.areTilesLoadedAround = () => true;
  hunt.update();
  assert.deepEqual(hunt.bounty.spot, road);
  const restored = new Wanted(host);
  assert.deepEqual(restored.bounty.spot, road);
  assert.equal(restored.bounty.origin, undefined);
  assert.equal(restored.bounty.reward, 1050);
});

test('a confirmed fire pays exactly once even when the last window reports twice', async () => {
  const reply = Promise.withResolvers();
  let starts = 0, results = 0;
  const game = {
    vehicle: { position }, mode: 'roam', playerMoney: 0, dialogOpen: () => false, wanted: {}, crime: {},
    map: { fireFacadesNear: () => ({ panes: [{ at: position, altitude: 4, oe: 0, on: 1 }] }) },
    combatLayer: { setFireHouse: house => { if (house) starts++; } },
    players: { id: () => 'p1', claimMission: () => reply.promise, missionDone: noop },
    say: noop, onEventResult: () => results++,
  };
  game.board = new Missions(game);
  game.board.syncMissionVisuals = noop;
  game.jobs = new Jobs(game);
  Object.assign(game.jobs.fire, { job: jobs('fire').next().value, pickup: position });
  game.jobs.startFire();
  assert.equal(starts, 0);
  reply.resolve(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(starts, 1);
  game.jobs.onFireWindowOut(0);
  game.jobs.onFireWindowOut(0);
  assert.equal(results, 1);
  assert.equal(game.playerMoney, 100);
});
