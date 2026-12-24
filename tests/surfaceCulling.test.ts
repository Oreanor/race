import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { surfaceMetadata } from '../src/world3d/tiles/surfaceGeometry.ts';
import { SurfaceSelection } from '../src/world3d/map/surfaceCulling.ts';

for (const Index of [Uint16Array, Uint32Array]) {
  test(`surface cells preserve painter order, terrain lift and buffer size for ${Index.name}`, () => {
    const positions = new Float32Array([
      0,0,0, 1,0,0, 0,0,1,
      60,0,0, 61,0,0, 60,0,1,
      60,0,60, 61,0,60, 60,0,61,
      0,0,60, 1,0,60, 0,0,61,
    ]);
    const heights = new Float32Array([10,10,10, 0,0,0, 0,0,0, 0,0,0]);
    const source = new Index(4096 * 3);
    // Alternate regions, then finish with a long contiguous visible run.
    for (let i=0; i<4096; i++) {
      const start = i < 4000 ? (i % 4) * 3 : 0;
      source.set([start, start+1, start+2], i*3);
    }
    const original = source.slice();
    const {cells} = surfaceMetadata(positions, heights, source);
    assert.ok(cells);
    const selection = new SurfaceSelection(cells, source);
    const geometry = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(source, 1));
    const view = (width: number, x: number, z: number, relief: number) => {
      const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makeScale(1/width, 1/5, 1/width));
      return selection.update(geometry, frustum, new THREE.Box3(), new THREE.Vector3(x,0,z), .5, relief);
    };
    const active = () => geometry.index!.array.slice(0,geometry.drawRange.count);
    assert.equal(view(16,-15,0,0), source.byteLength);
    assert.deepEqual(active(), original.filter(k=>k<6));
    const version = geometry.index!.version;
    assert.equal(view(16,-15,0,0), 0);
    assert.equal(geometry.index!.version, version);
    assert.equal(view(16,-15,0,1), 0);
    assert.equal(geometry.index!.version, version, 'small motion inside the exit margin reuses the buffer');
    assert.equal(view(16,-15,0,2), 0);
    assert.deepEqual(active(), original.filter(k=>k>=3 && k<6));
    assert.equal(view(16,-15,-30,1), 0);
    assert.deepEqual(active(), original.filter(k=>k>=6));
    assert.equal(view(50,0,0,0), -source.byteLength);
    assert.equal(geometry.index!.array, source);
    assert.deepEqual(active(), original);
    assert.equal(view(4,-100,-100,0), 0);
    assert.equal(geometry.drawRange.count, 0);
    assert.equal(view(4,0,0,0), source.byteLength);
    assert.equal(selection.release(geometry), -source.byteLength);
    assert.equal(selection.release(geometry), 0);
    assert.deepEqual(source, original);
    assert.equal(view(4,0,0,0), source.byteLength);
    assert.deepEqual(active(), original.filter(k=>k<3));
  });
}

test('a surface triangle crossing several cells stays visible at its far corner', () => {
  const p = new Float32Array([0,0,0, 100,0,0, 100,0,1]);
  const g = new Float32Array(3);
  const indices = new Uint16Array(4096*3);
  for (let i=0; i<indices.length; i++) indices[i] = i%3;
  assert.equal(surfaceMetadata(p,g,indices.subarray(0,3)).cells, undefined);
  const { cells } = surfaceMetadata(p,g,indices);
  assert.ok(cells);
  const geometry = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(indices,1));
  const selection = new SurfaceSelection(cells,indices);
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4());
  selection.update(geometry,frustum,new THREE.Box3(),new THREE.Vector3(-100,0,0),1,0);
  assert.equal(geometry.drawRange.count,indices.length);
});

test('a flight turn reuses the surface fringe without missing a cell or changing triangle order', () => {
  const positions = new Float32Array([0, 40, 80, 120].flatMap(x => [x,0,0, x+1,0,0, x,0,1]));
  const source = Uint16Array.from({ length: 4096 * 3 }, (_, i) => i % 12);
  const { cells } = surfaceMetadata(positions, new Float32Array(12), source);
  assert.ok(cells);
  const selection = new SurfaceSelection(cells, source);
  const geometry = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(source, 1));
  const view = (width: number) => new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makeScale(1/width, 1, 1));
  const exact = view(12), margin = view(45);
  const move = (x: number, turning = true) => selection.update(geometry, exact, new THREE.Box3(),
    new THREE.Vector3(-x,0,0), 1, 1, turning ? margin : undefined);
  const active = () => geometry.index!.array.slice(0,geometry.drawRange.count);
  assert.equal(move(0), source.byteLength);
  assert.deepEqual(active(), source.filter(i => i < 6));
  const first = geometry.index!.version;
  assert.equal(move(40), 0);
  assert.equal(geometry.index!.version, first, 'the second cell is already on the GPU');
  assert.equal(move(80), 0);
  assert.deepEqual(active(), source.filter(i => i >= 3), 'a new cell appears on this frame');
  const second = geometry.index!.version;
  assert.equal(move(160), 0);
  assert.equal(geometry.drawRange.count, 0);
  assert.equal(move(120), 0);
  assert.equal(geometry.index!.version, second);
  assert.deepEqual(active(), source.filter(i => i >= 3));
  assert.equal(move(120, false), 0);
  assert.deepEqual(active(), source.filter(i => i >= 9), 'settling trims the cached fringe');
  assert.equal(selection.release(geometry), -source.byteLength);
  assert.equal(geometry.index!.array, source);
});

test('in a turn a cell out of view stays in the list only while it is a small part of it', () => {
  const positions = new Float32Array([0, 40, 80, 120].flatMap(x => [x,0,0, x+1,0,0, x,0,1]));
  const source = Uint16Array.from({ length: 4096 * 3 }, (_, i) => i % 12);
  const { cells } = surfaceMetadata(positions, new Float32Array(12), source);
  const view = (width: number) => new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makeScale(1/width, 1, 1));
  const exact = view(12), margin = view(45);
  for (const [spare, left] of [[.5, 3], [.2, 6]]) {
    const selection = new SurfaceSelection(cells!, source);
    const geometry = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(source, 1));
    const move = (x: number) => selection.update(geometry, exact, new THREE.Box3(), new THREE.Vector3(-x,0,0), 1, 1, margin, true, spare);
    const active = () => geometry.index!.array.slice(0,geometry.drawRange.count);
    move(80);
    assert.deepEqual(active(), source.filter(i => i >= 3), 'the cell in view and its two neighbours');
    move(120);
    assert.deepEqual(active(), source.filter(i => i >= left), 'a third of the list has gone out');
  }
});
