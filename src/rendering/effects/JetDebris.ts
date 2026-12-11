import * as THREE from 'three';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { eastNorth } from '../vehicleLayer/geo.ts';

/**
 * A shot-down jet going into the ground: it bursts into pieces of metal — skin torn off in
 * plates, a length of tail pipe, lumps of engine — that fly out, tumble, bounce and lie where
 * they come to rest. The big ones trail black smoke on the way. Drawn as four instanced meshes
 * in the vehicle layer's local frame; positions kept in metres round an anchor, like WorldParticles.
 */

const PER_KIND = 28;
const GRAVITY = 9.8;
/** they lie this long (s), then sink into the ground over SINK_S and are gone */
const LIE_S = 90;
const SINK_S = 3;
/** paint of the jet, its bare metal, and scorched */
const COLORS = ['#8b9299', '#737a81', '#a3a8ad', '#4a4a48', '#2a2725', '#1a1816'].map(c => new THREE.Color(c));

type Piece = {
  kind: number; size: number; flat: boolean; lift: number;
  e: number; n: number; u: number;
  ve: number; vn: number; vu: number;
  q: THREE.Quaternion; axis: THREE.Vector3; spin: number; scale: THREE.Vector3; color: THREE.Color;
  drag: number; resting: boolean; age: number;
  ground: number | null; groundE: number; groundN: number; groundAge: number;
  smoke: number; puffAt: number;
};

const rand = (a: number, b: number) => a + Math.random() * (b - a);

/** A torn plate of skin, a metre across, 6 cm thick, lying flat (thickness along y). */
function plateGeometry(corners: number) {
  const shape = new THREE.Shape();
  for (let i = 0; i < corners; i++) {
    const a = (i / corners) * Math.PI * 2 + rand(-0.25, 0.25);
    const r = 0.5 * rand(0.55, 1.1);
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: false });
  geometry.translate(0, 0, -0.03);
  geometry.rotateX(-Math.PI / 2);
  // a little bent, like skin torn off a curved body
  const p = geometry.attributes.position;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + 0.18 * p.getX(i) * p.getX(i) - 0.06 * p.getZ(i));
  geometry.computeVertexNormals();
  return geometry;
}

/** A crumpled lump of engine. */
function lumpGeometry() {
  const geometry = new THREE.IcosahedronGeometry(0.5, 0);
  const p = geometry.attributes.position;
  const moved = new Map<string, [number, number, number]>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let k = moved.get(key);
    if (!k) moved.set(key, k = [rand(0.7, 1.15), rand(0.55, 0.9), rand(0.7, 1.15)]);
    p.setXYZ(i, p.getX(i) * k[0], p.getY(i) * k[1], p.getZ(i) * k[2]);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export class JetDebris {
  private meshes: THREE.InstancedMesh[];
  private pieces: Piece[] = [];
  private anchor: Position | null = null;
  private material: THREE.MeshStandardMaterial;
  private matrix = new THREE.Matrix4();
  private turn = new THREE.Quaternion();
  private spinStep = new THREE.Quaternion();
  private headingQ = new THREE.Quaternion();
  private local = new THREE.Vector3();
  private up = new THREE.Vector3();
  private static readonly Y = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene) {
    this.material = new THREE.MeshStandardMaterial({ color: '#ffffff', metalness: 0.45, roughness: 0.55, side: THREE.DoubleSide });
    // two plates of skin, a length of tail pipe, a lump of engine
    const geometries = [plateGeometry(5), plateGeometry(7), new THREE.CylinderGeometry(0.42, 0.5, 1.1, 10, 1, true), lumpGeometry()];
    this.meshes = geometries.map(geometry => {
      const mesh = new THREE.InstancedMesh(geometry, this.material, PER_KIND);
      mesh.count = 0;
      // hidden while empty: three still binds the program and uploads the uniforms of a zero-count batch
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.setColorAt(0, COLORS[0]);
      scene.add(mesh);
      return mesh;
    });
  }

  get active() { return this.pieces.length > 0; }

  /**
   * The jet goes in at `at`, `ground` (m) the ground there, flying along `heading` at `speed` m/s:
   * forty-odd pieces fly out, the most of them on along its way.
   */
  burst(at: Position, ground: number, heading: number, speed: number) {
    this.clear();
    this.anchor = [...at];
    const carry = Math.min(48, speed * 0.48);
    const fe = Math.sin(heading), fn = Math.cos(heading);
    const counts = [12, 12, 2, 4];
    const spawn = (kind: number, big: boolean) => {
      const flat = kind < 2;
      const size = big ? rand(3, 5.5) : flat ? rand(0.8, 2.2) : kind === 2 ? rand(1.7, 2.5) : rand(1.15, 2.1);
      const a = Math.random() * Math.PI * 2;
      // The larger panels still flutter, but have enough speed to clear the wreck.
      const out = big ? rand(12, 23) : rand(18, 36) / Math.sqrt(size);
      const ahead = carry * rand(0.3, 1) / (big ? 1.4 : 1);
      const scale = flat
        ? new THREE.Vector3(size * rand(0.8, 1.3), big ? 1.2 : 0.8, size * rand(0.7, 1.2))
        : new THREE.Vector3(size, size, size);
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rand(0, 6.3), rand(0, 6.3), rand(0, 6.3)));
      const lift = flat ? 0.05 * scale.y : kind === 2 ? 0.46 * size : 0.3 * size;
      this.pieces.push({
        kind, size, flat, lift,
        e: rand(-1.5, 1.5) + fe * 2, n: rand(-1.5, 1.5) + fn * 2, u: ground + lift + rand(0.4, 1.8),
        ve: Math.cos(a) * out + fe * ahead, vn: Math.sin(a) * out + fn * ahead, vu: big ? rand(10, 18) : rand(12, 23),
        q, axis: new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(), spin: rand(3, 11) / Math.sqrt(size),
        scale, color: COLORS[kind === 3 || Math.random() < 0.3 ? 3 + Math.floor(Math.random() * 3) : Math.floor(Math.random() * 3)],
        drag: flat ? (big ? 0.55 : 0.3) : 0.08, resting: false, age: 0,
        ground: null, groundE: Infinity, groundN: Infinity, groundAge: 0,
        smoke: big || kind === 3 ? rand(4, 8) : 0, puffAt: 0,
      });
    };
    for (let kind = 0; kind < counts.length; kind++) for (let i = 0; i < counts[kind]; i++) spawn(kind, false);
    // a wing, a fin and a stabiliser, whole or near enough
    for (let i = 0; i < 3; i++) spawn(i % 2, true);
    for (let i = 0; i < 10; i++) spawn(Math.floor(Math.random() * 2), false);
  }

  clear() {
    this.pieces = [];
    for (const mesh of this.meshes) { mesh.count = 0; mesh.visible = false; }
  }

  /**
   * Fly, tumble, bounce and settle; then draw in the layer's frame (`here`, `heading`, `altitude`
   * the layer's own). `groundAt`: the ground (or a roof) under a spot. `smoke`: a puff of black smoke
   * from a burning piece (in metres from `here`, u relative to `altitude`).
   */
  update(now: number, dt: number, here: Position, heading: number, altitude: number,
    groundAt: (position: Position, from: number) => number | null, smoke: (e: number, n: number, u: number) => void) {
    if (!this.anchor || !this.pieces.length) return;
    const anchor = this.anchor;
    const o = eastNorth(here, anchor);
    const sin = Math.sin(heading), cos = Math.cos(heading);
    this.headingQ.setFromAxisAngle(JetDebris.Y, heading);
    const counts = [0, 0, 0, 0];
    const kept: Piece[] = [];
    for (const p of this.pieces) {
      p.age += dt;
      if (p.age > LIE_S + SINK_S) continue;
      kept.push(p);
      if (!p.resting) {
        const k = Math.exp(-p.drag * dt);
        p.ve *= k; p.vn *= k; p.vu = p.vu * Math.exp(-p.drag * 0.4 * dt) - GRAVITY * dt;
        p.e += p.ve * dt; p.n += p.vn * dt; p.u += p.vu * dt;
        this.spinStep.setFromAxisAngle(p.axis, p.spin * dt);
        p.q.premultiply(this.spinStep);
        p.groundAge += dt;
        if (p.ground == null || p.groundAge > 0.25 || Math.hypot(p.e - p.groundE, p.n - p.groundN) > 1.5) {
          const g = groundAt(offsetPosition(anchor, p.e, p.n), p.u + 1);
          if (g != null) p.ground = g;
          p.groundE = p.e; p.groundN = p.n; p.groundAge = 0;
        }
        const floor = (p.ground ?? -Infinity) + p.lift;
        if (p.u < floor) {
          p.u = floor;
          if (p.vu < -2.5) {
            // a bounce: up less each time, slowed along the ground, the spin knocked out of it
            p.vu = -p.vu * (p.flat ? 0.18 : 0.32);
            p.ve *= 0.55; p.vn *= 0.55; p.spin *= 0.5;
          } else {
            // sliding to a stop, settling flat
            p.vu = 0;
            const f = Math.exp(-6 * dt);
            p.ve *= f; p.vn *= f; p.spin *= f;
            if (p.flat) this.settle(p, dt);
            if (Math.hypot(p.ve, p.vn) < 0.3) p.resting = true;
          }
        }
      }
      if (p.smoke > 0) {
        p.smoke -= dt;
        if (now >= p.puffAt) {
          p.puffAt = now + (p.resting ? 160 : 55);
          smoke(o.east + p.e, o.north + p.n, p.u - altitude + (p.resting ? 0.3 : 0));
        }
      }
      const sink = Math.max(0, p.age - LIE_S) / SINK_S;
      const e = o.east + p.e, n = o.north + p.n;
      this.local.set(n * sin - e * cos, p.u - altitude - sink * (p.lift + 0.6 * p.size), n * cos + e * sin);
      this.turn.multiplyQuaternions(this.headingQ, p.q);
      this.matrix.compose(this.local, this.turn, p.scale);
      const mesh = this.meshes[p.kind];
      const i = counts[p.kind]++;
      if (i >= PER_KIND) continue;
      mesh.setMatrixAt(i, this.matrix);
      mesh.setColorAt(i, p.color);
    }
    this.pieces = kept;
    this.meshes.forEach((mesh, kind) => {
      mesh.count = Math.min(PER_KIND, counts[kind]);
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
  }

  /** a plate on the ground turns over onto its face or its back, whichever is nearer */
  private settle(p: Piece, dt: number) {
    this.up.set(0, 1, 0).applyQuaternion(p.q);
    const goal = this.up.y >= 0 ? JetDebris.Y : this.local.set(0, -1, 0);
    this.turn.setFromUnitVectors(this.up, goal);
    this.spinStep.identity().slerp(this.turn, Math.min(1, dt * 8));
    p.q.premultiply(this.spinStep);
  }

  dispose() {
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.material.dispose();
  }
}
