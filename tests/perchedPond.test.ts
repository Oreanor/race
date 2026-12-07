import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGround } from '../src/world3d/tiles/groundVector.ts';
import { DEM_SIZE } from '../src/world3d/tiles/dem.ts';

// a mock tile layer: features with a type, properties and geometry in tile units (extent 4096)
const layer = (features: { type: number; properties: Record<string, unknown>; geometry: { x: number; y: number }[][] }[]) => ({
  extent: 4096, length: features.length,
  feature: (i: number) => ({ type: features[i].type, properties: { ...features[i].properties }, loadGeometry: () => features[i].geometry }),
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
});
