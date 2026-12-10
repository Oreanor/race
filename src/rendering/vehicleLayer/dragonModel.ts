import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { drum, facet, wedge, wedgeTaper } from '../mech/facets.ts';
import { BEAST_BODY_PAINT, BEAST_PANEL, BEAST_TRIM, DRAGON_BITE_MS, DRAGON_FIREBALL_SPREAD, DRAGON_REAR_MS, DRAGON_SCALE, DRAGON_TAIL_MS } from '../../game/mech/MechSpec.ts';
import { solveTwoBone } from '../../game/mech/legIK.ts';
import { cityHaze } from '../cityHaze.ts';
import { polishGiant } from '../mech/mechModel.ts';
import { spiderHip, spiderPartMatrix, type SpiderLeg, type SpiderModel } from './spiderModel.ts';

// The three-headed dragon: a heavy quadruped in the lizard's faceted armour, standing up on its
// legs rather than sprawled, three jointed necks off the chest, a long jointed tail and folded wings.
// Model units: the body is ~12 long, nose to tail ~34 (DRAGON_MODEL_LENGTH); the root stands on the ground.

/** When in a bite the jaws close (share of DRAGON_BITE_MS): the moment it does its damage. */
export const DRAGON_BITE_SNAP = 0.45;
/** When in a tail strike the tail is mid-whip (share of DRAGON_TAIL_MS): the sweep hits from here to its end. */
export const DRAGON_TAIL_HIT = [0.2, 0.62] as const;
/** A sideways strike has no wind-up: it whips at once to its peak here, then springs back a little past straight. */
export const DRAGON_SWEEP_PEAK = 0.42;

const NECK_SEGMENTS = 5;
const NECK_LENGTH = 1.3;
/** The resting S of a neck: up off the chest, then level under the head. */
const NECK_REST = [-0.5, -0.32, -0.1, 0.22, 0.32];
const TAIL_SEGMENTS = 9;
/** The resting droop of the tail: down off the hips, then along the ground. */
const TAIL_REST = [-0.34, -0.26, -0.14, 0.1, 0.12, 0.1, 0.07, 0.05, 0.03];
/** On the wing the necks reach forward and the tail streams out behind. */
const NECK_FLY = [-0.16, -0.06, 0, 0.06, 0.1];
const TAIL_FLY = [-0.06, -0.02, 0, 0.01, 0.01, 0.01, 0, 0, 0];
/** Folded, the outer blade of a wing has swung back on its hinge in the wing's own plane, like a
 * pocket-knife blade closing, nearly flat along the inner half (rad, about the hinge's z). */
const BLADE_FOLD = -0.92 * Math.PI;
/** The outer blade of a wing open (1) or folded back (0) on its hinge. Folded, its fingers close
 * up together and the membrane between them gathers into a narrow pleat, and it lies just outside
 * the inner half (`userData.side`: which way is out) so the two do not cut through each other. */
function foldBlade(outer: THREE.Object3D, unfold: number) {
  const folded = 1 - unfold;
  outer.rotation.z = BLADE_FOLD * folded;
  outer.scale.y = 0.12 + 0.88 * unfold;
  outer.position.z = (outer.userData.side ?? 1) * (0.12 + 0.5 * folded);
}
/** Dead: the necks hang down to the ground, the tail lies along it. */
/** Dead, it sits down on its bent legs, the feet folded back under it and a little out (share of the leg's length from the hip). */
const SLUMP_REACH = 0.75;
/** How fast a roaring head tosses forward and back (rad/s): each about this, a few per cent apart, so they drift in and out of step. */
const ROAR_TOSS = 2.6;
const NECK_LIMP = [0.15, 0.35, 0.4, 0.35, 0.2];
const TAIL_LIMP = [-0.05, 0.03, 0.02, 0.01, 0, 0, 0, 0, 0];
/** Reared, the tail comes down off the tilted hips and lies back along the ground behind it. */
const TAIL_REARED = [-0.2, 0.32, 0.3, 0.22, 0, 0, 0, 0, 0];
/** Rearing: how far the chest comes up (rad), turning about the hind hips. */
const REAR_RISE = 1.2;
/** Sinking out of its portal it hangs upright (rad, chest up about the hips), the wings beating
 * slowly up and down (rad/s; how far each way, rad) to hold it back. */
const DESCENT_RISE = 1.5;
const DESCENT_BEAT = 2.4;
const DESCENT_SWING = 0.55;
/** …about a raised middle (in units of the swing): high up, only a little down past level */
const DESCENT_RAISE = 0.35;
/**
 * Reared, the forepaws claw at the air: how fast a paw goes round (rad/s; the two take turns), and how sharp
 * the blow is (0: an even round … 1; at 0.6 the paw is four times quicker in the blow than on average).
 */
const SWIPE_RATE = 5.4, SWIPE_SNAP = 0.6;
/** How far a blow cuts across to each side of its line at the most slanted (model units). */
const SWIPE_SLASH = 1.8;
/** Where round its loop a paw is quickest: past the far point, raking down (rad from the top of the loop). */
const SWIPE_AT = 0.65 * Math.PI;
/** The beat of a round at which the paw is drawn right in (the loop's 1.5π): there one blow's aim hands over to the next's. */
const SWIPE_DRAWN = SWIPE_AT + 2 * Math.atan(Math.tan((1.5 * Math.PI - SWIPE_AT) / 2) * (1 - SWIPE_SNAP) / (1 + SWIPE_SNAP));
/** The share of a rear-up spent rising, and where it starts coming back down. */
const REAR_UP = 0.18, REAR_DOWN = 0.8;
const HEAD = { back: -0.45, length: 2.9, width: 2.05, height: 1.3, floor: -0.55,
  frontWidth: 0.42, frontHeight: 0.4, holdWidth: 0.48, holdTop: 0.4 };

export type DragonHead = {
  base: THREE.Group; segments: THREE.Group[]; head: THREE.Group; jaw: THREE.Group; mouth: THREE.Group;
  /** -1 left, 0 middle, 1 right */
  side: number;
};

export type DragonModel = SpiderModel & {
  dragon: true;
  rear: THREE.Group;
  heads: DragonHead[];
  tail: THREE.Group[];
  /** The feet, front left/right then hind left/right: where they stand is what they crush. */
  feet: THREE.Group[];
  /** Lunge with head `index` and snap. */
  bite: (index: number) => void;
  /** The bite in progress: which head, and how far through (0…1). */
  biteState: () => { index: number; progress: number } | null;
  /** Whip the tail to `side` (1 right, -1 left); `under`: down and forward under the body (in the air). */
  tailStrike: (side: number, under?: boolean) => void;
  tailState: () => { side: number; under: boolean; progress: number } | null;
  /** On the wing, growing a fireball at each mouth: the jaws wide, the outer heads turned in nearer the middle one's line. */
  gather: (on: boolean) => void;
  /** Hold all three mouths open (breathing fire). */
  breathe: (on: boolean) => void;
  /** On the wing (wings out, legs tucked) or not; `bank` rolls it into a turn. */
  /** on the wing (`hovering`: beating hard to come straight down) */
  fly: (on: boolean, bank: number, hovering?: boolean) => void;
  /** Up on the hind legs: the front ones claw at the air ahead, the heads loop and burn. */
  rearUp: () => void;
  /** Stay up on the hind legs while held; let go, it settles onto all fours. */
  holdRear: (on: boolean) => void;
  /** Sinking out of its portal: upright, slow deep wingbeats, the heads looking round and down at the ground. */
  descend: (on: boolean) => void;
  /** How far through a rear-up (0…1), and how high the chest is now (0…1). */
  rearState: () => { progress: number; height: number } | null;
};

function dragonMaterials() {
  const phong = (color: string, extra: THREE.MeshPhongMaterialParameters = {}) =>
    cityHaze(new THREE.MeshPhongMaterial({ color, shininess: 34, specular: new THREE.Color('#5a5650'), flatShading: false, ...extra }));
  return polishGiant({
    armor: phong(BEAST_BODY_PAINT),
    panel: phong(BEAST_PANEL),
    dark: phong('#34373b', { shininess: 46 }),
    joint: phong('#1d1f23', { shininess: 70, specular: new THREE.Color('#7d838a') }),
    /** the ball joints of the legs: dark grey, a little glossy */
    ball: phong('#4a4e55', { shininess: 60, specular: new THREE.Color('#8a9097') }),
    stripe: phong(BEAST_TRIM, { emissive: new THREE.Color('#2a1f00'), shininess: 50 }),
    tip: phong('#e2261b', { emissive: new THREE.Color('#4a0802'), shininess: 90, specular: new THREE.Color('#ffd2c8') }),
    membrane: phong('#4d5158', { side: THREE.DoubleSide, shininess: 20 }),
    hazard: phong(BEAST_TRIM, { side: THREE.DoubleSide, emissive: new THREE.Color('#2a1f00') }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.7, 0.42, 0.1) }),
    eye: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 0.16, 0.06) }),
    throat: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 0.9, 0.15) }),
  });
}

export function buildDragon(_paint?: string, _accent?: string): DragonModel {
  const mats = dragonMaterials();
  const root = new THREE.Group();
  root.name = 'car-model';
  root.scale.setScalar(DRAGON_SCALE);
  root.userData.width = 9.5 * DRAGON_SCALE;
  const geometries = new Map<string, THREE.BufferGeometry>();
  const shared = (key: string, make: () => THREE.BufferGeometry) => {
    let geometry = geometries.get(key);
    if (!geometry) { geometry = make(); geometries.set(key, geometry); }
    return geometry;
  };
  const joint = (parent: THREE.Object3D, name: string, x: number, y: number, z: number) => {
    const group = new THREE.Group();
    group.name = name;
    group.rotation.order = 'YXZ';
    group.position.set(x, y, z);
    parent.add(group);
    return group;
  };
  const place = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x: number, y: number, z: number) => {
    const part = new THREE.Mesh(geometry, material);
    part.position.set(x, y, z);
    part.castShadow = part.receiveShadow = true;
    parent.add(part);
    return part;
  };
  const block = (parent: THREE.Object3D, material: THREE.Material, w: number, h: number, d: number,
    x: number, y: number, z: number, chamfer = 0.2, back = 1, front = 1) =>
    place(parent, shared(`f${w}|${h}|${d}|${chamfer}|${back}|${front}`, () => facet(w, h, d, chamfer, back, front)), material, x, y, z);
  const ring = (parent: THREE.Object3D, radius: number, length: number, x: number, y: number, z: number) =>
    place(parent, shared(`d${radius}|${length}`, () => drum(radius, length)), mats.joint, x, y, z);
  /** A plate or a glowing slit laid flat on a flank, facing out along x. */
  const decal = (parent: THREE.Object3D, material: THREE.Material, side: number, x: number, y: number, z: number, h: number, d: number) =>
    block(parent, material, 0.08, h, d, side * x, y, z, 0.03);

  /** A round drum where a leg joins the body: an armoured drum across x, a yellow rim round its outer
   * edge and a dark hub, `radius` big, standing out of the flank at `x`. */
  const legDrum = (parent: THREE.Object3D, side: number, x: number, y: number, z: number, radius: number) => {
    // smooth and round, not faceted: many sides, soft normals round the side, hard at the faces
    const round = (r: number, length: number) => new THREE.CylinderGeometry(r, r, length, 40).rotateZ(Math.PI / 2);
    place(parent, shared(`leg-drum|${radius}`, () => round(radius, 1.1)), mats.armor, x, y, z);
    place(parent, shared(`leg-rim|${radius}`, () => round(radius * 1.02, 0.07)), mats.stripe, x + side * 0.52, y, z);
    place(parent, shared(`leg-hub|${radius}`, () => round(radius * 0.5, 0.3)), mats.joint, x + side * 0.62, y, z);
  };

  // ── body: the chest carries the front legs, the necks and the wings; the rear the hind legs and the tail
  const hull = joint(root, 'dragon-chest', 0, 0, 0);
  const CHEST = { y: 6.3, z: 2.0, w: 4.7, h: 3.5, d: 6.4 };
  block(hull, mats.armor, CHEST.w, CHEST.h, CHEST.d, 0, CHEST.y, CHEST.z, 0.55, 1, 0.84);
  // the underside in light grey plates, two rows of uneven four-sided ones with dark seams between:
  // a big pair over the front of the chest like pectorals, then smaller ones down the belly like
  // the muscles of a stomach. `corners`: the right-hand plate's outline (x out from the keel, y
  // along it); the left one mirrors it. A plate faces +z as built; laid under, it faces down.
  const plate = (corners: number[][]) => {
    const key = `p${corners.flat().join(',')}`;
    return [1, -1].map(side => shared(`${key}|${side}`, () => {
      const shape = new THREE.Shape();
      const points = side > 0 ? corners : [...corners].reverse();
      shape.moveTo(points[0][0] * side, points[0][1]);
      for (const [x, y] of points.slice(1)) shape.lineTo(x * side, y);
      shape.closePath();
      return toCreasedNormals(new THREE.ExtrudeGeometry(shape, { depth: 0.22, bevelEnabled: true, bevelThickness: 0.1,
        bevelSize: 0.09, bevelSegments: 1 }), 0.4);
    }));
  };
  const underPlates = (parent: THREE.Object3D, y: number, rows: number[][][]) => {
    for (const corners of rows) {
      for (const geometry of plate(corners)) {
        // flat under the body: the outline's y runs back along the keel (−z), the plate hangs down from `y`
        place(parent, geometry, mats.panel, 0, y, 0).rotation.x = Math.PI / 2;
      }
    }
  };
  block(hull, mats.joint, 0.5, 0.25, CHEST.d - 0.4, 0, CHEST.y - CHEST.h / 2 - 0.02, CHEST.z, 0.08);
  // the pectorals, on the face of the chest and tipped back with it
  const breast = joint(hull, 'dragon-breast', 0, CHEST.y - 0.2, CHEST.z + CHEST.d / 2 - 0.05);
  breast.rotation.x = 0.28;
  block(breast, mats.joint, 0.3, 2.5, 0.25, 0, -0.1, 0.05, 0.06);
  for (const geometry of plate([[0.12, 1.05], [1.75, 0.75], [1.55, -0.95], [0.2, -1.3]])) place(breast, geometry, mats.panel, 0, 0, 0);
  // down the belly under the chest: four pairs, each a little smaller and more skewed
  underPlates(hull, CHEST.y - CHEST.h / 2 + 0.02, [
    [[0.12, 4.9], [1.85, 4.7], [1.7, 3.3], [0.14, 3.15]],
    [[0.12, 2.95], [1.6, 2.8], [1.5, 1.7], [0.14, 1.6]],
    [[0.12, 1.4], [1.45, 1.3], [1.32, 0.3], [0.14, 0.2]],
    [[0.12, 0.0], [1.35, -0.1], [1.2, -0.95], [0.14, -1.0]],
  ]);
  block(hull, mats.stripe, 1.1, 0.14, CHEST.d - 1.2, 0, CHEST.y + CHEST.h / 2 + 0.02, CHEST.z - 0.2, 0.05);
  for (const side of [-1, 1]) {
    decal(hull, mats.panel, side, CHEST.w / 2 + 0.02, CHEST.y + 0.3, CHEST.z - 1.3, 1.1, 1.6);
    decal(hull, mats.panel, side, CHEST.w / 2 + 0.02, CHEST.y + 0.3, CHEST.z + 0.7, 1.1, 1.6);
    for (const row of [0, 1, 2]) decal(hull, mats.glow, side, CHEST.w / 2 + 0.05, CHEST.y - 0.75, CHEST.z - 0.9 + row * 0.55, 0.12, 0.38);
    // a round drum over each shoulder joint, a yellow rim on it
    legDrum(hull, side, side * (CHEST.w / 2 + 0.2), CHEST.y - 0.7, CHEST.z + 1.4, 0.95);
  }

  const rear = joint(hull, 'dragon-spine', 0, 6.1, -1.0);
  ring(rear, 1.6, 1.2, 0, 0, 0.1);
  const REAR = { z: -2.8, w: 5.2, h: 3.9, d: 5.9 };
  // the rump: round in section (twelve-sided), fullest over the hips, from there closing in smoothly
  // to the tail behind and a little toward the chest in front; the belly tucked up toward the back.
  // `t`: 0 at the tail end … 1 at the front.
  const RUMP_PEAK = 0.55;
  const rumpEase = (x: number) => THREE.MathUtils.smootherstep(x, 0, 1);
  const rumpWidth = (t: number) => REAR.w / 2 * (t < RUMP_PEAK ? 0.42 + 0.58 * rumpEase(t / RUMP_PEAK) : 1 - 0.1 * rumpEase((t - RUMP_PEAK) / (1 - RUMP_PEAK)));
  const rumpTop = (t: number) => 0.1 + REAR.h / 2 * (t < RUMP_PEAK ? 0.55 + 0.45 * rumpEase(t / RUMP_PEAK) : 1 - 0.06 * rumpEase((t - RUMP_PEAK) / (1 - RUMP_PEAK)));
  const rumpBottom = (t: number) => 0.1 - REAR.h / 2 * (t < RUMP_PEAK ? 0.35 + 0.65 * rumpEase(t / RUMP_PEAK) : 1 - 0.05 * rumpEase((t - RUMP_PEAK) / (1 - RUMP_PEAK)));
  const rumpZ = (z: number) => THREE.MathUtils.clamp((z - (REAR.z - REAR.d / 2)) / REAR.d, 0, 1);
  place(rear, shared('dragon-rump', () => {
    const geometry = new THREE.CylinderGeometry(1, 1, REAR.d, 12, 16).rotateX(Math.PI / 2).rotateZ(Math.PI / 12);
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const t = position.getZ(i) / REAR.d + 0.5;
      const x = position.getX(i), y = position.getY(i);
      const top = rumpTop(t), bottom = rumpBottom(t);
      position.setXYZ(i, x * rumpWidth(t), (top + bottom) / 2 + y * (top - bottom) / 2, position.getZ(i));
    }
    return toCreasedNormals(geometry.deleteAttribute('normal'), Math.PI / 5);
  }), mats.armor, 0, 0, REAR.z);
  // and on under the hips, the smallest, each row against the belly where it lies
  const rumpRows = [
    [[0.12, -0.35], [1.4, -0.5], [1.3, -1.6], [0.14, -1.5]],
    [[0.12, -1.75], [1.3, -1.85], [1.18, -2.95], [0.14, -2.85]],
    [[0.12, -3.1], [1.05, -3.2], [0.9, -4.1], [0.14, -4.0]],
  ];
  for (const row of rumpRows) {
    const mid = (row[0][1] + row[2][1]) / 2;
    underPlates(rear, rumpBottom(rumpZ(mid)) + 0.06, [row]);
  }
  // a yellow line along the ridge of the back, over the hips
  const ridge = rumpTop(RUMP_PEAK);
  block(rear, mats.stripe, 1.0, 0.13, REAR.d * 0.5, 0, ridge + 0.01, REAR.z - REAR.d * 0.5 * (RUMP_PEAK - 0.5) * 2 + 0.2, 0.05);
  for (const side of [-1, 1]) {
    const flank = rumpWidth(rumpZ(REAR.z + 1.0));
    decal(rear, mats.panel, side, flank + 0.02, 0.6, REAR.z + 1.0, 1.0, 1.5);
    // a round drum over each hip joint
    legDrum(rear, side, side * 2.95, -0.6, REAR.z - 0.6, 1.2);
  }

  // ── wings, like a bat's: one dark membrane stretched over long bones. The arm runs out along the
  // leading edge to the wrist; from the wrist the fingers fan out to the tip and the trailing edge,
  // and the membrane between them sags in scallops. Each wing folds at the wrist like a pocket-knife
  // blade: the fingers swing back in the wing's own plane along the arm. Plane: x out, y forward.
  const membraneOf = (key: string, draw: (shape: THREE.Shape) => void) => shared(key, () => {
    const shape = new THREE.Shape();
    draw(shape);
    return new THREE.ExtrudeGeometry(shape, { depth: 0.1, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -0.05);
  });
  // the inner membrane: from the body out to the wrist, back down the fifth finger, a scallop in to the flank
  const WRIST: [number, number] = [5.6, 0.2];
  const FIFTH: [number, number] = [4.5, -3.7];
  const innerMembrane = membraneOf('wing-inner', shape => {
    shape.moveTo(0, 0.25);
    shape.lineTo(WRIST[0], WRIST[1] + 0.15);
    shape.lineTo(FIFTH[0], FIFTH[1]);
    shape.quadraticCurveTo(2.4, -2.6, 0, -2.9);
    shape.closePath();
  });
  // the outer membrane, from the wrist (its hinge, at 0,0): along the short leading finger, out to the
  // long one's tip, scalloped in to the next finger's tip and in again to the fifth (on the inner half)
  const LEAD: [number, number] = [4.5, 0.3], TIP: [number, number] = [7.6, -3.5], MIDDLE: [number, number] = [3.7, -4.3];
  const fifthFromWrist: [number, number] = [FIFTH[0] - WRIST[0], FIFTH[1] - WRIST[1]];
  const outerMembrane = membraneOf('wing-outer', shape => {
    shape.moveTo(0, 0.3);
    shape.lineTo(LEAD[0], LEAD[1] + 0.1);
    shape.quadraticCurveTo(6.4, -1.1, TIP[0], TIP[1]);
    shape.quadraticCurveTo(5.2, -3.0, MIDDLE[0], MIDDLE[1]);
    shape.quadraticCurveTo(1.4, -2.9, fifthFromWrist[0], fifthFromWrist[1]);
    shape.lineTo(-0.3, -0.2);
    shape.closePath();
  });
  /** A yellow bone in the wing's plane from one point to another, tapering, a little proud of the membrane. */
  const wingBone = (parent: THREE.Object3D, from: [number, number], to: [number, number], root: number, tip: number, material = mats.stripe) => {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const geometry = shared(`wing-bone|${length.toFixed(2)}|${root}|${tip}`, () => {
      const shape = new THREE.Shape();
      shape.moveTo(0, -root / 2);
      shape.lineTo(length, -tip / 2);
      shape.lineTo(length + tip * 0.6, 0);
      shape.lineTo(length, tip / 2);
      shape.lineTo(0, root / 2);
      shape.closePath();
      return toCreasedNormals(new THREE.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: true, bevelThickness: 0.06,
        bevelSize: 0.05, bevelSegments: 1 }).translate(0, 0, -0.15), 0.5);
    });
    const part = place(parent, geometry, material, from[0], from[1], 0);
    part.rotation.z = Math.atan2(to[1] - from[1], to[0] - from[0]);
    return part;
  };
  /** A red claw on the end of a finger, pointing on along it. */
  const claw = (parent: THREE.Object3D, from: [number, number], to: [number, number], size: number) => {
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const part = block(parent, mats.tip, size, 0.26, 0.3, to[0] + Math.cos(angle) * size * 0.45, to[1] + Math.sin(angle) * size * 0.45, 0, 0.06, 1, 0.25);
    part.rotation.z = angle;
  };
  const wingBasis = (along: THREE.Vector3, top: THREE.Vector3) => {
    const up = top.clone().addScaledVector(along, -top.dot(along)).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, up, new THREE.Vector3().crossVectors(along, up)));
  };
  const wings: { wing: THREE.Group; plane: THREE.Group; outer: THREE.Group; folded: THREE.Quaternion; spread: THREE.Quaternion; side: number }[] = [];
  for (const side of [-1, 1]) {
    const wing = joint(hull, 'dragon-wing', side * 1.9, CHEST.y + 1.55, CHEST.z + 1.2);
    // the membrane's plane: folded, along the arm (back, up and a little out), its top edge upward;
    // spread, the arm straight out to the side and the membrane trailing back from it
    const folded = wingBasis(new THREE.Vector3(side * 0.28, 0.5, -1).normalize(), new THREE.Vector3(0, 1, 0));
    const spread = wingBasis(new THREE.Vector3(side, 0.1, -0.22).normalize(), new THREE.Vector3(0, 0.15, 1));
    const plane = new THREE.Group();
    plane.quaternion.copy(folded);
    wing.add(plane);
    ring(wing, 0.55, 0.9, 0, 0, 0);
    // the inner half: the membrane, the arm along its leading edge, the fifth finger (the bones yellow)
    place(plane, innerMembrane, mats.membrane, 0, 0, 0);
    wingBone(plane, [0, 0.2], WRIST, 0.75, 0.5);
    wingBone(plane, WRIST, FIFTH, 0.32, 0.14);
    // the outer half on its hinge at the wrist: the fingers and the membrane between them
    const outer = joint(plane, 'dragon-wing-blade', WRIST[0], WRIST[1], 0.12);
    outer.rotation.order = 'XYZ';
    outer.userData.side = side;
    foldBlade(outer, 0);
    place(outer, outerMembrane, mats.membrane, 0, 0, 0);
    wingBone(outer, [0, 0.1], LEAD, 0.4, 0.22);
    wingBone(outer, [0, 0], TIP, 0.36, 0.12);
    wingBone(outer, [0, -0.1], MIDDLE, 0.3, 0.12);
    place(outer, shared('wing-wrist', () => drum(0.5, 0.5)), mats.joint, 0, 0, 0).rotation.x = Math.PI / 2;
    // a thumb claw at the wrist, a claw on the long finger's tip
    claw(outer, [-0.5, 0.2], [0.15, 0.75], 0.7);
    claw(outer, [0, 0], TIP, 1.2);
    wings.push({ wing, plane, outer, folded, spread, side });
  }

  // ── three necks off the chest, each a chain of plated rings, a wedge head on the end
  const neckRoot = joint(hull, 'dragon-neck-root', 0, CHEST.y + 0.6, CHEST.z + CHEST.d / 2 - 0.6);
  ring(neckRoot, 1.5, 1.4, 0, 0, 0);
  const headAt = (z: number) => {
    const t = THREE.MathUtils.clamp((z - HEAD.back) / HEAD.length, 0, 1);
    return { half: HEAD.width / 2 * wedgeTaper(t, HEAD.holdWidth, HEAD.frontWidth),
      top: HEAD.floor + HEAD.height * wedgeTaper(t, HEAD.holdTop, HEAD.frontHeight) };
  };
  const headGeometry = wedge(HEAD.width, HEAD.height, HEAD.length, 0.3, HEAD.frontWidth, HEAD.frontHeight, HEAD.holdWidth, HEAD.holdTop);
  const JAW = { back: -0.3, front: 2.25, height: 0.42, width: 1.3, chin: 0.5, holdChin: 0.3 };
  const jawHold = THREE.MathUtils.clamp((HEAD.back + HEAD.length * HEAD.holdWidth - JAW.back) / (JAW.front - JAW.back), 0, 1);
  const jawGeometry = wedge(JAW.width, JAW.height, JAW.front - JAW.back, 0.14, headAt(JAW.front).half * 2 / HEAD.width,
    JAW.chin, jawHold, JAW.holdChin).rotateZ(Math.PI);
  const hornGeometry = facet(0.3, 0.3, 1.6, 0.08, 1, 0.12);
  const crease = HEAD.back + HEAD.length * HEAD.holdTop;
  const heads: DragonHead[] = [-1, 0, 1].map(side => {
    const base = joint(neckRoot, 'dragon-neck', side * 1.15, side === 0 ? 0.25 : 0, side === 0 ? 0.15 : -0.1);
    // the outer necks splay to their own side (+x is the dragon's left)
    base.rotation.y = side * 0.42;
    const segments: THREE.Group[] = [];
    let parent: THREE.Group = base;
    for (let i = 0; i < NECK_SEGMENTS; i++) {
      const segment = joint(parent, 'dragon-neck-segment', 0, 0, i === 0 ? 0 : NECK_LENGTH);
      segment.rotation.x = NECK_REST[i];
      const r = 0.95 - i * 0.06;
      ring(segment, r * 0.82, 0.55, 0, 0, 0);
      block(segment, mats.armor, r * 2, r * 1.7, NECK_LENGTH * 0.92, 0, 0.05, NECK_LENGTH * 0.52, Math.min(0.3, r * 0.3), 1, 0.9);
      block(segment, mats.stripe, r * 0.6, 0.08, NECK_LENGTH * 0.7, 0, 0.05 + r * 0.85, NECK_LENGTH * 0.52, 0.03);
      block(segment, mats.panel, r * 1.2, 0.08, NECK_LENGTH * 0.72, 0, 0.05 - r * 0.85, NECK_LENGTH * 0.52, 0.03);
      segments.push(segment);
      parent = segment;
    }
    const head = joint(parent, 'dragon-head', 0, 0.1, NECK_LENGTH + 0.2);
    place(head, headGeometry, mats.armor, 0, HEAD.floor + HEAD.height / 2, HEAD.back + HEAD.length / 2);
    // a yellow band along the crown, two horns swept back off the brain case
    block(head, mats.stripe, 0.7, 0.07, crease - HEAD.back - 0.2, 0, headAt(0).top + 0.03, (crease + HEAD.back) / 2 + 0.05, 0.03);
    for (const flank of [-1, 1]) {
      const horn = place(head, hornGeometry, mats.dark, flank * 0.62, headAt(-0.2).top - 0.05, -0.75);
      // the tip (the narrow end, +z) swept back and up
      horn.rotation.order = 'YXZ';
      horn.rotation.set(-0.5, Math.PI + flank * 0.3, 0);
      block(head, mats.stripe, 0.07, 0.36, 0.7, flank * (headAt(0.3).half + 0.01), -0.1, 0.3, 0.03);
      // a red slit eye under the brow, set in black
      const eye = new THREE.Group();
      eye.position.set(flank * headAt(0.95).half, 0.18, 0.95);
      eye.rotation.y = -flank * 0.1;
      head.add(eye);
      block(eye, mats.joint, 0.12, 0.38, 0.72, flank * 0.02, 0, 0, 0.05);
      block(eye, mats.eye, 0.1, 0.26, 0.56, flank * 0.06, 0, 0.02, 0.06);
    }
    const jaw = joint(head, 'dragon-jaw', 0, HEAD.floor - 0.01, JAW.back + 0.15);
    place(jaw, jawGeometry, mats.panel, 0, 0.01 - JAW.height / 2, (JAW.back + JAW.front) / 2 - jaw.position.z);
    // the furnace inside: seen only while the mouth is open
    block(jaw, mats.throat, JAW.width * 0.62, 0.05, (JAW.front - JAW.back) * 0.62, 0, 0.0, 0.8, 0.02);
    block(head, mats.throat, JAW.width * 0.62, 0.05, (JAW.front - JAW.back) * 0.62, 0, HEAD.floor + 0.02, 0.95, 0.02);
    const mouth = joint(head, 'dragon-mouth', 0, HEAD.floor - 0.05, HEAD.back + HEAD.length + 0.1);
    return { base, segments, head, jaw, mouth, side };
  });

  // ── tail: nine tapering plates on dark rings, a red spearhead at the tip
  const tail: THREE.Group[] = [];
  {
    let parent = rear;
    let previous = 0;
    for (let i = 0; i < TAIL_SEGMENTS; i++) {
      const length = 2.0 - i * 0.12, width = 2.7 - i * 0.21, height = 2.3 - i * 0.18;
      const segment = joint(parent, 'dragon-tail', 0, i === 0 ? -0.2 : 0, i === 0 ? REAR.z - REAR.d / 2 + 0.2 : -previous);
      segment.rotation.x = TAIL_REST[i];
      ring(segment, Math.min(width, height) * 0.4, length * 0.24, 0, 0, -0.1);
      block(segment, mats.armor, width, height, length * 0.86, 0, 0.03, -length * 0.56, Math.min(0.32, height * 0.3), 0.88, 1);
      block(segment, mats.stripe, width * 0.3, 0.08, length * 0.62, 0, 0.03 + height * 0.48, -length * 0.56, 0.03);
      block(segment, mats.panel, width * 0.6, 0.08, length * 0.66, 0, 0.03 - height * 0.48, -length * 0.56, 0.03);
      if (i % 2 === 0) for (const side of [-1, 1]) decal(segment, mats.glow, side, width * 0.49, 0, -length * 0.56, 0.1, length * 0.4);
      segment.userData.tailReach = length * 0.98;
      segment.userData.tailUnder = height / 2 - 0.03;
      tail.push(segment);
      parent = segment;
      previous = length;
    }
    const spear = joint(parent, 'dragon-tail-tip', 0, 0, -previous);
    block(spear, mats.dark, 0.8, 0.6, 0.9, 0, 0, -0.35, 0.15);
    block(spear, mats.tip, 0.9, 0.5, 2.0, 0, 0, -1.7, 0.14, 1, 0.08);
  }

  // ── legs: thick two-tone bones, black knuckles, a heavy foot with three grey claws; the elbows
  // point back, the knees forward, the feet under the body (not splayed like the lizard's)
  const knuckle = new THREE.SphereGeometry(1, 32, 16);
  /** a yellow ring on a ball joint's flank, facing out to the side: in profile, a circle on the ball */
  const knuckleRing = new THREE.TorusGeometry(0.72, 0.08, 10, 48).rotateY(Math.PI / 2);
  /** a dark grey ball joint with a yellow ring on each flank, `scale` across */
  const ballJoint = (scale: number) => {
    const ball = place(root, knuckle, mats.ball, 0, 0, 0);
    for (const flank of [-1, 1]) place(ball, knuckleRing, mats.stripe, flank * 0.7, 0, 0);
    ball.scale.setScalar(scale);
    return ball;
  };
  const bone = (w: number, length: number, d: number, chamfer: number) => facet(w, d, length, chamfer).rotateX(Math.PI / 2);
  const twoTone = (part: THREE.Group, w: number, length: number, d: number, chamfer: number) => {
    place(part, shared(`b+${w}|${length}`, () => bone(w / 2, length, d, chamfer).translate(w / 4, 0, 0)), mats.armor, 0, 0, 0);
    place(part, shared(`b-${w}|${length}`, () => bone(w / 2, length, d, chamfer).translate(-w / 4, 0, 0)), mats.panel, 0, 0, 0);
  };
  const THIGH = 2.8, SHIN = 2.96;
  /** the hind legs: longer than the fore and heavier, the bones thicker; they stand more bent */
  const HIND_THIGH = THIGH * 1.15, HIND_SHIN = SHIN * 1.12, HIND_BULK = 1.22;
  /** how much lower the body stands on its shortened legs (model units) */
  const STAND_DROP = 1.4;
  const legs = [false, true].flatMap((hind, row) => [-1, 1].map((side, column) => {
    const frame = hind ? rear : hull;
    const thigh = hind ? HIND_THIGH : THIGH, shin = hind ? HIND_SHIN : SHIN, bulk = hind ? HIND_BULK : 1;
    const spec: SpiderLeg = { group: (row + column) % 2, side, thigh, shin,
      hip: hind ? new THREE.Vector3(side * 2.95, -0.6, REAR.z - 0.6) : new THREE.Vector3(side * 2.55, CHEST.y - 0.7, CHEST.z + 1.4),
      home: hind ? new THREE.Vector3(side * 3.7, -6.1 + STAND_DROP, REAR.z - 1.4) : new THREE.Vector3(side * 3.9, 0, CHEST.z + 2.3),
      frame };
    const upper = joint(root, 'dragon-thigh', 0, 0, 0);
    const lower = joint(root, 'dragon-shin', 0, 0, 0);
    twoTone(upper, 1.55 * bulk, thigh * 0.82, 1.5 * bulk, 0.28);
    block(upper, mats.stripe, 0.08, 1.2 * bulk, 0.6, 0.79 * bulk, 0.2, 0, 0.03);
    twoTone(lower, 1.25 * bulk, shin * 0.8, 1.2 * bulk, 0.24);
    block(lower, mats.dark, 1.35 * bulk, 0.6, 1.3 * bulk, 0, -shin * 0.32, 0, 0.14);
    const hinge = ballJoint(0.78 * bulk);
    const socket = ballJoint(1.15 * bulk);
    const foot = joint(root, 'dragon-foot', 0, 0, 0);
    if (hind) foot.scale.setScalar(1.12);
    block(foot, mats.dark, 1.7, 0.75, 1.6, 0, 0.42, 0, 0.22);
    block(foot, mats.panel, 1.2, 0.4, 1.1, 0, 0.92, -0.05, 0.14);
    for (let digit = 0; digit < 3; digit++) {
      const angle = (digit - 1) * 0.5;
      const toe = new THREE.Group();
      toe.position.set(Math.sin(angle) * 0.6, 0.3, Math.cos(angle) * 0.6);
      toe.rotation.y = angle;
      foot.add(toe);
      block(toe, mats.dark, 0.5, 0.5, 1.0, 0, 0, 0.45, 0.12);
      block(toe, mats.panel, 0.46, 0.42, 0.9, 0, -0.05, 1.25, 0.12, 1, 0.3);
    }
    return { spec, upper, lower, hinge, socket, foot, hind };
  }));
  const up = new THREE.Vector3(0, 1, 0);
  const ANKLE = 0.6;
  // what overrides where the rig puts a foot: tucked up on the wing, flailing when reared
  let flight = 0, rise = 0, clock = 0;
  /** a head's `n`th look-around while sinking out of the portal: −1…1, the same every time it is asked */
  const glanceAt = (head: number, n: number) => {
    const h = Math.sin(n * 12.9898 + head * 78.233) * 43758.5453;
    return (h - Math.floor(h)) * 2 - 1;
  };
  const headRight = new THREE.Vector3();
  /** how far into the upright pose of sinking out of the portal (0…1) */
  let down = 0;
  const override = new THREE.Vector3(), overrideNormal = new THREE.Vector3();
  const pose = (index: number, given: THREE.Vector3, givenNormal: THREE.Vector3) => {
    const leg = legs[index];
    let point = given, normal = givenNormal;
    const frame = leg.spec.frame ?? hull;
    const toRoot = spiderPartMatrix(frame, root);
    const side = leg.spec.side;
    if (rise > 0.01 && !leg.hind) {
      // the two paws take turns striking at whoever is in front of it: cocked high by the shoulder, lashed
      // out away from itself, raked down through the air, drawn back in low. (Reared, the body's forward
      // is the sky: out in front of it is −y here, up is +z.) A paw hangs cocked most of its round, then
      // the blow goes in a snap: the round's pace bunched up about SWIPE_AT.
      const beat = clock * SWIPE_RATE + (side > 0 ? 0 : Math.PI);
      const half = (beat - SWIPE_AT) / 2;
      const swing = SWIPE_AT + 2 * Math.atan2((1 + SWIPE_SNAP) * Math.sin(half), (1 - SWIPE_SNAP) * Math.cos(half));
      // swatting, no two blows alike: each cuts across on its own slant, from one side high to the other
      // low (now outward, now inward, now nearly straight down), aimed a little aside and higher or lower.
      // (The aim changes while the paw is drawn in, and tells the more the further out it is.)
      const blow = Math.floor((beat - SWIPE_DRAWN) / (2 * Math.PI));
      const out = 0.5 + 0.5 * Math.sin(swing);
      const slash = glanceAt(index + 3, blow) * out, aside = glanceAt(index + 5, blow) * out, lift = (glanceAt(index + 7, blow) * 0.6 - 0.2) * out;
      override.set(side * (3.25 + 0.45 * Math.cos(swing - 0.5)) + 0.5 * aside - SWIPE_SLASH * slash * Math.cos(swing),
        CHEST.y - 3.0 - 1.6 * Math.sin(swing), CHEST.z + 3.3 + 1.7 * Math.cos(swing) + lift).applyMatrix4(toRoot);
      // the wrist: bent hard back as the paw is cocked (the palm out to the front, the claws up), snapped
      // over through the blow, so the claws lead it out and hook down; rolled the way the blow cuts
      const wrist = -0.65 + 2.5 * (0.5 - 0.5 * Math.cos(swing + 0.15 * Math.PI));
      overrideNormal.set(-0.35 * slash, Math.cos(wrist), Math.sin(wrist)).transformDirection(toRoot);
      point = point.clone().lerp(override, rise);
      normal = normal.clone().lerp(overrideNormal, rise).normalize();
    }
    if (flight > 0.01) {
      if (leg.hind) override.set(side * 2.2, -2.8, REAR.z - 4.8);
      else override.set(side * 2.1, CHEST.y - 3.3, CHEST.z + 0.4);
      override.applyMatrix4(toRoot);
      // the top of the foot turned to the front: the toes hang down and a little back
      overrideNormal.set(0, -0.3, 1).transformDirection(toRoot);
      point = point.clone().lerp(override, flight);
      normal = normal.clone().lerp(overrideNormal, flight).normalize();
    }
    // upright on its way down, the forelegs held at the level of its chest, out in front of it, the
    // two paws taking turns clawing at the air: reach out and down, rake back in and up; the hind ones keep hanging
    if (down > 0.01 && !leg.hind) {
      const phase = clock * 2.3 + (side > 0 ? 0 : Math.PI);
      const reach = Math.sin(phase), lift = Math.cos(phase);
      override.set(side * (3.0 + 0.3 * reach), CHEST.y - 3.6 - 1.0 * reach, CHEST.z + 0.6 + 0.9 * lift).applyMatrix4(toRoot);
      overrideNormal.set(0, 0.3 - 0.25 * reach, 0.95).transformDirection(toRoot);
      point = point.clone().lerp(override, down);
      normal = normal.clone().lerp(overrideNormal, down).normalize();
    }
    const hip = spiderHip(leg.spec, hull, root);
    const bend = new THREE.Vector3(leg.spec.side * 0.22, 0, leg.hind ? 0.9 : -0.9).transformDirection(spiderPartMatrix(leg.spec.frame ?? hull, root));
    const { knee, ankle } = solveTwoBone(hip, point.clone().addScaledVector(normal, ANKLE), leg.spec.thigh, leg.spec.shin, bend);
    const k = new THREE.Vector3(knee.x, knee.y, knee.z), a = new THREE.Vector3(ankle.x, ankle.y, ankle.z);
    const link = (part: THREE.Group, from: THREE.Vector3, to: THREE.Vector3) => {
      part.position.copy(from).lerp(to, 0.5);
      const along = to.clone().sub(from).normalize();
      part.quaternion.setFromUnitVectors(up, along);
      const top = up.clone().addScaledVector(along, -along.y);
      if (top.lengthSq() > 1e-4) {
        const x = new THREE.Vector3(1, 0, 0).applyQuaternion(part.quaternion);
        const roll = Math.atan2(x.clone().cross(top.normalize()).dot(along), x.dot(top));
        part.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(along, roll));
      }
    };
    link(leg.upper, hip, k);
    link(leg.lower, k, a);
    leg.hinge.position.copy(k);
    leg.socket.position.copy(hip);
    leg.foot.position.copy(a).addScaledVector(normal, -ANKLE);
    leg.foot.quaternion.setFromUnitVectors(up, normal);
  };
  legs.forEach(({ spec }, index) => pose(index, spec.home.clone().applyMatrix4(spiderPartMatrix(spec.frame ?? hull, hull)), up));

  /** how high a dead head's lowest point lies over the ground (model units, root frame) */
  const HEAD_REST = 0.08;
  const rootInverse = new THREE.Matrix4(), partToRoot = new THREE.Matrix4(), partBox = new THREE.Box3();
  /** the lowest point of a part's meshes in the root's own frame (its height over the ground at the feet) */
  const lowestIn = (part: THREE.Object3D) => {
    root.updateWorldMatrix(true, true);
    rootInverse.copy(root.matrixWorld).invert();
    let lowest = Infinity;
    part.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh)) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      partToRoot.multiplyMatrices(rootInverse, mesh.matrixWorld);
      lowest = Math.min(lowest, partBox.copy(mesh.geometry.boundingBox!).applyMatrix4(partToRoot).min.y);
    });
    return lowest;
  };
  let limp: { necks: THREE.Euler[][]; heads: number[]; jaws: number[]; tail: THREE.Euler[];
    wings: { z: number; plane: THREE.Quaternion; outer: number }[] } | undefined;
  let biteIndex = -1, biteTime = 0, breathing = false, gathering = false;
  let strikeSide = 0, strikeTime = 0, strikeUnder = false;
  let flying = false, hover = false, bank = 0, bankNow = 0, rearTime = -1, rearHeld = false, held = 0;
  let descending = false;
  const rearSeconds = DRAGON_REAR_MS / 1000;
  const rearHeight = (t: number) => t < REAR_UP ? smooth(t / REAR_UP) : t < REAR_DOWN ? 1 : 1 - smooth((t - REAR_DOWN) / (1 - REAR_DOWN));
  const pivot = new THREE.Vector3(0, 5.5, -4.3), turned = new THREE.Vector3(), xAxis = new THREE.Vector3(1, 0, 0);
  const biteSeconds = DRAGON_BITE_MS / 1000, strikeSeconds = DRAGON_TAIL_MS / 1000;
  const smooth = (x: number) => THREE.MathUtils.smootherstep(x, 0, 1);
  const lookMatrix = new THREE.Matrix4(), lookAt = new THREE.Vector3(), aimHull = new THREE.Vector3();
  const lateral = new THREE.Vector3();
  const model: DragonModel = {
    dragon: true, root, hull, rear, heads, tail, feet: legs.map(leg => leg.foot), armor: mats.armor,
    legData: legs.map(leg => leg.spec), guns: [], rocketMuzzles: [],
    bodyDrop: STAND_DROP, legScale: 1, swingLimit: 2, stepSeconds: 0.7, hitRadius: 24, hitCenter: 6 - STAND_DROP,
    // like a cat: left hind, left fore, right hind, right fore (+x, side 1, is its left)
    gaitOrder: [3, 1, 2, 0],
    // it barely rolls over the feet it stands on (no bear's waddle)
    sway: 0.15,
    // the run: walking, left hind, left fore, right hind, right fore a quarter apart; galloping,
    // the hinds close together and then the fores (legs: right fore, left fore, right hind, left hind)
    runPhases: { walk: [0.75, 0.25, 0.5, 0], gallop: [0.62, 0.5, 0.12, 0] },
    // dead, it settles onto its bent legs: the chest down near the ground, necks, tail and wings limp
    // the carcass first: down on its belly, the legs sliding out from under it; then the heads lie down
    // in a fan before it, the tail curls round its side and the wings fold over its back
    slumpDrop: 3.9, slumpKeepsFeet: false, slumpBodyShare: 0.45, slumpReach: SLUMP_REACH, slumpBack: 0.6,
    slump(amount) {
      const start = limp ??= {
        necks: heads.map(entry => entry.segments.map(segment => segment.rotation.clone())),
        heads: heads.map(entry => entry.head.rotation.x), jaws: heads.map(entry => entry.jaw.rotation.x),
        tail: tail.map(segment => segment.rotation.clone()),
        wings: wings.map(({ wing, plane, outer }) => ({ z: wing.rotation.z, plane: plane.quaternion.clone(), outer: 1 - outer.rotation.z / BLADE_FOLD })),
      };
      const k = smooth(THREE.MathUtils.smoothstep(amount, 0.35, 1));
      heads.forEach((entry, h) => {
        entry.segments.forEach((segment, i) => {
          const from = start.necks[h][i];
          segment.rotation.set(THREE.MathUtils.lerp(from.x, NECK_LIMP[i], k), from.y * (1 - k) + entry.side * 0.2 * k, from.z);
        });
        entry.head.rotation.x = THREE.MathUtils.lerp(start.heads[h], 0.45, k);
        entry.jaw.rotation.x = THREE.MathUtils.lerp(start.jaws[h], 0.32, k);
        // the head lies on the ground, never through it: where the limp neck would bury it, the neck
        // is lifted at its root just enough (the body has sunk onto its belly, the ground at its feet, y 0)
        const base = entry.segments[0];
        if (lowestIn(entry.base) < HEAD_REST) {
          let low = -1.6, high = base.rotation.x;
          for (let step = 0; step < 12; step++) {
            base.rotation.x = (low + high) / 2;
            if (lowestIn(entry.base) < HEAD_REST) high = base.rotation.x; else low = base.rotation.x;
          }
          base.rotation.x = low;
        }
      });
      tail.forEach((segment, i) => {
        const from = start.tail[i];
        // curled round to one side of the body, more toward the tip
        segment.rotation.set(THREE.MathUtils.lerp(from.x, TAIL_LIMP[i], k), from.y * (1 - k) + (0.1 + 0.025 * i) * k, from.z);
      });
      // nor the tail through the ground as the body comes down onto it: lifted at its root (up: +x)
      if (lowestIn(tail[0]) < HEAD_REST) {
        let low = tail[0].rotation.x, high = low + 1.5;
        for (let step = 0; step < 12; step++) {
          tail[0].rotation.x = (low + high) / 2;
          if (lowestIn(tail[0]) < HEAD_REST) low = tail[0].rotation.x; else high = tail[0].rotation.x;
        }
        tail[0].rotation.x = high;
      }
      wings.forEach(({ wing, plane, outer, folded, side }, i) => {
        plane.quaternion.copy(start.wings[i].plane).slerp(folded, k);
        foldBlade(outer, start.wings[i].outer * (1 - k));
        outer.rotation.y *= 1 - k;
        wing.rotation.z = THREE.MathUtils.lerp(start.wings[i].z, -side * 0.3, k);
      });
    },
    pose,
    setHeadlights(night: number) {
      // the eyes burn brighter after dark (three heads: no beams, the eyes are the lamps)
      mats.eye.color.setRGB(2.8 + night * 1.4, 0.16 + night * 0.5, 0.06 + night * 0.2);
    },
    bite(index) { biteIndex = index; biteTime = 0; },
    biteState: () => biteIndex < 0 ? null : { index: biteIndex, progress: Math.min(1, biteTime / biteSeconds) },
    tailStrike(side, under = false) { strikeSide = side || 1; strikeUnder = under; strikeTime = 0; },
    tailState: () => strikeSide === 0 ? null : { side: strikeSide, under: strikeUnder, progress: Math.min(1, strikeTime / strikeSeconds) },
    breathe(on) { breathing = on; },
    gather(on) { gathering = on; },
    fly(on, roll, hovering = false) { flying = on; bank = roll; hover = hovering; },
    rearUp() { if (rearTime < 0) rearTime = 0; },
    holdRear(on) { rearHeld = on; },
    descend(on) { descending = on; },
    rearState: () => rearTime < 0 ? null : { progress: Math.min(1, rearTime / rearSeconds), height: rise },
    articulate({ dt, time, travel, turn, pitch, aim }) {
      const ease = (current: number, target: number, response = 7) => current + (target - current) * (1 - Math.exp(-dt * response));
      clock = time;
      flight = ease(flight, flying ? 1 : 0, flying ? 1.6 : 2.4);
      bankNow = ease(bankNow, bank * flight, 4);
      if (rearTime >= 0) { rearTime += dt; if (rearTime >= rearSeconds) rearTime = -1; }
      // held up it rises quickly; let go, it comes down onto its front feet over a second or so
      held = ease(held, rearHeld ? 1 : 0, rearHeld ? 3 : 1.8);
      if (!rearHeld && held < 0.01) held = 0;
      rise = Math.max(rearTime < 0 ? 0 : rearHeight(rearTime / rearSeconds), held);
      // sinking out of the portal it hangs upright; landed, it tips forward onto its front feet
      down = ease(down, descending ? 1 : 0, descending ? 2 : 1.3);
      if (!descending && down < 0.01) down = 0;
      // reared (or sinking): the chest swings up about the hind hips; banked: the whole body rolls into the turn
      const tilt = Math.max(REAR_RISE * rise, DESCENT_RISE * down);
      if (tilt > 0) {
        const angle = -tilt;
        hull.rotation.x += angle;
        turned.copy(pivot).applyAxisAngle(xAxis, angle);
        hull.position.add(pivot).sub(turned);
      }
      hull.rotation.z += bankNow;
      // a tail strike down under it: the whole body bends into a C, chest up, hips down and under
      const underBend = strikeUnder && strikeSide !== 0 ? Math.sin(Math.PI * Math.min(1, strikeTime / strikeSeconds)) : 0;
      // a C: the body stands nearly upright, hips and tail curling forward under it
      hull.rotation.x -= 1.2 * underBend;
      // the wings: folded on the ground, out and beating on the wing; reared, flung wide open and up
      const open = Math.max(flight, THREE.MathUtils.smoothstep(rise, 0, 0.6));
      // reared, the wings flung high and arched into a crown over its back: swept a little forward, the
      // fingers curling up and in; a slow, small beat keeps them alive
      const crown = rise * (1 - flight);
      // hovering (coming down on the spot) the strokes are quicker and deeper: it holds itself up
      const flap = Math.sin(time * (hover ? 4.2 : flight > 0.5 ? 2.1 : 3.4)) * ((hover ? 0.62 : 0.42) * flight + 0.16 * rise);
      const beat = flap + 0.25 * crown;
      // upright, the wings stand out level and beat up and down (about the body's own up, now level
      // and pointing back): slow and deep, the blades lagging into a whip
      const stroke = Math.sin(time * DESCENT_BEAT) - DESCENT_RAISE;
      // first the folded wing swings out to the side, then the outer blade opens on its hinge
      const unfold = THREE.MathUtils.smoothstep(open, 0.35, 1);
      for (const { wing, plane, outer, folded, spread, side } of wings) {
        plane.quaternion.slerpQuaternions(folded, spread, open);
        // spread, bigger than folded: half as long again and twice as broad (the outline: x out, y back)
        plane.scale.set(1.05 + 0.5 * open, 1.1 + 0.9 * open, 1);
        // the blade lags the beat a little: the tip whips
        foldBlade(outer, unfold);
        outer.rotation.y = (flap * 0.3 * (1 - down) + side * 0.4 * down * Math.sin(time * DESCENT_BEAT - 0.7)) * unfold + side * 0.75 * crown;
        wing.rotation.z = side * (beat * (1 - down) + 0.08 * open);
        // reared, the body stands upright: its forward is the sky, so the wings swing forward to rise
        wing.rotation.y = -side * 1.1 * crown + side * DESCENT_SWING * down * stroke;
      }
      const pace = Math.min(1, Math.abs(travel) / 25);
      const wave = time * (1.3 + pace * 1.5);
      const steer = THREE.MathUtils.clamp(turn * 0.8, -0.5, 0.5);
      if (biteIndex >= 0) { biteTime += dt; if (biteTime >= biteSeconds) biteIndex = -1; }
      if (strikeSide !== 0) { strikeTime += dt; if (strikeTime >= strikeSeconds) strikeSide = 0; }
      // the body bends with the turn and rolls a little with the gait
      const wiggle = pace * (1 - THREE.MathUtils.smoothstep(Math.abs(travel) / DRAGON_SCALE, 2, 6)) * 0.5;
      rear.rotation.y = ease(rear.rotation.y, steer * 0.45 + Math.sin(wave) * wiggle * 0.05, 4);
      rear.rotation.x = ease(rear.rotation.x, THREE.MathUtils.clamp(-pitch * 0.3, -0.3, 0.3) + REAR_RISE * 0.3 * rise - 0.7 * underBend, underBend > 0 ? 14 : 4);
      rear.rotation.z = ease(rear.rotation.z, Math.sin(wave) * wiggle * 0.04, 4);
      if (aim) aimHull.copy(aim).applyMatrix4(lookMatrix.copy(spiderPartMatrix(hull, root)).invert());
      for (const [index, entry] of heads.entries()) {
        const { base, segments, head, jaw, side } = entry;
        const bite = biteIndex === index ? biteTime / biteSeconds : -1;
        // out to the target and back: fast out, a snap, slower back
        const lunge = bite < 0 ? 0 : bite < DRAGON_BITE_SNAP ? smooth(bite / DRAGON_BITE_SNAP) : 1 - smooth((bite - DRAGON_BITE_SNAP) / (1 - DRAGON_BITE_SNAP));
        let yaw = -steer * 0.35 + Math.sin(time * 0.7 + index * 2.1) * 0.12;
        let elevation = -0.1 + Math.sin(time * 0.55 + index) * 0.06;
        if (aim && rise < 0.05) {
          // the middle head looks at the aim, the outer ones a little to either side of it
          // (breathing fire, nearly twice as wide: three jets sweep a broad fan; growing its fireballs,
          // nearer the middle one's line: each along the way its own will go)
          lookAt.copy(aimHull);
          const reach = lookAt.length();
          lateral.set(lookAt.z, 0, -lookAt.x).normalize().multiplyScalar(side * reach * (breathing ? 0.33 : gathering ? Math.tan(DRAGON_FIREBALL_SPREAD) : 0.18));
          lookAt.add(lateral).applyMatrix4(lookMatrix.copy(spiderPartMatrix(base, hull)).invert());
          yaw = THREE.MathUtils.clamp(Math.atan2(lookAt.x, lookAt.z), -1.25, 1.25);
          elevation = THREE.MathUtils.clamp(Math.atan2(lookAt.y - 3.6 * (1 - lunge), Math.hypot(lookAt.x, lookAt.z)), -1.1, 0.9);
        }
        // breathing with nothing to aim at: the outer heads swing out to their sides
        else if (breathing && rise < 0.05) yaw += side * 0.35;
        // reared and roaring: each head on its own beat thrusts forward, pulls back and tosses up,
        // spread a little to its side, burning
        if (rise > 0) {
          yaw += (side * 0.75 + Math.sin(time * ROAR_TOSS * (1 + 0.06 * (index - 1)) + index * 2.1 + 0.6) * 0.2 - yaw) * rise;
          elevation += (0.8 + 0.4 * Math.sin(time * ROAR_TOSS * (1 + 0.06 * (index - 1)) + index * 2.1 + 1.3) - elevation) * rise;
        }
        // sinking upright: each head on its own slow round looks about and down at the ground
        // (a direction in the world, turned into the tilted body's frame)
        let stoop = 0;
        if (down > 0) {
          // each kept a little to its own side (a trident, not three necks crossing over the chest), looking
          // out and a little down; every couple of seconds a head snaps round to look somewhere else
          // and holds there, swaying a little on its neck meanwhile
          const beat = (time + index * 1.7) / (2.2 + index * 0.35);
          const glanceFrom = glanceAt(index, Math.floor(beat) - 1), glanceTo = glanceAt(index, Math.floor(beat));
          const turnTo = THREE.MathUtils.smoothstep(beat - Math.floor(beat), 0, 0.18);
          const glance = glanceFrom + (glanceTo - glanceFrom) * turnTo;
          const sway = Math.sin(time * 1.1 + index * 2.4) * 0.1;
          const nod = Math.sin(time * 1.6 + index * 1.3) * 0.08;
          const below = -0.1 - 0.12 * (0.5 + 0.5 * Math.sin(time * 0.37 + index * 1.9)) + nod;
          const round = side * 0.4 + glance * 0.35 + sway;
          const level = Math.cos(below);
          const x = Math.sin(round) * level, y = Math.sin(below), z = Math.cos(round) * level;
          const c = Math.cos(tilt), s = Math.sin(tilt);
          const upward = y * c - z * s, onward = y * s + z * c;
          const lookYaw = Math.atan2(x, Math.hypot(upward, onward)), lookElevation = Math.atan2(upward, onward);
          yaw += (lookYaw - yaw) * down;
          elevation += (lookElevation - elevation) * down;
          // most of the bend down is the neck's, the head takes the rest
          stoop = down * Math.max(0, -elevation) * 0.4 / NECK_SEGMENTS;
        }
        const response = bite >= 0 ? 22 : rise > 0 ? 9 : 6;
        let bent = 0;
        for (const [i, segment] of segments.entries()) {
          segment.rotation.y = ease(segment.rotation.y, yaw / NECK_SEGMENTS, response);
          const rest = (NECK_REST[i] + (NECK_FLY[i] - NECK_REST[i]) * flight) * (1 - lunge);
          // a lunge straightens the neck along the line to the target
          const reachPitch = -elevation * lunge / NECK_SEGMENTS * 1.6;
          // the toss runs up the neck from its root, a whip: thrust (+) and pull back (-)
          const thrust = rise * 0.2 * Math.sin(time * ROAR_TOSS * (1 + 0.06 * (index - 1)) + index * 2.1 - i * 0.45);
          segment.rotation.x = ease(segment.rotation.x, rest + reachPitch + thrust + stoop + Math.sin(wave - i * 0.6) * 0.015 * pace, response);
          if (i > 0) segment.position.z = NECK_LENGTH * (1 + 0.7 * lunge);
          bent += segment.rotation.x;
        }
        head.rotation.x = ease(head.rotation.x, THREE.MathUtils.clamp(-elevation - bent, -0.9, 0.9), response + 2);
        head.rotation.y = ease(head.rotation.y, Math.sin(time * 0.9 + index) * 0.05, 4);
        // upright, a turned neck lays its head over on its side: each head rolls itself level again
        // (its own right kept flat to the world), a little more every frame
        if (down > 0.01) {
          head.updateWorldMatrix(true, false);
          headRight.setFromMatrixColumn(head.matrixWorld, 0).normalize();
          const lean = Math.asin(THREE.MathUtils.clamp(headRight.y, -1, 1));
          head.rotation.z -= lean * down * Math.min(1, dt * 8);
        } else head.rotation.z = ease(head.rotation.z, 0, 4);
        const open = breathing || gathering || rise > 0.3 ? 0.42 + Math.sin(time * 9 + index) * 0.03
          : bite >= 0 ? (bite < DRAGON_BITE_SNAP ? 0.75 * smooth(Math.min(1, bite / (DRAGON_BITE_SNAP * 0.7))) : 0)
          : 0.04 + Math.max(0, Math.sin(time * 0.8 + index * 1.7)) * 0.05;
        jaw.rotation.x = ease(jaw.rotation.x, open, bite >= DRAGON_BITE_SNAP && bite < DRAGON_BITE_SNAP + 0.1 ? 60 : 14);
      }
      // the tail: swung by the gait and the turn, and by a strike — a wind-up, a whip, a recovery
      const strike = strikeSide === 0 ? 0 : strikeTime / strikeSeconds;
      tail.forEach((segment, i) => {
        const lag = i * 0.025;
        const s = Math.max(0, strike - lag);
        // sideways: straight into the swing, the curl at its tightest at the peak, then a damped spring back
        const back = (s - DRAGON_SWEEP_PEAK) / (1 - DRAGON_SWEEP_PEAK);
        const sweep = s < DRAGON_SWEEP_PEAK ? 1.4 * smooth(s / DRAGON_SWEEP_PEAK) : 1.4 * Math.exp(-3 * back) * Math.cos(2.2 * Math.PI * back) * (1 - smooth(back));
        const whip = strikeSide === 0 ? 0 : s < DRAGON_TAIL_HIT[0] ? -0.35 * smooth(s / DRAGON_TAIL_HIT[0])
          : s < DRAGON_TAIL_HIT[1] ? -0.35 + 1.25 * smooth((s - DRAGON_TAIL_HIT[0]) / (DRAGON_TAIL_HIT[1] - DRAGON_TAIL_HIT[0]))
          : 0.9 * (1 - smooth((s - DRAGON_TAIL_HIT[1]) / (1 - DRAGON_TAIL_HIT[1])));
        const flutter = Math.sin(time * 2.1 - i * 0.6) * 0.05 * flight;
        const swing = steer * (0.4 - i * 0.03) + Math.sin(wave - i * 0.55) * (0.04 + pace * 0.07) + flutter
          + (strikeUnder || strikeSide === 0 ? 0 : strikeSide * sweep * (0.2 + i * 0.045));
        segment.rotation.y = ease(segment.rotation.y, swing, strikeSide ? 24 : 5);
        // under the body: the same wind-up and whip, but down and forward
        const curl = strikeUnder ? -whip * (0.3 + i * 0.03) : strikeSide ? -0.06 * Math.sin(Math.PI * Math.min(1, strike)) : 0;
        const flown = TAIL_REST[i] + (TAIL_FLY[i] - TAIL_REST[i]) * flight;
        const restX = flown + (TAIL_REARED[i] - flown) * rise;
        segment.rotation.x = ease(segment.rotation.x, restX + Math.sin(wave - i * 0.5) * 0.025 * pace + curl, strikeUnder ? 18 : 5);
      });
    },
  };
  return model;
}
