import * as THREE from 'three';
import { JUDGMENT_DAY } from '../../world3d/map/judgmentDay.ts';
import type { Jet } from '../mech/mechModel.ts';

// Light thrown by fire: every burning wreck, fireball, flame jet and blast adds itself here each
// frame (in the car layer's frame), and the strongest few near the camera become the car layer's
// point lights and the glow on the ground and walls. The emissive flame itself lights nothing.
// Nothing is made per frame: the entries and the picked list are reused.

export type Glow = { x: number; y: number; z: number; r: number; g: number; b: number; range: number; weight: number };

const fresh = (): Glow => ({ x: 0, y: 0, z: 0, r: 0, g: 0, b: 0, range: 0, weight: 0 });

function priority(eye: THREE.Vector3, x: number, y: number, z: number, range: number, weight: number) {
  const dx = x - eye.x, dy = y - eye.y, dz = z - eye.z;
  return weight * range / Math.max(range, Math.sqrt(dx * dx + dy * dy + dz * dz));
}

function score(eye: THREE.Vector3, g: Glow) {
  return priority(eye, g.x, g.y, g.z, g.range, g.weight);
}

/** a cheap flicker, 1 ± depth: two sines and a faster third, different for every seed */
export function flicker(now: number, seed: number, depth = JUDGMENT_DAY.fire.flicker) {
  const t = now / 1000 * JUDGMENT_DAY.fire.flickerRate;
  const s = seed * 17.3;
  const w = Math.sin(t + s) * 0.5 + Math.sin(t * 2.37 + s * 1.7) * 0.3 + Math.sin(t * 5.91 + s * 3.1) * 0.2;
  return 1 + w * depth;
}

class GlowPool {
  private entries: Glow[] = [];
  private count = 0;
  private picked: Glow[] = [];
  private jets = [fresh(), fresh()];
  private jetCount = 0;
  private jetAt = new THREE.Vector3();
  private toLayer = new THREE.Matrix4();
  /** the scene the positions are in (the car layer's): its matrix takes them to the map's scene */
  frame: THREE.Object3D | null = null;
  /** where the camera was this frame, in the same frame */
  readonly eye = new THREE.Vector3();

  begin() { this.count = this.jetCount = 0; }

  /** The player's two nozzles are closer than the normal fire merge radius.
   * Keep their two highlights distinct, even in a street full of fires. */
  lightJets(jets: readonly Jet[], layer: THREE.Object3D, night: number, thrust: number, now: number) {
    const cfg = JUDGMENT_DAY.jets;
    const power = THREE.MathUtils.clamp(thrust, 0, 1);
    const fade = JUDGMENT_DAY.enabled ? night : 0;
    if (fade > 0 && jets.length) {
      layer.updateWorldMatrix(true, false);
      this.toLayer.copy(layer.matrixWorld).invert();
    }
    for (let i = 0; i < jets.length; i++) {
      const { nozzle, rim, flame } = jets[i];
      const boost = flame.visible ? power : 0;
      const pulse = fade * flicker(now, i + 1, 0.035 + 0.065 * boost);
      rim.emissive.setRGB(...cfg.color).multiplyScalar(pulse * THREE.MathUtils.lerp(cfg.rimIdle, cfg.rimThrust, boost));
      if (!pulse || this.jetCount >= this.jets.length) continue;
      // Just outside the mouth and aft of the bell so light can graze its outer wall.
      nozzle.updateWorldMatrix(true, false);
      const p = this.jetAt.set(0, -0.12 - 0.35 * boost, -0.45)
        .applyMatrix4(nozzle.matrixWorld).applyMatrix4(this.toLayer);
      const g = this.jets[this.jetCount++];
      g.x = p.x; g.y = p.y; g.z = p.z;
      g.weight = pulse * THREE.MathUtils.lerp(cfg.idleCandela, cfg.thrustCandela, boost) / JUDGMENT_DAY.fire.candela;
      g.r = cfg.color[0] * g.weight; g.g = cfg.color[1] * g.weight; g.b = cfg.color[2] * g.weight;
      g.range = THREE.MathUtils.lerp(cfg.idleRange, cfg.thrustRange, boost);
    }
  }

  /** A light at (x, y, z) of colour (linear) × strength, reaching `range` m. Close ones merge. */
  add(x: number, y: number, z: number, color: readonly number[], strength: number, range: number) {
    if (!JUDGMENT_DAY.enabled || strength <= 0.01 || range <= 0) return;
    const merge = JUDGMENT_DAY.fire.merge;
    for (let i = 0; i < this.count; i++) {
      const g = this.entries[i];
      const dx = g.x - x, dy = g.y - y, dz = g.z - z;
      if (dx * dx + dy * dy + dz * dz > merge * merge) continue;
      // one light where both were, as bright as both, reaching as far as the further
      const w = g.weight + strength, k = strength / w;
      g.x += (x - g.x) * k; g.y += (y - g.y) * k; g.z += (z - g.z) * k;
      g.r += color[0] * strength; g.g += color[1] * strength; g.b += color[2] * strength;
      g.range = Math.max(g.range, range);
      g.weight = w;
      return;
    }
    // A close blast can arrive after dozens of distant fires. Keep the candidate
    // budget bounded without giving the first emitters permanent priority.
    let slot = this.count;
    if (slot >= 32) {
      let weakest = priority(this.eye, x, y, z, range, strength);
      for (let i = 0; i < this.count; i++) {
        const rank = score(this.eye, this.entries[i]);
        if (rank < weakest) { slot = i; weakest = rank; }
      }
      if (slot === this.count) return;
    } else this.count++;
    const g = this.entries[slot] ??= fresh();
    g.x = x; g.y = y; g.z = z;
    g.r = color[0] * strength; g.g = color[1] * strength; g.b = color[2] * strength;
    g.range = range; g.weight = strength;
  }

  /** The `max` that matter most from `eye` (same frame): bright and near first. The same array each call. */
  pick(eye: THREE.Vector3, max: number, vehicle = false): readonly Glow[] {
    const list = this.picked;
    list.length = 0;
    for (let i = 0; i < this.count; i++) list.push(this.entries[i]);
    // On the ground a distant jet competes normally with nearby fires.
    if (!vehicle) for (let i = 0; i < this.jetCount; i++) list.push(this.jets[i]);
    const reserved = vehicle ? Math.min(this.jetCount, max) : 0;
    if (list.length > max - reserved) {
      list.sort((a, b) => score(eye, b) - score(eye, a));
      list.length = max - reserved;
    }
    for (let i = 0; i < reserved; i++) list.push(this.jets[i]);
    return list;
  }

  apply(eye: THREE.Vector3, lights: THREE.PointLight[]) {
    const picked = this.pick(eye, lights.length, true);
    for (let i = 0; i < lights.length; i++) {
      const light = lights[i], g = picked[i];
      if (!g) { light.intensity = 0; continue; }
      const strength = Math.max(g.r, g.g, g.b);
      light.position.set(g.x, g.y, g.z);
      light.color.setRGB(g.r / strength, g.g / strength, g.b / strength);
      light.intensity = strength * JUDGMENT_DAY.fire.candela;
      light.distance = g.range * 1.6;
    }
  }
}

export const glowLights = new GlowPool();

/**
 * A blast's light at `t` 0 … 1 of its life: a white-yellow flash, quickly orange, then down
 * through red to nothing. Writes the colour (linear, strength folded in) into `out`; returns the reach scale.
 */
export function blastLight(t: number, out: number[]) {
  const b = JUDGMENT_DAY.blast;
  const mix = (a: readonly number[], c: readonly number[], k: number) => { for (let i = 0; i < 3; i++) out[i] = a[i] + (c[i] - a[i]) * k; };
  if (t < b.orangeAt) mix(b.flash, b.orange, t / b.orangeAt);
  else if (t < b.redAt) mix(b.orange, b.red, (t - b.orangeAt) / (b.redAt - b.orangeAt));
  else mix(b.red, b.red, 0);
  // bright at once, then falling away (fast at first, a long red tail)
  const strength = t < 0.04 ? 1 : Math.pow(1 - (t - 0.04) / 0.96, 2.2);
  for (let i = 0; i < 3; i++) out[i] *= strength;
  return 0.55 + 0.45 * (1 - t);
}
