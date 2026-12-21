import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Box3, Raycaster, Vector3 } from 'three';
import { createLandmarkModel } from '../src/world3d/landmarks/models.ts';
import { fromLandmarkFrame, LANDMARKS, landmarkSolidsAt, toLandmarkFrame } from '../src/world3d/landmarks/registry.ts';
import { insideFootprint } from '../src/world3d/map/footprintQuery.ts';
import { standaloneUniforms } from '../src/world3d/map/simpleLit.ts';
import { latFromMercator, lngFromMercator, mercatorX, mercatorY } from '../src/world3d/mercator.ts';
import { buildTile } from '../src/world3d/tiles/buildTile.ts';

const tower = LANDMARKS.find(l => l.id === 'coimbra_university_tower')!;

test('only the clock tower is replaced in the corner of the Coimbra university courtyard', () => {
  const pbf = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
  const { corner, footprints, chunks } = buildTile(pbf, { z: 14, x: 7808, y: 6190 },
    { chunks: 4, windows: false, detailed: { region: 'Portugal' } });
  const occupied = (x: number, z: number) => {
    const [lng, lat] = fromLandmarkFrame(tower, x, z);
    const u = mercatorX(lng) - corner[0], v = corner[1] - mercatorY(lat);
    return footprints.heights.some((_, i) => insideFootprint(footprints, i, u, v));
  };
  assert.equal(occupied(0, 0), false);
  assert.ok(occupied(-6, 0) && occupied(0, -6), 'both palace wings remain');
  const hits = landmarkSolidsAt(-8.42648, 40.2078);
  assert.deepEqual(hits.map(hit => hit.landmark.id), [tower.id]);
  assert.equal(hits[0].solids[0].base, 0);
  assert.equal(landmarkSolidsAt(...fromLandmarkFrame(tower, 0, 4)).length, 0);

  // The nearest window runs start beyond the tower, even though its footprint
  // has been removed from the ordinary buildings.
  const ends = [];
  for (const { wallQuads, positions } of chunks) for (const start of wallQuads) {
    for (const i of [start, start + 1]) {
      const p = toLandmarkFrame(tower, lngFromMercator(corner[0] + positions[3 * i]),
        latFromMercator(corner[1] - positions[3 * i + 2]));
      if (Math.hypot(...p) < 7) ends.push(p);
    }
  }
  assert.ok(ends.some(([x, z]) => x > 3 && z < 0), 'north wing windows clear the east face');
  assert.ok(ends.some(([x, z]) => z > 3 && x < 0), 'west wing windows clear the south face');
});

test('the tower keeps its silhouette across distances and the belfry is open on both axes', () => {
  const model = createLandmarkModel(tower, standaloneUniforms())!;
  try {
    for (const detail of model.details) {
      const group = model.build(detail);
      const { min, max } = new Box3().setFromObject(group);
      [...min.toArray(), ...max.toArray()].forEach((v, i) => assert.ok(Math.abs(v - tower.bounds[i]) < 0.01));
      if (detail === 2) continue;
      for (const axis of [new Vector3(1, 0, 0), new Vector3(0, 0, 1)]) {
        const ray = new Raycaster(axis.clone().multiplyScalar(-5).setY(26.5), axis);
        assert.equal(ray.intersectObject(group).length, 0);
        ray.ray.origin.y = 25;
        assert.ok(ray.intersectObject(group).some(hit => hit.object.name.endsWith(':bronze')));
      }
    }
  } finally {
    model.dispose();
  }
});
