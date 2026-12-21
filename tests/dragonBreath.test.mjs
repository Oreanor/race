import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
const { SpiderRig } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
const { offsetPosition } = await import('../src/game/VehicleController.ts');

test('ground breath lowers all three mouths and the chest, then releases the forelegs', () => {
  const model = buildDragon(), rig = new SpiderRig(model);
  const here = [-8.8, 40.15], position = offsetPosition(here, 0, 310);
  function pose(frames, firing, altitude = 0) {
    model.breathe(firing);
    for (let i = 0; i < frames; ++i) rig.update(1 / 60, here, 0, 0, 0, () => 0, { position, altitude });
    return model.heads.map(head => rig.partEnu(head.mouth, 0));
  }
  const rest = pose(60, false);
  const start = pose(6, true);
  const low = pose(60, true);
  assert.ok(model.hull.rotation.x > .14);
  for (const [i, mouth] of low.entries()) {
    assert.ok(rest[i].u > start[i].u && start[i].u > mouth.u);
    assert.ok(mouth.u > 0 && mouth.u < rest[i].u * .65);
    assert.ok(mouth.n > rest[i].n);
    assert.ok(rig.partEnu(model.heads[i].mouth, 0, 0, true).u < 0);
  }
  const recovery = pose(120, false);
  for (const [i, mouth] of recovery.entries()) assert.ok(Math.abs(mouth.u - rest[i].u) < 2);
  pose(60, true, 180);
  assert.ok(Math.abs(model.hull.rotation.x) < .02, 'a high target must not force a bow');
});
