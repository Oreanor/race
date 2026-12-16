import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planBridges } from '../src/world3d/tiles/worldTile.ts';
import { carriesWalk } from '../src/world3d/tiles/bridgeSlabs.ts';
import { joinRoadForks } from '../src/world3d/tiles/roadForks.ts';
import { deckHeight, pavementHeight, roadPavement } from '../src/world3d/tiles/roadSurface.ts';
import { planRoadNetwork, type PlannedRoad, type RoadDeck, type RoadPoint, type RoadWay } from '../src/world3d/tiles/roadNetwork.ts';

test('a narrow span tapers from both wider neighbours regardless of digitisation direction', () => {
  for (const toMerc of [1, 1.8]) for (const reverse of [false, true]) {
    const water = { driveAt: () => 0, waterAt: () => 0, groundAt: () => -3, toMerc };
    const ways = new Map<number, RoadWay>();
    for (const [i, half] of [6, 4, 7].entries()) {
      const line = [0, 1].map(j => ({ x: 20 + 64 * (i + j), y: 110 }));
      if (reverse && i === 1) line.reverse();
      ways.set(i, { lines: [line], bridge: true, foot: false, level: 1, half, width: 2 * half - 3 });
    }
    const deck = planRoadNetwork(ways, 256, 256 * toMerc, water).get(1)!.decks[0];
    assert.ok(deck.pts.length > 2);
    for (const [i, [x]] of deck.pts.entries()) {
      const along = x / toMerc - 84;
      const expected = Math.max(4, 6 - along / 10, 7 - (64 - along) / 10);
      assert.ok(Math.abs(deck.half![i] / toMerc - expected) < 1e-8);
    }
  }
});

function fork(branch: RoadPoint[], ...roads: RoadPoint[][]) {
  const water = { driveAt: () => 10, waterAt: () => 10, groundAt: () => 10, toMerc: 1 };
  const ways = new Map([branch, ...roads].map((line, i) => [i, {
    lines: [line.map(([x, y]) => ({ x: x + 40, y: y + 50 }))],
    bridge: true, level: 1, half: 5, width: 7, foot: false,
  }]));
  const deck = planBridges(ways, 200, 200, water).get(0)!.decks[0];
  assert.ok(deck.seams?.size, 'the branch must still share a fork');
  return deck;
}

function checkPavement(deck: RoadDeck) {
  const ramp = deck.approach;
  const fields = [deck.s, deck.h, deck.bed, deck.half, deck.nodes, deck.frame,
    ...(ramp ? [ramp.flat, ramp.rise, ramp.left, ramp.right] : [])];
  for (const field of fields) assert.equal(field?.length, deck.pts.length);
  for (let i = 1; i < deck.s.length; i++) assert.ok(deck.s[i] > deck.s[i - 1]);
  // Use the physical pavement diagonal, including the first strip beyond each seam.
  const area = (a: number[], b: number[], c: number[]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
  for (const [i, strips] of roadPavement(deck, 5).entries()) {
    for (const { corners: [a, b, c, d] } of strips) {
      assert.ok(area(a, b, c) < 0 && area(a, c, d) < 0, 'folded strip ' + i);
    }
  }
}

test('a short exit returns to its end section without folding the last half metre', () => {
  const branch: RoadPoint[] = [[0, 0], [10, 5], [23, 11.5], [23.5, 11.75]];
  for (const reverse of [false, true]) {
    const deck = fork(reverse ? branch.slice().reverse() : branch,
      [[-25, 0], [0, 0]], [[0, 0], [12, 0], [28, 0], [46, 0]]);
    // Both arms have a 5 m shoulder-to-centre distance. They separate
    // where the branch has moved 10 m away from the straight arm.
    const split = deck.pts.findIndex(([x, z]) => Math.hypot(x - 60, z - 60) < 1e-8);
    assert.ok(deck.seams!.has(reverse ? split + 1 : split));
    checkPavement(deck);
    const [x, z] = deck.frame![reverse ? 0 : deck.pts.length - 1];
    assert.ok(Math.abs(2 * x + z) < 1e-8, 'endpoint remains perpendicular to the branch');
    assert.ok(Math.abs(Math.hypot(...deck.frame![reverse ? 1 : deck.pts.length - 2]) - 1) < 1e-8);
  }
});

test('two opposing forks keep their common edges and a traversable strip in between', () => {
  const branch: RoadPoint[] = [[0, 0], [22.4, 0], [26, 0], [52, 0]];
  for (const direction of [branch, branch.slice().reverse()]) {
    const deck = fork(direction, [[-25, 12.5], [0, 0]], [[0, 0], [16, -8], [24, -12]],
      [[52, 0], [77, 12.5]], [[52, 0], [36, -8], [28, -12]]);
    assert.ok(deck.seams!.has(1) && deck.seams!.has(deck.pts.length - 1));
    checkPavement(deck);
  }
});

function arm(id: number, x: number, z: number, grade = 0): RoadDeck {
  const s = [0, 5, 10, 15, 20, 25, 30], length = Math.hypot(x, z);
  return {
    pts: s.map(r => [r * x / length, r * z / length]), s, length: 30,
    h: s.map(r => 20 + grade * r), bed: s.map(() => 5), half: s.map(() => 4.5),
    frame: s.map(() => [-z / length, x / length]), nodes: s.map(r => r && id * 100 + r),
  };
}

test('a path is carried by a road span only when both landings and its whole length fit', () => {
  const road = arm(1, 1, 0), walk = arm(2, 1, 0);
  for (const p of walk.pts) p[1] = 3.25;
  walk.h.fill(28);
  assert.ok(carriesWalk(walk, 0.5, road));
  walk.pts.reverse();
  assert.ok(carriesWalk(walk, 0.5, road), 'reversed road feature');
  walk.pts[3][1] = 8;
  assert.ok(!carriesWalk(walk, 0.5, road), 'independent span leaves the road in the middle');
  walk.pts[3][1] = 3.25;
  walk.pts[0][0] += 5;
  assert.ok(!carriesWalk(walk, 0.5, road), 'landing continues beyond the bridge');
  assert.ok(!carriesWalk(arm(3, 0, 1), 0.5, road));
});

test('levelling one junction preserves the already level junction at the other end of a short link', () => {
  function joined(reverse: boolean) {
    const link = arm(1, 1, 0);
    for (const field of [link.pts, link.s, link.h, link.bed, link.half!, link.frame!, link.nodes!]) field.length = 3;
    link.length = 10;
    const ends = [arm(4, 0, 1), arm(5, 0, -1)];
    for (const d of ends) {
      d.nodes![0] = link.nodes![2];
      d.half!.fill(5.1);
      for (const p of d.pts) p[0] += link.length;
    }
    const roads = [link, arm(2, 0, 1, -0.15), arm(3, 0, -1, -0.15), ...ends];
    const plan = new Map(roads.map((d, id) => [id, { decks: [d], rest: [] }]));
    joinRoadForks(reverse ? new Map([...plan].reverse()) : plan, () => ({ lines: [], bridge: true, foot: false, level: 1 }), 1);
    return ends.map((d, i) => {
      const z = i ? -4.5 : 4.5;
      return Math.abs(pavementHeight(link, 0, 2, 5, z)! - pavementHeight(d, 0, 1, 5, z)!);
    });
  }
  const gaps = joined(false);
  assert.ok(gaps.every(h => h < 0.15));
  assert.deepEqual(gaps, joined(true));
});

test('a pair of tight bends shortens only the folded side, in either direction', () => {
  for (const side of [-1, 1]) for (const [grade, turn] of [[-0.1, 0.65], [0.03, 1.2]]) {
    const d = arm(1, 1, 0, grade);
    // The turns bracket a short segment with a longer run on either
    // side. Only the two inner corners point past one another.
    for (const [i, x] of [[1, 3], [4, 22]]) {
      d.pts[i][0] = d.s[i] = x;
      d.h[i] = 20 + grade * x;
    }
    d.frame![2] = [side * turn, 1];
    d.frame![3] = [-side * turn, 1];
    const [a, b, c, e] = roadPavement(d, 0)[3][0].corners;
    const [inner, outer] = side > 0 ? [[a,b], [e,c]] : [[e,c], [a,b]];
    assert.ok(inner[0][0] < inner[1][0]);
    assert.equal(outer[0][0], 10 - turn * 4.5);
    assert.equal(outer[1][0], 15 + turn * 4.5);
    checkPavement(d);
  }
});

test('a fork keeps a single end face even if another junction interrupts the weld', () => {
  for (const side of [-1, 1]) {
    const branch = arm(3, 1, side * 0.4);
    const link = arm(4, 0, side);
    link.nodes![0] = branch.nodes![1];
    const [x, z] = branch.pts[1];
    for (const p of link.pts) { p[0] += x; p[1] += z; }
    const roads = [arm(1, -1, 0), arm(2, 1, 0), branch, link];
    joinRoadForks(new Map(roads.map((d, id) => [id, { decks: [d], rest: [] }])),
      () => ({ lines: [], bridge: true, foot: false, level: 1 }), 1);
    assert.ok(!branch.seams?.size);
    for (const d of roads) checkPavement(d);
    for (const s of [-1, 1]) assert.equal(pavementHeight(branch, 0, 1, 0, s * 4), 20);
  }
});

test('three exits share the incoming end face unless it would fold a short exit', () => {
  for (const short of [false, true]) {
    const turn = arm(3, 1, 0.6);
    if (short) {
      turn.s[1] = 1;
      turn.pts[1] = [turn.pts[1][0] / 5, turn.pts[1][1] / 5];
    }
    const roads = [arm(1, -1, 0), arm(2, 1, 0), turn, arm(4, 1, -0.5)];
    const plan = new Map(roads.map((d, id) => [id, { decks: [d], rest: [] }]));
    joinRoadForks(plan, () => ({ lines: [], bridge: true, foot: false, level: 1 }), 1);
    for (const d of roads) checkPavement(d);
    for (const d of [turn, roads[3]]) {
      assert.equal(Math.abs(d.frame![0][0]) < 1e-8, !short);
    }
  }
});

test('a shallow exit keeps meeting the shoulder past the first two road widths', () => {
  const main = arm(2, 1, 0), exit = arm(3, 1, 0.3, -0.018);
  const roads = [arm(1, -1, 0), main, exit, arm(4, 0, 1)];
  const plan = new Map(roads.map((d, id) => [id, { decks: [d], rest: [] }]));
  joinRoadForks(plan, id => ({ lines: [], bridge: true, foot: false, level: 1, ramp: id === 2 }), 1);
  const h = pavementHeight(exit, 0, 6, 25, 4.5);
  assert.ok(h != null && Math.abs(h - deckHeight(main, 5, 25, 4.5)) < 0.15);
});

test('a descending exit leaves a four-way fork without a shelf on any wheel line', () => {
  function drive(reverse: boolean) {
    const roads = [arm(1, -1, 0), arm(2, 1, 0), arm(3, 1, 0.45, -0.055), arm(4, 0, 1)];
    const lower = arm(5, 1, 0.45);
    lower.h.fill(14);
    lower.nodes![0] = -1;
    const entries = [...roads, lower].map((d, id): [number, PlannedRoad] => [id, { decks: [d], rest: [] }]);
    joinRoadForks(new Map(reverse ? entries.reverse() : entries),
      () => ({ lines: [], bridge: true, foot: false, level: 1 }), 1);
    const heights: number[] = [];
    for (const offset of [-1.5, 0, 1.5]) {
      let previous: number | undefined;
      for (let x = 0; x <= 25; x += 0.25) {
        const z = x * 0.45 + offset;
        let h = -Infinity;
        for (const d of roads) for (let i = 1; i < d.pts.length; i++)
          h = Math.max(h, pavementHeight(d, 0, i, x, z, true) ?? -Infinity);
        assert.ok(Number.isFinite(h));
        if (previous != null) assert.ok(Math.abs(h - previous) < 0.15, 'ledge at ' + [x, z]);
        previous = h;
        heights.push(h);
      }
    }
    for (const strips of roadPavement(lower, 0)) for (const { corners } of strips)
      for (const p of corners) assert.equal(p[2], 14);
    for (const d of roads) {
      checkPavement(d);
      for (const i of [0, d.h.length - 1]) assert.equal(deckHeight(d, i, ...d.pts[i]), d.h[i]);
    }
    return heights;
  }
  const forward = drive(false), backward = drive(true);
  assert.ok(forward.every((h, i) => Math.abs(h - backward[i]) < 1e-8));
});

test('an exit meets the fixed edge of the next weld on either side', () => {
  for (const sign of [-1, 1]) {
    const main = arm(1, 1, 0), exit = arm(2, 1, sign * 0.3, -0.02);
    main.seams = new Map([[3, {
      a: [10, -sign * 4.5], b: [15, -sign * 4.5], side: sign > 0 ? -1 : 1, secondary: false,
    }]]);
    const roads = [main, exit, arm(3, -1, 0), arm(4, 0, -sign)];
    const plan = new Map(roads.map((d, id) => [id, { decks: [d], rest: [] }]));
    joinRoadForks(plan, () => ({ lines: [], bridge: true, foot: false, level: 1 }), 1);
    for (const x of [10, 12.5, 15]) {
      const z = sign * 4.5;
      const fixed = pavementHeight(main, 0, 3, x, z);
      const h = Math.max(...exit.pts.slice(1).map((_, i) => pavementHeight(exit, 0, i + 1, x, z) ?? -Infinity));
      assert.equal(fixed, 20);
      assert.ok(Math.abs(h - fixed) < 0.15, 'gap of ' + Math.abs(h - fixed) + ' at ' + [x, z]);
    }
  }
});

test('a landing next to a welded fork keeps both triangles at the same seam height', () => {
  const d = arm(1, 1, 0);
  d.seams = new Map([[2, { a: [5, 2], b: [10, 4.5], side: 1, secondary: false }]]);
  d.junctions = [{ origin: [15, 0], h: 19.7, dx: 0, dz: 0, radius: 6 }];
  const pieces = roadPavement(d, 0);
  assert.deepEqual(pieces[2][0].corners[1], pieces[3][0].corners[0]);
  assert.equal(deckHeight(d, 2, 10, 0), 20);
  assert.equal(deckHeight(d, 3, 15, 0), 19.7);
});

test('a joint cannot lower the section that provides clearance over a crossing', () => {
  const main = arm(2, 1, 0);
  main.clearanceNodes = new Set([main.nodes![2]]);
  const plan = new Map<number, PlannedRoad>();
  const roads = [arm(1, -1, 0), main, arm(3, 1, 0.45, -0.055), arm(4, 0, 1)];
  roads.forEach((d, id) => plan.set(id, { decks: [d], rest: [] }));
  joinRoadForks(plan, () => ({ lines: [], bridge: true, foot: false, level: 1 }), 1);
  for (const z of [-4.5, 0, 4.5]) assert.equal(deckHeight(main, 2, 10, z), 20);
  assert.ok(deckHeight(main, 1, 5, 4.5) < 20, 'the adjoining shoulder still meets the exit');
});

test('joined uphill approaches leave room between the through lane and its outside parapet', () => {
  const way = (a: RoadPoint, b: RoadPoint, level = 0): RoadWay => ({
    lines: [[a, b].map(([x, y]) => ({ x: x + 160, y: y + 150 }))],
    bridge: level > 0, level, width: 8, half: 5.5, foot: false,
  });
  const plan = planBridges(new Map([
    [1, way([-140, 0], [0, 0])],
    [2, way([0, 0], [65, 0])], [3, way([0, 0], [70, 20])],
    [4, way([65, 0], [135, 0], 1)], [5, way([70, 20], [140, 20], 1)],
    [6, way([85, -80], [85, 80])],
  ]), 400, 400, { groundAt: () => 10, driveAt: () => 10, waterAt: () => null, toMerc: 1 });
  const through = plan.get(2)!.decks[0];
  assert.ok(through.seams?.size);
  for (const i of through.seams.keys()) assert.ok(through.half![i] >= 4, 'squeezed at ' + through.s[i]);
  checkPavement(through);
});
