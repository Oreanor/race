import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { VectorTile } from '@mapbox/vector-tile';
import { hashSeed } from '../src/game/buildings/BuildingStyles.ts';
import { clusterBuildingStyleKeys } from '../src/game/buildings/buildingStyleCluster.ts';
import { mercatorX, mercatorY, type LngLat } from '../src/world3d/mercator.ts';
import { cityDistricts } from '../src/world3d/tiles/cityDistricts.ts';
import { buildTile, transferables } from '../src/world3d/tiles/buildTile.ts';
import { installFacadeIndex, selectFacadeSkin } from '../src/world3d/map/facadeIndex.ts';
import { roofProfileOf } from '../src/world3d/map/footprintQuery.ts';

test('the old quarter, eclectic centre and coherent outer districts survive different latitudes', () => {
  for (const center of [[-8.42922, 40.20805], [-73.98548, 40.75803], [0, 0], [24.938, 60.17]] as LngLat[]) {
    const sample = cityDistricts(center), scale = Math.cos(center[1] * Math.PI / 180);
    const at = (x: number, y: number) => sample(mercatorX(center[0]) + x / scale,
      mercatorY(center[1]) + y / scale, 11, hashSeed(x + ',' + y));
    const counters = () => ({ n: 0, historic: 0, modern: 0, same: 0, taller: 0, styles: new Set<number>() });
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
      if (house.floors) zone.taller++;
    }
    assert.ok(old.n > 25 && old.historic > .86 * old.n && old.taller === 0);
    assert.ok(central.historic > .42 * central.n && central.styles.size === 4 && central.same < .57 * central.n);
    assert.ok(outer.modern > .73 * outer.n && outer.same > .72 * outer.n && outer.same < .97 * outer.n);
    assert.ok(outer.taller > .25 * outer.n && central.taller > 0 && central.taller < .14 * central.n);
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

function neighbourhood(measured = false, attached = false) {
  const vt = Object.create(VectorTile.prototype) as VectorTile;
  vt.layers = { building: { extent: 4096, length: attached ? 450 : 225, feature: (i: number) => {
    const lot = i % 225;
    const x = 80 + lot % 15 * 254, y = 80 + Math.floor(lot / 15) * 254;
    // A taller neighbour shares only a fragment of the long wall. Its
    // endpoints and midpoint are different, so it has its own style key.
    if (i >= 225) return {
      type: 3, properties: { height: 22 },
      loadGeometry: () => [[[40, 3], [70, 3], [70, 25], [40, 25], [40, 3]].map(([u, v]) => ({ x: x + u, y: y + v }))],
    };
    return {
      type: 3, properties: measured ? { height: 11 } : { render_height: 11 },
      loadGeometry: () => [[{ x, y }, { x: x + 40, y }, { x: x + 40, y: y + 34 }, { x, y: y + 34 }, { x, y }]],
    };
  } } } as unknown as VectorTile['layers'];
  return vt;
}

test('a switchable roof keeps its pitch while the low end wall meets the slope', () => {
  const tile = { z: 14, x: 7808, y: 6190 };
  const options = { chunks: 1, windows: false, detailed: { region: 'Portugal' },
    terrain: { grid: 1, heights: Float32Array.of(0, 320, 0, 320) },
    cityCenter: [-8.52, 40.206] as LngLat };
  const c = buildTile(neighbourhood(), tile, { ...options, facadeSkin: 4 }).chunks[0];
  const ref = buildTile(neighbourhood(), tile, { ...options, facadeSkin: 1 }).chunks[0];
  let low = 0;
  for (const q of c.wallQuads) {
    const w = q * 4, y = (q + 2) * 3 + 1;
    const added = c.win[w + 1] - ref.win[w + 1];
    if (!added || c.normals[q * 3] > -120) continue;
    low++;
    const step = c.win[w + 3];
    assert.ok(Math.abs(c.positions[y] - ref.positions[y] - added * step) < 1e-5);
    assert.ok(Math.abs(c.winSize[w + 2] * step) < 1, 'first row starts within a metre of the pavement');
  }
  assert.ok(low > 20);
});

test('mixed storeys share the original mesh, windows, props and collision roof and switch back exactly', () => {
  const tile = { z: 14, x: 7808, y: 6190 };
  const options = { chunks: 1, windows: false, detailed: { region: 'Portugal' },
    facadeSkin: 4, cityCenter: [-8.52, 40.206] as LngLat };
  const initial = buildTile(neighbourhood(), tile, options);
  const mixed = structuredClone(initial, { transfer: transferables(initial) });
  const pure = buildTile(neighbourhood(), tile, { ...options, facadeSkin: 1 });
  assert.equal(buildTile(neighbourhood(true), tile, options).footprints.mixedRise, undefined);
  assert.equal(buildTile(neighbourhood(false, true), tile, options).footprints.mixedRise, undefined);
  const f = mixed.footprints, c = mixed.chunks[0], ref = pure.chunks[0];
  assert.ok(f.mixedRise && f.mixedRise.filter(x => x > 0).length > 20);
  assert.equal(c.positions.length, ref.positions.length);
  assert.deepEqual(c.index, ref.index);
  assert.deepEqual(c.style, ref.style);
  assert.equal(initial.chunks[0].mixedHeights!.positions.byteLength, 0);
  for (let b = 0; b < f.mixedRise.length; b++) {
    if (!f.mixedRise[b]) continue;
    const rise = f.mixedRise[b];
    const roof = roofProfileOf(f, b, 0, 0, 4), original = roofProfileOf(f, b, 0, 0, 1);
    assert.equal(roof.half, 0);
    assert.ok(Math.abs(roof.peak - original.peak - rise) < 1e-5);
  }
  let raisedProps = 0;
  for (const set of Object.values(mixed.accents)) {
    if (!set.skinMask) continue;
    for (let i = 0; i < set.count; i++) {
      if (set.skinMask[i] !== 16) continue;
      const x = set.matrices[16 * i + 12], z = set.matrices[16 * i + 14];
      const b = f.mixedRise.findIndex((rise, b) => rise > 0 && x >= f.bounds[4 * b] && x <= f.bounds[4 * b + 2]
        && z >= f.bounds[4 * b + 1] && z <= f.bounds[4 * b + 3]);
      assert.ok(b >= 0);
      const deck = roofProfileOf(f, b, 0, 0, 4).peak;
      assert.ok(Math.abs(set.matrices[16 * i + 13] - deck) < 2);
      raisedProps++;
    }
  }
  assert.ok(raisedProps > 5);
  let added = 0;
  for (const q of c.wallQuads) {
    const w = q * 4, y = (q + 2) * 3 + 1;
    const rows = c.win[w + 1] - ref.win[w + 1];
    if (rows === 0) continue;
    assert.ok(rows > 0 && rows <= 7 && Number.isInteger(rows));
    assert.ok(c.style[q * 3] === 1 || c.style[q * 3] === 2);
    assert.ok(Math.abs(c.positions[y] - ref.positions[y] - rows * c.win[w + 3]) < 1e-5);
    assert.ok(Math.abs(c.facade[y] - ref.facade[y] - rows) < 1e-5);
    assert.equal(c.positions[q * 3 + 1], ref.positions[q * 3 + 1]);
    added++;
  }
  assert.equal(added, f.mixedRise.filter(x => x > 0).length * 4);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(c.positions, 3));
  geometry.setAttribute('aWin', new THREE.BufferAttribute(c.win, 4));
  geometry.setAttribute('aFacade', new THREE.BufferAttribute(c.facade, 3));
  const top = c.positions.slice();
  installFacadeIndex(geometry, c, 2); // settings changed in flight
  for (const skin of [2, 4, 4, 1, 0, 4, 3]) {
    selectFacadeSkin(geometry, skin);
    assert.deepEqual(c.positions, skin === 4 ? top : ref.positions);
    if (skin !== 4) {
      assert.deepEqual(c.win, ref.win);
      assert.deepEqual(c.facade, ref.facade);
    }
  }
});
