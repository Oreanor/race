import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

const { vehicleLayer } = await import('../src/rendering/VehicleLayer.ts');
const { Combat } = await import('../src/game/Combat.ts');
const { Missions } = await import('../src/game/events/Missions.ts');
const { PurgatoryChase, PurgatoryRun } = await import('../src/game/events/PurgatoryChase.ts');
const { cars } = await import('../src/config/vehicle.config.ts');
const { DRAGON_ID } = await import('../src/game/mech/MechSpec.ts');
const { SPIDER_ID } = await import('../src/game/Spider.ts');
const { VehicleController, offsetPosition } = await import('../src/game/VehicleController.ts');
const { modelFloor } = await import('../src/rendering/vehicleLayer/modelFloor.ts');

function dragonScene(t, clock, player, vehicle, height = 0) {
  const savedDocument = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {}, clip() {},
  }) }) };
  t.mock.method(performance, 'now', clock);
  t.after(() => {
    layer.onRemove();
    if (savedDocument === undefined) delete globalThis.document;
    else globalThis.document = savedDocument;
  });
  const layer = vehicleLayer(player, vehicle, () => height, () => 0, () => 0, () => {});
  layer.fuse();
  layer.onAdd({
    groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', triggerRepaint() {},
    async prepareObject() {}, prepareTrafficBuffers() {}, shadowSun: () => ({ dir: [0, 1, 0], share: 0 }), castMovingShadow: () => 0, sightRange: () => 2000,
    world: { roofAt: () => null, scorchTrees() {}, raycastBuildings: () => null },
    getCenter: () => ({ lng: 0, lat: 0 }), getPitch: () => 40, getBearing: () => 0, getZoom: () => 19,
    viewSize: () => ({ width: 1440, height: 900 }),
  });
  const render = () => layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
  return { layer, render };
}

for (const altitude of [0, 180]) test(`dragon at ${altitude} m lands and breaks up before victory`, t => {
  let now = 1000, impacts = 0, bursts = 0;
  const here = [0, 0], position = offsetPosition(here, altitude ? 50 : -50, 380);
  const player = cars.find(car => car.id === SPIDER_ID), car = cars.find(car => car.id === DRAGON_ID);
  const { layer, render } = dragonScene(t, () => now, player, new VehicleController(here, 0));
  const bot = { id: 'boss', position, heading: 0, car, driver: 'Dragon',
    city: { altitude, pitch: 0, flying: altitude ? { bank: 0.3, east: 40, north: 0 } : undefined } };
  layer.setTargets([bot]);
  for (let i = 0; i < 35; i++) { now += 50; render(); }
  layer.onDragonTouchdown = () => impacts++;
  const cues = [];
  layer.onTargetDestroyed = (_id, _position, _reward, duration) => cues.push(['roar', duration]);
  layer.onDragonFarewell = () => cues.push(['voice', now]);
  layer.onShot = kind => { if (kind === 'dragonDeathBlast') { bursts++; cues.push(['blast', now]); } };
  const mission = new Missions({ combatLayer: layer, driving: true });
  mission.raiderInvasion = { variant: 'dragon', units: [{ bot }] };
  const end = t.mock.method(mission, 'endInvasion', () => {});
  layer.setTargetHp(bot.id, 0);
  assert.equal(layer.isTargetAlive(bot.id), false);
  now += 15000; // no render frames during a pause
  mission.updateEvents();
  assert.equal(end.mock.callCount(), 0);
  const chest = layer.scene.getObjectByName('dragon-chest');
  const root = chest.parent;
  let frames = 0, split = false;
  while (layer.playingDeath(bot.id) && frames < 110) {
    mission.updateEvents();
    assert.equal(end.mock.callCount(), 0);
    now += 100;
    render();
    frames++;
    if (altitude && frames === 10) {
      assert.ok(root.parent.position.y > 0 && root.parent.position.y < altitude);
      assert.ok(Math.abs(root.parent.position.x + 80) < 0.1, 'keeps sideways momentum during descent');
      assert.equal(impacts, 0);
      assert.ok(Math.abs(chest.rotation.x) < 0.2);
    }
    if (frames === (altitude ? 39 : 19)) {
      assert.equal(impacts, 1);
      assert.equal(bursts, 0);
      assert.ok(Math.abs(chest.rotation.z) > 0.8);
      for (const part of [...root.getObjectsByProperty('name', 'dragon-head'), ...root.getObjectsByProperty('name', 'dragon-foot')]) {
        const clearance = modelFloor(part, true, root);
        assert.ok(clearance >= -0.02 && clearance < 0.2, part.name + ' ' + clearance);
      }
    }
    if (frames === (altitude ? 51 : 31)) {
      const bundles = root.getObjectsByProperty('name', 'dragon-light-bundle');
      assert.equal(bundles.length, 10);
      const normals = [];
      for (const bundle of bundles) {
        assert.ok(bundle.position.equals(bundles[0].position));
        const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(bundle.quaternion);
        for (const other of normals) assert.ok(normal.angleTo(other) > THREE.MathUtils.degToRad(40), 'separated beams');
        normals.push(normal);
        for (const ray of bundle.children) {
          assert.ok(ray.visible && ray.scale.y > 0);
          const direction = new THREE.Vector3(0, 1, 0).applyQuaternion(ray.quaternion);
          assert.ok(direction.dot(ray.position.clone().normalize()) > 0.999, 'emanates radially');
          assert.ok(direction.applyQuaternion(bundle.quaternion).y > 0, 'above ground');
        }
      }
    }
    if (chest.parent !== root) split = true;
  }
  assert.ok(split);
  assert.equal(impacts, 1);
  assert.equal(bursts, 1);
  assert.deepEqual(cues.map(([name]) => name), ['roar', 'voice', 'blast']);
  assert.equal(cues[0][1], altitude ? 3.65 : 1.65);
  assert.ok(Math.abs(cues[2][1] - cues[1][1] - 1260) <= 100);
  mission.updateEvents();
  assert.equal(end.mock.callCount(), 1);
  assert.deepEqual(end.mock.calls[0].arguments, [true]);
  layer.setTargets([]);
  now += 3000;
  layer.setExtraTargets([]);
  render();
  assert.ok(root.parent.visible);
  const pieces = root.getObjectsByProperty('name', 'dragon-debris');
  assert.ok(pieces.length > 10);
  for (const piece of pieces) {
    assert.equal(piece.scale.x, 1);
    assert.ok(Math.abs(modelFloor(piece, true, root)) < 0.01, piece.children[0].name);
  }
  now += 16000;
  layer.setExtraTargets([]);
  assert.equal(layer.scene.getObjectByName('dragon-debris'), undefined);
});

for (const altitude of [0, 180]) test(`Purgatory waits for the player's roar, farewell and blast from ${altitude} m`, t => {
  let now = 1000;
  const car = cars.find(car => car.id === DRAGON_ID);
  const vehicle = new VehicleController([0, 0], 0);
  const { layer, render } = dragonScene(t, () => now, car, vehicle, altitude);
  const cues = [];
  const game = {
    car, vehicle, combatLayer: layer, driving: true, fighterAirborne: () => false,
    purgatory: new PurgatoryRun('test', { money: 0 }), map: { world: {} }, hauler: { release() {} },
    playerHp: 1, playerMaxHp: car.maxHp, shieldAbsorbs: () => false, crime: {},
    audio: {
      dragonRoar: (_, seconds) => cues.push(['roar', seconds]),
      explosion: () => cues.push(['blast', now]), fightMusic() {},
    },
    onEventResult: result => cues.push([result.kind, now]),
  };
  game.board = new Missions(game);
  game.board.chase = new PurgatoryChase();
  game.board.raiderInvasion = { variant: 'purgatory' };
  game.combat = new Combat(game);
  layer.onTargetDestroyed = () => assert.fail('the player is not a kill');
  layer.onDragonFarewell = () => cues.push(['voice', now]);
  layer.onShot = kind => { if (kind === 'dragonDeathBlast') game.audio.explosion(); };
  render();
  game.combat.damagePlayer(1);
  assert.deepEqual(cues, [['roar', altitude ? 3.65 : 1.65]]);
  if (altitude) now += 16000; // also cover pausing mid-fall with no animation frames
  for (let frame = 0; frame < 100; frame++) {
    layer.setExtraTargets([]);
    game.combat.updateDeath(now);
    game.board.updateEvents();
    render();
    now += 100;
  }
  assert.deepEqual(cues.map(([name]) => name), ['roar', 'voice', 'blast', 'purgatory']);
  assert.ok(Math.abs(cues[2][1] - cues[1][1] - 1260) <= 100);
  assert.ok(cues[3][1] > cues[2][1]);
  assert.equal(game.combat.dying, false);
});
