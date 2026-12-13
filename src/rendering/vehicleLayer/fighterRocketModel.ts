import * as THREE from 'three';
import { cityHaze } from '../cityHaze.ts';

const SCALE = 0.75;
const tail = -1.96;
export const FIGHTER_ROCKET_TAIL = tail * SCALE;

const SIDES = 16;
const RADIUS = 0.24;
const NOSE_BASE = 0.95;
const NOSE_LENGTH = 0.83;
// a tangent ogive: the nose leaves the body without a kink and closes to a point
const OGIVE = (RADIUS * RADIUS + NOSE_LENGTH * NOSE_LENGTH) / (2 * RADIUS);

type Paint = THREE.Color;
/** a point of the outline: along the body, out from its axis, and optionally the outline's slope dr/dz there */
type Outline = [z: number, r: number, slope?: number][];

function ogive(x: number): [number, number, number] {
  const root = Math.sqrt(OGIVE * OGIVE - x * x);
  return [NOSE_BASE + x, Math.max(0, root - (OGIVE - RADIUS)), -x / root];
}

/**
 * A rocket turned on a lathe, nose along +Z: `draw` lays its outline stretches (each turned on
 * its own rings: smooth around and along it, a crisp edge and a crisp change of paint where two
 * meet) and its fins (thin plates with their own flat faces), all scaled by `scale`.
 */
function turnedRocket(scale: number, shininess: number, draw: (
  lathe: (outline: Outline, paint: Paint) => void,
  fin: (outline: [r: number, z: number][], angle: number, thickness: number, paint: Paint) => void,
) => void) {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = [];
  const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, paint: Paint) => {
    positions.push(x * scale, y * scale, z * scale);
    normals.push(nx, ny, nz);
    colors.push(paint.r, paint.g, paint.b);
    return positions.length / 3 - 1;
  };
  const lathe = (outline: Outline, paint: Paint) => {
    const first = positions.length / 3;
    for (const [i, [z, r, given]] of outline.entries()) {
      const before = outline[Math.max(0, i - 1)], after = outline[Math.min(outline.length - 1, i + 1)];
      let dz = after[0] - before[0], dr = after[1] - before[1];
      if (given !== undefined) { dz = 1; dr = given; }
      const length = Math.hypot(dz, dr) || 1;
      // outward across the outline: out from the axis where it runs along, back or forward where it turns
      const radial = dz / length, axial = -dr / length;
      for (let side = 0; side < SIDES; side++) {
        const angle = (side / SIDES) * Math.PI * 2;
        const c = Math.cos(angle), s = Math.sin(angle);
        put(c * r, s * r, z, c * radial, s * radial, axial, paint);
      }
    }
    for (let ring = 0; ring < outline.length - 1; ring++) {
      for (let side = 0; side < SIDES; side++) {
        const a = first + ring * SIDES + side, b = first + ring * SIDES + (side + 1) % SIDES;
        indices.push(a, b, b + SIDES, a, b + SIDES, a + SIDES);
      }
    }
  };
  const fin = (outline: [r: number, z: number][], angle: number, thickness: number, paint: Paint) => {
    const c = Math.cos(angle), s = Math.sin(angle);
    const side = [-s, c];
    const corner = (r: number, z: number, face: number): [number, number, number] =>
      [c * r + side[0] * thickness * face, s * r + side[1] * thickness * face, z];
    const faces = [1, -1].map(face => outline.map(([r, z]) => corner(r, z, face)));
    const quad = (points: [number, number, number][]) => {
      const [a, b, d] = points;
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      const length = Math.hypot(n[0], n[1], n[2]) || 1;
      const start = positions.length / 3;
      for (const p of points) put(p[0], p[1], p[2], n[0] / length, n[1] / length, n[2] / length, paint);
      for (let i = 1; i < points.length - 1; i++) indices.push(start, start + i, start + i + 1);
    };
    quad(faces[0]);
    quad(faces[1].slice().reverse());
    for (let i = 0; i < outline.length; i++) {
      const j = (i + 1) % outline.length;
      quad([faces[0][j], faces[0][i], faces[1][i], faces[1][j]]);
    }
  };
  draw(lathe, fin);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  const material = cityHaze(new THREE.MeshPhongMaterial({
    vertexColors: true, side: THREE.DoubleSide, specular: '#9ba6ac', shininess,
  }));
  return new THREE.Mesh(geometry, material);
}

/** The same mesh sits on the pylon and flies, with its nose along +Z. */
export function buildFighterRocket() {
  const body = new THREE.Color('#c4c8ca');
  const motor = new THREE.Color('#8a6a43');
  const warhead = new THREE.Color('#c7a23c');
  const radome = new THREE.Color('#6b757b');
  const nozzle = new THREE.Color('#23282c');
  const finPaint = new THREE.Color('#58636a');
  return turnedRocket(SCALE, 58, (lathe, fin) => {
    lathe([[tail + 0.07, 0], [tail + 0.02, 0.07], [tail, 0.115]], nozzle);
    lathe([[tail, 0.115], [tail, 0.16]], finPaint);
    lathe([[tail, 0.16], [-1.86, 0.205], [-1.76, 0.232], [-1.66, RADIUS]], body);
    lathe([[-1.66, RADIUS], [-1.30, RADIUS]], body);
    lathe([[-1.30, RADIUS], [-1.19, RADIUS]], motor);
    lathe([[-1.19, RADIUS], [0.42, RADIUS]], body);
    lathe([[0.42, RADIUS], [0.54, RADIUS]], warhead);
    lathe([[0.54, RADIUS], [NOSE_BASE, RADIUS]], body);
    const noseSplit = 0.6;
    lathe([0, 0.16, 0.32, 0.46, noseSplit].map(ogive), body);
    lathe([noseSplit, 0.68, 0.75, 0.80, NOSE_LENGTH].map(ogive), radome);
    for (let k = 0; k < 4; k++) {
      const angle = Math.PI * (0.25 + k / 2);
      // the tail controls: swept, their roots inside the body (an X, clear of the pylon above)
      fin([[0.2, -1.88], [0.2, -1.06], [0.47, -1.50], [0.49, -1.80]], angle, 0.016, finPaint);
      // long low wings along the middle
      fin([[0.2, -0.16], [0.2, 0.52], [0.36, 0.30], [0.37, 0.08]], angle, 0.012, finPaint);
    }
  });
}

/** a walker's rocket (the mech's, the dino's): its tail (m) behind its middle, where the flame starts */
const MECH_SCALE = 1.2;
const MECH_TAIL = -0.46;
export const MECH_ROCKET_TAIL = MECH_TAIL * MECH_SCALE;
export type MechRocketPaint = 'ours' | 'theirs' | 'black';

/**
 * A walker's rocket: short and stout, a round nose, a band and four stubby fins in a +. Ours are
 * the walker's own blue-cast steel all over, nose too, with a chrome band; the enemy's gunmetal
 * with a white band and a red nose; the T-rex's black with an amber band and a red nose.
 */
export function buildMechRocket(paint: MechRocketPaint = 'ours') {
  const R = 0.125, NOSE = 0.2, NOSE_LEN = 0.27;
  const body = new THREE.Color(paint === 'ours' ? '#617089' : paint === 'black' ? '#1d2023' : '#4a5056');
  const band = new THREE.Color(paint === 'ours' ? '#c4c9d1' : paint === 'black' ? '#f0a414' : '#d9dcd8');
  const red = new THREE.Color(paint === 'ours' ? '#76849c' : '#cf2a1b');
  const nozzle = new THREE.Color('#1f2326');
  const finPaint = new THREE.Color(paint === 'ours' ? '#2e313e' : paint === 'black' ? '#121416' : '#2b2f33');
  // a blunt ogive: full and round, closing on a small flat tip
  const nose = (x: number): [number, number, number] => {
    const u = x / NOSE_LEN;
    const r = R * Math.sqrt(Math.max(0, 1 - u ** 2.4));
    const slope = u >= 0.999 ? -8 : -R * 1.2 * u ** 1.4 / (NOSE_LEN * Math.sqrt(Math.max(1e-4, 1 - u ** 2.4)));
    return [NOSE + x, r, slope];
  };
  return turnedRocket(MECH_SCALE, 70, (lathe, fin) => {
    lathe([[MECH_TAIL + 0.05, 0], [MECH_TAIL + 0.015, 0.05], [MECH_TAIL, 0.075]], nozzle);
    lathe([[MECH_TAIL, 0.075], [MECH_TAIL, 0.1]], nozzle);
    lathe([[MECH_TAIL, 0.1], [-0.43, 0.116], [-0.39, R]], body);
    lathe([[-0.39, R], [0.08, R]], body);
    lathe([[0.08, R], [0.13, R]], band);
    lathe([[0.13, R], [NOSE, R]], body);
    lathe([0, 0.06, 0.12, 0.18, 0.22, 0.25, NOSE_LEN].map(nose), red);
    for (let k = 0; k < 4; k++) {
      fin([[0.1, -0.45], [0.1, -0.2], [0.215, -0.37], [0.225, -0.46]], k * Math.PI / 2, 0.013, finPaint);
    }
  });
}
