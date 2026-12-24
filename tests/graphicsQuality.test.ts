import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_QUALITY, QUALITY_VERSION, savedQuality, graphicsQuality } from '../src/game/graphicsQuality.ts';
import { bootReach } from '../src/world3d/tiles/tilePlan.ts';

test('the previous High stays at its current cost on first load and the new High survives reload', () => {
  assert.equal(DEFAULT_QUALITY, 'medium');
  assert.equal(savedQuality('high', undefined), 'medium');
  assert.equal(savedQuality('medium', undefined), 'medium');
  assert.equal(savedQuality('low', undefined), 'low');
  assert.equal(savedQuality('ultra', undefined), 'medium');
  for (const quality of ['low', 'medium', 'high', 'ultra']) assert.equal(savedQuality(quality, QUALITY_VERSION), quality);
});

test('High extends the desktop view with extra sampling, while Medium retains the old High settings', () => {
  const medium = graphicsQuality('medium', 2);
  assert.equal(medium.pixelRatio, 1.25);
  assert.equal(medium.bloom, true);
  assert.equal(medium.precise, true);
  assert.equal(medium.shadows, 'soft');
  assert.equal(medium.reach, 1000);
  assert.equal(medium.anisotropy, 4);
  assert.equal(medium.lodScale, 1);
  assert.equal(medium.facadeRelief, 180);
  assert.equal(medium.mappingScale, 1);
  assert.equal(medium.particleScale, 1);
  assert.equal(medium.bloomDivisor, 4);
  assert.equal(medium.shadow.wide.size, 3072);
  assert.equal(graphicsQuality('medium', 1).pixelRatio, 1);
  assert.equal(graphicsQuality('low', 1).pixelRatio, 0.85);
  assert.equal(graphicsQuality('low', 1).lodScale, 1);
  const high = graphicsQuality('high', 1);
  assert.equal(high.pixelRatio, 1.25);
  assert.equal(graphicsQuality('high', 2).pixelRatio, 1.5);
  assert.equal(high.anisotropy, 16);
  assert.equal(high.reach, 2200);
  assert.equal(high.lodScale, 2);
  assert.equal(bootReach(high.reach, 1920, 1080).full, 3800);
});

test('Ultra is a heavier desktop preset and stays visual-only', () => {
  const ultra = graphicsQuality('ultra', 1);
  const high = graphicsQuality('high', 1);
  const medium = graphicsQuality('medium', 1);
  // the budget goes into effects: more pixels than this only pushed the frame down the ladder
  assert.equal(ultra.pixelRatio, 1.5);
  assert.equal(graphicsQuality('ultra', 2).pixelRatio, 2);
  assert.equal(graphicsQuality('ultra', 3).pixelRatio, 2);
  assert.equal(ultra.reach, 4000);
  assert.equal(ultra.lodScale, 3.5);
  assert.equal(ultra.bloomDivisor, 2);
  assert.equal(ultra.shadow.taps, 8);
  assert.equal(ultra.shadow.wide.size, 8192);
  assert.ok(ultra.reach > high.reach && high.reach > medium.reach);
  assert.ok(ultra.lodScale > high.lodScale && high.lodScale > medium.lodScale);
  assert.equal(bootReach(ultra.reach, 1920, 1080).full, 5600);
});

test('the rich effects are off on Low and Medium and grow from High to Ultra', () => {
  for (const quality of ['low', 'medium'] as const) {
    assert.deepEqual(graphicsQuality(quality, 1).rich, {
      mirrorSteps: 0, occlusion: 0, shafts: false, glowLevels: 0, worldGlows: 4,
      groundCover: { radius: 0, density: 0 }, trim: { reach: 0, parts: 0 }, blast: 0, crumble: { hit: 0, total: 0 },
    });
  }
  const high = graphicsQuality('high', 1).rich, ultra = graphicsQuality('ultra', 1).rich;
  assert.ok(high.mirrorSteps > 0 && ultra.mirrorSteps > high.mirrorSteps);
  assert.ok(high.occlusion > 0 && ultra.occlusion > high.occlusion);
  assert.ok(high.groundCover.radius > 0 && ultra.groundCover.radius > high.groundCover.radius);
  assert.ok(high.trim.reach > 0 && ultra.trim.reach > high.trim.reach);
  assert.ok(high.blast === 1 && ultra.blast === 2);
  assert.ok(high.crumble.hit > 0 && ultra.crumble.hit > high.crumble.hit && ultra.crumble.total > high.crumble.total);
});

test('High and Ultra are drawn whole; Low and Medium may thin a slow frame', () => {
  assert.deepEqual((['low', 'medium', 'high', 'ultra'] as const).map(q => graphicsQuality(q, 1).whole), [false, false, true, true]);
  // (High smooths its edges in the last pass: four samples a pixel cost it more than all its effects)
  assert.deepEqual((['low', 'medium', 'high', 'ultra'] as const).map(q => graphicsQuality(q, 1).multisample), [true, true, false, true]);
  assert.deepEqual((['low', 'medium', 'high', 'ultra'] as const).map(q => graphicsQuality(q, 1).clutterAloft), [false, false, false, true]);
});
