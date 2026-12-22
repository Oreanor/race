import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { eastNorth } from '../vehicleLayer/geo.ts';

import { FIGHTER_ROLL_AXIS } from '@/game/Fighter';
import { fighterFragments } from '../vehicleLayer/fighterModel.ts';
import { WreckPiece } from '../mech/wreckParts.ts';

type AircraftWreck = {
  group: THREE.Group; at: Position; heading: number; height: number; age: number;
  parts: { mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhongMaterial>; piece: WreckPiece; floor: number }[];
};

const PER_KIND = 48;
const GRAVITY = 9.8;
/**
 * Mesh slot in the debris batch. Jet: two plates, tail pipe, engine lump.
 * Car wrecks reuse plate/pipe/lump and add front/rear body halves (pipe is a wheel).
 * Not PropKind (street furniture) and not facade CITY_PANE.
 */
const DEBRIS_KIND = { plateA: 0, plateB: 1, pipe: 2, lump: 3, carFront: 4, carRear: 5 } as const;
type DebrisKind = (typeof DEBRIS_KIND)[keyof typeof DEBRIS_KIND];
const isPlate = (kind: number) => kind === DEBRIS_KIND.plateA || kind === DEBRIS_KIND.plateB;
/** they lie this long (s), then sink into the ground over SINK_S and are gone */
const LIE_S = 90;
const SINK_S = 3;
/** paint of the jet, its bare metal, and scorched */
const COLORS = ['#8b9299', '#737a81', '#a3a8ad', '#4a4a48', '#2a2725', '#1a1816'].map(c => new THREE.Color(c));
const CAR_SOOT = new THREE.Color(0x252321);

type Piece = {
  kind: DebrisKind; size: number; flat: boolean; lift: number;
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

// Bake uneven soot into the shared meshes so it stays in place as each piece tumbles.
function sootColors(g: THREE.BufferGeometry, shade = 1) {
  const p = g.attributes.position;
  const color = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
  for (let i = 0; i < p.count; i++) {
    const tone = shade * (0.7 + 0.3 * Math.sin(4 * p.getX(i) + 6 * p.getY(i) + 3 * p.getZ(i)));
    color.setXYZ(i, tone, tone, tone);
  }
  g.setAttribute('color', color);
}

// One shared low-poly silhouette per end. The front right wheel flies off separately.
function carChunk(end: 'front' | 'rear' | 'wheel') {
  const parts: THREE.BufferGeometry[] = [];
  function add(g: THREE.BufferGeometry, shade: number, x: number, y: number, z: number) {
    g.translate(x, y, z);
    sootColors(g, shade);
    parts.push(g);
  }
  function wheel(x: number, y: number, z: number) {
    add(new THREE.CylinderGeometry(0.35, 0.35, 0.24, 14).rotateZ(Math.PI / 2), 0.24, x, y, z);
    add(new THREE.CylinderGeometry(0.2, 0.2, 0.26, 12).rotateZ(Math.PI / 2), 0.52, x, y, z);
  }
  if (end === 'wheel') wheel(0, 0, 0);
  else {
    const sign = end === 'front' ? 1 : -1;
    add(new THREE.BoxGeometry(1.75, 0.62, 1.94, 3, 1, 2), 1, 0, -0.07, 0);
    add(new THREE.BoxGeometry(1.78, 0.18, 0.18, 3), 0.48, 0, -0.24, sign * 0.96);
    add(new THREE.BoxGeometry(1.52, 0.34, 0.86, 3, 1, 2).rotateX(-sign * 0.22).rotateZ(sign * 0.15), 0.62, sign * 0.06, 0.33, -sign * 0.4);
    // Buckle the panels together, pulling the torn edge further inward.
    for (const part of parts) {
      const p = part.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const fold = Math.sin(5 * x + 3 * z);
        const tear = Math.max(0, -sign * z);
        p.setXYZ(i, x * (1 - 0.12 * tear), y + 0.09 * fold + 0.14 * sign * x * tear,
          z + sign * tear * (0.35 - 0.3 * Math.abs(x) + 0.1 * fold));
      }
      part.computeVertexNormals();
    }
    wheel(0.83, -0.38, sign * 0.3);
    if (end === 'rear') wheel(-0.83, -0.38, -0.3);
  }
  return mergeGeometries(parts)!;
}

export class JetDebris {
  private meshes: THREE.InstancedMesh[];
  private pieces: Piece[] = [];
  private anchor: Position | null = null;
  private material: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  private matrix = new THREE.Matrix4();
  private turn = new THREE.Quaternion();
  private spinStep = new THREE.Quaternion();
  private headingQ = new THREE.Quaternion();
  private local = new THREE.Vector3();
  private up = new THREE.Vector3();
  private static readonly Y = new THREE.Vector3(0, 1, 0);

  private aircraft: AircraftWreck[] = [];
  private density = 1;

  /** More of the same decorative flecks. 1 keeps Medium. */
  setDensity(scale: number) {
    this.density = Number.isFinite(scale) && scale > 0 ? scale : 1;
  }

  constructor(private scene: THREE.Scene, cars = false) {
    this.material = cars
      ? new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ metalness: 0.45, roughness: 0.55, side: THREE.DoubleSide });
    // The main airframe comes from its own geometry. Only the small skin fragments are instanced.
    const geometries = cars
      ? [plateGeometry(5), plateGeometry(7), carChunk('wheel'), lumpGeometry(), carChunk('front'), carChunk('rear')]
      : [plateGeometry(5), plateGeometry(7)];
    this.meshes = geometries.map(geometry => {
      if (cars && !geometry.hasAttribute('color')) sootColors(geometry);
      const mesh = new THREE.InstancedMesh(geometry, this.material, PER_KIND);
      mesh.count = 0;
      // hidden while empty: three still binds the program and uploads the uniforms of a zero-count batch
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.setColorAt(0, cars ? CAR_SOOT : COLORS[0]);
      scene.add(mesh);
      return mesh;
    });
  }

  get active() { return this.pieces.length > 0 || this.aircraft.length > 0; }

  /** Break the actual skin while the plane still has its bank and pitch. The heavy sections
   * keep more forward speed, the wings peel sideways. A wall redirects the impulse. */
  burst(at: Position, height: number, heading: number, speed: number, wall?: [number, number],
    model?: THREE.Object3D, pitch = 0, roll = 0, ground = height) {
    if (!this.active) this.anchor = [...at];
    const origin = eastNorth(this.anchor!, at);
    // Keep 40% of impact speed through 80 m/s, then 9% of the excess.
    // Fast dives still throw the wreck farther without sending it several blocks away.
    const impact = Math.abs(speed);
    const carry = Math.min(impact, 80) * 0.4 + Math.max(0, impact - 80) * 0.09;
    const spread = 1 + carry / 22;
    let fe = Math.sin(heading), fn = Math.cos(heading);
    // off a wall: what went along it keeps going, what went into it comes back a little
    const we = wall?.[0] ?? 0, wn = wall?.[1] ?? 0;
    const into = Math.min(0, fe * we + fn * wn);
    if (wall) { fe -= 1.3 * into * we; fn -= 1.3 * into * wn; }
    /** a direction (or an offset) turned back out of the wall's face */
    const outOfWall = (e: number, n: number): [number, number] => {
      const d = e * we + n * wn;
      return d < 0 ? [e - 2 * d * we, n - 2 * d * wn] : [e, n];
    };
    const segments = model ? fighterFragments(model) : [];
    if (segments.length) {
      const group = new THREE.Group();
      const wreck: AircraftWreck = { group, at: [...at], height, heading, age: 0, parts: [] };
      const bank = new THREE.Quaternion().setFromEuler(new THREE.Euler(-pitch, 0, roll, 'YXZ'));
      const centre = new THREE.Vector3(0, FIGHTER_ROLL_AXIS, 0);
      const sin = Math.sin(heading), cos = Math.cos(heading);
      for (const mesh of segments) {
        const side = mesh.name === 'fighter-wing-left' ? 1 : mesh.name === 'fighter-wing-right' ? -1 : 0;
        const nose = mesh.name === 'fighter-nose';
        mesh.quaternion.copy(bank);
        mesh.position.copy(centre).applyQuaternion(bank).negate().add(centre);
        group.add(mesh);
        const across = spread * (side ? side * rand(3.2, 5.2) : rand(-1.6, 1.6));
        const ahead = carry * (side ? rand(0.35, 0.55) : nose ? 0.85 : 0.46);
        const out = spread * (nose ? 2 : side ? 0 : -2);
        // Reflect the separation impulse before adding drift so the nose cannot cancel its rebound.
        const [de, dn] = outOfWall(-across * cos + out * sin, across * sin + out * cos);
        const e = fe * ahead + de, n = fn * ahead + dn;
        const velocity = new THREE.Vector3(n * sin - e * cos, rand(2.4, side ? 5 : 3.4), n * cos + e * sin);
        const rest = new THREE.Quaternion().setFromEuler(new THREE.Euler(side ? 0 : rand(-0.06, 0.06),
          side ? side * rand(0.2, 0.84) : rand(-0.36, 0.36), side ? side * 0.04 : rand(-0.18, 0.18), 'YXZ'));
        // An inverted plane stays on its back. Never turn a full somersault to reach the ground.
        if (Math.cos(roll) < 0) rest.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI));
        const turn = rest.multiply(bank.clone().invert());
        const piece = new WreckPiece(mesh, group, new THREE.Vector3(), 0, velocity, turn, ground - height);
        if (wall) {
          const p = piece.pivot.position;
          const depth = (p.z * sin - p.x * cos) * we + (p.z * cos + p.x * sin) * wn;
          const back = Math.max(0, 2.5 - depth);
          piece.frame.position.set(back * (wn * sin - we * cos), 0, back * (wn * cos + we * sin));
        }
        wreck.parts.push({ mesh, piece, floor: ground });
      }
      this.scene.add(group);
      this.aircraft.push(wreck);
      if (this.aircraft.length > 4) this.removeWreck(this.aircraft.shift()!);
    }
    // A few light flecks of skin, subordinate to the four recognisable parts.
    for (let i = 0; i < Math.round(10 * this.density); i++) {
      const kind = i % 2 as DebrisKind;
      const size = rand(0.24, 0.82), a = Math.random() * Math.PI * 2;
      const [de, dn] = outOfWall(Math.cos(a) * 6 * spread + fe * carry * 0.63, Math.sin(a) * 6 * spread + fn * carry * 0.63);
      this.recycle(kind);
      this.pieces.push({
        kind, size, flat: true, lift: 0.065,
        e: origin.east + we, n: origin.north + wn, u: height + rand(0.4, 1.8),
        ve: de, vn: dn, vu: rand(2, 6), q: new THREE.Quaternion().setFromAxisAngle(JetDebris.Y, a),
        axis: new THREE.Vector3(rand(-1, 1), rand(-1, 1), rand(-1, 1)).normalize(), spin: rand(0.8, 2.8),
        scale: new THREE.Vector3(size, 0.55, size), color: COLORS[Math.floor(Math.random() * COLORS.length)],
        drag: 0.8, resting: false, age: 0,
        ground: null, groundE: Infinity, groundN: Infinity, groundAge: 0, smoke: 0, puffAt: 0,
      });
    }
  }

  private removeWreck(wreck: AircraftWreck) {
    for (const { piece, mesh } of wreck.parts) {
      piece.putOut();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    wreck.group.removeFromParent();
  }

  private recycle(kind: DebrisKind) {
    if (this.pieces.filter(p => p.kind === kind).length >= PER_KIND) {
      this.pieces.splice(this.pieces.findIndex(p => p.kind === kind), 1);
    }
  }

  /** Cars collapse locally. Keep nearby wrecks in the same instanced batches. */
  burstCar(at: Position, ground: number, heading: number, paint: string, drift: { east: number; north: number }) {
    if (!this.pieces.length) this.anchor = [...at];
    const origin = eastNorth(this.anchor!, at);
    const large = Math.random() < 0.5 ? 2 : 3;
    const small = Math.round((Math.random() < 0.5 ? 2 : 3) * this.density);
    for (let i = 0; i < large + small; i++) {
      const big = i < large;
      const index = big ? i : i - large;
      const a = heading + (big ? [0, Math.PI, -Math.PI / 2][index] : Math.PI / 2 + index * 2 * Math.PI / small) + rand(-0.25, 0.25);
      const kind = (big ? [DEBRIS_KIND.carFront, DEBRIS_KIND.carRear, DEBRIS_KIND.plateA] : [DEBRIS_KIND.pipe, DEBRIS_KIND.plateB, DEBRIS_KIND.plateB])[big ? index : index % 3];
      const flat = isPlate(kind);
      const size = kind >= DEBRIS_KIND.carFront ? 2 : kind === DEBRIS_KIND.pipe ? 0.7 : big ? 1.45 : rand(0.35, 0.65);
      // Clear the flash, then settle 3–4 m from the car including the bounce.
      const out = big ? rand(2.28, 2.55) : rand(2.5, 2.68);
      const e = Math.sin(a), n = Math.cos(a);
      this.recycle(kind);
      this.pieces.push({
        kind, size, flat, lift: flat ? 0.06 : kind === DEBRIS_KIND.pipe ? 0.35 : 0.74,
        e: origin.east + e * 0.45, n: origin.north + n * 0.45, u: ground + rand(0.8, 1.1),
        ve: e * out + drift.east, vn: n * out + drift.north, vu: big ? rand(4.4, 5.2) : rand(5.2, 6),
        q: new THREE.Quaternion().setFromAxisAngle(JetDebris.Y, -heading),
        axis: new THREE.Vector3(n, rand(-0.5, 0.5), e).normalize(), spin: big ? rand(0.5, 1.05) : rand(1.2, 2.8),
        scale: flat ? new THREE.Vector3(size, 1, size) : new THREE.Vector3(1, 1, 1),
        color: kind === DEBRIS_KIND.pipe ? CAR_SOOT.clone() : new THREE.Color(paint),
        drag: 0.45, resting: false, age: 0,
        ground: null, groundE: Infinity, groundN: Infinity, groundAge: 0,
        smoke: big ? rand(2, 4) : 0, puffAt: 0,
      });
    }
  }

  clear() {
    for (const wreck of this.aircraft) this.removeWreck(wreck);
    this.aircraft.length = 0;
    this.pieces = [];
    for (const mesh of this.meshes) { mesh.count = 0; mesh.visible = false; }
  }

  /**
   * Fly, tumble, bounce and settle; then draw in the layer's frame (`here`, `heading`, `altitude`
   * the layer's own). `groundAt`: the ground (or a roof) under a spot. `smoke`: a puff of black smoke
   * from a burning piece (in metres from `here`, u relative to `altitude`).
   */
  update(now: number, dt: number, here: Position, heading: number, altitude: number,
    groundAt: (position: Position, from: number) => number | null, smoke: (e: number, n: number, u: number, flame?: number) => void) {
    if (!this.anchor || !this.active) return;
    const anchor = this.anchor;
    const o = eastNorth(here, anchor);
    const sin = Math.sin(heading), cos = Math.cos(heading);
    for (let i = this.aircraft.length - 1; i >= 0; i--) {
      const wreck = this.aircraft[i];
      wreck.age += dt;
      const { group, height, age } = wreck;
      if (age > LIE_S + SINK_S) {
        this.removeWreck(wreck);
        this.aircraft.splice(i, 1);
        continue;
      }
      const d = eastNorth(here, wreck.at);
      const sink = Math.max(0, age - LIE_S) / SINK_S;
      group.position.set(d.north * sin - d.east * cos, height - altitude - 5 * sink, d.north * cos + d.east * sin);
      group.rotation.y = heading - wreck.heading;
      for (const part of wreck.parts) {
        const { piece, mesh } = part;
        if (age < 6) {
          this.local.copy(piece.pivot.position).add(piece.frame.position).applyQuaternion(group.quaternion);
          const at = offsetPosition(wreck.at, this.local.z * sin - this.local.x * cos, this.local.z * cos + this.local.x * sin);
          part.floor = groundAt(at, height + this.local.y + 1) ?? part.floor;
          piece.pose(age, part.floor - height);
          piece.burn(this.scene, age, p => smoke(p.z * sin - p.x * cos, p.z * cos + p.x * sin, p.y));
          mesh.material.color.setScalar(1 - 0.81 * THREE.MathUtils.smoothstep(age, 0, 3.2));
        }
      }
    }
    this.headingQ.setFromAxisAngle(JetDebris.Y, heading);
    const counts = this.meshes.map(() => 0);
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
        if (this.material.vertexColors && !p.flat && p.ground != null && p.u - p.ground < 1.7) {
          // Project the rotating tyre or body onto the ground so it rests on its lowest point.
          const vertices = this.meshes[p.kind].geometry.attributes.position;
          this.spinStep.copy(p.q).invert();
          this.up.set(0, -1, 0).applyQuaternion(this.spinStep);
          p.lift = 0;
          for (let j = 0; j < vertices.count; j++) {
            p.lift = Math.max(p.lift, this.local.fromBufferAttribute(vertices, j).dot(this.up));
          }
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
      if (this.material.vertexColors && p.age < 5) p.color.lerp(CAR_SOOT, 1 - Math.exp(-1.6 * dt));
      if (p.smoke > 0) {
        p.smoke -= dt;
        if (now >= p.puffAt) {
          p.puffAt = now + (p.resting ? 65 : 22);
          smoke(o.east + p.e, o.north + p.n, p.u - altitude + (p.resting ? 0.3 : 0), Math.min(1, p.smoke - 0.4));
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
    this.clear();
    for (const mesh of this.meshes) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.material.dispose();
  }
}
