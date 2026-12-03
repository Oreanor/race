import * as THREE from 'three';
import type { Position } from '../../game/VehicleController.ts';
import { eastNorth } from './geo.ts';
import { metersBetween } from '../../game/meters.ts';

export type ShadowReceiver = {
  point: Position;
  altitude: number;
  normal: [number, number, number];
  shadowBoundary?: { point: Position; altitude: number }[][];
};

type Point = { x: number; y: number };
type ShadowPaint = { width: number; height: number; x: number; z: number };
const TEXTURE_SIZE = 160;
const PAINT_INTERVAL = 1000 / 30;
const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

function silhouette(points: Point[]) {
  points.sort((a, b) => a.x - b.x || a.y - b.y);
  const edge = (span: Point[]) => {
    const side: Point[] = [];
    for (const point of span) {
      while (side.length >= 2 && cross(side[side.length - 2], side[side.length - 1], point) <= 0) side.pop();
      side.push(point);
    }
    side.pop();
    return side;
  };
  return [...edge(points), ...edge(points.reverse())];
}

/** Low-poly samples of each solid part, independent of paint and visible pose. */
export class LizardShadow {
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private texture: THREE.CanvasTexture;
  private parts: { mesh: THREE.Mesh; points: THREE.Vector3[] }[] = [];
  private lastPaint: {
    at: number; plane: THREE.Vector3; normal: THREE.Vector3; sun: THREE.Vector3;
    position: Position; bounded: boolean; paint: ShadowPaint;
  } | null = null;
  private sin = 0;
  private cos = 1;
  private poolUsed = 0;
  private readonly pool: THREE.Matrix4[] = [];
  private readonly matrices = new Map<THREE.Object3D, THREE.Matrix4>();
  private readonly plane = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly sun = new THREE.Vector3();
  private readonly axisX = new THREE.Vector3();
  private readonly axisZ = new THREE.Vector3();
  private readonly atPoint = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly rotate = new THREE.Quaternion();
  private readonly basis = new THREE.Matrix4();

  constructor(private model: THREE.Group) {
    this.canvas.width = this.canvas.height = TEXTURE_SIZE;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    const directions: THREE.Vector3[] = [];
    for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) {
      if (x || y || z) directions.push(new THREE.Vector3(x, y, z));
    }
    model.traverse(mesh => {
      // an instanced mesh (the tank's track links) is one link at its own origin: leave it out
      if (!(mesh instanceof THREE.Mesh) || mesh instanceof THREE.InstancedMesh || !mesh.castShadow) return;
      const geometry = mesh.geometry;
      geometry.computeBoundingBox();
      const dimensions = geometry.boundingBox?.getSize(new THREE.Vector3());
      if (!dimensions || Math.min(dimensions.x, dimensions.y, dimensions.z) < 0.22) return;
      const vertices = geometry.getAttribute('position');
      const probes = directions.map(() => ({ candidate: 0, best: -Infinity }));
      for (let i = 0; i < vertices.count; i++) {
        const x = vertices.getX(i), y = vertices.getY(i), z = vertices.getZ(i);
        for (const [index, n] of directions.entries()) {
          const dot = n.x * x + n.y * y + n.z * z;
          if (dot > probes[index].best) probes[index] = { candidate: i, best: dot };
        }
      }
      const unique = new Set(probes.map(probe => probe.candidate));
      this.parts.push({ mesh, points: [...unique].map(i => new THREE.Vector3().fromBufferAttribute(vertices, i)) });
    });
  }

  private place(east: number, up: number, north: number, target: THREE.Vector3) {
    return target.set(north * this.sin - east * this.cos, up, north * this.cos + east * this.sin);
  }

  private at(owner: { position: Position; altitude: number }, point: Position, altitude: number, target: THREE.Vector3) {
    const off = eastNorth(owner.position, point);
    return this.place(off.east, altitude - owner.altitude, off.north, target);
  }

  draw(mesh: THREE.Mesh, owner: { position: Position; altitude: number; heading: number }, receiver: ShadowReceiver,
    light: [number, number, number], offset: THREE.Vector3, yaw: number) {
    this.sin = Math.sin(owner.heading);
    this.cos = Math.cos(owner.heading);
    this.at(owner, receiver.point, receiver.altitude, this.plane);
    this.place(receiver.normal[0], receiver.normal[1], receiver.normal[2], this.n).normalize();
    this.place(light[0], light[1], -light[2], this.sun);
    const alignment = this.n.dot(this.sun);
    if (alignment < 0.14) { mesh.visible = false; this.lastPaint = null; return; }
    if (Math.abs(this.n.y) > 0.95) this.axisX.set(1, 0, 0);
    else this.axisX.set(0, 1, 0).cross(this.n).normalize();
    this.axisZ.copy(this.axisX).cross(this.n).normalize();
    const now = performance.now();
    const bounded = Boolean(receiver.shadowBoundary?.length);
    const previous = this.lastPaint;
    if (!previous || now - previous.at >= PAINT_INTERVAL || bounded !== previous.bounded
      || this.plane.distanceToSquared(previous.plane) > 0.18 || this.n.distanceToSquared(previous.normal) > 0.005
      || this.sun.distanceToSquared(previous.sun) > 0.015 || bounded && metersBetween(owner.position, previous.position) > 0.85) {
      const paint = this.paint(alignment, receiver.shadowBoundary, (point, altitude) => this.at(owner, point, altitude, this.atPoint));
      if (!paint) this.lastPaint = null;
      else if (previous) {
        previous.at = now;
        previous.plane.copy(this.plane);
        previous.normal.copy(this.n);
        previous.sun.copy(this.sun);
        previous.position[0] = owner.position[0];
        previous.position[1] = owner.position[1];
        previous.bounded = bounded;
        previous.paint = paint;
        this.lastPaint = previous;
      } else {
        this.lastPaint = {
          at: now, plane: this.plane.clone(), normal: this.n.clone(), sun: this.sun.clone(),
          position: [...owner.position], bounded, paint,
        };
      }
    }
    if (!this.lastPaint) { mesh.visible = false; return; }
    const paint = this.lastPaint.paint;
    this.rotate.setFromAxisAngle(this.atPoint.set(0, 1, 0), yaw);
    this.basis.makeBasis(this.axisX, this.n, this.axisZ);
    mesh.quaternion.setFromRotationMatrix(this.basis).premultiply(this.rotate);
    mesh.position.copy(this.plane).addScaledVector(this.n, 0.055)
      .addScaledVector(this.axisX, paint.x).addScaledVector(this.axisZ, paint.z)
      .applyQuaternion(this.rotate).add(offset);
    mesh.scale.set(paint.width, 1, paint.height);
    const material = mesh.material as THREE.MeshBasicMaterial;
    material.alphaMap = this.texture;
    material.opacity = 0.33 * Math.min(1, alignment * 2.6);
    mesh.visible = true;
  }

  private matrixOf(object: THREE.Object3D): THREE.Matrix4 {
    const saved = this.matrices.get(object);
    if (saved) return saved;
    object.updateMatrix();
    const matrix = this.pool[this.poolUsed++] ??= new THREE.Matrix4();
    matrix.copy(object.matrix);
    if (object !== this.model && object.parent) matrix.premultiply(this.matrixOf(object.parent));
    this.matrices.set(object, matrix);
    return matrix;
  }

  private paint(alignment: number, boundary: ShadowReceiver['shadowBoundary'],
    at: (point: Position, altitude: number) => THREE.Vector3): ShadowPaint | null {
    this.poolUsed = 0;
    this.matrices.clear();
    const { plane, n, sun, axisX: x, axisZ: z, point: p } = this;
    const polygons = this.parts.map(part => {
      const matrix = this.matrixOf(part.mesh);
      return silhouette(part.points.map(point => {
        p.copy(point).applyMatrix4(matrix).sub(plane);
        p.addScaledVector(sun, -p.dot(n) / alignment);
        return { x: p.dot(x), y: p.dot(z) };
      }));
    });
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const polygon of polygons) for (const p of polygon) {
      left = Math.min(left, p.x); right = Math.max(right, p.x);
      top = Math.min(top, p.y); bottom = Math.max(bottom, p.y);
    }
    if (!Number.isFinite(left) || right <= left || bottom <= top) return null;
    const pad = 0.48;
    const width = right - left + 2 * pad, height = bottom - top + 2 * pad;
    const ctx = this.ctx;
    const path = (points: Point[]) => {
      points.forEach((p, i) => {
        const u = (p.x - left + pad) / width * TEXTURE_SIZE, v = (p.y - top + pad) / height * TEXTURE_SIZE;
        if (i === 0) ctx.moveTo(u, v); else ctx.lineTo(u, v);
      });
      ctx.closePath();
    };
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, TEXTURE_SIZE, TEXTURE_SIZE);
    ctx.save();
    if (boundary?.length) {
      ctx.beginPath();
      for (const ring of boundary) path(ring.map(p => {
        const d = at(p.point, p.altitude).sub(plane);
        return { x: d.dot(x), y: d.dot(z) };
      }));
      ctx.clip('evenodd');
    }
    ctx.fillStyle = '#fff';
    ctx.filter = 'blur(1.7px)';
    ctx.beginPath();
    for (const polygon of polygons) if (polygon.length >= 3) path(polygon);
    ctx.fill();
    ctx.restore();
    this.texture.needsUpdate = true;
    return { width, height, x: (left + right) * 0.5, z: (top + bottom) * 0.5 };
  }

  dispose() { this.texture.dispose(); }
}
