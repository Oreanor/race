import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

const { Spawn } = await import('../src/game/world/Spawn.ts');
const { ThreeMap, WebGLUnavailableError } = await import('../src/world3d/map/ThreeMap.ts');
const { WarmBatch } = await import('../src/world3d/map/WarmBatch.ts');
const { FramesAhead } = await import('../src/world3d/perf/FramesAhead.ts');
const { WorldTiles, defaultWorldOptions } = await import('../src/world3d/map/WorldTiles.ts');
const { SHADOW_LAYER, SunShadow, shadowUniforms } = await import('../src/world3d/map/sunShadow.ts');
const { propInView, fadesByInstance, floraExtent } = await import('../src/world3d/map/propCulling.ts');
const { TravelDesk } = await import('../src/game/economy/TravelDesk.ts');

test('plant culling respects terrain, wind, seasonal centres, active slots and the shadow shader', () => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,1,0],3));
  geometry.setAttribute('aCenter', new THREE.Float32BufferAttribute([3,0,0,1],4));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute([1],1));
  geometry.setAttribute('iGround', new THREE.InstancedBufferAttribute(new Float32Array([0,40]),1));
  geometry.setAttribute('iTraits', new THREE.InstancedBufferAttribute(new Float32Array([1,0,0,0,3,0,0,0]),4));
  const extent = floraExtent(geometry);
  assert.equal(extent.radius,3);
  assert.ok(extent.sway > .012);
  assert.equal(floraExtent(geometry),extent);
  const uniforms = {uExag:{value:1},uCameraPos:{value:new THREE.Vector3()},uSmallFade:{value:new THREE.Vector2(10,20)}};
  const mesh = new THREE.InstancedMesh(geometry,new THREE.ShaderMaterial({uniforms}),2);
  mesh.userData.floraExtent=extent;
  mesh.setMatrixAt(0,new THREE.Matrix4().makeTranslation(100,0,0));
  const view = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4());
  assert.equal(propInView(mesh,view),false);
  uniforms.uExag.value=0;
  assert.equal(propInView(mesh,view),true);
  assert.equal(propInView(mesh,view,true),false);
  uniforms.uCameraPos.value.x=50;
  assert.equal(propInView(mesh,view),false);
  uniforms.uCameraPos.value.x=0;
  mesh.count=1;
  assert.equal(propInView(mesh,view),false);
  mesh.setMatrixAt(0,new THREE.Matrix4().makeTranslation(2,0,0));
  assert.equal(propInView(mesh,view,true),true);
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([0,7,0],3));
  assert.equal(floraExtent(geometry).radius,7);
});

test('fused layers preserve renderer state and an independent overlay releases it even on failure', () => {
  let resets=0;
  const fused={render(){assert.fail('duplicate rendering of fused layer');}};
  const map=mapWith({layers:[fused],fused:[fused],renderer:{resetState(){resets++;}}});
  map.drawOverlays({}, {});
  assert.equal(resets,0);
  map.layers.push({render(){throw Error('overlay failed');}});
  assert.throws(()=>map.drawOverlays({}, {}),/overlay failed/);
  assert.equal(resets,1);
});

test('tile props use raised origins, actual slots, shader fade and separate camera and shadow frusta', () => {
  const eye = new THREE.Vector3();
  const group = new THREE.Group();
  const geometry = new THREE.BoxGeometry();
  geometry.computeBoundingSphere();
  geometry.setAttribute('iGround', new THREE.InstancedBufferAttribute(new Float32Array([0, 20]), 1));
  const material = new THREE.ShaderMaterial({defines: { FADE: '' }, uniforms: {
    uCameraPos: {value: eye}, uExag: {value: 1}, uFade: {value: new THREE.Vector2(10, 100)},
    uFadePivot: {value: new THREE.Vector3()},
  }});
  const mesh = new THREE.InstancedMesh(geometry, material, 2);
  mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(-40, 0, 0));
  mesh.setMatrixAt(1, new THREE.Matrix4().makeTranslation(40, 0, 0));
  const original = mesh.instanceMatrix.array.slice();
  group.add(mesh);
  group.scale.set(0.75, 1, 0.75);
  group.updateMatrixWorld(true);
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    frustum: new THREE.Frustum(), buildingBox: new THREE.Box3(), sceneScale: .75,
    uniforms: material.uniforms, tiles: new Map([['tile', { group, buildings: [], surfaces: [], fadeProps: [mesh] }]]),
  });
  const check = () => world.cullBuildings(new THREE.Matrix4(), eye, Infinity);
  assert.ok(fadesByInstance(mesh));
  mesh.layers.mask = 0;
  check();
  assert.equal(mesh.layers.mask, 0);
  mesh.layers.enable(SHADOW_LAYER);
  mesh.layers.enable(0);
  check();
  assert.equal(mesh.layers.isEnabled(0), false);
  assert.equal(mesh.layers.isEnabled(SHADOW_LAYER), true);
  const shadow = new SunShadow(shadowUniforms(), 'near');
  shadow.setMode('hard');
  const submitted = [];
  const renderer = {getRenderTarget() {}, setRenderTarget() {}, compile() {},
    properties: { get: () => ({}) }, render: scene => submitted.push(...scene.children)};
  shadow.update(renderer, group, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(0,1,0), 1);
  assert.equal(submitted[0], mesh, 'off-camera props still cast shadows');
  group.position.x = -30;
  group.updateMatrixWorld(true);
  check();
  assert.equal(mesh.layers.isEnabled(0), false, 'second instance is above the camera frustum');
  material.uniforms.uExag.value = 0;
  check();
  assert.equal(mesh.layers.isEnabled(0), true);
  eye.x = 200;
  check();
  assert.equal(mesh.layers.isEnabled(0), false);
  eye.x = 0;
  mesh.count = 1;
  assert.equal(propInView(mesh, world.frustum), false);
  assert.deepEqual(mesh.instanceMatrix.array, original);
});

test('a single facade style compiles once and mixed districts keep the per-building style', () => {
  const farMat = new THREE.ShaderMaterial();
  const world = Object.assign(Object.create(WorldTiles.prototype), { farMat });
  world.selectFacadeProgram(0);
  assert.equal(farMat.defines.FACADE_SKIN, 0);
  const version = farMat.version;
  world.selectFacadeProgram(0);
  assert.equal(farMat.version, version);
  world.selectFacadeProgram(4);
  assert.equal('FACADE_SKIN' in farMat.defines, false);
  assert.ok(farMat.version > version);
  world.selectFacadeProgram(3);
  assert.equal(farMat.defines.FACADE_SKIN, 3);
});

test('distant facades have independent hysteresis and preserve effect, map, flight and upload visibility', () => {
  const group = new THREE.Group(), farMat = new THREE.ShaderMaterial(), distantMat = new THREE.ShaderMaterial();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), farMat);
  mesh.geometry.computeBoundingBox();
  Object.assign(mesh.geometry.userData, { groundSpan: [0, 0], baseIndexCount: 6, fullIndexCount: 36 });
  mesh.layers.enable(SHADOW_LAYER);
  const u = { uExag: {value: 1}, uXray: {value: 0}, uCar: {value: new THREE.Vector3()},
    uFireCount: {value: 0}, uShotCount: {value: 0}, uFireBounds: {value: new THREE.Vector4(-1,-1,1,1)},
    uShotBounds: {value: new THREE.Vector4(100,100,105,105)} };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    frustum: new THREE.Frustum(), buildingBox: new THREE.Box3(), sceneScale: 1, farMat, distantMat,
    uniforms: u, tiles: new Map([['city',{ group, buildings: [mesh], surfaces: [] }]]),
  });
  function at(z, allow = true) {
    world.cullBuildings(new THREE.Matrix4(), new THREE.Vector3(0,0,z), 850, allow);
    return mesh.material;
  }
  for (let i = 0; i < 2; i++) {
    assert.equal(at(500), farMat);
    assert.equal(mesh.geometry.drawRange.count, 6);
    assert.equal(at(570), distantMat);
    assert.equal(at(500), distantMat);
    assert.equal(at(440), farMat);
    assert.equal(at(90), farMat);
    assert.equal(mesh.geometry.drawRange.count, 36);
  }
  assert.equal(at(610), distantMat);
  assert.equal(at(610, false), farMat);
  world.perBuildingMat = new THREE.ShaderMaterial();
  mesh.geometry.userData.perBuildingSkin = true;
  assert.equal(at(610), distantMat);
  assert.equal(at(90), world.perBuildingMat);
  mesh.geometry.userData.perBuildingSkin = false;
  u.uShotCount.value = 1;
  assert.equal(at(610), distantMat);
  u.uFireCount.value = 1;
  assert.equal(at(610), farMat);
  u.uFireCount.value = 0;
  u.uXray.value = 1;
  assert.equal(at(610), farMat);
  u.uCar.value.z = 600;
  assert.equal(at(610), distantMat);
  at(950);
  assert.equal(mesh.layers.isEnabled(0), false);
  assert.equal(mesh.layers.isEnabled(SHADOW_LAYER), true);
  mesh.layers.mask = 0;
  assert.equal(at(90), distantMat);
  assert.equal(mesh.layers.mask, 0);
});

test('manifest reuses a versioned edition, rejects an empty or foreign template and retries after a timeout', async t => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  let saved = 'https://other.invalid/{z}/{x}/{y}.pbf';
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: () => saved, setItem: (key, value) => { saved = value; },
  } });
  t.after(() => prior ? Object.defineProperty(globalThis, 'localStorage', prior) : delete globalThis.localStorage);
  const current = 'https://tiles.openfreemap.org/planet/edition2/{z}/{x}/{y}.pbf';
  let request = 0;
  t.mock.method(globalThis, 'fetch', async (_, { signal }) => {
    assert.ok(signal instanceof AbortSignal);
    if (++request === 1) throw new DOMException('timeout', 'TimeoutError');
    if (request === 2) return Response.json({ tiles: [current] }, { status: 503 });
    if (request === 3) return Response.json({ tiles: ['https://tiles.openfreemap.org/planet/{z}/{x}/{y}.pbf'] });
    return Response.json({ tiles: [current] });
  });
  const { tileTemplate } = await import('../src/world3d/tiles/tileSource.ts?retry');
  const first = await tileTemplate();
  assert.match(first, /^https:\/\/tiles\.openfreemap\.org\/planet\/[\w-]+\//);
  saved = first.replace(/20261122_124456_pt/, 'old');
  assert.equal(await tileTemplate(), saved);
  assert.equal(await tileTemplate(), saved);
  assert.deepEqual(await Promise.all([tileTemplate(),tileTemplate()]), [current, current]);
  assert.equal(request, 4);
  assert.equal(saved, current);
});

test('missing DEM is cached as water, transient failures retry and old decoder failures spare new bytes', async t => {
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    bytes: new Map(), fetching: new Map(), jobs: new Map(), load: [0], pending: new Map(), pump() {},
  });
  const replies = [204,404,429,500,200];
  t.mock.method(globalThis, 'fetch', async () => {
    const status = replies.shift();
    return new Response(status === 200 ? 'valid' : null, {status});
  });
  for (const url of ['sea','absent']) {
    assert.equal(await world.fetchBytes(url,'dem',1), null);
    assert.equal(await world.fetchBytes(url,'dem',2), null);
  }
  await assert.rejects(world.fetchBytes('h','dem',1), /429/);
  await assert.rejects(world.fetchBytes('h','dem',2), /500/);
  const raw = await world.fetchBytes('h','dem',3);
  assert.equal(raw.byteLength, 5);
  async function reject(sent) {
    world.jobs.set(3, {key:'t',worker:0,sentDems:{h:sent}});
    world.receive(0, {id:3,ok:false,invalidDems:['h']});
    await Promise.resolve();
  }
  await reject(raw.slice(0));
  assert.equal(await world.bytes.get('h'), raw);
  await reject(raw);
  assert.equal(world.bytes.has('h'), false);
});

test('worker discards bad height images and decodes the next response for the same URL', async t => {
  const result = [];
  const scope = {postMessage: message => result.push(message)};
  const original = {};
  let attempts = 0;
  class Canvas {
    getContext() {
      return {drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(256 * 256 * 4).fill(128) })};
    }
  }
  for (const [k,v] of Object.entries({self:scope,OffscreenCanvas:Canvas,createImageBitmap:async () => {
    if (++attempts === 1) throw Error('bad image');
    return { close() {} };
  }})) {
    original[k] = Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(() => original[k] ? Object.defineProperty(globalThis,k,original[k]) : delete globalThis[k]);
  }
  await import('../src/world3d/tiles/world.worker.ts?retry');
  const data = {type:'world', id:1, tile:{z:14,x:7808,y:6190}, vectorUrl:'v', vectors:{ v:new ArrayBuffer(0) },
    demUrl:'h', demBytes:{ h:new ArrayBuffer(5) }, options:{lite:true}};
  await scope.onmessage({data});
  assert.equal(result[0].ok, false);
  assert.match(result[0].error, /bad image/);
  assert.deepEqual(result[0].invalidDems, ['h']);
  data.id++;
  data.demBytes.h = new ArrayBuffer(7);
  await scope.onmessage({data});
  assert.equal(result[1].ok, true, result[1].error);
  assert.deepEqual(result[1].invalidDems, []);
  assert.ok(result[1].cached.includes('h'));
  assert.equal(attempts, 2);
});

test('concurrent far car copies share one load and recover after cooldown', async t => {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { loadFarCar } = await import('../src/rendering/vehicleLayer/carModel.ts');
  t.mock.timers.enable({apis:['setTimeout']});
  let calls = 0;
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async () => {
    if (++calls === 1) throw Error('temporary failure');
    return {scene:new THREE.Group().add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial()))};
  });
  const car = {path:'/models/fetch-test.glb',length:4,yaw:0};
  await Promise.all([1,2].map(() => assert.rejects(loadFarCar(car), /temporary failure/)));
  t.mock.timers.tick(2500);
  await assert.rejects(loadFarCar(car), /temporary failure/);
  assert.equal(calls, 1);
  t.mock.timers.tick(1000);
  const [a,b] = await Promise.all([loadFarCar(car),loadFarCar(car)]);
  assert.equal(calls, 2);
  assert.ok(a && b && a !== b);
});

test('driving pointers clear the actual gauges without moving map arrows', async () => {
  const { placeIndicator } = await import('../src/game/hud/indicators.ts');
  const classes = new Set(['mission-indicator']);
  const classList = {
    contains:key => classes.has(key), add:key => classes.add(key), remove:key => classes.delete(key),
    toggle:(key,on) => on ? classes.add(key) : classes.delete(key),
  };
  const marker = { element:{style:{},classList}, arrow:{style:{}}, distance:{} };
  const view = {viewSize:() => ({width:1280,height:720}),getBearing:() => 0,
    project:() => ({x:-640,y:900}), hudBounds:[]};
  const move = onMap => {
    placeIndicator(view, marker, [0,0], [0.01,0.01], Infinity, onMap);
    return parseFloat(marker.element.style.translate.split(' ')[1]);
  };
  const initial = move(false), angle = marker.arrow.style.transform;
  assert.ok(initial > 550);
  view.hudBounds = [{left:24,top:551,right:141,bottom:610},{left:24,top:632,right:264,bottom:705}];
  assert.ok(move(false) <= 523);
  assert.equal(marker.arrow.style.transform, angle);
  assert.equal(move(true), initial);
});

test('traffic snapshots respect UTF-8 bytes and do not mutate the source array', async () => {
  const {SocketNet} = await import('../src/net/NetClient.ts');
  const socket = { readyState:WebSocket.OPEN, send(text){ this.sent = text; } };
  const net = Object.assign(Object.create(SocketNet.prototype),{socket});
  const cars = Array.from({length:80}, (_,i)=>({id:i+'ж'.repeat(250)}));
  net.traffic(cars);
  assert.ok(new TextEncoder().encode(socket.sent).byteLength <= 30000);
  const sent = JSON.parse(socket.sent).cars;
  assert.ok(sent.length && sent.length < cars.length);
  assert.deepEqual(sent,cars.slice(0,sent.length));
  assert.equal(cars.length,80);
});

function uploadMap(t, meshes, render) {
  t.mock.method(performance, 'now', () => 1);
  const tile = new THREE.Group();
  new THREE.Group().add(tile);
  const layers = new WeakMap();
  for (const mesh of meshes) {
    tile.add(mesh);
    layers.set(mesh, 5);
    mesh.layers.mask = 0;
  }
  const gl = { isContextLost: () => false, fenceSync: () => ({}), flush() {}, deleteSync() {}, clientWaitSync: () => 1, TIMEOUT_EXPIRED: 2 };
  return Object.assign(Object.create(ThreeMap.prototype), {
    gpuWarmScene: new THREE.Scene(), gpuWarmLayers: layers, warmBatch: new WarmBatch(),
    gpuWarmQueue: meshes.slice(), gpuWarmSubmitted: [], gpuWarmSortedLength: meshes.length,
    gpuWarmSortedAt: 1, gpuWarmMapOrder: false, screenStream: false,
    startupWarmVariants: new WeakMap(), ahead: new FramesAhead(),
    syncWarmLights() {}, linkPrograms: () => [], compileTarget: () => 'warm',
    renderer: { getContext: () => gl, getRenderTarget: () => 'original', render,
      setRenderTarget(target) { this.target = target; } },
  });
}

test('a refused WebGL context cannot mount a partial map or schedule a texture repaint', async t => {
  const frames = [];
  globalThis.document = { createElement: () => ({ style: {}, getContext: () => null }) };
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => { delete globalThis.document; delete globalThis.requestAnimationFrame; });
  const container = { appendChild() { assert.fail('mounted without a renderer'); } };
  assert.throws(() => new ThreeMap({ container }), WebGLUnavailableError);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(frames, []);
});

test('a GPU reset discards stale fences and requeues only already uploaded tiles', t => {
  const a = new THREE.Mesh(), b = new THREE.Mesh();
  const map = uploadMap(t, [a, b], () => {});
  map.linkPrograms = mesh => mesh === b ? [{ isReady: () => false }] : [];
  const gl = map.renderer.getContext();
  gl.isContextLost = () => true;
  map.warmGpu();
  assert.equal(map.gpuWarmQueue.length, 2);
  gl.isContextLost = () => false;
  map.warmGpu();
  assert.deepEqual(map.gpuWarmQueue, [b]);
  assert.ok(map.gpuWarmFence);
  const uploads = [], events = [];
  map.world = { root: a.parent.parent, onMesh: mesh => uploads.push(mesh) };
  map.listeners = new Map();
  map.on('webglcontextlost', () => events.push('lost'));
  map.on('webglcontextrestored', () => events.push('restored'));
  map.starting = map.facadeLinkStarted = true;
  map.startupPreparation = { next() { assert.fail('polled a stale program'); } };
  map.bootFence = {};
  map.renderer.setClearColor = () => {};
  map.triggerRepaint = () => events.push('repaint');
  for (const key of ['sunShadow', 'nearShadow', 'movingShadow']) map[key] = new SunShadow(shadowUniforms());
  let forgotten = 0;
  map.sky = { clouds: { forget: () => { forgotten++; } } };
  map.ahead.add(gl, 1);
  map.loseContext();
  const poll = gl.clientWaitSync;
  gl.clientWaitSync = () => assert.fail('asked about a mark of the lost context');
  assert.equal(map.ahead.full(gl, 2), false);
  gl.clientWaitSync = poll;
  assert.equal(forgotten, 1, 'the clouds are painted anew');
  assert.equal(map.contextLost, true);
  assert.equal(map.bootDrawReady(), false);
  assert.equal(map.startupProgramsReady(), false);
  assert.equal(map.startupPreparation, null);
  assert.equal(map.startupWarmVariants.has(b.material), false);
  assert.equal(map.facadeLinkStarted, false);
  assert.equal(map.bootFence, null);
  assert.equal(map.gpuWarmFence, null);
  assert.equal(map.gpuWarmSubmitted.length, 0);
  const vertex = [];
  gl.getExtension = name => name === 'WEBGL_provoking_vertex'
    ? { FIRST_VERTEX_CONVENTION_WEBGL: 1, provokingVertexWEBGL: mode => vertex.push(mode) } : null;
  map.restoreContext();
  assert.deepEqual(vertex, [1], 'the setting is lost with the context');
  assert.equal(map.contextLost, false);
  assert.deepEqual(uploads, [a]);
  assert.equal(map.gpuWarmLayers.get(b), 5);
  assert.deepEqual(events, ['lost', 'restored', 'repaint']);
});

test('startup links both facade programs before the first tile and still checks the first real mesh', t => {
  const farMat = new THREE.ShaderMaterial(), distantMat = new THREE.ShaderMaterial();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), farMat);
  const map = uploadMap(t, [mesh], () => {});
  map.world = { farMat, distantMat };
  map.starting = true;
  map.layers = [];
  map.gpuWarmQueue.length = 0;
  const calls = [];
  map.linkPrograms = object => { calls.push(object.material); return []; };
  map.warmGpu();
  assert.deepEqual(calls, [], 'no unused unlit shader before the vehicle layer installs its lights');
  map.layers.push({id:'vehicle'});
  map.warmGpu();
  map.warmGpu();
  assert.deepEqual(calls, [[farMat, distantMat]]);
  assert.equal(map.renderer.target, 'original');
  map.gpuWarmQueue.push(mesh);
  map.warmGpu();
  assert.deepEqual(calls, [[farMat, distantMat], farMat, distantMat]);
  assert.equal(mesh.layers.mask, 5);
});

test('first facade upload prepares both programs once without changing the source', t => {
  const farMat = new THREE.ShaderMaterial(), distantMat = new THREE.ShaderMaterial();
  const meshes = [1,2].map(() => new THREE.Mesh(new THREE.BoxGeometry(), farMat));
  const map = uploadMap(t, meshes, () => {});
  map.world = { farMat, distantMat };
  const calls = [];
  let ready = false;
  map.linkPrograms = mesh => {
    calls.push(mesh.material);
    return mesh.material === distantMat ? [{isReady: () => ready}] : [];
  };
  map.warmGpu();
  assert.equal(map.gpuWarmQueue.length, 2);
  ready = true;
  map.warmGpu();
  assert.deepEqual(calls, [farMat, distantMat]);
  assert.equal(map.gpuWarmQueue.length, 0);
  assert.ok(meshes.every(m => m.material === farMat));
});

test('tile warm-up batches small meshes, isolates large uploads and waits for the GPU', t => {
  const meshes = Array.from({length: 9}, () => new THREE.Mesh(new THREE.BoxGeometry()));
  meshes[5].geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(90000), 3));
  const calls = [];
  const map = uploadMap(t, meshes, scene => calls.push(scene.children.length));
  meshes[8].removeFromParent();
  map.warmGpu();
  assert.deepEqual(calls, [4, 1, 1, 2]);
  assert.equal(map.gpuWarmQueue.length, 0);
  assert.equal(map.gpuWarmSubmitted.length, 8);
  assert.equal(meshes[8].layers.mask, 0);
  assert.equal(meshes[0].layers.mask, 5);
  assert.equal(map.meshWarming(meshes[0]), true);
  const gl = map.renderer.getContext();
  gl.clientWaitSync = () => gl.TIMEOUT_EXPIRED;
  map.warmGpu();
  assert.equal(map.meshWarming(meshes[0]), true);
  gl.clientWaitSync = () => 1;
  map.warmGpu();
  assert.equal(map.meshWarming(meshes[0]), false);
});

test('tile warm-up stops before the byte limit and still submits an oversized head alone', t => {
  const meshes = [new THREE.Mesh(), new THREE.Mesh(), new THREE.Mesh()];
  meshes[0].geometry = new THREE.BoxGeometry();
  meshes[1].geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(540000), 3));
  meshes[2].geometry = new THREE.BoxGeometry();
  const calls = [];
  const map = uploadMap(t, meshes, scene => calls.push(scene.children.length));
  for (const mesh of meshes) {
    assert.equal(map.gpuWarmQueue[0], mesh);
    map.warmGpu();
    assert.equal(mesh.layers.mask, 5);
  }
  assert.deepEqual(calls, [1, 1, 1]);
  assert.equal(map.gpuWarmQueue.length, 0);
});

test('a pending shader waits once per variant and leaves unrelated uploads runnable', t => {
  const meshes = [new THREE.Mesh(), new THREE.Mesh(), new THREE.Mesh(), new THREE.Mesh()];
  meshes[3].material = meshes[1].material;
  let ready = false;
  let links = 0, polls = 0;
  const calls = [];
  const map = uploadMap(t, meshes, scene => calls.push(scene.children.length));
  map.linkPrograms = mesh => {
    if (mesh.material !== meshes[1].material) return [];
    links++;
    return [{isReady() { polls++; return ready; }}];
  };
  map.warmGpu();
  assert.equal(meshes[2].layers.mask, 5);
  assert.deepEqual(map.gpuWarmQueue, [meshes[1], meshes[3]]);
  assert.equal(map.meshWarming(meshes[1]), true);
  map.triggerRepaint = () => {};
  map.finishStartup();
  map.warmGpu();
  assert.equal(polls, 2);
  assert.equal(links, 1);
  assert.deepEqual(calls, [1, 1]);
  assert.equal(meshes[1].layers.mask, 0);
  assert.equal(meshes[3].layers.mask, 0);
  ready = true;
  map.warmGpu();
  assert.deepEqual(calls, [1, 1, 2]);
  assert.equal(meshes[1].layers.mask, 5);
  assert.equal(meshes[3].layers.mask, 5);
  assert.equal(map.gpuWarmQueue.length, 0);
});

test('a long batch of pending meshes cannot starve the next ready tile or retain an unloaded tile', t => {
  const stuck = new THREE.MeshBasicMaterial();
  const meshes = Array.from({length: 300}, () => new THREE.Mesh(undefined, stuck));
  const road = new THREE.Mesh();
  const map = uploadMap(t, [...meshes, road], () => {});
  map.linkPrograms = m => m.material === stuck ? [{isReady: () => false}] : [];
  map.warmGpu();
  meshes[0].removeFromParent();
  for (let n = 0; n < 12; n++) map.warmGpu();
  assert.equal(road.layers.mask, 5);
  assert.equal(map.gpuWarmQueue.length, meshes.length - 1);
  assert.equal(map.gpuWarmQueue.includes(meshes[0]), false);
  assert.equal(map.meshWarming(meshes[0]), false);
});

test('instancing and material changes get their own shader readiness', t => {
  const a = new THREE.Mesh(), b = new THREE.InstancedMesh(a.geometry, a.material, 1);
  const map = uploadMap(t, [a,b], () => {});
  let links = 0;
  map.linkPrograms = m => {
    links++;
    return m === a && a.material.side === THREE.FrontSide ? [{isReady: () => false}] : [];
  };
  map.warmGpu();
  assert.equal(b.layers.mask, 5);
  assert.equal(a.layers.mask, 0);
  a.material.side = THREE.BackSide;
  map.warmGpu();
  assert.equal(a.layers.mask, 5);
  assert.equal(links, 3);
});

test('failed warm draw restores shared ranges, releases references and keeps the batch queued', t => {
  const geometry = new THREE.BoxGeometry();
  geometry.setDrawRange(3, 0);
  const a = new THREE.Mesh(geometry), b = new THREE.InstancedMesh(geometry, a.material, 2);
  b.setColorAt(0, new THREE.Color());
  b.count = 0;
  b.onBeforeRender = () => {};
  let proxy;
  const map = uploadMap(t, [a, b], scene => {
    proxy = scene.children[1];
    assert.equal(proxy.instanceMatrix, b.instanceMatrix);
    assert.equal(proxy.instanceColor, b.instanceColor);
    assert.equal(proxy.count, 1);
    assert.equal(proxy.onBeforeRender, b.onBeforeRender);
    assert.deepEqual(geometry.drawRange, {start: 3, count: 3});
    throw Error('failed upload');
  });
  assert.throws(() => map.warmGpu(), /failed upload/);
  assert.deepEqual(geometry.drawRange, {start: 3, count: 0});
  assert.equal(b.count, 0);
  assert.equal(b.layers.mask, 0);
  assert.notEqual(proxy.instanceMatrix, b.instanceMatrix);
  assert.equal(proxy.instanceColor, null);
  assert.notEqual(proxy.onBeforeRender, b.onBeforeRender);
  assert.notEqual(proxy.geometry, geometry);
  assert.equal(map.gpuWarmScene.children.length, 0);
  assert.equal(map.renderer.target, 'original');
  assert.equal(map.gpuWarmQueue.length, 2);
  map.renderer.render = () => {};
  map.warmGpu();
  assert.equal(map.gpuWarmQueue.length, 0);
});

function road(y) {
  return { properties: { class: 'primary' }, geometry: { type: 'LineString', coordinates: [[-0.01, y], [0.01, y]] } };
}

function spawnWorld(roads) {
  const targets = [], pins = [];
  const game = {
    mapLoaded: true, settings: { terrain: true }, vehicle: { position: [0, 0], heading: 0 },
    map: { features: () => roads, world: { buildingsNear: () => [] }, groundAt: () => 42 },
    collisions: { update() {}, blocked: () => false },
    water: { collect() {}, resolve: () => ({ stopped: false }) },
    renderVehicle: { reset() {} }, setTargetVehicles(p) { targets.push([...p]); },
    camera: { showIntroMap() { game.intro = true; } },
  };
  const spawn = new Spawn(game);
  spawn.spawnMarker = { setLngLat(p) { pins.push([...p]); }, getElement: () => null };
  return { game, spawn, targets, pins };
}

test('road choice rechecks buildings at the candidate and skips flooded roads', () => {
  const { spawn, game } = spawnWorld([road(0.0001), road(0.0002), road(0.0003)]);
  let nearHouse = false;
  game.collisions.update = p => { nearHouse = Math.abs(p[1] - 0.0001) < 1e-8; };
  game.collisions.blocked = () => nearHouse;
  game.water.resolve = p => ({ stopped: Math.abs(p[1] - 0.0002) < 1e-8 });
  assert.equal(spawn.findFreeRoad([0, 0], 25), null);
  const spot = spawn.findFreeRoad([0, 0], 40);
  assert.ok(Math.abs(spot.position[1] - 0.0003) < 1e-8);
  assert.equal(spot.heading, Math.PI / 2);
});

test('with no roads, spawn waits for data then finds dry land outside the water', () => {
  const { game, spawn, targets } = spawnWorld([]);
  game.water.resolve = p => ({ stopped: p[1] < 0.0002 });
  assert.equal(spawn.dryLand([0, 0], 20), null);
  for (let i = 0; i < 24; i++) spawn.resolveSpawn();
  assert.equal(spawn.spawnResolved, false);
  spawn.resolveSpawn();
  spawn.resolveSpawn();
  assert.equal(spawn.spawnResolved, true);
  assert.equal(targets.length, 1);
  assert.ok(game.vehicle.position[1] >= 0.0002 && game.vehicle.position[1] < 0.0003);
  assert.equal(game.vehicle.heading, 0);
});

test('clicking the map snaps to the road and clearing the pin returns to the original road', () => {
  const { game, spawn, targets, pins } = spawnWorld([road(0), road(0.002)]);
  const changes = [];
  spawn.onSpawnSet = p => changes.push(p);
  spawn.resolveSpawn();
  game.mapShown = true;
  spawn.setSpawnFromClick({ lng: 0, lat: 0.0021 });
  assert.equal(game.altitude, 42);
  assert.equal(spawn.getSpawnHeading(), Math.PI / 2);
  assert.deepEqual(spawn.getSpawnPosition(), [0, 0.002]);
  game.vehicle.position[0] = 9;
  assert.deepEqual(spawn.getSpawnPosition(), [0, 0.002]);
  spawn.clearCustomSpawn();
  assert.deepEqual(changes, [[0, 0.002], null]);
  assert.deepEqual(game.vehicle.position, [0, 0]);
  assert.deepEqual(pins, [[0, 0], [0, 0.002], [0, 0]]);
  assert.deepEqual(targets, pins);
  assert.ok(game.intro && game.collisionDirty);
});

test('late buildings move the default before reveal without resetting the run or moving a custom pin', () => {
  const { game, spawn, targets } = spawnWorld([road(0), road(0.001)]);
  spawn.resolveSpawn();
  game.collisions.blocked = p => p[1] === 0;
  spawn.ensureDefaultSpawnClear();
  assert.deepEqual(game.vehicle.position, [0, 0.001]);
  assert.equal(targets.length, 1);
  spawn.customSpawn = { position: [1, 2], heading: 0 };
  spawn.spawnResolved = false;
  spawn.resolveSpawn();
  game.collisions.blocked = () => true;
  spawn.ensureDefaultSpawnClear();
  assert.deepEqual(game.vehicle.position, [1, 2]);
  assert.deepEqual(spawn.defaultSpawn.position, [0, 0.001]);
});

function mapWith(fields) {
  return Object.assign(Object.create(ThreeMap.prototype), {
    listeners: new Map(), camera: { state: { center: [0, 0], zoom: 16 } },
    triggerRepaint() {}, maxPitch: 75,
  }, fields);
}

test('hidden startup builds nearby tiles without rendering, with at most two workers, then stops', t => {
  globalThis.document = { hidden: true };
  t.after(() => { delete globalThis.document; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const built = [];
  let id = 0, staged = 0;
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    template: 'tiles', options: defaultWorldOptions, ready: [], tiles: new Map(),
    pending: new Map(), jobs: new Map(), failures: new Map(), speed: 0,
    workers: [{}, {}, {}], workerReady: [true, true, true], load: [0, 0, 0],
    freeDoomed() {},
    request(key, tile, lite) {
      const task = { id: ++id, key, tile, lite };
      this.pending.set(key, task);
      this.jobs.set(id, { key, worker: -1 });
      this.ready.push(task);
    },
    post(worker, id, { z, x, y }) { built.push(`${z}/${x}/${y}`); },
  });
  const map = mapWith({ starting: true, world });
  map.loadHiddenCity();
  assert.equal(built.length, 2);
  assert.deepEqual(built, world.streamPlan.wanted.slice(0, 2).map(tile => tile.key));
  t.mock.timers.tick(1000);
  assert.equal(built.length, 2);
  for (const { key, lite } of world.pending.values()) {
    world.tiles.set(key, { key, data: { lite }, bytes: 0, waiting: [() => staged++] });
  }
  world.pending.clear();
  world.jobs.clear();
  world.load.fill(0);
  t.mock.timers.tick(1000);
  assert.equal(staged, 2);
  assert.equal(built.length, 4);
  const ticks = t.mock.method(world, 'update');
  document.hidden = false;
  t.mock.timers.tick(1000);
  assert.equal(ticks.mock.callCount(), 0);
  document.hidden = true;
  map.starting = false;
  map.loadHiddenCity();
  assert.equal(ticks.mock.callCount(), 0);
  map.starting = true;
  map.removed = true;
  map.loadHiddenCity();
  assert.equal(ticks.mock.callCount(), 0);
});

test('camera moves publish the clamped view, preserve omitted fields and respect unsubscription', () => {
  const map = mapWith({ pendingZoom: 20 });
  const views = [];
  const record = ({ target }) => views.push([target.getCenter(), target.getPitch(), target.getBearing(), target.getZoom()]);
  map.on('move', record);
  map.jumpTo({ center: { lng: 1, lat: 2 }, pitch: 90, bearing: 370 });
  map.jumpTo({ pitch: -1, zoom: 0 });
  map.off('move', record);
  map.jumpTo({ center: [0, 0] });
  assert.equal(map.pendingZoom, null);
  assert.deepEqual(views, [[{ lng: 1, lat: 2 }, 75, 10, 16], [{ lng: 1, lat: 2 }, 0, 10, 0]]);
});

test('window recesses follow the ground under the camera and switch off in the overhead map', () => {
  let altitude = 515, ground = 500, queries = 0;
  const map = mapWith({
    relief: true,
    camera: { cameraMercator: new THREE.Vector3(0.25, 0.5, 0), cameraAltitude: () => altitude },
    world: { groundAt(lng, lat) {
      queries++;
      assert.deepEqual([lng, lat], [-90, 0]);
      return ground;
    } },
  });
  assert.equal(map.windowDetail(true), 0);
  assert.equal(queries, 0);
  assert.equal(map.windowDetail(false), 1);
  altitude = 525;
  assert.equal(map.windowDetail(false), 0.5);
  altitude = 535;
  assert.equal(map.windowDetail(false), 0);
  ground = null;
  altitude = 5;
  assert.equal(map.windowDetail(false), 0);
  map.relief = false;
  assert.equal(map.windowDetail(false), 1);
  assert.equal(queries, 4);
});

test('bridge queries use car altitude unless explicitly cleared, and flat mode disables water heights', () => {
  const refits = [];
  const sample = (lng, lat, altitude) => altitude ?? 3;
  const map = mapWith({
    uniforms: { uExag: { value: 1 } },
    world: { groundAt: sample, drawnGroundAt: sample, waterLevelAt: () => 2, refitSpheres(n) { refits.push(n); } },
  });
  const p = [1, 2];
  map.setFocusCar(p, 30);
  map.setRelief(true);
  assert.equal(map.groundAt(p), 30);
  assert.equal(map.drawnGroundAt(p, 0), 0);
  assert.equal(map.groundAt(p, null), 3);
  assert.equal(map.waterLevelAt(p), 2);
  map.setRelief(false);
  assert.equal(map.groundAt(p), 0);
  assert.equal(map.drawnGroundAt(p), 0);
  assert.equal(map.waterLevelAt(p), null);
  assert.deepEqual(refits, [1, 0]);
});

test('removing a fused layer detaches its scene and releases resources exactly once', () => {
  const scene = new THREE.Scene(), calls = [];
  const map = mapWith({ scene, renderer: { getContext: () => 'gl' }, layers: [], fused: [] });
  const layer = {
    type: 'custom', id: 'vehicles', scene: new THREE.Group(), placement: {},
    fuse() { calls.push('fuse'); }, onAdd(m, gl) { calls.push(['add', gl]); }, onRemove(m, gl) { calls.push(['remove', gl]); },
  };
  map.addLayer(layer);
  assert.equal(layer.scene.parent, scene);
  assert.equal(map.getLayer(layer.id), layer);
  map.removeLayer(layer.id).removeLayer(layer.id);
  assert.equal(layer.scene.parent, null);
  assert.equal(map.getLayer(layer.id), undefined);
  assert.deepEqual(calls, ['fuse', ['add', 'gl'], ['remove', 'gl']]);
});

test('a context restored between frames restarts shader preparation without polling stale programs', async t => {
  const frames = [];
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  let polls = 0, links = 0;
  const map = mapWith({ renderer: {
    getRenderTarget: () => null, setRenderTarget() {},
    compile() { links++; return new Set([new THREE.MeshBasicMaterial()]); },
    properties: { get: () => ({ currentProgram: { isReady() { polls++; return false; } } }) },
  } });
  const ready = map.prepareObject(new THREE.Group());
  map.renderer.properties = { get: () => ({ currentProgram: { isReady: () => true } }) };
  frames.shift()();
  await ready;
  assert.equal(polls, 1);
  assert.equal(links, 2);
});

test('prewarming waits for linking and uploads each new texture once, a car skin a frame and small ones together, restoring the previous render target', async t => {
  const frames = [], uploads = [];
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => { delete globalThis.requestAnimationFrame; });
  let linked = false, bound = 'previous';
  const skin = new THREE.DataTexture(null, 2048, 2048), current = new THREE.DataTexture(), decal = new THREE.DataTexture(), tiny = new THREE.DataTexture();
  const materials = new Set([
    new THREE.MeshBasicMaterial({ map: skin, alphaMap: current }),
    new THREE.ShaderMaterial({ uniforms: { shared: { value: skin }, detail: { value: decal }, small: { value: tiny } } }),
  ]);
  const map = mapWith({ renderer: {
    getRenderTarget: () => bound, setRenderTarget(target) { bound = target; },
    compile() { assert.ok(bound.isWebGLRenderTarget); return materials; },
    properties: { get(o) {
      if (o.isMaterial) return { currentProgram: { isReady: () => linked } };
      return o === current ? { __version: o.version } : {};
    } },
    initTexture(texture) { uploads.push(texture); },
  } });
  const ready = map.prepareObject(new THREE.Group());
  assert.equal(bound, 'previous');
  assert.equal(uploads.length, 0);
  linked = true;
  frames.shift()();
  await Promise.resolve();
  assert.deepEqual(uploads, [skin]);
  frames.shift()();
  await Promise.resolve();
  assert.deepEqual(uploads, [skin, decal, tiny]);
  frames.shift()();
  await ready;
  assert.equal(frames.length, 0);
});

test('travel markers follow the map center while browsing and disappear when returning to the car', t => {
  globalThis.document = { createElement: () => ({
    style: { setProperty() {} }, dataset: {}, setAttribute() {}, append() {},
  }) };
  t.after(() => { delete globalThis.document; });
  const visible = new Set();
  let browsing = false;
  const host = {
    driving: true, vehicle: { position: [0, 0] }, mapViewOpen: () => browsing, labelOn: () => true,
    map: { getCenter: () => ({ lng: 1, lat: 1 }),
      addMarker(m) { visible.add(m); }, removeMarker(m) { visible.delete(m); } },
  };
  const desk = new TravelDesk(host);
  const hub = { id: 'a', position: [1, 1], kind: 'airport' };
  desk.collect([hub, hub]);
  assert.equal(visible.size, 0);
  browsing = true;
  desk.refreshMarkers();
  desk.refreshMarkers();
  assert.equal(visible.size, 1);
  assert.deepEqual([...visible][0].getLngLat(), { lng: 1, lat: 1 });
  browsing = false;
  desk.refreshMarkers();
  assert.equal(visible.size, 0);
  browsing = true;
  desk.refreshMarkers();
  desk.clearMarkers();
  assert.equal(visible.size, 0);
});
