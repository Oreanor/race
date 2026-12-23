import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
const { cars } = await import('../src/config/vehicle.config.ts');
const { roadTraffic } = await import('../src/game/net/SharedTraffic.ts');
const { loadCar, loadFarCar, carDetail } = await import('../src/rendering/vehicleLayer/carModel.ts');
const { FarCars, bestSides, placeTiles, readAtlas } = await import('../src/rendering/vehicleLayer/farCars.ts');

function models(t) {
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  t.after(() => { delete globalThis.createImageBitmap; delete globalThis.self; });
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const bytes = readFileSync(new URL('../public' + url.slice(url.indexOf('/models/')), import.meta.url));
    return this.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  });
}
/** A graphics card that sees every car grey all over, and lacquered. */
const card = () => {
  const views = [];
  return {
    views, clearPlain() {}, async prepareObject() {},
    drawPlain(root, target, camera, shots) {
      for (const shot of shots) {
        shot.aim();
        const corners = new THREE.Box3(), v = new THREE.Vector3();
        root.traverseVisible(part => { if (part.isMesh) corners.expandByObject(part); });
        let outside = 0;
        for (let i = 0; i < 8; i++) {
          v.set(i & 1 ? corners.max.x : corners.min.x, i & 2 ? corners.max.y : corners.min.y, i & 4 ? corners.max.z : corners.min.z).project(camera);
          outside = Math.max(outside, Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
        }
        views.push({ ...shot, target, outside });
      }
      return true;
    },
    async readPlain(target) {
      const half = THREE.DataUtils.toHalfFloat, pixels = new Uint16Array(target.width * target.height * 4);
      const levels = [[0.2, 0.2], [1, 1], [0.45, 0.45]];
      for (let i = 0; i < pixels.length; i += 4) {
        const [red, green] = levels[Math.floor(i * 3 / pixels.length)];
        pixels.set([half(red), half(green), half(0.2), half(1)], i);
      }
      return pixels;
    },
  };
};
const soon = async () => {};

test('a triangle is taken from the side it is seen from, and what the car hides from none', () => {
  const box = (size, at = 0) => new THREE.BoxGeometry(size, size, size).translate(at, 0, 0);
  const outer = box(2), inner = box(0.5);
  const positions = [...outer.attributes.position.array, ...inner.attributes.position.array];
  const index = [...outer.index.array, ...[...inner.index.array].map(i => i + outer.attributes.position.count)];
  const { tiles } = placeTiles([new THREE.Box3().setFromArray(positions)]);
  const sides = [...bestSides(positions, index, tiles)];
  // BoxGeometry's faces: +x -x +y -y +z -z, two triangles each; the floor is not taken
  assert.deepEqual(sides.slice(0, 12), [0, 0, 1, 1, 4, 4, -1, -1, 2, 2, 3, 3]);
  assert.ok(sides.slice(12).every(side => side === -1), 'the box inside is hidden');
});

test('the pictures of the cars do not overlap in the atlas', () => {
  const boxes = Array.from({ length: 9 }, (_, i) => new THREE.Box3(new THREE.Vector3(-1, 0, -2 - i / 3), new THREE.Vector3(1, 1.4 + i / 5, 2)));
  const { tiles, height } = placeTiles(boxes, 1024);
  assert.equal(tiles.length, 45);
  tiles.forEach((a, i) => {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= 1024 && a.y + a.height <= height);
    for (const b of tiles.slice(i + 1)) {
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
    }
  });
});

test('the outline goes on round a car in the atlas, and dull paint is told from lacquer', () => {
  const half = THREE.DataUtils.toHalfFloat, width = 12, height = 12;
  const drawn = new Uint16Array(width * height * 4 * 3);
  const put = (x, y, ...pictures) => pictures.forEach((color, layer) => drawn.set([...color, 1].map(half), ((y + layer * height) * width + x) * 4));
  put(5, 5, [1, 0, 0], [1, 1, 1], [0.45, 0.45, 0.45]);
  put(6, 5, [0, 0, 1], [1, 1, 1], [1, 1, 1]);
  // a sill, under the dark of the floor
  put(6, 6, [0, 0, 0], [0.004, 0.004, 0.004], [0.0018, 0.0018, 0.0018]);
  const data = readAtlas(drawn, width, height, [{ x: 3, y: 3, width: 6, height: 6 }]);
  const at = (x, y) => [...data.slice((y * width + x) * 4, (y * width + x) * 4 + 4)];
  assert.deepEqual(at(5, 5), [255, 0, 0, 255]);
  assert.deepEqual(at(6, 5), [0, 0, 255, 0]);
  assert.deepEqual([at(3, 3), at(3, 5)], [at(5, 5), at(5, 5)]);
  assert.deepEqual(at(8, 3), at(6, 5));
  assert.deepEqual(at(6, 6), [0, 0, 0, 128], 'lacquer, but no glints');
  assert.deepEqual(at(8, 8), at(6, 6));
  assert.deepEqual(at(0, 0), at(11, 11), 'outside the picture it is the hidden colour');
  assert.notDeepEqual(at(0, 0), at(3, 3));
  // a tenth of the lacquer left on a fire engine's red; a bus's board painted over it, unlit
  put(5, 5, [1, 0, 0], [1, 1, 1], [0.945, 0.945, 0.945]);
  assert.ok(Math.abs(readAtlas(drawn, width, height, [{ x: 3, y: 3, width: 6, height: 6 }])[(5 * width + 5) * 4 + 3] - 12.75) < 1);
  put(5, 5, [1, 1, 1], [0.1, 0.1, 0.1], [0.045, 0.045, 0.045]);
  assert.ok(readAtlas(drawn, width, height, [{ x: 3, y: 3, width: 6, height: 6, flat: true }])[(5 * width + 5) * 4 + 3] < 15);
});

test('all the traffic goes into one batch, every triangle of it and inside its own pictures', async t => {
  models(t);
  const loaded = [];
  for (const car of roadTraffic) loaded.push({ path: car.path, root: await loadFarCar(car) });
  // in the game they come ready to fade in
  for (const { root } of loaded) root.traverse(part => { if (part.isMesh) for (const material of [part.material].flat()) material.alphaHash = true; });
  const map = card(), far = new FarCars();
  assert.equal(await far.build(map, loaded, soon, () => false), true);
  const { batch } = far;
  assert.equal(map.views.length, loaded.length * 30, 'each body, and what it hides');
  assert.ok(map.views.every(view => view.outside <= 1), 'the whole body is in every picture');
  loaded.forEach(({ path, root }, i) => {
    let corners = 0;
    root.traverse(part => { if (part.isMesh) corners += part.geometry.index?.count ?? part.geometry.attributes.position.count; });
    const range = batch.getGeometryRangeAt(i);
    assert.equal(range.indexCount, corners, path);
    const { uv, position, tint } = batch.geometry.attributes, tiles = map.views.slice(i * 15, i * 15 + 5), { width } = tiles[0].target;
    const height = tiles[0].target.height / 3;
    let coloured = 0, trim = 0;
    root.traverse(part => { if (part.isMesh && [part.material].flat().every(material => material.vertexColors || material.name === 'glass')) trim += part.geometry.index?.count ?? part.geometry.attributes.position.count; });
    for (let k = range.vertexStart; k < range.vertexStart + range.vertexCount; k++) {
      assert.ok(Number.isFinite(position.getX(k)));
      const x = uv.getX(k) * width, y = uv.getY(k) * height;
      if (tint.getW(k) > 0) { coloured++; continue; }
      assert.ok(tiles.some(tile => x >= tile.x + 3 && y >= tile.y + 3 && x <= tile.x + tile.width - 3 && y <= tile.y + tile.height - 3), path);
    }
    assert.ok(trim > 0, path);
    for (let k = range.start + range.count - trim; k < range.start + range.count; k++) {
      assert.equal(tint.getW(batch.geometry.index.getX(k)), 1, `${path}: the glass, the wheels and the trim have their own colour`);
    }
    assert.ok(coloured < range.vertexCount * 0.8, `${path}: ${coloured} of ${range.vertexCount} corners without a picture`);
    root.traverse(part => { if (part.isMesh) assert.ok(part.visible && part.geometry.attributes.position, 'the model is left as it was'); });
  });
  far.dispose();
});

test('a far car is drawn by the batch where it stands, and by itself again when it is not taken', async t => {
  models(t);
  const car = cars.find(car => car.path.endsWith('/vw-bug.glb')), scene = new THREE.Scene();
  const far = new FarCars();
  await far.build(card(), [{ path: car.path, root: await loadFarCar(car) }], soon, () => false);
  const holder = new THREE.Group();
  holder.add(await loadCar(car, true));
  holder.position.set(30, 2, -200);
  holder.rotation.set(0.1, 0.7, 0, 'YXZ');
  scene.add(holder);
  const drawn = level => {
    const list = [];
    holder.traverse(part => { if (part.name === 'car-model' && part.userData.detail === level) part.traverse(mesh => { if (mesh.isMesh) list.push(mesh.material); }); });
    return list.flat();
  };
  const frame = (distance, take = true) => {
    far.begin();
    carDetail(holder, distance);
    if (take) far.take(holder);
    far.flush();
  };
  frame(300);
  assert.ok(drawn('far').every(material => material.visible), 'the batch is not in the scene yet');

  scene.add(far.batch);
  frame(300);
  assert.ok(drawn('far').length >= 3 && drawn('far').every(material => !material.visible && material.userData.batched));
  assert.equal(far.batch.used, 1);
  assert.equal(far.batch.getVisibleAt(0), true);
  scene.updateMatrixWorld(true);
  const place = far.batch.getMatrixAt(0, new THREE.Matrix4());
  const theirs = new THREE.Box3().setFromObject(holder), ours = new THREE.Box3();
  const { position } = far.batch.geometry.attributes, v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) ours.expandByPoint(v.fromBufferAttribute(position, i).applyMatrix4(place));
  const precise = new THREE.Box3();
  holder.traverse(part => { if (part.isMesh && part.parent.parent?.userData.detail === 'far') precise.expandByObject(part, true); });
  assert.ok(ours.min.distanceTo(precise.min) < 1e-3 && ours.max.distanceTo(precise.max) < 1e-3);
  assert.ok(theirs.containsBox(ours.expandByScalar(-0.3)));

  for (const material of drawn('far')) material.opacity = 0.25;
  frame(300);
  assert.equal(far.batch.faded[0], 0.75);
  for (const material of drawn('far')) material.opacity = 0;
  frame(300);
  assert.equal(far.batch.used, 0);
  assert.equal(far.batch.getVisibleAt(0), false);
  for (const material of drawn('far')) material.opacity = 1;

  frame(300, false);
  assert.ok(drawn('far').every(material => material.visible && !material.userData.batched));
  frame(80);
  assert.ok(drawn('far').every(material => material.visible));
  assert.equal(far.batch.used, 0, 'a nearer model is never in the batch');
  frame(300);
  far.batch.visible = false;
  frame(300);
  assert.ok(drawn('far').every(material => material.visible), 'a hidden batch leaves the cars to themselves');
  far.dispose();
});
