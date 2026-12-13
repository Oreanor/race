import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameRing, frameIntervalStats } from '../src/world3d/perf/PerfMonitor.ts';

test('frame interval percentiles: nearest rank over a fixed set', () => {
  // 100 intervals: 1 … 100 ms
  const intervals = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.deepEqual(frameIntervalStats(intervals), { p50: 50, p95: 95, p99: 99, count: 100, over33: 67 });
  // order does not matter
  assert.deepEqual(frameIntervalStats([...intervals].reverse()), frameIntervalStats(intervals));
  assert.deepEqual(frameIntervalStats([16.7]), { p50: 16.7, p95: 16.7, p99: 16.7, count: 1, over33: 0 });
  assert.equal(frameIntervalStats([]), null);
});

test('the ring keeps the last intervals and leaves out a hidden tab', () => {
  const ring = new FrameRing(4);
  for (const t of [0, 16, 32, 48]) ring.frame(1000 + t);
  assert.equal(ring.size, 3);
  // hidden: no frame counted, and the pause does not become a long interval
  ring.frame(2000, true);
  ring.frame(9000);
  ring.frame(9020);
  assert.deepEqual(ring.stats(), { p50: 16, p95: 20, p99: 20, count: 4, over33: 0 });
  // a visibility change breaks the chain the same way
  ring.pause();
  ring.frame(20000);
  ring.frame(20050);
  // capacity 4: the oldest went out
  assert.deepEqual(ring.stats(), { p50: 16, p95: 50, p99: 50, count: 4, over33: 1 });
});
