import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { MechRig } = await import('../src/rendering/mech/MechRig.ts');
const { buildDinoMech } = await import('../src/rendering/mech/mechModel.ts');
const { SpiderRig, buildSpider } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
const { buildLizard } = await import('../src/rendering/vehicleLayer/lizardModel.ts');
const { WormRig, buildWorm } = await import('../src/rendering/vehicleLayer/wormModel.ts');

const HERE = [-9.14, 38.71];

/** The lock's point is on the body (as the rockets hit it), off the ground, and a rocket flown at it from any side hits. */
function onBody(name, rig, heading) {
  const aim = rig.aimPoint(heading);
  assert.ok(aim, `${name}: no aim`);
  assert.ok(rig.hitDistance(aim, heading) < 1e-6, `${name}: aim ${JSON.stringify(aim)} is ${rig.hitDistance(aim, heading).toFixed(2)} m off the body`);
  assert.ok(aim.u > 0.1, `${name}: aim on the ground or under it (${aim.u.toFixed(2)} m up)`);
  for (let a = 0; a < 8; a++) {
    const bearing = a * Math.PI / 4, back = 200;
    const origin = { e: aim.e + Math.sin(bearing) * back, n: aim.n + Math.cos(bearing) * back, u: aim.u + 40 };
    const length = Math.hypot(aim.e - origin.e, aim.n - origin.n, aim.u - origin.u);
    const dir = { e: (aim.e - origin.e) / length, n: (aim.n - origin.n) / length, u: (aim.u - origin.u) / length };
    const hit = rig.hitRay(origin, dir, heading, 0, length + 0.01, 0);
    assert.ok(hit != null, `${name}: a rocket from bearing ${a * 45}° at its aim misses`);
  }
  return aim;
}

test('the rockets lock on a beast or a mech at its body, not at its spot on the ground', () => {
  for (const heading of [0, 1.1, -2.4]) {
    onBody('dino', new MechRig(buildDinoMech('#637585')), heading);
    onBody('dragon', new SpiderRig(buildDragon()), heading);
    onBody('lizard', new SpiderRig(buildLizard()), heading);
    onBody('spider', new SpiderRig(buildSpider('#556070')), heading);
  }
});

const { offsetPosition } = await import('../src/game/VehicleController.ts');

test('a worm on the ground or up on its tail is locked on at its body', () => {
  for (const [name, motion] of [['crawling', {}], ['reared', { rear: 1 }]]) {
    const rig = new WormRig(buildWorm());
    rig.body.ground = () => 0;
    rig.update(0, HERE, 0.7, 0, { under: false, seq: 0 });
    for (let i = 0; i < 120; i++) rig.update(1 / 60, HERE, 0.7, 0, motion);
    onBody(`worm ${name}`, rig, 0.7);
  }
});

test('a worm going down its hole is locked on where it is still out, not at its head under the ground', () => {
  const rig = new WormRig(buildWorm());
  rig.body.ground = () => 0;
  const heading = 0.7;
  let at = HERE, checked = 0;
  rig.update(0, at, heading, 0, { under: false, seq: 0 });
  for (let i = 0; i < 60 * 30; i++) {
    const under = i > 60;
    at = offsetPosition(at, Math.sin(heading) * 0.2, Math.cos(heading) * 0.2);
    rig.update(1 / 60, at, heading, 0, { under, seq: under ? 1 : 0, speed: 12 });
    if (i % 30) continue;
    if (!rig.aimPoint(heading)) {
      // all of it down the hole: nothing out to lock on
      assert.ok(rig.rings.every(ring => ring.depth > 0.6 || ring.u + ring.radius < 0.5), `worm ${(i / 60).toFixed(1)} s down: out, but no aim`);
      continue;
    }
    onBody(`worm ${(i / 60).toFixed(1)} s down`, rig, heading);
    if (rig.rings[0].depth > 0.6) checked++;
  }
  assert.ok(checked > 5, 'the head never went under');
});
