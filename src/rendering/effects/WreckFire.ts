import * as THREE from 'three';
import { flicker, glowLights } from './glowLights.ts';
import { JUDGMENT_DAY } from '../../world3d/map/judgmentDay.ts';

// Fire on a burning wreck, drawn by a shader rather than flung particles: a few
// tongues standing on the body. Each is a billboard facing the camera from any
// angle (straight down included), filled with value noise that streams upward
// and is cut by a flame mask (wide and hot at the foot, narrow and ragged at the
// tips). The flames stay rooted to the wreck and flicker in place; strength 1 → 0
// lets them die down.

const fireTime = { value: 0 };

// The camera, in the mesh's own frame: the point its projection sends to infinity.
// The same point whether this layer draws itself or is fused into the city (there
// the scene sits under a transform, so a layer-local eye would not match modelMatrix).
const lensMatrix = new THREE.Matrix4();
const lensPoint = new THREE.Vector4();
const worldUp = new THREE.Vector3(0, 1, 0);

function aimBillboard(mesh: THREE.Object3D, camera: THREE.Camera, eye: THREE.Vector3, up: THREE.Vector3) {
  lensMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(mesh.matrixWorld).invert();
  lensPoint.set(0, 0, 1, 0).applyMatrix4(lensMatrix);
  if (Math.abs(lensPoint.w) < 1e-12) lensPoint.set(0, 0, -1, 1).applyMatrix4(lensMatrix);
  const w = lensPoint.w || 1;
  eye.set(lensPoint.x / w, lensPoint.y / w, lensPoint.z / w);
  lensMatrix.copy(mesh.matrixWorld).invert();
  up.copy(worldUp).transformDirection(lensMatrix);
}

const VERTEX = /* glsl */ `
  uniform vec3 uEye;   // camera, this mesh's frame
  uniform vec3 uUp;    // world up, this mesh's frame
  attribute vec2 aSize; // width, height (m)
  varying vec2 vUv;
  void main() {
    vUv = uv;
    // the tongue's plane faces the camera; its up is world-up laid onto that plane,
    // so it still reads as rising, and from above it stays a tongue instead of an edge
    vec3 forward = uEye - position;
    float fl = dot(forward, forward);
    forward = fl > 1e-8 ? forward * inversesqrt(fl) : vec3(0.0, 0.0, 1.0);
    vec3 up = dot(uUp, uUp) > 1e-8 ? normalize(uUp) : vec3(0.0, 1.0, 0.0);
    vec3 right = cross(up, forward);
    if (dot(right, right) < 1e-8) {
      vec3 side = abs(up.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
      right = cross(forward, side);
    }
    right = normalize(right);
    up = normalize(cross(forward, right));
    vec3 p = position + right * (uv.x - 0.5) * aSize.x + up * uv.y * aSize.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uStrength;
  uniform float uSeed;
  varying vec2 vUv;
  float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
    return v;
  }
  void main() {
    vec2 uv = vUv;
    // noise streaming upward, faster higher up, a little sway
    float t = uTime * 1.6 + uSeed * 10.0;
    vec2 q = vec2(uv.x * 3.2 + sin(t * 0.7 + uv.y * 2.0) * 0.15, uv.y * 2.4 - t * 1.8);
    float n = fbm(q + uSeed * 7.0);
    // flame mask: full across the foot, narrowing to the tips
    float x = abs(uv.x - 0.5) * 2.0;
    float width = mix(1.0, 0.15, pow(uv.y, 0.8));
    float mask = smoothstep(width, width * 0.35, x);
    float heat = mask * (1.25 - uv.y * 1.35) + (n - 0.5) * 1.1 * (0.4 + uv.y);
    heat *= uStrength;
    heat *= smoothstep(0.0, 0.08, uv.y); // soft where it meets the body
    if (heat < 0.18) discard;
    // red edges → orange → yellow-white core
    vec3 color = mix(vec3(0.9, 0.12, 0.02), vec3(1.6, 0.55, 0.08), smoothstep(0.18, 0.45, heat));
    color = mix(color, vec3(2.0, 1.6, 0.7), smoothstep(0.55, 0.95, heat));
    float alpha = smoothstep(0.18, 0.4, heat);
    // tuned as canvas colour: to linear light, then out as the scene writes (above 1 stays)
    gl_FragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(color * alpha, 1.0)));
  }
`;

export class WreckFire {
  /** every fire that is lit, for the light they throw (see glow) */
  private static live = new Set<WreckFire>();
  readonly group = new THREE.Group();
  private material: THREE.ShaderMaterial;
  private geometry: THREE.BufferGeometry;
  private size: number;
  private seed: number;
  private eye = new THREE.Vector3(0, 10, 5);
  private up = new THREE.Vector3(0, 1, 0);

  /** `length`, `width`: the car's size (m), to spread the flames over the body */
  constructor(length: number, width = 1.8, seed = Math.random()) {
    this.size = Math.sqrt(length * width / 7.5);
    this.seed = seed;
    WreckFire.live.add(this);
    // strips along the body: a big one in the middle, smaller ones fore and aft
    const strips = [
      { x: 0, z: 0, w: width * 1.15, h: 2.6 },
      { x: width * 0.25, z: length * 0.28, w: width * 0.9, h: 1.9 },
      { x: -width * 0.2, z: -length * 0.3, w: width * 0.85, h: 1.7 },
      { x: -width * 0.3, z: length * 0.05, w: width * 0.7, h: 1.4 },
    ];
    const position: number[] = [], uv: number[] = [], size: number[] = [], index: number[] = [];
    strips.forEach((s, i) => {
      // four corners sharing the foot point; the shader spreads them
      for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        position.push(s.x, 0.25, s.z);
        uv.push(u, v);
        size.push(s.w, s.h);
      }
      const o = i * 4;
      index.push(o, o + 1, o + 2, o, o + 2, o + 3);
    });
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    this.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    this.geometry.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 2));
    this.geometry.setIndex(index);
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uEye: { value: this.eye }, uUp: { value: this.up },
        uTime: fireTime, uStrength: { value: 1 }, uSeed: { value: seed },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false; // the shader moves the corners
    mesh.renderOrder = 9;
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      aimBillboard(mesh, camera, this.eye, this.up);
      this.material.uniformsNeedUpdate = true;
    };
    this.group.add(mesh);
  }

  /** 1 = blazing … 0 = out */
  set strength(value: number) { this.material.uniforms.uStrength.value = value; }

  static tick(now: number) { fireTime.value = now / 1000; }

  /** The light of the fires standing in `scene` (straight in it, as wrecks and trains are), flickering. */
  static glow(now: number, scene: THREE.Object3D) {
    const f = JUDGMENT_DAY.fire;
    for (const fire of WreckFire.live) {
      const strength = fire.material.uniforms.uStrength.value as number;
      if (strength <= 0.02 || fire.group.parent !== scene || !fire.group.visible) continue;
      const p = fire.group.position;
      glowLights.add(p.x, p.y + 1.3 * fire.size, p.z, f.color, strength * fire.size * flicker(now, fire.seed), f.range * Math.sqrt(fire.size));
    }
  }

  dispose() {
    WreckFire.live.delete(this);
    this.group.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
