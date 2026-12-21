import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTile, DECK_RECESS, ROOF_STRIDE } from '../src/world3d/tiles/buildTile.ts';
import { latFromMercator, lngFromMercator } from '../src/world3d/mercator.ts';
import { insideFootprint, roofProfileOf } from '../src/world3d/map/footprintQuery.ts';
import { SOUTHERN } from '../src/world3d/buildings/skins.ts';

const pbf = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
const tile = { z: 14, x: 7808, y: 6190 };

function insideRing(x: number, z: number, ring: [number, number][]) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

test('a footprint hit in the tile frame matches the outer ring less its holes', () => {
  const data = buildTile(pbf, tile, { chunks: 4, windows: false, detailed: { region: 'Portugal' } });
  const f = data.footprints;
  const count = f.buildingStart.length - 1;
  let seed = 7;
  const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  let hits = 0, holes = 0;
  for (let b = 0; b < count; b += 3) {
    const rings: [number, number][][] = [];
    for (let r = f.buildingStart[b]; r < f.buildingStart[b + 1]; r++) {
      const ring: [number, number][] = [];
      for (let p = f.ringStart[r]; p < f.ringStart[r + 1]; p++) ring.push([f.coords[p * 2], f.coords[p * 2 + 1]]);
      rings.push(ring);
    }
    if (rings.length > 1) holes++;
    const [x0, z0, x1, z1] = [f.bounds[b * 4], f.bounds[b * 4 + 1], f.bounds[b * 4 + 2], f.bounds[b * 4 + 3]];
    for (let k = 0; k < 12; k++) {
      const x = x0 + (x1 - x0) * (random() * 1.2 - 0.1), z = z0 + (z1 - z0) * (random() * 1.2 - 0.1);
      const expected = insideRing(x, z, rings[0]) && !rings.slice(1).some((hole) => insideRing(x, z, hole));
      assert.equal(insideFootprint(f, b, x, z), expected, `building ${b} at ${x},${z}`);
      if (expected) hits++;
    }
  }
  assert.ok(hits > 100, 'the sample lands inside many houses');
  assert.ok(holes > 0, 'some footprints have holes (courtyards)');
});

test('the roof profile carries the stored eaves, peak and ridge as lng/lat', () => {
  const data = buildTile(pbf, tile, { chunks: 4, windows: false, detailed: { region: 'Portugal' } });
  const f = data.footprints;
  const [cx, cy] = data.corner;
  const count = f.buildingStart.length - 1;
  assert.equal(f.pitchMask!.length, count);
  let pitched = 0;
  for (let b = 0; b < count; b++) {
    const o = b * ROOF_STRIDE;
    const roof = roofProfileOf(f, b, cx, cy);
    assert.equal(roof.eaves, f.roofs[o]);
    assert.equal(roof.peak, f.roofs[o + 1]);
    if (f.roofs[o + 6] > 0) {
      // A purpose-built roof may keep its ridge across skins. Require its
      // owner to actually draw that peak in all five geometry variants.
      const permanent = f.pitchMask![b] === 31;
      if (permanent) {
        let visible = 0;
        for (const { buildingRuns: runs, positions, win } of data.chunks) {
          if (!runs) continue;
          for (let i = 0; i < runs.length; i += 2) {
            if (runs[i] !== b) continue;
            for (let v = runs[i - 1] ?? 0; v < runs[i + 1]; v++) {
              if (Math.abs(positions[v*3+1] - roof.peak) < 0.001 && win[v*4+1] < 0) visible |= win[v*4+2];
            }
          }
        }
        assert.equal(visible, 31);
      } else {
        pitched++;
        assert.equal(f.pitchMask![b] & 15, 9);
      }
      assert.deepEqual(roofProfileOf(f, b, cx, cy, 3), roof);
      const deck = roof.eaves - DECK_RECESS;
      const flat = { eaves: deck, peak: deck, half: 0, ridgeA: null, ridgeB: null };
      for (const skin of [1, 2, SOUTHERN]) assert.deepEqual(roofProfileOf(f, b, cx, cy, skin), permanent ? roof : flat);
      assert.deepEqual(roofProfileOf(f, b, cx, cy, 4), (f.pitchMask![b] & 16) ? roof : flat);
      assert.equal(roof.half, f.roofs[o + 6]);
      assert.equal(roof.ridgeA!.x, lngFromMercator(cx + f.roofs[o + 2]));
      assert.equal(roof.ridgeB!.z, latFromMercator(cy - f.roofs[o + 5]));
    } else {
      assert.equal(roof.ridgeA, null);
    }
  }
  assert.ok(pitched > 0);
});
