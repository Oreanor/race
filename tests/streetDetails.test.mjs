import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PbfWriter } from 'pbf';
const { SKINS } = await import('../src/world3d/buildings/skins.ts');
const { lampGeometry, railMastGeometry } = await import('../src/world3d/map/streetModels.ts');
const { baseUniforms, roadMaterial } = await import('../src/world3d/map/materials.ts');
const { VegetationRenderer } = await import('../src/world3d/map/vegetation.ts');
const { tileSpan } = await import('../src/world3d/mercator.ts');
const { facadeWindows } = await import('../src/world3d/map/facadeGlass.ts');
const { buildWorldTile } = await import('../src/world3d/tiles/worldTile.ts');
const { buildRoadSurface, surfaceHeight } = await import('../src/world3d/tiles/roadSurface.ts');
const { CORNER_RADIUS, streetWalks } = await import('../src/world3d/tiles/streetKerbs.ts');
const { alongside, meshHits } = await import('./roadLine.mjs');

/** The pavement along one bent street in an empty 128 m tile. */
function walkAlong(line, { groundAt = () => 0, paved = true, open = false } = {}) {
  const mesh = { positions: [], colors: [], index: [], ground: [], grid: 4, cell: 32, groundAt };
  const roads = line.slice(1).map((q, i) => ({ ax: line[i].x, az: line[i].y, bx: q.x, bz: q.y, half: 3.1, lift: 0.13, material: 255,
    openA: open && i === 0, openB: open && i + 2 === line.length }));
  streetWalks(mesh, roads, 1, { footing: () => paved ? 'paved' : 'bare' });
  return mesh;
}
const { asphaltOutline, edgePoint, nearRoads, outlineRings } = await import('../src/world3d/tiles/asphaltOutline.ts');
const { roadStyle, RAIL_HALF_GAUGE, TRACK_HALF, TRACK_REPEAT, RAIL_MAST_OFFSET, RAIL_CATENARY_HEIGHT } = await import('../src/world3d/tiles/roadStyle.ts');

function transport(lines) {
  const zig = v => (v << 1) ^ (v >> 31);
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'transportation');
    layer.writeVarintField(5, 4096);
    layer.writeVarintField(15, 2);
    const fields = ['class', 'subclass', 'brunnel', 'oneway', 'ramp'];
    for (const key of fields) layer.writeStringField(3, key);
    let value = 0;
    for (const [points, cls, sub, bridge, oneway, ramp] of lines) {
      const tags = [];
      [cls, sub, bridge, oneway, ramp].forEach((v, i) => {
        if (!v) return;
        layer.writeMessage(4, (_, field) => field.writeStringField(1, v));
        tags.push(i, value++);
      });
      layer.writeMessage(2, (_, f) => {
        f.writePackedVarint(2, tags);
        f.writeVarintField(3, 2);
        const commands = [9, zig(points[0][0]), zig(points[0][1]), (points.length - 1) * 8 + 2];
        for (let i = 1; i < points.length; i++) {
          commands.push(zig(points[i][0] - points[i - 1][0]), zig(points[i][1] - points[i - 1][1]));
        }
        f.writePackedVarint(4, commands);
      });
    }
  });
  return pbf.finish().slice().buffer;
}

const tile = { z: 14, x: 7808, y: 6190 };
const k = tileSpan(tile.z) / 4096;
const build = lines => buildWorldTile(transport(lines), tile, { dem: null, grid: 16, chunks: 1, inset: 0, region: 'Portugal' });

test('a shallow merge has one continuous layer of asphalt even beyond the junction fade', () => {
  const main = [[[1700, 2048], [2048, 2048], [2400, 2048]], 'motorway'];
  const slip = [[[1700, 2092], [2000, 2054], [2048, 2048]], 'motorway'];
  for (const lines of [[main, slip], [slip, main]]) {
    const { roads, metersScale } = build(lines);
    const { positions: p, index } = roads;
    const half = roadStyle('motorway', '', false).width / (2 * metersScale);
    // Sample whole transverse sections on both sides of the branch's last node.
    for (const x of [1989.31, 2012.17, 2039.23]) {
      const sections = [];
      for (let t = 0; t < index.length; t += 3) {
        const hits = [];
        for (let j = 0; j < 3; j++) {
          const a = 3 * index[t + j], b = 3 * index[t + (j + 1) % 3];
          const u = p[a] - x * k, v = p[b] - x * k;
          if (u * v < 0) hits.push(p[a + 2] + (p[b + 2] - p[a + 2]) * u / (u - v));
        }
        if (hits.length === 2) sections.push(hits.sort((a, b) => a - b));
      }
      sections.sort((a, b) => a[0] - b[0]);
      let end = 2048 * k - half;
      for (const [lo, hi] of sections) {
        assert.ok(Math.abs(lo - end) < 0.001, `gap or overlap of ${lo - end} at x=${x}`);
        end = hi;
      }
      const slope = x < 2000 ? 38 / 300 : 6 / 48;
      const outside = (2054 + (2000 - x) * slope) * k + half * Math.hypot(1, slope);
      assert.ok(Math.abs(end - outside) < 0.001, 'the outer shoulder survives the cut');
    }
  }
});

test('a motorway under construction contributes neither a deck nor a ramp to an open road', () => {
  const street = [[[1720, 2048], [2380, 2048]], 'minor'];
  const { bridges, roadSurface } = build([
    street,
    [[[2048, 1770], [2048, 2280]], 'motorway_construction', '', 'bridge'],
    [[[2048, 2280], [2048, 2450]], 'minor_construction'],
  ]);
  assert.equal(bridges.length, 0);
  assert.equal(surfaceHeight(roadSurface, 2048 * k, 2048 * k, undefined, 'deck'), null);
  assert.equal(surfaceHeight(roadSurface, 2048 * k, 2390 * k), null);
  assert.deepEqual(roadSurface.triangles, build([street]).roadSurface.triangles);
});

test('a short through road stays open below a busway with no support in its lanes', () => {
  const left = [[[1600, 2048], [2026, 2048]], 'secondary'];
  const tunnel = [[[2026, 2048], [2070, 2048]], 'secondary', '', 'tunnel'];
  const right = [[[2070, 2048], [2500, 2048]], 'secondary'];
  const crossing = [[[2048, 1600], [2048, 2050], [2048, 2500]], 'busway'];
  const { roadSurface, bridgeSolids } = build([left, tunnel, right, crossing]);
  for (let x = 2020; x <= 2076; x++) for (const z of [2043, 2048, 2053]) {
    const h = surfaceHeight(roadSurface, x * k, z * k, 0, 'ground');
    assert.ok(h != null && h < 0.2, 'missing road at ' + x + ', ' + z);
  }
  const high = surfaceHeight(roadSurface, 2048 * k, 2048 * k, undefined, 'deck');
  assert.ok(high > 4.2);
  for (let i = 0; i < bridgeSolids.length; i += 13) {
    if (bridgeSolids[i + 8] > 3 && bridgeSolids[i + 10] > 3) continue;
    const zs = [1, 3, 5, 7].map(offset => bridgeSolids[i + offset] / k);
    assert.ok(Math.max(...zs) < 2041 || Math.min(...zs) > 2055, 'support blocks the lower carriageway');
  }
  for (const lines of [[left, tunnel, crossing], [left, tunnel, right], [
    [[[1300, 2048], [1700, 2048]], 'secondary'],
    [[[1700, 2048], [2400, 2048]], 'secondary', '', 'tunnel'],
    [[[2400, 2048], [2700, 2048]], 'secondary'], crossing,
  ]]) {
    const data = build(lines).roadSurface;
    assert.equal(surfaceHeight(data, 2034 * k, 2048 * k), null, 'a one-ended, uncrossed or long tunnel stays closed');
  }
});

test('a change from grade to ramp on a bend shares its entire miter in both directions', () => {
  const ramp = [[1500, 1868], [1860, 2048], [2048, 2048]];
  for (const points of [ramp, ramp.slice().reverse()]) {
    const { roadSurface, metersScale } = build([
      [points, 'primary'],
      [[[2048, 2048], [2650, 2048]], 'primary', '', 'bridge'],
      [[[2060, 1700], [2060, 2400]], 'secondary'],
    ]);
    // The bend is a curve, and the ramp starts somewhere on it. All across the road there is neither
    // a gap nor a step from one to the other.
    for (let offset = -3.9; offset < 4; offset += 0.3) {
      let last = null, seams = 0;
      for (const [x, z] of alongside(points, offset, metersScale)) {
        if (Math.hypot(x - 1860 * k, z - 2048 * k) * metersScale > 30) continue;
        const ground = surfaceHeight(roadSurface, x, z, undefined, 'ground'), deck = surfaceHeight(roadSurface, x, z, undefined, 'deck');
        const h = ground ?? deck, at = 'offset ' + offset.toFixed(1) + ' at ' + [x / k, z / k].map(v => v.toFixed(2));
        assert.ok(h != null, 'a gap, ' + at);
        if (last) {
          assert.ok(Math.abs(h - last.h) < 0.015, 'a step of ' + (h - last.h) + ', ' + at);
          if ((ground == null) !== (last.ground == null)) seams++;
        }
        last = { h, ground };
      }
      assert.equal(seams, 1, 'one seam at offset ' + offset);
    }
  }
});

/** The shader's two numbers on the asphalt at a point: across the road (0..255) and how far (m) the next junction is. */
function wheelPaths({ positions: p, index: I, colors: c }, x, z) {
  for (let j = 0; j < I.length; j += 3) {
    const [a, b, d] = [I[j] * 3, I[j + 1] * 3, I[j + 2] * 3];
    const u = p[b] - p[a], v = p[b + 2] - p[a + 2], s = p[d] - p[a], t = p[d + 2] - p[a + 2], den = u * t - v * s;
    if (Math.abs(den) < 1e-9) continue;
    const l = ((x - p[a]) * t - (z - p[a + 2]) * s) / den, m = ((z - p[a + 2]) * u - (x - p[a]) * v) / den;
    if (l < -1e-6 || m < -1e-6 || l + m > 1.000001) continue;
    const at = i => c[a + i] * (1 - l - m) + c[b + i] * l + c[d + i] * m;
    return c[a + 2] === 0 ? { across: at(0), away: at(1) / 4 } : null;
  }
  return undefined;
}

test('wheel paths and the gutter run on round a bend and fade out before a junction, however short the pieces', () => {
  const [a, b, c] = [[1300, 2048], [1322, 2048], [1700, 2300]];
  for (const lines of [[[a, b, c]], [[a, b], [b, c]]]) {
    const { roads, metersScale } = build([...lines.map(line => [line, 'secondary']), [[[1300, 1700], [1300, 2400]], 'secondary']]);
    const half = roadStyle('secondary', '', false).width / 2;
    for (const offset of [-0.95, -0.5, 0, 0.5, 0.95]) alongside([a, b, c], offset * half, metersScale).forEach(([x, z], i) => {
      const s = i * 0.02, at = [lines.length, offset, s.toFixed(1)].join();
      if (i % 9 || s < half + 1 || s > 60) return;
      const paths = wheelPaths(roads, x, z);
      assert.ok(paths, 'plain asphalt at ' + at);
      assert.ok(Math.abs(Math.abs(paths.across - 127.5) - 127.5 * Math.abs(offset)) < 3, 'across ' + paths.across + ' at ' + at);
      if (!offset) assert.ok(Math.abs(paths.away - Math.min(14, s)) < 0.6, 'away ' + paths.away + ' at ' + at);
    });
  }
});

test('a pavement that leads nowhere narrows into its kerb, and a scrap of one is not laid at all', () => {
  const lay = (length, beyond) => {
    const mesh = { positions: [], colors: [], index: [], ground: [], grid: 4, cell: 32, groundAt: () => 0 };
    const road = (ax, bx, more) => ({ ax, az: 60, bx, bz: 60, half: 3.1, lift: 0.13, ...more });
    streetWalks(mesh, [road(20, 40, beyond), road(40, 40 + length, { material: 255 }), road(40 + length, 80 + length, beyond)], 1, { footing: () => 'paved' });
    const p = mesh.positions, at = new Map();
    for (let i = 0; i < p.length; i += 12) if (p[i + 2] > 60) at.set(p[i], Math.hypot(p[i + 9] - p[i], p[i + 11] - p[i + 2]));
    return [...at].sort((l, r) => l[0] - r[0]);
  };
  const ramp = { material: 0, climbs: true }, driveway = { material: 0, yard: true }, highway = { material: 0 };
  assert.equal(lay(20, ramp).length, 0, 'between two ramps');
  assert.ok(lay(20, driveway).length > 0, 'between two driveways');
  // Round the corner into a driveway the walk is as wide as along the street: it goes on across the mouth.
  const mouth = { positions: [], colors: [], index: [], ground: [], grid: 4, cell: 32, groundAt: () => 0 };
  const lane = (ax, az, bx, bz, more) => ({ ax, az, bx, bz, half: 3.1, lift: 0.13, material: 255, ...more });
  streetWalks(mouth, [lane(20, 60, 60, 60), lane(60, 60, 100, 60), lane(60, 60, 60, 90, { material: 0, yard: true })], 1, { footing: () => 'paved' });
  const inside = (x, z) => {
    const p = mouth.positions, side = (a, b) => Math.sign((p[3 * b] - p[3 * a]) * (z - p[3 * a + 2]) - (p[3 * b + 2] - p[3 * a + 2]) * (x - p[3 * a]));
    for (let i = 0; i < mouth.index.length; i += 3) {
      const [a, b, c] = mouth.index.slice(i, i + 3), turns = [side(a, b), side(b, c), side(c, a)];
      if (!turns.includes(1) || !turns.includes(-1)) return true;
    }
    return false;
  };
  for (const side of [-1, 1]) assert.ok(inside(60 + side * 4.6, 65.3), 'it comes to a driveway at its full width');
  const exit = lay(40, highway);
  assert.ok(exit[0][1] < 0.3 && exit.at(-1)[1] < 0.3, 'it is not cut off square where a road without one begins');
  assert.ok(lay(12, driveway).length > 0 && lay(12, highway).length === 0, 'nor is there one that only narrows');
  const walk = lay(40, ramp), wide = Math.max(...walk.map(([, width]) => width));
  assert.ok(wide > 2.3 && walk[0][1] < 0.1 * wide && walk.at(-1)[1] < 0.1 * wide, walk.join(' '));
  for (let i = 1; i < walk.length; i++) assert.ok(Math.abs(walk[i][1] - walk[i - 1][1]) <= 0.35 * wide, 'a step in the back edge');
  for (const [x, width] of walk) if (x > 45.1 && x < 74.9) assert.ok(width > 2.3, 'full width at ' + x);
});

test('separate spans keep their inside parapets and no pavement reaches into the gap', () => {
  for (const other of ['primary', 'path']) {
    const { roadSurface, bridgeSolids } = build([
      [[[1750, 2048], [2350, 2048]], 'primary', '', 'bridge'],
      [[[1750, 2084], [2350, 2084]], other, '', 'bridge'],
      [[[2048, 1700], [2048, 2400]], 'secondary'],
    ]);
    assert.ok(surfaceHeight(roadSurface, 2076 * k, 2048 * k, undefined, 'deck') > 3);
    for (let x = 2020; x <= 2080; x++) assert.equal(surfaceHeight(roadSurface, x * k, 2066 * k, undefined, 'deck'), null);
    let wall = false;
    for (let i = 0; i < bridgeSolids.length; i += 13) {
      const z = bridgeSolids[i + 1] / k;
      if (bridgeSolids[i + 12] || z < 2058 || z > 2062) continue;
      if (Math.abs(bridgeSolids[i] / k - 2048) < 24) wall = true;
    }
    assert.ok(wall);
  }
});

function roadsideTile(lines, areas, lite = false, stops = []) {
  const pbf = new PbfWriter();
  if (stops.length) pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'poi');
    layer.writeVarintField(5, 4096);
    layer.writeVarintField(15, 2);
    for (const key of ['class', 'subclass']) layer.writeStringField(3, key);
    for (const value of ['bus', 'bus_stop']) layer.writeMessage(4, (_, v) => v.writeStringField(1, value));
    for (const [x, z] of stops) layer.writeMessage(2, (_, f) => {
      f.writePackedVarint(2, [0, 0, 1, 1]);
      f.writeVarintField(3, 1);
      f.writePackedVarint(4, [9, 2*x, 2*z]);
    });
  });
  for (const [name, cls, rects] of areas) {
    pbf.writeMessage(3, (_, layer) => {
      layer.writeStringField(1, name);
      layer.writeVarintField(5, 4096);
      layer.writeVarintField(15, 2);
      layer.writeStringField(3, 'class');
      layer.writeMessage(4, (_, v) => v.writeStringField(1, cls));
      layer.writeStringField(3, 'render_height');
      let value = 1;
      for (const [x, z, w, h, height] of rects) {
        const tags = [0, 0];
        if (height != null) {
          layer.writeMessage(4, (_, v) => v.writeDoubleField(3, height));
          tags.push(1, value++);
        }
        layer.writeMessage(2, (_, f) => {
          f.writePackedVarint(2, tags);
          f.writeVarintField(3, 3);
          f.writePackedVarint(4, [9, 2*x, 2*z, 26, 2*w, 0, 0, 2*h, 2*w-1, 0, 15]);
        });
      }
    });
  }
  const bytes = Uint8Array.from([...new Uint8Array(transport(lines)), ...pbf.finish()]);
  return buildWorldTile(bytes.buffer, tile, { dem: null, grid: 64, chunks: 1, inset: 0, region: 'Portugal', lite });
}

const street = [[[[1200, 2048], [2800, 2048]], 'minor']];
// Actual frontages on both sides, with space for a cross street at 2048.
// A land-use label alone no longer implies buildings along the road.
const district = ['building', 'house', [1670, 1720, 1870, 1920, 2004, 2072, 2120, 2270, 2320]
  .flatMap(z => Array.from({ length: 10 }, (_, i) => 24 + i * 90)
    .flatMap(d => [[2048 + d, z, 63, 20, 18], [2048 - d - 63, z, 63, 20, 18]]))];
const heights = mesh => Array.from(mesh.ground, (_, i) => mesh.positions[3*i+1]);

function houseWindows(lines, house, ...neighbors) {
  const { buildings } = roadsideTile(lines, [['building', 'house', [house, ...neighbors]]]);
  const [x, z, w, h] = house;
  return (skin, textured = true) => {
    const panes = [];
    facadeWindows(buildings.chunks[0], (x + w / 2) * k, (z + h / 2) * k, 0.02, 1, 1, skin, textured, panes);
    return panes;
  };
}

test('narrow street fronts have windows on either side of the road between adjoining houses', () => {
  for (const z of [1974, 2072]) for (const w of [6, 12, 16]) {
    const windows = houseWindows(street, [1900, z, w, 50, 22], [1860, z, 40, 50, 22], [1900 + w, z, 40, 50, 22]);
    for (const skin of SKINS) for (const textured of [false, true]) {
      const panes = windows(skin, textured);
      assert.ok(panes.some(p => z > 2048 ? p.nz < -0.99 : p.nz > 0.99), `${skin} ${textured} at ${z}, width ${w}`);
      assert.ok(panes.every(p => Math.abs(p.nx) < 0.01));
    }
  }
});

test('a shared end stays blank up to the neighbour roof and opens above it', () => {
  for (const gap of [0, 1, 10]) {
    const panes = houseWindows(street, [1900, 2072, 12, 50, 22], [1912 + gap, 2072, 30, 50, 8])('victorian');
    assert.ok(panes.some(p => p.nz < -0.99), 'the street front keeps its windows');
    const side = panes.filter(p => p.nx > 0.99);
    if (gap === 10) {
      assert.ok(side.some(p => p.y - p.hh < 8), 'an alley is not a party wall');
    } else {
      assert.ok(side.some(p => p.y - p.hh > 8), 'the end above the neighbour');
      assert.ok(side.every(p => p.y - p.hh > 8), 'the shared part of the end stays blank');
    }
  }
});

test('a tower opens side windows only above an adjoining roof', () => {
  for (const gap of [0, 1]) {
    const side = (height) => houseWindows(street, [1900, 2072, 50, 50, 120],
      [1950 + gap, 2072, 30, 50, height])('victorian').filter(p => p.nx > 0.99);
    const panes = side(40);
    assert.ok(panes.some(p => p.y > 100));
    assert.ok(panes.every(p => p.y - p.hh > 40));
    const crown = side(114);
    assert.ok(crown.length > 0, 'the storey above a near neighbour');
    assert.ok(crown.every(p => p.y - p.hh > 114));
  }
});

test('a projecting ground floor leaves the facade and the back glazed above it', () => {
  const main = [1900, 2088, 48, 36, 16];
  const step = [1896, 2072, 56, 20, 4];
  const panes = houseWindows(street, main, step)('original');
  const front = panes.filter(p => p.nz < -0.99 && p.y - p.hh > 4);
  const back = panes.filter(p => p.nz > 0.99 && p.y > 4);
  assert.ok(front.length > 4, 'windows above the projecting floor');
  assert.ok(back.length > 4, 'the back is not a party wall');
});

test('a corner house can have two short street fronts', () => {
  const lines = [...street, [[[1928, 1900], [1928, 2300]], 'path', 'pedestrian']];
  const panes = houseWindows(lines, [1900, 2072, 6, 6, 14])('modern');
  assert.ok(panes.some(p => p.nz < -0.99));
  assert.ok(panes.some(p => p.nx > 0.99));
});

test('city kerbs and ironwork keep the same asphalt collision triangles as a bare country road', () => {
  const country = roadsideTile(street, []);
  const town = roadsideTile(street, [district]);
  const lite = roadsideTile(street, [district], true);
  assert.deepEqual(town.roadSurface, country.roadSurface);
  assert.equal(lite.roadEdges.index.length, 0);
  assert.equal(lite.roadMarks.index.length, 0);
  const asphalt = 0.13;
  assert.ok(Math.abs(Math.max(...heights(town.roadEdges)) - asphalt - 0.12) < 1e-6);
  assert.equal(country.roadEdges.index.length, 0);
  const iron = m => m.colors.some((v,i) => i % 3 === 2 && (v === 1 || v === 2));
  assert.ok(iron(town.roadMarks));
  assert.ok(!iron(country.roadMarks));
  // Each zebra adds four profile changes per side, 18 indices per profile.
  const short = roadsideTile([[[[1900,2048], [2200,2048]], 'minor']], [district]);
  // A dead end adds a half circle, seventeen sections at most.
  const ends = 2 * 17 * 18;
  assert.ok(short.roadEdges.index.length < 300 + ends, 'flat streets need no intermediate terrain cuts');
  assert.ok(town.roadEdges.index.length < 300 + ends + 4 * 4 * 2 * 18, 'only add the four lowered crossings');
});

test('only urban sidewalks select the four paving patterns, consistently through a bend', () => {
  const lines = ['primary', 'secondary', 'tertiary', 'minor'].map((cls, i) => {
    const z = 1700 + 200 * i;
    return [[[1200, z], [1800, z], [2400, z + 50]], cls];
  });
  const town = roadsideTile(lines, [district]);
  const country = roadsideTile(lines, []);
  const patterns = new Set();
  for (let i = 0; i < town.roadEdges.ground.length; i++) {
    const z = town.roadEdges.positions[i * 3 + 2] / k;
    const tag = town.roadEdges.colors[i * 3 + 1];
    assert.equal(tag, 252 + Math.round((z - 1700) / 200));
    patterns.add(tag);
  }
  assert.equal(patterns.size, 4);
  assert.equal(country.roadEdges.positions.length, 0);
  assert.ok(town.roads.colors.every((v, i) => i % 3 !== 1 || v < 252));
});

test('a street with houses around is paved on both sides all along, and stops where they end', () => {
  // three pairs of houses on one side only, 170 m apart, opposite a field
  const houses = [1500, 1540, 1920, 1960, 2340, 2380].map(x => [x, 2080, 24, 24]);
  const long = [[[[1300, 2048], [3600, 2048]], 'minor']];
  const town = roadsideTile(long, [['building', 'house', houses], ['landuse', 'residential', [[1300, 1900, 1200, 400]]],
    ['landcover', 'farmland', [[1300, 1500, 2300, 540]]]]);
  const at = kerbHeight(town, 2048, 2048);
  for (const side of [-3.35, 3.35]) {
    for (let x = -240; x <= 150; x += 2) assert.ok(at(x, side) > 0.2, 'gap in the pavement at ' + x + ', ' + side);
    for (let x = 400; x <= 600; x += 10) assert.equal(at(x, side), null, 'an open road at ' + x);
  }
});

// Query the actual triangles, including gaps between consecutive strips.
function kerbHeight({ roadEdges: e, metersScale }, x, z) {
  const triangles = [];
  for (const i of e.index) {
    if (e.colors[i*3+1] >= 252 && e.colors[i*3+2] === 0)
      triangles.push(e.positions[i*3], e.positions[i*3+1], e.positions[i*3+2]);
  }
  const surface = buildRoadSurface(Float32Array.from(triangles));
  return (dx, dz) => surfaceHeight(surface, x*k + dx/metersScale, z*k + dz/metersScale);
}

test('a mapped stop draws a crossing and two ramps on a block too short for an extra zebra', () => {
  const lines = [[[[1890,2048], [2210,2048]], 'minor']];
  const stop = [[2040, 2036]];
  const paint = ({ roadMarks: m, metersScale }) => Array.from(m.ground, (_, i) =>
    m.colors[3*i] === 242 ? (m.positions[3*i] - 2040*k) * metersScale : null).filter(x => x != null);
  const town = roadsideTile(lines, [district], false, stop);
  assert.equal(paint(roadsideTile(lines, [district])).length, 0);
  assert.equal(paint(roadsideTile(lines, [], false, stop)).length, 0);
  const xs = paint(town);
  assert.ok(xs.length);
  const centre = (Math.min(...xs) + Math.max(...xs)) / 2;
  assert.ok(Math.abs(Math.abs(centre) - 9) < 0.1);
  const at = kerbHeight(town, 2040, 2048);
  for (const side of [-1, 1]) {
    assert.ok(Math.abs(at(centre, 3.3 * side) - 0.13) < 0.005);
    assert.ok(at(centre + 4, 3.3 * side) > 0.23);
  }
  assert.equal(town.vegetation.shelters.count, 1);
});

test('long blocks share the same midblock crossings across reversed feature splits', () => {
  const points = [1200, 1460, 1790, 2170, 2580, 2800];
  const split = points.slice(1).map((x, i) => [[[x, 2048], [points[i], 2048]], 'minor']);
  const paint = ({ roadMarks: m, metersScale }) => {
    const xs = [], lines = [];
    for (let i = 0; i < m.ground.length; i++) {
      const x = (m.positions[3*i] - 1200*k) * metersScale;
      if (m.colors[3*i] === 242) xs.push(x);
      if (m.colors[3*i] === 232) lines.push(x);
    }
    // Terrain cuts may insert more vertices inside one painted stripe.
    const runs = [];
    for (const x of xs.sort((a, b) => a - b)) {
      const last = runs.at(-1);
      if (!last || x - last[1] > 4) runs.push([x, x]);
      else last[1] = x;
    }
    assert.equal(runs.length, 4);
    for (const [a, b] of runs) {
      assert.ok(Math.abs(b - a - 3) < 0.01);
      assert.ok(lines.every(x => x < a || x > b));
    }
    return runs.flat().map(Math.round);
  };
  assert.deepEqual(paint(roadsideTile(split, [district])), paint(roadsideTile(street, [district])));
});

test('a diagonal crest never pierces the sloping back of a walk', () => {
  const groundAt = (x, z) => 11 - Math.abs(x + z - 96) * 0.45;
  const mesh = walkAlong([{ x: 25, y: 58 }, { x: 87, y: 46 }], { groundAt });
  let samples = 0;
  for (let i = 0; i < mesh.index.length; i++) {
    const a = mesh.index[i], b = mesh.index[i % 3 === 2 ? i - 2 : i + 1];
    const p = mesh.positions;
    if (p[3*a+1] < 0 || p[3*b+1] < 0) continue;
    const x = (p[3*a] + p[3*b]) / 2, z = (p[3*a+2] + p[3*b+2]) / 2;
    const h = (mesh.ground[a] + mesh.ground[b]) / 2;
    assert.ok(Math.abs(h - groundAt(x, z)) < 0.001);
    samples++;
  }
  assert.ok(samples > 20);
});

test('a narrow paved frontage remains continuous beside a lawn', () => {
  // The residential area ends 9 m from the centreline, before the distant house probe.
  const town = roadsideTile(street, [district, ['landuse', 'residential', [[800, 1500, 2400, 568]]]]);
  const at = kerbHeight(town, 2048, 2048);
  for (let x = -20; x <= 20; x++) assert.ok(at(x, 3.2) > 0.23, 'missing edge at ' + x);
});

test('zoning and roads alone cannot produce a paved junction or crossing', () => {
  const q = [2048, 2048];
  const roads = [[[[1200,2048], q, [2800,2048]], 'primary'], [[[2048,1400], q, [2048,2600]], 'minor']];
  for (const zone of ['residential', 'industrial', 'commercial']) {
    const town = roadsideTile(roads, [['landuse', zone, [[500, 500, 3000, 3000]]],
      ['building', 'house', [[700, 1600, 80, 90], [800, 1600, 80, 90], [900, 1600, 80, 90]]]]);
    assert.equal(town.roadEdges.index.length, 0);
    assert.ok(!town.roadMarks.colors.some((v, i) => i % 3 === 0 && v === 242));
  }
});

test('one long block makes a street of the whole neighbourhood, on both sides, and no further', () => {
  // the street goes on for more than a section past the last place with a town about it
  const town = roadsideTile([[[[1200, 2048], [3200, 2048]], 'minor']], [['building', 'tower', [[1780, 2074, 536, 160, 62]]]]);
  const at = kerbHeight(town, 2048, 2048);
  for (let x = -115; x <= 115; x += 2) {
    for (const side of [-3.35, 3.35]) assert.ok(at(x, side) > 0.23, 'missing paving at ' + x + ', ' + side);
  }
  for (const side of [-3.35, 3.35]) assert.equal(at(300, side), null);
});

test('a side street only interrupts the kerb on the side it enters', () => {
  for (const split of [false, true]) {
    const main = split ? [[[[1800,2048],[2048,2048]],'minor'], [[[2048,2048],[2300,2048]],'minor']]
      : [[[[1800,2048],[2048,2048],[2300,2048]],'minor']];
    const town = roadsideTile([...main, [[[2048,2048],[1940,1850]],'minor']], [district]);
    const at = kerbHeight(town, 2048, 2048);
    for (let x = -12; x <= 12; x += 0.25) assert.ok(at(x, 3.2) != null, 'gap opposite the junction at ' + x);
    assert.ok(at(3.3, -3.6) > 0.1, 'paving joins behind the rounded corner');
    const asphalt = surfaceHeight(town.roadSurface, 2048*k - 2/town.metersScale, 2048*k - 3.2/town.metersScale);
    assert.ok(asphalt > 0 && (at(-2, -3.2) ?? 0) < asphalt, 'side street remains open');
  }
});

test('the pavement passes a fork and the far side of a T that overshoots the axis', () => {
  // the street splits into two one-way arms, as it does before a roundabout
  const q = [2048, 2048];
  const fork = roadsideTile([[[[1700, 2048], q], 'minor'], [[q, [2100, 2040]], 'minor'], [[q, [2100, 2056]], 'minor']], [district]);
  const at = kerbHeight(fork, ...q);
  for (let x = -14; x <= 14; x += 0.5) for (const side of [-1, 1]) {
    const z = 3.6 + Math.max(0, x) * 8 / 52;
    assert.ok(at(x, side * z) != null, 'gap at the fork at ' + x + ', ' + side);
  }
  const tee = roadsideTile([[[[1700, 2048], [2400, 2048]], 'minor'], [[[2048, 2047], [2048, 2300]], 'minor']], [district]);
  const opposite = kerbHeight(tee, ...q);
  for (let x = -10; x <= 10; x += 0.5) assert.ok(opposite(x, -3.4) != null, 'gap opposite the T at ' + x);
});

test('a roundabout drawn in one line with its street keeps the pavement off its own asphalt', () => {
  const ring = Array.from({ length: 13 }, (_, i) => {
    const t = i * Math.PI / 6;
    return [Math.round(2048 + 24 * Math.cos(t)), Math.round(2048 + 24 * Math.sin(t))];
  });
  const town = roadsideTile([[[...ring, [2400, 2048]], 'minor']], [district]);
  const at = kerbHeight(town, 2048, 2048), m = k * town.metersScale;
  for (let i = 0; i < 12; i++) for (const t of [0.1, 0.5, 0.9]) {
    const x = (ring[i][0] + t * (ring[i + 1][0] - ring[i][0]) - 2048) * m;
    const z = (ring[i][1] + t * (ring[i + 1][1] - ring[i][1]) - 2048) * m;
    assert.equal(at(x, z), null, 'pavement across the ring at ' + x + ', ' + z);
  }
  assert.ok(at(60, 3.4) > 0.2 && at(60, -3.4) > 0.2, 'the street has lost its pavement');
});

test('a slip road between streets keeps the pavement, one off a main road has none', () => {
  for (const cls of ['tertiary', 'primary']) {
    const at = kerbHeight(roadsideTile([[[[1700, 2048], [2048, 2048]], 'minor'], [[[2048, 2048], [2400, 2048]], cls, undefined, undefined, '1', '1']], [district]), 2048, 2048);
    for (const x of [10, 20, 40]) assert.equal(at(x, 3.4) > 0.2, cls === 'tertiary', cls + ' at ' + x);
  }
});

test('the middle of a roundabout has a kerb all round and no pavement, the street about it has both', () => {
  const turn = (r, t) => [Math.round(2048 + r * Math.cos(t)), Math.round(2048 + r * Math.sin(t))];
  const ring = Array.from({ length: 17 }, (_, i) => turn(44, i * Math.PI / 8));
  const town = roadsideTile([[ring, 'minor'], ...[0, 6, 11].map(i => [[ring[i], turn(300, i * Math.PI / 8)], 'minor'])], [['building', 'tower', [[1700, 1700, 696, 696, 20]]]]);
  const at = kerbHeight(town, 2048, 2048), axis = 44 * k * town.metersScale;
  const across = (t, from, to) => { let n = 0; for (let r = from; r < to; r += 0.02) if (at(r * Math.cos(t), r * Math.sin(t)) > 0.2) n++; return n * 0.02; };
  for (let i = 0; i < 16; i++) {
    const t = (i + 0.5) * Math.PI / 8, inside = across(t, axis - 8, axis);
    assert.ok(inside > 0.08 && inside < 0.6, 'inside at ' + i + ': ' + inside.toFixed(2));
    if (![0, 5, 6, 10, 11, 15].includes(i)) assert.ok(across(t, axis, axis + 8) > 1, 'outside at ' + i);
  }
});

test('an unbranched verge keeps its height across a reversed map split, even opposite a T', () => {
  const q = [2048, 2048];
  for (const bend of [0, 16]) {
    const town = roadsideTile([[[[1700,2048], q], 'minor'], [[[2400,2048 + bend], q], 'minor'],
      [[q, [2048,1750]], 'minor']], [district]);
    const at = kerbHeight(town, ...q);
    for (let x = -2; x <= 2; x += 0.1) assert.ok(at(x, 3.45) > 0.24, 'split at ' + x);
    assert.equal(at(0, -3.4), null, 'the side street stays open');
  }
});

test('the outside kerb follows short chords all the way around a bend', () => {
  const arc = Array.from({length: 9}, (_, i) => {
    const a = i * Math.PI / 16;
    return { x: 64 + 4 * Math.cos(a), y: 64 + 4 * Math.sin(a) };
  });
  for (const line of [arc, arc.slice().reverse()]) {
    const roadEdges = walkAlong(line);
    const at = kerbHeight({ roadEdges, metersScale: 1 }, 0, 0);
    for (let i = 1; i < 32; i++) {
      const a = i * Math.PI / 64;
      assert.ok(at(64 + 7.3 * Math.cos(a), 64 + 7.3 * Math.sin(a)) > 0.12, 'gap at ' + a);
    }
  }
});

test('a skew T joins both footways with a raised, rounded kerb and leaves the street open', () => {
  const q = [2048, 2048], u = [9 / Math.sqrt(481), 20 / Math.sqrt(481)];
  const main = [[[1640,2048], q, [2440,2048]], 'tertiary'];
  for (const branch of [[q, [2165,2308]], [[2165,2308], q]]) {
    const town = roadsideTile([main, [branch, 'minor']], [district]);
    const at = kerbHeight(town, ...q);
    for (const side of [-1, 1]) {
      // Start at the old sharp tip, then sample the full arc on both sides of the rim.
      const x = 3.1 * (u[0] + side) / u[1];
      assert.equal(at(x + 0.1 * side, 3.2), null, 'the sharp tip gives way to asphalt');
      const angle = Math.acos(side * u[0]);
      const r = 2.5;
      const cx = x + side * r / Math.tan(angle / 2), cz = 3.1 + r;
      for (let i = 0; i <= 20; i++) {
        const t = (Math.PI - angle) * i / 20;
        const sample = d => at(cx - side * Math.sin(t) * d, cz - Math.cos(t) * d);
        assert.ok(sample(r - 0.15) > 0.23, 'missing or dropped kerb on the turn');
        assert.ok(sample(r - 1) > 0.23, 'gap in the paving behind the kerb');
        assert.equal(sample(r + 0.15), null, 'kerb projects into the turn');
      }
    }
    for (let s = 0; s < 12; s += 0.2) for (const side of [-1, 1]) {
      assert.equal(at(u[0]*s - side*3*u[1], u[1]*s + side*3*u[0]), null);
    }
  }
});

test('no kerb crosses a street where it climbs to a bridge, in the middle of its line or from a T', () => {
  const span = [[[2300, 2048], [2500, 2048]], 'secondary', '', 'bridge'];
  const under = [[[2400, 1800], [2400, 2300]], 'primary'];
  const straight = [[[1640, 2048], [1900, 2048], [2040, 2048], [2160, 2048], [2300, 2048]], 'secondary'];
  const mouth = [[[1900, 2048], [2300, 2048]], 'secondary'], cross = [[[1900, 1640], [1900, 2048], [1900, 2440]], 'secondary'];
  for (const lines of [[straight, span, under], [cross, mouth, span, under]]) {
    const town = roadsideTile(lines, [district]);
    const at = kerbHeight(town, 1900, 2048);
    const metres = k * town.metersScale;
    for (let x = 0; x < 390 * metres; x += 0.15) for (const z of [-2, 0, 2]) {
      assert.equal(at(x, z), null, `a kerb in the lane ${x.toFixed(1)} m on`);
    }
    // on the ground beside it the pavement is there
    assert.ok(lines[0] === cross ? at(-4, 0) > 0.2 : at(-20, 4) > 0.2, 'the street has lost its pavement');
  }
});

test('a zebra lowers the footway at the paint without a strip across the side street', () => {
  const q = [2048,2048];
  for (const cls of ['minor', 'secondary', 'primary']) {
    const lines = [[[[1600,2048],q,[2450,2048]], cls], [[q,[2048,2450]], 'minor']];
    const town = roadsideTile(lines, [district]);
    const { roadEdges: e, roadMarks: m, metersScale } = town;
    const at = kerbHeight(town, ...q);
    const half = cls === 'primary' ? 4.045 : 3.1;
    const metres = v => (v - 2048*k) * metersScale;
    for (let i = 0; i < e.ground.length; i++) {
      const x = metres(e.positions[3*i]), z = metres(e.positions[3*i+2]);
      if (Math.hypot(x, z) > 100) continue; // the pavement closes round the dead ends
      assert.ok(Math.abs(z) >= half - 0.001 && (z < 0 || Math.abs(x) >= 3.099), 'sidewalk in a traffic lane');
    }
    // Locate the actual zebra paint on the branch, including both ends of each stripe.
    const zs = [], xs = [];
    for (let i = 0; i < m.ground.length; i++) {
      if (m.colors[3*i] !== 242) continue;
      const z = metres(m.positions[3*i+2]);
      if (z > half) zs.push(z);
      else xs.push(Math.abs(metres(m.positions[3*i])));
    }
    assert.ok(zs.length && xs.length);
    const end = Math.max(...zs), mainEnd = Math.max(...xs);
    for (let i = 0; i < m.ground.length; i++) {
      if (m.colors[3*i] !== 232) continue;
      const x = metres(m.positions[3*i]), z = metres(m.positions[3*i+2]);
      assert.ok(Math.abs(x) > mainEnd || z > end, 'lane markings cut through a crossing');
    }
    for (const side of [-1, 1]) {
      for (const z of [Math.min(...zs) + 0.05, end - 0.05]) {
        assert.ok(Math.abs(at(side * 3.3, z) - 0.13) < 0.005, 'step in front of crossing');
      }
      assert.ok(at(side * 3.3, end + 2) > 0.23, 'kerb resumes after crossing');
      const opposite = at(side * (mainEnd - 1.5), -half - 0.2);
      assert.ok(Math.abs(opposite - (at(0, -half - 0.2) - 0.12)) < 0.005, 'opposite landing');
    }
    assert.deepEqual(town.roadSurface, roadsideTile(lines, []).roadSurface);
  }
});

test('no zebra is cut in half by the edge of a tile', () => {
  const houses = ['building', 'house', [3900, 3940, 3980, 4020, 4060, 4100, 4140].flatMap(z => [0, 90, 180].flatMap(d => [[2060 + d, z, 63, 20, 18], [1973 - d, z, 63, 20, 18]]))];
  const stripes = z => {
    const { roadMarks: m } = roadsideTile([[[[1600, z], [2048, z], [2450, z]], 'minor'], [[[2048, z], [2048, 4156]], 'minor'], [[[2048, z], [2048, 3500]], 'minor']], [houses]);
    return Array.from(m.ground, (_, i) => m.colors[3 * i] === 242 ? m.positions[3 * i + 2] / k : null).filter(v => v !== null);
  };
  assert.ok(stripes(4020).some(z => z > 4030), 'the arm towards the edge has its crossing');
  for (let z = 4060; z < 4090; z += 4) assert.ok(stripes(z).every(v => v < 4095), 'half a crossing at ' + z);
});

test('there is one level top across the kerb and footway and no raised back wall', () => {
  const town = roadsideTile(street, [district]);
  const at = kerbHeight(town, 2048, 2048);
  for (const side of [-1, 1]) {
    const edge = at(0, 3.15 * side);
    assert.ok(edge > 0.23);
    for (const offset of [0.18, 0.4, 0.8, 1.15]) {
      assert.ok(Math.abs(at(0, (3.1 + offset) * side) - edge) < 1e-5, 'step across the footway');
    }
  }
  const { positions, colors } = town.roadEdges;
  for (let i = 0; i < positions.length; i += 3) {
    if (colors[i] === 255) assert.ok(Math.abs(positions[i+1]) < 0.01, 'back edge meets the ground');
  }
});

test('paving meets on a diagonal tile seam and rural roads have no verge mesh', () => {
  const seam = (offset, paved) => {
    const mesh = walkAlong([{ x: offset - 30, y: 50 }, { x: offset + 30, y: 80 }], { paved });
    const result = [];
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const [x, y, z] = mesh.positions.slice(i, i + 3);
      if (Math.abs(x - offset) < 1e-6 && !result.some(p => Math.hypot(p[0] - y, p[1] - z) < 1e-6)) result.push([y, z]);
    }
    // The corners of the profile on either side of the street: a cut diagonal adds points on the lines between them.
    const between = (p, a, b) => a !== p && b !== p && a !== b && a[1] < 65 === b[1] < 65
      && Math.hypot(p[0] - a[0], p[1] - a[1]) + Math.hypot(p[0] - b[0], p[1] - b[1]) - Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
    return result.filter(p => !result.some(a => result.some(b => between(p, a, b))))
      .map(p => p.map(v => v.toFixed(5)).join(' ')).sort();
  };
  for (const paved of [false, true]) {
    const left = seam(128, paved);
    assert.equal(left.length, paved ? 8 : 0);
    assert.deepEqual(left, seam(0, paved));
  }
});

test('only neighbourhood streets get sidewalks, leaving highways and isolated houses clear', () => {
  const houses = [[1910, 2070, 20, 20], [1940, 2070, 20, 20], [1970, 2070, 20, 20]];
  const near = rects => heights(roadsideTile(street, [['building', 'house', rects]]).roadEdges);
  assert.equal(near(houses.slice(0, 1)).length, 0);
  assert.ok(Math.max(...near(houses)) > 0.24);
  for (const cls of ['motorway', 'trunk']) {
    assert.equal(roadsideTile([[street[0][0], cls]], [district]).roadEdges.index.length, 0);
  }
});

test('footpaths lower the paving without cutting a grassy slot through a median', () => {
  const town = roadsideTile([
    ...[2030,2066].map(z => [[[1700,z],[2400,z]], 'minor']),
    ...[2038,2058].map(x => [[[x,1900],[x,2200]], 'path', 'footway']),
  ], [district]);
  for (const z of [2030,2066]) {
    const at = kerbHeight(town, 2048, z);
    for (const side of [-1,1]) {
      for (let x = -12; x <= 12; x += 0.25)
        assert.ok(at(x, side * 3.5) != null, 'gap at ' + x);
      assert.ok(at(side * 10 * k * town.metersScale, 3.5) < 0.14);
      assert.ok(at(0, side * 3.5) > 0.23);
    }
  }
});

test('the island between two one-way roads parting at a fork gets no pavement, its tips neither', () => {
  // one way along z = 2048; the other parts from it, runs 17 m beside it and comes back
  const town = roadsideTile([
    [[[1700,2048],[2400,2048]], 'minor', undefined, undefined, '1'],
    [[[1700,2048],[1820,2048],[1900,2010],[2200,2010],[2280,2048],[2400,2048]], 'minor', undefined, undefined, '1'],
    // (the row of houses the island would cut through is left out: the island is bare)
  ], [[...district.slice(0, 2), district[2].filter(([, z]) => z !== 2004)]]);
  const at = kerbHeight(town, 2048, 2048), m = k * town.metersScale;
  const paved = [];
  // from just past the fork to just before the join, on the island's side of the straight road
  for (let x = (1850 - 2048) * m; x <= (2250 - 2048) * m; x += 1) if (at(x, -3.5) != null) paved.push(Math.round(x));
  assert.deepEqual(paved, [], 'pavement on the island');
  // the other side is an ordinary street front
  let outside = 0;
  for (let x = -60; x <= 60; x += 1) if (at(x, 3.5) != null) outside++;
  assert.ok(outside > 100, 'pavement on the street side: ' + outside);
});

test('a main street stays open where a house stands in it, over a mapped passage too', () => {
  const z = 2048, house = [['building', 'house', [[2000, 2020, 70, 56, 12]]]];
  const standing = middle => roadsideTile([
    [[[1700,z],[1996,z]], 'secondary'], [[[2074,z],[2400,z]], 'secondary'], [[[1996,z],[2074,z]], 'secondary', undefined, middle],
  ], house).buildings.footprints.heights.length;
  assert.equal(standing('tunnel'), 0);
  assert.equal(standing(undefined), 0);
});

test('two one-way streets with houses between them are two streets, each with its pavement', () => {
  const streets = [2030, 2080].map(z => [[[1700,z],[2400,z]], 'minor', undefined, undefined, '1']);
  const row = ['building', 'house', [1670, 1720, 1870, 1920, 2120, 2270].flatMap(z => Array.from({ length: 10 }, (_, i) => [1700 + i * 70, z, 63, 20, 18]))];
  const between = houses => {
    const at = kerbHeight(roadsideTile(streets, [row, ...houses]), 2048, 2030);
    let paved = 0;
    for (let x = -60; x <= 60; x += 1) if (at(x, 3.5) != null) paved++;
    return paved;
  };
  assert.equal(between([]), 0, 'the bare strip between two carriageways');
  assert.ok(between([['building', 'house', Array.from({ length: 10 }, (_, i) => [1700 + i * 70, 2047, 70, 16, 18])]]) > 100, 'in front of the houses');
});

test('a path beside a cross street preserves the rounded corner and the open lane', () => {
  const town = roadsideTile([
    [[[2060,1900],[2060,2200]], 'path', 'footway'],
    [[[1700,2048],[2400,2048]], 'minor'],
    [[[2048,1900],[2048,2200]], 'minor'],
  ], [district]);
  const at = kerbHeight(town, 2048, 2048);
  for (const side of [-1,1]) {
    assert.equal(at(2, side * 3.5), null);
    assert.ok(at(4.2, side * 4.2) != null);
    for (let x = 5; x < 12; x += 0.25) assert.ok(at(x, side * 3.6) != null);
  }
});

test('a scrap of paving between two driveways is omitted, a longer piece is rounded into both', () => {
  const town = roadsideTile([
    [[[1700,2048],[2400,2048]], 'minor'],
    ...[2015,2036,2076].map(x => [[[x,1900],[x,2200]], 'service']),
  ], [district]);
  const at = kerbHeight(town, 2048, 2048), m = k * town.metersScale;
  assert.equal(at((2025.5 - 2048) * m, 3.5), null);
  assert.ok(at((2056 - 2048) * m, 3.5) > 0.2);
  assert.ok(at((2076 - 2048) * m + 12, 3.5) > 0.23);
  for (const x of [2015, 2036, 2076]) assert.equal(at((x - 2048) * m, 3.5), null, 'driveway ' + x);
});

test('raised edges stop short of crossing traffic, paths and rail tracks', () => {
  const x = 2048, z = 2048;
  for (const [cls, sub] of [['minor'], ['path','footway'], ['rail','rail']]) {
    const { roadEdges: e, metersScale } = roadsideTile([
      [[[1200,z], [x,z], [2800,z]], 'minor'], [[[x,1480], [x,z], [x,2650]], cls, sub],
    ], [district]);
    assert.ok(heights(e).some(h => h > 0.23));
    for (let i = 0; i < e.ground.length; i++) {
      const [u,h,v] = e.positions.subarray(i*3,i*3+3);
      if (h <= 0.18 || Math.hypot(u - x*k, v - z*k) * metersScale > 200) continue;
      assert.ok(Math.abs(u - x*k) * metersScale > (cls === 'minor' ? 3 : 0.5));
      assert.ok(Math.abs(v - z*k) * metersScale > 3);
    }
  }
});

/** Loose ends of the raised band: the only two triangles that span a whole section. */
function looseEnds({ roadEdges: e, metersScale }) {
  const out = [];
  for (let i = 0; i < e.index.length; i += 3) {
    const [a, b, c] = Array.from(e.index.subarray(i, i + 3)).sort((p, q) => p - q);
    if (b === a + 2 && c === a + 3 && e.colors[3*a+1] >= 252) out.push([0, 2].map(j => (e.positions[3*a+j] - 2048*k) * metersScale));
  }
  return out;
}

test('the outline of any tangle of roads is made of closed rings lying on its edge', () => {
  let seed = 7;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let n = 0; n < 300; n++) {
    // Arms from shared points, exact continuations, doubled lines and nearly parallel ones.
    const points = Array.from({ length: 5 }, () => [20 + 80 * random(), 20 + 80 * random()]);
    const roads = Array.from({ length: 9 }, () => {
      const [ax, az] = points[Math.floor(random() * 5)], [px, pz] = points[Math.floor(random() * 5)];
      const near = random() < 0.3 ? random() * 0.02 : 0;
      return { ax, az, bx: px + near, bz: pz - near, half: [3.1, 3.1, 4.045, 2.7][Math.floor(random() * 4)] };
    }).filter(r => Math.hypot(r.bx - r.ax, r.bz - r.az) > 0.5);
    if (roads.length) roads.push({ ...roads[0] }, { ...roads[0], ax: roads[0].bx, az: roads[0].bz, bx: 2 * roads[0].bx - roads[0].ax, bz: 2 * roads[0].bz - roads[0].az });
    const near = nearRoads(roads, 2.5);
    for (const grow of [0, 2.5]) {
      const edges = asphaltOutline(roads, near, grow);
      for (const ring of outlineRings(edges)) assert.ok(ring.closed, `network ${n}, grown by ${grow}`);
      for (const e of edges) {
        const [x, z] = edgePoint(e, (e.from + e.to) / 2);
        const gap = Math.min(...roads.map(r => {
          const dx = r.bx - r.ax, dz = r.bz - r.az, t = Math.max(0, Math.min(1, ((x - r.ax) * dx + (z - r.az) * dz) / (dx * dx + dz * dz)));
          return Math.hypot(x - r.ax - t * dx, z - r.az - t * dz) - r.half - grow;
        }));
        assert.ok(Math.abs(gap) < 1e-6);
      }
    }
  }
});

test('a slot between two streets too narrow for a walk becomes one raised island', () => {
  const slot = [[[[1800, 2048], [1900, 2048], [2200, 2048], [2300, 2048]], 'minor'], [[[1900, 2048], [1930, 2068], [2170, 2068], [2200, 2048]], 'minor']];
  const town = roadsideTile(slot, [district]);
  const at = kerbHeight(town, 2048, 2048), middle = 10 * k * town.metersScale;
  for (let x = -40; x <= 40; x += 5) assert.ok(at(x, middle) > 0.2, 'a green slot at ' + x);
  assert.equal(at(0, 0), null);
});

test('the pavement never breaks at a mini roundabout, a star, a skew fork or a dead end', () => {
  const c = [2048, 2048], turn = (r, a) => [Math.round(2048 + r * Math.cos(a)), Math.round(2048 + r * Math.sin(a))];
  const ring = Array.from({ length: 9 }, (_, i) => turn(18, i * Math.PI / 4));
  const cases = {
    roundabout: [[ring, 'minor', undefined, undefined, '1'], ...[0, 1, 3, 4, 6, 7].map(i => [[ring[i], turn(220, i * Math.PI / 4 + 0.1)], 'minor'])],
    star: [0, 0.9, 2, 2.8, 4.1, 5.3].map((a, i) => [[c, turn(220, a)], i % 2 ? 'minor' : 'secondary']),
    fork: [[[[1800, 2048], c], 'minor'], [[c, [2300, 2010]], 'minor'], [[c, [2300, 2075]], 'tertiary']],
    'dead end': [[[[1900, 2048], [2200, 2048]], 'minor']],
    'wide street into a narrow one': [[[[1800, 2048], [2300, 2048]], 'minor'], [[c, [2048, 2300]], 'primary']],
  };
  for (const [name, lines] of Object.entries(cases)) {
    const town = roadsideTile(lines, [['building', 'tower', [[1700, 1700, 696, 696, 20]]]]);
    assert.ok(town.roadEdges.index.length > 0, name);
    assert.deepEqual(looseEnds(town), [], name);
  }
  const at = kerbHeight(roadsideTile(cases['wide street into a narrow one'], [district]), ...c);
  for (let x = -8; x <= 8; x += 0.5) assert.ok(at(x, -3.5) > 0.12, 'the far side of a T is pushed aside at ' + x);
});

test('no grass shows between the round end of a street and the kerb about it', () => {
  for (const cls of ['minor', 'primary']) {
    const town = roadsideTile([[[[1900, 2048], [2200, 2048]], cls]], [['building', 'tower', [[1700, 1700, 696, 696, 20]]]]);
    const { positions: p, index } = town.roads, { positions: q, colors, ground } = town.roadEdges;
    let seen = 0;
    for (let i = 0; i < ground.length; i++) {
      const x = q[3 * i], z = q[3 * i + 2];
      if (colors[3 * i] || !colors[3 * i + 1] || x < 2200.5 * k) continue;
      seen++;
      let covered = false;
      for (let t = 0; t < index.length && !covered; t += 3) {
        const side = [0, 1, 2].map(n => { const a = index[t + n], b = index[t + (n + 1) % 3];
          return (p[3 * b] - p[3 * a]) * (z - p[3 * a + 2]) - (p[3 * b + 2] - p[3 * a + 2]) * (x - p[3 * a]); });
        covered = side.every(v => v >= -1e-6) || side.every(v => v <= 1e-6);
      }
      assert.ok(covered, cls + ': grass before the kerb at ' + (x / k - 2200).toFixed(1) + ', ' + (z / k - 2048).toFixed(1));
    }
    assert.ok(seen > 8, cls);
  }
});

test('all lamp silhouettes fit the original triangle budget and paint occupies one float per vertex', () => {
  const shapes = new Set();
  for (const skin of SKINS) {
    const g = lampGeometry(skin);
    assert.ok(g.index.count / 3 <= 72, skin);
    const { position, aLamp } = g.attributes;
    assert.ok(position.count <= (skin === 'futuristic' ? 78 : 99), skin);
    const { center, radius } = g.boundingSphere;
    for (let i = 0; i < position.count; i++) {
      assert.ok(Math.hypot(position.getX(i) - center.x, position.getY(i) - center.y, position.getZ(i) - center.z) <= radius);
    }
    assert.equal(aLamp.array.byteLength, position.count * 4);
    assert.equal(aLamp.normalized, true);
    assert.ok(position.array.every(Number.isFinite));
    shapes.add(position.array.join(','));
    assert.ok(aLamp.array.some((value, i) => i % 4 === 3 && value === 255));
    assert.ok(aLamp.array.some((value, i) => i % 4 === 3 && value === 0));
    g.dispose();
  }
  assert.equal(shapes.size, SKINS.length);
  const mast = railMastGeometry();
  assert.ok(mast.index.count / 3 <= 24);
  mast.dispose();
});

test('street skins swap one instanced lamp batch, preserving dark slots, the beam and the road height scale', () => {
  const { vegetation } = build([[[[200, 1900], [3500, 1900]], 'primary'], [[[200, 2100], [3500, 2100]], 'secondary']]);
  const renderer = new VegetationRenderer(baseUniforms('#ffffff'));
  const meshes = renderer.build(vegetation);
  const lamps = meshes.filter(m => m.name === 'lamp');
  assert.equal(lamps.length, 1);
  const [lamp] = lamps, beam = meshes.find(m => m.name === 'lampBeam');
  const { instanceMatrix, geometry, material } = lamp;
  const heights = new Set(instanceMatrix.array.filter((_, i) => i % 16 === 5));
  assert.equal(heights.size, 2);
  assert.deepEqual(beam.instanceMatrix.array, instanceMatrix.array);
  const on = geometry.attributes.iOn;
  on.setX(0, 0);
  const initial = geometry.attributes.position;
  const seen = new Set();
  for (const skin of SKINS) {
    renderer.setStreetSkin(skin);
    seen.add(geometry.attributes.position);
    assert.equal(lamp.instanceMatrix, instanceMatrix);
    assert.equal(lamp.material, material);
    assert.equal(geometry.attributes.iOn, on);
    assert.equal(on.getX(0), 0);
    assert.ok(Number.isFinite(lamp.boundingSphere.radius));
  }
  assert.equal(seen.size, SKINS.length);
  const next = renderer.build(vegetation);
  assert.equal(next.find(m => m.name === 'lamp').geometry.attributes.position, geometry.attributes.position);
  renderer.setStreetSkin('original');
  assert.equal(geometry.attributes.position, initial);
  renderer.release(meshes);
  renderer.release(next);
  renderer.dispose();
});

test('roof equipment follows the selected skin in one batch, including a return to the original', () => {
  const renderer = new VegetationRenderer(baseUniforms('#ffffff'));
  const count = 3, matrices = new Float32Array(count * 16);
  for (let i = 0; i < count; i++) {
    for (const k of [0, 5, 10, 15]) matrices[i * 16 + k] = 1;
    matrices[i * 16 + 12] = i * 10;
  }
  const meshes = renderer.buildAccents({ vent: {
    count, matrices, skinMask: new Uint8Array([6, 22, 31]),
    ground: new Float32Array([10, 20, 30]), colors: new Float32Array([1,0,0, 0,1,0, 0,0,1]),
  } });
  assert.equal(meshes.length, 1);
  const [mesh] = meshes;
  const props = new Map([['vent', meshes]]);
  for (const id of [...SKINS, 'original']) {
    renderer.setStreetSkin(id);
    renderer.propDetail(props, 0);
    const first = id === 'mixed' ? 1 : id === 'original' || id === 'victorian' ? 2 : 0;
    assert.equal(mesh.count, 3 - first);
    assert.equal(mesh.instanceMatrix.array[12], 10 * first);
    assert.equal(mesh.geometry.attributes.iGround.getX(0), (1 + first) * 10);
    assert.equal(mesh.instanceColor.array[first], 1);
    const version = mesh.instanceMatrix.version;
    renderer.propDetail(props, 0);
    assert.equal(mesh.instanceMatrix.version, version);
  }
  renderer.release(meshes);
  renderer.dispose();
});

test('track joints share the bed UVs and the two steel strips, also on narrow gauge', () => {
  for (const [sub, gauge] of [['rail', RAIL_HALF_GAUGE], ['narrow_gauge', 0.5]]) {
    const { rails, roads, metersScale } = build([[[[920, 1600], [1120, 1600], [1320, 1616]], 'rail', sub]]);
    const { uvs, positions } = rails;
    assert.equal(uvs.length, positions.length / 3 * 2);
    assert.ok(uvs.every(Number.isFinite));
    const jointV = 200 * k * metersScale / TRACK_REPEAT;
    const at = [];
    for (let i = 0; i < uvs.length / 2; i++) {
      if (Math.abs(uvs[2 * i + 1] - jointV) < 1e-4) at.push(i);
    }
    assert.equal(at.length, 2, 'two shared edges with the same sleeper phase');
    for (const index of at) {
      const u = uvs[2 * index];
      assert.ok(Math.abs(Math.abs(u) - 1) < 1e-5);
      const half = (positions[index * 3 + 2] - 1600 * k) * metersScale;
      assert.ok(Math.abs(half * RAIL_HALF_GAUGE / TRACK_HALF - u * gauge) < 0.001);
    }
    const ends = [];
    for (let i = 0; i < roads.positions.length; i += 3) {
      const [x, y, z] = roads.positions.subarray(i, i + 3);
      if (Math.abs(y - 0.22) < 1e-5 && Math.abs(x - 1120 * k) < 0.2) ends.push((z - 1600 * k) * metersScale);
    }
    assert.equal(ends.length, 4, 'both edges of both heads meet without a bevel patch');
    assert.ok(ends.every(d => Math.abs(Math.abs(Math.abs(d) - gauge) - 0.032) < 0.001));
  }
});

test('bridges carry the sleeper texture, while tram grooves stay in the pavement', () => {
  const route = [[710, 1050], [830, 1050], [980, 1010]];
  const bridge = build([[route, 'rail', 'rail', 'bridge']]);
  assert.ok(bridge.bridges.length > 0);
  assert.ok(bridge.rails.index.length > 0);
  assert.equal(bridge.rails.uvs.length, bridge.rails.ground.length * 2);
  assert.equal(bridge.rails.colors, undefined, 'the track shader uses only its texture');
  assert.ok(bridge.rails.uvs.every(Number.isFinite));
  const tram = build([[route, 'transit', 'tram']]);
  assert.equal(tram.rails.index.length, 0);
  assert.equal(tram.vegetation.railMasts.count, 0);
  assert.ok(tram.roads.index.length > 0);
  const material = roadMaterial(baseUniforms('#ffffff'), true);
  assert.equal(material.uniforms.uTrack.value.image.data.byteLength, 128 * 64 * 4);
  material.dispose();
});

test('wire supports reach free rail ends without treating a joined line as two termini', () => {
  const { vegetation } = build([
    [[[500, 1400], [1490, 1400]], 'rail', 'rail'],
    [[[1490, 1400], [3000, 1400]], 'rail', 'rail'],
  ]);
  const { count, matrices } = vegetation.railMasts;
  const at = x => Array.from({length:count}, (_,i) => matrices[i*16+12]).some(u => Math.abs(u - x*k) < .001);
  assert.ok(at(500) && at(3000));
  assert.ok(!at(1490));
});

test('paired masts stand outside the tracks, face the wire and skip a level crossing', () => {
  const tracks = [1500, 1509].map(z => [[[500, z], [3500, z]], 'rail', 'rail']);
  const { vegetation, metersScale, roads } = build([...tracks, [[[560, 900], [560, 2600]], 'primary']]);
  const { count, matrices } = vegetation.railMasts;
  assert.ok(count > 40);
  const sides = new Set();
  for (let i = 0; i < count; i++) {
    const x = matrices[i * 16 + 12], z = matrices[i * 16 + 14];
    assert.ok(Math.abs(x - 560 * k) * metersScale > 4);
    assert.ok(z < 1500 * k || z > 1509 * k);
    sides.add(z < 1500 * k);
    const wireZ = z + matrices[i * 16 + 2] * RAIL_MAST_OFFSET;
    assert.ok(Math.abs(wireZ - k * (z < 1500 * k ? 1500 : 1509)) < 0.001);
  }
  assert.equal(sides.size, 2);
  const ys = roads.positions.filter((_, i) => i % 3 === 1);
  assert.ok(ys.some(y => Math.abs(y - RAIL_CATENARY_HEIGHT) < 0.001));
  assert.ok(ys.some(y => Math.abs(y - (RAIL_CATENARY_HEIGHT - 0.2)) < 0.001));
});

test('a crowded yard still has supports on interior lines and gravel between tracks', () => {
  const tracks = Array.from({ length: 6 }, (_, i) => [[[600, 1500 + i * 10], [1600, 1500 + i * 10]], 'rail', 'rail']);
  const { vegetation, rails } = build(tracks);
  const { matrices, count } = vegetation.railMasts;
  const supported = new Set();
  for (let i = 0; i < count; i++) {
    const z = matrices[i * 16 + 14] + RAIL_MAST_OFFSET * matrices[i * 16 + 2];
    supported.add(Math.round(z / k));
  }
  assert.equal(supported.size, tracks.length);
  assert.ok(rails.uvs.some((u, i) => i % 2 === 0 && u > 0.81 && u < 0.995));
});

test('a line split into map features stays one track: one section, one sleeper phase, either way round', () => {
  const a = [920, 1600], b = [1120, 1600], c = [1320, 1616];
  const whole = build([[[a, b, c], 'rail', 'rail']]);
  const { metersScale } = whole;
  for (const parts of [[[a, b], [b, c]], [[b, a], [b, c]], [[a, b], [c, b]]]) {
    const split = build(parts.map(line => [line, 'rail', 'rail']));
    const jointV = split.rails.uvs.filter((_, i) => i % 2).reduce((m, v) => Math.max(m, v), 0);
    assert.ok(Math.abs(jointV - (200 + Math.hypot(200, 16)) * k * metersScale / TRACK_REPEAT) < 0.01, 'sleepers start again at the joint');
    const ends = data => {
      const out = [];
      for (let i = 0; i < data.roads.positions.length; i += 3) {
        const [x, y, z] = data.roads.positions.subarray(i, i + 3);
        if (Math.abs(y - 0.22) < 1e-5 && Math.abs(x - 1120 * k) < 0.2) out.push(+((z - 1600 * k) * metersScale).toFixed(3));
      }
      return out.sort((p, q) => p - q);
    };
    assert.deepEqual(ends(split), ends(whole), 'the railheads meet on one section');
  }
});

test('a pronounced bend eases into the next chord without moving the rail endpoints', () => {
  const { rails, metersScale } = build([[[[920, 1600], [1120, 1600], [1320, 1660]], 'rail', 'preserved']]);
  // Only original cross sections have both an outer and inner vertex at the same v.
  const ends = new Map();
  for (let i = 0; i < rails.ground.length; i++) {
    const u = rails.uvs[i * 2], v = rails.uvs[i * 2 + 1];
    if (Math.abs(Math.abs(u) - 1) > 1e-5) continue;
    const section = ends.get(v) ?? [];
    section.push([rails.positions[i * 3], rails.positions[i * 3 + 2]]);
    ends.set(v, section);
  }
  const centers = [...ends].filter(([, p]) => p.length === 2).sort(([a], [b]) => a - b)
    .map(([, [a, b]]) => [(a[0] + b[0]) / (2 * k), (a[1] + b[1]) / (2 * k)]);
  const last = centers.length - 1, m = k * metersScale;
  assert.ok(Math.hypot(centers[0][0] - 920, centers[0][1] - 1600) < 0.001);
  assert.ok(Math.hypot(centers[last][0] - 1320, centers[last][1] - 1660) < 0.001);
  // No corner left to see, and no further from the trains' chords than their own overhang.
  const turns = [];
  for (let i = 1; i < last; i++) {
    const [p, q, r] = [centers[i - 1], centers[i], centers[i + 1]];
    turns.push(Math.atan2(r[1] - q[1], r[0] - q[0]) - Math.atan2(q[1] - p[1], q[0] - p[0]));
  }
  assert.ok(turns.length > 5);
  assert.ok(turns.every(t => t > -0.001 && t < 0.036), turns.join());
  assert.ok(Math.abs(turns.reduce((a, b) => a + b, 0) - Math.atan2(60, 200)) < 0.001);
  for (const [x, z] of centers) {
    const chord = Math.min(Math.abs(z - 1600), Math.abs((x - 1120) * 60 - (z - 1600) * 200) / Math.hypot(60, 200));
    assert.ok(chord * m < 0.46, 'track off the chord at ' + [x, z]);
  }
});

test('a one-way street has no centre line, a one-way main road only marks its lanes', () => {
  const marks = (cls, oneway) => {
    const { roadMarks: m, metersScale } = build([[[[1024, 2048], [3072, 2048]], cls, '', '', oneway]]);
    const positions = m.positions, middle = 2048 * k;
    let near = 0;
    for (let i = 0; i + 8 < positions.length; i += 9) {
      const z = (positions[i + 2] + positions[i + 5] + positions[i + 8]) / 3;
      if (Math.abs(z - middle) * (metersScale ?? 1) < 0.2 * (metersScale ?? 1) * k * 4) near++;
    }
    return { near, all: positions.length };
  };
  assert.ok(marks('minor').near > 50);
  assert.equal(marks('minor', '1').all, 0);
  // the edges stay whole, a solid line between two ways becomes a dashed one between two lanes
  const share = (oneway, offset) => {
    const { roadMarks: m, metersScale } = build([[[[1024, 2048], [3072, 2048]], 'primary', '', '', oneway]]);
    let hits = 0;
    for (let i = 0; i < 400; i++) hits += meshHits(m, (1100 + i * 4.7) * k, 2048 * k + offset / metersScale).length > 0;
    return hits / 400;
  };
  for (const oneway of ['', '1']) for (const edge of [-3.695, 3.695]) assert.equal(share(oneway, edge), 1, 'an edge line');
  assert.equal(share('', 0), 1);
  assert.ok(Math.abs(share('1', 0) - 1 / 3) < 0.05, 'dashes');
});

test('paint goes no farther past the edge of a tile than the asphalt', () => {
  // a street on the ground there beside a bridge: the ground beyond the edge is the neighbour's
  const { roads, roadMarks } = build([[[[2030, -60], [2070, 300]], 'primary'],
    [[[2060, -60], [2044, 300]], 'primary', '', 'bridge'], [[[2044, 300], [2044, 900]], 'primary']]);
  const reach = ({ positions }) => positions.reduce((low, z, i) => i % 3 === 2 ? Math.min(low, z) : low, 0);
  assert.ok(reach(roadMarks) > reach(roads) - 0.01, `paint to ${reach(roadMarks)}, asphalt to ${reach(roads)}`);
});

test('a junction has its crossings wherever the map cuts the streets beside it', () => {
  const zebra = lines => {
    const { positions: p, colors: c, index: I } = roadsideTile(lines.map(line => [line, 'secondary']), [district]).roadMarks;
    let area = 0;
    for (let i = 0; i < I.length; i += 3) {
      const [a, b, d] = [I[i] * 3, I[i + 1] * 3, I[i + 2] * 3];
      if (c[a] === 242) area += Math.abs((p[b] - p[a]) * (p[d + 2] - p[a + 2]) - (p[b + 2] - p[a + 2]) * (p[d] - p[a])) / 2;
    }
    return area;
  };
  const whole = zebra([[[1700, 2048], [2048, 2048]], [[2048, 2048], [2400, 2048]], [[2048, 1700], [2048, 2048]], [[2048, 2048], [2048, 2400]]]);
  assert.ok(whole > 0);
  for (const cut of [2056, 2072, 2100]) {
    const parts = zebra([[[1700, 2048], [2048, 2048]], [[2048, 2048], [cut, 2048]], [[cut, 2048], [2400, 2048]], [[2048, 1700], [2048, 2048]], [[2048, 2048], [2048, 2400]]]);
    assert.ok(Math.abs(parts - whole) < 0.02 * whole, `${parts} of ${whole}, cut at ${cut}`);
  }
});

test('the lines of a street over a hump lie on its asphalt, not under it', () => {
  const dem = Float32Array.from({ length: 256 ** 2 }, (_, i) => 20 + 4 * Math.max(0, 1 - Math.abs(i % 256 - 128) / 6));
  const { roadMarks: m, roadSurface } = buildWorldTile(transport([[[[1500, 2048], [2600, 2048]], 'primary']]), tile, { dem, grid: 64, chunks: 4, inset: 0, region: 'Portugal' });
  let tested = 0;
  for (let i = 0; i < m.index.length; i += 3) {
    const v = [0, 1, 2].map(n => m.index[i + n]);
    for (const w of [[1 / 3, 1 / 3, 1 / 3], [0.5, 0.5, 0], [0, 0.5, 0.5]]) {
      const at = n => v.reduce((sum, j, q) => sum + w[q] * (m.positions[3 * j + n] + (n === 1 ? m.ground[j] : 0)), 0);
      const road = surfaceHeight(roadSurface, at(0), at(2));
      if (road == null) continue;
      tested++;
      assert.ok(at(1) > road - 0.02, `paint ${at(1)} under the road ${road}`);
    }
  }
  assert.ok(tested > 50);
});

test('the point of a wedge between two streets has no round spot of a kerb', () => {
  const mesh = { positions: [], colors: [], index: [], ground: [], grid: 4, cell: 32, groundAt: () => 0 };
  // Room for the rounding of the three corners and nothing between them.
  const r = 3.1 + CORNER_RADIUS + 0.1, corner = n => { const a = Math.PI * (1 / 2 + 2 * n / 3); return [60 + 2 * r * Math.cos(a), 60 + 2 * r * Math.sin(a)]; };
  const roads = [0, 1, 2].map(n => { const [ax, az] = corner(n), [bx, bz] = corner((n + 1) % 3); return { ax, az, bx, bz, half: 3.1, lift: 0.13, material: 255 }; });
  streetWalks(mesh, roads, 1, { footing: () => 'paved' });
  for (let i = 0; i < mesh.positions.length; i += 3) assert.ok(Math.hypot(mesh.positions[i] - 60, mesh.positions[i + 2] - 60) > r - 1, 'a kerb in the wedge');
});
