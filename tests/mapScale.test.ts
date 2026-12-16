import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapScaleBar, niceScaleMeters } from '../src/game/hud/mapScale.ts';

test('scale snaps down to 1, 2.5, 5 and their decades', () => {
  assert.equal(niceScaleMeters(1), 1);
  assert.equal(niceScaleMeters(2.4), 1);
  assert.equal(niceScaleMeters(2.5), 2.5);
  assert.equal(niceScaleMeters(4.9), 2.5);
  assert.equal(niceScaleMeters(5), 5);
  assert.equal(niceScaleMeters(9), 5);
  assert.equal(niceScaleMeters(10), 10);
  assert.equal(niceScaleMeters(24), 10);
  assert.equal(niceScaleMeters(25), 25);
  assert.equal(niceScaleMeters(49), 25);
  assert.equal(niceScaleMeters(50), 50);
  assert.equal(niceScaleMeters(99), 50);
  assert.equal(niceScaleMeters(2500), 2500);
  assert.equal(niceScaleMeters(2499), 1000);
});

test('bar stays within the max width and stretches toward a round length', () => {
  const maxPx = 104;
  const { meters, widthPx } = mapScaleBar(2, maxPx);
  assert.equal(meters, 100);
  assert.ok(widthPx <= maxPx);
  assert.equal(widthPx, 50);

  const tight = mapScaleBar(0.025, maxPx);
  assert.equal(tight.meters, 2.5);
  assert.ok(tight.widthPx <= maxPx);
  assert.ok(tight.widthPx > maxPx * 0.9);

  const wide = mapScaleBar(3, maxPx);
  assert.equal(wide.meters, 250);
  assert.ok(wide.widthPx < 90);
});
