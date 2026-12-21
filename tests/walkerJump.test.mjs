import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';

const { Spider, LIZARD_SWIM, LIZARD_SWIM_STRIDE } = await import('../src/game/Spider.ts');
const { VehicleController } = await import('../src/game/VehicleController.ts');
const { buildSpider, SpiderRig } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
const { buildLizard } = await import('../src/rendering/vehicleLayer/lizardModel.ts');

const origin = [-8.8, 40.15];
const flat = { ground: () => 0, roof: () => null, wall: () => null };
const dt = 1 / 60;

// Sample the posed meshes after IK, including the last few frames before landing.
function jump(lizard) {
  const body = new VehicleController(origin, 0), walker = new Spider();
  const model = lizard ? buildLizard('#254d83') : buildSpider('#254d83');
  const rig = new SpiderRig(model);
  const feet = lizard ? model.root.getObjectsByProperty('name', 'lizard-toes') : model.legData.map(leg => leg.spike);
  // Match spiderFooting's limited vertical search on a roof.
  const contact = (position, z) => Math.abs(z) < 4.2 ? { position, altitude: 0, normal: new THREE.Vector3(0, 1, 0) } : null;
  const frames = [];
  let height = 0;
  for (let i = 0; i < 160; i++) {
    height = walker.step(dt, body, height, new Set(i ? ['Space'] : []), flat, lizard);
    rig.update(dt, body.position, body.heading, height, walker.pitch, contact, null,
      { airborne: walker.airborne, crouch: walker.crouch, jumpSpread: lizard ? walker.jumpSpread : undefined });
    frames.push({ height, airborne: walker.airborne, y: model.hull.position.y, pitch: -model.hull.rotation.x,
      front: feet[0].position.clone(), hind: feet.at(-1).position.clone() });
  }
  const first = frames.findIndex(f => f.airborne);
  const end = frames.findIndex((f, index) => index > first && !f.airborne);
  assert.ok(first > 0 && end > first);
  const air = frames.slice(first, end), landing = frames.slice(end);
  assert.ok(air[4].pitch > 0.05 && air.at(-8).pitch < -0.05, 'chest leads at takeoff and dips on approach');
  assert.ok(landing.every(f => f.height === 0 && !f.airborne), 'recoil never relaunches the walker');
  assert.ok(landing[3].y < frames[0].y - 0.2 && landing[12].y > frames[0].y + 0.04);
  assert.ok(Math.abs(landing.at(-1).y - frames[0].y) < 0.01, 'suspension settles');
  return { ground: frames[0], loaded: frames[first - 1], air, landing };
}

test('spider loads its legs, tucks them, then reaches out smoothly over a roof', () => {
  const { ground, loaded, air, landing } = jump(false);
  assert.ok(loaded.y < ground.y - 0.8);
  assert.ok(air[0].front.y > air[0].hind.y + 0.4);
  const apex = air.reduce((a, b) => a.height > b.height ? a : b);
  for (const foot of ['front', 'hind']) {
    assert.ok(Math.abs(apex[foot].x) < Math.abs(ground[foot].x) * 0.5);
    assert.ok(Math.abs(air.at(-1)[foot].x - ground[foot].x) < 0.05);
    assert.ok(landing.slice(0, 16).every(f => f[foot].distanceTo(ground[foot]) < 0.01), 'feet stay planted');
  }
  const descending = air.slice(air.indexOf(apex));
  assert.ok(descending.every((f, i) => !i || Math.abs(f.front.x - descending[i - 1].front.x) < 0.4),
    'no snap when the roof first enters the foot probe range');
});

test('lizard trails the rear legs after launch, spreads them on descent and absorbs touchdown', () => {
  const { ground, air } = jump(true);
  for (const takeoff of [air[12], air[25]]) assert.ok(takeoff.hind.z < ground.hind.z - 1.8);
  const approach = air.at(-17);
  assert.ok(approach.hind.z > air[25].hind.z + 1);
  assert.ok(Math.abs(approach.hind.x) > Math.abs(air[25].hind.x) + 0.7);
});

test('spider keeps its parabolic arc at different frame rates and a gentler push off the wall', () => {
  for (const fps of [24, 60, 120]) {
    const spider = new Spider(), body = new VehicleController(origin, 0);
    const keys = new Set(['Space', 'KeyW']);
    let height = 0, flightFrames = 0;
    for (let i = 0; i < 2 * fps; i++) {
      height = spider.step(1 / fps, body, height, keys, flat);
      if (!spider.airborne) continue;
      const progress = ++flightFrames / (1.6 * fps);
      assert.ok(Math.abs(height - 48 * progress * (1 - progress)) < 0.001);
    }
    assert.ok(Math.abs(flightFrames / fps - 1.6) <= 1.01 / fps);
  }
  const spider = new Spider(), body = new VehicleController(origin, 0);
  let height = spider.attachWeb(body, origin, 18, [0, 0, -1], 45, 0);
  height = spider.step(dt, body, height, new Set(['Space']), flat);
  for (let i = 0; i < 22; i++) height = spider.step(dt, body, height, new Set(), flat);
  assert.ok(height > 19 && height < 19.5 && !spider.climbing);
});

test('swimming lizard keeps its head up, paddles with all four feet and splashes on water entry', () => {
  const model = buildLizard('#254d83'), rig = new SpiderRig(model);
  const feet = model.root.getObjectsByProperty('name', 'lizard-toes');
  const point = new THREE.Vector3();
  const aboveWater = part => part.getWorldPosition(point).y - LIZARD_SWIM;
  const hits = [];
  let previous = [];
  // Let the transition from standing to paddling finish, then observe a whole stroke.
  for (let i = 0; i < 60; i++) {
    const event = rig.update(dt, origin, 0, -LIZARD_SWIM, 0, () => null, null,
      { airborne: true, crouch: 0, swim: true, run: { phase: i / 20, stride: LIZARD_SWIM_STRIDE, gallop: 1 } });
    const heights = feet.map(aboveWater);
    if (i >= 40) assert.ok(aboveWater(model.head) > 0 && aboveWater(model.rear) < 0);
    if (i >= 40 && event) {
      assert.ok(Math.abs(rig.runFootfall.altitude) < 0.01);
      hits.push(heights.findIndex((h, j) => Math.abs(h) < 0.01 && previous[j] > 0.1));
    }
    previous = heights;
  }
  assert.deepEqual(hits, [0, 2, 1, 3]);
});
