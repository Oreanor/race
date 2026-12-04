import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Gait, scaleGaitChassis, solveTwoBone } from '../src/game/mech/legIK.ts';
import { DINO_CHASSIS, DINO_SCALE } from '../src/game/mech/MechSpec.ts';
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

test('the gait plants a foot and keeps it still until it steps, and keeps up up a slope', () => {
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
  // ~44 m in 8 s: a good few steps, both feet taking turns
  assert.ok(steps > 12, `only ${steps} steps`);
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
  const build = resolveLoadout({ chassis: 'nope', arms: 'hmg' });
  assert.equal(build.chassis.id, DEFAULT_LOADOUT.chassis);
  assert.equal(build.arms.id, 'hmg');
  assert.equal(build.shoulders.id, DEFAULT_LOADOUT.shoulders);
  // one paint for all the armour: a real colour is kept, anything else is the stock one
  assert.equal(resolveLoadout({ paint: '#AA3311' }).paint, '#aa3311');
  assert.equal(resolveLoadout({ paint: 'red' }).paint, DEFAULT_LOADOUT.paint);
});

test('the arm selector cycles through both jets and flame outdamages the machine gun in reach', () => {
  let mode = nextMechArmMode('mg');
  assert.equal(mode, 'laser');
  mode = nextMechArmMode(mode);
  assert.equal(mode, 'flame');
  mode = nextMechArmMode(mode);
  assert.equal(mode, 'water');
  assert.equal(nextMechArmMode(mode), 'mg');
  const gun = resolveLoadout({ arms: 'mg' }).arms;
  const flame = resolveLoadout({ arms: 'flame' }).arms;
  const water = resolveLoadout({ arms: 'water' }).arms;
  assert.equal(MECH_FLAME_RANGE, 40);
  assert.ok(2 * flame.damage / mechShotInterval(flame) > gun.damage / mechShotInterval(gun));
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
  // in the air too, without the jets
  const flying = new VehicleController([0, 0], 0);
  for (let i = 0; i < 60; i++) flying.walk(1 / 60, new Set(['KeyA']), 5, 1.1, 3, 9, true);
  assert.equal(flying.heading, 0);
  assert.ok(flying.position[0] * M < -2, 'slid left');
  // walking: D turns it
  const walking = new VehicleController([0, 0], 0);
  for (let i = 0; i < 60; i++) walking.walk(1 / 60, new Set(['KeyW', 'KeyD']), 5, 1.1, 3, 9);
  assert.ok(walking.heading > 0.5, 'turned right');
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
  const { WORM_LENGTH, WORM_SPEED } = await import('../src/game/mech/MechSpec.ts');
  const origin: [number, number] = [-8.4, 40.2];
  const car = new VehicleController(origin, 0);
  const drive = new WormDrive();
  const body = new WormBody();
  const crawl = (seconds: number, keys: string[]) => {
    for (let i = 0; i < seconds * 60; i++) {
      drive.step(1 / 60, car, new Set(keys));
      body.follow(1 / 60, car.position, car.heading, 0, drive.under, drive.seq, car.speed, drive.peek, drive.archSeq);
    }
  };
  crawl(3, ['KeyW']);
  assert.ok(Math.abs(car.speed - WORM_SPEED) < 0.5, `crawls at one pace: ${car.speed}`);
  // every ring rests on the ground: its middle a little under its radius up, nothing in the air
  let rings = body.pose(car.position, 0, car.heading, 0);
  assert.equal(rings.length, WORM_RINGS.length);
  for (const [i, ring] of rings.entries()) assert.ok(Math.abs(ring.u - ring.radius * 0.9) < 0.05, `ring ${i} at ${ring.u}`);
  // it runs about its length back from the head
  const tail = rings[rings.length - 1];
  assert.ok(Math.abs(Math.hypot(tail.e, tail.n) - WORM_LENGTH) < 4, `tail ${Math.hypot(tail.e, tail.n)} m back`);
  // turning: the tail is still on the old line while the head has swung round
  crawl(2.5, ['KeyW', 'KeyD']);
  rings = body.pose(car.position, 0, car.heading, 0);
  const tailDir = Math.atan2(rings[rings.length - 1].dir.e, rings[rings.length - 1].dir.n);
  assert.ok(Math.abs(Math.atan2(Math.sin(car.heading - tailDir), Math.cos(car.heading - tailDir))) > 0.3, 'the body bends round the turn');
  // LMB: in it goes, and it keeps crawling until all of it is under
  assert.ok(drive.dive(car));
  crawl(0.2, []);
  assert.ok(drive.passing);
  crawl(4, []);
  rings = body.pose(car.position, 0, car.heading, 0);
  assert.ok(rings.every(ring => ring.depth > 0.95 && ring.u < -5), 'all of it underground');
  // and out again: the head first, the rest after it through the same hole
  assert.ok(drive.surface(car));
  crawl(0.9, []);
  rings = body.pose(car.position, 0, car.heading, 0);
  assert.ok(rings[0].depth < 0.05 && rings[rings.length - 1].depth > 0.9, 'head out, tail still under');
  crawl(5, []);
  rings = body.pose(car.position, 0, car.heading, 0);
  assert.ok(rings.every(ring => ring.depth < 0.01), 'all of it out');
  // up on its tail, LMB: the column topples over and its jaws slam the ground, somewhere across the fan ahead, then back up
  {
    crawl(1, ['KeyS']);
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
  // S: up on its tail, and it stands still
  const at = [...car.position];
  crawl(1, ['KeyS', 'KeyW']);
  assert.equal(drive.rear, 1);
  const { metersBetween } = await import('../src/game/meters.ts');
  assert.ok(metersBetween(car.position, at as [number, number]) < 2.5, `it stops to rear: ${metersBetween(car.position, at as [number, number])} ${drive.passing}`);
  rings = body.pose(car.position, 0, car.heading, 1);
  assert.ok(rings[0].u > 20, `head held high: ${rings[0].u}`);
  assert.ok(Math.abs(rings[rings.length - 1].u - rings[rings.length - 1].radius * 0.9) < 0.05, 'tail on the ground');
  // under the ground, S: up half way out of the hole and still; S again: back down; S, then W: right out
  crawl(1.5, []);
  assert.ok(drive.dive(car));
  crawl(4, []);
  crawl(0.1, ['KeyS']);
  crawl(1, []);
  assert.equal(drive.peek, 1);
  assert.equal(car.speed, 0);
  rings = body.pose(car.position, 0, car.heading, 0, drive.peek);
  assert.ok(rings[0].u > 12 && rings[0].depth < 0.05, `the front stands up out of the hole: ${rings[0].u}`);
  assert.ok(rings[rings.length - 1].depth > 0.9, 'the tail stays under');
  crawl(0.1, ['KeyS']);
  crawl(1, []);
  assert.ok(drive.under && drive.peek < 0.01, 'S again: back down under');
  // crawling on under with W held, S still stops it half way: only a fresh W takes it out
  crawl(1, ['KeyW']);
  crawl(1, ['KeyW', 'KeyS']);
  assert.ok(drive.under && drive.peek === 1, 'W held from crawling does not pull it out');
  crawl(0.1, []);
  crawl(0.1, ['KeyS']);
  crawl(1, []);
  assert.ok(drive.under && drive.peek < 0.01, 'and S takes it down again');
  crawl(0.1, ['KeyS']);
  crawl(1, []);
  crawl(0.1, ['KeyW']);
  assert.ok(!drive.under, 'W pulls it out');
  crawl(4, []);
  rings = body.pose(car.position, 0, car.heading, 0, drive.peek);
  assert.ok(rings.every(ring => ring.depth < 0.01), 'all of it out of the hole');
  // half way up, LMB: over in an arch into the ground ahead, all of it through, then under the ground on from there
  crawl(1, []);
  assert.ok(drive.dive(car));
  crawl(4, []);
  crawl(0.1, ['KeyS']);
  crawl(1, []);
  const hole = [...car.position] as [number, number];
  assert.ok(drive.archDive(car));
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

test('planes and tanks are not sold; a fighter bought before that stays in the garage', async () => {
  const { dealershipCars, isShopCar, ownedVehicles } = await import('../src/config/vehicle.config.ts');
  const { keepFormerShopBuys } = await import('../src/game/save.ts');
  const { FIGHTER_ID } = await import('../src/game/Fighter.ts');
  const { BATTLE_TANK_ID } = await import('../src/game/mech/MechSpec.ts');
  assert.ok(!isShopCar(FIGHTER_ID) && !isShopCar(BATTLE_TANK_ID));
  assert.ok(!dealershipCars.some((car) => car.id === FIGHTER_ID || car.id === BATTLE_TANK_ID));
  // not earned yet: a bare garage entry is not enough
  assert.ok(!ownedVehicles([FIGHTER_ID], [], false).includes(FIGHTER_ID));
  const save = keepFormerShopBuys({ money: 0, fuel: 1, carId: '15', position: [0, 0], heading: 0,
    place: { name: '', country: '', coords: [0, 0] }, garage: ['15', FIGHTER_ID] });
  assert.deepEqual(save.earnedTransport, [FIGHTER_ID]);
  assert.ok(ownedVehicles(save.garage!, save.earnedTransport!, false).includes(FIGHTER_ID));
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
  assert.ok(sag < 1, `the body sank ${sag} m`);
  assert.ok(behind < 3, `both feet fell ${behind} m behind`);
});
