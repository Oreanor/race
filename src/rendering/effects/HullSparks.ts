import * as THREE from 'three';

type Stroke = (from: THREE.Vector3, to: THREE.Vector3, width: number, strength: number) => void;
const STEPS = 24;
const samples: THREE.Vector3[] = [];
const vertex = new THREE.Vector3(), center = new THREE.Vector3(), size = new THREE.Vector3();
const box = new THREE.Box3(), inverse = new THREE.Matrix4(), local = new THREE.Matrix4();
const from = new THREE.Vector3(), to = new THREE.Vector3(), normal = new THREE.Vector3();

/** Short blue arcs race over the moving body. Sample the posed armour in vehicle space,
 * so a fast car, a rotating catch and a waving paw all carry the sparks along with them. */
export class HullSparks {
  private sampleAt = 0;
  private path = Array.from({ length: STEPS }, () => new THREE.Vector3());
  private scale = 0;
  private phase = Math.random() * STEPS;

  constructor(readonly root: THREE.Object3D, readonly until: number) {}

  private sample() {
    let count = 0;
    this.root.updateWorldMatrix(true, true);
    inverse.copy(this.root.matrixWorld).invert();
    box.makeEmpty();
    this.root.traverseVisible(part => {
      if (!(part instanceof THREE.Mesh) || part.userData.beacon || part.userData.halo) return;
      const material = Array.isArray(part.material) ? part.material[0] : part.material;
      const positions = part.geometry.getAttribute('position');
      if (!positions || material?.depthWrite === false) return;
      local.multiplyMatrices(inverse, part.matrixWorld);
      const step = Math.max(1, Math.ceil(positions.count / 40));
      for (let i = 0; i < positions.count; i += step) {
        vertex.fromBufferAttribute(positions, i).applyMatrix4(local);
        box.expandByPoint(vertex);
        (samples[count++] ??= new THREE.Vector3()).copy(vertex);
      }
    });
    if (!count) { this.scale = 0; return; }
    box.getSize(size).max(vertex.setScalar(0.1));
    box.getCenter(center);
    this.scale = Math.max(0.6, Math.min(12, size.length() * 0.13));
    // Alternate between the roof and the sides, finding the closest real panel at each turn.
    for (let i = 0; i < count; i++) samples[i].sub(center).divide(size);
    for (let i = 0; i < STEPS; i++) {
      const angle = i * Math.PI * 2 / STEPS;
      vertex.set(0.67 * Math.cos(angle), 0.18 + 0.48 * Math.sin(3 * angle), 0.67 * Math.sin(angle));
      let best = Infinity;
      for (let j = 0; j < count; j++) {
        const point = samples[j];
        const distance = point.distanceToSquared(vertex);
        if (distance < best) { best = distance; this.path[i].copy(point); }
      }
      this.path[i].multiply(size).multiplyScalar(1.045).add(center);
    }
  }

  draw(now: number, eye: THREE.Vector3, stroke: Stroke) {
    if (!this.root.visible || now >= this.until) return;
    if (now >= this.sampleAt) { this.sampleAt = now + 160; this.sample(); }
    if (!this.scale) return;
    this.root.updateMatrix();
    const width = Math.max(0.05 * this.scale, eye.distanceTo(this.root.position) * 0.00135);
    const fade = Math.min(1, (this.until - now) / 280);
    // Keep an arc moving between flashes even when several samples share a panel corner.
    const twitch = now * 0.045;
    const along = (at: number, v: THREE.Vector3) => {
      const i = Math.floor(at);
      const a = this.path[i % STEPS], b = this.path[(i + 1) % STEPS];
      // Jump the gaps between appendages without drawing a chord through open air.
      if (a.distanceToSquared(b) > 2.25 * this.scale ** 2) v.copy(at - i < 0.5 ? a : b);
      else v.lerpVectors(a, b, at - i);
      return v.applyMatrix4(this.root.matrix);
    };
    for (let strand = 0; strand < 6; strand++) {
      const at = this.phase + strand * STEPS / 6 + now * 0.016;
      const pulse = fade * (0.75 + 0.25 * Math.sin(now * 0.045 + strand * 2));
      along(at, from);
      for (let j = 1; j <= 5; j++) {
        along(at + j * 0.19, to);
        const wave = Math.floor(now / 49) + 37 * strand + j * 7;
        normal.set(Math.sin(wave * 13 + twitch), Math.cos(wave * 7 - twitch), Math.sin(wave * 19 + twitch));
        to.addScaledVector(normal, width * (j === 5 ? 0.2 : 1.9));
        if (from.distanceToSquared(to) < this.scale ** 2) stroke(from, to, width * (0.8 + j * 0.15), pulse * j / 5);
        if (j === 3) stroke(to, vertex.copy(to).addScaledVector(normal, width * 3.2), width * 0.8, pulse * 0.7);
        from.copy(to);
      }
      stroke(to, to, width * 3.6, pulse);
    }
  }
}
