import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { offsetPosition } = await import('../src/game/VehicleController.ts');
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { mercatorX, mercatorY } = await import('../src/world3d/mercator.ts');
const { ROOF_STRIDE } = await import('../src/world3d/tiles/buildTile.ts');

test('a ray across a city stops at the house that a walk along it meets first', () => {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const origin = [-73.98, 40.75], SIZE = 1600, metersScale = Math.cos(origin[1] * Math.PI / 180);
  const houses = [];
  const footprints = { buildingStart: [0], ringStart: [0], coords: [], bounds: [], roofs: [], bases: [] };
  for (let b = 0; b < 900; b++) {
    const e = random() * SIZE, s = random() * SIZE, r = 6 + random() * 16, turn = random() * 3, height = 5 + random() ** 3 * 150;
    const corners = [0, 1, 2, 3].map(k => [e + Math.cos(turn + k * Math.PI / 2) * r, s + Math.sin(turn + k * Math.PI / 2) * r]);
    houses.push({ corners, height });
    for (const [x, z] of [...corners, corners[0]]) footprints.coords.push(x / metersScale, z / metersScale);
    footprints.ringStart.push(footprints.coords.length / 2);
    footprints.buildingStart.push(b + 1);
    const xs = corners.map(c => c[0] / metersScale), zs = corners.map(c => c[1] / metersScale);
    footprints.bounds.push(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
    const roof = new Array(ROOF_STRIDE).fill(0);
    roof[0] = roof[1] = height;
    footprints.roofs.push(...roof);
    footprints.bases.push(0);
  }
  const buildings = { tile: { z: 13, x: 0, y: 0 }, corner: [mercatorX(origin[0]), mercatorY(origin[1])], metersScale, footprints };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    footprintQuery: 0, tiles: new Map([['tile', { footprintCells: null, footprintSeen: null, data: { buildings } }]]),
  });
  const inside = (x, z, { corners }) => corners.every(([ax, az], i) => {
    const [bx, bz] = corners[(i + 1) % 4];
    return (bx - ax) * (z - az) - (bz - az) * (x - ax) >= 0;
  });
  let hits = 0, misses = 0;
  for (let i = 0; i < 60; i++) {
    const from = [random() * SIZE, random() * SIZE, random() * 300], to = [random() * SIZE, random() * SIZE, random() * 40];
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const at = t => from.map((v, k) => v + (to[k] - v) * t);
    let met = null;
    for (let walked = 0.5; walked <= length && met === null; walked += 0.5) {
      const [x, z, y] = at(walked / length);
      if (houses.some(house => y <= house.height && inside(x, z, house))) met = walked;
    }
    const hit = world.raycastBuildings(offsetPosition(origin, from[0], -from[1]), from[2], offsetPosition(origin, to[0], -to[1]), to[2], 1);
    const stopped = hit && (hit.altitude - from[2]) / (to[2] - from[2]) * length;
    if (met === null) { misses++; assert.equal(hit, null); continue; }
    // the ray looks every 0.75 m and may step over a corner
    if (!hit || stopped > met + 1.2) {
      const [x, z, y] = at((met + 0.75) / length);
      assert.ok(!houses.some(house => y <= house.height && inside(x, z, house)), 'only a corner clipped between two looks may be missed');
      continue;
    }
    hits++;
    assert.ok(Math.abs(stopped - met) < 1.2, `${stopped} against ${met}`);
  }
  assert.ok(hits > 30 && misses > 0, `${hits} hits, ${misses} misses`);
});
