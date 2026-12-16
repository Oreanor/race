// node --experimental-strip-types scripts/bench-tile-surfaces.mjs
import '../tests/register-game.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { buildWorldTile, worldTransferables } = await import('../src/world3d/tiles/worldTile.ts');
const { liftSphere } = await import('../src/world3d/map/cullSphere.ts');
const { surfaceBounds } = await import('../src/world3d/tiles/surfaceGeometry.ts');
const pbf = readFileSync(new URL('../tests/fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
const world = Object.assign(Object.create(WorldTiles.prototype), { uniforms: { uExag: { value: 1 } } });
const material = new THREE.MeshBasicMaterial();
function stats(values) {
  const sorted = values.sort((a, b) => a - b);
  const at = p => Number(sorted[Math.ceil(sorted.length * p) - 1].toFixed(4));
  return { median: at(.5), p95: at(.95) };
}

for (const lite of [false, true]) {
  const built = buildWorldTile(Uint8Array.from(pbf).buffer, { x:7808, y:6190, z:14 }, {
    dem: new Float32Array(256 * 256).fill(20), grid:64, chunks:4, inset:0, region:'Portugal', facadeSkin:0, lite,
  });
  const transfer = worldTransferables(built);
  const bytes = transfer.reduce((n, b) => n + b.byteLength, 0);
  const d = structuredClone(built, {transfer});
  const surfaces = [d.ground.terrain, ...d.ground.layers, d.ground.water, d.streams, d.roads, d.roadEdges,
    d.roadMarks, d.rails].filter(m => m.index.length);
  // The former main-thread path scanned positions, then heights. Restore its 32-bit indices too.
  const reference = surfaces.map(m => ({ ...m, bounds: undefined, index: Uint32Array.from(m.index) }));
  const install = meshes => meshes.map(m => world.mesh(m, material, !!m.uvs).geometry);
  const a = install(reference), b = install(surfaces);
  const hash = createHash('sha256');
  for (const [j, m] of surfaces.entries()) {
    assert.ok(m.bounds?.groundSpan);
    hash.update(m.positions).update(m.ground).update(Uint32Array.from(m.index));
    for (const scale of [0, 1, 2.5]) {
      liftSphere(a[j], scale);
      liftSphere(b[j], scale);
      assert.deepEqual(b[j].boundingBox, a[j].boundingBox);
      assert.deepEqual(b[j].boundingSphere, a[j].boundingSphere);
      hash.update(JSON.stringify([b[j].boundingBox,b[j].boundingSphere]));
    }
    a[j].dispose();
    b[j].dispose();
  }
  let centers = 0, walls = 0;
  for (const c of d.buildings.chunks) {
    centers += c.center.byteLength + c.wallQuads.byteLength;
    const list = [];
    for (let v = 0; v + 3 < c.ground.length; v++) if (c.win[4 * v] >= 1) {
      list.push(v);
      v += 3;
    }
    assert.deepEqual([...c.wallQuads], list);
    assert.equal(c.center.length, 2 * list.length);
    hash.update(c.wallQuads).update(c.center);
    walls += list.length;
  }
  const samples = [[], []], prepare = [];
  for (let i = -6; i < 31; i++) {
    for (const k of i % 2 ? [1, 0] : [0, 1]) {
      const t = performance.now();
      const geometries = install(k ? surfaces : reference);
      if (i >= 0) samples[k].push(performance.now() - t);
      for (const g of geometries) g.dispose();
    }
    const start = performance.now();
    const bounds = surfaces.map(m => surfaceBounds(m.positions, m.ground));
    if (i >= 0) prepare.push(performance.now() - start);
    assert.deepEqual(bounds, surfaces.map(m => m.bounds));
  }
  console.log({ lite, bytes, walls, centers, meshes: surfaces.length,
    vertices: surfaces.reduce((n, m) => n + m.ground.length, 0),
    indexBytes: surfaces.reduce((n, m) => n + m.index.byteLength, 0),
    digest: hash.digest('hex'), localMs: stats(samples[0]), preparedMs: stats(samples[1]), workerMs: stats(prepare) });
}
material.dispose();
