import assert from 'node:assert/strict';
import test from 'node:test';
import { openBuildingPassages } from '../src/world3d/tiles/buildingPassages.ts';

// a mock tile layer: features with a type, properties and geometry in tile units (extent 4096)
const layer = (features: { type: number; properties: Record<string, unknown>; geometry: { x: number; y: number }[][] }[]) => ({
  extent: 4096, length: features.length,
  feature: (i: number) => ({ type: features[i].type, properties: { ...features[i].properties }, loadGeometry: () => features[i].geometry }),
});
const square = (x: number, y: number, s: number) => [[{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }, { x, y }]];
const line = (x0: number, y0: number, x1: number, y1: number) => [[{ x: x0, y: y0 }, { x: x1, y: y1 }]];

test('a short road under a building is a street; real tunnels stay tunnels', () => {
  // 4096 units across a 1000 m tile: ~4.1 units a metre; a 40 m house at (1000, 1000)
  const roads = layer([
    { type: 2, properties: { class: 'service', brunnel: 'tunnel' }, geometry: line(980, 1080, 1200, 1080) }, // ~54 m, through the house
    { type: 2, properties: { class: 'minor', brunnel: 'tunnel', layer: -1 }, geometry: line(980, 1100, 1200, 1100) }, // underground
    { type: 2, properties: { class: 'primary', brunnel: 'tunnel' }, geometry: line(900, 1080, 2500, 1080) }, // 390 m: a real tunnel
    { type: 2, properties: { class: 'service', brunnel: 'tunnel' }, geometry: line(3000, 3000, 3100, 3000) }, // under no house
    { type: 2, properties: { class: 'minor' }, geometry: line(0, 0, 100, 0) },
    // the streets on both sides of the passage, and one up to the garage ramp
    { type: 2, properties: { class: 'service' }, geometry: line(700, 1080, 980, 1080) },
    { type: 2, properties: { class: 'service' }, geometry: line(1200, 1080, 1500, 1080) },
    { type: 2, properties: { class: 'service', brunnel: 'tunnel' }, geometry: line(1040, 960, 1040, 1110) }, // ~37 m, ends inside the house: a garage ramp
    { type: 2, properties: { class: 'service' }, geometry: line(1040, 700, 1040, 960) },
  ]);
  const houses = layer([{ type: 3, properties: {}, geometry: square(1000, 1000, 164) }]);
  const vt = { layers: { transportation: roads, building: houses } };
  openBuildingPassages(vt as never, 1000);
  const brunnel = (i: number) => roads.feature(i).properties.brunnel;
  assert.equal(brunnel(0), undefined, 'the passage under the house is a street');
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(i => roads.feature(i).properties.passage), [true, ...Array(5).fill(undefined)]);
  assert.equal(brunnel(1), 'tunnel', 'underground (layer -1) stays a tunnel');
  assert.equal(brunnel(2), 'tunnel', 'a long one is a real tunnel');
  assert.equal(brunnel(3), 'tunnel', 'not under a building');
  assert.equal(roads.feature(4).properties.class, 'minor');
  assert.equal(brunnel(7), 'tunnel', 'a ramp that ends inside the house leads under it: a garage, not a passage');
});

test('merged ways are judged part by part; a footway under a house opens even if it stops short', () => {
  const roads = layer([
    // a service road in two parts, each through its own house, with streets at all four ends
    { type: 2, properties: { class: 'service', brunnel: 'tunnel' }, geometry: [...line(980, 1080, 1200, 1080), ...line(2980, 1080, 3200, 1080)] },
    { type: 2, properties: { class: 'service' }, geometry: [...line(700, 1080, 980, 1080), ...line(1200, 1080, 1500, 1080), ...line(2700, 1080, 2980, 1080), ...line(3200, 1080, 3500, 1080)] },
    // a footway in two parts under the first house, joining nothing (the tiles cut it short)
    { type: 2, properties: { class: 'path', subclass: 'footway', brunnel: 'tunnel' }, geometry: [...line(1050, 1010, 1050, 1150), ...line(1100, 1010, 1100, 1150)] },
    // a footway long enough to be a real tunnel
    { type: 2, properties: { class: 'path', subclass: 'footway', brunnel: 'tunnel' }, geometry: [...line(1050, 1010, 1050, 1150), ...line(1100, 200, 1100, 3000)] },
  ]);
  const houses = layer([{ type: 3, properties: {}, geometry: square(1000, 1000, 164) }, { type: 3, properties: {}, geometry: square(3000, 1000, 164) }]);
  openBuildingPassages({ layers: { transportation: roads, building: houses } } as never, 1000);
  const brunnel = (i: number) => roads.feature(i).properties.brunnel;
  assert.equal(brunnel(0), undefined, 'two passages in one feature');
  assert.equal(brunnel(2), undefined, 'a footway under the house');
  assert.equal(brunnel(3), 'tunnel', 'a long footway tunnel');
});
