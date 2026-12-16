import { test } from 'node:test';
import assert from 'node:assert/strict';
import earcut from 'earcut';
import { cutCoveredRoofs, type FlatRoof } from '../src/world3d/tiles/roofCut.ts';

function rectangle(x0: number, z0: number, x1: number, z1: number): FlatRoof {
  const flat = [x0, z0, x1, z0, x1, z1, x0, z1];
  return { flat, triangles: earcut(flat), height: 5.42, crest: 67.5, x0, z0, x1, z1 };
}

function area({ flat, triangles }: FlatRoof) {
  let sum = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = 2 * triangles[i], b = 2 * triangles[i + 1], c = 2 * triangles[i + 2];
    const twice = (flat[b] - flat[a]) * (flat[c + 1] - flat[a + 1]) - (flat[c] - flat[a]) * (flat[b + 1] - flat[a + 1]);
    assert.ok(twice > 0);
    sum += twice / 2;
  }
  return sum;
}

test('a courtyard stays open where no part of the building covers it', () => {
  const outer = rectangle(0, 0, 20, 20);
  outer.flat.push(5, 5, 5, 15, 15, 15, 15, 5);
  outer.triangles = earcut(outer.flat, [4]);
  const wing = rectangle(0, 8, 12, 12);
  const hidden = rectangle(0, 0, 4, 6);
  cutCoveredRoofs([hidden, wing, outer]);
  assert.equal(area(outer), 300);
  assert.equal(area(wing), 28);
  assert.equal(area(hidden), 0);
});

test('overlapping wings cover their union once, including a triple overlap', () => {
  const roofs = [rectangle(0, 0, 16, 10), rectangle(8, 2, 20, 12), rectangle(14, 6, 24, 9)];
  cutCoveredRoofs(roofs);
  assert.deepEqual(roofs.map(area), [160, 56, 12]);
});

test('a different footing, different storey or shared edge leaves both decks intact', () => {
  const roofs = [rectangle(0, 0, 10, 10), rectangle(10, 0, 14, 10),
    { ...rectangle(2, 2, 8, 8), crest: 66.9 }, { ...rectangle(1, 1, 9, 9), height: 8.42 }];
  const original = structuredClone(roofs);
  cutCoveredRoofs(roofs);
  assert.deepEqual(roofs, original);
});
