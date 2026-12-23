import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRIM, TRIM_STRIDE, trimHouse, type TrimHouse } from '../src/world3d/map/facadeTrim.ts';

/** A house 20 by 12 m, 15 m tall, with windows on its south wall. */
function house(seed: number, skin: TrimHouse['skin'] = 'original'): TrimHouse {
  const windows = [];
  for (let row = 0; row < 4; row++) for (let col = 0; col < 6; col++) {
    windows.push({ x: -7.5 + col * 3, y: 2 + row * 3.2, z: 6, nx: 0, nz: 1, hw: 0.5, hh: 0.8 });
  }
  return {
    seed, skin, windows,
    walls: [
      { ax: -10, az: 6, bx: 10, bz: 6, nx: 0, nz: 1, foot: 0, top: 15 },
      { ax: 10, az: 6, bx: 10, bz: -6, nx: 1, nz: 0, foot: 0, top: 15 },
      { ax: 10, az: -6, bx: -10, bz: -6, nx: 0, nz: -1, foot: 0, top: 15 },
      { ax: -10, az: -6, bx: -10, bz: 6, nx: -1, nz: 0, foot: 0, top: 15 },
    ],
    roof: { ring: [[-10, 6], [10, 6], [10, -6], [-10, -6]], y: 15 },
  };
}
const parts = (data: Float32Array) => Array.from({ length: data.length / TRIM_STRIDE }, (_, i) => {
  const [x, y, z, w, h, d, nx, nz, kind] = data.subarray(i * TRIM_STRIDE, (i + 1) * TRIM_STRIDE);
  return { x, y, z, w, h, d, nx, nz, kind };
});

test('a house always gets the same trim, and another house its own', () => {
  assert.deepEqual(trimHouse(house(7)), trimHouse(house(7)));
  assert.notDeepEqual(trimHouse(house(7)), trimHouse(house(8)));
});

test('nothing on the walls covers a window or stands apart from its wall', () => {
  for (const skin of ['original', 'modern', 'victorian'] as const) for (let seed = 0; seed < 60; seed++) {
    const h = house(seed, skin);
    for (const p of parts(trimHouse(h))) {
      if (p.y - p.h > 14.9) continue; // on the roof
      const off = Math.min(...h.walls.map(w => {
        const d = (p.x - w.ax) * w.nx + (p.z - w.az) * w.nz;
        return p.nx * w.nx + p.nz * w.nz > 0.98 ? Math.abs(d) - p.d : Infinity;
      }));
      assert.ok(off <= 0.1, `kind ${p.kind} hangs ${off} m off the wall`);
      if (p.kind === TRIM.plants || p.nz < 0.9) continue; // leaves may reach over the glass
      for (const w of h.windows) {
        const across = Math.abs(p.x - w.x) - p.w - w.hw, up = Math.abs(p.y - w.y) - p.h - w.hh;
        assert.ok(across > -0.01 || up > -0.01, `kind ${p.kind} covers a window`);
      }
    }
  }
});

test('roof parts stand on the roof, clear of its edge', () => {
  let found = 0;
  for (let seed = 0; seed < 60; seed++) for (const p of parts(trimHouse(house(seed)))) {
    if (p.y < 15) continue;
    found++;
    assert.ok(Math.abs(p.x) + p.w < 9.5 && Math.abs(p.z) + p.d < 5.5);
    assert.ok(p.y + p.h < 16.2);
  }
  assert.ok(found > 60);
});

test('a glass tower keeps its curtain wall bare', () => {
  assert.equal(trimHouse({ ...house(3, 'futuristic'), roof: null }).length, 0);
});
