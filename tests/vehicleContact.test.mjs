import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
const { cars } = await import('../src/config/vehicle.config.ts');
const { Combat } = await import('../src/game/Combat.ts');
const { Ground } = await import('../src/game/Ground.ts');
const { VehicleController, offsetPosition, resolveVehicleCollision } = await import('../src/game/VehicleController.ts');
const { eastNorth, metersBetween } = await import('../src/game/meters.ts');
const { contactOverlap, groundBoxes, isLorry, recoil, resolveContact, tipsTrain } = await import('../src/game/vehicleContact.ts');
const { vehicleLayer } = await import('../src/rendering/VehicleLayer.ts');
const { DINO_ID, DRAGON_ID, MECH_ID, WORM_ID, TANK_ID } = await import('../src/game/mech/MechSpec.ts');
const { FIGHTER_ID } = await import('../src/game/Fighter.ts');
const { LIZARD_ID, SPIDER_ID } = await import('../src/game/Spider.ts');

const car = id => cars.find(entry => entry.id === id);
const beetle = car('15'), golf = car('25'), bus = car('19'), fireTruck = car('18');
const here = [0, 0];
const driver = (id, spec, north, speed = 0, heading = 0, east = 0) => {
  const controller = new VehicleController(offsetPosition(here, east, north), heading);
  controller.speed = speed;
  return { id, car: spec, controller };
};

function contacts(player, parked = [], layer = undefined, blocked = () => false) {
  const hits = [], traffic = [];
  const game = {
    car: player.car, vehicle: player.controller, altitude: 0, hauler: {}, trafficBots: [], crime: { ramParked() {} }, driving: true,
    sharedTraffic: { drivenBodies: () => [], parkedBodies: () => parked }, audio: { crash() {} }, combatLayer: layer,
    map: { groundAt: () => 0 }, collisions: { blocked }, ground: { onBridgeDeck: () => false, wheelTargets: {} },
    water: { resolve: (_, next) => ({ position: next, stopped: false }) },
    players: { hitTraffic: (id, damage) => traffic.push([id, damage]) },
  };
  const combat = new Combat(game);
  combat.damagePlayer = amount => hits.push(amount);
  combat.provoke = () => {};
  return { combat, game, hits, traffic };
}
const step = (player, combat, i) => {
  const { controller } = player;
  controller.position = offsetPosition(controller.position, Math.sin(controller.heading) * controller.speed / 60, Math.cos(controller.heading) * controller.speed / 60);
  combat.resolveVehicleContacts(1000 + i * 1000 / 60);
};

test('a fast hatchback does not budge a tank, a bus or a fire truck: it is thrown back and takes the blow', () => {
  for (const heavy of [car(TANK_ID), bus, fireTruck]) {
    const player = driver('player', beetle, 0, 30), parked = driver('heavy', heavy, heavy.length / 2 + 3);
    const stood = parked.controller.position;
    const { combat, hits } = contacts(player, [parked]);
    for (let i = 0; i < 60; i++) step(player, combat, i);
    assert.deepEqual(parked.controller.position, stood, heavy.name);
    assert.ok(player.controller.speed <= 0 && player.controller.speed > -8, `${heavy.name}: ${player.controller.speed}`);
    assert.ok(hits.length >= 1 && hits[0] >= 30, `${heavy.name}: ${hits}`);
  }
});

test('held against a bus with the gas down, a car takes the blow, a tap as it rolls back on, and no more', () => {
  const player = driver('player', golf, 0, 15), parked = driver('bus', bus, 9);
  const { combat, hits } = contacts(player, [parked]);
  for (let i = 0; i < 60 * 6; i++) {
    player.controller.speed = Math.min(15, player.controller.speed + 7 / 60);
    step(player, combat, i);
  }
  assert.ok(hits.length <= 2 && hits[0] > 5 && (hits[1] ?? 0) <= 5, `${hits}`);
});

test('a heavy one drives through a light car without losing its way, and equal cars behave as before', () => {
  const player = driver('player', bus, 0, 15), light = driver('light', beetle, 8);
  const { combat, hits } = contacts(player, [light]);
  for (let i = 0; i < 30; i++) step(player, combat, i);
  assert.ok(player.controller.speed > 13 && !hits.length);
  assert.ok(eastNorth(here, light.controller.position).north > 9);
  const body = (north, speed, mass) => ({ position: offsetPosition(here, 0, north), heading: 0, speed, length: 4.2, mass });
  assert.equal(resolveVehicleCollision(body(0, 20, 960), body(3, 5, 1300)).slower, 'b');
  assert.equal(resolveVehicleCollision(body(0, 20, 960), body(3, 5, 12000)).slower, 'a');
  assert.equal(resolveVehicleCollision(body(0, 20), body(3, 5)).slower, 'b');
});

test('a glancing touch on something heavy costs little, being rammed by it throws us along', () => {
  const light = { heading: 0, speed: 20 };
  recoil(light, { heading: 0, speed: 0 }, [Math.sin(1.4), Math.cos(1.4)]);
  assert.ok(light.speed > 19);
  const standing = { heading: 0, speed: 0 };
  assert.equal(Math.round(recoil(standing, { heading: 0, speed: 20 }, [0, -1])), 20);
  assert.ok(standing.speed > 20);
});

test('a jet is as wide as its wings, the wings leave room under the nose', () => {
  const at = (east, north) => contactOverlap({ position: offsetPosition(here, east, north), heading: 0, speed: 0, boxes: groundBoxes(golf) },
    { position: here, heading: 0, speed: 0, boxes: groundBoxes(car(FIGHTER_ID)) });
  assert.ok(at(4.5, -2), 'the wing');
  assert.equal(at(4.5, 5), null, 'beside the nose');
  assert.ok(at(0, 5), 'the nose');
  for (const id of [SPIDER_ID, LIZARD_ID, DINO_ID, DRAGON_ID, WORM_ID]) {
    for (const box of groundBoxes(car(id))) assert.ok(box.width > 1.5 && box.length < car(id).length, id);
  }
  const hit = resolveContact({ position: offsetPosition(here, 4.5, -2), heading: 0, speed: 0, mass: golf.mass, boxes: groundBoxes(golf) },
    { position: here, heading: 0, speed: 0, mass: 13000, boxes: groundBoxes(car(FIGHTER_ID)) });
  assert.equal(hit.slower, 'a');
  assert.deepEqual(hit.b, here);
});

test('lorries are told by weight, and only something heavy on the move tips a train', () => {
  assert.ok(isLorry(fireTruck) && isLorry(bus) && !isLorry(golf));
  assert.ok(tipsTrain(fireTruck, 10) && !tipsTrain(fireTruck, 0) && !tipsTrain(car('03'), 20) && tipsTrain(car(DRAGON_ID), 0));
});

test('a train carries off a car standing on the rails and drives on', () => {
  const pose = { trainId: 't', index: 0, kind: 'rail', reversed: false, front: offsetPosition(here, -8, 0), back: offsetPosition(here, -28, 0) };
  const game = { altitude: 0, map: { groundAt: () => 0 }, trainTraffic: { poses: () => [pose], speedOf: () => 25, act: () => true } };
  const ground = new Ground(game);
  const controller = new VehicleController(here, 0);
  let worst = 0;
  for (let i = 0; i < 60; i++) {
    pose.front = offsetPosition(pose.front, 25 / 60, 0);
    pose.back = offsetPosition(pose.back, 25 / 60, 0);
    worst = Math.max(worst, ground.trainStrike(controller, 0, golf));
  }
  const moved = eastNorth(here, controller.position);
  assert.ok(worst > 20, `struck at ${worst}`);
  assert.ok(moved.east > 10, `carried ${moved.east}`);
});

// ---- the layer: what stands and lies round us -------------------------------
function scene(t, player, targets) {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  t.after(() => { globalThis.document = savedDocument; });
  const clock = { now: 1000 };
  t.mock.method(performance, 'now', () => clock.now);
  const layer = vehicleLayer(car(MECH_ID), player.controller, () => 0, () => 0, () => 0, () => {});
  layer.fuse();
  layer.onAdd({ prepareTrafficBuffers() {}, project: () => ({ x: 0, y: 0, z: 2 }), getCanvas: () => ({ clientWidth: 1, clientHeight: 1 }), groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', triggerRepaint() {}, prepareObject() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000, world: { raycastBuildings: () => null, roofAt: () => null } });
  layer.setRoofs(() => null);
  layer.setTargets(targets);
  const render = (frames, ms = 40) => {
    for (let i = 0; i < frames; i++, clock.now += ms) layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
  };
  return { layer, render, clock };
}

for (const id of [DINO_ID, SPIDER_ID, WORM_ID]) test(`${car(id).name}: met where its body is, alive and dead, whichever way we look`, t => {
  const beast = { id: 'beast', position: offsetPosition(here, 30, 60), heading: 0.7, car: car(id), driver: 'Beast', speed: 0, battle: { team: 'blue', altitude: 0, aim: null } };
  const player = driver('player', golf, 0);
  const { layer, render } = scene(t, player, [beast]);
  render(8);
  const seen = heading => {
    player.controller.heading = heading;
    render(3);
    const [thing] = layer.obstaclesNear(beast.position, 10, () => false);
    return thing;
  };
  const spots = thing => {
    const probe = { heading: 0, speed: 0, boxes: [{ along: 0, side: 0, length: 1, width: 1 }] };
    let out = '';
    for (let e = -60; e <= 60; e += 2) for (let n = -60; n <= 60; n += 2) {
      out += contactOverlap({ ...probe, position: offsetPosition(beast.position, e, n) }, thing, box => box.bottom < 1.8 && box.top > 0.35) ? '1' : '0';
    }
    return out;
  };
  const alive = seen(0);
  assert.ok(alive && !alive.wreck && alive.boxes.length);
  const first = spots(alive);
  assert.ok(first.includes('1') && first.includes('0'));
  // the footprint is the beast's own: turning our car round does not move it
  const turned = spots(seen(2));
  const differ = [...first].filter((bit, i) => bit !== turned[i]).length;
  assert.ok(differ <= 30, `${differ} spots moved as we turned`);
  layer.setTargetHp('beast', 0);
  layer.setExtraTargets([beast]);
  render(300);
  const dead = seen(1);
  assert.ok(dead?.wreck, 'the wreck is met');
  assert.ok([...spots(dead)].filter(bit => bit === '1').length >= 3, 'it lies on the ground');
});

test('we do not drive through a fallen T-rex', t => {
  const at = offsetPosition(here, 0, 90);
  const player = driver('player', golf, 0);
  const { layer, render } = scene(t, player, [{ id: 'rex', position: at, heading: 0, car: car(DINO_ID), driver: 'Rex', speed: 0, battle: { team: 'blue', altitude: 0, aim: null } }]);
  render(8);
  layer.setTargetHp('rex', 0);
  render(300);
  let stopped = 0;
  for (let east = -10; east <= 10; east += 5) {
    const run = driver('player', golf, 0, 25, 0, east);
    const { combat } = contacts(run, [], layer);
    for (let i = 0; i < 60 * 8; i++) {
      run.controller.speed = Math.min(25, run.controller.speed + 0.2);
      step(run, combat, i);
    }
    if (eastNorth(here, run.controller.position).north < 130) stopped++;
  }
  assert.ok(stopped >= 4, `${5 - stopped} of 5 runs went through the body`);
});

test('a car wreck is shoved ahead by a car, a bus wreck stops it', t => {
  for (const [wreck, moves] of [[golf, true], [bus, false]]) {
    const player = driver('player', golf, 0, 20), at = offsetPosition(here, 0, 12);
    const thing = { id: 'wreck', car: wreck, position: at, heading: 0.3, speed: 0, altitude: 0, wreck: true, shared: false, boxes: groundBoxes(wreck) };
    const layer = { isTargetAlive: () => true, obstaclesNear: () => [thing], pushWreck: (_, next) => { thing.position = next; } };
    const { combat, hits } = contacts(player, [], layer);
    for (let i = 0; i < 90; i++) step(player, combat, i);
    const pushed = metersBetween(at, thing.position);
    assert.equal(pushed > 2, moves, `${wreck.name} moved ${pushed} m`);
    assert.equal(hits.length > 0, !moves);
    assert.ok(moves ? player.controller.speed >= 0 && player.controller.speed < 12 : player.controller.speed <= 0, `${player.controller.speed}`);
  }
});

test("another player's traffic is a solid box, and its owner is told of the knock", () => {
  const player = driver('player', golf, 0, 20);
  const thing = { id: 'b:1', car: golf, position: offsetPosition(here, 0, 12), heading: 0, speed: 0, altitude: 0, wreck: false, shared: true, boxes: groundBoxes(golf) };
  const { combat, traffic, hits } = contacts(player, [], { isTargetAlive: () => true, obstaclesNear: () => [thing], pushWreck() { assert.fail(); } });
  for (let i = 0; i < 60; i++) step(player, combat, i);
  assert.ok(eastNorth(here, player.controller.position).north < 9);
  assert.equal(traffic.length, 1);
  assert.equal(hits.length, 1);
});
