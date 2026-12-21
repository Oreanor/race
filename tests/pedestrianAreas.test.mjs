import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PbfWriter } from 'pbf';
import { tileSpan } from '../src/world3d/mercator.ts';
import { buildWorldTile } from '../src/world3d/tiles/worldTile.ts';
import { isPedestrianPaving } from '../src/world3d/tiles/roadStyle.ts';
import { buildRoadSurface, surfaceHeight } from '../src/world3d/tiles/roadSurface.ts';

const tile = { z: 14, x: 7776, y: 6278 };
const span = tileSpan(tile.z), k = span / 4096;

// One pedestrian polygon crosses the tile border, with an island inside it.
// The second outer ring belongs to the same MVT feature.
function plaza() {
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'transportation');
    layer.writeVarintField(5, 4096);
    layer.writeVarintField(15, 2);
    layer.writeStringField(3, 'class');
    layer.writeStringField(3, 'subclass');
    for (const value of ['path', 'pedestrian']) layer.writeMessage(4, (_, field) => field.writeStringField(1, value));
    layer.writeMessage(2, (_, f) => {
      f.writePackedVarint(2, [0, 0, 1, 1]);
      f.writeVarintField(3, 3);
      let x = 0, y = 0;
      const zig = v => (v << 1) ^ (v >> 31);
      const point = (a, b) => {
        const d = [zig(a - x), zig(b - y)];
        x = a; y = b;
        return d;
      };
      f.writePackedVarint(4, [
        9, ...point(-20, 200), 26, ...point(800, 200), ...point(800, 720), ...point(-20, 720), 15,
        9, ...point(300, 300), 26, ...point(300, 500), ...point(600, 500), ...point(600, 300), 15,
        9, ...point(900, 200), 26, ...point(970, 200), ...point(970, 330), ...point(900, 330), 15,
      ]);
    });
  });
  return pbf.finish().slice().buffer;
}

for (const lite of [true, false]) test('pedestrian paving respects islands and tile boundaries in ' + (lite ? 'Lite' : 'Full'), () => {
  const { roads, roadSurface, bridges } = buildWorldTile(plaza(), tile, { dem: null, grid: 16, chunks: 1, region: 'Portugal', inset: 0, lite });
  assert.equal(roadSurface.triangles.length, 0);
  assert.equal(bridges.length, 0);
  const triangles = [];
  for (const i of roads.index) {
    const [x, y, z] = roads.positions.subarray(i * 3, i * 3 + 3);
    assert.ok(x >= 0 && x <= span && z >= 0 && z <= span);
    assert.deepEqual([...roads.colors.subarray(i * 3, i * 3 + 3)], [128, 251, 0]);
    triangles.push(x, roads.ground[i] + y, z);
  }
  let area = 0;
  for (let i = 0; i < triangles.length; i += 9) {
    const [ax,,az,bx,,bz,cx,,cz] = triangles.slice(i, i + 9);
    const up = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    assert.ok(up > -1e-4);
    area += up / 2;
  }
  assert.ok(Math.abs(area / (k * k) - (800 * 520 - 300 * 200 + 70 * 130)) < 1);
  const mesh = buildRoadSurface(new Float32Array(triangles));
  const at = (x, z) => surfaceHeight(mesh, x * k, z * k);
  assert.ok(at(1, 400) > 0.08 && at(930, 280) > 0.08);
  assert.equal(at(450, 340), null);
  assert.equal(at(850, 300), null);
});

test('only ground pedestrian footprints without an explicit conflicting surface get paving', () => {
  const foot = { class: 'path', subclass: 'footway', surface: 'paved' };
  assert.ok(isPedestrianPaving(foot));
  for (const change of [{ subclass: 'steps' }, { subclass: 'platform' }, { surface: 'unpaved' },
    { brunnel: 'bridge' }, { brunnel: 'tunnel' }, { indoor: 1 }, { level: 2 }, { layer: -1 }]) {
    assert.equal(isPedestrianPaving({ ...foot, ...change }), false);
  }
});
