import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
const { batchDragonParts } = await import('../src/rendering/vehicleLayer/dragonBatches.ts');
const { SpiderRig } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
const { disposeObject } = await import('../src/rendering/vehicleLayer/carModel.ts');

test('dragon draws every rigid piece once in its current ground or flight pose', () => {
  const d = buildDragon(), rig = new SpiderRig(d), scene = new THREE.Group();
  scene.add(d.root);
  scene.position.set(130, 23, -400);
  scene.rotation.y = 1.37;
  const batches = batchDragonParts(d.root), parts = new Set(batches.flatMap(b => b.parts));
  assert.ok(parts.size - batches.length > 300);
  d.root.traverse(m => {
    if (!(m instanceof THREE.Mesh)) return;
    assert.equal(m.layers.mask === 0, parts.has(m));
    if (m.name || m.parent.name === 'dragon-wing-web') assert.ok(!parts.has(m));
  });
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < 120; i++) {
    const airborne = i >= 45;
    d.fly(airborne, 0.2, false);
    d.breathe(!airborne);
    rig.update(1/60, [-8,40], 1, 0, 0, () => 0, null, { airborne, crouch: 0, flying: airborne });
    if (i % 7) continue;
    scene.updateMatrixWorld();
    for (const { mesh, parts } of batches) {
      assert.equal(mesh.instanceCount, parts.length);
      for (const [j, part] of parts.entries()) {
        assert.equal(mesh.material, part.material);
        mesh.getMatrixAt(j, matrix);
        assert.ok(matrix.determinant() > 0);
        matrix.premultiply(mesh.matrixWorld);
        assert.ok(matrix.elements.every((x,k) => Math.abs(x-part.matrixWorld.elements[k]) < 0.00005), part.parent.name);
      }
    }
  }
  let released = 0;
  for (const { mesh } of batches) mesh.geometry.addEventListener('dispose', () => released++);
  disposeObject(d.root);
  assert.equal(released, batches.length);
});
