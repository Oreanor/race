import assert from 'node:assert/strict';
import test from 'node:test';
import { hypot } from '../src/world3d/tiles/hypot.ts';
import { PointCounts, PointIndex } from '../src/world3d/tiles/plane.ts';

/** The same numbers on every run. */
function dice(seed: number) {
  return () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x6d2b79f5 | 0; return (seed >>> 0) / 2 ** 32; };
}

test('a place keeps the number it first got, among thousands and in any order', () => {
  const next = dice(7), index = new PointIndex(), counts = new PointCounts(), known = new Map<string, number>(), times = new Map<string, number>();
  for (let i = 0; i < 20000; i++) {
    // whole tile units (many times over), parts of one, and either side of nought
    const step = i % 3 ? 1 : 1 / 8, x = Math.round((next() - 0.5) * 120) * step, y = Math.round((next() - 0.5) * 120) * step, key = x + ',' + y;
    assert.equal(index.find(x, y), known.get(key) ?? -1);
    if (!known.has(key)) known.set(key, known.size);
    assert.equal(index.add(x, y), known.get(key));
    counts.add(x, y, 1 + i % 2);
    times.set(key, (times.get(key) ?? 0) + 1 + i % 2);
  }
  assert.equal(index.size, known.size);
  assert.equal(index.add(-0, 0), index.find(0, -0), 'nought is one place whatever its sign');
  for (const [key, count] of times) assert.equal(counts.at(...key.split(',').map(Number) as [number, number]), count);
  assert.equal(counts.at(1e6, 1e6), 0);
  assert.deepEqual(counts.atLeast(9).map(p => p.x + ',' + p.y), [...times].filter(([, count]) => count >= 9).map(([key]) => key));
});

test('a length comes out as Math.hypot gives it', () => {
  const next = dice(3);
  for (let i = 0; i < 20000; i++) {
    const x = (next() - 0.5) * 10 ** (i % 9 - 3), y = i % 5 ? (next() - 0.5) * 10 ** (i % 7 - 3) : 0, length = Math.hypot(x, y);
    assert.ok(Math.abs(hypot(x, y) - length) <= length * Number.EPSILON, x + ' ' + y);
    assert.equal(hypot(x, y), hypot(-y, x));
  }
  assert.equal(hypot(0, 0), 0);
});
