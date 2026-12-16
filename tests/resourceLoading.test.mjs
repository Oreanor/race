import './register-game.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Box3, Texture } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const { SocketNet } = await import('../src/net/NetClient.ts');
const { SharedTraffic } = await import('../src/game/net/SharedTraffic.ts');
const { trainsLayer } = await import('../src/rendering/TrainsLayer.ts');
const { standaloneUniforms } = await import('../src/world3d/map/simpleLit.ts');
const { modelLoader } = await import('../src/rendering/modelLoader.ts');
const { MONUMENTS, monumentBaseTop, monumentHeight } = await import('../src/world3d/tiles/monuments.ts');

test('walker and tank previews wait for the skin and the first player frame reuses it immediately', async t => {
  const { cars } = await import('../src/config/vehicle.config.ts');
  const { MECH_ID, TANK_ID, BATTLE_TANK_ID } = await import('../src/game/mech/MechSpec.ts');
  const { loadCar, disposeObject } = await import('../src/rendering/vehicleLayer/carModel.ts');
  const { buildMech } = await import('../src/rendering/mech/mechModel.ts');
  const { buildTank } = await import('../src/rendering/mech/tankModel.ts');
  const { buildBattleTank } = await import('../src/rendering/mech/battleTankModel.ts');
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const path = url.slice(url.indexOf('/models/'));
    requests.push(path);
    return new Response(readFileSync(new URL('../public' + path, import.meta.url)));
  });
  const serialize = t.mock.method(Texture.prototype, 'toJSON');
  const decode = Promise.withResolvers();
  globalThis.createImageBitmap = () => decode.promise;
  t.after(() => { delete globalThis.createImageBitmap; });
  const bodies = [
    [MECH_ID, 'pelvis', () => buildMech()],
    [TANK_ID, 'hull', buildTank],
    [BATTLE_TANK_ID, 'hull', buildBattleTank],
  ];
  const previews = bodies.map(([id]) => loadCar(cars.find(car => car.id === id)));
  const early = await Promise.race([...previews, new Promise(resolve => setImmediate(resolve))]);
  assert.equal(early, undefined, 'no preview before decoding');
  decode.resolve({ width: 1, height: 1, data: new Uint8Array(4) });
  for (const [i, [id, part, build]] of bodies.entries()) {
    const preview = await previews[i];
    const mesh = preview.getObjectByName(part);
    const skin = mesh.material[0].map;
    assert.ok(skin?.image, id);
    disposeObject(preview);
    const player = build(cars.find(car => car.id === id).color).root;
    const body = player.getObjectByName(part);
    assert.equal(body.geometry, mesh.geometry);
    assert.equal(body.material[0].map, skin, id);
    disposeObject(player);
  }
  assert.equal(serialize.mock.callCount(), 0, 'cloning previews must not encode the skin');
  assert.deepEqual(requests.sort(), ['/models/mech/battle-tank.glb', '/models/mech/tank.glb', '/models/mech/walker.glb']);
});

test('packed monuments have a closed base and a separate figure pivoted at the plinth', async () => {
  for (const monument of MONUMENTS) {
    const bytes = readFileSync(new URL('../public/models/monuments/' + monument.file, import.meta.url));
    const { scene } = await modelLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
    const box = new Box3().setFromObject(scene);
    assert.ok(Math.abs(box.min.y) < 0.0001);
    assert.ok(Math.abs(box.max.y - monumentHeight(monument)) < 0.0001);
    assert.equal(scene.getObjectByName('figure').position.y, monumentBaseTop(monument));
    for (const part of ['base', 'figure']) {
      const { geometry } = scene.getObjectByName(part);
      assert.ok(geometry.index.count > 0 && geometry.boundingSphere.radius > 0);
      assert.equal(geometry.attributes.position.count, geometry.attributes.normal.count);
    }
  }
});

test('stationary reports keep a heartbeat, send world changes and wake on movement', t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const sent = [];
  const websocket = globalThis.WebSocket;
  t.after(() => { globalThis.WebSocket = websocket; });
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    send(data) { sent.push(JSON.parse(data)); }
    close() {}
  };
  const net = new SocketNet('ws://local', 'Driver', '01');
  const report = (x = 1) => net.report([x, 2], 0, 0, 0, 0, 0, '01', false, 100);
  net.socket.onopen();
  net.socket.onmessage({ data: JSON.stringify({ t: 'welcome', id: 'me' }) });
  report();
  now = 100;
  net.worldDamage({ kind: 'surface', at: [1, 2] });
  report(1.000000001);
  now = 900;
  report();
  assert.deepEqual(sent.map(msg => msg.t), ['hello', 'state', 'world-damage']);
  now = 1000;
  report();
  now = 1100;
  report(1.01);
  assert.deepEqual(sent.slice(-2).map(msg => msg.p), [[1, 2], [1.01, 2]]);
  const parked = [{ id: 'me:1', p: [1, 2] }];
  net.traffic(parked);
  now += 100;
  net.traffic(parked);
  now += 700;
  net.traffic(parked);
  net.traffic([]);
  assert.deepEqual(sent.filter(msg => msg.t === 'traffic').map(msg => msg.cars), [parked, parked, []]);
  net.close();
});

test('with no nearby peer the client skips assembling traffic and withdraws a previous list once', () => {
  let others = [], assemblies = 0;
  const sent = [];
  const fleet = new SharedTraffic({
    myId: () => 'me', vehicle: { position: [1, 2] }, others: () => others, layer: () => null,
    extras() { assemblies++; return [{ id: 'a', p: [1, 2], h: 0, s: 0 }]; },
    send: cars => sent.push(cars),
  });
  fleet.broadcast(100);
  others = [{ position: [1.2, 2] }];
  fleet.broadcast(200);
  assert.equal(assemblies, 0);
  others = [{ position: [1.01, 2] }];
  fleet.broadcast(300);
  others = [];
  fleet.broadcast(400);
  fleet.broadcast(500);
  assert.equal(assemblies, 1);
  assert.deepEqual(sent.map(cars => cars.length), [1, 0]);
});

test('request only the train model in view, once per level of detail', t => {
  const requests = [];
  t.mock.method(GLTFLoader.prototype, 'loadAsync', url => {
    requests.push(url);
    return new Promise(() => {});
  });
  const layer = trainsLayer();
  layer.fuse(standaloneUniforms());
  const show = x => layer.setCars([{ kind: 'tram', trainId: 't', index: 0, front: [x, 0], back: [x + 0.0001, 0] }], [0, 0], false);
  show(0.1);
  assert.equal(requests.length, 0);
  show(0.01);
  show(0.01);
  assert.equal(requests.length, 1);
  assert.match(requests[0], /\/trains\/lod\/tram(_old)?\.glb$/);
  show(0);
  show(0);
  assert.equal(requests.length, 2);
  assert.equal(requests[1], requests[0].replace('/lod/', '/'));
});
