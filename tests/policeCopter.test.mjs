import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
const { cars } = await import('../src/config/vehicle.config.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { Combat } = await import('../src/game/Combat.ts');
const { HUNTER_ID, MECH_ID, POLICE_COPTER_ID } = await import('../src/game/mech/MechSpec.ts');
const { Saucer } = await import('../src/game/Saucer.ts');
const { policeStand } = await import('../src/game/world/policeStand.ts');
const { EmergencyResponse } = await import('../src/game/traffic/EmergencyResponse.ts');
const { MissionBotDriver } = await import('../src/game/traffic/MissionBots.ts');
const { SharedTraffic, roadTraffic } = await import('../src/game/net/SharedTraffic.ts');
const { Heist } = await import('../src/game/crime/Heist.ts');
const { FuelTank } = await import('../src/game/Fuel.ts');
const { VehicleController, offsetPosition } = await import('../src/game/VehicleController.ts');
const { metersBetween } = await import('../src/game/meters.ts');

const here = [-8.42, 40.21];
const car = id => cars.find(c => c.id === id);
const copter = car(POLICE_COPTER_ID);

function flight(id = POLICE_COPTER_ID, altitude = 30) {
  const game = Object.assign(Object.create(GameEngine.prototype), {
    car: car(id), vehicle: new VehicleController(here, 35), altitude, driving: true, mode: 'roam',
    fuel: { empty: false }, ground: {}, saucer: new Saucer(), wanted: {}, playerHealthRatio: 1,
    map: { groundAt: () => 0, world: { roofSupportAt: () => -Infinity } }, collisions: { blocked: () => false },
  });
  game.combat = new Combat(game);
  game.saucer.reset(0, altitude);
  game.resetHunter(altitude > 0);
  let now = 1000;
  const step = (frames, ...keys) => {
    const held = new Set(keys);
    for (let i = 0; i < frames; i++) {
      now += 1000 / 60;
      game.stepHover(1 / 60, held);
    }
  };
  const tap = key => game.tapCopter(key, now);
  const twice = key => { tap(key); step(4, key); step(3); tap(key); };
  return { game, step, tap, twice };
}

for (const key of ['KeyA', 'KeyD']) test(`police helicopter ${key}: swing under the rotor, protected for 90 ticks, then back on course`, () => {
  const { game, step, twice } = flight();
  const { vehicle, combat } = game;
  const heading = vehicle.heading;
  vehicle.speed = 25;
  twice(key);
  const hp = game.playerHp;
  const attack = () => {
    combat.projectileHit(12);
    combat.damagePlayer(50, 220, undefined, here, true);
    combat.hitByPlayer('other', 20);
  };
  for (let tick = 0; tick < 90; tick++) {
    assert.ok(game.copterDodging && game.evadesProjectiles());
    attack();
    assert.equal(game.playerHp, hp);
    assert.equal(vehicle.heading, heading);
    if (tick === 45) assert.ok(Math.abs(game.modelRoll * 180 / Math.PI - (key === 'KeyA' ? 78 : -78)) < 0.001);
    step(1, key, 'KeyW');
  }
  assert.ok(vehicle.speed > 25);
  assert.equal(game.altitude, 30);
  assert.equal(game.modelRoll, 0);
  assert.equal(vehicle.heading, heading);
  assert.ok(!game.copterDodging && !game.evadesProjectiles());
  combat.projectileHit(12);
  assert.equal(game.playerHp, hp - 12);
});

test('only the last swing direction is blocked for three seconds after levelling out', () => {
  const { game, step, tap, twice } = flight();
  twice('KeyA');
  step(90);
  assert.ok(!game.copterDodging);
  twice('KeyA');
  assert.ok(!game.copterDodging);
  step(172);
  tap('KeyA'); // 179 ticks after levelling out
  assert.ok(!game.copterDodging);
  step(1);
  tap('KeyA');
  assert.ok(!game.copterDodging, 'the first tap also has to be fresh');
  step(4);
  tap('KeyA');
  assert.ok(game.copterDodging);
  step(90);
  twice('KeyD');
  assert.ok(game.copterDodging);
  step(90);
  twice('KeyA');
  assert.ok(game.copterDodging, 'alternating sides needs no delay');
});

test('opposite double taps chain at levelling out without turning the nose', () => {
  const { game, step, tap, twice } = flight();
  const heading = game.vehicle.heading;
  twice('KeyA');
  step(60);
  twice('KeyD');
  step(23, 'KeyD');
  assert.ok(game.copterDodging);
  assert.equal(game.modelRoll, 0);
  assert.equal(game.vehicle.heading, heading);
  step(45, 'KeyD');
  assert.ok(game.modelRoll < -1);
  // The next pair straddles the transition, with its first key still held.
  step(42);
  tap('KeyA');
  step(5, 'KeyA');
  assert.equal(game.vehicle.heading, heading);
  assert.ok(!game.copterDodging);
  tap('KeyA');
  assert.ok(game.copterDodging);
  step(45, 'KeyA');
  assert.ok(game.modelRoll > 1);
  assert.equal(game.vehicle.heading, heading);
});

test('touching down ends protection but does not reset the last direction', () => {
  const { game, step, twice } = flight(POLICE_COPTER_ID, 4);
  twice('KeyA');
  step(40, 'ShiftLeft');
  assert.ok(game.saucer.landed && !game.copterDodging);
  step(30, 'Space');
  assert.ok(game.saucer.airborne);
  twice('KeyA');
  assert.ok(!game.copterDodging);
  twice('KeyD');
  assert.ok(game.copterDodging);
});

test('an ordinary turn, the ground and the Hunter never give a dodge', () => {
  for (const { game, step, twice } of [flight(HUNTER_ID), flight(POLICE_COPTER_ID, 0)]) {
    twice('KeyD');
    step(45, 'KeyD');
    assert.ok(!game.copterDodging && Math.abs(game.modelRoll) < 0.45);
  }
  const { game, tap, step, twice } = flight();
  tap('KeyA');
  step(21, 'KeyA');
  tap('KeyA');
  tap('KeyD');
  assert.ok(!game.copterDodging && game.modelRoll < 0);
  twice('KeyA');
  assert.ok(game.copterDodging);
  game.fuel.empty = true;
  step(1);
  assert.ok(!game.copterDodging);
  for (const id of [POLICE_COPTER_ID, MECH_ID, '18']) assert.ok(game.canFightFires(id));
  assert.ok(!game.canFightFires(HUNTER_ID));
});

test('the right mouse button controls only the police water cannon, even with LMB held', t => {
  const { game } = flight();
  class Surface extends EventTarget {
    closest() { return null; }
    getBoundingClientRect() { return { left: 0, top: 0 }; }
  }
  globalThis.Element = Surface;
  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.window; delete globalThis.Element; });
  const surface = new Surface();
  Object.assign(game, { mapInspecting: () => false, updateAim() {}, aimHud() {}, aimingFire: true });
  game.bindPointerControls(surface, (target, type, listener) => target.addEventListener(type, listener));
  surface.dispatchEvent(Object.assign(new Event('mousedown'), { button: 2, buttons: 3, clientX: 50, clientY: 40 }));
  assert.ok(game.hunterMotion().water);
  window.dispatchEvent(Object.assign(new Event('mouseup'), { button: 2, buttons: 1 }));
  assert.ok(!game.hunterMotion().water && game.aimingFire);
});

test('water from the air moves parked and driven cars without a bumper collision with the pilot', () => {
  const { game } = flight();
  const traffic = new SharedTraffic({ layer: () => null });
  const body = id => ({ id, car: car('15'), controller: new VehicleController(here, 0) });
  const parked = body('parked'), driven = body('driven');
  traffic.parked.push(parked);
  traffic.driven.push({ bot: driven, deadAt: 0 });
  Object.assign(game, { trafficBots: [], sharedTraffic: traffic, hauler: {}, water: { resolve: (_, position) => ({ position }) } });
  game.ground.onBridgeDeck = () => false;
  for (const [id, n] of [['parked', -1], ['driven', 1]]) {
    game.combat.shotCar(id, { e: 1, n: 0 }, { e: 0, n }, 'water');
  }
  for (let i = 0; i < 60; i++) game.combat.resolveVehicleContacts(i * 1000 / 60, false);
  assert.ok(parked.controller.position[0] > here[0] && driven.position[0] > here[0]);
  assert.ok(parked.controller.heading < 0 && driven.heading > 0);
  assert.deepEqual(game.vehicle.position, here);
});

test('police helicopter has no texture payload and takes the same wanted jobs as the patrol cars', () => {
  const data = readFileSync(new URL('../public/models/mech/police-copter.glb', import.meta.url));
  const glb = JSON.parse(data.subarray(20, 20 + data.readUInt32LE(12)));
  assert.ok(!roadTraffic.some(c => c.id === copter.id));
  assert.equal(glb.images, undefined);
  assert.equal(glb.textures, undefined);
  assert.ok(glb.meshes.every(m => !('TEXCOORD_0' in m.primitives[0].attributes)));
  const bounty = id => GameEngine.prototype.canHuntBounty(id);
  assert.ok(bounty(copter.id) && bounty('09') && bounty('16'));
  assert.ok(!bounty('15'));
});

test('a station has a fixed flat roof or a clear yard, never a road, water or a tree', () => {
  const map = {
    roofAt: () => 21, groundAt: () => 2, roofSupportAt: () => 21,
    waterLevelAt: () => null, pavedAt: () => false, mapPropNear: () => false,
  };
  assert.deepEqual(policeStand(here, map), { position: here, heading: 0, roof: true });
  map.roofAt = (x, y) => metersBetween(here, [x, y]) < 8 ? 20 + 1e4 * (y - here[1]) : null;
  map.roofSupportAt = (p, r) => metersBetween(here, p) < 8 + r ? 24 : -Infinity;
  const yard = policeStand(here, map);
  assert.equal(yard.roof, false);
  assert.ok(metersBetween(here, yard.position) > 14);
  assert.deepEqual(policeStand(here, map), yard);
  for (const bad of [{ pavedAt: () => true }, { waterLevelAt: () => 3 }, { mapPropNear: () => true }])
    assert.equal(policeStand(here, { ...map, ...bad }), null);
});

test('boarding requires reaching the roof and cockpit, transfers height and spends the stand', () => {
  const host = {
    mode: 'roam', driving: true, onMission: () => false, garage: new Set(), altitude: 0,
    car: car('15'), fuel: new FuelTank(car('15').fuel), vehicle: new VehicleController(here, 0),
    renderVehicle: { reset() {} }, setCar(next) { this.car = next; }, say() {},
    map: { exaggeration: 1, world: { raycastBuildings: () => false } },
  };
  const shared = host.sharedTraffic = new SharedTraffic({
    myId: () => null, layer: () => null, vehicle: host.vehicle, altitude: () => host.altitude,
    lots: () => [], militaryStands: () => [], network: { kerbSpots: () => [] },
    policeStands: () => [{ id: 'precinct', position: here, heading: 1, altitude: 22 }],
  });
  const heist = new Heist(host);
  let chase;
  heist.startChase = stolen => { chase = stolen; };
  shared.park(1000);
  assert.equal(shared.parkedNear(here, 8), null);
  host.altitude = 21.5;
  host.map.world.raycastBuildings = () => true;
  heist.tryHijack(0.15);
  assert.equal(chase, undefined);
  host.map.world.raycastBuildings = () => false;
  heist.tryHijack(0.15);
  assert.equal(chase.carId, copter.id);
  assert.equal(host.altitude, 22);
  shared.park(5000);
  assert.equal(shared.parkedNear(here, 8), null);
});

test('a peer keeps both parked and pursuing helicopters at the reported altitude', () => {
  const traffic = new SharedTraffic({ roadAt: () => 2, vehicle: { position: here }, layer: () => null });
  traffic.receive('peer', [1, 0].map((pk, i) => ({
    id: 'peer:' + i, car: copter.id, p: here, h: 0, y: 25 + i * 30, pk, s: 0, hp: 1000,
  })));
  assert.deepEqual(traffic.follow(0.1, performance.now()).map(t => t.roadAltitude), [25, 55]);
});

function scenario(heist = false) {
  const host = {
    car: car('15'), vehicle: new VehicleController(here, 0), altitude: 10, playerHp: 1000, driving: true,
    mode: heist ? 'arena' : 'roam', crime: { heist: heist ? {} : null }, places: { civics: new Map() },
    trafficBots: [], targetScratch: [], say() {}, carShoots: () => true, mechLoadout: {},
    trafficNetwork: { revision: 1, route: () => [], nearest: at => ({ position: at }),
      randomAway: at => ({ id: 'outside', position: offsetPosition(at, 375, 0) }) },
    sharedTraffic: { trafficCar: id => car(id.startsWith('patrol') ? '09' : '15'), bots: () => [], mayFire: () => true },
    combatLayer: { playerFireIncidents: () => [], setTargets() {}, isTargetAlive: () => true },
    map: { exaggeration: 1, world: { roofSupportAt: () => 18 }, groundAt: () => 10, raycastBuildings: () => false },
  };
  host.combat = new Combat(host);
  const response = new EmergencyResponse(host);
  return { host, response, air: () => host.trafficBots.filter(b => b.car.id === copter.id) };
}

test('air support reacts to three distinct patrol losses, never chase duration or repeated hits', () => {
  for (const heist of [false, true]) {
    const { response, air } = scenario(heist);
    response.update(0);
    response.update(600_000);
    assert.equal(air().length, 0);
    for (const id of ['patrol1', 'patrol2', 'patrol2']) response.recordPlayerWreck(id, 601_000);
    response.update(601_000);
    assert.equal(air().length, 0);
    response.recordPlayerWreck('patrol3', 601_001);
    response.update(601_001);
    assert.equal(air().length, 1);
    for (let i = 4; i <= 8; i++) response.recordPlayerWreck('patrol' + i, 602_000);
    response.update(602_000);
    assert.equal(air().length, 1);
  }
});

test('widespread damage counts separate cars or burning houses and respects mission immunity', () => {
  const { host, response, air } = scenario();
  const fires = [];
  host.combatLayer.playerFireIncidents = () => fires;
  for (let i = 0; i < 5; i++) response.recordPlayerWreck('car' + i, 10);
  response.update(20);
  assert.equal(air().length, 0);
  response.recordPlayerWreck('car5', 30);
  response.update(31);
  assert.equal(air().length, 1);
  response.reset();
  host.trafficBots = [];
  response.beginCombatQuiet(100);
  const fire = (house, started) => ({ house, started, windows: 5, pane: { at: here } });
  fires.push(...[1, 2, 3].map(n => fire(n, 200)));
  response.update(300);
  response.endCombatQuiet(400);
  response.update(1200);
  assert.equal(air().length, 0);
  fires.push(fire(4, 1250), fire(5, 1250));
  response.update(2000);
  assert.equal(air().length, 0);
  fires.push(fire(6, 2200));
  response.update(3000);
  assert.equal(air().length, 1);
});

test('the patrol flies above roofs, closes to firing range and holds fire behind buildings', () => {
  const { host, response, air } = scenario();
  for (const id of ['patrol1', 'patrol2', 'patrol3']) response.recordPlayerWreck(id, 1);
  response.update(2);
  const [pilot] = air();
  const driver = new MissionBotDriver(host);
  assert.ok(metersBetween(pilot.position, here) > 300);
  host.map.world.roofSupportAt = () => 84;
  for (let tick = 0; tick < 1200; tick++) driver.step(tick * 1000 / 60, () => false);
  assert.ok(pilot.roadAltitude >= 100);
  const distance = metersBetween(pilot.position, here);
  assert.ok(distance > 45 && distance < 70);
  let shots = 0;
  host.combatLayer.enemyShot = () => { shots++; return false; };
  host.map.raycastBuildings = (_p, from) => { assert.ok(from > 100); return true; };
  for (let t = 20_000; t < 24_000; t += 150) host.combat.updateHunterGuns(t);
  assert.equal(shots, 0);
  host.map.raycastBuildings = () => false;
  for (let t = 24_000; t < 26_000; t += 150) host.combat.updateHunterGuns(t);
  assert.ok(shots > 0);
});

test('every helicopter has the shapes of the first and paint of its own', async () => {
  const { buildPoliceCopter } = await import('../src/rendering/mech/policeCopter.ts');
  const [first, second] = [buildPoliceCopter('#123'), buildPoliceCopter('#123')].map(model => {
    const parts = [];
    model.root.traverse(o => { if (o.isMesh && o.userData.shared) parts.push(o); });
    return parts;
  });
  assert.ok(first.length > 8);
  assert.deepEqual(first.map(o => o.geometry), second.map(o => o.geometry));
  assert.ok(first.every((o, i) => o.material !== second[i].material && o.material.type === second[i].material.type && o.parent.name === second[i].parent.name));
});
