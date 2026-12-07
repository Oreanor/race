import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shoveFromHit, stepShove, SHOVE_MIN } from '../src/game/carShove.ts';

// we drive north (heading 0) into a parked car ahead of us
const hit = (speed: number, offsetE = 0, victimLength = 4.5) => shoveFromHit({
  heading: 0, speed, length: 4.5,
  victimHeading: Math.PI / 2, victimSpeed: 0, victimLength,
  axis: [0, 1], offset: [offsetE, -3],
});

function slide(speed: number, offsetE = 0) {
  const shove = hit(speed, offsetE)!;
  const out = { de: 0, dn: 0, turn: 0 };
  let e = 0, n = 0, turned = 0, t = 0;
  while (stepShove(shove, 1 / 60, out) && t < 30) { e += out.de; n += out.dn; turned += out.turn; t += 1 / 60; }
  return { e, n, turned, t };
}

test('a gentle touch only pushes apart, as before', () => {
  assert.equal(hit(SHOVE_MIN * 0.9), null);
});

test('a rammed car is shoved along our way, farther the harder the hit, and comes to rest', () => {
  const slow = slide(40 / 3.6), fast = slide(150 / 3.6);
  assert.ok(slow.n > 0 && fast.n > 0);
  assert.ok(Math.hypot(fast.e, fast.n) > 4 * Math.hypot(slow.e, slow.n));
  assert.ok(fast.t < 10, 'it stops');
});

test('hit fast it spins round; hit off-centre it turns the way the push says', () => {
  const fast = slide(150 / 3.6);
  assert.ok(Math.abs(fast.turned) > Math.PI / 2, `turned ${fast.turned}`);
  // we hit its right half (we are east of its centre, pushing north): its nose swings left (anticlockwise)
  const right = hit(60 / 3.6, 1.5)!, left = hit(60 / 3.6, -1.5)!;
  assert.ok(right.yaw < 0, `right ${right.yaw}`);
  assert.ok(left.yaw > 0, `left ${left.yaw}`);
});

test('a bus barely moves for a small car', () => {
  const car = hit(100 / 3.6)!, bus = hit(100 / 3.6, 0, 12)!;
  assert.ok(Math.hypot(bus.ve, bus.vn) < Math.hypot(car.ve, car.vn) * 0.5);
});
