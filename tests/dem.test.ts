import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { decodeTerrarium, DEM_SIZE, padDem, sampleDem } from '../src/world3d/tiles/dem.ts';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { restoreSummits } from '../src/world3d/tiles/summits.ts';
import { buildGround, roadMask } from '../src/world3d/tiles/groundVector.ts';
import { ROAD_GRADE } from '../src/world3d/tiles/roadNetwork.ts';
import { roadSegments } from '../src/world3d/tiles/roadStyle.ts';

function summitTile(x: number, y: number, ele: number | undefined, kind = 'peak') {
  return { layers: {
    mountain_peak: { extent: 4096, length: 1, feature: () => ({
      type: 1, properties: { class: kind, ele }, loadGeometry: () => [[{ x: x * 64, y: y * 64 }]],
    }) },
    transportation: { extent: 4096, length: 1, feature: () => ({
      type: 2, properties: { class: 'path' }, loadGeometry: () => [[{ x: 1600, y: 2784 }, { x: 2000, y: 2784 }]],
    }) },
  } } as unknown as VectorTile;
}

test('a mapped summit above a displaced crest survives smoothing of the paths on top', () => {
  // Corcovado: DEM crest at (24,43), plaza in cell (28,43).
  const dem = Float32Array.from({ length: DEM_SIZE ** 2 }, (_, k) =>
    642 - Math.hypot(k % DEM_SIZE + 0.5 - 96, Math.floor(k / DEM_SIZE) + 0.5 - 172) * 5);
  const build = (ele?: number) => buildGround(summitTile(28.08, 43.6, ele), 2446, 64, dem, 0.92, true);
  const raw = build().heights;
  const { heights, driveHeights } = build(710);
  for (const j of [43, 44]) for (const i of [28, 29]) {
    assert.equal(heights[j * 65 + i], 710);
    assert.equal(driveHeights[j * 65 + i], 710);
  }
  assert.ok(heights[43 * 65 + 24] < 710);
  for (let i = 0; i < heights.length; i++) {
    assert.ok(heights[i] >= raw[i]);
    if (Math.hypot(i % 65 - 28.08, Math.floor(i / 65) - 43.6) > 5.2) assert.equal(heights[i], raw[i]);
  }
});

test('a summit above a road preserves the grade across its full width, even on split and reversed ways', () => {
  const cell = 35, grid = 64, n = grid + 1;
  const dem = Float32Array.from({ length: DEM_SIZE ** 2 }, (_, k) =>
    620 - 25 * Math.max(0, (Math.floor(k / DEM_SIZE) + 0.5) / 4 - 44));
  // The axis is just shy of row 41. The far shoulder uses triangles in the next row.
  const build = (lines: number[][], ele?: number, brunnel?: string, y = 41 * 64 - 1) => {
    const vt = summitTile(28.08, 43.6, ele);
    const paths = vt.layers.transportation;
    const transportation = { extent: 4096, length: lines.length + 1, feature: (i: number) =>
      i === 0 ? paths.feature(0) : {
        type: 2, properties: { class: 'minor', brunnel },
        loadGeometry: () => [lines[i - 1].map(x => ({ x: 64 * x, y }))],
      } };
    const tile = { layers: { ...vt.layers, transportation } } as unknown as VectorTile;
    return buildGround(tile, grid * cell, grid, dem, 1, true);
  };
  const whole = [[18, 38]];
  const base = build(whole).heights;
  const { heights, driveHeights } = build(whole, 710);
  assert.deepEqual(heights, driveHeights);
  assert.deepEqual(heights, build([[38, 29], [25, 29], [25, 18]], 710).heights);
  assert.equal(heights[43 * n + 28], 710);
  for (let k = 0; k < heights.length; k++) assert.ok(heights[k] >= base[k]);
  for (const z of [40, 41, 42]) for (let x = 18; x < 38; x++) {
    const k = z * n + x;
    assert.ok(Math.abs(heights[k + 1] - heights[k]) <= cell * ROAD_GRADE + 1e-4);
  }
  const pathsOnly = build([], 710).heights;
  assert.ok(pathsOnly[41 * n + 28] > heights[41 * n + 28] + 30);
  for (const brunnel of ['tunnel', 'bridge']) assert.deepEqual(build(whole, 710, brunnel).heights, pathsOnly);
  // If a vehicle road actually crosses the summit, a forced spot height
  // would turn its centre into a spike.
  const crossing = build(whole, 710, undefined, 43.5 * 64).heights;
  for (let x = 18; x < 38; x++) {
    const k = 43 * n + x;
    assert.ok(Math.abs(crossing[k + 1] - crossing[k]) <= cell * ROAD_GRADE + 1e-4);
  }
});

test('a marginal rise in local relief cannot switch on a full summit', () => {
  const peak = summitTile(32, 32, 560);
  const height = (relief: number) => {
    const h = Float32Array.from({ length: 65 ** 2 }, (_, k) => 500 - relief * Math.abs(k % 65 - 32) / 5);
    restoreSummits(peak, h, 64, 35, new Float32Array(h.length).fill(NaN), new Uint8Array(h.length));
    return h[32 * 65 + 32];
  };
  assert.equal(height(59.9), 500);
  assert.ok(height(62.1) > 500 && height(62.1) < 502);
  assert.equal(height(70), 530);
  assert.equal(height(80), 560);
});

test('Coimbra street grid keeps the hillside smooth around the mapped 131 m peak', () => {
  const pbf = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
  const vt = new VectorTile(new PbfReader(pbf));
  const cell = 29.2;
  const mask = roadMask(64, 1, roadSegments(vt, 64, cell));
  // Real streets and peak, synthetic hillside steep enough to qualify for full restoration.
  const hill = Float32Array.from({ length: 65 ** 2 }, (_, k) =>
    95 - 15 * Math.hypot(k % 65 - 32, Math.floor(k / 65) - 18));
  const dry = new Float32Array(hill.length).fill(NaN);
  const open = hill.slice(), town = hill.slice();
  const peakOnly = { layers: { mountain_peak: vt.layers.mountain_peak } } as unknown as VectorTile;
  restoreSummits(peakOnly, open, 64, cell, dry, new Uint8Array(mask.length));
  restoreSummits(vt, town, 64, cell, dry, mask);
  assert.equal(open[18 * 65 + 32], 131);
  assert.deepEqual(town, hill);
});

test('summit correction skips water, seams, ambiguous heights, flat terrain and non-peak features', () => {
  const dry = new Float32Array(65 ** 2).fill(NaN);
  const wet = dry.slice();
  wet[33 * 65 + 32] = 100;
  const slope = Float32Array.from(dry, (_, i) => 500 - 18 * Math.abs(i % 65 - 32));
  const run = (vt: VectorTile, water = dry, original = slope) => {
    const heights = original.slice();
    restoreSummits(vt, heights, 64, 35, water, new Uint8Array(heights.length));
    return heights;
  };
  const peak = summitTile(32, 32, 560);
  assert.equal(run(peak)[32 * 65 + 32], 560);
  assert.deepEqual(run(peak, wet), slope);
  const flat = slope.slice().fill(500);
  assert.deepEqual(run(peak, dry, flat), flat);
  for (const vt of [summitTile(32, 2, 560), summitTile(32, 32, 505), summitTile(32, 32, 1600),
    summitTile(32, 32, undefined), summitTile(32, 32, 560, 'saddle')]) assert.deepEqual(run(vt), slope);
});
// a hill sloping and curving across two tiles side by side (west and east)
const S = DEM_SIZE;
const terrain = (gx: number, gy: number) => 40 + gx * 0.9 + Math.sin(gx / 37) * 12 + gy * 0.3;
const tileDem = (tx: number) => {
  const out = new Float32Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) out[y * S + x] = terrain(tx * S + x + 0.5, y + 0.5);
  return out;
};
const none = { w: null, e: null, n: null, s: null, nw: null, ne: null, sw: null, se: null };

test('two padded tiles put the very same height on their shared edge', () => {
  const west = tileDem(0), east = tileDem(1);
  const pw = padDem(west, { ...none, e: east }), pe = padDem(east, { ...none, w: west });
  for (const py of [0, 3.3, 128, 255.9, 256]) {
    const a = sampleDem(pw, S, py), b = sampleDem(pe, 0, py);
    assert.ok(Math.abs(a - b) < 1e-4, `at y ${py}: ${a} vs ${b}`);
  }
});

test('without a neighbour the edge is carried on along the slope', () => {
  const west = tileDem(0);
  const edge = sampleDem(padDem(west, none), S, 100);
  assert.ok(Math.abs(edge - terrain(S, 100)) < 0.2, `edge ${edge} vs ${terrain(S, 100)}`);
  // and a bare DEM still samples as before inside
  assert.ok(Math.abs(sampleDem(west, 100.5, 50.5) - terrain(100.5, 50.5)) < 1e-3);
});

test('a black DEM pixel (no data, out in the open ocean) is sea level, not 32 km down', () => {
  const rgba = new Uint8ClampedArray(4 * 4 * 4);
  // pixel 1: 120 m below the sea (a real depth): 32768 - 120 = 32648 = 127 * 256 + 136
  rgba.set([127, 136, 0, 255], 4);
  // pixel 2: 250 m above it: 33018 = 128 * 256 + 250
  rgba.set([128, 250, 0, 255], 8);
  const h = decodeTerrarium(rgba, 4);
  assert.equal(h[0], 0);
  assert.equal(h[1], -120);
  assert.equal(h[2], 250);
  assert.equal(h[3], 0);
});

test('a contaminated Terrarium rim cannot pull roads into a trench on either tile', () => {
  const rgba = new Uint8ClampedArray(S * S * 4);
  const set = (x: number, y: number, h: number) => {
    const v = h + 32768;
    rgba.set([v >> 8, v & 255, 0, 255], 4 * (y * S + x));
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) set(x, y, 11);
  for (let x = 113; x <= 128; x++) set(x, 0, -5459);
  set(0, 50, -1409);
  set(40, 40, -1800);
  for (let x = S - 3; x < S; x++) set(x, 50, -2300);
  const south = decodeTerrarium(rgba), north = new Float32Array(S * S).fill(9);
  assert.equal(south[50 * S], 11);
  assert.equal(south[40 * S + 40], -1800);
  assert.equal(south[51 * S - 1], -2300);
  assert.equal(sampleDem(padDem(north, { ...none, s: south }), 120, S), 10);
  assert.equal(sampleDem(padDem(south, { ...none, n: north }), 120, 0), 10);
});
