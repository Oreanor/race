import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { garagePaint } = await import('../src/rendering/vehicleLayer/garagePaint.ts');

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
  const decals = [];
  tank.cabin.traverse(o => { if (o.geometry?.type === 'PlaneGeometry') decals.push(o); });
  assert.equal(decals.length, 2);
  const xs = decals.map(d => d.matrix.elements[12]).sort((a, b) => a - b);
  assert.ok(xs[0] < -1 && xs[1] > 1, `one a side: ${xs}`);
  for (const d of decals) {
    const y = d.matrix.elements[13];
    // on the turret's wall, not up among its antennas
    assert.ok(y > 0.1 && y < 0.9, `at the wall's height: ${y}`);
  }
});
