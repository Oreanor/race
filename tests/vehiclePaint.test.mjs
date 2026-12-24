import './register-game.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { readFileSync } from 'node:fs';
import { readGlb } from '../scripts/glb.mjs';
import { modelLoader } from '../src/rendering/modelLoader.ts';

const { bodyPaint } = await import('../src/rendering/vehicleLayer/bodyPaint.ts');
const { takeFittings } = await import('../src/rendering/vehicleLayer/carFinishes.ts');
const { fitWheels, distantWheels, rollWheels } = await import('../src/rendering/vehicleLayer/wheel/carWheels.ts');
const { CarDoc } = await import('../src/app/wheels/editor/carDoc.ts');
const { BODY } = await import('../src/app/wheels/core/autoCut.ts');

async function loadBody(file) {
  const bytes = readFileSync(new URL('../public/models/' + file, import.meta.url));
  const { scene } = await modelLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  return scene;
}

test('procedural body paint ships without an atlas or UVs at every detail level', () => {
  for (const file of [
    'ferrari-diaboro.glb', 'gt40.glb', 'chevy-taxi.glb', 'fleetline-police.glb', 'lada-niva.glb',
    'ford-32-tudor.glb', 'cadillac-ambulance.glb', 'ferrari-f40.glb', 'laferrari.glb',
    'gaz-24-militia.glb', 'family-car.glb', 'datsun-280zx-turbo.glb', 'howler.glb',
    'mclaren-f1-gtr.glb', 'gallardo-police.glb', 'batmobile.glb', 'ford-31.glb',
    'double-decker.glb', 'fire-truck-no5.glb', 'optimus.glb',
    'mustang-65.glb', 'mustang-2018.glb', 'haval-f7.glb', 'nissan-note.glb', 'dodge-hellcat.glb', 'supra-82.glb',
  ]) {
    for (const tier of ['', 'mid/', 'lod/']) {
      const far = tier === 'lod/';
      const paint = bodyPaint(file, new THREE.Matrix4(), 4, far);
      assert.ok(paint.procedural, file);
      const { json } = readGlb(new URL('../public/models/' + tier + file, import.meta.url));
      assert.equal(json.images, undefined, file);
      assert.equal(json.textures, undefined, file);
      for (const mesh of json.meshes) for (const p of mesh.primitives) {
        assert.equal(p.attributes.TEXCOORD_0, undefined, file);
      }
      for (const material of json.materials) assert.doesNotMatch(JSON.stringify(material), /Texture"/, file);
      const shader = { ...THREE.ShaderLib.phong, uniforms: {} };
      const fragment = paint.compile(shader);
      assert.doesNotMatch(fragment, /paintTexel|texture2D/, file);
      if (paint.matte) assert.match(fragment, /float paintMatte\b/, file);
      assert.equal(shader.uniforms.uFarBody.value, Number(far));
    }
  }
});

test('the shader linked ahead for a painted body is the one its model is drawn with', async t => {
  const { cars } = await import('../src/config/vehicle.config.ts');
  const { loadCar, paintSample } = await import('../src/rendering/vehicleLayer/carModel.ts');
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => ({ scene: await loadBody(url.split('/models/')[1]) }));
  let painted = 0;
  for (const car of cars.filter(car => /\/models\/[^/]+\.glb$/.test(car.path))) {
    const sample = paintSample(car.path);
    if (!sample) continue;
    painted++;
    const model = await loadCar(car, true), worn = new Set();
    model.traverse(part => { for (const m of [part.material].flat()) if (m?.userData.livery) worn.add(m); });
    assert.ok(worn.size, car.name);
    const program = m => [m.type, m.side, m.alphaHash, m.vertexColors, m.flatShading, m.transparent, !!m.map, m.fog, m.dithering, m.toneMapped,
      m.alphaTest, m.premultipliedAlpha, JSON.stringify(m.defines ?? null), m.customProgramCacheKey()].join();
    for (const paint of worn) assert.equal(program(paint), program(sample.material), car.name);
  }
  assert.ok(painted > 20, painted + ' painted bodies');
});

test('the lettering sheet holds every text once, upright, with a clear edge round it', async () => {
  const { marking, markings } = await import('../src/rendering/vehicleLayer/vehicleMarkings.ts');
  const row = +/,(\d+)\.0\)$/.exec(marking('FL', 'side', 4, 5))[1];
  assert.equal(marking('FL', 'end', 9, 9).endsWith(`,${row}.0)`), true);
  const { data, width } = markings().value.image, at = (x, y) => data[(row * 8 + y) * width + x] / 255;
  const lines = Array.from({ length: 8 }, (_, y) => Array.from({ length: 13 }, (_, x) => at(x, 7 - y) ? '#' : '.').join(''));
  assert.deepEqual(lines, ['.............', '.#####.#.....', '.#.....#.....', '.####..#.....', '.#.....#.....', '.#.....#.....', '.#.....#####.', '.............']);
  assert.throws(() => marking('?', 'side', 1, 1));
});

test('taxi glazing closes the door and quarter panes without covering the pillars or roof at either LOD', async t => {
  const { cars } = await import('../src/config/vehicle.config.ts');
  const { loadCar } = await import('../src/rendering/vehicleLayer/carModel.ts');
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => ({ scene: await loadBody(url.split('/models/')[1]) }));
  const taxi = cars.find(car => car.id === '10');
  const model = await loadCar(taxi, true);
  const levels = model.children.filter(part => part.name === 'car-model');
  // its own model, the middle one and the far stand-in
  assert.equal(levels.length, 3);
  // Sample the fitted body in the same thousandths of car length as its glass profiles.
  model.scale.setScalar(1000 / taxi.length);
  model.updateWorldMatrix(true, true);
  for (const level of levels) {
    const panes = level.getObjectByName('glass');
    for (const side of [-1, 1]) {
      const ray = new THREE.Raycaster();
      function glassAt(x, y) {
        ray.set(new THREE.Vector3(side * 300, y, 500 - x), new THREE.Vector3(-side, 0, 0));
        return ray.intersectObject(level)[0]?.object === panes;
      }
      for (const [x, y] of [[455,280], [615,271], [640,251], [690,282], [710,270], [720,258]]) {
        assert.ok(glassAt(x, y), 'continuous glass at ' + [side, x, y]);
      }
      for (const [x, y] of [[530,270], [662,270], [646,316], [721,282]]) {
        assert.ok(!glassAt(x, y), 'clear frame at ' + [side, x, y]);
      }
    }
  }
});

test('prepared wheels attach without rebuilding the body and use one mesh at a distance', async () => {
  const model = await loadBody('ferrari-diaboro.glb');
  const body = model.children[0], geometry = body.geometry;
  await fitWheels(model, 'car');
  assert.equal(model.children[0], body);
  assert.equal(body.geometry, geometry);
  assert.equal(model.getObjectsByProperty('name', 'wheel-steer').length, 4);
  const far = await loadBody('lod/ferrari-diaboro.glb');
  const tyres = distantWheels(far, 'car');
  assert.equal(tyres.index.count / 3, 4 * 48);
  assert.equal(tyres.attributes.color.count, tyres.attributes.position.count);
});

// The hatch shares its edge with the rear screen. Test the packed files:
// doubling a surface or losing even one triangle breaks the edge pairing.
for (const name of ['haval-f7', 'nissan-note', 'dodge-hellcat']) test(name + ' has a closed shell, glazed hatch and clean wheel wells at all distances', async () => {
  for (const tier of ['', 'mid/', 'lod/']) {
    const file = tier + name + '.glb';
    const model = await loadBody(file);
    model.updateMatrixWorld(true);
    const edges = new Map(), p = new THREE.Vector3();
    model.traverse(mesh => {
      if (!mesh.isMesh) return;
      const { index, attributes } = mesh.geometry;
      const vertices = Array.from({ length: attributes.position.count }, (_, i) =>
        p.fromBufferAttribute(attributes.position, i).applyMatrix4(mesh.matrixWorld).toArray().join());
      for (let t = 0; t < index.count; t += 3) {
        for (let k = 0; k < 3; k++) {
          const a = vertices[index.getX(t+k)], b = vertices[index.getX(t+(k+1)%3)];
          const key = a < b ? a+'|'+b : b+'|'+a;
          const edge = edges.get(key) ?? { count: 0, winding: 0 };
          edge.count++;
          edge.winding += a < b ? 1 : -1;
          edges.set(key, edge);
        }
      }
    });
    for (const [key, edge] of edges) {
      assert.ok(edge.count === 2 && edge.winding === 0, file + ' unpaired edge ' + key);
    }
    const ray = new THREE.Raycaster();
    if (name === 'nissan-note') {
      const rear = y => {
        ray.set(new THREE.Vector3(1100,y,0), new THREE.Vector3(-1,0,0));
        return ray.intersectObject(model)[0];
      };
      for (const y of [291, 325, 347]) assert.equal(rear(y).object.name, 'glass', file);
      const plate = rear(184).point.x;
      assert.ok(rear(214).point.x - plate > 10 && rear(165).point.x - plate > 8, file + ' recessed plate in hatch');
      assert.ok(rear(118).point.x > rear(214).point.x, file + ' bumper below the hatch');
      for (const side of [-1, 1]) {
        const pane = (x, y) => {
          ray.set(new THREE.Vector3(x, y, side * 260), new THREE.Vector3(0, 0, -side));
          return ray.intersectObject(model)[0].object.name;
        };
        // All three panes follow the arch under the roof, up to the rear corner.
        for (const [x, top] of [[420,329], [480,348], [515,353], [600,355], [680,353],
          [735,349], [798,342], [825,338], [848,334]]) {
          assert.equal(pane(x, top - 1), 'glass', file + ' side glass at ' + x);
          assert.notEqual(pane(x, top + 2), 'glass', file + ' upper seal');
        }
        assert.equal(pane(828, 279), 'glass', file + ' lower rear corner');
        assert.notEqual(pane(840, 279), 'glass', file + ' rear pillar');
      }
    } else if (name === 'dodge-hellcat') {
      // The 5020 mm four-view drawing puts the screen edges at 291/425
      // and 741/819 on the centreline. The outer corners sweep in plan.
      for (const [z, front, top, rear, bottom] of [[0,291,425,741,819],[100,305,424,742,812]]) {
        for (const [x, sign] of [[front,1],[top,-1],[rear,1],[bottom,-1]]) {
          for (const offset of [-4,4]) {
            ray.set(new THREE.Vector3(x+sign*offset,400,z),new THREE.Vector3(0,-1,0));
            const hit = ray.intersectObject(model)[0];
            assert.equal(hit.object.name === 'glass', offset > 0, file + ' screen at ' + [x,z]);
          }
        }
      }
      for (const s of [-1,1]) {
        // Front rays meet the bonnet before the lens, and the lens
        // before the socket wall between the two separate projectors.
        const depth = (y,z) => {
          ray.set(new THREE.Vector3(-10,y,s*z),new THREE.Vector3(1,0,0));
          return ray.intersectObject(model)[0].point.x;
        };
        for (const z of [115,149]) {
          const lens = depth(138,z);
          assert.ok(lens - depth(154,z) > 7, file + ' overhang above lamp ' + z);
          assert.ok(depth(138,132) > lens + 5, file + ' projector depth ' + z);
        }
        const pane = (x,y) => {
          ray.set(new THREE.Vector3(x,y,s*260),new THREE.Vector3(0,0,-s));
          return ray.intersectObject(model)[0].object.name === 'glass';
        };
        for (const [x,low,high] of [[440,199,251],[510,201,263],[580,202,264],[641,212,259],[670,219,244]]) {
          assert.ok(!pane(x,low-3) && pane(x,low+3), file + ' sill at ' + x);
          assert.ok(pane(x,high-3) && !pane(x,high+3), file + ' rail at ' + x);
        }
        assert.ok(pane(590,230) && !pane(604,230) && pane(615,230), file + ' B-pillar');
      }
    } else {
      for (const x of [770, 820, 870, 910]) {
        ray.set(new THREE.Vector3(x,400,0), new THREE.Vector3(0,-1,0));
        const hit = ray.intersectObject(model)[0];
        assert.equal(hit.object.name, 'glass', file);
      }
    }
    assert.equal(model.userData.wheelMounts.length, 4);
    for (const { x, y, r, face, width, side } of model.userData.wheelMounts) {
      for (let i = 0; i <= 16; i++) {
        const a = Math.PI*i/16;
        ray.set(new THREE.Vector3(x+Math.cos(a)*r,y+Math.sin(a)*r,side*260),new THREE.Vector3(0,0,-side));
        const hit = ray.intersectObject(model)[0];
        assert.ok(hit && side*hit.point.z < Math.abs(face)-width, file + ' tyre clearance at ' + x);
      }
    }
  }
});

test('Nissan Note is sold with plain paint and four rolling wheels, steering the front pair', async () => {
  const { dealershipCars } = await import('../src/config/vehicle.config.ts');
  const { decalsByDefault, hasDecals, stockBodyColor } = await import('../src/rendering/vehicleLayer/bodyPaint.ts');
  const car = dealershipCars.find(c => c.id === '43');
  assert.equal(car.path, '/models/nissan-note.glb');
  assert.ok(hasDecals(car.path) && !decalsByDefault(car.path));
  assert.equal(stockBodyColor(car.path), car.color);
  const model = await loadBody('nissan-note.glb');
  await fitWheels(model, 'nissan-note');
  const wheels = model.getObjectsByProperty('name', 'wheel-steer');
  assert.equal(wheels.length, 4);
  rollWheels(new THREE.Group().add(model), 3, 0, 0.1, 1);
  for (const [k, pivot] of wheels.entries()) {
    const { wheelStyle } = pivot.getObjectByProperty('isMesh', true).userData;
    assert.equal(wheelStyle.count, 6);
    assert.equal(wheelStyle.lugs, 4);
    assert.notEqual(pivot.children[0].rotation.z, 0);
    assert.equal(pivot.rotation.y !== 0, k < 2);
  }
});

test('Haval takes four five-spoke chrome wheels', async () => {
  const { dealershipCars } = await import('../src/config/vehicle.config.ts');
  const { decalsByDefault, hasDecals } = await import('../src/rendering/vehicleLayer/bodyPaint.ts');
  const car = dealershipCars.find(c => c.id === '41');
  assert.ok(hasDecals(car.path) && decalsByDefault(car.path));
  const model = await loadBody('haval-f7.glb');
  await fitWheels(model, 'haval-f7');
  const wheels = model.getObjectsByProperty('name','wheel-steer');
  assert.equal(wheels.length,4);
  for (const pivot of wheels) {
    const { wheelStyle } = pivot.getObjectByProperty('isMesh',true).userData;
    assert.equal(wheelStyle.kind,'spokes');
    assert.equal(wheelStyle.count,5);
    assert.equal(wheelStyle.finish,'chrome');
  }
});

test('both fire engine ladders have straight rails, seven spaced rungs and seated beacons at each detail level', async t => {
  const { cars } = await import('../src/config/vehicle.config.ts');
  const { loadCar, WATER_TRUCK_ID } = await import('../src/rendering/vehicleLayer/carModel.ts');
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async url => ({ scene: await loadBody(url.split('/models/')[1]) }));
  const truck = await loadCar(cars.find(car => car.id === WATER_TRUCK_ID), true);
  const levels = truck.children.filter(part => part.name === 'car-model');
  const lights = truck.children.filter(part => part.userData.beacon && !part.userData.halo);
  assert.equal(levels.length, 3);
  assert.equal(lights.length, 2);
  truck.updateWorldMatrix(true, true);
  const ray = new THREE.Raycaster();
  for (const body of levels) for (const lamp of lights) {
    const centre = lamp.getWorldPosition(new THREE.Vector3());
    const side = Math.sign(centre.x);
    ray.set(centre, new THREE.Vector3(0, -1, 0));
    const support = ray.intersectObject(body)[0];
    const bottom = new THREE.Box3().setFromObject(lamp).min.y;
    assert.ok(support && Math.abs(support.point.y - bottom) < 0.01, 'lamp rests on its foot');

    // Sample the outer faces in metres. The rails run through the gaps between
    // the rungs and the middle of each gap stays open.
    function reach(y, z) {
      ray.set(new THREE.Vector3(side * 2, y, z), new THREE.Vector3(-side, 0, 0));
      return side * (ray.intersectObject(body)[0]?.point.x ?? 0);
    }
    const rail = reach(1.357, centre.z);
    assert.ok(Math.abs(rail - 0.82) < 0.005, 'rail under beacon');
    for (let i = 0; i < 13; i++) {
      const z = centre.z - i * 0.313 / 2;
      for (const y of [1.357, 1.723]) assert.ok(Math.abs(reach(y, z) - rail) < 0.0001, 'straight rail');
      for (const y of [1.42, 1.54, 1.66]) {
        if (i % 2) assert.ok(reach(y, z) < 0.7, 'clear gap');
        else assert.ok(Math.abs(reach(y, z) - (rail - 0.004)) < 0.003, 'upright rung');
      }
    }
  }
});

test('Optimus has planar cargo panels at both detail levels and one mesh for both inscriptions', async () => {
  for (const file of ['optimus.glb', 'lod/optimus.glb']) {
    const model = await loadBody(file), fittings = takeFittings(model);
    const box = new THREE.Box3().setFromObject(model);
    const centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const ray = new THREE.Raycaster();
    function panel(origin, direction, axis, expected) {
      ray.set(origin, direction);
      const hit = ray.intersectObject(model)[0];
      assert.ok(hit && Math.abs(hit.point[axis] - expected) < 1e-6, file + ' ' + axis);
    }
    for (const u of [0.42, 0.6, 0.82, 0.96]) {
      const x = box.min.x + size.x*u;
      for (const side of [-1, 1]) {
        const z = centre.z + side*size.z*0.35;
        panel(new THREE.Vector3(x, 1, z), new THREE.Vector3(0,-1,0), 'y', box.max.y);
        const y = box.min.y + size.y*(u-0.05);
        panel(new THREE.Vector3(x, y, side), new THREE.Vector3(0,0,-side), 'z', side > 0 ? box.max.z : box.min.z);
        panel(new THREE.Vector3(1, y, z), new THREE.Vector3(-1,0,0), 'x', box.max.x);
      }
    }
    if (file !== 'optimus.glb') continue;
    await fitWheels(model, 'optimus');
    // (the matte fitting carries both inscriptions; the stacks are the bright one beside it)
    const matte = fittings.filter(f => f.name === 'matte'), [lettering] = matte;
    assert.ok(matte.length === 1 && !lettering.material.map);
    assert.ok(fittings.every(f => f.name === 'matte' || f.name === 'bright'));
    const ink = new THREE.Box3().setFromObject(lettering);
    assert.ok(ink.min.z < box.min.z && ink.max.z > box.max.z);
    assert.ok(ink.max.z - box.max.z < size.x * 0.001);
  }
});

test('Optimus steers the front discs and rolls both pairs of recessed rear wheels', async () => {
  const model = await loadBody('optimus.glb');
  await fitWheels(model, 'optimus');
  const wheels = model.getObjectsByProperty('name', 'wheel-steer');
  assert.equal(wheels.length, 6);
  rollWheels(new THREE.Group().add(model), 3, 0, 0.1, 1);
  for (const [k, steer] of wheels.entries()) {
    const spin = steer.children[0], mesh = spin.children[0];
    assert.notEqual(spin.rotation.z, 0);
    assert.equal(steer.rotation.y !== 0, k < 2);
    assert.equal(mesh.geometry.groups.length, 2);
    // Sample the dish between the vents and compare its depth to the hub.
    const unit = new THREE.Mesh(mesh.geometry, mesh.material);
    const depth = r => new THREE.Raycaster(new THREE.Vector3(r, 0.06, 1), new THREE.Vector3(0,0,-1))
      .intersectObject(unit)[0].distance;
    assert.equal(depth(0.44) - depth(0.2) > 0.2, k >= 2);
  }
});

test('the wheel editor keeps a prepared body intact on open, undo and reload', async () => {
  const model = await loadBody('ferrari-diaboro.glb');
  const doc = new CarDoc('ferrari-diaboro', model);
  assert.equal(doc.wheels, 4);
  assert.ok(doc.assign.every(x => x === BODY));
  doc.checkpoint();
  doc.move([0], 1);
  assert.equal(doc.assign[0], 1);
  doc.undo();
  assert.ok(doc.assign.every(x => x === BODY));
  const file = doc.toFile();
  assert.ok(file.wheels.every(w => !w.cut.length));
  assert.ok(doc.load(file));
  assert.ok(doc.assign.every(x => x === BODY));
});

test('Diaboro has a single roof scoop, closed wheel wells and two banks of hollow tips', async () => {
  const model = await loadBody('ferrari-diaboro.glb'), parts = takeFittings(model);
  await fitWheels(model, 'car');
  const box = new THREE.Box3().setFromObject(model);
  const unit = (box.max.x - box.min.x) / 1000;
  const centre = (box.min.z + box.max.z) / 2;
  function hit(target, x, y, z, dx, dy, dz) {
    const origin = new THREE.Vector3(box.min.x + x*unit, box.min.y + y*unit, centre + z*unit);
    const ray = new THREE.Raycaster(origin, new THREE.Vector3(dx,dy,dz));
    return ray.intersectObject(target)[0]?.distance / unit;
  }
  const roof = () => hit(model, 570, 350, 0, 0,-1,0);
  assert.ok(roof() > 90 && roof() < 105, 'the original scoop is off and the roof is intact');
  const fittings = new THREE.Group().add(...parts);
  model.add(fittings);
  model.updateMatrixWorld(true);
  assert.ok(roof() > 50 && roof() < 65, 'the new crown stands above the roof');
  assert.equal(fittings.children.length, 2, 'two extra draws per near car');
  for (const side of [-1, 1]) {
    assert.ok(hit(fittings, 860, 110, side*300, 0,0,-side) < 170, 'liner behind rear tyre');
    for (const z of [64,93,122,151]) {
      const depth = (y) => hit(fittings, 1100, y, side*z, -1,0,0);
      assert.ok(depth(60) - depth(72) > 18, 'the bore is recessed behind the rim');
    }
    // Both lenses stand proud of the curved inset but sit inside the
    // body reveal. Measure against the panel directly above each lens.
    for (const z of [132,181]) {
      const lens = hit(fittings, 1100,168,side*z, -1,0,0);
      const panel = hit(fittings, 1100,190,side*z, -1,0,0);
      const reveal = hit(model, 1100,199,side*z, -1,0,0);
      assert.ok(panel - lens > 6 && panel - lens < 9, 'raised lens');
      assert.ok(lens - reveal > 3 && lens - reveal < 9, 'lens inside the lip');
    }
  }
});
