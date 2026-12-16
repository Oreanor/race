// node --experimental-strip-types scripts/bench-ground.mjs
// Same road index in both paths to isolate the exact-point cache.
import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { buildWorldTile, gridGround, driveTerrainHeight, pickDriveHeight } = await import('../src/world3d/tiles/worldTile.ts');
const { surfaceHeight } = await import('../src/world3d/tiles/roadSurface.ts');
const { waterLevelIn } = await import('../src/world3d/tiles/groundVector.ts');
const { mercatorX, mercatorY, lngFromMercator, latFromMercator, tileSpan } = await import('../src/world3d/mercator.ts');

const tile = { z: 14, x: 7808, y: 6190 }, grid = 64;
const pbf = readFileSync(new URL('../tests/fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
const data = buildWorldTile(Uint8Array.from(pbf).buffer, tile, {
  dem: new Float32Array(256 * 256).fill(20), grid, chunks: 4, inset: 0, region: 'Portugal',
});
const world = Object.assign(Object.create(WorldTiles.prototype), {
  tiles: new Map([['14/7808/6190', { tile, data }]]), options: { grid, zoom: tile.z },
});
function uncached(lng, lat, hint) {
  const live = world.liveAt(lng, lat);
  if (!live) return null;
  const { corner, ground, roadSurface } = live.data;
  const x = mercatorX(lng) - corner[0], z = corner[1] - mercatorY(lat), span = tileSpan(live.tile.z);
  const visual = gridGround(ground.driveHeights, grid, x / span, z / span);
  const base = Math.max(driveTerrainHeight(visual, waterLevelIn(ground.waterAreas, x, z)) + 0.12,
    surfaceHeight(roadSurface, x, z, undefined, 'ground') ?? -Infinity);
  return pickDriveHeight(base, surfaceHeight(roadSurface, x, z, hint ?? base, 'deck'), hint);
}
const cached = world.groundAt.bind(world);
const points = Array.from({ length: 32768 }, (_, i) => {
  const span = tileSpan(tile.z);
  return [lngFromMercator(data.corner[0] + span * ((i * 73 + 1) % 32771) / 32771),
    latFromMercator(data.corner[1] - span * ((i * 137 + 1) % 32779) / 32779), 20 + i % 8];
});
for (const point of points) {
  const value = uncached(...point);
  assert.ok(Number.isFinite(value));
  assert.equal(cached(...point), value);
  assert.equal(cached(...point), value);
}
for (const size of [64, points.length]) {
  const times = [[], []];
  for (let round = -4; round < 15; round++) {
    for (const k of round % 2 ? [1, 0] : [0, 1]) {
      const sample = k ? cached : uncached;
      const start = performance.now();
      let sum = 0;
      for (let i = 0; i < points.length; i++) {
        const p = points[i % size];
        sum += sample(p[0], p[1], p[2]);
      }
      assert.ok(Number.isFinite(sum));
      if (round >= 0) times[k].push(performance.now() - start);
    }
  }
  console.log({ unique: size, queries: points.length,
    medianMsUncachedCached: times.map(t => +t.sort((a,b) => a-b)[7].toFixed(2)) });
}
