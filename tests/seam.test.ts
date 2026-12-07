import assert from 'node:assert/strict';
import test from 'node:test';
import { seamJoins } from '../src/world3d/tiles/worldTile.ts';

type Way = Parameters<typeof seamJoins>[0] extends Map<number, infer W> ? W : never;
const way = (source: string, line: [number, number][]): Way => ({ lines: [line.map(([x, y]) => ({ x, y }))], bridge: false, level: 0, foot: false, source });

test('a road crossing the tile seam meets its copy in the next tile half way between them', () => {
  // ours runs east out over x = 4096 at y = 1000; the neighbour's copy of it reaches the seam at y = 1003
  const ways = new Map([[1, way('secondary:7', [[4000, 1000], [4200, 1000]])]]);
  const extra = new Map([[10000001, way('secondary:7', [[4096, 1003], [4300, 1003]])], [10000002, way('secondary:8', [[4096, 1040], [4300, 1040]])]]);
  const seam = seamJoins(ways, extra, 4096, 4);
  const [ax, ay, bx, by] = seam(1, { x: 4000, y: 1000 }, { x: 4200, y: 1000 });
  assert.deepEqual([ax, ay], [4000, 1000], 'the inside end stays');
  // the piece now passes the seam at y = 1001.5
  const t = (4096 - ax) / (bx - ax);
  assert.ok(Math.abs(ay + (by - ay) * t - 1001.5) < 1e-6, `crosses at ${ay + (by - ay) * t}`);
  // a piece of another road, far from any copy across, keeps its crossing and its direction
  const [, oy0, , oy1] = seam(1, { x: 4000, y: 2000 }, { x: 4200, y: 2000 });
  assert.deepEqual([oy0, oy1], [2000, 2000]);
  // inside the tile: untouched
  assert.deepEqual(seam(1, { x: 100, y: 100 }, { x: 200, y: 100 }), [100, 100, 200, 100]);
});

test('a road line cut right at the tile edge still meets its copy across the seam', () => {
  // the tile's own line arrives cut at the edge (its end on x = 4096), the copy across at y = 1003
  const ways = new Map([[1, way('secondary:7', [[4000, 1000], [4096, 1000]])]]);
  const extra = new Map([[10000001, way('secondary:7', [[4096, 1003], [4300, 1003]])]]);
  const [ax, ay, bx, by] = seamJoins(ways, extra, 4096, 4)(1, { x: 4000, y: 1000 }, { x: 4096, y: 1000 });
  assert.deepEqual([ax, ay], [4000, 1000]);
  assert.ok(bx > 4096, 'carried on past the seam, to be cut along it');
  const t = (4096 - ax) / (bx - ax);
  assert.ok(Math.abs(ay + (by - ay) * t - 1001.5) < 1e-6, `crosses at ${ay + (by - ay) * t}`);
});
