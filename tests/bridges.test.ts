import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { driveTerrainHeight, groundRoadLines, planBridges } from '../src/world3d/tiles/worldTile.ts';
import { stairTower } from '../src/world3d/tiles/footbridge.ts';
import { HIGHWAY_GRADE, ONE_SURFACE, planRoadNetwork, ROAD_GRADE, ROAD_GRADE_MAX, ROAD_CLEARANCE, ROAD_CLEARANCE_MIN, ROAD_CREST_GIVE, type RoadDeck, type RoadWay } from '../src/world3d/tiles/roadNetwork.ts';
import { buildRoadSurface, deckHeight, deckSections, deckSideOpening, pavementHeight, roadPavement, surfaceHeight } from '../src/world3d/tiles/roadSurface.ts';

type Way = { lines: { x: number; y: number }[][]; bridge: boolean; level: number; foot: boolean };

const flat = {
  driveAt: () => 10,
  groundAt: () => 0,
  waterAt: () => null as number | null,
  toMerc: 1,
};

test('smoothed bank heights cannot support cars above open water', () => {
  assert.equal(driveTerrainHeight(-2.4, 0), -0.12);
  assert.equal(driveTerrainHeight(10, null), 10);
  assert.equal(driveTerrainHeight(5, 0), 5, 'dry embankment stays solid');
});

function midHeight(plan: ReturnType<typeof planBridges>, id: number) {
  const deck = plan.get(id)?.decks[0];
  assert.ok(deck && deck.h.length > 0, `deck ${id}`);
  return deck!.h[Math.floor(deck!.h.length / 2)];
}

test('orthogonal same-layer bridges stack; higher id goes over', () => {
  const ways = new Map<number, Way>([
    [1, { lines: [[{ x: 0, y: 50 }, { x: 100, y: 50 }]], bridge: true, level: 1, foot: false }],
    [2, { lines: [[{ x: 50, y: 0 }, { x: 50, y: 100 }]], bridge: true, level: 1, foot: false }],
  ]);
  const plan = planBridges(ways, 100, 100, flat);
  const low = midHeight(plan, 1);
  const high = midHeight(plan, 2);
  assert.ok(high - low >= 5, `expected ≥5 m stack, got ${high - low} (low=${low} high=${high})`);
});

test('tangential near-merge of same-layer bridges stays coplanar', () => {
  const ways = new Map<number, Way>([
    [1, { lines: [[{ x: 0, y: 48 }, { x: 100, y: 50 }]], bridge: true, level: 1, foot: false }],
    [2, { lines: [[{ x: 0, y: 52 }, { x: 100, y: 50 }]], bridge: true, level: 1, foot: false }],
  ]);
  const plan = planBridges(ways, 100, 100, flat);
  const a = midHeight(plan, 1);
  const b = midHeight(plan, 2);
  assert.ok(Math.abs(a - b) < 1.5, `tangential pair should stay level, Δ=${Math.abs(a - b)}`);
});

test('nearby elevated footbridge tips snap to one height', () => {
  // Left span clears a road (stays high at the gap); right stub has no cross and
  // would sit lower — OSM often splits a пешеходный переход this way.
  const ways = new Map<number, Way>([
    [1, { lines: [[{ x: 0, y: 50 }, { x: 58, y: 50 }]], bridge: true, level: 1, foot: true }],
    [2, { lines: [[{ x: 60, y: 50 }, { x: 100, y: 50 }]], bridge: true, level: 1, foot: true }],
    [3, { lines: [[{ x: 30, y: 0 }, { x: 30, y: 100 }]], bridge: false, level: 0, foot: false }],
  ]);
  const plan = planBridges(ways, 100, 100, flat);
  const left = plan.get(1)?.decks[0];
  const right = plan.get(2)?.decks[0];
  assert.ok(left && right, 'both foot decks present');
  const a = left!.h[left!.h.length - 1];
  const b = right!.h[0];
  assert.ok(Math.abs(a - b) < 0.4, `footbridge tips should meet, Δ=${Math.abs(a - b)} (${a} vs ${b})`);
  assert.ok(a > 12, `joined tips should stay elevated, got ${a}`);
});

test('border tip extension does not yank glancing ramps onto the edge', () => {
  // A ramp tip ~12 m inside, aimed diagonally at the left edge — the old
  // extendNearBorderTips pulled it to (0, …) and left a diagonal ear.
  const ways = new Map<number, Way>([
    [1, { lines: [[{ x: 12, y: 40 }, { x: 80, y: 55 }]], bridge: true, level: 1, foot: false }],
    [2, { lines: [[{ x: 40, y: 0 }, { x: 40, y: 100 }]], bridge: false, level: 0, foot: false }],
  ]);
  const plan = planBridges(ways, 100, 100, flat);
  const deck = plan.get(1)?.decks[0];
  assert.ok(deck, 'deck present');
  const [x, z] = deck!.pts[0];
  assert.ok(x > 8, `tip should stay near OSM end, got x=${x}`);
  assert.ok(Math.abs(z - 40) < 2, `tip should not slide sideways, got z=${z}`);
});

const line = (points: [number, number][], options: Partial<RoadWay> = {}): RoadWay => ({ lines: [points.map(([x, y]) => ({ x, y }))], bridge: true, level: 1, foot: false, ...options });

test('a ramp layer ends at the shared vertex inside a through street', () => {
  const street = { bridge: false, level: 0 };
  const plan = planRoadNetwork(new Map([
    [1, line([[100, 100], [210, 100]])],
    [2, line([[108, 0], [108, 200]], street)],
    [3, line([[72, 100], [100, 100]], { bridge: false, level: 1 })],
    [4, line([[72, 40], [72, 100], [72, 160]], street)],
    [5, line([[85, 40], [85, 100], [85, 160]], street)],
  ]), 240, 240, { ...flat, groundAt: flat.driveAt });
  const ramp = plan.get(3)!.decks[0], road = plan.get(4)!.decks[0];
  assert.ok(ramp.h[0] > 11);
  const i = road.nodes!.indexOf(ramp.nodes![0]);
  assert.ok(i > 0 && i < road.pts.length - 1);
  assert.equal(road.h[i], ramp.h[0]);
  assert.equal(plan.get(5)!.decks.length, 0, 'an interior crossing on another level stays separate');
});

test('a simplified ramp endpoint snaps to the through street without shifting its axis', () => {
  const street = { bridge: false, level: 0 };
  const plan = planRoadNetwork(new Map([
    [1, line([[100, 0], [100, 200]], street)],
    [2, line([[100.7, 100], [130, 100]], street)],
    [3, line([[130, 100], [230, 100]])],
    [4, line([[140, 0], [140, 200]], street)],
  ]), 240, 240, { ...flat, groundAt: flat.driveAt });
  assert.deepEqual(plan.get(2)!.decks[0].pts[0], [100, 100]);
  assert.ok(plan.get(1)!.decks[0].pts.every(([x]) => x === 100));
});

test('a mapped slip road changes layer where it ends at a vertex of a through viaduct', () => {
  const ramp = { ramp: true, level: 2, oneway: true };
  const plan = planRoadNetwork(new Map([
    [1, line([[0, 100], [100, 100], [200, 100]], { level: 4, oneway: true })],
    [2, line([[0, 76], [100, 100]], ramp)],
    [3, line([[100, 0], [100, 200]], { bridge: false, level: 0 })],
    [4, line([[155, 0], [155, 100], [155, 200]], ramp)],
  ]), 200, 200, flat);
  const main = plan.get(1)!.decks[0], slip = plan.get(2)!.decks[0];
  const i = main.pts.findIndex(([x]) => x === 100);
  assert.ok(i > 0 && main.h[i] >= 10 + ROAD_CLEARANCE_MIN);
  assert.equal(main.nodes![i], slip.nodes!.at(-1));
  assert.equal(main.h[i], slip.h.at(-1));
  const crossing = plan.get(4)!.decks[0];
  assert.ok(!crossing.nodes!.some(id => main.nodes!.includes(id)), 'two interiors still cross separately');
});

test('a same-level ramp just past the through axis makes one join without a folded tip', () => {
  for (const reverse of [false, true]) {
    const tip: [number, number][] = [[67, 25], [93, 100.3]];
    const plan = planRoadNetwork(new Map([
      [1, line([[0, 100], [200, 100]])],
      [2, line(reverse ? tip.reverse() : tip)],
    ]), 200, 200, flat);
    const main = plan.get(1)!.decks[0], ramp = plan.get(2)!.decks[0];
    const common = main.nodes!.filter(n => ramp.nodes!.includes(n));
    assert.deepEqual(common, [ramp.nodes!.at(reverse ? 0 : -1)]);
    assert.ok(main.pts.every(([, z]) => z === 100));
    assert.ok(ramp.s.every((s, j) => !j || s - ramp.s[j - 1] > 1));
    assert.ok(main.s.every((s, j) => !j || s - main.s[j - 1] > 1));
  }
});

test('a shared abutment cannot be snapped sideways to a ramp passing under its span', () => {
  const street = { bridge: false, level: 0 };
  const plan = planRoadNetwork(new Map([
    [1, line([[20, 100], [120, 100]])],
    [2, line([[120, 100], [190, 110]], street)],
    [3, line([[120, 100], [175, 140]], street)],
    [4, line([[118.8, 10], [118.8, 190]], street)],
  ]), 200, 200, { ...flat, groundAt: flat.driveAt });
  const bridge = plan.get(1)!.decks[0];
  assert.deepEqual(bridge.pts.at(-1), [120, 100]);
  assert.ok(bridge.h.at(-1)! > 14);
  for (const id of [2, 3]) assert.equal(plan.get(id)!.decks[0].nodes![0], bridge.nodes!.at(-1));
  assert.equal(plan.get(4)!.decks.length, 0);
});

test('a street junction 60 cm from the axis of an overpass stays underneath it', () => {
  const street = { bridge: false, level: 0 };
  const plan = planRoadNetwork(new Map([
    [1, line([[100, 0], [100, 200]])],
    [2, line([[20, 100], [100.6, 100]], street)],
    [3, line([[100.6, 100], [180, 100]], street)],
    [4, line([[100.6, 100], [120, 160]], street)],
  ]), 200, 200, { ...flat, groundAt: flat.driveAt });
  const span = plan.get(1)!.decks[0];
  const crossing = span.pts.findIndex(([, z]) => Math.abs(z - 100) < 1e-6);
  assert.ok(crossing >= 0 && span.h[crossing] >= 10 + ROAD_CLEARANCE_MIN - 1e-6);
  for (const id of [2, 3, 4]) assert.equal(plan.get(id)!.decks.length, 0);
});

test('facing tips on different levels do not move to meet across a gap', () => {
  const plan = planRoadNetwork(new Map([
    [1, line([[0, 100], [98, 100]])],
    [2, line([[102, 100], [200, 100]], { level: 2 })],
  ]), 200, 200, flat);
  assert.deepEqual(plan.get(1)!.decks[0].pts.at(-1), [98, 100]);
  assert.deepEqual(plan.get(2)!.decks[0].pts[0], [102, 100]);
});

test('staggered abutments of parallel carriageways do not ask for a storey between them', () => {
  const deck = { half: 5.5, width: 8, oneway: true };
  const approach = { ...deck, bridge: false, level: 0 };
  const plan = planRoadNetwork(new Map([
    [1, line([[100, 100], [220, 100]], deck)],
    [2, line([[220, 107], [105, 107]], deck)],
    [3, line([[10, 100], [100, 100]], approach)],
    [4, line([[105, 107], [10, 107]], approach)],
  ]), 240, 240, { ...flat, groundAt: flat.driveAt });
  for (const id of [1, 2]) assert.ok(plan.get(id)!.decks[0].h.every(h => h === 10));
  for (const id of [3, 4]) assert.equal(plan.get(id)!.decks.length, 0);
});

test('both edges and the terrain crease meet the draped approach at the full carriageway width', () => {
  const road = { half: 5.5, width: 8, lift: 0.155 };
  const ground = (_x: number, z: number) => 10 + 0.12 * (z - 100) + 0.04 * Math.abs(z - 99);
  const plan = planRoadNetwork(new Map([
    [1, line([[100, 100], [210, 100]], road)],
    [2, line([[0, 100], [100, 100]], { ...road, bridge: false, level: 0 })],
    [3, line([[108, 0], [108, 200]], { bridge: false, level: 0 })],
  ]), 240, 240, { ...flat, cell: 11, groundAt: ground, driveAt: ground });
  const ramp = plan.get(2)!.decks[0];
  assert.equal(ramp.half![0], 4);
  assert.equal(ramp.half!.at(-1), plan.get(1)!.decks[0].half![0]);
  const vertices: number[] = [];
  for (const piece of roadPavement(ramp, 5.5)) for (const { corners } of piece) {
    for (const i of [0, 1, 2, 0, 2, 3]) {
      const [x, z, h, lift] = corners[i];
      vertices.push(x, h + lift, z);
    }
  }
  const mesh = buildRoadSurface(Float32Array.from(vertices));
  const x = ramp.pts[0][0];
  for (let z = 96; z <= 104; z += 0.25) {
    const height = surfaceHeight(mesh, x, z);
    assert.ok(height != null && Math.abs(height - ground(x, z) - road.lift) < 1e-4, 'at z=' + z);
  }
});

test('only the edge shared with a draped fork stays on the terrain as the other arm climbs', () => {
  const street = { bridge: false, level: 0, width: 8, half: 5.5 };
  const plan = planRoadNetwork(new Map([
    [1, line([[100, 100], [210, 100]], { width: 8, half: 5.5 })],
    [2, line([[0, 100], [100, 100]], street)],
    [3, line([[108, 0], [108, 200]], street)],
    [4, line([[25, 100], [45, 106], [80, 116]], street)],
  ]), 240, 240, { ...flat, groundAt: flat.driveAt });
  assert.equal(plan.get(4)!.decks.length, 0);
  const ramp = plan.get(2)!.decks[0];
  const sections = deckSections(ramp, 5.5, true);
  const i = sections.findIndex(s => s.x > 36 && s.x < 44);
  assert.ok(i >= 0);
  const { left, right, x, z } = sections[i];
  assert.ok(Math.abs(deckHeight(ramp, i, ...left) - 10) < 1e-6);
  assert.ok(deckHeight(ramp, i, ...right) > 10.5);
  assert.equal(deckHeight(ramp, i, x, z), ramp.h[i]);
});

test('an edge lying on a street lets go gradually as its own road climbs', () => {
  const street = { bridge: false, level: 0, width: 8, half: 5.5 };
  const plan = planRoadNetwork(new Map([
    [1, line([[100, 100], [210, 100]], { width: 8, half: 5.5 })],
    [2, line([[0, 100], [100, 100]], street)],
    [3, line([[108, 0], [108, 200]], street)],
    [4, line([[0, 108], [100, 108]], street)],
  ]), 240, 240, { ...flat, groundAt: flat.driveAt });
  const ramp = plan.get(2)!.decks[0], sections = deckSections(ramp, 5.5, true);
  let before: number | undefined, high = 0;
  for (const [i, { left, right, x, z }] of sections.entries()) for (const edge of [right, left]) {
    const h = deckHeight(ramp, i, ...edge), axis = deckHeight(ramp, i, x, z), across = Math.hypot(edge[0] - x, edge[1] - z);
    assert.ok(axis - h <= 0.21 * across, `a slope of ${(axis - h) / across} across at ${x}`);
    if (edge === right) continue;
    if (before != null && i) assert.ok(Math.abs(h - before) < 0.3 * (ramp.s[i] - ramp.s[i - 1]) + 0.05, `the edge jumps from ${before} to ${h} at ${x}`);
    before = h; high = Math.max(high, axis);
  }
  assert.ok(high > 12, 'the road does climb');
});

test('a tram along the edge of a street bridge keeps to its deck', () => {
  const plan = planBridges(new Map([
    [1, line([[50, 100], [250, 100]], { width: 8, half: 5.5 })],
    [2, line([[50, 105.5], [250, 105.5]], { rail: true, tram: true, half: 2.1 })],
    [3, line([[150, 0], [150, 200]], { bridge: false, level: 0, width: 8, half: 5.5 })],
  ]), 300, 300, flat);
  const [road, tram] = [1, 2].map(id => plan.get(id)!.decks[0]);
  tram.pts.forEach(([x], i) => {
    const n = road.pts.findIndex(p => p[0] >= x - 1e-6);
    assert.ok(Math.abs(tram.h[i] - road.h[n]) < 0.35, `${tram.h[i]} on ${road.h[n]} at ${x}`);
  });
});

test('a lift in a narrow median shares the same footprint for glass and collisions', () => {
  const bridgeSolids: number[] = [], points: number[][] = [];
  stairTower({ bridgeSolids, quad: corners => { points.push(...corners); } },
    [0, 0], [1, 0], 1, 8, 13.5, (x, z) => Math.abs(z) > 0.57 || x > 3);
  assert.equal(bridgeSolids.length, 13);
  assert.ok(points.length > 0);
  const half = Math.max(...points.map(p => Math.abs(p[1])));
  assert.ok(half >= 0.5 && half <= 0.57);
  assert.equal(bridgeSolids[1], -half);
  assert.equal(bridgeSolids[5], half);
});

test('a rotated stair tower blocks exactly the built shaft, including its compact variant', () => {
  const build = (blocked: (x: number, z: number) => boolean) => {
    const points: number[][] = [];
    const bridgeSolids: number[] = [];
    stairTower({ bridgeSolids, quad: corners => { points.push(...corners); } }, [10, 20], [0, -1], 2, 8, 13.5, blocked);
    assert.ok(points.flat().every(Number.isFinite));
    if (!points.length) {
      assert.deepEqual(bridgeSolids, []);
      return null;
    }
    const end = Math.min(...points.map(p => p[1]));
    assert.deepEqual(bridgeSolids.slice(0, 8), [7, 20, 7, end, 13, end, 13, 20]);
    assert.equal(bridgeSolids.length, 13);
    assert.equal(bridgeSolids[8], 7);
    assert.ok(bridgeSolids[9] > 13.5);
    assert.equal(bridgeSolids[12], 0);
    return end;
  };
  assert.ok(build(() => false)! < 10);
  assert.ok(build((_, z) => z < 12)! >= 12);
  assert.equal(build(() => true), null);
});

test('a split dogleg overpass stays level through turns without lifting either sidewalk', () => {
  const foot = { foot: true, bridge: false, level: 0 };
  const ways = new Map([
    [1, line([[10, 30], [40, 30]], foot)],
    [2, line([[40, 30], [40, 50], [60, 50]], { foot: true })],
    [3, line([[60, 50], [100, 50]], { foot: true })],
    [4, line([[100, 50], [100, 30]], { foot: true })],
    [5, line([[100, 30], [130, 30]], foot)],
    [6, line([[80, 10], [80, 100]], { bridge: false, level: 0 })],
  ]);
  const plan = planRoadNetwork(ways, 150, 150, { ...flat, groundAt: flat.driveAt });
  for (const id of [1, 5, 6]) assert.equal(plan.get(id)!.decks.length, 0);
  const decks = [2, 3, 4].map(id => plan.get(id)!.decks[0]);
  for (const deck of decks) {
    assert.ok(deck.gallery);
    for (const h of deck.h) assert.ok(Math.abs(h - 10 - ROAD_CLEARANCE) < 1e-6);
  }
  assert.deepEqual(decks[1].frame!.at(-1), decks[2].frame![0]);
});

test('a clearance propagates through a long chain of split ways, independent of input order', () => {
  const entries: [number, RoadWay][] = [];
  for (let i = 0; i < 9; i++) entries.push([i, line([[20 + i * 10, 100], [30 + i * 10, 100]])]);
  entries.push([100, line([[25, 20], [25, 180]], { bridge: false, level: 0 })]);
  const a = planBridges(new Map(entries), 200, 200, flat);
  const b = planBridges(new Map([...entries].reverse()), 200, 200, flat);
  for (let i = 0; i < 9; i++) {
    const deck = a.get(i)!.decks[0];
    assert.deepEqual(deck.h, b.get(i)!.decks[0].h);
    for (let n = 1; n < deck.h.length; n++) assert.ok(Math.abs(deck.h[n] - deck.h[n - 1]) <= ROAD_GRADE * (deck.s[n] - deck.s[n - 1]) + 1e-6);
    if (i < 8) assert.equal(deck.h.at(-1), a.get(i + 1)!.decks[0].h[0], `join ${i}`);
  }
});

test('approach lift crosses several ground features and reaches the ground without a step', () => {
  const ways = new Map<number, RoadWay>([
    [1, line([[100, 100], [180, 100]])],
    [2, line([[40, 100], [100, 100]], { bridge: false, level: 0 })],
    [3, line([[0, 100], [40, 100]], { bridge: false, level: 0 })],
    [4, line([[105, 0], [105, 200]], { bridge: false, level: 0 })],
  ]);
  const plan = planBridges(ways, 200, 200, flat);
  const a = plan.get(1)!.decks[0], b = plan.get(2)!.decks.at(-1)!, c = plan.get(3)!.decks.at(-1)!;
  assert.equal(a.h[0], b.h.at(-1));
  assert.equal(b.h[0], c.h.at(-1));
  const first = plan.get(3)!.decks[0];
  assert.equal(first.h[0], 10, 'touchdown meets the ground');
  for (const p of plan.values()) for (const d of p.decks) for (let i = 1; i < d.h.length; i++) assert.ok(Math.abs(d.h[i] - d.h[i - 1]) <= ROAD_GRADE * (d.s[i] - d.s[i - 1]) + 1e-6);
});

test('packing a buffered driveway with a bridge approach leaves both ribbons unchanged', () => {
  const ground = { bridge:false,level:0 };
  const driveway = line([[28,-25],[34,-5],[53,1]],ground);
  const ramp = line([[40,100],[100,100]],ground);
  function solve(packed:boolean) {
    const ways = new Map<number,RoadWay>([
      [1,line([[100,100],[180,100]])],
      [2,packed ? {...ramp,lines:[...ramp.lines,...driveway.lines]} : ramp],
      [3,line([[0,100],[40,100]],ground)],
      [4,line([[105,0],[105,200]],ground)],
    ]);
    if (!packed) ways.set(5,driveway);
    const plan = planBridges(ways,200,200,flat);
    const runs = groundRoadLines(ways,new Map(),plan,200,2);
    assert.ok(plan.get(2)!.decks.length);
    return {h:plan.get(2)!.decks.map(d=>d.h), pavement:[...runs.get(2)!,...(runs.get(5) ?? [])]};
  }
  const separate = solve(false);
  assert.deepEqual(separate.pavement.at(-1),driveway.lines[0]);
  assert.deepEqual(solve(true),separate);
});

test('an endpoint merging into a segment shares an inserted station and its height', () => {
  const plan = planBridges(new Map([
    [1, line([[0, 100], [200, 100]])],
    [2, line([[130, 60], [87, 100]])],
    [3, line([[50, 0], [50, 200]], { bridge: false, level: 0 })],
  ]), 200, 200, flat);
  const main = plan.get(1)!.decks[0], ramp = plan.get(2)!.decks[0];
  const n = main.pts.findIndex(([x, z]) => x === 87 && z === 100);
  assert.ok(n > 0, 'merge split is in the main road');
  assert.equal(main.h[n], ramp.h.at(-1));
});

test('a clearance sample just before a bend cannot fold the inside edge back on itself', () => {
  for (const reverse of [false, true]) {
    const points: [number, number][] = [[0, 100], [100, 100], [180, 140]];
    const plan = planRoadNetwork(new Map([
      [1, line(reverse ? points.reverse() : points, { half: 5.5, width: 8 })],
      [2, line([[99.9, 0], [99.9, 200]], { bridge: false, level: 0 })],
    ]), 200, 200, { ...flat, groundAt: flat.driveAt });
    const deck = plan.get(1)!.decks[0];
    const crossing = deck.pts.findIndex(([x]) => Math.abs(x - 99.9) < 1e-6);
    assert.ok(crossing > 0 && deck.h[crossing] >= 10 + ROAD_CLEARANCE_MIN);
    assert.ok(deck.pts.some(([x, z]) => x === 100 && z === 100));
    for (const piece of roadPavement(deck, 5.5)) for (const { corners } of piece) {
      const [a, b, c, d] = corners;
      const area = (p: number[], q: number[]) => (p[0] - a[0]) * (q[1] - a[1]) - (p[1] - a[1]) * (q[0] - a[0]);
      assert.ok(area(b, c) < 0 && area(c, d) < 0, 'both pavement triangles face up');
    }
  }
});

test('two near-parallel ramps ending together share a transverse section, even with no visible continuation', () => {
  for (const reverse of [false, true]) {
    const side: [number, number][] = [[50, 93], [100, 100]];
    const plan = planRoadNetwork(new Map([
      [1, line([[0, 100], [100, 100]])],
      [2, line(reverse ? side.reverse() : side)],
    ]), 200, 200, flat);
    const main = deckSections(plan.get(1)!.decks[0], 4.2, true).at(-1)!;
    const other = deckSections(plan.get(2)!.decks[0], 4.2, true).at(reverse ? 0 : -1)!;
    assert.ok(main.left[1] > 104 && main.right[1] < 96);
    assert.deepEqual(main.left, reverse ? other.right : other.left);
    assert.deepEqual(main.right, reverse ? other.left : other.right);
  }
});

test('slightly different clips of the same span make one seam, without moving the source lines', () => {
  for (const vertical of [true, false]) {
    const at = (x: number, y: number): [number, number] => vertical ? [x, y] : [y, x];
    const left = line([at(900, 550), at(1000, 500)], { source: 'motorway:99' });
    const right = line([at(1000, 500.5), at(1100, 450)], { source: 'motorway:99' });
    const plan = planBridges(new Map([[1, left]]), 1000, 1000, flat, new Map([[2, right]]));
    const a = plan.get(1)!.decks[0], b = plan.get(2)!.decks[0];
    // The reassembled route is oriented west to east on both tiles.
    const i = vertical ? -1 : 0, j = vertical ? 0 : -1;
    assert.deepEqual(a.pts.at(i), at(1000, 500.25));
    assert.deepEqual(a.pts.at(i), b.pts.at(j));
    assert.deepEqual(a.frame!.at(i), b.frame!.at(j));
    assert.equal(a.h.at(i), b.h.at(j));
    for (const deck of [a, b]) assert.ok(deck.s.every((s, j) => !j || s - deck.s[j-1] > 1));
    const [x, y] = at(1000, 500.5);
    assert.deepEqual(right.lines[0][0], { x, y });
  }
});

test('a span returning to the same tile shares the rounded seam without losing either line', () => {
  const span = line([[900, 500], [1000, 500]], { source: 'bridge:42' });
  span.lines.push([{ x: 900, y: 1000 }, { x: 900, y: 680 }]);
  const neighbour = line([[1000, 500.5], [1100, 500]], { source: span.source });
  for (const [a, b] of [[1, 2], [2, 1]]) {
    const plan = planBridges(new Map([[a, span]]), 1000, 1000, flat, new Map([[b, neighbour]]));
    const decks = plan.get(a)!.decks;
    assert.equal(decks.length, 2);
    const seam = [1000, 500.25];
    assert.ok(decks.some(d => d.pts.some(([x, z]) => x === seam[0] && z === seam[1])));
    assert.ok(decks.some(d => d.pts.some(([x, z]) => x === 900 && z === 680)));
    assert.deepEqual(plan.get(b)!.decks[0].pts[0], seam);
    assert.equal(span.lines[0][1].y, 500);
    assert.equal(neighbour.lines[0][0].y, 500.5);
  }
});

test('a slip road meets both edges of a sloping through deck in either direction', () => {
  const at = { ...flat, driveAt: (x: number) => 10 + 0.05 * x };
  for (const reverse of [false, true]) {
    const plan = planRoadNetwork(new Map([
      [1, line([[0, 100], [100, 100], [180, 110]], { half: 5.5, width: 8 })],
      [2, line(reverse ? [[100, 100], [40, 76]] : [[40, 76], [100, 100]], { half: 5.5, width: 8 })],
    ]), 200, 200, at);
    const road = plan.get(1)!.decks[0], ramp = plan.get(2)!.decks[0];
    const station = road.pts.findIndex(([x, z]) => x === 100 && z === 100);
    const a = deckSections(road, 5.5, true)[station];
    const b = deckSections(ramp, 5.5, true).at(reverse ? 0 : -1)!;
    assert.deepEqual(a.left, reverse ? b.right : b.left);
    assert.deepEqual(a.right, reverse ? b.left : b.right);
  }
});

test('a narrow link tapers into the wide deck and shares its cross section', () => {
  const plan = planBridges(new Map([
    [1, line([[0, 100], [100, 100]], { half: 4.6 })],
    [2, line([[100, 100], [180, 140]], { half: 3.2 })],
  ]), 200, 200, flat);
  const a = plan.get(1)!.decks[0], b = plan.get(2)!.decks[0];
  const sa = deckSections(a, 4.6, true).at(-1)!, sb = deckSections(b, 3.2, true)[0];
  assert.deepEqual(sa.left, sb.left); assert.deepEqual(sa.right, sb.right);
  assert.equal(b.half![0], 4.6); assert.ok(b.half![1] < 4.6 && b.half![1] > 3.2);
});

test('unrelated bridges on the same tile edge retain their own elevations', () => {
  const plan = planBridges(new Map([
    [1, line([[0, 40], [150, 40]])],
    [2, line([[0, 140], [150, 140]])],
    [3, line([[20, 0], [20, 80]], { bridge: false, level: 0 })],
  ]), 200, 200, flat);
  assert.ok(plan.get(1)!.decks[0].h[0] > plan.get(2)!.decks[0].h[0] + 2);
});

test('OSM layer wins over a feature index when bridges cross', () => {
  const plan = planBridges(new Map([
    [99, line([[0, 100], [200, 100]], { level: 1 })],
    [1, line([[100, 0], [100, 200]], { level: 3 })],
  ]), 200, 200, flat);
  // the crest over the crossing is rounded, and gives a little of the clearance to that
  assert.ok(midHeight(plan, 1) - midHeight(plan, 99) >= ROAD_CLEARANCE - ROAD_CREST_GIVE - 1e-6);
});

test('a layer tag change along a continuous viaduct does not create a step', () => {
  const plan = planBridges(new Map([
    [1, line([[0, 100], [100, 100]], { level: 1 })],
    [2, line([[100, 100], [200, 100]], { level: 2 })],
    [3, line([[40, 0], [40, 200]], { bridge: false, level: 0 })],
  ]), 200, 200, flat);
  assert.equal(plan.get(1)!.decks[0].h.at(-1), plan.get(2)!.decks[0].h[0]);
});

test('surface queries interpolate the rendered triangles and select each storey', () => {
  const surface = buildRoadSurface(Float32Array.from([
    0, 10, 0, 20, 12, 0, 0, 10, 10,
    20, 12, 0, 20, 12, 10, 0, 10, 10,
    0, 20, 0, 20, 22, 0, 0, 20, 10,
    20, 22, 0, 20, 22, 10, 0, 20, 10,
  ]));
  assert.equal(surfaceHeight(surface, 10, 5, 11), 11);
  assert.equal(surfaceHeight(surface, 10, 5, 21), 21);
  assert.equal(surfaceHeight(surface, 10, 5), 21);
  assert.equal(surfaceHeight(surface, 10, 10.2), null, 'no imaginary widened pavement');
});

test('a crossing too close to a shared junction is built level, with a driveable approach', () => {
  const plan = planRoadNetwork(new Map([
    [1, line([[0, 50], [100, 50]])],
    [2, line([[100, 50], [98.4, 49.8], [98.4, 62]], { bridge: false, level: 0 })],
  ]), 200, 200, { ...flat, groundAt: flat.driveAt });
  const upper = plan.get(1)!.decks[0];
  const groundRoad = plan.get(2)!;
  for (const deck of [upper, ...groundRoad.decks]) {
    for (let i = 1; i < deck.h.length; i++) {
      const grade = Math.abs(deck.h[i] - deck.h[i - 1]) / (deck.s[i] - deck.s[i - 1]);
      assert.ok(grade <= ROAD_GRADE_MAX + 1e-6, `approach grade rose to ${grade}`);
    }
  }
  assert.equal(groundRoad.decks.length, 0, 'the lower road stays on the ground');
  assert.ok(Math.abs(upper.h.at(-1)! - 10) < 0.15, 'the deck returns to ground level at the junction');
  const crossing = upper.pts.findIndex(([x, z]) => Math.abs(x - 98.4) < 1e-6 && Math.abs(z - 50) < 1e-6);
  const clearance = upper.h[crossing] - 10;
  // 1.6 m from the junction no storey fits: one plane, not a slab a hand above the road under it
  assert.ok(Math.abs(clearance) < 0.05, `a crossing that cannot be cleared is level, got ${clearance} m`);
});

test('relaxing several clearance cycles preserves the independent solution of every approach', () => {
  const at = { ...flat, groundAt: flat.driveAt };
  const groups = [50,150,250].map((z,i) => new Map([
    [2*i, line([[0,z],[100,z]])],
    [2*i+1, line(i===1
      ? [[100,z],[100,z+12],[75,z+12],[75,z-10]]
      : [[100,z],[98.4,z-0.2],[98.4,z+12]], {bridge:false,level:0})],
  ]));
  const all = groups.flatMap(group => [...group]);
  const profiles = (ways: Map<number,RoadWay>) => {
    const plan = planRoadNetwork(ways,300,300,at);
    return (id:number) => plan.get(id)!.decks.map(deck => deck.h);
  };
  const together = profiles(new Map(all)), backwards = profiles(new Map(all.reverse()));
  for (const group of groups) {
    const alone = profiles(group);
    for (const id of group.keys()) {
      assert.deepEqual(together(id),alone(id));
      assert.deepEqual(backwards(id),alone(id));
    }
  }
});

test('a crossing a short way from a junction gets a steeper approach before its clearance is cut', () => {
  // the ground road leaves the bridge's end and comes back under it 25 m on: a 50 m loop
  const plan = planRoadNetwork(new Map([
    [1, line([[0, 50], [100, 50]])],
    [2, line([[100, 50], [100, 62], [75, 62], [75, 40]], { bridge: false, level: 0 })],
  ]), 200, 200, { ...flat, groundAt: flat.driveAt });
  const upper = plan.get(1)!.decks[0];
  const crossing = upper.pts.findIndex(([x, z]) => Math.abs(x - 75) < 1e-6 && Math.abs(z - 50) < 1e-6);
  assert.ok(crossing > 0, 'the crossing is a station of the bridge');
  const clearance = upper.h[crossing] - 10;
  assert.ok(clearance >= ROAD_CLEARANCE_MIN - 1e-6 || Math.abs(clearance) < 0.05, `a clear storey or one plane, never between: ${clearance} m`);
  for (const p of plan.values()) for (const d of p.decks) for (let i = 1; i < d.h.length; i++) {
    assert.ok(Math.abs(d.h[i] - d.h[i - 1]) <= ROAD_GRADE_MAX * (d.s[i] - d.s[i - 1]) + 1e-6, 'no road steeper than the limit');
  }
});

test('roads on the ground that cross without a shared vertex are one junction, at one height', () => {
  // the side street's line crosses the approach where the approach has no vertex
  const plan = planRoadNetwork(new Map([
    [1, line([[100, 100], [200, 100]])],
    [2, line([[0, 100], [100, 100]], { bridge: false, level: 0 })],
    [3, line([[70, 60], [70, 140]], { bridge: false, level: 0 })],
    [4, line([[150, 0], [150, 200]], { bridge: false, level: 0 })],
  ]), 200, 200, { ...flat, groundAt: flat.driveAt });
  const at = (id: number) => { for (const d of plan.get(id)!.decks) { const i = d.pts.findIndex(([x, z]) => Math.abs(x - 70) < 1e-6 && Math.abs(z - 100) < 1e-6); if (i >= 0) return d.h[i]; } return null; };
  assert.ok(at(2)! > 10.5, 'the approach is off the ground where the street meets it');
  assert.equal(at(3), at(2), 'the street meets it at its height');
});

test('the arms of a fork stay on one surface until their carriageways have parted', () => {
  // the branch has to be a storey up 80 m after the fork, over a street that ends short of the main road
  const plan = planRoadNetwork(new Map([
    [1, line([[0, 100], [100, 100]])],
    [2, line([[100, 100], [300, 100]])],
    [3, line([[100, 100], [300, 130]])],
    [4, line([[180, 200], [180, 108]], { bridge: false, level: 0 })],
  ]), 300, 300, { ...flat, groundAt: flat.driveAt });
  const main = plan.get(2)!.decks[0], branch = plan.get(3)!.decks[0];
  const heightAt = (deck: typeof main, x: number) => {
    const i = Math.max(1, deck.pts.findIndex(p => p[0] >= x));
    const t = (x - deck.pts[i - 1][0]) / (deck.pts[i][0] - deck.pts[i - 1][0]);
    return deck.h[i - 1] + (deck.h[i] - deck.h[i - 1]) * t;
  };
  assert.ok(heightAt(branch, 180) - 10 >= ROAD_CLEARANCE - ROAD_CREST_GIVE - 1e-6, 'the branch clears the street');
  assert.ok(heightAt(branch, 132) - 10 > 1, 'and is already climbing inside the gore');
  // 0.15 across per metre along: the two 4.2 m decks overlap for 56 m, by more than shoulders for 40
  for (let x = 104; x <= 136; x += 4) {
    const step = Math.abs(heightAt(main, x) - heightAt(branch, x));
    assert.ok(step < 0.45, `${step.toFixed(2)} m between the arms ${x - 100} m after the fork`);
  }
  assert.ok(Math.abs(heightAt(main, 290) - 10) < 0.05, 'the main road is back on its own level further on');
});

test('an overpass rises and falls on vertical curves, not on grades that break', () => {
  // over one street, and over two with a dip between them
  for (const streets of [[200], [150, 250]]) {
    const plan = planRoadNetwork(new Map<number, RoadWay>([
      [1, line([[0, 100], [400, 100]])],
      ...streets.map((x, n): [number, RoadWay] => [2 + n, line([[x, 0], [x, 200]], { bridge: false, level: 0 })]),
    ]), 400, 400, { ...flat, groundAt: flat.driveAt });
    const deck = plan.get(1)!.decks[0];
    const grade = (i: number) => (deck.h[i] - deck.h[i - 1]) / (deck.s[i] - deck.s[i - 1]);
    let sharpest = 0;
    for (let i = 1; i < deck.h.length; i++) {
      assert.ok(Math.abs(grade(i)) <= ROAD_GRADE_MAX + 1e-6, `grade ${grade(i)}`);
      if (i > 1) sharpest = Math.max(sharpest, Math.abs(grade(i) - grade(i - 1)));
    }
    // solved, the grade turns by 16% at once over a street and at the bottom of a dip
    assert.ok(sharpest <= 0.05, `the grade turns by ${(sharpest * 100).toFixed(1)}% at one station`);
    for (const x of streets) {
      const over = deck.h[deck.pts.findIndex(p => Math.abs(p[0] - x) < 1e-6)] - 10;
      assert.ok(over >= ROAD_CLEARANCE - ROAD_CREST_GIVE - 1e-6 && over <= ROAD_CLEARANCE + 1e-6, `${over} m over the street at ${x}`);
    }
    assert.ok(Math.min(...deck.h) >= 10 - 1e-9, 'never under the ground');
  }
});

test('a bridge running along over a lower road clears it all the way, not only at crossings', () => {
  const plan = planRoadNetwork(new Map([
    [1, line([[0, 100], [400, 100]], { level: 2 })],
    [2, line([[0, 102], [400, 102]], { bridge: false, level: 0 })],
  ]), 400, 400, { ...flat, groundAt: flat.driveAt });
  const deck = plan.get(1)!.decks[0];
  assert.ok(deck.h.every(h => h - 10 >= ROAD_CLEARANCE - 1e-6), `lowest ${Math.min(...deck.h) - 10} m over the road under it`);
});

test('a slip road keeps its headroom under a motorway beside the ramp it will join', () => {
  // The Edobashi junction in Tokyo: a ramp leaves the upper motorway and comes down to a slip
  // road that has just passed under that motorway. Until they join, only the shoulders touch.
  const road = (level: number, ramp: boolean, ...points: [number, number][]) => ({
    lines: [points.map(([x, y]) => ({ x: x + 400, y: y + 200 }))], bridge: true, foot: false,
    level, ramp, oneway: true, width: 8.1, half: 5.55,
  });
  const plan = planRoadNetwork(new Map<number, RoadWay>([
    [1, road(4, false, [-400, 0], [-90, 0], [400, 0])],
    [2, road(4, true, [-90, 0], [-40, -5.5], [0, -10])],
    [3, road(2, true, [0, -10], [120, -24])],
    [4, road(2, true, [-400, 150], [-60, 6], [0, 0], [60, -8], [120, -24])],
    [5, road(2, true, [120, -24], [400, -60])],
  ]), 800, 800, flat);
  const height = (id: number, x: number) => {
    const deck = plan.get(id)!.decks[0], i = deck.pts.findIndex(p => p[0] > x + 400);
    const [a, b] = [deck.pts[i - 1], deck.pts[i]];
    return deck.h[i - 1] + (deck.h[i] - deck.h[i - 1]) * (x + 400 - a[0]) / (b[0] - a[0]);
  };
  for (let x = -40; x <= 25; x += 5) {
    const room = height(1, x) - height(4, x);
    assert.ok(room > ROAD_CLEARANCE_MIN - ROAD_CREST_GIVE, `${room.toFixed(2)} m at ${x}`);
  }
  assert.ok(Math.abs(height(3, 100) - height(4, 100)) < ONE_SURFACE, 'level where their lanes meet');
});

test('a motorway crosses a farm track on a low, gentle bank and a street on a full storey', () => {
  const ground = { bridge: false, foot: false, level: 0, width: 8, half: 5.5 };
  const plan = (over: string, under: string) => planRoadNetwork(new Map<number, RoadWay>([
    [1, { ...ground, cls: over, lines: [[{ x: 0, y: 400 }, { x: 800, y: 400 }]] }],
    [2, { ...ground, cls: under, level: -1, underpass: true, lines: [[{ x: 400, y: 380 }, { x: 400, y: 420 }]] }],
    [3, { ...ground, cls: under, lines: [[{ x: 400, y: 0 }, { x: 400, y: 380 }], [{ x: 400, y: 420 }, { x: 400, y: 800 }]] }],
  ]), 800, 800, { ...flat, groundAt: flat.driveAt }).get(1)!.decks[0];
  const top = (deck: RoadDeck) => Math.max(...deck.h.map((h, i) => h - deck.bed[i]));
  const steepest = (deck: RoadDeck) => Math.max(...deck.h.slice(1).map((h, i) => Math.abs(h - deck.h[i]) / (deck.s[i + 1] - deck.s[i])));
  const bank = plan('motorway', 'track'), street = plan('secondary', 'minor');
  assert.ok(Math.abs(top(bank) - ROAD_CLEARANCE_MIN) < 0.1, `${top(bank)} m over the track`);
  assert.ok(steepest(bank) < HIGHWAY_GRADE + 1e-6, `${steepest(bank)} on the bank`);
  assert.ok(top(street) > ROAD_CLEARANCE - ROAD_CREST_GIVE - 1e-6, `${top(street)} m over the street`);
});

test('a flyover above a roof does not conceal a lower deck inside the building', () => {
  const surface = buildRoadSurface(Float32Array.from([4, 12, 21].flatMap(h => [0,h,0, 10,h,0, 0,h,10])), 0);
  assert.equal(surfaceHeight(surface, 2, 2, undefined, 'deck'), 21);
  assert.equal(surfaceHeight(surface, 2, 2, undefined, 'deck', 14), 12);
  assert.equal(surfaceHeight(surface, 2, 2, undefined, 'deck', 12), 4);
  assert.equal(surfaceHeight(surface, 2, 2, undefined, 'deck', 4), null);
});

test('a narrow parallel bridge leaves a car and a guard clear on both axes', () => {
  const plan = planRoadNetwork(new Map([
    [1, line([[0, 100], [200, 100]], { half: 4.2 })],
    [2, line([[0, 103.5], [200, 103.5]], { half: 4.2 })],
    [3, line([[100, 102], [100, 200]], { bridge: false, level: 0 })],
  ]), 200, 200, { ...flat, groundAt: flat.driveAt });
  const upper = plan.get(2)!.decks[0];
  const i = upper.pts.findIndex(([x]) => x === 40);
  assert.ok(upper.h[i] > 11 && upper.h[i] < 14);
  assert.ok(upper.half![i] >= 1.2 + .3);
  assert.ok(3.5 - upper.half![i] > 1.2);
});

test('a street keeps its whole carriageway beside a lip a wheel takes in its stride', () => {
  const street = { bridge: false, level: 0, half: 5.5 };
  for (const spacing of [4.6, 5.2, 5.8]) {
    const plan = planRoadNetwork(new Map([
      [1, line([[0, 100], [200, 100]], street)], [2, line([[200, 100], [300, 100]], { half: 5.5 })],
      [3, line([[250, 0], [250, 200]], street)],
      [4, line([[0, 100 + spacing], [200, 100 + spacing]], street)],
    ]), 300, 300, { ...flat, groundAt: flat.driveAt });
    const ramp = plan.get(1)!.decks[0];
    let low = 0;
    ramp.h.forEach((h, i) => {
      if (h - 10 <= 0.05 || h - 10 > 0.18) return;
      low++;
      assert.ok(ramp.half![i] >= 4 - 1e-6, `${ramp.half![i]} m at a lip of ${h - 10} m, ${spacing} m apart`);
    });
    assert.ok(low, 'the ramp starts with a low lip');
  }
});

test('decks side by side at different heights give up shoulder instead of running into each other', () => {
  // two bridges 6 m apart; the second is held a few metres up by a road it crosses
  const plan = planRoadNetwork(new Map([
    [1, line([[0, 100], [200, 100]], { half: 4.2 })],
    [2, line([[0, 106], [200, 106]], { half: 4.2 })],
    [3, line([[100, 103], [100, 200]], { bridge: false, level: 0 })],
  ]), 200, 200, { ...flat, groundAt: flat.driveAt });
  const a = plan.get(1)!.decks[0], b = plan.get(2)!.decks[0];
  // 60 m before the crossing the second bridge is part of the way up to it
  const i = a.pts.findIndex(([x]) => x === 40), j = b.pts.findIndex(([x]) => x === 40);
  assert.ok(b.h[j] - a.h[i] > 1 && b.h[j] - a.h[i] < 4, 'the second bridge stands part of a storey over the first here');
  assert.ok(a.half![i] + b.half![j] <= 6 + 1e-6, `the two decks overlap: ${a.half![i]} + ${b.half![j]} m in 6 m`);
  assert.equal(a.half![0], 4.2, 'full width where both lie at one height');
});

test('a short bridge with nothing under it lies on the sloping street, not as a slab over it', () => {
  // a 12 % street with a cross fall, an 8 m "bridge" (a culvert) in the middle of it
  const slope = { driveAt: (x: number, z: number) => 10 + 0.12 * x + 0.1 * z, groundAt: (x: number, z: number) => 10 + 0.12 * x + 0.1 * z, waterAt: () => null as number | null, toMerc: 1 };
  const ways = (crossing: boolean) => new Map<number, RoadWay>([
    [1, line([[0, 100], [96, 100]], { bridge: false, level: 0 })],
    [2, line([[96, 100], [104, 100]])],
    [3, line([[104, 100], [200, 100]], { bridge: false, level: 0 })],
    ...(crossing ? [[4, line([[100, 60], [100, 140]], { bridge: false, level: 0 })] as [number, RoadWay]] : []),
  ]);
  const plan = planRoadNetwork(ways(false), 200, 200, slope);
  for (const id of [1, 2, 3]) {
    assert.equal(plan.get(id)!.decks.length, 0, `way ${id} is no deck`);
    assert.ok(plan.get(id)!.rest.length > 0, `way ${id} is drawn on the ground`);
  }
  // with a road to clear it is a bridge as before
  assert.ok(planRoadNetwork(ways(true), 200, 200, slope).get(2)!.decks.length > 0, 'a bridge over a road keeps its deck');
});

test('a hillside bridge tag alone does not raise a kilometre of road, but a valley still needs a span', () => {
  const ground = { bridge: false, level: 0 };
  const ways = new Map([
    [1, line([[0, 100], [1000, 100]], ground)],
    [2, line([[1000, 100], [1080, 100]])],
    [3, line([[1080, 100], [1200, 100]], ground)],
  ]);
  const build = (height: (x: number) => number) => planRoadNetwork(ways, 1200, 1200, {
    ...flat, driveAt: height, groundAt: height,
  });
  const slope = (x: number) => 0.12 * x;
  for (const way of build(slope).values()) assert.equal(way.decks.length, 0);
  const valley = build(x => slope(x) - Math.max(0, 4 - Math.abs(x - 1040) / 10));
  assert.ok(valley.get(2)!.decks.length);
});

test('a short span clears the railway without carrying its high bank down the hill', () => {
  const ground = { bridge: false, level: 0 };
  for (const grade of [0.05, 0.08]) for (const reverse of [false, true]) {
    const height = (x: number) => 100 - grade * (x - 200);
    const along = (a: number, b: number, bridge = false) => line(
      reverse ? [[b, 100], [a, 100]] : [[a, 100], [b, 100]], { half: 4.6, bridge, level: +bridge });
    const plan = planRoadNetwork(new Map([
      [1, along(0, 200)], [2, along(200, 226, true)], [3, along(226, 440)],
      [4, line([[204, 0], [204, 200]], { ...ground, rail: true, half: 1.7 })],
    ]), 440, 440, { ...flat, driveAt: height, groundAt: height });
    const span = plan.get(2)!.decks[0], ramp = plan.get(3)!.decks[0];
    const crossing = span.pts.findIndex(([x]) => x === 204);
    assert.ok(span.h[crossing] - height(204) >= ROAD_CLEARANCE - ROAD_CREST_GIVE);
    const joint = span.h[reverse ? 0 : span.h.length - 1];
    assert.equal(joint, ramp.h[reverse ? ramp.h.length - 1 : 0]);
    assert.ok(joint - height(226) <= ROAD_CLEARANCE + ROAD_CREST_GIVE);
    // At 5% the full normal grade is available for returning to ground.
    // At 8% only 5 percentage points remain before reaching the grade limit.
    const returnGrade = Math.min(ROAD_GRADE, ROAD_GRADE_MAX - grade);
    const last = reverse ? 0 : ramp.h.length - 1;
    assert.ok(ramp.length < (joint - height(226)) / returnGrade + 32);
    assert.equal(ramp.h[last], ramp.bed[last]);
    for (let i = 1; i < ramp.h.length; i++) {
      assert.ok(Math.abs(ramp.h[i] - ramp.h[i - 1]) <= ROAD_GRADE_MAX * (ramp.s[i] - ramp.s[i - 1]) + 1e-6);
    }
  }
});

test('a real overpass sheds its extra height downhill across split streets in either direction', () => {
  const ground = { bridge: false, level: 0 };
  for (const grade of [0.08, 0.12, 0.18]) for (const reverse of [false, true]) {
    const height = (x: number) => grade * x;
    const ways = new Map<number, RoadWay>();
    for (let i = 0; i < 10; i++) {
      const points: [number, number][] = [[100 * i, 100], [100 * (i + 1), 100]];
      ways.set(i, line(reverse ? points.reverse() : points, ground));
    }
    ways.set(10, line([[1000, 100], [1050, 100]]));
    ways.set(11, line([[1025, 0], [1025, 200]], ground));
    const plan = planRoadNetwork(ways, 1200, 1200, { ...flat, driveAt: height, groundAt: height });
    const span = plan.get(10)!.decks[0];
    assert.ok(span.h[span.pts.findIndex(([x]) => x === 1025)] - height(1025) >= ROAD_CLEARANCE_MIN);
    const ramp = plan.get(9)!.decks[0];
    assert.equal(ramp.h[reverse ? 0 : ramp.h.length - 1], span.h[0]);
    for (let i = 0; i < 6; i++) assert.equal(plan.get(i)!.decks.length, 0, 'lower 600 m stay draped');
  }
});

test('a street with crossroads comes down a hill from its bridge, not along it on walls', () => {
  // 8% down along x, a bridge over a road at the top and a side street every 30 m.
  const hill = { driveAt: (x: number) => 60 - 0.08 * x, groundAt: (x: number) => 60 - 0.08 * x, waterAt: () => null as number | null, toMerc: 1 };
  const street = (x0: number, x1: number, bridge = false): RoadWay =>
    ({ lines: [Array.from({ length: (x1 - x0) / 10 + 1 }, (_, i) => ({ x: x0 + 10 * i, y: 300 }))], bridge, level: bridge ? 1 : 0, foot: false, width: 10 });
  const side = (x: number): RoadWay => ({ lines: [[{ x, y: 200 }, { x, y: 300 }, { x, y: 400 }]], bridge: false, level: 0, foot: false, width: 10 });
  const ways = new Map<number, RoadWay>([[1, street(0, 80)], [2, street(80, 120, true)], [3, side(100)], [4, street(120, 600)]]);
  const sides = Array.from({ length: 14 }, (_, i) => 10 + i);
  for (const id of sides) ways.set(id, side(150 + 30 * (id - 10)));
  const plan = planRoadNetwork(ways, 600, 600, hill);
  const lift = Math.max(0, ...[4, ...sides].flatMap(id =>
    plan.get(id)!.decks.flatMap(d => d.pts.map((p, i) => p[0] > 400 ? d.h[i] - d.bed[i] : 0))));
  assert.ok(lift < 0.5, `the street is back on the ground 280 m from the bridge, not ${lift.toFixed(1)} m over it`);
});

test('a long boardwalk is a crossing only over the road, not a level gallery along the hill', () => {
  // 600 m up a 5% slope, tagged a bridge from end to end; the road goes under it 100 m from the low end.
  const hill = { driveAt: (x: number) => 10 + 0.05 * x, groundAt: (x: number) => 10 + 0.05 * x, waterAt: () => null as number | null, toMerc: 1 };
  const walk = (x0: number, x1: number): RoadWay => ({ lines: [[{ x: x0, y: 300 }, { x: x1, y: 300 }]], bridge: true, level: 1, foot: true });
  const road: RoadWay = { lines: [[{ x: 100, y: 200 }, { x: 100, y: 400 }]], bridge: false, level: 0, foot: false, width: 8 };
  const lifts = (ways: [number, RoadWay][]) => {
    const plan = planRoadNetwork(new Map([...ways, [9, road]]), 700, 700, hill);
    return ways.flatMap(([id]) => plan.get(id)!.decks.flatMap(d => d.pts.map((p, i) => ({ x: p[0], up: d.h[i] - d.bed[i] }))));
  };
  // in one piece, and cut in two by the map
  for (const ways of [[[1, walk(0, 600)]], [[1, walk(0, 250)], [2, walk(250, 600)]]] as [number, RoadWay][][]) {
    const up = lifts(ways);
    assert.ok(up.some(q => Math.abs(q.x - 100) < 9 && q.up >= ROAD_CLEARANCE_MIN), 'over the road it is a crossing');
    assert.ok(up.every(q => q.up < ROAD_CLEARANCE + 5), 'no storeys over the low end');
    assert.ok(up.every(q => q.x < 145 || q.up < 0.5), `on the ground past the road: ${up.filter(q => q.x > 145).map(q => q.up.toFixed(1))}`);
  }
  // a bridge between two roads close by stays whole
  const pair = planRoadNetwork(new Map([[1, walk(60, 240)], [9, road], [10, { ...road, lines: [[{ x: 200, y: 200 }, { x: 200, y: 400 }]] }]]), 700, 700, hill);
  assert.equal(pair.get(1)!.decks.length, 1);
  assert.ok(pair.get(1)!.decks[0].length > 170);
});

test('a short connected loop cannot make the height solver diverge', () => {
  const ways = new Map([
    [1, line([[30, 30], [70, 30], [70, 70], [30, 70], [30, 30]])],
    [2, line([[50, 30], [50, 70]], { bridge: false, level: 0 })],
  ]);
  const plan = planRoadNetwork(ways, 100, 100, flat);
  for (const p of plan.values()) for (const d of p.decks) assert.ok(d.h.every(h => Number.isFinite(h) && h < 100));
});

const realJunctions = JSON.parse(readFileSync(new URL('./fixtures/road-junctions.json', import.meta.url), 'utf8')) as {
  samples: { name: string; extent: number; span: number; toMerc: number; ways: [number, RoadWay][] }[];
};
for (const sample of realJunctions.samples) test(`${sample.name}: real interchange topology is finite and independent of feature order`, () => {
  const at = { ...flat, toMerc: sample.toMerc };
  const a = planRoadNetwork(new Map(sample.ways), sample.extent, sample.span, at);
  const b = planRoadNetwork(new Map([...sample.ways].reverse()), sample.extent, sample.span, at);
  let stations = 0;
  for (const [id, planned] of a) {
    assert.deepEqual(planned, b.get(id));
    for (const deck of planned.decks) {
      stations += deck.h.length;
      assert.ok(deck.h.every(h => Number.isFinite(h) && h >= 10 && h < 100));
      assert.ok(deck.half!.every(w => Number.isFinite(w) && w > 0));
      assert.ok(deck.frame!.every(([x, z]) => Math.hypot(x, z) >= 0.99 && Math.hypot(x, z) <= 2.001));
    }
  }
  assert.ok(stations > 100, 'fixture exercises the elevated network');
});

test('a deck clears a cross slope under its shoulder, not just under the axis', () => {
  const at = { ...flat, driveAt: (_x: number, z: number) => z > 102 ? 14 : 10 };
  const plan = planBridges(new Map([[1, line([[20, 100], [180, 100]], { half: 4.5 })]]), 200, 200, at);
  assert.ok(plan.get(1)!.decks[0].h.every(h => h >= 14));
});

test('a tiny source stub absorbed into a junction does not crash the tile builder', () => {
  const plan = planBridges(new Map([
    [1, line([[40, 50], [40.1, 50]])],
    [2, line([[40.05, 10], [40.05, 50]])],
  ]), 100, 100, flat);
  assert.ok(plan.get(2)!.decks[0].h.every(Number.isFinite));
});

test('a parapet on the outside of a mitred bend recognizes the actual overlapping pavement', () => {
  const plan = planRoadNetwork(new Map([[1, line([[0, 0], [80, 0], [80, 80]], { half: 4 })]]), 120, 120, flat);
  const deck = plan.get(1)!.decks[0];
  const turn = deck.pts.findIndex(([x, z]) => x === 80 && z === 0);
  // Both projections are beyond the ends of the axes here.
  assert.equal(pavementHeight(deck, 4, turn, 81, -2), 10);
  assert.equal(pavementHeight(deck, 4, turn + 1, 82, -1), 10);
  assert.equal(pavementHeight(deck, 4, turn, 81, -5), null);
});

test('parapets open onto a connected side road, not nearby spans or the air past a tip', () => {
  const base = { bed: [0, 0, 0], s: [0, 5, 10], length: 10 };
  const main = { ...base, pts: [[0, 0], [5, 0], [10, 0]] as [number, number][], h: [10, 10, 10], nodes: [1, 2, 3] };
  const branch = { ...base, pts: [[5, 0], [5, 8]] as [number, number][], h: [10, 10], nodes: [2, 4] };
  assert.equal(deckSideOpening(main, 1, 1, 2, branch, 1), true);
  assert.equal(deckSideOpening(main, 1, -1, 2, branch, 1), false, 'no hole on the side away from the junction');
  assert.equal(deckSideOpening(main, 1, 1, 2, { ...branch, nodes: [7, 8] }, 1), false, 'nearby unconnected deck');
  assert.equal(deckSideOpening(main, 1, 1, 2, { ...branch, h: [4, 4] }, 1), false, 'lower road');
});

test('an overpass over bumpy ground is laid even, not along the bumps', () => {
  // a viaduct 400 m long over ground that rises and falls by a metre every 16 m
  const bumpy = { ...flat, driveAt: (x: number) => 10 + Math.sin(x / 16 * Math.PI) * 1 + (x > 150 && x < 250 ? 6 : 0), groundAt: (x: number) => 10 + Math.sin(x / 16 * Math.PI) * 1 };
  const ways = new Map<number, Way>([[1, { lines: [[{ x: 0, y: 200 }, { x: 400, y: 200 }]], bridge: true, level: 1, foot: false }]]);
  const deck = planRoadNetwork(ways, 400, 400, bumpy).get(1)!.decks[0];
  assert.ok(deck, 'a deck');
  // the bumps (a metre up and down every 16 m) mostly gone: the deck bends far less than the ground
  const bend = (h: (i: number) => number) => { let sum = 0; for (let i = 1; i + 1 < deck.h.length; i++) sum += Math.abs(h(i + 1) - 2 * h(i) + h(i - 1)); return sum; };
  const deckBend = bend(i => deck.h[i]), groundBend = bend(i => bumpy.driveAt(deck.pts[i][0]));
  assert.ok(deckBend < groundBend / 2, `deck bends ${deckBend.toFixed(2)} m, ground ${groundBend.toFixed(2)} m`);
  // and still never under the ground
  deck.pts.forEach(([x], i) => assert.ok(deck.h[i] >= bumpy.driveAt(x) - 1e-6));
});

/** the height of a road's deck, or of the ground where it lies on it, nearest to a point */
function heightAt(plan: ReturnType<typeof planRoadNetwork>, id: number, x: number, z: number, ground = 10) {
  let best = 1, h = ground;
  for (const deck of plan.get(id)?.decks ?? []) for (let i = 1; i < deck.pts.length; i++) {
    const [a, b] = [deck.pts[i - 1], deck.pts[i]], dx = b[0] - a[0], dz = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz)));
    const d = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
    if (d < best) { best = d; h = deck.h[i - 1] + (deck.h[i] - deck.h[i - 1]) * t; }
  }
  return h;
}
const road = (points: [number, number][], way: Partial<RoadWay> = {}): RoadWay => ({
  lines: [points.map(([x, y]) => ({ x, y }))], bridge: false, level: 0, foot: false, width: 8, half: 4.5, ...way,
});

test('rails along a street share its asphalt all the way up to a bridge, whatever runs on them', () => {
  for (const kind of [{ tram: true }, { lightRail: true }, {}]) {
    const track = { rail: true, width: undefined, half: 3.4, ...kind };
    const plan = planRoadNetwork(new Map<number, RoadWay>([
      [1, road([[0, 500], [440, 500]])], [2, road([[440, 500], [560, 500]], { bridge: true, level: 1 })], [3, road([[560, 500], [1000, 500]])],
      [4, road([[0, 501], [450, 501]], track)], [5, road([[450, 501], [550, 501]], { ...track, bridge: true, level: 1 })], [6, road([[550, 501], [1000, 501]], track)],
      [7, road([[500, 400], [500, 600]])], // the street the bridge is there for
    ]), 1000, 1000, flat);
    for (const x of [250, 330, 400, 430, 445, 500, 555, 600, 700]) {
      const street = heightAt(plan, x < 440 ? 1 : x < 560 ? 2 : 3, x, 500), rails = heightAt(plan, x < 450 ? 4 : x < 550 ? 5 : 6, x, 501);
      assert.ok(Math.abs(street - rails) < 0.35, `${JSON.stringify(kind)} at ${x}: street ${street.toFixed(2)}, rails ${rails.toFixed(2)}`);
    }
  }
});

test('a tram lifted at one level crossing brings the next street up with it', () => {
  // The ramp of the bridge lifts the tram where they cross. Only then
  // does the tram stand above the second street, a few metres on.
  const plan = planRoadNetwork(new Map<number, RoadWay>([
    [1, road([[0, 500], [100, 500]])], [2, road([[100, 500], [140, 500]], { bridge: true, level: 1 })], [3, road([[140, 500], [400, 500]])],
    [4, road([[120, 440], [120, 500], [120, 560]])],
    [5, road([[150, 514], [400, 514]])],
    [6, road([[165, 400], [165, 500], [165, 514], [165, 700]], { rail: true, tram: true, width: undefined, half: 2.1 })],
  ]), 1000, 1000, flat);
  const ramp = heightAt(plan, 3, 165, 500), street = heightAt(plan, 5, 165, 514);
  assert.ok(ramp > 11.5, `the ramp is still up here, ${ramp.toFixed(2)}`);
  assert.ok(Math.abs(ramp - heightAt(plan, 6, 165, 500)) < 0.05);
  const rails = heightAt(plan, 6, 165, 514);
  assert.ok(rails > 10.5, `and so is the tram, ${rails.toFixed(2)}`);
  assert.ok(Math.abs(street - rails) < 0.05, `street ${street.toFixed(2)}, rails ${rails.toFixed(2)}`);
});
