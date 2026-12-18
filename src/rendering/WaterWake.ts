import * as THREE from 'three';
import { METERS_PER_DEGREE, offsetPosition, type Position } from '@/game/VehicleController';
import { addRefractor, removeRefractor, wakeRefraction } from './effects/refraction.ts';

type Sample = { position: Position; level: number; nx: number; ny: number; half: number; spread: number; at: number; stroke: number; reach: [number, number] | null };
/** how long a wave lasts (ms), the points kept, and how far apart they are laid (m) */
const LIFE = 2400, KEEP = 96, SPACING = 0.6;
/** how fast the waves run apart against the speed of what makes them: about 19° to each side, as behind a boat */
const SPREAD = 0.35;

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
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(KEEP * 24), 1));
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
    const cos = Math.cos(here[1] * Math.PI / 180);
    const from = (p: Position) => ({ x: (p[0] - here[0]) * METERS_PER_DEGREE * cos, y: (p[1] - here[1]) * METERS_PER_DEGREE });
    const ahead = Math.sign(speed) * length / 2;
    const nose = offsetPosition(body, Math.sin(heading) * ahead, Math.cos(heading) * ahead);
    const atNose = from(nose);
    if (level == null || Math.abs(speed) < 0.5) this.last = null;
    else {
      const last = this.last && from(this.last), back = last && { x: last.x - atNose.x, y: last.y - atNose.y };
      const distance = back ? Math.hypot(back.x, back.y) : 0;
      if (!back || distance > 12) { this.stroke++; this.last = nose; }
      else if (distance >= SPACING) {
        const nx = back.y / distance, ny = -back.x / distance, half = width / 2, spread = Math.abs(speed) * SPREAD;
        this.samples.push({ position: nose, level, nx, ny, half, spread, at: now, stroke: this.stroke,
          reach: wet ? shoreReach(nose, nx, ny, half, spread, wet) : null });
        if (this.samples.length > KEEP) this.samples.shift();
        this.last = nose;
      }
    }
    while (this.samples.length && now - this.samples[0].at > LIFE) this.samples.shift();
    const { samples, mesh } = this, geo = mesh.geometry;
    if (samples.length < 2) { mesh.visible = false; geo.setDrawRange(0, 0); return; }
    const positions = geo.getAttribute('position') as THREE.BufferAttribute, colors = geo.getAttribute('color') as THREE.BufferAttribute, index = geo.index!;
    const across = geo.getAttribute('aAcross') as THREE.BufferAttribute;
    const sin = Math.sin(heading), along = Math.cos(heading);
    let count = 0;
    samples.forEach((sample, i) => {
      const p = from(sample.position), age = (now - sample.at) / 1000, t = age * 1000 / LIFE;
      const out = sample.half * 0.4 + sample.spread * age, thick = 0.2 + sample.half * (0.15 + 0.4 * t);
      for (let v = 0; v < 6; v++) {
        const sign = v < 3 ? -1 : 1;
        let side = sign * (out + v % 3 * thick);
        const limit = sample.reach?.[sign < 0 ? 0 : 1];
        if (limit != null) side = sign * Math.min(Math.abs(side), limit);
        const x = p.x + sample.nx * side, y = p.y + sample.ny * side;
        positions.setXYZ(i * 6 + v, y * sin - x * along, sample.level + Math.max(0.08, sample.half * 0.05) - altitude, y * along + x * sin);
        colors.setXYZW(i * 6 + v, 1, 1, 1, v % 3 === 1 ? 0.28 * (1 - t) * (1 - t) : 0);
        across.setX(i * 6 + v, (v % 3 - 1) * thick);
      }
      if (!i || samples[i - 1].stroke !== sample.stroke) return;
      for (const b of [0, 1, 3, 4].map(v => i * 6 + v)) for (const v of [b - 6, b, b - 5, b - 5, b, b + 1]) index.setX(count++, v);
    });
    mesh.visible = count > 0;
    geo.setDrawRange(0, count);
    positions.needsUpdate = colors.needsUpdate = index.needsUpdate = across.needsUpdate = true;
  }
}
