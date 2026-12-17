import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { moonIllumination, siderealAngle, skyDirection, sunPosition } from '../src/world3d/astro.ts';
import { computeLighting, moonShownAt } from '../src/world3d/map/lighting.ts';
import { GALACTIC, skyTurn, starField } from '../src/world3d/map/stars.ts';
import { CityGlow, faintestStar, skyGlow, townGlow, townLight } from '../src/world3d/map/cityGlow.ts';
import { mercatorX, mercatorY } from '../src/world3d/mercator.ts';

const rad = Math.PI / 180;
const star = (raHours: number, dec: number) => new THREE.Vector3(
  Math.cos(dec * rad) * Math.cos(raHours * 15 * rad), Math.cos(dec * rad) * Math.sin(raHours * 15 * rad), Math.sin(dec * rad));

test('the starry sky turns with the place and the hour: the pole stands at the latitude, the sun is where it is', () => {
  const date = new Date('2026-12-16T03:00:00Z'), lat = 40.75, lng = -73.98;
  const turn = skyTurn(siderealAngle(date, lng), lat * rad);
  const pole = new THREE.Vector3(0, 0, 1).applyMatrix3(turn);
  assert.ok(Math.abs(Math.asin(pole.y) / rad - lat) < 1e-6);
  assert.ok(pole.z < 0, 'the pole is in the north');
  assert.ok(Math.abs(turn.determinant() - 1) < 1e-9, 'a turn, not a mirrored sky');
  // the spring equinox point of the sky is where the sun is at the equinox
  const spring = new Date('2026-03-20T14:46:00Z');
  const sun = new THREE.Vector3(...skyDirection(sunPosition(spring, lat, lng)));
  const point = star(0, 0).applyMatrix3(skyTurn(siderealAngle(spring, lng), lat * rad));
  assert.ok(sun.angleTo(point) / rad < 1, `${sun.angleTo(point) / rad}° apart`);
});

test('the star list: unit directions, the same on every machine, thicker along the Milky Way', () => {
  const a = starField(), b = starField();
  assert.deepEqual(a.position, b.position);
  let near = 0, far = 0;
  const v = new THREE.Vector3();
  for (let i = 0; i < a.count; i++) {
    v.fromArray(a.position, i * 3);
    assert.ok(Math.abs(v.length() - 1) < 1e-4 && Number.isFinite(a.magnitude[i]));
    const height = Math.abs(v.applyMatrix3(GALACTIC).z);
    if (height < 0.25) near++; else if (height > 0.75) far++;
  }
  assert.ok(near > far * 1.8, `${near} near the plane, ${far} near the poles`);
});

test('the further from the towns, the more stars', () => {
  const at = (kind: string, rank: number, lng: number, lat: number) => townLight(kind, rank, mercatorX(lng), mercatorY(lat))!;
  const towns = [at('city', 1, -74, 40.71), at('town', 12, -74.2, 41.4)];
  const limits = [-74, -74.4, -75, -76, -78].map(lng => faintestStar(townGlow([lng, 40.71], towns)));
  for (let i = 1; i < limits.length; i++) assert.ok(limits[i] > limits[i - 1], limits.join(' '));
  assert.ok(limits[0] < 4, 'a metropolis leaves the brightest only');
  assert.ok(limits[4] > 6, 'a wild sky shows all');
  assert.equal(townLight('state', 1, 0, 0), null);
});

test('towns that will not load leave a suburb sky and are not asked for every frame', async () => {
  let asked = 0;
  const glow = new CityGlow(() => {}, async () => { asked++; throw new Error('offline'); });
  const first = glow.at([10, 45], 0);
  await new Promise(resolve => setImmediate(resolve));
  const after = asked;
  for (let t = 100; t < 20000; t += 100) assert.equal(glow.at([10, 45], t), first);
  assert.equal(asked, after);
  glow.at([10, 45], 40000);
  assert.ok(asked > after, 'asked again later');
});

test('the moon shows the phase of the day, its bright side toward the sun, and is never out of sight at night', () => {
  for (let day = 1; day <= 29; day += 2) {
    const date = new Date(Date.UTC(2026, 11, day, 5));
    const light = computeLighting(date, 40.75, -73.98);
    assert.ok(light.night === 1 && light.moonPos.altitude > 0.4, `day ${day}`);
    // the share of the face seen from here that the light falls on
    const seen = (1 - light.moonLit.dot(light.moonDir)) / 2;
    assert.ok(Math.abs(seen - moonIllumination(date).fraction) < 0.02, `day ${day}: ${seen}`);
    assert.ok(light.dir.angleTo(light.moonDir) < 1e-6, 'the moonlight comes from the moon');
  }
});

test('the moon is lifted without a jump, and not at all by day', () => {
  assert.equal(moonShownAt(-0.3, 0), -0.3);
  let last = moonShownAt(-Math.PI / 2, 1);
  for (let a = -Math.PI / 2; a <= Math.PI / 2; a += 0.01) {
    const now = moonShownAt(a, 1);
    assert.ok(now >= last - 1e-9 && now - last < 0.011 && now <= Math.PI / 2);
    last = now;
  }
});

test('the houses around dim the stars smoothly, a village less than a city', () => {
  let last = Infinity;
  for (const houses of [0, 5, 50, 200, 800, 3000, 9000]) {
    const limit = faintestStar(skyGlow(houses, 0));
    assert.ok(limit < last);
    last = limit;
  }
  assert.ok(faintestStar(skyGlow(5, 0)) > 6.3, 'a lone farm hides next to nothing');
  assert.ok(faintestStar(skyGlow(0, 40)) < 4.5, 'a park in a metropolis stays under its glow');
});
