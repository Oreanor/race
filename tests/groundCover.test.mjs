import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
const { GroundCover } = await import('../src/world3d/map/groundCover.ts');
const { opaqueOrder } = await import('../src/world3d/map/opaqueOrder.ts');

test('the map of what grows where is painted from the land up, whatever order the scene is drawn in', () => {
  const value = v => ({ value: v });
  const cover = new GroundCover({ uExag: value(1), uTileSpan: value(1), uCameraPos: value(new THREE.Vector3(0, 2, 0)) }, 40, 1);
  const layers = { land: [-4, 'ground'], lawn: [-3.9, 'overlay'], water: [-3, 'water'], kerb: [-1.05, 'road'], road: [-1, 'road'], paint: [-0.95, 'road'] };
  const geometries = new Map(), surfaces = Object.entries(layers).map(([name, [renderOrder, kind]]) => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry());
    mesh.renderOrder = renderOrder;
    geometries.set(mesh.geometry, name);
    return { mesh, kind, lamp: null };
  });
  let drawn;
  const compare = opaqueOrder({ properties: { get: () => ({}) } });
  cover.update({
    autoClear: true, getRenderTarget: () => null, setRenderTarget() {}, getClearAlpha: () => 1, getClearColor: c => c, setClearColor() {}, clear() {},
    render(scene) {
      // the city's streets come first in the scene itself, and in this map the land would cover them
      drawn = [...scene.children].reverse().map(object => ({ object, material: object.material, renderOrder: object.renderOrder, groupOrder: 0, z: 0, id: object.id }))
        .sort(compare).map(item => geometries.get(item.object.geometry)).join(' ');
    },
  }, true, 1, () => surfaces);
  assert.equal(drawn, 'land lawn water kerb road paint');
  cover.dispose();
});
