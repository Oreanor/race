import * as THREE from 'three';
import type { Position } from '../../game/VehicleController.ts';
import { eastNorth } from './geo.ts';
import { metersBetween } from '../../game/meters.ts';

export type ShadowReceiver = {
  point: Position;
  altitude: number;
  normal: readonly [number, number, number];
  shadowBoundary?: { point: Position; altitude: number }[][];
};

type Point = { x: number; y: number };
type ShadowPaint = { width: number; height: number; x: number; z: number };
const TEXTURE_SIZE = 160;
const PAINT_INTERVAL = 1000 / 30;
/** light this flat to the surface (the sine) casts nothing on it: the picture would stretch without end */
const GRAZING = 0.12;
const cross = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

const compare = (a: Point, b: Point) => a.x - b.x || a.y - b.y;

/** Lower and upper chains of the convex hull, reusing the previous pose's storage. */
function silhouette(points: Point[], hull: Point[]) {
  // At most 26 points per part. Avoid allocating a sort buffer per joint.
  for (let i=1; i<points.length; i++) {
    const p = points[i];
    let j=i;
    while (j>0 && compare(p,points[j-1])<0) {
      points[j]=points[j-1];
      j--;
    }
    points[j]=p;
  }
  hull.length = 0;
  for (let direction = 1; direction >= -1; direction -= 2) {
    const start = hull.length;
    for (let i = direction > 0 ? 0 : points.length - 1; i >= 0 && i < points.length; i += direction) {
      const point = points[i];
      while (hull.length >= start + 2 && cross(hull[hull.length - 2], hull[hull.length - 1], point) <= 0) hull.pop();
      hull.push(point);
    }
    if (hull.length > start) hull.pop();
  }
}

const DIRECTIONS = 26;
/**
 * A geometry's outermost corners in the 26 directions. They are the geometry's alone, and every
 * copy of a car shares it: worked out once, where every car coming within reach scanned its
 * meshes again (15-60 ms each, a long frame as traffic drove up). Read only: never change one.
 */
const probeCache = new WeakMap<THREE.BufferGeometry, THREE.Vector3[][]>();
const CELLS = 8;
/**
 * One mesh may hold a fuselage, a tail and wings: a single convex outline fills all the air
 * between them (a jet's grew by half, a copter's more than doubled). Seen from above, a body
 * that leaves much of its rectangle empty is outlined cell by cell instead. A triangle goes whole
 * to the cell of its middle, so no gap opens between two cells. Null: one outline does (a car).
 */
function sectionsOf(geometry: THREE.BufferGeometry): Int16Array | null {
  const vertices = geometry.getAttribute('position'), index = geometry.getIndex();
  const count = index ? index.count : vertices.count;
  if (count < 3000) return null;
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const wide = CELLS / Math.max(1e-6, max.x - min.x), long = CELLS / Math.max(1e-6, max.z - min.z);
  const cell = (value: number) => Math.min(CELLS - 1, Math.max(0, Math.floor(value)));
  const filled = new Uint8Array(CELLS * CELLS), sections = new Int16Array(Math.floor(count / 3));
  for (let t = 0; t < sections.length; t++) {
    let left = Infinity, right = -Infinity, back = Infinity, front = -Infinity;
    for (let i = t * 3; i < t * 3 + 3; i++) {
      const v = index ? index.getX(i) : i;
      const x = (vertices.getX(v) - min.x) * wide, z = (vertices.getZ(v) - min.z) * long;
      left = Math.min(left, x); right = Math.max(right, x);
      back = Math.min(back, z); front = Math.max(front, z);
    }
    for (let z = cell(back); z <= cell(front); z++) for (let x = cell(left); x <= cell(right); x++) filled[z * CELLS + x] = 1;
    sections[t] = cell((back + front) / 2) * CELLS + cell((left + right) / 2);
  }
  return filled.reduce((sum, one) => sum + one, 0) < CELLS * CELLS * 0.65 ? sections : null;
}
function probesOf(geometry: THREE.BufferGeometry) {
  let points = probeCache.get(geometry);
  if (points) return points;
  const vertices = geometry.getAttribute('position'), corners = geometry.getIndex();
  const count = DIRECTIONS;
  const dots = new Float64Array(count/2);
  const sections = sectionsOf(geometry);
  const groups: { best: Float64Array; candidate: Int32Array }[] = [];
  // straight from the arrays, and each corner once a section: triangles share theirs by the half dozen
  const plain = !(vertices as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && !vertices.normalized && vertices.itemSize === 3;
  const xyz = plain ? vertices.array : null;
  const seen = sections && corners ? new Int16Array(vertices.count).fill(-1) : null;
  for (let k = 0; k < (sections ? sections.length * 3 : vertices.count); k++) {
    const i = sections && corners ? corners.getX(k) : k;
    const index = sections ? sections[Math.floor(k / 3)] : 0;
    if (seen) {
      if (seen[i] === index) continue;
      seen[i] = index;
    }
    const x = xyz ? xyz[i * 3] : vertices.getX(i), y = xyz ? xyz[i * 3 + 1] : vertices.getY(i), z = xyz ? xyz[i * 3 + 2] : vertices.getZ(i);
    const { best, candidate } = groups[index] ??= { best: new Float64Array(count).fill(-Infinity), candidate: new Int32Array(count) };
    // The second half of {-1,0,1}³ excluding zero is the negated first
    // half in reverse order. Keep the same indices and first-vertex ties.
    const a=-x-y, b=-x+y;
    dots[0]=a-z; dots[1]=a; dots[2]=a+z;
    dots[3]=-x-z; dots[4]=-x; dots[5]=-x+z;
    dots[6]=b-z; dots[7]=b; dots[8]=b+z;
    dots[9]=-y-z; dots[10]=-y; dots[11]=-y+z; dots[12]=-z;
    for (let d = 0; d < dots.length; d++) {
      const dot = dots[d], reverse = count-1-d;
      if (dot > best[d]) { best[d] = dot; candidate[d] = i; }
      if (-dot > best[reverse]) { best[reverse] = -dot; candidate[reverse] = i; }
    }
  }
  points = groups.filter(Boolean).map(({ candidate }) => [...new Set(candidate)].map(i => new THREE.Vector3().fromBufferAttribute(vertices, i)));
  probeCache.set(geometry, points);
  return points;
}

/** The actual silhouette and its advance preparation must use the same parts. */
function shadowParts(model: THREE.Object3D, visit: (part: THREE.Mesh) => void) {
  const dimensions = new THREE.Vector3();
  model.traverse(mesh => {
    // An instanced track link at the origin is not the outline of its band.
    if (!(mesh instanceof THREE.Mesh) || mesh instanceof THREE.InstancedMesh || mesh instanceof THREE.BatchedMesh) return;
    if (mesh.userData.halo || mesh.userData.beacon) return;
    if (!mesh.castShadow && (Array.isArray(mesh.material)
      ? mesh.material.every(material => material.transparent) : mesh.material.transparent)) return;
    const geometry = mesh.geometry;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return;
    const { x, y, z } = geometry.boundingBox.getSize(dimensions);
    if (mesh.castShadow ? Math.min(x, y, z) < 0.22 : Math.max(x, y, z) < 0.35) return;
    visit(mesh);
  });
}

/** A descending giant has hundreds of parts. Sample a few each frame while
 * the ground is still out of reach, without caching a pose or a receiver.
 * `ms`: how long one step may take. */
export function prepareSilhouette(model: THREE.Object3D, ms = 0.6) {
  const pending = new Set<THREE.BufferGeometry>();
  shadowParts(model, mesh => {
    if (!probeCache.has(mesh.geometry)) pending.add(mesh.geometry);
  });
  return () => {
    const until = performance.now() + ms;
    for (const geometry of pending) {
      probesOf(geometry);
      pending.delete(geometry);
      if (performance.now() >= until) break;
    }
    return pending.size === 0;
  };
}

/** Low-poly samples of each solid part, independent of paint and visible pose. */
export class LizardShadow {
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private texture: THREE.CanvasTexture;
  private parts: { mesh: THREE.Mesh; points: THREE.Vector3[]; projected: Point[]; hull: Point[] }[] = [];
  private readonly polygons: Point[][] = [];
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

  /**
   * `repaint`: the body moves its parts (legs, a neck): painted anew this often (ms) as well. At
   * Infinity only when its plane, light or receiver changes (a parked car never again).
   */
  constructor(private model: THREE.Group, public repaint = PAINT_INTERVAL) {
    this.canvas.width = this.canvas.height = TEXTURE_SIZE;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    shadowParts(model, mesh => {
      probesOf(mesh.geometry).forEach(points => {
        this.parts.push({ mesh, points, projected: points.map(() => ({ x: 0, y: 0 })), hull: [] });
      });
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
    light: readonly [number, number, number], offset: THREE.Vector3, yaw: number, opacity = 0.42) {
    this.sin = Math.sin(owner.heading);
    this.cos = Math.cos(owner.heading);
    this.at(owner, receiver.point, receiver.altitude, this.plane);
    this.place(receiver.normal[0], receiver.normal[1], receiver.normal[2], this.n).normalize();
    this.place(light[0], light[1], -light[2], this.sun);
    const alignment = this.n.dot(this.sun);
    if (alignment < GRAZING) { mesh.visible = false; this.lastPaint = null; return; }
    if (Math.abs(this.n.y) > 0.95) this.axisX.set(1, 0, 0).addScaledVector(this.n, -this.n.x).normalize();
    else this.axisX.set(0, 1, 0).cross(this.n).normalize();
    this.axisZ.copy(this.axisX).cross(this.n).normalize();
    const now = performance.now();
    const bounded = Boolean(receiver.shadowBoundary?.length);
    const previous = this.lastPaint;
    if (!previous || now - previous.at >= this.repaint || bounded !== previous.bounded
      || this.plane.distanceToSquared(previous.plane) > 0.18 || this.n.distanceToSquared(previous.normal) > 0.005
      || this.sun.distanceToSquared(previous.sun) > 0.015 || bounded && metersBetween(owner.position, previous.position) > 0.85) {
      const paint = this.paint(alignment, receiver.shadowBoundary, offset, yaw,
        (point, altitude) => this.at(owner, point, altitude, this.atPoint));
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
    material.opacity = opacity * Math.min(1, (alignment - GRAZING) / 0.05);
    mesh.visible = true;
  }

  /** A ring buried in the ground, or a car's far stand-in, is hidden and casts nothing. */
  private shown(object: THREE.Object3D) {
    for (let part: THREE.Object3D | null = object; part && part !== this.model; part = part.parent) {
      if (!part.visible) return false;
    }
    return true;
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

  private paint(alignment: number, boundary: ShadowReceiver['shadowBoundary'], offset: THREE.Vector3, yaw: number,
    at: (point: Position, altitude: number) => THREE.Vector3): ShadowPaint | null {
    this.poolUsed = 0;
    this.matrices.clear();
    // Direct children of the vehicle scene already carry the offset and yaw that draw()
    // applies to the finished shadow. Cache only the local pose, including pitch and roll.
    // Nested models inherit their placement from a parent outside the sampled hierarchy.
    if (this.model.parent instanceof THREE.Scene) {
      const placement = this.basis.makeRotationY(yaw).setPosition(offset);
      this.matrixOf(this.model).premultiply(placement.invert());
    }
    const { plane, n, sun, axisX: x, axisZ: z, point: p } = this;
    const polygons = this.polygons;
    polygons.length = 0;
    for (const { mesh, points, projected, hull } of this.parts) {
      if (!this.shown(mesh)) continue;
      const matrix = this.matrixOf(mesh);
      for (let i = 0; i < points.length; i++) {
        p.copy(points[i]).applyMatrix4(matrix).sub(plane);
        p.addScaledVector(sun, -p.dot(n) / alignment);
        projected[i].x = p.dot(x);
        projected[i].y = p.dot(z);
      }
      silhouette(projected, hull);
      polygons.push(hull);
    }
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
