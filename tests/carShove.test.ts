import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hitSide, noteShot, shotBlow, shoveFromHit, stepShove, SHOVE_MIN } from '../src/game/carShove.ts';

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

test('a shot side is left or right of the car centre', () => {
  assert.equal(hitSide(0, 1.2, 0), 1);
  assert.equal(hitSide(0, -0.8, 3), -1);
  assert.equal(hitSide(0, 0.05, 2), 0);
  // facing east, the right side is south
  assert.equal(hitSide(Math.PI / 2, 0, -1), 1);
  assert.equal(hitSide(Math.PI / 2, 0, 1), -1);
});

test('an edge hit steps the car away and yaws to that side; a hose is two guns; a shell flips', () => {
  const right = shotBlow({ heading: 0, length: 4.5, pushE: 1, pushN: 0, hitE: 1.2, hitN: 0, kind: 'gun' });
  const left = shotBlow({ heading: 0, length: 4.5, pushE: 0, pushN: 1, hitE: -1.2, hitN: 0, kind: 'gun' });
  const hose = shotBlow({ heading: 0, length: 4.5, pushE: 1, pushN: 0, hitE: 1.2, hitN: 0, kind: 'water' });
  const shell = shotBlow({ heading: 0, length: 4.5, pushE: 1, pushN: 0, hitE: 1.2, hitN: 0, kind: 'shell' });
  assert.ok(right.de > 0.2 && right.de < 0.26 && Math.abs(right.dn) < 1e-6, `gun step ${right.de}`);
  assert.ok(right.yaw > 0.15, `right yaw ${right.yaw}`);
  assert.ok(left.yaw < -0.15, `left yaw ${left.yaw}`);
  assert.equal(right.flip, false);
  assert.ok(Math.abs(hose.de - right.de * 2) < 1e-6, 'a hose pushes like two guns');
  assert.equal(hose.flip, false);
  assert.equal(shell.flip, true);
  assert.ok(shell.de > hose.de);
  const eased = noteShot(undefined, right);
  const one = { de: 0, dn: 0, turn: 0 };
  stepShove(eased, 1 / 60, one);
  assert.ok(one.de < right.de * 0.12 && one.turn < right.yaw * 0.12, `first frame ${one.de} ${one.turn}`);
  let travelled = one.de, turned = one.turn;
  for (let i = 0; i < 150 && stepShove(eased, 1 / 60, one); i++) { travelled += one.de; turned += one.turn; }
  assert.ok(Math.abs(travelled - right.de) < 0.03, `eased travel ${travelled}`);
  assert.ok(Math.abs(turned - right.yaw) < 0.04, `eased yaw ${turned}`);
  const rock = noteShot(undefined, right);
  const out = { de: 0, dn: 0, turn: 0 };
  let swings = 0, prev = 0, alive = 0;
  for (let t = 0; t < 2 && stepShove(rock, 1 / 60, out); t += 1 / 60, alive++) {
    const roll = rock.roll ?? 0;
    if (prev !== 0 && Math.sign(roll) !== Math.sign(prev) && roll !== 0) swings++;
    prev = roll;
  }
  assert.ok(swings >= 1 && swings <= 3, `rocks ${swings}`);
  assert.ok(alive < 90, 'the rock dies');
});

test('a bus barely moves for a small car', () => {
  const car = hit(100 / 3.6)!, bus = hit(100 / 3.6, 0, 12)!;
  assert.ok(Math.hypot(bus.ve, bus.vn) < Math.hypot(car.ve, car.vn) * 0.5);
});
