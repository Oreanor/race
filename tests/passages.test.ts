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

test('a stub of a few metres between two streets is a street, a piece of a long tunnel is not', () => {
  // ~4.1 units a metre
  const street = { class: 'minor' }, tunnel = { class: 'minor', brunnel: 'tunnel' };
  const roads = layer([
    { type: 2, properties: street, geometry: [...line(100, 100, 400, 100), ...line(430, 100, 800, 100)] },
    { type: 2, properties: tunnel, geometry: line(400, 100, 430, 100) }, // 7 m between two streets
    { type: 2, properties: street, geometry: line(100, 500, 400, 500) },
    { type: 2, properties: tunnel, geometry: line(400, 500, 430, 500) }, // as short, but the tunnel goes on
    { type: 2, properties: tunnel, geometry: line(430, 500, 2500, 500) },
    { type: 2, properties: street, geometry: [...line(100, 900, 400, 900), ...line(430, 900, 800, 900)] },
    { type: 2, properties: { ...tunnel, layer: -1 }, geometry: line(400, 900, 430, 900) }, // under something
    { type: 2, properties: street, geometry: [...line(100, 1300, 400, 1300), ...line(430, 1300, 800, 1300)] },
    { type: 2, properties: { ...tunnel, class: 'primary' }, geometry: line(400, 1300, 430, 1300) }, // under the street below
    { type: 2, properties: street, geometry: line(415, 1100, 415, 1500) },
    { type: 2, properties: { class: 'path', subclass: 'footway' }, geometry: line(630, 1700, 800, 1700) },
    { type: 2, properties: street, geometry: line(100, 1700, 600, 1700) },
    { type: 2, properties: tunnel, geometry: line(600, 1700, 630, 1700) }, // only a footpath on the far side
  ]);
  openBuildingPassages({ layers: { transportation: roads } } as never, 1000);
  assert.deepEqual([1, 3, 4, 6, 8, 12].map(i => roads.feature(i).properties.brunnel),
    [undefined, 'tunnel', 'tunnel', 'tunnel', 'underpass', 'tunnel']);
  assert.equal(roads.feature(1).properties.passage, undefined, 'no house over it');
});

test('a lesser road crosses on the ground where it goes under an ordinary one, not under a motorway or a bridge', () => {
  const cases: [string, Record<string, unknown>][] = [
    ['service', { class: 'service' }], ['track', { class: 'secondary' }], ['minor', { class: 'primary' }],
    ['primary', { class: 'minor' }], ['track', { class: 'motorway' }], ['minor', { class: 'minor', brunnel: 'bridge', layer: 1 }],
  ];
  const roads = layer(cases.flatMap(([cls, over], i) => {
    const y = 300 + 500 * i;
    return [
      { type: 2, properties: { class: cls, brunnel: 'tunnel', layer: -1 }, geometry: line(400, y, 520, y) },
      { type: 2, properties: { class: cls }, geometry: [...line(100, y, 400, y), ...line(520, y, 800, y)] },
      { type: 2, properties: over, geometry: line(460, y - 200, 460, y + 200) },
    ];
  }));
  openBuildingPassages({ layers: { transportation: roads } } as never, 1000);
  assert.deepEqual(cases.map((_, i) => roads.feature(3 * i).properties.brunnel),
    [undefined, undefined, undefined, 'underpass', 'underpass', 'underpass']);
});

test('a road goes under a greater one, but does not lift its crossroads; an interchange keeps both storeys', () => {
  const roads = layer([500, 1500, 2500].flatMap((y, i) => [
    { type: 2, properties: { class: 'tertiary', brunnel: 'tunnel', layer: -1 }, geometry: line(400, y, 520, y) },
    { type: 2, properties: { class: 'tertiary' }, geometry: [...line(100, y, 400, y), ...line(520, y, 800, y)] },
    { type: 2, properties: { class: 'trunk' }, geometry: [...line(460, y - 300, 460, y + 60), ...line(460, y + 60, 460, y + 300)] },
    // a third arm 15 m from the underpass
    { type: 2, properties: [{ class: 'path' }, { class: 'trunk' }, { class: 'trunk', ramp: 1 }][i], geometry: line(460, y + 60, 900, y + 60) },
  ]));
  openBuildingPassages({ layers: { transportation: roads } } as never, 1000);
  assert.deepEqual([0, 4, 8].map(i => roads.feature(i).properties.brunnel), ['underpass', undefined, 'underpass']);
});

test('a street cut off under a railway bridge goes on beneath it; under a track on the ground it stays a tunnel', () => {
  const street = { class: 'primary' }, tunnel = { class: 'primary', brunnel: 'tunnel', layer: -1 };
  const roads = layer([
    { type: 2, properties: street, geometry: [...line(100, 100, 400, 100), ...line(550, 100, 800, 100)] },
    { type: 2, properties: tunnel, geometry: line(400, 100, 550, 100) }, // 37 m under the station
    { type: 2, properties: { class: 'rail', subclass: 'rail', brunnel: 'bridge', layer: 1 }, geometry: line(470, 0, 470, 200) },
    { type: 2, properties: street, geometry: [...line(100, 900, 400, 900), ...line(550, 900, 800, 900)] },
    { type: 2, properties: tunnel, geometry: line(400, 900, 550, 900) },
    { type: 2, properties: { class: 'rail', subclass: 'rail' }, geometry: line(470, 800, 470, 1000) },
    // the railway alone meets this portal: nowhere to drive on to
    { type: 2, properties: street, geometry: line(100, 1500, 400, 1500) },
    { type: 2, properties: tunnel, geometry: line(400, 1500, 550, 1500) },
    { type: 2, properties: { class: 'rail', subclass: 'rail', brunnel: 'bridge', layer: 1 }, geometry: [[{ x: 470, y: 1400 }, { x: 470, y: 1600 }, { x: 550, y: 1500 }]] },
  ]);
  openBuildingPassages({ layers: { transportation: roads } } as never, 1000);
  assert.deepEqual([1, 4, 7].map(i => roads.feature(i).properties.brunnel), ['underpass', 'tunnel', 'tunnel']);
});
