import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeTerrarium, DEM_SIZE, padDem, sampleDem } from '../src/world3d/tiles/dem.ts';
import type { VectorTile } from '@mapbox/vector-tile';
import { restoreSummits } from '../src/world3d/tiles/summits.ts';
import { buildGround } from '../src/world3d/tiles/groundVector.ts';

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
