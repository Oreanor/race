import { test } from 'node:test';
import assert from 'node:assert/strict';
import { latFromMercator, lngFromMercator, mercatorX, mercatorY } from '../src/world3d/mercator.ts';
import { FLORA_MODELS, selectPreset, tundraCover } from '../src/world3d/tiles/flora.ts';
import { buildVegetation } from '../src/world3d/tiles/vegetationTile.ts';
import { createFloraModels } from '../src/world3d/map/floraModels.ts';
import { planStreets } from '../src/world3d/tiles/streetscape.ts';

const models = createFloraModels();

function sample(lat: number, lon: number, kind: string) {
  const scale = Math.cos(lat * Math.PI / 180), span = 600 / scale;
  const corner: [number, number] = [mercatorX(lon) - span / 2, mercatorY(lat) + span / 2];
  const point = (x: number, z: number) => [lngFromMercator(corner[0] + x * span), latFromMercator(corner[1] - z * span)];
  const ring = [point(0,0), point(0,1), point(1,1), point(1,0), point(0,0)];
  const landcover = [{ properties: { class: kind }, geometry: { type: 'Polygon', coordinates: [ring] } }];
  const streets = planStreets(corner, span, scale, {});
  if (kind === 'street') streets.plants.push({ x: span / 2, z: span / 2, yaw: 0, s: 1.3, species: 'plane' });
  const tile = buildVegetation(corner, span, scale, { landcover }, () => 0, undefined, streets);
  const plants = [];
  for (const [m, set] of tile.flora.entries()) {
    const points = models[m].getAttribute('position');
    for (let i = 0; i < set.count; i++) {
      const a = set.matrices, k = i * 16;
      let height = 0;
      for (let j = 0; j < points.count; j++) {
        height = Math.max(height, a[k+1]*points.getX(j) + a[k+5]*points.getY(j) + a[k+9]*points.getZ(j));
      }
      const x = corner[0] + a[k+12], y = corner[1] - a[k+14];
      plants.push({ height, model: FLORA_MODELS[m], lat: latFromMercator(y), cover: tundraCover(x, y) });
    }
  }
  return plants;
}

test('natural polar planting leaves bare ground, waist-high cover and small willow patches', () => {
  for (const lon of [-152, 18, 64, 162]) {
    const plants = sample(67.5, lon, 'forest');
    assert.ok(plants.some(p => p.height > 0.5 && p.height <= 1.05));
    assert.ok(plants.some(p => p.height > 1.4));
    assert.ok(plants.every(p => p.height <= 2.1 && p.cover >= 0.34 && !p.model.startsWith('tree')));
  }
});

test('planted specimens stay under three metres, ice stays bare and temperate trees remain tall', () => {
  for (const kind of ['park', 'garden', 'street']) {
    const trees = sample(67.5, 64, kind).filter(p => p.model.startsWith('tree'));
    assert.ok(trees.length && trees.every(p => p.height >= 2 && p.height <= 3));
    assert.equal(sample(77, 64, kind).length, 0);
  }
  assert.ok(sample(53.24, 34.36, 'wood').some(p => p.height > 6));
});

test('a tile crossing the circle uses both zones, in either hemisphere', () => {
  for (const lat of [-66.5, 66.5]) {
    assert.equal(selectPreset(lat, 64), 'tundra');
    const plants = sample(lat, 64, 'wood');
    assert.ok(plants.some(p => Math.abs(p.lat) < 66.5 && p.height > 5));
    assert.ok(plants.some(p => Math.abs(p.lat) > 66.5));
    assert.ok(plants.every(p => Math.abs(p.lat) < 66.5 || p.height <= 2.1));
  }
});
