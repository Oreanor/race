import './register-game.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { baseUniforms, groundDetail, waterMaterial, setGroundDetailOrigin } = await import('../src/world3d/map/materials.ts');
const { buildGround, surveyGround, carveGround, resolveWater } = await import('../src/world3d/tiles/groundVector.ts');

test('water follows the scene clock and keeps a fixed point on the same wave across a rebase', () => {
  const u = baseUniforms('#bbd6e8');
  const material = waterMaterial(u);
  const { uClock, uWorldShift, uDetailScale } = material.uniforms;
  assert.equal(uClock, u.uClock);
  assert.equal(material.uniforms.uDetail, groundDetail.uDetail, 'same grain on the beach and under the surf');
  assert.equal(material.uniforms.uDetailShift, groundDetail.uDetailShift);
  assert.match(material.fragmentShader, /uClock\s*\*\s*speed/);
  const sample = (x, y, scale) => {
    setGroundDetailOrigin(x, y, scale);
    return uWorldShift.value.clone().addScaledVector({ x: (0.5001 - x) * scale, y: (0.5002 - y) * scale }, uDetailScale.value);
  };
  const a = sample(0.5, 0.5, 30_000_000);
  const b = sample(0.50005, 0.50012, 30_004_000);
  assert.ok(a.distanceTo(b) < 1e-6);
  material.dispose();
});

const span = 100, grid = 10;
const layer = (cls, [x0, z0, x1, z1]) => ({ extent: span, length: 1, feature: () => ({
  type: 3, properties: { class: cls },
  loadGeometry: () => [[[x0,z0], [x1,z0], [x1,z1], [x0,z1], [x0,z0]].map(([x,y]) => ({ x, y }))],
}) });
const river = end => ({ layers: { water: layer('river', [0,0,end,100]) } });
const rgb = (mesh, i) => Array.from(mesh.colors.subarray(i * 3, i * 3 + 3));

test('cut and uncut triangles share a gradual bank colour at their common edge', () => {
  const { terrain } = buildGround(river(43), span, grid, null, 1);
  const row = 5 * (grid + 1);
  const sand = rgb(terrain, row + 4), grass = rgb(terrain, row + 8);
  const edge = rgb(terrain, row + 5);
  assert.ok(sand[0] > edge[0] && edge[0] > grass[0]);
  const copies = [];
  for (let i = 0; i < terrain.ground.length; i++) {
    if (terrain.positions[3*i] === 50 && terrain.positions[3*i+2] === 50) copies.push(rgb(terrain, i));
  }
  assert.ok(copies.length > 1);
  for (const color of copies) assert.deepEqual(color, edge);
});

function adjoining(tiles) {
  const surveys = tiles.map((vt, dx) => ({ dx, dy: 0, survey: surveyGround(vt, span, grid, null, 1) }));
  resolveWater(surveys);
  const prepared = surveys.map(({ survey }) => carveGround(survey));
  return tiles.map((vt, i) => buildGround(vt, span, grid, null, 1, false, undefined,
    (dx, dy) => dy === 0 ? prepared[i + dx] : undefined));
}

test('the bank continues across a tile edge even when the next tile is dry', () => {
  const [west, east] = adjoining([river(95), { layers: {} }]).map(g => g.terrain);
  const row = 5 * (grid + 1);
  assert.deepEqual(rgb(west, row + grid), rgb(east, row));
  assert.notDeepEqual(rgb(east, row), rgb(east, row + 3));
});

test('a level sea gets eight metres of pure sand even under grass, parks and the soft edge of woods', () => {
  const vt = { layers: {
    water: layer('ocean', [0,0,43,100]),
    landuse: layer('grass', [0,0,100,100]),
    landcover: layer('wood', [48,0,100,100]),
    park: layer('park', [42,0,100,100]),
  } };
  for (const scale of [1, 0.5]) {
    const { terrain, layers: [cover], onBeach } = buildGround(vt, span, 4, null, scale);
    const end = 43 + 8 / scale;
    assert.ok(onBeach(end, 50) && !onBeach(end + 1, 50));
    for (const mesh of [terrain, cover]) {
      let checked = 0;
      for (let t = 0; t < mesh.index.length; t += 3) {
        const ids = mesh.index.subarray(t, t + 3);
        const xs = Array.from(ids, i => mesh.positions[3*i]);
        if (Math.max(...xs) <= 43 || Math.min(...xs) >= end) continue;
        if (ids.some(i => mesh.positions[3*i+1] < 0)) continue; // skirts
        assert.ok(Math.max(...xs) <= end, 'no interpolation from grass into the sand');
        for (const i of ids) {
          if (mesh === terrain) assert.deepEqual(rgb(mesh, i), [239, 227, 194]);
          else assert.equal(mesh.edge[i], 255, 'the overlay is transparent');
        }
        checked++;
      }
      assert.ok(checked > 0);
    }
    assert.ok(cover.edge.includes(0), 'the cover still grows inland');
  }
});

test('a high sea cliff keeps its green top and exposes soil only across the outer fold', () => {
  const vt = { layers: { water: layer('ocean', [0,0,43,100]), park: layer('park', [43,0,100,100]) } };
  const { terrain, layers: [cover], onBeach } = buildGround(vt, span, grid, new Float32Array(256 ** 2).fill(5), 1);
  assert.equal(onBeach(45, 50), false);
  assert.deepEqual(rgb(terrain, 5 * (grid + 1) + 5), [147, 194, 114]);
  assert.ok(cover.ground.length && cover.edge.every(e => e === 0));
  const at = x => cover.ground.findIndex((_, i) => Math.abs(cover.positions[3*i] - x) < 0.001);
  // The 5 m bank loses 1.8 m over 7.2 m, in three quadratic steps.
  const lip = at(43), knee = at(45.4), inner = at(47.8), top = at(50.2);
  assert.ok(lip >= 0 && knee >= 0 && inner >= 0 && top >= 0);
  for (const [i, height] of [[lip, 3.2], [knee, 4.2], [inner, 4.8], [top, 5]]) {
    assert.ok(Math.abs(cover.ground[i] - height) < 0.001);
  }
  assert.deepEqual(rgb(cover, top), [147, 194, 114]);
  assert.ok(rgb(cover, lip)[0] > rgb(cover, lip)[1], 'earth at the edge');
  assert.ok(rgb(cover, knee)[1] > rgb(cover, lip)[1] && rgb(cover, knee)[1] < rgb(cover, top)[1]);
  const join = terrain.index.filter(i => terrain.positions[3*i] === 43 && terrain.ground[i] === cover.ground[lip]);
  assert.ok(join.length > 0);
  for (const i of join) assert.deepEqual(rgb(terrain, i), rgb(cover, lip), 'wall, terrain and park meet in one colour');
});

test('a beach and a cliff can meet in the same terrain cell', () => {
  const vt = { layers: { water: layer('ocean', [0,0,43,100]), park: layer('park', [43,0,100,100]) } };
  const dem = new Float32Array(256 ** 2).fill(5, 0, 125 * 256);
  const { terrain, layers: [cover], onBeach } = buildGround(vt, span, grid, dem, 1);
  assert.equal(onBeach(50, 40), false);
  assert.equal(onBeach(50, 50), true);
  // The cut must hold the park back even between the two grid rows.
  const cut = cover.ground.findIndex((h, i) => cover.positions[3*i] === 50 && Math.abs(h - 0.9) < 0.001);
  assert.ok(cut >= 0);
  assert.equal(cover.edge[cut], 255);
  const top = cover.ground.findIndex((h, i) => cover.positions[3*i] === 50 && Math.abs(h - 1.5) < 0.001);
  assert.ok(top >= 0);
  assert.equal(cover.edge[top], 0);
  assert.ok(cover.edge.some((a, i) => a > 0 && a < 255 && cover.positions[3*i] <= 51), 'grass fades uphill');
  assert.ok(cover.ground.every(h => h >= -1e-5), 'the bevel never cuts the beach below the sea');
  const wall = terrain.index.filter(i => terrain.positions[3*i] === 43 && Math.abs(terrain.ground[i] - 0.9 * (1 - 0.36)) < 0.001);
  assert.ok(wall.length > 0, 'wall follows the 0.9 m contour down the bevel');
  for (const i of wall) assert.deepEqual(rgb(terrain, i), [239, 227, 194]);
});

test('a park over a wood and earth over meadow fade in metres on the top layer', () => {
  for (const scale of [1, 0.5]) {
    for (const [layers, width, red] of [
      [{ landcover: layer('wood', [0,0,53,100]), park: layer('park', [53,0,100,100]) }, 6, 147],
      [{ landuse: layer('brownfield', [53,0,100,100]) }, 4, 184],
    ]) {
      const { layers: [cover] } = buildGround({ layers }, span, grid, null, scale);
      const vertices = cover.index.filter(i => rgb(cover, i)[0] === red);
      assert.ok(vertices.some(i => cover.edge[i] > 0 && cover.edge[i] < 255));
      assert.ok(vertices.some(i => cover.edge[i] === 255));
      for (const i of vertices) {
        const distance = (53 - cover.positions[3*i]) * scale;
        assert.ok(distance <= width + 1e-5);
        assert.ok(Math.abs(cover.edge[i] - 255 * Math.max(0, distance) / width) < 0.51);
      }
    }
  }
});

test('a lawn on matching meadow and a sports pitch need no extra fringe', () => {
  for (const cls of ['grass', 'pitch']) {
    const layers = { landuse: layer(cls, [53,0,100,100]) };
    const { layers: [cover] } = buildGround({ layers }, span, grid, null, 1);
    assert.ok(cover.index.every(i => cover.positions[3*i] >= 53));
  }
});

test('sand continues onto dry land across a tile boundary', () => {
  const [west, east] = adjoining([{ layers: { water: layer('ocean', [0,0,95,100]) } }, { layers: {} }]);
  const row = 5 * (grid + 1);
  assert.deepEqual(rgb(west.terrain, row + grid), rgb(east.terrain, row));
  assert.deepEqual(rgb(east.terrain, row), [239, 227, 194]);
  assert.ok(east.onBeach(2, 50) && !east.onBeach(4, 50));
});

test('sand continues under the surf only off a low beach, even without a mapped sand polygon', () => {
  const vt = { layers: { water: layer('ocean', [0,0,43,100]) } };
  for (const height of [0, 5]) {
    const dem = new Float32Array(256 ** 2).fill(height);
    const g = buildGround(vt, span, grid, dem, 1);
    assert.equal(g.driveHeights[5 * (grid + 1) + 5], height, 'no artificial step down on a level beach');
    const { water } = g;
    assert.equal(water.shore.length, water.ground.length);
    let shore = 0, shallows = 0;
    for (let i = 0; i < water.shore.length; i++) {
      if (water.shore[i] > 10) continue;
      if (water.shore[i] < 0.01) shore++;
      if (water.shore[i] > 2) shallows++;
      assert.equal(water.colors[3*i+2], height === 0 ? 255 : 0);
    }
    assert.ok(shore && shallows);
  }
});

test('the surf reaches a beach exactly on a tile edge, without outlining an open sea tile', () => {
  const sea = { layers: { water: layer('ocean', [0,0,100,100]) } };
  const [west] = adjoining([sea, { layers: {} }]);
  const { water } = west;
  assert.ok(water.shore.includes(0));
  for (let i = 0; i < water.shore.length; i++) {
    const d = 100 - water.positions[3*i];
    assert.ok(Math.abs(water.shore[i] - Math.min(60, d)) < 0.001);
    if (d < 8) assert.equal(water.colors[3*i+2], 255);
  }
});

test('grass tufts respect a neighbouring sea even without elevation data', async () => {
  const { roadTerrain } = await import('../src/world3d/tiles/roadTerrain.ts');
  const { buildVegetation } = await import('../src/world3d/tiles/vegetationTile.ts');
  const { FLORA_MODELS } = await import('../src/world3d/tiles/flora.ts');
  const sea = { dx: -1, dy: 0, vt: { layers: { water: layer('ocean', [0,0,100,100]) } } };
  const { ground, onBeach } = roadTerrain({ layers: {} }, [0,0], null, [sea], span, grid, 1);
  assert.doesNotThrow(() => structuredClone(ground), 'the worker only sends data');
  const features = { landcover: [{ properties: { class: 'scrub' }, geometry: {
    type: 'Polygon', coordinates: [[[0,0], [.01,0], [.01,-.01], [0,-.01], [0,0]]],
  } }] };
  const tufts = mask => buildVegetation([0,0], span, 1, features, () => 0, undefined, undefined, [], [], mask)
    .flora[FLORA_MODELS.indexOf('grass_tuft')].matrices.filter((_, i) => i % 16 === 12);
  const original = tufts();
  assert.ok(original.some(x => x < 8) && original.some(x => x > 8));
  assert.deepEqual(tufts(onBeach), original.filter(x => x > 8));
});

test('the sea has the same shore distance and surf on both sides of a tile edge, and only the sea has surf', () => {
  // the west tile is all sea; the east one has a sandy shore 20 m past the common edge
  const tiles = [
    { layers: { water: layer('ocean', [0,0,100,100]) } },
    { layers: { water: layer('ocean', [0,0,20,100]), landcover: layer('sand', [20,0,60,100]) } },
  ];
  const [west, east] = adjoining(tiles).map(g => g.water);
  const along = (mesh, x) => {
    const out = new Map();
    for (let i = 0; i < mesh.ground.length; i++) if (mesh.positions[3*i] === x)
      out.set(mesh.positions[3*i+2].toFixed(3), [mesh.shore[i].toFixed(3), mesh.colors[3*i+1], mesh.colors[3*i+2]]);
    return out;
  };
  const a = along(west, 100), b = along(east, 0);
  assert.ok(a.size > 10);
  assert.deepEqual([...a].sort(), [...b].sort());
  for (const [distance, surf] of a.values()) { assert.equal(Number(distance), 20); assert.equal(surf, 255); }
  // finer cells by the shore leave no hole in the sea
  const area = mesh => { let sum = 0; for (let t = 0; t < mesh.index.length; t += 3) {
    const [p, q, r] = [0, 1, 2].map(o => [mesh.positions[3*mesh.index[t+o]], mesh.positions[3*mesh.index[t+o]+2]]);
    sum += Math.abs((q[0]-p[0])*(r[1]-p[1]) - (q[1]-p[1])*(r[0]-p[0])) / 2;
  } return sum; };
  assert.ok(Math.abs(area(west) - 10000) < 0.5 && Math.abs(area(east) - 2000) < 0.5);
  const { water } = buildGround(river(43), span, grid, null, 1);
  assert.ok(water.colors.every(c => c === 0));
});
