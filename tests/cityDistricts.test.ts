import test from 'node:test';
import assert from 'node:assert/strict';
import { VectorTile } from '@mapbox/vector-tile';
import { keySeed } from '../src/world3d/map/sharedRandom.ts';
import { clusterBuildingStyleKeys } from '../src/game/buildings/buildingStyleCluster.ts';
import { mercatorX, mercatorY, type LngLat } from '../src/world3d/mercator.ts';
import { cityDistricts } from '../src/world3d/tiles/cityDistricts.ts';
import { buildTile } from '../src/world3d/tiles/buildTile.ts';
import { roofProfileOf } from '../src/world3d/map/footprintQuery.ts';

test('the old quarter, eclectic centre and coherent outer districts survive different latitudes', () => {
  for (const center of [[-8.42922, 40.20805], [-73.98548, 40.75803], [0, 0], [24.938, 60.17]] as LngLat[]) {
    const sample = cityDistricts(center), scale = Math.cos(center[1] * Math.PI / 180);
    const at = (x: number, y: number) => sample(mercatorX(center[0]) + x / scale,
      mercatorY(center[1]) + y / scale, 11, keySeed(x + ',' + y));
    const counters = () => ({ n: 0, historic: 0, modern: 0, same: 0, styles: new Set<number>() });
    const old = counters(), central = counters(), outer = counters();
    for (let x = -4500; x <= 4500; x += 50) for (let y = -4500; y <= 4500; y += 50) {
      const house = at(x, y), r = Math.hypot(x, y);
      const zone = house.historic > .88 ? old : r < 760 && house.historic < .1 ? central : r > 3800 ? outer : null;
      if (!zone) continue;
      zone.n++;
      zone.styles.add(house.style);
      if (house.style === 0 || house.style === 3) zone.historic++;
      else zone.modern++;
      if (at(x + 30, y).style === house.style) zone.same++;
    }
    assert.ok(old.n > 25 && old.historic > .86 * old.n);
    assert.ok(central.historic > .42 * central.n && central.styles.size === 4 && central.same < .57 * central.n);
    assert.ok(outer.modern > .73 * outer.n && outer.same > .72 * outer.n && outer.same < .97 * outer.n);
  }
});

test('overlapping bounding boxes cannot join a street of separate diagonal houses', () => {
  const parts = [0, 12, 24].map((x, i) => ({
    ring: [[x, 0], [x + 20, 20], [x + 15, 25], [x - 5, 5]].map(([x, y]) => ({ x, y })),
    styleKey: String(i), id: String(i), area: 200, height: 10,
  }));
  const keys = clusterBuildingStyleKeys(parts, { pxToMeters: 1, proximityM: 0 });
  assert.equal(new Set(keys.values()).size, 3);
});

function neighbourhood() {
  const vt = Object.create(VectorTile.prototype) as VectorTile;
  vt.layers = { building: { extent: 4096, length: 225, feature: (lot: number) => {
    const x = 80 + lot % 15 * 254, y = 80 + Math.floor(lot / 15) * 254;
    return {
      type: 3, properties: { render_height: 11 },
      loadGeometry: () => [[{ x, y }, { x: x + 40, y }, { x: x + 40, y: y + 34 }, { x, y: y + 34 }, { x, y }]],
    };
  } } } as unknown as VectorTile['layers'];
  return vt;
}

test('the mixed city keeps every house at its mapped height', () => {
  // Outskirts of a city: the districts once added storeys to modern lots here.
  const tile = { z: 14, x: 7808, y: 6190 };
  const options = { chunks: 1, windows: false, detailed: { region: 'Portugal' }, cityCenter: [-8.52, 40.206] as LngLat };
  const mixed = buildTile(neighbourhood(), tile, { ...options, facadeSkin: 4 });
  const pure = buildTile(neighbourhood(), tile, { ...options, facadeSkin: 1 });
  assert.equal(mixed.footprints.heights.length, 225);
  assert.deepEqual(mixed.footprints.heights, pure.footprints.heights);
  assert.deepEqual(mixed.chunks[0].positions, pure.chunks[0].positions);
  for (let b = 0; b < 225; b++) {
    const roof = roofProfileOf(mixed.footprints, b, 0, 0, 4);
    assert.ok(roof.peak < 11 + 4, 'no roof stands storeys above the map');
  }
});
