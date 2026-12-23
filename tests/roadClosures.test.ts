import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildParapets, closeParapets, type Parapet } from '../src/world3d/tiles/parapets.ts';
import { SolidPaint } from '../src/world3d/tiles/solidPaint.ts';

type P = [number, number];
const grey: [number, number, number] = [1, 1, 1];
/** A guard along x at z; `inward` is the side its road lies on. */
const wall = (x0: number, x1: number, z = 0, inward = 1, h = 5): Parapet => {
  const end = (x: number) => ({ p: [x, z] as P, inner: [x, z + 0.3 * inward] as P, h });
  return { a: end(x0), b: end(x1), face: grey, back: grey, cap: grey };
};
const mesh = (parapets: Parapet[]) => ({ parapets, bridgeSolids: [] as number[], quad() {}, triangle() {} });

test('two runs of one guard that stop short of each other are closed', () => {
  const touching = [wall(0, 10), wall(10.2, 20)];
  closeParapets(touching, 1);
  assert.equal(touching.length, 2);
  assert.deepEqual(touching[0].b.p, touching[1].a.p);

  const torn = [wall(0, 10), wall(11.4, 20)];
  closeParapets(torn, 1);
  assert.equal(torn.length, 3, 'a wall goes across the tear');
  assert.deepEqual([torn[2].a.p[0], torn[2].b.p[0]].sort((a, b) => a - b), [10, 11.4]);
});

test('the retaining wall under a closed tear is closed with it, down to its foot', () => {
  const walls = [wall(0, 10), wall(11.4, 20)];
  for (const w of walls) { w.a.foot = w.b.foot = [1, -0.5]; w.skirt = grey; }
  const quads: number[][][] = [], solids: number[] = [];
  closeParapets(walls, 1, { quad: corners => { quads.push(corners); }, bridgeSolids: solids });
  assert.equal(quads.length, 1);
  assert.deepEqual([...new Set(quads[0].map(c => c[0]))].sort((a, b) => a - b), [10, 11.4]);
  assert.equal(Math.min(...quads[0].map(c => c[2] + c[3])), 0.5);
  assert.equal(solids.length, 13);
});

test('real openings, other storeys and the far side of the road stay open', () => {
  for (const [name, pair] of Object.entries({
    opening: [wall(0, 10), wall(12.5, 20)],
    storey: [wall(0, 10), wall(11, 20, 0, 1, 9)],
    'other side': [wall(0, 10), wall(11, 20, 0, -1)],
    'across a walkway': [wall(0, 10, 0), wall(0, 10, 1.5)],
  })) {
    closeParapets(pair, 1);
    assert.equal(pair.length, 2, name);
  }
});

test('a guard turns the corners of its deck and goes round the end of a slit, never across the road', () => {
  // the lower deck ends its guard 1.5 m later: the slit between them is 0.8 m wide
  const slit = [wall(0, 10), wall(0, 11.5, -0.8, -1)];
  closeParapets(slit, 1);
  assert.equal(slit.length, 2, 'nothing runs on in line here');
  closeParapets(slit, 1, undefined, true);
  assert.equal(slit.length, 4, 'both ends of the slit are closed');
  const mouth = slit.find(w => Math.min(w.a.p[0], w.b.p[0]) >= 10)!;
  for (const end of [mouth.a, mouth.b]) assert.ok(end.inner[0] > end.p[0], 'its back is to the road ahead');

  const wider = [wall(0, 10), wall(10, 20, -1)];
  closeParapets(wider, 1, undefined, true);
  assert.equal(wider.length, 3, 'the deck widens by a metre');

  const deckEnd = [wall(0, 10), wall(0, 10, 1.8, -1)];
  closeParapets(deckEnd, 1, undefined, true);
  assert.equal(deckEnd.length, 2, 'a narrow walkway stays open at its ends');
});

test('a scrap of guard between two roads that merge goes, a guard along a drop stays', () => {
  const pave: unknown[] = [];
  // roads on both sides: ours at z > 0, the other one from z < -0.5
  const between = mesh([wall(0, 20)]);
  buildParapets(between, 1, (_x, z) => z > 0 || z < -0.5 ? 5 : null, corners => { pave.push(corners); });
  assert.equal(between.bridgeSolids.length, 0, 'nothing to hit between the lanes');
  assert.ok(pave.length > 0, 'the slit is paved over');

  const drop = mesh([wall(0, 20)]);
  buildParapets(drop, 1, (_x, z) => z > 0 ? 5 : null, () => assert.fail('no road to pave to'));
  assert.ok(drop.bridgeSolids.length > 0);

  const long = mesh([wall(0, 200)]);
  buildParapets(long, 1, (_x, z) => z > 0 || z < -0.5 ? 5 : null, () => {});
  assert.ok(long.bridgeSolids.length > 0, 'a divider along the whole bridge stays whole');
});

test('short breaks in a solid line close, a side street stays open', () => {
  const end = (x: number, z = 0) => ({ x, z, across: [0, 0.06] as P, h: 0, lift: 0.02 });
  const painted = (gap: number, z = 0) => {
    const solid = new SolidPaint(), xs: number[] = [];
    solid.add(end(0), end(10), 0.12);
    solid.add(end(10 + gap, z), end(30, z), 0.12);
    solid.close(1, () => true, () => 0, corners => { xs.push(...corners.map(c => c[0])); }, grey);
    return xs.length ? [Math.min(...xs), Math.max(...xs)] : [];
  };
  assert.deepEqual(painted(1.5), [10, 11.5]);
  assert.deepEqual(painted(5), []);
  assert.deepEqual(painted(0.5, 2), [], 'the line of another lane');
});

test('a closed island between merging roads goes whole: every bit of it is paved', () => {
  const at = (x: number, z: number, ix: number, iz: number) => ({ p: [x, z] as P, inner: [ix, iz] as P, h: 5 });
  const side = (a: ReturnType<typeof at>, b: ReturnType<typeof at>): Parapet => ({ a, b, face: grey, back: grey, cap: grey });
  // a thin wedge 20 m long and 1.5 m wide, with road all round it
  const along = (z: number) => [0, 10, 20].map(x => at(x, z * x / 20, x, z * x / 20 + Math.sign(z) * 0.3));
  const [a0, a1, a2] = along(-0.75), [b0, b1, b2] = along(0.75);
  const island = mesh([side(a0, a1), side(b1, b0), side(a1, a2), side(b2, b1),
    side(at(20, 0.75, 20.3, 0.75), at(20, -0.75, 20.3, -0.75))]);
  let area = 0;
  buildParapets(island, 1, (x, z) => x > 0 && x < 20 && Math.abs(z) < x * 0.0375 ? null : 5, c => {
    for (let i = 1; i + 1 < c.length; i++)
      area += Math.abs((c[i][0] - c[0][0]) * (c[i + 1][1] - c[0][1]) - (c[i][1] - c[0][1]) * (c[i + 1][0] - c[0][0])) / 2;
  });
  assert.equal(island.bridgeSolids.length, 0);
  // and a hand under the road around it
  assert.ok(area >= 15 && area < 22, `${area} of 15 m2`);
});
