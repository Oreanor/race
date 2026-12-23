import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const { cars } = await import('../src/config/vehicle.config.ts');
const { loadCarDecals, writeCarDecals } = await import('../src/game/save.ts');
const { garagePaint } = await import('../src/rendering/vehicleLayer/garagePaint.ts');
const { loadCar, disposeObject } = await import('../src/rendering/vehicleLayer/carModel.ts');
const { stockBodyColor, hasDecals, decalsByDefault } = await import('../src/rendering/vehicleLayer/bodyPaint.ts');

test('factory colours and both stripe settings match the model in every showroom', () => {
  for (const car of cars) {
    const color = stockBodyColor(car.path);
    if (color) assert.match(color, /^#[0-9a-f]{6}$/i, car.name);
    const stock = decalsByDefault(car.path);
    if (stock) assert.ok(hasDecals(car.path));
    for (const on of [!stock, stock]) {
      writeCarDecals(car.id, on, stock);
      assert.equal(loadCarDecals(car.id, stock), on, car.name);
    }
  }
});

test('a live paint uniform belongs to one preview, including after shader recompilation', async t => {
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const data = readFileSync(new URL('../public' + url.slice(url.indexOf('/models/')), import.meta.url));
    return this.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  });
  const beetle = cars.find(c => c.path.endsWith('/vw-bug.glb'));
  const [preview, other, traffic] = await Promise.all([loadCar(beetle), loadCar(beetle), loadCar(beetle, true)]);
  t.after(() => [preview, other, traffic].forEach(disposeObject));
  const paint = garagePaint(preview);
  assert.equal(paint.stock, '#eea319');
  assert.equal(garagePaint(traffic), undefined);
  const compile = root => {
    const shader = { ...THREE.ShaderLib.phong, uniforms: {} };
    const body = root.getObjectByName('car-model').getObjectByProperty('isMesh', true);
    body.material.onBeforeCompile(shader, {});
    return shader.uniforms;
  };
  const uniforms = compile(preview);
  const glass = uniforms.uGlassTint.value.clone();
  paint.color.set('#2266ee');
  assert.equal(uniforms.uBodyColor.value.getHexString(), '2266ee');
  assert.equal(compile(preview).uBodyColor.value, paint.color);
  assert.ok(uniforms.uGlassTint.value.equals(glass));
  assert.equal(compile(other).uBodyColor.value.getHexString(), 'eea319');
  assert.equal(compile(traffic).uBodyColor.value.getHexString(), 'eea319');
  assert.equal(paint.stock, '#eea319');
  assert.equal(stockBodyColor('/models/vaz2108.glb'), '#a3a9af');
});

test('makers\' stripes go on only by the garage switch of their own copy; traffic stays plain', async t => {
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const data = readFileSync(new URL('../public' + url.slice(url.indexOf('/models/')), import.meta.url));
    return this.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  });
  // The Mustangs, Beetle, Haval, GT40 and the militia Volga wear theirs unless the garage takes them off.
  assert.deepEqual(cars.filter(c => hasDecals(c.path)).map(c => c.path).sort(),
    ['/models/audi-quattro-87.glb', '/models/bmw-m3-e30.glb', '/models/dodge-hellcat.glb', '/models/gaz-24-militia.glb', '/models/gt40.glb', '/models/haval-f7.glb', '/models/lada-niva.glb', '/models/mustang-2018.glb', '/models/mustang-65.glb', '/models/nissan-note.glb', '/models/supra-82.glb', '/models/vw-bug.glb']);
  const compile = root => {
    const shader = { ...THREE.ShaderLib.phong, uniforms: {} };
    const body = root.getObjectByName('car-model').getObjectByProperty('isMesh', true);
    body.material.onBeforeCompile(shader, {});
    return shader;
  };
  for (const file of ['bmw-m3-e30.glb', 'nissan-note.glb', 'dodge-hellcat.glb']) {
    const car = cars.find(c => c.path.endsWith('/' + file));
    const [preview, other, traffic] = await Promise.all([loadCar(car), loadCar(car), loadCar(car, true)]);
    t.after(() => [preview, other, traffic].forEach(disposeObject));
    const shader = compile(preview);
    assert.match(shader.fragmentShader, /uniform float uDecals;/);
    assert.equal(shader.uniforms.uDecals.value, 0);
    garagePaint(preview).decals.value = 1;
    assert.equal(compile(preview).uniforms.uDecals.value, 1);
    assert.equal(compile(other).uniforms.uDecals.value, 0);
    assert.equal(compile(traffic).uniforms.uDecals.value, 0);
  }
});

test('models with a dedicated material expose only the colour of their own copy', async t => {
  for (const name of ['Kestrel Fighter', 'Spider Walker', 'Flying Saucer']) {
    const car = cars.find(c => c.name === name);
    const model = await loadCar(car);
    t.after(() => disposeObject(model));
    const paint = garagePaint(model);
    assert.ok(paint, name);
    let bound = false;
    model.traverse(part => {
      if (part.material?.color === paint.color || part.material?.uniforms?.tint?.value === paint.color) bound = true;
    });
    assert.ok(bound, name);
  }
});
