import assert from 'node:assert/strict';
import test from 'node:test';
import { GroundContact } from '../src/world3d/map/groundContact.ts';
import { buildRoadSurface } from '../src/world3d/tiles/roadSurface.ts';
import { tileSpan } from '../src/world3d/mercator.ts';

function source(x = 0, base = 0) {
  const footprints = {
    coords: [8,8, 24,8, 24,24, 8,24, 12,12, 12,20, 20,20, 20,12],
    ringStart: [0,4,8], buildingStart: [0,2], heights: [6], bases: [base],
    bounds: [8,8,24,24],
  };
  const roadSurface = buildRoadSurface(Float32Array.from([
    28,0,8, 28,0,24, 32,0,8, 36,6,8, 36,6,24, 40,6,8,
  ]), 9);
  const roadEdges = { positions: [26,0,8, 26,0,24, 27,0.2,8], index: [0,1,2],
    colors: [255,252,0, 255,252,0, 128,252,0] };
  return { group: { position: { x, z: 0 } }, data: { tile: { z: 14 }, buildings: { footprints }, roadSurface, roadEdges } };
}

function at(map, x, z, channel = 0) {
  const { data, width } = map.texture.image;
  const cell = delta => Math.floor(width * (0.5 + delta * map.center.z));
  return data[(cell(z - map.center.y) * width + cell(x - map.center.x)) * 2 + channel];
}

test('soft wall contacts follow courtyard holes, not suspended buildings', () => {
  const map = new GroundContact();
  const tile = source();
  map.update({ x: 16, z: 16 }, 2, 1, [tile]);
  assert.ok(at(map, 8, 16) > at(map, 7, 16) && at(map, 7, 16) > 0);
  assert.ok(at(map, 12, 16) > 210);
  assert.equal(at(map, 16, 16), 0);
  map.update({ x: 10, z: 16 }, 2, 1, [tile]);
  assert.equal(at(map, 8, 16), 0, 'no phantom outline when the eye passes inside');
  map.update({ x: 7.9, z: 16 }, 2, 1, [tile]);
  assert.equal(at(map, 8, 16), 0, 'the near plane can still clip the wall');
  map.update({ x: 10, z: 16 }, 8, 1, [tile]);
  assert.ok(at(map, 8, 16) > 210, 'above the roof the walls are visible again');
  map.update({ x: 16, z: 16 }, 2, 1, [source(0, 3)]);
  assert.equal(at(map, 8, 16), 0);
  assert.ok(at(map, 26, 16, 1) > 160, 'outer pavement edge');
  assert.ok(at(map, 28, 16, 1) > 160, 'road edge');
  assert.equal(at(map, 36, 16, 1), 0, 'bridge leaves ground untouched');
});

test('contact is fixed across camera travel, tile joins, unloading and origin changes', () => {
  const map = new GroundContact(), tile = source(), far = source(1000);
  const eye = { x: 16, z: 16 };
  map.update(eye, 2, 1, [tile]);
  const value = at(map, 8, 16), version = map.texture.version;
  map.update({ x: 14, z: 17 }, 2, 1, [tile, far]);
  assert.equal(map.texture.version, version);
  map.update({ x: 26, z: 16 }, 2, 1, [tile]);
  assert.ok(map.texture.version > version);
  assert.equal(at(map, 8, 16), value);
  tile.group.position.x -= 8;
  map.invalidate();
  map.update({ x: 18, z: 16 }, 2, 1, [tile]);
  assert.equal(at(map, 0, 16), value);
  map.update(eye, 2, 1, []);
  assert.equal(at(map, 0, 16), 0);
  const west = source(-tileSpan(14)), east = source();
  for (const tile of [west, east]) {
    const fp = tile.data.buildings.footprints;
    const lo = tile === west ? tileSpan(14) - 8 : 0;
    fp.coords = [lo,8, lo+8,8, lo+8,24, lo,24];
    fp.bounds = [lo,8,lo+8,24];
    fp.buildingStart = [0,1];
  }
  map.update(eye, 2, 1, [west, east]);
  assert.equal(at(map, 0, 16), 0, 'no phantom wall at the clipped ring closure');
  assert.equal(at(map, -0.5, 8), at(map, 0.5, 8));
  map.update(eye, 70, 1, [east]);
  assert.equal(map.center.z, 0);
});

test('moved on with the drive, the patch is the same as drawn anew', () => {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const coords = [], ringStart = [0], buildingStart = [0], heights = [], bases = [], bounds = [];
  for (let b = 0; b < 160; b++) {
    const x = 20 + random() * 460, z = 20 + random() * 460, w = 4 + random() * 20, d = 4 + random() * 20, skew = random() * 6;
    coords.push(x, z, x + w, z + skew, x + w - skew, z + d, x, z + d);
    ringStart.push(coords.length / 2); buildingStart.push(b + 1); heights.push(9); bases.push(0); bounds.push(x, z, x + w, z + d);
  }
  const tile = source();
  tile.data.buildings.footprints = { coords, ringStart, buildingStart, heights, bases, bounds };
  const moving = new GroundContact();
  let shaded = 0;
  for (let i = 0; i < 40; i++) {
    moving.update({ x: 90 + i * 8, z: 100 + i * 5 + Math.sin(i / 5) * 40 }, 20, 1, [tile]);
    const anew = new GroundContact();
    anew.update({ x: moving.center.x, z: moving.center.y }, 20, 1, [tile]);
    assert.deepEqual(moving.texture.image.data, anew.texture.image.data, `step ${i}`);
    shaded += anew.texture.image.data.some(value => value > 100) ? 1 : 0;
  }
  assert.ok(shaded > 30);
});
