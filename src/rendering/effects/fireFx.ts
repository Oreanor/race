import * as THREE from 'three';
import { fireEye } from './WreckFire.ts';

// The dragon's fire, drawn by shaders in one style: billowing noise that streams with the fire, hottest
// where the eye looks straight into it, cooling through orange to dark red at the ragged edges.
// - a fireball: a ball of churning fire (its glow round it);
// - its burst: the same ball swelling and tearing apart as it cools;
// - a pillar of fire: a jet of liquid fire pouring up out of the ground, with a rolling ring of fire
//   at its head that dissolves at the top as the jet burns away.

// (every side drawn, the faces turned from the eye thrown away in the shader: the vehicle layer's projection
// mirrors its frame, which turns front faces into back ones)
// (the eye is the camera in the vehicle layer's frame, set every frame: the layer's camera has no position of its own)
/** seconds, shared by every fire material (set as each fire is drawn) */
const fireTime = { value: 0 };
const tick = () => { fireTime.value = performance.now() / 1000; };

const NOISE = /* glsl */ `
  float hash3(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
  float noise3(vec3 p) {
    vec3 i = floor(p), f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), u.x), mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), u.x), u.y),
               mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), u.x), mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), u.x), u.y), u.z);
  }
  float fbm3(vec3 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise3(p); p = p * 2.07 + vec3(1.7, 9.2, 3.1); a *= 0.5; }
    return v;
  }
  // heat 0…1+ to fire: dark red at the edges, orange, yellow, a pale yellow core (linear)
  vec3 fireRamp(float h) {
    vec3 c = mix(vec3(0.28, 0.025, 0.008), vec3(1.0, 0.22, 0.02), smoothstep(0.18, 0.45, h));
    c = mix(c, vec3(1.0, 0.55, 0.08), smoothstep(0.45, 0.7, h));
    c = mix(c, vec3(1.0, 0.86, 0.45), smoothstep(0.72, 1.05, h));
    return c * (1.0 + 0.5 * smoothstep(0.75, 1.15, h));
  }
`;

const LIT_VERTEX = /* glsl */ `
  varying vec3 vObject;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec2 vUv;
  void main() {
    vObject = position;
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/** A ball of fire's surface pushed in and out by the same billows that churn through it. */
const BALL_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uLump;
  varying vec3 vObject;
  varying vec3 vNormal;
  varying vec3 vWorld;
  ${NOISE}
  void main() {
    vObject = position;
    vec3 dir = normalize(position);
    float t = uTime + uSeed * 7.0;
    float n = fbm3(dir * 1.7 + uSeed * 13.0 + vec3(0.0, -t * 1.1, 0.0));
    vec4 world = modelMatrix * vec4(position * (1.0 + (n - 0.5) * uLump), 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/** A ball of fire: churning noise rising through it; `uBurn` 0 → 1 tears it into rags and cools it (a burst). */
const BALL_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uBurn;
  uniform float uSeed;
  uniform float uOpacity;
  uniform float uFeather;
  varying vec3 vObject;
  varying vec3 vNormal;
  varying vec3 vWorld;
  uniform vec3 uEye;
  ${NOISE}
  void main() {
    vec3 eye = normalize(uEye - vWorld);
    float facing = dot(normalize(vNormal), eye);
    if (facing < 0.0) discard;
    vec3 p = normalize(vObject) * 1.9 + uSeed * 13.0;
    float t = uTime + uSeed * 7.0;
    vec3 warp = vec3(noise3(p + vec3(0.0, -t * 0.9, 0.0)), noise3(p * 1.3 + vec3(5.2, -t * 0.7, 2.8)), noise3(p + vec3(2.1, 7.7, -t * 0.8)));
    float n = fbm3(p * 1.5 + warp * 1.6 + vec3(0.0, -t * 1.5, 0.0));
    float heat = 0.12 + 0.88 * facing * facing + (n - 0.5) * 1.6 - uBurn * 0.7;
    if (uBurn > 0.0 && n * 0.95 + facing * 0.3 - 0.1 < uBurn * 0.95) discard;
    float alpha = uOpacity * smoothstep(0.02, 0.25, heat + 0.25 * (1.0 - uBurn));
    float wisps = smoothstep(0.2, 0.91, facing * (0.62 + n * 0.85));
    alpha *= mix(1.0, wisps, uFeather);
    gl_FragColor = vec4(fireRamp(heat), alpha);
    #include <colorspace_fragment>
  }
`;

/** The glow round a fireball: soft, brightest through the middle, gone at its rim. */
const GLOW_FRAGMENT = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uEye;
  varying vec3 vNormal;
  varying vec3 vWorld;
  void main() {
    vec3 eye = normalize(uEye - vWorld);
    float facing = dot(normalize(vNormal), eye);
    if (facing < 0.0) discard;
    gl_FragColor = vec4(1.0, 0.32, 0.04, uOpacity * facing * facing * facing);
    #include <colorspace_fragment>
  }
`;

/** The pillar's jet: fire streaming up it in long streaks, rippling as it pours, ragged at the sides. */
const JET_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uLength;
  uniform float uSeed;
  uniform float uFlare;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec2 vUv;
  void main() {
    vUv = uv;
    float a = uv.x * 6.2831853, t = uTime + uSeed * 9.0;
    float flare = max(0.0, (position.y - 0.8) / 0.2);
    // bulges running up it, a little off round
    float y = position.y * uLength;
    float swell = 1.0 + 0.07 * sin(y * 0.55 - t * 7.0 + a * 2.0) + 0.05 * sin(y * 1.3 - t * 11.0 - a * 3.0);
    swell += 1.4 * flare * flare * uFlare;
    vec3 p = vec3(position.x * swell, position.y, position.z * swell);
    vec4 world = modelMatrix * vec4(p, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;
const JET_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uLength;
  uniform float uSeed;
  uniform float uSink;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec2 vUv;
  uniform vec3 uEye;
  ${NOISE}
  void main() {
    vec3 eye = normalize(uEye - vWorld);
    float facing = dot(normalize(vNormal), eye);
    if (facing < 0.0) discard;
    float a = vUv.x * 6.2831853, t = uTime + uSeed * 9.0;
    // round the jet (seamless) and up it in metres of its own girth, streaming up fast: long streaks
    vec3 p = vec3(cos(a) * 2.6, sin(a) * 2.6, vUv.y * uLength * 0.22 - t * 2.6) + uSeed * 17.0;
    float n = fbm3(vec3(p.xy, p.z * 0.3));
    float fine = noise3(vec3(p.xy * 2.6, p.z * 1.2 - t * 1.5));
    float heat = 0.22 + 0.95 * pow(facing, 0.8) + (n - 0.5) * 1.1 + (fine - 0.5) * 0.35;
    // into the ring at its head; full at the foot
    heat -= smoothstep(0.93, 1.0, vUv.y) * 0.7;
    float front = mix(1.28, 0.0, smoothstep(0.12, 1.0, uSink));
    float dissolve = 1.0 - smoothstep(front - 0.28, front, vUv.y + (n - 0.5) * 0.25);
    float fade = 1.0 - smoothstep(0.72, 1.0, uSink);
    heat *= 1.0 - 0.5 * uSink;
    float alpha = smoothstep(0.1, 0.36, heat) * dissolve * fade;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(fireRamp(heat), alpha);
    #include <colorspace_fragment>
  }
`;

/** The ring's tube, lumpy with the billows that roll round it. */
const RING_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    vUv = uv;
    float t = uTime + uSeed * 5.0;
    float a = uv.x * 6.2831853, b = uv.y * 6.2831853 + t * 1.3;
    vec3 q = vec3((1.0 + 0.4 * cos(b)) * cos(a), 0.4 * sin(b), (1.0 + 0.4 * cos(b)) * sin(a));
    float n = fbm3(q * 2.3 + uSeed * 11.0);
    vec4 world = modelMatrix * vec4(position + normal * (n - 0.45) * 0.42, 1.0);
    vWorld = world.xyz;
    vNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/** The ring at its head: a vortex of fire rolling over and over, up through its middle and down its outside. */
const RING_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uSeed;
  uniform float uFade;
  uniform vec3 uEye;
  varying vec3 vNormal;
  varying vec3 vWorld;
  varying vec2 vUv;
  ${NOISE}
  void main() {
    vec3 eye = normalize(uEye - vWorld);
    float facing = dot(normalize(vNormal), eye);
    if (facing < 0.0) discard;
    float t = uTime + uSeed * 5.0;
    float a = vUv.x * 6.2831853, b = vUv.y * 6.2831853 + t * 1.3;
    // a point on a still torus, the tube turned by the roll: noise on it rolls with the ring
    vec3 q = vec3((1.0 + 0.4 * cos(b)) * cos(a), 0.4 * sin(b), (1.0 + 0.4 * cos(b)) * sin(a));
    float n = fbm3(q * 2.3 + uSeed * 11.0);
    float fine = noise3(q * 6.0 + vec3(0.0, -t * 0.8, 0.0));
    float heat = 0.1 + 0.75 * facing + (n - 0.5) * 1.6 + (fine - 0.5) * 0.4 - 0.15 * sin(b);
    heat *= uFade;
    float alpha = smoothstep(0.06, 0.32, heat) * uFade * smoothstep(0.0, 0.38, facing);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(fireRamp(heat), alpha);
    #include <colorspace_fragment>
  }
`;

const sphere = new THREE.SphereGeometry(1, 32, 20);

function ballMaterial(seed: number, transparent: boolean, lump = 0.3, feather = 0) {
  return new THREE.ShaderMaterial({
    uniforms: { uEye: fireEye, uTime: fireTime, uBurn: { value: 0 }, uSeed: { value: seed }, uOpacity: { value: 1 }, uLump: { value: lump },
      uFeather: { value: feather } },
    vertexShader: BALL_VERTEX, fragmentShader: BALL_FRAGMENT,
    transparent, depthWrite: !transparent, side: THREE.DoubleSide,
  });
}

function glowMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uEye: fireEye, uOpacity: { value: 0.4 } },
    vertexShader: LIT_VERTEX, fragmentShader: GLOW_FRAGMENT,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
}

let sharedBall: THREE.ShaderMaterial | null = null;
let sharedCharge: THREE.ShaderMaterial | null = null;
let sharedGlow: THREE.ShaderMaterial | null = null;

/**
 * A fireball's shape, one unit of scale: a ball of churning fire `radius` across (child 0) in a glow
 * (child 1, scaled on the group). Every fireball in flight shares its materials.
 */
export function fireBall(radius: number, chargeSeed?: number) {
  const group = new THREE.Group();
  const material = chargeSeed === undefined
    ? (sharedBall ??= ballMaterial(0.37, false))
    : (sharedCharge ??= ballMaterial(0, true, 0.65, 1));
  const core = new THREE.Mesh(sphere, material);
  const glow = new THREE.Mesh(sphere, sharedGlow ??= glowMaterial());
  core.scale.setScalar(radius);
  core.onBeforeRender = () => {
    tick();
    if (chargeSeed !== undefined) {
      material.uniforms.uSeed.value = chargeSeed;
      material.uniformsNeedUpdate = true;
    }
  };
  glow.renderOrder = 1;
  group.add(core, glow);
  return group;
}

/** A fireball's burst: the ball swelling and tearing apart into rags of cooling fire. */
export class FireBurst {
  readonly group = new THREE.Group();
  private ball: THREE.ShaderMaterial;
  private glow: THREE.ShaderMaterial;
  private core: THREE.Mesh;
  private halo: THREE.Mesh;

  constructor(seed = Math.random()) {
    this.ball = ballMaterial(seed, true, 0.45);
    this.glow = glowMaterial();
    this.core = new THREE.Mesh(sphere, this.ball);
    this.halo = new THREE.Mesh(sphere, this.glow);
    this.core.onBeforeRender = tick;
    this.core.renderOrder = 14;
    this.halo.renderOrder = 15;
    this.group.add(this.core, this.halo);
  }

  /** `radius`: the ball's own (m); `t` 0 → 1 through the burst */
  set(radius: number, t: number) {
    const swell = 1 + 1.6 * (1 - (1 - t) ** 3);
    this.core.scale.setScalar(radius * swell);
    this.halo.scale.setScalar(radius * swell * 1.35);
    this.ball.uniforms.uBurn.value = Math.min(1, t ** 0.8 * 1.05);
    this.ball.uniforms.uOpacity.value = 1 - t ** 3;
    this.glow.uniforms.uOpacity.value = 0.5 * (1 - t) ** 2;
  }

  dispose() {
    this.group.removeFromParent();
    this.ball.dispose();
    this.glow.dispose();
  }
}

// the jet: a tube a unit high, narrowing a little to its head
// (its head flares out into the ring in the shader, while the ring is on it)
const jetGeometry = new THREE.LatheGeometry(Array.from({ length: 33 }, (_, i) => {
  const y = i / 32;
  // (eased in and out: a kink in it shows as a band across the fire)
  return new THREE.Vector2(1 - 0.12 * (1 - Math.cos(Math.PI * Math.min(1, y / 0.6))), y);
}), 40);
// the ring: lying level
const ringGeometry = new THREE.TorusGeometry(1, 0.4, 24, 64).rotateX(-Math.PI / 2);

/** A pillar of fire: a jet pouring up out of the ground, a rolling ring of fire at its head. */
export class FirePillarFx {
  readonly group = new THREE.Group();
  private jet: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private ring: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private dome: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(seed = Math.random()) {
    this.jet = new THREE.Mesh(jetGeometry, new THREE.ShaderMaterial({
      uniforms: { uEye: fireEye, uTime: fireTime, uLength: { value: 10 }, uSeed: { value: seed }, uSink: { value: 0 }, uFlare: { value: 1 } },
      vertexShader: JET_VERTEX, fragmentShader: JET_FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    this.ring = new THREE.Mesh(ringGeometry, new THREE.ShaderMaterial({
      uniforms: { uEye: fireEye, uTime: fireTime, uSeed: { value: seed }, uFade: { value: 1 } },
      vertexShader: RING_VERTEX, fragmentShader: RING_FRAGMENT, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    }));
    // the head of the jet, where it pours into the ring
    this.dome = new THREE.Mesh(sphere, ballMaterial(seed, true, 0.45, 1));
    for (const mesh of [this.jet, this.ring, this.dome]) {
      mesh.frustumCulled = false;
      mesh.onBeforeRender = tick;
    }
    this.jet.renderOrder = 14;
    this.dome.renderOrder = 14;
    this.ring.renderOrder = 15;
    this.group.add(this.jet, this.dome, this.ring);
  }

  /**
   * `height`: the jet now (m); `width` (m); `rise` 0 → 1 as it climbs;
   * `sink` 0 → 1 as it burns away from the top down.
   */
  set(height: number, width: number, rise: number, sink: number) {
    const radius = width * 0.22;
    this.jet.visible = height > 1;
    this.jet.scale.set(radius, Math.max(1, height), radius);
    this.jet.material.uniforms.uLength.value = Math.max(1, height) / radius;
    this.jet.material.uniforms.uSink.value = sink;
    const capFade = 1 - THREE.MathUtils.smoothstep(sink, 0, 0.42);
    this.jet.material.uniforms.uFlare.value = capFade;
    const ring = width * (0.3 + 0.2 * rise);
    this.ring.position.y = height;
    this.ring.scale.set(ring, ring * 0.85, ring);
    this.ring.visible = this.dome.visible = height > 1 && capFade > 0;
    this.ring.material.uniforms.uFade.value = capFade;
    this.dome.position.y = height - ring * 0.1;
    this.dome.scale.set(ring * 0.62, ring * 0.5, ring * 0.62);
    this.dome.material.uniforms.uBurn.value = 0.15 + 0.45 * (1 - capFade);
    this.dome.material.uniforms.uOpacity.value = capFade;
  }

  dispose() {
    this.group.removeFromParent();
    this.jet.material.dispose();
    this.ring.material.dispose();
    this.dome.material.dispose();
  }
}
