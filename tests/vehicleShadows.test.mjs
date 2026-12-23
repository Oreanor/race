import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const { cars } = await import('../src/config/vehicle.config.ts');
const { offsetPosition, VehicleController } = await import('../src/game/VehicleController.ts');
const { vehicleLayer } = await import('../src/rendering/VehicleLayer.ts');
const { loadCar } = await import('../src/rendering/vehicleLayer/carModel.ts');
const { ThreeMap } = await import('../src/world3d/map/ThreeMap.ts');
const { SunShadow, shadowUniforms } = await import('../src/world3d/map/sunShadow.ts');

async function trafficScene(t) {
  // Load both levels of detail locally, without a browser or a GPU.
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  globalThis.document = { createElement: () => ({ getContext: () => ({
    createRadialGradient: () => ({ addColorStop() {} }), fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, save() {}, restore() {},
  }) }) };
  t.after(() => { delete globalThis.self; delete globalThis.createImageBitmap; delete globalThis.document; });
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const data = readFileSync(new URL('../public' + url.slice(url.indexOf('/models/')), import.meta.url));
    return this.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  });
  const car = cars.find(c => c.path.endsWith('/ford-32-tudor.glb'));
  await loadCar(car, true);
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const uniforms = shadowUniforms();
  const near = new SunShadow(uniforms, 'near'), moving = new SunShadow(uniforms, 'moving');
  near.setMode('soft');
  moving.setMode('soft');
  const map = Object.assign(Object.create(ThreeMap.prototype), {
    uniforms, nearShadow: near, movingShadow: moving, sunShadow: new SunShadow(uniforms),
    casterAt: new THREE.Vector3(), movingCasters: new Set(),
    groundAt: () => 0, waterLevelAt: () => null, surfaceAt: () => 'paved', triggerRepaint() {}, prepareObject() {},
    prepareTrafficBuffers() {}, // CPU-only fixture has no GPU warm-up scene
    world: { raycastBuildings: () => null },
  });
  const here = [0, 0], still = new THREE.Vector3(), sun = new THREE.Vector3(0, 1, 0);
  const layer = vehicleLayer(car, new VehicleController(here, 0), () => 0, () => 0, () => 0, () => {});
  t.after(() => { layer.onRemove(); near.dispose(); moving.dispose(); });
  layer.fuse();
  layer.onAdd(map);
  const spec = { id: 'kerb', car, driver: car.name, heading: 0, parked: true, position: offsetPosition(here, 0, 12) };
  const existing = new Set(layer.scene.children);
  layer.setExtraTargets([spec]);
  const root = layer.scene.children.find(node => !existing.has(node) && node.isGroup);
  const shadow = layer.scene.children.find(node => !existing.has(node) && node.isMesh && node.renderOrder === 1);
  await new Promise(resolve => setImmediate(resolve));

  // Each map keeps the last pose submitted to it until it is drawn again.
  const poses = new Map();
  let bound;
  const renderer = {
    getRenderTarget: () => bound, setRenderTarget(target) { bound = target; },
    clear() {}, compile() {}, properties: { get: () => ({}) },
    render(scene) {
      poses.delete(bound);
      scene.traverseVisible(mesh => {
        if (mesh.isMesh && root.getObjectById(mesh.id)) poses.set(bound, root.matrixWorld.clone());
      });
    },
  };
  moving.drawMoving(renderer, [], still, still, sun, 1);
  function frame(ms) {
    now += ms;
    layer.render(null, { defaultProjectionData: { mainMatrix: new THREE.Matrix4().toArray() } });
    layer.scene.updateMatrixWorld();
    near.update(renderer, layer.scene, still, still, sun, 1, now);
    moving.drawMoving(renderer, map.movingCasters, still, still, sun, 1, true);
    map.movingCasters.clear();
  }
  frame(0);
  assert.equal(poses.size, 0, 'a fully transparent car must not cast a solid shadow');
  assert.equal(shadow.visible, false);
  await new Promise(resolve => setImmediate(resolve)); // the first frame requested the detailed car
  frame(300);
  assert.equal(poses.size, 0);
  assert.ok(shadow.visible && shadow.material.opacity > 0 && shadow.material.opacity < 0.4);
  frame(350); // finish fading in
  frame(500); // let the static map refresh
  return { here, spec, layer, root, shadow, moving, poses, frame, map };
}

test('a parked car can slide, drive off and disappear without leaving a shadow behind', async t => {
  const { here, spec, layer, root, shadow, poses, frame } = await trafficScene(t);
  assert.deepEqual([...poses.values()], [root.matrixWorld]);
  layer.setExtraTargets([{ ...spec, heading: 0.6, position: offsetPosition(here, 5, 10) }]);
  frame(16);
  assert.deepEqual([...poses.values()], [root.matrixWorld], 'the parked car was pushed sideways');
  layer.setExtraTargets([{ ...spec, parked: undefined, speed: 8, position: offsetPosition(here, 6, 10) }]);
  frame(16);
  assert.deepEqual([...poses.values()], [root.matrixWorld], 'the same car drove off');
  assert.notEqual(root.getObjectByName('wheel-steer').children[0].rotation.z, 0);
  layer.setExtraTargets([]);
  frame(16);
  assert.equal(poses.size, 0);
});

test('a traffic silhouette stays under its car on flat ground when shadow maps are off', async t => {
  const { here, spec, layer, root, shadow, moving, frame } = await trafficScene(t);
  moving.setMode('off');
  for (const [east, north, heading] of [[5, 10, Math.PI / 2], [3, 8, Math.PI / 2], [6, 12, 1.8]]) {
    layer.setExtraTargets([{ ...spec, position: offsetPosition(here, east, north), heading }]);
    frame(16);
    assert.ok(shadow.visible);
    const gap = shadow.position.distanceTo(root.position);
    assert.ok(gap < 0.25, `overhead shadow was ${gap.toFixed(2)} m from the car`);
    assert.ok(shadow.scale.z > shadow.scale.x, 'the cached silhouette runs along the car');
    assert.ok(shadow.quaternion.angleTo(root.quaternion) < 1e-6);
  }
});

test('one sun for all: a low sun stretches a silhouette, a set one leaves only the shade underfoot', async t => {
  const { shadow, moving, frame, map } = await trafficScene(t);
  const sunAt = degrees => { map.lighting = { sunPos: { altitude: degrees * Math.PI / 180, azimuth: Math.PI / 2 } }; };
  // Low has no maps. In the morning the car's own silhouette runs away from the sun, not straight down.
  moving.setMode('off');
  sunAt(6);
  frame(16);
  assert.ok(shadow.visible);
  const lean = Math.max(shadow.scale.x, shadow.scale.z);
  assert.ok(lean > 9, `a 4 m car at 6° cast only ${lean.toFixed(1)} m`);
  sunAt(40);
  frame(16);
  assert.ok(Math.max(shadow.scale.x, shadow.scale.z) < lean * 0.75, 'shorter toward noon');
  // no sun: the ready mark under the car, its own size
  sunAt(-3);
  frame(16);
  assert.ok(shadow.visible && shadow.scale.z < 4.6 && shadow.scale.x < 2.6);
});

test('the shade underfoot gives way to the sun as the map takes over', async t => {
  const { shadow, moving, frame, map } = await trafficScene(t);
  moving.setMode('soft');
  frame(16);
  const inSun = shadow.visible ? shadow.material.opacity : 0;
  assert.ok(inSun > 0.2 && inSun < 0.35, 'near us it stands on the ground even in a house\'s shade');
  const cast = map.castMovingShadow;
  const shades = [0.75, 0.5, 0].map(share => {
    map.castMovingShadow = () => share;
    frame(16);
    return shadow.visible ? shadow.material.opacity : 0;
  });
  map.castMovingShadow = cast;
  assert.ok(inSun < shades[0] && shades[0] < shades[1] && shades[1] < shades[2] && shades[2] <= 0.42 + 1e-9, String(shades));
});
