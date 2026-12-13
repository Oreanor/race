import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FLORA_MODELS, type FloraModel } from '../tiles/flora.ts';

// Shared indexed plant meshes. Rounded lobes carry the silhouette at every distance.
// Meters, base at y = 0, up +Y. Each vertex
// carries `aPart` (0 bark, 1 leaf) and `aShade` (0 → 1 up the foliage) so one
// shader colours every species, drops the leaves in winter and sways the crowns.
// Species differ by colour and proportions per instance (tiles/flora).

type V = THREE.Vector3;
/** which shape of a tree: by the car, down the street, or its far stand-in */
type Detail = 'close' | 'normal' | 'far';
/** (far) limbs thinner than this at their foot are left out (m) */
const FAR_LIMB = 0.14;
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = v(0, 1, 0);

class Shape {
  private parts: { g: THREE.BufferGeometry; leaf: boolean; tone: number }[] = [];
  private s: number;
  /** trunks and branches bend (the far stand-ins keep a straight post) */
  supple = true;
  /** which bark of public/textures/bark.webp the trunk wears: 0 furrowed, 1 birch, 2 palm */
  bark = 0;
  private close: boolean;
  private far: boolean;
  /** (far) the first stem is the trunk: put up as a post in build(), reaching into the crown */
  private trunk?: { a: V; b: V; r: number };
  private limbsKept = 0;
  constructor(seed: number, detail: Detail = 'normal') {
    this.s = seed >>> 0 || 1;
    this.close = detail === 'close';
    this.far = detail === 'far';
    if (this.far) this.supple = false;
  }
  /** deterministic 0..1 */
  rnd() { this.s = (Math.imul(this.s, 1664525) + 1013904223) >>> 0; return this.s / 4294967296; }
  /** deterministic -1..1 */
  j() { return this.rnd() * 2 - 1; }

  private add(g: THREE.BufferGeometry, leaf: boolean, tone = 0) {
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    // Keep shared vertices through the merge, including across all instances of this model.
    if (!g.index) g.setIndex(Array.from({ length: g.getAttribute('position').count }, (_, i) => i));
    this.parts.push({ g, leaf, tone });
  }

  /** A tapered branch or trunk piece from a to b: a long one bows a little, as no branch grows straight. */
  limb(a: V, b: V, r0: number, r1: number, sides = 5) {
    const length = a.distanceTo(b);
    if (length < 1e-4) return;
    if (this.far) {
      // far off a twig is under a pixel; the main limbs of a wide tree still show under its crown
      if (r0 < FAR_LIMB) return;
      this.limbsKept++;
      this.piece(a, b, r0, r1, 3);
      return;
    }
    if (this.supple && this.close && length > 1.2) {
      const dir = b.clone().sub(a).normalize();
      const across = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) > 0.9 ? v(1, 0, 0) : UP).normalize();
      // which way: the same for the same branch every time (no dice: the crowns keep their places)
      const way = Math.sin(a.x * 12.9898 + a.z * 78.233 + b.y * 37.719) > 0 ? 1 : -1;
      const mid = a.clone().lerp(b, 0.5).addScaledVector(across, way * length * 0.07).addScaledVector(UP, length * 0.03);
      this.tube([a, mid, b], [r0, (r0 + r1) / 2, r1], sides);
      return;
    }
    this.piece(a, b, r0, r1, sides);
  }

  /** one straight piece of a trunk or branch */
  private piece(a: V, b: V, r0: number, r1: number, sides: number) {
    const length = a.distanceTo(b);
    // each piece reaches a little past both its ends, so at a bend the next piece overlaps
    // it: butted end to end, the outside of an elbow opened a wedge you could see through
    const back = r0 * 0.6, ahead = r1 * 0.6;
    const g = new THREE.CylinderGeometry(r1, r0, length + back + ahead, sides, 1, true);
    g.translate(0, (length + ahead - back) / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize()));
    g.translate(a.x, a.y, a.z);
    this.add(g, false);
    // a piece standing on the ground gets a bottom: a felled tree shows its trunk's foot
    if (a.y < 0.05) {
      const dir = b.clone().sub(a).normalize();
      const cap = new THREE.CircleGeometry(r0, sides);
      cap.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.clone().negate()));
      const foot = a.clone().addScaledVector(dir, -back);
      cap.translate(foot.x, foot.y, foot.z);
      this.add(cap, false);
    }
  }

  /** A trunk or branch through several points, radius per point. */
  stem(points: V[], radii: number[], sides = 6) {
    if (this.far) {
      const a = points[0], b = points[points.length - 1];
      if (!this.trunk) this.trunk = { a, b, r: radii[0] };
      else this.limb(a, b, radii[0], radii[radii.length - 1]);
      return;
    }
    if (this.supple && points.length > 2) this.tube(points, radii, sides);
    else for (let i = 0; i + 1 < points.length; i++) this.limb(points[i], points[i + 1], radii[i], radii[i + 1], sides);
  }

  /**
   * One tube bending smoothly through the points (a curve through them, a few rings to a
   * span), round to the light. Straight pieces butted at the points were what a trunk was:
   * a broken stick, with a facet's edge down every side.
   */
  private tube(points: V[], radii: number[], sides: number) {
    const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
    // down the street a trunk keeps its curve; a branch there is a few pixels wide, one ring a span
    const spans = points.length - 1, per = this.close ? 4 : sides >= 6 ? 2 : 1, rings = spans * per + 1;
    const positions: number[] = [], normals: number[] = [], index: number[] = [];
    const at = new THREE.Vector3(), tangent = new THREE.Vector3(), before = new THREE.Vector3();
    const normal = new THREE.Vector3(), binormal = new THREE.Vector3(), turn = new THREE.Quaternion(), radial = new THREE.Vector3();
    for (let j = 0; j < rings; j++) {
      const t = j / (rings - 1), k = Math.min(spans - 1, Math.floor(t * spans)), f = t * spans - k;
      const r = radii[k] + (radii[k + 1] - radii[k]) * f;
      curve.getPoint(t, at);
      curve.getTangent(t, tangent);
      if (j === 0) normal.crossVectors(tangent, Math.abs(tangent.y) > 0.9 ? v(1, 0, 0) : UP).normalize();
      else normal.applyQuaternion(turn.setFromUnitVectors(before, tangent)).normalize();
      before.copy(tangent);
      binormal.crossVectors(tangent, normal);
      // a little past both ends, into whatever it grows from and under what it carries
      if (j === 0) at.addScaledVector(tangent, -r * 0.6);
      if (j === rings - 1) at.addScaledVector(tangent, r * 0.6);
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * Math.PI * 2;
        radial.copy(normal).multiplyScalar(Math.cos(a)).addScaledVector(binormal, Math.sin(a));
        positions.push(at.x + radial.x * r, at.y + radial.y * r, at.z + radial.z * r);
        normals.push(radial.x, radial.y, radial.z);
      }
    }
    for (let j = 0; j + 1 < rings; j++) {
      for (let i = 0; i < sides; i++) {
        const a = j * sides + i, b = j * sides + (i + 1) % sides, c = a + sides, d = b + sides;
        index.push(a, b, c, b, d, c);
      }
    }
    // standing on the ground it gets a bottom: a felled tree shows its trunk's foot
    if (points[0].y < 0.05) {
      const base = positions.length / 3;
      curve.getTangent(0, tangent);
      for (let i = 0; i < sides; i++) {
        positions.push(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]);
        normals.push(-tangent.x, -tangent.y, -tangent.z);
      }
      for (let i = 1; i + 1 < sides; i++) index.push(base, base + i + 1, base + i);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setIndex(index);
    this.add(g, false);
  }

  /** Staggered latitude rings round the outline without doubling up at seams or poles.
   * One random phase per lobe keeps the branch layout identical at every detail level. */
  blob(c: V, rx: number, ry: number, rz: number, centre: V = c, lump = 0.22, sides = this.close ? 9 : 5, rings = this.close ? 5 : this.far ? 2 : 3) {
    const phase = this.rnd() * Math.PI * 2;
    const positions: number[] = [], normals: number[] = [], index: number[] = [];
    const n = new THREE.Vector3(), radial = new THREE.Vector3();
    const vertex = (x: number, y: number, z: number, k: number) => {
      const px = c.x + rx * x * k, py = c.y + ry * y * k, pz = c.z + rz * z * k;
      positions.push(px, py, pz);
      radial.set(x / rx, y / ry, z / rz).normalize();
      n.set(px - centre.x, py - centre.y, pz - centre.z).normalize().lerp(radial, 0.68).normalize();
      normals.push(n.x, n.y, n.z);
    };
    vertex(0, -1, 0, 1);
    for (let i = 0; i < rings; i++) {
      const lat = Math.PI * ((i + 1) / (rings + 1) - 0.5);
      const y = Math.sin(lat), r = Math.cos(lat);
      for (let j = 0; j < sides; j++) {
        const a = phase + (j + i * 0.5) * Math.PI * 2 / sides;
        const wave = Math.sin(3 * a + y * 2 + phase) + 0.5 * Math.cos(5 * a - y * 3);
        vertex(r * Math.cos(a), y, r * Math.sin(a), 1 + lump * 0.3 * wave);
        const p = 1 + i * sides + j, q = 1 + i * sides + (j + 1) % sides;
        if (!i) index.push(0, p, q);
        if (i + 1 === rings) index.push(p, 1 + rings * sides, q);
        else index.push(p, p + sides, q, q, p + sides, q + sides);
      }
    }
    vertex(0, 1, 0, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setIndex(index);
    this.add(g, true);
  }

  /** Cypress: one tapered, slightly wavy crown. */
  spindle(y0: number, y1: number, r: number, sides = this.close ? 10 : 6, rings = this.close ? 10 : 6) {
    const a0 = this.rnd() * 6.283, b0 = this.rnd() * 6.283;
    const A = 0.32, B = 1.05, peak = Math.pow(A / (A + B), A) * Math.pow(B / (A + B), B);
    /** the body's radius at height t (0..1) towards angle a, and its axis there */
    const radius = (t: number, a: number) => r * Math.pow(t, A) * Math.pow(1 - t, B) / peak * (1 + 0.08 * Math.sin(t * 9 + a0 + a * 2) + 0.05 * Math.sin(t * 19 + a * 3 + b0));
    const axis = (t: number) => v(0.1 * r * Math.sin(t * 3.1 + a0), y0 + (y1 - y0) * t, 0.1 * r * Math.sin(t * 2.3 + b0));
    const positions: number[] = [], normals: number[] = [], index: number[] = [];
    for (let i = 0; i <= rings; i++) {
      // (rings closer together towards the blunt foot, where the outline turns fastest)
      const t = Math.pow(i / rings, 1.6), c = axis(t);
      for (let j = 0; j < sides; j++) {
        const a = (j + (i % 2) * 0.5) / sides * Math.PI * 2, q = radius(t, a) * (1 + this.j() * 0.035);
        positions.push(c.x + Math.cos(a) * q, c.y, c.z + Math.sin(a) * q);
        const up = i === 0 ? -1.2 : 0.3;
        const l = Math.hypot(1, up);
        normals.push(Math.cos(a) / l, up / l, Math.sin(a) / l);
      }
    }
    for (let i = 0; i < rings; i++) for (let j = 0; j < sides; j++) {
      const p = i * sides + j, q = i * sides + (j + 1) % sides, u = p + sides, w = q + sides;
      // (the first and last rings are points: one triangle each side there)
      if (i % 2) { index.push(p, w, q); if (i + 1 < rings) index.push(p, u, w); }
      else { if (i > 0) index.push(p, u, q); if (i + 1 < rings) index.push(q, u, w); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setIndex(index);
    this.add(g, true);
  }

  /** A conifer tier: a cone with a ragged, drooping rim. */
  tier(c: V, r: number, h: number, sides = 7) {
    const g = new THREE.ConeGeometry(r, h, this.close ? sides * 2 : this.far ? Math.min(5, sides) : sides, 1, false);
    const pos = g.getAttribute('position');
    const salt = this.rnd() * 1000;
    const tip = v(this.j() * r * 0.08, 0, this.j() * r * 0.08);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      if (y > h / 2 - 1e-4) { pos.setXYZ(i, x + tip.x, y, z + tip.z); continue; }
      const a = Math.atan2(z, x);
      const hsh = Math.sin(Math.round(a * 100) * 12.9898 + salt) * 43758.5453;
      const k = 1 + 0.16 * ((hsh - Math.floor(hsh)) - 0.5) * 2;
      // rim points sag a little, like heavy branch tips
      pos.setXYZ(i, x * k, y - (k - 0.84) * h * 0.18, z * k);
    }
    g.computeVertexNormals();
    g.translate(c.x, c.y + h / 2, c.z);
    this.add(g, true);
  }

  /** Free triangles, seen from both sides (fronds, blades, fins). */
  fins(tris: V[][], leaf: boolean) {
    // (far: a rainforest giant's buttresses are at its foot, under the crown)
    if (this.far && !leaf) return;
    const p: number[] = [], n: number[] = [];
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), f = new THREE.Vector3();
    for (const [a, b, c] of tris) {
      f.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a)).normalize();
      for (const q of [a, b, c]) { p.push(q.x, q.y, q.z); n.push(f.x, f.y, f.z); }
      for (const q of [a, c, b]) { p.push(q.x, q.y, q.z); n.push(-f.x, -f.y, -f.z); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
    this.add(g, leaf);
  }

  /** A palm frond: a folded leaf arching out and down from `base`. */
  frond(base: V, yaw: number, length: number, lift: number, droop: number, width: number) {
    const dir = v(Math.cos(yaw), 0, Math.sin(yaw));
    const side = v(-dir.z, 0, dir.x);
    const segs = this.close ? 10 : 5;
    const spine: V[] = [], left: V[] = [], right: V[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const s = base.clone().addScaledVector(dir, length * t).addScaledVector(UP, length * (lift * t - droop * t * t));
      const w = width * Math.sin(Math.PI * Math.min(1, t * 1.15)) * (1 - t * 0.35);
      spine.push(s);
      left.push(s.clone().addScaledVector(side, w).addScaledVector(UP, -w * 0.35));
      right.push(s.clone().addScaledVector(side, -w).addScaledVector(UP, -w * 0.35));
    }
    const tris: V[][] = [];
    for (let i = 0; i < segs; i++) {
      tris.push([spine[i], left[i], spine[i + 1]], [left[i], left[i + 1], spine[i + 1]]);
      tris.push([spine[i], spine[i + 1], right[i]], [right[i], spine[i + 1], right[i + 1]]);
    }
    this.fins(tris, true);
  }

  /** Merge, tag bark / leaves and the foliage height gradient. */
  build(): THREE.BufferGeometry {
    if (this.trunk) {
      // the far trunk: one four-sided post; with no limbs kept it reaches up into the crown,
      // so no daylight shows between the post and the masses above it
      const { a, b, r } = this.trunk, top = b.clone();
      const leaf = new THREE.Box3();
      for (const p of this.parts) if (p.leaf) leaf.union(new THREE.Box3().setFromBufferAttribute(p.g.getAttribute('position') as THREE.BufferAttribute));
      if (!this.limbsKept && !leaf.isEmpty()) top.y = Math.max(top.y, leaf.min.y + (leaf.max.y - leaf.min.y) * 0.3);
      this.trunk = undefined;
      this.piece(a, top, r, r * 0.6, 4);
    }
    const geometry = mergeGeometries(this.parts.map((p) => p.g), false)!;
    const count = geometry.getAttribute('position').count;
    const part = new Float32Array(count), tones = new Float32Array(count);
    // every vertex knows the middle of its own piece: in winter a foliage mass shrinks
    // into its own centre, not toward the trunk
    const centre = new Float32Array(count * 3);
    const box = new THREE.Box3(), mid = new THREE.Vector3();
    let at = 0;
    for (const p of this.parts) {
      const n = p.g.getAttribute('position').count;
      if (p.leaf) part.fill(1, at, at + n);
      tones.fill(p.tone, at, at + n);
      box.setFromBufferAttribute(p.g.getAttribute('position') as THREE.BufferAttribute).getCenter(mid);
      for (let i = at; i < at + n; i++) centre.set([mid.x, mid.y, mid.z], i * 3);
      at += n;
      p.g.dispose();
    }
    const position = geometry.getAttribute('position');
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < count; i++) if (part[i]) { lo = Math.min(lo, position.getY(i)); hi = Math.max(hi, position.getY(i)); }
    const shade = new Float32Array(count);
    // (a bark vertex has no use for the foliage gradient: it carries the kind of bark there)
    for (let i = 0; i < count; i++) shade[i] = part[i] ? (position.getY(i) - lo) / Math.max(1e-3, hi - lo) + tones[i] : this.bark;
    geometry.setAttribute('aPart', new THREE.BufferAttribute(part, 1));
    geometry.setAttribute('aShade', new THREE.BufferAttribute(shade, 1));
    geometry.setAttribute('aCenter', new THREE.BufferAttribute(centre, 3));
    geometry.computeBoundingSphere();
    return geometry;
  }
}

/** A ring of `count` masses around a centre, each a little different. */
function ring(t: Shape, centre: V, count: number, radius: number, y: number, size: [number, number, number], normalsTo: V, jitter = 0.35) {
  const turn = t.rnd() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const a = turn + (i / count) * Math.PI * 2 + t.j() * 0.3;
    const r = radius * (1 + t.j() * jitter * 0.5);
    const k = 1 + t.j() * jitter;
    t.blob(v(centre.x + Math.cos(a) * r, y + t.j() * size[1] * 0.35, centre.z + Math.sin(a) * r), size[0] * k, size[1] * k, size[2] * k, normalsTo);
  }
}

/** Limbs fanning out from a fork point to tips; returns the tips. */
function fan(t: Shape, from: V, count: number, reach: number, rise: number, r0: number, r1: number) {
  const tips: V[] = [];
  const turn = t.rnd() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const a = turn + (i / count) * Math.PI * 2 + t.j() * 0.35;
    const tip = v(from.x + Math.cos(a) * reach * (1 + t.j() * 0.2), from.y + rise * (1 + t.j() * 0.2), from.z + Math.sin(a) * reach * (1 + t.j() * 0.2));
    // a slight elbow halfway, so limbs never look like straight sticks
    const mid = from.clone().lerp(tip, 0.5).add(v(t.j() * reach * 0.12, rise * 0.05, t.j() * reach * 0.12));
    t.stem([from, mid, tip], [r0, (r0 + r1) / 2, r1], 5);
    tips.push(tip);
  }
  return tips;
}

const BUILD: Record<FloraModel, (detail?: Detail) => THREE.BufferGeometry> = {
  // maple, linden, plane: straight stem, rounded slightly lopsided crown
  tree_round(detail) {
    const t = new Shape(11, detail);
    t.stem([v(0, 0, 0), v(0.1, 1.7, 0.05), v(0.05, 3.3, -0.05)], [0.27, 0.21, 0.16]);
    fan(t, v(0.05, 3.0, -0.05), 3, 1.5, 2.0, 0.12, 0.04);
    t.limb(v(0.05, 3.3, -0.05), v(0.15, 6.6, 0.1), 0.12, 0.03);
    const c = v(0, 5.7, 0);
    t.blob(v(0, 5.8, 0), 2.5, 2.0, 2.4, c);
    t.blob(v(1.7, 5.2, 0.5), 1.6, 1.4, 1.6, c);
    t.blob(v(-1.6, 5.3, -0.6), 1.6, 1.45, 1.5, c);
    t.blob(v(0.4, 7.2, -0.4), 1.55, 1.3, 1.5, c);
    t.blob(v(-0.5, 4.6, 1.5), 1.3, 1.1, 1.3, c);
    return t.build();
  },
  // oak, beech, cork oak, ficus: thick forked trunk, low heavy limbs, wide crown
  tree_spreading(detail) {
    const t = new Shape(23, detail);
    t.stem([v(0, 0, 0), v(0.15, 1.3, 0), v(0, 2.4, 0.1)], [0.48, 0.42, 0.36], 7);
    const tips = fan(t, v(0, 2.3, 0.1), 4, 2.7, 2.4, 0.24, 0.09);
    const c = v(0, 6.2, 0);
    t.blob(v(0, 6.7, 0), 3.0, 1.9, 2.9, c);
    for (const tip of tips) t.blob(v(tip.x * 1.05, tip.y + 1.1 + t.j() * 0.4, tip.z * 1.05), 2.0 + t.j() * 0.3, 1.45, 1.9 + t.j() * 0.3, c);
    t.blob(v(0.7, 8.2, 0.4), 1.8, 1.25, 1.8, c);
    return t.build();
  },
  // Lombardy poplar, Mediterranean cypress: a tall narrow flame
  tree_columnar(detail) {
    const t = new Shape(37, detail);
    t.stem([v(0, 0, 0), v(0, 1.2, 0), v(0.02, 3, 0)], [0.2, 0.17, 0.08]);
    t.spindle(0.45, 14, 0.95);
    return t.build();
  },
  // birch, alder, willow: slim leaning stem, airy crown with gaps
  tree_birch_airy(detail) {
    const t = new Shape(41, detail);
    t.bark = 1;
    const top = [v(0, 0, 0), v(0.18, 3.0, 0.05), v(0.38, 6.5, 0.1), v(0.42, 9.6, 0), v(0.3, 11.2, 0.1)];
    t.stem(top, [0.17, 0.13, 0.09, 0.05, 0.02]);
    const c = v(0.3, 7.6, 0);
    const spots: [number, number, number, number][] = [[1.15, 6.0, 0.45, 1.25], [-0.85, 7.2, -0.55, 1.3], [1.0, 9.0, -0.65, 1.15], [-0.35, 10.6, 0.5, 1.0], [0.15, 4.8, -1.05, 0.95]];
    for (const [x, y, z, r] of spots) {
      const from = top[Math.min(3, Math.max(1, Math.round(y / 3.2)))];
      t.limb(from, v(x * 0.9, y - 0.3, z * 0.9), 0.05, 0.015, 4);
      t.blob(v(x, y, z), r, r * 1.08, r * 0.95, c, 0.26);
    }
    return t.build();
  },
  // spruce, fir, larch: a ragged tiered cone, not a perfect pyramid
  tree_spruce(detail) {
    const t = new Shape(53, detail);
    t.stem([v(0, 0, 0), v(0, 1.4, 0), v(0, 13, 0)], [0.3, 0.26, 0.05]);
    const tiers = 6;
    for (let i = 0; i < tiers; i++) {
      const k = i / tiers;
      t.tier(v(t.j() * 0.12, 1.0 + i * 2.0, t.j() * 0.12), 3.0 * (1 - k * 0.82) * (1 + t.j() * 0.06), 3.4 - i * 0.22, 7);
    }
    t.tier(v(0, 12.6, 0), 0.5, 2.2, 5);
    return t.build();
  },
  // Scots, maritime, ponderosa pine: tall bare trunk, separate needle clouds up top
  tree_pine(detail) {
    const t = new Shape(67, detail);
    const stem = [v(0, 0, 0), v(0.22, 4, 0.1), v(0.1, 8, -0.2), v(0.42, 11.5, 0), v(0.32, 14.2, 0.2)];
    t.stem(stem, [0.36, 0.3, 0.24, 0.16, 0.07]);
    const c = v(0.3, 13, 0);
    const clouds: [number, number, number, number][] = [[2.3, 12.2, 0.7, 1.6], [-2.1, 11.5, -0.9, 1.7], [0.7, 13.3, -1.9, 1.5], [-0.6, 14.4, 1.1, 1.55], [1.3, 10.5, -0.5, 1.1]];
    for (const [x, y, z, r] of clouds) {
      t.limb(stem[y > 12.5 ? 4 : 3].clone().lerp(stem[2], 0.15), v(x * 0.85, y - 0.25, z * 0.85), 0.09, 0.03, 4);
      t.blob(v(x, y, z), r, r * 0.5, r * 0.9, c, 0.25);
    }
    t.blob(v(0.35, 15.2, 0.1), 1.05, 0.62, 1.0, c, 0.2);
    return t.build();
  },
  // stone pine: long leaning trunk, limbs fanning up under a broad uneven canopy
  tree_pine_umbrella(detail) {
    const t = new Shape(79, detail);
    t.stem([v(0, 0, 0), v(0.35, 2.8, 0.1), v(0.7, 5.6, 0), v(0.8, 6.4, 0.05)], [0.4, 0.34, 0.28, 0.25], 7);
    const fork = v(0.8, 6.3, 0.05);
    const tips = fan(t, fork, 5, 3.0, 2.6, 0.2, 0.07);
    for (const tip of tips) t.limb(tip, tip.clone().add(v(t.j() * 0.8, 0.9, t.j() * 0.8)), 0.07, 0.03, 4);
    const c = v(0.8, 9.6, 0.05);
    // the canopy is several overlapping flat cushions at slightly different heights
    t.blob(v(0.8, 10.0, 0.05), 3.6, 1.05, 3.4, c, 0.18);
    for (const tip of tips) t.blob(v(tip.x + (tip.x - fork.x) * 0.25, tip.y + 1.25 + t.j() * 0.3, tip.z + (tip.z - fork.z) * 0.25), 2.1 + t.j() * 0.35, 0.85 + t.j() * 0.15, 1.9 + t.j() * 0.3, c, 0.22);
    t.blob(v(1.6, 10.9, -0.8), 1.8, 0.7, 1.7, c, 0.2);
    t.blob(v(-0.3, 10.8, 1.0), 1.7, 0.65, 1.6, c, 0.2);
    return t.build();
  },
  // olive, argan, mesquite: short twisted trunk, wide fork, small grey-green tufts
  tree_gnarled(detail) {
    const t = new Shape(83, detail);
    t.stem([v(0, 0, 0), v(0.38, 0.9, 0.12), v(0.08, 1.7, -0.22), v(0.4, 2.3, 0)], [0.34, 0.29, 0.25, 0.21], 6);
    const tips = fan(t, v(0.4, 2.2, 0), 4, 1.8, 1.6, 0.16, 0.06);
    const c = v(0.4, 4.4, 0);
    for (const tip of tips) {
      t.blob(v(tip.x, tip.y + 0.5, tip.z), 1.25 + t.j() * 0.2, 0.85, 1.15 + t.j() * 0.2, c, 0.28);
      t.limb(tip, tip.clone().add(v(t.j() * 0.6, 0.6, t.j() * 0.6)), 0.05, 0.02, 4);
    }
    t.blob(v(0.5, 5.1, 0.3), 1.3, 0.8, 1.2, c, 0.28);
    t.blob(v(-0.3, 4.6, -0.2), 0.95, 0.65, 0.95, c, 0.28);
    return t.build();
  },
  // savanna acacia: zigzag limbs holding a flat table-top crown
  tree_acacia(detail) {
    const t = new Shape(97, detail);
    t.stem([v(0, 0, 0), v(0.15, 1.0, 0.05), v(0.2, 1.6, 0)], [0.24, 0.2, 0.18]);
    const fork = v(0.2, 1.55, 0);
    const turn = t.rnd() * Math.PI * 2;
    const c = v(0.2, 6.8, 0);
    t.blob(v(0.2, 7.05, 0), 4.0, 0.5, 3.8, c, 0.18);
    for (let i = 0; i < 4; i++) {
      const a = turn + i * Math.PI / 2 + t.j() * 0.3;
      const elbow = v(fork.x + Math.cos(a + 0.3) * 1.5, 3.6 + t.j() * 0.3, fork.z + Math.sin(a + 0.3) * 1.5);
      const tip = v(fork.x + Math.cos(a) * 2.7, 6.3 + t.j() * 0.2, fork.z + Math.sin(a) * 2.7);
      t.stem([fork, elbow, tip], [0.14, 0.1, 0.05], 5);
      t.blob(v(tip.x * 1.05, tip.y + 0.45, tip.z * 1.05), 2.3 + t.j() * 0.3, 0.42, 2.1 + t.j() * 0.3, c, 0.2);
    }
    return t.build();
  },
  // date, coconut, fan palm: curved ringed trunk and arching fronds
  tree_palm(detail) {
    const t = new Shape(101, detail);
    t.bark = 2;
    const pts: V[] = [], radii: number[] = [];
    for (let i = 0; i <= 6; i++) {
      const k = i / 6;
      pts.push(v(0.9 * k * k, 10 * k, 0.15 * k));
      radii.push(i === 0 ? 0.42 : 0.3 - 0.12 * k);
    }
    t.stem(pts, radii, 6);
    const top = pts[6];
    t.blob(v(top.x, top.y + 0.1, top.z), 0.42, 0.55, 0.42, top, 0.1);
    const count = 10;
    const turn = t.rnd() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const yaw = turn + (i / count) * Math.PI * 2 + t.j() * 0.2;
      // upper fronds rise, lower ones hang
      const up = i % 2 ? 0.55 : 0.25;
      t.frond(v(top.x, top.y + 0.25, top.z), yaw, 3.3 + t.j() * 0.4, up + t.j() * 0.1, 0.95 + t.j() * 0.15, 0.55);
    }
    return t.build();
  },
  // rainforest giant: straight tall trunk, buttress roots, layered crown
  tree_tropical(detail) {
    const t = new Shape(113, detail);
    t.stem([v(0, 0, 0), v(0, 6, 0), v(0.1, 13.5, 0)], [0.6, 0.45, 0.32], 7);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + 0.4;
      const out = v(Math.cos(a) * 1.7, 0, Math.sin(a) * 1.7);
      t.fins([[v(0, 0, 0), out, v(0, 2.6, 0)]], false);
    }
    const tips = fan(t, v(0.1, 13, 0), 5, 3.4, 2.6, 0.22, 0.08);
    const c = v(0, 16.5, 0);
    t.blob(v(0, 16.8, 0), 3.6, 1.7, 3.5, c, 0.2);
    for (const tip of tips) t.blob(v(tip.x * 1.1, tip.y + 0.6, tip.z * 1.1), 2.3 + t.j() * 0.3, 1.2, 2.2 + t.j() * 0.3, c, 0.24);
    ring(t, v(0, 0, 0), 3, 1.6, 18.4, [2.1, 1.25, 2.0], c, 0.25);
    return t.build();
  },
  // eucalyptus: pale crooked trunk, tall wandering limbs, loose drooping crown
  tree_eucalyptus(detail) {
    const t = new Shape(127, detail);
    const stem = [v(0, 0, 0), v(0.32, 4, 0.1), v(0, 8, -0.3), v(0.5, 11, 0)];
    t.stem(stem, [0.36, 0.29, 0.21, 0.14]);
    const c = v(0.3, 14.5, 0);
    const crowns: [number, number, number, number, number][] = [[1.9, 13.8, 0.4, 1.3, 2.0], [-1.6, 14.6, -0.6, 1.4, 2.0], [0.3, 15.8, 1.3, 1.2, 1.6], [0.7, 15.2, -1.7, 1.1, 1.7], [-0.5, 12.4, 1.5, 1.0, 1.4]];
    for (const [x, y, z, r, h] of crowns) {
      const from = stem[y > 14 ? 3 : 2].clone().lerp(stem[3], 0.6);
      const elbow = from.clone().lerp(v(x, y - h * 0.6, z), 0.5).add(v(t.j() * 0.5, 0, t.j() * 0.5));
      t.stem([from, elbow, v(x, y - h * 0.5, z)], [0.1, 0.07, 0.03], 4);
      t.blob(v(x, y, z), r, h, r * 0.92, c, 0.3);
    }
    t.blob(v(0.4, 16.5, 0), 0.9, 0.9, 0.85, c, 0.25);
    return t.build();
  },
  // boxwood, hazel, rhododendron: a low rounded mound of a few lumps
  bush_round() {
    const t = new Shape(131);
    const c = v(0, 0.54, 0);
    t.limb(v(0, 0, 0), c, 0.07, 0.03, 4);
    t.blob(v(-0.14, 0.75, -0.08), 0.92, 0.77, 0.86, c, 0.24, 9, 4);
    t.blob(v(0.65, 0.52, 0.22), 0.68, 0.58, 0.72, c, 0.21, 7, 3);
    t.blob(v(-0.72, 0.44, 0.22), 0.62, 0.5, 0.65, c, 0.22, 7, 3);
    return t.build();
  },
  hedge() {
    return hedgeShape(true);
  },
  // rosemary, sagebrush, saltbush: twiggy, open, small grey tufts
  bush_dry() {
    const t = new Shape(139);
    const c = v(0, 0.6, 0);
    const turn = t.rnd() * 6.28;
    t.limb(v(0, 0, 0), c, 0.05, 0.02, 3);
    for (let i = 0; i < 3; i++) {
      const a = turn + i * 2.1, r = 0.36 + t.j() * 0.05;
      const tip = v(Math.cos(a) * r, 0.54 + i * 0.11, Math.sin(a) * r);
      t.blob(tip, 0.57, 0.39, 0.52, c, 0.26, 5, 2);
    }
    return t.build();
  },
  // grass and sedge: a tuft of bent wedge blades
  grass_tuft() {
    const t = new Shape(149);
    const tris: V[][] = [];
    for (let i = 0; i < 14; i++) {
      const a = i * 2.399 + t.j() * 0.3, lean = 0.25 + t.rnd() * 0.5, len = 0.45 + t.rnd() * 0.3;
      const out = v(Math.cos(a), 0, Math.sin(a)), side = v(-out.z, 0, out.x);
      const b0 = out.clone().multiplyScalar(0.06).addScaledVector(side, 0.035), b1 = out.clone().multiplyScalar(0.06).addScaledVector(side, -0.035);
      const mid = out.clone().multiplyScalar(lean * len * 0.45).setY(len * 0.6);
      const tip = out.clone().multiplyScalar(lean * len * 1.2).setY(len * 0.95);
      tris.push([b0, b1, mid.clone().addScaledVector(side, 0.02)], [b1, mid.clone().addScaledVector(side, -0.02), mid.clone().addScaledVector(side, 0.02)], [mid.clone().addScaledVector(side, 0.02), mid.clone().addScaledVector(side, -0.02), tip]);
    }
    t.fins(tris, true);
    return t.build();
  },
  // agave, aloe, prickly pear: a rosette of thick pointed leaves
  succulent() {
    const t = new Shape(151);
    const tris: V[][] = [];
    for (let i = 0; i < 13; i++) {
      const inner = i >= 8;
      const a = i * 2.399, len = inner ? 0.75 : 1.0, rise = inner ? 0.85 : 0.45;
      const out = v(Math.cos(a), 0, Math.sin(a)), side = v(-out.z, 0, out.x);
      const base = v(0, 0.06, 0).addScaledVector(out, 0.08);
      const l = base.clone().addScaledVector(side, 0.11), r = base.clone().addScaledVector(side, -0.11), back = base.clone().addScaledVector(UP, 0.09).addScaledVector(out, -0.04);
      const tip = out.clone().multiplyScalar(len * (1 - rise * 0.5)).setY(0.06 + len * rise);
      // a closed three-sided leaf
      tris.push([l, r, tip], [r, back, tip], [back, l, tip]);
    }
    t.fins(tris, true);
    return t.build();
  },
};

/**
 * A clipped hedge section: one long loaf of foliage along +X (the road), 7.2 m with the
 * next (6.8 m on) overlapping — rounded shoulders over slightly bellied sides, a gently
 * uneven top, smooth soft shading (no facets, no separate lumps). `segments` along it,
 * `fine` for the near shape; the far stand-in is the same loaf, coarse.
 */
function hedgeShape(fine: boolean) {
  const L = 7.2, segments = fine ? 13 : 1;
  // cross-section (z across, y up), left foot over the top to the right foot
  const profile: [number, number][] = fine
    ? [[-0.44, 0], [-0.49, 0.48], [-0.41, 0.9], [0, 1.1], [0.41, 0.9], [0.49, 0.48], [0.44, 0]]
    : [[-0.46, 0], [-0.45, 0.85], [0, 1.08], [0.45, 0.85], [0.46, 0]];
  const t = new Shape(163);
  const positions: number[] = [], normals: number[] = [], shade: number[] = [], index: number[] = [];
  const centre = 0.45;
  const rings = segments + 1;
  for (let r = 0; r < rings; r++) {
    const x = -L / 2 + (L * r) / segments;
    const end = r === 0 || r === segments;
    // ends drawn in a little (a trimmed, rounded end); inner rings bulge and dip a little
    const k = end ? 0.86 : 1 + t.j() * 0.1, lift = end ? 0.92 : 1 + t.j() * 0.1;
    for (const [z, y] of profile) {
      const py = y * lift, pz = z * k;
      positions.push(x, py, pz);
      const n = new THREE.Vector3(0, py - centre, pz).normalize();
      if (y === 0) n.set(0, -0.2, Math.sign(z)).normalize();
      normals.push(n.x, n.y, n.z);
      shade.push(py / 1.1);
    }
  }
  const P = profile.length;
  for (let r = 0; r < segments; r++) {
    for (let i = 0; i + 1 < P; i++) {
      const a = r * P + i, b = r * P + i + 1, c = (r + 1) * P + i + 1, d = (r + 1) * P + i;
      // outward: the profile runs left → over the top → right, the rings run +X
      index.push(a, b, c, a, c, d);
    }
  }
  // end caps: the end ring as a fan, each facing out along X
  for (const [r, dir] of [[0, -1], [segments, 1]] as const) {
    const base = positions.length / 3;
    for (let i = 0; i < P; i++) {
      positions.push(positions[(r * P + i) * 3], positions[(r * P + i) * 3 + 1], positions[(r * P + i) * 3 + 2]);
      normals.push(dir * 0.8, 0.45, 0);
      shade.push(positions[(r * P + i) * 3 + 1] / 1.1);
    }
    for (let i = 1; i + 1 < P; i++) {
      if (dir > 0) index.push(base, base + i, base + i + 1);
      else index.push(base, base + i + 1, base + i);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(new Array(positions.length / 3).fill(1), 1));
  g.setAttribute('aShade', new THREE.Float32BufferAttribute(shade, 1));
  // a hedge thins toward its own core line
  const core: number[] = [];
  for (let i = 0; i < positions.length; i += 3) core.push(positions[i], centre, 0);
  g.setAttribute('aCenter', new THREE.Float32BufferAttribute(core, 3));
  g.setIndex(index);
  g.computeBoundingSphere();
  return g;
}

/** Geometry of every base shape, in FLORA_MODELS order. */
export function createFloraModels(): THREE.BufferGeometry[] {
  return FLORA_MODELS.map((id) => BUILD[id]());
}

export function createCloseTreeModels() {
  return FLORA_MODELS.map((id) => id.startsWith('tree_') ? BUILD[id]('close') : undefined);
}

/**
 * Far stand-ins for the shapes. A tree is its near shape thinned (Shape, 'far'): every
 * foliage mass where it was, bare, on a straight post, so it keeps its outline when it
 * swaps (one lump filling the crown's bounds made every tree an egg on a stick, and the swap
 * plain to see). The small plants are a post and one lump filling their bounds: they are
 * planted by the thousand and are a few pixels by then. `thinned` false: the trees so too,
 * for the distance (about a kilometre on), where a wood is tens of thousands of them.
 */
export function createFarFloraModels(near: THREE.BufferGeometry[], thinned = true): THREE.BufferGeometry[] {
  return near.map((geometry, index) => {
    // far off a hedge is one long sheared lump: the same length, height and colour
    if (FLORA_MODELS[index] === 'hedge') return hedgeShape(false);
    const position = geometry.getAttribute('position'), part = geometry.getAttribute('aPart');
    const leaf = new THREE.Box3(), bark = new THREE.Box3();
    const p = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      p.set(position.getX(i), position.getY(i), position.getZ(i));
      (part.getX(i) > 0.5 ? leaf : bark).expandByPoint(p);
    }
    const t = new Shape(1000 + index);

    t.supple = false;
    // a cypress is its outline, an icicle: the same body with fewer faces and no tufts (as an
    // egg on a post it was another tree)
    if (FLORA_MODELS[index] === 'tree_columnar' && !leaf.isEmpty()) {
      t.limb(v(0, 0, 0), v(0, leaf.min.y + 0.6, 0), 0.18, 0.16, 3);
      t.spindle(leaf.min.y, leaf.max.y, (leaf.max.x - leaf.min.x) * 0.46, 6, 5);
      return t.build();
    }
    // a palm is its fronds: as one lump on a post it read as a road sign. Seven flat blades,
    // each bent once, on a leaning post to where the near shape's trunk ends
    if (FLORA_MODELS[index] === 'tree_palm' && !bark.isEmpty()) {
      t.bark = 2;
      const top = v(0, 0, 0);
      for (let i = 0; i < position.count; i++) if (part.getX(i) < 0.5 && position.getY(i) > top.y) top.set(position.getX(i), position.getY(i), position.getZ(i));
      t.limb(v(0, 0, 0), top, 0.3, 0.2, 4);
      const tris: V[][] = [], count = 7, length = (leaf.max.x - leaf.min.x) * 0.5;
      for (let i = 0; i < count; i++) {
        const yaw = (i / count) * Math.PI * 2 + 0.4, dir = v(Math.cos(yaw), 0, Math.sin(yaw)), side = v(-dir.z, 0, dir.x);
        // upper blades rise, lower ones hang (as the near shape's fronds)
        const lift = i % 2 ? 0.55 : 0.25, at = (k: number) => top.clone().addScaledVector(dir, length * k).addScaledVector(UP, length * (lift * k - 0.95 * k * k));
        const mid = at(0.5), left = mid.clone().addScaledVector(side, 0.75), right = mid.clone().addScaledVector(side, -0.75), tip = at(1);
        tris.push([top, left, right], [left, tip, right]);
      }
      t.fins(tris, true);
      return t.build();
    }
    if (thinned && FLORA_MODELS[index].startsWith('tree_')) return BUILD[FLORA_MODELS[index]]('far');
    if (!bark.isEmpty()) {
      const top = leaf.isEmpty() ? bark.max.y : Math.max(bark.min.y + 0.3, leaf.min.y + (leaf.max.y - leaf.min.y) * 0.3);
      const r = Math.min(0.5, Math.max(0.08, (bark.max.x - bark.min.x) * 0.12));
      t.limb(v(0, 0, 0), v(0, top, 0), r, r * 0.6, 4);
    }
    if (!leaf.isEmpty()) {
      const c = leaf.getCenter(new THREE.Vector3()), size = leaf.getSize(new THREE.Vector3());
      t.blob(c, size.x / 2, size.y / 2, size.z / 2, c, 0.12, 5, 2);
    }
    return t.build();
  });
}
