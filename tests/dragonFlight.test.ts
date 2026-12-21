import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VehicleController } from '../src/game/VehicleController.ts';
import { DragonFlight, type DragonSky } from '../src/game/mech/DragonFlight.ts';

const flat: DragonSky = { ground: () => 100, roof: () => null };
const dt = 1 / 60;

for (const shift of ['ShiftLeft', 'ShiftRight']) {
  test(`dragon holds altitude with ${shift} alone and lands with ${shift}+Space from 20 m`, () => {
    const body = new VehicleController([0, 0], 0);
    const flight = new DragonFlight();
    flight.airborne = true;
    const keys = new Set([shift]);
    // Looking uphill, with a building a few hundred metres away.
    const sky: DragonSky = {
      ground: ([, lat]) => 100 + lat * 1113,
      roof: ([, lat]) => lat > 0.002 ? 140 : null,
    };
    let altitude = 120;
    for (let i = 0; i < 60; i++) altitude = flight.step(dt, body, altitude, keys, sky).altitude;
    assert.equal(altitude, 120);
    keys.add('Space');
    for (let i = 0; i < 180 && flight.airborne; i++) {
      const step = flight.step(dt, body, altitude, keys, sky);
      assert.ok(step.altitude < altitude, 'no upward kick on approach');
      altitude = step.altitude;
      if (!flight.airborne) assert.equal(step.event, 'landing');
    }
    assert.equal(altitude, 100);
    assert.equal(flight.airborne, false);
    assert.equal(flight.climb, 0);
    assert.equal(flight.takeOff(body, keys), false, 'still holding the landing keys');
    keys.delete(shift);
    assert.equal(flight.takeOff(body, keys), false, 'releasing Shift first must not relaunch');
    keys.clear();
    assert.equal(flight.takeOff(body, keys), false);
    keys.add('Space');
    assert.equal(flight.takeOff(body, keys), true);
  });
}

test('a moving dragon can descend the last 20 m over an uphill road without flaring back up', () => {
  const body = new VehicleController([0, 0], 0);
  const flight = new DragonFlight();
  body.speed = 35;
  flight.airborne = true;
  const sky: DragonSky = { ground: ([, lat]) => 100 + lat * 1113, roof: () => null };
  const keys = new Set(['ShiftLeft', 'Space']);
  let altitude = 120;
  for (let i = 0; i < 180 && flight.airborne; i++) {
    const step = flight.step(dt, body, altitude, keys, sky);
    assert.ok(step.altitude < altitude);
    altitude = step.altitude;
  }
  assert.ok(body.distance > 10);
  assert.equal(flight.airborne, false);
  assert.ok(Math.abs(altitude - sky.ground(body.position)!) < 0.01);
});

test('a dragon can reverse its initial climb and land without waiting for takeoff to finish', () => {
  const body = new VehicleController([0, 0], 0);
  const flight = new DragonFlight();
  const keys = new Set(['Space']);
  assert.ok(flight.takeOff(body, keys));
  let altitude = 100;
  for (let i = 0; i < 54; i++) altitude = flight.step(dt, body, altitude, keys, flat).altitude;
  assert.ok(altitude > 110 && altitude < 150);
  keys.add('ShiftLeft');
  for (let i = 0; i < 300 && flight.airborne; i++) altitude = flight.step(dt, body, altitude, keys, flat).altitude;
  assert.equal(altitude, 100);
  assert.equal(flight.airborne, false);
});

test('a roof directly under the dragon still blocks landing', () => {
  const body = new VehicleController([0, 0], 0);
  const flight = new DragonFlight();
  flight.airborne = true;
  const keys = new Set(['Space', 'ShiftLeft']);
  let altitude = 220;
  const sky = { ...flat, roof: () => 135 };
  for (let i = 0; i < 300; i++) altitude = flight.step(dt, body, altitude, keys, sky).altitude;
  assert.ok(altitude > 135 && altitude < 220);
  assert.ok(flight.airborne);
});
