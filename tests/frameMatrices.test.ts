import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { TileGroup, VehicleScene } from '../src/world3d/map/frameMatrices.ts';

test('placed tile skips unchanged children but updates them on an origin shift', () => {
  const root = new THREE.Group(), tile = new TileGroup(), mesh = new THREE.Mesh();
  root.matrixAutoUpdate = tile.matrixAutoUpdate = tile.matrixWorldAutoUpdate = false;
  root.add(tile);
  tile.add(mesh);
  mesh.position.x = 2;
  let visits = 0;
  const update = mesh.updateMatrixWorld.bind(mesh);
  mesh.updateMatrixWorld = force => { visits++; update(force); };
  for (const x of [30, -70]) {
    tile.position.x = x;
    tile.updateMatrix();
    tile.matrixWorld.copy(tile.matrix);
    tile.updateMatrixWorld(true);
    visits = 0;
    root.updateMatrixWorld();
    root.updateMatrixWorld();
    assert.equal(visits, 0);
    assert.equal(mesh.matrixWorld.elements[12], x + 2);
  }
});

test('vehicle transforms catch up when hidden branches reappear and forced walks stay complete', () => {
  const root = new THREE.Scene(), vehicles = new VehicleScene();
  root.matrixAutoUpdate = root.matrixWorldAutoUpdate = vehicles.matrixAutoUpdate = false;
  const car = new THREE.Group(), body = new THREE.Group(), wheel = new THREE.Mesh();
  root.add(vehicles);
  vehicles.add(car);
  car.add(body);
  body.add(wheel);
  wheel.matrixAutoUpdate = false;
  wheel.matrix.makeTranslation(1, 0, 0);
  body.position.x = 2;
  car.position.x = 3;
  vehicles.matrix.makeTranslation(10, 0, 0);
  root.updateMatrixWorld();
  assert.equal(wheel.matrixWorld.elements[12], 16);
  body.visible = false;
  car.position.x = 5;
  vehicles.matrix.makeTranslation(20, 0, 0);
  root.updateMatrixWorld();
  assert.equal(car.matrixWorld.elements[12], 25);
  assert.equal(wheel.matrixWorld.elements[12], 16);
  body.visible = true;
  root.updateMatrixWorld();
  assert.equal(wheel.matrixWorld.elements[12], 28);
  car.visible = false;
  car.position.x = 6;
  root.updateMatrixWorld(true);
  assert.equal(wheel.matrixWorld.elements[12], 29);
});
