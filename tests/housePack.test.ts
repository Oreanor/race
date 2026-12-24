import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTile } from '../src/world3d/tiles/buildTile.ts';
import { charVertex, houseGround, houseRow, houseRows, houseStorey, houseX, houseY, houseZ, packHouses, setHouseGround,
  setHousePoint, setHouseRow, unpackHouses } from '../src/world3d/tiles/housePack.ts';

const tile = { x: 7808, y: 6190, z: 14 };
const built = buildTile(readFileSync('tests/fixtures/coimbra-14-7808-6190.pbf'), tile, { chunks: 4, detailed: { region: 'Portugal' }, windows: false });
const packed = packHouses(built);

test('packed houses keep every code, colour and seed, and everything measured to a millimetre or two', () => {
  const kinds = new Set<string>();
  for (const [j, c] of built.chunks.entries()) {
    const p = packed.chunks[j], d = unpackHouses(p);
    assert.equal(p.place.byteLength + p.paint.byteLength + p.grid.byteLength, c.ground.length * 48);
    assert.ok(p.facadeIndex !== undefined, 'the page has no codes left to prepare it from');
    const near = (was: number, now: number, most: number, what: string, i: number) =>
      assert.ok(Math.abs(was - now) <= most, `${what} of vertex ${i}: ${was} became ${now}`);
    for (let i = 0; i < c.ground.length; i++) {
      const a = i * 3, b = i * 4, [cols, rows, step, storey] = c.win.subarray(b, b + 4);
      const kind = cols >= 1 ? 'grid' : cols < 0 ? rows > 0 ? 'bay' : 'relief' : rows < 0 ? 'fixed' : rows > 0 ? 'rows' : storey > 0 ? 'rim' : 'solid';
      kinds.add(kind);
      // (assert.equal on each of three million numbers would take a minute)
      const same = c.colors[a] === d.colors[a] && c.colors[a + 1] === d.colors[a + 1] && c.colors[a + 2] === d.colors[a + 2]
        && c.normals[a] === d.normals[a] && c.normals[a + 1] === d.normals[a + 1] && c.normals[a + 2] === d.normals[a + 2]
        && c.style[a] === d.style[a] && c.style[a + 1] === d.style[a + 1] && cols === d.win[b] && rows === d.win[b + 1]
        && (kind === 'relief' || c.facade[a + 2] === d.facade[a + 2])
        && (c.windowStart[i] & 255) === (d.windowStart[i] & 255) && (kind !== 'grid' || c.windowStart[i] === d.windowStart[i])
        && (kind !== 'fixed' && kind !== 'relief' && kind !== 'solid' || step === d.win[b + 2])
        && (kind !== 'fixed' && kind !== 'solid' || storey === d.win[b + 3]);
      assert.ok(same, `a code of vertex ${i} (${kind}) changed`);
      near(c.positions[a], d.positions[a], 1.3e-4, 'x', i);
      near(c.positions[a + 1], d.positions[a + 1], 1e-4, 'y', i);
      near(c.positions[a + 2], d.positions[a + 2], 1.3e-4, 'z', i);
      near(c.ground[i], d.ground[i], 2.5e-4, 'ground', i);
      near(c.facade[a], d.facade[a], 2e-3, 'u', i);
      near(c.facade[a + 1], d.facade[a + 1], 5e-4, 'v', i);
      near(c.style[a + 2], d.style[a + 2], .25, 'height', i);
      near(step, d.win[b + 2], kind === 'grid' ? 2e-5 : 5e-4, 'column step', i);
      near(storey, d.win[b + 3], kind === 'grid' ? 4e-5 : 5e-4, 'storey', i);
      // a belt runs along the whole wall: its length is of no use to anyone
      if (kind !== 'relief' || c.winSize[b] < 8) near(c.winSize[b], d.winSize[b], 1e-3, 'window width', i);
      near(c.winSize[b + 1], d.winSize[b + 1], 1e-3, 'window height', i);
      if (kind === 'grid') {
        near(c.winSize[b + 2], d.winSize[b + 2], 1.3e-4, 'ground line', i);
        near(c.winSize[b + 3] * cols, d.winSize[b + 3] * cols, 5e-4, 'rise of the ground', i);
      }
    }
  }
  assert.deepEqual([...kinds].sort(), ['bay', 'fixed', 'grid', 'relief', 'rim', 'rows', 'solid']);
});

test('single vertices are read as they unpack and change one value at a time', () => {
  const c = packed.chunks[0], before = unpackHouses(c), i = c.wallQuads[5];
  assert.deepEqual([houseX(c.place, i), houseY(c.place, i), houseZ(c.place, i)], [...before.positions.subarray(i * 3, i * 3 + 3)]);
  assert.deepEqual([houseGround(c.place, i), houseRow(c, i), houseRows(c.place, i), houseStorey(c, i)],
    [before.ground[i], before.facade[i * 3 + 1], before.win[i * 4 + 1], before.win[i * 4 + 3]]);
  const own = { place: c.place.slice(), paint: c.paint.slice(), grid: c.grid.slice() };
  setHousePoint(own.place, i, 0, 12.5, -3);
  setHouseGround(own.place, i, 700);
  setHouseRow(own, i, 4.25);
  charVertex(own.place, i);
  charVertex(own.place, i);
  before.positions.set([0, 12.5, -3], i * 3);
  before.ground[i] = 700;
  before.facade[i * 3 + 1] = 4.25;
  before.style[i * 3] = -1 - before.style[i * 3];
  assert.deepEqual(unpackHouses(own), before);
});
