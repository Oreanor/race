import * as THREE from 'three';

const STEPS = 28, SIDES = 6;
const UP = new THREE.Vector3(0, 1, 0);

/** Reuse the same buffers for the steel cable and the spider's much longer web. */
export class WinchCable {
  readonly root = new THREE.Group();
  private readonly origin = new THREE.Vector3();
  private readonly span = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly inverse = new THREE.Quaternion();
  private readonly path = new THREE.BufferAttribute(new Float32Array(STEPS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly surface = new THREE.BufferAttribute(new Float32Array(STEPS * SIDES * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial());
  private readonly wire = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ vertexColors: true }));
  private readonly collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.06, 0.26, 8),
    new THREE.MeshBasicMaterial({ color: 0xffae38 }));

  constructor() {
    // The thin centre line stays readable when zoomed out beyond a pixel per strand.
    this.line.geometry.setAttribute('position', this.path);
    this.wire.geometry.setAttribute('position', this.surface);
    const colors = new THREE.BufferAttribute(new Float32Array(this.surface.array.length), 3);
    const steel = [0x27323c, 0x8293a3, 0x45535e, 0x26303b, 0x1b2227, 0x36434c].map(c => new THREE.Color(c));
    const indices = [];
    for (let i = 0; i < STEPS; i++) {
      for (let j = 0; j < SIDES; j++) {
        const a = i * SIDES + j, b = i * SIDES + (j + 1) % SIDES;
        const color = steel[j];
        colors.setXYZ(a, color.r, color.g, color.b);
        if (i > 0) indices.push(a - SIDES, b - SIDES, a, a, b - SIDES, b);
      }
    }
    this.wire.geometry.setAttribute('color', colors);
    this.wire.geometry.setIndex(indices);
    this.line.frustumCulled = this.wire.frustumCulled = false;
    this.root.add(this.line, this.wire, this.collar);
    this.root.visible = false;
  }

  update(to: THREE.Vector3, chassis: THREE.Object3D, length: number, width: number, spider: THREE.Object3D | undefined,
    now: number, wave = 0, slack = 0) {
    const { origin, span, side, across } = this;
    if (spider) {
      origin.set(0, 3.85, 3.9).applyQuaternion(spider.quaternion).add(spider.position);
    } else {
      // Exit on the bumper or sill facing the hook, in the tilted chassis frame.
      origin.copy(to).sub(chassis.position).applyQuaternion(this.inverse.copy(chassis.quaternion).invert());
      const k = Math.min(1, width * 0.49 / (Math.abs(origin.x) || 1e-6), length * 0.49 / (Math.abs(origin.z) || 1e-6));
      origin.set(origin.x * k, 0.9, origin.z * k).applyQuaternion(chassis.quaternion).add(chassis.position);
    }
    span.subVectors(to, origin);
    const distance = span.length();
    this.root.visible = distance > 0.025;
    if (!this.root.visible) return;
    side.set(-span.z, 0, span.x);
    if (side.lengthSq() < 1e-8) side.set(1, 0, 0);
    side.normalize();
    across.crossVectors(span, side).normalize();
    this.line.material.color.setHex(spider ? 0xf3f8ff : 0x202830);
    this.wire.visible = !spider;
    this.collar.visible = !spider && distance > 0.3;
    const amplitude = Math.min(0.45, distance * 0.06) * wave;
    const sag = Math.min(0.68, distance * 0.16, Math.sqrt(0.375 * distance * slack));
    for (let i = 0; i < STEPS; i++) {
      const t = i / (STEPS - 1);
      const swing = amplitude * Math.sin(t * Math.PI * 2.5 - now * 0.045) * Math.sin(Math.PI * t);
      const x = origin.x + span.x * t + side.x * swing;
      const y = origin.y + span.y * t + 0.35 * swing - sag * 4 * t * (1 - t);
      const z = origin.z + span.z * t + side.z * swing;
      this.path.setXYZ(i, x, y, z);
      if (spider) continue;
      for (let j = 0; j < SIDES; j++) {
        const u = 0.033 * Math.cos(j * 2 * Math.PI / SIDES), v = 0.033 * Math.sin(j * 2 * Math.PI / SIDES);
        this.surface.setXYZ(i * SIDES + j, x + side.x * u + across.x * v, y + across.y * v, z + side.z * u + across.z * v);
      }
    }
    this.path.needsUpdate = true;
    if (!spider) this.surface.needsUpdate = true;
    if (this.collar.visible) {
      span.fromBufferAttribute(this.path, STEPS - 2).sub(to).normalize();
      this.collar.position.copy(to).addScaledVector(span, 0.13);
      this.collar.quaternion.setFromUnitVectors(UP, span);
    }
  }
}
