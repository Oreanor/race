import assert from 'node:assert/strict';
import test from 'node:test';
import './register-game.mjs';

const { Ground } = await import('../src/game/Ground.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');
const { VehicleController, offsetPosition } = await import('../src/game/VehicleController.ts');
const { BATTLE_TANK_ID, TANK_ID, trackedOf, trackCeiling } = await import('../src/game/mech/MechSpec.ts');
const { CityPatrol } = await import('../src/game/traffic/CityPatrol.ts');

const road = 100;
const at = (north, east = 0) => offsetPosition([0, 0], east, north);
function ledge(start, end, height, guard = false) {
  const top = road + height;
  return {
    rings: [[at(start, -20), at(start, 20), at(end, 20), at(end, -20)]],
    roof: { eaves: height, peak: height, half: 0, ridgeA: null, ridgeB: null }, crest: road,
    bridge: guard ? { bottom: [road, road], top: [top, top] } : undefined,
  };
}

function drive(id, obstacles, reverse = false) {
  const tank = trackedOf(id);
  const vehicle = new VehicleController(at(-16), reverse ? 180 : 0);
  vehicle.speed = reverse ? -12 : 12;
  const collisions = new BuildingCollisions();
  collisions.update(at(0), obstacles);
  const game = {
    car: { id, length: tank.length }, altitude: road, vehicle, renderVehicle: vehicle, modelPitch: 0, modelRoll: 0,
    map: { groundAt: () => road, isDeckAt: () => false }, collisions, hauler: { hangAltitude: null },
    water: { covers: () => false }, settings: { terrain: true }, wheelSampleTime: 0,
  };
  const ground = new Ground(game);
  const samples = [];
  for (let frame = 0; frame <= 360; frame++) {
    const north = -16 + frame / 5;
    const shape = ground.wallClearance(tank.scale, trackCeiling(tank, road, game.altitude));
    const hit = collisions.resolve(vehicle.position, at(north), vehicle.heading, tank.scale, shape);
    if (hit.stopped || hit.slid) break;
    vehicle.position = hit.position;
    ground.plantWheels(1 / 60, frame * 1000 / 60);
    assert.equal(ground.airborne, false);
    samples.push({ north, rise: game.altitude - road, pitch: game.modelPitch });
  }
  return samples;
}

for (const [id, height] of [[BATTLE_TANK_ID, 2.4], [TANK_ID, 6]]) {
  test(`tank ${id} climbs a low roof in either gear and comes down on the far side`, () => {
    for (const reverse of [false, true]) {
      const samples = drive(id, [ledge(0, 24, height)], reverse);
      assert.equal(samples.at(-1).north, 56);
      assert.ok(samples.some(s => (reverse ? -s.pitch : s.pitch) > 0.1));
      assert.ok(Math.abs(samples.find(s => s.north === 12).rise - height) < 0.02);
      assert.ok(samples.at(-1).rise < 0.01);
    }
  });

  test(`tank ${id} stays supported across a 20 cm wide guard`, () => {
    const samples = drive(id, [ledge(0, 0.2, 1.5, true)]);
    assert.equal(samples.at(-1).north, 56);
    assert.ok(samples.filter(s => Math.abs(s.north) < trackedOf(id).length * 0.3).every(s => s.rise > 0.65));
    assert.ok(samples.at(-1).rise < 0.01);
  });

  test(`tank ${id} cannot stack its climb allowance on a roof`, () => {
    const samples = drive(id, [ledge(0, 24, height), ledge(24, 48, height + 0.02)]);
    assert.ok(samples.at(-1).north > 12 && samples.at(-1).north < 24);
    assert.ok(samples.at(-1).rise > height - 0.05);
    assert.ok(drive(id, [ledge(0, 0.2, height + 0.02, true)]).at(-1).north < 0);
  });

  test(`patrol tank ${id} crosses a low structure and stops at the higher wall`, () => {
    const origin = at(0), edge = at(5)[1], far = at(15)[1];
    const bot = { id: 'me:t1', car: { id, acceleration: 6 }, position: origin, heading: 0,
      controller: new VehicleController(origin, 0), route: [origin, at(110)], routeIndex: 1, mood: 'explore', repathAt: 1e9 };
    const patrol = new CityPatrol(bot, road);
    const world = {
      ground: () => road, roof: p => p[1] >= edge ? road + height : null,
      wall: (a, b, h) => b[1] >= far && h < road + height + 1 || b[1] >= edge && h < road + height
        ? { point: b, altitude: h, normal: [0, 0, -1] } : null,
    };
    // At the first blocked step the patrol switches to reversing away from the wall.
    for (let i = 0; i < 240 && bot.routeIndex < bot.route.length; i++) {
      patrol.step(1 / 60, 1000 + i * 1000 / 60, { revision: 1 }, world, []);
    }
    assert.ok(bot.position[1] >= at(14)[1] && bot.position[1] < far);
    assert.ok(Math.abs(patrol.pose.altitude - road - height) < 0.05);
  });
}
