import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { modelDeadline, StartupVehicles } from '../src/rendering/startupVehicles.ts';

const { loadCar, loadFarCar, retryFailedModel, carDetail, showsNear, showsFar, NearCarBudget } = await import('../src/rendering/vehicleLayer/carModel.ts');
const { holdStartup, startupAssetsReady } = await import('../src/rendering/startupAssets.ts');
const { ThreeMap } = await import('../src/world3d/map/ThreeMap.ts');
const { FlightResolution } = await import('../src/world3d/perf/FlightResolution.ts');
const turn = () => new Promise(resolve => setImmediate(resolve));
const mockModel = () => ({scene:new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial()))});

function tab(t, hidden = false) {
  const page = globalThis.document = Object.assign(new EventTarget(), { hidden });
  t.after(() => { delete globalThis.document; });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return {
    advance(ms) { now += ms; t.mock.timers.tick(ms); },
    hide(value) { page.hidden = value; page.dispatchEvent(new Event('visibilitychange')); },
    listeners: () => getEventListeners(page, 'visibilitychange').length,
  };
}

test('a minute in a hidden tab resumes the same GPU upload on the next frames', async t => {
  const { advance, hide, listeners } = tab(t);
  const frames = [];
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  let ready = false, uploads = 0, attempts = 0;
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    renderer: {
      getRenderTarget() {}, setRenderTarget() {},
      compile: () => new Set([new THREE.MeshBasicMaterial({map:new THREE.DataTexture()})]),
      initTexture() { uploads++; },
      properties: { get: () => ({currentProgram:{isReady:() => ready}}) },
    },
  });
  const controller = new AbortController();
  const work = new StartupVehicles().run('Time Machine', 'gpu', () => {
    attempts++;
    return modelDeadline(map.prepareObject(new THREE.Group(), controller.signal), () => controller.abort());
  });
  advance(4300);
  hide(true);
  advance(60_000);
  assert.equal(controller.signal.aborted, false);
  assert.equal(uploads, 0);
  hide(false);
  ready = true;
  frames.shift()();
  await turn();
  assert.equal(uploads, 1);
  frames.shift()();
  await work;
  assert.equal(attempts, 1);
  assert.equal(listeners(), 0);
  advance(60_000);
  assert.equal(controller.signal.aborted, false);
});

test('a model started hidden keeps only its remaining visible time across repeated switches', async t => {
  const { advance, hide, listeners } = tab(t, true);
  let aborted = 0;
  const hung = modelDeadline(new Promise(() => {}), () => aborted++);
  const timeout = assert.rejects(hung, /timed out/);
  advance(90_000);
  hide(false);
  advance(13_000);
  hide(true);
  advance(60_000);
  hide(false);
  advance(16_999);
  assert.equal(aborted, 0);
  advance(1);
  await timeout;
  assert.equal(aborted, 1);
  assert.equal(listeners(), 0);
});

test('a model that finishes in the background leaves no timer or visibility handler', async t => {
  const { advance, hide, listeners } = tab(t);
  const work = modelDeadline(Promise.resolve(42), () => assert.fail('stale abort'));
  hide(true);
  assert.equal(await work, 42);
  assert.equal(listeners(), 0);
  hide(false);
  advance(60_000);
});

test('a shared GLB timeout aborts just that request and automatic retry bypasses the cooldown once', async t => {
  t.mock.method(console,'warn',()=>{});
  const { advance, listeners } = tab(t);
  let attempts = 0, signal;
  const late = Promise.withResolvers();
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function() {
    if (++attempts > 1) return Promise.resolve(mockModel());
    signal = this.manager.abortController.signal;
    return late.promise;
  });
  const car = {path:'/models/hung.glb',length:4,yaw:0};
  const queue = new StartupVehicles();
  const work = queue.run('hung', 'model', retry => {
    if (retry) retryFailedModel(car, 'far');
    return loadFarCar(car);
  });
  holdStartup(work, {required:true});
  const shared = assert.rejects(loadFarCar(car), /timed out/);
  advance(30_000);
  await shared;
  await turn();
  assert.ok(signal.aborted);
  assert.equal(THREE.DefaultLoadingManager.abortController.signal.aborted, false);
  assert.equal(startupAssetsReady(true), false);
  assert.equal(attempts, 1);
  advance(499);
  await turn();
  assert.equal(attempts, 1);
  advance(1);
  const loaded = await work;
  late.resolve(mockModel());
  await turn();
  const copy = await loadFarCar(car);
  assert.equal(copy.children[0].children[0].children[0].geometry, loaded.children[0].children[0].children[0].geometry);
  assert.equal(attempts, 2);
  assert.equal(listeners(), 0);
  assert.equal(startupAssetsReady(true), true);
});

test('automatic recovery replaces the player fallback, reuses the GPU copy and holds boot for the shop too', async t => {
  const { vehicleLayer } = await import('../src/rendering/VehicleLayer.ts');
  const { VehicleController } = await import('../src/game/VehicleController.ts');
  const { cars } = await import('../src/config/vehicle.config.ts');
  const car = { ...cars[0], path:'/models/selected-test.glb' };
  const ctx = { createRadialGradient: () => ({addColorStop(){}}), fillRect(){},
    beginPath(){}, moveTo(){}, lineTo(){}, closePath(){}, fill(){}, save(){}, restore(){} };
  const { advance } = tab(t);
  document.createElement = () => ({getContext:() => ctx});
  globalThis.requestAnimationFrame = fn => setImmediate(fn);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  const shop = { ...cars[1], path:'/models/shop-test.glb' };
  const pending = Promise.withResolvers();
  let calls = 0, previews = 0;
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => {
    if (url.endsWith('shop-test.glb')) { previews++; return pending.promise; }
    if (++calls === 1) throw Error('temporary error');
    return mockModel();
  });
  t.mock.method(console,'error',()=>{});
  t.mock.method(console,'warn',()=>{});
  const layer = vehicleLayer(car, new VehicleController([0,0],0), () => 0, () => 0, () => 0, () => {});
  t.after(() => layer.onRemove());
  const attempts = [];
  layer.fuse();
  layer.onAdd({triggerRepaint(){}, async prepareObject(model,signal){
    if (!signal) return;
    attempts.push(model);
    if (attempts.length===1) throw Error('GPU failure');
  }});
  await turn();
  const work = layer.warmCars([car, shop],[]);
  holdStartup(work, {required:true});
  await turn();
  advance(500);
  await turn();
  assert.equal(startupAssetsReady(), false);
  advance(500);
  for (let i = 0; i < 20 && attempts.length < 2; i++) await turn();
  assert.equal(calls,2);
  assert.equal(attempts.length,2);
  assert.equal(attempts[0],attempts[1]);
  assert.ok(layer.scene.getObjectByName('car-model'));
  assert.equal(previews, 1);
  // the shop is leafed through in the menu: its model holds the loader as well
  assert.equal(startupAssetsReady(), false);
  pending.resolve(mockModel());
  await work;
  await turn();
  assert.equal(previews, 1, 'its file was fetched once, ahead, and the copy came from the cache');
  assert.equal(attempts.length, 3);
  assert.equal(startupAssetsReady(), true);
});

test('boot is held by every vehicle, the garage first, and the mech file is asked for before its turn', async t => {
  const { vehicleLayer } = await import('../src/rendering/VehicleLayer.ts');
  const { VehicleController } = await import('../src/game/VehicleController.ts');
  const { cars } = await import('../src/config/vehicle.config.ts');
  const { MECH_ID } = await import('../src/game/mech/MechSpec.ts');
  const ctx = { createRadialGradient: () => ({addColorStop(){}}), fillRect(){},
    beginPath(){}, moveTo(){}, lineTo(){}, closePath(){}, fill(){}, save(){}, restore(){} };
  tab(t);
  document.createElement = () => ({getContext:() => ctx});
  globalThis.requestAnimationFrame = fn => setImmediate(fn);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  t.mock.method(console,'warn',()=>{});
  t.mock.method(console,'error',()=>{});
  const asked = [];
  t.mock.method(globalThis, 'fetch', async url => { asked.push(String(url)); throw Error('offline'); });
  const held = Promise.withResolvers(), shopHeld = Promise.withResolvers();
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => {
    asked.push(url);
    if (url.endsWith('owned-test.glb')) return held.promise;
    if (url.endsWith('later-test.glb')) return shopHeld.promise;
    return mockModel();
  });
  const car = { ...cars[0], path:'/models/first-test.glb' };
  const owned = { ...cars[1], path:'/models/owned-test.glb' };
  const shop = { ...cars[2], path:'/models/later-test.glb' };
  const layer = vehicleLayer(car, new VehicleController([0,0],0), () => 0, () => 0, () => 0, () => {});
  t.after(() => layer.onRemove());
  layer.fuse();
  layer.onAdd({triggerRepaint(){}, async prepareObject(){}});
  await turn();
  const work = layer.warmCars([car, owned, shop], [], 2);
  const release = holdStartup(work, {required:true});
  t.after(release);
  for (let i = 0; i < 20; i++) await turn();
  assert.equal(startupAssetsReady(true), false, 'the owned car is still on its way');
  assert.ok(!asked.some(url => url.endsWith('later-test.glb')));
  held.resolve(mockModel());
  for (let i = 0; i < 20; i++) await turn();
  assert.ok(asked.some(url => url.endsWith('later-test.glb')), 'the shop follows');
  assert.equal(startupAssetsReady(true), false, 'and holds the loader too');
  shopHeld.resolve(mockModel());
  await work;
  await turn();
  assert.equal(startupAssetsReady(true), true, 'until it is in');

  const stuck = { ...owned, path:'/models/owned-test-2.glb' };
  asked.length = 0;
  t.mock.method(GLTFLoader.prototype, 'loadAsync', url => { asked.push(url); return new Promise(() => {}); });
  void layer.warmCars([stuck, cars.find(c => c.id === MECH_ID)], [], 2);
  await turn();
  assert.ok(asked.some(url => url.endsWith('/mech/walker.glb')));
});

test('the far cars are packed into one beside the rest of the fleet, and the drive waits for that too', async t => {
  const { vehicleLayer } = await import('../src/rendering/VehicleLayer.ts');
  const { VehicleController } = await import('../src/game/VehicleController.ts');
  const { cars } = await import('../src/config/vehicle.config.ts');
  const ctx = { createRadialGradient: () => ({addColorStop(){}}), fillRect(){},
    beginPath(){}, moveTo(){}, lineTo(){}, closePath(){}, fill(){}, save(){}, restore(){} };
  tab(t);
  document.createElement = () => ({getContext:() => ctx});
  globalThis.requestAnimationFrame = fn => setImmediate(fn);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  t.mock.method(console,'warn',()=>{});
  t.mock.method(console,'error',()=>{});
  t.mock.method(globalThis, 'fetch', async () => { throw Error('offline'); });
  const events = [], picture = Promise.withResolvers();
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => {
    events.push(url.slice(url.indexOf('/models/') + 8));
    return mockModel();
  });
  const [own, owned, shop] = ['own', 'owned', 'shop'].map((name, i) => ({ ...cars[i], path:`/models/${name}-pack.glb` }));
  const layer = vehicleLayer(own, new VehicleController([0,0],0), () => 0, () => 0, () => 0, () => {});
  t.after(() => layer.onRemove());
  layer.fuse();
  layer.onAdd({ triggerRepaint(){}, prepareTrafficBuffers(){}, clearPlain(){}, drawPlain: () => true,
    async prepareObject(object) {
      const car = object.getObjectByName('car-model');
      if (car) events.push(`${car.userData.detail} shaders`);
    },
    async readPlain(target) {
      events.push('packing');
      await picture.promise;
      return new Uint16Array(target.width * target.height * 4);
    } });
  await turn();
  events.length = 0; // (the player's own car is loaded for the map's sake as well)
  let ready = false;
  const work = layer.warmCars([own, owned, shop], [owned, shop], 2).then(() => { ready = true; });
  for (let i = 0; i < 300 && !events.includes('mid shaders'); i++) await turn();
  const at = event => { assert.ok(events.includes(event), `${event}: ${events}`); return events.indexOf(event); };
  assert.ok(at('lod/owned-pack.glb') > at('near shaders'), 'the car we drive goes first');
  for (const lower of ['lod/owned-pack.glb', 'lod/shop-pack.glb']) assert.ok(at(lower) < at('shop-pack.glb'));
  assert.ok(at('owned-pack.glb') < at('shop-pack.glb'), 'the garage before the shop');
  assert.ok(at('packing') < events.lastIndexOf('near shaders'), 'the other cars are prepared meanwhile');
  assert.equal(events.indexOf('packing'), events.lastIndexOf('packing'));
  for (let i = 0; i < 50; i++) await turn();
  assert.equal(ready, false, 'everything else is in, and still the drive waits for the far cars');
  assert.equal(layer.scene.getObjectByName('far-cars'), undefined);
  picture.resolve();
  await work;
  assert.ok(layer.scene.getObjectByName('far-cars'));
  assert.equal(layer.warmShare(), 1);
});

test('a persistent failure gets a single automatic retry and cannot strand the next vehicle', async t => {
  t.mock.method(console,'warn',()=>{});
  const { advance, hide, listeners } = tab(t);
  const queue = new StartupVehicles();
  let attempts = 0;
  const work = queue.run('sample', 'gpu', async () => { attempts++; throw Error('test'); });
  await turn();
  hide(true);
  advance(60_000);
  await turn();
  assert.equal(attempts, 1);
  hide(false);
  advance(500);
  assert.equal(await work, undefined);
  assert.equal(attempts, 2);
  assert.equal(listeners(), 0);
  assert.equal(await queue.run('next', 'model', async () => 42), 42);
});

test('disposing during a GPU retry delay releases the waiter and prevents another attempt', async t => {
  t.mock.method(console,'warn',()=>{});
  const { advance, listeners } = tab(t);
  const queue = new StartupVehicles();
  let attempts = 0;
  const work = queue.run('sample', 'gpu', async () => { attempts++; throw Error('test'); });
  await turn();
  queue.dispose();
  advance(5000);
  await work;
  assert.equal(attempts, 1);
  assert.equal(listeners(), 0);
});

test('near traffic copies are installed closest first, one per frame and only while attached', async t => {
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => mockModel());
  const scene = new THREE.Scene(), budget = new NearCarBudget();
  const car = {id:'budget',path:'/models/budget.glb',length:4,yaw:0};
  const [a,b] = await Promise.all([0,1].map(async () => new THREE.Group().add(await loadCar(car,true,undefined,true))));
  scene.add(a,b);
  carDetail(a,70,budget);
  carDetail(b,20,budget);
  budget.flush();
  await turn();
  carDetail(a,70,budget);
  carDetail(b,20,budget);
  assert.equal(showsNear(a), false);
  assert.equal(showsNear(b), true);
  budget.flush();
  a.removeFromParent();
  await turn();
  assert.equal(a.children[0].children.length, 1);
  scene.add(a);
  carDetail(a,70,budget);
  budget.flush();
  await turn();
  carDetail(a,70,budget);
  // at 70 m the middle model: neither its own nor the far stand-in
  assert.equal(showsNear(a), false);
  assert.equal(showsFar(a), false);
  carDetail(a,160,budget);
  assert.equal(showsFar(a), true);
});

test('GPU retry cancels the previous poll without uploading a stale texture', async t => {
  const frames = [];
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  let uploads = 0, polls = 0;
  const controller = new AbortController();
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    renderer: {
      getRenderTarget() {}, setRenderTarget() {},
      compile: () => new Set([new THREE.MeshBasicMaterial({map:new THREE.DataTexture()})]),
      initTexture() { uploads++; },
      properties:{ get: () => ({currentProgram:{isReady:() => { polls++; return false; }}}) },
    },
  });
  const work = map.prepareObject(new THREE.Group(), controller.signal);
  controller.abort();
  frames.shift()();
  await work;
  assert.equal(uploads, 0);
  assert.equal(polls, 1);
  assert.equal(frames.length, 0);
});

test('idle ticks and asynchronous repaints share the draw cap, pan and resume draw immediately', t => {
  globalThis.document = {hidden:false};
  t.after(() => { delete globalThis.document; });
  let time = 0, draws = 0;
  t.mock.method(performance, 'now', () => time);
  const end = Error('reached the draw');
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    flightResolution:new FlightResolution(), postFx:{setMultisample(){}}, world:{ lodScale: 2 }, extraReach:1750,
    camera:{state:{}}, emit(){}, triggerRepaint(){}, lastRestFrame:-Infinity,
    rebase(){ draws++; throw end; },
  });
  const tick = (resting = true) => {
    try { map.renderFrame(0,resting); } catch (e) { if (e !== end) throw e; }
  };
  tick();
  time=16; tick(); map.render();
  time=34; tick();
  assert.equal(draws, 1);
  time=50; tick();
  assert.equal(draws, 2);
  time=60; map.jumpTo({zoom:10}); tick();
  time=65; tick(false);
  assert.equal(draws, 4);
  time=70; map.streamCalm=true; tick();
  assert.equal(draws, 5);
  assert.equal(map.world.detailBoost, true);
  map.world.lodScale = 1;
  time=90; tick(false);
  assert.equal(map.world.detailBoost, false);
  map.world.lodScale = 2;
  for (time=140;time<2400;time+=50) tick(false);
  assert.equal(map.world.detailBoost, false, 'a sustained slow view releases High detail');
});

test('holding a paused driving view keeps the exact resolution level on resume', () => {
  const levels = new FlightResolution();
  for(let t = 0; t <= 4000; t += 50) levels.update(t,true);
  const before = levels.current;
  assert.ok(before.scale < 1);
  for(let t = 4050; t <= 12000; t += 50) assert.equal(levels.hold(t),before);
  assert.equal(levels.update(12016,true),before);
});
