import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinSides, roundBends } from '../src/world3d/tiles/roadBends.ts';
import { runningDirection, type RoadPoint, type RoadWay } from '../src/world3d/tiles/roadNetwork.ts';

type P = [number, number];
const way = (lines: P[][], more: Partial<RoadWay> = {}): RoadWay =>
  ({ cls: 'primary', half: 4, bridge: false, foot: false, level: 0, ...more, lines: lines.map(l => l.map(([x, y]) => ({ x, y }))) });
/** The lines after rounding, one tile unit to the metre. */
function rounded(ways: RoadWay[], fixed: string[] = []) {
  const map = new Map(ways.map((w, i) => [i, w]));
  roundBends(map, new Set(fixed), () => 1);
  return ways.map(w => w.lines.map(l => l.map(({ x, y }): P => [x, y])));
}
const turns = (line: P[]) => line.slice(2).map((c, i) => {
  const [a, b] = [line[i], line[i + 1]], u = Math.atan2(b[1] - a[1], b[0] - a[0]), v = Math.atan2(c[1] - b[1], c[0] - b[0]);
  return Math.abs(Math.atan2(Math.sin(v - u), Math.cos(v - u))) * 180 / Math.PI;
});
const near = (a: P[], b: P[]) => a.length === b.length && a.every((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) < 1e-6);

test('a bend is a curve that begins and ends on the mapped road', () => {
  const [[line]] = rounded([way([[[0, 0], [50, 0], [80, 40]]])]);
  assert.deepEqual([line[0], line.at(-1)], [[0, 0], [80, 40]]);
  assert.ok(line.length > 5 && Math.max(...turns(line)) < 12, turns(line).join());
  assert.ok(line.every(([x, y]) => y < 1e-9 || x > 50 - 8 - 1e-9));
  assert.ok(line.every(([x, y]) => Math.hypot(x - 50, y) > 1), 'the corner is cut');
});

test('the curve does not depend on how the map cuts the road', () => {
  const [[whole]] = rounded([way([[[0, 0], [50, 0], [80, 40]]])]);
  for (const flip of [false, true]) {
    const second: P[] = [[50, 0], [80, 40]];
    const [[a], [b]] = rounded([way([[[0, 0], [50, 0]]]), way([flip ? second.reverse() : second])]);
    const rest = flip ? b.slice().reverse() : b;
    assert.deepEqual(a.at(-1), rest[0], 'they still meet');
    assert.ok(near([...a, ...rest.slice(1)], whole));
  }
});

test('a side street at the bend moves with it, a rail, a tunnel or a path stays', () => {
  const main: P[] = [[0, 0], [50, 0], [80, 40]], side: P[] = [[50, 0], [60, -40]];
  const [[a], [b]] = rounded([way([main]), way([side], { cls: 'minor', half: 3 })]);
  assert.ok(a.some(([x, y]) => x === b[0][0] && y === b[0][1]) && b[0][1] > 0.5, 'the junction lies on the curve');
  assert.deepEqual(b[1], [60, -40]);
  assert.deepEqual(rounded([way([main]), way([side], { rail: true })]).flat(), [main, side]);
  assert.deepEqual(rounded([way([main])], ['50,0']).flat(), [main]);
  assert.deepEqual(rounded([way([main], { foot: true })]).flat(), [main]);
});

test('a hairpin keeps its point and a bridge no room for the curve its corner', () => {
  const hairpin: P[] = [[0, 0], [50, 0], [2, 8]], tight: P[] = [[0, 0], [6, 0], [6, 6]];
  assert.deepEqual(rounded([way([hairpin])]).flat(), [hairpin]);
  assert.deepEqual(rounded([way([tight], { bridge: true, half: 8 })]).flat(), [tight]);
});

test('beside a short piece of a curve a cross section still points to the middle of the circle', () => {
  const on = (degrees: number): RoadPoint => [30 * Math.cos(degrees * Math.PI / 180), 30 * Math.sin(degrees * Math.PI / 180)];
  for (const [before, after] of [[4, 4], [8, 1], [1, 8], [9, 0.3]]) {
    const [a, p, b] = [on(-before), on(0), on(after)];
    const [lu, lv] = [Math.hypot(p[0] - a[0], p[1] - a[1]), Math.hypot(b[0] - p[0], b[1] - p[1])];
    const [x, z] = runningDirection([(p[0] - a[0]) / lu, (p[1] - a[1]) / lu], lu, [(b[0] - p[0]) / lv, (b[1] - p[1]) / lv], lv);
    // the circle runs straight along z here
    assert.ok(Math.abs(Math.atan2(x, z)) * 180 / Math.PI < 0.05, [before, after, Math.atan2(x, z) * 180 / Math.PI].join());
  }
  // at a street corner, half-way between the two
  const [x, z] = runningDirection([1, 0], 100, [0, 1], 2);
  assert.ok(Math.abs(x - z) < 1e-9);
});

test('a road that goes straight on from a side of another one bends with its own arm only', () => {
  // a loop drawn in one line with the road it hangs on: out of the first point, round, and straight on over it
  const [[loop]] = rounded([way([[[0, 0], [-10, -40], [30, -50], [40, -30], [0, 0], [-4, 60]]])]);
  const joint = loop[0];
  for (let i = 1; i < loop.length; i++) assert.ok(Math.hypot(loop[i][0] - loop[i - 1][0], loop[i][1] - loop[i - 1][1]) > 0.5, 'no step back');
  assert.ok(loop.slice(1).some(p => Math.hypot(p[0] - joint[0], p[1] - joint[1]) < 1e-9), 'the loop closes where it opened');
  const before = loop.findIndex((p, i) => i > 0 && Math.hypot(p[0] - joint[0], p[1] - joint[1]) < 1e-9);
  assert.ok(loop.slice(before).every((p, i, all) => !i || p[1] > all[i - 1][1]), 'and the road leaves it without turning back');
});

test('every side street that ends on a straight gets a point there, and the straight stays straight', () => {
  const ways = new Map([way([[[0, 0], [100, 0]]]), way([[[30, 1], [30, 40]]]), way([[[80, -40], [80, -1]]]), way([[[50, 3], [50, 40]]]),
    way([[[60, 1], [60, 40]]], { bridge: true })].map((w, i) => [i, w]));
  joinSides(ways);
  assert.deepEqual(ways.get(0)!.lines[0].map(({ x, y }) => [x, y]), [[0, 0], [30, 0], [80, 0], [100, 0]]);
  assert.deepEqual([ways.get(1)!.lines[0][0], ways.get(2)!.lines[0][1]], [{ x: 30, y: 0 }, { x: 80, y: 0 }]);
  assert.deepEqual(ways.get(3)!.lines[0][0], { x: 50, y: 3 }, 'too far to lie on it');
  assert.deepEqual(ways.get(4)!.lines[0][0], { x: 60, y: 1 }, 'a bridge is on another storey');
});
