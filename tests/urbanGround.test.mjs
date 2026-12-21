import assert from 'node:assert/strict';
import test from 'node:test';
import { buildGround, groundTransferables, landColor } from '../src/world3d/tiles/groundVector.ts';

function lots(classes, insetClass) {
  const landuse = {
    extent: 100, length: classes.length,
    feature: i => ({
      type: 3, properties: { class: classes[i] },
      loadGeometry: () => {
        const a = classes[i] === insetClass ? 25 : 0, b = 100 - a;
        return [[[a,a], [b,a], [b,b], [a,b], [a,a]].map(([x,y]) => ({ x, y }))];
      },
    }),
  };
  return buildGround({ layers: { landuse } }, 100, 4, null, 1);
}

test('a late district cannot paint limestone over a service yard or parking lot', () => {
  const ground = lots(['parking', 'industrial', 'residential']);
  const [mesh] = ground.layers;
  assert.equal(mesh.yard.length, mesh.ground.length);
  assert.ok(groundTransferables(ground).includes(mesh.yard.buffer));
  const order = [];
  for (let i = 0; i < mesh.index.length; i += 3) {
    const tag = mesh.yard[mesh.index[i]];
    assert.equal(mesh.yard[mesh.index[i + 1]], tag);
    assert.equal(mesh.yard[mesh.index[i + 2]], tag);
    if (tag !== order.at(-1)) order.push(tag);
  }
  assert.deepEqual(order, [1, 2, 0]);
});

test('parking stays asphalt and parks need no urban material buffer', () => {
  const color = (cls, sub = '') => landColor('landuse', cls, sub);
  assert.ok(color('parking'));
  assert.equal(color('parking'), color('commercial', 'parking'));
  assert.notEqual(color('parking'), color('park'));
  assert.equal(color('theme_park'), color('park'));
  assert.equal(lots(['park']).layers[0].yard, undefined);
});

test('retail and civic lots take priority over broader industrial and residential areas', () => {
  for (const [cls, tag] of [['school', 4], ['retail', 3]]) {
    const classes = [cls, 'industrial', 'residential'];
    for (const order of [classes, [...classes].reverse()]) {
      const [mesh] = lots(order).layers;
      assert.deepEqual([...new Set(mesh.yard)], [1, 2, tag]);
    }
  }
});

test('only a narrow grass fringe extends over stone and pitches stay sharp', () => {
  const [mesh] = lots(['grass', 'residential'], 'grass').layers;
  assert.ok(mesh.edge.includes(255));
  for (let i = 0; i < mesh.edge.length; i++) {
    if (!mesh.edge[i]) continue;
    const x = mesh.positions[i * 3], z = mesh.positions[i * 3 + 2];
    assert.ok(x >= 24.55 && x <= 75.45 && z >= 24.55 && z <= 75.45);
  }
  assert.ok(!lots(['pitch', 'residential'], 'pitch').layers[0].edge?.some(value => value > 0));
});
