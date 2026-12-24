import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SolidPaint, type LinePoint } from '../src/world3d/tiles/solidPaint.ts';

type P = [number, number];
/** What the lines given as points come out as: runs of points, each drawn without a break. */
function painted(lines: P[][], { inside = () => true, h = () => 0 }: { inside?: (p: LinePoint) => boolean; h?: (line: number) => number } = {}): P[][] {
  const solid = new SolidPaint(), runs: P[][] = [];
  lines.forEach((line, i) => solid.add(line.map(([x, z]) => ({ x, z, h: h(i) })), 0.06));
  solid.paint(1, inside, (a, b) => {
    const last = runs[runs.length - 1]?.at(-1);
    if (last && Math.hypot(last[0] - a.x, last[1] - a.z) < 1e-9) runs[runs.length - 1].push([b.x, b.z]);
    else runs.push([[a.x, a.z], [b.x, b.z]]);
  });
  return runs;
}
/** Where a run lies across the road at x. */
const at = (run: P[], x: number) => {
  const i = run.findIndex((p, n) => n > 0 && (p[0] - x) * (run[n - 1][0] - x) <= 0), [p, q] = [run[i - 1], run[i]];
  return p[1] + (q[1] - p[1]) * (x - p[0]) / (q[0] - p[0]);
};
const ends = (run: P[]) => [run[0], run[run.length - 1]].map(p => p.map(v => Math.round(v * 100) / 100)).sort((a, b) => a[0] - b[0]);

test('short breaks in a solid line close, a side street stays open', () => {
  assert.deepEqual(painted([[[0, 0], [20, 0]], [[21.5, 0], [40, 0]]]).map(ends), [[[0, 0], [40, 0]]]);
  assert.equal(painted([[[0, 0], [20, 0]], [[25, 0], [40, 0]]]).length, 2, 'a side street');
  assert.equal(painted([[[0, 0], [20, 0]], [[20.5, 2], [40, 2]]]).length, 2, 'the line of another lane');
  assert.equal(painted([[[0, 0], [20, 0]], [[21, 0], [40, 0]]], { h: i => i }).length, 2, 'a road on another storey');
});

test('two lines that meet at an angle share one corner, short of it or past it', () => {
  for (const by of [-1, 0, 2]) {
    // the corner is at 20,0; both lines stop short of it by this much, or run past it
    const [run, ...rest] = painted([[[0, 0], [20 - by, 0]], [[20, by], [20, 20]]]);
    assert.equal(rest.length, 0, 'one line');
    assert.ok(run.some(([x, z]) => Math.hypot(x - 20, z) < 1e-6), 'the corner itself');
    assert.ok(run.every(([x, z]) => x < 20 + 1e-6 && z > -1e-6), 'no tail past the corner');
  }
  const island = painted([[[0, 0], [30, 0]], [[31, 1], [31, 20]], [[30, 20.5], [0.5, 0.5]]]);
  assert.equal(island.length, 1);
  assert.deepEqual(island[0][0], island[0].at(-1), 'a ring closes on itself');
});

test('two lines with no room between them are one line, which parts gently', () => {
  // the second road leaves at a slope of 1 in 20
  const across = (x: number) => 0.3 + Math.max(0, x - 40) / 20;
  const runs = painted([[[0, 0], [100, 0]], [[0, 0.3], [40, 0.3], [100, across(100)]]]);
  assert.equal(runs.length, 2);
  for (let x = 1; x < 40; x++) assert.ok(Math.abs(at(runs[0], x) - at(runs[1], x)) < 0.02, 'one line at ' + x);
  for (let x = 1; x < 99; x++) for (const run of runs)
    assert.ok(Math.abs(at(run, x + 1) - at(run, x)) < 0.16, 'a jerk at ' + x);
  assert.ok(Math.abs(at(runs[0], 90)) < 1e-6 && Math.abs(at(runs[1], 90) - across(90)) < 1e-6, 'both back in their places');
  // roads that run on side by side: one line or two, never two that nearly touch
  for (const gap of [0.2, 0.5, 0.8]) assert.ok(painted([[[0, 0], [50, 0]], [[0, gap], [50, gap]]]).flat().every(([, z]) => Math.abs(z - gap / 2) < 1e-6), 'one line of ' + gap);
  const three = painted([[[0, 0], [50, 0]], [[0, 0.5], [50, 0.5]], [[0, 1.1], [50, 1.1]]]).map(run => at(run, 25));
  assert.ok(Math.max(...three) - Math.min(...three) < 0.02, 'three lines are one: ' + three);
  const eye = painted([[[0, 0], [100, 0]], [[0, 0.5], [40, 0.5], [50, 1.4], [60, 0.5], [100, 0.5]]]);
  for (let x = 5; x < 95; x += 5) assert.ok(Math.abs(at(eye[0], x) - at(eye[1], x)) < 0.02, 'an eye at ' + x);
  // both run out at one place: one line that ends, not a corner folded flat
  const ended = painted([[[0, 0], [30, 0]], [[0, 0.8], [30, 0.3]]]);
  assert.equal(ended.length, 2);
  assert.ok(ended.every(run => run.every(([x, z]) => Math.abs(z - (0.8 - x / 60) / 2) < 0.02)), JSON.stringify(ended));
  const lanes = painted([[[0, 0], [50, 0]], [[0, 1.5], [50, 1.5]]]);
  assert.ok(lanes.flat().every(([, z]) => z === 0 || z === 1.5), 'two lines with a gap between them stay as they are');
});

test('two runs of one line that have passed each other are joined, without a tail', () => {
  const [run, ...rest] = painted([[[0, 0], [21.5, 0]], [[20, 0.2], [40, 0.2]]]);
  assert.equal(rest.length, 0);
  for (let i = 1; i < run.length; i++) assert.ok((run[i][0] - run[i - 1][0]) * (run.at(-1)![0] - run[0][0]) > 0, 'it turns back at ' + run[i]);
});

test('two lines that cross at the tip of an island go on as one, without loose tails', () => {
  for (const slope of [0.06, 0.12, 0.2, 0.3, 0.4]) {
    // each runs on past the crossing until it is a lap deep in the lanes of the other road
    const lap = 0.3 / slope, [a, b] = painted([[[-60, 60 * slope], [lap, -lap * slope]], [[-60, 0], [lap, 0]]]);
    assert.ok(Math.max(...[...a, ...b].map(p => p[0])) < 0.05, 'a tail past the tip');
    for (let x = -1; x < -0.05; x += 0.25) if (slope < 0.3) assert.ok(Math.abs(at(a, x) - at(b, x)) < 0.03, `slope ${slope}: ${(at(a, x) - at(b, x)).toFixed(2)} m apart at ${x}`);
  }
});

test('a line that has just crossed another ends on it, one that goes on across stays', () => {
  const [through, short] = painted([[[0, 0], [60, 0]], [[20, 30], [31, -3]]]);
  assert.deepEqual(ends(through), [[0, 0], [60, 0]]);
  assert.deepEqual(ends(short), [[20, 30], [30, 0]]);
  assert.deepEqual(painted([[[0, 0], [60, 0]], [[20, 30], [40, -30]]]).map(ends)[1], [[20, 30], [40, -30]]);
});

test('the mouth of a side street stays open where the main road bends a little', () => {
  for (const turn of [0, 0.03, 0.06, 0.2, 0.5]) {
    const runs = painted([[[-40, 0], [0, 0]], [[4.7, 4.7 * turn], [45, 45 * turn]]]);
    assert.equal(runs.length, 2, 'closed with a turn of ' + turn);
  }
});

test('a scrap borders nothing and goes, unless it runs on past the edge of the tile', () => {
  assert.equal(painted([[[0, 0], [8, 0]]]).length, 0);
  assert.equal(painted([[[0, 0], [2, 0]], [[2, 0], [2, 2]], [[2, 2], [0, 0]]]).length, 0, 'a ring too small to go round anything');
  assert.equal(painted([[[0, 0], [8, 0]]], { inside: p => p.x > 1 }).length, 1);
});

test('a loose stub beside a real opening draws no line across it', () => {
  assert.deepEqual(painted([[[0, 0], [40, 0]], [[42.5, 0.4], [43.5, 0.4]], [[46, 0], [90, 0]]]), [[[0, 0], [40, 0]], [[46, 0], [90, 0]]]);
});
