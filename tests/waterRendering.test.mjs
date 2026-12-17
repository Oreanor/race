import './register-game.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';

const { baseUniforms, waterMaterial, setGroundDetailOrigin } = await import('../src/world3d/map/materials.ts');
const { buildGround, surveyGround, carveGround, resolveWater } = await import('../src/world3d/tiles/groundVector.ts');

test('water follows the scene clock and keeps a fixed point on the same wave across a rebase', () => {
  const u = baseUniforms('#bbd6e8');
  const material = waterMaterial(u);
  const { uClock, uWorldShift, uDetailScale } = material.uniforms;
  assert.equal(uClock, u.uClock);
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
const river = end => ({ layers: { water: {
  extent: span, length: 1, feature: () => ({
    type: 3, properties: { class: 'river' },
    loadGeometry: () => [[[0,0], [end,0], [end,100], [0,100], [0,0]].map(([x,y]) => ({ x, y }))],
  }),
} } });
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

test('the bank continues across a tile edge even when the next tile is dry', () => {
  const tiles = [river(95), { layers: {} }];
  const surveys = tiles.map((vt, dx) => ({ dx, dy: 0, survey: surveyGround(vt, span, grid, null, 1) }));
  resolveWater(surveys);
  const prepared = surveys.map(({ survey }) => carveGround(survey));
  const [west, east] = tiles.map((vt, i) => buildGround(vt, span, grid, null, 1, false, undefined,
    (dx, dy) => dy === 0 ? prepared[i + dx] : undefined).terrain);
  const row = 5 * (grid + 1);
  assert.deepEqual(rgb(west, row + grid), rgb(east, row));
  assert.notDeepEqual(rgb(east, row), rgb(east, row + 3));
});

test('the sea has the same shore distance and surf on both sides of a tile edge, and only the sea has surf', () => {
  const layer = (cls, ...boxes) => ({ extent: span, length: boxes.length, feature: i => {
    const [x0, z0, x1, z1] = boxes[i];
    return { type: 3, properties: { class: cls }, loadGeometry: () => [[[x0,z0], [x1,z0], [x1,z1], [x0,z1], [x0,z0]].map(([x,y]) => ({ x, y }))] };
  } });
  // the west tile is all sea; the east one has a sandy shore 20 m past the common edge
  const tiles = [
    { layers: { water: layer('ocean', [0,0,100,100]) } },
    { layers: { water: layer('ocean', [0,0,20,100]), landcover: layer('sand', [20,0,60,100]) } },
  ];
  const surveys = tiles.map((vt, dx) => ({ dx, dy: 0, survey: surveyGround(vt, span, grid, null, 1) }));
  resolveWater(surveys);
  const prepared = surveys.map(({ survey }) => carveGround(survey));
  const [west, east] = tiles.map((vt, i) => buildGround(vt, span, grid, null, 1, false, undefined,
    (dx, dy) => dy === 0 ? prepared[i + dx] : undefined).water);
  const along = (mesh, x) => {
    const out = new Map();
    for (let i = 0; i < mesh.ground.length; i++) if (mesh.positions[3*i] === x)
      out.set(mesh.positions[3*i+2].toFixed(3), [mesh.shore[i].toFixed(3), mesh.colors[3*i+1]]);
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
