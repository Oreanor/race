import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import type { GeoFeature } from '../src/world3d/tiles/worldTile.ts';
import { inPackedBox, packedContains, packedLineWithin, packedTransferables, packLayer, unpackLayer } from '../src/world3d/tiles/packedLayer.ts';

const pbf = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
const vt = new VectorTile(new PbfReader(pbf));
const layer = (name: string): GeoFeature[] => {
  const source = vt.layers[name];
  const out: GeoFeature[] = [];
  if (source) for (let i = 0; i < source.length; i++) out.push(source.feature(i).toGeoJSON(7808, 6190, 14) as unknown as GeoFeature);
  return out;
};

// the GeoJSON versions the packed queries replace (WorldTiles before)
type Ring = [number, number][];
function inside(lng: number, lat: number, ring: Ring) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > lat) !== (b[1] > lat) && lng < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
function contains(feature: GeoFeature, lng: number, lat: number) {
  const g = feature.geometry;
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as Ring[][];
  return polys.some((poly) => inside(lng, lat, poly[0]) && !poly.slice(1).some((hole) => inside(lng, lat, hole)));
}
function lineWithin(feature: GeoFeature, lng: number, lat: number, half: number, kx: number, ky: number) {
  const g = feature.geometry;
  const lines = (g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : []) as Ring[];
  for (const line of lines) for (let i = 1; i < line.length; i++) {
    const ax = (line[i - 1][0] - lng) * kx, ay = (line[i - 1][1] - lat) * ky;
    const dx = (line[i][0] - line[i - 1][0]) * kx, dy = (line[i][1] - line[i - 1][1]) * ky;
    const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(ax + dx * t, ay + dy * t) <= half) return true;
  }
  return false;
}

test('packed layers unpack to the very GeoJSON they were made from, every geometry kind', () => {
  const kinds = new Set<string>();
  for (const name of ['transportation', 'water', 'waterway', 'landuse', 'landcover', 'park', 'poi', 'building', 'housenumber']) {
    const features = layer(name);
    const packed = packLayer(features);
    assert.equal(packed.count, features.length, name);
    // what the worker hands over: the arrays travel, the properties are copied
    const sent = structuredClone(packed, { transfer: packedTransferables(packed) });
    // compared with what the main thread got before: the GeoJSON posted as it was
    assert.deepEqual(unpackLayer(sent), structuredClone(features), name);
    assert.equal(packed.xy.byteLength, 0, 'the points were handed over, not copied');
    for (const f of features) kinds.add(f.geometry.type);
  }
  for (const kind of ['Point', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon']) assert.ok(kinds.has(kind), kind);
  // a multipoint and an empty layer, which the fixture lacks
  const multi: GeoFeature = { type: 'Feature', id: 7, geometry: { type: 'MultiPoint', coordinates: [[1, 2], [3, 4]] }, properties: { a: 1 } };
  assert.deepEqual(unpackLayer(packLayer([multi])), [multi]);
  assert.deepEqual(unpackLayer(packLayer([])), []);
});

test('packed point-in-area and near-a-line answer as the GeoJSON did', () => {
  const lat = 40.2, kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 111320;
  // a grid of probes over the tile, finer than its streets
  const roads = layer('transportation'), areas = [...layer('landcover'), ...layer('landuse'), ...layer('park')];
  const packedRoads = packLayer(roads), packedAreas = packLayer(areas);
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (let f = 0; f < packedRoads.count; f++) {
    west = Math.min(west, packedRoads.boxes[f * 4]); south = Math.min(south, packedRoads.boxes[f * 4 + 1]);
    east = Math.max(east, packedRoads.boxes[f * 4 + 2]); north = Math.max(north, packedRoads.boxes[f * 4 + 3]);
  }
  let onRoad = 0, inArea = 0;
  for (let i = 0; i <= 60; i++) for (let j = 0; j <= 60; j++) {
    const lng = west + (east - west) * i / 60, lat = south + (north - south) * j / 60;
    for (let f = 0; f < roads.length; f++) {
      const near = lineWithin(roads[f], lng, lat, 6, kx, ky);
      assert.equal(packedLineWithin(packedRoads, f, lng, lat, 6, kx, ky), near);
      if (near) onRoad++;
    }
    for (let f = 0; f < areas.length; f++) {
      const hit = contains(areas[f], lng, lat);
      assert.equal(packedContains(packedAreas, f, lng, lat), hit);
      if (hit) { inArea++; assert.ok(inPackedBox(packedAreas, f, lng, lat)); }
    }
  }
  assert.ok(onRoad > 200 && inArea > 100, `probes on a road ${onRoad}, in an area ${inArea}`);
});
