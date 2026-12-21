import './register-game.mjs';
import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import * as THREE from 'three';

const { LANDMARKS, fromLandmarkFrame, landmarkSolidsAt } = await import('../src/world3d/landmarks/registry.ts');
const { BROOKLYN } = await import('../src/world3d/landmarks/brooklynBridgePlan.ts');
const { buildBrooklynBridge } = await import('../src/world3d/landmarks/brooklynBridge.ts');
const bridge = LANDMARKS.find(l => l.id === 'brooklyn_bridge');

test('Brooklyn Bridge towers clear both roadways and the upper walk', () => {
  for (const x of BROOKLYN.towers) {
    const blocked = (z, base, top) => landmarkSolidsAt(...fromLandmarkFrame(bridge, x, z))
      .some(({ solids }) => solids.some(s => s.base < top && s.top > base));
    const road = BROOKLYN.road(x);
    for (const z of [-14, -8, -4, 4, 8, 14]) assert.equal(blocked(z, road, road + 5), false);
    assert.equal(blocked(0, 24.5, 29.5), false);
    for (const side of [-1, 1]) assert.equal(blocked(side * BROOKLYN.pierZ, road, road + 5), true);
  }
});

test('each bridge detail keeps the same outline, open portals and illuminated cables', () => {
  let prev = Infinity;
  for (const detail of [0, 1, 2]) {
    const parts = buildBrooklynBridge(detail);
    const box = new THREE.Box3();
    const scene = new THREE.Group();
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    let vertices = 0;
    for (const mesh of parts.values()) {
      vertices += mesh.getAttribute('position').count;
      box.union(mesh.boundingBox);
      scene.add(new THREE.Mesh(mesh, material));
    }
    assert.ok(vertices < prev);
    prev = vertices;
    // The mitred ends of the sloping cables overhang their centre lines by a few cm.
    const limits = [...box.min.toArray(), ...box.max.toArray()];
    limits.forEach((v, i) => assert.ok(Math.abs(v - bridge.bounds[i]) < .1));
    const lamps = parts.get('lights');
    assert.equal(lamps.getAttribute('aLamp').count, lamps.getAttribute('position').count);
    assert.equal(lamps.getAttribute('iOn').getX(0), 1);
    for (const z of [-12, -6, 0, 6, 12]) {
      const start = new THREE.Vector3(-350, z === 0 ? 26 : 20.5, z);
      const ray = new THREE.Raycaster(start, new THREE.Vector3(1, 0, 0), 0, 650);
      assert.equal(ray.intersectObject(scene).length, 0);
    }
    for (const mesh of parts.values()) mesh.dispose();
    material.dispose();
  }
});
