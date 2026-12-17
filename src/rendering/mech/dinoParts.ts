import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// The T-rex mech's round parts, in the dragon's make (dragonModel builds its own): hinge hubs with a
// yellow ring, solids turned about an axis, bones extruded from their side outline, tiles laid on a
// tapering plate, ribbed ball joints, hooked claws and the slit eye in its black frame.
// Frame as the mech's: +z forward, +y up, +x the beast's left.

/**
 * `make`, worked out once for the same arguments: a T-rex repeats its joints from leg to leg, and every
 * T-rex repeats the last one (a battle's froze the game for a quarter of a second). A fresh copy each time.
 */
const remembered = <A extends unknown[]>(make: (...args: A) => THREE.BufferGeometry) => {
  const made = new Map<string, THREE.BufferGeometry>();
  return (...args: A) => {
    const key = JSON.stringify(args);
    let geometry = made.get(key);
    if (!geometry) made.set(key, geometry = make(...args));
    return geometry.clone();
  };
};

/** A solid turned about the x axis from its outline, (radius, x) points from the inner end round to the
 * outer; `outward` which way its +x faces. Soft round the turn, hard at the outline's corners. */
export const spun = remembered<[outline: number[][], outward?: number, segments?: number]>((outline, outward = 1, segments = 32) => toCreasedNormals(new THREE.LatheGeometry(
  outline.map(([r, x]) => new THREE.Vector2(Math.max(r, 0.001), x)), segments).rotateZ(-outward * Math.PI / 2), 0.5));

/** A copy of `geometry` laid where it goes in its part (at x, y, z, turned by rx, ry, rz): positions and
 * normals only, ready to merge with the part's other pieces of the same material. */
export const pieceAt = (geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
  const copy = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  for (const name of Object.keys(copy.attributes)) if (name !== 'position' && name !== 'normal') copy.deleteAttribute(name);
  copy.clearGroups();
  if (!copy.getAttribute('normal')) copy.computeVertexNormals();
  return copy.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
};

/** An outline of (z, y) points (and holes through it) extruded across x, `width` wide, its edges chamfered `bevel` in from the outline. */
export const extruded = remembered((outline: number[][], width: number, bevel: number, holes: number[][][] = []) => {
  // the outline clockwise, its holes the other way (as the extrusion takes them as they are then)
  const points = (list: number[][], clockwise: boolean) => {
    const vectors = list.map(([z, y]) => new THREE.Vector2(z, y));
    return THREE.ShapeUtils.isClockWise(vectors) === clockwise ? vectors : vectors.reverse();
  };
  const shape = new THREE.Shape(points(outline, true));
  for (const hole of holes) shape.holes.push(new THREE.Path(points(hole, false)));
  const depth = Math.max(0.01, width - 2 * bevel);
  return toCreasedNormals(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel,
    bevelOffset: -bevel, bevelSegments: 1, curveSegments: 1 }).translate(0, 0, -depth / 2).rotateY(-Math.PI / 2).deleteAttribute('normal'), 0.5);
});

/** (z, y) points round a joint at (0, y), `r` out, from angle `from` to `to` (0 the front, π/2 up) */
export const arcRound = (y: number, r: number, from: number, to: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) => { const a = from + (to - from) * i / n; return [Math.cos(a) * r, y + Math.sin(a) * r]; });

/** A slot with round ends from (z, y0) down to (z, y1), `half` wide each way: a hole's outline. */
export const slot = (z: number, y0: number, y1: number, half: number) =>
  [...arcRound(y0 - half, half, 0, Math.PI, 8), ...arcRound(y1 + half, half, Math.PI, 2 * Math.PI, 8)].map(([dz, y]) => [z + dz, y]);

/** Narrowed across x as a bone hanging down from its top (y 0) tapers: `wide` there, `narrow` at `length` down. */
export const taperDown = (geometry: THREE.BufferGeometry, wide: number, narrow: number, length: number) => {
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    position.setX(i, position.getX(i) * THREE.MathUtils.lerp(1, narrow / wide, THREE.MathUtils.clamp(-position.getY(i) / length, 0, 1)));
  }
  return toCreasedNormals(geometry.deleteAttribute('normal'), 0.5);
};

export type HubPieces = Record<'armor' | 'stripe' | 'joint' | 'steel', THREE.BufferGeometry[]>;

/** A hinge hub on both faces of a part at (0, y, z), `half` out, `r` round: a disc ringed by an amber rim round its
 * edge, six steel bolts round its face, a black boss in the middle with a steel hex nut on it (`disc`, `ring`:
 * without the disc and its bolts, without the rim). `k` sizes how far each stands out. */
export const hingeHub = (into: HubPieces, y: number, z: number, r: number, half: number, disc = true, ring = true, k = 0.8) => {
  for (const s of [-1, 1]) {
    if (disc) {
      into.armor.push(pieceAt(spun([[0, -0.1 * k], [0.86 * r, -0.1 * k], [0.86 * r, 0.06 * k], [0.8 * r, 0.1 * k], [0, 0.1 * k]], s, 32), s * half, y, z));
      for (let i = 0; i < 6; i++) {
        const a = (i + 0.5) / 6 * Math.PI * 2;
        into.steel.push(pieceAt(new THREE.CylinderGeometry(0.06 * r, 0.07 * r, 0.06 * k, 6).rotateZ(Math.PI / 2),
          s * (half + 0.12 * k), y + Math.sin(a) * 0.66 * r, z + Math.cos(a) * 0.66 * r));
      }
    }
    if (ring) into.stripe.push(pieceAt(spun([[0.84 * r, -0.09 * k], [r, -0.09 * k], [r, 0.03 * k], [0.95 * r, 0.08 * k],
      [0.84 * r, 0.08 * k], [0.84 * r, -0.09 * k]], s, 40), s * half, y, z));
    into.joint.push(pieceAt(spun([[0, 0.08 * k], [0.46 * r, 0.08 * k], [0.46 * r, 0.16 * k], [0.4 * r, 0.2 * k], [0, 0.2 * k]], s, 24), s * half, y, z));
    into.steel.push(pieceAt(new THREE.CylinderGeometry(0.19 * r, 0.19 * r, 0.1 * k, 6).rotateZ(Math.PI / 2), s * (half + 0.24 * k), y, z));
  }
};

/** A closed loop of points round z, counter-clockwise seen from ahead: `rx` across, `ry` up. */
export const ringLoop = (sides: number, rx: number, ry: number, z: number, turn = 0.5, y = 0) => Array.from({ length: sides }, (_, k) => {
  const angle = (k + turn) / sides * Math.PI * 2;
  return new THREE.Vector3(Math.cos(angle) * rx, y + Math.sin(angle) * ry, z);
});

/**
 * A section of a head at `z`, `half` across, from `bottom` to `top`: domed over the top, squarer underneath where the
 * teeth hang (`round` and `flat`, 0…1, how square each half is). Counter-clockwise seen from ahead, as `ringLoop`.
 */
export const headLoop = (sides: number, half: number, bottom: number, top: number, z: number, round = 0.3, flat = 0.7) => {
  const middle = bottom + (top - bottom) * 0.42;
  return Array.from({ length: sides }, (_, k) => {
    const angle = (k + 0.5) / sides * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle);
    const e = 1 / (1 + 2 * (s >= 0 ? round : flat)), reach = s >= 0 ? top - middle : middle - bottom;
    return new THREE.Vector3(Math.sign(c) * Math.abs(c) ** e * half, middle + Math.sign(s) * Math.abs(s) ** e * reach, z);
  });
};

/** A faceted skin over a row of loops (each as many points, counter-clockwise seen from the last), flat caps on both ends. */
export const skinOver = (loops: THREE.Vector3[][], crease: number) => {
  const points: number[] = [];
  const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => { points.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); };
  for (let j = 0; j + 1 < loops.length; j++) {
    const from = loops[j], to = loops[j + 1];
    for (let k = 0; k < from.length; k++) {
      const next = (k + 1) % from.length;
      face(from[k], from[next], to[next]);
      face(from[k], to[next], to[k]);
    }
  }
  const first = loops[0], last = loops[loops.length - 1];
  for (let k = 1; k + 1 < first.length; k++) { face(first[0], first[k + 1], first[k]); face(last[0], last[k], last[k + 1]); }
  return toCreasedNormals(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), crease);
};

/** A faceted body of revolution about z: `profile` lists [z, radius] from the back forward; `wide` stretches it across x. */
export const lathe = (profile: number[][], sides: number, crease = 0.5, wide = 1) =>
  skinOver(profile.map(([z, radius]) => ringLoop(sides, radius * wide, radius, z)), crease);

/** The profile of a ribbed ball `radius` big about a pivot: rings from `from` to `to` degrees of latitude (0 at the pivot, ahead positive). */
export const ribbedBall = (radius: number, from: number, to: number, step: number) => {
  const profile: number[][] = [];
  for (let latitude = from, rib = 0; latitude <= to + 0.01; latitude += step, rib++) {
    const angle = latitude * Math.PI / 180;
    profile.push([radius * Math.sin(angle), radius * Math.cos(angle) * (rib % 2 ? 1 : 0.86)]);
  }
  return profile;
};

/** A raised tile on the top of a plate that lies along z about `centre` high (`up` -1: under it): at its foot `half(z)` wide from
 * `z0` to `z1` and sunk a little into the plate, whose top is `reach(z)` from its axis; `thick` proud of it, the edges of its face chamfered by `bevel`. */
export const tileOn = (half: (z: number) => number, reach: (z: number) => number, z0: number, z1: number, centre: number, thick: number, bevel: number, up = 1) => {
  const loop = (inset: number, lift: number) => {
    const points = [[1, z1 - inset], [1, z0 + inset], [-1, z0 + inset], [-1, z1 - inset]]
      .map(([side, z]) => new THREE.Vector3(side * (half(z) - inset), centre + up * (reach(z) + lift), z));
    return up > 0 ? points : points.reverse();
  };
  return skinOver([loop(0, -0.03), loop(0, thick - bevel), loop(bevel, thick)], 0.5);
};

/**
 * A plate lying on a curved skin, `point(u, v, lift)` the spot `lift` out from the skin at (u, v), each 0…1 across and
 * along it: its edges sunk `sink` into the skin, its top `thick` proud and chamfered by `bevel` (`inset` the chamfer
 * in u and v), sampled `nu` × `nv` so that it follows the skin's curve.
 */
export function skinPlate(point: (u: number, v: number, lift: number) => THREE.Vector3, thick: number, bevel: number,
  inset: [number, number], nu = 8, nv = 8, sink = 0.03) {
  const [bu, bv] = inset;
  const at = (iu: number, iv: number, i: number, j: number, lift: number) => point(iu + (1 - 2 * iu) * i / nu, iv + (1 - 2 * iv) * j / nv, lift);
  /** round the outline: along its first end, up the far side, back along the other end, down the near side */
  const loop = (iu: number, iv: number, lift: number) => {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i < nu; i++) out.push(at(iu, iv, i, 0, lift));
    for (let j = 0; j < nv; j++) out.push(at(iu, iv, nu, j, lift));
    for (let i = nu; i > 0; i--) out.push(at(iu, iv, i, nv, lift));
    for (let j = nv; j > 0; j--) out.push(at(iu, iv, 0, j, lift));
    return out;
  };
  const triangles: THREE.Vector3[][] = [];
  const layers = [loop(0, 0, -sink), loop(0, 0, thick - bevel), loop(bu, bv, thick)];
  for (let l = 0; l + 1 < layers.length; l++) {
    const below = layers[l], above = layers[l + 1];
    for (let k = 0; k < below.length; k++) {
      const next = (k + 1) % below.length;
      triangles.push([below[k], below[next], above[next]], [below[k], above[next], above[k]]);
    }
  }
  const top = (i: number, j: number) => at(bu, bv, i, j, thick);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) triangles.push([top(i, j), top(i + 1, j), top(i + 1, j + 1)], [top(i, j), top(i + 1, j + 1), top(i, j + 1)]);
  // wound to face out of the skin
  const middle = point(0.5, 0.5, 0), out = point(0.5, 0.5, 1).sub(middle);
  const facing = point(0.55, 0.5, 0).sub(middle).cross(point(0.5, 0.55, 0).sub(middle)).dot(out);
  const points: number[] = [];
  for (const [a, b, c] of triangles) for (const corner of facing < 0 ? [a, c, b] : [a, b, c]) points.push(corner.x, corner.y, corner.z);
  return toCreasedNormals(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), 0.5);
}

/** How many faces the T-rex's body and tail have round. */
export const SIDES = 12;

/** A ring of the body: [z, half across, half up, middle height]. */
export type Ring = number[];

/** The faceted skin over a row of rings, back to front. */
export const ringSkin = (rings: Ring[]) => skinOver(rings.map(([z, rx, ry, yc]) => ringLoop(SIDES, rx, ry, z, 0.5, yc)), 0.42);

/** The section between two rings at `z`: [half across, half up, middle height]. */
export const ringAt = (from: Ring, to: Ring) => (z: number) =>
  from.slice(1).map((value, j) => THREE.MathUtils.lerp(value, to[j + 1], (z - from[0]) / (to[0] - from[0])));

/**
 * A tile lying on face `k` of the twelve-sided skin (face 2 the top, 8 the bottom, 11 the left flank) between z0 and
 * z1, `at(z)` the section there: `margin` in from the face's edges, `thick` proud of it, its top's edges chamfered by
 * `bevel`. `shift(s)` sets it back by that much `s` (0…1) across the face (a chevron's half).
 */
export const faceTile = (at: (z: number) => number[], k: number, z0: number, z1: number, thick: number, bevel: number,
  margin = 0.05, shift: (s: number) => number = () => 0) => {
  const a0 = (k + 0.5) / SIDES * Math.PI * 2, a1 = (k + 1.5) / SIDES * Math.PI * 2;
  const point = (z: number, s: number, inset: number, lift: number) => {
    const along = z - shift(s);
    const [rx, ry, yc] = at(along);
    const x0 = rx * Math.cos(a0), y0 = yc + ry * Math.sin(a0), dx = rx * Math.cos(a1) - x0, dy = yc + ry * Math.sin(a1) - y0;
    const length = Math.hypot(dx, dy), edge = (margin + inset) / length;
    const u = edge + s * (1 - 2 * edge);
    return new THREE.Vector3(x0 + dx * u + dy / length * lift, y0 + dy * u - dx / length * lift, along);
  };
  const loop = (inset: number, lift: number) =>
    [point(z1 - inset, 0, inset, lift), point(z0 + inset, 0, inset, lift), point(z0 + inset, 1, inset, lift), point(z1 - inset, 1, inset, lift)];
  return skinOver([loop(0, -0.03), loop(0, thick - bevel), loop(bevel, thick)], 0.5);
};

/**
 * A plate bent over the twelve-sided skin from angle `from` to `to` (rad; 0 the left flank, π/2 the top, 3π/2 the
 * bottom) between z0 and z1, `at(z)` the section there: following the faces round, folded where they meet, `thick`
 * proud of them all the way, the top's edges chamfered by `bevel`.
 */
export const bandTile = (at: (z: number) => number[], from: number, to: number, z0: number, z1: number, thick: number, bevel: number) => {
  const step = Math.PI * 2 / SIDES;
  const path: { a: number; corner: boolean }[] = [{ a: from, corner: false }];
  for (let k = Math.ceil(from / step - 0.5); (k + 0.5) * step < to; k++) if ((k + 0.5) * step > from) path.push({ a: (k + 0.5) * step, corner: true });
  path.push({ a: to, corner: false });
  const vertex = (rx: number, ry: number, yc: number, k: number) => [rx * Math.cos((k + 0.5) * step), yc + ry * Math.sin((k + 0.5) * step)];
  /** a face's outward normal (counter-clockwise, so the edge turned clockwise) */
  const normal = (p0: number[], p1: number[]) => {
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1], length = Math.hypot(dx, dy);
    return [dy / length, -dx / length];
  };
  /** the point `lift` off the skin at z, at the angle of path point `j` (a fold: lifted along the mitre, so as thick) */
  const point = (z: number, j: number, lift: number) => {
    const [rx, ry, yc] = at(z), { a, corner } = path[j];
    const k = Math.round(a / step - 0.5);
    if (corner) {
      const here = vertex(rx, ry, yc, k), n0 = normal(vertex(rx, ry, yc, k - 1), here), n1 = normal(here, vertex(rx, ry, yc, k + 1));
      const mx = n0[0] + n1[0], my = n0[1] + n1[1], scale = 2 / (mx * mx + my * my);
      return new THREE.Vector3(here[0] + mx * scale * lift, here[1] + my * scale * lift, z);
    }
    const face = Math.floor(a / step - 0.5), p0 = vertex(rx, ry, yc, face), p1 = vertex(rx, ry, yc, face + 1);
    const t = (a - (face + 0.5) * step) / step, [nx, ny] = normal(p0, p1);
    return new THREE.Vector3(p0[0] + (p1[0] - p0[0]) * t + nx * lift, p0[1] + (p1[1] - p0[1]) * t + ny * lift, z);
  };
  const n = path.length - 1;
  /** the plate's outline `lift` off the skin, `inset` in at its ends: round the z0 edge one way, back along the z1 edge */
  const loop = (inset: number, lift: number) => {
    const out = [point(z1 - inset, 0, lift)];
    for (let j = 0; j <= n; j++) out.push(point(z0 + inset, j, lift));
    for (let j = n; j >= 1; j--) out.push(point(z1 - inset, j, lift));
    // its ends drawn in round the skin by `inset`
    const pull = (index: number, toward: number) => out[index].lerp(out[toward], Math.min(0.45, inset / Math.max(1e-6, out[index].distanceTo(out[toward]))));
    if (inset > 0) { pull(0, out.length - 1); pull(1, 2); pull(n + 1, n); pull(n + 2, n + 3 < out.length ? n + 3 : 0); }
    return out;
  };
  const layers = [loop(0, -0.03), loop(0, thick - bevel), loop(bevel, thick)];
  const points: number[] = [];
  const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => { points.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); };
  for (let l = 0; l + 1 < layers.length; l++) {
    const below = layers[l], above = layers[l + 1];
    for (let k = 0; k < below.length; k++) {
      const next = (k + 1) % below.length;
      face(below[k], below[next], above[next]);
      face(below[k], above[next], above[k]);
    }
  }
  // the top, quad by quad round the bend: index 1 + j on the z0 edge, the matching z1 point opposite
  const top = layers[2], far = (j: number) => top[j === 0 ? 0 : 2 * n + 2 - j];
  for (let j = 0; j < n; j++) {
    face(top[1 + j], top[2 + j], far(j + 1));
    face(top[1 + j], far(j + 1), far(j));
  }
  return toCreasedNormals(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), 0.5);
};

/** A claw from its root at (0, 0, 0) forward along z: a cone `r` round at the root, `length` long, its
 * axis bent down through `bend` (rad) to the point; a little narrower across than deep. */
export const talon = (length: number, r: number, bend: number, sides = 12, segments = 8) => {
  const geometry = new THREE.CylinderGeometry(0.012, r, length, sides, segments).rotateX(Math.PI / 2).translate(0, 0, length / 2);
  const position = geometry.getAttribute('position'), radius = length / bend;
  for (let i = 0; i < position.count; i++) {
    const a = position.getZ(i) / radius, lift = position.getY(i);
    position.setXYZ(i, position.getX(i) * 0.8, -radius * (1 - Math.cos(a)) + lift * Math.cos(a), radius * Math.sin(a) + lift * Math.sin(a));
  }
  return toCreasedNormals(geometry.deleteAttribute('normal').deleteAttribute('uv'), 0.9);
};

/** Pieces of one material as one geometry. */
export const fuse = (pieces: THREE.BufferGeometry[]) => mergeGeometries(pieces.map(piece => pieceAt(piece)));

/** How far the eye's ends lean (along per unit up): the back edge forward at the top, the front edge back. */
const EYE_LEAN = { back: 0.55, front: 0.9 };

// On the outer face of the glass, just inside the front rim, in the head's frame.
export const EYE_GLASS_FACE = 0.012;
export function slitLampPosition(socket: THREE.Object3D, flank: number, size = 1) {
  return new THREE.Vector3(flank * EYE_GLASS_FACE, 0, 0.24).multiplyScalar(size)
    .applyQuaternion(socket.quaternion).add(socket.position);
}

/**
 * A red slit eye as the dragon has it: a pane of glass set into the head's left flank (out along +x; `flank` -1
 * mirrors it to the right), a black frame sunk into the flank with only its rim standing proud, the glowing pane
 * down inside it. Both narrow toward the nose and lean, so the eye reads as a slit. `size` scales it.
 */
export function slitEye(frame: THREE.Material, glow: THREE.Material, flank: number, size = 1) {
  const outline = (d: number, h: number, front: number, at = 0) => [[-d / 2 - h / 2 * EYE_LEAN.back, -h / 2],
    [d / 2 + h / 2 * front * EYE_LEAN.front, -h / 2 * front], [d / 2 - h / 2 * front * EYE_LEAN.front, h / 2 * front],
    [-d / 2 + h / 2 * EYE_LEAN.back, h / 2]].map(([z, y]) => new THREE.Vector2((z + at) * size, y * size));
  /** a slab of the outline (less `hole`) from `from` to `to` out of the flank */
  const pane = (edge: THREE.Vector2[], hole: THREE.Vector2[] | null, from: number, to: number, bevel: number) => {
    const shape = new THREE.Shape(edge);
    if (hole) shape.holes.push(new THREE.Path([...hole].reverse()));
    const depth = Math.max(0.002, to - from - 2 * bevel);
    const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 1 });
    return toCreasedNormals(geometry.translate(0, 0, bevel - to).rotateY(-Math.PI / 2), Math.PI / 7);
  };
  const glass = outline(0.56, 0.26, 0.5, 0.02);
  const lens = new THREE.Group();
  lens.scale.x = flank;
  lens.add(new THREE.Mesh(pane(outline(0.72, 0.38, 0.65), glass, -0.12 * size, 0.035 * size, 0.015), frame));
  lens.add(new THREE.Mesh(pane(glass, null, -0.12 * size, EYE_GLASS_FACE * size, 0), glow));
  return lens;
}

// ── Pieces gathered by material on each rigid part, laid as one mesh each (the lizard builds this way too).

/** A part's pieces by material: armour, amber trim, black joints, steel, dark grey, the gunmetal underside, the glow. */
export type BeastPieces = HubPieces & Record<'dark' | 'under' | 'glow', THREE.BufferGeometry[]>;

/** The T-rex's paired dorsal stripes follow the actual skull surface down to the nose. */
export function skullPlates(into: BeastPieces, rings: THREE.Vector3[][], halfWidth: (z: number) => number) {
  for (const side of [-1, 1]) {
    const crown = rings.slice(0, -2);
    into.stripe.push(skinOver(crown.map((ring, i) => {
      // The two sloping faces on either side of the dark central ridge.
      const outer = ring[side > 0 ? 1 : 4], inner = ring[side > 0 ? 2 : 3];
      const tip = i === 0 || i === crown.length - 1;
      const at = (t: number, rise: number) => {
        const v = outer.clone().lerp(inner, tip ? 0.6 + (t - 0.6) * 0.55 : t);
        v.y += rise;
        return v;
      };
      const section = [at(0.94, -0.035), at(0.22, -0.035), at(0.22, 0.012),
        at(0.27, 0.028), at(0.89, 0.028), at(0.94, 0.012)];
      return side > 0 ? section : section.reverse();
    }), 0.45));

    // The brow sits below the crown and flows down to the bridge of the nose.
    const plate = (outline: number[][], x: number, width: number, bevel = 0.035) =>
      pieceAt(extruded(outline, width, bevel), side * x);
    into.joint.push(plate([[-0.06, 0.76], [0.25, 0.98], [0.87, 0.75], [0.79, 0.43],
      [0.43, 0.31], [0.05, 0.42]], 0.78, 0.15));
    into.dark.push(plate([[-0.6, 0.55], [-0.38, 0.92], [-0.08, 1.075], [0.35, 1.085], [0.69, 0.95],
      [0.89, 0.77], [0.79, 0.7], [0.32, 0.84], [0.11, 0.74], [-0.17, 0.46]], 0.68, 0.46, 0.045));
    into.under.push(plate([[-0.54, 0.42], [-0.21, 0.73], [0.12, 0.53], [0.26, 0.4],
      [0.65, 0.34], [0.82, 0.14], [0.56, -0.03], [0.08, -0.16], [-0.37, 0.04]], 0.75, 0.3, 0.055));
    into.dark.push(plate([[-0.41, 0.4], [-0.22, 0.59], [0.2, 0.26], [0.05, 0.03], [-0.26, 0.12]], 0.895, 0.06, 0.02));

    // Low relief on the side of the snout, with a larger hollow in front of the orbit.
    const snout = (outline: number[][], depth: number, holes: number[][][] = []) => {
      const geo = extruded(outline, 0.14, 0.016, holes);
      const p = geo.getAttribute('position');
      for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + side * (halfWidth(p.getZ(i)) + depth - 0.07));
      return toCreasedNormals(geo.deleteAttribute('normal'), 0.5);
    };
    const hollow = [[0.98, 0.38], [1.1, 0.57], [1.37, 0.53], [1.68, 0.35], [1.52, 0.16], [1.24, 0.12], [1.05, 0.2]];
    const nostril = [[2.02, 0.26], [2.16, 0.415], [2.31, 0.36], [2.19, 0.25], [2.08, 0.21]];
    into.joint.push(snout(hollow, 0.006), snout(nostril, 0.006));
    into.dark.push(snout([[0.79, 0.49], [0.94, 0.71], [1.32, 0.65], [1.78, 0.46],
      [1.86, 0.24], [1.58, 0.025], [1.16, 0.01], [0.9, 0.14]], 0.048, [hollow]));
    into.armor.push(snout([[1.86, 0.45], [2.12, 0.52], [2.34, 0.41], [2.43, 0.2],
      [2.17, 0.11], [1.98, 0.15]], 0.036, [nostril]));
  }
}

export const beastPieces = (): BeastPieces => ({ armor: [], stripe: [], joint: [], steel: [], dark: [], under: [], glow: [] });

/** Every piece of `into` moved by `matrix` (built along their own axis, then set into place). */
export const movePieces = (into: BeastPieces, matrix: THREE.Matrix4) => {
  for (const name of Object.keys(into) as (keyof BeastPieces)[]) for (const geometry of into[name]) geometry.applyMatrix4(matrix);
  return into;
};

/** The pieces of `from` added to `into`. */
export const addPieces = (into: BeastPieces, from: BeastPieces) => {
  for (const name of Object.keys(from) as (keyof BeastPieces)[]) into[name].push(...from[name]);
  return into;
};

/** A round housing on a flank where a limb turns (its face out along +x at `face`, `side` -1 mirrors it): domed back
 * into the body, an amber rim round its face studded with steel bolts, the black hub sunk inside the rim. */
export const limbHousing = (into: BeastPieces, side: number, face: number, y: number, z: number, r: number, bolts = 10) => {
  const lip = 0.1 * r, x = side * (face - lip);
  into.armor.push(pieceAt(spun([[0, -0.64 * r], [0.45 * r, -0.61 * r], [0.75 * r, -0.53 * r], [0.93 * r, -0.41 * r],
    [r, -0.3 * r], [r, lip - 0.3 * r], [0.975 * r, lip - 0.14 * r], [0.93 * r, lip - 0.04 * r], [0.9 * r, lip],
    [0.74 * r, lip], [0.73 * r, lip - 0.07 * r], [0, lip - 0.07 * r]], side, 40), x, y, z));
  into.stripe.push(pieceAt(spun([[0.74 * r, lip - 0.02 * r], [0.93 * r, lip - 0.02 * r], [0.93 * r, lip + 0.04 * r], [0.91 * r, lip + 0.07 * r],
    [0.76 * r, lip + 0.07 * r], [0.74 * r, lip + 0.04 * r], [0.74 * r, lip - 0.02 * r]], side, 40), x, y, z));
  into.dark.push(pieceAt(spun([[0, lip - 0.08 * r], [0.72 * r, lip - 0.08 * r], [0.72 * r, lip - 0.03 * r], [0, lip - 0.03 * r]], side, 32), x, y, z));
  into.joint.push(pieceAt(spun([[0.5 * r, lip - 0.04 * r], [0.66 * r, lip - 0.04 * r], [0.66 * r, lip], [0.5 * r, lip], [0.5 * r, lip - 0.04 * r]], side, 32), x, y, z));
  for (let i = 0; i < bolts; i++) {
    const a = (i + 0.5) / bolts * Math.PI * 2;
    into.steel.push(pieceAt(new THREE.CylinderGeometry(0.05 * r, 0.06 * r, 0.07 * r, 6).rotateZ(Math.PI / 2),
      x + side * (lip + 0.09 * r), y + Math.sin(a) * 0.835 * r, z + Math.cos(a) * 0.835 * r));
  }
};
