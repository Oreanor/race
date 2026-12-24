import './register-game.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const { roadStyle } = await import('../src/world3d/tiles/roadStyle.ts');
const { atStation } = await import('../src/game/poi.ts');
const { LANDMARKS, landmarkReach, landmarkSolidsAt, fromLandmarkFrame } = await import('../src/world3d/landmarks/registry.ts');

test('the box a shot is tested in before a road holds the widest road drawn', () => {
  const source = readFileSync(new URL('../src/world3d/map/WorldTiles.ts', import.meta.url), 'utf8');
  const half = Number(source.match(/const WIDEST_HALF_ROAD = ([\d.]+);/)[1]);
  for (const cls of ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'track', 'path']) {
    for (const ramp of [false, true]) assert.ok(roadStyle(cls, '', ramp).width / 2 + 0.3 < half, cls);
  }
});

test('a station is found by distance, whatever kind of list the stations come in', () => {
  const at = (id, north) => ({ id, position: [10, 50 + north / 111_195] });
  const stations = new Map([['far', at('far', 400)], ['near', at('near', 6)], ['nearer', at('nearer', -4)]]);
  assert.equal(atStation([10, 50], stations.values(), 9).id, 'nearer');
  assert.equal(atStation([10, 50], [...stations.values()], 3), null);
});

test('away from every landmark the answer is empty and is not a list others can fill', () => {
  const nowhere = landmarkSolidsAt(-30, 45);
  assert.equal(nowhere.length, 0);
  const landmark = LANDMARKS.find(l => l.collider.length && l.anchor);
  assert.ok(landmarkReach(landmark) > 0);
  for (const l of LANDMARKS) landmarkSolidsAt(...fromLandmarkFrame(l, 0, 0));
  assert.equal(landmarkSolidsAt(-30, 45).length, 0);
});
