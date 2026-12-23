import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

// The four cars built from scans by scripts/scan-cars.mjs, in thousandths of their length:
// x back from the nose, y up from the ground, z to the car's left.
const { modelLoader } = await import('../src/rendering/modelLoader.ts');
const { shapes } = await import('../scripts/car-parts/scanShapes.mjs');
const { cars } = await import('../src/config/vehicle.config.ts');
const { loadCar, loadFarCar } = await import('../src/rendering/vehicleLayer/carModel.ts');
const { placeRoadHeadlights } = await import('../src/rendering/vehicleLayer/roadHeadlights.ts');
const names = ['gaz-24-militia', 'gt40', 'lada-niva', 'supra-82'];

async function parse(path) {
  const bytes = readFileSync(new URL('../public/models/' + path, import.meta.url));
  return modelLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
}
async function surface(path) {
  const { scene } = await parse(path);
  scene.updateMatrixWorld(true);
  scene.traverse(node => { if (node.isMesh) node.material.side = THREE.DoubleSide; });
  return (origin, dir) => new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...dir)).intersectObject(scene)[0];
}

// Lines of sight at the panes: just inside the edge there is glass, a little outside it the body.
const above = (x, z) => [[x, 600, z], [0, -1, 0]], beside = s => (x, y) => [[x, y, 400 * s], [0, 0, -s]];
const ahead = (y, z) => [[-200, y, z], [1, 0, 0]], behind = (y, z) => [[1200, y, z], [-1, 0, 0]];
const panes = {
  'gaz-24-militia': s => [[ahead, [270, 60 * s], [312, 60 * s]], [behind, [260, 60 * s], [316, 60 * s]],
    [beside(s), [450, 250], [450, 202]], [beside(s), [590, 250], [590, 202]], [beside(s), [590, 250], [494, 250]]],
  'gt40': s => [[above, [345, 40 * s], [280, 40 * s]], [above, [720, 40 * s], [848, 40 * s]], [beside(s), [510, 185], [510, 150]]],
  'lada-niva': s => [[ahead, [380, 80 * s], [444, 80 * s]], [behind, [350, 100 * s], [280, 100 * s]],
    [behind, [350, 100 * s], [412, 100 * s]], [behind, [320, 130 * s], [320, 154 * s]],
    [beside(s), [540, 360], [540, 284]], [beside(s), [740, 360], [740, 284]], [beside(s), [740, 360], [622, 360]]],
  'supra-82': s => [[above, [420, 60 * s], [310, 90 * s]], [above, [820, 60 * s], [925, 60 * s]],
    [beside(s), [540, 220], [540, 172]], [beside(s), [720, 215], [720, 174]], [above, [600, 60 * s], [690, 60 * s]]],
};
for (const name of names) test(name + ' is glazed on both sides at every distance', async () => {
  for (const tier of ['', 'mid/', 'lod/']) {
    const hit = await surface(tier + name + '.glb');
    for (const s of [-1, 1]) for (const [view, inside, outside] of panes[name](s)) {
      assert.equal(hit(...view(...inside))?.object.name, 'glass', `${tier}${name} pane at ${inside}`);
      const edge = hit(...view(...outside));
      assert.ok(edge && edge.object.name !== 'glass', `${tier}${name} body at ${outside}`);
    }
  }
});

test('every pane lies in its frame: the trim meets the glass all round, close under the metal', async () => {
  for (const name of names) for (const tier of ['', 'mid/', 'lod/']) {
    const { scene } = await parse(tier + name + '.glb');
    scene.updateMatrixWorld(true);
    const corners = mesh => { const p = mesh.geometry.attributes.position; return Array.from({ length: p.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld)); };
    let glass, trim, body;
    scene.traverse(node => { if (node.isMesh) { if (node.name === 'glass') glass = node; else if (['matte', 'chrome'].includes(node.name)) trim = node; else body ??= node; } });
    assert.ok(trim, tier + name + ' has its trims');
    const strip = corners(trim), top = new THREE.Box3().setFromObject(body).max.y;
    for (const p of corners(glass)) {
      assert.ok(p.y < top, `${tier}${name} glass above the roof at ${p.toArray()}`);
      assert.ok(strip.some(q => q.distanceTo(p) < 0.6), `${tier}${name} glass out of its trim at ${p.toArray()}`);
    }
  }
});

test('the wheels of the scanned cars turn free of their arches', async () => {
  for (const name of names) for (const tier of ['', 'mid/', 'lod/']) {
    const hit = await surface(tier + name + '.glb');
    const { userData: { wheelMounts } } = (await parse(tier + name + '.glb')).scene;
    assert.equal(wheelMounts.length, 4, name);
    assert.deepEqual(wheelMounts.filter(w => w.side === 1).map(w => w.x), shapes[name].arches.map(a => a[3]), name);
    for (const { x, y, r, face, side } of wheelMounts) for (const angle of [30, 60, 90, 120, 150]) {
      // from the hub up to the arch: the wing is beyond the tyre, or hangs outside it (the Volga's back wheels)
      const a = angle * Math.PI / 180, dir = [Math.cos(a), Math.sin(a), 0];
      const wall = hit([x, y, face - side * 8], dir);
      const wing = hit([x + r * dir[0], y + r * dir[1], 400 * side], [0, 0, -side]);
      assert.ok(!wall || wall.distance > r || wing?.point.z * side > Math.abs(face), `${tier}${name} arch at ${x}, ${angle}: ${wall?.distance}`);
    }
  }
});

test('the tails follow the drawings: the GT40 bay, the Niva lamps, the Supra wing', async () => {
  for (const tier of ['', 'mid/']) {
    const gt = await surface(tier + 'gt40.glb');
    const depth = (y, z) => gt(...behind(y, z)).point.x;
    assert.ok(depth(95, -110) - depth(95, 70) > 20, tier + 'the bay beside the louvres is deep');
    for (const z of [-150, 150]) for (const y of [119, 86]) {
      const plane = 950 + 0.36 * (y - 50);
      assert.ok(depth(y, z) >= plane - 1, `${tier}lamp at ${z},${y}`);
    }
    const niva = await surface(tier + 'lada-niva.glb');
    const lamp = z => niva(...behind(186, z)).point.x;
    for (const s of [-1, 1]) assert.ok(lamp(96 * s) - lamp(86 * s) > 1.5, tier + 'the lamps stand out of their panel');
    const supra = await surface(tier + 'supra-82.glb');
    const blade = supra(...above(930, 60)).point.y, deck = supra([930, 209, 60], [0, -1, 0]).point.y;
    assert.ok(blade > 210 && blade - deck > 15, tier + 'daylight under the wing');
  }
});

test('the beams of the scanned cars start at their lamps', async t => {
  globalThis.self = globalThis;
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  t.mock.method(GLTFLoader.prototype, 'loadAsync', url => parse(url.slice(url.indexOf('/models/') + 8)));
  const pair = new THREE.Group().add(new THREE.Object3D(), new THREE.Object3D());
  for (const name of names) for (const near of [true, false]) {
    const car = cars.find(c => c.path === `/models/${name}.glb`), model = await (near ? loadCar(car) : loadFarCar(car));
    model.updateMatrixWorld(true);
    placeRoadHeadlights(pair, new THREE.Group(), car, near);
    for (const { position } of pair.children) {
      const hit = new THREE.Raycaster(new THREE.Vector3(position.x, position.y, car.length), new THREE.Vector3(0, 0, -1))
        .intersectObject(model).find(h => !h.object.userData.beacon);
      assert.ok(hit.point.distanceTo(position) < 0.006, `${name} ${near ? 'near' : 'far'}`);
    }
  }
});
