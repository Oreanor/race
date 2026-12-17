import assert from 'node:assert/strict';
import { test } from 'node:test';
import { metersBetween } from '../src/game/meters.ts';
import { NearIndex } from '../src/game/nearIndex.ts';
import type { Position } from '../src/game/VehicleController.ts';

test('the place index answers as measuring against every place does, at any latitude', () => {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const [lng, lat] of [[-73.98, 40.76], [37.6, 55.75], [0, 0], [-0.0001, -0.0001], [25.7, 71.1], [179.999, -54.8]]) {
    const spot = (): Position => [lng + (random() - 0.5) * 0.012, lat + (random() - 0.5) * 0.006];
    const places = Array.from({ length: 250 }, spot), index = new NearIndex(places);
    let close = 0;
    for (let i = 0; i < 600; i++) {
      const at = spot(), meters = [25, 35, 40][i % 3];
      const expected = places.some((place) => metersBetween(place, at) < meters);
      assert.equal(index.has(at, meters), expected, `${at} within ${meters}`);
      close += Number(expected);
    }
    assert.ok(close > 20 && close < 580, `${close} of 600`);
  }
});
