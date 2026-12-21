import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { MapFeature } from '../src/game/WaterCollisionController.ts';
import { latFromMercator, lngFromMercator } from '../src/world3d/mercator.ts';
import { plantCourts, type Approach, type Scatter } from '../src/world3d/tiles/courtyards.ts';
import { planStreets } from '../src/world3d/tiles/streetscape.ts';
import { doorSteps } from '../src/world3d/tiles/doorSteps.ts';

const xy = (x: number, z: number) => [lngFromMercator(x), latFromMercator(-z)];
const line = (z: number, cls = 'path', subclass = 'footway') => ({
  properties: { class: cls, subclass }, geometry: { type: 'LineString', coordinates: [xy(10, z), xy(90, z)] },
});
const area = (cls: string, z: number) => ({
  properties: { class: cls }, geometry: { type: 'Polygon', coordinates: [
    [xy(30, z), xy(70, z), xy(70, z+2), xy(30, z+2), xy(30, z)],
  ] },
});
const door = { x: 50, z: 50, nx: 0, nz: 1, mask: 27, width: 1.5 };
const sidewalk = {
  positions: new Float32Array([40,.18,59, 60,.18,59, 60,0,58]),
  colors: new Uint8Array([128,252,0, 128,252,0, 255,252,0]),
  index: new Uint16Array([0,1,2]), ground: new Float32Array(3),
};
function plan(features: Record<string, MapFeature[]> = {}, doors: Approach[] = [door], start = 18, slope = 0) {
  const streets = planStreets([0, 0], 512, 1, features);
  const plants: Scatter[] = Array.from({ length: 24 }, (_, i) => ({
    id: i < 9 ? 'oak' : 'boxwood', x: start + (i % 5) * 16, z: i % 2 ? 20 : 100, yaw: 0, seed: i / 24, size: 1,
  }));
  const walks: number[][] = [], beds: number[][] = [];
  plantCourts({ doors, sidewalks: sidewalk, height: (_, z) => slope * z,
    walk: (a, b, half, mask) => walks.push([...a, ...b, half, mask]),
    lawn: (x, z) => beds.push([x, z]),
  }, streets, 1, plants);
  return { plants, walks, beds };
}

test('a court reuses a local tree and a low hedge, keeping the whole approach clear', () => {
  const result = plan({ building: [area('apartments', 48)] });
  assert.deepEqual(result, plan({ building: [area('apartments', 48)] }));
  assert.deepEqual(result.walks, [[50,50,50,59,.75,27]]);
  assert.equal(result.beds.length, 1);
  const moved = result.plants.filter(p => p.z > 40 && p.z < 60);
  assert.equal(moved.length, 3);
  assert.equal(moved.filter(p => p.long).length, 2);
  assert.ok(moved.every(p => Math.abs(p.x - 50) > 3 && p.z > 54 && p.z < 56));
  assert.equal(result.plants.filter(p => p.size).length, 23);
  assert.equal(plan({}, [door], 300).beds.length, 0, 'no transfer across a rendering cell');
  assert.equal(plan({}, [door], 100).beds.length, 0, 'a distant grove in the same cell stays compact');
  assert.equal(plan({}, [{ ...door, mask: 0 }]).walks.length, 0);
});

test('courts leave the drive, rails, streams, parking and narrow alleys clear', () => {
  const obstacles: Record<string, MapFeature[]>[] = [
    { transportation: [line(54, 'service', 'driveway')] },
    { transportation: [line(54, 'rail', 'rail')] },
    { waterway: [line(54, 'stream', '')] }, { water: [area('lake', 54)] },
    { landuse: [area('parking', 54)] }, { building: [area('apartments', 57)] },
  ];
  for (const features of obstacles) {
    const result = plan(features);
    assert.deepEqual(result.beds, []);
    assert.deepEqual(result.walks, []);
  }
  const hill = plan({}, [door], 18, .25);
  assert.deepEqual(hill.walks, []);
  assert.deepEqual(hill.beds, []);
  const path = plan({ transportation: [line(54)] });
  assert.equal(path.beds.length, 0);
  assert.ok(path.walks[0][3] > 53 && path.walks[0][3] < 54);
});

test('garage bays and alternate-skin entrances reserve space with or without steps', () => {
  let garages = 0;
  doorSteps({ rgb: [105,121,164], nx: 0, nz: 127, style: [1,.3,12], cols: 4, colW: 3,
    rowStep: 3.5, foot0: 0, u0: 0, u1: 4, slope: 0, display: 'workshop', garage: () => garages++ });
  assert.equal(garages, 1);
  const result = plan({}, [door, { ...door, x: 45, mask: 0, width: 4 }, { ...door, x: 55, mask: 8 }]);
  assert.deepEqual(result.beds, []);
  assert.equal(result.walks.length, 1);
});
