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

// Scatter once per patch, keeping the roots still while each tip flickers independently.
function groundTongues(length: number, width: number, seed: number) {
  let state = Math.floor(seed * 0x100000000);
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 0x100000000;
  const roots: { x: number; z: number; w: number; h: number }[] = [];
  const breadth = width * (0.55 + random() * 0.55);
  const bend = (random() - 0.5) * width;
  for (let i = 0; i < 8; i++) {
    let x = 0, z = 0;
    // Keep some gaps so overlapping additive flames don't turn into a white blob.
    for (let attempt = 0; attempt < 12; attempt++) {
      const t = random() * 2 - 1;
      z = t * length * 0.62;
      x = (random() * 2 - 1) * breadth + bend * t * t;
      if (roots.every(p => Math.hypot(x - p.x, z - p.z) > width * 0.39)) break;
    }
    roots.push({ x, z, w: width * (0.45 + random() * 0.55), h: 0.95 + random() * 2.05 });
  }
  return roots;
}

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
  #ifdef GROUND_FIRE
    attribute vec4 aRoot;   // local foot xz, width and height
    attribute vec4 aPatch;  // centre and scale, shared by eight tongues
    attribute vec4 aBurn;   // cosine, sine, seed and remaining strength
    varying vec2 vBurn;
  #else
    attribute vec2 aSize;
  #endif
  varying vec2 vUv;
  varying float vPhase;
  void main() {
    vUv = uv;
    #ifdef GROUND_FIRE
      vPhase = fract(dot(aRoot.xy, vec2(3.71, 5.13)));
      vBurn = aBurn.zw;
      vec2 root = mat2(aBurn.x, -aBurn.y, aBurn.y, aBurn.x) * aRoot.xy;
      vec3 foot = aPatch.xyz + vec3(root.x, 0.04, root.y) * aPatch.w;
      vec2 size = aRoot.zw * aPatch.w;
    #else
      vPhase = 0.0;
      vec3 foot = position;
      vec2 size = aSize;
    #endif
    // the tongue's plane faces the camera; its up is world-up laid onto that plane,
    // so it still reads as rising, and from above it stays a tongue instead of an edge
    #ifdef GROUND_FIRE
      vec3 forward = uEye - aPatch.xyz;
    #else
      vec3 forward = uEye - position;
    #endif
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
    vec3 p = foot + right * (uv.x - 0.5) * size.x + up * uv.y * size.y;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform float uTime;
  #ifdef GROUND_FIRE
    varying vec2 vBurn;
  #else
    uniform float uStrength;
    uniform float uSeed;
  #endif
  varying vec2 vUv;
  varying float vPhase;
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
    #ifdef GROUND_FIRE
      float uSeed = vBurn.x;
      float uStrength = vBurn.y;
    #endif
    vec2 uv = vUv;
    // noise streaming upward, faster higher up, a little sway
    float t = uTime * (1.6 + 0.55 * vPhase) + uSeed * 10.0 + 8.0 * vPhase;
    vec2 q = vec2(uv.x * 3.2 + sin(t * 0.7 + uv.y * 2.0) * 0.15, uv.y * 2.4 - t * 1.8);
    float n = fbm(q + (uSeed + vPhase) * 7.0);
    #ifdef GROUND_FIRE
      // A curling tip over a diffuse orange base. Break the outline with moving noise.
      float bend = sin(uv.y * 7.0 - t * 1.8) * 0.12 + (n - 0.5) * 0.65;
      float edge = abs(uv.x - 0.5 + bend * uv.y) * 2.0;
      float rim = 1.0 - smoothstep(0.0, 1.0, abs(uv.x - 0.5) * 2.0);
      float body = 1.0 - smoothstep(0.0, 1.05 - uv.y * 0.75, edge);
      float energy = (body * (1.25 - uv.y * 1.2) + (n - 0.5) * 0.85) * rim;
      energy *= smoothstep(0.0, 0.13, uv.y) * (1.0 - smoothstep(0.72, 1.0, uv.y));
      energy *= uStrength;
      if (energy < 0.035) discard;
      vec3 flame = mix(vec3(1.0, 0.16, 0.01), vec3(1.0, 0.78, 0.16), smoothstep(0.28, 1.0, energy));
      gl_FragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(flame * smoothstep(0.02, 0.68, energy), 1.0)));
    #else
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
    #endif
  }
`;

/** Additive patches can share one draw. Roots never change, each patch
 * uploads just two vectors regardless of the number of tongues. */
export class GroundFires {
  readonly group = new THREE.Group();
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private readonly material: THREE.ShaderMaterial;
  private readonly patches: THREE.InstancedBufferAttribute;
  private readonly burns: THREE.InstancedBufferAttribute;
  private readonly tongues = 8;
  private readonly size = Math.sqrt(4.5 * 2.2 / 7.5);

  constructor(limit: number) {
    const g = this.geometry;
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(12), 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 1,1, 0,1], 2));
    g.setIndex([0,1,2,0,2,3]);
    const roots = new THREE.InstancedBufferAttribute(new Float32Array(limit * this.tongues * 4), 4);
    const dynamic = () => new THREE.InstancedBufferAttribute(new Float32Array(limit * 4), 4, false, this.tongues)
      .setUsage(THREE.DynamicDrawUsage);
    this.patches = dynamic();
    this.burns = dynamic();
    for (let i = 0; i < limit; i++) {
      const seed = Math.random();
      this.burns.setXYZW(i, 1, 0, seed, 1);
      groundTongues(4.5, 2.2, seed).forEach(({x,z,w,h}, j) => roots.setXYZW(i*this.tongues+j, x,z,w,h));
    }
    g.setAttribute('aRoot', roots);
    g.setAttribute('aPatch', this.patches);
    g.setAttribute('aBurn', this.burns);
    // Warm up the exact buffers and program used by the first real patch.
    this.patches.setW(0, 1);
    g.instanceCount = this.tongues;
    const eye = new THREE.Vector3(0,10,5), up = new THREE.Vector3(0,1,0);
    this.material = new THREE.ShaderMaterial({
      defines: { GROUND_FIRE: 1 }, uniforms: { uEye:{value:eye}, uUp:{value:up}, uTime:fireTime },
      vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true,
    });
    const mesh = new THREE.Mesh(g, this.material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 9;
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      aimBillboard(mesh, camera, eye, up);
      this.material.uniformsNeedUpdate = true;
    };
    this.group.add(mesh);
  }

  place(slot: number, x: number, y: number, z: number, scale: number, yaw: number, strength: number) {
    this.patches.setXYZW(slot, x, y, z, strength > 0 ? scale : 0);
    this.burns.setXY(slot, Math.cos(yaw), Math.sin(yaw));
    this.burns.setW(slot, strength);
  }

  finish(slots: number) {
    this.geometry.instanceCount = slots * this.tongues;
    this.group.visible = slots > 0;
    if (!slots) return;
    for (const attr of [this.patches, this.burns]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, slots * 4);
      attr.needsUpdate = true;
    }
  }

  glow(now: number) {
    if (!this.group.visible || !this.group.parent) return;
    const f = JUDGMENT_DAY.fire, p = this.patches;
    for (let i = 0; i < this.geometry.instanceCount / this.tongues; i++) {
      const strength = this.burns.getW(i);
      if (strength <= 0.02) continue;
      glowLights.add(p.getX(i), p.getY(i) + 1.3*this.size, p.getZ(i), f.color,
        strength*this.size*flicker(now,this.burns.getZ(i)), f.range*Math.sqrt(this.size));
    }
  }

  dispose() {
    this.group.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}

export class WreckFire {
  /** every fire that is lit, for the light they throw (see glow) */
  private static live = new Set<WreckFire>();

  static shaderSample() {
    const fire = new WreckFire(4, 1.8, 0);
    WreckFire.live.delete(fire);
    return fire.group;
  }
  light(scene: THREE.Scene) {
    WreckFire.live.add(this);
    scene.add(this.group);
  }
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
