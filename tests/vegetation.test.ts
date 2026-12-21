import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { planParkFences, planVegetation, PLANT_CAP, ThicketCollision, type VegetationInput } from '../src/game/Vegetation.ts';
import type { MapFeature } from '../src/game/WaterCollisionController.ts';
import { buildVegetation, FELL_STRIDE } from '../src/world3d/tiles/vegetationTile.ts';
import { FENCE_PARTS } from '../src/world3d/tiles/fenceStyle.ts';
import { PROP_KIND } from '../src/world3d/tiles/propKind.ts';
import { streetFurniture } from '../src/world3d/tiles/furniture.ts';
import { buildRoadSurface, surfaceHeight } from '../src/world3d/tiles/roadSurface.ts';
import { buildWorldTile } from '../src/world3d/tiles/worldTile.ts';
import { planStreets } from '../src/world3d/tiles/streetscape.ts';
import { createCloseTreeModels, createFarFloraModels, createFloraModels } from '../src/world3d/map/floraModels.ts';
import { latFromMercator, lngFromMercator, tileSpan } from '../src/world3d/mercator.ts';
const M=111319.49;
const inTown = { builtUp: Object.assign(() => true, { settled: () => true }) };
function avenue(district: number, pieces: number[][], stopX?: number) {
  const left = district * 360;
  const transportation = pieces.map(xs => ({
    properties: { class: 'primary' },
    geometry: { type: 'LineString', coordinates: xs.map(x => [lngFromMercator(left + x), latFromMercator(-100)]) },
  }));
  const stops = stopX === undefined ? [] : [{ x: stopX, z: 93.855, yaw: 0, seed: 1 }];
  return planStreets([left, 0], 350, 1, { transportation }, stops, [], undefined, inTown);
}

test('a split avenue keeps staggered lights and paired tree rows without invented street furniture', () => {
  const whole = avenue(4, [[10, 310]]);
  const split = avenue(4, [[162, 58], [310, 162], [10, 58]]);
  for (const kind of ['lamps', 'plants', 'bins'] as const) {
    const positions = (plan: typeof whole) => plan[kind].map(p => [Math.round(p.x * 100), Math.round(p.z * 100)]);
    assert.deepEqual(positions(split), positions(whole));
  }
  // 300 m in seven equal bays, half a bay before the first post
  const bay = 300 / 7;
  assert.equal(split.lamps.length, 7);
  assert.ok(split.plants.length >= 10);
  assert.equal(split.bins.length, 0);
  assert.equal(split.dumpsters.length, 0);
  for (const [i, lamp] of split.lamps.entries()) {
    assert.ok(Math.abs(lamp.x - (10 + bay * (i + 0.5))) < 0.01);
    if (i) assert.ok((lamp.z - 100) * (split.lamps[i - 1].z - 100) < 0);
    assert.ok(-Math.sin(lamp.yaw) * (100 - lamp.z) > 0);
  }
  const north = split.plants.filter(p => p.z < 100), south = split.plants.filter(p => p.z > 100);
  assert.equal(north.length, south.length);
  for (const row of [north, south]) for (let i = 1; i < row.length; i++) {
    assert.ok(Math.abs(row[i].x - row[i-1].x - bay) < 0.01);
  }
  // pairs of trees halfway between two lamps
  assert.ok(Math.abs(north[0].x - south[0].x) < 0.01 && Math.abs(north[0].x - 10 - bay) < 0.01);
  assert.equal(avenue(4, [[10, 130]]).plants.length, 0, 'a stub cannot start a row of a few trees');
});

test('a shelter takes priority over a light and breaks the hedge without shifting the next light', () => {
  const plan = avenue(9, [[10, 310]], 58);
  assert.equal(plan.shelters.length, 1);
  assert.equal(plan.lamps.length, 7, 'no dark gap at the stop');
  assert.ok(plan.bins.some(p => Math.abs(p.x - 61.3) < 0.01));
  for (const p of plan.lamps) assert.ok(Math.hypot(p.x - 58, p.z - 93.855) > 5, 'nothing stands against the shelter');
  assert.ok(plan.lamps.some(p => Math.abs(p.x - (10 + 300 / 7 * 2.5)) < 0.01));
  assert.ok(plan.plants.some(p => p.species === 'hedge'));
  assert.ok(plan.plants.some(p => p.z < 100));
  assert.ok(plan.plants.some(p => p.z > 100 && Math.abs(p.x - 58) <= p.len! * 3.6));
  for (const p of plan.plants) if (p.z < 100) {
    assert.ok(Math.abs(p.x - 58) > 2.5 + p.len! * 3.6);
  }
});
const p=(x:number,y:number): [number,number]=>[x/M,y/M];
const ring=(x:number,y:number,w:number,h:number)=>[p(x,y),p(x+w,y),p(x+w,y+h),p(x,y+h),p(x,y)];
const feature=(rings: [number,number][][], kind='park'): MapFeature=>({geometry:{type:'Polygon',coordinates:rings},properties:{class:kind}});
function run(input: Partial<VegetationInput>={}) {
  const job=planVegetation({origin:[0,0],focus:[0,0],green:[feature([ring(-100,-100,200,200)])],obstacles:[],roads:[],...input});
  let result=job.next();while(!result.done)result=job.next();return result.value;
}
const road = (cls: string, points: number[][]): MapFeature => ({
  properties: { class: cls }, geometry: { type: 'LineString',
    coordinates: points.map(([x, z]) => [lngFromMercator(x), latFromMercator(-z)]) },
});
test('bridge lights need deck support at their own position, even above a ground road', () => {
  const bridge = road('primary', [[10, 100], [310, 100]]);
  bridge.properties = { class: 'primary', brunnel: 'bridge' };
  const plan = planStreets([0, 0], 350, 1, { transportation: [bridge] }, [], [],
    (x, _z, deckOnly) => !deckOnly || x < 100);
  assert.deepEqual(plan.lamps.map(p => Math.round(p.x)), [31, 74]);
  // The deck adds a 1.5 m shoulder, with a 0.3 m parapet on its outer edge.
  for (const p of plan.lamps) {
    const setback = Math.abs(p.z - 100) - 4.045;
    assert.ok(setback > 0.4 && setback < 0.95);
  }
});

test('a parapet of a parallel span blocks the lamp only at the same height', () => {
  const way = road('primary', [[10, 100], [310, 100]]);
  way.properties = { class: 'primary', brunnel: 'bridge' };
  const features = { transportation: [way] };
  const surface = buildRoadSurface(Float32Array.of(0, 7, 94, 350, 7, 94, 0, 7, 106, 350, 7, 94, 350, 7, 106, 0, 7, 106), 0);
  const post = planStreets([0, 0], 350, 1, features).lamps[0];
  const next = (h: number) => {
    const { x, z } = post;
    const solids = Float32Array.of(x-2, z-0.1, x+2, z-0.1, x+2, z+0.2, x-2, z+0.2, h, h+0.7, h, h+0.7, 0);
    return planStreets([0,0], 350, 1, features, [], [], () => true, { bridge: { surface, solids } }).lamps;
  };
  // it moves along the span, clear of the wall
  assert.equal(next(1).length, 7);
  assert.deepEqual(next(7).slice(1), next(1).slice(1));
  assert.ok(Math.abs(next(7)[0].x - post.x) > 2.3);
});

test('a cross street moves a light aside without a gap in the row', () => {
  const plan = planStreets([0, 0], 350, 1, { transportation: [
    road('primary', [[10, 100], [310, 100]]),
    road('residential', [[70, 80], [70, 120]]),
  ] }, [], [], undefined, inTown);
  assert.equal(plan.lamps.length, 7);
  assert.ok(plan.lamps.every(p => Math.abs(p.x - 70) > 8));
  assert.ok(plan.lamps.some(p => p.x > 74.3 && p.x < 82), 'the post at 74 m stands a few steps on');
});

test('service roads generate no clutter, and mapped waste sites keep physical spacing at high latitudes', () => {
  const plan = planStreets([0, 0], 350, 0.5, { transportation: [
    road('service', [[10, 100], [310, 100]]), road('track', [[10, 200], [310, 200]]),
  ] }, [], [
    { x: 10, z: 100, kind: 'dumpster', yaw: 0 },
    { x: 15, z: 90, kind: 'bin', yaw: 0 },
    { x: 60, z: 90, kind: 'bin', yaw: 0 },
    { x: 120, z: 90, kind: 'dumpster', yaw: 0 },
  ], undefined, inTown);
  assert.equal(plan.lamps.length + plan.plants.length, 0);
  assert.deepEqual(plan.bins.map(p => p.x), [15]);
  assert.deepEqual(plan.dumpsters.map(p => p.x), [120]);
});

test('a rural bus stop and occasional lights survive without automatic bins or urban planting', () => {
  const x = 9 * 360;
  const plan = planStreets([x, 0], 350, 1, {
    transportation: [road('primary', [[x + 10, 100], [x + 310, 100]])],
    landuse: [feature([ring(x, -350, 350, 350)], 'residential')],
  }, [{ x: 58, z: 93.855, yaw: 0, seed: 1 }],
  [{ x: 185, z: 94, yaw: 0, kind: 'bin' }, { x: 256, z: 94, yaw: 0, kind: 'dumpster' }]);
  assert.equal(plan.shelters.length, 1);
  assert.ok(plan.lamps.length > 0 && plan.lamps.length <= 3);
  assert.equal(plan.bins.length + plan.dumpsters.length + plan.plants.length, 0);
});

test('hedges leave the walk and the crossing open, sharing endpoints through a bend', () => {
  const left = 9 * 360;
  const plan = planStreets([left, 0], 350, 1, {
    transportation: [road('primary', [[left + 10, 100], [left + 123, 100], [left + 310, 116]])],
  }, [], [], undefined, { ...inTown, landings: [[[81, 96], [81, 92.5]]] });
  const row = plan.plants.filter(p => p.species === 'hedge' && p.z < 100);
  assert.ok(row.length > 15);
  assert.ok(row.some(p => p.x < 81) && row.some(p => p.x > 150));
  const end = (i: number, sign: number) => {
    const p = row[i], d = 3.4 * p.len! * sign;
    return [p.x + Math.cos(p.yaw) * d, p.z - Math.sin(p.yaw) * d];
  };
  let joined = false;
  for (let i = 0; i < row.length; i++) {
    const p = row[i];
    if (p.x < 115) {
      assert.ok(100 - p.z > 4.045 + 2 * 1.16 + 0.75);
      assert.ok(Math.abs(p.x - 81) > 1.5 + 3.6 * p.len!);
    }
    if (!i || Math.abs(p.x - 123) > 10 || row[i-1].yaw === p.yaw) continue;
    const a = end(i - 1, 1), b = end(i, -1);
    assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.001);
    joined = true;
  }
  assert.ok(joined);
});

test('a work on a facade needs room for a freestanding pedestal, while open squares and courtyards allow statues', () => {
  const building = [feature([ring(-30,-30,60,60),ring(-17,-17,34,34).reverse()], 'building')];
  const transportation = [feature([ring(-100,-100,200,200)], 'pedestrian')];
  const spot = (x: number) => ({x,z:100,yaw:0,seed:7});
  const furniture = {monuments:[69,70,75,84,100,150].map(spot), fountains:[]};
  const plan = planStreets([-100,100],200,1,{building,transportation},[],[],undefined,{furniture});
  assert.deepEqual(plan.monuments.map(p=>p.x),[100,150]);
  assert.equal(plan.available(69,100,.1),true);
  assert.equal(plan.available(100,100,.1),false);
});

test('park trees and hedges respect a pedestal and the full length of a fence', () => {
  const center: [number, number] = [-100, 100];
  const features = { landcover: [feature([ring(-100, -100, 200, 200)], 'park')] };
  const tree = buildVegetation(center, 200, 1, features, () => 0).flora.find(set => set.count)!;
  const x = tree.matrices[12], z = tree.matrices[14];
  const furniture = { monuments: [{ x, z, yaw: 0, seed: 7 }], fountains: [], goals: [], lines: [], shelters: [], fixtures: [] };
  const data = buildVegetation(center, 200, 1, features, () => 0, furniture);
  assert.equal(data.solids.length, 7);
  for (const set of data.flora) for (let i = 0; i < set.count; i++) {
    assert.ok(Math.hypot(set.matrices[i*16+12] - x, set.matrices[i*16+14] - z) > 1.5);
  }
  const plan = planStreets(center, 200, 1, {});
  plan.reserveLine([20, 42], [170, 42], 0.2);
  assert.equal(plan.available(95, 42, 0.8), false);
  assert.equal(plan.available(95, 44, 0.8), true);
});

test('city parks have street-facing open railings with entrances and matching break heights', () => {
  const transportation = [road('minor', [[-100, 0], [100, 0]]), road('path', [[0, 0], [0, 55]])];
  const build = (width: number, kind: string) => buildVegetation([-150, 150], 300, 1, {
    transportation, landcover: [feature([ring(-width / 2, -110, width, 100)], kind)],
  }, () => 0);
  for (const [width, shape, height] of [[120, 'fenceSpear', 3], [90, 'fenceEstate', 1.15]] as const) {
    const data = build(width, 'park');
    const panels = data.fence[FENCE_PARTS.indexOf(shape)];
    assert.ok(panels.count > 10);
    assert.equal(data.solids.length + data.militaryFences.length, 0);
    assert.ok(data.fence[FENCE_PARTS.indexOf('fencePostIron')].count > 0);
    const sides = new Set<number>();
    for (let i = 0; i < panels.count; i++) {
      const m = panels.matrices.subarray(i * 16);
      assert.ok(Math.abs(m[5] - (height === 3 ? 3 / 1.4 : 1)) < 1e-5);
      assert.ok(Math.abs(m[12] - 150) > 1.9 + Math.abs(m[0]) / 2, 'footpath stays open');
      assert.ok(m[14] < 173, 'only the street frontage');
      sides.add(Math.sign(m[12] - 150));
    }
    assert.equal(sides.size, 2);
    let breakable = 0;
    for (let i = 0; i < data.fell.length; i += FELL_STRIDE) if (data.fell[i] === PROP_KIND.fence) {
      assert.ok(Math.abs(data.fell[i + 4] - height) < 1e-5);
      breakable++;
    }
    assert.equal(breakable, panels.count);
  }
  assert.ok(build(120, 'garden').fence.every(set => !set.count));
  assert.ok(build(15, 'park').fence.every(set => !set.count), 'a pocket garden stays open');
  for (const kind of ['wood', 'forest', 'grass']) assert.ok(build(120, kind).fence.every(set => !set.count), 'nobody fences a ' + kind);
});

test('a park railing runs on behind a bus stop, past lamps and trees', () => {
  // the stop, the avenue's lamps and its trees all stand along the park's edge
  const center: [number, number] = [4 * 360, 0];
  const at = (x: number, z: number) => [lngFromMercator(center[0] + x), latFromMercator(-z)];
  const transportation = [{ properties: { class: 'primary' }, geometry: { type: 'LineString', coordinates: [at(10, 100), at(310, 100)] } }];
  const park = { properties: { class: 'park' }, geometry: { type: 'Polygon', coordinates: [[at(20, 10), at(300, 10), at(300, 93), at(20, 93), at(20, 10)]] } };
  const features = { transportation, landcover: [park as MapFeature] } as unknown as Record<string, MapFeature[]>;
  const furniture = { monuments: [], fountains: [], goals: [], lines: [], fixtures: [], shelters: [{ x: 158, z: 93.855, yaw: 0, seed: 1 }] };
  const planned = planStreets(center, 350, 1, features, furniture.shelters, [], undefined, inTown);
  assert.equal(planned.shelters.length, 1);
  assert.ok(planned.lamps.some(p => p.z < 100) && planned.plants.some(p => p.z < 100));
  const data = buildVegetation(center, 350, 1, features, () => 0, furniture, planned);
  const panels = data.fence[FENCE_PARTS.indexOf('fenceSpear')];
  const front: number[][] = [];
  for (let i = 0; i < panels.count; i++) {
    const m = panels.matrices.subarray(i * 16), [x, z] = [m[12], m[14]];
    if (z > 80) front.push([x - Math.abs(m[0]) / 2, x + Math.abs(m[0]) / 2]);
    if (Math.abs(x - planned.shelters[0].x) < 1.7) assert.ok(planned.shelters[0].z - z > 1.5, 'the railing keeps off the back of the shelter');
  }
  front.sort((a, b) => a[0] - b[0]);
  assert.ok(front[0][0] < 22 && front[front.length - 1][1] > 298);
  let reached = front[0][1];
  for (const [from, to] of front) { assert.ok(from - reached < 0.1, 'gap at ' + reached); reached = Math.max(reached, to); }
});

test('a shared park and woodland boundary has one railing even with reversed contours', () => {
  const contour = ring(-60, -110, 120, 100);
  const park = feature([contour]);
  const woods = feature([[...contour].reverse()], 'wood');
  const fence = (landcover: MapFeature[]) => buildVegetation([-150, 150], 300, 1, {
    transportation: [road('minor', [[-100, 0], [100, 0]])], landcover,
  }, () => 0).fence.map(set => set.count);
  assert.deepEqual(fence([woods, park]), fence([park]));
});

test('a park surrounded by streets keeps a four-metre entrance even under duplicate woodland', () => {
  const contour = ring(-60, -50, 120, 100);
  const green = [feature([[...contour].reverse()], 'wood'), feature([contour])];
  const job = planParkFences({ origin: [0, 0], focus: [0, 0], green, obstacles: [], roads: [] }, () => true);
  let step = job.next();
  while (!step.done) step = job.next();
  assert.ok(step.value.every(e => e.kind === 'largePark'));
  const length = step.value.reduce((sum, e) => sum + Math.hypot(e.ax - e.bx, e.az - e.bz), 0);
  assert.ok(Math.abs(length - (440 - 4)) < 0.001);
});

test('all foliage detail levels pack shading into the fourth centre component', () => {
  const base = createFloraModels();
  for (const shape of [...base, ...createCloseTreeModels(), ...createFarFloraModels(base), ...createFarFloraModels(base, false)]) {
    if (!shape) continue;
    const centre = shape.getAttribute('aCenter');
    assert.equal(centre.itemSize, 4);
    assert.equal(centre.count, shape.getAttribute('position').count);
    assert.ok(centre.array.every(Number.isFinite));
    assert.equal(shape.getAttribute('aShade'), undefined);
    shape.dispose();
  }
});

test('Coimbra reads real fixture locations and keeps plants and clutter off the finished road mesh', () => {
  const bytes = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
  const tile = { z: 14, x: 7808, y: 6190 };
  const { vegetation, roadSurface, metersScale } = buildWorldTile(Uint8Array.from(bytes).buffer, tile,
    { grid: 16, chunks: 1, inset: 0, dem: null, region: 'Portugal' });
  const { fixtures } = streetFurniture(new VectorTile(new PbfReader(bytes)), tileSpan(tile.z), metersScale);
  assert.deepEqual(new Set(fixtures.map(p => p.kind)), new Set(['bin', 'dumpster']));
  assert.ok(vegetation.bins.count && vegetation.dumpsters.count && vegetation.lamps.count);
  for (const set of [...vegetation.flora, vegetation.bins, vegetation.dumpsters, vegetation.shelters]) {
    for (let i = 0; i < set.count; i++) {
      const x = set.matrices[16 * i + 12], z = set.matrices[16 * i + 14];
      assert.equal(surfaceHeight(roadSurface, x, z), null);
      if (set === vegetation.dumpsters) {
        assert.ok(fixtures.some(p => p.kind === 'dumpster' && Math.hypot(p.x - x, p.z - z) < 0.001));
      }
    }
  }
});

test('surface tracks keep foliage and complete bus shelters clear, including their colliders', () => {
  const corner: [number, number] = [-100, 100];
  const landcover = [feature([ring(-100, -100, 200, 200)], 'wood')];
  const control = buildVegetation(corner, 200, 1, { landcover }, () => 0);
  const populated = control.flora.find(set => set.count > 0)!;
  const z = populated.matrices[14];
  const track: MapFeature = { geometry: { type: 'LineString', coordinates: [-100, 100]
    .map(x => [lngFromMercator(x), latFromMercator(100 - z)]) }, properties: { class: 'rail', subclass: 'rail' } };
  const safeZ = z + (z < 100 ? 12 : -12);
  const shelter = (z: number) => ({ x: 100, z, yaw: 0, seed: 1 });
  const data = buildVegetation(corner, 200, 1, { landcover, transportation: [track] }, () => 0,
    { monuments: [], fountains: [], goals: [], lines: [], fixtures: [], shelters: [shelter(z + 2.2), shelter(safeZ)] });
  assert.ok(data.flora.some(set => set.count > 0));
  assert.ok(data.flora.reduce((n, set) => n + set.count, 0) < control.flora.reduce((n, set) => n + set.count, 0));
  for (const set of data.flora) for (let i = 0; i < set.count; i++) {
    assert.ok(Math.abs(set.matrices[i * 16 + 14] - z) >= 2.64);
  }
  assert.equal(data.shelters.count, 1);
  assert.equal(data.shelterGlass.count, 1);
  assert.equal(data.solids.length, 7);
  assert.ok(Math.abs(data.shelters.matrices[14] - safeZ) < 0.001);
});
test('vegetation is stable across duplicate tiles, source order and camera movement',()=>{
  const a=feature([ring(-100,-100,200,200)]);
  const b=feature([ring(-40,-40,80,80)],'wood');
  const first=run({green:[a,b]});
  const again=run({green:[b,a,a],focus:p(5,5)});
  assert.ok(first.length>15);
  assert.deepEqual([...first].sort((a,b)=>a.key.localeCompare(b.key)),[...again].sort((a,b)=>a.key.localeCompare(b.key)));
});
test('plants respect polygon holes, water/buildings and road clearance',()=>{
  const plants=run({
    green:[feature([ring(-100,-100,200,200),ring(-30,-30,60,60)],'wood')],
    obstacles:[feature([ring(-100,40,200,60)],'water')],
    roads:[{geometry:{type:'LineString',coordinates:[p(-100,-55),p(100,-55)]},properties:{class:'primary'}}],
  });
  assert.ok(plants.length>0);
  for(const tree of plants){
    const x=tree.x,y=-tree.z;
    assert.ok(!(Math.abs(x)<30&&Math.abs(y)<30));
    assert.ok(y<40);
    assert.ok(Math.abs(y+55)>=17);
  }
});
test('sports fields stay empty and shrub zones contain only bushes',()=>{
  assert.equal(run({green:[feature([ring(-100,-100,200,200)],'pitch')]}).length,0);
  const shrubs=run({green:[feature([ring(-100,-100,200,200)],'shrubbery')]});
  assert.ok(shrubs.length>0);assert.ok(shrubs.every(p=>p.bush));
});
test('parks use individual trees and bushes rather than a solid mass',()=>{
  const wood=run({green:[feature([ring(-60,-60,120,120)],'wood')]});
  const park=run({green:[feature([ring(-60,-60,120,120)],'park')]});
  for (const plants of [wood, park]) {
    assert.ok(plants.length > 30);
    assert.ok(plants.every(plant => !('mass' in plant)));
    assert.ok(plants.some(plant => plant.bush));
    assert.ok(plants.some(plant => !plant.bush));
    assert.deepEqual(new Set(plants.filter(plant => !plant.bush).map(plant => plant.variant)).size, 3);
  }
});
test('a large forest is capped and remains individual plants',()=>{
  const plants=run({green:[feature([ring(-220,-220,440,440)],'wood')]});
  assert.ok(plants.length <= PLANT_CAP);
  assert.ok(plants.every(plant => !('mass' in plant)));
});
test('forests extend farther with a sparse outer ring and a lower plant budget',()=>{
  const plants=run({green:[feature([ring(-800,-800,1600,1600)],'wood')]});
  const distances=plants.map(plant=>Math.hypot(plant.x,plant.z));
  assert.ok(plants.length <= PLANT_CAP);
  assert.ok(distances.some(distance=>distance>600&&distance<=700));
});
test('roadside planting skips roads and obstacles',()=>{
  const plants=run({
    green:[],
    obstacles:[feature([ring(-10,-20,20,40)],'building')],
    roads:[{geometry:{type:'LineString',coordinates:[p(-110,-80),p(110,-80)]},properties:{class:'primary'}}],
  });
  assert.ok(plants.length > 5);
  assert.ok(plants.every(plant => Math.abs(-plant.z + 80) >= 17));
  assert.ok(plants.every(plant => !(Math.abs(plant.x) < 10 && Math.abs(-plant.z) < 20)));
});
test('boulevard rows place plants on both sides with even spacing and several tree types',()=>{
  const plants=run({
    green:[],
    roads:[{geometry:{type:'LineString',coordinates:[p(-100,0),p(100,0)]},properties:{class:'primary'}}],
  });
  const roadside = plants.filter(plant => plant.key.startsWith('r:'));
  assert.ok(roadside.length > 10);
  assert.ok(roadside.some(plant => -plant.z < 0));
  assert.ok(roadside.some(plant => -plant.z > 0));
  assert.ok(roadside.some(plant => plant.bush));
  assert.ok(roadside.some(plant => !plant.bush && plant.variant === 0));
  assert.ok(roadside.some(plant => !plant.bush && plant.variant === 1));
  assert.ok(roadside.some(plant => !plant.bush && plant.variant === 2));
});
test('roadside plant identity does not depend on road feature order',()=>{
  const first={geometry:{type:'LineString',coordinates:[p(-100,-30),p(100,-30)]},properties:{class:'primary'}};
  const second={geometry:{type:'LineString',coordinates:[p(-100,30),p(100,30)]},properties:{class:'primary'}};
  const forward=run({green:[],roads:[first,second]});
  const reversed=run({green:[],roads:[second,first]});
  assert.deepEqual(
    [...forward].filter(plant=>plant.key.startsWith('r:')).sort((a,b)=>a.key.localeCompare(b.key)),
    [...reversed].filter(plant=>plant.key.startsWith('r:')).sort((a,b)=>a.key.localeCompare(b.key)),
  );
});
test('open park lawn is driveable; only woods stay solid',()=>{
  const thicket=new ThicketCollision();
  const park=feature([ring(-80,-80,160,160)],'park');
  const road={geometry:{type:'LineString',coordinates:[p(-90,0),p(90,0)]},properties:{class:'primary'}};
  thicket.update([0,0],[park],[road]);
  assert.equal(thicket.blocked([0,0],[0,30/M]),false);
  assert.equal(thicket.blocked([0,0],[40/M,0]),false);
  thicket.update([0,0],[feature([ring(-80,-80,160,160)],'wood')],[road]);
  assert.equal(thicket.blocked([0,0],[0,30/M]),true);
  assert.equal(thicket.blocked([0,0],[40/M,0]),false);
  thicket.update([0,0],[feature([ring(-80,-80,160,160)],'grass')],[]);
  assert.equal(thicket.blocked([0,0],[0,30/M]),false);
});
test('a forest blocks the car footprint before its center crosses the boundary',()=>{
  const thicket=new ThicketCollision();
  thicket.update([0,0],[feature([ring(10,-20,60,40)],'wood')],[]);
  assert.equal(thicket.blocked(p(8.5,0),p(9.2,0)),true);
  assert.equal(thicket.blocked(p(8,0),p(8.5,0)),false);
});
test('a car inside a forest can head toward the edge but not deeper into it',()=>{
  const thicket=new ThicketCollision();
  thicket.update([0,0],[feature([ring(-80,-80,160,160)],'wood')],[]);
  assert.equal(thicket.blocked([0,30/M],[0,40/M]),false);
  assert.equal(thicket.blocked([0,30/M],[0,20/M]),true);
});
test('a park tree stops the car while empty grass beside it does not',()=>{
  const thicket=new ThicketCollision();
  thicket.update([0,0],[feature([ring(-80,-80,160,160)],'park')],[]);
  // Same hash grid as Vegetation dense band: tree at gx=1,gy=-1.
  const tree=p(10.645853500366211,-5.086665012836457);
  assert.equal(thicket.blocked(p(40,40),p(40.5,40)),false);
  assert.equal(thicket.blocked(p(10.645853500366211-2.5,-5.086665012836457),tree),true);
});
import { instanceGroups } from '../src/world3d/map/instanceGroups.ts';

test('spatial flora batches retain every destruction slot and its attributes', () => {
  const count = 600;
  const matrices = new Float32Array(count * 16);
  const ground = new Float32Array(count);
  for (let i = 0; i < count; i++) { matrices[i * 16 + 12] = i % 2 ? 1000 : 10; matrices[i * 16 + 14] = 20; ground[i] = i; }
  const seen = new Set<number>();
  for (const group of instanceGroups({ count, matrices, ground }, 0.5)) {
    assert.ok(group.data.count <= 256);
    assert.ok((group.bounds[2] - group.bounds[0]) * 0.5 <= 256);
    for (const [original, local] of group.slots) {
      assert.equal(seen.has(original), false);
      seen.add(original);
      assert.equal(group.data.ground[local], original);
      assert.equal(group.data.matrices[local * 16 + 12], matrices[original * 16 + 12]);
    }
  }
  assert.equal(seen.size, count);
});
