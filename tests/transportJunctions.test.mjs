import './register-game.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { PbfWriter } from 'pbf';

const { assembleBuildings } = await import('../src/world3d/tiles/buildingAssembly.ts');
const { buildWorldTile } = await import('../src/world3d/tiles/worldTile.ts');
const { buildRoadSurface, deckHeight, fitBank, roadPavement, surfaceHeight } = await import('../src/world3d/tiles/roadSurface.ts');
const { joinRoadForks } = await import('../src/world3d/tiles/roadForks.ts');
const { tileSpan, lngFromMercator, latFromMercator, mercatorX, mercatorY } = await import('../src/world3d/mercator.ts');
const { streetWalks } = await import('../src/world3d/tiles/streetKerbs.ts');
const { offsetPosition } = await import('../src/game/VehicleController.ts');
const { driver: vehicleOnTile } = await import('./transportDriver.mjs');
const { followRoad } = await import('../src/game/TrafficBots.ts');
const { buildBridgeSlabs } = await import('../src/world3d/tiles/bridgeSlabs.ts');
const { canReverse, giveWay } = await import('../src/game/ai/TrafficYield.ts');

const tile = { z: 14, x: 7808, y: 6190 }, k = tileSpan(tile.z) / 4096;

// Exercise the actual vector decoder, including multipart features.
function encode(features, water, buildings = []) {
  const zig = v => (v << 1) ^ (v >> 31);
  const bytes = new PbfWriter();
  for (const [name, list] of [['transportation', features], ['building', buildings], ['water', water ? [{ cls: 'river', polygon: water }] : []]]) {
    if (!list.length) continue;
    bytes.writeMessage(3, (_, layer) => {
      layer.writeStringField(1, name);
      layer.writeVarintField(5, 4096);
      layer.writeVarintField(15, 2);
      for (const key of ['class', 'subclass', 'brunnel']) layer.writeStringField(3, key);
      let value = 0;
      list.forEach(({ cls, sub, bridge, lines, polygon }, index) => {
        const tags = [];
        [cls, sub, bridge && 'bridge'].forEach((v, i) => {
          if (!v) return;
          layer.writeMessage(4, (_, entry) => entry.writeStringField(1, v));
          tags.push(i, value++);
        });
        layer.writeMessage(2, (_, f) => {
          f.writeVarintField(1, index + 1);
          f.writePackedVarint(2, tags);
          f.writeVarintField(3, polygon ? 3 : 2);
          const commands = [];
          let x = 0, y = 0;
          for (const line of lines ?? [polygon]) {
            line.forEach(([a, b], i) => {
              if (!i) commands.push(9);
              if (i === 1) commands.push((line.length - 1) * 8 + 2);
              commands.push(zig(a - x), zig(b - y));
              x = a; y = b;
            });
            if (polygon) commands.push(15);
          }
          f.writePackedVarint(4, commands);
        });
      });
    });
  }
  return bytes.finish().slice().buffer;
}
function build(features, water, dem = new Float32Array(256 ** 2).fill(10), buildings = [], options = {}) {
  return buildWorldTile(encode(features, water, buildings), options.tile ?? tile, { dem, grid: 64, chunks: 1, inset: 0, region: 'Portugal', ...options });
}

const driver = (data, at) => vehicleOnTile(data, at, tile);

test('a rounded residential turn clears the inside house without losing its far walls', () => {
  const street = {cls:'minor', lines:[[[1800,2048],[2048,2048],[2048,2300]]]};
  const house = {cls:'building', polygon:rect(2010,2053,2043,2090)};
  const data = build([street], null, undefined, [house]);
  const f = data.buildings.footprints;
  assert.equal(f.heights.length, 1);
  assert.ok(Math.abs(f.bounds[0]/k-2010)<.001 && Math.abs(f.bounds[3]/k-2090)<.001);
  // Both straight source lines clear the corner. The fitted curve passes
  // through the square between them, within 40 cm of the original house.
  const mid = point(data,2043.5,2052.5);
  const {game} = driver(data,mid);
  const hit = game.collisions.resolve(mid, offsetPosition(mid,.2,-.2), Math.PI*.75, 1, 10);
  assert.ok(!hit.stopped && !hit.slid);
  const unchanged = build([{...street, cls:'service'}], null, undefined, [house]).buildings.footprints;
  assert.equal(unchanged.coords.length, 8);
  assert.ok(f.coords.length > unchanged.coords.length);
});

test('the map-only tile and the full one give a house by a raised street the same outline', () => {
  const roads = [path([[1000, 2048], [1950, 2048]]), path([[1950, 2048], [2510, 2048]], true), path([[2230, 1700], [2230, 2450]])];
  const houses = [rect(1400, 2049, 1440, 2100), rect(1890, 2050, 1930, 2100), rect(1500, 1990, 1540, 2046)]
    .map(polygon => ({ cls: 'building', polygon }));
  const [full, lite] = [false, true].map(lite => build(roads, null, undefined, houses, { lite }).buildings.footprints);
  assert.equal(full.heights.length, 3);
  assert.deepEqual(full.coords, lite.coords);
  // Trimmed, not merely equal.
  assert.ok(full.coords.every((v, i) => i % 2 === 0 || Math.abs(v / k - 2048) > 4));
});

test('a trimmed house still goes when the raised street covers much of it', () => {
  // Narrow enough to end within three metres of the trimmed wall.
  const street = (points, bridge) => ({ ...path(points, bridge), cls: 'minor' });
  const roads = [street([[1000, 2048], [2100, 2048]]), street([[2100, 2048], [2510, 2048]], true), path([[2130, 1700], [2130, 2450]])];
  const built = (polygon, lite = false) => build(roads, null, undefined, [{ cls: 'building', polygon }], { lite }).buildings.footprints.heights.length;
  // The map-only tile knows no heights: both only give way to the lane there.
  const shed = rect(2050, 2050, 2080, 2085), hall = rect(2050, 2050, 2080, 2400);
  assert.deepEqual([built(shed, true), built(hall, true)], [1, 1]);
  assert.equal(built(shed), 0);
  assert.equal(built(hall), 1);
});

test('a house across a tile edge is trimmed alike in both tiles', () => {
  // A street bends right beside the edge and runs on through a corner of the house.
  const world = [[3900, 1990], [4080, 2004], [4130, 2012], [4300, 2100]];
  const house = [[4060, 2003], [4150, 2003], [4150, 2070], [4060, 2070]];
  const clip = (points, side) => {
    const out = [], within = x => side ? x >= 4096 : x <= 4096;
    points.forEach((p, i) => {
      if (within(p[0])) out.push(p);
      const q = points[i + 1];
      if (q && within(p[0]) !== within(q[0])) out.push([4096, Math.round(p[1] + (q[1] - p[1]) * (4096 - p[0]) / (q[0] - p[0]))]);
    });
    return out.map(([x, y]) => [x - side * 4096, y]);
  };
  const tiles = [0, 1].map(side => ({ tile: { ...tile, x: tile.x + side },
    buffer: encode([{ cls: 'minor', lines: [clip(world, side)] }], null,
      [{ cls: 'building', polygon: clip([...house, house[0]], side).filter((p, i, all) => !i || String(p) !== String(all[0])) }]) }));
  const dem = new Float32Array(256 ** 2).fill(10);
  const [left, right] = tiles.map((own, i) => {
    const other = tiles[1 - i];
    return buildWorldTile(own.buffer, own.tile, { dem, grid: 64, chunks: 1, inset: 0, region: 'Portugal',
      neighbours: [{ dx: other.tile.x - own.tile.x, dy: 0, buffer: other.buffer, dem }],
      buildingAssemblies: assembleBuildings([own, other], own.tile) }).buildings.footprints;
  });
  const points = f => Array.from({ length: f.coords.length / 2 }, (_, i) => [f.coords[i * 2] / k, f.coords[i * 2 + 1] / k]);
  const edge = (f, x) => points(f).filter(p => Math.abs(p[0] - x) < .01).map(p => p[1]).sort((a, b) => a - b);
  const a = edge(left, 4096), b = edge(right, 0);
  assert.equal(a.length, 2);
  assert.ok(a[0] > 2005, 'the front wall moved back');
  a.forEach((y, i) => assert.ok(Math.abs(y - b[i]) < .01, JSON.stringify({ a, b })));
});

test('the wheel update and landing agree with the bumper on a low shoreline deck', () => {
  const at = [-8.8, 40.15], corner = [mercatorX(at[0]) - 10, mercatorY(at[1]) + 10];
  const roadSurface = buildRoadSurface(Float32Array.of(0, 5, 0, 20, 5, 0, 0, 5, 20, 20, 5, 0, 20, 5, 20, 0, 5, 20));
  const heights = new Float32Array(65 ** 2).fill(4.9);
  const { game, ground } = driver({
    corner, dem: {}, roadSurface, bridges: Float32Array.of(1),
    ground: {
      heights, driveHeights: heights, waterAreas: [
        { box: [0, 0, 20, 20], rings: [[[0, 0], [20, 0], [20, 20], [0, 20]]], level: 0 },
      ]
    },
  }, at);
  game.water.update(at, [[[[-9, -9], [9, -9], [9, 9], [-9, 9]].map(([x, y]) => offsetPosition(at, x, y))]], []);
  game.altitude = 5;
  assert.equal(game.water.covers(at, ground.waterBridgeSupport(5, Math.PI / 2)), false);
  assert.equal(game.water.covers(at, ground.waterBridgeSupport(0, Math.PI / 2)), true);
  ground.plantWheels(1 / 60, 100);
  assert.equal(ground.plunge, null, 'driving onto a dry deck');
  ground.airborne = true;
  ground.climb = -1;
  ground.plantWheels(1 / 60, 140);
  assert.equal(ground.plunge, null, 'landing on a dry deck');
});

test('a short sidewalk stays at street level at both ends without a triangular hump', () => {
  const mesh = { positions: [], colors: [], index: [], ground: [], grid: 4, cell: 32, groundAt: () => 0 };
  // Between two bridges, so that nothing closes round its ends.
  streetWalks(mesh, [{ ax: 10, az: 15, bx: 16, bz: 15, half: 3.1, lift: 0.13, material: 255, openA: true, openB: true }], 1, { footing: () => 'paved' });
  const top = mesh.positions.filter((_, i) => i % 12 === 4);
  assert.ok(top.length >= 4);
  assert.ok(Math.max(...top) - Math.min(...top) <= 0.03 + 1e-6);
  assert.ok(top.every(y => Math.abs(y - 0.13) < 0.035));
});

const path = (points, bridge = false) => ({ cls: 'primary', bridge, lines: [points] });
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const point = (data, x, y) => [lngFromMercator(data.corner[0] + x * k), latFromMercator(data.corner[1] - y * k)];

test('both arms of a riverside Y lead to a smooth, dry, rideable bridge', () => {
  const channel = rect(1880, 1000, 2240, 3000);
  const dem = Float32Array.from({ length: 256 ** 2 }, (_, i) => {
    const x = (i % 256 + .5) * 16;
    return x > 1880 && x < 2240 ? 2 : 10;
  });
  const data = build([
    path([[1600, 1980], [1860, 2048]]), path([[1600, 2116], [1860, 2048]]),
    path([[1860, 2048], [2260, 2048]], true), path([[2260, 2048], [2600, 2048]]),
    { cls: 'bridge', polygon: rect(1850, 2029, 2270, 2067) },
  ], channel, dem);
  for (const side of [-1, 1]) for (const direction of [1, -1]) {
    const position = x => point(data, x, 2048 + side * Math.max(0, 1860 - x) * 68 / 260);
    const start = direction > 0 ? 1700 : 2420;
    // Include a real first step. The fixture's nominal 10.18 m altitude
    // need not be the height of the smoothed bank at the start of the run.
    const approach = position(start - direction / 2);
    const { game, ground } = driver(data, approach);
    game.altitude = game.map.groundAt(approach);
    assert.ok(Number.isFinite(game.altitude));
    game.water.update(approach, [[channel.map(([x, y]) => point(data, x, y))]], []);
    let min = Infinity, max = -Infinity;
    for (let i = 0; i <= 1440; i++) {
      const x = start + i * direction / 2, at = position(x);
      const heading = Math.PI / 2 + (direction < 0 ? Math.PI : 0) - (x < 1860 ? side * Math.atan(68 / 260) : 0);
      const from = game.vehicle.position, altitude = game.altitude;
      const message = 'x=' + x + ', side=' + side + ', direction=' + direction;
      const hit = game.collisions.resolve(from, at, heading, 1, ground.wallClearance(1));
      assert.ok(!hit.stopped && !hit.slid, 'obstacle at ' + message);
      const wet = game.water.resolve(from, at, heading, 1, ground.waterBridgeSupport(altitude, heading));
      assert.ok(!wet.stopped, 'blocked by water at ' + message);
      game.vehicle.position = at;
      game.vehicle.heading = heading;
      ground.plantWheels(1 / 60, i * 17);
      assert.equal(ground.plunge, null, 'sank at ' + message);
      assert.ok(Math.abs(game.altitude - altitude) < 0.07, 'step at ' + message);
      if (x > 1900 && x < 2220) {
        for (const dz of [-1, 0, 1]) {
          const h = game.map.groundAt(offsetPosition(at, 0, dz), altitude);
          min = Math.min(min, h); max = Math.max(max, h);
        }
      }
    }
    assert.ok(max - min < 0.05, 'bridge sag ' + (max - min));
  }
});

const { planBridges } = await import('../src/world3d/tiles/worldTile.ts');
const { pavementHeight } = await import('../src/world3d/tiles/roadSurface.ts');
const { buildingSites, stairTower } = await import('../src/world3d/tiles/footbridge.ts');
const { VectorTile } = await import('@mapbox/vector-tile');
const { PbfReader } = await import('pbf');

function way(points, bridge = true, rail = false) {
  return { lines: [points.map(([x, y]) => ({ x, y }))], foot: false, bridge, level: +bridge, rail, half: rail ? 3.4 : 4.2 };
}

const flat = { driveAt: () => 10, groundAt: () => 10, waterAt: () => null, toMerc: 1 };

test('staggered tram tracks stay on the street bridge, including the opposite direction', () => {
  const street = (a, b, bridge) => ({ ...way([[a, 100], [b, 100]], bridge), width: 8 });
  const tram = (a, b, z, bridge) => ({ ...way([[a, z], [b, z]], bridge, true), tram: true, half: 2.1 });
  const plan = planBridges(new Map([
    [1, street(0, 100, false)], [2, street(100, 175, true)], [3, street(175, 300, false)],
    [4, tram(0, 101, 99, false)], [5, tram(101, 176, 99, true)], [6, tram(176, 300, 99, false)],
    [7, tram(300, 174, 102, false)], [8, tram(174, 99, 102, true)], [9, tram(99, 0, 102, false)],
    [10, way([[140, 50], [140, 150]], false)],
  ]), 300, 300, flat);
  const road = plan.get(2).decks[0];
  assert.ok(Math.max(...road.h) > 15);
  for (const id of [5, 8]) {
    const track = plan.get(id).decks[0];
    for (const [i, [x, z]] of track.pts.entries()) {
      if (x <= 100 || x >= 175) continue;
      const n = road.pts.findIndex(p => p[0] >= x);
      assert.ok(Math.abs(track.h[i] - pavementHeight(road, 4.2, n, x, z)) < 0.2, 'track at ' + x);
    }
  }
});

test('light rail shares the street bridge when either span starts first', () => {
  for (const margin of [-2, 2]) {
    const start = 2000 - margin, end = 2200 + margin;
    const track = (a, b, bridge = false) => ({ cls: 'transit', sub: 'light_rail', bridge, lines: [[[a, 2052], [b, 2052]]] });
    const { roadSurface, rails } = build([
      path([[1500, 2048], [2000, 2048]]), path([[2000, 2048], [2200, 2048]], true), path([[2200, 2048], [2700, 2048]]),
      track(1500, start), track(start, end, true), track(end, 2700),
    ]);
    assert.ok(rails.index.length > 0, 'light rail keeps its sleepers');
    for (const x of [1999, 2100, 2201]) {
      const top = surfaceHeight(roadSurface, x * k, 2052 * k);
      assert.ok(top > 10 && top < 10.3, 'one surface at ' + x + ', margin ' + margin + ', got ' + top);
    }
  }
});

test('a railway keeps its running width where the last raised sleeper meets the bank', () => {
  const track = (a, b, bridge = false) => ({ cls: 'transit', sub: 'light_rail', bridge, lines: [[[a, 2048], [b, 2048]]] });
  const shed = z => ({ cls: 'building', polygon: [[2740, z], [2750, z], [2750, z + 16], [2740, z + 16]] });
  const data = build([
    track(700, 1900), track(1900, 2200, true), track(2200, 3200),
    path([[1950, 1900], [1950, 2300]]),
  ], null, undefined, [shed(2050), shed(2080)]);
  const { bounds } = data.buildings.footprints;
  assert.equal(bounds.length, 4);
  assert.ok(Math.abs(bounds[1] - 2080 * k) < 0.001, 'the shed clear of the track remains');
});

test('a gallery following a viaduct on the same mapped layer leaves headroom along the lane', () => {
  const plan = planBridges(new Map([
    [1, way([[50, 100], [250, 100]])],
    [2, { ...way([[10, 102], [270, 102]]), foot: true, half: 1 }],
    [3, way([[150, 50], [150, 150]], false)],
  ]), 300, 300, flat);
  const street = plan.get(1).decks[0], walk = plan.get(2).decks[0];
  assert.ok(walk.gallery);
  assert.ok(Math.min(...walk.h) - Math.max(...street.h) >= 4.2);
});

test('a shallow footbridge landing meets the street deck at its exact endpoint', () => {
  const plan = planBridges(new Map([
    [1, way([[50, 100], [250, 100]])],
    [2, { ...way([[70, 90], [100, 100]]), foot: true, half: 1 }],
    [3, way([[75, 50], [75, 95]], false)],
    [4, way([[155, 50], [155, 150]], false)],
  ]), 300, 300, flat);
  const street = plan.get(1).decks[0], walk = plan.get(2).decks[0];
  const n = street.pts.findIndex(p => p[0] === 100);
  assert.ok(walk.h.at(-1) > 15);
  assert.ok(Math.abs(street.h[n] - walk.h.at(-1)) < 0.01);
});

test('a widening fork has one continuous cross-section all the way to separation', () => {
  for (const reverse of [false, true]) {
    const branch = [[100, 100], [300, 130]];
    const plan = planBridges(new Map([
      [1, way([[0, 100], [100, 100]])], [2, way([[100, 100], [300, 100]])],
      [3, way(reverse ? branch.reverse() : branch)], [4, way([[180, 200], [180, 108]], false)],
    ]), 300, 300, flat);
    const decks = [2, 3].map(id => plan.get(id).decks[0]);
    for (let x = 102.13; x < 156; x += 0.7) {
      let min = Infinity, max = -Infinity;
      for (let z = 100.017; z < 100 + 0.15 * (x - 100); z += 0.13) {
        const hits = [];
        for (const d of decks) for (let n = 1; n < d.pts.length; n++) {
          const y = pavementHeight(d, 4.2, n, x, z);
          if (y != null) hits.push(y);
        }
        assert.equal(hits.length, 1, 'overlap or hole at ' + x + ' / ' + z);
        min = Math.min(min, hits[0]); max = Math.max(max, hits[0]);
      }
      assert.ok(max - min < 0.005, 'crossfall at ' + x);
    }
  }
});

test('a road on a mapped bridge keeps its guard when the next tile rounds the outline otherwise', () => {
  // The outline runs a hand inside the road's edge. The next tile has its own copy of it, a unit or two wider.
  const road = path([[1540, 2048], [2550, 2048]], true), below = path([[2029, 1700], [2029, 2400]]);
  const outline = d => ({ cls: 'bridge', polygon: rect(1570, 2039 - d, 2530, 2057 + d) });
  const next = features => [{ dx: 1, dy: 0, buffer: encode(features.map(f => ({ ...f,
    ...(f.lines && { lines: f.lines.map(l => l.map(([x, y]) => [x - 4096, y])) }), ...(f.polygon && { polygon: f.polygon.map(([x, y]) => [x - 4096, y]) }) }))) }];
  for (const wider of [0, 1, 2]) {
    const data = build([road, below, outline(0)], null, undefined, [], { neighbours: next([road, below, outline(wider)]) });
    const s = data.bridgeSolids;
    for (const side of [-1, 1]) for (let x = 1850; x < 2200; x += 3) {
      let guarded = false;
      for (let i = 0; i < s.length && !guarded; i += 13) {
        if (s[i + 12] || Math.abs(s[i + 9] - s[i + 8] - 0.7) > 0.01) continue;
        const [x0, x1] = [s[i], s[i + 2]].map(v => v / k), z = s[i + 1] / k - 2048;
        guarded = Math.min(x0, x1) <= x && Math.max(x0, x1) >= x && z * side > 8;
      }
      assert.ok(guarded, `no guard at ${x}, side ${side}, copy ${wider} wider`);
    }
  }
});

test('a raised tram beside the lane has a top to drive on, up to its guard', () => {
  const road = path([[1500, 2048], [2100, 2048]]), bridge = path([[2100, 2048], [2500, 2048]], true);
  const rails = [{ cls: 'transit', sub: 'tram', lines: [[[1500, 2058], [2100, 2058]]] },
    { cls: 'transit', sub: 'tram', bridge: true, lines: [[[2100, 2058], [2500, 2058]]] }];
  const data = build([road, bridge, ...rails, path([[2300, 1700], [2300, 2450]])]);
  const at = (x, z) => surfaceHeight(data.roadSurface, x * k, z * k, 30);
  let raised = 0;
  for (let x = 2160; x < 2290; x += 5) {
    const lane = at(x, 2048);
    if (lane < 12) continue;
    raised++;
    for (let z = 2048; z <= 2061; z += 0.5) assert.ok(at(x, z) > lane - 0.5, `a pit at ${x}/${z}: ${at(x, z)} under ${lane}`);
  }
  assert.ok(raised > 5, 'the tram climbs with the street');
});

test('both lanes under a mapped bridge clear the slab, walls and piers in both directions', () => {
  const data = build([path([[1540, 2048], [2550, 2048]], true),
  path([[2029, 1700], [2029, 2400]]), path([[2067, 1700], [2067, 2400]]),
  { cls: 'bridge', polygon: [[1570, 2032], [2400, 2023], [2530, 2034], [2530, 2062], [2400, 2073], [1570, 2064]] }]);
  for (const x of [2025, 2033, 2063, 2071]) for (const d of [-1, 1]) {
    const origin = point(data, x, 2048 - d * 90), { game, ground } = driver(data, origin);
    game.vehicle.heading = d > 0 ? Math.PI : 0;
    for (let i = 1; i <= 360; i++) {
      const at = point(data, x, 2048 + d * (i / 2 - 90));
      const hit = game.collisions.resolve(game.vehicle.position, at, game.vehicle.heading, 1, ground.wallClearance(1));
      assert.ok(!hit.stopped && !hit.slid, 'blocked below at ' + x + '/' + i);
      game.vehicle.position = at;
      ground.plantWheels(1 / 60, i * 17);
      assert.ok(Math.abs(game.altitude - 10.18) < 0.05, 'switched storeys');
    }
  }
});

test('a pitched bumper clears the first flat slab, but the same slab still has a solid side', () => {
  const at = [-8.44, 40.2];
  const { game, ground } = driver({}, at);
  const ring = [[-3, 2.1], [3, 2.1], [0, 6]].map(([x, y]) => offsetPosition(at, x, y));
  game.collisions.update(at, [{
    rings: [ring], crest: 0, roof: { half: 0, peak: 0, eaves: 0, ridgeA: null, ridgeB: null },
    bridge: { deck: true, top: [22.22, 22.22], bottom: [21.22, 21.22], third: [21.22, 22.22] },
  }]);
  const blocked = (altitude, grade) => {
    game.altitude = altitude;
    game.modelPitch = Math.atan(grade);
    return game.collisions.blocked(offsetPosition(at, 0, -0.5), at, 0, 1, ground.wallClearance(1));
  };
  assert.equal(blocked(22, 0.11), false);
  assert.equal(blocked(22, 0), true);
  assert.equal(blocked(21.6, 0.11), true);
  assert.equal(blocked(18, 0), false);
});

test('a grounded car crosses a small deck seam before the wheels catch up', () => {
  const at = [-8.44, 40.2];
  const { game, ground } = driver({}, at);
  const p = y => offsetPosition(at, 0, y);
  const ring = [[-4, 0], [4, 0], [0, 20]].map(([x, y]) => offsetPosition(at, x, y));
  const slab = {
    rings: [ring], crest: 0, roof: { half: 0, peak: 0, eaves: 0, ridgeA: null, ridgeB: null },
    bridge: { deck: true, top: [22.22, 22.22], bottom: [21.22, 21.22], third: [21.22, 22.22] },
  };
  game.collisions.update(at, [slab]);
  game.altitude = 22;
  game.map.groundAt = pos => pos[1] >= at[1] ? 22.22 : 22;
  const hit = () => game.collisions.resolve(p(-2.6), p(-1.9), 0, 1, ground.wallClearance(1));
  assert.deepEqual(hit(), { position: p(-1.9), stopped: false, slid: false });
  // The mapped plate can be flush. A road ribbon can also sit 18 cm
  // above the plate. Either way the wheels have to find that same road.
  game.map.groundAt = pos => pos[1] >= at[1] ? 22.4 : 22;
  assert.deepEqual(hit(), { position: p(-1.9), stopped: false, slid: false });
  for (const other of [22, 22.6]) {
    game.map.groundAt = () => other;
    assert.ok(hit().stopped || hit().slid, 'no supporting pavement on this slab');
  }
  game.map.groundAt = pos => pos[1] >= at[1] ? 22.4 : 22;
  ground.airborne = true;
  assert.ok(hit().stopped || hit().slid);
  ground.airborne = false;
  game.collisions.update(at, [{ ...slab, bridge: { ...slab.bridge, deck: false } }]);
  assert.ok(hit().stopped || hit().slid);
});

test('a bumper touching a rectangular deck samples the pavement inside its lip', () => {
  const at = [-8.44, 40.2];
  const { game, ground } = driver({}, at);
  const ring = [[-4, 0], [-4, 20], [4, 20], [4, 0]].map(([x, y]) => offsetPosition(at, x, y));
  const slab = {
    rings: [ring], crest: 0, roof: { half: 0, peak: 0, eaves: 0, ridgeA: null, ridgeB: null },
    bridge: { deck: true, top: [22.22, 22.22], bottom: [21.22, 21.22] },
  };
  game.collisions.update(at, [slab]);
  game.altitude = 22;
  const hit = () => game.collisions.resolve(offsetPosition(at, 0, -2.6), offsetPosition(at, 0, -1.9),
    0, 1, ground.wallClearance(1));
  game.map.groundAt = p => p[1] > at[1] ? 22.4 : 22;
  assert.deepEqual(hit(), { position: offsetPosition(at, 0, -1.9), stopped: false, slid: false });
  game.map.groundAt = () => 22;
  assert.ok(hit().stopped || hit().slid);
  game.map.groundAt = () => 22.4;
  game.collisions.update(at, [{ ...slab, bridge: { ...slab.bridge, deck: false } }]);
  assert.ok(hit().stopped || hit().slid);
});

test('stone arches have closed ends at every pier without more triangles or floating bands', () => {
  for (const [id, spans, limit] of [[4,3,2530], [7,4,2540]]) {
    let triangles = 0, ends = 0;
    const face = (corners, _, facing) => {
      triangles += (corners.length - 2) * (facing ? 1 : 2);
      if (facing || !corners.every(([, , h, y]) => h === 18 && y <= -0.9)) return;
      const xs = corners.map(c => c[0]), zs = corners.map(c => c[1]);
      assert.ok(Math.min(...zs) >= 30 && Math.max(...zs) <= 50);
      if (Math.max(...xs) - Math.min(...xs) < 1e-6 && Math.max(...zs) - Math.min(...zs) > 19.99) {
        assert.equal(Math.max(...corners.map(c => c[3])), -0.9);
        assert.ok(Math.min(...corners.map(c => c[3])) < -5);
        ends++;
      }
    };
    const mesh = { bridgeSolids: [], parapets: [], captureSurface: false, triangle: face, quad: face };
    buildBridgeSlabs(mesh, [{ id, layer: 1, own: true, ring: rect(10,30,170,50) }],
      [{ bridge: true, rail: false, foot: false, level: 1, deck: { pts: [[10,40],[170,40]], h: [18,18] } }], {
        span: 900, toMerc: 1, groundAt: () => 6, waterAt: x => x >= 26 && x <= 154 ? 6 : null,
        pierBlocked: () => false, openings: () => [],
      });
    assert.equal(ends, spans * 2);
    assert.ok(triangles <= limit);
  }
});

test('disjoint intervals of a fork leave the space between the arms entirely clear', () => {
  const ring = [[10, 10], [170, 10], [170, 22], [45, 22], [45, 58], [170, 58], [170, 70], [10, 70]];
  const mesh = { bridgeSolids: [], parapets: [], captureSurface: false, triangle() {}, quad() {} };
  const decks = [16, 64].map(z => ({
    bridge: true, foot: false, rail: false, level: 2,
    deck: { pts: [[10, z], [170, z]], h: [18, 18] },
  }));
  buildBridgeSlabs(mesh, [{ id: 1, layer: 2, own: true, ring }], decks, {
    span: 200, toMerc: 1, groundAt: () => 10, waterAt: () => null,
    pierBlocked: () => false, openings: () => [],
  });
  const s = Float32Array.from(mesh.bridgeSolids);
  let area = 0, piers = 0;
  for (let i = 0; i < s.length; i += 13) {
    const [x, z, u, v, r, t] = s.subarray(i, i + 6);
    if (s[i + 12] === 2) {
      const twice = Math.abs((u - x) * (t - z) - (v - z) * (r - x));
      assert.ok(twice > 0, 'a zero-area face is still a wall to a wheel');
      area += twice / 2;
    } else piers++;
    if (Math.min(x, u, r) > 45) assert.ok(Math.max(z, v, t) <= 22 || Math.min(z, v, t) >= 58);
  }
  assert.ok(piers > 0);
  assert.ok(Math.abs(area - (160 * 60 - 125 * 36)) < 0.01);
});

test('a short second level inside a tram bridge cannot tilt the plate across the street', () => {
  const ring = rect(10, 30, 150, 50);
  for (const rise of [0, 5]) {
    const mesh = { bridgeSolids: [], parapets: [], captureSurface: false, triangle() {}, quad() {} };
    const decks = [false, true].map(rail => ({
      bridge: true, foot: false, rail, level: 1,
      deck: {
        pts: [10, 65, 75, 85, 95, 150].map(x => [x, rail ? 43 : 40]),
        h: [0, 0, 1, 1, 0, 0].map(t => 18 + (rail ? t * rise : 0)),
      },
    }));
    const cover = buildBridgeSlabs(mesh, [{ id: 1, layer: 1, own: true, ring }], decks, {
      span: 200, toMerc: 1, groundAt: () => 10, waterAt: () => null,
      pierBlocked: () => false, openings: () => [],
    });
    assert.equal(cover(80, 40, 18), rise === 0);
    assert.equal(mesh.bridgeSolids.length > 0, rise === 0);
  }
});

test('a broad slab cannot block the draped street at its edge', () => {
  for (const height of [12, 16]) {
    const mesh = { bridgeSolids: [], parapets: [], captureSurface: false, triangle() {}, quad() {} };
    const decks = [{ bridge: true, foot: false, rail: false, level: 1,
      deck: { pts: [[10, 40], [150, 40]], h: [height, height], nodes: [0, 1] } }];
    const cover = buildBridgeSlabs(mesh, [{ id: 1, layer: 1, own: true, ring: rect(10, 30, 150, 50) }], decks, {
      span: 200, toMerc: 1, groundAt: () => 10, waterAt: () => null,
      groundRoadAt: (x, z) => z >= 48 && Math.abs(x - 80) <= 3 ? 10 : null,
      pierBlocked: () => false, openings: () => [],
    });
    assert.equal(cover(80, 40, height), height === 16);
    if (height === 12) assert.equal(mesh.bridgeSolids.length, 0);
  }
});

test('a bridge outline follows the climbing approach before the bridge tag starts', () => {
  const mesh = { bridgeSolids: [], parapets: [], captureSurface: false, triangle() {}, quad() {} };
  const decks = [
    { bridge: true, foot: false, rail: false, level: 1,
      deck: { pts: [[50, 40], [150, 40]], h: [18, 18], nodes: [2, 3] } },
    { bridge: false, foot: false, rail: false, level: 0,
      deck: { pts: [[10, 40], [30, 40], [50, 40]], h: [14.8, 16.4, 18], nodes: [0, 1, 2] } },
  ];
  const cover = buildBridgeSlabs(mesh, [{ id: 1, layer: 1, own: true, ring: rect(10, 30, 150, 50) }], decks, {
    span: 200, toMerc: 1, groundAt: () => 10, waterAt: () => null,
    pierBlocked: () => false, openings: () => [],
  });
  assert.ok(cover(20, 40, 15.6), 'the plate must meet the ramp inside the outline');
  assert.equal(cover(20, 40, 18), false, 'no horizontal shelf over the entrance');
  assert.ok(cover(90, 40, 18));
  const walk = { pts: [[7, 45], [14, 45], [90, 45], [150, 45]] };
  assert.ok(cover.sidewalk(walk, 1), 'the landing reaches the bank just outside the slab');
  assert.equal(cover.sidewalk(walk, 2), false, 'independent upper promenade');
  assert.equal(cover.sidewalk({ pts: [[70, 31], [70, 49]] }, 1), false, 'transverse footbridge');
  assert.equal(cover.sidewalk({ pts: [[10, 55], [150, 55]] }, 1), false, 'parallel but outside');
});

test('a short lower approach inside a wide outline keeps its own deck and headroom', () => {
  const outlined = h => {
    const mesh = { bridgeSolids: [], parapets: [], captureSurface: false, triangle() {}, quad() {} };
    const road = (z, y, bridge, x0, x1) => ({
      bridge, rail: false, foot: false, level: +bridge,
      deck: { pts: [[x0, z], [x1, z]], h: [y, y] },
    });
    const cover = buildBridgeSlabs(mesh, [{ id: 1, layer: 1, own: true, ring: rect(10, 30, 190, 60) }],
      [road(38, 18, true, 10, 190), road(53, h, false, 90, 98)], {
        span: 200, toMerc: 1, groundAt: () => 10, waterAt: () => null,
        pierBlocked: () => false, openings: () => [],
      });
    return { cover, mesh };
  };
  const split = outlined(15.8);
  assert.equal(split.cover(94, 38, 18), false, 'the through lane must emit its own structure');
  assert.deepEqual(split.mesh.bridgeSolids, [], 'no common plate across the lower lane');
  for (const h of [18, 12]) {
    const { cover, mesh } = outlined(h);
    assert.ok(cover(94, 38, 18), 'keep a common slab for an even surface or a clear underpass');
    assert.ok(mesh.bridgeSolids.length > 0);
  }
});

test('a shared junction plane cannot pull an approach below its uphill shoulder', () => {
  const driveAt = (_x, z) => 8 + (z - 10) * 0.1;
  const deck = {
    pts: [[0, 10], [4, 10], [8, 10]], h: [8, 8, 8], frame: [[0, 1], [0, 1], [0, 1]], half: [3, 3, 3],
    junctions: [{ origin: [4, 10], radius: 5, h: 8, dx: 0, dz: 0 }],
    approach: { at: { driveAt, cell: 32 }, flat: [0, 0.2, 0], rise: [0, 0, 0], lift: 0.13, left: [], right: [] },
  };
  assert.equal(deckHeight(deck, 1, 4, 13), 8.3);
  assert.equal(deckHeight(deck, 1, 4, 10), 8);
  for (const { corners } of roadPavement(deck, 3).flat()) for (const [x, z, h, lift] of corners) {
    assert.ok(h + lift >= driveAt(x, z) + 0.129);
  }
});

test('the pavement of a wide bridge meets a sloping bank outside the traffic lanes', () => {
  const groundAt = (x, z) => 17.8 + (z - 50) * 0.1 - Math.min(7, Math.abs(x - 10) * 0.4);
  const surface = [];
  const mesh = { bridgeSolids: [], parapets: [], captureSurface: false, quad() {},
    triangle(face) { if (this.captureSurface) surface.push(...face); } };
  const deck = { pts: [[10, 50], [50, 50]], h: [18, 18] };
  buildBridgeSlabs(mesh, [{ id: 1, layer: 2, own: true, ring: rect(10, 42, 50, 58) }],
    [{ bridge: true, foot: false, rail: false, level: 2, deck }], {
      span: 64, toMerc: 1, groundAt, waterAt: () => null, pierBlocked: () => false, openings: () => [],
    });
  assert.ok(surface.some(([x, z]) => groundAt(x, z) > 18.3));
  for (const [x, z, base, lift] of surface) assert.ok(base + lift >= groundAt(x, z));
});

test('an upper bridge never plants a pier on another deck over water', () => {
  const mesh = { bridgeSolids: [], parapets: [], captureSurface: false, triangle() {}, quad() {} };
  const deck = { pts: [[10, 50], [50, 50]], h: [18, 18] };
  buildBridgeSlabs(mesh, [{ id: 1, layer: 2, own: true, ring: rect(10, 42, 50, 58) }],
    [{ bridge: true, foot: false, rail: false, level: 2, deck }], {
      span: 64, toMerc: 1, groundAt: () => 0, waterAt: x => x >= 18 && x < 49 ? 2 : null,
      pierBlocked: (_x, z) => z >= 47 && z <= 53, openings: () => [],
    });
  const s = mesh.bridgeSolids;
  let columns = 0;
  for (let i = 0; i < s.length; i += 13) {
    if (s[i + 12] !== 0) continue;
    const zs = [1, 3, 5, 7].map(n => s[i + n]);
    assert.ok(Math.min(...zs) > 53 || Math.max(...zs) < 47);
    columns++;
  }
  assert.ok(columns > 0);
});

test('parapets turn the corner at the edge of a branching deck, with or without a mapped slab', () => {
  const scene = [
    path([[1450, 2048], [2000, 2048], [2640, 2048]], true),
    path([[2000, 2048], [2360, 2240]], true),
    path([[2050, 1750], [2050, 2400]]),
  ];
  for (const mapped of [false, true]) {
    const data = build(mapped ? [...scene, { cls: 'bridge', polygon: rect(1560, 2029, 2500, 2067) }] : scene);
    const solids = data.bridgeSolids, tips = [];
    for (let i = 0; i < solids.length; i += 13) {
      if (solids[i + 12] || Math.abs(solids[i + 9] - solids[i + 8] - 0.7) > 0.001) continue;
      const points = [0, 2, 4, 6].map(n => [solids[i + n] / k, solids[i + n + 1] / k]);
      if (Math.hypot(points[0][0] - points[3][0], points[0][1] - points[3][1]) > 0.1) {
        tips.push(points[0], points[1]);
      }
      for (const [x, z] of points) {
        if (x < 1950 || x > 2150) continue;
        const distance = Math.min(Math.abs(z - 2048), x < 2000 ? Infinity
          : Math.abs((x - 2000) * 192 - (z - 2048) * 360) / Math.hypot(192, 360));
        assert.ok(distance * k * data.metersScale >= 3, 'wall in a lane at ' + [x, z]);
      }
    }
    const near = tips.filter(([x]) => x > 1950 && x < 2150);
    assert.ok(near.length > 10);
    for (const [x, z] of near) {
      assert.ok(tips.filter(([u, v]) => Math.hypot(x - u, z - v) < 0.03).length >= 2,
        'open parapet at ' + [x, z]);
    }
  }
});

test('traffic follows its own support and ignores vehicles above and below it', () => {
  const data = build([path([[1540, 2048], [2550, 2048]], true), path([[2048, 1700], [2048, 2400]])]);
  const position = point(data, 2048, 2048);
  const { world } = driver(data, position);
  const upper = { id: 'upper', spawnLevel: 1, position, heading: 0, car: { length: 4.2 }, controller: { speed: 9 } };
  const lower = { ...upper, id: 'lower', spawnLevel: 0 };
  for (let frame = 0; frame < 5; frame++) {
    const ground = (p, hint) => {
      assert.notEqual(hint, undefined);
      return world.groundAt(...p, hint ?? undefined);
    };
    assert.ok(followRoad(upper, ground) > 15);
    assert.ok(followRoad(lower, ground) < 11);
  }
  const other = { id: 'upper', altitude: upper.roadAltitude, position: offsetPosition(position, 0, -3) };
  assert.ok(canReverse(lower, [other]));
  assert.ok(!canReverse(lower, [{ ...other, altitude: lower.roadAltitude }]));
  const keys = new Set(['KeyW']);
  giveWay(lower, [{ ...other, position: offsetPosition(position, 0, 3) }], keys, 1 / 60, 1000, 8);
  assert.deepEqual([...keys], ['KeyW']);
});

test('staggered railway bridge ends share a gentle grade across both long approaches', () => {
  const map = new Map();
  for (const [j, start] of [300, 365].entries()) {
    const z = 100 + j * 5;
    for (const [a, b, bridge] of [[0, start, false], [start, 690, true], [690, 1000, false]]) {
      map.set(map.size, way([[a, z], [b, z]], bridge, true));
    }
  }
  map.set(6, way([[495, 0], [495, 200]], false));
  const plan = planBridges(map, 1000, 1000, flat);
  const height = (id, x) => {
    for (let j = id; j < id + 3; j++) for (const d of plan.get(j).decks) for (let i = 1; i < d.pts.length; i++) {
      if (x < d.pts[i - 1][0] || x > d.pts[i][0]) continue;
      const t = (x - d.pts[i - 1][0]) / (d.pts[i][0] - d.pts[i - 1][0]);
      return d.h[i - 1] + t * (d.h[i] - d.h[i - 1]);
    }
    return 10;
  };
  assert.ok(height(0, 495) > 15 && height(3, 495) > 15);
  for (let x = 1; x < 1000; x++) {
    assert.ok(Math.abs(height(0, x) - height(3, x)) < 0.1, 'pair at ' + x);
    for (const id of [0, 3]) assert.ok(Math.abs(height(id, x) - height(id, x - 1)) < 0.022, 'grade at ' + x);
  }
});

function meshHits(mesh, x, z) {
  const result = [];
  const { positions: p, index: I, uvs } = mesh;
  for (let j = 0; j < I.length; j += 3) {
    const a = I[j] * 3, b = I[j + 1] * 3, c = I[j + 2] * 3, dx = x - p[a], dz = z - p[a + 2], u = p[b] - p[a], v = p[b + 2] - p[a + 2], s = p[c] - p[a], t = p[c + 2] - p[a + 2];
    const den = u * t - v * s;
    if (Math.abs(den) < 1e-8) continue;
    const l = (dx * t - dz * s) / den, m = (dz * u - dx * v) / den;
    if (l >= -1e-6 && m >= -1e-6 && l + m <= 1.000001) result.push({ height: +(p[a + 1] * 100).toFixed(2), u: uvs ? +(uvs[a / 3 * 2] * (1 - l - m) + uvs[b / 3 * 2] * l + uvs[c / 3 * 2] * m).toFixed(3) : null });
  } return result;
}


test('multipart lines share the same gravel and one sleeper bed through a railway switch', () => {
  const rail = lines => ({ cls: 'rail', sub: 'rail', lines });
  for (const group of [lines => [rail(lines)], lines => lines.map(l => rail([l]))]) {
    const straight = [[1000, 1500], [1400, 1500]];
    const yard = build(group([straight, [[1400, 1530], [1300, 1518], [1200, 1510], [1000, 1510]]]));
    for (let x = 1001; x < 1199; x += 5) for (let z = 1500; z < 1510; z += .15)
      assert.ok(meshHits(yard.rails, x * k, z * k).length, 'missing gravel at ' + x + '/' + z);
    const fork = build(group([straight, [[1000, 1500], [1120, 1510], [1400, 1510]]]));
    // Probe inside faces, away from the terrain grid shared by two triangles.
    for (let i = 3.137; i < 85; i += 3) {
      const hits = meshHits(fork.rails, (1000 + i) * k, (1500 + i / 24) * k);
      assert.equal(hits.filter(h => h.height === 6).length, 1, 'sleepers at ' + i);
    }
  }
});

test('dash positions follow distance along a street and its elevated counterpart', () => {
  const line = [[1600, 2048], [1787, 2048], [2211, 2048], [2500, 2048]];
  for (const bridge of [false, true]) {
    const { roadMarks, roadSurface, metersScale } = build(
      [{ cls: 'motorway', bridge, lines: [line] }],
      bridge ? rect(1720, 1800, 2380, 2300) : undefined
    );
    const z = line[0][1] * k;
    assert.equal(surfaceHeight(roadSurface, 2000 * k, z, undefined, 'deck') != null, bridge);
    // The intermediate vertices and the terrain cells fall inside the pattern.
    for (let s = 0.125; s < 340; s += 0.25) {
      const x = line[0][0] * k + s / metersScale;
      assert.equal(meshHits(roadMarks, x, z).length > 0, s % 9 < 3, 'dash at ' + [bridge, s]);
    }
  }
});

test('continuous edge paint meets across a bend, including a split or reversed feature', () => {
  const a = [1748,2048], b = [2048,2048], c = [2348,2098];
  for (const lines of [[[a,b,c]], [[a,b],[b,c]], [[a,b],[c,b]]]) {
    const { roadMarks, metersScale } = build(lines.map(line => path(line)));
    const angle = Math.atan2(50,300);
    for (const offset of [-3.695, 0, 3.695]) {
      const joint = -offset * Math.tan(angle/2);
      for (let i = -50; i <= 50; i++) {
        const s = i / 50, theta = i > 0 ? angle : 0;
        const x = b[0]*k + (joint + Math.cos(theta)*s) / metersScale;
        const z = b[1]*k + (offset + Math.sin(theta)*s) / metersScale;
        assert.ok(meshHits(roadMarks, x, z).length, 'gap at ' + [lines.length, offset, s]);
      }
    }
  }
});

test('a bridge approach keeps both solid guards down to the bank', () => {
  const { bridgeSolids: solids } = build([
    path([[1300,2048], [1900,2048]]),
    path([[1900,2048], [2200,2048]], true),
    path([[2200,2048], [2700,2048]]),
    path([[1910,1600], [1910,2400]]),
  ]);
  const banks = new Set();
  for (let i = 0; i < solids.length; i += 13) {
    if (solids[i+12] || Math.abs(solids[i+9]-solids[i+8]-0.7) > 0.001) continue;
    for (const j of [0,2]) {
      if (solids[i+j] / k < 1900 && solids[i+8+j] < 10.2) banks.add(Math.sign(solids[i+1+j] - 2048*k));
    }
  }
  assert.deepEqual(banks, new Set([-1,1]));
});

test('railway wires stay below the pavement of the crossing bridge', () => {
  const {roads, roadSurface} = build([
    path([[1800,2048],[2300,2048]], true),
    {cls:'rail', sub:'rail', lines:[[[2048,1600],[2048,2500]]]},
  ]);
  let samples = 0;
  for (let i = 0; i < roads.positions.length; i += 3) {
    if (roads.colors[i] !== 42 || roads.colors[i+1] !== 45 || roads.colors[i+2] !== 48) continue;
    const [x,y,z] = roads.positions.subarray(i,i+3);
    if (Math.abs(x - 2048*k) > 1 || Math.abs(z - 2048*k) > 9) continue;
    const surface = surfaceHeight(roadSurface, x, 2048*k, 15, 'deck');
    assert.ok(roads.ground[i/3] + y < surface - 0.9);
    samples++;
  }
  assert.ok(samples > 0);
});

test('a side street only interrupts the edge it actually crosses', () => {
  const { roadMarks, metersScale } = build([
    path([[1650, 2048], [2048, 2048], [2450, 2048]]),
    { cls: 'minor', lines: [[[2048, 2048], [2100, 1800]]] },
  ]);
  const edge = (8.09 / 2 - 0.35) / metersScale;
  for (let s = -6; s <= 6; s += 0.25) for (const offset of [0, edge]) {
    assert.ok(meshHits(roadMarks, 2048 * k + s / metersScale, 2048 * k + offset).length, 'break at ' + s + '/' + offset);
  }
  assert.equal(meshHits(roadMarks, 2048 * k, 2048 * k - edge).length, 0);
});

test('a stairwell or its lift must fit entirely outside the neighbouring house', () => {
  const check = (left, expected) => {
    const data = build([], null, undefined, [{ cls: 'building', polygon: rect(left, 2010, 2110, 2080) }]);
    const vt = new VectorTile(new PbfReader(new Uint8Array(data.raw)));
    const occupied = buildingSites(vt, 4096, []);
    const faces = [];
    stairTower({ quad: c => faces.push(...c) }, [2048, 2048], [1, 0], 1, 10, 15.5, undefined, occupied);
    const extent = Math.max(0, ...faces.map(([x]) => x - 2048));
    assert.ok(Math.abs(extent - expected) < 0.03, 'tower length ' + extent);
  };
  check(2058, 5.8);
  check(2052, 2.22);
  check(2049, 0);
});

test('only a clear, unique facing street completes a dangling viaduct approach', () => {
  const street = path([[1400, 2048], [1960, 2048]]);
  const bridge = path([[2160, 2048], [2700, 2048]], true);
  const railway = { cls: 'rail', sub: 'rail', lines: [[[2188, 1650], [2188, 2410]]] };
  const atGap = data => surfaceHeight(data.roadSurface, 2060 * k, 2048 * k);
  const data = build([street, bridge, railway]);
  assert.equal(data.repairedRoads, true);
  assert.ok(atGap(data) != null);
  const { game, ground } = driver(data, point(data, 1840, 2048));
  for (let i = 1; i <= 800; i++) {
    const x = 1840 + i / 2, at = point(data, x, 2048), h = game.altitude;
    const hit = game.collisions.resolve(game.vehicle.position, at, game.vehicle.heading, 1, ground.wallClearance(1));
    assert.ok(!hit.stopped && !hit.slid, 'blocked at ' + x);
    game.vehicle.position = at;
    ground.plantWheels(1 / 60, i * 17);
    assert.ok(Math.abs(game.altitude - h) < 0.04, 'step at ' + x);
  }
  assert.equal(atGap(build([street, bridge, railway], null, undefined, [{ cls: 'building', polygon: rect(2030, 2035, 2050, 2061) }])), null);
  const blocked = build([street, bridge, railway], rect(2050, 2000, 2070, 2100));
  assert.equal(atGap(blocked), null);
  assert.equal(blocked.repairedRoads, false);
  assert.equal(atGap(build([street, bridge, railway, path([[1400, 2080], [1960, 2080]])])), null);
  assert.equal(atGap(build([street, path([[2160, 2048], [2700, 2048]])])), null);
});

function bridgeWalls(data) {
  const walls = [];
  for (let i = 0; i < data.bridgeSolids.length; i += 13) {
    const [x, z, u, v, , , , , bottom, top, , , type] = data.bridgeSolids.subarray(i, i + 13);
    if (!type) walls.push({ x: x / k, z: z / k, u: u / k, v: v / k, bottom, top });
  }
  return walls;
}

test('a bridge abutment closes the bank but retreats behind a lower carriageway', () => {
  for (const crossing of [2026, 2006]) {
    const data = build([
      path([[1230, 2048], [2000, 2048]]), path([[2000, 2048], [2300, 2048]], true),
      path([[crossing, 1730], [crossing, 2400]]),
    ]);
    const walls = bridgeWalls(data).filter(w => Math.abs(w.x - w.u) < 0.01 && Math.abs(w.z - w.v) > 20 &&
      w.bottom < 10 && w.top > 13 && w.x > 1950 && w.x < 2010);
    assert.equal(walls.length, 1);
    const x = walls[0].x;
    if (crossing === 2026) assert.ok(Math.abs(x - 2000) < 0.01);
    else assert.ok(x < crossing - 10);
    // Both the buried edge and the top of the visible face exist in the mesh.
    const { positions, ground } = data.roads;
    const edge = [];
    for (let j = 0; j < ground.length; j++) if (Math.abs(positions[j * 3] / k - x) < 0.01 &&
        Math.abs(positions[j * 3 + 2] / k - walls[0].z) < 0.01) edge.push(ground[j] + positions[j * 3 + 1]);
    assert.ok(edge.some(y => y < 10) && edge.some(y => Math.abs(y - walls[0].top) < 0.01));
    const { game, ground: contact } = driver(data, point(data, crossing, 2020));
    for (let y = 2021; y <= 2076; y++) {
      const hit = game.collisions.resolve(point(data, crossing, y - 1), point(data, crossing, y), Math.PI, 1, contact.wallClearance(1));
      assert.ok(!hit.stopped && !hit.slid, 'passage below the bridge at ' + y);
    }
  }
});

test('only a building that survives the bridge clearance check keeps a raised driveway open', () => {
  const roads = [path([[1900, 2048], [1950, 2048]]), path([[1950, 2048], [2510, 2048]], true),
    path([[1965, 1700], [1965, 2450]])];
  const barrier = data => bridgeWalls(data).filter(w => Math.abs(w.x - 1900) < 0.01 && Math.abs(w.u - 1900) < 0.01 &&
    Math.abs(w.v - w.z) > 10 && w.top - w.bottom > 0.65 && w.top - w.bottom < 0.75);
  const data = build(roads);
  assert.equal(barrier(data).length, 1);
  const garage = x => build(roads, null, undefined, [{ cls: 'building', polygon: rect(1850, 2010, x, 2085) }]);
  const entrance = garage(1899);
  assert.equal(entrance.buildings.footprints.heights.length, 1);
  assert.equal(barrier(entrance).length, 0);

  // A metre too far over the driveway: the front moves back to where it starts.
  const trimmed = garage(1903);
  const front = Math.max(...[...trimmed.buildings.footprints.coords].filter((_, i) => i % 2 === 0)) / k;
  assert.ok(front <= 1900 && front > 1899.5);
  assert.equal(barrier(trimmed).length, 0);

  const removed = garage(1925);
  assert.equal(removed.buildings.footprints.heights.length, 0);
  assert.equal(barrier(removed).length, 1);
  assert.deepEqual(removed.roadSurface.triangles, data.roadSurface.triangles);
});

test('a transverse footpath on the same bridge cannot block the carriageway above an underpass', () => {
  const data = build([
    path([[1650, 2048], [2450, 2048]], true),
    path([[2048, 1660], [2048, 2420]]),
    { cls: 'path', sub: 'footway', bridge: true, lines: [[[2070, 1990], [2070, 2110]]] },
  ]);
  const upper = x => point(data, x, 2048);
  const { game, ground } = driver(data, upper(2000));
  const h = game.map.groundAt(upper(2048), 16);
  assert.ok(h - game.map.groundAt(upper(2048), 10) > 4);
  for (const [at, heading, height] of [[upper, Math.PI / 2, h], [y => point(data, 2048, y), Math.PI, 10]]) {
    game.altitude = game.map.groundAt(at(2010), height);
    for (let i = 2011; i <= 2090; i++) {
      const hit = game.collisions.resolve(at(i - 1), at(i), heading, 1, ground.wallClearance(1));
      assert.ok(!hit.stopped && !hit.slid, 'blocked at ' + i);
      const next = game.map.groundAt(at(i), game.altitude);
      assert.ok(Math.abs(next - game.altitude) < 0.2);
      game.altitude = next;
    }
  }
});

test('a level crossing follows a raised railway approach while the next street stays below its bridge', () => {
  const rail = (a, b, bridge) => ({ cls: 'rail', sub: 'rail', bridge, lines: [[[2048, a], [2048, b]]] });
  const data = build([rail(1200, 2190, false), rail(2190, 2470, true),
    path([[1600, 2000], [2460, 2000]]), path([[1600, 2310], [2460, 2310]])]);
  const at = x => point(data, x, 2000);
  const { game, ground } = driver(data, at(2010));
  assert.ok(game.map.groundAt(at(2048), 13) > 11.5);
  assert.ok(game.map.groundAt(point(data, 2048, 2310), 10) < 10.3);
  for (let x = 2011; x <= 2085; x++) {
    game.altitude = game.map.groundAt(at(x - 1), game.altitude);
    const hit = game.collisions.resolve(at(x - 1), at(x), Math.PI / 2, 1, ground.wallClearance(1));
    assert.ok(!hit.stopped && !hit.slid, 'railway wall at ' + x);
  }
});

test('a pier in the wet half of a high bank cell reaches below the actual waterline', () => {
  const dem = Float32Array.from({ length: 256 ** 2 }, (_, index) => {
    const x = (index % 256 + 0.5) * 16;
    return x > 1860 && x < 2350 ? 2 : 23;
  });
  const data = build([path([[1740, 2048], [2480, 2048]], true)], rect(1860, 1600, 2350, 2440), dem);
  const pier = bridgeWalls(data).find(w => w.x > 1860 && w.x < 1870 && w.top > 20);
  assert.ok(pier);
  assert.ok(pier.bottom < data.ground.waterAreas[0].level - 1);
  const { positions, ground } = data.roads;
  assert.ok(ground.some((g, i) => Math.abs(positions[i * 3] / k - pier.x) < 0.01 &&
    Math.abs(positions[i * 3 + 2] / k - pier.z) < 0.01 && Math.abs(g + positions[i * 3 + 1] - pier.bottom) < 0.001));
});

test('both solid lines stay on a narrowing bridge approach and return to normal width', () => {
  const { roadMarks, metersScale } = build([
    path([[1600,2000], [2480,2000]]),
    path([[1600,2011], [1950,2011]]),
    path([[1950,2011], [2480,2011]], true),
    path([[2040,2006], [2040,2400]]),
  ]);
  // The climb yields to the parallel street. Follow the outside of the
  // usable pavement on each side, including both borders of the paint.
  const narrow = 11 * k * metersScale - 2.45 - 0.30 - 0.35;
  for (const [x, offset] of [[1860,narrow], [1880,narrow], [1900,narrow], [2000,3.695]]) {
    for (const side of [-1, 1]) for (const delta of [-0.055, 0, 0.055]) {
      const z = 2011 * k + side * (offset + delta) / metersScale;
      assert.ok(meshHits(roadMarks, x * k, z).length, 'gap at ' + [x, side, delta]);
    }
  }
});

test('paint across a sloping bend rests on the same triangles as the deck', () => {
  const data = build([
    path([[1300,2048], [1900,2048]]),
    path([[1900,2048], [1980,2048], [2040,2072], [2200,2072]], true),
    path([[2200,2072], [2700,2072]]),
    path([[2040,1650], [2040,2400]]),
  ]);
  const { roadMarks: m, roadSurface } = data;
  let tested = 0;
  for (let i = 0; i < m.index.length; i += 3) {
    const ids = m.index.subarray(i, i + 3);
    const mean = f => (f(ids[0]) + f(ids[1]) + f(ids[2])) / 3;
    const x = mean(j => m.positions[3*j]), z = mean(j => m.positions[3*j+2]);
    const y = mean(j => m.ground[j] + m.positions[3*j+1]);
    if (y < 11 || m.colors[3*ids[0]] !== 232) continue;
    const road = surfaceHeight(roadSurface, x, z, y, 'deck');
    assert.ok(road != null && Math.abs(y - road - 0.02) < 0.002, 'floating or hidden stripe');
    tested++;
  }
  assert.ok(tested > 20);
});

test('overlapping ramp lanes share a grade before their separate bridge approaches diverge', () => {
  const ramp = (points, bridge = false) => ({ ...way(points, bridge), width: 8, half: 5.5, ramp: true, oneway: true });
  const plan = planBridges(new Map([
    [1, ramp([[10,100], [100,100], [130,85]])], [2, ramp([[130,85], [200,85]], true)],
    [3, ramp([[10,106], [100,106], [137,121]])], [4, ramp([[137,121], [207,121]], true)],
    [5, way([[140,40], [140,100]], false)], [6, way([[147,110], [147,160]], false)],
  ]), 300, 300, flat);
  const height = (id, x) => {
    const d = plan.get(id).decks[0];
    const i = d.pts.findIndex(p => p[0] > x);
    const t = (x - d.pts[i-1][0]) / (d.pts[i][0] - d.pts[i-1][0]);
    return d.h[i-1] + t * (d.h[i] - d.h[i-1]);
  };
  for (let x = 70; x < 100; x += 2) assert.ok(Math.abs(height(1, x) - height(3, x)) < 0.05);
  for (const id of [2, 4]) assert.ok(Math.max(...plan.get(id).decks[0].h) > 15);
});

test('a low raised junction shares its grade over the full overlapping width', () => {
  const plan = planBridges(new Map([
    [1, way([[10,100], [64.2,100.3], [65,100], [130,100]], false)],
    [2, way([[130,100], [220,100]])], [3, way([[65,100], [65,215]], false)],
    [4, way([[136,40], [136,160]], false)],
  ]), 300, 300, flat);
  const d = plan.get(1).decks[0];
  const j = d.pts.findIndex(([x]) => x === 65);
  assert.ok(j > 0 && d.h[j] > 10.15 && d.h[j] < 11);
  for (const i of [j-1, j+1]) assert.ok(Math.abs(d.h[j] - d.h[i]) < 0.1);
});

for (const link of [true, false]) test(`a rising ${link ? 'slip road' : 'ordinary street'} shares the through lane until the two ground approaches part`, () => {
  const ramp = points => ({ ...way(points, false), ramp: link, width: 6.2 });
  const plan = planBridges(new Map([
    [1, ramp([[0, 100], [100, 100], [300, 100]])], [2, ramp([[100, 100], [150, 120]])],
    [3, way([[150, 120], [250, 160]])], [4, way([[160, 115], [160, 200]], false)],
  ]), 300, 300, flat);
  const deck = id => plan.get(id).decks[0];
  const height = (d, x) => {
    const i = d.pts.findIndex(p => p[0] > x);
    assert.ok(i > 0);
    const t = (x - d.pts[i - 1][0]) / (d.pts[i][0] - d.pts[i - 1][0]);
    return d.h[i - 1] * (1 - t) + d.h[i] * t;
  };
  for (let x = 102; x < 118; x += 2) {
    assert.ok(Math.abs(height(deck(1), x) - height(deck(2), x)) < 0.45, 'wall through the fork at ' + x);
  }
  assert.ok(height(deck(3), 160) > 14.5);
});

test('a fork cap fills the outside corner without a flat shelf over the descending stem', () => {
  const data = build([
    path([[1710, 2048], [2000, 2048]]),
    path([[2000, 2048], [2060, 2048]]), path([[2060, 2048], [2320, 2048]], true),
    path([[2000, 2048], [2020, 2054]]), path([[2020, 2054], [2280, 2140]]),
    path([[2090, 1980], [2090, 2052]]),
  ]);
  const height = x => surfaceHeight(data.roadSurface, x * k, 2048 * k, undefined, 'deck');
  assert.ok(height(2000) > 11 && height(2000) - height(1984) > 0.3);
  for (let x = 1984; x < 2000; x += 0.5) {
    assert.ok(Math.abs(height(x + 0.5) - height(x)) < 0.06, 'vertical lip at ' + x);
  }
});

test('raised streets split at a transverse junction meet without a step or a barrier', () => {
  const data = build([
    path([[1300, 2048], [2000, 2048]]), path([[2000, 2048], [2070, 2048]]),
    path([[2070, 2048], [2440, 2048]], true), path([[2100, 1750], [2100, 2380]]),
    path([[2000, 1700], [2000, 2048]]),
  ]);
  const { game, ground } = driver(data, point(data, 1970, 2048));
  for (let x = 1970; x < 2030; x++) {
    const a = point(data, x, 2048), b = point(data, x + 1, 2048);
    game.altitude = game.map.groundAt(a, 13);
    assert.ok(Math.abs(game.altitude - game.map.groundAt(b, game.altitude)) < 0.07, 'step at ' + x);
    const hit = game.collisions.resolve(a, b, Math.PI / 2, 1, ground.wallClearance(1));
    assert.ok(!hit.stopped && !hit.slid, 'barrier at ' + x);
  }
});

test('a raised T landing on an unsplit source segment is never fenced off as a dead end', () => {
  const data = build([
    path([[1300, 2048], [2070, 2048]]), path([[2070, 2048], [2440, 2048]], true),
    path([[2100, 1750], [2100, 2380]]), path([[2000, 1700], [2000, 2048]]),
  ]);
  const { game, ground } = driver(data, point(data, 2000, 2020));
  assert.ok(game.map.groundAt(point(data, 2000, 2048), 13) > 11.5);
  for (let z = 2020; z < 2048; z++) {
    const a = point(data, 2000, z), b = point(data, 2000, z + 1);
    game.altitude = game.map.groundAt(a, 13);
    const hit = game.collisions.resolve(a, b, Math.PI, 1, ground.wallClearance(1));
    assert.ok(!hit.stopped && !hit.slid, 'false dead end at ' + z);
  }
});

test('a slip road ending inside another deck remains open even when their axes miss', () => {
  const data = build([
    path([[1400, 2048], [2700, 2048]], true), path([[1600, 2100], [2150, 2054]], true),
    path([[2120, 1700], [2120, 2360]]),
  ]);
  assert.ok(surfaceHeight(data.roadSurface, 2152 * k, 2054 * k) > 13);
  const caps = bridgeWalls(data).filter(w => Math.abs((w.x + w.u) / 2 - 2150) < 0.1 &&
    Math.abs((w.z + w.v) / 2 - 2054) < 0.1 && Math.abs(w.z - w.v) > 12);
  assert.equal(caps.length, 0);
});

test('a bank ridge between three clear corners cannot pierce the slab after recess', () => {
  const ground = (x,z) => 12 - Math.abs(10-x-z) * 0.25;
  const face = [[1,1,11,0.1],[9,9,11,0.1],[1,3,11,0.1]];
  const pieces = [];
  fitBank(face,10,ground,0.02,p=>pieces.push(p));
  assert.ok(pieces.length > 1);
  const surface = buildRoadSurface(Float32Array.from(pieces.flat().flatMap(([x,z,h,y])=>[x,h+y,z])));
  for(let x=1.5;x<8.9;x+=0.1) {
    const z=x+0.01;
    assert.ok(surfaceHeight(surface,x,z) >= ground(x,z)+0.019);
  }
  const high = [];
  fitBank(face,10,()=>3,0.02,p=>high.push(p));
  assert.deepEqual(high,[face]);
});

test('a rising bank only lifts the part it touches and preserves the sleeper coordinates', () => {
  const ground = (x,z) => 10 + (x-2)*0.25;
  for (const lift of [0.04,0.06,0.115]) {
    const face = [[0,0,10,lift,-1,4],[4,0,10,lift,1,4],[0,4,10,lift,-1,6]];
    const pieces = [];
    fitBank(face,10,ground,lift,p=>pieces.push(p));
    const surface = buildRoadSurface(Float32Array.from(pieces.flat().flatMap(([x,z,h,y])=>[x,h+y,z])));
    for (const [x,z,,,u,v] of pieces.flat()) {
      assert.ok(Math.abs(u-(x/2-1)) < 1e-6);
      assert.ok(Math.abs(v-(4+z/2)) < 1e-6);
    }
    for (let x=0.1; x<=3.8; x+=0.1) {
      const expected = Math.max(10,ground(x,0.05))+lift;
      assert.ok(Math.abs(surfaceHeight(surface,x,0.05)-expected)<1e-5);
    }
  }
});

test('a contact split across the shoreline never lowers a deck into water or cuts into the dry bank', () => {
  for (const shore of [0.1, 2]) {
    const terrain = x => x < shore ? 11 : 5;
    const pieces = [];
    fitBank([[0,0,10,0.04],[4,0,10,0.04],[0,4,10,0.04]],10,terrain,0.04,p=>pieces.push(p));
    for (const [x,,h,y] of pieces.flat()) assert.ok(h + y >= Math.max(10,terrain(x)) + 0.039);
  }
});

test('a slip road turning across the stem before separation retains its own sections', () => {
  const arm = (pts,nodes) => ({pts,nodes,frame:pts.map(()=>[0,1]),h:pts.map(()=>12),
    bed:pts.map(()=>7),half:pts.map(()=>4),s:pts.map((_,i)=>8*i)});
  const stem=arm([[0,40],[10,40]],[0,1]);
  const main=arm([[10,40],[18,40],[26,40],[34,40]],[1,2,3,4]);
  const turn=arm([[10,40],[18,43],[21,49],[24,56]],[1,5,6,7]);
  const plan=new Map([stem,main,turn].map((d,i)=>[i,{decks:[d]}]));
  joinRoadForks(plan,()=>({foot:false}),1);
  assert.equal(turn.seams,undefined);
  assert.equal(main.seams,undefined);
  assert.equal(turn.pts.length,4);
});

test('a low bridge along a slope is guarded on the side a wheel can drop off, and only there', () => {
  // the ground falls 16 cm a metre to the south, a low bridge runs across the fall: its axis never stands high
  const size = 256, dem = new Float32Array(size ** 2);
  const perPixel = tileSpan(tile.z) / size * 0.763;
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) dem[z * size + x] = 60 - (z - 128) * perPixel * 0.16;
  const { bridgeSolids: solids, metersScale } = build([
    path([[1300,2048], [1900,2048]]),
    path([[1900,2048], [2200,2048]], true),
    path([[2200,2048], [2700,2048]]),
  ], undefined, dem);
  const length = { upper: 0, lower: 0 };
  for (let i = 0; i < solids.length; i += 13) {
    if (solids[i+12] || Math.abs(solids[i+9]-solids[i+8]-0.7) > 0.001) continue;
    length[solids[i+1] > 2048 * k ? 'lower' : 'upper'] += Math.abs(solids[i] - solids[i+2]) * metersScale;
  }
  assert.ok(length.lower > 100 && length.upper === 0, JSON.stringify(length));
});

test('two viaducts parting at a sharp angle keep a guard along the whole outer edge', () => {
  const viaduct = (cls, ...line) => ({ cls, bridge: true, lines: [line] });
  for (const [arm, down, away] of [['motorway', 0, 30], ['motorway', 10, 40], ['motorway', -20, 20], ['minor', 0, 30], ['minor', 10, 40]]) {
    const data = build([
      viaduct('motorway', [1500, 2048], [2048, 2048]),
      viaduct('motorway', [2048, 2048], [2600, 2048 + down]), viaduct(arm, [2048, 2048], [2600, 2048 + away]),
      ...[1650, 1900, 2060, 2200, 2400].map(x => ({ cls: 'primary', lines: [[[x, 1800], [x, 2300]]] })), // all of it stays high
    ]);
    const m = data.metersScale, s = data.bridgeSolids, tips = [];
    for (let i = 0; i < s.length; i += 13) {
      if (s[i + 12] || Math.abs(s[i + 9] - s[i + 8] - 0.7) > 1e-3) continue; // guards only
      for (const j of [0, 2]) tips.push([(s[i + j] - 2048 * k) * m, (s[i + j + 1] - 2048 * k) * m]);
    }
    const torn = tips.filter(p => p[0] > -40 && p[0] < 90 && tips.filter(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.05).length === 1);
    assert.ok(tips.length > 20);
    assert.deepEqual(torn, [], `${arm} ${down}/${away}: the guard is torn`);
  }
});
