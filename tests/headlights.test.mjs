import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const { cars, isWheeledCar } = await import('../src/config/vehicle.config.ts');
const { loadCar, loadFarCar } = await import('../src/rendering/vehicleLayer/carModel.ts');
const { placeRoadHeadlights, roadLampPose } = await import('../src/rendering/vehicleLayer/roadHeadlights.ts');
const { headlightUniforms } = await import('../src/world3d/map/shaders/headlights.ts');
const { ThreeMap } = await import('../src/world3d/map/ThreeMap.ts');

function bytes(path) {
  const data = readFileSync(new URL('../public' + path, import.meta.url));
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
}

function cones() {
  const pair = new THREE.Group();
  pair.add(new THREE.Object3D(), new THREE.Object3D());
  for (const beam of pair.children) beam.rotation.x = 0.1;
  return pair;
}

test('both road beams touch the front surface on every detailed and simplified car', async t => {
  // Keep the production wheel fitting, centring, yaw and scaling. Only image
  // decoding and the network are unnecessary for a geometry check.
  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1 });
  t.after(() => { delete globalThis.createImageBitmap; delete globalThis.self; });
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    return this.parseAsync(bytes(url.slice(url.indexOf('/models/'))), '');
  });
  const pair = cones(), body = new THREE.Group();
  const ray = new THREE.Raycaster();
  for (const car of cars.filter(car => isWheeledCar(car.id))) {
    for (const near of [true, false]) {
      const model = near ? await loadCar(car) : await loadFarCar(car);
      const label = car.name + (near ? ' near' : ' far');
      assert.equal(model.userData.roadModel, car.path, label);
      model.updateMatrixWorld(true);
      placeRoadHeadlights(pair, body, car, near);
      assert.ok(pair.visible, label);
      for (const [i, { position }] of pair.children.entries()) {
        assert.ok(position.x * (2 * i - 1) > 0 && position.y > 0, label);
        ray.set(new THREE.Vector3(position.x, position.y, car.length), new THREE.Vector3(0, 0, -1));
        const hit = ray.intersectObject(model).find(h => !h.object.userData.beacon);
        assert.ok(hit && hit.point.distanceTo(position) < 0.006, label + ' side ' + i);
      }
    }
  }
});

test('the shader uses the actual cone origins and direction under pitch, roll and heave', () => {
  const pair = cones(), body = new THREE.Group();
  const heading = 1.24, origin = new THREE.Vector3(24, 53, -7);
  const uniforms = { ...headlightUniforms(), uCar: { value: origin } };
  body.position.set(0.4, 0.71, 0);
  body.rotation.set(-0.31, 0, 0.52);
  placeRoadHeadlights(pair, body, cars.find(c => c.id === '18'));
  ThreeMap.prototype.placeHeadlights.call({ uniforms }, roadLampPose(pair, heading));
  const rotation = new THREE.Matrix4().makeRotationY(Math.PI - heading);
  for (const [i, beam] of pair.children.entries()) {
    const expected = beam.getWorldPosition(new THREE.Vector3()).applyMatrix4(rotation).add(origin);
    const actual = uniforms.uHeadPos.value[0].clone().addScaledVector(uniforms.uHeadSide.value[0], i * 2 - 1);
    assert.ok(expected.distanceTo(actual) < 1e-8);
    const direction = beam.getWorldDirection(new THREE.Vector3()).transformDirection(rotation);
    assert.ok(direction.distanceTo(uniforms.uHeadDir.value[0]) < 1e-8);
  }
});

test('moving rig lights stay on the lenses as the cabin turns', async () => {
  const { loadSculptureParts } = await import('../src/rendering/mech/walkerParts.ts');
  const { buildMech } = await import('../src/rendering/mech/mechModel.ts');
  const { buildTank } = await import('../src/rendering/mech/tankModel.ts');
  const { buildBattleTank } = await import('../src/rendering/mech/battleTankModel.ts');
  const { MechRig } = await import('../src/rendering/mech/MechRig.ts');
  for (const [kind, file, build, surface, count] of [
    ['walker', 'walker', () => buildMech(), 'cabin', 2],
    ['tank', 'tank', buildTank, 'turret', 1],
    ['battleTank', 'battle-tank', buildBattleTank, 'hull', 2],
  ]) {
    await loadSculptureParts(kind, async () => bytes('/models/mech/' + file + '.glb'));
    const model = build('#72746a'), rig = new MechRig(model);
    const heading = 0.6;
    rig.update(1 / 60, [0, 0], heading, 0, 0, () => 0, null, { boost: 0, up: 0, night: 1 });
    assert.equal(model.beams.length, count);
    for (const turn of [0, 0.7]) {
      model.cabin.rotation.y = turn;
      model.root.updateMatrixWorld(true);
      const lamps = rig.lamps(heading);
      for (const [index, beam] of model.beams.entries()) {
        assert.ok(beam.visible);
        const point = beam.getWorldPosition(new THREE.Vector3());
        const forward = new THREE.Vector3(0, 0, 1).transformDirection(beam.parent.matrixWorld);
        const ray = new THREE.Raycaster(point.clone().add(forward), forward.negate());
        const hit = ray.intersectObject(model.root.getObjectByName(surface))[0];
        assert.ok(hit && hit.point.distanceTo(point) < 0.006, kind);
        if (kind !== 'battleTank') assert.equal(hit.face.materialIndex, 2, 'glowing lens');
        const side = index * 2 - 1;
        const actual = new THREE.Vector3(lamps.offset.e + side * lamps.separation.e,
          lamps.up + side * lamps.separation.u, -lamps.offset.n - side * lamps.separation.n);
        assert.ok(actual.distanceTo(point.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI - heading)) < 1e-8, kind);
      }
    }
  }
});

test('all eye beams start on the luminous glass, including all three dragon heads', async () => {
  const { buildSpider } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
  const { buildLizard } = await import('../src/rendering/vehicleLayer/lizardModel.ts');
  const { buildDragon } = await import('../src/rendering/vehicleLayer/dragonModel.ts');
  const { buildDinoMech } = await import('../src/rendering/mech/mechModel.ts');
  for (const build of [buildSpider, buildLizard, buildDinoMech, buildDragon]) {
    const model = build('#556677');
    model.root.updateMatrixWorld(true);
    const beams = model.eyeLamps ?? model.dino?.eyeLamps ?? model.headlightPairs.flatMap(p => p.lamps);
    assert.equal(beams.length, build === buildDragon ? 6 : 2);
    for (const [i, beam] of beams.entries()) {
      const point = beam.getWorldPosition(new THREE.Vector3());
      const out = build === buildSpider ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(i % 2 ? 1 : -1, 0, 0);
      out.transformDirection(beam.parent.matrixWorld);
      const ray = new THREE.Raycaster(point.clone().addScaledVector(out, 0.01), out.negate(), 0, 0.02);
      const hit = ray.intersectObject(model.root).find(h => h.object.isMesh && !h.object.userData.beacon);
      assert.ok(hit?.object.material.isMeshBasicMaterial && hit.point.distanceTo(point) < 0.001, beam.name);
    }
  }
});
