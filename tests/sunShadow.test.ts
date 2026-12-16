import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { NO_SHADOW_MAP, SHADOW_LAYER, SunShadow, shadowUniforms } from '../src/world3d/map/sunShadow.ts';

/** Just what the shadow map asks of a renderer; records what each draw saw. */
function fakeRenderer() {
  const seen: { materials: Map<THREE.Object3D, THREE.Material>; visible: Map<THREE.Object3D, boolean> }[] = [];
  let bound: THREE.WebGLRenderTarget | null = null;
  const renderer = {
    getRenderTarget: () => bound,
    setRenderTarget(target: THREE.WebGLRenderTarget | null) { bound = target; },
    initRenderTarget() {},
    compile() {},
    properties: { get: () => ({ currentProgram: { isReady: () => true } }) },
    render(root: THREE.Object3D) {
      const materials = new Map<THREE.Object3D, THREE.Material>(), visible = new Map<THREE.Object3D, boolean>();
      root.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        materials.set(o, (o as THREE.Mesh).material as THREE.Material);
        visible.set(o, o.visible);
      });
      seen.push({ materials, visible });
    },
  };
  return { renderer: renderer as unknown as THREE.WebGLRenderer, seen, bound: () => bound };
}

const SUN = new THREE.Vector3(-0.3, 0.6, 0.74).normalize();
const STILL = new THREE.Vector3();

function world() {
  const root = new THREE.Group();
  const lit = new THREE.ShaderMaterial({ vertexShader: 'void main() { gl_Position = vec4(0.0); }', fragmentShader: 'void main() {}' });
  const house = new THREE.Mesh(new THREE.BoxGeometry(10, 20, 10), lit);
  house.position.set(5, 10, 5);
  house.castShadow = true;
  house.layers.enable(SHADOW_LAYER);
  // a caster three draws with its own shader (a parked car's paint): plain depth for it
  const car = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
  car.layers.enable(SHADOW_LAYER);
  // see-through (a car's glass): left out of the map
  const odd = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ transparent: true }));
  odd.castShadow = true;
  odd.layers.enable(SHADOW_LAYER);
  // the ground: not a caster
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), lit);
  root.add(house, car, odd, ground);
  root.updateMatrixWorld(true);
  return { root, house, car, odd, ground, lit };
}

test('the map is centred ahead of the car, looks down the sun, and maps a point and its shadow alike', () => {
  const uniforms = shadowUniforms();
  const shadow = new SunShadow(uniforms);
  shadow.setMode('soft');
  const { renderer } = fakeRenderer();
  const { root } = world();
  const car = new THREE.Vector3(100, 30, -40);
  assert.equal(shadow.update(renderer, root, car, new THREE.Vector3(0, 0, -1), SUN, 1), true);
  assert.equal(uniforms.uShadowParams.value.x, 1);
  assert.equal(uniforms.uShadowParams.value.w, 1, 'soft: four reads');
  const m = uniforms.uShadowMatrix.value;
  // the centre: 30% of the half side (340 m) ahead, in the middle of the map, half-way down its depth
  const centre = new THREE.Vector3(100, 30, -40 - 0.3 * 340).applyMatrix4(m);
  // (within half a texel: the map moves in whole texels)
  const halfTexel = 0.5 / 3072 + 1e-6;
  assert.ok(Math.abs(centre.x - 0.5) < halfTexel && Math.abs(centre.y - 0.5) < halfTexel, `centre at ${centre.x}, ${centre.y}`);
  assert.ok(Math.abs(centre.z - 0.5) < 1e-3);
  // a roof 40 m up the sun's ray from a point on the ground lands on the same texel, nearer the sun
  const ground = new THREE.Vector3(120, 30, -60);
  const roof = ground.clone().addScaledVector(SUN, 40);
  const a = ground.clone().applyMatrix4(m), b = roof.clone().applyMatrix4(m);
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < 1e-6);
  assert.ok(b.z < a.z, 'the roof is nearer the sun');
  assert.ok(uniforms.uShadowMap.value !== NO_SHADOW_MAP);
  assert.equal(uniforms.uShadowMap.value.compareFunction, THREE.LessEqualCompare);
});

test('the map is drawn again only when the car has gone far, the sun has turned, or something in it changed', () => {
  const uniforms = shadowUniforms();
  const shadow = new SunShadow(uniforms);
  shadow.setMode('hard');
  const { renderer, seen } = fakeRenderer();
  const { root, house } = world();
  const car = new THREE.Vector3(0, 0, 0);
  let now = 1000;
  assert.equal(shadow.update(renderer, root, car, STILL, SUN, 1, now), true);
  // a few metres on: the same map
  car.x += 20;
  assert.equal(shadow.update(renderer, root, car, STILL, SUN, 1, now += 16), false);
  // past a fifth of the half side (340 m): moved
  car.x += 60;
  assert.equal(shadow.update(renderer, root, car, STILL, SUN, 1, now += 16), true);
  // the sun a degree on
  const later = SUN.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 180);
  assert.equal(shadow.update(renderer, root, car, STILL, later, 1, now += 16), true);
  // a change far outside the map is ignored; one inside it is drawn, at most so often
  const far = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1));
  far.position.set(5000, 0, 5000);
  far.updateMatrixWorld(true);
  shadow.touched(far);
  assert.equal(shadow.update(renderer, root, car, STILL, later, 1, now += 500), false);
  shadow.touched(house);
  assert.equal(shadow.update(renderer, root, car, STILL, later, 1, now += 500), true);
  assert.equal(seen.length, 4);
  // night (no strength): nothing drawn, the shadows read as lit
  assert.equal(shadow.update(renderer, root, car.set(900, 0, 900), STILL, later, 0, now += 500), false);
  assert.equal(uniforms.uShadowParams.value.x, 0);
});

test('near shadow yields one content refresh to the wide map but never delays placement', () => {
  const near = new SunShadow(shadowUniforms(), 'near');
  near.setMode('soft');
  const { renderer } = fakeRenderer();
  const { root } = world();
  const focus = new THREE.Vector3();
  const update = (now: number) => near.update(renderer, root, focus, STILL, SUN, 1, now, 0, true);
  assert.equal(update(0), true);
  near.touched();
  assert.equal(update(400), false);
  assert.equal(update(416), true);
  assert.equal(update(432), false);
  near.touched();
  focus.x = 100;
  assert.equal(update(900), true);
  assert.equal(near.draws, 3);
});

test('the higher the car flies, the wider the map reaches, in steps that do not flicker', () => {
  const uniforms = shadowUniforms();
  const shadow = new SunShadow(uniforms);
  shadow.setMode('hard');
  const { renderer } = fakeRenderer();
  const { root } = world();
  const car = new THREE.Vector3(0, 0, 0);
  let now = 1000;
  shadow.update(renderer, root, car, STILL, SUN, 1, now, 0);
  const ground = uniforms.uShadowArea.value.w;
  assert.ok(Math.abs(ground - 340 * 0.95) < 1e-6, `on the ground: ${ground}`);
  // a few metres up: the same map
  assert.equal(shadow.update(renderer, root, car, STILL, SUN, 1, now += 16, 5), false);
  // a plane 100 m up: a wider map, drawn again
  assert.equal(shadow.update(renderer, root, car, STILL, SUN, 1, now += 16, 100), true);
  const high = uniforms.uShadowArea.value.w;
  assert.ok(high > ground * 1.8, `100 m up: ${high}`);
  // a little lower, round the step's edge: kept
  assert.equal(shadow.update(renderer, root, car, STILL, SUN, 1, now += 16, 90), false);
  // far up: no further than the last step, and not drawn every frame there
  shadow.update(renderer, root, car, STILL, SUN, 1, now += 16, 2000);
  assert.ok(uniforms.uShadowArea.value.w <= 340 * 1.2 ** 6 * 0.95 + 1e-6);
  assert.equal(shadow.update(renderer, root, car, STILL, SUN, 1, now += 16, 2000), false);
  // back on the ground: the near map again
  shadow.update(renderer, root, car, STILL, SUN, 1, now += 16, 0);
  assert.ok(Math.abs(uniforms.uShadowArea.value.w - ground) < 1e-6);
});

test('only casters are drawn, each with a depth variant of its own shader, and everything is put back', () => {
  const uniforms = shadowUniforms();
  const shadow = new SunShadow(uniforms);
  shadow.setMode('soft');
  const fake = fakeRenderer();
  const { root, house, car, odd, lit } = world();
  shadow.update(fake.renderer, root, new THREE.Vector3(), STILL, SUN, 1);
  const [draw] = fake.seen;
  const variant = draw.materials.get(house) as THREE.ShaderMaterial;
  assert.notEqual(variant, lit);
  assert.equal(variant.vertexShader, lit.vertexShader);
  assert.equal(variant.uniforms, lit.uniforms, 'the same uniforms: the depth pass moves with the drawn shape');
  assert.ok('SHADOW_PASS' in variant.defines);
  assert.equal(variant.colorWrite, false);
  const plain = draw.materials.get(car) as THREE.MeshBasicMaterial;
  assert.ok(plain instanceof THREE.MeshBasicMaterial && plain.colorWrite === false, 'a standard material: plain depth');
  assert.equal(draw.materials.has(odd), false, 'see-through: omitted from the submitted batch');
  assert.equal(draw.materials.size, 2, 'only accepted leaves are visited by the renderer');
  // all as it was, and the target given back
  assert.equal(house.material, lit);
  assert.equal(odd.visible, true);
  assert.equal(fake.bound(), null);
});

test('a wide building sphere cannot force a block outside the light box into the shadow map', () => {
  const { root, house, lit } = world();
  house.layers.disable(0);
  house.geometry.setAttribute('aFacade', house.geometry.attributes.position);
  house.geometry.computeBoundingBox();
  house.geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 3000);
  house.geometry.userData.groundSpan = [1000,1000];
  lit.uniforms.uExag = { value: 1 };
  house.position.set(0,-1000,0);
  root.updateMatrixWorld(true);
  for (const kind of ['near','wide'] as const) {
    for (const relief of [0,1]) {
      const shadow = new SunShadow(shadowUniforms(), kind);
      shadow.setMode('soft');
      const {renderer,seen} = fakeRenderer();
      lit.uniforms.uExag.value = relief;
      shadow.update(renderer,root,STILL,STILL,SUN,1);
      assert.equal(seen[0].materials.has(house), relief === 1);
      assert.ok(house.visible && !house.layers.isEnabled(0));
      shadow.dispose();
    }
  }
});

test('shadow culling trims only a hidden suffix and restores instance slots after success and failure', () => {
  const geometry = new THREE.BoxGeometry();
  geometry.computeBoundingSphere();
  geometry.setAttribute('iGround', new THREE.InstancedBufferAttribute(new Float32Array(4), 1));
  const material = new THREE.ShaderMaterial({ defines: { FADE: '' }, uniforms: {
    uCameraPos: { value: STILL }, uExag: { value: 1 }, uFade: { value: new THREE.Vector2(10, 100) },
    uFadePivot: { value: STILL },
  } });
  const mesh = new THREE.InstancedMesh(geometry,material,4);
  mesh.layers.enable(SHADOW_LAYER);
  for (const [i,x] of [300,0,350,400].entries()) mesh.setMatrixAt(i,new THREE.Matrix4().makeTranslation(x,0,0));
  const original = mesh.instanceMatrix.array.slice();
  const root = new THREE.Group().add(mesh);
  root.updateMatrixWorld(true);
  for (const fail of [false,true]) {
    const shadow = new SunShadow(shadowUniforms(), 'near');
    shadow.setMode('soft');
    const {renderer} = fakeRenderer();
    let submitted = 0;
    renderer.render = () => {
      submitted = mesh.count;
      if (fail) throw new Error('test interruption');
    };
    const draw = () => shadow.update(renderer,root,STILL,STILL,SUN,1);
    if (fail) assert.throws(draw,/test interruption/); else draw();
    assert.equal(submitted,2);
    assert.equal(mesh.count,4);
    assert.deepEqual(mesh.instanceMatrix.array,original);
    shadow.dispose();
  }
});

test('a failed shadow render restores caster state and releases borrowed meshes', () => {
  const shadow = new SunShadow(shadowUniforms());
  shadow.setMode('soft');
  const { root, house, car, odd, lit } = world();
  car.frustumCulled = false;
  const fake = fakeRenderer();
  const render = fake.renderer.render;
  let batch: THREE.Object3D | undefined;
  fake.renderer.render = scene => {
    batch = scene;
    assert.equal(house.parent, root);
    assert.equal(house.frustumCulled, false);
    throw Error('shadow failure');
  };
  assert.throws(() => shadow.update(fake.renderer, root, STILL, STILL, SUN, 1), /shadow failure/);
  assert.equal(batch?.children.length, 0);
  assert.equal(house.material, lit);
  assert.equal(house.frustumCulled, true);
  assert.equal(car.frustumCulled, false);
  assert.equal(odd.visible, true);
  assert.equal(fake.bound(), null);
  fake.renderer.render = render;
  assert.equal(shadow.update(fake.renderer, root, STILL, STILL, SUN, 1), true);
  assert.equal(fake.seen[0].materials.size, 2);
});

test('nested shadow casters retain their hierarchy and are visited once', () => {
  const shadow = new SunShadow(shadowUniforms());
  shadow.setMode('hard');
  const { root, house, car } = world();
  house.add(car);
  root.updateMatrixWorld(true);
  let visits = 0;
  const { renderer } = fakeRenderer();
  renderer.render = scene => scene.traverseVisible(obj => { if (obj === car) visits++; });
  shadow.update(renderer, root, STILL, STILL, SUN, 1);
  assert.equal(visits, 1);
  assert.equal(car.parent, house);
});

test('off: no map, a comparing stand-in bound, nothing drawn', () => {
  const uniforms = shadowUniforms();
  assert.equal(uniforms.uShadowMap.value, NO_SHADOW_MAP);
  assert.equal(NO_SHADOW_MAP.compareFunction, THREE.LessEqualCompare, 'a shadow sampler needs a comparing texture bound');
  const shadow = new SunShadow(uniforms);
  shadow.setMode('soft');
  const { renderer, seen } = fakeRenderer();
  shadow.update(renderer, world().root, new THREE.Vector3(), STILL, SUN, 1);
  shadow.setMode('off');
  assert.equal(uniforms.uShadowMap.value, NO_SHADOW_MAP);
  assert.equal(uniforms.uShadowParams.value.x, 0);
  assert.equal(shadow.update(renderer, world().root, new THREE.Vector3(), STILL, SUN, 1), false);
  assert.equal(seen.length, 1);
});

test('the near map writes its own uniforms, about 4-5 cm a texel, and does not grow with height', () => {
  const uniforms = shadowUniforms();
  const wide = new SunShadow(uniforms);
  const near = new SunShadow(uniforms, true);
  wide.setMode('soft');
  near.setMode('soft');
  const fake = fakeRenderer();
  const { root } = world();
  wide.update(fake.renderer, root, new THREE.Vector3(), STILL, SUN, 1, 0, 0);
  near.update(fake.renderer, root, new THREE.Vector3(), STILL, SUN, 1, 0, 300);
  assert.notEqual(uniforms.uNearMap.value, uniforms.uShadowMap.value);
  assert.equal(uniforms.uNearParams.value.x, 1);
  const texel = uniforms.uNearParams.value.y;
  assert.ok(texel > 0.03 && texel < 0.06, `${texel} m a texel`);
  assert.ok(uniforms.uShadowParams.value.y > texel * 4, 'the wide map is far coarser');
  assert.ok(uniforms.uNearArea.value.w < 50, 'its square stays small even 300 m up');
  near.update(fake.renderer, root, new THREE.Vector3(), STILL, SUN, 0);
  assert.equal(uniforms.uNearParams.value.x, 0, 'strength 0: not read');
  assert.equal(uniforms.uShadowParams.value.x, 1, 'the wide one untouched');
});

test('the moving map: drawn every frame there is something in it, with just that, its solid parts alone', () => {
  const uniforms = shadowUniforms();
  const moving = new SunShadow(uniforms, 'moving');
  moving.setMode('soft');
  const fake = fakeRenderer();
  const clears: number[] = [];
  Object.assign(fake.renderer, { autoClear: true, clear: () => clears.push(fake.seen.length) });
  const scene = new THREE.Scene();
  const car = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(4, 1.3, 2), new THREE.MeshStandardMaterial());
  const glass = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.5, 1.8), new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.4 }));
  const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), new THREE.MeshStandardMaterial());
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), new THREE.MeshBasicMaterial());
  lamp.userData.halo = true;
  car.add(body, glass, bolt, lamp);
  const hiddenLOD = new THREE.Group();
  hiddenLOD.visible = false;
  hiddenLOD.updateWorldMatrix = () => assert.fail('hidden LOD visited during moving pass');
  car.add(hiddenLOD);
  const { root: city } = world();
  scene.add(city, car);
  scene.updateMatrixWorld(true);
  const focus = new THREE.Vector3();
  // nothing handed to it: not drawn, not read
  assert.equal(moving.drawMoving(fake.renderer, [], focus, STILL, SUN, 1), false);
  assert.equal(uniforms.uMoveParams.value.x, 0);
  assert.equal(fake.seen.length, 0);
  // in reach: the car, on the ground; a jet 300 m up with a low sun, its shadow far past the map, not
  assert.equal(moving.castsAt(new THREE.Vector3(20, 0, 10), 0), true);
  assert.equal(moving.castsAt(new THREE.Vector3(20, 300, 10), 300), false);
  assert.equal(moving.castsAt(new THREE.Vector3(150, 0, 0), 0), false, 'past its 100 m');
  car.position.x = 5;
  body.position.x = 2;
  for (let frame = 0; frame < 3; frame++) assert.equal(moving.drawMoving(fake.renderer, [car], focus, STILL, SUN, 1), true);
  assert.equal(body.matrixWorld.elements[12], 7);
  assert.equal(fake.seen.length, 3, 'every frame');
  assert.deepEqual(clears, [0, 1, 2], 'cleared before each');
  const original = body.updateWorldMatrix;
  body.updateWorldMatrix = () => assert.fail('prepared moving caster updated twice');
  assert.equal(moving.drawMoving(fake.renderer, [car], focus, STILL, SUN, 1, true), true);
  body.updateWorldMatrix = original;
  const drawn = fake.seen[2];
  assert.equal(drawn.materials.has(city.children[0]), false, 'the city is not in it');
  assert.equal(drawn.visible.get(body), true);
  assert.notEqual(drawn.materials.get(body), body.material, 'depth alone');
  for (const part of [glass, bolt, lamp]) assert.equal(drawn.visible.get(part), false);
  assert.equal(glass.visible && bolt.visible && lamp.visible, true, 'shown again after');
  assert.equal((fake.renderer as unknown as { autoClear: boolean }).autoClear, true);
  assert.equal(uniforms.uMoveParams.value.x, 1);
  assert.notEqual(uniforms.uMoveMap.value, NO_SHADOW_MAP);
  const texel = uniforms.uMoveParams.value.y;
  assert.ok(texel > 0.05 && texel < 0.08, `${texel} m a texel`);
  // gone from the scene: not drawn though still handed over
  scene.remove(car);
  assert.equal(moving.drawMoving(fake.renderer, [car], focus, STILL, SUN, 1), false);
  assert.equal(uniforms.uMoveParams.value.x, 0);
  // the wide map's own uniforms are its own
  assert.equal(uniforms.uShadowMap.value, NO_SHADOW_MAP);
});
