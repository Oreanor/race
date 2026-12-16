import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TrafficRoadNetwork } from '../src/game/TrafficBots.ts';
import { metersBetween, offsetPosition, type Position } from '../src/game/VehicleController.ts';

const at = (east: number, north: number) => offsetPosition([0, 0], east, north);
function road(coordinates: Position[], tags: Record<string, unknown> = {}) {
  return { geometry: { type: 'LineString', coordinates }, properties: { class: 'primary', ...tags } };
}
const west = at(-150, 0), east = at(150, 0), north = at(0, 150), south = at(0, -150), origin = at(0, 0);
const through = road([west, origin, east]);

function route(network: TrafficRoadNetwork, from: Position, to: Position) {
  const start = network.nearest(from);
  assert.ok(start);
  const path = network.route(start.id, 0, 1, to);
  return path.length && metersBetween(path.at(-1)!, to) <= 40 ? path : null;
}

test('bot routes cannot turn between two interiors on different levels in the same grid cell', () => {
  for (const tags of [{ brunnel: 'bridge' }, { brunnel: 'tunnel' }, { layer: '2' }]) {
    const network = new TrafficRoadNetwork();
    network.addFeatures([through, road([north, origin, south], tags)]);
    network.flushRebuild();
    assert.ok(route(network, north, south));
    assert.ok(route(network, west, east));
    assert.equal(route(network, west, north), null);
  }
});

test('nearby tips and artificial samples do not become entrances to another level', () => {
  for (const tip of [at(0, 0.6), at(0, 3.2), origin]) {
    const network = new TrafficRoadNetwork();
    network.addFeatures([road([north, tip], { brunnel: 'bridge' })]);
    network.flushRebuild();
    // Even the sample at the middle of the line is not a mapped junction.
    network.addFeatures([road([at(-96, 0), at(96, 0)])]);
    network.flushRebuild();
    assert.equal(route(network, north, at(96, 0)), null);
  }
});

test('a ramp uses its mapped end to change level, in either loading order and after a reload', () => {
  const ramp = road([north, origin], { brunnel: 'bridge', layer: 2 });
  for (const order of [[through, ramp], [ramp, through]]) {
    const network = new TrafficRoadNetwork();
    for (const r of order) {
      network.addFeatures([r]);
      network.flushRebuild();
    }
    const path = route(network, west, north);
    assert.ok(path && route(network, north, east));
    assert.ok(path.every((p, i) => !i || metersBetween(path[i - 1], p) > 0.1));
    network.prune(west, 50);
    assert.equal(network.nearest(north), null);
    network.addFeatures([ramp]);
    network.flushRebuild();
    assert.ok(route(network, west, north));
  }
});

test('stacked roads have separate identities even when their plan views match', () => {
  const network = new TrafficRoadNetwork();
  assert.ok(network.addFeatures([through]));
  assert.ok(network.addFeatures([road([east, origin, west], { layer: 1 })]));
  assert.equal(network.addFeatures([road([west, origin, east], { brunnel: 'bridge' })]), false);
  network.flushRebuild();
  for (let seed = 0; seed < 48; seed++) assert.equal(network.randomAway(origin, new Set(), 5, 200, seed)?.level, 0);
});

test('pruning a landing removes its transfer even if both roads still own the crossing', () => {
  const network = new TrafficRoadNetwork();
  const end = at(180, 180);
  network.addFeatures([through, road([at(-180, -180), origin, end], { layer: 1 }), road([at(-40, 10), origin])]);
  network.flushRebuild();
  assert.ok(route(network, east, end));
  network.prune(east, 30);
  assert.ok(route(network, west, east));
  assert.ok(route(network, at(-180, -180), end));
  assert.equal(route(network, east, end), null);
});

function linked(network: TrafficRoadNetwork, a: Position, b: Position) {
  const left = network.nearest(a)!, right = network.nearest(b)!;
  assert.notEqual(left.id, right.id);
  assert.equal(left.edges.has(right.id), right.edges.has(left.id));
  return left.edges.has(right.id);
}

test('extending a road removes a tip join between parallel interiors but preserves mapped links', () => {
  const a = origin, b = at(0, 4);
  const lite = road([west, a]), full = road([west, a, east]);
  const parallel = road([at(-150, 4), b, at(150, 4)]);
  const connector = road([south, a, b, north]);
  for (const extra of [[], [connector]]) {
    const network = new TrafficRoadNetwork();
    network.addFeatures([lite, parallel], { key: 'A', repaired: false });
    network.flushRebuild();
    assert.ok(linked(network, a, b));
    network.addFeatures([full, parallel, ...extra], { key: 'A', repaired: true });
    network.flushRebuild();
    assert.equal(linked(network, a, b), !!extra.length);
  }
});

test('shortening a road keeps only valid tip joins across the new gap', () => {
  for (const gap of [4, 9]) {
    const b = at(gap, 0), other = road([b, east]);
    const network = new TrafficRoadNetwork();
    network.addFeatures([road([west, origin, b]), other], { key: 'A', repaired: true });
    network.flushRebuild();
    assert.ok(linked(network, origin, b));
    network.addFeatures([road([west, origin]), other], { key: 'A', repaired: false });
    network.flushRebuild();
    assert.equal(linked(network, origin, b), gap === 4);
  }
});

test('a retraced segment is removed only after its last road is gone', () => {
  const b = at(9, 0), shared = road([west, origin, b]);
  const network = new TrafficRoadNetwork();
  network.addFeatures([road([west, origin]), road([b, east])]);
  network.addFeatures([road([origin, b, origin, b]), shared], { key: 'A', repaired: false });
  network.flushRebuild();
  network.addFeatures([shared], { key: 'A', repaired: true });
  network.flushRebuild();
  assert.ok(linked(network, origin, b));
  network.addFeatures([], { key: 'A', repaired: false });
  network.flushRebuild();
  assert.equal(linked(network, origin, b), false);
});
