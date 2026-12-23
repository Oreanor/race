import './register-game.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Frustum, PerspectiveCamera, Matrix4 } from 'three';

const { trainsLayer } = await import('../src/rendering/TrainsLayer.ts');
const { startupAssetsReady } = await import('../src/rendering/startupAssets.ts');

test('rail paint is prepared after the other layers attach, without loading or drawing a train', async t => {
  const load = t.mock.method(GLTFLoader.prototype, 'loadAsync', () => new Promise(() => {}));
  const layer = trainsLayer();
  let sample, released = false, finish;
  const pending = new Promise(resolve => { finish = resolve; });
  layer.onAdd({ faceSide: 0, prepareObject(mesh) {
    sample = mesh;
    mesh.material.addEventListener('dispose', () => { released = true; });
    return pending;
  } });
  assert.equal(sample, undefined);
  assert.equal(startupAssetsReady(), false);
  await Promise.resolve();
  assert.equal(sample.isInstancedMesh, true);
  assert.equal(sample.count, 0);
  assert.equal(sample.parent, null);
  assert.equal(sample.material.isMeshStandardMaterial, true);
  assert.equal(sample.material.customProgramCacheKey(), 'rail-paint-hazed');
  assert.equal(load.mock.callCount(), 0);
  finish();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(startupAssetsReady(), true);
  assert.equal(released, false);
  layer.onRemove();
  assert.equal(released, true);
});

test('changing travel direction keeps the loaded locomotive facing the same way on a slope', async t => {
  const pending = [];
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const task = readFile(new URL('../public' + url, import.meta.url)).then(bytes =>
      this.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), ''));
    pending.push(task);
    return task;
  });
  const layer = trainsLayer();
  layer.onAdd({ groundAt: p => p[0] * 10000, triggerRepaint() {}, castMovingShadow: () => 0, async prepareObject() {} });
  t.after(() => layer.onRemove());
  const car = { trainId: 'rail-1', index: 0, kind: 'rail', reversed: false, front: [0.0001, 0.00006], back: [0, 0] };
  const draw = pose => {
    layer.setCars([pose], [0, 0], true);
    return layer.scene.children.filter(mesh => mesh.count).map(mesh => Array.from(mesh.instanceMatrix.array.slice(0, 16)));
  };
  draw(car);
  assert.ok(pending.length);
  await Promise.all(pending);
  const before = draw(car);
  assert.ok(before.length);
  assert.equal(layer.carAltitude(car.trainId, car.index, 0), 0);
  assert.equal(layer.carAltitude(car.trainId, car.index), 0.5);
  const after = draw({ ...car, reversed: true, front: car.back, back: car.front });
  assert.equal(layer.carAltitude(car.trainId, car.index, 1), 1);
  assert.deepEqual(after, before);
  const camera = new PerspectiveCamera(65,1,0.1,2000);
  const frustum = new Frustum();
  const visible = () => {
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    const active = layer.scene.children.filter(mesh=>mesh.count);
    assert.ok(active.length && active.every(mesh=>mesh.frustumCulled));
    return active.some(mesh=>frustum.intersectsObject(mesh));
  };
  const from = y => layer.setCars([car],[0,y],true);
  from(-.001);
  assert.ok(visible());
  from(.001);
  assert.ok(!visible());
  camera.rotation.y=Math.PI;
  assert.ok(visible());
  from(-.001);
  assert.ok(!visible());
  assert.equal(layer.carAltitude(car.trainId, car.index),0.5);
});
