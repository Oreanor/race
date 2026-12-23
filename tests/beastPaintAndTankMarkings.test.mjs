import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';

const { garagePaint } = await import('../src/rendering/vehicleLayer/garagePaint.ts');

/** Where on the model a point (u, v) of a marking lies, and which way it faces there: one a marking. */
function printedAt(geometry, matrix, u = 0.5, v0 = 0.5) {
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), mark = geometry.getAttribute('aMark');
  const index = geometry.getIndex(), out = [];
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    const v = [i, i + 1, i + 2].map(k => index ? index.getX(k) : k);
    const [a, b, c] = v.map(k => [mark.getX(k) - u, mark.getY(k) - v0]);
    const cross = (p, q) => p[0] * q[1] - p[1] * q[0], area = cross([b[0] - a[0], b[1] - a[1]], [c[0] - a[0], c[1] - a[1]]);
    if (!area) continue;
    const w = [cross(b, c) / area, cross(c, a) / area, cross(a, b) / area];
    if (w.some(one => one < 0)) continue;
    const p = new Vector3(), n = new Vector3(), one = new Vector3();
    v.forEach((k, j) => { p.addScaledVector(one.fromBufferAttribute(position, k), w[j]); n.addScaledVector(one.fromBufferAttribute(normal, k), w[j]); });
    if (matrix) p.applyMatrix4(matrix);
    n.normalize();
    out.push({ x: p.x, y: p.y, z: p.z, nx: n.x, ny: n.y });
  }
  return out;
}

test('every beast has three paints: its hull, a second main colour and its stripes, each one shared Color', async () => {
  const { buildDinoMech } = await import('../src/rendering/mech/mechModel.ts');
  const { buildLizard } = await import('../src/rendering/vehicleLayer/lizardModel.ts');
  const { buildWorm } = await import('../src/rendering/vehicleLayer/wormModel.ts');
  const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
  const { buildSpider } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
  for (const [name, model] of [['t-rex', buildDinoMech('#4f5c2e')], ['lizard', buildLizard()], ['worm', buildWorm()],
    ['dragon', buildDragon()], ['spider', buildSpider('#5b5e63')]]) {
    const paint = garagePaint(model.root);
    assert.ok(paint?.tones, `${name} registers its paints`);
    const { color, tones: { under, stripe } } = paint;
    assert.ok(color !== under.color && under.color !== stripe.color && color !== stripe.color, `${name}: three paints`);
    // repainting one Color repaints every material wearing it
    const wearing = (c) => {
      const found = new Set();
      model.root.traverse(o => { for (const m of [o.material ?? []].flat()) if (m.color === c) found.add(m); });
      return found.size;
    };
    for (const [part, c] of [['hull', color], ['second colour', under.color], ['stripes', stripe.color]]) {
      assert.ok(wearing(c) > 0, `${name}: some part wears the ${part}`);
    }
  }
});

test('the battle tank wears its army marking on both faces of its turret; its colours stay its own', async () => {
  const { loadBattleTankParts, buildBattleTank } = await import('../src/rendering/mech/battleTankModel.ts');
  const data = readFileSync(new URL('../public/models/mech/battle-tank.glb', import.meta.url));
  await loadBattleTankParts(async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  const tank = buildBattleTank('#4f5c2e');
  const paint = garagePaint(tank.root);
  assert.ok(paint?.fixed && paint.insignia?.army);
  let turret, others = 0;
  tank.root.traverse(o => { if (o.isMesh && o.name === 'turret') turret = o; else if (o.geometry?.type === 'PlaneGeometry') others++; });
  assert.equal(others, 0, 'nothing laid over the model: the marking is in its paint');
  // on the turret's wall, not up among its antennas, facing out: the joints between its plates may cut it, no more
  for (const side of [-1, 1]) {
    let shown = 0;
    for (let i = 0; i < 100; i++) {
      const at = printedAt(turret.geometry, undefined, 0.055 + (i % 10) * 0.099, 0.055 + Math.floor(i / 10) * 0.099);
      if (at.some(({ x, y, nx }) => x * side > 1 && nx * side > 0.9 && y > 0.1 && y < 0.9)) shown++;
    }
    assert.ok(shown > 85, `side ${side}: ${shown}% of the marking on the wall`);
  }
  const second = buildBattleTank('#4f5c2e');
  let same;
  second.root.traverse(o => { if (o.isMesh && o.name === 'turret') same = o.geometry === turret.geometry; });
  assert.ok(same, 'printed once for all tanks');
  // the opening film draws a crowd of them, each merged into one mesh: all its parts have the same attributes
  const { WalkerSurface } = await import('../src/rendering/mech/walkerSurface.ts');
  const merged = WalkerSurface.create(second.root);
  assert.ok(merged?.geometry.hasAttribute('aMark'));
  merged.release();
});

test('the jet wears its marking in its paint: both wings above and below, both fins outside', async () => {
  const { buildFighter } = await import('../src/rendering/vehicleLayer/fighterModel.ts');
  const jet = buildFighter('#8d9eae'), wingman = buildFighter('#445566');
  jet.updateMatrixWorld(true);
  const panels = (model) => model.userData.airframe.children.filter(o => o.geometry?.hasAttribute('aMark'));
  assert.ok(panels(jet).length > 0);
  assert.deepEqual(panels(jet).map(o => o.geometry), panels(wingman).map(o => o.geometry), 'one set of shapes for all jets');
  const at = panels(jet).flatMap(o => printedAt(o.geometry, o.matrixWorld));
  for (const side of [-1, 1]) {
    const wing = at.filter(p => Math.sign(p.x) === side && Math.abs(p.ny) > 0.8);
    assert.ok(wing.some(p => p.ny > 0) && wing.some(p => p.ny < 0), 'over and under the wing');
    assert.ok(at.some(p => Math.sign(p.x) === side && p.nx * side > 0.8 && p.y > 2.2), 'the fin outside');
  }
  assert.ok(at.every(p => Math.abs(p.nx) < 0.8 || p.nx * p.x > 0), 'nothing on the inner faces of the fins');
});
