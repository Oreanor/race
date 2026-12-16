import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLORA_MODELS } from '../src/world3d/tiles/flora.ts';
import { createFloraModels } from '../src/world3d/map/floraModels.ts';
import { crownRadius, treeRayT, treeSnap, trunkTopMeters } from '../src/world3d/map/treeBreak.ts';

const round = FLORA_MODELS.indexOf('tree_round');
const pine = FLORA_MODELS.indexOf('tree_pine');
const spruce = FLORA_MODELS.indexOf('tree_spruce');
const bush = FLORA_MODELS.indexOf('bush_round');

test('a long bare trunk breaks where the shot landed, and the crown comes off whole', () => {
  const height = 16;
  const trunk = trunkTopMeters(pine, height);
  assert.ok(trunk > 8, `pine trunk ${trunk}`);
  assert.equal(treeSnap(6, height, pine, 1, 0, 0.2)?.cut, 6);
  assert.equal(treeSnap(14, height, pine, 1, 0, 0.2)?.cut, trunk);
  const low = treeSnap(0.05, height, pine, 1, 0);
  assert.ok(low && low.cut > 0.2 && low.cut < trunk);
});

test('a solid crown breaks under it, a spruce on a whole cone, and a bush is not cut', () => {
  const height = 9;
  const trunk = trunkTopMeters(round, height);
  assert.equal(treeSnap(7, height, round, 1, 0, 0.2)?.cut, trunk);
  assert.ok((treeSnap(1.2, height, round, 1, 0)?.cut ?? 9) < trunk);
  assert.equal(treeSnap(8, 15, spruce, 1, 0, 0.2)?.cut, 7);
  assert.equal(treeSnap(13, 15, spruce, 1, 0, 0.2)?.cut, 12.6);
  assert.equal(treeSnap(16, 30, spruce, 1, 0)?.cut, 14);
  assert.equal(trunkTopMeters(bush, 1.5), 0);
  assert.equal(crownRadius(bush, 1.5), 0);
  assert.equal(treeSnap(1, 1.5, bush, 1, 0), null);
  assert.equal(treeSnap(4, 12, round, 9, 0), null);
  assert.equal(treeSnap(4, 12, pine, 1.5, 4.5)?.force, 0.88);
  assert.equal(treeSnap(4, 16, pine, 1, 0, 0.74)?.force, 0.74);
});

test('a spruce cone is one piece, and a pine crown is not sliced down the trunk', () => {
  const models = createFloraModels();
  const seatsOf = (id: string) => {
    const g = models[FLORA_MODELS.indexOf(id as typeof FLORA_MODELS[number])];
    const join = g.getAttribute('aJoin'), part = g.getAttribute('aPart');
    const seats = new Set<number>();
    for (let i = 0; i < join.count; i++) if (part.getX(i) > 0.5) seats.add(Math.round(join.getX(i) * 10) / 10);
    return seats;
  };
  const spruce = seatsOf('tree_spruce');
  for (const y of [1, 3, 5, 7, 9, 11, 12.6]) assert.ok(spruce.has(y), `spruce cone ${y}`);
  const pineMesh = models[pine];
  const join = pineMesh.getAttribute('aJoin'), part = pineMesh.getAttribute('aPart'), position = pineMesh.getAttribute('position');
  let barkLow = Infinity, barkHigh = 0, leafLow = Infinity;
  for (let i = 0; i < join.count; i++) {
    if (part.getX(i) > 0.5) leafLow = Math.min(leafLow, join.getX(i));
    else { barkLow = Math.min(barkLow, position.getY(i)); barkHigh = Math.max(barkHigh, join.getX(i)); }
  }
  assert.ok(barkHigh > 8 && barkLow < 0.2, 'the bare trunk carries its own height');
  assert.ok(leafLow > 8, 'the crown sits above the long trunk');
  for (const g of models) g.dispose();
});

test('foliage stops a shot, the air beside the bare trunk does not', () => {
  const trunk = 4, top = 12, crown = crownRadius(round, top);
  assert.ok(crown > 2);
  const beside = (alt: number) => treeRayT(-10, 2, 20, 0, 400, 0, 0, alt, alt, 0, top, trunk, crown, 1);
  assert.equal(beside(1), Infinity);
  assert.ok(beside(8) < Infinity);
  const through = treeRayT(-10, 0, 20, 0, 400, 0, 0, 1, 1, 0, top, trunk, crown, 1);
  assert.ok(through > 0 && through < 1);
});
