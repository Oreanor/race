import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { WormBody, WormDrive, WORM_STATIONS, WORM_SLAM_HIT, WORM_SLAM_S } = await import('../src/game/mech/Worm.ts');
const { WORM_RADIUS } = await import('../src/game/mech/MechSpec.ts');
const { eastNorth } = await import('../src/game/meters.ts');
const { VehicleController, offsetPosition } = await import('../src/game/VehicleController.ts');
const { buildWorm, WormRig } = await import('../src/rendering/vehicleLayer/wormModel.ts');

const origin = [-8.4, 40.2];
const distance = (a, b) => Math.hypot(a.e - b.e, a.n - b.n, a.u - b.u);

// Allow the contraction wave and the shorter chords at bends. A stretched gap exposes
// the joint ball, while a collapsed one puts two pieces of rigid armour inside each other.
function checkLinks(rings) {
  for (const [i, ring] of rings.entries()) {
    const { e, n, u } = ring.dir;
    assert.ok(Math.abs(Math.hypot(e, n, u) - 1) < 1e-6);
    if (!i) continue;
    const spacing = distance(ring, rings[i - 1]) / (WORM_STATIONS[i] - WORM_STATIONS[i - 1]);
    assert.ok(spacing > 0.8 && spacing < 1.12, `ring ${i} at ${spacing.toFixed(2)} times its spacing`);
  }
}

for (const hz of [30, 60, 120]) test(`worm links stay together through turns, ramps and the arch at ${hz} Hz`, () => {
  const car = new VehicleController(origin, 0), drive = new WormDrive(), body = new WormBody();
  const dt = 1 / hz;
  let dig = null;
  const run = (seconds, ...keys) => {
    for (let frame = 0; frame < seconds * hz; frame++) {
      drive.step(dt, car, new Set(keys), () => true, dig);
      body.follow(dt, car.position, car.heading, 0, drive.under, drive.seq, car.speed, drive.peek, drive.archSeq);
      checkLinks(body.pose(car.position, 0, car.heading, drive.rear, drive.peek, drive));
    }
  };
  run(3, 'KeyW', 'KeyD');
  run(1, 'KeyS');
  drive.slam = { p: 0, bearing: car.heading + 2 };
  run(1, 'KeyS');
  run(1);
  // the C, standing still and crawling through a turn
  assert.ok(drive.bodySwipe());
  run(1);
  assert.ok(drive.bodySwipe());
  run(1, 'KeyW', 'KeyD');
  assert.ok(drive.dive(car));
  run(4, 'KeyA');
  assert.ok(drive.surface(car));
  run(5);
  assert.deepEqual(body.holes.map(h => h.out), [false, true]);
  assert.ok(drive.dive(car));
  run(4);
  dig = false;
  run(0.35);
  dig = true;
  run(1 / hz);
  assert.ok(drive.arch);
  run(4);
  assert.equal(drive.archSeq, 1);
});

test('a short W press halfway through rising leads smoothly out of the shaft', () => {
  const car = new VehicleController(origin, 0), drive = new WormDrive(), body = new WormBody();
  drive.under = true;
  body.reset(origin, 0, 0, true);
  let head;
  for (let frame = 0; frame < 110; frame++) {
    drive.step(1 / 60, car, new Set(frame === 16 ? ['KeyW'] : []), () => true, false);
    body.follow(1 / 60, car.position, 0, 0, drive.under, drive.seq, car.speed, drive.peek);
    const rings = body.pose(car.position, 0, 0, 0, drive.peek);
    checkLinks(rings);
    if (head) assert.ok(distance(head, rings[0]) < 4, `head jumped at frame ${frame}`);
    head = rings[0];
    const advance = eastNorth(origin, car.position).north;
    if (advance > 32) {
      const i = rings.findIndex(ring => ring.u < 0);
      assert.ok(i > 0);
      const a = rings[i - 1], b = rings[i];
      const crossing = advance + a.n + (b.n - a.n) * a.u / (a.u - b.u);
      assert.ok(Math.abs(crossing) < WORM_RADIUS, `emerging ${crossing} m away from the hole`);
    }
  }
  assert.ok(!drive.under && !drive.peek && head.depth === 0);
  assert.equal(body.holes.length, 0, 'uses the existing hole');
});

test('the neck follows the sight and releases it gradually when a strike starts', () => {
  const rig = new WormRig(buildWorm());
  const aim = { e: 120, n: -50, u: 40 };
  for (let frame = 0; frame < 60; frame++) rig.update(1 / 60, origin, 0, 0, { rear: 1, aim });
  const before = rig.rings[0];
  assert.ok(before.dir.e > 0.2);
  checkLinks(rig.rings);
  rig.update(1 / 60, origin, 0, 0, { rear: 1, aim, slam: { p: 0, bearing: 0 } });
  const after = rig.rings[0];
  assert.ok(after.dir.e > 0 && after.dir.e < before.dir.e);
  assert.ok(distance(before, after) < 2);
  checkLinks(rig.rings);
  rig.dispose();
});

test('a boss can face back along its trail, bite from the hole and crawl out without flipping', () => {
  const rig = new WormRig(buildWorm());
  rig.ghost = false;
  rig.body.reset(origin, 0, 0, true);
  let at = origin, previous;
  for (let frame = 0; frame < 400; frame++) {
    const heading = Math.PI * Math.min(1, frame / 210);
    const under = frame < 260;
    const peek = Math.max(0, Math.min(1, (292 - frame) / 33));
    const p = (frame - 215) / (60 * WORM_SLAM_S);
    const slam = p >= 0 && p < 1 ? { p, bearing: heading } : null;
    if (!under) at = offsetPosition(at, 0, -0.35);
    rig.update(1 / 60, at, heading, 0, { under, peek, seq: under ? 1 : 2, rear: slam ? 1 : 0, slam });
    checkLinks(rig.rings);
    const head = rig.rings[0];
    if (frame === 210) assert.ok(head.u > 20 && head.dir.u > 0.99);
    if (frame === 215 + Math.ceil(WORM_SLAM_HIT * 60 * WORM_SLAM_S)) {
      assert.ok(head.u < 5 && head.n < -25, 'the strike reaches the ground ahead of the hole');
    }
    const rotation = rig.model.rings[0].group.quaternion;
    if (previous) assert.ok(rotation.angleTo(previous) < 0.3, `armour flipped at frame ${frame}`);
    previous = rotation.clone();
  }
  rig.dispose();
});
