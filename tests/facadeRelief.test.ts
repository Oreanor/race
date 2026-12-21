import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTile, transferables } from '../src/world3d/tiles/buildTile.ts';
import { prepareFacadeIndex } from '../src/world3d/tiles/facadeIndices.ts';
import { RELIEF, addFacadeRelief, balconyAt } from '../src/world3d/tiles/facadeRelief.ts';
import { OPENING_PLAN, DISPLAY } from '../src/world3d/tiles/doorSteps.ts';
import * as THREE from 'three';
import { installFacadeIndex, selectFacadeSkin } from '../src/world3d/map/facadeIndex.ts';
import { eachFacadeWindow } from '../src/world3d/map/facadeGlass.ts';
import { SOUTHERN } from '../src/world3d/buildings/skins.ts';

test('facade indices match vertex shader masks for all styles, near and far, including a return to the original', () => {
  const built = buildTile(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf'),
    { x: 7808, y: 6190, z: 14 }, { chunks: 4, detailed: { region: 'Portugal' }, windows: false, facadeSkin: 0 });
  const transfer = transferables(built);
  const tile = structuredClone(built, { transfer });
  assert.ok(built.chunks.some(c => c.facadeIndex));
  for (const { facadeIndex } of built.chunks) if (facadeIndex) {
    assert.equal(facadeIndex.array.buffer.byteLength, 0);
    assert.equal(facadeIndex.ranges.buffer.byteLength, 0);
  }
  assert.equal(built.footprints.pitchMask!.byteLength, 0);
  for (const set of Object.values(built.accents)) if (set.skinMask) assert.equal(set.skinMask.byteLength, 0);
  let removed = 0, pitched = 0, rims = 0;
  for (const c of tile.chunks) {
    const source = c.index.slice();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('aWin', new THREE.BufferAttribute(c.win, 4));
    const bytes = installFacadeIndex(geometry, c, 0);
    const gpu = geometry.index!;
    assert.equal(bytes, 0, 'transferred storage is already counted by the worker');
    assert.equal(gpu.array, c.facadeIndex?.array ?? c.index);
    assert.ok(gpu.array.byteLength <= source.byteLength);
    for (const skin of [0, 3, 4, SOUTHERN, 4, 1, 2, 0]) {
      geometry.userData.facadeFar = skin === 1;
      selectFacadeSkin(geometry, skin);
      assert.equal(geometry.index, gpu);
      const version = gpu.version;
      selectFacadeSkin(geometry, skin);
      assert.equal(gpu.version, version);
      const expected = [];
      let base = 0;
      for (let i = 0; i < source.length; i++) {
        const w = source[i] * 4;
        const mask = c.win[w] < 0 ? -c.win[w] : c.win[w + 1] < -0.5 ? c.win[w + 2] : 31;
        if (skin === 0 && c.win[w + 1] === -2) {
          const rim = c.win[w + 3] === -2;
          const style = c.style[source[i] * 3];
          assert.equal(mask & 15, rim ? 6 : 9);
          assert.equal(mask >> 4, (mask >> style) & 1);
          if (rim) rims++;
          else pitched++;
        }
        const bit = skin === SOUTHERN ? (c.win[w + 1] === -2 ? 1 : 0) : skin;
        if (Math.floor(mask / 2 ** bit) % 2 < 0.5) continue;
        expected.push(source[i]);
        if (i < c.baseIndexCount!) base++;
      }
      assert.equal(geometry.userData.baseIndexCount, base);
      assert.equal(geometry.userData.fullIndexCount, expected.length);
      if (c.facadeIndex) assert.equal(geometry.drawRange.count, skin === 1 ? base : expected.length);
      assert.deepEqual(Array.from(gpu.array.subarray(0, expected.length)), expected);
      removed += source.length - expected.length;
    }
    assert.deepEqual(c.index, source);
  }
  assert.ok(removed > 0 && pitched > 0 && rims > 0);
});

test('a style changed during loading reuses the received buffer and handles a run across the near split', () => {
  const index = Uint16Array.from({ length: 12 }, (_, i) => i);
  const win = new Float32Array(4 * index.length);
  // A step and a near face with the same mask on either side of the split.
  for (let v = 3; v < 6; v++) win.set([0, -1, 1, 0], v * 4);
  for (let v = 6; v < 9; v++) win[v * 4] = -1;
  for (let v = 9; v < 12; v++) win[v * 4] = -16;
  const facadeIndex = prepareFacadeIndex(index, win, 6, 0)!;
  assert.deepEqual([...facadeIndex.ranges], [3, 9, 1 | (1 << SOUTHERN), 9, 12, 16]);
  const geometry = new THREE.BufferGeometry();
  const received = facadeIndex.array;
  const bytes = installFacadeIndex(geometry, { index, win, baseIndexCount: 6, facadeIndex }, 4);
  assert.equal(bytes, 0);
  assert.equal(geometry.index!.array, received);
  assert.deepEqual([...received.subarray(0, 6)], [0, 1, 2, 9, 10, 11]);
  assert.equal(geometry.drawRange.count, 6);
  assert.equal(geometry.userData.baseIndexCount, 3);
  geometry.userData.facadeFar = true;
  selectFacadeSkin(geometry, 0);
  assert.equal(geometry.drawRange.count, 6);
  assert.equal(geometry.userData.fullIndexCount, 9);
  assert.deepEqual([...received], [...index.subarray(0, 9)]);
});

test('unmasked facades share the index and a completely hidden style keeps a zero draw range', () => {
  const geometry = new THREE.BufferGeometry();
  const index = new Uint32Array([0, 1, 2]);
  const win = new Float32Array(12);
  geometry.setAttribute('aWin', new THREE.BufferAttribute(win, 4));
  const facadeIndex = prepareFacadeIndex(index, win, 3, 0);
  assert.equal(facadeIndex, null);
  assert.equal(installFacadeIndex(geometry, { index, win, facadeIndex }, 0), 0);
  assert.equal(geometry.index!.array, index);
  for (let w = 0; w < win.length; w += 4) win[w] = -8;
  const bytes = installFacadeIndex(geometry, { index, win, baseIndexCount: 0 }, 0);
  assert.equal(bytes, index.byteLength + 3 * Uint32Array.BYTES_PER_ELEMENT);
  assert.equal(geometry.drawRange.count, 0);
  selectFacadeSkin(geometry, 3);
  assert.equal(geometry.index!.array.constructor, Uint32Array);
  assert.equal(geometry.drawRange.count, 3);
  assert.equal(geometry.userData.baseIndexCount, 0);
});

test('facade relief stays in the near index suffix and does not add gameplay windows', () => {
  const tile = buildTile(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf'),
    { x: 7808, y: 6190, z: 14 }, { chunks: 4, detailed: { region: 'Portugal' }, windows: false });
  const kinds = new Set<number>();
  let near = 0, base = 0, fronts = 0;
  for (const c of tile.chunks) {
    const split = c.baseIndexCount!;
    assert.equal(split % 3, 0);
    base += split;
    near += c.index.length - split;
    for (let j = 0; j < c.index.length; j += 3) {
      const i = c.index[j], w = 4 * i, a = 3 * i;
      const code = c.win[w];
      if (j < split) { assert.ok(code >= 0); continue; }
      assert.ok(code < 0);
      for (let k = j; k < j + 3; k++) {
        const v = c.index[k];
        assert.equal(c.win[v * 4], code);
        assert.ok(Number.isFinite(c.positions[3 * v] + c.positions[3 * v + 1] + c.positions[3 * v + 2]));
      }
      const bits = -code & 31;
      if (c.style[a + 1] >= 2) assert.equal(bits, 31);
      else {
        const skin = c.style[a];
        assert.ok(Number.isInteger(skin) && skin >= 0 && skin <= 3);
        assert.equal(bits >> 4, bits >> skin & 1);
      }
      if (c.win[w + 1] > 0) {
        fronts++;
        assert.equal(bits & 15, 8);
        const cols = Math.floor(-code / 32);
        assert.ok(c.facade[a] > 0 && c.facade[a] < cols);
        assert.ok(Math.abs(c.facade[a] - Math.round(c.facade[a])) < 1e-5, 'bay ends on a whole window column');
        assert.ok(c.facade[a + 1] >= 1 && c.facade[a + 1] <= c.win[w + 1]);
      } else kinds.add(c.win[w + 2]);
    }
  }
  assert.deepEqual(kinds, new Set(Object.values(RELIEF)));
  assert.ok(fronts > 0);
  assert.ok(near < base * .18, 'keep the relief triangle budget bounded on Coimbra');
});

test('outdoor units stay off the glass across all four facade layouts', () => {
  const tile = buildTile(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf'),
    { x: 7808, y: 6190, z: 14 }, { chunks: 4, detailed: { region: 'Portugal' }, windows: false });
  const ac = tile.accents.ac;
  assert.ok(ac.count > 0);
  const cell = (x: number, z: number) => Math.floor(x / 8) * 1024 + Math.floor(z / 8);
  const bins = new Map<number, number[]>();
  const scale = 1 / Math.hypot(ac.matrices[8], ac.matrices[10]);
  // The local back of the unit is 20 cm behind its origin.
  for (let i = 0; i < ac.count; i++) {
    const m = ac.matrices, j = 16 * i;
    const key = cell(m[j + 12] - .2 * m[j + 8], m[j + 14] - .2 * m[j + 10]);
    for (const dx of [-1024, 0, 1024]) for (const dz of [-1, 0, 1]) {
      const k = key + dx + dz;
      if (!bins.has(k)) bins.set(k, []);
      bins.get(k)!.push(i);
    }
  }
  for (const skin of ['original', 'modern', 'victorian', 'futuristic'] as const) {
    for (const c of tile.chunks) eachFacadeWindow(c, 0, 0, Infinity, 1, scale, skin, true, p => {
      const nearby = bins.get(cell(p.x, p.z));
      if (!nearby) return;
      for (const i of nearby) {
        const m = ac.matrices, j = 16 * i;
        if (Math.abs(p.y - m[j + 13] - ac.ground[i]) >= p.hh + .29) continue;
        const dx = (p.x - m[j + 12] + .2 * m[j + 8]) * scale;
        const dz = (p.z - m[j + 14] + .2 * m[j + 10]) * scale;
        if (Math.abs(dx * p.nx + dz * p.nz) > .01) continue;
        assert.ok(Math.abs(dx * p.nz - dz * p.nx) >= p.hw + .425, `${skin} unit ${i} over a pane at ${p.x}, ${p.z}`);
      }
    });
  }
});

test('corner piers extend from the local pavement to the roof even with a short grid', () => {
  const grid = { n: 4, m: 2, step: 3, rowStep: 3, u0: .8, v0: -2, w: 1.4, h: 1.8 };
  const piers: number[] = [];
  let count = 0;
  const batch: Parameters<typeof addFacadeRelief>[0] = {
    grid: [4, 2, 3, 3, 1.4, 1.8], relief: [],
    vertex(_x, y) {
      if (this.grid[1] === 0 && this.grid[2] === RELIEF.pier) piers.push(y);
      return count++;
    },
  };
  for (let seed = 0; seed < 100 && !piers.length; seed++) {
    addFacadeRelief(batch, { ax: 0, az: 0, bx: 13.6, bz: 0, nx: 0, nz: -1,
      facadeOffset: 0, wall: [207, 204, 198], styleValues: [0, .5, 8], glass: 0,
      crest: 10, top: 8, recipe: { seed } }, grid, 1, () => false, null, x => 7 + x / 10);
  }
  assert.equal(piers.length, 16);
  assert.ok(piers[0] < -3 && piers[8] > -2 && piers[8] < -1.72);
  assert.equal(piers[4], 8);
  assert.equal(piers[12], 8);
});

test('blocked or clipped stretches never emit floating relief', () => {
  const grid = { n: 4, m: 4, step: 3, rowStep: 3, u0: .8, v0: 0, w: 1.4, h: 1.8 };
  const batch: Parameters<typeof addFacadeRelief>[0] = {
    grid: [4, 4, 3, 3, 1.4, 1.8], relief: [], vertex() { throw Error('blocked'); },
  };
  for (let seed = 0; seed < 100; seed++) {
    for (const offset of [0, 40]) {
      addFacadeRelief(batch, { ax: 0, az: 0, bx: 13.6, bz: 0, nx: 0, nz: -1,
        facadeOffset: offset, wall: [207, 204, 198], styleValues: [.2, .5, 12], glass: 0,
        crest: 10, top: 12, recipe: { seed } }, grid, 1, () => !offset);
    }
  }
  assert.equal(batch.relief.length, 0);
});

test('only bays with a physical balcony get a floor-level opening, including a one-sided obstruction', () => {
  const grid = { n: 4, m: 5, step: 3, rowStep: 3, u0: .8, v0: 0, w: 1.4, h: 1.8 };
  let balconies = 0, pairs = 0;
  for (let seed = 0; seed < 180; seed++) {
    const slabs: { left: number; right: number; floor: number; mask: number }[] = [];
    let vertex = 0;
    const batch: Parameters<typeof addFacadeRelief>[0] = {
      grid: [4, 5, 3, 3, 1.4, 1.8], relief: [],
      vertex(x, y, _z, _nx, _ny, _nz, _rgb, u, v, d) {
        const [code, rows, feature, , width] = this.grid;
        if (feature === RELIEF.balcony && !rows && u === 0 && v === 0 && !d) {
          slabs.push({ left: x, right: x + width, floor: Math.round(y / 3), mask: -code });
        }
        return vertex++;
      },
    };
    const plan = addFacadeRelief(batch, { ax: 0, az: 0, bx: 13.6, bz: 0, nx: 0, nz: -1,
      facadeOffset: 0, wall: [207, 204, 198], styleValues: [0, .5, 15], glass: 0,
      crest: 10, top: 15, recipe: { seed } }, grid, 1, (x) => seed % 2 === 0 && x < 3);
    assert.ok(plan < DISPLAY.side);
    for (let skin = 0; skin < 4; skin++) for (let row = 0; row <= 5; row++) for (let col = 0; col < 4; col++) {
      const center = .8 + (col + .5) * 3;
      const built = slabs.some(s => s.mask & (1 << skin) && s.floor === row && center > s.left && center < s.right);
      assert.equal(balconyAt(plan, skin, 4, col, row), built);
    }
    balconies += slabs.length;
    pairs += slabs.filter(s => s.right - s.left > 4).length;
  }
  assert.ok(balconies > 0 && pairs > 0);
});

test('Coimbra balcony glazing reaches the slab in the CPU glass map, with or without the texture atlas', () => {
  const data = buildTile(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf'), { x: 7808, y: 6190, z: 14 },
    { windows: false, chunks: 4, detailed: { region: 'Portugal' } });
  for (const textured of [true, false]) {
    let doors = 0;
    for (const c of data.chunks) {
      let n = 0, q = 0, plan = 0;
      eachFacadeWindow(c, 0, 0, Infinity, 1, data.metersScale, 'original', textured, p => {
        const a = 3 * q, dx = c.positions[a+3] - c.positions[a], dz = c.positions[a+5] - c.positions[a+2];
        const t = ((p.x - c.positions[a]) * dx + (p.z - c.positions[a+2]) * dz) / (dx*dx + dz*dz);
        const col = Math.floor(c.facade[a] + (c.facade[a+3] - c.facade[a]) * t);
        const height = c.win[4*q+3], base = c.positions[a+1] - c.facade[a+1] * height;
        const row = Math.floor((p.y - base) / height);
        if (!balconyAt(plan, 0, c.win[4*q], col, row)) return;
        const sill = p.y - p.hh - base - row * height;
        assert.ok(sill >= .10 && sill < .14);
        doors++;
      }, () => {
        q = c.wallQuads![n++];
        plan = Math.floor(c.facade[3*q+2] / OPENING_PLAN);
        return plan > 0 && plan < DISPLAY.side;
      });
    }
    assert.ok(doors > 0);
  }
});
