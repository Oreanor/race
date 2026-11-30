import * as THREE from 'three';
import type { Position } from '../../game/VehicleController.ts';
import { eastNorth } from './geo.ts';
import { spiderPartMatrix } from './spiderModel.ts';

export type ShadowReceiver = {
  point: Position;
  altitude: number;
  normal: [number, number, number];
  shadowBoundary?: { point: Position; altitude: number }[][];
};

type Point = { x: number; y: number };
const TEXTURE_SIZE = 160;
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
      if (!(mesh instanceof THREE.Mesh) || !mesh.castShadow) return;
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

  draw(mesh: THREE.Mesh, owner: { position: Position; altitude: number; heading: number }, receiver: ShadowReceiver,
    light: [number, number, number], offset: THREE.Vector3, yaw: number) {
    const sin = Math.sin(owner.heading), cos = Math.cos(owner.heading);
    const local = (east: number, up: number, north: number) => new THREE.Vector3(north * sin - east * cos, up, north * cos + east * sin);
    const at = (point: Position, altitude: number) => {
      const off = eastNorth(owner.position, point);
      return local(off.east, altitude - owner.altitude, off.north);
    };
    const plane = at(receiver.point, receiver.altitude);
    const n = local(...receiver.normal).normalize();
    const sun = local(light[0], light[1], -light[2]);
    const alignment = n.dot(sun);
    if (alignment < 0.14) { mesh.visible = false; return; }
    const x = Math.abs(n.y) > 0.95 ? new THREE.Vector3(1, 0, 0)
      : new THREE.Vector3(0, 1, 0).cross(n).normalize();
    const z = x.clone().cross(n).normalize();
    const polygons = this.parts.map(part => {
      const matrix = spiderPartMatrix(part.mesh, this.model.parent ?? this.model);
      if (!this.model.parent) matrix.premultiply(this.model.matrix);
      return silhouette(part.points.map(point => {
        const p = point.clone().applyMatrix4(matrix).sub(plane);
        p.addScaledVector(sun, -p.dot(n) / alignment);
        return { x: p.dot(x), y: p.dot(z) };
      }));
    });
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const polygon of polygons) for (const p of polygon) {
      left = Math.min(left, p.x); right = Math.max(right, p.x);
      top = Math.min(top, p.y); bottom = Math.max(bottom, p.y);
    }
    if (!Number.isFinite(left) || right <= left || bottom <= top) { mesh.visible = false; return; }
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
    if (receiver.shadowBoundary?.length) {
      ctx.beginPath();
      for (const ring of receiver.shadowBoundary) path(ring.map(p => {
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
    const rotate = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
    mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, n, z)).premultiply(rotate);
    mesh.position.copy(plane).addScaledVector(n, 0.055)
      .addScaledVector(x, (left + right) * 0.5).addScaledVector(z, (top + bottom) * 0.5)
      .applyQuaternion(rotate).add(offset);
    mesh.scale.set(width, 1, height);
    const material = mesh.material as THREE.MeshBasicMaterial;
    material.alphaMap = this.texture;
    material.opacity = 0.33 * Math.min(1, alignment * 2.6);
    mesh.visible = true;
  }

  dispose() { this.texture.dispose(); }
}
