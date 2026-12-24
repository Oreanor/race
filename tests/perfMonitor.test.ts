import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameRing, PerfMonitor, frameIntervalStats, type PerfSnapshot } from '../src/world3d/perf/PerfMonitor.ts';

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

test('the panel counts the frames drawn, not those the screen offers', (t) => {
  let next: ((now: number) => void) | null = null;
  const page = globalThis as unknown as { requestAnimationFrame?: unknown; cancelAnimationFrame?: unknown };
  page.requestAnimationFrame = (fn: (now: number) => void) => { next = fn; return 1; };
  page.cancelAnimationFrame = () => {};
  t.after(() => { delete page.requestAnimationFrame; delete page.cancelAnimationFrame; });
  const gl = { getExtension: () => null, drawArrays() {} } as unknown as WebGL2RenderingContext;
  const samples: PerfSnapshot[] = [];
  const monitor = new PerfMonitor(gl, (sample) => samples.push(sample));
  let now = 1000;
  // so many of the screen's frames, 20 ms each; the map draws, with ten calls, in those `drawn` picks
  const run = (frames: number, drawn: (i: number) => boolean) => {
    for (let i = 0; i < frames; i++, now += 20) {
      next!(now);
      if (!drawn(i)) continue;
      monitor.reportFrame(now);
      for (let call = 0; call < 10; call++) gl.drawArrays(4, 0, 3);
    }
  };
  // the graphics card is behind: every second frame is left out
  run(101, (i) => i % 2 === 0);
  const half = samples.at(-1)!;
  // (half a second holds twelve of them or thirteen)
  assert.ok(half.fps >= 24 && half.fps <= 26 && Math.abs(half.frameMs - 40) < 2, `${half.fps} a second, ${half.frameMs} ms`);
  assert.deepEqual([half.worstMs, half.drawCalls, half.triangles], [40, 10, 10]);
  // one hangs for 0.7 s: it is shown as it is, not covered up by the screen's own frames
  samples.length = 0;
  run(35, (i) => i === 34);
  run(20, () => true);
  assert.ok(samples[0].fps < 26, `${samples[0].fps} a second`);
  assert.equal(samples[1].worstMs, 700);
  // the menu over the map: nothing is drawn at all, the page's own frames are left
  run(200, () => false);
  const menu = samples.at(-1)!;
  assert.deepEqual([menu.fps, menu.frameMs, menu.drawCalls], [50, 20, 0]);
  monitor.dispose();
});
