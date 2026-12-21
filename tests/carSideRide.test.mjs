import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const { CarSideRide, massHeight } = await import('../src/game/CarSideRide.ts');
const { kmhToMs } = await import('../src/game/units.ts');
const { eastNorth } = await import('../src/game/meters.ts');
const { VehicleController, offsetPosition } = await import('../src/game/VehicleController.ts');
const { cars, vehicleConfig } = await import('../src/config/vehicle.config.ts');
const { Ground } = await import('../src/game/Ground.ts');
const { BuildingCollisions } = await import('../src/game/BuildingCollisions.ts');
const { placeSideRide, wheelSpots } = await import('../src/rendering/vehicleLayer/wheel/carWheels.ts');
const { loadCar } = await import('../src/rendering/vehicleLayer/carModel.ts');
const { readWalkerPose } = await import('../src/net/protocol.ts');
const { interpolateWalker } = await import('../src/net/NetClient.ts');

test('both taps require at least 50 km/h forward and slow taps still steer', () => {
  for (const key of ['KeyA', 'KeyD']) {
    const keys = new Set([key]);
    for (const [first, second] of [[0, 0], [49.9, 49.9], [49.9, 50], [60, 49.9], [-50, -50]]) {
      const ride = new CarSideRide();
      ride.tap(key, 0, kmhToMs(first));
      ride.tap(key, 120, kmhToMs(second));
      ride.step(0.5, keys);
      assert.equal(ride.active, false);
      assert.equal(ride.driveKeys(keys), keys);
    }
    const ride = new CarSideRide();
    ride.tap(key, 0, kmhToMs(50));
    ride.tap(key, 120, kmhToMs(50));
    ride.step(0.5, keys);
    assert.ok(ride.angle);
    assert.equal(ride.driveKeys(keys).has(key), false);
  }
});

test('only two closely spaced presses of the same key engage the hold', () => {
  const ride = new CarSideRide();
  const keys = new Set(['KeyW', 'KeyD']);
  ride.tap('KeyA', 0, kmhToMs(60));
  ride.tap('KeyD', 90, kmhToMs(60));
  ride.tap('KeyD', 500, kmhToMs(60));
  ride.step(1, keys);
  assert.equal(ride.angle, 0);
  assert.equal(ride.driveKeys(keys), keys);
  ride.tap('KeyD', 620, kmhToMs(60));
  ride.step(0.2, keys);
  assert.ok(ride.angle > 0 && ride.angle < Math.PI / 3);
  assert.deepEqual([...ride.driveKeys(keys)], ['KeyW']);
  ride.release('KeyD');
  ride.step(0.5, keys);
  assert.equal(ride.angle, 0);
  assert.equal(ride.clearance, undefined);
  ride.tap('KeyD', 850, kmhToMs(60));
  ride.reset();
  ride.tap('KeyD', 950, kmhToMs(60));
  ride.step(1, keys);
  assert.equal(ride.angle, 0);
});

test('left and right holds keep a straight course, rock around the balance point, and settle on release', () => {
  for (const [key, side] of [['KeyA', -1], ['KeyD', 1]]) {
    const ride = new CarSideRide(), vehicle = new VehicleController([0, 0], 0);
    const keys = new Set(['KeyW', key]);
    vehicle.speed = kmhToMs(60);
    ride.tap(key, 0, vehicle.speed);
    ride.tap(key, 145, vehicle.speed);
    const angles = [], widths = new Set();
    for (let i = 0; i < 240; i++) {
      vehicle.step(1 / 60, ride.driveKeys(keys), vehicleConfig);
      ride.step(1 / 60, keys);
      if (i > 30) {
        angles.push(ride.angle * side * 180 / Math.PI);
        widths.add(ride.clearance.width);
      }
    }
    const balance = Math.atan2(ride.width / 2, massHeight(ride.height)) * 180 / Math.PI;
    assert.ok(Math.abs(Math.min(...angles) - (balance - 1.5)) < 0.1);
    assert.ok(Math.abs(Math.max(...angles) - (balance + 1.5)) < 0.1);
    assert.equal(widths.size, 1);
    assert.equal(vehicle.heading, 0);
    assert.ok(vehicle.distance > 40);
    const pose = angle => readWalkerPose({ airborne: false, crouch: 0, sideRoll: angle });
    assert.equal(interpolateWalker(pose(0), pose(ride.angle), 0.5).sideRoll, ride.angle / 2);
    assert.equal(pose(2).sideRoll, undefined);
    keys.clear();
    ride.step(0.15, keys);
    assert.ok(ride.angle * side > 0 && ride.angle * side < 1);
    ride.step(0.2, keys);
    assert.equal(ride.angle, 0);
  }
});

test('a GT40 on its tyre shoulders clears a 1.6 m alley and waits for space to lower', async t => {
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  t.after(() => { delete globalThis.self; delete globalThis.createImageBitmap; });
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    const data = readFileSync(new URL('../public' + url.slice(url.indexOf('/models/')), import.meta.url));
    return this.parseAsync(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), '');
  });
  const car = cars.find(c => c.path.endsWith('/gt40.glb'));
  const model = await loadCar(car), root = new THREE.Group();
  root.add(model);
  const tyres = wheelSpots(root);
  assert.equal(tyres.length, 4);
  const ground = new Ground({ car, modelPitch: 0, altitude: 0, isMech: () => false });
  const ride = new CarSideRide();
  ride.width = model.userData.width;
  ride.height = model.userData.height;
  ride.fitTyres(tyres);
  const collisions = new BuildingCollisions();
  const at = (y, x = 0) => offsetPosition([0, 0], x, y);
  const alley = half => collisions.update(at(0), [-1, 1].map(s => [[
    at(-5, s * half), at(-5, s * 10), at(5, s * 10), at(5, s * half),
  ]]));
  const wall = () => ground.wallClearance(1, 0, ride.clearance);
  const blocked = () => collisions.blocked(at(-10), at(10), 0, 1, wall());
  alley(0.8);
  assert.ok(blocked());
  for (const key of ['KeyA', 'KeyD']) {
    const keys = new Set([key]);
    ride.tap(key, 0, kmhToMs(60));
    ride.tap(key, 110, kmhToMs(60));
    ride.step(Math.PI / 5, keys); // middle of the sway
    assert.ok(Math.abs(ride.angle) * 180 / Math.PI < 64);
    root.rotation.set(0, 0, 0);
    root.position.set(0, 0, 0);
    placeSideRide(root, tyres, ride.angle, ride.width, ride.height);
    const bounds = new THREE.Box3().setFromObject(root, true);
    assert.ok(bounds.min.x > -0.8 && bounds.max.x < 0.8);
    const mass = root.localToWorld(new THREE.Vector3(0, massHeight(ride.height), 0));
    const contact = tyres.filter(tyre => tyre.x * ride.angle < 0).map(tyre =>
      root.localToWorld(new THREE.Vector3(tyre.x + Math.sign(tyre.x) * tyre.shoulder, 0, tyre.z)));
    assert.equal(contact.length, 2);
    for (const point of contact) assert.ok(Math.abs(mass.x - point.x) < 0.01);
    const heights = [];
    root.traverse(node => {
      if (node.userData.wheel) heights.push(new THREE.Box3().setFromObject(node, true).min.y);
    });
    assert.equal(heights.filter(y => Math.abs(y) < 0.04).length, 2);
    assert.equal(heights.filter(y => y > 1).length, 2);
    assert.equal(blocked(), false);
    alley(0.55);
    assert.ok(blocked());
    alley(0.8);
    keys.clear();
    for (let i = 0; i < 45; i++) ride.step(1 / 60, keys, () => collisions.blocked(at(0), at(0), 0, 1, wall()));
    assert.ok(ride.angle);
    assert.equal(collisions.resolve(at(0), at(10), 0, 1, wall()).stopped, false);
    ride.step(0.5, keys, () => collisions.blocked(at(10), at(10), 0, 1, wall()));
    assert.equal(ride.angle, 0);
  }
});

function betweenWalls(left, right) {
  const car = cars.find(c => c.path.endsWith('/gt40.glb'));
  const vehicle = new VehicleController([0, 0], 0);
  const collisions = new BuildingCollisions();
  const ground = new Ground({ car, vehicle, collisions, altitude: 0, modelPitch: 0, isMech: () => false });
  const ride = new CarSideRide();
  ride.width = 1.76;
  ride.height = 0.97;
  ride.fitTyres([{ x: -0.71, shoulder: 0.1 }, { x: 0.71, shoulder: 0.1 }]);
  ride.tap('KeyD', 0, kmhToMs(60));
  ride.tap('KeyD', 120, kmhToMs(60));
  ride.step(0.7, new Set(['KeyD']));
  const at = (x, y) => offsetPosition([0, 0], x, y);
  collisions.update(at(0, 0), [-left, right].map(x => [[
    at(x, -6), at(Math.sign(x) * 15, -6), at(Math.sign(x) * 15, 6), at(x, 6),
  ]]));
  const shape = () => ground.wallClearance(1, 0, ride.clearance);
  function tick(...pressed) {
    const keys = new Set(pressed), dt = 1 / 60;
    const from = vehicle.position, heading = vehicle.heading;
    vehicle.step(dt, ride.driveKeys(keys), vehicleConfig);
    const move = ride.active ? ground.resolveSideRide(ride, from, heading, dt)
      : collisions.resolve(from, vehicle.position, vehicle.heading, 1, shape());
    vehicle.position = move.position;
    if (move.stopped) { vehicle.speed = 0; vehicle.heading = heading; }
    if (move.slid) vehicle.speed *= 0.97;
    if (ride.active) ground.stepSideRide(ride, keys, dt);
    assert.equal(collisions.blocked(vehicle.position, vehicle.position, vehicle.heading, 1, shape()), false);
  }
  return { ride, tick, location: () => eastNorth([0, 0], vehicle.position) };
}

test('a steep lean rests against a house until steering away, a shallow lean slips down it', () => {
  const steep = betweenWalls(0.85, 10), shallow = betweenWalls(1.04, 10);
  for (let i = 0; i < 60; i++) {
    steep.tick();
    shallow.tick();
    if (shallow.ride.angle > Math.PI / 4) assert.equal(shallow.location().east, 0);
  }
  assert.ok(steep.ride.angle > Math.PI / 4);
  assert.equal(steep.location().east, 0);
  assert.equal(shallow.ride.angle, 0);
  assert.ok(shallow.location().east > 0.15);
  for (let i = 0; i < 70; i++) steep.tick('KeyW', 'KeyD');
  assert.ok(steep.location().east > 0.35);
  assert.equal(steep.ride.angle, 0);
});

test('a second wall prevents slipping through it and a steering tap cannot wedge the car in either gear', () => {
  for (const half of [0.8, 1.04]) for (const gear of ['KeyW', 'KeyS']) {
    const { ride, tick, location } = betweenWalls(half, half);
    for (let i = 0; i < 60; i++) tick();
    assert.ok(ride.angle > 0);
    assert.equal(ride.angle <= Math.PI / 4, half === 1.04);
    for (let i = 0; i < 25; i++) tick(gear, 'KeyD');
    for (let i = 0; i < 155; i++) tick(gear);
    assert.ok(location().north * (gear === 'KeyW' ? 1 : -1) > 10);
    assert.equal(ride.angle, 0);
  }
});
