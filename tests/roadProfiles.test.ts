import assert from 'node:assert/strict';
import test from 'node:test';
import { planBridges } from '../src/world3d/tiles/worldTile.ts';
import { buildRoadSurface, surfaceHeight } from '../src/world3d/tiles/roadSurface.ts';
import { ROAD_GRADE_MAX, type RoadWay } from '../src/world3d/tiles/roadNetwork.ts';

// Each worker only sees its own fragment and one neighbour on either side.
function crossing(origin: number, from: number, to: number, height: (x: number) => number,
  water: (x: number) => number | null = () => null, reverse = false) {
  const size = 300;
  const fragments = new Map<number, RoadWay>();
  for (const i of [-1, 0, 1]) {
    const a = Math.max(i * size, from - origin), b = Math.min((i + 1) * size, to - origin);
    if (b <= a) continue;
    const line = [a, b].map(x => ({ x, y: 150 }));
    fragments.set(i, { source: 'motorway:42', lines: [reverse ? line.reverse() : line],
      bridge: true, foot: false, level: 1, half: 5.5, width: 8 });
  }
  const local = fragments.get(0)!;
  fragments.delete(0);
  const ground = (x: number) => height(origin + x);
  const plan = planBridges(new Map([[0, local]]), size, size, {
    groundAt: ground, driveAt: ground, waterAt: x => water(origin + x), toMerc: 1,
  }, fragments);
  const deck = plan.get(0)!.decks[0];
  for (let i = 1; i < deck.h.length; i++) {
    const grade = Math.abs(deck.h[i] - deck.h[i-1]) / (deck.s[i] - deck.s[i-1]);
    assert.ok(grade <= ROAD_GRADE_MAX + 1e-6, 'grade ' + grade);
  }
  return deck.h;
}

test('a tile cut on a long incline is not a bridge bearing', () => {
  const ground = (x: number) => Math.max(0, 20 - x * 0.1, 50 - (1200 - x) * 0.2);
  const a = crossing(300, 0, 1200, ground);
  const b = crossing(600, 0, 1200, ground);
  assert.ok(Math.abs(a.at(-1)! - b[0]) < 0.01, [a.at(-1), b[0]].join(' / '));
});

test('a middle tile seeing both bearings agrees with the outer tiles seeing only one', () => {
  const ground = (x: number) => Math.max(0, 12 - (x - 75) * 0.09, 16 - (825 - x) * 0.09);
  for (const wet of [false, true]) {
    const water = (x: number) => wet && x > 150 && x < 750 ? 1 : null;
    const [left, middle, right] = [0, 300, 600].map(x => crossing(x, 75, 825, ground, water, x === 300));
    assert.ok(Math.abs(left.at(-1)! - middle[0]) < 0.1, 'west edge, water ' + wet);
    assert.ok(Math.abs(middle.at(-1)! - right[0]) < 0.1, 'east edge, water ' + wet);
    if (wet) assert.ok(Math.min(...middle) >= 3.2 - 1e-6);
  }
});

test('a complete span over a dry hollow stays on its bearings across a tile cut', () => {
  const ground = (x: number) => Math.max(12, 20 - Math.min(x - 100, 500 - x) * 0.08);
  for (const origin of [0, 300]) {
    const profile = crossing(origin, 100, 500, ground);
    assert.ok(profile.every(h => Math.abs(h - 20) < 1e-6));
  }
});

test('a long crossing keeps its gentle grade across the dry strip next to the shore', () => {
  const water = (x: number) => x > 324 && x < 750 ? 1 : null;
  const ground = (x: number) => water(x) == null ? 0 : -3;
  const west = crossing(0, 30, 870, ground, water);
  const east = crossing(300, 30, 870, ground, water);
  // The cut is 24 m inland, plus up to one 8 m station to the first wet sample.
  // At 2% the deck can have descended at most 64 cm from its open-water height.
  assert.ok(Math.max(...east) - east[0] <= .64 + 1e-6);
  assert.ok(east[0] > 3.2);
  assert.ok(Math.abs(west.at(-1)! - east[0]) < .1);
});

test('moving the bank past a straight tile cut keeps the same sampling stations in both windows', () => {
  for (let bank = 210; bank <= 420; bank += 6) {
    const water = (x: number) => x > bank && x < 860 ? 1 : null;
    const ground = (x: number) => water(x) == null ? 0 : -3;
    const west = crossing(0, 30, 870, ground, water);
    const east = crossing(300, 30, 870, ground, water, true);
    assert.ok(Math.abs(west.at(-1)! - east[0]) < 1e-6, 'bank at ' + bank);
  }
});

test('deck selection uses a fixed level for all overlapping wearing courses', () => {
  const at = (hs: number[], hint?: number) => {
    const triangles = hs.flatMap(h => [0,h,0, 10,h,0, 0,h,10]);
    return surfaceHeight(buildRoadSurface(Float32Array.from(triangles)), 2, 2, hint, 'deck');
  };
  for (const a of [10, 10.3, 10.6]) for (const b of [10, 10.3, 10.6]) {
    if (a === b) continue;
    const hs = [a, b, [10, 10.3, 10.6].find(h => h !== a && h !== b)!];
    assert.equal(at(hs, 10), Math.fround(10.3));
    assert.equal(at(hs, 10.3), Math.fround(10.6));
    assert.equal(at(hs), Math.fround(10.6));
  }
  for (const pair of [[10, 15.5], [15.5, 10]]) {
    assert.equal(at(pair, 10), 10);
    assert.equal(at(pair, 12.75), 10);
    assert.equal(at(pair, 15.5), 15.5);
  }
});

test('a crest is rounded alike however many points the map gives the road', () => {
  const heights = (step: number) => {
    const line = (x0: number, x1: number) => { const n = Math.max(1, Math.round((x1 - x0) / step)); return Array.from({ length: n + 1 }, (_, i) => ({ x: x0 + (x1 - x0) * i / n, y: 300 })); };
    const road = { foot: false, half: 5.5, width: 8, cls: 'primary' };
    const plan = planBridges(new Map<number, RoadWay>([
      [0, { ...road, lines: [line(40, 270)], bridge: false, level: 0 }], [1, { ...road, lines: [line(270, 330)], bridge: true, level: 1 }],
      [2, { ...road, lines: [line(330, 560)], bridge: false, level: 0 }], [3, { ...road, lines: [[{ x: 300, y: 40 }, { x: 300, y: 560 }]], bridge: false, level: 0 }],
    ]), 600, 600, { groundAt: () => 0, driveAt: () => 0, waterAt: () => null, toMerc: 1 });
    return (x: number) => {
      for (const id of [0, 1, 2]) for (const { pts, h } of plan.get(id)?.decks ?? []) for (let i = 1; i < pts.length; i++) {
        const [a, b] = [pts[i - 1][0], pts[i][0]];
        if (Math.min(a, b) <= x && Math.max(a, b) >= x) return h[i - 1] + (h[i] - h[i - 1]) * (x - a) / (b - a || 1);
      }
      return 0;
    };
  };
  const few = heights(1000), many = heights(2);
  assert.ok(few(300) > 4, 'it goes over the road below');
  for (let x = 45; x < 556; x += 5) assert.ok(Math.abs(few(x) - many(x)) < 0.35, `${few(x)} and ${many(x)} at ${x}`);
  /** the sharpest change of grade over 8 m */
  const crest = (h: (x: number) => number) => Math.max(...Array.from({ length: 480 }, (_, i) => Math.abs(h(52 + i) + h(68 + i) - 2 * h(60 + i)) / 8));
  assert.ok(crest(many) < crest(few) * 1.25 + 0.005, `${crest(many)} against ${crest(few)}`);
});
