import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
const { cars } = await import('../src/config/vehicle.config.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { Combat } = await import('../src/game/Combat.ts');
const { POLICE_COPTER_ID } = await import('../src/game/mech/MechSpec.ts');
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
