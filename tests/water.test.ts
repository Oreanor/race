import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WaterCollisionController } from '../src/game/WaterCollisionController.ts';
import { skimKeep } from '../src/game/BuildingCollisions.ts';
import type { Position } from '../src/game/VehicleController.ts';

const meters = 111319.49;
const at = (east: number, north: number): Position => [east / meters, north / meters];
const northOf = (position: Position) => position[1] * meters;
const eastOf = (position: Position) => position[0] * meters;

function shore() {
  const water = new WaterCollisionController();
  const ring = [[-40, 30], [40, 30], [40, 80], [-40, 80], [-40, 30]].map(([east, north]) => at(east, north));
  water.update([0, 0], [[ring]], []);
  return water;
}

test('the bank stops a move into the water', () => {
  const water = shore();
  const hit = water.resolve(at(0, 10), at(0, 50), 0, 1);
  assert.equal(hit.stopped, true);
  assert.equal(hit.along, 0);
  assert.ok(northOf(hit.position) < 29);
  assert.ok(northOf(hit.position) > 9);
});

test('a fast oblique impact loses the inward speed, including in reverse', () => {
  const water = shore();
  for (const sign of [-1, 1]) {
    const hit = water.resolve(at(0, 27.6), at(.6 * sign, 28.4), 0);
    assert.equal(hit.stopped, false);
    assert.ok(Math.abs(eastOf(hit.position) - .6 * sign) < 1e-6);
    assert.ok(Math.abs(northOf(hit.position) - 27.56) < 1e-6, 'a hair off the bank');
    assert.ok(Math.abs(60 * sign * hit.along - 36 * sign) < 1e-6);
  }
});

test('held against the bank at an angle the car skims on, it does not come to rest', () => {
  const water = shore();
  for (const degrees of [10, 20, 30]) {
    const heading = (90 - degrees) * Math.PI / 180;
    let p = at(-30, 27), speed = 60 / 3.6, held = 0, touched = 0;
    for (let i = 0; i < 90 && touched < 30; i++) {
      speed += 8 / 60;
      if (held > 0) held--;
      // as the engine does (GameEngine.skimWall)
      const hit = water.resolve(p, at(eastOf(p) + Math.sin(heading) * speed / 60, northOf(p) + Math.cos(heading) * speed / 60), heading);
      p = hit.position;
      if (hit.along < 1) { speed *= skimKeep(hit.along, held > 0); held = 12; }
      if (touched || hit.along < 1) touched++;
    }
    assert.equal(touched, 30, 'it reached the bank');
    assert.ok(speed * 3.6 > 35, `${degrees} degrees: ${(speed * 3.6).toFixed(0)} km/h half a second on`);
  }
});

test('movement along the bank and back onto land stays free', () => {
  const water = shore();
  const along = water.resolve(at(0, 29.2), at(12, 29.2), Math.PI / 2, 1);
  assert.equal(along.stopped, false);
  assert.equal(along.along, 1);
  assert.ok(eastOf(along.position) > 10);
  assert.ok(northOf(along.position) < 30.2);
  const back = water.resolve(at(0, 29.4), at(0, 18), Math.PI, 1);
  assert.equal(back.stopped, false);
  assert.equal(back.along, 1);
  assert.ok(northOf(back.position) < 22);
});

test('a car already in the water can back out but not go deeper', () => {
  const water = shore();
  const out = water.resolve(at(0, 31.2), at(0, 20), Math.PI, 1);
  assert.equal(out.stopped, false);
  assert.ok(northOf(out.position) < 22);
  const deeper = water.resolve(at(0, 31.2), at(0, 45), 0, 1);
  assert.equal(deeper.stopped, true);
  assert.ok(northOf(deeper.position) < 33);
});

test('a fast step cannot clear a narrow channel', () => {
  const water = new WaterCollisionController();
  const ring = [[-20, 30], [20, 30], [20, 34], [-20, 34], [-20, 30]].map(([east, north]) => at(east, north));
  water.update([0, 0], [[ring]], []);
  const hit = water.resolve(at(0, 10), at(0, 60), 0, 1);
  assert.equal(hit.stopped, true);
  assert.ok(northOf(hit.position) < 30);
});

test('a bridge deck crosses the channel and the side of the bridge does not', () => {
  const water = new WaterCollisionController();
  const ring = [[-30, 30], [30, 30], [30, 34], [-30, 34], [-30, 30]].map(([east, north]) => at(east, north));
  water.update([0, 0], [[ring]], [{ line: [at(-6, 32), at(6, 32)], half: 8 }]);
  // elevated=true: on the deck ribbon water is dry; under the bridge stays wet
  const over = water.resolve(at(0, 10), at(0, 55), 0, 1, true);
  assert.equal(over.stopped, false);
  assert.ok(northOf(over.position) > 50);
  const aside = water.resolve(at(20, 10), at(20, 55), 0, 1, false);
  assert.equal(aside.stopped, true);
  assert.ok(northOf(aside.position) < 30);
  // same XY as the deck but not elevated (under the span) still hits water
  const under = water.resolve(at(0, 31), at(0, 33), 0, 1, false);
  assert.equal(under.stopped, true);
});

test('a bridge at the shoreline supports the bumper before the car centre reaches its deck', () => {
  const water = shore();
  const deck = (point: Position, reach: number) => Math.abs(eastOf(point)) <= 3
    && northOf(point) + reach >= 30 && northOf(point) <= 80;
  const from = at(0, 27);
  const approach = water.resolve(from, at(0, 29.5), 0, 1, deck);
  assert.equal(approach.stopped, false);
  assert.equal(water.covers(approach.position, deck), false);
  const onDeck = water.resolve(approach.position, at(0, 36), 0, 1, deck);
  assert.equal(onDeck.stopped, false);
  assert.equal(water.resolve(at(6, 27), at(6, 36), 0, 1, deck).stopped, true);
  assert.equal(water.resolve(from, at(0, 36), 0, 1, false).stopped, true);
});

test('water geometry stays cached near the car and expires farther away', () => {
  const water = shore();
  assert.equal(water.near(at(100, 0)), true);
  assert.equal(water.near(at(400, 0)), false);
});

test('small repeated inputs cannot creep into the bank and slow reverse remains free', () => {
  const water = shore();
  let position = at(0, 29.1); // Center is dry but the side of the body overlaps the bank.
  for (let i = 0; i < 180; i++) {
    position = water.resolve(position, at(eastOf(position) + 0.01, northOf(position) + 0.005), Math.PI / 2).position;
  }
  assert.ok(northOf(position) <= 29.10001);
  const back = water.resolve(at(0, 28), at(0, 27.999), 0);
  assert.equal(back.stopped, false);
  assert.ok(northOf(back.position) < 28);
});

test('shore clearance scales with the full car footprint', () => {
  for (const scale of [1, 3, 10]) {
    const hit = shore().resolve(at(0, -20), at(0, 50), 0, scale);
    assert.equal(hit.stopped, true);
    assert.ok(northOf(hit.position) + 2.6 * scale <= 30.001);
  }
});

test('water deepens from its real shores, by what kind of water it is', () => {
  const at = (east: number, north: number): [number, number] => [east / 111319.49, north / 111319.49];
  const box = (x0: number, y0: number, x1: number, y1: number) => [[at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)]];
  const water = new WaterCollisionController();
  // a river 40 m wide, cut in two where the tiles meet (they overlap by 2 m)
  water.update([0, 0], [box(-300, 0, 1, 40), box(-1, 0, 300, 40)], [], ['river', 'river']);
  assert.equal(water.depthAt(at(0, -3)), null, 'dry land');
  for (const x of [-80, -1.5, 0, 0.5, 80]) {
    assert.ok(Math.abs(water.depthAt(at(x, 4))! - 0.6) < 0.01, 'knee-deep 4 m off the bank');
    assert.ok(Math.abs(water.depthAt(at(x, 20))! - 3) < 0.01, 'the tile cut is no shore');
  }
  assert.ok(water.depthAt(at(50, 1e-5))! < 0.01, 'right on the shoreline it is not deep');
  water.update([0, 0], [box(-800, 0, 800, 800)], [], ['ocean']);
  assert.ok(water.depthAt(at(0, 20))! < 0.61, 'a beach runs out gently');
  assert.ok(water.depthAt(at(0, 400))! > 70, 'the open sea is deep');
});
