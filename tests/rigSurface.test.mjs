import './register-game.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
// Canvas textures are never read here: a stand-in is enough to build the models in Node.
if (!globalThis.document) {
  const context = new Proxy({}, { get: (_, key) => key === 'createRadialGradient' || key === 'createLinearGradient'
    ? () => ({ addColorStop() {} }) : key === 'getImageData' || key === 'createImageData'
      ? (...a) => ({ data: new Uint8ClampedArray(4 * a.at(-1) * a.at(-2)) }) : () => {}, set: () => true });
  globalThis.document = { createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => context }), createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {} }) };
}
const { RigSurface } = await import('../src/rendering/mech/rigSurface.ts');
const { buildFighter, updateFighterRockets } = await import('../src/rendering/vehicleLayer/fighterModel.ts');
const { buildDinoMech } = await import('../src/rendering/mech/mechModel.ts');
const { buildSpider } = await import('../src/rendering/vehicleLayer/spiderModel.ts');
const { MOVING_SHADOW_LAYER } = await import('../src/world3d/map/sunShadow.ts');

/** The scene as the vehicle layer has it: tiny map units, the surface drawn after the model. */
function stand(frame, root = frame) {
  const scene = new THREE.Scene(), parent = new THREE.Group();
  scene.scale.setScalar(3e-8);
  scene.position.set(0.47, 0.39, 0);
  scene.add(parent);
  parent.add(root);
  const surface = RigSurface.create(frame, () => true);
  if (surface) { scene.add(surface); surface.activate(); surface.follow(true); }
  return { scene, parent, surface };
}

/** Every triangle of the surface against the part it came from: same corners, same winding, same normal. */
function assertSamePicture(frame, surface, note) {
  const { geometry, skeleton, parts } = surface;
  const index = geometry.index, bone = geometry.attributes.skinIndex, inverse = frame.matrixWorld.clone().invert();
  const seen = parts.map(() => 0), at = new THREE.Vector3(), from = new THREE.Vector3(), toFrame = new THREE.Matrix4(), turn = new THREE.Matrix3();
  for (const { start, count, materialIndex } of geometry.groups) for (let i = start; i < start + count; i++) {
    const vertex = index.getX(i), b = bone.getX(vertex), part = parts[b], source = part.geometry;
    assert.equal(surface.material[materialIndex], part.material, note);
    const k = seen[b]++;
    const mirrored = toFrame.multiplyMatrices(inverse, part.matrixWorld).determinant() < 0;
    const corner = mirrored && k % 3 ? (k % 3 === 1 ? k + 1 : k - 1) : k;
    const own = source.index ? source.index.getX(corner) : corner;
    if (k % 7) continue;
    from.fromBufferAttribute(source.attributes.position, own).applyMatrix4(toFrame);
    at.fromBufferAttribute(geometry.attributes.position, vertex).applyMatrix4(skeleton.bones[b].matrixWorld);
    assert.ok(at.distanceTo(from) < 1e-4, `${note}: ${part.name} moved by ${at.distanceTo(from)}`);
    if (!source.attributes.normal) continue;
    from.fromBufferAttribute(source.attributes.normal, own).applyMatrix3(turn.getNormalMatrix(toFrame)).normalize();
    at.fromBufferAttribute(geometry.attributes.normal, vertex).applyMatrix3(turn.setFromMatrix4(skeleton.bones[b].matrixWorld)).normalize();
    if (from.lengthSq() > 0.5) assert.ok(at.dot(from) > 0.999, `${note}: a normal of ${part.name} turned`);
  }
  parts.forEach((part, b) => assert.equal(seen[b], part.geometry.index?.count ?? part.geometry.attributes.position.count, note));
}

const calls = (root) => { let n = 0; root.traverseVisible((o) => { if (o.isMesh && o.layers.isEnabled(0)) n += Array.isArray(o.material) ? o.geometry.groups.length : 1; }); return n; };

test('a fighting machine is drawn in a few calls with every part where it stood', () => {
  for (const [name, build, most] of [
    ['jet', () => { const root = buildFighter('#8d9eae'); return { root, frame: root.userData.airframe }; }, 0.6],
    ['T-rex', () => { const { root } = buildDinoMech('#637585'); return { root, frame: root }; }, 0.3],
    ['spider', () => { const { root } = buildSpider('#637585'); return { root, frame: root }; }, 0.7],
  ]) {
    const { root, frame } = build();
    const before = calls(root);
    const { scene, parent, surface } = stand(frame, root);
    assert.ok(surface, name);
    assert.ok(calls(root) + surface.material.length < before * most, `${name}: ${before} calls became ${calls(root)} + ${surface.material.length}`);
    for (const yaw of [0, 2.1]) {
      parent.rotation.y = yaw;
      surface.parts[0].parent.rotation.x += yaw * 0.1;
      scene.updateMatrixWorld(true);
      assertSamePicture(frame, surface, `${name} at ${yaw}`);
    }
    assert.ok(surface.parts.every((part) => part.layers.mask === 1 << MOVING_SHADOW_LAYER), 'the sun still sees the parts');
    surface.release();
    assert.equal(calls(root), before, `${name}: the parts are drawn again after the release`);
  }
});

test('two of a kind share one buffer, and the last one frees it', () => {
  const a = stand(buildFighter('#8d9eae').userData.airframe).surface, b = stand(buildFighter('#445566').userData.airframe).surface;
  assert.equal(a.geometry, b.geometry);
  assert.notEqual(a.material[0], b.material[0], 'each keeps its own paint');
  let freed = 0;
  a.geometry.addEventListener('dispose', () => freed++);
  a.release();
  assert.equal(freed, 0);
  b.release();
  assert.equal(freed, 1);
});

test('a spent rocket disappears from the surface', () => {
  const root = buildFighter('#8d9eae');
  const { scene, surface } = stand(root.userData.airframe, root);
  scene.updateMatrixWorld(true);
  const gone = () => surface.skeleton.bones.filter((bone) => bone.matrixWorld.determinant() === 0).length;
  const full = gone();
  updateFighterRockets(root, 99, -1);
  scene.updateMatrixWorld(true);
  assert.ok(gone() > full);
  surface.release();
});

const plate = (material, shift = 0) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0, shift), material); return mesh; };

test('parts that differ in a single coordinate are not taken for each other', () => {
  const build = (nudge) => {
    const root = new THREE.Group(), steel = new THREE.MeshPhongMaterial();
    for (let i = 0; i < 6; i++) {
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 18), steel);
      if (i === 3) mesh.geometry.attributes.position.array[700] += nudge;
      root.add(mesh);
    }
    return stand(root).surface;
  };
  const a = build(0), b = build(0.05);
  assert.notEqual(a.geometry, b.geometry);
  a.release();
  b.release();
});

test('mirrored parts keep their faces outward; unevenly scaled, glowing and bent ones stay apart', () => {
  const root = new THREE.Group(), steel = new THREE.MeshPhongMaterial();
  const plain = Array.from({ length: 5 }, () => plate(steel)), mirrored = plate(steel), flat = plate(steel), glow = plate(new THREE.MeshBasicMaterial({ transparent: true })), skin = plate(steel);
  mirrored.scale.x = -1;
  flat.scale.y = 0.2;
  root.add(...plain, mirrored, flat, glow, skin);
  const { scene, surface } = stand(root);
  assert.ok(surface.parts.includes(mirrored));
  assert.ok(!surface.parts.includes(flat) && !surface.parts.includes(glow));
  scene.updateMatrixWorld(true);
  assertSamePicture(root, surface, 'mirrored');
  assert.equal(surface.stale, false);
  assert.equal(surface.behind, false);
  // a skin that is bent in the game goes back to being drawn by itself
  skin.geometry.attributes.position.needsUpdate = true;
  assert.equal(surface.behind, true);
  surface.release();
  const again = RigSurface.create(root, () => true);
  assert.ok(!again.parts.includes(skin));
  assert.equal(again.stale || again.behind, false);
  // bent before it was ever shown: the parts go on being drawn one by one
  plain[1].geometry.attributes.position.needsUpdate = true;
  again.activate();
  assert.equal(plain[1].layers.mask, 1);
  // another finish on one part: to be put together anew
  plain[0].material = new THREE.MeshStandardMaterial();
  assert.equal(again.stale, true);
  again.release();
});

test('nothing is put together before its shaders are ready', async () => {
  const build = () => { const root = new THREE.Group(), steel = new THREE.MeshPhongMaterial({ flatShading: true }); root.add(...Array.from({ length: 6 }, () => plate(steel))); return root; };
  assert.equal(RigSurface.create(build()), null);
  await RigSurface.warm(build(), async () => false);
  assert.equal(RigSurface.create(build()), null, 'the context was lost half-way');
  let sample;
  assert.equal((await RigSurface.warm(build(), async (surface) => { sample = surface.geometry; return true; })).length, 1);
  const surface = RigSurface.create(build());
  assert.equal(surface.geometry, sample, 'the buffer of the sample serves the machines that come');
  surface.release();
  const other = build();
  for (const part of other.children) part.material.side = THREE.DoubleSide;
  assert.equal(RigSurface.create(other), null, 'a finish with another shader waits for its own');
});
