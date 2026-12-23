import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cloudCover } from '../src/world3d/cloudCover.ts';
import { cloudShape, CORE, FOOT, heapShape, PUFFS } from '../src/world3d/map/cloudShape.ts';
import { CloudClock, cloudsAround } from '../src/world3d/map/clouds.ts';

const winter = new Date('2026-12-17T12:00:00Z');

test('how many clouds there are goes by chance, from none to the most, in both layers, and is the same for everybody', () => {
  const t0 = winter.getTime() / 1000, count = 4000;
  const none = { low: 0, high: 0 }, few = { low: 0, high: 0 }, many = { low: 0, high: 0 };
  for (let i = 0; i < count; i++) {
    const at = [i * 131071 % 3e7, i * 524287 % 2e7, t0 + i * 7919] as const;
    const cover = cloudCover(...at);
    assert.deepEqual(cloudCover(...at), cover);
    for (const layer of ['low', 'high'] as const) {
      assert.ok(cover[layer] >= 0 && cover[layer] <= 1);
      if (cover[layer] === 0) none[layer]++;
      if (cover[layer] < 0.5) few[layer]++; else if (cover[layer] > 0.9) many[layer]++;
    }
  }
  for (const layer of ['low', 'high'] as const) {
    assert.ok(none[layer] > count * 0.05 && none[layer] < count * 0.2, `${layer}: none in ${none[layer]}`);
    assert.ok(many[layer] > count * 0.05, `${layer}: many in ${many[layer]}`);
    assert.ok(Math.abs(few[layer] / count - 0.5) < 0.07, `${layer}: few in ${few[layer]}`);
  }
});

test('the sky clears and clouds over gradually, with the time and with the way driven', () => {
  const t0 = winter.getTime() / 1000;
  for (let i = 0; i < 5000; i++) {
    const x = -8e6 + i * 100, y = 5e6, seconds = t0 + i * 60;
    const a = cloudCover(x, y, seconds);
    for (const b of [cloudCover(x, y, seconds + 60), cloudCover(x + 100, y, seconds)]) {
      assert.ok(Math.abs(a.low - b.low) < 0.03 && Math.abs(a.high - b.high) < 0.03);
    }
  }
});

test('a cloud boils puff by puff and never jumps', () => {
  const a = cloudShape(), b = cloudShape();
  for (const seed of [12345, 998877, 5]) {
    for (let t = 0; t < 4000; t += 10) {
      const now = 1797470000 + t;
      heapShape(a, seed, now, 0.5, 0.7); heapShape(b, seed, now + 1, 0.5, 0.7);
      for (let i = 0; i < PUFFS; i++) {
        assert.ok(Math.abs(a.puffs[i].z - b.puffs[i].z) < 0.004, 'a size');
        // (one that has just died comes up elsewhere: there is nothing of it to see then)
        if (a.puffs[i].z > 0.004 && b.puffs[i].z > 0.004) assert.ok(Math.hypot(a.puffs[i].x - b.puffs[i].x, a.puffs[i].y - b.puffs[i].y) < 0.004, 'a place');
      }
    }
    heapShape(a, seed, 1797470000, 0.5, 0.7); heapShape(b, seed, 1797470300, 0.5, 0.7);
    const grew = a.puffs.filter((p, i) => b.puffs[i].z > p.z + 1e-4).length, shrank = a.puffs.filter((p, i) => b.puffs[i].z < p.z - 1e-4).length;
    assert.ok(grew > 2 && shrank > 2, `each its own way: ${grew} grew, ${shrank} shrank`);
  }
});

test('a cloud has an edge of foam: the curls stand side by side with no gap, and all of it within what is painted', () => {
  const shape = cloudShape();
  for (let seed = 1; seed < 200; seed++) for (const [age, near] of [[0.05, 0], [0.5, 0], [0.5, 0.5], [0.9, 0]]) {
    heapShape(shape, seed * 7919, 1797470000 + seed * 137, age, seed % 11 / 10, near);
    const { puffs, base, blades } = shape;
    const over = (x: number, y: number) => { const s = (x + 1) / 2; return y - base.x - base.y * s - base.z * 4 * s * (1 - s); };
    for (let i = CORE + 1; i < PUFFS - FOOT; i++) {
      const a = puffs[i - 1], b = puffs[i];
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < (a.z + b.z) * 0.97, `cloud ${seed} at ${age}: a gap before curl ${i}`);
    }
    // (the painter leaves out what is higher over the base than this: see PAINT)
    for (const { x, y, z } of puffs.slice(0, PUFFS - FOOT)) {
      assert.ok(Math.abs(x) + z < 0.97, `cloud ${seed} at ${age}: a puff over the picture's edge, ${x} ± ${z}`);
      const up = over(x, y + z);
      assert.ok(up < blades[0].y * 4 + 0.06, `cloud ${seed} at ${age}: a head cut off at ${up}`);
    }
    // the underside: wide low arcs, each going on where the one before it ends, and none cut off below
    for (let i = PUFFS - FOOT; i < PUFFS; i++) {
      const { x, y, z } = puffs[i], low = -over(x, y - z);
      assert.ok(low > 0 && low < 0.08, `cloud ${seed} at ${age}: arc ${i} hangs ${low} under the foot`);
      const next = puffs[i + 1];
      if (next) assert.ok(z + next.z > Math.hypot(next.x - x, next.y - y) * 1.02, `cloud ${seed} at ${age}: a gap after arc ${i}`);
    }
  }
});

test('the clouds run when the clock is turned, but softly, and come back to the real time', () => {
  const clock = new CloudClock();
  const real = winter.getTime();
  let last = clock.tick(real, real, 0), speed = 1;
  for (let ms = 16; ms < 60000; ms += 16) {
    // half a day in a second, then back to the real hour ten seconds later
    const shown = ms < 10000 ? real + ms + Math.min(1, ms / 1000) * 12 * 3600000 : real + ms;
    const now = clock.tick(real + ms, shown, ms), v = (now - last) / 0.016;
    assert.ok(Math.abs(v) < 135, `${v} times real`);
    assert.ok(Math.abs(v - speed) < 35, `from ${speed} to ${v} in a frame`);
    last = now; speed = v;
  }
  assert.ok(Math.abs(last - (real + 60000) / 1000) < 0.1);
});

test('clouds drift with the wind and fade in and out: none appears or vanishes at once', () => {
  const layer = { id: 0, cell: 7000, height: 3900, wind: [8, 2.4] as [number, number], life: [1500, 900] as [number, number], size: [6500, 6500] as [number, number],
    far: [23000, 31000] as [number, number], near: [7200, 11500] as [number, number], most: 28 };
  const t0 = 1797470000;
  let before = new Map(cloudsAround(layer, 3.4e6, 3.5e6, t0, 0.5).map(c => [c.key, c]));
  assert.ok(before.size > 5);
  for (let t = 5; t < 4000; t += 5) {
    const now = new Map(cloudsAround(layer, 3.4e6, 3.5e6, t0 + t, 0.5).map(c => [c.key, c]));
    for (const [key, cloud] of now) {
      const old = before.get(key);
      assert.ok(Math.abs(cloud.strength - (old?.strength ?? 0)) < 0.06, `${cloud.strength} after ${old?.strength}`);
      if (old) assert.ok(Math.abs(cloud.x - old.x - 40) < 1 && Math.abs(cloud.z - old.z + 12) < 1);
    }
    for (const [key, old] of before) if (!now.has(key)) assert.ok(old.strength < 0.06);
    before = now;
  }
});
