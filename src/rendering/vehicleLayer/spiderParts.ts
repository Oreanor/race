import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { axleDrum, drum, facet, wedge, wedgeTaper } from '../mech/facets.ts';
import { frontEye } from '../mech/eyeSockets.ts';

// The spider's parts, built once and shared by every spider: each part's pieces merged into one
// geometry per paint. A heavy machine: a faceted egg of an abdomen with twin yellow bands down its
// back and slatted grilles on its flanks, a thorax with a vented deck and yellow-ringed hip
// sockets, an angular head with a yellow brow plate, slanted red eyes and twin barrels under the
// chin; legs as flat blades with yellow stripes, a yellow knee cap and black tips.

export type SpiderPaint = 'armor' | 'dark' | 'belly' | 'trim' | 'steel' | 'black' | 'eyes';
export type SpiderShape = [SpiderPaint, THREE.BufferGeometry][];
type Pieces = Partial<Record<SpiderPaint, THREE.BufferGeometry[]>>;

/** Where the hips are (the right side; the left mirrors it) and where the feet stand at rest. */
export const SPIDER_STANCE = [
  { hip: [1.38, 3.35, 2.1], foot: [5.8, 0, 5.6], thigh: 3.8, shin: 4.25 },
  { hip: [1.74, 3.5, 0.1], foot: [7, 0, 0.45], thigh: 4.0, shin: 4.65 },
  { hip: [1.74, 3.68, -2.05], foot: [6.15, 0, -5.9], thigh: 3.95, shin: 4.5 },
] as const;

/** The guns' pivots (the right one; the left mirrors it) and how far forward their muzzles are. */
export const SPIDER_GUN = { x: 0.55, y: 3.3, z: 3.95, length: 2.65 };

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), V(1, 1, 1));
const add = (into: Pieces, paint: SpiderPaint, geometry: THREE.BufferGeometry, matrix?: THREE.Matrix4) => {
  if (matrix) geometry.applyMatrix4(matrix);
  (into[paint] ??= []).push(geometry);
  return geometry;
};
const F = (w: number, h: number, d: number, chamfer = 0.16, back = 1, front = 1) => facet(w, h, d, chamfer, back, front);
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
/** Turn a piece so its y lies along `normal` and its z along `forward` (as far as it can), at `point`. */
const placeOn = (geometry: THREE.BufferGeometry, point: THREE.Vector3, normal: THREE.Vector3, forward = V(0, 0, 1)) => {
  const y = normal.clone().normalize();
  const z = forward.clone().addScaledVector(y, -forward.dot(y)).normalize();
  return geometry.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z).setPosition(point));
};
const plain = (geometry: THREE.BufferGeometry) => {
  const out = geometry.index ? geometry.toNonIndexed() : geometry;
  for (const name of Object.keys(out.attributes)) if (name !== 'position' && name !== 'normal') out.deleteAttribute(name);
  if (!out.getAttribute('normal')) out.computeVertexNormals();
  out.clearGroups();
  return out;
};
const bake = (into: Pieces): SpiderShape =>
  (Object.entries(into) as [SpiderPaint, THREE.BufferGeometry[]][]).map(([paint, list]) => [paint, mergeGeometries(list.map(plain), false)!]);

// ── the abdomen: an egg; points on it by direction from its middle
export const SPIDER_ABDOMEN = { center: V(0, 5.25, -3.0), radius: V(2.75, 1.95, 2.85) };
const onShell = (direction: THREE.Vector3) => {
  const { center, radius } = SPIDER_ABDOMEN;
  const d = direction.clone().normalize();
  return { point: d.clone().multiply(radius).add(center), normal: V(d.x / radius.x, d.y / radius.y, d.z / radius.z).normalize() };
};
/** A plate lying on the egg, `lift` proud of it, over the directions `direction(u, v)` (u, v 0…1): its top, underside and edges. */
function shellPatch(direction: (u: number, v: number) => THREE.Vector3, nu: number, nv: number, lift: number, sink = 0.08) {
  const outer: THREE.Vector3[] = [], inner: THREE.Vector3[] = [];
  const centroid = V();
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
    const { point, normal } = onShell(direction(i / nu, j / nv));
    outer.push(point.clone().addScaledVector(normal, lift));
    inner.push(point.clone().addScaledVector(normal, -sink));
    centroid.add(point);
  }
  centroid.divideScalar(outer.length);
  const index = (i: number, j: number) => i * (nv + 1) + j;
  const values: number[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, out: THREE.Vector3) => {
    const n = V().subVectors(b, a).cross(V().subVectors(c, a));
    if (n.lengthSq() < 1e-12) n.subVectors(c, a).cross(V().subVectors(d, a));
    for (const p of n.dot(out) >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) values.push(p.x, p.y, p.z);
  };
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const c = [index(i, j), index(i + 1, j), index(i + 1, j + 1), index(i, j + 1)];
    const out = V().subVectors(outer[c[0]], inner[c[0]]);
    quad(outer[c[0]], outer[c[1]], outer[c[2]], outer[c[3]], out);
    quad(inner[c[0]], inner[c[1]], inner[c[2]], inner[c[3]], out.negate());
  }
  const wall = (p: number, q: number) => quad(outer[p], outer[q], inner[q], inner[p],
    V().addVectors(outer[p], outer[q]).multiplyScalar(0.5).sub(centroid));
  for (let j = 0; j < nv; j++) { wall(index(0, j), index(0, j + 1)); wall(index(nu, j), index(nu, j + 1)); }
  for (let i = 0; i < nu; i++) { wall(index(i, 0), index(i + 1, 0)); wall(index(i, nv), index(i + 1, nv)); }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(values, 3));
  geometry.computeVertexNormals();
  return geometry;
}
/** Along the back: across from x0 to x1 (shares of the half width), from a0 (behind) over the top to a1 (in front). */
const backBand = (x0: number, x1: number, a0: number, a1: number) => (u: number, v: number) => {
  const x = THREE.MathUtils.lerp(x0, x1, u), a = THREE.MathUtils.lerp(a0, a1, v), r = Math.sqrt(1 - x * x);
  return V(x, r * Math.sin(a), -r * Math.cos(a));
};
/** On a flank: up from w0 to w1, along from z0 to z1. */
const flank = (side: number, w0: number, w1: number, z0: number, z1: number) => (u: number, v: number) =>
  V(side, THREE.MathUtils.lerp(w0, w1, u), THREE.MathUtils.lerp(z0, z1, v));

function abdomen(): SpiderShape {
  const into: Pieces = {};
  const { center, radius } = SPIDER_ABDOMEN;
  // dark (the paint) above the belt, light grey under it
  const BELT = Math.PI * 0.6;
  add(into, 'armor', new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, 0, BELT).scale(radius.x, radius.y, radius.z).translate(center.x, center.y, center.z));
  add(into, 'belly', new THREE.SphereGeometry(1, 14, 10, 0, Math.PI * 2, BELT, Math.PI - BELT).scale(radius.x, radius.y, radius.z).translate(center.x, center.y, center.z));
  // a dark rim along the belt line
  // (latitude just under the belt, longitude from near the front round the flank to near the back)
  for (const side of [-1, 1]) add(into, 'dark', shellPatch((u, v) => {
    const lat = THREE.MathUtils.lerp(Math.asin(-0.37), Math.asin(-0.27), u), lon = THREE.MathUtils.lerp(0.55, 2.75, v);
    return V(side * Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));
  }, 1, 12, 0.045));
  // twin yellow bands down the back, a dark seam between, and a dark saddle across them toward the back
  for (const s of [-1, 1]) add(into, 'trim', shellPatch(backBand(s * 0.13, s * 0.37, 0.32, 2.48), 2, 14, 0.06));
  add(into, 'dark', shellPatch(backBand(-0.075, 0.075, 0.26, 2.56), 1, 14, 0.045));
  add(into, 'dark', shellPatch(backBand(-0.5, 0.5, 0.86, 1.0), 6, 1, 0.09));
  // a slatted grille on each flank, a yellow dash under it toward the front
  for (const side of [-1, 1]) {
    add(into, 'dark', shellPatch(flank(side, -0.06, 0.34, -0.48, 0.3), 3, 4, 0.06));
    for (let k = 0; k < 4; k++) {
      const z0 = -0.39 + k * 0.18;
      add(into, 'trim', shellPatch(flank(side, 0.01, 0.27, z0, z0 + 0.085), 2, 1, 0.12));
    }
    add(into, 'trim', shellPatch(flank(side, -0.2, -0.13, 0.02, 0.5), 1, 3, 0.06));
  }
  // the collar onto the thorax: a dark drum and a ridge round it
  add(into, 'dark', drum(1.25, 0.8), at(0, 4.85, -0.35));
  add(into, 'dark', drum(1.38, 0.2), at(0, 4.85, -0.62));
  // a sensor block on the top, to the right of the bands
  const sensor = onShell(backBand(0.55, 0.55, 2.0, 2.0)(0, 0));
  add(into, 'steel', placeOn(F(0.55, 0.36, 0.85, 0.08), sensor.point.clone().addScaledVector(sensor.normal, 0.1), sensor.normal));
  add(into, 'black', placeOn(box(0.32, 0.06, 0.5), sensor.point.clone().addScaledVector(sensor.normal, 0.29), sensor.normal));
  // the spinneret, under the back: the web comes out of it
  const tail = onShell(V(0, -0.5, -0.87));
  const along = new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), tail.normal);
  const nozzle = (geometry: THREE.BufferGeometry, out: number) =>
    geometry.applyQuaternion(along).translate(...tail.point.clone().addScaledVector(tail.normal, out).toArray() as [number, number, number]);
  add(into, 'steel', nozzle(drum(0.46, 0.5), 0.05));
  add(into, 'dark', nozzle(drum(0.32, 0.5), 0.35));
  add(into, 'trim', nozzle(drum(0.5, 0.1), 0.18));
  return bake(into);
}

function thorax(): SpiderShape {
  const into: Pieces = {};
  add(into, 'armor', F(3.1, 1.6, 4.2, 0.45, 0.8, 0.85), at(0, 4.35, 0.2));
  // the deck: a raised dark plate, a yellow vent on it with three slots
  add(into, 'dark', F(1.9, 0.26, 1.7, 0.1, 1, 0.9), at(0, 5.18, 1.1));
  add(into, 'trim', F(1.25, 0.1, 1.2, 0.05), at(0, 5.34, 1.1));
  for (const z of [0.76, 1.1, 1.44]) add(into, 'black', box(0.95, 0.06, 0.13), at(0, 5.39, z));
  // shoulder pods with a knob on each, side plates with yellow slats
  for (const side of [-1, 1]) {
    add(into, 'steel', F(0.55, 0.5, 1.0, 0.12), at(side * 1.1, 5.12, 1.25));
    add(into, 'steel', new THREE.CylinderGeometry(0.17, 0.2, 0.32, 8), at(side * 1.1, 5.48, 1.35));
    add(into, 'dark', F(0.22, 0.32, 0.6, 0.06), at(side * 1.1, 5.2, 0.55));
    const plate = at(side * 1.42, 4.5, 1.15, 0, -side * 0.06, side * 0.12);
    add(into, 'dark', F(0.16, 0.72, 1.25, 0.06), plate);
    for (const z of [-0.3, 0, 0.3]) add(into, 'trim', box(0.06, 0.42, 0.1), at(side * 0.08, 0, z).premultiply(plate));
  }
  // underneath: a light belly plate, a block forward for the front hips, a dark keel back to the rear ones
  add(into, 'belly', F(2.2, 0.45, 2.9, 0.15, 1, 0.8), at(0, 3.58, 0.15));
  add(into, 'dark', F(2.2, 0.7, 1.2, 0.2), at(0, 3.4, 2.0));
  add(into, 'dark', F(2.4, 1.1, 1.9, 0.35, 0.9, 1), at(0, 3.95, -2.0));
  // a hip socket at each leg: a dark drum with a yellow ring round it, a steel cap and the axle in from the body
  for (const { hip } of SPIDER_STANCE) for (const side of [-1, 1]) {
    const [x, y, z] = [side * hip[0], hip[1], hip[2]];
    add(into, 'dark', axleDrum(0.6, 0.52), at(x, y, z));
    add(into, 'trim', new THREE.TorusGeometry(0.6, 0.11, 6, 16).rotateY(Math.PI / 2), at(x, y, z));
    add(into, 'steel', axleDrum(0.3, 0.72), at(x, y, z));
    add(into, 'steel', axleDrum(0.32, 0.7), at(x - side * 0.5, y, z));
  }
  return bake(into);
}

const HEAD = { back: 2.0, length: 2.75, width: 3.0, height: 1.65, floor: 3.4,
  frontWidth: 0.62, frontHeight: 0.66, holdWidth: 0.25, holdTop: 0.3 };
/** The glass is just ahead of the dark mask. */
export const SPIDER_EYE = { x: 0.42, y: 4.18, z: HEAD.back + HEAD.length + 0.1 };
const headAt = (z: number) => {
  const t = THREE.MathUtils.clamp((z - HEAD.back) / HEAD.length, 0, 1);
  return { half: HEAD.width / 2 * wedgeTaper(t, HEAD.holdWidth, HEAD.frontWidth),
    top: HEAD.floor + HEAD.height * wedgeTaper(t, HEAD.holdTop, HEAD.frontHeight) };
};

function head(): SpiderShape {
  const into: Pieces = {};
  add(into, 'armor', wedge(HEAD.width, HEAD.height, HEAD.length, 0.5, HEAD.frontWidth, HEAD.frontHeight, HEAD.holdWidth, HEAD.holdTop),
    at(0, HEAD.floor + HEAD.height / 2, HEAD.back + HEAD.length / 2));
  const front = HEAD.back + HEAD.length;
  const crease = HEAD.back + HEAD.length * HEAD.holdTop;
  const slope = Math.atan((headAt(crease).top - headAt(front).top) / (front - crease));
  // the yellow brow plate down the slope to the face, a dark vent with three slots on the crown behind it
  const browZ = (crease + front) / 2 + 0.08;
  add(into, 'trim', F(1.0, 0.1, (front - crease) / Math.cos(slope) - 0.12, 0.04, 1, 0.78), at(0, headAt(browZ).top + 0.03, browZ, slope));
  add(into, 'dark', F(1.3, 0.12, 0.72, 0.05), at(0, headAt(2.4).top + 0.03, 2.4));
  for (const z of [2.2, 2.4, 2.6]) add(into, 'black', box(1.0, 0.06, 0.1), at(0, headAt(2.4).top + 0.1, z));
  // two steel lugs on the crown's corners
  for (const side of [-1, 1]) add(into, 'steel', F(0.36, 0.28, 0.55, 0.08), at(side * 1.05, headAt(2.3).top + 0.05, 2.3));
  // the face: a dark mask, a brow ridge over angry slanted eyes
  // (the eyes sit in a dark slot under the brow; a yellow tab on the nose between them, a grille under it)
  add(into, 'dark', F(1.6, 0.42, 0.14, 0.06, 1, 1), at(0, SPIDER_EYE.y, front));
  add(into, 'dark', F(1.85, 0.2, 0.42, 0.07), at(0, 4.42, front - 0.04, -0.12));
  add(into, 'trim', F(0.26, 0.3, 0.08, 0.03), at(0, 4.0, front + 0.04));
  add(into, 'dark', F(0.95, 0.3, 0.1, 0.04), at(0, 3.72, front));
  for (const x of [-0.3, -0.1, 0.1, 0.3]) add(into, 'black', box(0.08, 0.22, 0.05), at(x, 3.72, front + 0.05));
  for (const side of [-1, 1]) {
    const eye = frontEye(side, 0.69);
    const mount = at(side * SPIDER_EYE.x, SPIDER_EYE.y, SPIDER_EYE.z, 0, 0, side * 0.1);
    add(into, 'black', eye.frame, mount);
    add(into, 'eyes', eye.glass, mount);
    // the cheeks: a dark plate on each, three yellow slats on it
    const z = 3.35;
    const cheek = at(side * (headAt(z).half + 0.03), 4.0, z, 0, -side * 0.27);
    add(into, 'dark', F(0.14, 0.78, 1.35, 0.05), cheek);
    for (const k of [-0.3, 0, 0.3]) add(into, 'trim', box(0.06, 0.46, 0.11), at(side * 0.07, 0.02, k).premultiply(cheek));
  }
  // the chin the barrels come out of, a light plate underneath
  add(into, 'dark', F(1.6, 0.6, 1.1, 0.2), at(0, 3.3, 4.3));
  add(into, 'belly', F(1.6, 0.2, 2.0, 0.08, 1, 0.75), at(0, 3.38, 3.0));
  return bake(into);
}

function gun(): SpiderShape {
  const into: Pieces = {};
  const tube = (r: number, length: number, z: number, paint: SpiderPaint, sides = 10) =>
    add(into, paint, new THREE.CylinderGeometry(r, r, length, sides).rotateX(Math.PI / 2), at(0, 0, z));
  // a laser emitter: the dark housing, a slim steel tube through a stack of cooling fins,
  // a faceted focusing head with a yellow band, the dark lens deep in its mouth
  const end = SPIDER_GUN.length;
  tube(0.3, 0.8, 0.3, 'dark', 8);
  tube(0.12, 1.9, 1.3, 'steel');
  for (let k = 0; k < 5; k++) tube(0.25, 0.06, 0.95 + k * 0.17, 'dark', 8);
  add(into, 'steel', new THREE.CylinderGeometry(0.2, 0.27, 0.62, 8).rotateX(Math.PI / 2).rotateZ(Math.PI / 8), at(0, 0, end - 0.31));
  tube(0.28, 0.07, end - 0.47, 'trim', 8);
  tube(0.21, 0.05, end - 0.005, 'dark', 8);
  tube(0.14, 0.04, end - 0.02, 'black', 12);
  return bake(into);
}

/** A bone's pieces lie along y from −0.5 (its start) to 0.5 (its end), scaled to its length when posed;
 * x is the axis of its hinges, +z the side the knee bends out to. Narrow it toward its end. */
const taper = (into: Pieces, end: number) => {
  for (const list of Object.values(into)) for (const geometry of list!) {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const f = THREE.MathUtils.lerp(1, end, THREE.MathUtils.clamp(position.getY(i) + 0.5, 0, 1));
      position.setX(i, position.getX(i) * f);
      position.setZ(i, position.getZ(i) * f);
    }
    geometry.computeVertexNormals();
  }
  return into;
};
const bone = (w: number, d: number, length: number, chamfer: number) => facet(w, d, length, chamfer).rotateX(-Math.PI / 2);

function thigh(): SpiderShape {
  const into: Pieces = {};
  add(into, 'armor', bone(0.78, 1.0, 1, 0.24));
  add(into, 'trim', box(0.3, 0.62, 0.05), at(0, 0.06, 0.505));
  add(into, 'dark', box(0.42, 0.7, 0.05), at(0, -0.02, -0.505));
  return bake(taper(into, 0.72));
}

function shin(): SpiderShape {
  const into: Pieces = {};
  add(into, 'armor', bone(0.62, 1.2, 1, 0.26));
  for (const side of [-1, 1]) add(into, 'trim', box(0.05, 0.5, 0.2), at(side * 0.315, 0.0, 0.08));
  add(into, 'trim', box(0.46, 0.16, 0.05), at(0, -0.36, 0.61));
  add(into, 'black', bone(0.66, 1.26, 0.22, 0.25), at(0, 0.39, 0));
  return bake(taper(into, 0.42));
}

function spike(): SpiderShape {
  const into: Pieces = {};
  add(into, 'black', bone(0.3, 0.55, 1, 0.1));
  return bake(taper(into, 0.15));
}

function knee(): SpiderShape {
  const into: Pieces = {};
  add(into, 'dark', axleDrum(0.5, 0.9));
  add(into, 'dark', axleDrum(0.27, 1.1));
  return bake(into);
}

let shapes: { abdomen: SpiderShape; thorax: SpiderShape; head: SpiderShape; gun: SpiderShape;
  thigh: SpiderShape; shin: SpiderShape; spike: SpiderShape; knee: SpiderShape } | null = null;

/** Every spider's parts (built on first use). */
export const spiderShapes = () => shapes ??= {
  abdomen: abdomen(), thorax: thorax(), head: head(), gun: gun(), thigh: thigh(), shin: shin(), spike: spike(), knee: knee(),
};
