import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_QUALITY, QUALITY_VERSION, savedQuality, graphicsQuality } from '../src/game/graphicsQuality.ts';
import { bootReach } from '../src/world3d/tiles/tilePlan.ts';

test('the previous High stays at its current cost on first load and the new High survives reload', () => {
  assert.equal(DEFAULT_QUALITY, 'medium');
  assert.equal(savedQuality('high', undefined), 'medium');
  assert.equal(savedQuality('medium', undefined), 'medium');
  assert.equal(savedQuality('low', undefined), 'low');
  assert.equal(savedQuality('ultra', QUALITY_VERSION), 'medium');
  for (const quality of ['low','medium','high']) assert.equal(savedQuality(quality, QUALITY_VERSION), quality);
});

test('High extends the desktop view with extra sampling, while Medium retains the old High settings', () => {
  assert.deepEqual(graphicsQuality('medium', 2), {
    pixelRatio: 1.25, bloom: true, precise: true, shadows: 'soft', reach: 1000, anisotropy: 4,
  });
  assert.equal(graphicsQuality('medium', 1).pixelRatio, 1);
  assert.equal(graphicsQuality('low', 1).pixelRatio, 0.85);
  const high = graphicsQuality('high', 1);
  assert.equal(high.pixelRatio, 1.15);
  assert.equal(graphicsQuality('high', 2).pixelRatio, 1.5);
  assert.equal(high.anisotropy, 16);
  assert.equal(bootReach(high.reach, 1920, 1080).full, 3350);
});
