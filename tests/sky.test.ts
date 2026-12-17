import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { moonIllumination, moonPosition, siderealAngle, skyDirection, sunPosition } from '../src/world3d/astro.ts';
import { computeLighting, moonKeyHeight, type Lighting } from '../src/world3d/map/lighting.ts';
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

test('the moon is the real one in the day\'s phase, its bright side toward the sun, and lights the night from its side', () => {
  for (let day = 1; day <= 29; day += 2) {
    const date = new Date(Date.UTC(2026, 11, day, 5));
    const light = computeLighting(date, 40.75, -73.98);
    const real = moonPosition(date, 40.75, -73.98);
    assert.ok(light.night === 1 && light.moonPos.altitude === real.altitude && light.moonPos.azimuth === real.azimuth, `day ${day}`);
    // the share of the face seen from here that the light falls on
    const seen = (1 - light.moonLit.dot(light.moonDir)) / 2;
    assert.ok(Math.abs(seen - moonIllumination(date).fraction) < 0.02, `day ${day}: ${seen}`);
    // the moonlight comes from the moon's bearing, from the moon itself when it stands high
    const bearing = (v: THREE.Vector3) => Math.atan2(v.x, -v.z);
    assert.ok(Math.abs(Math.sin(bearing(light.dir) - bearing(light.moonDir))) < 1e-6, `day ${day}: from the moon's side`);
    assert.ok(light.dir.y > 0.4, `day ${day}: from high enough to light the streets`);
    if (real.altitude > 0.8) assert.ok(light.dir.angleTo(light.moonDir) < 0.01, `day ${day}: from the moon`);
  }
});

test('the moon and its light cross the sky at the sky\'s own pace: no jump, no drop at dawn', () => {
  // the sky turns 3.75° in 15 minutes; neither the moon nor where its light comes from moves faster
  for (const [lat, lng] of [[40.77, -73.97], [55.75, 37.6], [-33.87, 151.2]]) {
    for (const month of [0, 3, 6, 9, 11]) {
      let last: Lighting | null = null;
      for (let m = 0; m <= 1440; m += 15) {
        const light = computeLighting(new Date(Date.UTC(2026, month, 17, 12) + m * 60000), lat, lng);
        if (last) {
          assert.ok(light.moonDir.angleTo(last.moonDir) * 180 / Math.PI < 3.9, `${lat} ${month} ${m}: the moon`);
          if (light.night === 1 && last.night === 1) assert.ok(light.dir.angleTo(last.dir) * 180 / Math.PI < 3.9, `${lat} ${month} ${m}: its light`);
        }
        last = light;
      }
    }
  }
});

test('the moonlight is held over the floor without a jump, a moon under the ground as its mirror', () => {
  let last = moonKeyHeight(-Math.PI / 2);
  for (let a = -Math.PI / 2; a <= Math.PI / 2; a += 0.01) {
    const now = moonKeyHeight(a);
    assert.ok(Math.abs(now - last) < 0.011 && now <= Math.PI / 2 && now >= Math.abs(a) - 1e-3 && now > 0.43);
    assert.equal(now, moonKeyHeight(-a));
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
  // read in the game (houses, towns): Central Park 3669, 38.5; midtown 9262, 43.3; Khufu 673, 35.9
  assert.ok(faintestStar(skyGlow(3669, 38.5)) < 4.2, 'a park in a metropolis stays under its glow');
  assert.ok(faintestStar(skyGlow(9262, 43.3)) < 3.9, 'the middle of a metropolis leaves the brightest only');
  const giza = faintestStar(skyGlow(673, 35.9));
  assert.ok(giza > 5.2 && giza < 5.6, `a few houses by a metropolis: more stars than in it, not a wild sky (${giza})`);
  assert.ok(faintestStar(skyGlow(0, 10)) > faintestStar(skyGlow(0, 30)), 'further from the towns, more');
});
