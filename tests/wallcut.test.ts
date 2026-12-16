import assert from 'node:assert/strict';
import test from 'node:test';
import { cutCoveredWalls } from '../src/world3d/tiles/wallCut.ts';

test('coplanar walls: the taller keeps the shared stretch, the rest of the lower one survives', () => {
  const tall = { ax: 0, az: 0, bx: 10, bz: 0, y0: 0, y1: 20, order: 0 };
  const low = { ax: 6, az: 0.01, bx: 16, bz: 0.01, y0: 0, y1: 9, order: 1 };
  const twin = { ax: 10, az: 0, bx: 0, bz: 0, y0: 0, y1: 20, order: 2 };
  const pieces = cutCoveredWalls([tall, low, twin]);
  const of = (w: object) => pieces.filter((p) => p.wall === w);
  assert.equal(of(tall).length, 1);
  assert.equal(of(twin).length, 0);
  assert.equal(of(low).length, 1);
  assert.ok(Math.abs(of(low)[0].t0 - 0.4) < 0.02 && of(low)[0].t1 === 1);
});

test('a neighbour 25 cm off and a hair skewed is the same wall', () => {
  const tall = { ax: 0, az: 0, bx: 40, bz: 0, y0: 0, y1: 18, order: 0 };
  // a long neighbour: 25 cm off where they meet, drifting to 75 cm at its far end
  const low = { ax: 30, az: 0.25, bx: 70, bz: 0.75, y0: 0, y1: 12, order: 1 };
  const pieces = cutCoveredWalls([tall, low], 0.4);
  const rest = pieces.filter((p) => p.wall === low);
  assert.equal(rest.length, 1);
  assert.ok(rest[0].t0 > 0.2, `the shared 10 m are gone, left from ${rest[0].t0}`);
});

test('walls a metre apart stay two walls', () => {
  const a = { ax: 0, az: 0, bx: 20, bz: 0, y0: 0, y1: 18, order: 0 };
  const b = { ax: 0, az: 1, bx: 20, bz: 1, y0: 0, y1: 12, order: 1 };
  assert.equal(cutCoveredWalls([a, b], 0.4).length, 2);
});

test('a raised part does not hide the ground floor of the wall under it', () => {
  const ground = { ax: 0, az: 0, bx: 20, bz: 0, y0: -1e6, y1: 9, order: 1 };
  const raised = { ax: 0, az: 0, bx: 20, bz: 0, y0: 6, y1: 30, order: 0 };
  const under = cutCoveredWalls([raised, ground], 0.4).filter((p) => p.wall === ground);
  assert.equal(under.length, 1);
  assert.equal(under[0].top, 6, 'the lower wall stops where the raised part begins');
  // two houses on the ground, crests apart on a slope: the taller one keeps the wall
  const taller = { ax: 0, az: 0, bx: 20, bz: 0, y0: -1e6, y1: 21, order: 2 };
  assert.equal(cutCoveredWalls([taller, ground], 0.4).filter((p) => p.wall === ground).length, 0);
});

test('a curved front cut into different facets by two outlines is one wall', () => {
  // an arc of radius 20 m: the tall outline in 6 facets, the low one in 9 (other vertices)
  const arc = (n: number, y1: number, order: number) => Array.from({ length: n }, (_, i) => {
    const a0 = (i / n) * Math.PI / 3, a1 = ((i + 1) / n) * Math.PI / 3;
    return { ax: Math.cos(a0) * 20, az: Math.sin(a0) * 20, bx: Math.cos(a1) * 20, bz: Math.sin(a1) * 20, y0: -1e6, y1, order };
  });
  const tall = arc(6, 20, 0), low = arc(9, 9, 1);
  const left = cutCoveredWalls([...tall, ...low], 0.4).filter((p) => low.includes(p.wall as typeof low[number]));
  assert.equal(left.length, 0, `low facets left: ${left.length}`);
});

test('back to back at one height: both walls are inside the block and go', () => {
  // the houses overlap by 10 cm: each wall stands inside the other house
  const a = { ax: 0, az: 0, bx: 20, bz: 0, y0: -1e6, y1: 9, order: 0, nx: 0, nz: 1 };
  const b = { ax: 20, az: -0.1, bx: 0, bz: -0.1, y0: -1e6, y1: 9.1, order: 1, nx: 0, nz: -1 };
  assert.equal(cutCoveredWalls([a, b], 0.4).length, 0);
  // one block taller: its wall shows above the other roof and stays
  const tall = { ...b, y1: 15 };
  assert.deepEqual(cutCoveredWalls([a, tall], 0.4).map((p) => p.wall), [tall]);
});

test('back to back with a gap between the houses: each keeps its wall (no slot into a hollow box)', () => {
  const a = { ax: 0, az: 0, bx: 20, bz: 0, y0: -1e6, y1: 9, order: 0, nx: 0, nz: 1 };
  const b = { ax: 20, az: 0.2, bx: 0, bz: 0.2, y0: -1e6, y1: 15, order: 1, nx: 0, nz: -1 };
  assert.equal(cutCoveredWalls([a, b], 0.4).length, 2);
});

test('a wall facing the same way well in front of a taller one stays; a hair in front goes', () => {
  const tall = { ax: 0, az: 0, bx: 20, bz: 0, y0: -1e6, y1: 20, order: 0, nx: 0, nz: -1 };
  const front = { ax: 0, az: -0.3, bx: 20, bz: -0.3, y0: -1e6, y1: 9, order: 1, nx: 0, nz: -1 };
  const hair = { ...front, az: -0.04, bz: -0.04 };
  const behind = { ...front, az: 0.3, bz: 0.3 };
  assert.equal(cutCoveredWalls([tall, front], 0.4).filter((p) => p.wall === front).length, 1);
  assert.equal(cutCoveredWalls([tall, hair], 0.4).filter((p) => p.wall === hair).length, 0);
  assert.equal(cutCoveredWalls([tall, behind], 0.4).filter((p) => p.wall === behind).length, 0);
});

test('adjoining street fronts meet without losing a strip of either house', () => {
  const left = { ax: 0, az: 0, bx: 8, bz: 0, y0: -1e6, y1: 14, order: 0, nx: 0, nz: -1 };
  for (const z of [0, 0.32]) {
    const right = { ...left, ax: 8, bx: 16, bz: z, y1: 11, order: 1 };
    const pieces = cutCoveredWalls([left, right], 0.4);
    assert.deepEqual(pieces.map(p => [p.t0, p.t1]), [[0, 1], [0, 1]]);
  }
});

test('a lower wall is cut exactly where the taller neighbour ends', () => {
  // the neighbour's corner at 6.1 m, between two of the old 40 cm steps
  const tall = { ax: 0, az: 0, bx: 6.1, bz: 0, y0: -1e6, y1: 20, order: 0, nx: 0, nz: -1 };
  const low = { ax: 0, az: 0, bx: 10, bz: 0, y0: -1e6, y1: 9, order: 1, nx: 0, nz: -1 };
  const rest = cutCoveredWalls([tall, low], 0.4).filter((p) => p.wall === low);
  assert.equal(rest.length, 1);
  assert.ok(Math.abs(rest[0].t0 * 10 - 6.1) < 1e-6, `low wall resumes at ${rest[0].t0 * 10} m`);
});

test('two houses in a narrow wedge keep a wall where they part (no hole to the ground)', () => {
  // back to back, but 6° apart: 0 at x = 0, ~2 m apart at x = 20
  const a = { ax: 0, az: 0, bx: 20, bz: 0, y0: -1e6, y1: 9, order: 0, nx: 0, nz: 1 };
  const b = { ax: 20, az: 2.1, bx: 0, bz: 0, y0: -1e6, y1: 9, order: 1, nx: 0.1, nz: -1 };
  const left = cutCoveredWalls([a, b], 0.4);
  // along a: wherever the wedge is open beyond the touch, a's wall is still there
  const aPieces = left.filter((p) => p.wall === a);
  assert.ok(aPieces.some((p) => p.t1 === 1), 'the open end of the wedge keeps a wall');
});
