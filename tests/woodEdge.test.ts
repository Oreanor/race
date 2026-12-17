import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featherBands } from '../src/world3d/tiles/groundVector.ts';

type Pt = [number, number];
const square = (x0: number, z0: number, x1: number, z1: number): Pt[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
/** the bands' fade at a point, or null when no band covers it */
function fadeAt(bands: ReturnType<typeof featherBands>, x: number, z: number) {
  let best: number | null = null;
  for (const { band, fade } of bands) {
    let inside = false;
    for (let i = 0, j = band.length - 1; i < band.length; j = i++) {
      const [xi, zi] = band[i], [xj, zj] = band[j];
      if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
    }
    if (inside) best = Math.min(best ?? Infinity, fade(x, z));
  }
  return best;
}

test('a wood fades out past its outline, either way round the outline is wound', () => {
  for (const ring of [square(100, 100, 200, 200), square(100, 100, 200, 200).reverse()]) {
    const bands = featherBands([ring], 10, 1000);
    assert.equal(fadeAt(bands, 150, 150), null, 'nothing over the wood itself');
    assert.ok(Math.abs(fadeAt(bands, 95, 150)! - 0.5) < 1e-9, 'halfway out on the left');
    assert.ok(Math.abs(fadeAt(bands, 150, 207)! - 0.7) < 1e-9, 'further out below');
    assert.equal(fadeAt(bands, 150, 215), null, 'nothing past the band');
    // the corner is rounded: a point out on the diagonal fades by its distance to the corner
    assert.ok(Math.abs(fadeAt(bands, 204, 204)! - Math.hypot(4, 4) / 10) < 1e-9);
    assert.equal(fadeAt(bands, 208, 208), null);
  }
});

test('a clearing inside a wood gets the soft edge on its own side', () => {
  const bands = featherBands([square(0, 0, 500, 500), square(200, 200, 300, 300)], 10, 1000);
  assert.ok(Math.abs(fadeAt(bands, 250, 205)! - 0.5) < 1e-9, 'into the clearing');
  assert.equal(fadeAt(bands, 250, 195), null, 'not back over the wood');
});

test('no soft edge along the tile border, where the next tile carries the wood on', () => {
  const bands = featherBands([[[-5, -5], [300, -5], [300, 400], [-5, 400]]], 10, 1000);
  assert.equal(fadeAt(bands, -10, 100), null, 'the clipped edge past the left border');
  assert.equal(fadeAt(bands, 100, -8), null, 'the clipped edge past the top border');
  assert.ok(fadeAt(bands, 305, 100)! > 0, 'the real edge inside the tile');
  const flush = featherBands([square(0, 0, 300, 1000)], 10, 1000);
  assert.equal(fadeAt(flush, 150, 1005), null, 'an edge lying on the border');
  assert.ok(fadeAt(flush, 305, 500)! > 0);
});

test('a real edge just past the border still fades into the tile', () => {
  // the wood stands over the left border, its slanting edge 3 to 5 m out: the next tile's band stops at the border
  const bands = featherBands([[[-60, 0], [-3, 0], [-5, 400], [-60, 400]]], 10, 1000);
  assert.ok(Math.abs(fadeAt(bands, 2, 200)! - 0.6) < 1e-2);
  assert.equal(fadeAt(bands, -65, 200), null, 'the cut on its far side');
});

test('in an inner corner the two bands meet along the bisector and do not lie over each other', () => {
  // an L: its inner corner at (100, 100), the outside there to the right and below
  const ring: Pt[] = [[0, 0], [200, 0], [200, 100], [100, 100], [100, 200], [0, 200]];
  for (const turned of [ring, [...ring].reverse()]) {
    const bands = featherBands([turned], 10, 1000);
    const over = (x: number, z: number) => bands.filter(({ band }) => {
      let inside = false;
      for (let i = 0, j = band.length - 1; i < band.length; j = i++) {
        const [xi, zi] = band[i], [xj, zj] = band[j];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
      }
      return inside;
    });
    for (const [x, z, fade] of [[105, 108, 0.5], [108, 105, 0.5], [103, 103.5, 0.3]] as const) {
      const hits = over(x, z);
      assert.equal(hits.length, 1, `one band at ${x}, ${z}`);
      assert.ok(Math.abs(hits[0].fade(x, z) - fade) < 1e-9, `fade at ${x}, ${z}`);
    }
  }
});
