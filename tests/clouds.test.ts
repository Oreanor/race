import { test } from 'node:test';
import assert from 'node:assert/strict';
import { climateCover, cloudDensity, reportedCover, ruledCover } from '../src/world3d/cloudCover.ts';
import { CloudWeather } from '../src/world3d/map/cloudWeather.ts';
import { cloudShape, heapShape, PUFFS } from '../src/world3d/map/cloudShape.ts';
import { CloudClock, cloudsAround } from '../src/world3d/map/clouds.ts';

const winter = new Date('2026-12-17T12:00:00Z'), summer = new Date('2026-07-10T12:00:00Z');

test('the climate: deserts are clear, wet coasts and rain forests are not, the Mediterranean dries up in summer', () => {
  const giza = climateCover(29.97, 31.13, winter), atacama = climateCover(-23, -69, winter);
  const bergen = climateCover(60.4, 5.3, winter), borneo = climateCover(1, 113, winter), chengdu = climateCover(30.6, 104, winter);
  for (const dry of [giza, atacama]) for (const wet of [bergen, borneo, chengdu]) assert.ok(dry + 0.3 < wet, `${dry} against ${wet}`);
  assert.ok(climateCover(37.98, 23.7, summer) + 0.1 < climateCover(37.98, 23.7, winter), 'Athens');
  assert.ok(climateCover(20, 80, summer) > climateCover(20, 80, winter) + 0.2, 'the monsoon');
  for (let lat = -85; lat <= 85; lat += 5) for (let lng = -180; lng <= 180; lng += 10) {
    const cover = climateCover(lat, lng, summer);
    assert.ok(cover >= 0.06 && cover <= 0.85);
  }
});

test('the rules change with the days but not in jumps, and are the same for everybody', () => {
  const at = (minutes: number) => ruledCover(51.5, -0.1, new Date(winter.getTime() + minutes * 60000));
  assert.deepEqual(at(7), at(7));
  let low = 1, high = 0;
  for (let t = 0; t < 12 * 1440; t += 10) {
    const a = at(t), b = at(t + 1);
    assert.ok(Math.abs(a.low - b.low) < 0.01 && Math.abs(a.high - b.high) < 0.01);
    low = Math.min(low, a.low); high = Math.max(high, a.low);
  }
  assert.ok(high - low > 0.35, `fair and foul days: ${low} … ${high}`);
});

test('a clear day has now a few heaps and now the high wisps alone; a grey one is full of them', () => {
  let none = 0, some = 0;
  for (let h = 0; h < 200; h++) {
    const clear = cloudDensity({ low: 0, high: 0 }, 1e6, 4e6, h * 3600);
    assert.ok(clear.high > 0.2, 'never a bare sky');
    if (clear.low === 0) none++; else if (clear.low > 0.1) some++;
    assert.ok(cloudDensity({ low: 1, high: 1 }, 1e6, 4e6, h * 3600).low > 0.8);
  }
  assert.ok(none > 10 && some > 40, `${none} without, ${some} with`);
});

test('the weather replaces the rules when it comes, and is asked for once', async () => {
  let asked = 0;
  const weather = new CloudWeather(async () => { asked++; return { low: 80, mid: 10, high: 30 }; });
  const now = winter.getTime();
  assert.deepEqual(weather.at(51.5, -0.1, now), ruledCover(51.5, -0.1, winter));
  await new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 100; i++) assert.deepEqual(weather.at(51.5, -0.1, now + i * 1000), reportedCover({ low: 80, mid: 10, high: 30 }));
  assert.equal(asked, 1);
  const offline = new CloudWeather(async () => { asked++; throw new Error('offline'); });
  for (let i = 0; i < 100; i++) { offline.at(51.5, -0.1, now + i * 1000); await null; }
  assert.equal(asked, 2, 'no answer: asked again only minutes later');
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
