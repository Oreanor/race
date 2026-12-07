import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canFly, flightPose, FLY_KMH, heftOf, knockDirection, LIE_ANGLE, planFlight, shortenFlight } from '../src/world3d/map/propFlight.ts';

test('trees and horse statues never fly; lamps, bollards, bins, dumpsters, shelters do', () => {
  assert.equal(canFly(0), false);
  assert.equal(canFly(4), false);
  for (const kind of [1, 2, 3, 5, 6, 7, 8]) assert.equal(canFly(kind), true);
});

test('a bus shelter is thrown lower and shorter than a lamp, but still tumbles over', () => {
  const v = 130 / 3.6;
  const lamp = planFlight(v, 8, 0.15, 0, heftOf(1));
  const shelter = planFlight(v, 2.6, 0.95, 0, heftOf(2));
  assert.ok(shelter.range < lamp.range * 0.5, `${shelter.range} vs ${lamp.range}`);
  assert.ok(shelter.up < lamp.up);
  assert.ok(shelter.tumble >= LIE_ANGLE + 2 * Math.PI - 1e-9, 'at least one whole turn');
});

test('knocked props go forward and to the side the prop stood on', () => {
  // car going east (+x); side +1 is toward (-dz, dx) = (0, +1)
  for (const flying of [false, true]) {
    const [x, z] = knockDirection(1, 0, 1, 30, flying);
    assert.ok(x > 0.8, 'mostly along the car');
    assert.ok(z > 0.1, 'and aside, toward the prop');
    assert.ok(Math.abs(Math.hypot(x, z) - 1) < 1e-9);
    const [, zr] = knockDirection(1, 0, -1, 30, flying);
    assert.ok(zr < -0.1, 'the other side when the prop stood right of the path');
  }
});

test('a thrown prop lands ahead, farther the harder the hit, lying after whole turns', () => {
  const slow = planFlight(FLY_KMH / 3.6, 8, 0.15);
  const fast = planFlight(200 / 3.6, 8, 0.15);
  assert.ok(slow.range > 10, `range ${slow.range}`);
  assert.ok(fast.range > slow.range * 1.8, `${fast.range} vs ${slow.range}`);
  for (const f of [slow, fast]) {
    const turns = (f.tumble - LIE_ANGLE) / (2 * Math.PI);
    assert.ok(Math.abs(turns - Math.round(turns)) < 1e-9);
  }
});

test('the flight path is continuous: starts standing at the foot, comes down and rests', () => {
  const f = planFlight(150 / 3.6, 6, 0.3, -2);
  const start = flightPose(f, 0);
  assert.equal(start.along, 0);
  assert.ok(Math.abs(start.y - f.half) < 1e-9);
  assert.equal(start.angle, 0);
  const before = flightPose(f, f.time - 1e-6), after = flightPose(f, f.time + 1e-6);
  assert.ok(Math.abs(before.y - after.y) < 1e-3, `${before.y} vs ${after.y}`);
  assert.ok(Math.abs(before.along - after.along) < 1e-3);
  const apex = flightPose(f, f.up / 9.81);
  assert.ok(apex.y > f.half, 'rises off the ground');
  const end = flightPose(f, f.time + f.skidTime + 1);
  assert.ok(end.done);
  assert.ok(Math.abs(end.y - (-2 + 0.3)) < 1e-9, 'rests on the lower ground');
  assert.ok(end.along > f.range);
});

test('a wall in the way cuts the throw short', () => {
  const f = planFlight(180 / 3.6, 8, 0.15);
  const cut = shortenFlight(f, 12);
  assert.ok(Math.abs(cut.range - 12) < 1e-9);
  assert.ok(cut.range + cut.skid <= 12.5);
  assert.equal(shortenFlight(f, f.range + 50), f);
});
