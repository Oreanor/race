import * as THREE from 'three';
import { registerBeastPaint } from './garagePaint.ts';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clipCraterSpoke } from '../../game/mech/craterRim.ts';
import { WORM_CRATER_RADIUS, WORM_CRATER_SIDES, WORM_RADIUS, WORM_SCALE } from '../../game/mech/MechSpec.ts';
import { WORM_RINGS, WORM_STATIONS, WORM_SLAM_HIT, WormBody, type WormArch, type WormRingPose, type WormSlam, type WormSwipe } from '../../game/mech/Worm.ts';
import { offsetPosition, type Position } from '../../game/VehicleController.ts';
import { cityHaze } from '../cityHaze.ts';
import { dinoMaterials } from '../mech/mechModel.ts';
import { frontEye } from '../mech/eyeSockets.ts';
import {
  addPieces, arcRound, beastPieces, extruded, fuse, hingeHub, lathe, movePieces, pieceAt, ribbedBall, skinOver, skinPlate, type BeastPieces,
} from '../mech/dinoParts.ts';
import type { Enu } from '../effects/WorldParticles.ts';

// The mech worm in the T-rex's colours, shaped о0ООО0о: seven round segments, small at the ends and biggest in the
// middle, each of three armour hoops laid like shingles; gunmetal plates over the back and down the flanks studded
// with steel, an amber stripe in each gap between them, a glowing slit low on each flank, black skids under the belly;
// black ribbed balls in the gaps with a glowing seam. At either end alike (no head to speak of: the front is whichever
// end it crawls toward) a round mouth: a lip ringed in amber, two red eyes on it, rows of steel teeth down a funnel
// to a burning throat, three curved jaws hinged round it.
// Each ring is its own group, put where the body (WormBody) lays it; underground a see-through
// outline of each ring shows through the ground and the houses.

/** the gap between two segments along the body (m): a joint ball fills it */
const WORM_GAP = 1.32 * WORM_SCALE;

export type WormRing = { group: THREE.Group; solid: THREE.Group };
export type WormModel = {
  root: THREE.Group;
  rings: WormRing[];
  /** the black ribbed balls between the segments, the first behind the front segment (turned halfway between them) */
  joints: THREE.Mesh[];
  /** underground: the whole body see-through, its outline drawn, seen through the ground and the houses */
  silhouette: WormSilhouette;
  /** the three jaws round the front end, each hinged at the rim (open: turned out about its own x) */
  jaws: THREE.Group[];
  /** the same three round the back end */
  pincers: THREE.Group[];
  /** the throat: where the fireballs come out (in the head ring's frame) */
  mouth: THREE.Object3D;
};

const GHOST_COLOR = new THREE.Color('#ff8a2a');

/** along the body and round it: how finely the see-through body is drawn */
const SILHOUETTE_ALONG = 72;
const SILHOUETTE_ROUND = 16;
/**
 * The worm under the ground: one smooth tube through the middles of its segments, as thick as they
 * are, tapering shut at both ends, filled faintly; round it a one-pixel line along the edge of its
 * outline as the eye sees it. Drawn over everything; only where the body is under.
 */
export class WormSilhouette {
  /** the tube and its outline together */
  readonly object = new THREE.Group();
  readonly mesh: THREE.Mesh;
  private readonly outline: THREE.LineLoop;
  private readonly edge: THREE.BufferAttribute;
  private readonly edgeShown: THREE.BufferAttribute;
  /** along the tube: where its middle is, which way it runs, how thick and how deep it is */
  private readonly middles = Array.from({ length: SILHOUETTE_ALONG }, () => new THREE.Vector3());
  private readonly runs = Array.from({ length: SILHOUETTE_ALONG }, () => new THREE.Vector3());
  private readonly thick = new Float32Array(SILHOUETTE_ALONG);
  private readonly under = new Float32Array(SILHOUETTE_ALONG);
  private readonly position: THREE.BufferAttribute;
  private readonly normal: THREE.BufferAttribute;
  private readonly depth: THREE.BufferAttribute;
  private readonly points = Array.from({ length: WORM_RINGS.length + 2 }, () => new THREE.Vector3());
  private readonly curve = new THREE.CatmullRomCurve3(this.points, false, 'centripetal');
  private readonly radii = new Float32Array(WORM_RINGS.length + 2);
  private readonly depths = new Float32Array(WORM_RINGS.length + 2);

  constructor() {
    const count = SILHOUETTE_ALONG * SILHOUETTE_ROUND;
    const geometry = new THREE.BufferGeometry();
    this.position = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    this.normal = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    this.depth = new THREE.BufferAttribute(new Float32Array(count), 1);
    for (const attribute of [this.position, this.normal, this.depth]) attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', this.position);
    geometry.setAttribute('normal', this.normal);
    geometry.setAttribute('depth', this.depth);
    const index: number[] = [];
    for (let i = 0; i < SILHOUETTE_ALONG - 1; i++) {
      for (let j = 0; j < SILHOUETTE_ROUND; j++) {
        const a = i * SILHOUETTE_ROUND + j, b = i * SILHOUETTE_ROUND + (j + 1) % SILHOUETTE_ROUND;
        index.push(a, a + SILHOUETTE_ROUND, b, b, a + SILHOUETTE_ROUND, b + SILHOUETTE_ROUND);
      }
    }
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(geometry, silhouetteMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 990;
    // the outline: down one side and back up the other, each point shown as far as the body there is under
    const line = new THREE.BufferGeometry();
    this.edge = new THREE.BufferAttribute(new Float32Array(SILHOUETTE_ALONG * 2 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.edgeShown = new THREE.BufferAttribute(new Float32Array(SILHOUETTE_ALONG * 2 * 4), 4).setUsage(THREE.DynamicDrawUsage);
    line.setAttribute('position', this.edge);
    line.setAttribute('color', this.edgeShown);
    this.outline = new THREE.LineLoop(line, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: false, depthWrite: false }));
    this.outline.frustumCulled = false;
    this.outline.renderOrder = 991;
    this.object.name = 'worm-silhouette';
    this.object.add(this.mesh, this.outline);
    this.object.visible = false;
  }

  /**
   * Draw the outline as seen from `eye` (in the scene's frame): along each side of the tube, the
   * points square both to the way it runs and to the eye, so the line follows the edge of its shape.
   */
  trace(eye: THREE.Vector3) {
    if (!this.object.visible) return;
    const local = this.object.worldToLocal(seen.copy(eye));
    const last = SILHOUETTE_ALONG * 2 - 1;
    for (let i = 0; i < SILHOUETTE_ALONG; i++) {
      const middle = this.middles[i];
      side.subVectors(local, middle).cross(this.runs[i]).normalize().multiplyScalar(this.thick[i]);
      const shown = smoothUnder(this.under[i]);
      this.edge.setXYZ(i, middle.x + side.x, middle.y + side.y, middle.z + side.z);
      this.edge.setXYZ(last - i, middle.x - side.x, middle.y - side.y, middle.z - side.z);
      this.edgeShown.setXYZW(i, GHOST_COLOR.r, GHOST_COLOR.g, GHOST_COLOR.b, shown);
      this.edgeShown.setXYZW(last - i, GHOST_COLOR.r, GHOST_COLOR.g, GHOST_COLOR.b, shown);
    }
    this.edge.needsUpdate = this.edgeShown.needsUpdate = true;
  }

  /** Lay the tube through the segments where they are now (in the worm's own frame), each with how deep it is. */
  update(rings: readonly WormRing[], depths: readonly number[]) {
    const last = rings.length - 1;
    rings.forEach((ring, i) => {
      this.points[i + 1].copy(ring.group.position);
      this.radii[i + 1] = WORM_RINGS[i].radius * 1.04;
      this.depths[i + 1] = depths[i];
    });
    // the two ends: just past the jaws, tapering shut
    direction.set(0, 0, 1).applyQuaternion(rings[0].group.quaternion);
    this.points[0].copy(rings[0].group.position).addScaledVector(direction, WORM_RINGS[0].length / 2 + 0.6 * WORM_SCALE);
    direction.set(0, 0, 1).applyQuaternion(rings[last].group.quaternion);
    this.points[last + 2].copy(rings[last].group.position).addScaledVector(direction, -(WORM_RINGS[last].length / 2 + 0.6 * WORM_SCALE));
    this.radii[0] = WORM_RINGS[0].radius * 0.3;
    this.radii[last + 2] = WORM_RINGS[last].radius * 0.3;
    this.depths[0] = depths[0];
    this.depths[last + 2] = depths[last];
    const stops = this.points.length - 1;
    for (let i = 0; i < SILHOUETTE_ALONG; i++) {
      const u = i / (SILHOUETTE_ALONG - 1);
      this.curve.getPoint(u, centre);
      this.curve.getTangent(u, tangent);
      const f = u * stops, k = Math.min(stops - 1, Math.floor(f)), w = f - k;
      const radius = this.radii[k] + (this.radii[k + 1] - this.radii[k]) * w;
      const deep = this.depths[k] + (this.depths[k + 1] - this.depths[k]) * w;
      this.middles[i].copy(centre);
      this.runs[i].copy(tangent);
      this.thick[i] = radius;
      this.under[i] = deep;
      // Transport the cross-section down the tube. Switching axes at a steep pitch twists a strip.
      if (i === 0) side.set(1, 0, 0).applyQuaternion(rings[0].group.quaternion);
      side.addScaledVector(tangent, -side.dot(tangent)).normalize();
      over.crossVectors(side, tangent).normalize();
      for (let j = 0; j < SILHOUETTE_ROUND; j++) {
        const a = (j / SILHOUETTE_ROUND) * Math.PI * 2;
        offset.copy(side).multiplyScalar(Math.cos(a)).addScaledVector(over, Math.sin(a));
        const v = i * SILHOUETTE_ROUND + j;
        this.normal.setXYZ(v, offset.x, offset.y, offset.z);
        this.position.setXYZ(v, centre.x + offset.x * radius, centre.y + offset.y * radius, centre.z + offset.z * radius);
        this.depth.setX(v, deep);
      }
    }
    this.position.needsUpdate = this.normal.needsUpdate = this.depth.needsUpdate = true;
  }
}

/** How much of the see-through body shows, as deep as it is: none of what is still out of the ground. */
const smoothUnder = (depth: number) => THREE.MathUtils.smoothstep(depth, 0.55, 0.85);
/** Faintly filled, only where the body is under the ground. */
function silhouetteMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { color: { value: GHOST_COLOR } },
    vertexShader: `
      attribute float depth;
      varying float vDepth;
      void main() {
        vDepth = depth;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 color;
      varying float vDepth;
      void main() {
        // tuned as canvas colour: to linear light, then out as the scene writes
        gl_FragColor = linearToOutputTexel(sRGBTransferEOTF(vec4(color, 0.08 * smoothstep(0.55, 0.85, vDepth))));
      }`,
    transparent: true, depthTest: false, depthWrite: false, side: THREE.FrontSide,
  });
}

/**
 * A crater where the worm went into the ground or came out: a dark hole, and round it about ten
 * shapeless pieces of what it chewed through, tipped every which way: slabs of asphalt on a road,
 * lumps of earth anywhere else. Geometry and materials shared by every crater.
 */
/** A lump with no shape to speak of: a sphere whose every corner is pushed in or out at random, squashed unevenly. */
function shapelessClod(seed: number) {
  let state = seed * 7919 % 233280;
  const random = () => ((state = (state * 9301 + 49297) % 233280) / 233280);
  const geometry = mergeCorners(new THREE.IcosahedronGeometry(1, 1));
  const position = geometry.getAttribute('position');
  const squash = [0.7 + random() * 0.6, 0.45 + random() * 0.4, 0.7 + random() * 0.6];
  for (let i = 0; i < position.count; i++) {
    const k = 0.55 + random() * 0.75;
    position.setXYZ(i, position.getX(i) * k * squash[0], position.getY(i) * k * squash[1], position.getZ(i) * k * squash[2]);
  }
  return toFlatFaces(geometry);
}
/** A piece broken out of a road: a ragged outline, a thin slab, its top cracked and uneven. */
function shapelessSlab(seed: number) {
  let state = seed * 104729 % 233280;
  const random = () => ((state = (state * 9301 + 49297) % 233280) / 233280);
  const shape = new THREE.Shape();
  const corners = 5 + Math.floor(random() * 4);
  for (let i = 0; i < corners; i++) {
    const a = (i + random() * 0.7) / corners * Math.PI * 2;
    const d = 0.45 + random() * 0.65;
    if (i === 0) shape.moveTo(Math.cos(a) * d, Math.sin(a) * d);
    else shape.lineTo(Math.cos(a) * d, Math.sin(a) * d);
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: false, steps: 1 }).rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  // a broken slab is not flat: each corner a little up or down, the underside ragged
  for (let i = 0; i < position.count; i++) {
    const y = position.getY(i);
    position.setY(i, y + (random() - 0.5) * (y > 0.15 ? 0.16 : 0.3));
  }
  return toFlatFaces(geometry);
}
const mergeCorners = (geometry: THREE.BufferGeometry) => mergeVertices(geometry.deleteAttribute('normal').deleteAttribute('uv'));
const toFlatFaces = (geometry: THREE.BufferGeometry) => { const flat = geometry.index ? geometry.toNonIndexed() : geometry; flat.computeVertexNormals(); return flat; };

let craterParts: { hole: THREE.BufferGeometry; slabs: THREE.BufferGeometry[]; clods: THREE.BufferGeometry[];
  dark: THREE.Material; earth: THREE.Material; clay: THREE.Material; asphalt: THREE.Material; kerb: THREE.Material } | null = null;
export function buildCrater(seed: number, paved: boolean) {
  const r = WORM_CRATER_RADIUS;
  craterParts ??= {
    hole: new THREE.CircleGeometry(r, WORM_CRATER_SIDES).rotateX(-Math.PI / 2),
    slabs: Array.from({ length: 6 }, (_, i) => shapelessSlab(i + 3)),
    clods: Array.from({ length: 6 }, (_, i) => shapelessClod(i + 5)),
    dark: cityHaze(new THREE.MeshPhongMaterial({ color: '#17110c', shininess: 0 })),
    earth: cityHaze(new THREE.MeshPhongMaterial({ color: '#6a5034', shininess: 4, flatShading: true })),
    clay: cityHaze(new THREE.MeshPhongMaterial({ color: '#8a6a45', shininess: 4, flatShading: true })),
    asphalt: cityHaze(new THREE.MeshPhongMaterial({ color: '#46484c', shininess: 8, flatShading: true })),
    kerb: cityHaze(new THREE.MeshPhongMaterial({ color: '#2f3033', shininess: 8, flatShading: true })),
  };
  const { hole, slabs, clods, dark, earth, clay, asphalt, kerb } = craterParts;
  const pick = (list: THREE.BufferGeometry[]) => list[Math.floor(random() * list.length)];
  let state = Math.abs(Math.floor(seed)) % 233280;
  const random = () => ((state = (state * 9301 + 49297) % 233280) / 233280);
  const group = new THREE.Group();
  const pit = new THREE.Mesh(hole, dark);
  pit.position.y = 0.15;
  group.add(pit);
  // about ten pieces of what it chewed through, big and small, strewn round the hole and tipped
  // every which way: slabs of the road it broke up, or lumps of earth
  const pieces = 9 + Math.floor(random() * 3);
  for (let i = 0; i < pieces; i++) {
    const a = (i + random() * 0.8) / pieces * Math.PI * 2;
    const big = random();
    const size = r * (big < 0.3 ? 0.14 + random() * 0.1 : 0.26 + random() * 0.3);
    const d = r * (1.05 + random() * (big < 0.3 ? 1.1 : 0.55));
    const piece = new THREE.Mesh(paved ? pick(slabs) : pick(clods), paved ? (i % 4 ? asphalt : kerb) : i % 3 ? earth : clay);
    piece.position.set(Math.sin(a) * d, size * (paved ? 0.25 : 0.3), Math.cos(a) * d);
    piece.rotation.order = 'YXZ';
    if (paved) {
      // heaved up and leaning out of the hole, each its own way
      piece.scale.set(size, 1 + random() * 0.5, size * (0.7 + random() * 0.6));
      piece.rotation.set(-(0.2 + random() * 0.8), a + random() * 1.2 - 0.6, random() * 0.6 - 0.3);
    } else {
      piece.scale.setScalar(size);
      piece.rotation.set(random() * 3, random() * 6, random() * 3);
    }
    group.add(piece);
  }
  group.traverse(part => { if (part instanceof THREE.Mesh) part.receiveShadow = true; });
  return group;
}

/** Fit the existing fan to the deck, in the unrotated vehicle scene.
 * The deck ends at a drop to another level. Only the fitted pit is private. */
export function fitCraterToDeck(group: THREE.Group, height: (east: number, north: number) => number | null) {
  const pit = group.children[0] as THREE.Mesh;
  const geometry = pit.geometry = pit.geometry.clone();
  const pos = geometry.attributes.position;
  for (let i = 1; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const { t, y } = clipCraterSpoke(-x, z, height);
    pos.setXYZ(i, x * t, y, z * t);
  }
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  for (const piece of group.children.slice(1)) {
    const { x, z } = piece.position;
    const y = height(-x, z);
    if (y == null) piece.visible = false;
    else piece.position.y += y;
  }
  return geometry;
}

/** The worm's outline from the side, [how far back from the jaws' tips, how round]: its own round at the outer ends of
 * the end segments and along the biggest ones, a straight line between, across the segments and the gaps alike. */
const OUTLINE: [number, number][] = (() => {
  const last = WORM_RINGS.length - 1, points: [number, number][] = [];
  WORM_RINGS.forEach(({ length, radius }, i) => {
    const front = WORM_STATIONS[i] - (length - WORM_GAP) / 2, back = WORM_STATIONS[i] + (length - WORM_GAP) / 2;
    const biggest = radius >= (WORM_RINGS[i - 1]?.radius ?? 0) && radius >= (WORM_RINGS[i + 1]?.radius ?? 0);
    if (i === 0 || biggest) points.push([front, radius]);
    if (i === last || biggest) points.push([back, radius]);
  });
  return points;
})();
/** How round the worm's outline is `s` back from the jaws' tips. */
function outlineAt(s: number) {
  let i = OUTLINE.findIndex(([at]) => at > s);
  i = THREE.MathUtils.clamp(i < 0 ? OUTLINE.length - 1 : i, 1, OUTLINE.length - 1);
  const [s0, r0] = OUTLINE[i - 1], [s1, r1] = OUTLINE[i];
  return r0 + (r1 - r0) * THREE.MathUtils.clamp((s - s0) / (s1 - s0 || 1), 0, 1);
}
/** The outline at the middle of the gap behind segment `i`, where its joint's ball sits. */
const jointRadius = (i: number) => outlineAt(WORM_STATIONS[i] + WORM_RINGS[i].length / 2);
/** How round a mouth is (× its segment's round). */
const MOUTH = 0.86;
/** How many faces the worm has round. */
const ROUND = 28;
/** How many hoops of armour make a segment. */
const HOOPS = 3;
const DEG = Math.PI / 180;

/** The worm's section `R` round at angle `a` (0 its left flank, π/2 its back): round over the back, fuller below the
 * flanks and flat under the belly it slides on, 0.9 R down. */
const section = (a: number, R: number): [number, number] => {
  const c = Math.cos(a), s = Math.sin(a);
  if (s >= 0) return [c * R, s * R];
  return [Math.sign(c) * Math.abs(c) ** 0.72 * R, -(Math.abs(s) ** 0.72) * 0.9 * R];
};
const corner = (k: number) => (k + 0.5) / ROUND * Math.PI * 2;
/** That section at `z`, its corners counter-clockwise seen from ahead, raised `dy`. */
const loopAt = (R: number, z: number, dy = 0) => Array.from({ length: ROUND }, (_, k) => {
  const [x, y] = section(corner(k), R);
  return new THREE.Vector3(x, y + dy, z);
});
/** A skin over a row of loops, open at both ends (the outside the side its outline has on its left as it goes on). */
const sleeve = (loops: THREE.Vector3[][], crease = 0.5) => {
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
  return toCreasedNormals(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), crease);
};
/** On the faceted skin over `profile` ([z, R] back to front), raised `dy(z)`: the point at angle `a`, `z` along, `lift`
 * out off its face. */
const onProfile = (profile: number[][], raise: (z: number) => number) => (a: number, z: number, lift: number) => {
  let i = profile.findIndex(([at]) => at > z);
  i = THREE.MathUtils.clamp(i < 0 ? profile.length - 1 : i, 1, profile.length - 1);
  const [z0, r0] = profile[i - 1], [z1, r1] = profile[i];
  const R = r0 + (r1 - r0) * THREE.MathUtils.clamp((z - z0) / (z1 - z0 || 1), 0, 1);
  const f = a / (Math.PI * 2 / ROUND) - 0.5, k = Math.floor(f), t = f - k;
  const [x0, y0] = section(corner(k), R), [x1, y1] = section(corner(k + 1), R);
  const dx = x1 - x0, dy = y1 - y0, length = Math.hypot(dx, dy);
  return new THREE.Vector3(x0 + dx * t + dy / length * lift, y0 + dy * t - dx / length * lift + raise(z), z);
};
/** A short steel cone or stud stood at `at`, pointing along `dir`. */
const standing = (geometry: THREE.BufferGeometry, at: THREE.Vector3, dir: THREE.Vector3) =>
  pieceAt(geometry).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize())).translate(at.x, at.y, at.z);

type WormPieces = BeastPieces & { eye: THREE.BufferGeometry[] };
const wormPieces = (): WormPieces => ({ ...beastPieces(), eye: [] });
type WormMaterials = Record<keyof WormPieces, THREE.Material>;
/** The T-rex's materials, by the names the pieces go by. */
function wormMaterials(): WormMaterials {
  const { mats, belly, eye } = dinoMaterials();
  return { armor: mats.armor, stripe: mats.panel, joint: mats.joint, steel: mats.steel, dark: mats.dark, under: belly, glow: mats.visor, eye };
}
/** Each material's pieces as one geometry. */
const fused = (into: WormPieces) => (Object.keys(into) as (keyof WormPieces)[]).filter(name => into[name].length)
  .map(name => [name, fuse(into[name])] as const);
/** Every worm's parts, made once and shared by them all (so not let go with one of them): each segment's by its size
 * and ends, the jaws' by the mouth's size, the joints' ball. */
const segmentParts = new Map<string, ReturnType<typeof fused>>();
const jawParts = new Map<number, ReturnType<typeof fused>>();
let ballParts: { ball: THREE.BufferGeometry; seam: THREE.BufferGeometry } | null = null;
/** Those geometries on `at`, a mesh each (shared: disposeObject leaves them be). */
function layFused(at: THREE.Object3D, parts: readonly (readonly [keyof WormPieces, THREE.BufferGeometry])[], materials: WormMaterials) {
  for (const [name, geometry] of parts) {
    const mesh = new THREE.Mesh(geometry, materials[name]);
    mesh.castShadow = mesh.receiveShadow = name !== 'glow' && name !== 'eye';
    mesh.userData.shared = true;
    at.add(mesh);
  }
}

/**
 * A segment `r` round and `shell` long (z ahead), a truncated cone `front` round at its front end and `back` at its
 * back (its belly kept flat on the ground, its back sloping), closing in round a mouth at an end that has one. Three hoops of
 * armour laid like shingles, each one's rim over the front of the one behind; on each, gunmetal plates over the back
 * and down the flanks with steel studs at their corners, an amber stripe in each gap between them, a glowing slit low
 * on each flank, a black skid under the belly. At each end a black collar where it meets a joint, or a mouth
 * (`mouths`: the hoop there left open, the mouth's funnel going down into it).
 */
function segmentPieces(r: number, shell: number, front: number, back: number, mouths: { front: boolean; back: boolean }) {
  const into = wormPieces();
  const cone = (z: number) => (back + (front - back) * THREE.MathUtils.clamp((z / (shell / 2) + 1) / 2, 0, 1)) / r;
  const envelope = (z: number) => {
    const x = z / (shell / 2);
    return r * (cone(z) - (mouths.front ? 1 - MOUTH : 0) * THREE.MathUtils.smoothstep(x, 0.3, 1)
      - (mouths.back ? 1 - MOUTH : 0) * THREE.MathUtils.smoothstep(-x, 0.3, 1)) * (1 + 0.025 * (1 - x * x));
  };
  /** how far the section is raised so the belly (0.9 of the radius down) stays where the segment's own is */
  const raise = (z: number) => 0.9 * r * (cone(z) - 1);
  const h = shell / HOOPS, thick = 0.032 * r;
  const stud = new THREE.CylinderGeometry(0.022 * r, 0.026 * r, 0.024 * r, 8).translate(0, 0.012 * r, 0);
  for (let j = 0; j < HOOPS; j++) {
    const z0 = -shell / 2 + j * h, foremost = j === HOOPS - 1;
    // [along the hoop, how far out]: the rim's lip, its bead, the hoop on to its front, there tucked under the next
    const shape = [[0, 0.95], [0.02, 1.035], [0.1, 1.04], [0.17, 1], [0.3, 0.998], [0.42, 0.996], [0.55, 0.994], [0.7, 0.99], [0.83, 0.987],
      ...(foremost ? [[0.96, 0.98], [1, 0.93]] : [[1, 0.984], [1.2, 0.95]])];
    const profile = shape.map(([v, k]) => [z0 + v * h, k * envelope(z0 + v * h)]);
    const loops = profile.map(([z, R]) => loopAt(R, z, raise(z)));
    // open inside (each hoop's ends are inside the next), shut only at the segment's ends where no mouth goes in
    into.armor.push(sleeve(loops));
    if (j === 0 && !mouths.back) into.armor.push(skinOver([loops[0]], 0.5));
    if (foremost && !mouths.front) into.armor.push(skinOver([loops[loops.length - 1]], 0.5));
    const skin = onProfile(profile, raise);
    /** a plate on the hoop from angle `a0` to `a1` (degrees) and from `v0` to `v1` along it */
    const plate = (a0: number, a1: number, v0: number, v1: number, high: number, bevel = high * 0.4) => {
      const from = a0 * DEG, to = a1 * DEG, za = z0 + v0 * h, zb = z0 + v1 * h, across = r * (to - from);
      return skinPlate((u, v, lift) => skin(from + (to - from) * u, za + (zb - za) * v, lift), high, bevel,
        [bevel / across, bevel / (zb - za)], Math.max(2, Math.ceil((a1 - a0) / 6)), 6, 0.02 * r);
    };
    const end = foremost ? 0.86 : 0.9;
    for (const [a0, a1] of [[62, 118], [-20, 20], [160, 200]]) {
      into.under.push(plate(a0, a1, 0.2, end, thick));
      for (const [a, v] of [[a0 + 5, 0.27], [a1 - 5, 0.27], [a0 + 5, end - 0.07], [a1 - 5, end - 0.07]]) {
        const z = z0 + v * h, at = skin(a * DEG, z, thick - 0.004 * r);
        into.steel.push(standing(stud, at, skin(a * DEG, z, 1).sub(skin(a * DEG, z, 0))));
      }
    }
    for (const [a0, a1] of [[41, 53], [127, 139]]) into.stripe.push(plate(a0, a1, 0.24, end - 0.04, thick * 0.8));
    for (const [a0, a1] of [[-37, -32], [212, 217]]) into.glow.push(plate(a0, a1, 0.3, 0.75, thick * 0.3, thick * 0.1));
    into.dark.push(plate(250, 290, 0.16, end + 0.04, thick * 1.2));
  }
  // the black collars the joints' balls turn in
  const ahead = envelope(shell / 2), behind = envelope(-shell / 2);
  const up = raise(shell / 2), down = raise(-shell / 2);
  if (!mouths.front) into.joint.push(skinOver([loopAt(0.9 * ahead, shell / 2 - 0.02 * r, up), loopAt(0.88 * ahead, shell / 2 + 0.025 * r, up),
    loopAt(0.8 * ahead, shell / 2 + 0.035 * r, up)], 0.5));
  if (!mouths.back) into.joint.push(skinOver([loopAt(0.8 * behind, -shell / 2 - 0.035 * r, down), loopAt(0.88 * behind, -shell / 2 - 0.025 * r, down),
    loopAt(0.9 * behind, -shell / 2 + 0.02 * r, down)], 0.5));
  return into;
}

/** Where the jaws' hinges sit round the mouth (rad): one over it, two under either side. */
const JAW_ANGLES = [0, 1, 2].map(k => Math.PI / 2 + k * Math.PI * 2 / 3);
/** The jaws' hinges: how far out from the middle and how far ahead of the end (× the mouth's radius). */
const HINGE = { out: 0.8, ahead: 0.2 };
/** How wide a jaw is across its root (× the mouth's radius): its hubs sit outside that. */
const JAW_ROOT = 0.21;

/**
 * The mouth at an end, `re` round, in a frame whose +z is out of the body: a lip ringed in amber, black inside it, two
 * red eyes on its face over the mouth; three rows of steel teeth down a funnel to a burning throat; the jaws' hinges
 * on the lip, each between two black lugs with a hub on either side.
 */
function mouthPieces(re: number) {
  const into = wormPieces();
  // one outline from the lip's outside round its face and down the funnel to the throat ([along, out] × re)
  const skin = (profile: number[][]) => sleeve(profile.map(([z, k]) => loopAt(Math.max(k, 0.002) * re, z * re)), 0.6);
  into.armor.push(skin([[-0.04, 0.93], [0.04, 0.955], [0.1, 0.95]]));
  into.stripe.push(skin([[0.1, 0.95], [0.15, 0.93], [0.19, 0.89]]));
  into.joint.push(skin([[0.19, 0.89], [0.22, 0.8], [0.215, 0.7], [0.16, 0.64], [0.08, 0.62]]));
  into.dark.push(skin([[0.08, 0.62], [-0.1, 0.55], [-0.35, 0.45], [-0.55, 0.36]]));
  into.glow.push(skin([[-0.55, 0.36], [-0.62, 0.22], [-0.65, 0]]));
  // the teeth: three rows round the funnel, each row's between the last's, raking in and back toward the throat
  for (const [row, z, out, long] of [[0, 0, 0.59, 0.2], [1, -0.22, 0.5, 0.17], [2, -0.42, 0.42, 0.14]]) {
    const tooth = new THREE.ConeGeometry(0.05 * re, long * re, 6).translate(0, long * re / 2, 0);
    for (let k = 0; k < 12; k++) {
      const a = (k + (row % 2) * 0.5) / 12 * Math.PI * 2, [x, y] = section(a, out * re);
      into.steel.push(standing(tooth, new THREE.Vector3(x, y, z * re), new THREE.Vector3(-Math.cos(a) * 0.8, -Math.sin(a) * 0.8, -0.5)));
    }
  }
  // two red eyes on the face, over the mouth either side of the top jaw
  for (const a of [30 * DEG, 150 * DEG]) {
    const [x, y] = section(a, 0.79 * re);
    const side = Math.sign(x);
    const eye = frontEye(side, 0.33 * re);
    const tilt = a - Math.PI / 2;
    into.joint.push(pieceAt(eye.frame, x, y, 0.23 * re, 0, 0, tilt));
    into.eye.push(pieceAt(eye.glass, x, y, 0.23 * re, 0, 0, tilt));
  }
  // the hinges: two lugs each, the pin's hubs outside them
  for (const angle of JAW_ANGLES) {
    const hinge = wormPieces();
    const lug = extruded([[-0.3 * re, -0.13 * re], [-0.3 * re, 0.1 * re], ...arcRound(0, 0.15 * re, 0.75 * Math.PI, -0.5 * Math.PI, 8)], 0.06 * re, 0.012 * re);
    for (const s of [-1, 1]) hinge.joint.push(pieceAt(lug, s * (JAW_ROOT + 0.035) * re));
    hingeHub(hinge, 0, 0, 0.13 * re, (JAW_ROOT + 0.065) * re, true, true, 0.1 * re);
    addPieces(into, movePieces(hinge, hingeMatrix(re, angle)));
  }
  return into;
}
/** Where a jaw's hinge is in the mouth's frame: its +y out from the middle, +x along the lip, +z ahead. */
const hingeMatrix = (re: number, angle: number) => {
  const [x, y] = section(angle, HINGE.out * re);
  return new THREE.Matrix4().makeRotationZ(angle - Math.PI / 2).setPosition(x, y, HINGE.ahead * re);
};

/**
 * A jaw from its hinge (+z ahead, +y out from the middle), twice the mouth's radius long: a blade flaring out a little
 * and bending in toward the middle, rounded over its back and keeled inside, a gunmetal plate along its back, an amber
 * band round its root, five steel teeth down its keel and a steel hook for a tip.
 */
function jawPieces(re: number) {
  const into = wormPieces();
  const length = 2 * re, STEPS = 48;
  const bend = (t: number) => -0.22 + 1.5 * t ** 1.5;
  const line: { at: THREE.Vector3; out: THREE.Vector3 }[] = [];
  for (let i = 0, y = 0, z = 0; i <= STEPS; i++) {
    const angle = bend(i / STEPS);
    line.push({ at: new THREE.Vector3(0, y, z), out: new THREE.Vector3(0, Math.cos(angle), Math.sin(angle)) });
    const mid = bend((i + 0.5) / STEPS);
    y -= Math.sin(mid) * length / STEPS;
    z += Math.cos(mid) * length / STEPS;
  }
  const frame = (t: number) => {
    const f = THREE.MathUtils.clamp(t, 0, 1) * STEPS, i = Math.min(STEPS - 1, Math.floor(f)), w = f - i;
    return { at: line[i].at.clone().lerp(line[i + 1].at, w), out: line[i].out.clone().lerp(line[i + 1].out, w).normalize() };
  };
  const wide = (t: number) => re * (JAW_ROOT * (1 - t) ** 0.6 + 0.004), deep = (t: number) => re * (0.1 * (1 - t) ** 0.5 + 0.004);
  /** the point at angle `phi` round the blade at `t` (0 its +x face, π/2 its back), `lift` out of it, `k` its size */
  const surface = (phi: number, t: number, lift = 0, k = 1) => {
    const { at, out } = frame(t), c = Math.cos(phi), s = Math.sin(phi);
    const x = c * wide(t) * k, n = s >= 0 ? s * deep(t) * k : -(Math.abs(s) ** 0.6) * deep(t) * 1.25 * k;
    const nx = c / wide(t), nn = s / deep(t), norm = Math.hypot(nx, nn);
    return at.addScaledVector(ACROSS, x + nx / norm * lift).addScaledVector(out, n + nn / norm * lift);
  };
  const loop = (t: number, k = 1) => Array.from({ length: 12 }, (_, q) => surface((q + 0.5) / 12 * Math.PI * 2, t, 0, k));
  const along = (from: number, to: number, n: number) => Array.from({ length: n + 1 }, (_, i) => from + (to - from) * i / n);
  into.armor.push(skinOver(along(0, 0.82, 20).map(t => loop(t)), 0.75));
  into.steel.push(skinOver(along(0.8, 1, 6).map(t => loop(t)), 0.75));
  into.stripe.push(skinOver([loop(0.06), loop(0.066, 1.07), loop(0.12, 1.07), loop(0.126)], 0.75));
  into.under.push(skinPlate((u, v, lift) => surface((50 + 80 * u) * DEG, 0.18 + 0.42 * v, lift), 0.02 * re, 0.008 * re,
    [0.03, 0.02], 6, 12, 0.005 * re));
  for (const t of [0.22, 0.33, 0.44, 0.55, 0.64]) {
    const { out } = frame(t), ahead = new THREE.Vector3().crossVectors(ACROSS, out);
    const tall = 0.13 * re * (1 - 0.4 * t);
    into.steel.push(standing(new THREE.ConeGeometry(0.03 * re, tall, 6).translate(0, tall / 2, 0), surface(-Math.PI / 2, t, -0.01 * re),
      out.clone().negate().addScaledVector(ahead, 0.35)));
  }
  return into;
}

export function buildWorm(): WormModel {
  const materials = wormMaterials();
  const root = new THREE.Group();
  root.name = 'car-model';
  root.userData.width = WORM_RADIUS * 2;
  root.userData.height = WORM_RADIUS * 2;
  const jaws: THREE.Group[] = [];
  const pincers: THREE.Group[] = [];
  const mouth = new THREE.Object3D();
  mouth.name = 'worm-throat';
  const last = WORM_RINGS.length - 1;
  // о0ООО0о: seven armoured segments, small at either end, the three in the middle the biggest;
  // each runs into the next, a black ball in the gap between them
  const rings = WORM_RINGS.map(({ length, radius: r }, i): WormRing => {
    const group = new THREE.Group();
    group.name = `worm-ring-${i}`;
    root.add(group);
    const solid = new THREE.Group();
    group.add(solid);
    const shell = length - WORM_GAP;
    // how round its two ends are on the worm's outline: a cone between them
    const front = outlineAt(WORM_STATIONS[i] - shell / 2), back = outlineAt(WORM_STATIONS[i] + shell / 2);
    // the segment's own make with its mouth if it has one: made once, every worm's the same
    const key = [r, shell, front, back, i === 0, i === last].join('|');
    let parts = segmentParts.get(key);
    const into = parts ? null : segmentPieces(r, shell, front, back, { front: i === 0, back: i === last });
    // both ends alike: a mouth, three jaws round it
    for (const [dir, list] of [[1, jaws], [-1, pincers]] as const) {
      if (dir > 0 ? i !== 0 : i !== last) continue;
      const re = r * MOUTH;
      const place = new THREE.Matrix4().makeRotationY(dir > 0 ? 0 : Math.PI).setPosition(0, 0, dir * shell / 2);
      if (into) addPieces(into, movePieces(mouthPieces(re), place));
      const end = new THREE.Group();
      end.position.z = dir * shell / 2;
      if (dir < 0) end.rotation.y = Math.PI;
      solid.add(end);
      if (dir > 0) { mouth.position.z = -0.55 * re; end.add(mouth); }
      if (!jawParts.has(re)) jawParts.set(re, fused(jawPieces(re)));
      for (const angle of JAW_ANGLES) {
        const hinge = new THREE.Group();
        hingeMatrix(re, angle).decompose(hinge.position, hinge.quaternion, hinge.scale);
        end.add(hinge);
        // opening tips it out about its own x
        const swing = new THREE.Group();
        hinge.add(swing);
        layFused(swing, jawParts.get(re)!, materials);
        list.push(swing);
      }
    }
    if (!parts) segmentParts.set(key, parts = fused(into!));
    layFused(solid, parts, materials);
    // at rest (the showroom, another player's) it lies straight out behind its front end
    group.position.set(0, r * 0.9, -WORM_STATIONS[i]);
    return { group, solid };
  });
  // a black ribbed ball in each gap, on its own, a glowing seam round its middle: it sits halfway between the two
  // segments as the gap opens and closes, turned halfway between them
  ballParts ??= { ball: lathe(ribbedBall(1, -80, 80, 10), ROUND, 0.6), seam: new THREE.TorusGeometry(0.868, 0.022, 6, 48) };
  const { ball, seam } = ballParts;
  const joints = rings.slice(0, last).map((_, i) => {
    const joint = new THREE.Mesh(ball, materials.joint);
    joint.castShadow = joint.receiveShadow = true;
    const glow = new THREE.Mesh(seam, materials.glow);
    joint.add(glow);
    joint.userData.shared = glow.userData.shared = true;
    joint.scale.setScalar(jointRadius(i) * 0.78);
    joint.position.set(0, jointRadius(i) * 0.9, -(WORM_STATIONS[i] + WORM_RINGS[i].length / 2));
    root.add(joint);
    return joint;
  });
  const silhouette = new WormSilhouette();
  root.add(silhouette.object);
  const colorOf = (material: THREE.Material) => (material as THREE.MeshPhongMaterial).color;
  registerBeastPaint(root, colorOf(materials.armor), colorOf(materials.under), colorOf(materials.stripe));
  return { root, rings, joints, jaws, pincers, mouth, silhouette };
}

const UP = new THREE.Vector3(0, 1, 0);
const ACROSS = new THREE.Vector3(1, 0, 0);
const turn = new THREE.Quaternion();
const previous = new THREE.Vector3();
const direction = new THREE.Vector3();
const centre = new THREE.Vector3();
const tangent = new THREE.Vector3();
const side = new THREE.Vector3();
const over = new THREE.Vector3();
const offset = new THREE.Vector3();
const seen = new THREE.Vector3();
const toEnu = new THREE.Vector3();
const jointBack = new THREE.Vector3();
const jointFront = new THREE.Vector3();

/**
 * Puts a worm's rings where its body lies. Fed the head's spot every frame; also answers where it
 * can be hit (a chain of balls, one a ring) and where its mouth is.
 */
export class WormRig {
  readonly body = new WormBody();
  private flipSeq: number | undefined;
  private poses: WormRingPose[] = [];
  private jawOpen = 0;
  private time = 0;
  /** the head's spot and its ground, as last posed: the rings are measured from them */
  private origin: Position | null = null;
  private base = 0;
  /** the way the head is leaning toward the sight, smoothed */
  private aimLean = new THREE.Vector3();
  /** underground, the outline shows for the player's worm only */
  ghost = true;

  private last = { rear: 0, peek: 0, arch: null as WormArch | null, slam: null as WormSlam | null, swipe: null as WormSwipe | null };

  constructor(readonly model: WormModel) {}

  copyPose(source: WormRig) {
    this.body.copyPath(source.body);
    this.last = structuredClone(source.last);
    this.aimLean.copy(source.aimLean);
    this.jawOpen = source.jawOpen;
  }

  /**
   * `under`/`seq`: from the drive (into the ground and out again); `rear` 0…1 up on its tail;
   * `open` 0…1 how wide the jaws are wanted.
   */
  update(dt: number, position: Position, heading: number, altitude: number,
    motion: { under?: boolean; seq?: number; flipSeq?: number; speed?: number; rear?: number; peek?: number; open?: number; dead?: boolean; fall?: number; bearing?: number;
      arch?: WormArch | null; archSeq?: number; slam?: WormSlam | null; swipe?: WormSwipe | null; struggle?: number;
      /** where the sight is, ENU from the head's spot: the front leans a little that way */
      aim?: { e: number; n: number; u: number } | null }) {
    this.time += dt;
    this.origin = position;
    this.base = altitude;
    if (!motion.dead) {
      // its other end leads now: the same body where it lay, the other way round
      if (motion.flipSeq !== this.flipSeq) {
        if (this.flipSeq != null && motion.flipSeq != null && this.body.ready) this.body.flip({ position, altitude, under: Boolean(motion.under), seq: motion.seq ?? 0 });
        this.flipSeq = motion.flipSeq;
      }
      this.body.follow(dt, position, heading, altitude, Boolean(motion.under), motion.seq ?? 0, motion.speed ?? 0, motion.peek ?? 0, motion.archSeq ?? 0);
      this.last.rear = motion.rear ?? 0;
      this.last.peek = motion.peek ?? 0;
      this.last.arch = motion.arch ?? null;
      this.last.slam = motion.slam ?? null;
      this.last.swipe = motion.swipe ?? null;
    } else if (!this.body.ready) this.body.reset(position, heading, altitude);
    const { rear, peek, arch, slam, swipe } = this.last;
    let strike = slam;
    if (motion.dead && !arch && (rear || peek)) {
      // Unroll from the planted end. If it was recoiling, run that same arc back to contact.
      const p = slam?.p ?? 0;
      strike = { bearing: slam?.bearing ?? motion.bearing ?? heading,
        p: THREE.MathUtils.lerp(p, WORM_SLAM_HIT, motion.fall ?? 0) };
    }
    this.poses = this.body.pose(position, altitude, heading, rear, peek, { arch, slam: strike, swipe });
    if (motion.dead && arch) {
      const drop = THREE.MathUtils.smoothstep(motion.fall ?? 0, 0, 1) * WORM_RADIUS * 10;
      for (const pose of this.poses) {
        pose.u -= drop;
        pose.depth = Math.max(pose.depth, -pose.u / WORM_RADIUS);
      }
    }
    this.leanAtAim(dt, motion);
    const sin = Math.sin(heading), cos = Math.cos(heading);
    // The head is caught. A travelling bend runs down the loose body, with each
    // segment attached to its neighbour at their shared joint.
    if (motion.struggle) {
      const strength = motion.struggle;
      this.poses.forEach((pose, i) => {
        const phase = this.time * 8 - WORM_STATIONS[i] * 0.092;
        const yaw = heading + 0.58 * strength * Math.sin(phase);
        const pitch = strength * (0.32 * Math.cos(phase) - 0.08);
        pose.dir = { e: Math.sin(yaw) * Math.cos(pitch), n: Math.cos(yaw) * Math.cos(pitch), u: Math.sin(pitch) };
        if (!i) return;
        const front = this.poses[i - 1];
        for (const axis of ['e', 'n', 'u'] as const) {
          pose[axis] = front[axis] - (front.dir[axis] * WORM_RINGS[i - 1].length + pose.dir[axis] * WORM_RINGS[i].length) / 2;
        }
      });
    }
    // ENU → the model's own frame (+z ahead along `heading`, +x to its left, +y up)
    const local = (e: number, n: number, u: number, out: THREE.Vector3) => out.set(n * sin - e * cos, u, n * cos + e * sin);
    // Keep the tail upright on turns. Carry its frame towards the head through each joint,
    // so the stripes stay aligned even when several consecutive links point straight up.
    for (let i = this.poses.length - 1; i >= 0; i--) {
      const pose = this.poses[i];
      const ring = this.model.rings[i];
      local(pose.e, pose.n, pose.u, ring.group.position);
      local(pose.dir.e, pose.dir.n, pose.dir.u, direction).normalize();
      const behind = this.model.rings[i + 1];
      if (behind) {
        turn.setFromUnitVectors(previous, direction);
        ring.group.quaternion.multiplyQuaternions(turn, behind.group.quaternion);
      } else {
        const run = Math.hypot(direction.x, direction.z);
        ring.group.rotation.set(-Math.atan2(direction.y, run), run > 1e-5 ? Math.atan2(direction.x, direction.z) : 0, 0, 'YXZ');
      }
      previous.copy(direction);
      ring.solid.visible = pose.depth < 0.985;
    }
    // under the ground, see-through with its outline drawn (half way up or arching, what is still
    // under goes unseen: what stands out of the ground is the worm)
    const silhouette = this.model.silhouette;
    silhouette.object.visible = this.ghost && peek < 0.3 && this.poses.some(pose => pose.depth > 0.55);
    if (silhouette.object.visible) silhouette.update(this.model.rings, this.poses.map(pose => pose.depth));
    // each ball halfway between the back of the segment ahead and the front of the one behind
    this.model.joints.forEach((ball, i) => {
      const ahead = this.model.rings[i], behind = this.model.rings[i + 1];
      jointBack.set(0, 0.9 * (outlineAt(WORM_STATIONS[i] + (WORM_RINGS[i].length - WORM_GAP) / 2) - WORM_RINGS[i].radius), -(WORM_RINGS[i].length - WORM_GAP) / 2).applyQuaternion(ahead.group.quaternion).add(ahead.group.position);
      jointFront.set(0, 0.9 * (outlineAt(WORM_STATIONS[i + 1] - (WORM_RINGS[i + 1].length - WORM_GAP) / 2) - WORM_RINGS[i + 1].radius), (WORM_RINGS[i + 1].length - WORM_GAP) / 2).applyQuaternion(behind.group.quaternion).add(behind.group.position);
      ball.position.addVectors(jointBack, jointFront).multiplyScalar(0.5);
      ball.quaternion.slerpQuaternions(ahead.group.quaternion, behind.group.quaternion, 0.5);
      ball.visible = ahead.solid.visible || behind.solid.visible;
    });
    const want = motion.dead ? 0.35 : Math.max(motion.open ?? 0, 0.12 + 0.1 * Math.sin(this.time * 2.3));
    this.jawOpen += (want - this.jawOpen) * (1 - Math.exp(-dt * 9));
    for (const jaw of this.model.jaws) jaw.rotation.x = -(-0.25 + this.jawOpen * 0.95);
    const pinch = motion.dead ? 0.1 : 0.05 + 0.12 * Math.sin(this.time * 2.1);
    this.model.pincers.forEach(pincer => { pincer.rotation.x = pinch; });
  }

  /** Ease the neck towards the sight and back when the sight goes away or a strike takes over.
   * Each link rotates about its rear joint and carries the links ahead of it. */
  private leanAtAim(dt: number, motion: { dead?: boolean; arch?: WormArch | null; slam?: WormSlam | null; swipe?: WormSwipe | null; aim?: Enu | null }) {
    const aim = !motion.dead && !motion.arch && !motion.slam && !motion.swipe ? motion.aim : null;
    const head = this.poses[0];
    direction.set(0, 0, 0);
    if (aim) direction.set(aim.e - head.e, aim.n - head.n, aim.u - head.u);
    if (direction.lengthSq() < 4) direction.set(0, 0, 0);
    else direction.normalize().multiplyScalar(1 - THREE.MathUtils.smoothstep(head.depth, 0.05, 0.6));
    const lean = this.aimLean.lerp(direction, 1 - Math.exp(-dt * (aim ? 6 : 16)));
    const weight = lean.length();
    if (weight < 1e-4) return;
    const share = [0.29, 0.13, 0.045];
    let de = 0, dn = 0, du = 0;
    for (let i = share.length - 1; i >= 0; i--) {
      const pose = this.poses[i], dir = pose.dir;
      const k = share[i] * (1 - THREE.MathUtils.smoothstep(pose.depth, 0.1, 0.7));
      direction.set(dir.e, dir.n, dir.u).multiplyScalar(1 - k * weight).addScaledVector(lean, k).normalize();
      const half = WORM_RINGS[i].length / 2;
      const e = (direction.x - dir.e) * half, n = (direction.y - dir.n) * half, u = (direction.z - dir.u) * half;
      pose.e += de + e;
      pose.n += dn + n;
      pose.u += du + u;
      de += 2 * e;
      dn += 2 * n;
      du += 2 * u;
      dir.e = direction.x;
      dir.n = direction.y;
      dir.u = direction.z;
    }
  }

  /** The rings now: ENU from the head's spot and its ground. */
  get rings() { return this.poses; }

  /** Where the throat is (ENU from the head's spot) and which way the head faces. */
  mouth(heading: number): { at: Enu; dir: Enu } {
    const head = this.poses[0];
    if (!head) return { at: { e: 0, n: 0, u: WORM_RADIUS }, dir: { e: Math.sin(heading), n: Math.cos(heading), u: 0 } };
    const reach = WORM_RINGS[0].length / 2 + WORM_SCALE;
    return { at: { e: head.e + head.dir.e * reach, n: head.n + head.dir.n * reach, u: head.u + head.dir.u * reach }, dir: { ...head.dir } };
  }

  hitRay = (origin: Enu, dir: Enu, _heading: number, min: number, max: number, padding = 0) => {
    if (max < min) return null;
    let first = Infinity;
    for (const ring of this.poses) {
      if (ring.depth > 0.6) continue;
      const r = ring.radius + padding;
      const oe = origin.e - ring.e, on = origin.n - ring.n, ou = origin.u - ring.u;
      const b = oe * dir.e + on * dir.n + ou * dir.u;
      const c = oe * oe + on * on + ou * ou - r * r;
      const a = dir.e * dir.e + dir.n * dir.n + dir.u * dir.u;
      const disc = b * b - a * c;
      if (disc < 0) continue;
      const root = Math.sqrt(disc);
      const t0 = (-b - root) / a, t1 = (-b + root) / a;
      const t = t0 >= min ? t0 : t1 >= min ? min : Infinity;
      if (t <= max) first = Math.min(first, t);
    }
    return Number.isFinite(first) ? first : null;
  };

  /**
   * Where a lock aims (ENU from the head's spot): on what of it stands out of the ground, as the
   * rockets hit it (a ring going under: the part of it still above the ground). Their middle if that
   * is in one of them, else the nearest: not the air under an arch, nor the head's spot down its
   * hole. null: none of it is out.
   */
  aimPoint(_heading?: number): Enu | null {
    const out: { e: number; n: number; u: number; ring: WormRingPose; ground: number }[] = [];
    let e = 0, n = 0, u = 0, total = 0;
    for (const ring of this.poses) {
      if (ring.depth > 0.6) continue;
      const ground = this.groundUnder(ring.e, ring.n);
      const top = ring.u + ring.radius, bottom = Math.max(ring.u - ring.radius, ground);
      if (top <= ground + 0.3) continue;
      // the middle of what shows, the ring's own middle when that is above the ground
      const spot = { e: ring.e, n: ring.n, u: ring.u >= ground ? ring.u : (ground + top) / 2, ring, ground };
      out.push(spot);
      const weight = ring.radius ** 2 * (top - bottom);
      e += spot.e * weight; n += spot.n * weight; u += spot.u * weight; total += weight;
    }
    if (!total) return null;
    const middle = { e: e / total, n: n / total, u: u / total };
    let best = out[0], nearest = Infinity;
    for (const spot of out) {
      const { ring } = spot;
      const d = Math.hypot(middle.e - ring.e, middle.n - ring.n, middle.u - ring.u);
      if (d <= ring.radius && middle.u > this.groundUnder(middle.e, middle.n)) return middle;
      const gap = Math.hypot(middle.e - spot.e, middle.n - spot.n, middle.u - spot.u);
      if (gap < nearest) { nearest = gap; best = spot; }
    }
    return { e: best.e, n: best.n, u: best.u };
  }

  /** The ground under a spot east/north of the head's (m, from the head's ground). */
  private groundUnder(e: number, n: number) {
    const ground = this.origin && this.body.ground?.(offsetPosition(this.origin, e, n));
    return ground == null ? 0 : ground - this.base;
  }

  hitDistance(point: Enu, _heading?: number) {
    let nearest = Infinity;
    for (const ring of this.poses) {
      if (ring.depth > 0.6) continue;
      toEnu.set(point.e - ring.e, point.n - ring.n, point.u - ring.u);
      nearest = Math.min(nearest, Math.max(0, toEnu.length() - ring.radius));
    }
    return nearest;
  }

  dispose() {
    this.model.root.traverse(part => {
      // (the body's parts are every worm's: only the see-through body is its own)
      if ((part instanceof THREE.Mesh || part instanceof THREE.LineSegments) && !part.userData.shared) {
        part.geometry.dispose();
      }
    });
  }
}
