import assert from 'node:assert/strict';
import test from 'node:test';
import { bootProgress } from '../src/game/world/bootProgress.ts';
import { bootReach, GROUND_HAZE_M, FLIGHT_HEADSTART_M } from '../src/world3d/tiles/tilePlan.ts';

test('the loading bar advances through boot and does not skip backward inside a stage', () => {
  assert.equal(bootProgress('engine'), 0.04);
  assert.ok(bootProgress('placing') > bootProgress('engine'));
  assert.ok(bootProgress('terrain', 0) > bootProgress('placing'));
  assert.ok(bootProgress('terrain', 1) > bootProgress('terrain', 0));
  assert.ok(bootProgress('streets', 0) > bootProgress('chase'));
  assert.ok(bootProgress('streets', 0.5) > bootProgress('streets', 0));
  assert.ok(bootProgress('streets', 1) < bootProgress('block'));
  assert.ok(bootProgress('blocks') < bootProgress('settle', 0));
  assert.ok(bootProgress('settle', 1) < bootProgress('programs'));
  assert.ok(bootProgress('models') < bootProgress('ready'));
  assert.equal(bootProgress('ready'), 1);
  assert.equal(bootProgress('streets', 5), bootProgress('streets', 1));
  assert.equal(bootProgress('terrain', -1), bootProgress('terrain', 0));
});

test('boot covers a full look, initial map zoom and a short flight without a speculative diagonal pan', () => {
  const high = bootReach(1000, 1920, 1080);
  const low = bootReach(-400, 1920, 1080);
  assert.equal(high.full, GROUND_HAZE_M + 1000);
  assert.ok(high.lite > high.full);
  assert.ok(high.lite >= GROUND_HAZE_M + 1000 + FLIGHT_HEADSTART_M);
  assert.equal(high.lite, high.full + FLIGHT_HEADSTART_M);
  assert.equal(low.lite, low.full + FLIGHT_HEADSTART_M);
  const wide = bootReach(-400, 3840, 1080);
  assert.ok(wide.lite >= Math.hypot(700, 700 * 3840 / 1080) * 1.6 - 1e-6);
  assert.ok(wide.lite < 4200);
  assert.ok(low.full < high.full);
  assert.ok(low.lite >= low.full);
});
