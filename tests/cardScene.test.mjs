import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

const { cardControls, cardPose } = await import('../src/components/cardControls.ts');
const { measureCar, viewOf, frameCamera, cardFrame, cardSceneReady, programsReady } = await import('../src/components/cardScene.ts');
const { cardPlace, nightCard, SCENERY_DISTANCE } = await import('../src/components/cardPlace.ts');
const { cardFire } = await import('../src/components/cardFire.ts');
const { cars } = await import('../src/config/vehicle.config.ts');
const { writeCarPose } = await import('../src/game/save.ts');

test('album numbers cover every vehicle once, with Haval, Note and Hellcat closing the ordinary series', async () => {
  const { cardSeries, cardNumber, compareCards, dealershipCars, SERVICE_IDS } = await import('../src/config/vehicle.config.ts');
  const ids = cardSeries.flatMap(series => series.ids);
  assert.deepEqual([...cars].sort(compareCards).map(car => car.id), ids);
  assert.deepEqual(ids.map(id => cardNumber({ id })), cars.map((_, i) => i + 1));
  const service = cardSeries.findIndex(series => series.title === 'album.service');
  assert.equal(cardSeries[service - 1].title, 'album.ordinary');
  assert.deepEqual(cardSeries[service - 1].ids, dealershipCars.map(car => car.id));
  const { POLICE_COPTER_ID, BATTLE_TANK_ID, MECH_ID, TANK_ID, HUNTER_ID, DINO_ID, WORM_ID, DRAGON_ID } = await import('../src/game/mech/MechSpec.ts');
  const { FIGHTER_ID } = await import('../src/game/Fighter.ts');
  const { SPIDER_ID, LIZARD_ID } = await import('../src/game/Spider.ts');
  const { SAUCER_ID } = await import('../src/game/Saucer.ts');
  assert.deepEqual(new Set(cardSeries[service].ids), new Set([...SERVICE_IDS, POLICE_COPTER_ID]));
  assert.deepEqual(cardSeries[service].ids.slice(0, 3), ['09', '16', POLICE_COPTER_ID]);
  assert.deepEqual(cardSeries[service - 1].ids.slice(-3), ['41', '43', '44']);
  assert.deepEqual(cardSeries.slice(service + 1), [
    { title: 'album.military', ids: [FIGHTER_ID, BATTLE_TANK_ID] },
    { title: 'album.future', ids: [MECH_ID, TANK_ID, HUNTER_ID] },
    { title: 'album.space', ids: [SPIDER_ID, LIZARD_ID, DINO_ID, WORM_ID, DRAGON_ID, SAUCER_ID] },
  ]);
});

test('only the walker, tracked tank and Hunter get night cards', () => {
  assert.deepEqual(cars.filter(c => nightCard(c.id)).map(c => c.id).sort(), ['30', '34', '40']);
});

function mockCanvas(t) {
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    getImageData: () => ({ data: new Uint8ClampedArray(512 * 512 * 4) }), putImageData() {},
  }) }) };
  t.after(() => { delete globalThis.document; });
}

test('the volley follows the gun sockets, lasts one burst and leaves the cached model clean', t => {
  mockCanvas(t);
  const pivot = new THREE.Group();
  const guns = ['muzzle-laser', 'muzzle-mg', 'muzzle-rocket'].map(name => {
    const gun = new THREE.Object3D();
    gun.name = name;
    pivot.add(gun);
    return gun;
  });
  const fire = cardFire(pivot, 5);
  const bolts = guns.slice(0, 2).map(gun => gun.children[0].children.find(child => child.isGroup));
  assert.equal(guns[2].children.length, 0);
  fire.draw(75);
  assert.deepEqual(bolts.map(b => b.visible), [true, false]);
  fire.draw(485);
  assert.deepEqual(bolts.map(b => b.visible), [false, true]);
  fire.draw(1100);
  assert.ok(bolts.every(b => !b.visible));
  fire.draw();
  assert.deepEqual(bolts.map(b => b.visible), [true, false]);
  fire.dispose();
  assert.ok(guns.every(g => g.children.length === 0));
});

test('dragging a card turns the car or the location independently and never scrolls the page', t => {
  const win = Object.assign(new EventTarget(), { setTimeout });
  Object.defineProperty(globalThis, 'window', { value: win, configurable: true });
  t.after(() => { delete globalThis.window; });
  const el = Object.assign(new EventTarget(), {
    style: {}, setPointerCapture() {}, hasPointerCapture() { return false; },
    getBoundingClientRect() { return { width: 400, height: 200 }; },
  });
  const send = (type, options = {}) => el.dispatchEvent(Object.assign(new Event(type, { cancelable: true }),
    { pointerId: 1, clientX: 0, clientY: 0 }, options));
  const pose = cardPose('15', 'test');
  const { turn, elevation } = pose;
  let commits = 0;
  const controls = cardControls(el, () => pose, () => {}, () => commits++);
  t.after(() => controls.dispose());
  assert.equal(send('pointerdown', { button: 1 }), false);
  send('pointermove', { clientX: 120 });
  send('pointerup');
  assert.equal(pose.sceneTurn, 1.2);
  assert.equal(pose.turn, turn);
  send('pointerdown', { button: 0 });
  send('pointermove', { clientX: -45, clientY: 8 });
  win.dispatchEvent(new Event('blur'));
  send('pointermove', { clientX: -90 });
  assert.equal(pose.turn, turn - 0.45);
  assert.ok(pose.elevation > elevation);
  assert.equal(pose.sceneTurn, 1.2);
  assert.equal(controls.dragging, false);
  send('pointerdown', { button: 2 });
  send('pointermove', { clientX: 20, clientY: 10 });
  send('pointerup');
  assert.deepEqual(pose.pan, { x: 0.05, y: -0.05 });
  assert.equal(send('wheel', { deltaY: 250 }), false);
  assert.equal(pose.zoom, 1.5);
  controls.finish();
  assert.equal(commits, 4);
});

test('older poses keep their angles and a new scene angle belongs to just one vehicle', t => {
  let value;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => value, setItem: (_, v) => { value = v; },
  } });
  t.after(() => { delete globalThis.localStorage; });
  const old = { turn: 1.5, elevation: 0.3, zoom: 1.1, view: { x: 0, y: 0, w: 2, h: 1 } };
  writeCarPose('15', old);
  assert.equal(cardPose('15').turn, old.turn);
  assert.equal(cardPose('15').sceneTurn, 0);
  writeCarPose('15', { ...old, sceneTurn: -1.25 });
  writeCarPose('22', { ...old, sceneTurn: 'bad' });
  assert.equal(cardPose('15').sceneTurn, -1.25);
  assert.equal(cardPose('22').sceneTurn, 0);
  assert.equal(cardPose('15', 'dealer').sceneTurn, 0);
});

test('the dragon stands on all four feet with its tail on dry sand through a full turn', async t => {
  const { DRAGON_ID } = await import('../src/game/mech/MechSpec.ts');
  const { loadCar, disposeObject } = await import('../src/rendering/vehicleLayer/carModel.ts');
  const model = await loadCar(cars.find(car => car.id === DRAGON_ID));
  t.after(() => disposeObject(model));
  const fit = measureCar(model);
  const floor = fit.y + fit.foot.floor;
  const feet = model.getObjectsByProperty('name', 'dragon-foot');
  assert.equal(feet.length, 4);
  for (const foot of feet) {
    const sole = new THREE.Box3().setFromObject(foot, true).min.y;
    assert.ok(Math.abs(sole - floor) < 0.01 * model.scale.y, `sole ${sole}, floor ${floor}`);
  }
  const tail = new THREE.Box3().setFromObject(model.getObjectByName('dragon-tail'), true);
  assert.ok(tail.min.y >= floor && tail.min.y - floor < 0.05 * model.scale.y);

  mockCanvas(t);
  const place = cardPlace(DRAGON_ID);
  t.after(() => place.dispose());
  const ocean = place.world.getObjectByName('ocean');
  assert.ok(ocean);
  const shore = new THREE.Box3().setFromObject(ocean).max.z;
  assert.ok(shore < -fit.reach * SCENERY_DISTANCE / fit.distance);
});

test('the perspective frame fits both ends of a long vehicle through a full turn', () => {
  const model = new THREE.Mesh(new THREE.BoxGeometry(2.5, 3.8, 11));
  model.position.y = 1.9;
  const fit = measureCar(model);
  const camera = new THREE.PerspectiveCamera();
  const axis = new THREE.Vector3(0, 1, 0);
  for (const elevation of [0.01, 0.14, 0.86]) for (let i = 0; i < 32; i++) {
    const turn = Math.PI * i / 16;
    const view = viewOf(fit, turn, elevation);
    frameCamera(camera, fit, elevation, cardFrame(view, 1.65, 1));
    camera.updateMatrixWorld();
    for (let k = 0; k < fit.points.length; k += 3) {
      const p = new THREE.Vector3().fromArray(fit.points, k).applyAxisAngle(axis, turn);
      p.y += fit.y;
      p.project(camera);
      assert.ok(Math.abs(p.x) < 1 && Math.abs(p.y) < 1 && Math.abs(p.z) < 1);
    }
  }
});

test('a card asks for all its shaders at once and waits for them without holding the page', async () => {
  const asked = [], linked = new Set();
  const program = name => ({ usedTimes: 1, isReady: () => linked.has(name) });
  const programs = { street: program('street'), car: program('car'), glass: program('glass') };
  let target = 'before';
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget(next) { target = next; },
    compile(object, camera, scene) { asked.push([object, scene, target]); return new Set(object.materials); },
    properties: { get: material => ({ currentProgram: programs[material] }) },
  };
  const world = { materials: ['street'] }, scene = { materials: ['car', 'glass', 'unused'] }, scenery = {};
  let shown = false;
  const ready = cardSceneReady({ place: { world }, lens: {}, scenery }, renderer, scene, {}).then(() => { shown = true; });
  // the street is linked as it is drawn, into its own target, the car for the canvas
  assert.deepEqual(asked, [[world, world, scenery], [scene, scene, null]]);
  assert.equal(target, 'before', 'the target is put back');
  linked.add('street').add('car');
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(shown, false, 'the glass is still linking, and the page ran on meanwhile');
  linked.add('glass');
  await ready;
  assert.equal(shown, true);
  // a card closed meanwhile is not waited for
  await programsReady([program('never')], () => true);
});
