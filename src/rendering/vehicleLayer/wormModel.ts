import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { drum, facet } from '../mech/facets.ts';
import { BEAST_BODY_PAINT, BEAST_PANEL, BEAST_TRIM, WORM_RADIUS } from '../../game/mech/MechSpec.ts';
import { WORM_RINGS, WORM_STATIONS, WormBody, type WormArch, type WormRingPose, type WormSlam } from '../../game/mech/Worm.ts';
import type { Position } from '../../game/VehicleController.ts';
import { cityHaze } from '../cityHaze.ts';
import { polishGiant } from '../mech/mechModel.ts';
import type { Enu } from '../effects/WorldParticles.ts';

// The mech worm in the beasts' armour, shaped о0ООО0о: seven octagonal segments, small at the
// ends and biggest in the middle, dark grey with light grey plates and a yellow stripe, black joint
// drums between them with glowing windows, and the same three hooked jaws round a burning throat
// at either end (no head to speak of: the front is whichever end it crawls toward).
// Each ring is its own group, put where the body (WormBody) lays it; underground a see-through
// outline of each ring shows through the ground and the houses.

function wormMaterials() {
  const phong = (color: string, extra: THREE.MeshPhongMaterialParameters = {}) =>
    cityHaze(new THREE.MeshPhongMaterial({ color, shininess: 34, specular: new THREE.Color('#5a5650'), ...extra }));
  return polishGiant({
    armor: phong(BEAST_BODY_PAINT),
    panel: phong(BEAST_PANEL),
    dark: phong('#34373b', { shininess: 46 }),
    joint: phong('#1d1f23', { shininess: 70, specular: new THREE.Color('#7d838a') }),
    stripe: phong(BEAST_TRIM, { emissive: new THREE.Color('#2a1f00'), shininess: 50 }),
    claw: phong('#d8dadd', { shininess: 80, specular: new THREE.Color('#c9cdd2') }),
    tip: phong('#e2261b', { emissive: new THREE.Color('#4a0802'), shininess: 90, specular: new THREE.Color('#ffd2c8') }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.7, 0.42, 0.1) }),
    eye: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 0.16, 0.06) }),
    throat: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.9, 0.15) }),
  });
}

/** the gap between two segments along the body (m): a joint ball fills it */
const WORM_GAP = 1.32;

export type WormRing = { group: THREE.Group; solid: THREE.Group };
export type WormModel = {
  root: THREE.Group;
  rings: WormRing[];
  /** the black balls between the segments, the first behind the front segment */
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
    this.points[0].copy(rings[0].group.position).addScaledVector(direction, WORM_RINGS[0].length / 2 + 0.6);
    direction.set(0, 0, 1).applyQuaternion(rings[last].group.quaternion);
    this.points[last + 2].copy(rings[last].group.position).addScaledVector(direction, -(WORM_RINGS[last].length / 2 + 0.6));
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
      // any two directions square to the tube: it is round, so which way round them it starts does not matter
      side.crossVectors(tangent, Math.abs(tangent.y) < 0.95 ? UP : ACROSS).normalize();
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
  const r = WORM_RADIUS * 1.15;
  craterParts ??= {
    hole: new THREE.CircleGeometry(r, 18).rotateX(-Math.PI / 2),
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

/** A hooked claw along +z from its hinge: three tapering, faceted pieces bending in at the tip. */
function claw(parent: THREE.Object3D, size: number, material: THREE.Material, tip: THREE.Material, bend: number) {
  let at: THREE.Object3D = parent;
  const lengths = [0.55, 0.5, 0.42];
  lengths.forEach((share, i) => {
    const length = size * share;
    const width = size * (0.3 - i * 0.08);
    const piece = new THREE.Group();
    piece.position.z = i === 0 ? 0 : size * lengths[i - 1];
    piece.rotation.x = i === 0 ? 0 : bend;
    at.add(piece);
    const mesh = new THREE.Mesh(facet(width, width * 0.8, length, width * 0.3, 1, i === 2 ? 0.15 : 0.72), i === 2 ? tip : material);
    mesh.position.z = length / 2;
    mesh.castShadow = true;
    piece.add(mesh);
    at = piece;
  });
}

export function buildWorm(): WormModel {
  const mats = wormMaterials();
  const root = new THREE.Group();
  root.name = 'car-model';
  root.userData.width = WORM_RADIUS * 2;
  root.userData.height = WORM_RADIUS * 2;
  const place = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x, y, z);
    part.castShadow = part.receiveShadow = true;
    parent.add(part);
    return part;
  };
  const jaws: THREE.Group[] = [];
  const pincers: THREE.Group[] = [];
  let mouth: THREE.Object3D = root;
  const last = WORM_RINGS.length - 1;
  /** three hooked jaws round an end (`dir` 1: the front, -1: the back), the throat glowing between them */
  const clawEnd = (solid: THREE.Group, r: number, z: number, dir: number, into: THREE.Group[]) => {
    const end = new THREE.Group();
    end.position.z = z;
    if (dir < 0) end.rotation.y = Math.PI;
    solid.add(end);
    place(end, drum(r * 0.62, 0.7), mats.joint, 0, 0, -0.3);
    const throat = place(end, new THREE.CircleGeometry(r * 0.48, 8).rotateZ(Math.PI / 8), mats.throat, 0, 0, 0.06);
    throat.castShadow = false;
    for (let k = 0; k < 3; k++) {
      const angle = Math.PI / 2 + k * Math.PI * 2 / 3;
      const hinge = new THREE.Group();
      hinge.position.set(Math.cos(angle) * r * 0.6, Math.sin(angle) * r * 0.6, -0.2);
      // its +y out from the middle: opening tips it out about its own x
      hinge.rotation.z = angle - Math.PI / 2;
      end.add(hinge);
      const swing = new THREE.Group();
      hinge.add(swing);
      claw(swing, r * 1.45, mats.claw, mats.tip, 0.45);
      into.push(swing);
    }
    return end;
  };
  // о0ООО0о: seven armoured segments, small at either end, the three in the middle the biggest;
  // each runs into the next, a black ball in the gap between them
  const jointBall = new THREE.SphereGeometry(1, 16, 12);
  const rings = WORM_RINGS.map(({ length, radius: r }, i): WormRing => {
    const group = new THREE.Group();
    group.name = `worm-ring-${i}`;
    root.add(group);
    const solid = new THREE.Group();
    group.add(solid);
    const ahead = i === 0 ? r * 0.72 : WORM_RINGS[i - 1].radius;
    const behind = i === last ? r * 0.72 : WORM_RINGS[i + 1].radius;
    const front = Math.min(1, (r + ahead) / (2 * r)), back = Math.min(1, (r + behind) / (2 * r));
    const shell = length - WORM_GAP;
    place(solid, facet(r * 2, r * 2, shell, r * 0.45, back, front, 4), mats.armor, 0, 0, 0);
    // light grey plates over the back and down both flanks, a yellow stripe in each gap between them
    place(solid, facet(r * 1.3, r * 0.3, shell * 0.78, r * 0.12, Math.max(0.8, back), Math.max(0.8, front)), mats.panel, 0, r * 0.92, 0);
    for (const side of [-1, 1]) {
      const stripe = place(solid, facet(r * 0.22, r * 0.1, shell * 0.66, r * 0.03), mats.stripe, side * r * 0.73, r * 0.73, 0);
      stripe.rotation.z = -side * Math.PI / 4;
    }
    for (const side of [-1, 1]) {
      const flank = place(solid, facet(r * 0.3, r * 1.1, shell * 0.7, r * 0.1, Math.max(0.8, back), Math.max(0.8, front)), mats.panel, side * r * 0.9, r * 0.05, 0);
      flank.rotation.z = side * 0.06;
      place(solid, facet(r * 0.12, r * 0.24, shell * 0.6, r * 0.03), mats.dark, side * r * 0.93, -r * 0.62, 0);
    }
    // the belly it slides on
    place(solid, facet(r * 0.9, r * 0.22, shell * 0.8, r * 0.06), mats.dark, 0, -r * 0.92, 0);
    // both ends alike: three hooked jaws round a burning throat
    if (i === 0) mouth = clawEnd(solid, r * front, shell / 2, 1, jaws).children[1];
    if (i === last) clawEnd(solid, r * back, -shell / 2, -1, pincers);
    // at rest (the showroom, another player's) it lies straight out behind its front end
    group.position.set(0, r * 0.9, -WORM_STATIONS[i]);
    return { group, solid };
  });
  // a black ball in each gap, on its own: it sits halfway between the two segments as the gap opens and closes
  const joints = rings.slice(0, last).map((_, i) => {
    const ball = place(root, jointBall, mats.joint);
    ball.scale.setScalar(Math.min(WORM_RINGS[i].radius, WORM_RINGS[i + 1].radius) * 0.78);
    ball.position.set(0, (WORM_RINGS[i].radius + WORM_RINGS[i + 1].radius) * 0.45, -(WORM_STATIONS[i] + WORM_RINGS[i].length / 2));
    return ball;
  });
  const silhouette = new WormSilhouette();
  root.add(silhouette.object);
  return { root, rings, joints, jaws, pincers, mouth, silhouette };
}

const Z = new THREE.Vector3(0, 0, 1);
const UP = new THREE.Vector3(0, 1, 0);
const ACROSS = new THREE.Vector3(1, 0, 0);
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
  private poses: WormRingPose[] = [];
  private jawOpen = 0;
  private time = 0;
  /** underground, the outline shows (ours only; a bot's worm never goes under) */
  ghost = true;

  constructor(readonly model: WormModel) {}

  /**
   * `under`/`seq`: from the drive (into the ground and out again); `rear` 0…1 up on its tail;
   * `open` 0…1 how wide the jaws are wanted.
   */
  update(dt: number, position: Position, heading: number, altitude: number,
    motion: { under?: boolean; seq?: number; speed?: number; rear?: number; peek?: number; open?: number; dead?: boolean;
      arch?: WormArch | null; archSeq?: number; slam?: WormSlam | null }) {
    this.time += dt;
    if (!motion.dead) this.body.follow(dt, position, heading, altitude, Boolean(motion.under), motion.seq ?? 0, motion.speed ?? 0, motion.peek ?? 0, motion.archSeq ?? 0);
    else if (!this.body.ready) this.body.reset(position, heading, altitude);
    const peek = motion.dead ? 0 : motion.peek ?? 0;
    this.poses = this.body.pose(position, altitude, heading, motion.dead ? 0 : motion.rear ?? 0, peek,
      motion.dead ? {} : { arch: motion.arch, slam: motion.slam });
    const sin = Math.sin(heading), cos = Math.cos(heading);
    // ENU → the model's own frame (+z ahead along `heading`, +x to its left, +y up)
    const local = (e: number, n: number, u: number, out: THREE.Vector3) => out.set(n * sin - e * cos, u, n * cos + e * sin);
    this.poses.forEach((pose, i) => {
      const ring = this.model.rings[i];
      local(pose.e, pose.n, pose.u, ring.group.position);
      local(pose.dir.e, pose.dir.n, pose.dir.u, direction);
      ring.group.quaternion.setFromUnitVectors(Z, direction.normalize());
      ring.solid.visible = pose.depth < 0.985;
    });
    // under the ground, see-through with its outline drawn (half way up or arching, what is still
    // under goes unseen: what stands out of the ground is the worm)
    const silhouette = this.model.silhouette;
    silhouette.object.visible = this.ghost && peek < 0.3 && this.poses.some(pose => pose.depth > 0.55);
    if (silhouette.object.visible) silhouette.update(this.model.rings, this.poses.map(pose => pose.depth));
    // each ball halfway between the back of the segment ahead and the front of the one behind
    this.model.joints.forEach((ball, i) => {
      const ahead = this.model.rings[i], behind = this.model.rings[i + 1];
      jointBack.set(0, 0, -(WORM_RINGS[i].length - WORM_GAP) / 2).applyQuaternion(ahead.group.quaternion).add(ahead.group.position);
      jointFront.set(0, 0, (WORM_RINGS[i + 1].length - WORM_GAP) / 2).applyQuaternion(behind.group.quaternion).add(behind.group.position);
      ball.position.addVectors(jointBack, jointFront).multiplyScalar(0.5);
      ball.visible = ahead.solid.visible || behind.solid.visible;
    });
    const want = motion.dead ? 0.35 : Math.max(motion.open ?? 0, 0.12 + 0.1 * Math.sin(this.time * 2.3));
    this.jawOpen += (want - this.jawOpen) * (1 - Math.exp(-dt * 9));
    for (const jaw of this.model.jaws) jaw.rotation.x = -(-0.25 + this.jawOpen * 0.95);
    const pinch = motion.dead ? 0.1 : 0.05 + 0.12 * Math.sin(this.time * 2.1);
    this.model.pincers.forEach(pincer => { pincer.rotation.x = pinch; });
  }

  /** The rings now: ENU from the head's spot and its ground. */
  get rings() { return this.poses; }

  /** Where the throat is (ENU from the head's spot) and which way the head faces. */
  mouth(heading: number): { at: Enu; dir: Enu } {
    const head = this.poses[0];
    if (!head) return { at: { e: 0, n: 0, u: WORM_RADIUS }, dir: { e: Math.sin(heading), n: Math.cos(heading), u: 0 } };
    const reach = WORM_RINGS[0].length / 2 + 1;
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
      if (part instanceof THREE.Mesh || part instanceof THREE.LineSegments) {
        part.geometry.dispose();
      }
    });
  }
}
