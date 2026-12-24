import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CLOSE, DISTANT, FAR, Forest, NORMAL, forestUniforms } from '../src/world3d/map/forest.ts';
import { createCloseTreeModels, createFarFloraModels, createFloraModels } from '../src/world3d/map/floraModels.ts';
import { FLORA_MODELS } from '../src/world3d/tiles/flora.ts';
import { graphicsQuality } from '../src/game/graphicsQuality.ts';
// (these two need the '@/' paths, so only after the loader)
const { VegetationRenderer } = await import('../src/world3d/map/vegetation.ts');
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');

const flora = createFloraModels(), close = createCloseTreeModels(), far = createFarFloraModels(flora), distant = createFarFloraModels(flora, false);
const shapes = FLORA_MODELS.map((id, i) => (id.startsWith('tree_') ? [close[i], flora[i], far[i], distant[i]] : []));

function stand() {
  const uniforms = forestUniforms(), eye = new THREE.Vector3();
  uniforms.uToNormal.value.set(120, 160);
  uniforms.uToFar.value.set(520, 650);
  uniforms.uToDistant.value.set(900, 1100);
  const material = new THREE.ShaderMaterial({ uniforms: { uCameraPos: { value: eye }, uExag: { value: 1 } } });
  const forest = new Forest(shapes, material, uniforms);
  const everything = new THREE.Frustum(...[[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(n => new THREE.Plane(new THREE.Vector3(...n), 1e5)) as [THREE.Plane, THREE.Plane, THREE.Plane, THREE.Plane, THREE.Plane, THREE.Plane]);
  /** what is drawn: a map of the plant's place in the table to its levels */
  const drawn = () => {
    const list = uniforms.uPicks.value!.image.data as Uint32Array, out = new Map<number, number[]>();
    for (let d = 0; d < forest._multiDrawCount; d++) {
      const at = list[d * 4], level = list[d * 4 + 1];
      for (let i = 0; i < forest._multiDrawInstances![d]; i++) {
        const slot = list[4096 * 4 + at + i];
        out.set(slot, [...out.get(slot) ?? [], level].sort());
      }
    }
    return out;
  };
  const look = (x: number, above = 0, aloft = 0) => {
    eye.set(x, above, 0);
    uniforms.uViewer.value.set(x, 0, above, 1);
    uniforms.uAloft.value = aloft;
    forest.choose(everything, 1e5);
    return drawn();
  };
  return { forest, uniforms, look, everything, drawn };
}

function batch(xs: number[], kind = 'tree_round') {
  const geometry = new THREE.BufferGeometry(), n = xs.length;
  const add = (name: string, size: number, value: number) => geometry.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(n * size).fill(value), size));
  add('iGround', 1, 0); add('iBark', 3, 0.5); add('iTraits', 4, 1); add('iChar', 1, 0); add('iBreak', 1, 0);
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), n);
  xs.forEach((x, i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, 0, 0)));
  return { mesh, kind: FLORA_MODELS.indexOf(kind as never) };
}

function tile(x = 0) {
  const group = new THREE.Group();
  group.position.x = x;
  group.updateMatrixWorld();
  return group;
}

test('every tree is drawn at the level its own distance asks for, by one list', () => {
  const { forest, look } = stand();
  const { mesh, kind } = batch([50, 140, 300, 580, 800, 1000, 1500]);
  assert.ok(forest.plant(mesh, kind, tile(), { fade: 1 }));
  const levels = [...look(0).entries()].sort((a, b) => a[0] - b[0]).map(entry => entry[1]);
  assert.deepEqual(levels, [[CLOSE], [CLOSE, NORMAL], [NORMAL], [NORMAL, FAR], [FAR], [FAR, DISTANT], [DISTANT]]);
  assert.equal(forest.plants, 7);
});

test('no tree is ever left out on the way between two levels, across the ground or upwards', () => {
  const { forest, look } = stand();
  const { mesh, kind } = batch([0]);
  forest.plant(mesh, kind, tile(), { fade: 1 });
  for (let x = 0; x < 1300; x += 7) assert.equal(look(x).size, 1, `${x} m away`);
  for (let k = 0; k <= 1; k += 0.05) assert.equal(look(30, 80 + 200 * k, 1100 * k).size, 1);
  assert.deepEqual([...look(30, 280, 1100).values()], [[DISTANT]], 'from high above the trees right below are plain crowns');
  assert.deepEqual([...look(30).values()], [[CLOSE]], 'and full trees again on the ground');
});

test('a felled or burnt tree changes in the table, a removed tile gives its place back', () => {
  const { forest, uniforms, look } = stand();
  const near = tile(), next = tile(400), first = batch([10, 20]), second = batch([10, 20, 30], 'tree_spruce');
  forest.plant(first.mesh, first.kind, near, { fade: 1 });
  forest.plant(second.mesh, second.kind, next, { fade: 0.5 });
  look(0);
  const cell = (slot: number, k: number) => (uniforms.uPlants.value!.image.data as Float32Array)[slot * 24 + k];
  const tag = cell(1, 20);
  assert.equal(cell(1, 3), 20);
  first.mesh.setMatrixAt(1, new THREE.Matrix4().makeTranslation(25, 0, 0));
  first.mesh.instanceMatrix.needsUpdate = true;
  const chars = first.mesh.geometry.getAttribute('iChar') as THREE.InstancedBufferAttribute;
  chars.setX(1, 1);
  chars.needsUpdate = true;
  look(0);
  assert.equal(cell(1, 3), 25);
  assert.equal(cell(1, 20), tag + 4);
  forest.clearTile(near);
  assert.equal(forest.plants, 3);
  assert.deepEqual([...look(0).keys()].sort(), [2, 3, 4]);
  const third = batch([1, 2]);
  forest.plant(third.mesh, third.kind, tile(-400), { fade: 1 });
  assert.deepEqual([...look(0).keys()].sort(), [0, 1, 2, 3, 4], 'the freed places are used again');
});

test('the shadow maps get their own list and the picture keeps its own', () => {
  const { forest, look, drawn } = stand();
  const { mesh, kind } = batch([10, 200]);
  forest.plant(mesh, kind, tile(), { fade: 1 });
  const seen = look(0);
  const strip = new THREE.Frustum(...[[1, 0, 0, 50], [-1, 0, 0, 50], [0, 1, 0, 1e4], [0, -1, 0, 1e4], [0, 0, 1, 1e4], [0, 0, -1, 1e4]].map(([x, y, z, w]) => new THREE.Plane(new THREE.Vector3(x, y, z), w)) as [THREE.Plane, THREE.Plane, THREE.Plane, THREE.Plane, THREE.Plane, THREE.Plane]);
  assert.equal(forest.cast(strip), true);
  assert.deepEqual([...drawn().keys()], [0]);
  forest.castDone();
  assert.deepEqual(drawn(), seen);
});

test('more plants than the table holds at first: it grows and forgets none', () => {
  const { forest, uniforms, look } = stand();
  for (let t = 0; t < 40; t++) {
    const { mesh, kind } = batch(Array.from({ length: 500 }, (_, i) => i / 10));
    assert.ok(forest.plant(mesh, kind, tile(t), { fade: 1 }));
  }
  assert.equal(forest.plants, 20000);
  assert.equal(look(0).size, 20000);
  const data = uniforms.uPlants.value!.image.data as Float32Array;
  assert.ok(Math.abs(data[(19999) * 24 + 3] - 49.9) < 1e-4);
});

test('from the air Medium simplifies the trees, Medium and High drop the clutter sooner, Ultra keeps all', () => {
  const lamp = { uniform: new THREE.Vector2(), from: 100, to: 200, clutter: true };
  const seen = (quality: 'medium' | 'high' | 'ultra', above: number, flight: number) => {
    const uniforms = [forestUniforms(), forestUniforms()];
    const vegetation = Object.assign(Object.create(VegetationRenderer.prototype), {
      forests: [{}, {}], forestUniforms: uniforms, fades: [lamp], smallFade: { value: new THREE.Vector2() }, lodScale: 1, floraScale: 1, aloft: 0, beamsLit: false,
    });
    const world = Object.assign(Object.create(WorldTiles.prototype), {
      vegetation, tiles: new Map(), groundContact: { update() {} }, contactTiles: () => [], sceneScale: 1, revision: 0,
      detailAt: { x: 0, z: 0, above: 0, flight: 0, revision: -1, beams: false, time: 0 },
    });
    world.setLook(graphicsQuality(quality, 1));
    world.updateFloraDetail(new THREE.Vector3(), above, flight);
    return { round: uniforms[0].uAloft.value, clutter: lamp.uniform.y, small: vegetation.smallFade.value.y, sooner: uniforms[0].uViewer.value.w };
  };
  const street = seen('medium', 2, 0), air = seen('medium', 350, 1);
  assert.equal(street.round, 0);
  assert.ok(air.round >= 1100 && air.clutter < street.clutter && air.small < street.small);
  for (const quality of ['high', 'ultra'] as const) {
    const low = seen(quality, 2, 0), high = seen(quality, 350, 1);
    assert.equal(high.round, 0, quality);
    if (quality === 'ultra') assert.equal(high.clutter, low.clutter);
    else assert.ok(high.clutter < low.clutter && high.clutter > street.clutter);
    assert.equal(high.sooner, 1.75, quality);
    assert.ok(low.clutter >= 2 * street.clutter);
  }
});
