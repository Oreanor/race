import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { WHEEL_TRIANGLES, wheelFinishKey, wheelGeometry, wheelMaterials } from '../src/rendering/vehicleLayer/wheel/wheelModel.ts';
import { defaultWheelStyle, finishes, rimKinds, type WheelStyle } from '../src/rendering/vehicleLayer/wheel/wheelStyle.ts';
import { stylePresets } from '../src/app/wheels/stylePresets.ts';

/** What every wheel must be, whatever its style: a unit wheel about z, whole, lit from outside, on black rubber. */
function check(style: WheelStyle, width: number, what: string) {
  const geometry = wheelGeometry(style, width);
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), color = geometry.getAttribute('color');
  assert.equal(position.count % 3, 0, what);
  assert.equal(normal.count, position.count, what);
  assert.equal(color.count, position.count, what);
  // a car has four and a street has many cars
  assert.ok(position.count / 3 <= WHEEL_TRIANGLES, `${what}: ${position.count / 3} triangles`);

  let reach = 0, deep = 0;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    assert.ok(Number.isFinite(x + y + z), `${what}: a corner is nowhere`);
    reach = Math.max(reach, Math.hypot(x, y));
    deep = Math.max(deep, Math.abs(z));
    const length = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
    assert.ok(Math.abs(length - 1) < 1e-3, `${what}: a normal ${length} long`);
  }
  assert.ok(Math.abs(reach - 1) < 0.01, `${what}: the tyre is ${reach} of a radius`);
  assert.ok(deep <= width / 2 + 0.2, `${what}: reaches ${deep} along the axle, the tyre is ${width} wide`);

  // the groups are the materials, in order, and between them every corner
  const materials = wheelMaterials(style);
  // the rubber's, and one for each finish of the disc, the lip and the cap
  assert.equal(materials.length, 1 + new Set([style.finish, style.lip ? style.lipFinish : style.finish, style.capFinish]).size);
  assert.equal(geometry.groups.length, new Set(geometry.groups.map(group => group.materialIndex)).size, `${what}: one group a material`);
  let next = 0;
  for (const group of geometry.groups) {
    assert.equal(group.start, next, what);
    assert.ok(group.materialIndex !== undefined && group.materialIndex < materials.length, what);
    next += group.count;
  }
  assert.equal(next, position.count, what);
  for (const material of materials) material.dispose();

  // rubber first, and black: no colour of the style's reaches the tread
  const rubber = geometry.groups[0];
  assert.equal(rubber.materialIndex, 0);
  for (let i = rubber.start; i < rubber.start + rubber.count; i++) {
    const r = color.getX(i), g = color.getY(i), b = color.getZ(i);
    if (style.band && r > 0.2) continue; // a whitewall's band
    // the plate behind the disc shares the rubber's material: a fixed blue-black, no colour of the style's
    if (Math.abs(r - 0.045) < 1e-4 && Math.abs(g - 0.047) < 1e-4 && Math.abs(b - 0.05) < 1e-4) continue;
    assert.ok(r < 0.03 && Math.abs(r - g) < 1e-4 && Math.abs(g - b) < 1e-4, `${what}: rubber of colour ${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)}`);
  }
  geometry.dispose();
}

test('a wheel of every kind is a whole unit wheel on black rubber', () => {
  for (const { kind } of rimKinds) {
    for (const width of [0.35, 0.7, 1.3]) check({ ...defaultWheelStyle, kind }, width, `${kind}, ${width} wide`);
    // the ends of what the panel lets through
    check({ ...defaultWheelStyle, kind, count: kind === 'disc' ? 0 : 3, rim: 0.4, spoke: 0.1, taper: -1, hub: 0.1, lugs: 0, inset: 0, dish: 0, cone: -0.1 }, 0.6, `${kind}, least`);
    check({ ...defaultWheelStyle, kind, count: 40, rim: 0.9, spoke: 1, taper: 1, hub: 0.97, lugs: 8, inset: 0.4, dish: 0.5, cone: 0.15, lip: '#ff0000', band: { from: 0.5, to: 0.9, color: '#ffffff' } }, 0.6, `${kind}, most`);
  }
});

test('the tyre does not take a colour: a red style still has black rubber', () => {
  check({ ...defaultWheelStyle, metal: '#ff0000', cap: '#00ff00', lip: '#0000ff' }, 0.7, 'a loud style');
  assert.ok(!('tyre' in defaultWheelStyle));
});

test('materials are told apart by finish alone', () => {
  const chrome = { ...defaultWheelStyle, finish: 'chrome' as const };
  assert.equal(wheelFinishKey(chrome), wheelFinishKey({ ...chrome, metal: '#123456', count: 9 }));
  assert.notEqual(wheelFinishKey(chrome), wheelFinishKey({ ...chrome, finish: 'matte' }));
  // the lip's finish counts only when the lip has a colour of its own
  assert.equal(wheelFinishKey({ ...chrome, lipFinish: 'matte' }), wheelFinishKey(chrome));
  assert.notEqual(wheelFinishKey({ ...chrome, lip: '#ffffff', lipFinish: 'matte' }), wheelFinishKey(chrome));
  // chrome reflects everything and keeps none of its own colour; paint keeps all of it
  const mirror = (finish: WheelStyle['finish']) => {
    const materials = wheelMaterials({ ...defaultWheelStyle, finish });
    const amount = (materials[1].userData.metalMirror as { value: number }).value;
    for (const material of materials) material.dispose();
    return amount;
  };
  assert.equal(mirror('chrome'), 1);
  assert.equal(mirror('paint'), 0);
  assert.ok(mirror('polished') > mirror('satin'));
});

test('every car model has a wheel of its own, and every such wheel is sound', () => {
  const models = fs.readdirSync(new URL('../public/models/', import.meta.url)).filter(file => file.endsWith('.glb')).map(file => file.slice(0, -4));
  const kinds = new Set(rimKinds.map(entry => entry.kind)), known = new Set(finishes.map(entry => entry.finish));
  for (const model of models) assert.ok(stylePresets[model], `${model} has no wheel in stylePresets.ts`);
  for (const [model, preset] of Object.entries(stylePresets)) {
    assert.ok(models.includes(model), `stylePresets.ts has a wheel for ${model}, which is no model`);
    const style: WheelStyle = { ...defaultWheelStyle, ...preset };
    assert.ok(kinds.has(style.kind), `${model}: ${style.kind}`);
    for (const finish of [style.finish, style.lipFinish, style.capFinish]) assert.ok(known.has(finish), `${model}: ${finish}`);
    for (const hex of [style.metal, style.cap, style.lip, style.band?.color]) if (hex != null) assert.match(hex, /^#[0-9a-f]{6}$/, model);
    assert.ok(style.rim >= 0.4 && style.rim <= 0.9, `${model}: rim ${style.rim}`);
    if (style.band) assert.ok(style.band.from < style.band.to && style.band.to <= 1, `${model}: band`);
    check(style, 0.7, model);
  }
});

// ── in the game ───────────────────────────────────────────────────────────────────────

test('wheels roll as far as the car goes and the front ones turn into the bend', async () => {
  const THREE = await import('three');
  const { rollWheels, wheeledModel } = await import('../src/rendering/vehicleLayer/wheel/carWheels.ts');
  assert.equal(wheeledModel('/models/golf-mk2.glb'), 'golf-mk2');
  assert.equal(wheeledModel('/models/lod/golf-mk2.glb'), null, 'only the detailed model has rotating wheels');
  assert.equal(wheeledModel('/models/no-such-car.glb'), null);

  const holder = new THREE.Group(), model = new THREE.Group();
  holder.add(model);
  model.userData.wheelbase = 2.5;
  const wheels = [0, 1, 2, 3].map((k) => {
    const steer = new THREE.Group(), spin = new THREE.Group();
    spin.userData.wheel = { side: k % 2 ? -1 : 1, axle: k >> 1, radius: 0.3 };
    steer.add(spin);
    model.add(steer);
    return { steer, spin };
  });
  const drive = (seconds: number, speed: number, yawRate: number, hint = 0, from = 0) => {
    let heading = from;
    for (let t = 0; t < seconds; t += 1 / 60) { heading += yawRate / 60; rollWheels(holder, speed, heading, 1 / 60, hint); }
    return heading;
  };
  // straight on: 3 m is 10 radians of a 0.3 m wheel, the two sides turning opposite ways about their own axes
  let heading = drive(0.3, 10, 0);
  assert.ok(Math.abs(wheels[0].spin.rotation.z - (10 % (2 * Math.PI))) < 0.4);
  assert.ok(Math.abs(wheels[0].spin.rotation.z + wheels[1].spin.rotation.z) < 1e-9);
  assert.ok(Math.abs(wheels[0].steer.rotation.y) < 1e-6);
  // a bend to the right (heading grows clockwise): front wheels to the right, rear ones straight
  heading = drive(1, 10, 0.5, 0, heading);
  const bend = wheels[0].steer.rotation.y;
  assert.ok(bend < -0.08 && bend > -0.3, `front wheels at ${bend}`);
  assert.equal(wheels[1].steer.rotation.y, bend);
  assert.equal(wheels[2].steer.rotation.y, 0);
  // backing out of the same bend the wheels point the other way
  heading = drive(1, -10, 0.5, 0, heading);
  assert.ok(wheels[0].steer.rotation.y > 0.08);
  // standing still, the driver's hand shows; let go, they come back
  drive(1, 0, 0, 1, heading);
  assert.ok(wheels[0].steer.rotation.y < -0.4);
  drive(1, 0, 0, 0, heading);
  assert.ok(Math.abs(wheels[0].steer.rotation.y) < 0.01);
  // a spin on the spot does not wring the wheels round
  drive(0.5, 1, 30, 0, heading);
  assert.ok(Math.abs(wheels[0].steer.rotation.y) <= 0.6 + 1e-9);
});
