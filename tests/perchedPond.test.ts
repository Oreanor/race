import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGround, waterLevelIn } from '../src/world3d/tiles/groundVector.ts';
import { DEM_SIZE } from '../src/world3d/tiles/dem.ts';
import { tileSpan } from '../src/world3d/mercator.ts';
import { buildWorldTile, gridGround, gridWaterLevel } from '../src/world3d/tiles/worldTile.ts';
import { surfaceHeight } from '../src/world3d/tiles/roadSurface.ts';
import { PbfWriter } from 'pbf';

// a mock tile layer: features with a type, properties and geometry in tile units (extent 4096)
const layer = (features: { type: number; properties: Record<string, unknown>; geometry: { x: number; y: number }[][] }[]) => ({
  extent: 4096, length: features.length,
  feature: (i: number) => ({ type: features[i].type, properties: { ...features[i].properties }, loadGeometry: () => features[i].geometry }),
});

test('a pool between grid points sits in the bank left by road smoothing', () => {
  const span = 2048, grid = 64;
  const dem = Float32Array.from({ length: DEM_SIZE ** 2 }, (_, k) => {
    const x = (k % DEM_SIZE + 0.5) * span / DEM_SIZE, z = (Math.floor(k / DEM_SIZE) + 0.5) * span / DEM_SIZE;
    return x > 1010 && x < 1070 && z > 1010 && z < 1070 ? 45 : 33;
  });
  const transportation = layer([{ type: 2, properties: { class: 'secondary' }, geometry: [[{ x: 2048, y: 1360 }, { x: 2048, y: 2600 }]] }]);
  const ring = [[1028, 1028], [1036, 1028], [1036, 1040], [1028, 1040], [1028, 1028]];
  const water = layer([{ type: 3, properties: { class: 'swimming_pool' }, geometry: [ring.map(([x, z]) => ({ x: 2 * x, y: 2 * z }))] }]);
  const vt = { layers: { water, transportation } } as never;
  const ground = buildGround(vt, span, grid, dem, 1);
  const road = buildGround({ layers: { transportation } } as never, span, grid, dem, 1, true);
  assert.deepEqual(ground.driveHeights, road.driveHeights);
  const bank = Math.min(...ring.map(([x, z]) => gridGround(ground.driveHeights, grid, x / span, z / span)));
  assert.ok(bank < 40, 'the road cut into the original 45 m terrace');
  assert.ok(ground.water.index.length > 0);
  for (const h of ground.water.ground) assert.ok(Math.abs(h - bank) < 1e-4, `pool at ${h}, bank at ${bank}`);
  const heightsOnly = buildGround(vt, span, grid, dem, 1, true);
  for (const g of [ground, heightsOnly]) {
    assert.ok(Math.abs(waterLevelIn(g.waterAreas, 1032, 1034)! - bank) < 1e-4);
    assert.equal(waterLevelIn(g.waterAreas, 1024, 1034), null);
  }
});

test('a small pond meets the low point along its edge on a terrain diagonal', () => {
  const span = 2048, grid = 64;
  const dem = Float32Array.from({ length: DEM_SIZE ** 2 }, (_, k) => {
    const x = (k % DEM_SIZE + 0.5) * span / DEM_SIZE, z = (Math.floor(k / DEM_SIZE) + 0.5) * span / DEM_SIZE;
    return 10 + Math.abs(x + z - 2080) * 0.2;
  });
  const ring = [[1028, 1034], [1052, 1034], [1052, 1046], [1028, 1046], [1028, 1034]];
  const water = layer([{ type: 3, properties: { class: 'pond' }, geometry: [ring.map(([x, z]) => ({ x: 2 * x, y: 2 * z }))] }]);
  const g = buildGround({ layers: { water } } as never, span, grid, dem, 1);
  const valley = gridGround(g.driveHeights, grid, 1046 / span, 1034 / span);
  assert.ok(ring.every(([x, z]) => gridGround(g.driveHeights, grid, x / span, z / span) > valley + 1));
  assert.ok(Math.abs(g.waterAreas[0].level - valley) < 1e-4);
});

test('a pond up in a garden does not lift the street below it to its level', () => {
  // a 2000 m tile, grid 64 (31 m cells); ground at 34 m, a garden terrace at 40 m east of x = 1140 m
  const span = 2000, grid = 64, n = grid + 1;
  const dem = new Float32Array((DEM_SIZE + 2) * (DEM_SIZE + 2)); // with a one-sample border, as the tiles come
  for (let j = 0; j < DEM_SIZE + 2; j++) for (let i = 0; i < DEM_SIZE + 2; i++) dem[j * (DEM_SIZE + 2) + i] = (i - 0.5) / DEM_SIZE * span > 1140 ? 40 : 34;
  const u = 4096 / span; // tile units a metre
  const pond = [[{ x: 1150 * u, y: 980 * u }, { x: 1190 * u, y: 980 * u }, { x: 1190 * u, y: 1020 * u }, { x: 1150 * u, y: 1020 * u }, { x: 1150 * u, y: 980 * u }]];
  const street = [[{ x: 1115 * u, y: 600 * u }, { x: 1115 * u, y: 1400 * u }]];
  const vt = { layers: {
    water: layer([{ type: 3, properties: { class: 'lake' }, geometry: pond }]),
    transportation: layer([{ type: 2, properties: { class: 'secondary' }, geometry: street }]),
  } };
  const ground = buildGround(vt as never, span, grid, dem, 1, true);
  // the street's grid point at x = 1125 m, 25 m from the pond's edge, stays down at the street, no water level on it
  const i = 36, j = Math.round(1000 / (span / grid));
  assert.ok(ground.driveHeights[j * n + i] < 36, `street at ${ground.driveHeights[j * n + i]}`);
  assert.ok(!Number.isFinite(ground.waterLevel[j * n + i]), 'no water level on the street');
});

test('a hillside pond preserves the dry slope and carves a shallow bed', () => {
  const span = 640, grid = 64, n = grid + 1, u = 4096 / span;
  const dem = new Float32Array(DEM_SIZE * DEM_SIZE);
  for (let j = 0; j < DEM_SIZE; j++) for (let i = 0; i < DEM_SIZE; i++) {
    dem[j * DEM_SIZE + i] = (i + 0.5) / DEM_SIZE * span * 0.5;
  }
  const pond = [[{ x: 205 * u, y: 285 * u }, { x: 235 * u, y: 285 * u }, { x: 235 * u, y: 315 * u }, { x: 205 * u, y: 315 * u }]];
  const vt = { layers: { water: layer([{ type: 3, properties: { class: 'lake' }, geometry: pond }]) } };
  const ground = buildGround(vt as never, span, grid, dem, 1);
  const j = 30;
  const uphill = j * n + 24, downhill = j * n + 20, bed = j * n + 23;
  assert.equal(ground.heights[uphill], 120);
  assert.equal(ground.heights[downhill], 100);
  assert.equal(ground.driveHeights[uphill], 120);
  assert.equal(ground.waterLevel[bed], 102.5);
  assert.ok(Math.abs(ground.heights[bed] - 100.1) < 1e-4);
  assert.ok(ground.water.index.length > 0);
  // Halfway down the west bank the land is lower than the water. The shoreline
  // wall must run all the way up to the water without lifting the hillside.
  const { positions, ground: heights, index } = ground.terrain;
  assert.equal(gridGround(ground.driveHeights, grid, 205 / span, 300 / span), 101.25);
  assert.ok(index.some(k => positions[3 * k] === 205 && positions[3 * k + 2] === 300 && heights[k] === 102.5));
});

test('pavement and a stream below a perched pond stay on the lower ground', () => {
  const tile = { z: 14, x: 7808, y: 6190 }, span = tileSpan(tile.z), grid = 64;
  const extent = 4096;
  const vector = new PbfWriter();
  for (const [layer, kind, type, geometry] of [
    ['transportation', 'secondary', 2, [9, 2 * 2280, 2 * 1700, 10, 0, 2 * 700]],
    ['waterway', 'stream', 2, [9, 2 * 2298, 2 * 2015, 10, 0, 2 * 40]],
    ['water', 'lake', 3, [9, 2 * 2350, 2 * 2000, 26, 2 * 80, 0, 0, 2 * 80, 2 * 80 - 1, 0, 15]],
  ] as const) {
    vector.writeMessage(3, (_, writer) => {
      writer.writeStringField(1, layer);
      writer.writeStringField(3, 'class');
      writer.writeMessage(4, (_, value) => value.writeStringField(1, kind), null);
      writer.writeVarintField(5, extent);
      writer.writeVarintField(15, 2);
      writer.writeMessage(2, (_, feature) => {
        feature.writePackedVarint(2, [0, 0]);
        feature.writeVarintField(3, type);
        feature.writePackedVarint(4, [...geometry]);
      }, null);
    }, null);
  }
  const dem = Float32Array.from({ length: DEM_SIZE * DEM_SIZE }, (_, i) =>
    ((i % DEM_SIZE) + 0.5) * extent / DEM_SIZE > 2315 ? 40 : 34);
  const buffer = vector.finish().slice().buffer as ArrayBuffer;
  const data = buildWorldTile(buffer, tile, { dem, grid, chunks: 1, inset: 0, region: 'Portugal' });
  const u = 2280 / extent, v = 2040 / extent;
  assert.ok(gridWaterLevel(data.ground.waterLevel, grid, u, v)! > 38, 'the coarse water query reaches the street');
  const ground = gridGround(data.ground.driveHeights, grid, u, v);
  const paving = surfaceHeight(data.roadSurface, u * span, v * span, undefined, 'ground');
  assert.ok(paving !== null && paving >= ground && paving - ground < 0.2, `pavement is at ${paving}, ground is at ${ground}`);
  const { positions, ground: stream } = data.streams;
  assert.ok(stream.length);
  stream.forEach((h, i) => {
    const bank = gridGround(data.ground.driveHeights, grid, positions[i * 3] / span, positions[i * 3 + 2] / span);
    assert.ok(Math.abs(h - bank) < 1e-4, `stream at ${h}, bank at ${bank}`);
  });
});
