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
  // a caster three draws with its own shader: no depth variant, left out of the map
  const odd = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  odd.castShadow = true;
  odd.layers.enable(SHADOW_LAYER);
  // the ground: not a caster
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(500, 500), lit);
  root.add(house, odd, ground);
  root.updateMatrixWorld(true);
  return { root, house, odd, ground, lit };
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
  const { root, house, odd, lit } = world();
  shadow.update(fake.renderer, root, new THREE.Vector3(), STILL, SUN, 1);
  const [draw] = fake.seen;
  const variant = draw.materials.get(house) as THREE.ShaderMaterial;
  assert.notEqual(variant, lit);
  assert.equal(variant.vertexShader, lit.vertexShader);
  assert.equal(variant.uniforms, lit.uniforms, 'the same uniforms: the depth pass moves with the drawn shape');
  assert.ok('SHADOW_PASS' in variant.defines);
  assert.equal(variant.colorWrite, false);
  assert.equal(draw.visible.get(odd), false, 'no depth variant: left out');
  // all as it was, and the target given back
  assert.equal(house.material, lit);
  assert.equal(odd.visible, true);
  assert.equal(fake.bound(), null);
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
