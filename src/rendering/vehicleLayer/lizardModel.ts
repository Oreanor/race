import * as THREE from 'three';
import { registerBeastPaint } from './garagePaint.ts';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { LIZARD_BODY_EXTENSION, LIZARD_BODY_LENGTH, LIZARD_SCALE, LIZARD_TAIL_LENGTH } from '../../game/Spider.ts';
import { solveTwoBone } from '../../game/mech/legIK.ts';
import { dinoMaterials, headlampBeam } from '../mech/mechModel.ts';
import {
  addPieces, arcRound, beastPieces, extruded, footPlate, fuse, headLoop, hingeHub, limbHousing, movePieces,
  pieceAt, ringAt, ringLoop, ringSkin, skinOver, skinPlate, talon, type BeastPieces, type Ring,
} from '../mech/dinoParts.ts';
import { spiderHip, spiderPartMatrix, type SpiderLeg, type SpiderModel } from './spiderModel.ts';
import { beastEyes, eyeGlow } from '../mech/eyeSockets.ts';
import { setEyeBeams } from '../effects/eyeHeadlights.ts';

// The mech lizard, a gecko in the T-rex's colours: a low body of twelve-sided armour sleeves, swelling at the waist
// and closing in to the shoulders and on into the tail's seven, which taper to a point. Its paint as it always had it:
// one amber stripe down the spine, gunmetal under the belly and in panels on the flanks with glowing slits under them, a
// broad stripe over the crown, amber cheeks, inset red eyes, a gunmetal jaw. The legs turn in round housings on the
// flanks, the bones round at every joint with hubs at the knees and ankles; the feet splayed, five long slim toes
// with pads and steel claws.

/** The legs' bones: as long as the walker's legs are (2.7 and 3.15 of the first cut, a third shorter). */
const LEG_SCALE = 0.67;
const BODY_EXTENSION = LIZARD_BODY_EXTENSION / 2;
/** Low to the ground, belly almost on it. */
const BODY_DROP = 1.55;
/** The torso (chest and rear) and the tail, shortened from the first design. */
const BODY = LIZARD_BODY_LENGTH;
const TAIL = LIZARD_TAIL_LENGTH;
/** How high the ankle's hinge stands over the sole. */
const ANKLE = 0.56 * LEG_SCALE;
/** Afloat, how fast the snake's wave runs down the body and tail (rad/s). */
const SWIM_WAVE = 7.5;
/** Afloat the rear bends down from the chest this much (rad; negative lowers it). */
const SWIM_REAR_DROP = -0.12;

/** The skull's sections from the back of the head to the nose: [z, half across, underside, top]. */
const SKULL = [[-0.62, 0.55, -0.32, 0.42], [-0.5, 1.0, -0.52, 0.72], [-0.3, 1.28, -0.6, 0.85], [0.1, 1.35, -0.62, 0.88],
  [0.86, 1.35, -0.62, 0.82], [1.25, 1.31, -0.61, 0.735], [1.75, 1.1, -0.6, 0.56], [2.2, 0.86, -0.59, 0.34],
  [2.5, 0.66, -0.58, 0.15], [2.64, 0.48, -0.57, 0.025], [2.71, 0.26, -0.55, -0.1]];
/** how square the skull is over the top and underneath (see headLoop) */
const SKULL_ROUND = 0.42, SKULL_FLAT = 0.75;
/** Both hubs and the moving jaw use this axis, in the head's frame. */
const JAW_HINGE = { y: -0.44, z: -0.12 };

/** Between the rows of a table of sections, the section at `z`. */
const sectionAt = (table: number[][]) => (z: number) => {
  const next = table.findIndex(([at]) => at >= z);
  const i = next < 0 ? table.length - 1 : Math.max(1, next);
  const [z0, ...a] = table[i - 1], [z1, ...b] = table[i], t = THREE.MathUtils.clamp((z - z0) / (z1 - z0), 0, 1);
  const [half, bottom, top] = a.map((value, j) => THREE.MathUtils.lerp(value, b[j], t));
  return { half, bottom, top };
};
const headAt = sectionAt(SKULL);
/** A rounded chin tucked inside the upper row of teeth. Leave a narrow seam when closed. */
const JAW = [
  [-0.39, 0.62, -0.76, -0.53], [-0.24, 1.02, -0.91, -0.46], [JAW_HINGE.z, 1.17, -0.97, JAW_HINGE.y],
  ...[[0.1, 1.15, -1.02], [0.48, 1.08, -1.06], [0.86, 1.07, -1.05], [1.25, 1.02, -1.01],
    [1.75, 0.84, -0.94], [2.2, 0.64, -0.87], [2.42, 0.51, -0.83], [2.52, 0.39, -0.78], [2.56, 0.25, -0.72]]
    .map(([z, half, bottom]) => [z, half, bottom, headAt(z).bottom - 0.038]),
];
const jawAt = sectionAt(JAW);

/** On the twelve-sided skin over `rings` (back to front): the point at angle `a` (0 the left flank, π/2 the top), `z` along, `lift` out off its face. */
const onSkin = (rings: Ring[]) => (a: number, z: number, lift: number) => {
  const i = THREE.MathUtils.clamp(rings.findIndex(([at]) => at > z), 1, rings.length - 1);
  const [rx, ry, yc] = ringAt(rings[i - 1], rings[i])(z);
  const step = Math.PI * 2 / 12, k = Math.floor(a / step - 0.5), t = a / step - 0.5 - k;
  const x0 = rx * Math.cos((k + 0.5) * step), y0 = yc + ry * Math.sin((k + 0.5) * step);
  const dx = rx * Math.cos((k + 1.5) * step) - x0, dy = yc + ry * Math.sin((k + 1.5) * step) - y0, length = Math.hypot(dx, dy);
  return new THREE.Vector3(x0 + dx * t + dy / length * lift, y0 + dy * t - dx / length * lift, z);
};
/** A plate on that skin from angle `a0` to `a1` (degrees) and from `z0` to `z1`. */
const bodyPlate = (rings: Ring[], a0: number, a1: number, z0: number, z1: number, thick: number, bevel: number) => {
  const skin = onSkin(rings), from = a0 * Math.PI / 180, to = a1 * Math.PI / 180;
  const across = Math.max(...rings.map(([, rx]) => rx)) * (to - from);
  return skinPlate((u, v, lift) => skin(from + (to - from) * u, z0 + (z1 - z0) * v, lift), thick, bevel,
    [bevel / across, bevel / (z1 - z0)], Math.max(2, Math.ceil((a1 - a0) / 5)), Math.max(2, Math.ceil((z1 - z0) / 0.2)));
};

/** On the skull (`table`, its squareness `round` over the top and `flat` underneath): the point at angle `theta` round it at `z`, `lift` out. */
const onSkull = (table: number[][], round: number, flat: number) => {
  const section = sectionAt(table);
  const base = (theta: number, z: number) => {
    const { half, bottom, top } = section(z), middle = bottom + (top - bottom) * 0.42;
    const c = Math.cos(theta), s = Math.sin(theta), e = 1 / (1 + 2 * (s >= 0 ? round : flat)), reach = s >= 0 ? top - middle : middle - bottom;
    return new THREE.Vector3(Math.sign(c) * Math.abs(c) ** e * half, middle + Math.sign(s) * Math.abs(s) ** e * reach, z);
  };
  const point = (theta: number, z: number, lift: number) => {
    const p = base(theta, z), n = base(theta + 0.01, z).sub(base(theta - 0.01, z)).cross(base(theta, z + 0.01).sub(base(theta, z - 0.01))).normalize();
    const { bottom, top } = section(z);
    if (n.dot(p.clone().setY(p.y - (bottom + (top - bottom) * 0.42)).setZ(0)) < 0) n.negate();
    return p.addScaledVector(n, lift);
  };
  /** the angle on the upper half where the skull is `x` out from the middle */
  const overAt = (x: number, z: number) => {
    const { half } = section(z), e = 1 / (1 + 2 * round);
    return Math.acos(Math.sign(x) * Math.min(1, Math.abs(x) / half) ** (1 / e));
  };
  /** the angle on the left flank (`side` -1: the right) where the skull is `y` high */
  const flankAt = (y: number, z: number, side = 1) => {
    const { bottom, top } = section(z), middle = bottom + (top - bottom) * 0.42;
    const up = y >= middle, e = 1 / (1 + 2 * (up ? round : flat));
    const s = Math.sign(y - middle) * Math.min(1, Math.abs(y - middle) / (up ? top - middle : middle - bottom)) ** (1 / e);
    return side > 0 ? Math.asin(s) : Math.PI - Math.asin(s);
  };
  return { point, overAt, flankAt };
};
const skull = onSkull(SKULL, SKULL_ROUND, SKULL_FLAT);

/** A bone along +y from its upper joint (0) to its lower (`length`), x across its hinge, z its front: round about both
 * joints (`top`, `end` out), the edges between from the top down, `wide` across at its top narrowing to `narrow`;
 * plates on both its flanks, a hub round its lower end. */
type Bone = { length: number; top: number; end: number; back: number[][]; front: number[][]; wide: number; narrow: number;
  plates: [keyof BeastPieces, number[][]][]; hub: number };
/** Narrowed across x as a bone tapers down its length (+y). */
const taperAlong = (geometry: THREE.BufferGeometry, wide: number, narrow: number, length: number) => {
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    position.setX(i, position.getX(i) * THREE.MathUtils.lerp(1, narrow / wide, THREE.MathUtils.clamp(position.getY(i) / length, 0, 1)));
  }
  return toCreasedNormals(geometry.deleteAttribute('normal'), 0.5);
};
const boneParts = (into: BeastPieces, bone: Bone) => {
  const { length, top, end, wide, narrow } = bone;
  into.armor.push(taperAlong(extruded([...arcRound(0, top, 0, -Math.PI, 14), ...bone.back, ...arcRound(length, end, Math.PI, 0, 10),
    ...[...bone.front].reverse()], wide, Math.min(0.08, wide * 0.15)), wide, narrow, length));
  for (const [material, outline] of bone.plates) {
    const plate = extruded(outline, 0.05, 0.018);
    for (const s of [-1, 1]) into[material].push(taperAlong(pieceAt(plate, s * (wide / 2 + 0.012)), wide, narrow, length));
  }
  hingeHub(into, length, 0, bone.hub, narrow / 2 + 0.03, true, true, 0.45);
};
const THIGH: Bone = { length: 2.7 * LEG_SCALE, top: 0.36, end: 0.29, wide: 0.5, narrow: 0.42,
  back: [[-0.36, 0.3], [-0.33, 0.9], [-0.29, 1.5]], front: [[0.37, 0.28], [0.4, 0.8], [0.33, 1.5]],
  plates: [['stripe', [[0.07, 0.42], [0.33, 0.46], [0.31, 1.32], [0.07, 1.26]]], ['under', [[-0.3, 0.5], [-0.03, 0.46], [-0.03, 1.3], [-0.26, 1.36]]]], hub: 0.27 };
const SHIN: Bone = { length: 3.15 * LEG_SCALE, top: 0.27, end: 0.19, wide: 0.4, narrow: 0.3,
  back: [[-0.27, 0.28], [-0.24, 1.0], [-0.19, 1.85]], front: [[0.27, 0.28], [0.29, 0.85], [0.21, 1.85]],
  plates: [['under', [[-0.22, 0.5], [-0.03, 0.46], [-0.03, 1.62], [-0.18, 1.62]]], ['dark', [[0.04, 1.3], [0.22, 1.32], [0.2, 1.62], [0.04, 1.62]]]], hub: 0.2 };

/** The thigh: its bone, where it turns in the hip's housing only the cap and the pin showing, two glowing slits on each flank. */
function thighPieces() {
  const into = beastPieces();
  boneParts(into, THIGH);
  hingeHub(into, 0, 0, THIGH.top * 1.1, THIGH.wide / 2 + 0.01, false, false, 0.45);
  for (const s of [-1, 1]) for (const row of [0, 1]) {
    into.glow.push(pieceAt(new THREE.BoxGeometry(0.04, 0.34, 0.05), s * (THIGH.wide / 2 + 0.045) * (1 - 0.06 * row), 0.66 + row * 0.13, -0.18));
  }
  return into;
}
/** The shin: its bone, a black guard down its back with a glowing slit in it. */
function shinPieces() {
  const into = beastPieces();
  boneParts(into, SHIN);
  into.joint.push(extruded([[-0.2, 0.6], [-0.31, 0.75], [-0.3, 1.4], [-0.2, 1.55], [-0.14, 1.4], [-0.14, 0.75]], 0.2, 0.03));
  into.glow.push(pieceAt(new THREE.BoxGeometry(0.06, 0.5, 0.04), 0, 1.07, -0.312));
  return into;
}
/** A foot on its sole, toes forward: a dark palm on a black sole, a gunmetal cap over it, a tongue up to the ankle's pin;
 * five long slim gunmetal toes fanned round over 160° (the outer ones nearly sideways, shorter), a black band round each
 * knuckle, a broad pad under its end and a small steel claw hooked down off it, as a gecko's. */
function footPieces() {
  const into = beastPieces();
  into.joint.push(footPlate([[-0.47, 0.14, 0, 0.06], [-0.28, 0.32, 0, 0.06], [0.18, 0.37, 0, 0.06], [0.44, 0.25, 0, 0.06]], 0.02));
  into.dark.push(footPlate([[-0.44, 0.13, 0.04, 0.17], [-0.22, 0.31, 0.04, 0.3], [0.22, 0.32, 0.04, 0.27], [0.42, 0.23, 0.04, 0.15]], 0.05));
  into.under.push(footPlate([[-0.46, 0.12, 0.12, 0.18], [-0.3, 0.26, 0.18, 0.32], [-0.2, 0.29, 0.25, 0.35], [-0.08, 0.19, 0.26, 0.33]], 0.02));
  // the tongue: round about the ankle's hinge, flaring onto the instep, the pin through it
  into.armor.push(extruded([...arcRound(ANKLE, 0.18, 0, Math.PI, 10), [-0.28, 0.2], [0.26, 0.2]], 0.22, 0.03));
  into.steel.push(new THREE.CylinderGeometry(0.075, 0.075, 0.34, 12).rotateZ(Math.PI / 2).translate(0, ANKLE, 0));
  for (let digit = 0; digit < 5; digit++) {
    const angle = (digit - 2) * THREE.MathUtils.degToRad(40), long = [0.74, 0.92, 1, 0.92, 0.74][digit];
    const toe = beastPieces();
    const reach = 0.78 * long;
    // the finger, low over the ground and thinning to its end; the pad under its end broader than it, flat
    toe.under.push(skinOver([ringLoop(8, 0.085, 0.075, 0, 0.5, 0.13), ringLoop(8, 0.08, 0.07, 0.3, 0.5, 0.12),
      ringLoop(8, 0.055, 0.05, reach - 0.1, 0.5, 0.08), ringLoop(8, 0.05, 0.045, reach, 0.5, 0.075)], 0.5));
    toe.joint.push(skinOver([ringLoop(8, 0.098, 0.087, 0.24, 0.5, 0.123), ringLoop(8, 0.098, 0.087, 0.33, 0.5, 0.118)], 0.5));
    toe.dark.push(skinOver([ringLoop(10, 0.05, 0.02, reach - 0.24, 0.5, 0.045), ringLoop(10, 0.1, 0.04, reach - 0.14, 0.5, 0.045),
      ringLoop(10, 0.1, 0.04, reach - 0.02, 0.5, 0.045), ringLoop(10, 0.05, 0.02, reach + 0.04, 0.5, 0.045)], 0.6));
    toe.steel.push(pieceAt(talon(0.16, 0.04, 1.3), 0, 0.09, reach));
    addPieces(into, movePieces(toe, new THREE.Matrix4().makeRotationY(angle).setPosition(Math.sin(angle) * 0.24, 0, Math.cos(angle) * 0.24)));
  }
  return into;
}

/** Every lizard's parts, by name: each material's pieces as one geometry, shared by them all (paint has no say in them). */
const shapes = new Map<string, [keyof BeastPieces, THREE.BufferGeometry][]>();
let face: ReturnType<typeof beastEyes> | undefined;

/** The lizard keeps its own livery whatever the faction paint: the T-rex's (the team shows on its markers). */
export function buildLizard(_paint?: string, _accent?: string) {
  const { mats, belly, eye } = dinoMaterials();
  const materials: Record<keyof BeastPieces, THREE.Material> = {
    armor: mats.armor, stripe: mats.panel, joint: mats.joint, steel: mats.steel, dark: mats.dark, under: belly, glow: mats.visor,
  };
  /** the part's pieces on `at`, one mesh a material: made once, every lizard's the same */
  const lay = (at: THREE.Object3D, key: string, make: () => BeastPieces) => {
    let fused = shapes.get(key);
    if (!fused) {
      const into = make();
      fused = (Object.keys(into) as (keyof BeastPieces)[]).filter(name => into[name].length).map(name => [name, fuse(into[name])]);
      shapes.set(key, fused);
    }
    for (const [name, geometry] of fused) {
      const part = new THREE.Mesh(geometry, materials[name]);
      part.castShadow = part.receiveShadow = name !== 'glow';
      // (disposeObject leaves a shared geometry alone)
      part.userData.shared = true;
      at.add(part);
    }
  };
  const root = new THREE.Group();
  root.name = 'car-model';
  root.scale.setScalar(LIZARD_SCALE);
  root.userData.width = 11.6 * LIZARD_SCALE;
  const joint = (parent: THREE.Group, name: string, z: number, y = 0) => {
    const group = new THREE.Group();
    group.name = name;
    group.rotation.order = 'YXZ';
    group.position.set(0, y, z);
    parent.add(group);
    return group;
  };

  // ── body: the chest and the hips behind it on the spine joint, each a twelve-sided sleeve, a gecko's: broadest at the
  // waist, closing in to the shoulders and the neck and on into the tail; the hips reaching forward under the chest's
  // flared lip on a black gasket. One amber stripe down the spine, gunmetal under the belly and in panels on the
  // flanks, glowing slits low under them.
  const hull = joint(root, 'lizard-chest', 0, -BODY_DROP);
  const rear = joint(hull, 'lizard-spine', -1.35 * BODY, 2.55);
  const neck = joint(hull, 'lizard-neck', (2.68 + BODY_EXTENSION) * BODY, 2.45);
  const head = joint(neck, 'lizard-head', 0.95);
  const frontHip = (2.14 + BODY_EXTENSION) * BODY, hindHip = (-2.55 - BODY_EXTENSION) * BODY;
  /** the gunmetal panels on both flanks, from z0 to z1, and a glowing slit low under them */
  const flanks = (into: BeastPieces, rings: Ring[], panels: number[][], slits: number[][]) => {
    for (const [z0, z1] of panels) for (const [a0, a1] of [[-22, 20], [160, 202]]) into.under.push(bodyPlate(rings, a0, a1, z0, z1, 0.06, 0.025));
    for (const [z0, z1] of slits) for (const [a0, a1] of [[-37, -31], [211, 217]]) into.glow.push(bodyPlate(rings, a0, a1, z0, z1, 0.04, 0.01));
  };
  /** the chest: [z, half across, half up, middle height] from its lip at the back to the neck's root */
  const CHEST: Ring[] = [[-0.9, 1.56, 0.77, 2.72], [-0.78, 1.5, 0.74, 2.72], [-0.2, 1.55, 0.76, 2.72], [0.9, 1.5, 0.75, 2.73],
    [1.9, 1.38, 0.7, 2.72], [2.55, 1.15, 0.6, 2.66], [2.86, 0.95, 0.5, 2.6]];
  lay(hull, 'chest', () => {
    const into = beastPieces();
    into.armor.push(ringSkin(CHEST));
    into.stripe.push(bodyPlate(CHEST, 77, 103, -0.72, 2.6, 0.08, 0.035));
    into.under.push(bodyPlate(CHEST, 218, 322, -0.7, 2.7, 0.07, 0.03));
    flanks(into, CHEST, [[-0.62, 0.38], [0.56, 1.46]], [[-0.4, 1.3]]);
    for (const side of [-1, 1]) limbHousing(into, side, 1.68, 2.47, frontHip, 0.58);
    // the magazine on its back, the mines' (they go down under the belly): a low pod of the body's make, the stripe
    // over it, a black hatch at its back end with a glowing ring in it on steel hinges
    const POD: Ring[] = [[-1.1, 0.4, 0.17, 3.6], [-0.98, 0.64, 0.28, 3.64], [0.2, 0.72, 0.31, 3.67], [0.9, 0.6, 0.26, 3.63], [1.25, 0.28, 0.12, 3.58]];
    into.armor.push(ringSkin(POD));
    into.stripe.push(bodyPlate(POD, 72, 108, -0.9, 0.95, 0.05, 0.02));
    into.joint.push(ringSkin([[-1.16, 0.34, 0.14, 3.6], [-1.08, 0.5, 0.22, 3.62]]));
    into.glow.push(pieceAt(new THREE.TorusGeometry(0.14, 0.025, 6, 20), 0, 3.61, -1.165));
    for (const side of [-1, 1]) into.steel.push(pieceAt(new THREE.CylinderGeometry(0.035, 0.035, 0.16, 8).rotateZ(Math.PI / 2), side * 0.26, 3.78, -1.07));
    return into;
  });
  /** the hips: [z, half across, half up, middle height] in the spine joint's frame, the tail's lip at the back */
  const REAR: Ring[] = [[-3.34, 1.36, 0.8, -0.14], [-3.2, 1.3, 0.76, -0.12], [-2.6, 1.42, 0.79, -0.02], [-1.6, 1.55, 0.78, 0.06],
    [-0.5, 1.56, 0.76, 0.08], [0.12, 1.42, 0.68, 0.12]];
  lay(rear, 'rear', () => {
    const into = beastPieces();
    into.joint.push(ringSkin([[-0.2, 1.3, 0.62, 0.12], [0.62, 1.3, 0.62, 0.12]]));
    into.armor.push(ringSkin(REAR));
    into.stripe.push(bodyPlate(REAR, 77, 103, -3.1, -0.1, 0.08, 0.035));
    into.under.push(bodyPlate(REAR, 218, 322, -3.1, 0.0, 0.07, 0.03));
    flanks(into, REAR, [[-1.6, -0.42]], [[-1.45, -0.55]]);
    for (const side of [-1, 1]) limbHousing(into, side, 1.68, -0.03, hindHip, 0.62);
    return into;
  });

  // ── neck and head: a ribbed black neck out of the chest's front; a broad flat skull, level over the brain case and
  // sloping to a blunt nose, a broad amber stripe over the crown and down the forehead, amber cheeks, inset red eyes,
  // steel teeth over a gunmetal jaw on round hubs, a nozzle under the nose for the fire
  lay(neck, 'neck', () => {
    const into = beastPieces();
    const ribs = [0, 0.12, 0.24, 0.36, 0.48, 0.6, 0.72].map((z, i): Ring => [z - 0.1, i % 2 ? 0.86 : 0.78, i % 2 ? 0.62 : 0.56, 0.05]);
    into.joint.push(ringSkin(ribs));
    return into;
  });
  const sockets = face ??= beastEyes(
    skinOver(SKULL.map(([z, half, bottom, top]) => headLoop(16, half, bottom, top, z, SKULL_ROUND, SKULL_FLAT)), 0.5),
    1.125, 0.25);
  lay(head, 'head', () => {
    const into = beastPieces();
    into.armor.push(sockets.shell);
    into.joint.push(sockets.frame);
    // the stripe over the crown and half way down the snout, narrowing to the front as the face does
    const CROWN = { back: -0.45, front: 1.75, wide: 0.95, narrow: 0.7 };
    into.stripe.push(skinPlate((u, v, lift) => {
      const z = THREE.MathUtils.lerp(CROWN.back, CROWN.front, v), wide = THREE.MathUtils.lerp(CROWN.wide, CROWN.narrow, v);
      return skull.point(skull.overAt((u - 0.5) * wide, z), z, lift);
    }, 0.07, 0.03, [0.03, 0.015], 8, 16));
    // Wide dark lip under the curved cheek to seat the row of teeth.
    into.joint.push(skinOver(SKULL.slice(2, -1).map(([z, half, bottom]) =>
      headLoop(16, 0.925 * half, bottom - 0.02, bottom + 0.24, z, 0.45, 1)), 0.42));
    const { y, z } = JAW_HINGE;
    hingeHub(into, y, z, 0.24, skull.point(skull.flankAt(y, z), z, 0).x - 0.04, true, true, 0.5);
    for (const side of [-1, 1]) {
      // an amber plate on the cheek behind the eye
      into.stripe.push(skinPlate((u, v, lift) => {
        const z = THREE.MathUtils.lerp(-0.045, 0.79 - 0.21 * u, v), y = THREE.MathUtils.lerp(-0.32, 0.09, u) + 0.055 * v;
        return skull.point(skull.flankAt(y, z, side), z, lift);
      }, 0.06, 0.025, [0.06, 0.03], 6, 8));
      // two nostrils on top of the nose
      into.joint.push(skinPlate((u, v, lift) => {
        const z = 2.26 + 0.2 * v, x = side * (0.25 + 0.09 * u - 0.08 * v);
        return skull.point(skull.overAt(x, z), z, lift);
      }, 0.02, 0.009, [0.1, 0.07], 2, 3));
      // The side teeth straddle the lower jaw. The long pair closes ahead of the chin.
      for (let k = 0; k < 8; k++) {
        const z = 0.48 + k * 0.27, tall = (k % 2 ? 0.17 : 0.21) * (1 - 0.025 * k);
        into.steel.push(pieceAt(new THREE.ConeGeometry(0.073, tall, 5).rotateZ(Math.PI),
          side * (jawAt(z).half + 0.075), headAt(z).bottom + 0.04 - tall / 2, z));
      }
      into.steel.push(pieceAt(new THREE.ConeGeometry(0.072, 0.24, 5).rotateZ(Math.PI),
        side * 0.23, headAt(2.62).bottom + 0.04 - 0.12, 2.62));
    }
    // A recessed, tapered furnace, visible between the two rows only while spitting.
    into.glow.push(skinOver([0.24, 0.55, 1.38, 1.92].map(z => {
      const { half, bottom } = headAt(z);
      return headLoop(8, half * 0.34, bottom - 0.037, bottom + 0.02, z);
    }), 0.4));
    return into;
  });
  const jaw = joint(head, 'lizard-jaw', JAW_HINGE.z, JAW_HINGE.y);
  lay(jaw, 'jaw', () => {
    const into = beastPieces();
    into.under.push(skinOver(JAW.map(([z, half, bottom, top]) => headLoop(16, half, bottom, top, z, 0.85, 0.32)), 0.42));
    into.joint.push(skinOver(JAW.slice(3, -1).map(([z, half, , top]) =>
      headLoop(12, half * 0.93, top - 0.08, top + 0.025, z, 0.88)), 0.4));
    for (const side of [-1, 1]) for (let k = 0; k < 7; k++) {
      const z = 0.615 + k * 0.27, { half, top } = jawAt(z);
      into.steel.push(pieceAt(new THREE.ConeGeometry(0.057, 0.155, 5), side * (half - 0.15), top + 0.03, z));
    }
    into.glow.push(skinOver([0.36, 0.6, 1.35, 1.82].map(z => {
      const { half, top } = jawAt(z);
      return headLoop(8, half * 0.34, top - 0.02, top + 0.03, z);
    }), 0.4));
    movePieces(into, new THREE.Matrix4().makeTranslation(0, -JAW_HINGE.y, -JAW_HINGE.z));
    return into;
  });
  const muzzle = joint(head, 'lizard-fire-muzzle', 2.42, -0.53);
  const fireExit = joint(muzzle, 'lizard-fire-exit', 0.34);
  const glass = new THREE.Mesh(sockets.glass, eye);
  glass.userData.shared = true;
  head.add(glass);
  const makeEye = (lamp: THREE.Vector3) => {
    const beam = headlampBeam(6);
    beam.name = 'lizard-eye-headlight';
    beam.position.copy(lamp);
    beam.rotation.x = 0.24;
    // as wide as the light it casts on the ground (the shader's cone: ~24° across, ~20° up and down)
    beam.scale.set(4.1, 3.36, 1.5);
    head.add(beam);
    return beam;
  };
  const eyeLamps: [ReturnType<typeof headlampBeam>, ReturnType<typeof headlampBeam>] = [makeEye(sockets.lamps[0]), makeEye(sockets.lamps[1])];
  const rocketMuzzles: THREE.Group[] = [];

  // ── tail: seven sleeves going on from the hips, each smaller than the last and reaching forward under the lip of
  // the one before on a black gasket, the last closing to a point; the stripe on top, gunmetal underneath and on the flanks
  const tail: THREE.Group[] = [];
  let parent = rear;
  let previousLength = 0;
  for (let i = 0; i < 7; i++) {
    const length = (1.74 - i * 0.14) * 1.29 * TAIL, width = 2.64 - i * 0.32, height = 1.51 - i * 0.18;
    const segment = joint(parent, `lizard-tail-${i + 1}`, i === 0 ? (-3.68 - BODY_EXTENSION) * BODY : -previousLength, i === 0 ? -0.2 : 0);
    lay(segment, `tail-${i}`, () => {
      const into = beastPieces();
      const rx = width / 2 * 0.96, ry = height / 2 * 0.92, last = i === 6;
      const ring = (z: number, k: number): Ring => [z, rx * k, ry * k, 0];
      into.joint.push(ringSkin([ring(-0.12, 0.84), ring(0.26, 0.84)]));
      const rings = last ? [ring(-length - 0.9, 0.06), ring(-length - 0.3, 0.42), ring(-length * 0.5, 0.84), ring(-0.02, 1)]
        : [ring(-length - 0.04, 0.97), ring(-length + 0.08, 0.9), ring(-0.02, 1)];
      into.armor.push(ringSkin(rings));
      const thick = 0.03 + ry * 0.06;
      into.stripe.push(bodyPlate(rings, 75, 105, -length * (last ? 1.05 : 0.88), -length * 0.1, thick, thick * 0.45));
      into.under.push(bodyPlate(rings, 228, 312, -length * (last ? 0.95 : 0.88), -length * 0.1, thick * 0.8, thick * 0.4));
      for (const [a0, a1] of [[-20, 18], [162, 200]]) into.under.push(bodyPlate(rings, a0, a1, -length * 0.72, -length * 0.3, thick * 0.8, thick * 0.4));
      return into;
    });
    segment.userData.tailReach = length * 0.98;
    segment.userData.tailUnder = height / 2 - 0.03;
    tail.push(segment);
    parent = segment;
    previousLength = length;
  }

  // ── legs: each bone round at both its joints, hubs at the knee and the ankle; the feet splayed
  const legs = [false, true].flatMap((hind, row) => [-1, 1].map((side, column) => {
    const hipZ = (hind ? -2.55 : 2.14) * BODY;
    const hipOffset = (hind ? -BODY_EXTENSION : BODY_EXTENSION) * BODY;
    const hipX = side * 1.65;
    const homeX = side * (hind ? 5.45 : 5.3);
    const homeZ = (hind ? -3.73 : 3.52) * BODY;
    const spec: SpiderLeg = { group: (row + column) % 2, side, thigh: THIGH.length, shin: SHIN.length,
      hip: new THREE.Vector3(hipX, hind ? -0.03 : 2.47, hipZ + hipOffset),
      home: new THREE.Vector3(THREE.MathUtils.lerp(hipX, homeX, LEG_SCALE), hind ? -2.55 : 0,
        THREE.MathUtils.lerp(hipZ, homeZ, LEG_SCALE) + hipOffset),
      frame: hind ? rear : hull };
    const upper = joint(root, 'lizard-thigh', 0);
    const lower = joint(root, 'lizard-shin', 0);
    const foot = joint(root, 'lizard-toes', 0);
    lay(upper, 'thigh', thighPieces);
    lay(lower, 'shin', shinPieces);
    lay(foot, 'foot', footPieces);
    return { spec, upper, lower, foot, hind };
  }));
  const up = new THREE.Vector3(0, 1, 0);
  const legAxis = new THREE.Vector3(), legBend = new THREE.Vector3(), hingeAxis = new THREE.Vector3();
  const boneX = new THREE.Vector3(), boneY = new THREE.Vector3(), boneZ = new THREE.Vector3(), basis = new THREE.Matrix4();
  /** turn a bone to point its y from `from` at `to`, its x along the hinge's axis */
  const orient = (part: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) => {
    part.position.copy(from);
    boneY.subVectors(to, from).normalize();
    boneZ.crossVectors(hingeAxis, boneY).normalize();
    boneX.crossVectors(boneY, boneZ);
    part.quaternion.setFromRotationMatrix(basis.makeBasis(boneX, boneY, boneZ));
  };
  const pose = (index: number, point: THREE.Vector3, normal: THREE.Vector3) => {
    const leg = legs[index];
    const hip = spiderHip(leg.spec, hull, root);
    const bend = new THREE.Vector3(leg.spec.side * 0.82, -0.18, leg.hind ? 0.75 : -0.75).transformDirection(spiderPartMatrix(leg.spec.frame ?? hull, root));
    const { knee, ankle } = solveTwoBone(hip, point.clone().addScaledVector(normal, ANKLE), leg.spec.thigh, leg.spec.shin, bend);
    const k = new THREE.Vector3(knee.x, knee.y, knee.z), a = new THREE.Vector3(ankle.x, ankle.y, ankle.z);
    // the hinges' axis: square to the leg's plane (the hip, the ankle and the way it bends); each bone's front, with
    // its amber plates, turned the way the knee goes (up and out)
    legAxis.subVectors(a, hip).normalize();
    hingeAxis.crossVectors(legAxis, legBend.copy(bend).addScaledVector(legAxis, -bend.dot(legAxis)));
    if (hingeAxis.lengthSq() < 1e-8) hingeAxis.set(0, 0, 1);
    hingeAxis.normalize();
    orient(leg.upper, hip, k);
    orient(leg.lower, k, a);
    leg.foot.position.copy(a).addScaledVector(normal, -ANKLE);
    leg.foot.quaternion.setFromUnitVectors(up, normal);
    leg.foot.rotateY(leg.spec.side * 0.25);
  };
  legs.forEach(({ spec }, index) => {
    const home = spec.home.clone().applyMatrix4(spiderPartMatrix(spec.frame ?? hull, hull));
    pose(index, home, up);
  });
  let backPitch = 0;
  let spit = 0;
  let fallen: THREE.Euler[] | undefined;
  const spine = [rear, neck, head, jaw, ...tail];
  const model = {
    root, hull, armor: mats.armor, legData: legs.map(leg => leg.spec), guns: [], rocketMuzzles,
    bodyDrop: BODY_DROP, legScale: LEG_SCALE, swingLimit: 2, pitchFollow: 64, fireMuzzle: fireExit, rear, neck, head, tail, eyeLamps,
    setHeadlights(night) {
      // lit as headlamps the red goes on toward white, as the T-rex's
      const level = THREE.MathUtils.smoothstep(night, 0.03, 0.45);
      eyeGlow(level, eye.color);
      setEyeBeams(eyeLamps, night, 0.10);
    },
    spit() { spit = 1; },
    slumpDrop: 2.05, slumpFootY: -0.17, slumpBodyShare: 0.76,
    slump(amount, body) {
      fallen ??= spine.map(link => link.rotation.clone());
      const pitch = [0.078, -0.415, 0.345, 0, -0.11, -0.017];
      const side = Math.sign(fallen[0].y || fallen[4].y) || 1;
      spine.forEach((joint, i) => {
        const from = fallen![i];
        const delay = (i - 4) * 0.055;
        const t = i < 4 ? body : THREE.MathUtils.smoothstep(amount, delay, 0.66 + delay);
        const yaw = i < 4 ? 0 : side * 0.11 * Math.sin((i - 2) * 0.67);
        joint.rotation.set(THREE.MathUtils.lerp(from.x, pitch[i] ?? 0, t), THREE.MathUtils.lerp(from.y, yaw, t), from.z * (1 - t));
      });
    },
    pose,
    articulate({ dt, time, travel, turn, pitch, aim, gripping, swim }) {
      const ease = (current: number, target: number, response = 9) => current + (target - current) * (1 - Math.exp(-dt * response));
      // afloat it is all a snake's wave: the hips swing wide and the tail after them, each link later and wider
      const pace = swim ? 1 : Math.min(1, Math.abs(travel) / 17);
      const wave = swim ? time * SWIM_WAVE : time * (5.3 + pace * 3.2);
      const steer = THREE.MathUtils.clamp(turn * 0.69, -0.56, 0.56);
      backPitch = gripping ? pitch : ease(backPitch, pitch, 4);
      // On the way over a roof the chest levels off before the hips.
      // The hips can trail on ascent, but must follow the flattening
      // chest or they carry the first tail links through the roof.
      if (!swim && pitch >= 0) backPitch = Math.min(backPitch, pitch);
      if (swim) {
        rear.rotation.y = ease(rear.rotation.y, steer * 0.5 + Math.sin(wave) * 0.30, 14);
        // the hips hang a little lower than the chest, as a swimmer's do
        rear.rotation.x = ease(rear.rotation.x, SWIM_REAR_DROP, 6);
        rear.rotation.z = ease(rear.rotation.z, Math.sin(wave) * 0.10, 14);
        neck.rotation.y = ease(neck.rotation.y, -Math.sin(wave) * 0.22 - steer * 0.3, 14);
        neck.rotation.x = ease(neck.rotation.x, -0.12, 8);
        head.rotation.y = ease(head.rotation.y, -Math.sin(wave - 0.5) * 0.16, 15);
        head.rotation.x = ease(head.rotation.x, -0.1, 8);
        spit = Math.max(0, spit - dt * 5.5);
        jaw.rotation.x = ease(jaw.rotation.x, spit * 0.56, 36);
        tail.forEach((segment, i) => {
          segment.rotation.y = ease(segment.rotation.y, steer * (0.3 - i * 0.03) + Math.sin(wave - (i + 1) * 0.75) * (0.16 + i * 0.035), 14);
          segment.rotation.x = ease(segment.rotation.x, i < 3 ? -0.03 : 0.02, 8);
          segment.rotation.z = ease(segment.rotation.z, 0, 8);
        });
        return;
      }
      rear.rotation.y = ease(rear.rotation.y, gripping ? 0 : steer + Math.sin(wave) * pace * 0.14);
      rear.rotation.x = ease(rear.rotation.x, gripping ? 0 : Math.max(-0.54, Math.min(0.54, pitch - backPitch)) + Math.cos(wave) * pace * 0.10);
      rear.rotation.z = ease(rear.rotation.z, gripping ? 0 : Math.sin(wave) * pace * 0.08);
      const look = aim?.clone().applyMatrix4(spiderPartMatrix(hull, root).invert()).sub(neck.position);
      const yaw = look ? THREE.MathUtils.clamp(Math.atan2(look.x, look.z), -1.38, 1.38) : -steer * 0.58;
      const tilt = look ? THREE.MathUtils.clamp(-Math.atan2(look.y, Math.hypot(look.x, look.z)), -0.9, 0.86) : 0;
      neck.rotation.y = ease(neck.rotation.y, yaw * 0.48 - steer * 0.13, 13);
      neck.rotation.x = ease(neck.rotation.x, tilt * 0.42 - (gripping ? 0 : 0.065) - Math.cos(wave) * pace * 0.08, 13);
      head.rotation.y = ease(head.rotation.y, yaw * 0.52 + Math.sin(wave) * pace * 0.09, 15);
      head.rotation.x = ease(head.rotation.x, tilt * 0.58, 15);
      spit = Math.max(0, spit - dt * 5.5);
      jaw.rotation.x = ease(jaw.rotation.x, spit * 0.56, 36);
      tail.forEach((segment, i) => {
        segment.rotation.y = ease(segment.rotation.y, steer * (0.42 - i * 0.035) + Math.sin(wave - i * 0.66) * (0.05 + pace * 0.11));
        const relaxedCurve = i < 3 ? -0.082 : 0.035;
        segment.rotation.x = ease(segment.rotation.x, relaxedCurve + (pitch - backPitch) * (0.25 - i * 0.027) + Math.sin(wave - i * 0.52) * 0.06 * pace);
        segment.rotation.z = ease(segment.rotation.z, Math.sin(wave - i * 0.40) * 0.055 * pace);
      });
    },
  } satisfies SpiderModel & { fireMuzzle: THREE.Group; rear: THREE.Group; neck: THREE.Group; head: THREE.Group; tail: THREE.Group[]; spit: () => void };
  registerBeastPaint(root, mats.armor.color, belly.color, mats.panel.color);
  return model;
}
