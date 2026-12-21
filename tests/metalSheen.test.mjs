import './register-game.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';

const { metalSheen } = await import('../src/rendering/metalSheen.ts');
const { bindCityHaze, cityHaze, cityHazeUniforms } = await import('../src/rendering/cityHaze.ts');
const { trafficShaderSamples } = await import('../src/rendering/vehicleLayer/trafficShaderSamples.ts');

test('exhaust chrome has its own reflection program even at full mirror strength', async () => {
  const { partFinish } = await import('../src/rendering/vehicleLayer/carFinishes.ts');
  bindCityHaze(cityHazeUniforms());
  const chrome = partFinish('chrome');
  const plain = metalSheen(cityHaze(new THREE.MeshPhongMaterial()), 1, 1);
  assert.notEqual(chrome.customProgramCacheKey(), plain.customProgramCacheKey());
  assert.equal(compile(chrome).uniforms.uSheenMirror.value, 1);
  assert.notEqual(compile(chrome).fragmentShader, compile(plain).fragmentShader);
});

test('traffic prewarm covers textured metal and instanced vertex colours without uploading a skin', () => {
  bindCityHaze(cityHazeUniforms());
  const [body, wheels, recess] = trafficShaderSamples().children;
  assert.ok(body.material.map.isTexture);
  assert.equal(body.material.map.image, null);
  assert.equal(body.material.side, THREE.DoubleSide);
  assert.equal(body.material.customProgramCacheKey(),
    metalSheen(cityHaze(new THREE.MeshPhongMaterial()), 0.8, 0.6).customProgramCacheKey());
  assert.ok(wheels.isInstancedMesh);
  assert.equal(wheels.count, 0);
  assert.equal(wheels.material.vertexColors, true);
  assert.equal(wheels.geometry.attributes.color.itemSize, 3);
  assert.equal(wheels.material.customProgramCacheKey(), cityHaze(new THREE.MeshPhongMaterial()).customProgramCacheKey());
  assert.equal(recess.material.side, THREE.BackSide);
  assert.equal(recess.material.customProgramCacheKey(), wheels.material.customProgramCacheKey());
});

function compile(material) {
  const shader = { ...THREE.ShaderLib.phong, uniforms: {} };
  material.onBeforeCompile(shader);
  return shader;
}

test('clear lacquer skips metal and fire reflections while retaining tyre masking', () => {
  const paint = metalSheen(new THREE.MeshPhongMaterial(), 0, 0, 0.85, {
    floor: new THREE.Vector4(0, 1, 0, 0), top: 0.7,
  });
  const shader = compile(paint);
  assert.equal(shader.uniforms.uSheenTop.value, 0.7);
  assert.equal(shader.uniforms.uSheenCoat.value, 0.85);
  assert.match(shader.fragmentShader, /sheenRubber/);
  assert.match(shader.fragmentShader, /sheenLacquer/);
  assert.doesNotMatch(shader.fragmentShader, /sheenFire|sheenCity|sheenStreet/);
});

test('glass and metal keep distinct programs when showroom materials acquire city haze', () => {
  const glass = metalSheen(new THREE.MeshPhongMaterial(), 0, 0, 0.85);
  const metal = metalSheen(new THREE.MeshPhongMaterial(), 0.6, 0.3, 0.2);
  bindCityHaze(cityHazeUniforms());
  cityHaze(glass);
  cityHaze(metal);
  const key = glass.customProgramCacheKey();
  assert.notEqual(key, metal.customProgramCacheKey());
  assert.doesNotMatch(compile(glass).fragmentShader, /sheenFire/);
  assert.match(compile(metal).fragmentShader, /sheenFire/);

  const version = glass.version;
  metalSheen(glass, 0, 0, 0.55);
  assert.equal(glass.version, version);
  metalSheen(glass, 0.4, 0.1);
  assert.ok(glass.version > version);
  assert.equal(glass.customProgramCacheKey(), metal.customProgramCacheKey());
  assert.match(compile(glass).fragmentShader, /sheenFire/);
});
