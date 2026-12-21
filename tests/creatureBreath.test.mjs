import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

const { buildDinoMech } = await import('../src/rendering/mech/mechModel.ts');
const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
const { WorldParticles } = await import('../src/rendering/effects/WorldParticles.ts');
const { DRAGON_SCALE, dragonBreathGlance } = await import('../src/game/mech/MechSpec.ts');
const { SpiderRig } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
const { offsetMeters } = await import('../src/game/meters.ts');

test('a sweeping dragon keeps three separate rays lined up with its jaws', () => {
  const dragon = buildDragon();
  const rig = new SpiderRig(dragon), here = [0, 0];
  const floor = position => ({ position, altitude: 0, normal: new THREE.Vector3(0, 1, 0) });
  dragon.breathe(true);
  for (let frame = 0; frame < 110; frame++) {
    const time = (frame + 1) / 24;
    const aim = new THREE.Vector3(Math.sin(time * 1.4) * 55, 0, 190).divideScalar(DRAGON_SCALE);
    const position = offsetMeters(here, -aim.x * DRAGON_SCALE, aim.z * DRAGON_SCALE);
    rig.update(1 / 24, here, 0, 0, 0, floor, { position, altitude: 0 });
    if (frame < 20) continue;
    const left = new THREE.Vector3(aim.z, 0, -aim.x).normalize();
    const hits = [];
    for (const [index, head] of dragon.heads.entries()) {
      const { side, up } = dragonBreathGlance(head.side, index, time);
      const hit = aim.clone().addScaledVector(left, side / DRAGON_SCALE);
      hit.y += up / DRAGON_SCALE;
      const local = part => dragon.root.worldToLocal(part.getWorldPosition(new THREE.Vector3()));
      const from = local(head.mouth);
      const forward = from.clone().sub(local(head.throat)).normalize();
      assert.ok(forward.dot(hit.sub(from).normalize()) > .995, 'the fire leaves along the open jaw');
      hits.push(side);
    }
    assert.ok(Math.abs(hits[0] - hits[2]) > 110 && Math.abs(hits[1]) < 3);
  }
});

test('fire in flight follows a turning mouth and leaves the other jets alone', t => {
  const scene = new THREE.Scene(), fx = new WorldParticles(scene);
  t.after(() => fx.dispose());
  const here = [0, 0], mouth = {}, other = {};
  const jet = (key, e, de, dn, now) => fx.flameJet(here, { e, n: 0, u: 12 },
    { e: e + de, n: dn, u: 12 }, now, .05, 200, 1, 1, undefined, undefined, key);
  for (let now = 0; now <= 300; now += 50) {
    jet(mouth, 0, 0, 180, now);
    jet(other, 80, 0, 180, now);
  }
  jet(mouth, 3, 180, 0, 350);
  fx.update(360, .05, here, 0, new THREE.Vector3(0, 5, -12));
  const glow = scene.children[1].geometry, pos = glow.getAttribute('iPos');
  const points = Array.from({ length: glow.instanceCount }, (_, i) => [Math.abs(pos.getX(i)), pos.getZ(i)]);
  assert.ok(points.some(([x,z]) => x > 45 && Math.abs(z) < 2));
  assert.ok(points.some(([x,z]) => x > 78 && z > 45));
  assert.ok(points.every(([x,z]) => x > 78 || Math.abs(z) < 2));
});

test('breathing opens both jaws around the same axis without moving the hinge or the gameplay marker', () => {
  const dino = buildDinoMech('#637585');
  const dragon = buildDragon();
  const point = node => node.getWorldPosition(new THREE.Vector3());
  const forward = node => node.getWorldDirection(new THREE.Vector3());
  for (const { jaw, head, mouth, throat, setJaw } of [
    { ...dino.dino, mouth: dino.mgMuzzles[0], throat: dino.mgMuzzles[0] }, ...dragon.heads,
  ]) {
    head.rotation.set(.32, -.81, .14);
    const hinge = point(jaw), reference = point(mouth);
    const scale = head.getWorldScale(new THREE.Vector3()).z;
    const axis = forward(mouth);
    if (mouth !== throat) {
      const feed = reference.clone().sub(point(throat));
      assert.ok(feed.length() > 1.8 * scale && feed.normalize().dot(axis) > .99999);
    }
    for (const angle of [.36, .42, .57, .77, .48]) {
      setJaw(angle);
      assert.ok(hinge.distanceTo(point(jaw)) < 1e-6);
      assert.ok(reference.distanceTo(point(mouth)) < 1e-6);
      assert.ok(axis.dot(forward(mouth)) > .99999);
      const bisector = forward(jaw).add(forward(jaw.parent)).normalize();
      const depth = throat === mouth ? 1.94 : 2.4;
      const gap = point(jaw).addScaledVector(bisector, scale * depth);
      assert.ok(new THREE.Ray(point(throat), axis).distanceToPoint(gap) / scale < .05);
    }
  }
});

test('all three dragon mouths have a solid, recessed throat that closes with the jaws', () => {
  const { heads } = buildDragon();
  const cores = new Set();
  for (const { head, setJaw, mouth } of heads) {
    const gullet = head.getObjectByName('dragon-gullet');
    const core = gullet.children.find(part => part.material.vertexColors);
    cores.add(core.geometry);
    const p = core.geometry.getAttribute('position');
    const depths = new Set(Array.from({ length: p.count }, (_, i) => p.getZ(i).toFixed(3)));
    assert.ok(depths.size >= 5, 'sculpted depth at the back of the mouth');
    setJaw(.04);
    const closed = gullet.scale.y;
    for (const angle of [.36, .48, .77]) {
      setJaw(angle);
      assert.ok(gullet.scale.y > 4 * closed);
      head.updateWorldMatrix(true, true);
      const axis = mouth.getWorldDirection(new THREE.Vector3()).negate();
      for (const x of [-.26, 0, .26]) {
        const eye = mouth.localToWorld(new THREE.Vector3(x, 0, 0));
        assert.ok(new THREE.Raycaster(eye, axis).intersectObject(gullet).length, 'no sky visible through the hinge');
      }
    }
  }
  assert.equal(cores.size, 1, 'all heads share the detail geometry');
});

test('the first breath lights up in the mouth, with the same arrival time on a long shot', t => {
  const scene = new THREE.Scene(), fx = new WorldParticles(scene);
  t.after(() => fx.dispose());
  const from = { e: 0, n: 24, u: 12 }, to = { ...from, n: 744 }, here = [0, 0];
  const eye = new THREE.Vector3(1, 5, -12);
  const marker = { ...from, n: 0 };
  const time = fx.flameJet(here, from, to, 1000, 1 / 60, 360, .2, 28, undefined, marker);
  assert.equal(time, 3000);
  const glow = scene.children[1].geometry;
  const pos = glow.getAttribute('iPos'), color = glow.getAttribute('iColor');
  const inside = () => Array.from({ length: glow.instanceCount }, (_, i) => i).filter(i => pos.getZ(i) < 24);
  fx.update(1010, 1 / 60, here, 0, eye);
  assert.equal(inside().length, 2);
  assert.ok(inside().every(i => pos.getZ(i) > 0 && color.getW(i) > .4));
  assert.ok(Array.from({ length: glow.instanceCount }, (_, i) => i)
    .some(i => pos.getZ(i) > 24 && pos.getZ(i) < 32 && color.getW(i) > .9));
  fx.update(1033, 1 / 60, here, 0, eye);
  assert.equal(inside().length, 0, 'old pose does not leave a stationary trail');
});
