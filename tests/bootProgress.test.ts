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
  assert.ok(bootProgress('programs') < bootProgress('samples') && bootProgress('samples') < bootProgress('ready'));
  assert.equal(bootProgress('ready'), 1);
  assert.equal(bootProgress('streets', 5), bootProgress('streets', 1));
  assert.equal(bootProgress('terrain', -1), bootProgress('terrain', 0));
});

test('boot covers a full look, a short flight and the landing map moved a tile any way', () => {
  const high = bootReach(1000, 1920, 1080);
  const low = bootReach(-400, 1920, 1080);
  assert.equal(high.full, GROUND_HAZE_M + 1000);
  assert.ok(high.lite > high.full);
  assert.ok(high.lite >= GROUND_HAZE_M + 1000 + FLIGHT_HEADSTART_M);
  assert.equal(high.lite, high.full + FLIGHT_HEADSTART_M);
  assert.ok(low.lite >= low.full + FLIGHT_HEADSTART_M);
  const wide = bootReach(-400, 3840, 1080);
  assert.ok(wide.lite >= Math.hypot(700, 700 * 3840 / 1080) * 1.6 - 1e-6);
  assert.ok(wide.lite < 5000);
  // (a tile's side is 2446 m at the equator and shrinks with the latitude)
  for (const lat of [0, 41, 60]) for (const [w, h] of [[1920, 1080], [3840, 1080]]) {
    const tile = 2446 * Math.cos(lat * Math.PI / 180);
    assert.ok(bootReach(-400, w, h, lat).lite >= 700 * w / h + tile - 1e-6);
  }
  assert.ok(low.full < high.full);
  assert.ok(low.lite >= low.full);
  // what the landing map waits for does not grow with the quality
  const ultra = bootReach(4000, 1920, 1080, 41);
  assert.equal(ultra.map, bootReach(-400, 1920, 1080, 41).map);
  assert.ok(ultra.map >= 700 * 16 / 9 + 2446 * Math.cos(41 * Math.PI / 180) - 1e-6);
  assert.ok(ultra.map < ultra.lite);
});
