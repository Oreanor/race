import * as THREE from 'three';
import { METERS_PER_DEGREE, offsetPosition, type Position } from '@/game/VehicleController';
import { addRefractor, removeRefractor, wakeRefraction } from './effects/refraction.ts';

type Sample = { position: Position; level: number; nx: number; ny: number; half: number; spread: number; at: number; stroke: number; reach: [number, number] | null };
/** how long a wave lasts (ms), the points kept, and how far apart they are laid (m) */
const LIFE = 2400, KEEP = 96, SPACING = 0.6;
/** how fast the waves run apart against the speed of what makes them: about 19° to each side, as behind a boat */
const SPREAD = 0.35;
// The same four strips connect each pair of samples. No per-frame index arrays.
const JOIN = [0, 1, 3, 4].flatMap(b => [b - 6, b, b - 5, b - 5, b, b + 1]);

/** How far (m) the wave may run to either side before it leaves the water: left, then right, along the normal. */
function shoreReach(at: Position, nx: number, ny: number, half: number, spread: number, wet: (p: Position) => boolean): [number, number] {
  const far = half * 0.4 + spread * (LIFE / 1000) + 0.2 + half * 0.55 + 1;
  const reach = (sign: number) => {
    const point = (s: number) => offsetPosition(at, nx * s * sign, ny * s * sign);
    if (!wet(point(0.2))) return 0;
    if (wet(point(far))) return far;
    let lo = 0, hi = far;
    for (let i = 0; i < 7; i++) {
      const mid = (lo + hi) / 2;
      if (wet(point(mid))) lo = mid; else hi = mid;
    }
    return lo;
  };
  return [reach(-1), reach(1)];
}

/** The two waves running out at an angle behind a body that moves through the water. */
export class WaterWake {
  private samples: Sample[] = [];
  private last: Position | null = null;
  private direction = 0;
  private stroke = 0;
  private material = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.86, 0.95, 1.02), vertexColors: true, transparent: true,
    depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
  private mesh: THREE.Mesh;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.BufferGeometry();
    // both waves of a sample: the inner edge, the crest and the outer edge of each, the edges clear
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(KEEP * 6 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(KEEP * 6 * 4), 4).setUsage(THREE.DynamicDrawUsage));
    // metres from each wave's crest, out from the body positive: the water bends the picture across it
    geo.setAttribute('aAcross', new THREE.BufferAttribute(new Float32Array(KEEP * 6), 1).setUsage(THREE.DynamicDrawUsage));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(KEEP * JOIN.length), 1).setUsage(THREE.DynamicDrawUsage));
    geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 12;
    scene.add(this.mesh);
    addRefractor(this.mesh, wakeRefraction());
  }

  dispose() {
    removeRefractor(this.mesh);
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.material.dispose();
  }

  /** `level`: of the water the body is moving through, null out of it. `width`, `length`: the body's at the water (m).
   * The waves part at its nose, whichever end goes first. `wet`: where the water still is, so a wave stops at the shore.
   * `body`: where the body is, when it is not at `here`, the scene's origin (a walker's sole gliding beside it). */
  update(here: Position, heading: number, altitude: number, level: number | null, width: number, length: number, speed: number, now: number,
    wet?: (p: Position) => boolean, body: Position = here) {
    const moving = level != null && Math.abs(speed) >= 0.5;
    if (!moving) {
      this.last = null;
      if (!this.samples.length) return;
    }
    const east = METERS_PER_DEGREE * Math.cos(here[1] * Math.PI / 180);
    const sin = Math.sin(heading), along = Math.cos(heading);
    if (moving) {
      const direction = Math.sign(speed), ahead = direction * length / 2;
      const nose = offsetPosition(body, sin * ahead, along * ahead);
      const dx = this.last ? (this.last[0] - nose[0]) * east : 0;
      const dy = this.last ? (this.last[1] - nose[1]) * METERS_PER_DEGREE : 0;
      const distance = Math.hypot(dx, dy);
      if (!this.last || distance > 12 || direction !== this.direction) {
        this.stroke++;
        this.last = nose;
        this.direction = direction;
      } else if (distance >= SPACING) {
        const nx = dy / distance, ny = -dx / distance, half = width / 2, spread = Math.abs(speed) * SPREAD;
        const reach = wet ? shoreReach(nose, nx, ny, half, spread, wet) : null;
        if (reach && !reach[0] && !reach[1]) this.stroke++;
        else {
          this.samples.push({ position: nose, level, nx, ny, half, spread, at: now, stroke: this.stroke, reach });
          if (this.samples.length > KEEP) this.samples.shift();
        }
        this.last = nose;
      }
    }
    while (this.samples.length && now - this.samples[0].at > LIFE) this.samples.shift();
    const { samples, mesh } = this, geo = mesh.geometry;
    if (samples.length < 2) { mesh.visible = false; geo.setDrawRange(0, 0); return; }
    const positions = geo.getAttribute('position') as THREE.BufferAttribute, colors = geo.getAttribute('color') as THREE.BufferAttribute, index = geo.index!;
    const across = geo.getAttribute('aAcross') as THREE.BufferAttribute;
    let count = 0;
    for (let i = 0; i < samples.length; i++) {
      const sample = samples[i], age = (now - sample.at) / 1000, t = age * 1000 / LIFE;
      const px = (sample.position[0] - here[0]) * east, py = (sample.position[1] - here[1]) * METERS_PER_DEGREE;
      // Narrow leading edge, longer blue shoulder on the inside. The tail fans out and fades.
      const crest = sample.half * 0.68 + sample.spread * age;
      const thick = 0.23 + sample.half * (0.22 + 0.5 * t);
      const opacity = 0.34 * Math.min(1, sample.spread / 1.4) * (1 - t) ** 2;
      for (let v = 0; v < 6; v++) {
        const sign = v < 3 ? -1 : 1;
        const edge = v % 3;
        const limit = sample.reach?.[sign < 0 ? 0 : 1] ?? Infinity;
        const out = Math.min(limit, Math.max(0, crest + (edge === 0 ? -thick : edge === 1 ? 0 : 0.52 * thick)));
        const x = px + sample.nx * sign * out, y = py + sample.ny * sign * out;
        positions.setXYZ(i * 6 + v, y * sin - x * along, sample.level + Math.max(0.08, sample.half * 0.05) - altitude, y * along + x * sin);
        const fade = Math.max(0, Math.min(1, (limit - crest) / thick));
        colors.setXYZW(i * 6 + v, edge === 0 ? 0.38 : 1, edge === 0 ? 0.83 : 1, 1, edge === 1 ? opacity * fade : 0);
        across.setX(i * 6 + v, out - crest);
      }
      if (!i || samples[i - 1].stroke !== sample.stroke) continue;
      for (const v of JOIN) index.setX(count++, i * 6 + v);
    }
    mesh.visible = count > 0;
    geo.setDrawRange(0, count);
    if (!count) return;
    for (const attr of [positions, colors, across, index]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, attr === index ? count : samples.length * 6 * attr.itemSize);
      attr.needsUpdate = true;
    }
  }
}
