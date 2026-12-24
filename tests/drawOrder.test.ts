import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILDING_ORDER_MAX, chunkOrder, tileBuildingOrder } from '../src/world3d/map/drawOrder.ts';

test('building chunks of nearer tiles draw first, between the ground (below 0) and the decals (1)', () => {
  let last = -1;
  for (const d of [0, 1, 50, 900, 1900, 3600, 8000, 1e6]) {
    const order = tileBuildingOrder(d);
    assert.ok(order > last, `order grows with distance at ${d} m`);
    assert.ok(order >= 0 && order <= BUILDING_ORDER_MAX && order < 1);
    last = order;
  }
  assert.equal(tileBuildingOrder(-5), 0);
  assert.equal(tileBuildingOrder(Number.NaN), 0);
});

test('two tiles a few metres apart in distance still get their own order', () => {
  assert.notEqual(tileBuildingOrder(1873), tileBuildingOrder(1874));
});

test('within a tile the nearer chunk draws first, and no chunk leaves its tile for the next one', () => {
  const near = tileBuildingOrder(3900), next = tileBuildingOrder(3901);
  assert.ok(chunkOrder(near, 10) < chunkOrder(near, 11));
  assert.ok(chunkOrder(near, 6000) < chunkOrder(next, 0));
  assert.ok(chunkOrder(tileBuildingOrder(1e6), Infinity) < 0.5);
});
