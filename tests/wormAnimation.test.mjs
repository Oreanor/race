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
function checkLinks(rings, closest = 0.8) {
  for (const [i, ring] of rings.entries()) {
    const { e, n, u } = ring.dir;
    assert.ok(Math.abs(Math.hypot(e, n, u) - 1) < 1e-6);
    if (!i) continue;
    const spacing = distance(ring, rings[i - 1]) / (WORM_STATIONS[i] - WORM_STATIONS[i - 1]);
    assert.ok(spacing > closest && spacing < 1.12, `ring ${i} at ${spacing.toFixed(2)} times its spacing`);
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
  const stand = () => { drive.tap('KeyW', 0); drive.tap('KeyW', 100); };
  stand();
  run(1, 'KeyW');
  drive.slam = { p: 0, bearing: car.heading + 2 };
  run(1, 'KeyW');
  run(1);
  // the C, standing still and crawling through a turn
  assert.ok(drive.bodySwipe());
  run(1);
  assert.ok(drive.bodySwipe());
  run(1, 'KeyW', 'KeyD');
  assert.ok(drive.dive());
  run(4, 'KeyW', 'KeyA');
  assert.ok(drive.surface());
  run(5, 'KeyW');
  assert.deepEqual(body.holes.map(h => h.out), [false, true]);
  dig = true;
  run(4, 'KeyW');
  stand();
  run(0.35, 'KeyW');
  run(1 / hz);
  assert.ok(drive.arch);
  run(4);
  assert.equal(drive.archSeq, 1);
});

/** One key press after another, by chance, the same each run. */
function chance(seed) {
  return () => { seed = Math.imul(seed ^ seed >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return (seed >>> 8) / 0x1000000; };
}

for (const seed of [1, 2, 3, 4, 5, 6]) test(`whatever is pressed, the worm turns about where it lies and nothing of it jumps (${seed})`, () => {
  const car = new VehicleController(origin, 0), drive = new WormDrive(), body = new WormBody(), random = chance(seed * 7919);
  let previous, turns = 0, halfIn = 0, dig = false, ms = 0;
  const world = rings => { const o = eastNorth(origin, car.position); return rings.map(r => ({ ...r, e: r.e + o.east, n: r.n + o.north })); };
  const settle = dt => {
    body.follow(dt, car.position, car.heading, 0, drive.under, drive.seq, car.speed, drive.peek, drive.archSeq);
    const rings = body.pose(car.position, 0, car.heading, drive.rear, drive.peek, drive);
    // turning about on a slope and round a bend at once is as tight as it gets
    checkLinks(rings, 0.74);
    return world(rings);
  };
  previous = settle(0);
  for (let press = 0; press < 90; press++) {
    if (random() < 0.4) dig = !dig;
    const keys = new Set([['KeyW'], ['KeyS'], ['KeyW', 'KeyA'], ['KeyS', 'KeyD'], []][Math.floor(random() * 5)]);
    const key = keys.has('KeyW') ? 'KeyW' : 'KeyS';
    if (keys.size) { drive.tap(key, ms); if (random() < 0.3) drive.tap(key, ms + 100); }
    if (random() < 0.2) drive.bodySwipe();
    for (let frame = Math.floor(10 + random() * 110); frame > 0; frame--) {
      ms += 1000 / 60;
      const partly = drive.passing;
      if (drive.turnAbout(car, keys)) {
        turns++;
        if (partly) halfIn++;
        body.flip({ position: car.position, altitude: 0, under: drive.under, seq: drive.seq });
        const now = settle(0);
        // every ring where the one at the same place along the body was, facing the other way
        now.forEach((ring, i) => assert.ok(distance(ring, previous[6 - i]) < 1, `press ${press}: ring ${i} moved ${distance(ring, previous[6 - i])} m as it turned about`));
        previous = now;
      }
      const arches = drive.archSeq;
      drive.step(1 / 60, car, keys, () => true, dig);
      const now = settle(1 / 60);
      // (an arch done, it is laid out anew, all of it deep under)
      if (drive.archSeq === arches) now.forEach((ring, i) => assert.ok(distance(ring, previous[i]) < 4.6, `press ${press}: ring ${i} jumped ${distance(ring, previous[i])} m`));
      previous = now;
    }
  }
  assert.ok(turns > 5 && halfIn > 0, `${turns} turns, ${halfIn} of them half in the ground`);
});

test('W held as RMB is let go on the way up leads smoothly out of the shaft', () => {
  const car = new VehicleController(origin, 0), drive = new WormDrive(), body = new WormBody();
  drive.under = true;
  body.reset(origin, 0, 0, true);
  drive.step(0, car, new Set(), () => true, true);
  drive.path.reset(origin, 0, 0, true);
  drive.tap('KeyW', 0);
  drive.tap('KeyW', 100);
  let head;
  for (let frame = 0; frame < 110; frame++) {
    drive.step(1 / 60, car, new Set(['KeyW']), () => true, frame < 16);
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
