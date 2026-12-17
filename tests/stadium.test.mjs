import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PbfReader, PbfWriter } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
const { buildStands, GATE_HEIGHT, planStadiums, standHeight, standsReplace } = await import('../src/world3d/tiles/stadium.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');

// one tile unit is one metre here
const SPAN = 4096;
const zig = v => (v << 1) ^ (v >> 31);

/** Layers of polygons: { landuse: [{ props, rings: [[x0, y0, x1, y1], …the holes] }] }, shifted by (ox, oy). */
function tileOf(layers, ox = 0, oy = 0) {
  const pbf = new PbfWriter();
  for (const [name, features] of Object.entries(layers)) pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, name);
    layer.writeVarintField(5, SPAN);
    layer.writeVarintField(15, 2);
    const keys = [], values = [];
    features.forEach(({ props, rings }, id) => layer.writeMessage(2, (_, f) => {
      f.writeVarintField(1, id + 1);
      const tags = [];
      for (const [key, value] of Object.entries(props)) { tags.push(keys.length, values.length); keys.push(key); values.push(value); }
      f.writePackedVarint(2, tags);
      f.writeVarintField(3, 3);
      let x = 0, y = 0;
      const out = [];
      rings.forEach(([x0, y0, x1, y1], hole) => {
        const ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([a, b]) => [a + ox, b + oy]);
        if (hole) ring.reverse();
        ring.forEach(([a, b], i) => {
          if (i < 2) out.push(i ? 26 : 9);
          out.push(zig(a - x), zig(b - y));
          x = a; y = b;
        });
        out.push(15);
      });
      f.writePackedVarint(4, out);
    }, undefined));
    for (const key of keys) layer.writeStringField(3, key);
    for (const value of values) layer.writeMessage(4, (_, v) => typeof value === 'string' ? v.writeStringField(1, value) : v.writeDoubleField(3, value), undefined);
  }, undefined);
  return new VectorTile(new PbfReader(pbf.finish()));
}

/** A stadium round a 105 × 68 m field at (2000, 2000): a ring building 35 m deep. */
const bowl = (height = 30) => ({
  landuse: [{ props: { class: 'stadium' }, rings: [[1900, 1910, 2100, 2090]] }, { props: { class: 'pitch' }, rings: [[1948, 1966, 2053, 2034]] }],
  building: [{ props: { render_height: height }, rings: [[1905, 1923, 2096, 2077], [1940, 1958, 2061, 2042]] }],
});
const options = { span: SPAN, metersAt: () => 1, corner: [0, 0] };
const planOf = (layers, more = {}) => planStadiums([{ vt: tileOf(layers), dx: 0, dy: 0 }], { ...options, ...more });

test('a ring building round a field is a bowl of stands with gates, and the house under it goes', () => {
  const [stadium, ...rest] = planOf(bowl());
  assert.equal(rest.length, 0);
  assert.equal(stadium.stands.length, 1);
  const [stand] = stadium.stands;
  assert.ok(stand.bowl && stand.closed);
  assert.equal(stand.kinds.filter(kind => kind === 'gate').length, 4);
  assert.ok(!stand.kinds.includes('open'));
  assert.ok(standsReplace([stadium], '0:0', []));
  const { mesh, footprints } = buildStands([stadium], SPAN, () => 0);
  assert.equal(footprints.length, stand.kinds.length);
  assert.ok(mesh.index.length / 3 < 20000);
  assert.ok(mesh.positions.every(Number.isFinite));
});

test('the height comes from how deep the stands are, not from a floodlight on the map', () => {
  const heights = [5, 12, 30, 60].map(height => planOf(bowl(height))[0].stands[0].high);
  assert.ok(heights.every(high => high === heights[0]), heights.join());
  assert.ok(heights[0] > 10 && heights[0] < 18, `${heights[0]}`);
  assert.ok(standHeight(5) < 4 && standHeight(200) <= 24);
});

test('both tiles a stadium is cut across plan the same stands and share out the sectors', () => {
  // the field's middle lies on the line between two tiles
  const shift = SPAN - 2000;
  const left = tileOf(bowl(), shift), right = tileOf(bowl(), shift - SPAN);
  const a = planStadiums([{ vt: left, dx: 0, dy: 0 }, { vt: right, dx: 1, dy: 0 }], options);
  const b = planStadiums([{ vt: right, dx: 0, dy: 0 }, { vt: left, dx: -1, dy: 0 }], { ...options, corner: [SPAN, 0] });
  assert.equal(a.length, b.length);
  assert.equal(a[0].seed, b[0].seed);
  assert.deepEqual(a[0].stands[0].kinds, b[0].stands[0].kinds);
  const count = list => buildStands(list, SPAN, () => 0).footprints.length;
  assert.ok(count(a) > 0 && count(b) > 0);
  assert.equal(count([a[0]]) + count([b[0]]), a[0].stands[0].kinds.length);
});

test('a car drives in under a gate and not through the seats', () => {
  const { footprints } = buildStands(planOf(bowl()), SPAN, () => 0);
  const deg = 1 / 111319.49;
  const at = (x, z) => [(x - 2000) * deg, -(z - 2000) * deg];
  const collisions = new BuildingCollisions();
  collisions.update([0, 0], footprints.map(f => ({
    rings: [[...f.ring, f.ring[0]].map(([x, z]) => at(x, z))], crest: f.crest, base: f.base,
    roof: { eaves: f.eaves, peak: f.peak, half: f.half, ridgeA: { x: at(...f.ridge[0])[0], z: at(...f.ridge[0])[1] }, ridgeB: { x: at(...f.ridge[1])[0], z: at(...f.ridge[1])[1] } },
  })));
  const drive = x => { for (let z = 2100; z > 2000; z -= 0.5) if (collisions.blocked(at(x, z), at(x, z - 0.5), 0, 1, 0)) return z; return null; };
  assert.equal(drive(2000), null, 'the gate in the middle of the long side');
  assert.ok(drive(2025) != null, 'the seats');
  assert.ok(GATE_HEIGHT > 4);
  // on the steps one stands higher the farther from the field
  const [low, middle, high] = [2042, 2056, 2072].map(z => collisions.supportAt(at(2025, z)));
  assert.ok(low < middle && middle < high && high < standHeight(45), [low, middle, high].join());
});

test('no field, a hall or a plain pitch in a park: no stands', () => {
  assert.equal(planOf({ landuse: [{ props: { class: 'pitch' }, rings: [[1948, 1966, 2053, 2034]] }] }).length, 0);
  assert.equal(planOf({ landuse: [{ props: { class: 'stadium' }, rings: [[1900, 1910, 2100, 2090]] }],
    building: [{ props: { render_height: 30 }, rings: [[1905, 1923, 2096, 2077]] }] }).length, 0);
});

test('a long building beside a small field is a stand of its own, a deep hall is not', () => {
  const ground = depth => ({
    landuse: [{ props: { class: 'stadium' }, rings: [[1900, 1910, 2100, 2110]] }, { props: { class: 'pitch' }, rings: [[1948, 1966, 2053, 2034]] }],
    building: [{ props: { render_height: 9 }, rings: [[1965, 2040, 2035, 2040 + depth]] }],
  });
  const [small] = planOf(ground(12));
  assert.equal(small.stands.length, 1);
  assert.ok(!small.stands[0].closed && small.stands[0].high < 8);
  assert.ok(small.replaced.has('0:0'));
  assert.ok(!planOf(ground(40)).some(s => s.replaced.has('0:0')));
});
