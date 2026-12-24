import assert from 'node:assert/strict';
import test from 'node:test';
import { settledSections, type Street } from '../src/world3d/tiles/streetSections.ts';

const road = (id: number, ...line: [number, number][]): Street => ({ id, lines: [line.map(([x, y]) => ({ x, y }))], walked: true });

test('houses that end near a corner end the pavement at the corner, on either side of it', () => {
  const streets = [road(1, [0, 500], [400, 500], [900, 500]), road(2, [400, 500], [400, 900])];
  for (const [reach, first, second] of [[370, true, false], [330, true, false], [290, 'point', false], [440, true, false]] as const) {
    const at = settledSections(streets, [], 1000, 1, x => x < reach);
    if (first === 'point') assert.deepEqual([at(1, 280, 503), at(1, 300, 503)], [true, false], 'a village ends where its houses do');
    else for (const x of [5, 350, 395]) assert.equal(at(1, x, 503), first, reach + ' at ' + x);
    for (const x of [405, 430, 800]) assert.equal(at(1, x, 503), second, reach + ' at ' + x);
  }
  assert.equal(settledSections([{ ...streets[0], walked: false }], [], 1000, 1, () => true)(1, 300, 500), undefined);
});

test('a roundabout never changes between two of its arms', () => {
  const turn = (i: number): [number, number] => [Math.round(500 + 20 * Math.cos(i * Math.PI / 4)), Math.round(500 + 20 * Math.sin(i * Math.PI / 4))];
  const at = settledSections([road(1, ...Array.from({ length: 9 }, (_, i) => turn(i))), ...[1, 4, 7].map(i => road(10 + i, turn(i), [turn(i)[0] * 3 - 1000, turn(i)[1] * 3 - 1000]))],
    [], 1000, 1, x => x < 497);
  const between = (from: number, to: number) => new Set(Array.from({ length: to - from }, (_, i) => at(1, ...turn(from + i + 0.5))));
  for (const [from, to] of [[1, 4], [4, 7], [7, 9]]) assert.equal(between(from, to).size, 1, from + '–' + to);
});

test('both tiles settle a street across their edge alike', () => {
  // the street runs on from x = 1000 of one tile to x = 0 of the next, with a corner on either side
  const left = [road(1, [0, 500], [900, 500], [1000, 500]), road(2, [900, 500], [900, 900])];
  const right = [road(3, [0, 502], [80, 500], [700, 500]), road(4, [80, 500], [80, 100])];
  const shift = (streets: Street[], by: number) => streets.map(s => ({ ...s, id: s.id + 100, lines: s.lines.map(l => l.map(p => ({ x: p.x + by, y: p.y }))) }));
  for (const reach of [930, 960, 1020, 1060, 1150]) {
    const a = settledSections(left, shift(right, 1000), 1000, 1, x => x < reach), b = settledSections(right, shift(left, -1000), 1000, 1, x => x + 1000 < reach);
    for (const x of [910, 950, 990]) assert.equal(a(1, x, 503), b(3, 20, 503), reach + ' at ' + x);
    assert.equal(b(3, 20, 503), reach > 990, String(reach));
    assert.equal(b(3, 90, 503), false);
  }
});

test('all the lanes of a quarter mapped as one street: a point goes by the lane it stands at', () => {
  // forty lanes with houses along every other one, and one long street across them all
  const lanes = Array.from({ length: 40 }, (_, k) => Array.from({ length: 21 }, (_, i): [number, number] => [k * 100, i * 200]));
  const quarter: Street = { id: 7, lines: [...lanes, [[0, 4095], [3999, 4095]] as [number, number][]].map(line => line.map(([x, y]) => ({ x, y }))), walked: true };
  const at = settledSections([quarter], [], 4096, 1, (x, y) => y > 4050 || Math.round(x / 100) % 2 === 0);
  for (let k = 0; k < 40; k++) for (const [y, side] of [[3, 12], [511, -12], [1800, 30], [3990, -45]]) assert.equal(at(7, k * 100 + side, y), k % 2 === 0, k + ' at ' + y);
  assert.equal(at(7, 1234, 4090), true);
  // far from all of them still the nearest one
  assert.equal(at(7, 9000, 2000), false);
});
