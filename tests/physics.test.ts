import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveVehicleCollision, vehicleImpact, vehicleWidth, VehicleController } from '../src/game/VehicleController.ts';
import { VehiclePose } from '../src/game/VehiclePose.ts';
import { CarAirRoll } from '../src/game/CarAirRoll.ts';

test('cars start a barrel roll only in the air and finish it after landing', () => {
  for (const [key, side] of [['KeyA', -1], ['KeyD', 1]] as const) {
    const roll = new CarAirRoll();
    roll.tap(key, 0, false);
    roll.tap(key, 150, true);
    roll.step(0.1, true);
    assert.equal(roll.angle, 0, 'a tap on the ground does not count');
    roll.tap(key, 300, true);
    roll.step(0.2, true);
    const touchdown = roll.angle;
    assert.ok(touchdown * side > 0 && touchdown * side < Math.PI);
    roll.step(0.4, false);
    assert.ok(roll.angle * side > Math.PI * 1.9, 'the roll keeps turning after touchdown');
    roll.step(0.06, false);
    assert.equal(roll.angle, 0, 'the finished roll is upright');
  }
});

test('render motion is uniform across 60, 120 and 144 Hz frames', () => {
  for (const hz of [60, 120, 144]) {
    const vehicle = { position: [0, 0] as [number, number], heading: 0, throttle: 1 };
    const pose = new VehiclePose();
    pose.reset(vehicle);
    let accumulator = 0;
    let last = 0;
    for (let frame = 0; frame < hz * 2; frame++) {
      accumulator += 1 / hz;
      while (accumulator >= 1 / 60) {
        pose.capture(vehicle);
        vehicle.position[0] += 1 / 60;
        accumulator -= 1 / 60;
      }
      pose.update(vehicle, accumulator * 60);
      if (frame > 3) assert.ok(Math.abs(pose.position[0] - last - 1 / hz) < 1e-10);
      assert.ok(pose.position[0] <= vehicle.position[0]);
      last = pose.position[0];
    }
  }
});

test('render pose resets on teleport and takes the short turn across north', () => {
  const vehicle = { position: [1, 2] as [number, number], heading: 359 * Math.PI / 180, throttle: 0 };
  const pose = new VehiclePose();
  pose.reset(vehicle);
  vehicle.heading = Math.PI / 180;
  pose.update(vehicle, 0.5);
  assert.ok(Math.abs(pose.heading - 2 * Math.PI) < 1e-10);
  vehicle.position = [10, 20];
  pose.reset(vehicle);
  pose.update(vehicle, 0);
  assert.deepEqual(pose.position, [10, 20]);
});
import { cars, vehicleConfig } from '../src/config/vehicle.config.ts';
import { circleHitsPolygon, BuildingCollisions } from '../src/game/BuildingCollisions.ts';
const config={maxSpeed:25,reverseSpeed:25/3.6,acceleration:7,braking:12,drag:1.7,handbrake:22,wheelbase:2.6};
test('speed is limited and steering works while accelerating',()=>{const v=new VehicleController([0,40],0);for(let i=0;i<600;i++)v.step(1/60,new Set(['KeyW','KeyA']),config);assert.equal(v.speed,25);assert.ok(v.heading<0);assert.ok(v.distance>100);});
test('top speed scales with the car',()=>{const v=new VehicleController([0,40],0);for(let i=0;i<600;i++)v.step(1/60,new Set(['KeyW']),{...config,scale:10});assert.equal(v.speed,250);});
test('a faster vehicle pushes the slower vehicle out of its footprint', () => {
  const meters = 111319.49;
  const a = { position: [0, 0] as [number, number], heading: 0, speed: 20, length: 4.2 };
  const b = { position: [0, 3 / meters] as [number, number], heading: 0, speed: 5, length: 4.2 };
  const collision = resolveVehicleCollision(a, b);
  assert.ok(collision);
  assert.equal(collision.slower, 'b');
  assert.deepEqual(collision.a, a.position);
  assert.ok(collision.b[1] > b.position[1]);
  assert.ok((collision.b[1] - a.position[1]) * meters > 4.2);
});
test('parallel vehicles outside each other width do not collide', () => {
  const meters = 111319.49;
  const collision = resolveVehicleCollision(
    { position: [0, 0], heading: 0, speed: 20, length: 4.2 },
    { position: [2.2 / meters, 0], heading: 0, speed: 5, length: 4.2 },
  );
  assert.equal(collision, null);
});
test('reverse reaches reverse speed',()=>{const v=new VehicleController([0,40],0);for(let i=0;i<300;i++)v.step(1/60,new Set(['KeyS']),config);assert.equal(v.speed,-config.reverseSpeed);});
test('player brake: S held from forward stops and holds; a fresh press backs up',()=>{
  const v=new VehicleController([0,40],0);v.stopBeforeReverse=true;
  for(let i=0;i<300;i++)v.step(1/60,new Set(['KeyW']),config);
  assert.ok(v.speed>5);
  for(let i=0;i<600;i++)v.step(1/60,new Set(['KeyS']),config);
  assert.equal(v.speed,0);
  v.step(1/60,new Set(),config);
  for(let i=0;i<300;i++)v.step(1/60,new Set(['KeyS']),config);
  assert.equal(v.speed,-config.reverseSpeed);
});
test('bots keep S as brake into reverse',()=>{const v=new VehicleController([0,40],0);for(let i=0;i<120;i++)v.step(1/60,new Set(['KeyW']),config);for(let i=0;i<600;i++)v.step(1/60,new Set(['KeyS']),config);assert.ok(v.speed<0);});

test('a fresh S press brakes reverse and holds zero until released', () => {
  const v = new VehicleController([0, 40], 0); v.stopBeforeReverse = true;
  for (let i = 0; i < 120; i++) v.step(1 / 60, new Set(['KeyS']), config);
  assert.ok(v.speed < -2);
  v.step(1 / 60, new Set(), config);
  for (let i = 0; i < 180; i++) v.step(1 / 60, new Set(['KeyS']), config);
  assert.equal(v.speed, 0);
  v.step(1 / 60, new Set(), config);
  v.step(1 / 60, new Set(['KeyS']), config);
  assert.ok(v.speed < 0, 'another fresh press starts reverse from rest');
});

test('a bus and a car fit in opposing lanes without a five-metre bus collider', () => {
  assert.equal(vehicleWidth(11), 2.6);
  assert.equal(resolveVehicleCollision(
    { position: [-1.5 / 111319.49, 0], heading: 0, speed: 10, length: 11 },
    { position: [1.5 / 111319.49, 0], heading: Math.PI, speed: 10, length: 4.5 },
  ), null);
  assert.equal(vehicleImpact({ heading: 0, speed: 20 }, { heading: 0, speed: 20 }), 0);
  assert.equal(vehicleImpact({ heading: 0, speed: 20 }, { heading: Math.PI, speed: 20 }), 40);
});
test('Space adds fifty percent, then excess speed runs off without a one-frame cut', () => {
  const v = new VehicleController([0, 40], 0);
  const gas = new Set(['KeyW']), boost = new Set(['KeyW', 'Space']);
  for (let i = 0; i < 800; i++) v.step(1 / 60, gas, config);
  assert.equal(v.speed, config.maxSpeed);
  for (let i = 0; i < 800; i++) v.step(1 / 60, boost, config);
  assert.equal(v.speed, config.maxSpeed * 1.5);
  for (let i = 0; i < 60; i++) {
    const before = v.speed;
    v.step(1 / 60, gas, config);
    assert.ok(v.speed <= before && before - v.speed < 0.3);
    if (i < 45) assert.ok(v.speed > config.maxSpeed);
  }
  assert.equal(v.speed, config.maxSpeed);
});
test('player braking beats throttle, a clutch launch and reverse with the handbrake held', () => {
  const car = cars.find(c => c.id === '01')!;
  const settings = { ...vehicleConfig, acceleration: car.acceleration, maxSpeed: car.maxSpeed };
  const player = new VehicleController([0, 40], 0);
  player.stopBeforeReverse = true;
  const run = (frames: number, ...keys: string[]) => {
    const held = new Set(keys);
    for (let i = 0; i < frames; i++) player.step(1 / 60, held, settings);
  };
  player.speed = 15;
  run(60, 'KeyW', 'KeyS');
  assert.ok(Math.abs(player.speed - 3) < 1e-6);
  run(60, 'KeyW', 'KeyS');
  assert.equal(player.speed, 0);
  run(1);
  run(60, 'ShiftRight', 'KeyS');
  assert.equal(player.speed, 0);
  run(60, 'KeyW', 'ShiftLeft');
  run(1, 'KeyW');
  assert.ok(player.launching > 0);
  const speed = player.speed;
  run(1, 'KeyS');
  assert.ok(player.speed < speed);
  assert.equal(player.launching, 0);
});
test('clutch holds the car and builds revs at a standstill',()=>{
  const v=new VehicleController([0,40],0);
  for(let i=0;i<120;i++)v.step(1/60,new Set(['KeyW','ShiftLeft']),config);
  assert.ok(Math.abs(v.speed)<0.1);
  assert.ok(v.revs>0.7);
});
test('releasing the clutch launches from held revs',()=>{
  const v=new VehicleController([0,40],0);
  for(let i=0;i<120;i++)v.step(1/60,new Set(['KeyW','ShiftLeft']),config);
  assert.ok(v.revs>0.5);
  v.step(1/60,new Set(['KeyW']),config);
  assert.ok(v.speed>4);
});
test('clutch while moving only allows braking',()=>{
  const v=new VehicleController([0,40],0);
  for(let i=0;i<180;i++)v.step(1/60,new Set(['KeyW']),config);
  const before=v.speed;
  for(let i=0;i<60;i++)v.step(1/60,new Set(['KeyW','ShiftLeft']),config);
  assert.ok(v.speed<before);
  const coasting=v.speed;
  for(let i=0;i<60;i++)v.step(1/60,new Set(['KeyS','ShiftLeft']),config);
  assert.ok(v.speed<coasting-2);
});
test('a handbrake turn sheds most of its speed by the time the car faces back', () => {
  for (const [shift, key, side] of [['ShiftLeft', 'KeyA', -1], ['ShiftRight', 'KeyD', 1]] as const) {
    const car = new VehicleController([0, 0], 0);
    const keys = new Set([shift, key]);
    car.speed = 90 / 3.6;
    for (let i = 0; i < 90; i++) car.step(1 / 60, keys, vehicleConfig);
    assert.ok(side * car.heading > 165 * Math.PI / 180);
    assert.ok(Math.abs(car.speed) < 3);

    const distanceAtRelease = car.distance;
    for (let i = 0; i < 60; i++) car.step(1 / 60, new Set(), vehicleConfig);
    assert.ok(car.distance - distanceAtRelease < 2);
  }
});

test('holding the handbrake through the turn brings the car to a standstill', () => {
  const car = new VehicleController([0, 0], 0);
  const keys = new Set(['ShiftLeft', 'KeyD']);
  car.speed = 90 / 3.6;
  for (let i = 0; i < 120; i++) car.step(1 / 60, keys, vehicleConfig);
  assert.equal(car.speed, 0);
  assert.ok(Math.abs(car.heading - Math.PI) < 10 * Math.PI / 180);
  assert.ok(car.distance < 25);
});

test('a fast handbrake turn stops rotating after one revolution until the input is released', () => {
  const config = { ...vehicleConfig, maxSpeed: 250 / 3.6 };
  for (const [key, side] of [['KeyA', -1], ['KeyD', 1]] as const) {
    const car = new VehicleController([0, 0], 0);
    const keys = new Set(['ShiftLeft', key]);
    car.speed = 200 / 3.6;
    for (let i = 0; i < 180; i++) car.step(1 / 60, keys, config);
    assert.ok(car.speed > 0);
    assert.ok(Math.abs(car.heading - side * 2 * Math.PI) < 0.001);

    const headingAtLimit = car.heading;
    for (let i = 0; i < 120; i++) car.step(1 / 60, keys, config);
    assert.equal(car.heading, headingAtLimit);
    assert.equal(car.speed, 0);

    car.step(1 / 60, new Set([key]), config);
    car.speed = 120 / 3.6;
    for (let i = 0; i < 60; i++) car.step(1 / 60, keys, config);
    assert.ok(side * (car.heading - headingAtLimit) > Math.PI / 2);
  }
});

test('ferrari pulls hardest, ford stays fast, howler is slower but not flat',()=>{
  const byId=(id:string)=>cars.find(car=>car.id===id)!;
  const pace=(car:typeof cars[number])=>{const v=new VehicleController([0,40],0);for(let i=0;i<60;i++)v.step(1/60,new Set(['KeyW']),{...vehicleConfig,acceleration:car.acceleration,maxSpeed:car.maxSpeed});return v.speed;};
  const ferrari=pace(byId('01')), ford=pace(byId('02')), howler=pace(byId('03'));
  assert.ok(ferrari>ford&&ford>howler);assert.ok(ferrari>14);assert.ok(howler>8);assert.ok(ford>howler+1);
});
test('wall contact and courtyard geometry',()=>{const p:[number,number][][]=[[[0,0],[10,0],[10,10],[0,10],[0,0]],[[3,3],[7,3],[7,7],[3,7],[3,3]]];assert.equal(circleHitsPolygon([-0.5,5],1,p),true);assert.equal(circleHitsPolygon([-2,5],1,p),false);assert.equal(circleHitsPolygon([5,5],1,p),false);assert.equal(circleHitsPolygon([1,1],.5,p),true);});
test('swept collision prevents tunneling in both directions',()=>{const c=new BuildingCollisions();c.update([0,0],[[[[.0001,-.0001],[.00012,-.0001],[.00012,.0001],[.0001,.0001],[.0001,-.0001]]]]);assert.equal(c.blocked([0,0],[.0002,0],Math.PI/2),true);assert.equal(c.blocked([.0002,0],[0,0],Math.PI/2),true);assert.equal(c.blocked([0,.001],[.0002,.001],0),false);});
test('swept collisions keep sampling on arbitrarily long frames',()=>{
  const collision=new BuildingCollisions();
  const meters=111319.49;
  const thin: [number,number][][]=[[[4.75/meters,-5/meters],[5.25/meters,-5/meters],[5.25/meters,5/meters],[4.75/meters,5/meters],[4.75/meters,-5/meters]]];
  collision.update([0,0],[thin]);
  assert.equal(collision.blocked([0,0],[1000/meters,0],Math.PI/2),true,'a 1 km frame cannot jump the wall');
  assert.equal(collision.blocked([1000/meters,0],[0,0],Math.PI/2),true,'and it works in reverse');
  // the sweep's far half sits at 500 m: lateral probe reach never touches this wall there
  assert.equal(collision.blocked([0,500/meters],[1000/meters,500/meters],Math.PI/2),false,'far from the wall still clear');
});
test('a car overlapping a building can move out but not deeper into it',()=>{
  const collision=new BuildingCollisions();
  const meters=111319.49;
  const building: [number,number][][]=[[[10/meters,-10/meters],[40/meters,-10/meters],[40/meters,10/meters],[10/meters,10/meters],[10/meters,-10/meters]]];
  collision.update([0,0],[building]);
  assert.equal(collision.blocked([12/meters,0],[5/meters,0],Math.PI/2),false);
  assert.equal(collision.blocked([12/meters,0],[25/meters,0],Math.PI/2),true);
});
test('sliding along a wall at 300 km/h never sinks into the house',()=>{
  const collision=new BuildingCollisions();
  const meters=111319.49;
  // a long wall 3 m east of the road, the car drifting into it at 6° and 83 m/s (1.4 m a step)
  const wall: [number,number][][]=[[[3/meters,-10/meters],[20/meters,-10/meters],[20/meters,600/meters],[3/meters,600/meters],[3/meters,-10/meters]]];
  collision.update([0,0],[wall]);
  const heading=6*Math.PI/180, step=83/60;
  let at:[number,number]=[0,0];
  let worst=0;
  for(let i=0;i<300;i++){
    const next:[number,number]=[at[0]+Math.sin(heading)*step/meters,at[1]+Math.cos(heading)*step/meters];
    at=collision.resolve(at,next,heading).position as [number,number];
    const c=collision as unknown as {local(p:[number,number]):[number,number];depth(p:[number,number],h:number,s:number,a:number):number};
    worst=Math.max(worst,c.depth(c.local(at),heading,1,-Infinity));
  }
  assert.ok(worst<=0.26,`sank ${worst.toFixed(2)} m into the wall`);
});
test('vehicle width keeps wheels clear of a wall while driving alongside it',()=>{
  const collision=new BuildingCollisions();
  const meters=111319.49;
  const wall: [number,number][][]=[[[1.1/meters,-5/meters],[3/meters,-5/meters],[3/meters,5/meters],[1.1/meters,5/meters],[1.1/meters,-5/meters]]];
  collision.update([0,0],[wall]);
  assert.equal(collision.blocked([0,0],[0,2/meters],0),true);
});
test('building collision footprint grows with the car scale',()=>{
  const collision=new BuildingCollisions();
  const meters=111319.49;
  const wall: [number,number][][]=[[[2.1/meters,-5/meters],[3/meters,-5/meters],[3/meters,5/meters],[2.1/meters,5/meters],[2.1/meters,-5/meters]]];
  collision.update([0,0],[wall]);
  assert.equal(collision.blocked([0,0],[0,2/meters],0),false);
  assert.equal(collision.blocked([0,0],[0,2/meters],0,2),true);
});

test('a car cannot pass through a building during a hitch leap',()=>{
  const collision=new BuildingCollisions();
  const meters=111319.49;
  const house: [number,number][][]=[[[12/meters,-20/meters],[32/meters,-20/meters],[32/meters,20/meters],[12/meters,20/meters],[12/meters,-20/meters]]];
  collision.update([0,0],[house]);
  const heading=Math.PI/2;
  const start:[number,number]=[0,0];
  // 300 km/h is 1.4 m per 60 Hz step; a 0.3 s hitch turns it into a 25 m leap
  assert.equal(collision.blocked(start,[25/meters,0],heading),true,'the leap still meets the wall');
});
test('a fast car cannot tunnel a broad house at a frame hitch',()=>{
  const collision=new BuildingCollisions();
  const meters=111319.49;
  const house: [number,number][][]=[[[12/meters,-20/meters],[32/meters,-20/meters],[32/meters,20/meters],[12/meters,20/meters],[12/meters,-20/meters]]];
  collision.update([0,0],[house]);
  const heading=Math.PI/2;
  const step=300/3.6*0.1;
  let at:[number,number]=[0,0];
  for(let i=0;i<30;i++){
    const next:[number,number]=[at[0]+step/meters,0];
    at=collision.resolve(at,next,heading).position as [number,number];
  }
  assert.ok(at[0]<12/meters,`ended at ${at[0]*meters} m`);
});
test('a car clears a building only above its roof skin', () => {
  const collision = new BuildingCollisions();
  const meters = 111319.49;
  // 20×20 m house centred east of the origin, ridge along north, 8 m eaves / 10 m peak
  const rings: [number, number][][] = [[
    [10 / meters, -10 / meters], [30 / meters, -10 / meters],
    [30 / meters, 10 / meters], [10 / meters, 10 / meters], [10 / meters, -10 / meters],
  ]];
  collision.update([0, 0], [{
    rings,
    crest: 0,
    roof: {
      eaves: 8, peak: 10, half: 10,
      ridgeA: { x: 20 / meters, z: -10 / meters },
      ridgeB: { x: 20 / meters, z: 10 / meters },
    },
  }]);
  // on the ground the house is a wall
  assert.equal(collision.blocked([0, 0], [20 / meters, 0], Math.PI / 2, 1, 0), true);
  // skim the eaves (stop just inside the west wall): the nose sits further in under a higher pitch
  assert.equal(collision.blocked([0, 0], [11 / meters, 0], Math.PI / 2, 1, 7.5), true);
  assert.equal(collision.blocked([0, 0], [11 / meters, 0], Math.PI / 2, 1, 8.5), false);
  // through the ridge below the peak: still hits
  assert.equal(collision.blocked([0, 0], [20 / meters, 0], Math.PI / 2, 1, 9.5), true);
  // above the peak: clears the whole house
  assert.equal(collision.blocked([0, 0], [20 / meters, 0], Math.PI / 2, 1, 10.2), false);
  // roof support follows the pitch
  const eave = collision.supportAt([11 / meters, 0]);
  const ridge = collision.supportAt([20 / meters, 0]);
  assert.ok(eave != null && ridge != null);
  assert.ok(eave! < 8.4 && ridge! > 9.6, `eave ${eave} ridge ${ridge}`);
});

import { fallingVehicle, leavesSupport, supportAltitude } from '../src/game/groundSupport.ts';
import { healthColor } from '../src/game/health.ts';
import { Euler, Vector3 } from 'three';
test('health colors switch at the two thirds and one third thresholds', () => {
  assert.equal(healthColor(661, 1000), 'green');
  assert.equal(healthColor(660, 1000), 'yellow');
  assert.equal(healthColor(331, 1000), 'yellow');
  assert.equal(healthColor(330, 1000), 'red');
  assert.equal(healthColor(0, 1000), 'red');
});

import { advanceTrafficBot, createTrafficBot, trafficLanePoint, TrafficRoadNetwork } from '../src/game/TrafficBots.ts';
import { roadDeckHalf, roadStyle } from '../src/world3d/tiles/roadStyle.ts';

test('roads widen for two vehicles and opposing bots choose separate lane sides', () => {
  const road = roadStyle('minor', '', false)!;
  assert.ok(road.width >= 6.2);
  assert.ok(roadDeckHalf(road) * 2 > road.width);
  assert.ok(roadStyle('path', 'footway', false)!.width < 1.5);
  assert.ok(trafficLanePoint([0, 0], [0.001, 0])[1] < 0, 'eastbound keeps south of the axis');
  assert.ok(trafficLanePoint([0.001, 0], [0, 0])[1] > 0, 'westbound keeps north of the axis');
});

test('terrain support keeps wheels and belly above slopes even while tilt is catching up', () => {
  for (const pitch of [-0.3, 0, 0.3]) for (const roll of [-0.25, 0, 0.25]) {
    const samples = [
      {along:1.6,side:-0.85,height:12}, {along:1.6,side:0.85,height:11},
      {along:-1.6,side:-0.85,height:10}, {along:-1.6,side:0.85,height:9},
      {along:0,side:0,height:12.5},
    ];
    const altitude = supportAltitude(samples,pitch,roll);
    for (const sample of samples) {
      const point = new Vector3(-sample.side,0,-sample.along).applyEuler(new Euler(pitch,0,roll,'XYZ'));
      assert.ok(altitude+point.y >= sample.height-1e-9);
    }
  }
});

test('a large drop starts gravity even when the car is stopped or reversing slowly', () => {
  for (const speed of [0, 0.2, 3, 20]) assert.equal(leavesSupport(12, 0, 0, 1 / 60, speed, false), true);
  assert.equal(leavesSupport(12, 11.9, 0, 1 / 60, 0, false), false, 'small curb stays supported');
});

test('other vehicles fall continuously and land without floating or snapping down', () => {
  let altitude = 12, velocity = 0;
  let first = fallingVehicle(altitude, velocity, 0, 1 / 60);
  assert.ok(first.altitude < 12 && first.altitude > 11.9);
  for (let i = 0; i < 120; i++) ({ altitude, velocity } = fallingVehicle(altitude, velocity, 0, 1 / 60));
  assert.equal(altitude, 0); assert.equal(velocity, 0);
  assert.equal(fallingVehicle(12, 0, null, 1 / 60).altitude, 12, 'unknown tiles provide no invented drop');
});

test('traffic bots follow connected road geometry using vehicle physics', () => {
  const network = new TrafficRoadNetwork();
  network.addFeatures([{
    geometry: {
      type: 'LineString',
      coordinates: [[0, 0], [0.0012, 0], [0.0012, 0.0045]],
    },
    properties: { class: 'secondary' },
  }]);
  const start = network.nearest([0, 0], new Set(), 0, 20);
  assert.ok(start);
  const route = network.route(start.id, Math.PI / 2, 0);
  assert.ok(route.length > 10);
  assert.ok(route.some(point => point[1] > 0.0001));

  const bot = createTrafficBot('bot-0', 'Ines', cars[1], network, [0, 0], Math.PI / 2, new Set());
  const initialPosition = [...bot.position] as [number, number];
  for (let frame = 0; frame < 120; frame++) {
    advanceTrafficBot(bot, 1 / 60, network, {
      ...vehicleConfig,
      acceleration: bot.car.acceleration,
      maxSpeed: bot.car.maxSpeed,
    });
  }
  const traveled = Math.hypot(
    (bot.position[0] - initialPosition[0]) * 111319.49 * Math.cos(initialPosition[1] * Math.PI / 180),
    (bot.position[1] - initialPosition[1]) * 111319.49,
  );
  assert.ok(bot.controller.distance > 0);
  assert.ok(traveled > 5 && traveled <= bot.controller.distance + 0.1);
  // the bot is placed away from the asked spot, on either leg: it drives along the road
  assert.ok(Math.min(Math.abs(bot.heading - Math.PI / 2), Math.abs(bot.heading)) < 0.2);
});

test('traffic bots on a small network drive to its far end, never reversing on the way', () => {
  const network = new TrafficRoadNetwork();
  network.addFeatures([{
    geometry: { type: 'LineString', coordinates: [[0, 0], [0.001, 0]] },
    properties: { class: 'minor' },
  }]);
  const bot = createTrafficBot('bot-1', 'Tiago', cars[1], network, [0, 0], Math.PI / 2, new Set());
  const initialHeading = bot.heading;
  let reachedEnd = false;
  for (let frame = 0; frame < 600; frame++) {
    advanceTrafficBot(bot, 1 / 60, network, {
      ...vehicleConfig,
      acceleration: bot.car.acceleration,
      maxSpeed: bot.car.maxSpeed,
    });
    // no turning back before the end of the road (at a dead end it may come round)
    if (bot.position[0] >= 0.00095) reachedEnd = true;
    if (!reachedEnd) assert.ok(Math.cos(bot.heading - initialHeading) > 0.5);
    assert.ok(bot.controller.speed >= -0.01);
    assert.ok(bot.position[0] >= -0.0002 && bot.position[0] <= 0.0012); // room to come round at a dead end, no more
  }
  assert.ok(bot.controller.distance > 20);
});

test('mission destinations are selected ahead on the loaded road network', () => {
  const network = new TrafficRoadNetwork();
  network.addFeatures([{
    geometry: {
      type: 'LineString',
      coordinates: [[0, 0], [0.0012, 0], [0.0012, 0.0045]],
    },
    properties: { class: 'secondary' },
  }]);

  const destination = network.destinationAhead([0, 0], Math.PI / 2, 417);
  assert.ok(destination);
  assert.ok(destination[0] > 0.0001);
  const start = network.nearest([0, 0]);
  assert.ok(start);
  const route = network.route(start.id, Math.PI / 2, 0, destination);
  assert.ok(route.length > 1);
  assert.ok(Math.hypot(
    (route[route.length - 1][0] - destination[0]) * 111319.49,
    (route[route.length - 1][1] - destination[1]) * 111319.49,
  ) < 45); // routes come in ~2 km chunks that stop within 40 m of the goal
});

test('road pickups are spaced along loaded streets and remain inside the visible radius', () => {
  const network = new TrafficRoadNetwork();
  network.addFeatures([{
    geometry: { type: 'LineString', coordinates: [[0, 0], [0.003, 0]] },
    properties: { class: 'secondary' },
  }]);

  const pickups = network.pickupLocations([0, 0], 330);
  assert.equal(pickups.length, 8); // every 40 m: 20, 60 … 300 m
  assert.equal(new Set(pickups.map(pickup => pickup.id)).size, pickups.length);
  for (const pickup of pickups) {
    assert.equal(pickup.position[1], 0);
    assert.ok(pickup.position[0] * 111319.49 <= 330);
  }
  for (let index = 1; index < pickups.length; index++) {
    assert.ok(Math.abs((pickups[index].position[0] - pickups[index - 1].position[0]) * 111319.49 - 40) < 0.1);
  }
});

test('road pickups keep their minimum spacing across short road segments', () => {
  const network = new TrafficRoadNetwork();
  const features = Array.from({ length: 8 }, (_, index) => ({
    geometry: {
      type: 'LineString' as const,
      coordinates: [
        [index * 0.0004, 0],
        [(index + 1) * 0.0004, 0],
      ],
    },
    properties: { class: 'secondary' },
  }));
  network.addFeatures(features);

  const pickups = network.pickupLocations([0, 0], 350);
  assert.ok(pickups.length > 1);
  for (let index = 0; index < pickups.length; index++) {
    for (let other = index + 1; other < pickups.length; other++) {
      const distance = (pickups[other].position[0] - pickups[index].position[0]) * 111319.49;
      assert.ok(Math.abs(distance) >= 39.9);
    }
  }
});

test('road network ingests new streets without rebuilding the whole graph', () => {
  const network = new TrafficRoadNetwork();
  network.addFeatures([{
    geometry: { type: 'LineString', coordinates: [[0, 0], [0.0012, 0]] },
    properties: { class: 'secondary' },
  }]);
  assert.equal(network.flushRebuild(), true);
  assert.equal(network.flushRebuild(), false);
  const first = network.nearest([0, 0]);
  assert.ok(first);

  network.addFeatures([{
    geometry: { type: 'LineString', coordinates: [[0.0012, 0], [0.0012, 0.0015]] },
    properties: { class: 'secondary' },
  }]);
  assert.equal(network.flushRebuild(), true);
  const corner = network.nearest([0.0012, 0]);
  assert.ok(corner);
  const route = network.route(first!.id, Math.PI / 2, 0, [0.0012, 0.0015]);
  assert.ok(route.length > 1);
  assert.ok(route.some(point => point[1] > 0.0005));
});

import { zoomForDistance } from '../src/config/camera.config.ts';

test('chase zoom pulls back at Vorkuta so the car stays in front of the camera', () => {
  const mid = zoomForDistance(15, 40);
  const vorkuta = zoomForDistance(15, 67.5);
  assert.equal(zoomForDistance(15), mid);
  assert.ok(mid - vorkuta > 0.8 && mid - vorkuta < 1.3);
});
test('collisions rebuilt over several steps keep the old walls until the new set is whole',()=>{
  const meters=111319.49;
  const box=(x:number):[number,number][][]=>[[[x/meters,-5/meters],[(x+4)/meters,-5/meters],[(x+4)/meters,5/meters],[x/meters,5/meters],[x/meters,-5/meters]]];
  const old=new BuildingCollisions();
  old.update([0,0],[box(-40)]);
  const fresh=Array.from({length:25},(_,i)=>box(10+i*8));
  const steps=old.updateSteps([0,0],fresh,4);
  let yielded=0;
  for(let r=steps.next();!r.done;r=steps.next()){
    yielded++;
    assert.equal(old.blocked([-45/meters,0],[-30/meters,0],Math.PI/2),true,'the old wall holds mid-rebuild');
    assert.equal(old.blocked([5/meters,0],[13/meters,0],Math.PI/2),false,'the new one is not there yet');
  }
  assert.ok(yielded>=5,'the work was spread over steps');
  const direct=new BuildingCollisions();
  direct.update([0,0],fresh);
  for(let x=-50;x<230;x+=3){
    const from:[number,number]=[x/meters,0],to:[number,number]=[(x+3)/meters,0];
    assert.equal(old.blocked(from,to,Math.PI/2),direct.blocked(from,to,Math.PI/2),`same walls at ${x} m`);
  }
  assert.equal(old.blocked([-45/meters,0],[-30/meters,0],Math.PI/2),false,'the old wall is gone after the swap');
});

test('traffic rides a low bridge approach through its slab; parapets and a body with its own altitude still meet it', () => {
  const meters = 111319.49;
  const at = (east: number, north: number): [number, number] => [east / meters, north / meters];
  const roof = { eaves: 0, peak: 0, half: 0, ridgeA: null, ridgeB: null };
  // a deck 8 m wide running north, its top 2 m over the ground (at 100 m), a parapet along its east edge
  const slab = { rings: [[at(-4, 0), at(-4, 40), at(4, 40), at(4, 0)]], crest: 0, roof, bridge: { bottom: [101.1, 101.1] as [number, number], top: [102, 102] as [number, number], deck: true } };
  const parapet = { rings: [[at(4, 0), at(4, 40), at(4.4, 40), at(4.4, 0)]], crest: 0, roof, bridge: { bottom: [102.05, 102.05] as [number, number], top: [102.75, 102.75] as [number, number] } };
  const walls = new BuildingCollisions();
  walls.update([0, 0], [slab, parapet]);
  // a bot knows only the ground under the deck
  for (const [from, to] of [[at(0, -6), at(0, -5.6)], [at(0, 10), at(0, 10.4)]]) {
    const hit = walls.resolve(from, to, 0, 1, { ground: 100 });
    assert.equal(hit.stopped || hit.slid, false, 'the slab does not stop traffic');
  }
  assert.equal(walls.blocked(at(0, 10), at(3.5, 10), Math.PI / 2, 1, { ground: 102 }), true, 'the parapet does');
  // a body that says where it really is: inside the slab is a hit, on top of it is not
  assert.equal(walls.blocked(at(0, -6), at(0, -2), 0, 1, 100), true, 'driving into the slab from the ground');
  assert.equal(walls.blocked(at(0, 10), at(0, 14), 0, 1, 102), false, 'riding the deck');
});

test('tanks roll over a road parapet and a low retaining wall; a car and a tall wall still stop', async () => {
  const { trackedOf, TANK_ID, BATTLE_TANK_ID } = await import('../src/game/mech/MechSpec.ts');
  const meters = 111319.49;
  const at = (east: number, north: number): [number, number] => [east / meters, north / meters];
  const roof = { eaves: 0, peak: 0, half: 0, ridgeA: null, ridgeB: null };
  // a road at 100 m running north, a parapet 30 cm thick along its east side (as parapets.ts builds it)
  const parapet = { rings: [[at(4, -40), at(4, 40), at(4.3, 40), at(4.3, -40)]], crest: 0, roof,
    bridge: { bottom: [100.05, 100.05] as [number, number], top: [100.75, 100.75] as [number, number] } };
  const walls = new BuildingCollisions();
  walls.update([0, 0], [parapet]);
  const body = (id: string | null, step: number) => {
    const tank = id ? trackedOf(id)! : null;
    return { altitude: 100, stepAltitude: 100 + step, pitch: 0, height: tank?.height ?? 1.8, width: tank?.width, length: tank?.length };
  };
  const across = (clearance: ReturnType<typeof body>) => walls.resolve(at(0, 0), at(12, 0), Math.PI / 2, 1, clearance);
  for (const id of [BATTLE_TANK_ID, TANK_ID]) {
    const hit = across(body(id, trackedOf(id)!.step));
    assert.equal(hit.stopped || hit.slid, false, `tank ${id} crosses the parapet`);
  }
  const car = across(body(null, 0));
  assert.ok(car.stopped || car.slid, 'a car stops at it');
  // the tracks ride up over the wall's top, and only where it is
  assert.equal(walls.wallTopAt(at(4.2, 0), 101.7, 0.5), 100.75);
  assert.equal(walls.wallTopAt(at(2, 0), 101.7, 0.5), null);
  assert.equal(walls.wallTopAt(at(4.2, 0), 100.5, 0.5), null, 'nothing over its step');
  // a wall higher than the step: a retaining wall 3 m tall, a pier
  walls.update([0, 0], [{ ...parapet, bridge: { bottom: [98.5, 98.5] as [number, number], top: [103, 103] as [number, number] } }]);
  const tall = across(body(BATTLE_TANK_ID, trackedOf(BATTLE_TANK_ID)!.step));
  assert.ok(tall.stopped || tall.slid, 'a tall wall stops the tank');
});

test('a road graph ingest dropped half-way still joins the ends it took in', () => {
  // a side street ending on the middle of an avenue (no shared vertex: only the stitch joins them)
  const street = { geometry: { type: 'LineString', coordinates: [[0.0005, 0.0008], [0.0005, 0.00001]] }, properties: { class: 'secondary' } };
  const avenue = { geometry: { type: 'LineString', coordinates: [[0, 0], [0.003, 0]] }, properties: { class: 'secondary' } };
  const joined = (network: TrafficRoadNetwork) => {
    const start = network.nearest([0.0005, 0.0008]);
    assert.ok(start);
    const route = network.route(start!.id, Math.PI, 0, [0.003, 0]);
    const last = route[route.length - 1];
    // (a route stops within 40 m of where it is sent; unjoined, it ends 280 m short)
    return !!last && Math.hypot(last[0] - 0.003, last[1]) * 111319.49 < 60;
  };
  const whole = new TrafficRoadNetwork();
  whole.addFeatures([street, avenue]);
  assert.equal(whole.flushRebuild(), true);
  assert.ok(joined(whole), 'the street reaches the far end of the avenue');

  const streamed = new TrafficRoadNetwork();
  streamed.addFeatures([street]);
  streamed.flushRebuild();
  streamed.addFeatures([avenue]);
  streamed.flushRebuild();
  assert.ok(joined(streamed), 'an earlier street joins a later avenue');

  const interrupted = new TrafficRoadNetwork();
  interrupted.addFeatures([street, ...[1, 2, 3].map(x => ({
    geometry: { type: 'LineString', coordinates: [[x, 0], [x, 0.0001]] },
    properties: { class: 'secondary' },
  }))]);
  const partial = interrupted.flushSteps(-1);
  // Four lines, then the first eight endpoints. Drop the generator before publication.
  for (let i = 0; i < 5; i++) assert.equal(partial.next().done, false);
  assert.equal(interrupted.revision, 0);
  interrupted.addFeatures([avenue]);
  assert.equal(interrupted.flushRebuild(), true);
  assert.equal(interrupted.revision, 1);
  assert.ok(joined(interrupted), 'a new road still finds the already processed ends');

  const cut = new TrafficRoadNetwork();
  cut.addFeatures([street, avenue]);
  const revision = cut.revision;
  const run = cut.flushSteps(-1); // a slice a line
  assert.equal(run.next().done, false, 'stopped after the street'); // …and the run is dropped here
  assert.equal(cut.flushRebuild(), true);
  assert.ok(joined(cut), 'the street is joined to the avenue all the same');
  assert.ok(cut.revision > revision, 'and the routes are told');

  // nothing new came in, yet the ends left by a dropped run are still owed a stitch
  const late = new TrafficRoadNetwork();
  late.addFeatures([avenue, street]);
  const dropped = late.flushSteps(-1);
  dropped.next(); dropped.next();
  assert.equal(late.flushRebuild(), true, 'the next run finishes the job');
  assert.ok(joined(late));
  assert.equal(late.flushRebuild(), false);
});
