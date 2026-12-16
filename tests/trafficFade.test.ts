import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { primeTrafficFade, useTrafficDither } from '../src/rendering/vehicleLayer/trafficFade.ts';

test('a late detailed car uses the same opaque variant as a fading car at full opacity', () => {
  for (const Material of [THREE.MeshPhongMaterial, THREE.MeshBasicMaterial,
    THREE.MeshStandardMaterial, THREE.MeshLambertMaterial]) {
    const source = new Material();
    const fading = source.clone(), late = source.clone();
    assert.equal(useTrafficDither(fading), true);
    const root = new THREE.Group();
    const shape = new THREE.BoxGeometry();
    root.add(new THREE.Mesh(shape, late), new THREE.Mesh(shape, [late, late]));
    const version = late.version;
    primeTrafficFade(root);
    assert.equal(late.alphaHash, true);
    assert.equal(late.alphaHash, fading.alphaHash);
    assert.equal(late.opacity, 1);
    assert.equal(late.transparent, false);
    assert.equal(late.depthWrite, true);
    assert.equal(late.version, version + 1);
    primeTrafficFade(root);
    assert.equal(late.version, version + 1, 'shared material only invalidated once');
    assert.equal(source.alphaHash, false, 'the original showroom material is untouched');
  }
});

test('late traffic keeps glass, custom shaders and shared beacon materials unchanged', () => {
  const glass = new THREE.MeshPhongMaterial({ transparent: true, opacity: .35, depthWrite: false });
  const shader = new THREE.ShaderMaterial();
  const light = new THREE.MeshBasicMaterial();
  const body = new THREE.MeshPhongMaterial();
  const root = new THREE.Group(), shape = new THREE.BoxGeometry();
  const beacon = new THREE.Mesh(shape, light);
  beacon.userData.beacon = true;
  root.add(new THREE.Mesh(shape, [body, glass, shader]), beacon);
  const state = () => [glass, shader, light].map(m => [m.alphaHash, m.opacity, m.depthWrite, m.transparent, m.version]);
  const before = state();
  primeTrafficFade(root);
  assert.equal(body.alphaHash, true);
  assert.deepEqual(state(), before);
  assert.equal(useTrafficDither(glass), false);
  assert.equal(useTrafficDither(shader), false);
});
