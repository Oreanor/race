import * as THREE from 'three';
import type { Position } from '@/game/VehicleController';
import { HOSE_TIME_SCALE, type HosePath } from './hoseTrajectory.ts';
import { WaterStreams } from './waterStreams.ts';
import { addRefractor, removeRefractor, ringRefraction, SWELL_GLSL } from './refraction.ts';
import { blastLight, glowLights } from './glowLights.ts';
import type { HullSparks } from './HullSparks.ts';
import { JUDGMENT_DAY } from '../../world3d/map/judgmentDay.ts';

// Small GPU particle system for weapon and explosion effects.
// Particles live in world meters (east, north, up) around a fixed anchor, so
// they stay where they were born while the car moves and turns. Every frame they
// are mapped into the vehicle layer's local frame and drawn as camera-facing (or
// velocity-stretched, or ground-flat) quads: two instanced draws in total.

const EARTH = 6378137;

function eastNorth(origin: Position, point: Position) {
  const lat = origin[1] * Math.PI / 180;
  return {
    east: (point[0] - origin[0]) * Math.PI / 180 * EARTH * Math.cos(lat),
    north: (point[1] - origin[1]) * Math.PI / 180 * EARTH,
  };
}

/** World offset relative to the car, meters. */
export type Enu = { e: number; n: number; u: number };

type Kind = 'flash' | 'flame' | 'spark' | 'chipspark' | 'clod' | 'fire' | 'smoke' | 'jetSmoke' | 'dust' | 'slideDust' | 'ring' | 'ember' | 'tracer' | 'tiresmoke' | 'grit' | 'water' | 'mist' | 'drop' | 'ripple' | 'swell' | 'bubble' | 'wash' | 'shock' | 'soot';

/** What the rear wheels are on: asphalt and pavements smoke, the rest throws dust and grit. */
export type Surface = 'paved' | 'dirt' | 'grass' | 'sand';
/** what a bullet hits: metal (sparks), hard (sparks and chips), soil (clods, no sparks) */
export type HitMaterial = 'metal' | 'hard' | 'soil';

/** Live centreline shared by one continuous breath. Detached when that mouth stops. */
type Breath = { at: number; from: Enu; velocity: Enu; life: number };

type Particle = {
  kind: Kind;
  // position and velocity in anchor meters
  e: number; n: number; u: number;
  ve: number; vn: number; vu: number;
  born: number; life: number;
  size0: number; size1: number;
  /** how the size goes from size0 to size1 over the life: t ** growth (default 0.5, most of it early; 1 steady) */
  growth?: number;
  drag: number; gravity: number;
  stretch: number;
  /** a fixed streak (world metres e, n, u) in place of one from the velocity: a smoke band along a trail */
  axis?: [number, number, number];
  ballistic?: boolean;
  breath?: Breath;
  opacity?: number;
  /** ms to full opacity (jetSmoke defaults to 18) */
  fadeIn?: number;
  /** when this fire puff dies, it cools in place into black smoke */
  toSmoke?: boolean;
  seed: number;
  /** colour of dust, grit and tyre smoke (linear) */
  tint?: [number, number, number];
  /** where it started (a tracer is placed by its age, not stepped, so it never overshoots) */
  e0: number; n0: number; u0: number;
};

const SHAPE: Record<Kind, number> = { flash: 0, flame: 0, spark: 0, chipspark: 0, clod: 4, ember: 0, fire: 0, smoke: 2, jetSmoke: 2.25, dust: 2, slideDust: 2, ring: 1, tracer: 0, tiresmoke: 2, grit: 0, water: 3, mist: 2, drop: 5, ripple: 6, swell: 7, bubble: 8, wash: 9, shock: 10, soot: 11 };
const ADDITIVE: Record<Kind, boolean> = { flash: true, flame: true, spark: true, chipspark: true, clod: false, ember: true, fire: true, smoke: false, jetSmoke: false, dust: false, slideDust: false, ring: true, tracer: true, tiresmoke: false, grit: false, water: false, mist: false, drop: false, ripple: false, swell: false, bubble: false, wash: false, shock: false, soot: false };
/** what a denser look has more of: loose bits. A flash, a tracer or a puff twice over is only brighter. */
const SCATTERED: Partial<Record<Kind, true>> = { spark: true, chipspark: true, clod: true, ember: true, grit: true, drop: true };

/** dust cloud, grit and tyre-smoke colours per surface (linear) */
const SURFACE_FX: Record<Surface, { dust: [number, number, number]; grit: [number, number, number] }> = {
  paved: { dust: [0.68, 0.68, 0.66], grit: [0.2, 0.2, 0.2] },
  dirt: { dust: [0.42, 0.33, 0.23], grit: [0.24, 0.17, 0.11] },
  grass: { dust: [0.36, 0.32, 0.22], grit: [0.12, 0.2, 0.06] },
  sand: { dust: [0.7, 0.6, 0.43], grit: [0.58, 0.48, 0.33] },
};

/** particles drawn per batch (glowing, soft), newest first; and particles kept alive in all */
const PARTICLES_DRAWN = 2000;
const PARTICLES_KEPT = 4000;

function lerp3(a: number[], b: number[], t: number) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Colour (linear, already intensity-scaled) and alpha of a particle at age t ∈ [0,1]. */
function shade(p: Particle, t: number): [number, number, number, number] {
  switch (p.kind) {
    case 'flash': return p.tint ? [p.tint[0], p.tint[1], p.tint[2], (1 - t) * (1 - t)] : [4, 3.3, 2.2, (1 - t) * (1 - t)];
    case 'flame': {
      // muzzle fire: hot yellow, warming to amber as it goes
      const c = lerp3([3.4, 2.9, 1.1], [2.8, 1.6, 0.3], t);
      return [c[0], c[1], c[2], 1 - t];
    }
    case 'chipspark': {
      // struck off stone: fiery orange from the start, dying to red
      const c = lerp3([3.2, 1.5, 0.3], [1.2, 0.2, 0.03], t);
      return [c[0], c[1], c[2], 1 - t * t];
    }
    case 'spark':
    case 'ember': {
      // white-hot, cooling to orange and red
      const c = t < 0.35 ? lerp3([3, 2.7, 1.8], [2.6, 1.2, 0.25], t / 0.35) : lerp3([2.6, 1.2, 0.25], [1.1, 0.18, 0.04], (t - 0.35) / 0.65);
      return [c[0], c[1], c[2], 1 - t * t];
    }
    case 'fire': {
      if (p.toSmoke) {
        // a few metres of hot flame, then soot — the puff itself becomes smoke, no long fire ribbon
        const c = t < 0.38 ? lerp3([3.5, 2.9, 1.55], [2.7, 1.15, 0.22], t / 0.38)
          : t < 0.72 ? lerp3([2.7, 1.15, 0.22], [0.16, 0.06, 0.03], (t - 0.38) / 0.34)
            : lerp3([0.16, 0.06, 0.03], [0.04, 0.035, 0.03], (t - 0.72) / 0.28);
        const a = Math.min(1, t * 18) * (t < 0.68 ? 1 : 1 - (t - 0.68) / 0.32);
        return [c[0], c[1], c[2], a];
      }
      const c = t < 0.2 ? lerp3([3.4, 3, 2.2], [3, 1.7, 0.45], t / 0.2)
        : t < 0.55 ? lerp3([3, 1.7, 0.45], [1.8, 0.45, 0.08], (t - 0.2) / 0.35)
          : lerp3([1.8, 0.45, 0.08], [0.25, 0.06, 0.02], (t - 0.55) / 0.45);
      const fade = p.fadeIn == null ? t * 12 : t * p.life / p.fadeIn;
      return [c[0], c[1], c[2], (p.opacity ?? 1) * (1 - t) * Math.min(1, fade)];
    }
    case 'jetSmoke': {
      const c = p.tint ?? [0.91, 0.91, 0.9];
      return [c[0], c[1], c[2], (p.opacity ?? 0.75) * Math.min(1, t * p.life / (p.fadeIn ?? 18)) * (1 - t) ** 1.4];
    }
    case 'smoke': {
      if (p.tint) {
        // thick black smoke over a fire, greying a little as it thins
        const c = lerp3(p.tint, [p.tint[0] * 2.2, p.tint[1] * 2.2, p.tint[2] * 2.2], t);
        return [c[0], c[1], c[2], (p.opacity ?? 0.85) * Math.min(1, t * 5) * (1 - t)];
      }
      const c = lerp3([0.05, 0.045, 0.04], [0.22, 0.21, 0.2], t);
      return [c[0], c[1], c[2], 0.62 * Math.min(1, t * 6) * (1 - t)];
    }
    case 'soot': {
      // a blast's own smoke: lit from inside by the fire at first, then black, then thin and grey
      const base = p.tint ?? [0.05, 0.045, 0.04];
      const hot = Math.max(0, 1 - t / 0.24);
      const c = lerp3(base, [base[0] * 3.4, base[1] * 3.4, base[2] * 3.5], t);
      return [c[0] + 1.7 * hot * hot, c[1] + 0.5 * hot * hot, c[2] + 0.08 * hot * hot, (p.opacity ?? 0.8) * Math.min(1, t * 14) * (1 - t) ** 1.25];
    }
    case 'shock': return [0, 0, 0, (1 - t) * (1 - t)];
    case 'dust': {
      const c = p.tint ?? [0.42, 0.38, 0.32];
      // billows in, then thins out slowly
      return [c[0], c[1], c[2], 0.55 * Math.min(1, t * 8) * (1 - t) * (1 - t)];
    }
    case 'slideDust': {
      const c = p.tint ?? [0.5, 0.46, 0.4];
      const cloud = Math.min(1, t / 0.38) * (1 - t) ** 1.25;
      return [c[0], c[1], c[2], (p.opacity ?? 1) * cloud];
    }
    case 'tiresmoke': {
      const c = p.tint ?? [0.68, 0.68, 0.66];
      return [c[0], c[1], c[2], 0.42 * Math.min(1, t * 5) * Math.pow(1 - t, 1.6)];
    }
    case 'clod':
    case 'grit': {
      const c = p.tint ?? [0.3, 0.22, 0.15];
      return [c[0], c[1], c[2], 1 - t * t];
    }
    case 'ring': return [2.6, 1.5, 0.6, 0.85 * (1 - t) * (1 - t)];
    case 'tracer': {
      const c = p.tint ?? [3, 2.1, 0.8];
      return [c[0], c[1], c[2], (p.opacity ?? 1) * (1 - t * 0.4)];
    }
    case 'water': {
      // bright milky spit, only a hint of cyan — readable against sky and walls
      const c = lerp3([0.92, 0.98, 1.05], [0.7, 0.86, 0.98], t);
      return [c[0], c[1], c[2], 0.88 * (1 - t * t)];
    }
    case 'mist': {
      const c = p.tint ?? [0.55, 0.72, 0.88];
      return [c[0], c[1], c[2], (p.opacity ?? 0.4) * Math.min(1, t * 8) * (1 - t) * (1 - t)];
    }
    // a hose's drops keep their shape and go out at the very end; the rings they leave thin as they widen
    case 'drop': return [0.8, 0.93, 1.02, 0.95 * (1 - t * t * t)];
    case 'ripple': return [0.86, 0.95, 1.02, 0.62 * (1 - t) * (1 - t)];
    // (a bubble stays as it is and bursts)
    case 'bubble': return [0.86, 0.96, 1.02, 0.8 * Math.min(1, t * 8) * (t > 0.9 ? (1 - t) * 10 : 1)];
    case 'swell': return [0.86, 0.95, 1.02, 0.28 * (1 - t) * (1 - t)];
    case 'wash': return [0.81, 0.97, 1.05, (p.opacity ?? 1) * Math.min(1, t * 5) * (1 - t)];
  }
}

const VERTEX = /* glsl */ `
  attribute vec3 iPos;
  attribute vec3 iAxis;     // stretch direction (local), length = extra length
  attribute vec4 iColor;
  attribute vec3 iMeta;     // size, shape, seed
  uniform vec3 uEye;
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec2 vMeta;       // shape, seed
  void main() {
    float size = iMeta.x;
    vec3 forward = normalize(uEye - iPos);
    vec3 side;
    vec3 up;
    vec2 corner = position.xy;
    vUv = position.xy * 2.0;
    vColor = iColor;
    vMeta = iMeta.yz;
    // rings lie flat on the ground: a shockwave's (1) and a ripple's (6), a wave's (7)
    bool lying = (iMeta.y > 0.5 && iMeta.y < 1.5) || (iMeta.y > 5.5 && iMeta.y < 7.5) || (iMeta.y > 8.5 && iMeta.y < 9.5);
    if (dot(iAxis, iAxis) > 1e-6 && !lying) {
      // streak: a band between its two ends (centre -/+ half the axis), each end in its own
      // perspective and the width across the band as seen from there. A camera-facing quad
      // as long as the axis ran a tracer flying away from the camera far up the screen, and
      // one as long as the axis looks (projected) shrank it to a dot
      vec3 dir = normalize(iAxis);
      vec3 end = iPos + iAxis * (corner.y > 0.0 ? 0.5 : -0.5);
      vec3 across = cross(dir, normalize(uEye - end));
      float al = length(across);
      across = al > 1e-4 ? across / al : normalize(cross(vec3(0.0, 1.0, 0.0), normalize(uEye - end)));
      // the ends rounded off by half a width
      vec3 q = end + across * corner.x * size + dir * sign(corner.y) * size * 0.5;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(q, 1.0);
      return;
    }
    if (lying) {
      // ground ring: flat, horizontal
      side = vec3(1.0, 0.0, 0.0);
      up = vec3(0.0, 0.0, 1.0);
      // Keep the broken wavelets fixed on the water as the camera turns.
      if (iMeta.y > 8.5) vUv = mat2(iAxis.x, -iAxis.z, iAxis.z, iAxis.x) * vUv;
    } else {
      side = normalize(cross(vec3(0.0, 1.0, 0.0), forward));
      up = cross(forward, side);
      // random roll so puffs and flashes are not all the same
      float a = iMeta.z * 6.2831;
      vec2 r = vec2(cos(a), sin(a));
      vec3 s2 = side * r.x + up * r.y;
      up = up * r.x - side * r.y;
      side = s2;
    }
    vec3 p = iPos + (side * corner.x + up * corner.y) * size;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  ${SWELL_GLSL}
  uniform float uAdditive;
  varying vec2 vUv;
  varying vec4 vColor;
  varying vec2 vMeta;
  void main() {
    float r = length(vUv);
    float a;
    vec3 rgb = vColor.rgb;
    if (vMeta.x > 10.5) {
      // a billow: lumps upon lumps, each lighter on top and dark in the folds between
      float seed = vMeta.y * 61.0;
      float edge = 1.0, fold = 0.0, size = 1.0;
      vec2 q = vUv * 2.1 + seed;
      for (int i = 0; i < 3; i++) {
        vec2 cell = floor(q), f = fract(q) - 0.5;
        float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
        fold += size * (length(f + 0.28 * vec2(cos(h * 6.28), sin(h * 6.28))) - 0.38);
        size *= 0.55;
        q = mat2(1.6, 1.2, -1.2, 1.6) * q;
      }
      a = 1.0 - smoothstep(0.3, 0.98, r + 0.42 * fold);
      rgb *= 1.0 - 0.55 * clamp(fold, -0.4, 0.8);
    } else if (vMeta.x > 9.5) {
      discard;
    } else if (vMeta.x > 8.5) {
      // Rotor wash breaks into short, overlapping wavelets across the footprint.
      float seed = vMeta.y * 6.28;
      float chop = sin(dot(vUv, vec2(17., 11.)) + seed) + sin(dot(vUv, vec2(-9., 21.)) - seed);
      float streak = smoothstep(0.15, 0.95, sin(r * 26.0 + chop * 1.55 + seed));
      a = (0.17 + streak * 0.83) * smoothstep(0.06, 0.35, r) * (1.0 - smoothstep(0.52, 1.0, r));
    } else if (vMeta.x > 7.5) {
      // a bubble: a thin skin, nearly clear inside, with a glint up on one side
      float glint = 1.0 - smoothstep(0.1, 0.26, length(vUv - vec2(-0.32, 0.36)));
      a = max(smoothstep(0.55, 0.88, r) * (1.0 - smoothstep(0.9, 1.0, r)), glint) + 0.16 * (1.0 - smoothstep(0.85, 0.95, r));
    } else if (vMeta.x > 6.5) {
      a = swellBand(r);
    } else if (vMeta.x > 5.5) {
      // a ripple where water lands: a thin ring
      a = smoothstep(0.76, 0.84, r) * (1.0 - smoothstep(0.93, 1.0, r));
    } else if (vMeta.x > 4.5) {
      // a drop of water: round in front, drawn out to a point behind; pale inside a blue line
      float along = vUv.y, across = abs(vUv.x);
      float w = 0.94 * (along > 0.3 ? sqrt(max(0.0, 1.0 - (along - 0.3) * (along - 0.3) / 0.49)) : (along + 1.0) / 1.3);
      a = 1.0 - smoothstep(w - 0.14, w, across);
      rgb = mix(vColor.rgb, vColor.rgb * vec3(0.16, 0.4, 0.74), smoothstep(w - 0.52, w - 0.3, across));
    } else if (vMeta.x > 3.5) {
      // a clod of earth: a crisp lumpy chunk, no glow
      float ang = atan(vUv.y, vUv.x);
      float edge = 0.78 + 0.12 * sin(ang * 3.0 + vMeta.y * 31.0) + 0.08 * sin(ang * 5.0 - vMeta.y * 17.0);
      a = 1.0 - smoothstep(edge - 0.06, edge, r);
    } else if (vMeta.x > 2.5) {
      // water spit: dense body, slight cool rim (not a blue ghost)
      float core = exp(-r * r * 3.2);
      float rim = smoothstep(0.22, 0.88, r) * (1.0 - smoothstep(0.72, 1.05, r));
      a = (0.92 * core + 0.4 * rim) * (1.0 - smoothstep(0.68, 1.05, r));
      rgb = mix(vColor.rgb, vec3(0.55, 0.78, 1.0), rim * 0.28);
    } else if (vMeta.x > 2.1) {
      // The dense rocket plume has soft, rounded billows.
      float ripple = 1.0 + 0.065 * sin(atan(vUv.y, vUv.x) * 3.0 + vMeta.y * 19.0);
      a = 1.0 - smoothstep(0.13, 0.97, r * ripple);
    } else if (vMeta.x > 1.5) {
      // smoke / dust puff: soft lumpy blob
      float ang = atan(vUv.y, vUv.x);
      float lumps = 0.82 + 0.1 * sin(ang * 5.0 + vMeta.y * 40.0) + 0.08 * sin(ang * 9.0 - vMeta.y * 23.0);
      a = 1.0 - smoothstep(lumps * 0.35, lumps, r);
    } else if (vMeta.x > 0.5) {
      // shockwave ring
      a = smoothstep(0.62, 0.86, r) * (1.0 - smoothstep(0.88, 1.0, r));
    } else {
      // glow: hot core and soft halo
      a = exp(-r * r * 4.5) + 0.35 * exp(-r * r * 1.4);
      a *= (1.0 - smoothstep(0.75, 1.0, r));
    }
    a *= vColor.a;
    if (a < 0.004) discard;
    vec4 color = uAdditive > 0.5 ? vec4(rgb * a, 1.0) : vec4(rgb, a);
    gl_FragColor = linearToOutputTexel(color);
  }
`;

class Batch {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private axis: Float32Array;
  private color: Float32Array;
  private meta: Float32Array;
  private geometry: THREE.InstancedBufferGeometry;
  private hasRings = false;
  count = 0;

  constructor(readonly capacity: number, additive: boolean, eye: { value: THREE.Vector3 }) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.pos = new Float32Array(capacity * 3);
    this.axis = new Float32Array(capacity * 3);
    this.color = new Float32Array(capacity * 4);
    this.meta = new Float32Array(capacity * 3);
    g.setAttribute('iPos', new THREE.InstancedBufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('iAxis', new THREE.InstancedBufferAttribute(this.axis, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('iColor', new THREE.InstancedBufferAttribute(this.color, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('iMeta', new THREE.InstancedBufferAttribute(this.meta, 3).setUsage(THREE.DynamicDrawUsage));
    g.instanceCount = 0;
    this.geometry = g;
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { uEye: eye, uAdditive: { value: additive ? 1 : 0 } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 14 : 13;
    // the rings on the water bend the picture under them (only the soft batch has them)
    if (!additive) addRefractor(this.mesh, ringRefraction(eye), () => this.hasRings);
  }

  begin() { this.count = 0; this.hasRings = false; }

  push(x: number, y: number, z: number, ax: number, ay: number, az: number, c: [number, number, number, number], size: number, shape: number, seed: number) {
    if (this.count >= this.capacity) return;
    if (shape === SHAPE.swell || shape === SHAPE.ripple || shape === SHAPE.shock) this.hasRings = true;
    const i = this.count++, j = i*3, k = i*4;
    this.pos[j]=x; this.pos[j+1]=y; this.pos[j+2]=z;
    this.axis[j]=ax; this.axis[j+1]=ay; this.axis[j+2]=az;
    this.color[k]=c[0]; this.color[k+1]=c[1]; this.color[k+2]=c[2]; this.color[k+3]=c[3];
    this.meta[j]=size; this.meta[j+1]=shape; this.meta[j+2]=seed;
  }

  end() {
    this.geometry.instanceCount = this.count;
    for (const name of ['iPos', 'iAxis', 'iColor', 'iMeta']) {
      const attribute = this.geometry.getAttribute(name) as THREE.InstancedBufferAttribute;
      attribute.needsUpdate = true;
      attribute.clearUpdateRanges();
      attribute.addUpdateRange(0, this.count * attribute.itemSize);
    }
    this.mesh.visible = this.count > 0;
  }

  dispose() {
    removeRefractor(this.mesh);
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class WorldParticles {
  private particles: Particle[] = [];
  private breaths = new WeakMap<object, Breath>();
  private anchor: Position | null = null;
  private eye = { value: new THREE.Vector3() };
  private glow: Batch;
  private soft: Batch;
  private density = 1;
  /** 0 the plain blast, 1 and 2 High's and Ultra's (setBlast) */
  private blastLook: 0 | 1 | 2 = 0;
  /** burning pieces thrown out by a blast: they bounce, trail fire and smoke, and burn out where they lie */
  private brands: { place: Position; e: number; n: number; u: number; ve: number; vn: number; vu: number; floor: number | null; size: number; born: number; life: number; puffAt: number; seed: number }[] = [];
  /** where a blast was: it smoulders on */
  private embersLeft: { place: Position; e: number; n: number; u: number; size: number; born: number; life: number; puffAt: number }[] = [];
  private streams = new WaterStreams();
  private waveGeometry?: THREE.SphereGeometry;
  private waves: { mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>; position: Position; altitude: number;
    radius: number; born: number; life: number }[] = [];
  /** car altitude (m) right now: spawn heights are relative to it, storage is absolute */
  altitude = 0;
  /** daylight on smoke and dust (they are not lit by the scene): 1 by day, dim at night */
  light = 1;
  /** blasts still lighting their surroundings (see glowLights): where, how big, since when */
  private blasts: { place: Position; e: number; n: number; u: number; size: number; born: number }[] = [];
  private blastColor = [0, 0, 0];

  constructor(private scene: THREE.Object3D) {
    this.glow = new Batch(PARTICLES_DRAWN, true, this.eye);
    this.soft = new Batch(PARTICLES_DRAWN, false, this.eye);
    scene.add(this.soft.mesh, this.glow.mesh, this.streams.mesh);
  }

  /** More of the same sparks, smoke and debris. 1 keeps Medium. */
  setDensity(scale: number) {
    this.density = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const drawn = Math.round(PARTICLES_DRAWN * Math.max(1, this.density));
    if (drawn === this.glow.capacity) return;
    this.scene.remove(this.soft.mesh, this.glow.mesh);
    this.glow.dispose();
    this.soft.dispose();
    this.glow = new Batch(drawn, true, this.eye);
    this.soft = new Batch(drawn, false, this.eye);
    this.scene.add(this.soft.mesh, this.glow.mesh);
  }

  /**
   * How much of a blast is shown. Only looks: everything here is loose in the air on this computer
   * alone, nothing of it touches a car or goes to the other players.
   */
  setBlast(level: 0 | 1 | 2) {
    this.blastLook = level;
    if (!level) this.brands.length = this.embersLeft.length = 0;
  }

  /** Clear the particle pool before rebuilding a shot at a different time. */
  clearParticles() { this.particles.length = 0; }

  /** `here` in metres from the anchor: a new one once nothing is left round the old */
  private fromAnchor(here: Position) {
    if (!this.anchor || (this.particles.length === 0 && !this.streams.active)) this.anchor = [...here];
    return eastNorth(this.anchor, here);
  }

  private add(here: Position, at: Enu, p: Omit<Particle, 'e' | 'n' | 'u' | 'e0' | 'n0' | 'u0' | 'born' | 'seed'> & { seed?: number }, now: number) {
    const o = this.fromAnchor(here);
    const e = o.east + at.e, n = o.north + at.n, u = this.altitude + at.u;
    this.particles.push({ ...p, e, n, u, e0: e, n0: n, u0: u, born: now, seed: p.seed ?? Math.random() });
    if (this.density > 1 && SCATTERED[p.kind]) {
      const extra = this.density - 1;
      const copies = Math.floor(extra) + (Math.random() < extra - Math.floor(extra) ? 1 : 0);
      for (let i = 0; i < copies; i++) {
        this.particles.push({
          ...p, e: e + rand(-0.08, 0.08), n: n + rand(-0.08, 0.08), u: u + rand(-0.04, 0.04),
          e0: e, n0: n, u0: u, born: now, seed: Math.random(),
          ve: p.ve * rand(0.92, 1.08), vn: p.vn * rand(0.92, 1.08), vu: p.vu * rand(0.92, 1.08),
        });
      }
    }
    const kept = Math.round(PARTICLES_KEPT * Math.max(1, this.density));
    if (this.particles.length > kept) this.particles.splice(0, this.particles.length - kept);
  }

  /** Muzzle flash: a hot core, flame tongues along the shot, a couple of sparks. */
  /** A laser shot's flash at the emitter: a round red-hot core inside a softer red glow, `size` m across. */
  laserFlash(here: Position, at: Enu, size: number, now: number) {
    this.add(here, at, { kind: 'flash', tint: [2.8, 0.06, 0.05], ve: 0, vn: 0, vu: 0, life: rand(95, 125),
      size0: size * 0.9, size1: size * 1.6, drag: 0, gravity: 0, stretch: 0 }, now);
    this.add(here, at, { kind: 'flash', tint: [6, 0.5, 0.45], ve: 0, vn: 0, vu: 0, life: rand(60, 80),
      size0: size * 0.5, size1: size * 0.8, drag: 0, gravity: 0, stretch: 0 }, now);
  }

  muzzle(here: Position, at: Enu, dir: Enu, now: number) {
    // a flickering flower of flame right at the muzzle: a yellow core, petals evenly round
    // the barrel (turned a little each shot) and one along it. Nothing flies off.
    this.add(here, at, { kind: 'flame', ve: 0, vn: 0, vu: 0, life: rand(22, 34), size0: rand(0.16, 0.24), size1: 0.28, drag: 0, gravity: 0, stretch: 0 }, now);
    const ref = Math.abs(dir.u) < 0.9 ? { e: 0, n: 0, u: 1 } : { e: 1, n: 0, u: 0 };
    let a1 = { e: dir.n * ref.u - dir.u * ref.n, n: dir.u * ref.e - dir.e * ref.u, u: dir.e * ref.n - dir.n * ref.e };
    const l1 = Math.hypot(a1.e, a1.n, a1.u) || 1;
    a1 = { e: a1.e / l1, n: a1.n / l1, u: a1.u / l1 };
    const a2 = { e: dir.n * a1.u - dir.u * a1.n, n: dir.u * a1.e - dir.e * a1.u, u: dir.e * a1.n - dir.n * a1.e };
    const petals = 5, turn = rand(0, Math.PI * 2 / petals), crawl = 0.5;
    const petal = (d: Enu, length: number) => this.add(here, { e: at.e + d.e * length * 0.5, n: at.n + d.n * length * 0.5, u: at.u + d.u * length * 0.5 }, {
      // a barely moving particle stretched along its direction: a petal of the given length
      kind: 'flame', ve: d.e * crawl, vn: d.n * crawl, vu: d.u * crawl,
      life: rand(18, 30), size0: 0.055, size1: 0.035, drag: 0, gravity: 0, stretch: length / crawl,
    }, now);
    for (let k = 0; k < petals; k++) {
      const ang = turn + (k / petals) * Math.PI * 2;
      petal({ e: a1.e * Math.cos(ang) + a2.e * Math.sin(ang), n: a1.n * Math.cos(ang) + a2.n * Math.sin(ang), u: a1.u * Math.cos(ang) + a2.u * Math.sin(ang) }, rand(0.22, 0.28));
    }
    petal(dir, rand(0.32, 0.4));
  }

  /**
   * A tank gun's shot at its muzzle (`dir` the barrel's way, `ground` the ground's height under it):
   * a warm flash that blooms and fades, a fireball thrown out ahead, the muzzle brake's two jets to the
   * sides, a long cloud of grey smoke pushed out along the shot that lingers and drifts, and the
   * blast's dust kicked up off the ground under the barrel.
   */
  cannonBlast(here: Position, at: Enu, dir: Enu, ground: number, now: number, surface: Surface = 'paved') {
    const along = (d: number, side = 0, up = 0): Enu => ({ e: at.e + dir.e * d + dir.n * side, n: at.n + dir.n * d - dir.e * side, u: at.u + dir.u * d + up });
    this.add(here, along(0.5), { kind: 'flash', tint: [2.3, 1.65, 0.7], ve: 0, vn: 0, vu: 0, life: rand(130, 180), size0: 1.15, size1: 3.5, drag: 0, gravity: 0, stretch: 0 }, now);
    this.add(here, along(1.1), { kind: 'flash', tint: [2.6, 1.8, 0.65], ve: dir.e * 11, vn: dir.n * 11, vu: dir.u * 11, life: rand(100, 140), size0: 0.85, size1: 2.3, drag: 0, gravity: 0, stretch: 0 }, now);
    for (let i = 0; i < 6; i++) {
      const speed = rand(12, 28);
      this.add(here, along(rand(0.3, 1.2), rand(-0.3, 0.3), rand(-0.2, 0.2)), {
        kind: 'fire', ve: dir.e * speed + rand(-2, 2), vn: dir.n * speed + rand(-2, 2), vu: dir.u * speed + rand(-1, 2),
        life: rand(220, 360), size0: rand(0.7, 1.1), size1: rand(1.8, 2.6), drag: 9, gravity: -1, stretch: 0,
      }, now);
    }
    // the muzzle brake: a jet of flame and a puff of smoke out of either side
    for (const side of [-1, 1]) {
      const out = { e: dir.n * side, n: -dir.e * side };
      this.add(here, along(-0.15, side * 0.6), {
        kind: 'flame', ve: out.e * 2, vn: out.n * 2, vu: 0, life: rand(80, 120), size0: 0.45, size1: 0.6, drag: 0, gravity: 0, stretch: 0.6,
      }, now);
      for (let k = 0; k < 2; k++) {
        const speed = rand(5, 9);
        this.add(here, along(-0.1, side * 0.8, rand(-0.1, 0.2)), {
          kind: 'smoke', ve: out.e * speed + dir.e * rand(0, 2), vn: out.n * speed + dir.n * rand(0, 2), vu: rand(0.3, 1.2),
          life: rand(1800, 3000), size0: rand(0.6, 0.9), size1: rand(2.6, 3.6), drag: 2.4, gravity: -0.25, stretch: 0,
        }, now + rand(0, 40));
      }
    }
    // the cloud the shot leaves along its way out: thick near the muzzle, thinning ahead
    for (let i = 0; i < 9; i++) {
      const speed = rand(6, 20);
      this.add(here, along(rand(0.5, 3), rand(-0.4, 0.4), rand(-0.2, 0.3)), {
        kind: 'smoke', ve: dir.e * speed + rand(-0.8, 0.8), vn: dir.n * speed + rand(-0.8, 0.8), vu: dir.u * speed + rand(0.2, 1),
        life: rand(2600, 4400), size0: rand(0.8, 1.3), size1: rand(3.8, 5.6), drag: 2.2, gravity: -0.2, stretch: 0,
      }, now + rand(20, 120));
    }
    // the blast slaps the ground under the barrel: dust thrown out low, mostly ahead
    const drop = at.u - ground;
    if (drop < 6) {
      const colors = SURFACE_FX[surface];
      const strength = 1 - drop / 6;
      const flat = Math.hypot(dir.e, dir.n) || 1;
      for (let i = 0; i < 10; i++) {
        const a = Math.atan2(dir.e / flat, dir.n / flat) + rand(-1.4, 1.4);
        const out = rand(4, 11) * strength;
        const d = rand(1, 4);
        this.add(here, { e: at.e + dir.e / flat * d, n: at.n + dir.n / flat * d, u: ground + 0.15 }, {
          kind: surface === 'paved' ? 'tiresmoke' : 'dust', tint: colors.dust,
          ve: Math.sin(a) * out, vn: Math.cos(a) * out, vu: rand(0.3, 1.1),
          life: rand(1400, 2400), size0: rand(0.6, 1) * (0.5 + strength), size1: rand(2.4, 3.6) * (0.5 + strength), drag: 2.4, gravity: -0.05, stretch: 0,
        }, now);
      }
    }
  }

  /**
   * A tank shell in flight from the muzzle to where it strikes, at `speed` m/s: a warm streak,
   * thicker than a bullet's tracer. Returns its time of flight (ms).
   */
  shell(here: Position, from: Enu, to: Enu, now: number, speed: number) {
    const d = { e: to.e - from.e, n: to.n - from.n, u: to.u - from.u };
    const len = Math.hypot(d.e, d.n, d.u);
    const life = len / speed * 1000;
    if (len < 4) return life;
    const streak = Math.min(13, len * 0.34), half = streak / 2;
    const ue = d.e / len, un = d.n / len, uu = d.u / len;
    const pace = (len - streak) / (life / 1000);
    this.add(here, { e: from.e + ue * half, n: from.n + un * half, u: from.u + uu * half }, {
      kind: 'tracer', tint: [2.05, 1.15, 0.4], ve: ue * pace, vn: un * pace, vu: uu * pace,
      life, size0: 0.4, size1: 0.32, drag: 0, gravity: 0, stretch: streak / Math.max(pace, 1e-3),
    }, now);
    return life;
  }

  /** A glowing bullet streak flying from the muzzle to the hit point. */
  tracer(here: Position, from: Enu, to: Enu, now: number) {
    const d = { e: to.e - from.e, n: to.n - from.n, u: to.u - from.u };
    const len = Math.hypot(d.e, d.n, d.u);
    if (len < 2) return;
    const life = Math.min(140, Math.max(40, len * 0.9)); // ~1 km/s
    // a long glowing streak (~40% of the shot, 6-40 m; a 1.6 m one flew by in a few frames
    // and was hardly ever seen). It is drawn centred on the particle, so the particle runs
    // from half a streak past the muzzle to half a streak short of the hit: the streak
    // stays between the two and its head stops right at the hit
    const streak = Math.min(40, Math.max(6, len * 0.4), len * 0.8), half = streak / 2;
    const ue = d.e / len, un = d.n / len, uu = d.u / len;
    const speed = (len - streak) / (life / 1000);
    this.add(here, { e: from.e + ue * half, n: from.n + un * half, u: from.u + uu * half }, {
      kind: 'tracer', ve: ue * speed, vn: un * speed, vu: uu * speed,
      life, size0: 0.1, size1: 0.1, drag: 0, gravity: 0, stretch: streak / Math.max(speed, 1e-3),
    }, now);
  }

  /**
   * Drifting, from both rear wheels: on asphalt thick tyre smoke that hangs in the
   * air behind the car; on dirt, grass and sand a low cloud of dust in the surface's
   * colour plus grit thrown back and out, falling fast. Stronger slip × speed → more.
   * `slip` is the signed drift angle (rad).
   */
  driftDust(here: Position, heading: number, slip: number, speed: number, carLength: number, now: number, surface: Surface = 'paved') {
    const intensity = Math.min(1, Math.abs(slip) / 1.1) * Math.min(1, Math.abs(speed) / 14);
    if (intensity < 0.06 || Math.abs(speed) < 2.5) return;
    const fwdE = Math.sin(heading), fwdN = Math.cos(heading);
    const rightE = Math.cos(heading), rightN = -Math.sin(heading);
    const out = Math.sign(slip) || 1; // the side the tail swings out to
    const colors = SURFACE_FX[surface];
    const back = -carLength * 0.36;
    for (const wheel of [-0.8, 0.8]) {
      const at: Enu = { e: fwdE * back + rightE * wheel, n: fwdN * back + rightN * wheel, u: 0.15 };
      if (surface === 'paved') {
        // tyre smoke: big, slow, lingering; drifts out with the tail and a little up
        if (Math.random() > 0.35 + intensity * 0.65) continue;
        this.add(here, at, {
          kind: 'tiresmoke', tint: colors.dust,
          ve: rightE * out * rand(0.6, 2.2) * intensity - fwdE * rand(0.5, 1.8) + rand(-0.4, 0.4),
          vn: rightN * out * rand(0.6, 2.2) * intensity - fwdN * rand(0.5, 1.8) + rand(-0.4, 0.4),
          vu: rand(0.25, 0.8),
          life: rand(1800, 2900), size0: 0.7, size1: 3.2 + intensity * 2.2,
          drag: 1.2, gravity: -0.12, stretch: 0,
        }, now);
        continue;
      }
      // a dust cloud, low and wide
      this.add(here, at, {
        kind: 'dust', tint: colors.dust,
        ve: rightE * out * rand(1, 3.2) * (0.5 + intensity) - fwdE * rand(0.5, 2) + rand(-0.4, 0.4),
        vn: rightN * out * rand(1, 3.2) * (0.5 + intensity) - fwdN * rand(0.5, 2) + rand(-0.4, 0.4),
        vu: rand(0.3, 1.1) * (0.5 + intensity),
        life: rand(1100, 1900), size0: 0.5, size1: 2.4 + intensity * 2,
        drag: 1.8, gravity: -0.18, stretch: 0,
      }, now);
      // grit: a few small heavy bits thrown back and out
      const bits = Math.round(1 + intensity * 4);
      for (let i = 0; i < bits; i++) {
        const kick = rand(3, 7) * (0.5 + intensity);
        this.add(here, at, {
          kind: 'grit', tint: colors.grit,
          ve: rightE * out * kick * rand(0.4, 1) - fwdE * kick * rand(0.3, 0.9) + rand(-0.6, 0.6),
          vn: rightN * out * kick * rand(0.4, 1) - fwdN * kick * rand(0.3, 0.9) + rand(-0.6, 0.6),
          vu: rand(1.5, 4.2),
          life: rand(450, 850), size0: rand(0.05, 0.11), size1: rand(0.04, 0.09),
          drag: 0.4, gravity: 9.8, stretch: 0,
        }, now);
      }
    }
  }

  /**
   * A clutch launch: thick tyre smoke from both rear wheels — twice the size of the revving
   * puffs, two a wheel, thrown back off the spinning tyres and left hanging behind.
   */
  launchSmoke(here: Position, heading: number, carLength: number, intensity: number, now: number, surface: Surface = 'paved') {
    const fwdE = Math.sin(heading), fwdN = Math.cos(heading), rightE = Math.cos(heading), rightN = -Math.sin(heading);
    const colors = SURFACE_FX[surface], back = -carLength * 0.36;
    for (const side of [-1, 1]) for (let k = 0; k < 2; k++) {
      const spread = side * rand(0.8, 2.6);
      const throwBack = rand(2.5, 6) * (0.5 + intensity);
      this.add(here, { e: fwdE * back + rightE * side * 0.8, n: fwdN * back + rightN * side * 0.8, u: 0.15 }, {
        kind: surface === 'paved' ? 'tiresmoke' : 'dust', tint: colors.dust,
        ve: rightE * spread - fwdE * throwBack + rand(-0.4, 0.4),
        vn: rightN * spread - fwdN * throwBack + rand(-0.4, 0.4),
        vu: rand(0.3, 0.9), life: 2600 + intensity * 1800,
        size0: 1.0 + intensity * 0.6, size1: 6 + intensity * 7,
        drag: 0.9, gravity: -0.1, stretch: 0,
      }, now);
    }
  }

  /** Smoke spreads out from each rear wheel as stationary revs build. */
  stagingSmoke(here: Position, heading: number, carLength: number, intensity: number, now: number, surface: Surface = 'paved') {
    const fwdE = Math.sin(heading), fwdN = Math.cos(heading), rightE = Math.cos(heading), rightN = -Math.sin(heading);
    const colors = SURFACE_FX[surface], back = -carLength * 0.36;
    for (const side of [-1, 1]) {
      const spread = side * (0.6 + intensity * 3.2);
      this.add(here, { e: fwdE * back + rightE * side * 0.8, n: fwdN * back + rightN * side * 0.8, u: 0.12 }, {
        kind: surface === 'paved' ? 'tiresmoke' : 'dust', tint: colors.dust,
        ve: rightE * spread - fwdE * rand(0.2, 0.8) + rand(-0.2, 0.2),
        vn: rightN * spread - fwdN * rand(0.2, 0.8) + rand(-0.2, 0.2),
        vu: rand(0.15, 0.4), life: 1500 + intensity * 1800,
        size0: 0.3 + intensity * 0.4, size1: 1.5 + intensity * 4.5,
        drag: 0.55, gravity: -0.08, stretch: 0,
      }, now);
    }
  }

  /**
   * A hose's water on the arc the vehicle layer samples for what it hits: a length more of the
   * nozzle's ribbon (`key`: which nozzle), a few drops shaken off it on the way, and with
   * `landing` the splash where it comes down. Returns its time in the air (ms).
   */
  hose(here: Position, path: HosePath, duration: number, now: number, key: unknown, landing?: { at: Enu; normal: Enu; scale?: number }, widthScale = 1) {
    const timeScale = HOSE_TIME_SCALE;
    const seconds = duration / timeScale;
    const flightMs = seconds * 1000;
    const { from, velocity } = path;
    const gravity = path.gravity * timeScale * timeScale;
    const o = this.fromAnchor(here);
    const elapsed = Math.min(100, this.streams.emit(key, o.east + from.e, o.north + from.n, this.altitude + from.u,
      velocity.e * timeScale, velocity.n * timeScale, velocity.u * timeScale, gravity, seconds, now, widthScale));
    // drops leave the jet past its first third, a little slower than it and a little aside
    for (let i = Math.floor(elapsed * 0.04 + Math.random()); i > 0; i--) {
      const s = seconds * rand(0.3, 0.95), keep = rand(0.5, 0.8);
      this.add(here, { e: from.e + velocity.e * timeScale * s, n: from.n + velocity.n * timeScale * s, u: from.u + velocity.u * timeScale * s - gravity * s * s / 2 }, {
        kind: 'drop',
        ve: velocity.e * timeScale * keep + rand(-2.5, 2.5), vn: velocity.n * timeScale * keep + rand(-2.5, 2.5),
        vu: (velocity.u * timeScale - gravity * s) * keep + rand(-1.5, 3),
        life: rand(170, 300), size0: rand(0.07, 0.12), size1: 0.05, drag: 1.4, gravity: 30, stretch: 0.009,
      }, now + s * 1000);
    }
    if (landing && elapsed > 0) {
      const down = velocity.u * timeScale - gravity * seconds;
      this.hoseSplash(here, landing.at, landing.normal, { e: velocity.e * timeScale, n: velocity.n * timeScale, u: down }, now + flightMs, elapsed, landing.scale ?? 1);
    }
    return flightMs;
  }

  /**
   * Where a hose's water lands, for `elapsed` ms of it: drops thrown off the surface in a crown
   * (and on along it, the way the water came), a pale mist, rings on the ground.
   */
  private hoseSplash(here: Position, at: Enu, normal: Enu, incoming: Enu, now: number, elapsed: number, scale: number) {
    const nl = Math.hypot(normal.e, normal.n, normal.u) || 1;
    const ne = normal.e / nl, nn = normal.n / nl, nu = normal.u / nl;
    // along the surface, the way the water was going
    const into = incoming.e * ne + incoming.n * nn + incoming.u * nu;
    let ge = incoming.e - ne * into, gn = incoming.n - nn * into, gu = incoming.u - nu * into;
    const gl = Math.hypot(ge, gn, gu);
    const glance = gl > 1 ? 0.55 * Math.min(1, gl / Math.abs(into || 1)) / gl : 0;
    ge *= glance; gn *= glance; gu *= glance;
    const size = Math.sqrt(scale);
    for (let i = Math.floor(elapsed * 0.1 + Math.random()); i > 0; i--) {
      // a direction along the surface, any way round, then off it
      let te = rand(-1, 1), tn = rand(-1, 1), tu = rand(-1, 1);
      const off = te * ne + tn * nn + tu * nu;
      te -= ne * off; tn -= nn * off; tu -= nu * off;
      const tl = Math.hypot(te, tn, tu) || 1;
      const out = rand(0.3, 1.1), speed = rand(4, 9.5) * size;
      const ve = te / tl + ne * out + ge, vn = tn / tl + nn * out + gn, vu = tu / tl + nu * out + gu;
      const l = Math.hypot(ve, vn, vu) || 1;
      this.add(here, { e: at.e + ne * 0.08 + rand(-0.12, 0.12), n: at.n + nn * 0.08 + rand(-0.12, 0.12), u: at.u + nu * 0.08 + rand(0, 0.1) }, {
        kind: 'drop', ve: ve / l * speed, vn: vn / l * speed, vu: vu / l * speed,
        life: rand(260, 460), size0: rand(0.07, 0.13) * size, size1: 0.05 * size, drag: 0.5, gravity: 16, stretch: 0.03,
      }, now);
    }
    for (let i = Math.floor(elapsed * 0.014 + Math.random()); i > 0; i--) {
      this.add(here, { e: at.e + ne * 0.25 + rand(-0.2, 0.2), n: at.n + nn * 0.25 + rand(-0.2, 0.2), u: at.u + nu * 0.25 + rand(0, 0.2) }, {
        kind: 'mist', tint: [0.86, 0.93, 0.98], opacity: 0.5,
        ve: ne * rand(0.6, 1.6) + ge * 2.5 + rand(-0.5, 0.5), vn: nn * rand(0.6, 1.6) + gn * 2.5 + rand(-0.5, 0.5), vu: nu * rand(0.6, 1.6) + rand(0.2, 0.9),
        life: rand(480, 760), size0: rand(0.3, 0.45) * size, size1: rand(1.0, 1.5) * size, drag: 1.1, gravity: -0.2, stretch: 0,
      }, now);
    }
    if (nu > 0.85) for (let i = Math.floor(elapsed * 0.007 + Math.random()); i > 0; i--) {
      this.add(here, { e: at.e + rand(-0.15, 0.15), n: at.n + rand(-0.15, 0.15), u: at.u + 0.05 }, {
        kind: 'ripple', ve: 0, vn: 0, vu: 0,
        life: rand(360, 520), size0: 0.5 * size, size1: rand(2.2, 3.2) * size, drag: 0, gravity: 0, stretch: 0,
      }, now);
    }
  }

  /** Emit a stream from the muzzle, then let it travel and spread up to the impact. */
  flameJet(here: Position, from: Enu, to: Enu, now: number, elapsed = 0.055, speed = 72, power = 1, widthScale = 1, surface?: Enu, throat?: Enu, mouth?: object) {
    const de = to.e - from.e, dn = to.n - from.n, du = to.u - from.u;
    const length = Math.hypot(de, dn, du);
    if (length < 0.05) return;
    const ue = de / length, un = dn / length, uu = du / length;
    const flat = Math.hypot(ue, un);
    const sideE = flat > 0.001 ? un / flat : 1, sideN = flat > 0.001 ? -ue / flat : 0;
    const liftE = -sideN * uu, liftN = sideE * uu, liftU = sideN * ue - sideE * un;
    const life = length / speed * 1000;
    const span = Math.min(elapsed * 1000, life);
    const count = Math.max(1, Math.ceil(span * (45 + speed * 2.6) * power / 1000));
    const width = Math.sqrt(power) * widthScale;
    // At a dragon's scale the moving particles start well beyond the back
    // teeth. Two overlapping bands in the same batch fill just the jaw.
    // Rebuild them with the current pose, independently of flight time.
    if (throat && throat !== from) {
      const e = from.e - throat.e, n = from.n - throat.n, u = from.u - throat.u;
      const depth = Math.hypot(e, n, u);
      for (const t of [.29, .78]) {
        const size = depth * (.14 + .22 * t);
        this.add(here, { e: throat.e + e * t, n: throat.n + n * t, u: throat.u + u * t }, {
          kind: 'flame', axis: [e * .84, n * .84, u * .84], ve: 0, vn: 0, vu: 0,
          life: 22, size0: size, size1: size, drag: 0, gravity: 0, stretch: 0,
        }, now);
      }
    }
    // Keep the flame's travel time and turbulence. Only the centreline follows
    // the moving jaws, so older puffs cannot leave an elbow in a fast sweep.
    let breath: Breath | undefined;
    if (mouth) {
      const o = this.fromAnchor(here);
      const start = { e: o.east + from.e, n: o.north + from.n, u: this.altitude + from.u };
      const velocity = { e: ue * speed, n: un * speed, u: uu * speed };
      breath = this.breaths.get(mouth);
      if (!breath || now - breath.at > Math.max(90, elapsed * 1500) || now < breath.at) {
        breath = { at: now, from: start, velocity, life };
        this.breaths.set(mouth, breath);
      } else {
        breath.at = now;
        breath.from = start;
        breath.velocity = velocity;
        breath.life = life;
      }
    }
    const spread = Math.min(speed * 0.034, (breath ? 0.55 : 0.85) * speed / length) * width;
    const travel = breath ? 0 : speed;
    for (let i = 0; i < count; i++) {
      const side = rand(-spread, spread), lift = rand(-spread, spread);
      this.add(here, from, {
        // A fraction of the full lifetime leaves a long, dim gap on a giant's breath.
        kind: 'fire', ballistic: true, fadeIn: throat ? Math.min(9, life / 12) : undefined,
        breath,
        ve: ue * travel + sideE * side + liftE * lift,
        vn: un * travel + sideN * side + liftN * lift,
        vu: uu * travel + liftU * lift,
        life, size0: rand(0.32, 0.46) * width, size1: rand(1.45, 1.9) * width, drag: 0, gravity: 0, stretch: 0,
      }, now - span * i / count);
    }
    if (surface) {
      const jetWidth = (breath ? 1.25 : 1.9) * width + 2 * spread * length / speed;
      this.flameImpact(here, to, surface, jetWidth, now + life, span);
    }
    return now + life;
  }

  /** The jet fans out along the struck surface as its leading flame arrives. */
  private flameImpact(here: Position, at: Enu, normal: Enu, jetWidth: number, arrival: number, span: number) {
    const flat = Math.hypot(normal.e, normal.n);
    const sideE = flat > 0.001 ? normal.n / flat : 1;
    const sideN = flat > 0.001 ? -normal.e / flat : 0;
    const liftE = -sideN * normal.u, liftN = sideE * normal.u;
    const liftU = sideN * normal.e - sideE * normal.n;
    const count = Math.max(2, Math.ceil(span / 8));
    const rotation = rand(0, Math.PI * 2);
    for (let i = 0; i < count; i++) {
      const angle = rotation + i * Math.PI * 2 / count;
      const life = rand(180, 270);
      const expansion = rand(0.55, 0.85) * jetWidth * 1000 / life;
      const side = Math.cos(angle) * expansion;
      const lift = Math.sin(angle) * expansion;
      this.add(here, {
        e: at.e + normal.e * 0.25, n: at.n + normal.n * 0.25, u: at.u + normal.u * 0.25,
      }, {
        kind: 'fire', ballistic: true,
        ve: sideE * side + liftE * lift + normal.e * 1.5,
        vn: sideN * side + liftN * lift + normal.n * 1.5,
        vu: liftU * lift + normal.u * 1.5,
        life, size0: jetWidth * 1.2, size1: jetWidth * 1.65,
        drag: 0, gravity: 0, stretch: 0,
      }, arrival - span * i / count);
    }
  }

  /** Water thrown up by something that is not a hose (a bullet in a river, a car going in): thick blobs flung off the surface. */
  splash(here: Position, at: Enu, normal: Enu, now: number, scale = 1) {
    const s = scale;
    const nl = Math.hypot(normal.e, normal.n, normal.u) || 1;
    const ne = normal.e / nl, nn = normal.n / nl, nu = normal.u / nl;
    const count = 8;
    for (let i = 0; i < count; i++) {
      const ve = ne * rand(0.15, 0.55) + rand(-1, 1);
      const vn = nn * rand(0.15, 0.55) + rand(-1, 1);
      const vu = nu * rand(0.2, 0.7) + rand(0.05, 0.85);
      const l = Math.hypot(ve, vn, vu) || 1;
      const speed = rand(6, 12) * Math.sqrt(s);
      this.add(here, at, {
        kind: 'water',
        ve: ve / l * speed, vn: vn / l * speed, vu: vu / l * speed,
        life: rand(280, 480), size0: rand(0.4, 0.68) * s, size1: rand(0.3, 0.48) * s,
        drag: 0.35, gravity: 9.8, stretch: 0.028,
      }, now);
    }
  }

  /**
   * Car hitting the river: a big spray plus rising mist while it sinks. `scale` > 1 for something
   * bigger (the T-rex): sprays all round it, all of it larger and longer.
   */
  carSplash(here: Position, at: Enu, now: number, scale = 1) {
    const k = scale, r = Math.sqrt(k);
    this.splash(here, at, { e: 0, n: 0, u: 1 }, now, 2.4 * k);
    this.splash(here, { e: at.e + 0.6 * k, n: at.n - 0.4 * k, u: at.u + 0.1 }, { e: 0.2, n: -0.15, u: 1 }, now + 40, 1.6 * k);
    // round a big body: sprays on every side of it, some a little later as it settles
    const ring = k > 1.5 ? Math.min(8, Math.round(k * 1.5)) : 0;
    for (let i = 0; i < ring; i++) {
      const a = i / ring * Math.PI * 2 + rand(-0.3, 0.3), out = 1.2 * k * rand(0.7, 1.1);
      this.splash(here, { e: at.e + Math.sin(a) * out, n: at.n + Math.cos(a) * out, u: at.u + 0.1 },
        { e: Math.sin(a) * 0.4, n: Math.cos(a) * 0.4, u: 1 }, now + rand(0, 500), 1.6 * k * rand(0.7, 1));
    }
    const mist = k > 1.5 ? 12 : 5;
    for (let i = 0; i < mist; i++) {
      this.add(here, { e: at.e + rand(-1.2, 1.2) * k, n: at.n + rand(-1.2, 1.2) * k, u: at.u + rand(0.1, 0.5) }, {
        kind: 'mist', tint: [0.88, 0.92, 0.95],
        ve: rand(-0.6, 0.6) * r, vn: rand(-0.6, 0.6) * r, vu: rand(1.2, 2.8) * r,
        life: rand(900, 1600) * r, size0: rand(0.8, 1.3) * k, size1: rand(2.2, 3.4) * k,
        drag: 0.35, gravity: -0.35, stretch: 0,
      }, now + i * 70 * r);
    }
  }

  /** Air coming up at `at` on the water, over `spread` m: a few bubbles that sit on it a moment and burst. */
  bubbles(here: Position, at: Enu, spread: number, count: number, now: number) {
    for (let i = 0; i < count; i++) {
      const size = rand(0.07, 0.2);
      this.add(here, { e: at.e + rand(-1, 1) * spread, n: at.n + rand(-1, 1) * spread, u: at.u + size * 0.3 }, {
        kind: 'bubble', ve: rand(-0.25, 0.25), vn: rand(-0.25, 0.25), vu: 0,
        life: rand(350, 900), size0: size * 0.5, size1: size, drag: 1, gravity: 0, stretch: 0,
      }, now + rand(0, 40));
    }
  }

  /**
   * A shot of any size into the water: no fire, no blast, only the water thrown up, rings running
   * out and a few bubbles (user, 2026-12-18). `size` is the burst it would have made on land.
   */
  waterHit(here: Position, at: Enu, size: number, now: number) {
    const s = Math.max(0.3, size);
    if (s >= 2.5) this.carSplash(here, at, now, s * 0.5);
    else this.splash(here, at, { e: 0, n: 0, u: 1 }, now, s * 0.8);
    const width = Math.max(0.6, s * 1.6);
    this.waterRing(here, at.u, width, now, at.e, at.n);
    if (s >= 1) this.waterRing(here, at.u, width * 0.6, now + 260, at.e, at.n);
    this.bubbles(here, at, Math.min(3, 0.3 * s), Math.min(14, 3 + Math.round(s * 2)), now + 120);
  }

  /** One short-lived patch per rotor in the existing soft batch. */
  rotorWash(here: Position, at: Enu, strength: number, now: number) {
    this.add(here, { ...at, u: at.u + 0.08 }, {
      kind: 'wash', ve: 0, vn: 0, vu: 0, axis: [1, 0, 0], opacity: 0.68 * strength,
      life: 480, size0: 4.4, size1: 8 + 2 * strength, growth: 0.85, drag: 0, gravity: 0, stretch: 0,
    }, now);
  }

  /** A ring running out from the contact point at the water's surface. */
  waterRing(here: Position, up: number, width: number, now: number, east = 0, north = 0) {
    // (a giant is seen from far off, where a few cm over the water are lost in the depth buffer)
    this.add(here, { e: east, n: north, u: up + Math.max(0.08, width * 0.025) }, {
      kind: 'swell', ve: 0, vn: 0, vu: 0,
      life: 1750 * Math.sqrt(Math.max(1, width / 3)), size0: width * 0.8, size1: width * 3.4, growth: 0.82,
      drag: 0, gravity: 0, stretch: 0,
    }, now);
  }

  /**
   * Bullet impact, by what it hits:
   * - metal (cars, trains): a flash and a spray of sparks, nothing else;
   * - hard (asphalt, pavement, walls): fiery orange sparks, grey chips and a pale puff;
   * - soil (grass, earth, sand): no sparks — dark brown clods thrown up and a brown puff.
   */
  impact(here: Position, at: Enu, normal: Enu, now: number, options: { scale?: number; material?: HitMaterial; surface?: Surface } = {}) {
    const s = options.scale ?? 1, material = options.material ?? 'metal';
    if (material !== 'soil') {
      this.add(here, at, { kind: 'flash', ve: 0, vn: 0, vu: 0, life: 70, size0: 0.35 * s, size1: 0.6 * s, drag: 0, gravity: 0, stretch: 0 }, now);
      // a few fast streaks out every way along the struck surface: orange off stone,
      // white-hot off metal
      this.surfaceSparks(here, at, normal, Math.round(rand(4, 7) * s), material === 'hard' ? 'chipspark' : 'spark', Math.sqrt(s), now);
    }
    if (material === 'metal') return;
    const soil = material === 'soil';
    // chips (stone) or clods (earth): bigger and fewer off soil, they arc and drop
    const tint: [number, number, number] = soil
      ? (options.surface === 'sand' ? [0.32, 0.24, 0.14] : [0.08, 0.05, 0.025])
      : [0.32, 0.31, 0.29];
    if (soil) {
      // 3-6 small crisp clods dart a metre out and up, every way, and vanish: nothing else
      const clods = Math.round(rand(3, 6) * s);
      for (let i = 0; i < clods; i++) {
        // anywhere over the hemisphere: from nearly flat to nearly straight up
        const angle = rand(0, Math.PI * 2), kick = rand(9, 13), rise = Math.asin(rand(0.1, 0.98)), flat = Math.cos(rise);
        this.add(here, { e: at.e, n: at.n, u: at.u + 0.05 }, {
          kind: 'clod', tint: [tint[0] * rand(0.75, 1.1), tint[1] * rand(0.75, 1.1), tint[2] * rand(0.75, 1.1)],
          ve: Math.cos(angle) * flat * kick, vn: Math.sin(angle) * flat * kick, vu: Math.sin(rise) * kick,
          life: rand(90, 130), size0: rand(0.09, 0.14), size1: rand(0.08, 0.12), drag: 0, gravity: 0, stretch: 0,
        }, now);
      }
      // and that is all: no puff
      return;
    } else {
      const bits = Math.round(rand(5, 8) * s);
      for (let i = 0; i < bits; i++) {
        const kick = rand(4, 9);
        this.add(here, { e: at.e + rand(-0.1, 0.1), n: at.n + rand(-0.1, 0.1), u: at.u + 0.05 }, {
          kind: 'grit', tint, ve: (normal.e + rand(-0.7, 0.7)) * kick, vn: (normal.n + rand(-0.7, 0.7)) * kick, vu: (Math.max(0.4, normal.u) + rand(0, 0.8)) * kick,
          life: rand(500, 950), size0: rand(0.03, 0.06), size1: 0.02, drag: 1.1, gravity: 9.8, stretch: 0,
        }, now);
      }
    }
    const puff: [number, number, number] = soil
      ? (options.surface === 'sand' ? [0.62, 0.52, 0.36] : [0.3, 0.22, 0.14])
      : [0.6, 0.59, 0.56];
    for (let i = 0; i < 2; i++) {
      this.add(here, at, {
        kind: 'dust', tint: puff, ve: normal.e * rand(0.4, 1) + rand(-0.4, 0.4), vn: normal.n * rand(0.4, 1) + rand(-0.4, 0.4), vu: rand(0.3, 0.9),
        life: rand(450, 750), size0: 0.25, size1: soil ? 1.1 : 0.9, drag: 2.2, gravity: -0.3, stretch: 0,
      }, now);
    }
  }

  /**
   * Sparks struck off a surface: `count` fast streaks at random angles across it, only a
   * slight lift off it (not a fountain up the normal), gone in ~0.1 s.
   */
  private surfaceSparks(here: Position, at: Enu, normal: Enu, count: number, kind: 'spark' | 'chipspark', speedScale: number, now: number) {
    const ref = Math.abs(normal.u) < 0.9 ? { e: 0, n: 0, u: 1 } : { e: 1, n: 0, u: 0 };
    let t1 = { e: normal.n * ref.u - normal.u * ref.n, n: normal.u * ref.e - normal.e * ref.u, u: normal.e * ref.n - normal.n * ref.e };
    const l1 = Math.hypot(t1.e, t1.n, t1.u) || 1;
    t1 = { e: t1.e / l1, n: t1.n / l1, u: t1.u / l1 };
    const t2 = { e: normal.n * t1.u - normal.u * t1.n, n: normal.u * t1.e - normal.e * t1.u, u: normal.e * t1.n - normal.n * t1.e };
    for (let i = 0; i < count; i++) {
      const ang = rand(0, Math.PI * 2), lift = rand(0.05, 0.45), speed = rand(22, 34) * speedScale;
      const d = { e: Math.cos(ang) * t1.e + Math.sin(ang) * t2.e + normal.e * lift, n: Math.cos(ang) * t1.n + Math.sin(ang) * t2.n + normal.n * lift, u: Math.cos(ang) * t1.u + Math.sin(ang) * t2.u + normal.u * lift };
      const l = Math.hypot(d.e, d.n, d.u) || 1;
      this.add(here, at, {
        kind, ve: d.e / l * speed, vn: d.n / l * speed, vu: d.u / l * speed,
        life: rand(90, 160), size0: rand(0.05, 0.08), size1: 0.03, drag: 3, gravity: 9.8, stretch: 0.022,
      }, now);
    }
  }

  /** Glass: a white spark and fine pale shards, no cloud. */
  glassShatter(here: Position, at: Enu, normal: Enu, now: number) {
    this.add(here, at, { kind: 'flash', ve: 0, vn: 0, vu: 0, life: 70, size0: 0.3, size1: 0.55, drag: 0, gravity: 0, stretch: 0 }, now);
    this.surfaceSparks(here, at, normal, Math.round(rand(2, 4)), 'spark', 1, now);
    const tint: [number, number, number] = [0.72, 0.88, 0.98];
    for (let i = 0; i < 18; i++) {
      const ve = normal.e * rand(2, 6) + rand(-3, 3);
      const vn = normal.n * rand(2, 6) + rand(-3, 3);
      const vu = rand(1, 6);
      this.add(here, { e: at.e + rand(-0.15, 0.15), n: at.n + rand(-0.15, 0.15), u: at.u + rand(-0.1, 0.25) }, {
        kind: 'grit', tint, ve, vn, vu,
        life: rand(380, 800), size0: rand(0.02, 0.045), size1: 0.012, drag: 1.1, gravity: 9.8, stretch: 0.02,
      }, now);
    }
  }

  /**
   * Car explosion: fireball, flying embers, a ground shockwave and rising black smoke.
   * `ring`: the shockwave flat on the ground (not for a blast on a wall). `smoke`: whether smoke comes off it.
   */
  explosion(here: Position, at: Enu, size: number, now: number, major = true, ring = major, ringUp = at.u - 0.6, smoke = true, fire = true) {
    // its light on everything round it: a flash, then orange, then red (glowLights)
    if (this.blasts.length < 24) this.blasts.push({ place: [...here] as Position, e: at.e, n: at.n, u: this.altitude + at.u, size: major ? size : size * 0.6, born: now });
    // (`fire` false: the flash and the balls of fire are drawn some other way, only the embers, ring and smoke here)
    if (fire) this.add(here, at, { kind: 'flash', ve: 0, vn: 0, vu: 0, life: 120, size0: 2.2 * size, size1: 3.6 * size, drag: 0, gravity: 0, stretch: 0 }, now);
    const balls = !fire ? 0 : major ? 9 : 4;
    for (let i = 0; i < balls; i++) {
      const a = Math.random() * Math.PI * 2;
      const out = rand(1.2, 4.5) * size;
      this.add(here, { e: at.e + Math.cos(a) * 0.4 * size, n: at.n + Math.sin(a) * 0.4 * size, u: at.u + rand(0, 0.6) }, {
        kind: 'fire', ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(1.5, 4.5) * size,
        life: rand(480, 900), size0: rand(0.9, 1.4) * size, size1: rand(2.4, 3.4) * size, drag: 3.2, gravity: -1.2, stretch: 0,
      }, now);
    }
    if (major) {
      for (let i = 0; i < 18; i++) {
        const a = Math.random() * Math.PI * 2;
        const speed = rand(6, 15);
        this.add(here, at, {
          kind: 'ember', ve: Math.cos(a) * speed * 0.7, vn: Math.sin(a) * speed * 0.7, vu: rand(3, 10),
          life: rand(700, 1300), size0: rand(0.07, 0.12), size1: 0.04, drag: 0.8, gravity: 9.8, stretch: 0.03,
        }, now);
      }
      if (ring) this.add(here, { e: at.e, n: at.n, u: ringUp }, { kind: 'ring', ve: 0, vn: 0, vu: 0, life: 420, size0: 1.2 * size, size1: 9 * size, drag: 0, gravity: 0, stretch: 0 }, now);
    }
    const puffs = !smoke ? 0 : major ? 7 : 3;
    for (let i = 0; i < puffs; i++) {
      this.add(here, { e: at.e + rand(-0.8, 0.8), n: at.n + rand(-0.8, 0.8), u: at.u + rand(0.4, 1.2) }, {
        kind: 'smoke', ve: rand(-0.6, 0.6), vn: rand(-0.6, 0.6), vu: rand(1.2, 2.6),
        life: rand(2200, 3800), size0: rand(1.0, 1.6) * size, size1: rand(3.6, 5.2) * size, drag: 0.9, gravity: -0.4, stretch: 0,
      }, now + rand(80, 260));
    }
    if (this.blastLook) this.richBlast(here, at, size, now, major, ring, ringUp, smoke, fire);
  }

  /**
   * What High and Ultra add to a blast: the air squeezed by its shock, a second roll of fire that
   * turns to smoke, smoke in three layers (a skirt along the ground, black billows, a pale cap),
   * embers that bounce about the street, burning pieces trailing fire, and a place that smoulders on.
   */
  private richBlast(here: Position, at: Enu, size: number, now: number, major: boolean, ring: boolean, ringUp: number, smoke: boolean, fire: boolean) {
    const much = this.blastLook === 2 ? 1 : 0.5;
    const many = (n: number) => Math.round(n * much * (major ? 1 : 0.4) * Math.min(1.7, Math.max(0.5, size)));
    const reach = Math.min(6, size);
    const around = () => Math.random() * Math.PI * 2;
    if (major) {
      this.add(here, { e: at.e, n: at.n, u: at.u + 0.4 }, { kind: 'shock', ve: 0, vn: 0, vu: 0, life: 380 + 90 * reach, size0: 1.5 * reach, size1: 17 * reach, growth: 0.7, drag: 0, gravity: 0, stretch: 0 }, now);
    }
    if (fire) {
      for (let i = many(9); i > 0; i--) {
        const a = around(), out = rand(1.5, 5) * reach;
        this.add(here, { e: at.e + Math.cos(a) * 0.5 * reach, n: at.n + Math.sin(a) * 0.5 * reach, u: at.u + rand(0, 0.8) * reach }, {
          kind: 'fire', ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(1, 6) * reach,
          life: rand(700, 1350), size0: rand(0.4, 0.8) * reach, size1: rand(1.3, 2.3) * reach, drag: 2.6, gravity: -2.2, stretch: 0,
        }, now + rand(0, 170));
      }
    }
    if (smoke) {
      // black billows climbing one after another out of the fire
      for (let i = many(17); i > 0; i--) {
        const a = around(), out = rand(0.3, 2.6) * reach, late = rand(0, 1);
        this.add(here, { e: at.e + Math.cos(a) * rand(0, 0.9) * reach, n: at.n + Math.sin(a) * rand(0, 0.9) * reach, u: at.u + rand(0.2, 1.3) * reach }, {
          kind: 'soot', tint: [0.034, 0.031, 0.029], opacity: 0.82, ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(2.4, 6.2) * Math.sqrt(reach),
          life: rand(3600, 6800), size0: rand(0.9, 1.5) * reach, size1: rand(3.4, 5.6) * reach, growth: 0.62, drag: 1.15, gravity: -0.55, stretch: 0,
        }, now + 60 + late * late * 900);
      }
      // the pale cap that is left hanging
      for (let i = many(6); i > 0; i--) {
        const a = around();
        this.add(here, { e: at.e + Math.cos(a) * rand(0, 1.6) * reach, n: at.n + Math.sin(a) * rand(0, 1.6) * reach, u: at.u + rand(1.4, 3.2) * reach }, {
          kind: 'smoke', tint: [0.16, 0.155, 0.15], opacity: 0.3, ve: rand(-0.5, 0.5), vn: rand(-0.5, 0.5), vu: rand(1, 1.9),
          life: rand(7000, 11000), size0: rand(2, 3) * reach, size1: rand(6, 9) * reach, drag: 0.35, gravity: -0.12, stretch: 0,
        }, now + rand(700, 1700));
      }
      // a skirt of dust thrown out low over the ground
      if (ring) for (let i = many(20); i > 0; i--) {
        const a = around(), out = rand(9, 17) * Math.sqrt(reach);
        this.add(here, { e: at.e + Math.cos(a) * reach, n: at.n + Math.sin(a) * reach, u: ringUp + rand(0.15, 0.5) * reach }, {
          kind: 'dust', tint: [0.3, 0.27, 0.24], ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(0.2, 1.1),
          life: rand(1500, 2900), size0: rand(0.6, 1.1) * reach, size1: rand(2.4, 4) * reach, drag: 2.7, gravity: -0.1, stretch: 0,
        }, now + rand(0, 90));
      }
    }
    // hot grains: a fast bright spray, and slower ones that bounce and go red on the street
    for (let i = many(26); i > 0; i--) {
      const a = around(), up = Math.random(), speed = rand(12, 30) * Math.min(1.5, Math.sqrt(reach));
      this.add(here, at, {
        kind: 'spark', ve: Math.cos(a) * speed * (1 - 0.6 * up), vn: Math.sin(a) * speed * (1 - 0.6 * up), vu: speed * up * 0.8,
        life: rand(300, 800), size0: rand(0.05, 0.1), size1: 0.02, drag: 1.7, gravity: 9.8, stretch: 0.04,
      }, now);
    }
    if (major) for (let i = many(24); i > 0; i--) {
      const a = around(), speed = rand(3, 13);
      this.add(here, at, {
        kind: 'ember', ve: Math.cos(a) * speed, vn: Math.sin(a) * speed, vu: rand(4, 13),
        life: rand(1700, 4200), size0: rand(0.06, 0.12), size1: 0.03, drag: 0.35, gravity: 9.8, stretch: 0.018,
      }, now);
    }
    if (!major) return;
    const place = [...here] as Position;
    const base = this.altitude + at.u;
    for (let i = Math.min(16, many(8)); i > 0 && this.brands.length < 48; i--) {
      const a = around(), speed = rand(5, 14) * Math.min(1.4, Math.sqrt(reach));
      this.brands.push({ place, e: at.e, n: at.n, u: base + 0.4, ve: Math.cos(a) * speed, vn: Math.sin(a) * speed, vu: rand(6, 14),
        floor: ring ? this.altitude + ringUp : null, size: rand(0.14, 0.34) * Math.min(1.6, Math.sqrt(reach)), born: now, life: ring ? rand(3500, 8500) : rand(1600, 2600), puffAt: now, seed: Math.random() });
    }
    if (ring && smoke) {
      if (this.embersLeft.length >= 10) this.embersLeft.shift();
      this.embersLeft.push({ place, e: at.e, n: at.n, u: this.altitude + ringUp, size: Math.min(3, reach), born: now, life: this.blastLook === 2 ? 26000 : 13000, puffAt: now + 900 });
    }
  }

  /** Burning pieces in flight and on the ground, and places that smoulder: moved here, drawn as ordinary particles. */
  private stepBurning(now: number, dt: number, here: Position, heading: number) {
    if (!this.brands.length && !this.embersLeft.length) return;
    const sin = Math.sin(heading), cos = Math.cos(heading);
    this.brands = this.brands.filter((b) => {
      const t = (now - b.born) / b.life;
      if (t >= 1) return false;
      b.vu -= 9.8 * dt;
      b.e += b.ve * dt; b.n += b.vn * dt; b.u += b.vu * dt;
      if (b.floor !== null && b.u < b.floor + b.size * 0.4) {
        b.u = b.floor + b.size * 0.4;
        b.vu = b.vu < -2 ? -b.vu * 0.34 : 0;
        b.ve *= 0.62; b.vn *= 0.62;
      }
      const o = eastNorth(here, b.place);
      const at = { e: o.east + b.e, n: o.north + b.n, u: b.u - this.altitude };
      const strength = 1 - t * t;
      glowLights.add(at.n * sin - at.e * cos, at.u + 0.2, at.n * cos + at.e * sin, JUDGMENT_DAY.fire.color, 0.3 * strength, 7);
      if (now < b.puffAt) return true;
      const flying = Math.hypot(b.ve, b.vn, b.vu) > 2.5;
      b.puffAt = now + (flying ? 34 : 85);
      // the piece itself, a black lump in its flame
      this.add(here, at, { kind: 'clod', tint: [0.03, 0.022, 0.018], ve: b.ve, vn: b.vn, vu: b.vu, life: flying ? 60 : 120, size0: b.size, size1: b.size, drag: 0, gravity: 0, stretch: 0, seed: b.seed }, now);
      this.add(here, at, { kind: 'fire', ve: b.ve * 0.2 + rand(-0.2, 0.2), vn: b.vn * 0.2 + rand(-0.2, 0.2), vu: rand(0.5, 1.5), life: rand(260, 560), opacity: 0.3 * strength, size0: b.size * 1.9, size1: b.size * 3.4, drag: 2, gravity: -1.5, stretch: 0 }, now);
      if (Math.random() < 0.6) this.add(here, at, { kind: 'soot', tint: [0.05, 0.047, 0.044], opacity: 0.5, ve: rand(-0.2, 0.2), vn: rand(-0.2, 0.2), vu: rand(0.6, 1.3), life: rand(1100, 2400), size0: b.size * 1.8, size1: b.size * rand(5, 8), drag: 0.8, gravity: -0.3, stretch: 0 }, now);
      return true;
    });
    this.embersLeft = this.embersLeft.filter((s) => {
      const t = (now - s.born) / s.life;
      if (t >= 1) return false;
      if (now < s.puffAt) return true;
      const left = 1 - t;
      s.puffAt = now + rand(70, 150);
      const o = eastNorth(here, s.place), a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * 1.5 * s.size;
      const at = { e: o.east + s.e + Math.cos(a) * r, n: o.north + s.n + Math.sin(a) * r, u: s.u - this.altitude + 0.1 };
      if (Math.random() < 0.75 * left) this.add(here, at, { kind: 'fire', ve: 0, vn: 0, vu: rand(0.5, 1.4), life: rand(300, 620), size0: rand(0.2, 0.4) * s.size, size1: rand(0.5, 0.9) * s.size * left, drag: 1.5, gravity: -1, stretch: 0 }, now);
      this.add(here, at, { kind: 'soot', tint: [0.07, 0.066, 0.062], opacity: 0.34 * (0.3 + 0.7 * left), ve: rand(-0.2, 0.2), vn: rand(-0.2, 0.2), vu: rand(0.9, 1.8), life: rand(2600, 4600), size0: 0.5 * s.size, size1: rand(2, 3.4) * s.size, drag: 0.4, gravity: -0.2, stretch: 0 }, now);
      if (Math.random() < 0.25 * left) this.add(here, at, { kind: 'ember', ve: rand(-1, 1), vn: rand(-1, 1), vu: rand(1.5, 4), life: rand(700, 1500), size0: 0.05, size1: 0.02, drag: 0.5, gravity: 1.5, stretch: 0.02 }, now);
      return true;
    });
  }

  sphericalShockwave(position: Position, altitude: number, radius: number, now: number) {
    const geometry = this.waveGeometry ??= new THREE.SphereGeometry(1, 32, 20);
    for (const [index, color] of ['#dff6ff', '#80c6ff', '#ffd6a8'].entries()) {
      const material = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { tint: { value: new THREE.Color(color) }, strength: { value: 0 }, eye: this.eye },
        vertexShader: `
          uniform vec3 eye;
          varying vec3 normalView;
          varying vec3 direction;
          void main() {
            vec4 world = modelMatrix * vec4(position, 1.0);
            normalView = mat3(modelMatrix) * normal;
            direction = eye - world.xyz;
            gl_Position = projectionMatrix * viewMatrix * world;
          }
        `,
        fragmentShader: `
          uniform vec3 tint;
          uniform float strength;
          varying vec3 normalView;
          varying vec3 direction;
          void main() {
            float edge = 1.0 - abs(dot(normalize(normalView), normalize(direction)));
            gl_FragColor = vec4(tint, strength * pow(edge, 3.5));
            #include <colorspace_fragment>
          }
        `,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.visible = false;
      mesh.renderOrder = 15;
      this.scene.add(mesh);
      this.waves.push({ mesh, position: [...position], altitude, radius: radius * (1 - 0.09 * index), born: now + 100 * index, life: 950 });
    }
  }

  /** Fire and smoke at a crash site, where the spent flame still smoulders. */
  firePillar(here: Position, at: Enu, height: number, width: number, now: number, dt: number, smoke = 0) {
    this.firePillarFoot(here, at, height, width, now, dt, smoke);
    if (height < 1 || width <= 0) return;
    if (Math.random() < dt * 9 * smoke) {
      this.add(here, { e: at.e + rand(-0.2, 0.2) * width, n: at.n + rand(-0.2, 0.2) * width, u: at.u + height * rand(0.5, 1.1) }, {
        kind: 'smoke', tint: [0.02, 0.018, 0.016], ve: rand(-0.06, 0.06) * width, vn: rand(-0.06, 0.06) * width, vu: rand(0.15, 0.3) * width,
        life: rand(2400, 3600), size0: rand(0.7, 1.0) * width, size1: rand(1.8, 2.6) * width, drag: 0.5, gravity: -0.4, stretch: 0,
      }, now);
    }
  }

  /** Flame spilling around the foot of a column, fading as it burns down. */
  firePillarFoot(here: Position, at: Enu, height: number, width: number, now: number, dt: number, sink: number) {
    if (height < 1 || width <= 0) return;
    if (Math.random() < dt * 6 * (1 - sink)) {
      const a = Math.random() * Math.PI * 2, out = rand(0.4, 0.9) * width;
      this.add(here, { e: at.e + Math.cos(a) * width * 0.2, n: at.n + Math.sin(a) * width * 0.2, u: at.u + 0.05 * width }, {
        kind: 'fire', ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(0.05, 0.2) * width,
        life: rand(450, 700), size0: rand(0.22, 0.32) * width, size1: rand(0.45, 0.65) * width, drag: 2.5, gravity: -1.2, stretch: 0,
      }, now);
    }
  }

  /**
   * A wreck on fire, one puff of it (call a few dozen times a second): now and
   * then a spark and a column of black smoke (the flames are WreckFire). strength goes 1 → 0 as the fire dies down.
   */
  /** `scale`: the burning thing against an ordinary car (1): a giant smokes over its whole body, in bigger puffs, higher */
  burning(here: Position, at: Enu, strength: number, now: number, scale = 1) {
    if (strength <= 0.02) return;
    const big = Math.min(6, Math.max(1, scale)), spread = big > 1 ? 0.55 * big : 0.35;
    if (Math.random() < 0.08 * strength) {
      this.add(here, { e: at.e + rand(-0.8, 0.8) * big, n: at.n + rand(-0.8, 0.8) * big, u: at.u + 0.6 }, {
        kind: 'ember', ve: rand(-1.2, 1.2), vn: rand(-1.2, 1.2), vu: rand(2, 4.5),
        life: rand(600, 1100), size0: rand(0.04, 0.07), size1: 0.025, drag: 0.6, gravity: 2.5, stretch: 0.02,
      }, now);
    }
    // a column of black smoke: narrow puffs, close together, rising fast (hot smoke speeding up as it
    // goes). Slow puffs piled up over the fire into an opaque black blob; leaving it fast, the same puffs
    // go up a tall column and thin out. Each drifts out from the column's middle as it climbs and keeps
    // swelling all the way up (not mostly at the fire), so the column opens out into a cone
    // (three to a call, not two: fewer left gaps up the column)
    const puffs = Math.round(3 * Math.min(big, 2.5));
    for (let i = 0; i < puffs; i++) {
      if (Math.random() > 0.55 + strength * 0.4) continue;
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random());
      const out = (0.35 + 0.65 * r) * rand(0.5, 0.9) * Math.sqrt(big);
      this.add(here, { e: at.e + Math.cos(a) * r * spread, n: at.n + Math.sin(a) * r * spread, u: at.u + rand(0.9, 1.3) * big }, {
        kind: 'smoke', tint: [0.13, 0.125, 0.12], opacity: 0.4,
        ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(5.4, 6.6) * (0.6 + strength * 0.4) * Math.sqrt(big),
        life: rand(3600, 5000) * Math.sqrt(big), size0: rand(0.32, 0.48) * big, size1: rand(1.45, 1.9) * big, growth: 1.15, drag: 0.08, gravity: -1.6, stretch: 0,
      }, now);
    }
  }

  /**
   * A puff of thick black smoke left hanging where something burning went by: a shot-down jet
   * falling, a piece of it flying off.
   */
  blackSmoke(here: Position, at: Enu, now: number, size = 1, life = 6000) {
    // (thick at once, as it leaves the wreck: a plain smoke puff takes a second and a half to come in,
    // and behind a jet falling at 170 m/s the trail only began 250 m back)
    const grey = rand(0.09, 0.13);
    this.add(here, { e: at.e + rand(-0.3, 0.3) * size, n: at.n + rand(-0.3, 0.3) * size, u: at.u + rand(-0.3, 0.3) * size }, {
      kind: 'smoke', tint: [grey, grey * 0.96, grey * 0.92], opacity: 0.58, ve: rand(-0.4, 0.4), vn: rand(-0.4, 0.4), vu: rand(0.6, 1.4),
      life: rand(0.8, 1.2) * life, size0: rand(0.45, 0.7) * size, size1: rand(1.5, 2.1) * size, growth: 1.1, drag: 0.7, gravity: -0.45, stretch: 0,
    }, now);
  }

  /**
   * One puff of the thick black smoke that goes up where a pillar of fire burnt out: `width` the pillar's (m),
   * `strength` 1 → 0 as the fire under it dies down (thinner, smaller puffs, rising slower). The `first` puffs sit
   * on the ground, half sunk into it, as the flash before them did.
   */
  pillarSmoke(here: Position, at: Enu, width: number, strength: number, now: number, first = false) {
    // dark grey, thin enough that the ground shows through with the scorch, not before it
    const grey = rand(0.11, 0.16), spread = width * (first ? 0.06 : 0.1);
    this.add(here, { e: at.e + rand(-spread, spread), n: at.n + rand(-spread, spread), u: at.u + (first ? rand(0.02, 0.08) : rand(0.12, 0.28)) * width }, {
      kind: 'smoke', tint: [grey, grey * 0.96, grey * 0.92], opacity: 0.2 + 0.14 * strength,
      // narrow at the fire and widening as it climbs, so the plume is a cone and not one fat oval.
      // most of the growth is late (growth > 1): a puff that swells at once piles into a blob at the foot
      ve: rand(-0.04, 0.04) * width, vn: rand(-0.04, 0.04) * width, vu: rand(0.85, 1.15) * width * (0.55 + 0.45 * strength),
      life: rand(7000, 9000), size0: rand(0.1, 0.16) * width * (0.65 + 0.35 * strength), size1: rand(0.72, 0.95) * width,
      growth: 1.35, drag: 0.1, gravity: -0.2 * width, stretch: 0,
    }, now);
  }

  /**
   * A club of fire torn off a falling wreck. Hot only for a few metres behind the tail
   * (`speed` m/s), then it cools into smoke; a thinner puff of smoke already comes off it
   * so the trail is one stream.
   */
  wreckFlame(here: Position, at: Enu, size: number, now: number, speed = 80) {
    const fireMs = Math.max(36, Math.min(80, 4200 / Math.max(28, speed)));
    const e = at.e + rand(-0.28, 0.28) * size, n = at.n + rand(-0.28, 0.28) * size, u = at.u + rand(-0.18, 0.18) * size;
    const ve = rand(-0.55, 0.55), vn = rand(-0.55, 0.55), vu = rand(0.3, 1.1);
    this.add(here, { e, n, u }, {
      kind: 'fire', ve, vn, vu,
      life: fireMs, size0: rand(0.95, 1.25) * size, size1: rand(1.25, 1.65) * size,
      drag: 1.8, gravity: -0.9, stretch: 0, toSmoke: true,
    }, now);
    const grey = rand(0.018, 0.04);
    this.add(here, { e: e + rand(-0.18, 0.18), n: n + rand(-0.18, 0.18), u: u + rand(0.08, 0.4) }, {
      kind: 'jetSmoke', tint: [grey, grey * 0.95, grey * 0.9], opacity: 0.5,
      ve: ve * 0.55 + rand(-0.25, 0.25), vn: vn * 0.55 + rand(-0.25, 0.25), vu: vu * 0.45 + rand(0.35, 0.95),
      life: rand(3200, 5200), size0: rand(0.5, 0.75) * size, size1: rand(1.9, 2.7) * size,
      drag: 0.85, gravity: -0.25, stretch: 0, fadeIn: fireMs,
    }, now);
  }

  /**
   * A rocket's exhaust, one frame of it at its tail: a short flame and a puff of grey
   * smoke that hangs in the air where it was left, so the flight draws a trail.
   * `dir` is the way the rocket flies (unit).
   */
  rocketTrail(here: Position, at: Enu, dir: Enu, now: number, smoke = true) {
    this.add(here, at, { kind: 'flame', ve: -dir.e * 6, vn: -dir.n * 6, vu: -dir.u * 6, life: rand(40, 70), size0: rand(0.28, 0.38), size1: 0.12, drag: 4, gravity: 0, stretch: 0.03 }, now);
    // the smoke: every other frame is enough (bigger puffs, gone sooner) — a salvo of eighteen
    // laid ~900 puffs at once and the frame rate felt it
    if (!smoke) return;
    this.add(here, { e: at.e + rand(-0.06, 0.06), n: at.n + rand(-0.06, 0.06), u: at.u + rand(-0.06, 0.06) }, {
      kind: 'smoke', tint: [0.4, 0.4, 0.39], ve: rand(-0.3, 0.3) - dir.e * 0.8, vn: rand(-0.3, 0.3) - dir.n * 0.8, vu: rand(0.1, 0.5),
      life: rand(1100, 1700), size0: rand(0.45, 0.6), size1: rand(1.8, 2.5), drag: 1.4, gravity: -0.15, stretch: 0,
    }, now);
  }

  /**
   * A jet rocket's smoke over the distance its tail crossed this frame (`from` to `to`). Each puff is a
   * soft band laid along the flight, longer than the gap to the next, so the trail reads as one
   * ribbon, not a string of beads; they start narrow behind the flame, swell unevenly and drift,
   * paler and thicker just off the wing; `size` scales it (a walker's small rocket smokes less). Returns the distance to the next puff.
   */
  jetRocketSmoke(here: Position, from: Enu, to: Enu, now: number, age: number, next: number, size = 1,
    random = Math.random) {
    const e = to.e - from.e, n = to.n - from.n, u = to.u - from.u;
    const distance = Math.hypot(e, n, u);
    if (distance < 1e-3) return next;
    // even across frame rates, and bounded after a long frame
    const spacing = Math.max(2.6, distance / 10);
    const fresh = Math.max(0, 1 - age / 1.2);
    const rand = (a: number, b: number) => a + random() * (b - a);
    const de = e / distance, dn = n / distance, du = u / distance;
    for (; next <= distance; next += spacing) {
      const t = next / distance;
      const band = spacing * rand(1.6, 2.0);
      const swell = rand(0.8, 1.25) * (1 + 0.3 * fresh) * size;
      const grey = rand(0.84, 0.94);
      this.add(here, { e: from.e + e * t + rand(-0.12, 0.12), n: from.n + n * t + rand(-0.12, 0.12), u: from.u + u * t + rand(-0.12, 0.12) }, {
        kind: 'jetSmoke', tint: [grey, grey, grey * 0.985], opacity: (0.5 + 0.22 * fresh) * rand(0.85, 1),
        ve: rand(-0.45, 0.45), vn: rand(-0.45, 0.45), vu: rand(0.05, 0.3),
        life: rand(2200, 3200), size0: rand(0.55, 0.75) * swell, size1: rand(3.6, 4.8) * swell,
        drag: 1.2, gravity: -0.06, stretch: 0, axis: [de * band, dn * band, du * band], seed: random(),
      }, now);
    }
    return Math.min(spacing, next - distance);
  }

  /**
   * Something heavy coming down off its jets (`strength` 0…1): a wide ring of dust rolling out
   * low over the ground, a cloud rising in the middle, and grit thrown up.
   */
  landingDust(here: Position, at: Enu, strength: number, now: number, surface: Surface = 'paved') {
    const s = Math.max(0.3, Math.min(1, strength));
    const colors = SURFACE_FX[surface];
    const ring = Math.round(14 + 14 * s);
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2 + rand(0, 0.3);
      const out = rand(4, 9) * s;
      this.add(here, { e: at.e + Math.cos(a) * 1.5, n: at.n + Math.sin(a) * 1.5, u: at.u + 0.15 }, {
        kind: 'dust', tint: colors.dust, ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(0.3, 1.2),
        life: rand(1600, 2600), size0: rand(0.9, 1.3), size1: rand(2.6, 3.8) * (0.6 + 0.4 * s), drag: 1.8, gravity: -0.15, stretch: 0,
      }, now);
    }
    for (let i = 0; i < Math.round(5 + 5 * s); i++) {
      this.add(here, { e: at.e + rand(-1.2, 1.2), n: at.n + rand(-1.2, 1.2), u: at.u + rand(0.2, 0.8) }, {
        kind: 'dust', tint: colors.dust, ve: rand(-0.6, 0.6), vn: rand(-0.6, 0.6), vu: rand(1.2, 2.6) * s,
        life: rand(2000, 3200), size0: rand(1.2, 1.8), size1: rand(3.5, 5) * (0.6 + 0.4 * s), drag: 1.2, gravity: -0.2, stretch: 0,
      }, now);
    }
    for (let i = 0; i < Math.round(10 + 14 * s); i++) {
      const a = Math.random() * Math.PI * 2, out = rand(2, 7) * s;
      this.add(here, { e: at.e + Math.cos(a) * 1.2, n: at.n + Math.sin(a) * 1.2, u: at.u + 0.2 }, {
        kind: 'grit', tint: colors.grit, ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(2, 6) * s,
        life: rand(500, 1000), size0: rand(0.04, 0.08), size1: 0.02, drag: 1, gravity: 9.8, stretch: 0.02,
      }, now);
    }
  }

  /** A mech's foot coming down: a ring of dust thrown out low round the sole. */
  stomp(here: Position, at: Enu, size: number, now: number, surface: Surface = 'paved') {
    const colors = SURFACE_FX[surface];
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2 + rand(0, 0.6);
      const out = rand(1.2, 2.4);
      this.add(here, { e: at.e + Math.cos(a) * size * 0.5, n: at.n + Math.sin(a) * size * 0.5, u: at.u + 0.1 }, {
        kind: 'dust', tint: colors.dust, ve: Math.cos(a) * out, vn: Math.sin(a) * out, vu: rand(0.2, 0.6),
        life: rand(700, 1200), size0: rand(0.35, 0.5) * size, size1: rand(1.1, 1.6) * size, drag: 2.6, gravity: -0.1, stretch: 0,
      }, now);
    }
  }

  /** A small cloud that gathers under a planted foot, then spreads and lifts. */
  footDustCloud(here: Position, at: Enu, width: number, now: number, surface: Surface) {
    const tint = SURFACE_FX[surface].dust;
    for (let i = 0; i < 10; i++) {
      const direction = rand(0, Math.PI * 2), radius = rand(0, 0.28) * width;
      const e = Math.cos(direction), n = Math.sin(direction), speed = rand(0.75, 2.2);
      this.add(here, { e: at.e + e * radius, n: at.n + n * radius, u: at.u + rand(0.2, 0.7) }, {
        kind: 'dust', tint, opacity: rand(0.55, 0.75), ve: e * speed, vn: n * speed, vu: rand(1.0, 2.4),
        life: rand(1000, 1550), size0: rand(0.24, 0.42) * width, size1: rand(0.75, 1.15) * width,
        drag: 1.4, gravity: -0.15, stretch: 0,
      }, now);
    }
  }

  /** Deposit overlapping dust along the last bit of travel. Each cloud then rises in world space. */
  footSlideDust(here: Position, from: Enu, slide: { direction: { e: number; n: number }; speed: number; strength: number; width: number }, dt: number, now: number, surface: Surface) {
    if (!(dt > 0)) return;
    const { direction, speed, strength, width } = slide;
    const drift = 0.75;
    const life = Math.min(450, 1700 / (speed + drift));
    const span = speed * Math.min(dt, life / 1000);
    const count = Math.ceil(span / 0.19);
    const opacity = (0.38 + 0.27 * strength) * Math.min(1, span / (count * 0.19));
    const tint: [number, number, number] = surface === 'paved' ? [0.5, 0.46, 0.4] : SURFACE_FX[surface].dust;
    for (let i = 0; i < count; i++) {
      const behind = span * (i + 0.5) / count;
      const across = rand(-0.11, 0.11) * width;
      this.add(here, {
        e: from.e - direction.e * behind + direction.n * across,
        n: from.n - direction.n * behind - direction.e * across,
        u: from.u + rand(0.01, 0.07),
      }, {
        kind: 'slideDust', ballistic: true, tint, opacity,
        ve: -direction.e * drift, vn: -direction.n * drift, vu: rand(0.48, 0.7) * 1000 / life,
        life, size0: rand(0.54, 0.66) * width, size1: rand(0.85, 1.02) * width, drag: 0, gravity: 0, stretch: 0,
      }, now - behind / speed * 1000);
    }
  }

  /** Thick black smoke rolling out of a burning window: out a little, then up the wall, billowing. */
  windowSmoke(here: Position, at: Enu, outward: { e: number; n: number }, now: number, { size = 1, opacity = 0.85 } = {}) {
    this.add(here, { e: at.e + outward.e * 0.3 + rand(-0.15, 0.15), n: at.n + outward.n * 0.3 + rand(-0.15, 0.15), u: at.u + rand(0, 0.2) }, {
      kind: 'smoke', tint: [0.03, 0.028, 0.025], opacity,
      ve: outward.e * rand(0.6, 1.1) + rand(-0.2, 0.2),
      vn: outward.n * rand(0.6, 1.1) + rand(-0.2, 0.2),
      vu: rand(2.0, 3.2) * Math.sqrt(size),
      life: rand(2400, 3400) * Math.sqrt(size), size0: rand(0.55, 0.75) * size, size1: rand(2.0, 2.8) * size,
      drag: 0.35, gravity: -0.5, stretch: 0,
    }, now);
  }

  /** Sparks blown out of a burning window with its smoke: now and then one or two, up and out, falling away. */
  windowSparks(here: Position, at: Enu, outward: { e: number; n: number }, now: number) {
    if (Math.random() > 0.3) return;
    for (let i = Math.random() < 0.3 ? 2 : 1; i > 0; i--) {
      this.add(here, { e: at.e + outward.e * 0.25 + rand(-0.4, 0.4), n: at.n + outward.n * 0.25 + rand(-0.4, 0.4), u: at.u + rand(-1.7, -0.5) }, {
        kind: 'ember', ve: outward.e * rand(0.8, 2.6) + rand(-0.7, 0.7), vn: outward.n * rand(0.8, 2.6) + rand(-0.7, 0.7), vu: rand(2.5, 5.5),
        life: rand(700, 1400), size0: rand(0.05, 0.09), size1: 0.03, drag: 0.5, gravity: 3.2, stretch: 0.02,
      }, now);
    }
  }

  /** A rising plume sized to read from the dinosaur's chase camera. */
  scorchSmoke(here: Position, at: Enu, outward: { e: number; n: number }, now: number, timeLeft: number, size = 1) {
    if (timeLeft < 100) return;
    const scale = 3 * size;
    this.add(here, { e: at.e + outward.e * 0.17, n: at.n + outward.n * 0.17, u: at.u + 0.1 }, {
      kind: 'smoke', tint: [0.13, 0.125, 0.12],
      ve: (outward.e * 0.5 + rand(-0.12, 0.12)) * scale,
      vn: (outward.n * 0.5 + rand(-0.12, 0.12)) * scale,
      vu: rand(1.5, 2.2) * scale,
      life: Math.min(timeLeft, rand(900, 1450)), size0: rand(0.22, 0.33) * scale, size1: rand(0.65, 0.92) * scale,
      drag: 0.26, gravity: -0.4 * scale, stretch: 0,
    }, now);
  }

  /** White steam after a pane is put out — one soft puff. */
  windowSteam(here: Position, at: Enu, outward: { e: number; n: number }, strength: number, now: number) {
    if (strength <= 0.05) return;
    const s = Math.max(0.15, Math.min(1, strength));
    this.add(here, { e: at.e + rand(-0.1, 0.1), n: at.n + rand(-0.1, 0.1), u: at.u + rand(0, 0.1) }, {
      kind: 'mist', tint: [0.92, 0.94, 0.96],
      ve: outward.e * rand(0.2, 0.55) * s + rand(-0.15, 0.15),
      vn: outward.n * rand(0.2, 0.55) * s + rand(-0.15, 0.15),
      vu: rand(0.9, 1.8) * s,
      life: rand(700, 1200) * (0.5 + 0.5 * s),
      size0: rand(0.35, 0.55) * s, size1: rand(1.0, 1.5) * s,
      drag: 0.4, gravity: -0.28, stretch: 0,
    }, now);
  }

  /**
   * Advance and draw. `heading` and `here` define the vehicle layer's local frame;
   * `eye` is the camera position in that frame.
   */
  update(now: number, dt: number, here: Position, heading: number, eye: THREE.Vector3, sparks?: Iterable<HullSparks>) {
    this.eye.value.copy(eye);
    this.glow.begin();
    this.soft.begin();
    if (sparks) for (const body of sparks) {
      body.draw(now, eye, (a, b, width, power) => {
        this.glow.push((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, b.x - a.x, b.y - a.y, b.z - a.z,
          [0.48, 2.45, 5.8, power], width, SHAPE.spark, 0);
      });
    }
    const sin = Math.sin(heading), cos = Math.cos(heading);
    this.waves = this.waves.filter(({ mesh, position, altitude, radius, born, life }) => {
      const t = (now - born) / life;
      if (t >= 1) {
        mesh.removeFromParent();
        mesh.material.dispose();
        return false;
      }
      if (t < 0) return true;
      const { east, north } = eastNorth(here, position);
      mesh.visible = true;
      mesh.position.set(north * sin - east * cos, altitude - this.altitude, north * cos + east * sin);
      mesh.scale.setScalar(radius * (0.12 + 0.88 * t));
      mesh.material.uniforms.strength.value = 0.78 * (1 - t) ** 1.5;
      return true;
    });
    if (this.blasts.length) {
      const b = JUDGMENT_DAY.blast;
      this.blasts = this.blasts.filter((blast) => {
        const t = (now - blast.born) / (b.ms * Math.sqrt(Math.max(0.5, blast.size)));
        if (t >= 1) return false;
        if (t < 0) return true;
        const reach = blastLight(t, this.blastColor);
        const { east, north } = eastNorth(here, blast.place);
        const e = east + blast.e, n = north + blast.n;
        glowLights.add(n * sin - e * cos, blast.u - this.altitude + 1, n * cos + e * sin, this.blastColor,
          b.strength * Math.min(4, blast.size), b.range * Math.min(5, Math.sqrt(blast.size) * 1.4) * reach);
        return true;
      });
    }
    this.stepBurning(now, dt, here, heading);
    if (!this.anchor) { this.glow.end(); this.soft.end(); return; }
    const o = eastNorth(this.anchor, here);
    this.streams.update(now, o.east, o.north, this.altitude, sin, cos, eye, this.light);
    if (!this.particles.length) { this.glow.end(); this.soft.end(); return; }
    // Pack survivors towards the end while visiting newest first. Moving
    // them back once keeps emission order without building a fresh array.
    let first = this.particles.length;
    // newest first: a full batch drops the oldest particles, never a fresh tracer or flash
    // (near a burning wreck the embers filled it and new shots went undrawn)
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      const age = now - p.born;
      if (age < 0) { this.particles[--first] = p; continue; } // delayed (smoke after the fireball)
      if (p.breath) p.life = p.breath.life;
      let t = age / p.life;
      if (p.toSmoke && t >= 0.78) {
        const grow = p.growth === undefined ? Math.sqrt(Math.min(1, t)) : Math.min(1, t) ** p.growth;
        const size = p.size0 + (p.size1 - p.size0) * grow;
        const grey = 0.09 + Math.random() * 0.04;
        p.kind = 'smoke';
        p.toSmoke = false;
        p.born = now;
        p.life = 4500 + Math.random() * 2500;
        p.size0 = size;
        p.size1 = size * 1.55;
        p.tint = [grey, grey * 0.96, grey * 0.92];
        p.opacity = 0.5;
        p.fadeIn = 160;
        p.drag = 0.8;
        p.gravity = -0.25;
        p.vu += 0.35;
        p.stretch = 0;
        t = 0;
      }
      if (t >= 1) continue;
      this.particles[--first] = p;
      const seconds = age / 1000;
      if (p.breath) {
        const { from, velocity } = p.breath;
        p.e = from.e + (velocity.e + p.ve) * seconds;
        p.n = from.n + (velocity.n + p.vn) * seconds;
        p.u = from.u + (velocity.u + p.vu) * seconds;
      } else if (p.kind === 'tracer' || p.ballistic) {
        // Evaluate the path at the particle's age, so a slow frame cannot move it past the hit.
        p.e = p.e0 + p.ve * seconds;
        p.n = p.n0 + p.vn * seconds;
        p.u = p.u0 + p.vu * seconds - p.gravity * seconds * seconds / 2;
      } else {
        // integrate (world meters)
        const k = Math.exp(-p.drag * dt);
        p.ve *= k; p.vn *= k; p.vu = p.vu * k - p.gravity * dt;
        p.e += p.ve * dt; p.n += p.vn * dt; p.u += p.vu * dt;
      }
      const floor = this.altitude + 0.03;
      if (p.u < floor && (p.kind === 'spark' || p.kind === 'chipspark' || p.kind === 'ember')) { p.u = floor; p.vu = Math.abs(p.vu) * 0.35; p.ve *= 0.6; p.vn *= 0.6; }
      // grit lands and skids to a stop
      if (p.u < floor && p.kind === 'grit') { p.u = floor; p.vu = 0; p.ve *= 0.5; p.vn *= 0.5; }
      // water droplets splash once on the ground, then flatten into a short-lived puddle bead
      if (p.u < floor && p.kind === 'water' && !p.ballistic) { p.u = floor; p.vu = Math.abs(p.vu) * 0.25; p.ve *= 0.45; p.vn *= 0.45; p.life *= 0.85; }
      // world → local frame of the layer (same mapping as scenePoint)
      const e = p.e - o.east, n = p.n - o.north;
      const x = n * sin - e * cos, z = n * cos + e * sin;
      const size = p.size0 + (p.size1 - p.size0) * (p.growth === undefined ? Math.sqrt(t) : t ** p.growth);
      const c = shade(p, t);
      if (!ADDITIVE[p.kind]) { c[0] *= this.light; c[1] *= this.light; c[2] *= this.light; }
      let ax = 0, ay = 0, az = 0;
      if (p.axis) {
        const [ae, an, au] = p.axis;
        ax = an * sin - ae * cos; ay = au; az = an * cos + ae * sin;
      } else if (p.stretch > 0) {
        ax = p.vn * sin - p.ve * cos; ay = p.ballistic ? p.vu - p.gravity * seconds : p.vu; az = p.vn * cos + p.ve * sin;
        const s = p.ballistic ? Math.min(p.stretch, 2 * seconds, 2 * (p.life - age) / 1000) : p.stretch;
        ax *= s; ay *= s; az *= s;
      }
      // fire lights what is round it (explosions' fireballs, flame jets, a pillar's foot)
      if (p.kind === 'fire' && t < 0.85) {
        const red = JUDGMENT_DAY.blast.red, hot = JUDGMENT_DAY.fire.color, k = t / 0.85;
        const color = this.blastColor;
        for (let i = 0; i < 3; i++) color[i] = hot[i] + (red[i] - hot[i]) * k;
        glowLights.add(x, p.u - this.altitude, z, color, 0.22 * Math.min(3, size) * (1 - k), JUDGMENT_DAY.fire.range * 0.5 + size * 2);
      }
      const batch = ADDITIVE[p.kind] ? this.glow : this.soft;
      batch.push(x, p.u - this.altitude, z, ax, ay, az, c, size, SHAPE[p.kind], p.seed);
    }
    if (first) this.particles.splice(0, first);
    this.glow.end();
    this.soft.end();
  }

  dispose() {
    this.glow.dispose();
    this.soft.dispose();
    this.streams.mesh.removeFromParent();
    this.streams.dispose();
    for (const { mesh } of this.waves) {
      mesh.removeFromParent();
      mesh.material.dispose();
    }
    this.waves = [];
    this.waveGeometry?.dispose();
  }
}
