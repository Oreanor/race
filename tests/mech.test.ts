import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Gait, solveTwoBone } from '../src/game/mech/legIK.ts';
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
