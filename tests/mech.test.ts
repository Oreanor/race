import { test } from 'node:test';
import assert from 'node:assert/strict';
import { offsetPosition, type Position, VehicleController } from '../src/game/VehicleController.ts';
import { lizardBodyDrop, lizardWallPitch, Spider } from '../src/game/Spider.ts';
import { Gait, scaleGaitChassis, solveTwoBone } from '../src/game/mech/legIK.ts';
import { DINO_CHASSIS, DINO_SCALE, DINO_STEP_HEIGHT } from '../src/game/mech/MechSpec.ts';
import { CHASSIS, DEFAULT_LOADOUT, MECH_FLAME_RANGE, mechShotInterval, nextMechArmMode, resolveLoadout, standHeight } from '../src/game/mech/MechSpec.ts';

const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

test('two-bone IK keeps both bones their length and bends the knee forward', () => {
  const hip = { x: 0, y: 4, z: 0 };
  for (const target of [{ x: 0, y: 0.6, z: 0.5 }, { x: 0.4, y: 1.5, z: -1.2 }, { x: 0, y: 2.5, z: 1.8 }]) {
    const { knee, ankle, reached } = solveTwoBone(hip, target, 2.05, 2.1, { x: 0, y: 0, z: 1 });
    assert.ok(reached);
    assert.ok(Math.abs(dist(hip, knee) - 2.05) < 1e-6);
    assert.ok(Math.abs(dist(knee, ankle) - 2.1) < 1e-6);
    assert.ok(dist(ankle, target) < 1e-6);
    // the knee sits in front of the hip–ankle line
    const mid = { x: (hip.x + ankle.x) / 2, z: (hip.z + ankle.z) / 2 };
    assert.ok(knee.z > mid.z - 1e-6, `knee ${knee.z} behind ${mid.z}`);
  }
  // out of reach: straight toward it, short of it
  const far = solveTwoBone(hip, { x: 0, y: -3, z: 0 }, 2.05, 2.1, { x: 0, y: 0, z: 1 });
  assert.equal(far.reached, false);
  assert.ok(Math.abs(dist(hip, far.ankle) - 4.15) < 1e-3);
});

test('a folded leg and a target parallel to the knee bend keep both bone lengths', () => {
  const hip = { x: 0, y: 1, z: 0 };
  for (const z of [0, 0.1, 2]) {
    const solved = solveTwoBone(hip, { ...hip, z }, 1.7, 2.2, { x: 0, y: 0, z: 1 });
    assert.ok(Math.abs(dist(hip, solved.knee) - 1.7) < 1e-6);
    assert.ok(Math.abs(dist(solved.knee, solved.ankle) - 2.2) < 1e-6);
    assert.equal(solved.reached, z >= 0.5);
  }
});

test('on a slope the foot keeps its tilt as it lifts, even during a late change of course', () => {
  const c = CHASSIS[0], dt = 1 / 60;
  const ground = (e: number, n: number) => 0.12 * e + 0.18 * n;
  const body = { e: 0, n: 0, heading: 0, ve: 0, vn: c.speed };
  const gait = new Gait(c, body, ground);
  const advance = () => {
    body.e += body.ve * dt; body.n += body.vn * dt;
    gait.update(dt, body, ground);
  };
  for (let i = 0; i < 80; i++) advance();
  for (let i = 0; i < 60; i++) {
    const foot = gait.feet.find(f => f.swing != null)!;
    assert.ok(Math.abs(foot.pitch - Math.atan(0.18)) < 1e-5);
    assert.ok(Math.abs(foot.roll + Math.atan(0.12)) < 1e-5);
    if (foot.swing! >= 0.7 && foot.swing! < 0.8) {
      const start = { ...foot.to };
      body.ve = c.speed; body.vn = 0;
      advance();
      assert.ok(Math.hypot(foot.to.e - start.e, foot.to.n - start.n) < 0.3);
      return;
    }
    advance();
  }
  assert.fail('the foot never reached the descent');
});

test('a steady stance tolerates tiny position corrections but still responds to a slow walk', () => {
  for (const [c, size] of [...CHASSIS.map(c => [c, 1] as const), [scaleGaitChassis(DINO_CHASSIS, DINO_SCALE), DINO_SCALE] as const]) {
    for (const fps of [30, 60, 120]) {
      const body = { e: 0, n: 0, heading: 0, ve: 0, vn: 0 };
      const floor = () => 0;
      const gait = new Gait(c, body, floor, size);
      for (let frame = 0; frame < 3 * fps; frame++) {
        const n = frame % 2 * 0.008;
        body.vn = (n - body.n) * fps;
        body.n = n;
        body.heading = frame % 12 < 6 ? 0 : 0.013;
        gait.update(1 / fps, body, floor);
        assert.ok(gait.feet.every(f => f.swing == null), 'a small correction set off a step');
      }
      body.vn = 0.5;
      for (let frame = 0; frame < fps; frame++) {
        body.n += body.vn / fps;
        gait.update(1 / fps, body, floor);
      }
      assert.ok(gait.feet.some(f => f.n > 0.1), 'steady slow movement should still start a stride');
    }
  }
});

test('a foot that picked a flat spot beside a kerb settles there after stopping', () => {
  for (const c of CHASSIS) {
    const body = { e: 0, n: 0, heading: 0, ve: 0, vn: 0 };
    const floor = (_e: number, n: number) => n >= 0.9 ? 0.6 : 0;
    const gait = new Gait(c, body, floor);
    for (let frame = 0; frame < 600; frame++) {
      body.vn = frame < 18 ? 4 : 0;
      body.n += body.vn / 60;
      gait.update(1 / 60, body, floor);
      if (frame < 180) continue;
      assert.equal(gait.landed, null);
      for (const foot of gait.feet) {
        assert.equal(foot.swing, null);
        assert.equal(foot.u, floor(foot.e, foot.n));
        assert.equal(floor(foot.e, foot.n - c.footLength * 0.45), floor(foot.e, foot.n + c.footLength * 0.45));
      }
    }
  }
});

test('repeated reversals mid-step cannot keep a foot aloft or stack lift on top of lift', () => {
  for (const c of CHASSIS) {
    const floor = () => 0;
    const body = { e: 0, n: 0, heading: 0, ve: 0, vn: 0 };
    const gait = new Gait(c, body, floor);
    let landings = 0;
    for (let frame = 0; frame < 240; frame++) {
      body.vn = frame % 16 < 8 ? 3 : -3;
      body.n += body.vn / 60;
      gait.update(1 / 60, body, floor);
      if (gait.landed != null) landings++;
      for (const foot of gait.feet) assert.ok(foot.u <= c.lift + 1e-6);
    }
    assert.ok(landings >= 4);
  }
});

test('a small stance correction is lower and quicker than a walking stride', () => {
  for (const c of CHASSIS) {
    const body = { e: 0, n: 0, heading: 0, ve: 0, vn: 0 };
    const gait = new Gait(c, body, () => 0);
    body.n = 0.3;
    let high = 0, landings = 0;
    for (let frame = 0; frame < 90; frame++) {
      gait.update(1 / 60, body, () => 0);
      high = Math.max(high, gait.feet[0].u, gait.feet[1].u);
      if (gait.landed != null) landings++;
    }
    assert.equal(landings, 2);
    assert.ok(high > 0 && high < c.lift * 0.6);
    assert.ok(gait.feet.every(f => f.swing == null && Math.abs(f.n - body.n) < 0.01));
  }
});

test('sidestepping along a kerb leaves room for both soles when picking a flatter spot', () => {
  for (const c of CHASSIS) {
    for (const angle of [0, 1.3]) {
      const ground = (e: number, n: number) => e * Math.cos(angle) + n * Math.sin(angle) > (angle ? 0.75 : 0.5) ? 0.8 : 0;
      const body = { e: 0, n: 0, heading: 0, ve: -3, vn: 0 };
      const gait = new Gait(c, body, ground);
      for (let frame = 0; frame < 120; frame++) {
        body.e += body.ve / 60;
        gait.update(1 / 60, body, ground);
        assert.ok(gait.feet[1].e - gait.feet[0].e >= c.footWidth - 1e-6);
      }
    }
  }
});

test('the gait keeps a long stride up a slope without sliding the planted foot', () => {
  const chassis = CHASSIS[0];
  // a hill rising 1 in 5 to the north
  const ground = (_e: number, n: number) => n * 0.2;
  const body = { e: 0, n: 0, heading: 0, ve: 0, vn: chassis.speed };
  const gait = new Gait(chassis, body, ground);
  const dt = 1 / 60;
  let steps = 0;
  for (let i = 0; i < 60 * 8; i++) {
    const before = gait.feet.map((f) => ({ ...f }));
    body.n += body.vn * dt;
    gait.update(dt, body, ground);
    if (gait.landed != null) steps++;
    gait.feet.forEach((foot, k) => {
      // a planted foot that was planted a frame ago did not slide
      if (foot.swing == null && before[k].swing == null) {
        assert.equal(foot.e, before[k].e);
        assert.equal(foot.n, before[k].n);
      }
      // feet never far from under the body, and never under the ground
      assert.ok(Math.hypot(foot.e - body.e, foot.n - body.n) < 4, 'foot left behind');
      assert.ok(foot.u >= ground(foot.e, foot.n) - 1e-6, 'foot in the ground');
    });
    // the hips stay within the legs' reach of the feet
    for (const foot of gait.feet) {
      if (foot.swing != null) continue;
      const hip = gait.pelvis, ankle = foot.u + chassis.ankle;
      assert.ok(hip - ankle <= chassis.thigh + chassis.shin + 1e-6);
    }
  }
  assert.ok(Math.abs(steps - body.n / 3.2) < 1, `${steps} steps in ${body.n.toFixed(1)} m`);
  const top = (gait.feet[0].u + gait.feet[1].u) / 2;
  assert.ok(Math.abs(gait.pelvis - top - standHeight(chassis)) < 1.2);
});

test('the gait turns on the spot and then stands still', () => {
  const chassis = CHASSIS[0];
  const ground = () => 0;
  const body = { e: 0, n: 0, heading: 0, ve: 0, vn: 0 };
  const gait = new Gait(chassis, body, ground);
  for (let i = 0; i < 60 * 3; i++) {
    body.heading = Math.min(Math.PI / 2, body.heading + chassis.turnRate / 60);
    gait.update(1 / 60, body, ground);
  }
  for (let i = 0; i < 60 * 2; i++) gait.update(1 / 60, body, ground);
  for (const foot of gait.feet) {
    assert.equal(foot.swing, null);
    assert.ok(Math.abs(foot.yaw - Math.PI / 2) < 0.2, `foot yaw ${foot.yaw}`);
  }
  // left foot ends up to the north (left of a body facing east)
  assert.ok(gait.feet[0].n > 0.5 && gait.feet[1].n < -0.5);
});

test('a loadout with unknown parts falls back to the stock ones', () => {
  const build = resolveLoadout({ chassis: 'nope', arms: 'flame' });
  assert.equal(build.chassis.id, DEFAULT_LOADOUT.chassis);
  assert.equal(build.arms.id, 'flame');
  assert.equal(build.shoulders.id, DEFAULT_LOADOUT.shoulders);
  // one paint for all the armour: a real colour is kept, anything else is the stock one
  assert.equal(resolveLoadout({ paint: '#AA3311' }).paint, '#aa3311');
  assert.equal(resolveLoadout({ paint: 'red' }).paint, DEFAULT_LOADOUT.paint);
});

test('the arm selector cycles the lasers and both jets, and flame outdamages the lasers in reach', () => {
  let mode = nextMechArmMode('laser');
  assert.equal(mode, 'flame');
  mode = nextMechArmMode(mode);
  assert.equal(mode, 'water');
  assert.equal(nextMechArmMode(mode), 'laser');
  // the mech has no machine guns: a save that had them comes back with the lasers
  const gun = resolveLoadout({ arms: 'mg' }).arms;
  assert.equal(gun.weapon, 'laser');
  assert.equal(resolveLoadout({ arms: 'hmg' }).arms.weapon, 'laser');
  const flame = resolveLoadout({ arms: 'flame' }).arms;
  const water = resolveLoadout({ arms: 'water' }).arms;
  assert.equal(MECH_FLAME_RANGE, 40);
  assert.ok(flame.damage / mechShotInterval(flame) > gun.damage / mechShotInterval(gun));
  assert.equal(water.damage, 0);
});

test('on the jets the feet slide over the ground and extend when the mech falls', () => {
  const chassis = CHASSIS[0];
  const ground = (_e: number, n: number) => n * 0.1;
  const body = { e: 0, n: 0, heading: 0, ve: 0, vn: chassis.speed * chassis.jet };
  const gait = new Gait(chassis, body, ground);
  for (let i = 0; i < 120; i++) {
    body.n += body.vn / 60;
    gait.update(1 / 60, body, ground, 'skate');
    for (const foot of gait.feet) {
      assert.equal(foot.swing, null);
      assert.ok(Math.abs(foot.u - ground(foot.e, foot.n)) < 1e-9, 'a sliding foot leaves the ground');
      assert.ok(Math.abs(foot.n - body.n) < 1.5, 'a sliding foot left behind');
    }
  }
  let flying = ground(0, body.n) + 20;
  for (let i = 0; i < 60; i++) gait.update(1 / 60, body, ground, 'air', flying);
  for (const foot of gait.feet) assert.ok(foot.u > flying, 'feet hang below the body in the air');
  assert.ok(Math.abs(gait.pelvis - flying - standHeight(chassis)) < 0.2);
  for (let i = 0; i < 30; i++) {
    flying -= 0.35;
    gait.update(1 / 60, body, ground, 'air', flying);
    if (i >= 7) for (const foot of gait.feet) {
      assert.ok(Math.abs(foot.u - flying) < 0.02, 'feet descend with the body and stay extended');
    }
  }
});

test('walking, the feet take turns and stride evenly: no limping step-together', () => {
  for (const chassis of CHASSIS) {
    const ground = () => 0;
    const body = { e: 0, n: 0, heading: 0, ve: 0, vn: chassis.speed };
    const gait = new Gait(chassis, body, ground);
    const ahead: number[][] = [[], []];
    let last = -1;
    for (let i = 0; i < 60 * 6; i++) {
      body.n += body.vn / 60;
      gait.update(1 / 60, body, ground);
      if (gait.landed == null) continue;
      assert.notEqual(gait.landed, last, 'the same foot stepped twice');
      last = gait.landed;
      ahead[gait.landed].push(gait.feet[gait.landed].n - body.n);
    }
    // each foot lands ahead of the body, both by about the same
    const mean = (xs: number[]) => xs.slice(1).reduce((a, b) => a + b, 0) / (xs.length - 1);
    const [l, r] = ahead.map(mean);
    assert.ok(l > 0.3 && r > 0.3, `feet land ahead: ${l.toFixed(2)} ${r.toFixed(2)}`);
    assert.ok(Math.abs(l - r) < 0.15, `uneven stride: ${l.toFixed(2)} vs ${r.toFixed(2)}`);
  }
});

test('on the jets or in the air A/D strafe; just walking they turn', async () => {
  const { VehicleController } = await import('../src/game/VehicleController.ts');
  const M = 111319.49;
  // jets held (Space) and D: it slides east (its right, facing north) without turning
  const jetting = new VehicleController([0, 0], 0);
  for (let i = 0; i < 60; i++) jetting.walk(1 / 60, new Set(['Space', 'KeyD']), 5, 1.1, 3, 9);
  assert.equal(jetting.heading, 0);
  assert.ok(jetting.position[0] * M > 2, `slid right: ${(jetting.position[0] * M).toFixed(2)} m`);
  // in the air too, without holding Space
  const flying = new VehicleController([0, 0], 0);
  for (let i = 0; i < 60; i++) flying.walk(1 / 60, new Set(['KeyA']), 5, 1.1, 3, 9, true);
  assert.equal(flying.heading, 0);
  assert.ok(flying.position[0] * M < -2, 'slid left');
  // walking: D turns it
  const walking = new VehicleController([0, 0], 0);
  for (let i = 0; i < 60; i++) walking.walk(1 / 60, new Set(['KeyW', 'KeyD']), 5, 1.1, 3, 9);
  assert.ok(walking.heading > 0.5, 'turned right');
});

test('only Space fires the jets: let go in the air and it brakes as it falls', () => {
  for (const c of CHASSIS) {
    const top = c.speed * c.jet;
    const body = new VehicleController([0, 0], 90);
    const fly = (frames: number, ...codes: string[]) => {
      const keys = new Set(codes);
      for (let i = 0; i < frames; i++) body.walk(1 / 60, keys, c.speed, c.turnRate, c.jet, c.thrust, true);
    };
    fly(60, 'Space');
    assert.ok(body.jetUp > 0.99);
    // Space and W: ahead on the jets, swung to 45°
    fly(120, 'Space', 'KeyW');
    assert.ok(body.boost > 0.99 && body.speed > c.speed * 1.5 && body.speed <= top, `jets ahead: ${body.speed.toFixed(1)} of ${top.toFixed(1)}`);
    // W still held, Space let go: the jets cut out and it brakes to a walking pace
    fly(45, 'KeyW');
    assert.ok(body.boost < 0.1, `jets out: boost ${body.boost.toFixed(2)}`);
    assert.ok(body.speed <= c.speed + 0.05, `braked to a walk: ${body.speed.toFixed(1)}`);
    // A or D alone light no jets either
    fly(30, 'KeyA');
    assert.ok(body.boost < 0.1 && body.strafe < 0 && Math.abs(body.strafe) <= c.speed * 1.8 + 0.05);
    fly(30);
    assert.ok(Math.hypot(body.speed, body.strafe) < 0.5, 'release arrests the drift');
    assert.equal(body.heading, Math.PI / 2);
  }
});

test('the hips never sink deep: backing up, turning, turning back, changing way', () => {
  const chassis = CHASSIS[0];
  const ground = () => 0;
  const cases: [string, (t: number) => { v: number; turn: number }][] = [
    ['backward', () => ({ v: -chassis.speed * 0.5, turn: 0 })],
    ['forward then back', (t) => ({ v: t < 3 ? chassis.speed : -chassis.speed * 0.5, turn: 0 })],
    ['back then forward', (t) => ({ v: t < 3 ? -chassis.speed * 0.5 : chassis.speed, turn: 0 })],
    ['forward and turning', () => ({ v: chassis.speed, turn: chassis.turnRate })],
    ['backward and turning', () => ({ v: -chassis.speed * 0.5, turn: chassis.turnRate })],
    ['turn on the spot', () => ({ v: 0, turn: chassis.turnRate })],
  ];
  for (const [name, plan] of cases) {
    const body = { e: 0, n: 0, heading: 0, ve: 0, vn: 0 };
    const gait = new Gait(chassis, body, ground);
    let worst = 0;
    for (let i = 0; i < 60 * 8; i++) {
      const { v, turn } = plan(i / 60);
      body.heading += turn / 60;
      body.ve = Math.sin(body.heading) * v; body.vn = Math.cos(body.heading) * v;
      body.e += body.ve / 60; body.n += body.vn / 60;
      gait.update(1 / 60, body, ground);
      worst = Math.max(worst, standHeight(chassis) - gait.pelvis);
    }
    assert.ok(worst < 0.3, `${name}: the hips sank ${worst.toFixed(2)} m`);
  }
});

test('the worm lies flat along its path, follows the head round a turn, and goes under and comes back up', async () => {
  const { WormBody, WormDrive, WORM_RINGS, WORM_ARCH_BITE, WORM_ARCH_SPAN, WORM_SLAM_HIT } = await import('../src/game/mech/Worm.ts');
  const { VehicleController, offsetPosition } = await import('../src/game/VehicleController.ts');
  const { eastNorth } = await import('../src/game/meters.ts');
  const { WORM_LENGTH, WORM_SCALE, WORM_SPEED, WORM_SWIPE_RADIUS } = await import('../src/game/mech/MechSpec.ts');
  const origin: [number, number] = [-8.4, 40.2];
  const car = new VehicleController(origin, 0);
  const drive = new WormDrive();
  const body = new WormBody();
  const crawl = (seconds: number, keys: string[], dig: boolean | null = null) => {
    for (let i = 0; i < seconds * 60; i++) {
      drive.step(1 / 60, car, new Set(keys), () => true, dig);
      body.follow(1 / 60, car.position, car.heading, 0, drive.under, drive.seq, car.speed, drive.peek, drive.archSeq);
    }
  };
  /** the second press of W, held: its front end up */
  const stand = () => { drive.tap('KeyW', 0); drive.tap('KeyW', 100); };
  crawl(3, ['KeyW']);
  assert.ok(Math.abs(car.speed - WORM_SPEED) < 0.5, `crawls at one pace: ${car.speed}`);
  // every ring rests on the ground: its middle a little under its radius up, nothing in the air
  let rings = body.pose(car.position, 0, car.heading, 0);
  assert.equal(rings.length, WORM_RINGS.length);
  for (const [i, ring] of rings.entries()) assert.ok(Math.abs(ring.u - ring.radius * 0.9) < 0.05, `ring ${i} at ${ring.u}`);
  // it runs about its length back from the head
  const tail = rings[rings.length - 1];
  assert.ok(Math.abs(Math.hypot(tail.e, tail.n) - WORM_LENGTH) < 4 * WORM_SCALE, `tail ${Math.hypot(tail.e, tail.n)} m back`);
  // turning: the tail is still on the old line while the head has swung round
  crawl(2.5, ['KeyW', 'KeyD']);
  rings = body.pose(car.position, 0, car.heading, 0);
  const tailDir = Math.atan2(rings[rings.length - 1].dir.e, rings[rings.length - 1].dir.n);
  assert.ok(Math.abs(Math.atan2(Math.sin(car.heading - tailDir), Math.cos(car.heading - tailDir))) > 0.3, 'the body bends round the turn');
  // in it goes, all of it as far as it crawls
  assert.ok(drive.dive());
  crawl(0.2, ['KeyW']);
  assert.ok(drive.passing);
  crawl(4, ['KeyW']);
  assert.ok(!drive.passing);
  rings = body.pose(car.position, 0, car.heading, 0);
  assert.ok(rings.every(ring => ring.depth > 0.95 && ring.u < -5), 'all of it underground');
  // and out again: the head first, the rest after it through the same hole
  assert.ok(drive.surface());
  crawl(0.9 * WORM_SCALE, ['KeyW']);
  rings = body.pose(car.position, 0, car.heading, 0);
  assert.ok(rings[0].depth < 0.05 && rings[rings.length - 1].depth > 0.9, 'head out, tail still under');
  crawl(5, ['KeyW']);
  rings = body.pose(car.position, 0, car.heading, 0);
  assert.ok(rings.every(ring => ring.depth < 0.01), 'all of it out');
  // up on its tail, RMB: the column topples over and its jaws slam the ground, somewhere across the fan ahead, then back up
  {
    stand();
    crawl(1, ['KeyW']);
    assert.ok(drive.slamDown(car));
    while (drive.slam && drive.slam.p < WORM_SLAM_HIT) crawl(1 / 60, []);
    const slammed = body.pose(car.position, 0, car.heading, drive.rear, 0, { slam: drive.slam });
    const foot = slammed[slammed.length - 2];
    assert.ok(slammed[0].u < 5 && Math.hypot(slammed[0].e - foot.e, slammed[0].n - foot.n) > 25, `the jaws hit the ground away out: ${slammed[0].u}`);
    assert.ok(slammed.every(ring => ring.u < ring.radius * 0.9 + 0.5), 'every segment lies on the ground');
    // on a hill rising 6 m in every 10 m eastward: what lies down rests on it, not sunk in
    const hill = (p: [number, number]) => eastNorth(car.position as [number, number], p).east * 0.6;
    body.ground = hill;
    const sloped = body.pose(car.position, 0, car.heading, drive.rear, 0, { slam: drive.slam });
    body.ground = null;
    for (const ring of sloped.slice(0, -2)) {
      const under = hill(offsetPosition(car.position as [number, number], ring.e, ring.n) as [number, number]);
      assert.ok(ring.u >= under + ring.radius * 0.9 - 0.05, `a segment in the hill: ${ring.u} over ${under}`);
    }
    crawl(1.5, []);
    assert.equal(drive.slam, null);
  }
  // WW: up on its other end, and it stands still
  const at = [...car.position];
  stand();
  crawl(1, ['KeyW']);
  assert.equal(drive.rear, 1);
  const { metersBetween } = await import('../src/game/meters.ts');
  assert.ok(metersBetween(car.position, at as [number, number]) < 2.5, `it stops to rear: ${metersBetween(car.position, at as [number, number])} ${drive.passing}`);
  rings = body.pose(car.position, 0, car.heading, 1);
  assert.ok(rings[0].u > 20, `head held high: ${rings[0].u}`);
  assert.ok(Math.abs(rings[rings.length - 1].u - rings[rings.length - 1].radius * 0.9) < 0.05, 'tail on the ground');
  // RMB held and no key: nothing. With W it goes under as it crawls, and stops as W is let go, its tail still out
  crawl(1.5, []);
  const still = car.distance;
  crawl(1, [], true);
  assert.ok(!drive.under && car.distance === still, 'RMB alone does nothing');
  crawl(1.5, ['KeyW'], true);
  crawl(0.5, [], true);
  assert.ok(drive.under && drive.passing && car.speed < 0.1, `stops half in: ${car.speed}`);
  rings = body.pose(car.position, 0, car.heading, 0);
  assert.ok(rings[0].depth > 0.9 && rings[6].depth < 0.05, 'head in, tail out');
  crawl(3, ['KeyW'], true);
  crawl(0.5, [], false);
  assert.ok(drive.under && !drive.passing && !drive.peeking, 'RMB let go and no key: it stays there');
  // W then takes it out, and it stops half way as W is let go
  crawl(2, ['KeyW'], false);
  crawl(0.5, [], false);
  rings = body.pose(car.position, 0, car.heading, 0);
  assert.ok(!drive.under && drive.passing && car.speed < 0.1 && rings[0].depth < 0.05 && rings[6].depth > 0.9, 'half out, and still');
  // RMB again on the way out: back in from there, then right out
  crawl(1.5, ['KeyW'], true);
  assert.ok(drive.under && body.pose(car.position, 0, car.heading, 0)[0].depth > 0.9);
  crawl(8, ['KeyW'], false);
  assert.ok(!drive.under && !drive.passing);
  // under a house: it crawls on till there is room
  crawl(4, ['KeyW'], true);
  drive.peekOk = drive.exitOk = false;
  crawl(1, ['KeyW'], false);
  assert.ok(drive.under && car.speed > WORM_SPEED * 0.9, 'crawls on under the house');
  drive.peekOk = drive.exitOk = true;
  // RMB held, WW: its front end stands up out of the ground; RMB let go, right out
  crawl(1, ['KeyW'], true);
  stand();
  crawl(1, ['KeyW'], true);
  assert.equal(drive.peek, 1);
  assert.ok(car.speed < 0.01, `it stands still: ${car.speed}`);
  rings = body.pose(car.position, 0, car.heading, 0, drive.peek);
  assert.ok(rings[0].u > 12 && rings[0].depth < 0.05, `the front stands up out of the hole: ${rings[0].u}`);
  assert.ok(rings[6].depth > 0.9, 'the other end stays under');
  crawl(0.1, ['KeyW'], false);
  assert.ok(!drive.under, 'RMB let go: W pulls it out');
  crawl(5, ['KeyW'], false);
  rings = body.pose(car.position, 0, car.heading, 0, drive.peek);
  assert.ok(rings.every(ring => ring.depth < 0.01) && drive.rear < 0.01, 'all of it out of the hole, and on along the ground');
  crawl(1, [], false);
  // RMB tapped flat on the ground: the body snaps into a C, the other way each time, no link stretched, and back in line
  {
    const side = () => {
      const pose = body.pose(car.position, 0, car.heading, 0, 0, { swipe: drive.swipe });
      for (let i = 1; i < pose.length; i++) {
        const gap = Math.hypot(pose[i].e - pose[i - 1].e, pose[i].n - pose[i - 1].n);
        assert.ok(gap < (WORM_RINGS[i].length + WORM_RINGS[i - 1].length) / 2 + 1.5, `links ${i - 1} and ${i} are ${gap} m apart`);
      }
      assert.ok(pose.every(ring => ring.u < 12 && ring.u > ring.radius * 0.8), 'it stays on the ground');
      const across = (i: number) => pose[i].e * Math.cos(car.heading) - pose[i].n * Math.sin(car.heading);
      const head = across(0) - across(3), tail = across(6) - across(3);
      assert.equal(Math.sign(head), Math.sign(tail), 'both ends to one side');
      assert.ok(Math.min(Math.abs(head), Math.abs(tail)) > 20, `a deep C: ${head}, ${tail}`);
      // a car on the road right beside the body is within the strike's reach
      for (const ring of pose) assert.ok(Math.hypot(ring.radius + 1, ring.u - 1) < WORM_SWIPE_RADIUS + 2, 'reaches a car at its side');
      return Math.sign(head);
    };
    assert.ok(drive.bodySwipe());
    assert.equal(drive.dive(), false);
    crawl(0.45, [], false);
    const first = side();
    crawl(1, [], false);
    assert.equal(drive.swipe, null);
    assert.ok(drive.bodySwipe());
    crawl(0.45, [], false);
    assert.equal(side(), -first, 'the next one goes the other way');
    crawl(1, [], false);
    stand();
    crawl(0.1, ['KeyW'], false);
    assert.equal(drive.bodySwipe(), false, 'not while it rises on its tail');
    // RMB pressed on the way up: it slams once it is up
    drive.slamSoon(car);
    assert.equal(drive.slam, null);
    crawl(0.8, ['KeyW'], false);
    assert.ok(drive.slam, 'the slam waits for it to rise');
    crawl(2, [], false);
  }
  // stood up out of the ground, W let go with RMB held: over in an arch into the ground ahead, all of it through
  crawl(5, ['KeyW'], true);
  stand();
  crawl(1, ['KeyW'], true);
  const hole = [...car.position] as [number, number];
  crawl(1 / 60, [], true);
  assert.ok(drive.arch);
  let overArch = false;
  for (let i = 0; i < 600 && drive.arch; i++) {
    crawl(1 / 60, []);
    if (drive.arch && drive.arch.q > WORM_ARCH_BITE) {
      const arched = body.pose(car.position, 0, car.heading, 0, drive.peek, { arch: drive.arch });
      overArch ||= arched.some(ring => ring.depth < 0.05 && ring.u > 8);
    }
  }
  assert.ok(overArch, 'the body goes over in an arch');
  assert.ok(drive.under && drive.peek < 0.01 && !drive.arch, 'and is all under the ground again');
  crawl(0.2, []);
  rings = body.pose(car.position, 0, car.heading, 0, drive.peek);
  assert.ok(rings.every(ring => ring.depth > 0.95), 'every ring under');
  assert.ok(metersBetween(hole, car.position) > WORM_ARCH_SPAN, 'its head on ahead of the new hole');
  void offsetPosition;
});

test('under the ground the worm stops at water, and will not bite down into it', async () => {
  const { WormDrive } = await import('../src/game/mech/Worm.ts');
  const { VehicleController } = await import('../src/game/VehicleController.ts');
  const { eastNorth } = await import('../src/game/meters.ts');
  const origin: [number, number] = [-8.4, 40.2];
  const car = new VehicleController(origin, 0);
  const drive = new WormDrive();
  const wet = (p: [number, number]) => eastNorth(origin, p).north > 30;
  const open = (p: [number, number]) => !wet(p);
  const crawl = (seconds: number, keys: string[], dig: boolean | null = null) => {
    for (let i = 0; i < seconds * 60; i++) drive.step(1 / 60, car, new Set(keys), p => open(p as [number, number]), dig);
  };
  assert.ok(drive.dive());
  crawl(4, ['KeyW']);
  const into = eastNorth(origin, car.position as [number, number]).north;
  assert.ok(drive.under && into <= 30.5 && into > 20, `it stops at the bank (${into.toFixed(1)} m)`);
  const face = (want: number) => {
    for (let i = 0; i < 8 * 60; i++) {
      const err = Math.atan2(Math.sin(want - car.heading), Math.cos(want - car.heading));
      if (Math.abs(err) < 0.05) return;
      drive.step(1 / 60, car, new Set([err > 0 ? 'KeyD' : 'KeyA']), p => open(p as [number, number]));
    }
  };
  face(Math.PI / 2 + 0.25);
  for (let i = 0; i < 12 * 60 && drive.passing; i++) drive.step(1 / 60, car, new Set(['KeyW']), p => open(p as [number, number]));
  assert.ok(!drive.passing && eastNorth(origin, car.position as [number, number]).north <= 30.5);
  face(0);
  drive.tap('KeyW', 0);
  drive.tap('KeyW', 100);
  crawl(1, ['KeyW'], true);
  assert.equal(drive.peek, 1);
  assert.equal(drive.archDive(car, p => open(p as [number, number])), false);
  assert.equal(drive.arch, null);
  crawl(1, [], true);
  assert.ok(drive.under && drive.peek < 0.01 && !drive.arch, 'W let go there: straight back down the hole');
});

test('planes and tanks are not sold; a fighter bought before that stays in the garage', async () => {
  const { dealershipCars, isShopCar, ownedVehicles } = await import('../src/config/vehicle.config.ts');
  const { keepFormerShopBuys } = await import('../src/game/save.ts');
  const { FIGHTER_ID } = await import('../src/game/Fighter.ts');
  const { BATTLE_TANK_ID } = await import('../src/game/mech/MechSpec.ts');
  assert.ok(!isShopCar(FIGHTER_ID) && !isShopCar(BATTLE_TANK_ID));
  assert.ok(!dealershipCars.some((car) => car.id === FIGHTER_ID || car.id === BATTLE_TANK_ID));
  // not earned yet: a bare garage entry is not enough
  assert.ok(!ownedVehicles([FIGHTER_ID], []).includes(FIGHTER_ID));
  const save = keepFormerShopBuys({ money: 0, fuel: 1, carId: '15', position: [0, 0], heading: 0,
    place: { name: '', country: '', coords: [0, 0] }, garage: ['15', FIGHTER_ID] });
  assert.deepEqual(save.earnedTransport, [FIGHTER_ID]);
  assert.ok(ownedVehicles(save.garage!, save.earnedTransport!).includes(FIGHTER_ID));
});

test('the dinosaur setting off at once puts its first feet ahead: the body does not run on over them and sink', () => {
  const c = scaleGaitChassis(DINO_CHASSIS, DINO_SCALE);
  const stand = standHeight(c);
  let n = 0, vn = 0, accel = 0;
  const body = () => ({ e: 0, n, heading: 0, ve: 0, vn, accel });
  const gait = new Gait(c, body(), () => 0, DINO_SCALE);
  for (let i = 0; i < 60; i++) gait.update(1 / 60, body(), () => 0, 'walk');
  let sag = 0, behind = 0;
  for (let i = 0; i < 180; i++) {
    // the game's pace response: most of full pace a fifth of a second after the key
    const before = vn;
    vn += (DINO_CHASSIS.speed - vn) * (1 - Math.exp(-5.5 / 60));
    accel = (vn - before) * 60;
    n += vn / 60;
    gait.update(1 / 60, body(), () => 0, 'walk');
    sag = Math.max(sag, stand - gait.pelvis);
    behind = Math.max(behind, n - Math.max(...gait.feet.map(foot => foot.n)));
  }
  assert.ok(sag <= c.bob + 0.05, `the body sank ${sag} m`);
  assert.ok(behind < 3, `both feet fell ${behind} m behind`);
});

/** how far a planted foot is past what its leg can reach from the hips as they stand (m; 0: within reach) */
function outOfReach(gait: Gait, chassis: typeof CHASSIS[number], body: { e: number; n: number; heading: number }) {
  let worst = 0;
  gait.feet.forEach((foot, k) => {
    if (foot.swing != null) return;
    const half = chassis.hipWidth / 2 * (k === 0 ? -1 : 1);
    const he = body.e + Math.cos(body.heading) * half, hn = body.n - Math.sin(body.heading) * half;
    worst = Math.max(worst, Math.hypot(foot.e - he, foot.n - hn, gait.pelvis - foot.u - chassis.ankle) - chassis.thigh - chassis.shin);
  });
  return worst;
}

test('W tapped on and off, or pressed with a foot in the air: no standing foot is left out of its leg\'s reach', () => {
  for (const chassis of CHASSIS) {
    const ground = () => 0;
    // on for 0.4 s, off for 0.4 s: every step is begun at one pace and finished at another
    const body = { e: 0, n: 0, heading: 0, ve: 0, vn: 0 };
    const gait = new Gait(chassis, body, ground);
    for (let i = 0; i < 60 * 10; i++) {
      body.vn = (i / 60 % 0.8) < 0.4 ? chassis.speed : 0;
      body.n += body.vn / 60;
      gait.update(1 / 60, body, ground);
      const out = outOfReach(gait, chassis, body);
      assert.ok(out < 0.05, `${chassis.id}: tapping, a standing foot is ${out.toFixed(2)} m out of reach at ${(i / 60).toFixed(2)} s`);
    }
    // a slow step begun standing still (the feet tidying up after a turn), then off at full pace under it
    const turned = { e: 0, n: 0, heading: 0.5, ve: 0, vn: 0 };
    const tidy = new Gait(chassis, { ...turned, heading: 0 }, ground);
    for (let i = 0; i < 25; i++) tidy.update(1 / 60, turned, ground);
    assert.ok(tidy.feet.some(foot => foot.swing != null), 'a foot is tidying up');
    turned.ve = Math.sin(0.5) * chassis.speed; turned.vn = Math.cos(0.5) * chassis.speed;
    for (let i = 0; i < 90; i++) {
      turned.e += turned.ve / 60; turned.n += turned.vn / 60;
      tidy.update(1 / 60, turned, ground);
      const out = outOfReach(tidy, chassis, turned);
      assert.ok(out < 0.05, `${chassis.id}: setting off, the standing foot is ${out.toFixed(2)} m out of reach`);
    }
  }
});

test('a kerb in a foot\'s way: the foot is up before it, not thrown up it in one frame', () => {
  const chassis = CHASSIS[0];
  for (const kerb of [0.3, 0.55, 1]) {
    for (const at of [20.3, 20.9, 21.7, 22.6]) {
      const ground = (_e: number, n: number) => n > at ? kerb : 0;
      const body = { e: 0, n: 0, heading: 0, ve: 0, vn: chassis.speed };
      const gait = new Gait(chassis, body, ground);
      for (let i = 0; i < 60 * 8; i++) {
        const before = gait.feet.map(foot => foot.u);
        body.n += body.vn / 60;
        gait.update(1 / 60, body, ground);
        gait.feet.forEach((foot, k) => {
          const moved = Math.abs(foot.u - before[k]);
          // Thrown up the kerb as it met it, the foot moved 0.32, 0.53 and 0.90 m in one frame.
          assert.ok(moved < (kerb < 1 ? 0.3 : 0.45), `a ${kerb} m kerb at ${at}: a foot moved ${moved.toFixed(2)} m in one frame`);
          assert.ok(foot.u >= ground(foot.e, foot.n) - 1e-6, 'a foot in the kerb');
        });
      }
      assert.ok(Math.min(...gait.feet.map(foot => foot.u)) >= kerb - 1e-6, 'both feet up on the kerb');
    }
  }
});

test('the dinosaur over roofs of different heights: its hips ride up and down, they do not jump', () => {
  const c = scaleGaitChassis(DINO_CHASSIS, DINO_SCALE);
  // blocks 40 m square, 0, 6 and 12 m high; it winds across them at a walk
  const ground = (e: number, n: number) => [0, 6, 12, 6][Math.abs(Math.floor(e / 40) + Math.floor(n / 40)) % 4];
  const body = { e: 0, n: 0, heading: 0.3, ve: 0, vn: 0 };
  const gait = new Gait(c, body, ground, DINO_SCALE);
  let hips = gait.pelvis, altitude = ground(0, 0);
  for (let i = 0; i < 60 * 30; i++) {
    body.heading += 0.25 * Math.sin(i / 200) / 60;
    body.ve = Math.sin(body.heading) * DINO_CHASSIS.speed; body.vn = Math.cos(body.heading) * DINO_CHASSIS.speed;
    body.e += body.ve / 60; body.n += body.vn / 60;
    // the body's own height goes to its ground in a moment, as the game moves it
    altitude += (ground(body.e, body.n) - altitude) * (1 - Math.exp(-5 / 60));
    const before = gait.feet.map(foot => foot.u);
    gait.update(1 / 60, body, ground, 'walk', altitude);
    // (they jumped up to 4.4 m in a frame, and a foot 6.6 m)
    assert.ok(Math.abs(gait.pelvis - hips) < 0.9, `the hips jumped ${Math.abs(gait.pelvis - hips).toFixed(2)} m in one frame (${(i / 60).toFixed(2)} s)`);
    gait.feet.forEach((foot, k) => assert.ok(Math.abs(foot.u - before[k]) < 2, `a foot jumped ${Math.abs(foot.u - before[k]).toFixed(2)} m in one frame (${(i / 60).toFixed(2)} s)`));
    hips = gait.pelvis;
  }
});

test('shoved sideways in mid-stride, the feet do not cross', () => {
  const chassis = CHASSIS[0];
  const ground = () => 0;
  const body = { e: 0, n: 0, heading: 0, ve: 0, vn: chassis.speed };
  const gait = new Gait(chassis, body, ground);
  for (let i = 0; i < 60 * 10; i++) {
    // half a second of a 6 m/s shove to the right every two seconds
    body.ve = (i / 60 % 2) < 0.5 ? 6 : 0;
    body.e += body.ve / 60; body.n += body.vn / 60;
    gait.update(1 / 60, body, ground);
    assert.ok(gait.feet[1].e - gait.feet[0].e > 0.3, `the feet crossed: left ${gait.feet[0].e.toFixed(2)}, right ${gait.feet[1].e.toFixed(2)}`);
    assert.ok(outOfReach(gait, chassis, body) < 0.05, 'a standing foot is out of reach');
  }
});

test('the dinosaur running in bounds: leaving the ground, landing or losing its speed in the air throws neither hips nor feet in one frame', () => {
  const c = scaleGaitChassis(DINO_CHASSIS, DINO_SCALE);
  for (const city of [false, true]) {
    // flat ground, or roofs 0, 18 and 9 m high in 60 m blocks
    const roofs = (e: number, n: number) => city ? [0, 18, 0, 9][Math.abs(Math.floor(e / 60) + Math.floor(n / 60)) % 4] : 0;
    // a foot's ground as the game gives it: never more than a step under the body
    let altitude = 0;
    const ground = (e: number, n: number) => Math.max(roofs(e, n), altitude - 20);
    const body = { e: 0, n: 0, heading: 0.3, ve: 0, vn: 0 };
    const gait = new Gait(c, body, ground, DINO_SCALE);
    let hips = gait.pelvis, phase = 0, air = false;
    for (let i = 0; i < 60 * 26; i++) {
      const t = i / 60;
      // it runs up; twice it loses its speed (a house in its way), once of them in the air
      const speed = (t > 12 && t < 14) || (t > 22.2 && t < 23) ? 8 : Math.min(60, 20 + t * 8);
      body.ve = Math.sin(body.heading) * speed; body.vn = Math.cos(body.heading) * speed;
      body.e += body.ve / 60; body.n += body.vn / 60;
      const was = altitude;
      altitude += (roofs(body.e, body.n) - altitude) * (1 - Math.exp(-5 / 60));
      // a push off one foot, a bound through the air, down on the other
      phase += 1 / 60;
      if (air && phase > 0.4) { air = false; phase = 0; } else if (!air && phase > 0.11 && speed > 30) { air = true; phase = 0; }
      const before = gait.feet.map(foot => foot.u);
      gait.update(1 / 60, body, ground, air ? 'air' : 'walk', altitude);
      // (the hips, over what the body itself rose or fell: they went 1.8 m at a push off; a foot
      // 6 to 11 m, set down or hung under the body from the top of its swing in one frame)
      const hip = Math.abs(gait.pelvis - hips - (altitude - was));
      hips = gait.pelvis;
      assert.ok(hip < (city ? 2.2 : 0.6), `${city ? 'roofs' : 'flat'}: the hips went ${hip.toFixed(2)} m in one frame (${t.toFixed(2)} s)`);
      gait.feet.forEach((foot, k) => {
        const moved = Math.abs(foot.u - before[k]);
        assert.ok(moved < (city ? 7 : 3), `${city ? 'roofs' : 'flat'}: a foot went ${moved.toFixed(2)} m in one frame (${t.toFixed(2)} s)`);
      });
    }
  }
});

test('the dinosaur weaving along a roof\'s edge: a foot in the air does not change its mind between the roof and the street at the last moment', () => {
  const c = scaleGaitChassis(DINO_CHASSIS, DINO_SCALE);
  // houses 14 m tall east of the line it walks, a gap every other 90 m; a foot's ground as the
  // game gives it: a roof within a step over the body, never more than a step under it
  let altitude = 0;
  const roofs = (e: number, n: number) => e > 0 && Math.floor(n / 90) % 2 === 0 ? 14 : 0;
  const ground = (e: number, n: number) => {
    const roof = roofs(e, n);
    return Math.max(roof <= altitude + DINO_STEP_HEIGHT ? roof : 0, altitude - DINO_STEP_HEIGHT);
  };
  const body = { e: -3, n: 0, heading: 0, ve: 0, vn: 0 };
  const gait = new Gait(c, body, ground, DINO_SCALE);
  for (let i = 0; i < 60 * 40; i++) {
    body.heading = 0.45 * Math.sin(i / 60 * 1.1);
    body.ve = Math.sin(body.heading) * DINO_CHASSIS.speed; body.vn = Math.cos(body.heading) * DINO_CHASSIS.speed;
    body.e += body.ve / 60; body.n += body.vn / 60;
    altitude += (ground(body.e, body.n) - altitude) * (1 - Math.exp(-5 / 60));
    const before = gait.feet.map(foot => foot.u);
    gait.update(1 / 60, body, ground, 'walk', altitude);
    // (its landing moved from the roof to the street late in the swing, the foot went 4 m in a
    // frame here, and ten storeys in one in the city)
    gait.feet.forEach((foot, k) => assert.ok(Math.abs(foot.u - before[k]) < 3, `a foot went ${Math.abs(foot.u - before[k]).toFixed(2)} m in one frame (${(i / 60).toFixed(2)} s)`));
  }
});

test('a lizard on a wall never pitches the tail or the nose through the ground', () => {
  const halfTurn = Math.PI / 2;
  for (const clearance of [0, 0.2, 1, 2, 4, 6, 8, 10, 12, 30]) {
    for (const orientation of [1, -1] as const) {
      const pitch = lizardWallPitch(orientation, clearance, orientation * halfTurn);
      if (clearance >= 12) assert.ok(Math.abs(Math.abs(pitch) - halfTurn) < 0.02, `upright at ${clearance} m, got ${pitch}`);
      if (Math.abs(pitch) > 1e-3) assert.ok(lizardBodyDrop(pitch) <= clearance, `pitch ${pitch.toFixed(3)} drops ${lizardBodyDrop(pitch).toFixed(2)} m with ${clearance} m of room`);
      else assert.equal(pitch, 0);
    }
  }
});

test('backing down a wall, the lizard levels onto her feet instead of sinking', () => {
  // roof north of the edge, she faces north and reverses off the south face: tail down
  const edge: Position = [0, 0];
  const start = offsetPosition(edge, 0, 1.15) as Position;
  const world = {
    ground: () => 0,
    roof: (point: Position) => point[1] >= 0 ? 30 : null,
    wall: () => ({ point: edge, altitude: 29, normal: [0, 0, -1] as const }),
  };
  const spider = new Spider();
  const body = new VehicleController(start, 0);
  let altitude = 30;
  let climbed = false;
  let steepLow = 0;
  for (let i = 0; i < 60 * 12; i++) {
    altitude = spider.step(1 / 60, body, altitude, new Set(['KeyS']), world, true);
    if (spider.climbing) climbed = true;
    if (spider.pitch > 0.05) {
      const drop = lizardBodyDrop(spider.pitch);
      assert.ok(drop <= altitude + 0.05, `tail ${drop.toFixed(2)} m below the root at ${altitude.toFixed(2)} m`);
      if (altitude < 6 && spider.pitch > 1) steepLow = Math.max(steepLow, spider.pitch);
    }
  }
  assert.ok(climbed, 'she never took the wall');
  assert.equal(spider.climbing, false);
  assert.ok(altitude < 0.35, `left the wall at ${altitude.toFixed(2)} m`);
  assert.ok(Math.abs(spider.pitch) < 0.05);
  assert.equal(steepLow, 0, 'she was still upright with the tail in the street');
});
