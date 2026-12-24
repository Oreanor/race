import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { sortBySquare, SQUARES } from '../src/world3d/tiles/houseBlocks.ts';
import { activeEnds, fillFacadeIndex, type FacadeIndex } from '../src/world3d/tiles/facadeIndices.ts';
import { HouseRuns } from '../src/world3d/map/houseRuns.ts';
import { installFacadeIndex } from '../src/world3d/map/facadeIndex.ts';

const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');

/** 4 × 4 houses 100 m apart, one triangle each, built row by row; two of them once more at the end, as roofs are. */
function town() {
  const positions: number[] = [], runs: number[] = [], bounds: number[] = [], index: number[] = [];
  const add = (house: number) => {
    const x = house % 4 * 100, z = Math.floor(house / 4) * 100, v = positions.length / 3;
    positions.push(x, 0, z, x + 50, 0, z, x, 20, z + 50);
    index.push(v, v + 1, v + 2);
    runs.push(house, v + 3);
    bounds[house * 4] = x; bounds[house * 4 + 1] = z; bounds[house * 4 + 2] = x + 50; bounds[house * 4 + 3] = z + 50;
  };
  for (let house = 0; house < 16; house++) add(house);
  add(0); add(15);
  const out = new Uint16Array(index.length), at = Float32Array.from(positions);
  const blocks = sortBySquare(index, out, runs, bounds, at, at.length / 3, 0, 0, 350, 350);
  return { positions: at, index, out, blocks };
}

test('a chunk is sorted by square, a quarter in a row, and keeps every triangle and the order within a square', () => {
  const { index, out, blocks: { ends, boxes } } = town();
  const triples = (list: ArrayLike<number>) => Array.from({ length: list.length / 3 }, (_, i) => [list[i * 3], list[i * 3 + 1], list[i * 3 + 2]].join());
  assert.deepEqual(triples(out).sort(), triples(index).sort());
  assert.equal(ends.at(-1), index.length);
  // the first quarter: two houses of the first row (the first with its roof after it), two of the second
  assert.deepEqual([...out.subarray(0, 15)].filter((_, i) => i % 3 === 0).map(v => v / 3), [0, 16, 1, 4, 5]);
  assert.deepEqual([...boxes.subarray(4, 8)], [100, 0, 150, 50]);
  assert.deepEqual([...boxes.subarray(60, 64)], [300, 300, 350, 350]);
});

test('the squares end where their faces do once a style hides some', () => {
  const source = Uint16Array.from({ length: 30 }, (_, i) => i), ends = Uint32Array.of(6, 12, 21, 30), out = new Uint32Array(4);
  const active: FacadeIndex = { array: new Uint16Array(30), ranges: Uint32Array.of(3, 9, 0b01, 9, 12, 0b10, 18, 24, 0b01), skin: -1, baseCount: 0, fullCount: 0 };
  for (const skin of [0, 1]) {
    fillFacadeIndex(active, source, 21, skin);
    activeEnds(active, ends, out);
    const shown = active.array.subarray(0, active.fullCount);
    let start = 0;
    ends.forEach((end, k) => {
      const from = k ? ends[k - 1] : 0;
      assert.deepEqual([...shown.subarray(start, out[k])], [...source.subarray(from, end)].filter(v => shown.includes(v)), `skin ${skin}, square ${k}`);
      start = out[k];
    });
    assert.equal(out[2], active.baseCount);
    assert.equal(out[3], active.fullCount);
  }
});

function setup() {
  const { out, blocks } = town();
  const geometry = new THREE.BufferGeometry().setIndex(new THREE.BufferAttribute(out, 1));
  const box = new THREE.Box3(new THREE.Vector3(-2, -2, -2), new THREE.Vector3(352, 22, 352));
  const drawn: number[][] = [], gl = { TRIANGLES: 4, UNSIGNED_SHORT: 5123, UNSIGNED_INT: 5125 };
  const renderer = {
    getContext: () => gl, info: { update() {} },
    extensions: { get: () => ({ multiDrawElementsWEBGL(mode: number, counts: Int32Array, from: number, type: number, offsets: Int32Array, _: number, draws: number) {
      assert.deepEqual([mode, type, from], [4, 5123, 0]);
      for (let i = 0; i < draws; i++) drawn.push([offsets[i] / 2, counts[i]]);
    } }) },
  } as unknown as THREE.WebGLRenderer;
  /** the triangles in the order the card gets them, by their number as built */
  const draw = (runs: HouseRuns) => {
    drawn.length = 0;
    runs.begin(geometry);
    drawn.unshift([geometry.drawRange.start, geometry.drawRange.count]);
    runs.end(renderer, geometry);
    const index = geometry.index!.array;
    return drawn.flatMap(([start, count]) => [...index.subarray(start, start + count)]).filter((_, i) => i % 3 === 0).map(v => v / 3);
  };
  return { out, blocks, geometry, box, draw, drawn };
}
const everything = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().makeScale(1e-6, 1e-6, 1e-6));

test('the near squares are drawn first, far quarters whole, and the draw range is put back', () => {
  const { out, blocks, geometry, box, draw, drawn } = setup(), runs = new HouseRuns(blocks), origin = new THREE.Vector3();
  geometry.setDrawRange(0, out.length);
  assert.ok(runs.choose(geometry, everything, box, new THREE.Vector3(500, 10, 500), origin, 1));
  const near = draw(runs);
  assert.equal(near.length, 18);
  assert.deepEqual(near.slice(0, 2), [15, 17]);
  assert.equal(near.at(-1), 16);
  assert.deepEqual([geometry.drawRange.start, geometry.drawRange.count], [0, out.length]);
  // from the near corner the index is in order already: squares that go on where another ended are one stretch
  runs.choose(geometry, everything, box, new THREE.Vector3(5000, 10, -5000), origin, 1);
  draw(runs);
  assert.ok(drawn.length <= 4);
});

test('squares out of view are left out, and a chunk with none in view is not drawn', () => {
  const { out, blocks, geometry, box, draw } = setup(), runs = new HouseRuns(blocks), origin = new THREE.Vector3();
  geometry.setDrawRange(0, out.length);
  // a view 40 m wide, looking straight along the rows' ends
  const strip = (x: number) => new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().set(1 / 20, 0, 0, -x / 20, 0, 1e-6, 0, 0, 0, 0, 1e-6, 0, 0, 0, 0, 1));
  assert.ok(runs.choose(geometry, strip(120), box, new THREE.Vector3(120, 10, -500), origin, 1));
  assert.deepEqual(draw(runs), [1, 5, 9, 13]);
  assert.equal(runs.choose(geometry, strip(-500), box, new THREE.Vector3(), origin, 1), false);
  assert.equal(runs.draws, 0);
});

test('the near relief goes after the walls, and only when the draw range has it', () => {
  const { blocks, geometry, box, draw } = setup(), origin = new THREE.Vector3(), eye = new THREE.Vector3(500, 10, 500);
  // two more triangles after the last square
  const base = blocks.ends[SQUARES - 1], longer = new Uint16Array(base + 6);
  longer.set(geometry.index!.array as Uint16Array);
  longer.set([54, 55, 56, 57, 58, 59], base);
  geometry.setIndex(new THREE.BufferAttribute(longer, 1));
  const runs = new HouseRuns(blocks);
  geometry.setDrawRange(0, base);
  runs.choose(geometry, everything, box, eye, origin, 1);
  const walls = draw(runs);
  assert.equal(walls.length, 18);
  geometry.setDrawRange(0, base + 6);
  runs.choose(geometry, everything, box, eye, origin, 1);
  assert.deepEqual(draw(runs), [...walls, 18, 19]);
  assert.equal(geometry.drawRange.count, base + 6);
});

test('only the frame itself draws by squares: not the shadow maps, the upload queue or a borrowed callback', () => {
  const { positions, out, blocks } = town(), geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  installFacadeIndex(geometry, { index: out, win: new Float32Array(positions.length / 3 * 4), baseIndexCount: out.length, facadeIndex: null, blocks } as never, 0);
  const farMat = new THREE.ShaderMaterial(), distantMat = new THREE.ShaderMaterial(), scene = new THREE.Scene(), root = new THREE.Group(), mesh = new THREE.Mesh(geometry, farMat);
  scene.add(root);
  let lit = 0;
  mesh.onBeforeRender = () => { lit++; };
  const world = Object.assign(Object.create(WorldTiles.prototype), { root, farMat, distantMat });
  world.drawInRuns(mesh);
  const runs = geometry.userData.runs as HouseRuns, eye = new THREE.Vector3(500, 10, 500);
  geometry.setDrawRange(0, out.length);
  runs.choose(geometry, everything, new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(350, 20, 350)), eye, new THREE.Vector3(), 1);
  const before = (where: THREE.Scene, what: THREE.BufferGeometry, material: THREE.Material) => mesh.onBeforeRender({} as never, where, {} as never, what, material, null as never);
  before(new THREE.Scene(), geometry, farMat);
  before(scene, geometry, new THREE.ShaderMaterial());
  before(scene, new THREE.BufferGeometry(), farMat);
  assert.equal(geometry.drawRange.count, out.length);
  before(scene, geometry, distantMat);
  assert.ok(geometry.drawRange.count < out.length);
  assert.equal(lit, 4);
});
