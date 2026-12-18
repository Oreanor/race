import * as THREE from 'three';
import { tinted, type LitParts } from './parts.ts';

// What turns the VAZ-2108 into a time machine: the reactor and the two big vents behind, the glowing
// bands round the rear, the looms along the sills, the gear on the bonnet, lamps and bumper irons.
// It follows the layout of the scan's own equipment, which was melted into lumps.
//
// Places are those of repairs.mjs: thousandths of the scan's length, x from its nose back, y up
// from the body's lowest point, z to the car's left from the middle. `s` is the side, 1 or -1.

type P = [x: number, y: number, z: number];
type Finish = Exclude<keyof LitParts, 'spare'>;
type Paint = { color: string; finish: Finish };
export type Detail = 'near' | 'mid' | 'far';

/** from those places into the model: the same numbers the scan's file has in its node */
const UNIT = 0.0000584459522 * 16.383, ORIGIN = [-0.478760004, -0.162354007 + 476 * 0.0000584459522, -0.219482005 + 3726 * 0.0000584459522] as const;

const steel: Paint = { color: '#a4abb2', finish: 'bright' }, gunmetal: Paint = { color: '#4d545b', finish: 'bright' };
const copper: Paint = { color: '#c07a45', finish: 'bright' }, brass: Paint = { color: '#b8964a', finish: 'bright' };
const lens: Paint = { color: '#e8ecea', finish: 'bright' };
const black: Paint = { color: '#16181b', finish: 'matte' }, graphite: Paint = { color: '#2b2f34', finish: 'matte' };
const red: Paint = { color: '#b3221b', finish: 'matte' }, yellow: Paint = { color: '#d9a520', finish: 'matte' };
const white: Paint = { color: '#e6e6e0', finish: 'matte' };
const blue: Paint = { color: '#3f9cff', finish: 'glow' }, ember: Paint = { color: '#ff7a26', finish: 'glow' };

const v = (p: P) => new THREE.Vector3(...p);
const span = (from: number, to: number, count: number) => Array.from({ length: count }, (_, i) => from + (to - from) * i / (count - 1));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** a value read off a table of [where, value], straight between its rows */
function read(table: readonly (readonly [number, number])[], at: number) {
  const i = Math.max(1, table.findIndex(row => row[0] >= at)), last = at > table[table.length - 1][0] ? table.length - 1 : i;
  const [a, from] = table[last - 1], [b, to] = table[last];
  return mix(from, to, Math.min(1, Math.max(0, (at - a) / (b - a))));
}

/** how far out the doors and wings stand at a height */
const FLANK = [[0, 184], [28, 182], [45, 187], [60, 192], [75, 198], [120, 198], [135, 195], [150, 188], [165, 177], [180, 169], [190, 163], [210, 153], [230, 139], [250, 134]] as const;
/** the height of the bonnet and the cowl along the car */
const BONNET = [[60, 149], [85, 152.5], [150, 158], [200, 162.5], [250, 167], [300, 172], [320, 174]] as const;
/** the windscreen: how far back it is at a height, off the middle */
const screen = (y: number, z: number) => -7.4 + 1.8575 * y + 0.000724 * z * z;

class Kit {
  parts: LitParts = { matte: [], bright: [], glow: [] };
  readonly detail: Detail;
  constructor(detail: Detail) { this.detail = detail; }

  get near() { return this.detail === 'near'; }
  get far() { return this.detail === 'far'; }
  /** sides of something round, of which the near model has `n` */
  round(n: number) { return this.near ? n : this.far ? 3 : Math.max(3, Math.ceil(n / 2)); }

  add(geometry: THREE.BufferGeometry, { color, finish }: Paint) {
    geometry.deleteAttribute('uv');
    const { position } = geometry.attributes;
    for (let i = 0; i < position.count; i++) position.setXYZ(i,
      position.getX(i) * UNIT + ORIGIN[0], position.getY(i) * UNIT + ORIGIN[1], position.getZ(i) * UNIT + ORIGIN[2]);
    this.parts[finish].push(tinted(geometry, color));
  }

  /** A skin over rows of points, each row closed into a ring or not; smooth unless `flat`. */
  skin(rows: THREE.Vector3[][], paint: Paint, { closed = false, flat = false } = {}) {
    const wide = rows[0].length, position = rows.flat().flatMap(p => p.toArray()), index: number[] = [];
    for (let r = 1; r < rows.length; r++) for (let i = closed ? 0 : 1; i < wide; i++) {
      const j = closed ? (i + 1) % wide : i - 1, a = (r - 1) * wide, b = r * wide;
      index.push(...closed ? [a + i, b + i, a + j, a + j, b + i, b + j] : [a + j, a + i, b + j, b + j, a + i, b + i]);
    }
    let geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setIndex(index);
    if (flat) geometry = geometry.toNonIndexed();
    geometry.computeVertexNormals();
    this.add(geometry, paint);
  }

  /** A pipe along points, each with its own radius if `radius` is a function of the way along. */
  pipe(points: THREE.Vector3[], radius: number | ((t: number) => number), paint: Paint, sides = 6, caps = false) {
    const n = this.round(sides), rows: THREE.Vector3[][] = [], along = new THREE.Vector3(), up = new THREE.Vector3(), across = new THREE.Vector3();
    points.forEach((p, i) => {
      const before = points[Math.max(0, i - 1)], after = points[Math.min(points.length - 1, i + 1)];
      along.subVectors(after, before).normalize();
      // the ring carried on from the last one, so that the pipe does not twist
      if (!i) up.set(0, 1, 0).addScaledVector(along, -along.y);
      if (!i && up.lengthSq() < 0.05) up.set(1, 0, 0).addScaledVector(along, -along.x);
      up.addScaledVector(along, -up.dot(along)).normalize();
      across.crossVectors(along, up);
      const r = typeof radius === 'number' ? radius : radius(i / (points.length - 1));
      rows.push(Array.from({ length: n }, (_, k) => {
        const a = 2 * Math.PI * (k + 0.5) / n;
        return p.clone().addScaledVector(up, Math.cos(a) * r).addScaledVector(across, Math.sin(a) * r);
      }));
    });
    this.skin(rows, paint, { closed: true });
    if (caps) for (const end of [0, rows.length - 1]) this.lid(rows[end], points[end].clone().sub(points[end ? end - 1 : 1]), paint);
  }

  /** A flat lid over a ring, facing `out`. */
  lid(ring: THREE.Vector3[], out: THREE.Vector3, paint: Paint) {
    const normal = new THREE.Vector3().crossVectors(ring[1].clone().sub(ring[0]), ring[2].clone().sub(ring[0]));
    const turned = normal.dot(out) < 0 ? [...ring].reverse() : ring;
    const geometry = new THREE.BufferGeometry().setFromPoints(turned.slice(2).flatMap((p, i) => [turned[0], turned[i + 1], p]));
    geometry.computeVertexNormals();
    this.add(geometry, paint);
  }

  /** A smooth way through a few points, in `count` of them (fewer on the lower models). */
  way(points: P[], count: number) {
    const n = this.near ? count : this.far ? Math.max(3, Math.ceil(count / 4)) : Math.max(3, Math.ceil(count / 2));
    return new THREE.CatmullRomCurve3(points.map(v), false, 'centripetal').getPoints(n - 1);
  }

  /** A ribbed hose: rings between hollows. A plain pipe on the lower models. */
  hose(points: P[], radius: number, paint: Paint, ribs: number, sides = 7) {
    if (!this.near) return this.pipe(this.way(points, 12), radius, paint, sides);
    const path = new THREE.CatmullRomCurve3(points.map(v), false, 'centripetal').getSpacedPoints(2 * ribs);
    let i = 0;
    this.pipe(path, () => i++ % 2 ? radius : radius * 0.78, paint, sides);
  }

  /** A box; `turn` in degrees round z (nose up is negative), y and x after it. `chamfer`: its edges cut. */
  box(at: P, size: P, paint: Paint, turn: P = [0, 0, 0], chamfer = 0) {
    const geometry = chamfer && this.near ? chamfered(size, chamfer) : new THREE.BoxGeometry(...size);
    const [x, y, z] = turn.map(THREE.MathUtils.degToRad);
    geometry.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z, 'ZYX')).setPosition(...at));
    this.add(geometry, paint);
  }

  /** A round piece turned about the line from `at` along `axis`: [distance along it, radius] rows. */
  turned(at: P, axis: P, profile: [number, number][], paint: Paint, sides = 12, flat = false) {
    const n = this.far ? 5 : this.round(sides), way = v(axis).normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way);
    const ring = ([d, r]: [number, number]) => Array.from({ length: n }, (_, k) => {
      const a = 2 * Math.PI * k / n;
      return new THREE.Vector3(Math.cos(a) * r, d, Math.sin(a) * r).applyQuaternion(turn).add(v(at));
    });
    // each strip on its own: the steps of a turned piece stay crisp
    for (let i = 1; i < profile.length; i++) this.skin([ring(profile[i]), ring(profile[i - 1])], paint, { closed: true, flat });
    const last = profile[profile.length - 1];
    if (last[1] > 0.01) this.lid(ring(last), way, paint);
  }

  /** A four-cornered plate, corners in turn, facing whichever way it is seen from. */
  plate(corners: [P, P, P, P], paint: Paint) {
    const [a, b, c, d] = corners.map(v);
    this.skin([[a, b], [d, c]], paint);
  }

  /** A strap bent over a bundle lying on a panel: `out` away from the panel, `along` the bundle. */
  strap(at: THREE.Vector3, along: THREE.Vector3, out: THREE.Vector3, width: number, height: number, length: number, paint: Paint) {
    const a = along.clone().normalize(), o = out.clone().addScaledVector(a, -out.dot(a)).normalize(), w = new THREE.Vector3().crossVectors(a, o);
    const outline: [number, number][] = [[-width / 2 - 1, -1.5], [-width / 2, height * 0.65], [-width * 0.32, height], [width * 0.32, height], [width / 2, height * 0.65], [width / 2 + 1, -1.5]];
    const row = (l: number) => outline.map(([x, y]) => at.clone().addScaledVector(w, x).addScaledVector(o, y).addScaledVector(a, l));
    this.skin([row(-length / 2), row(length / 2)], paint, { flat: true });
    if (this.near) for (const end of [-1, 1]) this.lid(row(end * length / 2), a.clone().multiplyScalar(end), paint);
  }
}

function chamfered([x, y, z]: P, c: number) {
  const points: THREE.Vector3[] = [], half = [x / 2, y / 2, z / 2];
  const corner = (sx: number, sy: number, sz: number, face: number) => new THREE.Vector3(
    ...[sx, sy, sz].map((s, k) => s * (half[k] - (k === face ? 0 : c))) as P);
  const tri = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3) => {
    const n = b.clone().sub(a).cross(d.clone().sub(a)), m = a.clone().add(b).add(d);
    points.push(...n.dot(m) >= 0 ? [a, b, d] : [a, d, b]);
  };
  const quad = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, e: THREE.Vector3) => { tri(a, b, d); tri(a, d, e); };
  const signs = [-1, 1];
  const at = (face: number, s: number, t: number, u: number) => {
    const all = [0, 0, 0];
    all[face] = s; all[(face + 1) % 3] = t; all[(face + 2) % 3] = u;
    return corner(all[0], all[1], all[2], face);
  };
  for (let face = 0; face < 3; face++) for (const s of signs) {
    quad(at(face, s, -1, -1), at(face, s, 1, -1), at(face, s, 1, 1), at(face, s, -1, 1));
    // the edge this face shares with the next
    for (const t of signs) quad(at(face, s, t, -1), at(face, s, t, 1), at((face + 1) % 3, t, 1, s), at((face + 1) % 3, t, -1, s));
  }
  for (const a of signs) for (const b of signs) for (const d of signs) tri(corner(a, b, d, 0), corner(a, b, d, 1), corner(a, b, d, 2));
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  geometry.computeVertexNormals();
  return geometry;
}

/** Looms from the front bumper over the arch, along the sill and over the rear arch, held by straps. */
function looms(kit: Kit, s: number) {
  if (kit.far) return;
  const line: [number, number][] = [[92, 62], [98, 86], [113, 112], [140, 138], [175, 153], [213, 157.5], [251, 152.5], [284, 137], [309, 111], [324, 80], [330, 52],
    [338, 33], [356, 26.5], [480, 26], [602, 26.5], [619, 34], [626, 54], [634, 84], [652, 113], [682, 138], [716, 151.5], [747, 156.5], [782, 152.5], [816, 137.5], [842, 112], [856, 84], [861, 60]];
  const curve = new THREE.CatmullRomCurve3(line.map(([x, y]) => new THREE.Vector3(x, y, 0)), false, 'centripetal');
  const count = kit.near ? 29 : 18;
  // more corners on the bends than on the straight sill
  const stations = curve.getSpacedPoints(count - 1).filter(p => !(p.x > 372 && p.x < 590 && p.y < 30));
  const all = [...stations, ...(kit.near ? [375, 480, 588] : [375, 588]).map(x => new THREE.Vector3(x, 26, 0))].sort((a, b) => a.x - b.x);
  const strand = (off: number, r: number, lift = 0) => all.map((p, i) => {
    const way = all[Math.min(all.length - 1, i + 1)].clone().sub(all[Math.max(0, i - 1)]).normalize();
    const x = p.x - way.y * off, y = p.y + way.x * off, end = Math.min(i, all.length - 1 - i);
    // the ends go into the bodywork
    return new THREE.Vector3(x, y, s * (read(FLANK, y) + r + lift - (end ? 0.4 : 9)));
  });
  kit.pipe(strand(-3.2, 3.3), 3.3, steel, 5);
  kit.pipe(strand(3.4, 3), 3, black, 5);
  if (kit.near) {
    kit.pipe(strand(0.4, 1.4, 4.6), 1.4, red, 3);
    kit.pipe(strand(7.6, 1.3), 1.3, copper, 3);
  }
  const middle = strand(1.2, 0);
  const clamp = (p: THREE.Vector3, i: number) => kit.strap(p, middle[i + 1].clone().sub(middle[i - 1]), new THREE.Vector3(0, 0.15, s), 17, 8.6, 5.5, graphite);
  if (kit.near) middle.forEach((p, i) => { if (i > 1 && i < middle.length - 2 && (i % 3 === 2 || p.x === 480)) clamp(p, i); });
}

/** The glowing bands: over the roof behind the doors, down the pillars, along under the side vents and down to the bumper. */
function bands(kit: Kit, s: number) {
  const run = (o: number): P[] => [
    [663 + o, 256, 96 * s], [662 + o, 254, 124 * s], [661 + o, 244, 138 * s], [662 + o * 1.05, 226, 147 * s], [665 + o * 1.1, 205, 159 * s],
    [671 + o, 188 + o * 0.35, 170 * s], [683 + o * 0.5, 176.5 + o * 0.8, 178 * s], [702, 172.5 + o, (181 - o * 0.35) * s], [760, 172.5 + o, (179 - o * 0.35) * s],
    [818 + o * 0.3, 172 + o, (177 - o * 0.35) * s], [842 + o * 0.6, 165 + o * 0.85, (177 - o * 0.2) * s], [860 + o * 0.9, 148 + o * 0.5, 183 * s], [870 + o, 126, 186 * s], [873 + o, 100, 184 * s],
  ];
  kit.pipe(kit.way(run(0), 19), 4, blue, 6);
  if (!kit.far) kit.pipe(kit.way(run(10), 19), 4, blue, 6);
  if (kit.far) return;
  const a = run(0).map(v), b = run(10).map(v);
  for (const [i, out] of [[3, [0, 0.45, s]], [5, [0, 0.4, s]], [8, [0, 0.35, s]], [10, [0.1, 0.4, s]], [12, [0.1, 0.1, s]]] as [number, P][]) {
    const at = a[i].clone().add(b[i]).multiplyScalar(0.5), o = v(out).normalize();
    kit.strap(at.addScaledVector(o, -5), a[i + 1].clone().sub(a[i - 1]), o, 23, 11, 8, black);
  }
  // sockets at the lower end
  kit.box([879, 99, 184 * s], [24, 9, 13], gunmetal, [0, 0, 0], 1.5);
}

/** The conduits across the back of the roof that join the bands. */
function roofLoom(kit: Kit) {
  if (kit.far) return;
  const across = (x: number, lift: number) => kit.way([[x, 254 + lift, -103], [x, 257.5 + lift, -60], [x, 258.5 + lift, 0], [x, 257.5 + lift, 60], [x, 254 + lift, 103]], 7);
  kit.pipe(across(663, 4), 4.4, gunmetal, 6);
  kit.pipe(across(673, 3.4), 3.4, black, 5);
  if (kit.near) kit.pipe(across(668, 8.4), 1.5, copper, 3);
  for (const z of kit.near ? [-92, -46, 0, 46, 92] : [-92, 0, 92]) {
    kit.strap(new THREE.Vector3(668, 258 - 0.0004 * z * z, z), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), 24, 11.5, 7, black);
  }
}

/** The reactor in the middle of the open back, with its cooler, coils and hoses. */
function reactor(kit: Kit) {
  const x = 772;
  kit.turned([x, 197, 0], [0, 1, 0], [[0, 40], [16, 40], [22, 35], [27, 24]], steel, 14);
  kit.turned([x, 223, 0], [0, 1, 0], [[0, 19], [42, 19]], steel, 12);
  kit.turned([x, 265, 0], [0, 1, 0], [[0, 21], [5, 21]], graphite, 12);
  kit.turned([x, 270, 0], [0, 1, 0], [[0, 19.5], [9, 19.5]], blue, 12);
  kit.turned([x, 279, 0], [0, 1, 0], [[0, 21], [4, 21], [7, 15]], steel, 12);
  if (kit.far) return;
  // bolts round the foot and latches on the barrel
  for (let i = 0; i < (kit.near ? 8 : 0); i++) {
    const a = Math.PI * (i + 0.5) / 4;
    kit.turned([x + 33 * Math.cos(a), 218, 33 * Math.sin(a)], [0, 1, 0], [[-2, 3], [4, 3]], gunmetal, 5, true);
  }
  for (const way of [1, -1]) {
    kit.box([x, 245, 20 * way], [9, 24, 5], graphite);
    kit.box([x - 20 * way, 238, 0], [4, 11, 13], copper);
  }
  // the cooler behind it
  kit.box([848, 206, 0], [54, 22, 62], gunmetal, [0, 0, -2], 3);
  for (const z of kit.near ? span(-24, 24, 7) : []) kit.box([848, 219.5, z], [46, 6, 2.4], steel, [0, 0, -2]);
  for (const s of [1, -1]) {
    // a coil on its cradle either side, its end caps and windings
    const y = 219, z = 78 * s;
    kit.box([744, 205, z], [66, 10, 40], graphite, [0, 0, 0], 2);
    kit.turned([714, y, z], [1, 0, 0], [[0, 13], [6, 13]], steel, 10);
    kit.turned([776, y, z], [1, 0, 0], [[-6, 13], [0, 13]], steel, 10);
    if (kit.near) kit.hose([[720, y, z], [745, y, z], [770, y, z]], 11.5, copper, 5, 8);
    else kit.turned([720, y, z], [1, 0, 0], [[0, 11], [50, 11]], copper, 10);
    kit.turned([806, 199, 84 * s], [0, 1, 0], [[0, 10], [13, 10], [17, 6]], steel, 8);
    kit.turned([806, 216, 84 * s], [0, 1, 0], [[0, 5.5], [6, 5.5], [8, 3]], blue, 6);
    // hoses: the coil to the reactor, the canister to the vent, the reactor to the roof
    kit.hose([[776, y, z], [792, y + 1, z - 6 * s], [799, 219, 50 * s], [790, 214, 34 * s]], 4.6, black, 5, 5);
    kit.hose([[812, 208, 88 * s], [840, 204, 98 * s], [868, 207, 100 * s], [892, 206, 92 * s]], 4.6, black, 6, 5);
    kit.pipe(kit.way([[759, 238, 14 * s], [738, 250, 24 * s], [708, 257, 34 * s], [676, 261, 40 * s]], 8), 2.6, s > 0 ? red : yellow, 4);
    kit.pipe(kit.way([[714, y + 2, z], [700, 230, z - 4 * s], [688, 246, z - 10 * s], [674, 260, z - 14 * s]], 6), 2.6, copper, 4);
  }
}

/** One of the two big vents at the tail: a box cut on the slant, open behind, with bars across. */
function vent(kit: Kit, s: number) {
  const inner = 41 * s, outer = 104 * s, wall = 3 * s;
  // the outline from the side: the foot, the front, the slanting top, the mouth and the slanting floor
  const side: [number, number][] = [[896, 184], [896, 227], [982, 273], [999, 190], [948, 158]];
  const ring = (z: number, pick = side) => pick.map(([x, y]) => new THREE.Vector3(x, y, z));
  for (const [z, way] of [[outer, s], [inner, -s]]) kit.lid(ring(z), new THREE.Vector3(0, 0, way), graphite);
  const skin = (from: number, to: number, paint: Paint) => {
    const [a, b] = [side[from], side[to]];
    kit.plate([[a[0], a[1], inner], [a[0], a[1], outer], [b[0], b[1], outer], [b[0], b[1], inner]], paint);
  };
  skin(0, 1, graphite); skin(1, 2, graphite); skin(3, 4, graphite); skin(4, 0, graphite);
  // deep inside: a dark back with a glow at its foot
  kit.plate([[952, 170, inner], [952, 170, outer], [934, 246, outer], [934, 246, inner]], black);
  if (!kit.far) kit.plate([[955, 178, inner + 12 * s], [955, 178, outer - 12 * s], [949, 204, outer - 12 * s], [949, 204, inner + 12 * s]], ember);
  // a steel frame round the mouth, and the bars across it
  const mouth = (t: number, back = 0): P => [mix(999, 982, t) + back, mix(190, 273, t), 0];
  const middle = (inner + outer) / 2, wide = Math.abs(outer - inner);
  const bar = (t: number, thick: number, paint: Paint, back = 0) => {
    const [x, y] = mouth(t, back);
    kit.box([x, y, middle], [thick, thick, wide + 1], paint, [0, 0, 11.5]);
  };
  bar(0, 4, steel); bar(1, 4, steel);
  if (!kit.far) {
    for (const t of kit.near ? [0.2, 0.4, 0.6, 0.8] : [0.33, 0.66]) bar(t, 2.4, steel, -2);
    for (const z of [inner + wall / 2, outer - wall / 2]) kit.box([990.5, 231.5, z], [4, 85, 3.4], steel, [0, 0, 11.5]);
  }
  // a rib over the slanting top, and the bracket down to the tail
  if (kit.near) {
    kit.box([939, 251.5, middle], [4, 3, wide + 2], gunmetal, [0, 0, 28]);
    for (const z of [inner + 14 * s, outer - 14 * s]) kit.box([922, 178, z], [6, 34, 5], steel, [0, 0, 38]);
  }
}

/** The vents in the rear quarters, in place of the side glass: slats under the sloping pillar. */
function louvres(kit: Kit, s: number) {
  if (kit.far) return;
  for (const y of kit.near ? [194, 203, 212, 221] : [196, 212]) {
    const end = 686 + (238 - y) / 0.2634 - 10, start = 691, z = (x: number) => s * (mix(163, 125 + (x - 684) * 0.115, (y - 172) / (240.5 - (x - 686) * 0.2634 - 172)) + 3);
    const a = v([start, y, z(start)]), b = v([end, y, z(end)]), out = 7 * s;
    // a slat leaning out and down
    const edge = (p: THREE.Vector3, dy: number, dz: number) => p.clone().add(new THREE.Vector3(0, dy, dz));
    kit.skin([[edge(a, 4, -2 * s), edge(b, 4, -2 * s)], [edge(a, -1, out), edge(b, -1, out)], [edge(a, -3, out), edge(b, -3, out)], [edge(a, -3, -2 * s), edge(b, -3, -2 * s)]], gunmetal, { flat: true });
  }
}

/** The gear on the bonnet, set square on its slope, and what runs from it. */
function bonnet(kit: Kit) {
  const tilt = 5.3, slope = Math.tan(THREE.MathUtils.degToRad(tilt)), cx = 198;
  /** a place on the bonnet: along and across from the middle of the gear, and up off the panel */
  const on = (x: number, up: number, z: number): P => [cx + x - up * slope, read(BONNET, cx + x) + up, z];
  const box = (x: number, up: number, z: number, size: P, paint: Paint, chamfer = 0) => kit.box(on(x, up, z), size, paint, [0, 0, tilt], chamfer);
  if (kit.far) { box(0, 9, 0, [112, 18, 104], graphite); return; }
  box(0, 2, 0, [124, 5, 116], graphite, 1.5);
  // the finned block
  box(-24, 9, 26, [64, 12, 50], black, 1.5);
  for (const z of kit.near ? span(5, 47, 8) : []) box(-24, 18, z, [62, 8, 2.2], gunmetal);
  // the steel case with its warning plate and a filler on top
  box(-30, 14, -30, [54, 23, 48], steel, 2.5);
  if (kit.near) {
    const [x, y, z] = on(-57.6, 14, -30);
    kit.plate([[x, y - 8, z - 10], [x, y - 8, z + 10], [x + 0.8, y + 8, z + 10], [x + 0.8, y + 8, z - 10]], yellow);
    kit.plate([[x - 0.5, y - 5, z - 5], [x - 0.5, y - 5, z + 5], [x, y + 5, z + 0.6], [x, y + 5, z - 0.6]], black);
  }
  kit.turned(on(-28, 25, -30), [-slope, 1, 0], [[0, 6], [8, 6], [10, 4]], brass, 8);
  // three capacitors behind, glowing at the foot
  for (const z of [-34, -8, 18]) {
    kit.turned(on(33, 4, z), [-slope, 1, 0], [[0, 10.5], [5, 10.5]], blue, 8);
    kit.turned(on(33, 9, z), [-slope, 1, 0], [[0, 9.5], [14, 9.5], [17, 6]], copper, 8);
  }
  box(34, 8, 43, [38, 12, 20], gunmetal, 2);
  // a canister along the side
  kit.turned(on(-38, 9, -70), [1, slope, 0], [[0, 5], [3, 8], [62, 8], [65, 5]], steel, 8);
  kit.turned(on(27, 9, -70), [1, slope, 0], [[0, 5], [10, 5]], brass, 8);
  // leads between them and back under the screen
  kit.pipe(kit.way([on(37, 9, -70), on(58, 8, -66), on(60, 7, -44), on(44, 7, -36)], 7), 2.6, red, 4);
  kit.pipe(kit.way([on(-57, 8, -44), on(-76, 4, -42), on(-82, 3.4, 0), on(-74, 4, 36), on(-56, 8, 34)], 10), 3, black, 5);
  kit.pipe(kit.way([on(53, 8, 43), on(74, 4, 44), on(94, 3, 40), on(118, 2, 34)], 6), 3, black, 5);
  kit.pipe(kit.way([on(53, 6, -8), on(76, 4, -6), on(98, 3, -14), on(118, 2, -24)], 6), 2.4, copper, 4);
  // a ribbed hose down each edge of the bonnet, in steel unions
  for (const s of [1, -1]) {
    const lie = (x: number, z: number, up = 5.4): P => [x, read(BONNET, x) + up - Math.max(0, z - 100) * 0.05, z * s];
    kit.hose([lie(98, 150), lie(150, 152), lie(210, 153), lie(268, 154)], 5.4, black, 14, 5);
    kit.pipe(kit.way([lie(268, 154), lie(290, 154), lie(306, 148), lie(318, 134, 2)], 6), 4, steel, 6);
    kit.pipe(kit.way([lie(99, 150), lie(88, 150, 4), lie(80, 150, -3)], 5), 4, steel, 6);
    for (const x of [102, 268]) kit.turned(lie(x - 5, x === 102 ? 150 : 154), [1, 0.08, 0], [[0, 6.6], [10, 6.6]], gunmetal, 7);
  }
}

/** The front: lamps, grille, the irons on the bumper, the number plate and the lamps under it. */
function front(kit: Kit) {
  // how far back the body's face is: the lamps' frames, and the bumper's rails
  const face = (y: number, z: number) => 34 + (y - 100) * 0.4 + Math.max(0, z - 85) * 0.1;
  const rail = (z: number) => read([[0, 6], [85, 6], [100, 8], [140, 14.5], [155, 17], [185, 23.5], [193, 32]], Math.abs(z));
  for (const s of [1, -1]) {
    const panel = (z0: number, z1: number, y0: number, y1: number, back: number, paint: Paint) => kit.plate(
      [[face(y0, z0) + back, y0, z0 * s], [face(y0, z1) + back, y0, z1 * s], [face(y1, z1) + back, y1, z1 * s], [face(y1, z0) + back, y1, z0 * s]], paint);
    panel(86, 158, 100, 136.5, 7, black);
    panel(90, 155, 103, 134, 5.5, lens);
    // the lens is cut into upright prisms
    if (kit.near) for (const z of span(98, 147, 7)) panel(z - 0.5, z + 0.5, 103, 134, 4.9, { color: '#9aa3a8', finish: 'bright' });
    // blue lamps between the bumper's rails, in steel frames
    const lamp = (z0: number, z1: number, y0: number, y1: number, at: (z: number) => number, paint: Paint, lift: number) => kit.plate(
      [[at(z0) - lift, y0, z0 * s], [at(z1) - lift, y0, z1 * s], [at(z1) - lift, y1, z1 * s], [at(z0) - lift, y1, z0 * s]], paint);
    lamp(112, 180, 69, 87.5, rail, gunmetal, 0.5);
    lamp(118, 174, 72.5, 84, rail, blue, 1.4);
    const low = (z: number) => 36 + (z - 100) * 0.06;
    lamp(106, 160, 29, 46, low, gunmetal, 0);
    lamp(111, 155, 32, 43, low, blue, 1);
    if (kit.far) continue;
    for (const z of [64, 104, 184]) kit.box([rail(z) - 1, 78.5, z * s], [5, 38, 9], steel, [0, Math.atan2(rail(z + 4) - rail(z - 4), 8) * -s * 57.3, 0]);
    kit.turned([30, 47, 78 * s], [0, 0, s], [[-9, 5.6], [-1, 5.6]], gunmetal, 8);
    kit.pipe(kit.way([[30, 47, 74 * s], [30.5, 47, 84 * s], [35, 47, 91 * s], [46, 47, 93 * s]], 5), 4, steel, 6);
  }
  if (!kit.far) kit.pipe([v([30, 47, -76]), v([29, 47, 0]), v([30, 47, 76])], 4, steel, 7);
  // the grille's bars and the maker's badge
  for (const y of kit.far ? [] : kit.near ? [105, 113, 121, 129, 137] : [109, 121, 133]) {
    const at = (z: number, d: number, dy: number) => new THREE.Vector3(face(y, 0) + 2 + d + 0.0007 * z * z, y + dy, z);
    const zs = kit.near ? [-85, -42, 0, 42, 85] : [-85, 85];
    kit.skin([[4, 2.6], [0, 1.2], [0, -1.2], [4, -2.6]].map(([d, dy]) => zs.map(z => at(z, d, dy))), graphite, { flat: true });
  }
  // the plate
  kit.box([2.6, 78.5, 0], [4, 31, 108], steel);
  kit.plate([[0.2, 65, -51.5], [0.2, 65, 51.5], [0.2, 92, 51.5], [0.2, 92, -51.5]], black);
  if (!kit.near) return;
  // seen from in front the car's left is on the right
  strokes(kit, '2108', -0.3, 78.5, 15, 10.5, 2.6, 8, white);
  strokes(kit, 'ВАЗ', face(121, 0) - 0.6, 121, 10.5, 8, 1.9, 4, steel);
  kit.plate([[face(121, 0) + 0.2, 113, -20], [face(121, 0) + 0.2, 113, 20], [face(121, 0) + 0.2, 129, 20], [face(121, 0) + 0.2, 129, -20]], black);
}

/** Signs as strokes in a box 1 wide and 1 high. */
const signs: Record<string, number[][]> = {
  0: [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0]], 1: [[0.5, 0, 0.5, 1], [0.5, 1, 0.15, 0.72]],
  2: [[0, 1, 1, 1], [1, 1, 1, 0.5], [1, 0.5, 0, 0.5], [0, 0.5, 0, 0], [0, 0, 1, 0]],
  8: [[0, 0, 1, 0], [1, 0, 1, 1], [1, 1, 0, 1], [0, 1, 0, 0], [0, 0.5, 1, 0.5]],
  В: [[0, 0, 0, 1], [0, 1, 0.85, 1], [0.85, 1, 0.85, 0.52], [0, 0.52, 1, 0.52], [1, 0.52, 1, 0], [1, 0, 0, 0]],
  А: [[0, 0, 0.5, 1], [0.5, 1, 1, 0], [0.2, 0.35, 0.8, 0.35]],
  З: [[0, 1, 1, 1], [1, 1, 1, 0], [0.25, 0.52, 1, 0.52], [1, 0, 0, 0]],
};

/** Writes `text` on a face looking forward at `x`, its middle at height `y`. */
function strokes(kit: Kit, text: string, x: number, y: number, high: number, wide: number, thick: number, gap: number, paint: Paint) {
  const left = -(text.length * wide + (text.length - 1) * gap) / 2, t = thick / 2;
  [...text].forEach((sign, i) => {
    for (const [a, b, c, d] of signs[sign]) {
      const from = [left + i * (wide + gap) + a * wide, y + (b - 0.5) * high], to = [left + i * (wide + gap) + c * wide, y + (d - 0.5) * high];
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]), u = [(to[0] - from[0]) / length * t, (to[1] - from[1]) / length * t];
      const corner = (p: number[], along: number, across: number): P => [x, p[1] + u[1] * along + u[0] * across, p[0] + u[0] * along - u[1] * across];
      kit.plate([corner(from, -1, -1), corner(to, 1, -1), corner(to, 1, 1), corner(from, -1, 1)], paint);
    }
  });
}

/** Wipers, door handles and exhausts. */
function trim(kit: Kit) {
  if (kit.far) return;
  for (const z of [-92, 14]) {
    const tip = z + 88, lift = 3.2;
    const at = (y: number, zz: number): P => [screen(y, zz) - lift, y + 1, zz];
    if (kit.near) {
      kit.pipe([v([333, 180, z]), v(at(186, z + 30)), v(at(191, z + 50))], 1.5, black, 4);
      kit.pipe([v(at(186, z + 6)), v(at(191, z + 50)), v(at(194, tip))], 1.2, black, 3);
      kit.turned([332, 176, z], [-0.4, 1, 0], [[0, 3.4], [5, 3.4]], black, 6);
    }
  }
  for (const s of [1, -1]) {
    kit.box([589, 148, 190.5 * s], [42, 7.5, 6], black, [0, 0, 0], 1.5);
    for (const z of [62, 84]) {
      kit.turned([904, 41, z * s], [1, 0, 0], [[0, 8.5], [34, 8.5]], steel, 9);
      kit.turned([937, 41, z * s], [1, 0, 0], [[0, 6.5], [1.2, 6.5]], black, 7);
    }
  }
}

/** Everything fitted to the car's bare body (timeMachineBody.mjs). It does not depend on how the game measures the car. */
export function timeMachineParts(detail: Detail): LitParts {
  const kit = new Kit(detail);
  for (const s of [1, -1]) {
    looms(kit, s);
    bands(kit, s);
    louvres(kit, s);
    vent(kit, s);
  }
  roofLoom(kit);
  reactor(kit);
  bonnet(kit);
  front(kit);
  trim(kit);
  return kit.parts;
}
