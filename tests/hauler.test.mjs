import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

const { Hauler } = await import('../src/game/Hauler.ts');
const { VehicleController, vehicleWidth } = await import('../src/game/VehicleController.ts');
const { VehiclePose } = await import('../src/game/VehiclePose.ts');
const { Ground } = await import('../src/game/Ground.ts');
const { GameEngine } = await import('../src/game/GameEngine.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');
const { TrainTow } = await import('../src/game/cableMotion.ts');
const { eastNorth, offsetMeters, metersBetween } = await import('../src/game/meters.ts');
const { cars, vehicleConfig } = await import('../src/config/vehicle.config.ts');
const { HAULER_ID } = await import('../src/game/tuning.ts');
const { WinchCable } = await import('../src/rendering/effects/WinchCable.ts');

const car = cars.find(c => c.id === HAULER_ID);
const origin = [-8.8, 40.15];
const point = (e, n) => offsetMeters(origin, e, n);

function fixture(target, heading = 0) {
  const body = new VehicleController(origin, heading);
  const pose = new VehiclePose();
  pose.reset(body);
  const host = {
    vehicle: body, renderVehicle: pose, altitude: 0, modelPitch: 0, modelRoll: 0, car,
    map: { groundAt: () => 0, exaggeration: 1, world: { raycastBuildings: () => null } },
    combatLayer: { aimTarget: () => target, setCable: value => { host.cable = value; }, setCarried() {} },
    pickups: new Map(), trafficBots: [], sharedTraffic: { holdable: () => [] },
    trainTraffic: { poses: () => [] }, trainAltitude: () => 0, cableBlocked: () => false,
    fall: () => { host.falling = true; },
  };
  host.hauler = new Hauler(host);
  return host;
}

test('Howler takes up slack, draws a car in, lifts the near axle and seats it without a half turn', () => {
  for (const [e, n, heading] of [[0, 14, Math.PI], [14, 0, 0], [0, -14, 0]]) {
    const position = point(e, n);
    const host = fixture({ position, altitude: 0 });
    const target = { id: 'taxi', car: cars.find(c => c.id === '10'), position, heading,
      controller: new VehicleController(position, heading) };
    host.trafficBots.push(target);
    host.combatLayer.isTargetAlive = () => true;
    host.combatLayer.setCarried = pose => { host.carried = pose; };
    const { hauler } = host;
    hauler.haul = { id: target.id, kind: 'bot', car: target.car, phase: 'hooked',
      at: 0, dragAt: 0, from: position, fromHeading: heading, fromUp: 0 };
    hauler.update(40);
    const start = metersBetween(position, target.position);
    assert.ok(start < 0.03 && host.cable.slack > 0.05);
    for (let ms = 80; ms <= 400; ms += 40) hauler.update(ms);
    assert.ok(metersBetween(position, target.position) > 1 && host.cable.slack < 0.01);
    let lift = 0, tip = 0, bank = 0;
    for (let ms = 420; ms <= 5000 && hauler.haul.phase !== 'carry'; ms += 20) {
      hauler.update(ms);
      const pose = host.carried;
      lift = Math.max(lift, pose.up);
      tip = Math.max(tip, Math.abs(pose.pitch));
      bank = Math.max(bank, Math.abs(pose.roll));
      assert.ok(Math.cos(pose.heading - heading) > 0.99);
      assert.ok(pose.up >= 0);
    }
    assert.equal(hauler.haul.phase, 'carry');
    assert.equal(host.cable, null);
    assert.ok(e ? bank > 0.15 : tip > 0.2);
    assert.ok(n > 0 ? lift > 3 : lift < 2.3);
    const landed = host.carried;
    assert.ok(Math.abs(landed.up - 0.175 * car.length) < 1e-6);
    assert.ok(Math.abs(landed.pitch) < 1e-6 && Math.abs(landed.roll) < 1e-6);
    hauler.update(5100);
    assert.ok(metersBetween(landed.position, host.carried.position) < 0.001);
    assert.ok(Math.abs(host.carried.up - landed.up) < 0.001);
    assert.ok(Math.abs(host.carried.pitch - landed.pitch) < 0.001);
    assert.ok(Math.cos(target.heading - heading) > 0.99);
    // On a hill the load's contact patch rotates with the tracks, including
    // their fore/aft offset. Check either orientation in truck coordinates.
    host.modelPitch = .16;
    host.modelRoll = -.09;
    hauler.update(5150);
    const mounted = host.carried;
    const o = eastNorth(origin, mounted.position);
    const contact = new THREE.Vector3(-o.east, mounted.up, o.north);
    const rotation = new THREE.Euler(-host.modelPitch, 0, host.modelRoll, 'YXZ');
    const bed = new THREE.Vector3(0, .175, -.215).multiplyScalar(car.length).applyEuler(rotation);
    assert.ok(contact.distanceTo(bed) < .001);
    const normal = new THREE.Vector3(0, 1, 0).applyEuler(rotation);
    const loadNormal = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(-mounted.pitch, -mounted.heading, mounted.roll, 'YXZ'));
    assert.ok(normal.distanceTo(loadNormal) < .001);
  }
});

test('an oblique wall pull seats a bumper or a sill on the plane, then drops on click', () => {
  const target = { position: point(8, 10), altitude: 10, wall: true };
  for (const facing of [21, 179, 68, -105]) {
    const host = fixture(target, facing);
    const { hauler, vehicle } = host;
    const ground = new Ground(host);
    host.collisions = new BuildingCollisions();
    host.collisions.update(origin, [[[point(-40, 10), point(40, 10), point(40, 20), point(-40, 20), point(-40, 10)]]]);
    host.cableBlocked = GameEngine.prototype.context.call(host).cableBlocked;
    host.map.world.raycastBuildings = () => ({ point: target.position, altitude: 10, normal: [0, 0, -1] });
    vehicle.speed = 13;
    hauler.click();
    hauler.update(hauler.haul.at + 100);
    assert.equal(hauler.haul.phase, 'anchored');
    hauler.click();
    const start = hauler.haul.at;
    let impact = 0, previous = origin;
    for (let frame = 0; frame < 150; frame++) {
      hauler.update(start + frame * 1000 / 60);
      ground.plantWheels(1 / 60);
      const { north } = eastNorth(origin, vehicle.position);
      const reach = 0.5 * (car.length * Math.cos(host.modelPitch) * Math.abs(Math.cos(vehicle.heading)) + vehicleWidth(car.length) * Math.abs(Math.sin(vehicle.heading)));
      assert.ok(north + reach <= 10.001, 'rotating corners clear the wall');
      assert.ok(metersBetween(previous, vehicle.position) < 0.65);
      assert.ok(Math.abs(host.altitude + host.cable.up - target.altitude) < 1e-6);
      if (hauler.haul.phase === 'hang') impact = Math.max(impact, Math.hypot(host.modelPitch, host.modelRoll));
      previous = vehicle.position;
    }
    const { east, north } = eastNorth(origin, vehicle.position);
    const side = Math.abs(Math.sin(vehicle.heading)) > 0.5;
    assert.equal(hauler.haul.phase, 'hang');
    assert.equal(side, facing === 68 || facing === -105);
    assert.ok(Math.abs(east - 8) < 0.002);
    assert.ok(Math.abs(10 - north - 0.06 - (side ? vehicleWidth(car.length) : car.length * Math.cos(host.modelPitch)) / 2) < 0.002);
    assert.ok((side ? host.modelRoll * Math.sin(vehicle.heading) : host.modelPitch * Math.cos(vehicle.heading)) > 0.11);
    const resting = Math.hypot(host.modelPitch, host.modelRoll);
    assert.ok(impact > resting + 0.055 && impact < resting + 0.12);
    assert.equal(vehicle.speed, 0);
    hauler.click();
    assert.ok(host.falling && !hauler.onCable && host.cable === null);
  }
});

test('a low hook does not bury wheels, a blocked pull lets go before passing through the obstacle', () => {
  const target = { position: point(0, 12), altitude: 1, wall: true };
  const host = fixture(target);
  const { hauler, vehicle } = host;
  host.cableBlocked = (_, to) => eastNorth(origin, to).north > 4;
  hauler.click();
  hauler.update(hauler.haul.at + 100);
  hauler.click();
  const start = hauler.haul.at;
  for (let i = 0; i < 80 && hauler.haul; i++) {
    hauler.update(start + i * 16);
    assert.equal(hauler.hangPitch, 0);
  }
  assert.ok(host.falling && !hauler.onCable);
  assert.ok(eastNorth(origin, vehicle.position).north <= 4);
});

test('a held car idles, cannot wind up a launch, and has no phantom engine travel', () => {
  const v = new VehicleController(origin, 0);
  for (let i = 0; i < 90; i++) v.step(1 / 60, new Set(['KeyW', 'ShiftLeft']), vehicleConfig);
  const before = v.distance;
  assert.ok(v.staging > 0.5);
  for (let i = 0; i < 60; i++) v.idleOnCable(1 / 60);
  assert.equal(v.distance, before);
  assert.equal(v.staging, 0);
  assert.ok(v.revs < 0.1);
  v.step(1 / 60, new Set(['KeyW']), vehicleConfig);
  assert.ok(v.speed < 0.2 && !v.launching);
});

function wagon(back, index = 0) {
  return { trainId: 'rail-1', index, reversed: false, kind: 'rail', back, front: offsetMeters(back, 0, 13) };
}

test('a hook from the side stays where it bit, and the car is dragged along that side, parallel', () => {
  const host = fixture({ position: point(0, 0), altitude: 0, wall: false });
  const { vehicle, hauler } = host;
  vehicle.position = point(9, 0);
  host.renderVehicle.reset(vehicle);
  let travel = 0;
  host.trainTraffic.poses = () => Array.from({ length: 6 }, (_, index) => wagon(point(0, travel - 5 - 13.35 * index), index));
  hauler.click();
  assert.equal(hauler.haul.trainSide, 1, 'we are east of a northbound train: its right side');
  const start = hauler.haul.at;
  travel = 1.6;
  hauler.update(start + 100);
  assert.equal(hauler.towed, true);
  const side = travel => point(1.6, travel);
  assert.ok(metersBetween(host.cable.position, side(travel)) < 0.001, 'on the wagon side where it bit');
  for (let i = 1; i <= 420; i++) {
    const before = vehicle.position, tip = host.cable.position;
    travel += 16 / 60;
    hauler.update(start + 100 + i * 1000 / 60);
    assert.ok(hauler.towed);
    assert.ok(metersBetween(before, vehicle.position) < 0.5);
    assert.ok(metersBetween(tip, host.cable.position) < 0.3, 'the hook never slides along the train');
    assert.ok(eastNorth(origin, vehicle.position).east > 1.6 + vehicleWidth(car.length) / 2, 'never into the train');
  }
  assert.ok(metersBetween(host.cable.position, side(travel)) < 0.001);
  assert.ok(Math.abs(vehicle.speed - 16) < 0.7);
  assert.ok(Math.abs(vehicle.heading) < 0.05, 'nose along the train');
  const out = 1.6 + vehicleWidth(car.length) / 2 + 0.6;
  assert.ok(Math.abs(eastNorth(origin, vehicle.position).east - out) < 0.3, 'beside the train, a little gap');
  hauler.click();
  for (let i = 421; i <= 540; i++) {
    travel += 16 / 60;
    hauler.update(start + 100 + i * 1000 / 60);
  }
  const { north } = eastNorth(origin, vehicle.position);
  assert.ok(Math.abs(travel - north - car.length / 2 - 2.5) < 0.3, 'reeled up alongside, just behind the hook');
  const speed = vehicle.speed;
  hauler.click();
  assert.ok(!hauler.towed && host.cable === null);
  assert.equal(vehicle.speed, speed);
});

test('a hook from behind the train takes its tail and we trail in line', () => {
  const host = fixture({ position: point(0, 0), altitude: 0, wall: false });
  const { vehicle, hauler } = host;
  vehicle.position = point(0, -9);
  host.renderVehicle.reset(vehicle);
  let travel = 0;
  host.trainTraffic.poses = () => [wagon(point(0, travel), 0)];
  hauler.click();
  assert.equal(hauler.haul.trainSide, 0);
  const start = hauler.haul.at;
  for (let i = 0; i <= 300; i++) {
    travel += 16 / 60;
    hauler.update(start + 100 + i * 1000 / 60);
  }
  assert.ok(hauler.towed);
  assert.ok(metersBetween(host.cable.position, point(0, travel)) < 0.001);
  assert.ok(Math.abs(eastNorth(origin, vehicle.position).east) < 0.05 && Math.abs(vehicle.heading) < 0.05);
});

test('the cable releases on a train reversal or disappearance', () => {
  for (const gone of [false, true]) {
    const host = fixture({ position: point(0, 10), altitude: 0, wall: false });
    const { hauler } = host;
    const coach = wagon(point(0, 10));
    host.trainTraffic.poses = () => [coach];
    hauler.click();
    const start = hauler.haul.at;
    hauler.update(start + 100);
    assert.ok(hauler.towed);
    if (gone) host.trainTraffic.poses = () => [];
    else coach.reversed = true;
    hauler.update(start + 120);
    assert.ok(!hauler.towed && !host.cable);
  }
});

test('a tow on a sloped bridge uses the trailing coupling height and stops at a solid wall', () => {
  const host = fixture({ position: point(0, 9), altitude: 6, wall: false });
  const { hauler, vehicle } = host;
  const coach = { ...wagon(point(0, 9)), reversed: true };
  host.trainTraffic.poses = () => [coach];
  host.trainLayer = { carAltitude: (_trainId, _index, along) => 4 + along * 2 };
  host.collisions = new BuildingCollisions();
  host.collisions.update(origin, [[[point(-8, 15), point(8, 15), point(8, 18), point(-8, 18), point(-8, 15)]]]);
  const context = GameEngine.prototype.context.call(host);
  host.cableBlocked = context.cableBlocked;
  host.trainAltitude = context.trainAltitude;
  hauler.click();
  const start = hauler.haul.at;
  hauler.update(start + 90);
  for (let i = 1; i < 180 && hauler.towed; i++) {
    coach.back = point(0, 9 + i / 6);
    coach.front = point(0, 22 + i / 6);
    hauler.update(start + 90 + i * 1000 / 60);
    if (i === 10) assert.equal(host.cable.altitude, 7.1);
  }
  assert.ok(!hauler.towed && !host.cable);
  const north = eastNorth(origin, vehicle.position).north;
  assert.ok(north > 10 && north + car.length / 2 <= 15);
  assert.equal(vehicle.speed, 0);
});

test('towing through a bend preserves inertia at different frame rates, then the line goes slack on braking', () => {
  const arc = t => t < 2 ? point(0, 12 + t * 18) : point(36 * (1 - Math.cos((t - 2) / 2)), 48 + 36 * Math.sin((t - 2) / 2));
  const results = [];
  for (const hz of [30, 60, 144]) {
    const body = new VehicleController(origin, 0);
    const tow = new TrainTow(body, arc(0), 12);
    for (let i = 1; i <= 4 * hz; i++) {
      tow.advance(body, arc(i / hz), 12, 3.75, 1 / hz);
      assert.ok(body.speed < 25);
      assert.ok(metersBetween(body.position, arc(i / hz)) < 16);
    }
    assert.ok(body.heading > 0.4 && body.heading < 0.97, 'nose follows with a delay');
    assert.ok(Math.abs(body.slip) > 0.02);
    results.push(body.position);
    for (let i = 0; i < 3 * hz; i++) {
      tow.advance(body, arc(4), 12, 3.75, 1 / hz);
      assert.ok(metersBetween(body.position, arc(4)) > 4.9);
    }
    assert.ok(body.speed < 0.25 && tow.slack > 1);
  }
  assert.ok(metersBetween(results[0], results[2]) < 0.12);
});

test('the cable moves with the bumper, sags under slack and switches cleanly to the spider mount', () => {
  const cable = new WinchCable();
  const root = new THREE.Group();
  const to = new THREE.Vector3(0, 1, 13);
  cable.update(to, root, car.length, 2.6, undefined, 0, 0, 0.5);
  const path = cable.root.children[0].geometry.attributes.position;
  assert.ok(path.getZ(0) > 3.5 && path.getY(14) < 0.4);
  assert.ok(new THREE.Vector3().fromBufferAttribute(path, path.count - 1).distanceTo(to) < 1e-6);
  root.rotation.x = -0.15;
  cable.update(to, root, car.length, 2.6, undefined, 0);
  assert.ok(path.getY(0) > 1.35);
  cable.update(new THREE.Vector3(0, 19, 3.9), root, car.length, 2.6, new THREE.Group(), 0, 1);
  assert.ok(path.array.every(Number.isFinite));
  assert.ok(Math.abs(path.getZ(0) - 3.9) < 1e-6);
  assert.ok(cable.root.children.slice(1).every(o => !o.visible));
});
