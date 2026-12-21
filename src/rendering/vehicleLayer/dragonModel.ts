import * as THREE from 'three';
import { registerBeastPaint } from './garagePaint.ts';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { drum, facet, wedge, wedgeTaper } from '../mech/facets.ts';
import { BEAST_PANEL, BEAST_TRIM, DRAGON_BITE_MS, DRAGON_FIREBALL_SPREAD, DRAGON_REAR_MS, DRAGON_REAR_TOUCHDOWN_HEIGHT, DRAGON_SCALE, DRAGON_TAIL_MS, dragonBreathGlance } from '../../game/mech/MechSpec.ts';
import { solveTwoBone } from '../../game/mech/legIK.ts';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';
import { headlampBeam, polishGiant } from '../mech/mechModel.ts';
import { footPlate } from '../mech/dinoParts.ts';
import { beastEyes, eyeGlow } from '../mech/eyeSockets.ts';
import { setEyeBeams } from '../effects/eyeHeadlights.ts';
import { spiderHip, spiderPartMatrix, type SpiderLeg, type SpiderModel } from './spiderModel.ts';
import { modelFloor } from './modelFloor.ts';
import { DragonBitePose } from './dragonBite.ts';
import type { Position } from '../../game/VehicleController.ts';

// The three-headed dragon: a heavy quadruped in the lizard's faceted armour, standing up on its
// legs rather than sprawled, three jointed necks off the chest, a long jointed tail and folded wings.
// Model units: the body is ~12 long, nose to tail ~37 (its necks and tail reach past DRAGON_MODEL_LENGTH, which sets the scale); the root stands on the ground.

/** When in a bite the jaws close (share of DRAGON_BITE_MS): the moment it does its damage. */
export const DRAGON_BITE_SNAP = 0.45;
/** When in a tail strike the tail is mid-whip (share of DRAGON_TAIL_MS): the sweep hits from here to its end. */
export const DRAGON_TAIL_HIT = [0.2, 0.62] as const;
/** A sideways strike has no wind-up: it whips at once to its peak here, then springs back a little past straight. */
export const DRAGON_SWEEP_PEAK = 0.42;

const NECK_SEGMENTS = 6;
const NECK_LENGTH = 1.3;
/** The resting S of a neck: up off the chest, then level under the head. */
const NECK_REST = [-0.46, -0.3, -0.14, 0.02, 0.2, 0.3];
const TAIL_SEGMENTS = 10;
/** The resting droop of the tail: down off the hips, then along the ground. */
const TAIL_REST = [-0.32, -0.24, -0.14, 0.02, 0.1, 0.11, 0.09, 0.07, 0.05, 0.03];
/** On the wing the necks reach forward and the tail streams out behind. */
const NECK_FLY = [-0.14, -0.07, -0.02, 0.02, 0.06, 0.09];
const TAIL_FLY = [-0.06, -0.02, 0, 0.01, 0.01, 0.01, 0, 0, 0, 0];
/** A wing is a bat's: an arm of two bones with an elbow, and at its wrist a hand whose four long
 * fingers (II to V) are every ray of the wing. How long each bone is (model units)… */
const WING_BONES = { upper: 4.3, fore: 4.5, fingers: [9.0, 14.6, 13.6, 13.4] };
/** …and where each points in the wing's own plane (rad from x; x out from the shoulder, y forward).
 * Spread, seen from above, the two wings with the body between them are a bat emblem: the arm a
 * shallow V with the elbow a little back, the wrist the wing's front corner, the fingers a wide fan
 * from the leading edge round to the trailing edge by the body. */
const WING_SPREAD = { upper: -0.14, fore: 0.7, fingers: [-0.13, -0.46, -1.04, -1.62] };
/** Folded, a Z: the upper arm laid back and up from the shoulder, the forearm doubled forward over
 * it, level, so the wrist stands just ahead of and above the shoulder: the pack's top spar. The
 * fingers lie back under it side by side from their roots down the palm (WING_KNUCKLE), closing in
 * a little toward their tips, which lie staggered back over the root of the tail. */
const WING_FOLDED = { upper: 0.435, fore: Math.PI - 0.02, fingers: [-0.1, -0.08, -0.065, -0.05] };
/** The wrist doubles back but the long fingers still fan out over the flank. */
const WING_DRAPED = { upper: 0.12, fore: 2.58, fingers: [-0.17, -0.39, -0.68, -0.94] };
/** Unfolding (0 folded … 1 spread), the stretches over which the wing's plane swings out from along
 * the back, the elbow opens and the fan spreads. The elbow leads: the wrist rises off the back and
 * goes out, clear of the necks, before the wing comes level. Folding runs the same way back. */
const WING_TIMING = { swing: [0, 0.75], extend: [0, 0.6], fan: [0.15, 0.9] };
/** Reared, lift the wrist on a bent elbow. Each finger has its own arch:
 * the first finishes just below horizontal, the last sweeps down the flank. */
const WING_CROWN = { upper: 0.32, fore: 1.34, fingers: [0.57, 0.075, -0.49, -1.02], arch: [0.68, 0.43, 0.4, 0.36] };
/** How the folded pack lies along the back, on edge: leaning in at the top toward the ridge (rad off
 * upright), its line toed out toward the tail and tipped up (slopes of the pack's own line). */
const WING_LEAN = 0.5, WING_TOE = 0.03, WING_PITCH = 0;
/** How much of the rump's turn and pitch against the chest the folded packs follow (the wings hang on
 * the chest and turn about the shoulders, twice as far ahead of the hips as the spine joint: about
 * half keeps them with the hips). */
const WING_FOLLOW = 0.5;
/** Dead, it sits down on its bent legs, the feet folded back under it and a little out (share of the leg's length from the hip). */
const SLUMP_REACH = 0.75;
/** How fast a roaring head tosses forward and back (rad/s): each about this, a few per cent apart, so they drift in and out of step. */
const ROAR_TOSS = 2.6;
// Down from the shoulder, then almost level so the jaw can lie along the ground.
const NECK_LIMP = [0.73, 0, -0.02, -0.1, -0.1, -0.12];
const TAIL_LIMP = [-0.56, 0.06, 0.08, 0.08, 0.06, 0.05, 0.04, 0, 0, 0];
/** Reared, the tail comes down off the tilted hips and lies back along the ground behind it. */
const TAIL_REARED = [-0.2, 0.32, 0.3, 0.22, 0, 0, 0, 0, 0, 0];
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
 * Reared, the forepaws claw at the air: average speed around a swipe (rad/s) and how strongly
 * the paw accelerates through the rake (0 is an even loop).
 */
const SWIPE_RATE = 8.2, SWIPE_SNAP = 0.29;
/** How far a blow cuts across to each side of its line at the most slanted (model units). */
const SWIPE_SLASH = 2.35;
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
  /** Visual source inside the jaws. The mouth at the lips remains the gameplay reference. */
  throat: THREE.Group;
  setJaw: (angle: number) => void;
  /** -1 left, 0 middle, 1 right */
  side: number;
};

type BiteTarget = { position: Position; altitude: number };
export type DragonModel = SpiderModel & {
  dragon: true;
  collapse: (fall: number, settle: number, clearance: number, side: number) => void;
  rear: THREE.Group;
  heads: DragonHead[];
  headlightPairs?: { lamps: ReturnType<typeof headlampBeam>[]; lampRange: number }[];
  tail: THREE.Group[];
  /** The feet, front left/right then hind left/right: where they stand is what they crush. */
  feet: THREE.Group[];
  /** Lunge with head `index` and snap. */
  bite: (index: number, target?: BiteTarget) => void;
  biteReach: (index: number) => number;
  /** Coil the middle neck towards the saucer. Time is relative to the snap, in seconds. */
  biteUp: (t: number) => void;
  /** The bite in progress: which head, and how far through (0…1). */
  biteState: () => { index: number; progress: number; target?: BiteTarget } | null;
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
  /** Stay up on the hind legs. A fractional target lets a shot ease into the rise. */
  holdRear: (height: boolean | number) => void;
  /** Sinking out of its portal: upright, slow deep wingbeats, the heads looking round and down at the ground. */
  descend: (on: boolean) => void;
  /** How far through a rear-up (0…1), and how high the chest is now (0…1). */
  rearState: () => { progress: number; height: number } | null;
};

/** The dragon's one paint, body and wings alike: a dark grey, darker than the other beasts'. */
const DRAGON_PAINT = '#3d4045';

function dragonMaterials() {
  const phong = (color: string, extra: THREE.MeshPhongMaterialParameters = {}) =>
    cityHaze(new THREE.MeshPhongMaterial({ color, shininess: 34, specular: new THREE.Color('#5a5650'), flatShading: false, ...extra }));
  const mats = polishGiant({
    armor: phong(DRAGON_PAINT),
    panel: phong(BEAST_PANEL),
    dark: phong('#34373b', { shininess: 46 }),
    joint: phong('#1d1f23', { shininess: 70, specular: new THREE.Color('#7d838a') }),
    /** the ball joints of the legs: dark grey, a little glossy */
    ball: phong('#4a4e55', { shininess: 60, specular: new THREE.Color('#8a9097') }),
    /** bright steel: piston rods, pins */
    steel: phong('#a4aab0', { shininess: 110, specular: new THREE.Color('#e4e8ec') }),
    stripe: phong(BEAST_TRIM, { emissive: new THREE.Color('#2a1f00'), shininess: 50 }),
    tip: phong('#e2261b', { emissive: new THREE.Color('#4a0802'), shininess: 90, specular: new THREE.Color('#ffd2c8') }),
    membrane: phong('#4d5158', { side: THREE.DoubleSide, shininess: 20 }),
    hazard: phong(BEAST_TRIM, { side: THREE.DoubleSide, emissive: new THREE.Color('#2a1f00') }),
    glow: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.7, 0.42, 0.1) }),
    eye: new THREE.MeshBasicMaterial({ color: eyeGlow() }),
    throat: new THREE.MeshBasicMaterial({ vertexColors: true }),
    /** the wings' membranes: the body's paint, seen from both faces */
    wingCWeb: phong(DRAGON_PAINT, { side: THREE.DoubleSide }),
  });
  // and its polish, so that wings and body read as one
  metalSheen(mats.wingCWeb, 0.5);
  // one Color a paint, shared by every material wearing it, so the garage repaints them all at once
  mats.wingCWeb.color = mats.armor.color;
  mats.hazard.color = mats.stripe.color;
  return mats;
}

export function buildDragon(_paint?: string, _accent?: string, { standing = false } = {}): DragonModel {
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

  /** A copy of `geometry` laid where it goes in its part (at x, y, z, turned by rx, ry, rz): positions and
   * normals only, ready to merge with the part's other pieces of the same material. */
  const pieceAt = (geometry: THREE.BufferGeometry, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const copy = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    for (const name of Object.keys(copy.attributes)) if (name !== 'position' && name !== 'normal') copy.deleteAttribute(name);
    copy.clearGroups();
    return copy.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz)).setPosition(x, y, z));
  };
  /** The pieces of one material on one rigid part as a single mesh (made once: `key` names it). */
  const fusePieces = (parent: THREE.Object3D, material: THREE.Material, key: string, pieces: () => THREE.BufferGeometry[]) =>
    place(parent, shared(key, () => mergeGeometries(pieces())), material, 0, 0, 0);
  /** A solid turned about the x axis from its outline, (radius, x) points from the inner end round to the
   * outer; `outward` which way its +x faces. Soft round the turn, hard at the outline's corners. */
  const spun = (outline: number[][], outward = 1, segments = 32) => toCreasedNormals(new THREE.LatheGeometry(
    outline.map(([r, x]) => new THREE.Vector2(Math.max(r, 0.001), x)), segments).rotateZ(-outward * Math.PI / 2), 0.5);
  /** A round housing where a leg joins the body: a broad drum across x, `r` round, domed on both sides, its
   * face just outside the hinge at `x`, where the bone's round top end turns in it: a yellow ring round the
   * face, the dark hub recessed inside it. */
  const legDrum = (parent: THREE.Object3D, side: number, x: number, y: number, z: number, r: number) => {
    const face = 0.12 * r;
    place(parent, shared(`leg-drum|${r}|${side}`, () => spun([[0, -0.64 * r], [0.45 * r, -0.61 * r], [0.75 * r, -0.53 * r], [0.93 * r, -0.41 * r],
      [r, -0.3 * r], [r, face - 0.32 * r], [0.975 * r, face - 0.15 * r], [0.92 * r, face - 0.05 * r], [0.84 * r, face], [0.66 * r, face],
      [0.65 * r, face - 0.07 * r], [0, face - 0.07 * r]], side, 40)), mats.armor, x, y, z);
    place(parent, shared(`leg-rim|${r}|${side}`, () => spun([[0.66 * r, face - 0.02], [0.8 * r, face - 0.02],
      [0.8 * r, face + 0.04], [0.785 * r, face + 0.07], [0.675 * r, face + 0.07], [0.66 * r, face + 0.04], [0.66 * r, face - 0.02]], side, 40)),
    mats.stripe, x, y, z);
    place(parent, shared(`leg-hub|${r}|${side}`, () => spun([[0, face - 0.09 * r], [0.655 * r, face - 0.09 * r],
      [0.655 * r, face - 0.05 * r], [0, face - 0.05 * r]], side, 24)), mats.joint, x, y, z);
  };

  // ── body: the chest carries the front legs, the necks and the wings; the rear the hind legs and the tail
  const hull = joint(root, 'dragon-chest', 0, 0, 0);
  const CHEST = { y: 6.3, z: 2.0, w: 4.7, h: 3.5, d: 6.4 };
  // small static parts of one material on one rigid part go fused into a single geometry
  const laidMatrix = new THREE.Matrix4(), laidTurn = new THREE.Euler(), laidAt = new THREE.Vector3(), laidSize = new THREE.Vector3(1, 1, 1);
  const laidQuaternion = new THREE.Quaternion();
  /** A copy of a geometry turned (as the joints are: rolled, then pitched, then yawed) and moved to its place in a fused part. */
  const laid = (geometry: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) =>
    geometry.clone().applyMatrix4(laidMatrix.compose(laidAt.set(x, y, z), laidQuaternion.setFromEuler(laidTurn.set(rx, ry, rz, 'YXZ')), laidSize));
  /** Several parts as one geometry (positions and normals only). */
  const fuseParts = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts.map(part => {
    const flat = part.index ? part.toNonIndexed() : part.clone();
    flat.deleteAttribute('uv');
    return flat;
  }));
  /** A plain box, for the smallest parts (slits, their bezels, seams, slots): a chamfer would not show on them. */
  const slab = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
  /** A closed loop of points round z, counter-clockwise seen from ahead: `rx` across, `ry` up. */
  const ringLoop = (sides: number, rx: number, ry: number, z: number, turn = 0.5) => Array.from({ length: sides }, (_, k) => {
    const angle = (k + turn) / sides * Math.PI * 2;
    return new THREE.Vector3(Math.cos(angle) * rx, Math.sin(angle) * ry, z);
  });
  /** A faceted skin over a row of loops (each as many points, counter-clockwise seen from the last), flat caps on both ends. */
  const skinOver = (loops: THREE.Vector3[][], crease: number) => {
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
  const lathe = (profile: number[][], sides: number, crease = 0.5, wide = 1) =>
    skinOver(profile.map(([z, radius]) => ringLoop(sides, radius * wide, radius, z)), crease);
  /** A raised tile on the top of a plate that lies along z about `centre` high (`up` -1: under it): at its foot `half(z)` wide from
   * `z0` to `z1` and sunk a little into the plate, whose top is `reach(z)` from its axis; `thick` proud of it, the edges of its face chamfered by `bevel`. */
  const tileOn = (half: (z: number) => number, reach: (z: number) => number, z0: number, z1: number, centre: number, thick: number, bevel: number, up = 1) => {
    const loop = (inset: number, lift: number) => {
      const points = [[1, z1 - inset], [1, z0 + inset], [-1, z0 + inset], [-1, z1 - inset]]
        .map(([side, z]) => new THREE.Vector3(side * (half(z) - inset), centre + up * (reach(z) + lift), z));
      return up > 0 ? points : points.reverse();
    };
    return skinOver([loop(0, -0.03), loop(0, thick - bevel), loop(bevel, thick)], 0.5);
  };
  /** The profile of a ribbed ball `radius` big about a pivot: rings from `from` to `to` degrees of latitude (0 at the pivot, ahead positive). */
  const ribbedBall = (radius: number, from: number, to: number, step: number) => {
    const profile: number[][] = [];
    for (let latitude = from, rib = 0; latitude <= to + 0.01; latitude += step, rib++) {
      const angle = latitude * Math.PI / 180;
      profile.push([radius * Math.sin(angle), radius * Math.cos(angle) * (rib % 2 ? 1 : 0.86)]);
    }
    return profile;
  };
  /** The chest closes in toward its front: how much of its section is left at `z`; the lean of its flanks and of its top and bottom (rad). */
  const CHEST_FRONT = 0.84;
  const chestAt = (z: number) => 1 + (CHEST_FRONT - 1) * ((z - CHEST.z) / CHEST.d + 0.5);
  const chestLean = Math.atan(CHEST.w / 2 * (1 - CHEST_FRONT) / CHEST.d), chestSlope = Math.atan(CHEST.h / 2 * (1 - CHEST_FRONT) / CHEST.d);
  block(hull, mats.armor, CHEST.w, CHEST.h, CHEST.d, 0, CHEST.y, CHEST.z, 0.55, 1, CHEST_FRONT);
  // the underside in light grey armour, each plate curved to lie on the skin under it: on the face of the
  // chest a pair of shields like pectorals, broad over the top and coming to a point low by the keel, a
  // wedge under the outer side of each; down the belly and on under the hips pairs of chevron scales, pointed
  // back at the keel, each lying over the front of the next like the plates of a lobster's tail.
  /** A plate of armour on a curved skin: across it `u` runs from `u0` to `u1`, along it `v` between the ends
   * `ends(u)` gives (the lesser first); `skin(u, v)` is the point of the skin under it, `out` roughly the way
   * out of the skin. Its edges stand `thick` off the skin, sunk a little into it, the edges of its top chamfered
   * by `bevel`; its top swells `dome` more toward the middle, and `rise(v)` more again (a scale's back edge,
   * to lie over the next). With it `top(u, v)`: the point of its top there and the way out. */
  const armourPlate = (u0: number, u1: number, ends: (u: number) => number[], skin: (u: number, v: number) => THREE.Vector3,
    out: THREE.Vector3, thick: number, bevel: number, dome = 0, rise: (v: number) => number = () => 0, across = 12, along = 10) => {
    const normal = (u: number, v: number) => {
      const du = skin(u + 0.08, v).sub(skin(u - 0.08, v)), dv = skin(u, v + 0.08).sub(skin(u, v - 0.08));
      const n = du.cross(dv).normalize();
      return n.dot(out) < 0 ? n.negate() : n;
    };
    const swell = (s: number, t: number) => dome * (1 - (2 * s - 1) ** 2) * (1 - (2 * t - 1) ** 2);
    /** a point `s` (0…1) across and `t` (0…1) along, `inset` in from the outline, `lift` off the skin (and `rise` with it if `raised`) */
    const at = (s: number, t: number, inset: number, lift: number, raised = true) => {
      const u = THREE.MathUtils.lerp(u0 + inset, u1 - inset, s);
      const [a, b] = ends(u);
      const v = THREE.MathUtils.lerp(a + inset, b - inset, t);
      return skin(u, v).addScaledVector(normal(u, v), lift + (raised ? rise(v) : 0));
    };
    /** round the outline: along its first end, up the far side, back along the other end, down the near side */
    const loop = (inset: number, lift: number, raised = true) => {
      const points: THREE.Vector3[] = [];
      for (let i = 0; i < across; i++) points.push(at(i / across, 0, inset, lift, raised));
      for (let j = 0; j < along; j++) points.push(at(1, j / along, inset, lift, raised));
      for (let i = across; i > 0; i--) points.push(at(i / across, 1, inset, lift, raised));
      for (let j = along; j > 0; j--) points.push(at(0, j / along, inset, lift, raised));
      return points;
    };
    const onTop = (i: number, j: number) => at(i / across, j / along, bevel, thick + swell(i / across, j / along));
    const points: number[] = [];
    const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => { points.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); };
    // the walls up from under the skin, the chamfer, then the top
    const rings = [loop(0, -0.05, false), loop(0, thick - bevel), loop(bevel, thick)];
    for (let r = 0; r + 1 < rings.length; r++) {
      const from = rings[r], to = rings[r + 1];
      for (let k = 0; k < from.length; k++) {
        const next = (k + 1) % from.length;
        face(from[k], from[next], to[next]);
        face(from[k], to[next], to[k]);
      }
    }
    for (let i = 0; i < across; i++) {
      for (let j = 0; j < along; j++) {
        face(onTop(i, j), onTop(i + 1, j), onTop(i + 1, j + 1));
        face(onTop(i, j), onTop(i + 1, j + 1), onTop(i, j + 1));
      }
    }
    // wound to face out
    const middle = onTop(across / 2, along / 2);
    if (onTop(across / 2 + 1, along / 2).sub(middle).cross(onTop(across / 2 + 1, along / 2 + 1).sub(middle)).dot(out) < 0) {
      for (let k = 0; k < points.length; k += 9) for (let m = 0; m < 3; m++) [points[k + 3 + m], points[k + 6 + m]] = [points[k + 6 + m], points[k + 3 + m]];
    }
    const geometry = toCreasedNormals(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)), 0.5);
    const top = (u: number, v: number) => {
      const [a, b] = ends(u), n = normal(u, v);
      const s = (u - u0 - bevel) / (u1 - u0 - 2 * bevel), t = (v - a - bevel) / (b - a - 2 * bevel);
      return { at: skin(u, v).addScaledVector(n, thick + swell(s, t) + rise(v)), out: n };
    };
    return { geometry, top };
  };
  /** A copy of `geometry` stood on a plate's top: its +z along the way out there */
  const facingOut = (geometry: THREE.BufferGeometry, spot: { at: THREE.Vector3, out: THREE.Vector3 }, lift = 0) =>
    geometry.clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), spot.out))
      .translate(spot.at.x + spot.out.x * lift, spot.at.y + spot.out.y * lift, spot.at.z + spot.out.z * lift);
  /** a corner rounded off between a straight run and a slope (the chest's chamfered edges): 0 well short of `d` 0, `d` well past it */
  const hinge = (d: number, round = 0.12) => (d + Math.sqrt(d * d + round * round)) / 2;
  /** along a broken line through `points` ([u, v]…), the v at `u` */
  const brokenLine = (points: number[][]) => (u: number) => {
    let k = 0;
    while (k < points.length - 2 && points[k + 1][0] < u) k++;
    const [u0, v0] = points[k], [u1, v1] = points[k + 1];
    return THREE.MathUtils.lerp(v0, v1, (u - u0) / (u1 - u0));
  };
  // the belly's keel and scales lie against the underside, which rises toward the front
  const belly = joint(hull, 'dragon-belly', 0, CHEST.y - CHEST.h / 2 * chestAt(0), 0);
  belly.rotation.x = -chestSlope;
  block(belly, mats.joint, 0.24, 0.22, CHEST.d - 0.4, 0, -0.02, CHEST.z, 0.06);
  // the pectorals, on the face of the chest (its flat octagon, the chamfers round it falling back at 45°)
  const breast = joint(hull, 'dragon-breast', 0, CHEST.y, CHEST.z + CHEST.d / 2);
  block(breast, mats.joint, 0.34, 2.2, 0.25, 0, -0.15, 0.06, 0.06);
  {
    const faceHalf = (CHEST.w / 2 - 0.3) * CHEST_FRONT, faceLow = (CHEST.h / 2 - 0.3) * CHEST_FRONT;
    const outward = new THREE.Vector3(0, 0, 1);
    const pectoralTop = brokenLine([[0.22, 0.78], [0.9, 0.88], [1.48, 0.78], [1.98, 0.4]]);
    const pectoralLow = brokenLine([[0.22, -1.1], [1.98, -0.4]]);
    const plates: THREE.BufferGeometry[] = [], bolts: THREE.BufferGeometry[] = [], bezels: THREE.BufferGeometry[] = [], slits: THREE.BufferGeometry[] = [];
    const bolt = new THREE.CylinderGeometry(0.07, 0.07, 0.08, 6).rotateX(Math.PI / 2);
    for (const side of [-1, 1]) {
      const skin = (u: number, v: number) => new THREE.Vector3(side * u, v, -hinge(u - faceHalf) - hinge(-v - faceLow));
      const pectoral = armourPlate(0.22, 1.98, u => [pectoralLow(u), pectoralTop(u)], skin, outward, 0.14, 0.07, 0.16, undefined, 14, 12);
      const wedge = armourPlate(0.75, 1.98, u => [-1.12, pectoralLow(u) - 0.12], skin, outward, 0.12, 0.06, 0.05, undefined, 10, 4);
      plates.push(pectoral.geometry, wedge.geometry);
      // a bolt in each corner of the shield, a dark bezel low on it with a pair of glow slits
      for (const [u, v] of [[0.42, pectoralTop(0.42) - 0.2], [1.5, pectoralTop(1.5) - 0.22], [1.78, pectoralLow(1.78) + 0.22], [0.42, pectoralLow(0.42) + 0.22]]) {
        bolts.push(facingOut(bolt, pectoral.top(u, v), 0.01));
      }
      bezels.push(facingOut(slab(0.72, 0.4, 0.06), pectoral.top(1.0, -0.5)));
      for (const v of [-0.42, -0.58]) slits.push(facingOut(slab(0.54, 0.09, 0.06), pectoral.top(1.0, v), 0.025));
      bolts.push(facingOut(bolt, wedge.top(1.75, -0.85), 0.01));
    }
    place(breast, mergeGeometries(plates), mats.panel, 0, 0, 0);
    place(breast, fuseParts(bolts), mats.steel, 0, 0, 0);
    place(breast, fuseParts(bezels), mats.joint, 0, 0, 0);
    place(breast, fuseParts(slits), mats.glow, 0, 0, 0);
    place(breast, facet(0.24, 0.9, 0.08, 0.04), mats.stripe, 0, 0.55, 0.2);
  }
  // down the belly under the chest: four pairs of scales on its flat, cut as the ones under the hips are and
  // broadening toward the breast, with a gap between each and the next: one chain from the breast to the tail
  {
    const down = new THREE.Vector3(0, -1, 0);
    const scales: THREE.BufferGeometry[] = [];
    /** where the flat of the underside ends at the back and its chamfer rises */
    const CHEST_BELLY_END = CHEST.z - CHEST.d / 2 + 0.55;
    /** the edge there rounded off on the outside, so that a plate over it never sinks into the corner */
    const overEdge = (d: number, round = 0.4) => hinge(d, round) - round / 2 * Math.exp(-((d / round) ** 2));
    for (const [front, back, u1] of [[4.75, 3.4, 1.92], [3.28, 1.94, 1.76], [1.82, 0.47, 1.6], [0.35, -0.99, 1.46]]) {
      const flat = (CHEST.w / 2 - 0.3 + 0.125) * chestAt((front + back) / 2), u0 = 0.14;
      // pointed back at the keel, the outer corners cut
      const chevron = (u: number) => 0.45 * (1 - (u - u0) / (u1 - u0));
      const corner = (u: number) => THREE.MathUtils.smoothstep(u, u1 - 0.4, u1);
      for (const side of [-1, 1]) {
        // (the last one runs on up the chamfer at the back of the chest, toward the ones under the hips)
        const skin = (u: number, v: number) => new THREE.Vector3(side * u, hinge(u - flat * chestAt(v) / chestAt((front + back) / 2)) + overEdge(CHEST_BELLY_END - v), v);
        scales.push(armourPlate(u0, u1, u => [back - chevron(u) + 0.35 * corner(u), front - chevron(u) - 0.1 * corner(u)], skin, down,
          0.11, 0.05, 0.04, v => 0.08 * (front - v) / (front - back), 20, 16).geometry);
      }
    }
    place(belly, mergeGeometries(scales), mats.panel, 0, 0, 0);
  }
  // a yellow line along the back, lying on its slope; a pair of thin steel pipes either side of it, clamped down
  const chestTop = (z: number) => CHEST.y + CHEST.h / 2 * chestAt(z);
  block(hull, mats.stripe, 1.1, 0.14, CHEST.d - 1.2, 0, chestTop(CHEST.z - 0.2) + 0.02, CHEST.z - 0.2, 0.05).rotation.x = chestSlope;
  {
    const pipe = new THREE.CylinderGeometry(0.055, 0.055, 4.6, 8).rotateX(Math.PI / 2), clamp = slab(0.34, 0.09, 0.14);
    const pipes: THREE.BufferGeometry[] = [], clamps: THREE.BufferGeometry[] = [];
    for (const side of [-1, 1]) {
      for (const x of [0.82, 1.02]) pipes.push(laid(pipe, side * x, chestTop(1.9) + 0.05, 1.9, chestSlope));
      for (const z of [-0.2, 1.3, 2.8, 4.1]) clamps.push(laid(clamp, side * 0.92, chestTop(z) + 0.04, z, chestSlope));
    }
    place(hull, fuseParts(pipes), mats.steel, 0, 0, 0);
    place(hull, fuseParts(clamps), mats.joint, 0, 0, 0);
  }
  // each lower flank behind the shoulder: a dark vent housing with three glow slits, under it two light
  // skirt plates with vent slots and bolted corners, a yellow belt between; thin seams in the armour
  for (const side of [-1, 1]) {
    /** laid flat on the flank at `z`, `y` high, standing `out` proud of it */
    const onFlank = (geometry: THREE.BufferGeometry, y: number, z: number, out: number) =>
      laid(geometry, side * (CHEST.w / 2 * chestAt(z) + out), y, z, 0, -side * chestLean, 0);
    const light: THREE.BufferGeometry[] = [], darks: THREE.BufferGeometry[] = [], bolts: THREE.BufferGeometry[] = [], glows: THREE.BufferGeometry[] = [];
    const bolt = new THREE.CylinderGeometry(0.065, 0.065, 0.08, 6).rotateZ(Math.PI / 2);
    for (const z of [-0.52, 0.72]) {
      light.push(onFlank(facet(0.16, 0.92, 1.16, 0.1), 5.06, z, 0.05));
      for (const slot of [-0.3, 0, 0.3]) darks.push(onFlank(slab(0.06, 0.46, 0.09), 5.0, z + slot, 0.125));
      for (const [y, along] of [[5.4, -0.46], [5.4, 0.46], [4.72, -0.46], [4.72, 0.46]]) bolts.push(onFlank(bolt, y, z + along, 0.14));
    }
    darks.push(onFlank(facet(0.08, 0.46, 1.9, 0.08), 6.12, 0.1, 0.02));
    for (const row of [-1, 0, 1]) glows.push(onFlank(slab(0.08, 0.13, 0.42), 6.12, 0.1 + row * 0.58, 0.05));
    // seams: one along the flank under the wing, one up it behind the shoulder and one before the hips
    darks.push(onFlank(slab(0.05, 0.05, 3.3), 6.64, 0.55, 0.005));
    for (const z of [1.5, -0.95]) darks.push(onFlank(slab(0.05, 0.6, 0.05), 6.94, z, 0.005));
    place(hull, fuseParts(light), mats.panel, 0, 0, 0);
    place(hull, fuseParts(darks), mats.joint, 0, 0, 0);
    place(hull, fuseParts(bolts), mats.steel, 0, 0, 0);
    place(hull, fuseParts(glows), mats.glow, 0, 0, 0);
    place(hull, fuseParts([onFlank(facet(0.07, 0.13, 2.4, 0.03), 5.68, 0.1, 0.03),
      onFlank(facet(0.07, 0.4, 0.18, 0.04), 6.12, -0.98, 0.03), onFlank(facet(0.07, 0.4, 0.18, 0.04), 6.12, 1.18, 0.03)]), mats.stripe, 0, 0, 0);
  }
  for (const side of [-1, 1]) {
    // a round drum over each shoulder joint, a yellow rim on it
    legDrum(hull, side, side * (CHEST.w / 2 + 0.2), CHEST.y - 0.7, CHEST.z + 1.4, 1.2);
  }

  const rear = joint(hull, 'dragon-spine', 0, 6.1, -1.0);
  ring(rear, 1.6, 1.2, 0, 0, 0.1);
  const REAR = { z: -2.8, w: 5.5, h: 3.9, d: 5.9 };
  // the rump: round in section (twelve-sided), fullest over the hips; behind them it stays full, the haunches
  // broad, and closes in round to the tail only near its end (still a little broader and deeper than the
  // tail's root), and a little toward the chest in front; the belly tucked up toward the back. `t`: 0 at the
  // tail end … 1 at the front.
  const RUMP_PEAK = 0.55;
  const rumpEase = (x: number) => THREE.MathUtils.smootherstep(x, 0, 1);
  /** how full the rump is behind its peak (0 at the tail end … 1 at the peak) */
  const rumpFull = (t: number) => 1 - (1 - THREE.MathUtils.clamp(t / RUMP_PEAK, 0, 1)) ** 2.2;
  const rumpWidth = (t: number) => REAR.w / 2 * (t < RUMP_PEAK ? 0.6 + 0.4 * rumpFull(t) : 1 - 0.12 * rumpEase((t - RUMP_PEAK) / (1 - RUMP_PEAK)));
  const rumpTop = (t: number) => 0.1 + REAR.h / 2 * (t < RUMP_PEAK ? 0.6 + 0.4 * rumpFull(t) : 1 - 0.06 * rumpEase((t - RUMP_PEAK) / (1 - RUMP_PEAK)));
  const rumpBottom = (t: number) => 0.1 - REAR.h / 2 * (t < RUMP_PEAK ? 0.64 + 0.36 * rumpFull(t) : 1 - 0.05 * rumpEase((t - RUMP_PEAK) / (1 - RUMP_PEAK)));
  const rumpZ = (z: number) => THREE.MathUtils.clamp((z - (REAR.z - REAR.d / 2)) / REAR.d, 0, 1);
  /** the hip joints, each in a big round housing low on its haunch */
  const HIP = { x: 2.95, y: -0.3, z: REAR.z - 0.6, r: 1.65 };
  /** the haunches: round the hips the rump swells out on its flanks, most below their middle (0…1 along it) */
  const HIP_T = rumpZ(HIP.z);
  const haunch = (t: number) => Math.exp(-(((t - HIP_T) / 0.2) ** 2));
  /** how far the flank swells out at `t` where the rump's unit section is at `x`, `y`: on the sides and fuller under them, none up on the back */
  const rumpSwell = (t: number, x: number, y: number) =>
    1 + haunch(t) * x * x * (0.08 * (1 - THREE.MathUtils.smoothstep(y, 0.2, 0.75)) + 0.36 * THREE.MathUtils.smoothstep(-y, 0.3, 0.7));
  /** the rump is built of rings along it; between them its faces run straight: `f` as the faces have it at `t` */
  const RUMP_RINGS = 8;
  const ringed = (f: (t: number) => number, t: number) => {
    const u = THREE.MathUtils.clamp(t, 0, 1) * RUMP_RINGS, i = Math.min(Math.floor(u), RUMP_RINGS - 1);
    return THREE.MathUtils.lerp(f(i / RUMP_RINGS), f((i + 1) / RUMP_RINGS), u - i);
  };
  place(rear, shared('dragon-rump', () => {
    const geometry = new THREE.CylinderGeometry(1, 1, REAR.d, 12, RUMP_RINGS).rotateX(Math.PI / 2).rotateZ(Math.PI / 12);
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const t = position.getZ(i) / REAR.d + 0.5;
      const x = position.getX(i), y = position.getY(i);
      const top = rumpTop(t), bottom = rumpBottom(t);
      position.setXYZ(i, x * rumpWidth(t) * rumpSwell(t, x, y), (top + bottom) / 2 + y * (top - bottom) / 2, position.getZ(i));
    }
    return toCreasedNormals(geometry.deleteAttribute('normal'), 0.42);
  }), mats.armor, 0, 0, REAR.z);
  // and on under the hips, three pairs more, smaller, lying on the rump's faceted underside
  {
    /** the rump's skin underneath, `x` out from the keel and `z` along (in the rear's frame): flat between the
     * corners of its twelve-sided rings, as it is built */
    const rumpUnder = (x: number, z: number) => {
      const corners = (t: number) => {
        const top = rumpTop(t), bottom = rumpBottom(t);
        return [[0, -0.966], [0.259, -0.966], [0.707, -0.707], [0.966, -0.259]]
          .map(([cx, cy]) => [cx * rumpWidth(t) * rumpSwell(t, cx, cy), (top + bottom) / 2 + cy * (top - bottom) / 2]);
      };
      const along = rumpZ(z) * RUMP_RINGS, i = Math.min(Math.floor(along), RUMP_RINGS - 1);
      const a = corners(i / RUMP_RINGS), b = corners((i + 1) / RUMP_RINGS);
      return new THREE.Vector3(x, brokenLine(a.map(([ax, ay], k) => [THREE.MathUtils.lerp(ax, b[k][0], along - i), THREE.MathUtils.lerp(ay, b[k][1], along - i)]))(Math.abs(x)), z);
    };
    const down = new THREE.Vector3(0, -1, 0);
    const scales: THREE.BufferGeometry[] = [];
    for (const [front, back, u1] of [[-0.1, -1.35, 1.35], [-1.47, -2.72, 1.28], [-2.84, -3.99, 1.1]]) {
      const u0 = 0.14;
      const chevron = (u: number) => 0.45 * (1 - (u - u0) / (u1 - u0));
      const corner = (u: number) => THREE.MathUtils.smoothstep(u, u1 - 0.4, u1);
      for (const side of [-1, 1]) {
        scales.push(armourPlate(u0, u1, u => [back - chevron(u) + 0.35 * corner(u), front - chevron(u) - 0.1 * corner(u)], (u, v) => rumpUnder(side * u, v),
          down, 0.11, 0.05, 0.04, v => 0.08 * (front - v) / (front - back)).geometry);
      }
    }
    place(rear, mergeGeometries(scales), mats.panel, 0, 0, 0);
  }
  // a yellow line along the ridge of the back, over the hips, lying on the rump's flat top as it rises and falls
  const ridgeZ = REAR.z - REAR.d * 0.5 * (RUMP_PEAK - 0.5) * 2 + 0.2;
  place(rear, shared('rump-ridge', () => {
    const geometry = new THREE.BoxGeometry(1.0, 0.13, REAR.d * 0.5, 1, 1, 14);
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      const t = rumpZ(ridgeZ + position.getZ(i)), top = ringed(rumpTop, t), bottom = ringed(rumpBottom, t);
      // the top facet of the twelve: its corners at 75° and 105°
      position.setY(i, position.getY(i) + 0.035 + (top + bottom) / 2 + Math.sin(5 * Math.PI / 12) * (top - bottom) / 2);
    }
    return toCreasedNormals(geometry.deleteAttribute('normal').deleteAttribute('uv'), 0.5);
  }), mats.stripe, 0, 0, ridgeZ);
  /** where the upright middle of a flank lies (x) at `z`, and how high (y) */
  const flankAt = (z: number) => {
    const t = rumpZ(z);
    return { x: ringed(r => Math.cos(Math.PI / 12) * rumpWidth(r) * (1 + 0.075 * haunch(r)), t), y: (ringed(rumpTop, t) + ringed(rumpBottom, t)) / 2 };
  };
  /** A point `lift` out from the left flank at `z`, `y`: on the rump's twelve-sided section, between its corners
   * at ±15°, ±45°, ±75° (each swelled as the rump is), lifted along the section's rounded normal. */
  const flankPoint = (z: number, y: number, lift: number, out: number[]) => {
    const t = rumpZ(z), top = ringed(rumpTop, t), bottom = ringed(rumpBottom, t), width = ringed(rumpWidth, t);
    const s = THREE.MathUtils.clamp((2 * y - top - bottom) / (top - bottom), -0.96, 0.96);
    let k = 0;
    while (k < 4 && Math.sin((2 * k - 3) * Math.PI / 12) < s) k++;
    const a0 = (2 * k - 5) * Math.PI / 12, a1 = a0 + Math.PI / 6, u = (s - Math.sin(a0)) / (Math.sin(a1) - Math.sin(a0));
    const corner = (a: number) => ringed(r => Math.cos(a) * rumpWidth(r) * rumpSwell(r, Math.cos(a), Math.sin(a)), t);
    const x = THREE.MathUtils.lerp(corner(a0), corner(a1), u);
    const c = Math.sqrt(1 - s * s), nx = c * (top - bottom) / 2, ny = s * width, n = Math.hypot(nx, ny);
    out.push(x + lift * nx / n, y + lift * ny / n, z);
  };
  /** A band of armour lying on a flank about the hip's housing, between radii `r1` and `r2` round it and
   * angles `from` … `to` (0 forward, π/2 up), `thick` proud of the flank. */
  const haunchBand = (side: number, r1: number, r2: number, from: number, to: number, thick: number) => shared(`haunch-band|${side}|${r1}|${r2}|${from}|${to}`, () => {
    const n = 28, radii = [r1, (r1 + r2) / 2, r2], m = radii.length, points: number[] = [], index: number[] = [];
    for (const lift of [0.03, 0.03 + thick]) for (let i = 0; i <= n; i++) for (const r of radii) {
      const a = from + (to - from) * i / n;
      flankPoint(HIP.z + Math.cos(a) * r, HIP.y + Math.sin(a) * r, lift, points);
    }
    for (let i = 0; i < points.length; i += 3) points[i] *= side;
    const at = (layer: number, i: number, j: number) => (layer * (n + 1) + i) * m + j;
    const quad = (a: number, b: number, c: number, d: number) => side > 0 ? index.push(a, b, c, a, c, d) : index.push(a, c, b, a, d, c);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < m - 1; j++) {
        quad(at(1, i, j), at(1, i + 1, j), at(1, i + 1, j + 1), at(1, i, j + 1));
        quad(at(0, i, j), at(0, i, j + 1), at(0, i + 1, j + 1), at(0, i + 1, j));
      }
      quad(at(0, i, 0), at(0, i + 1, 0), at(1, i + 1, 0), at(1, i, 0));
      quad(at(0, i, m - 1), at(1, i, m - 1), at(1, i + 1, m - 1), at(0, i + 1, m - 1));
    }
    for (let j = 0; j < m - 1; j++) {
      quad(at(0, n, j), at(0, n, j + 1), at(1, n, j + 1), at(1, n, j));
      quad(at(0, 0, j), at(1, 0, j), at(1, 0, j + 1), at(0, 0, j + 1));
    }
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.setIndex(index);
    return toCreasedNormals(geometry, 0.5);
  });
  for (const side of [-1, 1]) {
    // before each haunch a dark vent with three glowing slits, raked back; behind it one more slit
    const vent = flankAt(REAR.z + 1.75);
    decal(rear, mats.joint, side, vent.x + 0.01, vent.y + 0.15, REAR.z + 1.75, 0.95, 1.3).rotation.x = -0.35;
    fusePieces(rear, mats.glow, `rump-slits|${side}`, () => [0, 1, 2].map(row => pieceAt(facet(0.08, 0.11, 0.95, 0.03),
      side * (vent.x + 0.05), vent.y + 0.15 + (row - 1) * 0.26, REAR.z + 1.75 + (row - 1) * 0.09, -0.35)));
    const behind = flankAt(REAR.z - 2.45);
    decal(rear, mats.glow, side, behind.x - 0.02, behind.y + 0.2, REAR.z - 2.45, 0.7, 0.11);
    // a round housing over each hip joint, a band of armour arched over it on the haunch
    legDrum(rear, side, side * HIP.x, HIP.y, HIP.z, HIP.r);
    place(rear, haunchBand(side, HIP.r + 0.08, HIP.r + 0.4, 0.25, 2.85, 0.09), mats.armor, 0, 0, 0);
  }

  // ── wings, a bat's: an arm with an elbow, and at its wrist a hand whose four long fingers are every
  // ray of the wing; dark membranes between the fingers, from the last finger in to the flank (hung on
  // the arm) and in front of the arm from the root of the necks out to the wrist. All of it is drawn
  // spread and flat in the wing's own plane (x out from the shoulder, y forward). It folds in that
  // plane into a Z: the elbow shuts and doubles the forearm forward over the upper arm, bringing the
  // wrist up over the shoulder, while the fingers gather like a fan's sticks and lie back, their roots
  // sliding down the palm so that they lie side by side; and the shoulder rolls the whole down onto
  // the back, on edge (swingWing). A membrane is a flat panel pinned by one corner
  // and stretched so that its two edges stay on the bones it hangs between: closing, it gathers.
  const wingPolar = (length: number, angle: number): [number, number] => [length * Math.cos(angle), length * Math.sin(angle)];
  const wingFrom = (from: number[], to: number[]): [number, number] => [to[0] - from[0], to[1] - from[1]];
  // the spread outline: the elbow and the wrist from the shoulder (the origin), each finger's tip from the wrist
  const WING_ELBOW = wingPolar(WING_BONES.upper, WING_SPREAD.upper);
  const WING_WRIST: [number, number] = [WING_ELBOW[0] + WING_BONES.fore * Math.cos(WING_SPREAD.fore), WING_ELBOW[1] + WING_BONES.fore * Math.sin(WING_SPREAD.fore)];
  const WING_LAST = wingPolar(WING_BONES.fingers[3], WING_SPREAD.fingers[3]);
  /** where the trailing edge runs in to the flank by the hip, and where the leading edge starts by the
   * root of the necks; folded, the one back along the top of the flank, the other drawn in under the arm */
  const WING_FLANK = { spread: [-0.4, -7.8], folded: [7.5, 0.15] };
  const WING_NECK = { spread: [-0.1, 1.2], folded: [-0.4, 0.5] };
  /** Folded, the parts lie in layers out from the body (model units along the plane's normal): the
   * upper arm innermost, under the membranes, then the fingers II to V like a closed fan's sticks,
   * each over the one above it so that every yellow edge shows over the dark vane of the next, and
   * the forearm outermost, the pack's top spar. Spread, all lie in the one plane… */
  const WING_LAYER = { web: 0.2, upper: 0.05, fore: 0.75, fingers: [0.3, 0.38, 0.46, 0.54] };
  /** …but for a hair between the fingers, whose roots cross at the wrist */
  const WING_HAIR = 0.015;
  /** Folded, the fingers' roots stand one below another down the palm under the wrist (model units),
   * so the closed fingers lie side by side, yellow and dark in turn; opening, they slide up into the wrist. */
  const WING_KNUCKLE = [0, 0.62, 1.24, 1.86];
  const WING_SHUT = WING_FOLDED.fingers[0] - WING_FOLDED.fingers[3], WING_FANNED = WING_SPREAD.fingers[0] - WING_SPREAD.fingers[3];
  /** the thumb's claw, from the forearm's line (rad): spread, forward off the leading edge; folded,
   * laid back along the top of the forearm */
  const WING_THUMB = { spread: 0.65, folded: -3.0 };

  type WingWeb = { frame: THREE.Group; skin: THREE.Mesh; inverse: number[] };
  /** A membrane panel in the wing's plane, as drawn: from the corner it is pinned by (its origin) out
   * to `a` and to `b`; the free edge from a to b is drawn in toward the corner by `sag` (0: straight). */
  const wingWeb = (parent: THREE.Object3D, a: number[], b: number[], sag = 0): WingWeb => {
    const geometry = shared(`wing-web|${[...a, ...b, sag].map(value => value.toFixed(3)).join('|')}`, () => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(a[0], a[1]);
      if (sag > 0) {
        const keep = 1 - sag, round = 0.1;
        shape.bezierCurveTo(a[0] * keep + (b[0] - a[0]) * round, a[1] * keep + (b[1] - a[1]) * round,
          b[0] * keep + (a[0] - b[0]) * round, b[1] * keep + (a[1] - b[1]) * round, b[0], b[1]);
      } else shape.lineTo(b[0], b[1]);
      shape.closePath();
      return new THREE.ShapeGeometry(shape, 14);
    });
    const frame = new THREE.Group();
    frame.name = 'dragon-wing-web';
    parent.add(frame);
    const skin = place(frame, geometry, mats.wingCWeb, 0, 0, 0);
    const det = a[0] * b[1] - b[0] * a[1];
    return { frame, skin, inverse: [b[1] / det, -b[0] / det, -a[1] / det, a[0] / det] };
  };
  /** Stretch a panel so that its corner is at (x, y) and its two edges end at (ax, ay) and (bx, by):
   * the map from the drawn edges to these, taken apart into a turn, a scale along two axes and a turn
   * (the frame's rotation and scale, the skin's rotation). */
  const wingStretch = (panel: WingWeb, x: number, y: number, z: number, ax: number, ay: number, bx: number, by: number) => {
    const inverse = panel.inverse, ux = ax - x, uy = ay - y, vx = bx - x, vy = by - y;
    const m00 = ux * inverse[0] + vx * inverse[2], m01 = ux * inverse[1] + vx * inverse[3];
    const m10 = uy * inverse[0] + vy * inverse[2], m11 = uy * inverse[1] + vy * inverse[3];
    const e = (m00 + m11) / 2, f = (m00 - m11) / 2, g = (m10 + m01) / 2, h = (m10 - m01) / 2;
    const q = Math.hypot(e, h), r = Math.hypot(f, g), first = Math.atan2(g, f), second = Math.atan2(h, e);
    panel.frame.position.set(x, y, z);
    panel.frame.rotation.z = (second + first) / 2;
    // never quite flat: a panel with no area has no inverse for the hit tests
    const thin = q - r;
    panel.frame.scale.set(q + r, thin < 0 ? Math.min(thin, -0.004) : Math.max(thin, 0.004), 1);
    panel.skin.rotation.z = (second - first) / 2;
  };
  /** Yellow ribs through a membrane panel, as drawn (so they stretch and gather with it): `count`
   * battens from near its pinned corner out to just short of its free edge (a to b, drawn in by `sag`), spaced
   * evenly along that edge; the first `skip` of them (from a) left out. */
  const wingRibs = (panel: WingWeb, a: number[], b: number[], sag: number, count: number, skip = 0) => {
    const geometry = shared(`wing-ribs|${[...a, ...b, sag, count, skip].map(value => value.toFixed(3)).join('|')}`, () => {
      const keep = 1 - sag, round = 0.1;
      const c1 = [a[0] * keep + (b[0] - a[0]) * round, a[1] * keep + (b[1] - a[1]) * round];
      const c2 = [b[0] * keep + (a[0] - b[0]) * round, b[1] * keep + (a[1] - b[1]) * round];
      const shapes = [];
      for (let k = 1 + skip; k <= count; k++) {
        const t = k / (count + 1), s = 1 - t;
        // the point on the free edge (a straight edge has its handles on the line)
        const ex = sag > 0 ? s * s * s * a[0] + 3 * s * s * t * c1[0] + 3 * s * t * t * c2[0] + t * t * t * b[0] : a[0] + (b[0] - a[0]) * t;
        const ey = sag > 0 ? s * s * s * a[1] + 3 * s * s * t * c1[1] + 3 * s * t * t * c2[1] + t * t * t * b[1] : a[1] + (b[1] - a[1]) * t;
        const length = Math.hypot(ex, ey) * 0.9, ux = ex / Math.hypot(ex, ey), uy = ey / Math.hypot(ex, ey);
        const at = (along: number, across: number) => new THREE.Vector2(ux * along - uy * across, uy * along + ux * across);
        shapes.push(new THREE.Shape([at(0.8, -0.09), at(length, -0.04), at(length + 0.15, 0), at(length, 0.04), at(0.8, 0.09)]));
      }
      return toCreasedNormals(new THREE.ExtrudeGeometry(shapes, { depth: 0.04, bevelEnabled: false }).translate(0, 0, -0.02), 0.5);
    });
    place(panel.skin, geometry, mats.stripe, 0, 0, 0);
  };
  /** A bone of the arm: a faceted yellow spar along x from its hinge, `root` broad there, `tip` broad at `length`, `thick` through. */
  const wingSpar = (length: number, root: number, tip: number, thick: number) => shared(`wing-spar|${length}|${root}|${tip}|${thick}`, () =>
    facet(thick, root, length + 0.3, 0.16, 1, tip / root).rotateY(Math.PI / 2).translate(length / 2, 0, 0));
  /** A finger: a long yellow blade along x from the wrist, broadest a little way out, then tapering to a point. */
  const wingBlade = (length: number, width: number) => shared(`wing-blade|${length}|${width}`, () => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.2, -width * 0.34);
    shape.lineTo(length * 0.08, -width / 2);
    shape.lineTo(length * 0.8, -width * 0.36);
    shape.lineTo(length, 0);
    shape.lineTo(length * 0.8, width * 0.36);
    shape.lineTo(length * 0.08, width / 2);
    shape.lineTo(-0.2, width * 0.34);
    shape.closePath();
    return toCreasedNormals(new THREE.ExtrudeGeometry(shape, { depth: 0.01, bevelEnabled: true, bevelThickness: 0.03,
      bevelSize: 0.05, bevelSegments: 1 }).translate(0, 0, -0.005), 0.5);
  });
  /** A finger's vane: a dark plate along its trailing side (−y), `width` broad near the wrist and
   * narrowing to a point short of the tip; thinner than the blade, so the blade's edge stands over it. */
  const wingVane = (length: number, width: number) => shared(`wing-vane|${length}|${width}`, () => {
    const shape = new THREE.Shape();
    shape.moveTo(0.9, -0.05);
    shape.lineTo(length * 0.88, -0.04);
    shape.lineTo(length * 0.8, -0.04 - width * 0.22);
    shape.lineTo(length * 0.3, -0.05 - width * 0.8);
    shape.lineTo(1.8, -0.05 - width);
    shape.lineTo(0.9, -0.05 - width * 0.55);
    shape.closePath();
    return toCreasedNormals(new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.012,
      bevelSize: 0.025, bevelSegments: 1 }).translate(0, 0, -0.01), 0.5);
  });
  /** A red claw along x, hooked a little. */
  const wingClaw = (length: number) => shared(`wing-claw|${length}`, () => {
    const shape = new THREE.Shape();
    shape.moveTo(0, -0.17);
    shape.lineTo(length * 0.5, -0.13);
    shape.lineTo(length, 0.04);
    shape.lineTo(length * 0.45, 0.15);
    shape.lineTo(0, 0.17);
    shape.closePath();
    return toCreasedNormals(new THREE.ExtrudeGeometry(shape, { depth: 0.08, bevelEnabled: true, bevelThickness: 0.035,
      bevelSize: 0.03, bevelSegments: 1 }).translate(0, 0, -0.04), 0.5);
  });
  const wingTurned = (key: string, profile: number[][]) => shared(key, () =>
    toCreasedNormals(new THREE.LatheGeometry(profile.map(([radius, height]) => new THREE.Vector2(radius, height)), 20).rotateX(Math.PI / 2), 0.6));
  /** A round hinge across the wing's plane: a dark barrel `length` long, a hub standing out of each
   * of its faces and a yellow ring round each face. */
  const wingHinge = (parent: THREE.Object3D, radius: number, length: number) => {
    const h = length / 2;
    place(parent, wingTurned(`wing-barrel|${radius}|${length}`, [[0.002, -h - 0.09], [radius * 0.4, -h - 0.09], [radius * 0.5, -h - 0.02],
      [radius * 0.92, -h - 0.02], [radius * 0.92, h + 0.02], [radius * 0.5, h + 0.02], [radius * 0.4, h + 0.09], [0.002, h + 0.09]]), mats.joint, 0, 0, 0);
    place(parent, wingTurned(`wing-rim|${radius}|${length}`, [[radius * 0.52, -h - 0.04], [radius, -h - 0.04], [radius, -h + 0.06], [radius * 0.8, -h + 0.06],
      [radius * 0.8, h - 0.06], [radius, h - 0.06], [radius, h + 0.04], [radius * 0.52, h + 0.04]]), mats.stripe, 0, 0, 0);
  };
  const wingBasis = (along: THREE.Vector3, top: THREE.Vector3) => {
    const up = top.clone().addScaledVector(along, -top.dot(along)).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, up, new THREE.Vector3().crossVectors(along, up)));
  };
  // The three scallops now follow every knuckle, not just the fingertips.
  // Reuse a single indexed skin per wing, including the gusset back to the elbow.
  const wingFan = (plane: THREE.Group) => {
    const steps = 14, row = steps + 1;
    const cloth = new THREE.BufferGeometry();
    const edge = 3 * row * 4;
    const pos = new THREE.BufferAttribute(new Float32Array((edge + 5) * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const index: number[] = [];
    const weights = [0.16, 0.5, 0.5].map((sag, panel) => {
      for (let k = 0; k < 3; k++) for (let j = 0; j < steps; j++) {
        const n = (4 * panel + k) * row + j;
        index.push(n, n + row, n + row + 1);
        if (k) index.push(n, n + row + 1, n + 1);
      }
      // The same cubic as a wingWeb, in coordinates along the two rays.
      return Array.from({ length: row }, (_, j) => {
        const t = j / steps, s = 1 - t;
        return [s*s*s + 3*s*t*(s*(.9-sag) + t*.1), t*t*t + 3*s*t*(t*(.9-sag) + s*.1)];
      });
    });
    for (let k = 1; k <= 3; k++) index.push(edge, edge + k, edge + k + 1);
    cloth.setAttribute('position', pos);
    cloth.setIndex(index);
    const skin = place(plane, cloth, mats.wingCWeb, 0, 0, 0);
    skin.name = 'dragon-wing-fan';
    const knots = WING_BONES.fingers.map(() => Array.from({ length: 3 }, () => new THREE.Vector3()));
    function sew(wx: number, wy: number, ex: number, ey: number, out: number) {
      skin.position.set(wx, wy, 0);
      for (let i = 0; i < 3; i++) {
        const z = out * (WING_LAYER.fingers[i] + WING_LAYER.fingers[i + 1]) / 2;
        for (let j = 0; j < row; j++) {
          const [a, b] = weights[i][j];
          const base = i * 4 * row + j;
          pos.setXYZ(base, 0, 0, z);
          for (let k = 0; k < 3; k++) {
            const u = knots[i][k], w = knots[i + 1][k];
            pos.setXYZ(base + (k + 1) * row, a*u.x + b*w.x, a*u.y + b*w.y, z + a*u.z + b*w.z);
          }
        }
      }
      const z = out * (WING_LAYER.web + .05);
      pos.setXYZ(edge, ex-wx, ey-wy, z);
      pos.setXYZ(edge+1, 0, 0, z);
      for (let k = 0; k < 3; k++) pos.setXYZ(edge+2+k, knots[3][k].x, knots[3][k].y, z);
      pos.needsUpdate = true;
      cloth.computeVertexNormals();
      cloth.computeBoundingBox();
      cloth.computeBoundingSphere();
    }
    return { knots, sew };
  };
  type Wing = { wing: THREE.Group; plane: THREE.Group; upper: THREE.Group; fore: THREE.Group; elbow: THREE.Group; wrist: THREE.Group;
    blades: THREE.Group[][]; fan: ReturnType<typeof wingFan>;
    thumb: THREE.Group; hand: THREE.Group; palm: THREE.Mesh; fingers: THREE.Group[]; webs: WingWeb[]; folded: THREE.Quaternion; spread: THREE.Quaternion; side: number;
    back: THREE.Vector3; rest: THREE.Quaternion; flank: THREE.Vector3 };
  /** where a wing's bones point in its plane (rad), how far the hand is bent out of it about the last
   * finger (rad), and how far the plane has swung out (0 along the back … 1 spread) */
  const wingPose = { upper: 0, fore: 0, fingers: [0, 0, 0, 0], whip: 0, swing: 0, arch: 0 };
  const wingRoll = new THREE.Quaternion(), wingTurn = new THREE.Quaternion(), wingLeft = new THREE.Quaternion(), wingUp = new THREE.Vector3(0, 0, 1);
  /** Swing a wing's plane out from along the back (0) to spread (1): it rolls out about the back's line
   * through the shoulder (standing up, then over and down to level) while turning in its own plane, so
   * the arm comes forward round the shoulder and the line from the shoulder back along the flank, where
   * the membrane meets the body, stays in the plane all the way. */
  const swingWing = ({ side, folded, back, rest }: Wing, swing: number, target: THREE.Quaternion) => {
    wingRoll.setFromAxisAngle(back, side * (Math.PI / 2 + WING_LEAN) * swing);
    wingTurn.setFromAxisAngle(wingUp, Math.PI / 2 * swing);
    target.copy(wingRoll).multiply(folded).multiply(wingTurn).multiply(wingLeft.identity().slerp(rest, swing));
  };
  const wingAxis = new THREE.Vector3();
  const WING_BEND = WING_FOLDED.fore - WING_FOLDED.upper, WING_UNBEND = WING_SPREAD.fore - WING_SPREAD.upper;
  /** Put a wing's bones, hinges and membranes where `pose` has them. */
  const layWing = ({ side, upper, fore, elbow, wrist, thumb, hand, palm, fingers, blades, fan, webs, flank }: Wing, pose: typeof wingPose) => {
    // how far the elbow is open: 0 folded … 1 spread
    const bend = THREE.MathUtils.clamp((WING_BEND - pose.fore + pose.upper) / (WING_BEND - WING_UNBEND), 0, 1);
    // closing, the parts slide apart into their layers before they come to lie over one another
    const out = side * (1 - THREE.MathUtils.smoothstep(bend, 0.4, 0.9));
    const ex = WING_BONES.upper * Math.cos(pose.upper), ey = WING_BONES.upper * Math.sin(pose.upper);
    const wx = ex + WING_BONES.fore * Math.cos(pose.fore), wy = ey + WING_BONES.fore * Math.sin(pose.fore);
    upper.rotation.z = pose.upper;
    upper.position.z = out * WING_LAYER.upper;
    fore.position.set(ex, ey, out * WING_LAYER.fore);
    fore.rotation.z = pose.fore;
    elbow.position.set(ex, ey, out * (WING_LAYER.fore + WING_LAYER.upper) / 2);
    wrist.position.set(wx, wy, out * (WING_LAYER.fingers[0] + WING_LAYER.fore) / 2);
    thumb.position.set(wx, wy, out * (WING_LAYER.fore + 0.17));
    thumb.rotation.z = pose.fore + WING_THUMB.folded + (WING_THUMB.spread - WING_THUMB.folded) * bend;
    // the hand (fingers II to IV and the membranes between) turns out of the plane about the last finger
    const last = pose.fingers[3];
    hand.position.set(wx, wy, 0);
    hand.quaternion.setFromAxisAngle(wingAxis.set(Math.cos(last), Math.sin(last), 0), pose.whip);
    // how far the fan is open, and how far down the palm the roots stand
    const fanned = THREE.MathUtils.clamp((pose.fingers[0] - pose.fingers[3] - WING_SHUT) / (WING_FANNED - WING_SHUT), 0, 1);
    const drop = 1 - THREE.MathUtils.smoothstep(fanned, 0, 0.6);
    for (let i = 0; i < 4; i++) {
      const finger = fingers[i], z = out * WING_LAYER.fingers[i] + side * WING_HAIR * (i - 1.5), root = -WING_KNUCKLE[i] * drop;
      if (i < 3) finger.position.set(0, root, z); else finger.position.set(wx, wy + root, z);
      finger.rotation.z = pose.fingers[i];
      // Equal and opposite turns keep the chord on the hand's hinge axis.
      const length = WING_BONES.fingers[i] / 3;
      let x = 0, y = 0;
      for (let k = 0; k < 3; k++) {
        const angle = (1 - k) * WING_CROWN.arch[i] * pose.arch;
        blades[i][k].position.set(x, y, 0);
        blades[i][k].rotation.z = angle;
        x += length * Math.cos(angle);
        y += length * Math.sin(angle);
        const knot = fan.knots[i][k].set(x, y, 0).applyQuaternion(finger.quaternion);
        knot.y += root;
        if (i < 3) knot.applyQuaternion(hand.quaternion);
      }
    }
    palm.scale.y = Math.max(drop, 0.01);
    palm.position.z = out * (WING_LAYER.fingers[0] - 0.04);
    fan.sew(wx, wy, ex, ey, out);
    // the membrane from the last finger in to the flank, and the one in front of the arm: where each
    // meets the body stays on the line back along the body from the shoulder, gathering in along it
    // as the wing comes down (worked in the plane before its own turn, x back along that line)
    const lx = wx + fan.knots[3][2].x, ly = wy + fan.knots[3][2].y, web = out * WING_LAYER.web, swung = pose.swing;
    const turn = Math.PI / 2 * swung, cos = Math.cos(turn), sin = Math.sin(turn);
    const bx = WING_FLANK.folded[0] - (WING_FLANK.spread[1] + WING_FLANK.folded[0]) * swung, by = WING_FLANK.folded[1] + (WING_FLANK.spread[0] - WING_FLANK.folded[1]) * swung;
    const cx = WING_NECK.folded[0] - (WING_NECK.spread[1] + WING_NECK.folded[0]) * swung, cy = WING_NECK.folded[1] + (WING_NECK.spread[0] - WING_NECK.folded[1]) * swung;
    const fx = bx * cos + by * sin, fy = by * cos - bx * sin, nx = cx * cos + cy * sin, ny = cy * cos - cx * sin;
    wingStretch(webs[0], ex, ey, web, lx, ly, fx, fy);
    wingStretch(webs[1], 0, 0, web, ex, ey, fx, fy);
    flank.set(fx, fy, web);
    wingStretch(webs[2], ex, ey, web, nx, ny, wx, wy);
    wingStretch(webs[3], 0, 0, web, nx, ny, ex, ey);
  };
  /** The pose of a wing on its way from folded (0) to spread (1): `extend` for the arm, `fan` for the fingers. */
  const reachWing = (extend: number, fan: number) => {
    wingPose.upper = WING_FOLDED.upper + (WING_SPREAD.upper - WING_FOLDED.upper) * extend;
    wingPose.fore = WING_FOLDED.fore + (WING_SPREAD.fore - WING_FOLDED.fore) * extend;
    for (let i = 0; i < 4; i++) wingPose.fingers[i] = WING_FOLDED.fingers[i] + (WING_SPREAD.fingers[i] - WING_FOLDED.fingers[i]) * fan;
    wingPose.whip = 0;
    wingPose.arch = 0;
  };
  const wings: Wing[] = [];
  for (const side of [-1, 1]) {
    const wing = joint(hull, 'dragon-wing', side * 2.45, CHEST.y + 1.6, CHEST.z + 0.8);
    // the ball the shoulder turns on, sunk in the chest's top edge
    place(wing, shared('wing-socket', () => new THREE.SphereGeometry(0.62, 24, 12)), mats.ball, 0, -0.12, 0);
    // the wing's plane. Folded: x back along the body, y up and leaning in toward the ridge, the pack
    // on edge along the back; spread: x out to the side, y forward, the membrane level
    const folded = wingBasis(new THREE.Vector3(side * WING_TOE, WING_PITCH, -1).normalize(), new THREE.Vector3(-side * Math.sin(WING_LEAN), Math.cos(WING_LEAN), 0));
    const spread = wingBasis(new THREE.Vector3(side, 0.06, 0).normalize(), new THREE.Vector3(0, 0, 1));
    const plane = new THREE.Group();
    plane.quaternion.copy(folded);
    wing.add(plane);
    const part = (name: string, parent: THREE.Object3D = plane) => {
      const group = new THREE.Group();
      group.name = `dragon-wing-${name}`;
      parent.add(group);
      return group;
    };
    const upper = part('arm'), fore = part('forearm'), elbow = part('elbow'), wrist = part('wrist'), thumb = part('thumb'), hand = part('hand');
    place(upper, wingSpar(WING_BONES.upper, 1.0, 0.8, 0.24), mats.stripe, 0, 0, 0);
    wingHinge(upper, 0.62, 0.7);
    place(fore, wingSpar(WING_BONES.fore, 0.84, 0.62, 0.2), mats.stripe, 0, 0, 0);
    wingHinge(elbow, 0.5, WING_LAYER.fore - WING_LAYER.upper + 0.32);
    wingHinge(wrist, 0.56, WING_LAYER.fore - WING_LAYER.fingers[0] + 0.2);
    place(thumb, wingClaw(1.05), mats.tip, 0.38, 0, 0);
    // the palm the fingers' roots slide down, folding
    const palm = place(hand, shared('wing-palm', () => facet(0.4, 0.05, WING_KNUCKLE[3] + 0.3, 0.02, 1, 0.7).rotateX(Math.PI / 2).translate(0, -WING_KNUCKLE[3] / 2 - 0.15, 0)), mats.joint, 0, 0, 0);
    // the fingers, each on its own knuckle at the wrist (folded, down the palm): II to IV in the hand,
    // V (which the hand turns about) in the plane; a slender yellow blade over a dark vane, a dark
    // clamp near each tip, a red claw on the longest
    const fan = wingFan(plane);
    const blades: THREE.Group[][] = [];
    const fingers = WING_BONES.fingers.map((length, i) => {
      const finger = part(`finger${i + 2}`, i < 3 ? hand : plane);
      const width = [0.4, 0.34, 0.33, 0.32][i];
      const links = [part('knuckle', finger), part('middle', finger), part('tip', finger)];
      const third = length / 3;
      blades.push(links);
      place(links[0], wingSpar(third, width * 1.12, width, .11), mats.stripe, 0, 0, 0);
      place(links[1], wingSpar(third, width, width * .81, .1), mats.stripe, 0, 0, 0);
      place(links[2], wingBlade(third, width * .81), mats.stripe, 0, 0, 0);
      place(links[0], wingVane(third, 0.48), mats.wingCWeb, 0, 0, 0);
      place(finger, shared('wing-knuckle', () => toCreasedNormals(new THREE.LatheGeometry([[0.002, -0.07], [0.15, -0.07], [0.2, -0.03], [0.2, 0.03], [0.15, 0.07],
        [0.002, 0.07]].map(([radius, height]) => new THREE.Vector2(radius, height)), 12).rotateX(Math.PI / 2), 0.6)), mats.joint, 0, 0, 0);
      block(links[2], mats.dark, 0.42, width * 0.36 + 0.12, 0.14, third * 0.4, 0, 0, 0.04);
      if (i === 1) place(links[2], wingClaw(1.1), mats.tip, third - 0.45, 0, 0);
      return finger;
    });
    const lastTip: [number, number] = [WING_WRIST[0] + WING_LAST[0], WING_WRIST[1] + WING_LAST[1]];
    const webs = [
      // The flexible wrist panel meets these two panels running in to the flank.
      wingWeb(plane, wingFrom(WING_ELBOW, lastTip), wingFrom(WING_ELBOW, WING_FLANK.spread), 0.46),
      wingWeb(plane, WING_ELBOW, WING_FLANK.spread),
      // in front of the arm: from the elbow out to the leading edge (the root of the necks to the wrist), and the shoulder's corner
      wingWeb(plane, wingFrom(WING_ELBOW, WING_NECK.spread), wingFrom(WING_ELBOW, WING_WRIST), 0.3),
      wingWeb(plane, WING_NECK.spread, WING_ELBOW),
    ];
    // yellow battens through the membrane hung on the arm, fanning from the shoulder (none next to the arm) and from the elbow
    wingRibs(webs[1], WING_ELBOW, WING_FLANK.spread, 0, 3, 1);
    wingRibs(webs[0], wingFrom(WING_ELBOW, lastTip), wingFrom(WING_ELBOW, WING_FLANK.spread), 0.46, 2);
    // the line the plane rolls out about, and what is left over to come out exactly spread
    const back = new THREE.Vector3(1, 0, 0).applyQuaternion(folded);
    const rest = new THREE.Quaternion();
    const entry: Wing = { wing, plane, upper, fore, elbow, wrist, thumb, hand, palm, fingers, blades, fan, webs, folded, spread, side, back, rest, flank: new THREE.Vector3() };
    const rolled = new THREE.Quaternion();
    swingWing(entry, 1, rolled);
    rest.copy(rolled.invert().multiply(spread));
    reachWing(0, 0);
    wingPose.swing = 0;
    layWing(entry, wingPose);
    wings.push(entry);
  }
  // each wing sewn to the body: a strip of membrane from its inner edge (the shoulder back to where the
  // trailing edge comes in) down to a seam along the top of the flank, over the chest and on over the
  // rump, stretched afresh every frame, so that no beat, turn or fold lifts the wing off the body
  const SEAM_STEPS = 12;
  const seams = wings.map(entry => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array((SEAM_STEPS + 1) * 6), 3));
    const index: number[] = [];
    for (let k = 0; k < SEAM_STEPS; k++) index.push(2 * k, 2 * k + 2, 2 * k + 1, 2 * k + 1, 2 * k + 2, 2 * k + 3);
    geometry.setIndex(index);
    const mesh = place(hull, geometry, mats.wingCWeb, 0, 0, 0);
    mesh.name = 'dragon-wing-seam';
    // the seam, from the shoulder back: just in from the chest's top edge, then the rump's upper corner (on
    // the rump, in its frame: it turns and pitches against the chest)
    const body = Array.from({ length: SEAM_STEPS + 1 }, (_, k) => {
      const z = entry.wing.position.z - 0.2 - 7.8 * k / SEAM_STEPS;
      if (z > -1.1) return { onRump: false, at: new THREE.Vector3(entry.side * (CHEST.w / 2 * chestAt(z) - 0.4), chestTop(z) - 0.12, z) };
      const t = rumpZ(z - rear.position.z), top = rumpTop(t), bottom = rumpBottom(t);
      return { onRump: true, at: new THREE.Vector3(entry.side * 0.68 * rumpWidth(t) * rumpSwell(t, 0.707, 0.707),
        (top + bottom) / 2 + 0.68 * (top - bottom) / 2, z - rear.position.z) };
    });
    return { entry, mesh, body };
  });
  const seamAt = new THREE.Vector3(), seamMatrix = new THREE.Matrix4();
  /** Stretch the seams to where the wings and the rump are now. */
  const sewWings = () => {
    rear.updateMatrix();
    for (const { entry, mesh, body } of seams) {
      entry.wing.updateMatrix();
      entry.plane.updateMatrix();
      seamMatrix.multiplyMatrices(entry.wing.matrix, entry.plane.matrix);
      const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let k = 0; k <= SEAM_STEPS; k++) {
        const share = k / SEAM_STEPS;
        seamAt.set(entry.flank.x * share, entry.flank.y * share, entry.flank.z).applyMatrix4(seamMatrix);
        position.setXYZ(2 * k, seamAt.x, seamAt.y, seamAt.z);
        seamAt.copy(body[k].at);
        if (body[k].onRump) seamAt.applyMatrix4(rear.matrix);
        position.setXYZ(2 * k + 1, seamAt.x, seamAt.y, seamAt.z);
      }
      position.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
    }
  };
  sewWings();

  // ── three necks off the chest, each a chain of plated cups on ribbed ball joints, a wedge head on the end
  const neckRoot = joint(hull, 'dragon-neck-root', 0, CHEST.y + 0.6, CHEST.z + CHEST.d / 2 - 0.6);
  // the yoke they leave the chest by: a dark housing across its top front edge, a yellow rim and a hub on either end
  {
    const YOKE = { y: 0.1, z: 0.05, radius: 0.86, half: 2.0 };
    const across = (from: number, to: number, from0: number, to0 = from0) =>
      lathe([[from, from0], [to, to0]], 12).rotateY(Math.PI / 2).translate(0, YOKE.y, YOKE.z);
    place(neckRoot, fuseParts([across(-YOKE.half + 0.06, YOKE.half - 0.06, YOKE.radius),
      ...[-1, 1].map(side => across(side * YOKE.half - 0.07, side * YOKE.half + 0.07, YOKE.radius * (side < 0 ? 0.82 : 1), YOKE.radius * (side < 0 ? 1 : 0.82)))]),
    mats.dark, 0, 0, 0);
    place(neckRoot, fuseParts([-1, 1].map(side => across(side * (YOKE.half - 0.2) - 0.04, side * (YOKE.half - 0.2) + 0.04, YOKE.radius * 1.035))), mats.stripe, 0, 0, 0);
    place(neckRoot, fuseParts([-1, 1].map(side => across(side * (YOKE.half + 0.05) - 0.07, side * (YOKE.half + 0.05) + 0.07, YOKE.radius * 0.5))), mats.joint, 0, 0, 0);
  }
  /** Each neck plate closes in toward its front like a cup, the ribbed ball of the next joint in its mouth. */
  const NECK_TAPER = 0.8, NECK_PLATE = NECK_LENGTH * 0.92, NECK_MID = NECK_LENGTH * 0.52, NECK_MEAN = (1 + NECK_TAPER) / 2;
  const neckParts = Array.from({ length: NECK_SEGMENTS }, (_, i) => {
    const r = 0.95 - i * 0.048;
    const lean = Math.atan(r * 1.04 * (1 - NECK_TAPER) / NECK_PLATE);
    const onFlank = (geometry: THREE.BufferGeometry, side: number, out: number) =>
      laid(geometry, side * (r * 1.04 * NECK_MEAN + out), 0, NECK_MID, 0, -side * lean, 0);
    /** how much of the plate's section is left at `z` */
    const left = (z: number) => 1 + (NECK_TAPER - 1) * ((z - NECK_MID) / NECK_PLATE + 0.5);
    const tile = (thick: number, bevel: number, up: number) => tileOn(z => r * 0.6 * left(z), z => r * 0.885 * left(z),
      NECK_MID - NECK_LENGTH * 0.36, NECK_MID + NECK_LENGTH * 0.36, 0.05, thick, bevel, up);
    // the light one beneath curved across, round the plate's underside and on up its chamfers
    const chamfer = Math.min(0.3, r * 0.3), reach = r * 1.04 * 0.84 * NECK_MEAN;
    const underSkin = (u: number, v: number) => new THREE.Vector3(u, 0.05 - r * 0.885 * left(v) + hinge(Math.abs(u) - (r * 1.04 - chamfer) * left(v), 0.22), v);
    return {
      r,
      // a thick yellow tile on the plate's top, a thin light one beneath
      tile: tile(r * 0.2, 0.06, 1),
      under: armourPlate(-reach, reach, () => [NECK_MID - NECK_LENGTH * 0.36, NECK_MID + NECK_LENGTH * 0.36], underSkin, new THREE.Vector3(0, -1, 0),
        0.07, 0.035, 0.03, undefined, 24, 6).geometry,
      // the joint: a ribbed ball about the pivot, behind it a telescoping sleeve reaching back into the plate behind
      // (it covers the gap as the joint bends); with it the bezels of the glow slits
      collar: fuseParts([lathe([[-1.12, r * 0.19], [-0.97, r * 0.19], [-0.97, r * 0.29], [-0.82, r * 0.29], [-0.82, r * 0.39], [-0.67, r * 0.39],
        ...ribbedBall(r * 0.8, -50, 10, 10)], 10).translate(0, 0.05, 0),
      ...[-1, 1].map(side => onFlank(slab(0.07, 0.3, 0.74), side, -0.005))]),
      glow: fuseParts([-1, 1].map(side => onFlank(slab(0.08, 0.11, 0.5), side, 0.01))),
    };
  });
  const headAt = (z: number) => {
    const t = THREE.MathUtils.clamp((z - HEAD.back) / HEAD.length, 0, 1);
    return { half: HEAD.width / 2 * wedgeTaper(t, HEAD.holdWidth, HEAD.frontWidth),
      top: HEAD.floor + HEAD.height * wedgeTaper(t, HEAD.holdTop, HEAD.frontHeight) };
  };
  const JAW = { back: -0.3, front: 2.25, height: 0.42, width: 1.3, chin: 0.5, holdChin: 0.3 };
  const jawHold = THREE.MathUtils.clamp((HEAD.back + HEAD.length * HEAD.holdWidth - JAW.back) / (JAW.front - JAW.back), 0, 1);
  const jawFront = headAt(JAW.front).half * 2 / HEAD.width;
  const jawGeometry = wedge(JAW.width, JAW.height, JAW.front - JAW.back, 0.14, jawFront, JAW.chin, jawHold, JAW.holdChin).rotateZ(Math.PI);
  /** half the jaw's width at `z` along the head */
  const jawHalf = (z: number) => JAW.width / 2 * wedgeTaper(THREE.MathUtils.clamp((z - JAW.back) / (JAW.front - JAW.back), 0, 1), jawHold, jawFront);
  const JAW_HINGE = JAW.back + 0.15;
  const crease = HEAD.back + HEAD.length * HEAD.holdTop;
  /** how steeply the snout falls from the crown to the nose (rad) */
  const snout = Math.atan(HEAD.height * (1 - HEAD.frontHeight) / ((1 - HEAD.holdTop) * HEAD.length));
  /** how sharply its flanks close in toward the nose (rad) */
  const nose = Math.atan(HEAD.width / 2 * (1 - HEAD.frontWidth) / ((1 - HEAD.holdWidth) * HEAD.length));
  // the head's armour: the wedge, a cheek guard hung on either side of the brain case
  const skull = wedge(HEAD.width, HEAD.height, HEAD.length, 0.3, HEAD.frontWidth, HEAD.frontHeight, HEAD.holdWidth, HEAD.holdTop)
    .translate(0, HEAD.floor + HEAD.height / 2, HEAD.back + HEAD.length / 2);
  const sockets = beastEyes(skull, 1, 0.14, 0.8);
  const headGeometry = fuseParts([
    sockets.shell,
    ...[-1, 1].map(flank => laid(facet(0.16, 0.66, 1.05, 0.12, 1, 0.55), flank * (HEAD.width / 2 + 0.02), -0.16, 0.1)),
  ]);
  // its yellow: a plate over the crown, a narrow one down the ridge of the snout, a brow slanting down over each eye, a line along each cheek guard
  const headTrim = fuseParts([
    laid(facet(1.2, 0.09, 1.06, 0.06, 1, 0.7), 0, headAt(0).top + 0.03, (crease + HEAD.back) / 2 + 0.05),
    tileOn(z => 0.22 - 0.1 * (z - 0.92) / 1.2, z => headAt(z).top, 0.92, 2.12, 0, 0.08, 0.035),
    ...[-1, 1].flatMap(flank => [
      laid(facet(0.42, 0.09, 1.1, 0.04, 1, 0.6), flank * 0.8, 0.5, 1.02, 0.33, -flank * 0.2, -flank * 0.78),
      laid(slab(0.06, 0.12, 0.62), flank * (HEAD.width / 2 + 0.105), 0.02, 0.02, 0.12),
    ]),
  ]);
  // Both liners taper inside the teeth. Stepped chevrons echo the neck
  // armour, with a narrow channel running back to the hot throat.
  const liner = (upper: boolean) => {
    const parts: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 6; i++) {
      const z = .59 + .255 * i, span = jawHalf(z) * (upper ? .94 : .66);
      const y = upper ? HEAD.floor - .011 : .025;
      const rise = (upper ? -1 : 1) * (.066 - .006 * i);
      const depth = upper ? z : z - JAW_HINGE;
      for (const side of [-1, 1]) {
        parts.push(laid(facet(span, .102, .245, .037, 1, .84), side * span * .51, y, depth,
          -.08, side * .24, -side * rise / span));
      }
    }
    return fuseParts(parts);
  };
  const jawLiner = liner(false);
  // A pleated cuff fills the hinge even at full roar. Its height follows
  // the gape, while the aperture stays on the centreline of the breath.
  const cuff = fuseParts([
    skinOver([ringLoop(12, .59, .42, -.14), ringLoop(12, .635, .68, .47),
      ringLoop(12, .55, .91, .81), ringLoop(12, .49, .78, .87)], .31),
    ...[.31, .49, .67].map((z, i) => new THREE.TorusGeometry(.61 - i * .016, .055, 5, 12)
      .scale(1, 1 + .21 * i, 1).translate(0, 0, z)),
    new THREE.TorusGeometry(.35, .074, 6, 12).scale(1, 1.76, 1).translate(0, 0, .91),
  ]);
  const rim = fuseParts([new THREE.TorusGeometry(.43, .029, 5, 12).scale(1, 1.65, 1).translate(0, 0, .89),
    ...Array.from({ length: 10 }, (_, i) => {
      const a = i * Math.PI / 5;
      return laid(facet(.105, .055, .061, .016), .35 * Math.cos(a), .61 * Math.sin(a), .973, 0, 0, a);
    })]);
  // The hot inner ring surrounds a recessed white-orange core. Vertex
  // colours keep the falloff in the sculpture, independent of bloom.
  const furnace = lathe([[.866, .32], [.894, .299], [.91, .253], [.885, .203],
    [.901, .165], [.921, .097], [.93, .052]], 12, .32).scale(1, 1.72, 1);
  const coords = furnace.getAttribute('position'), heat: number[] = [];
  for (let i = 0; i < coords.count; i++) {
    const r = Math.hypot(coords.getX(i), coords.getY(i) / 1.72);
    const hot = 1 - THREE.MathUtils.smoothstep(r, .05, .204);
    const ring = Math.max(0, 1 - Math.abs(r - .253) / .046);
    heat.push(.54 + 5.2 * hot + 2.45 * ring, .016 + 1.63 * hot * hot + .26 * ring, .003 + .24 * hot ** 3);
  }
  furnace.setAttribute('color', new THREE.Float32BufferAttribute(heat, 3));
  // its black: the ribbed ruff the neck enters by, a nostril slit low in either side of the snout, the drums of the jaw's hinge
  const headDark = fuseParts([
    sockets.frame, liner(true),
    lathe([[-0.86, 0.5], [-0.78, 0.62], [-0.68, 0.55], [-0.58, 0.68], [-0.47, 0.6], [-0.3, 0.6]], 10, 0.5, 1.15).translate(0, 0.02, 0),
    ...[-1, 1].flatMap(flank => [
      laid(slab(0.05, 0.075, 0.34), flank * headAt(2.08).half, -0.17, 2.08, snout / 2, -flank * nose, 0),
      lathe([[-0.22, 0.2], [0.22, 0.2]], 8).rotateY(Math.PI / 2).translate(flank * 0.86, HEAD.floor - 0.03, JAW_HINGE),
    ]),
  ]);
  /** Rooted, swept teeth with a broad shoulder and a hooked point. */
  const tooth = (tall: number, radius: number, down: boolean) => {
    const spike = skinOver([[0, .94, 0], [.28, 1, 0], [.64, .62, -.16], [1, .063, -.72]]
      .map(([depth, size, back]) => ringLoop(5, radius * size, radius * size, (depth - .5) * tall)
        .map(p => { p.y += back * radius; return p; })), .3).rotateX(Math.PI / 2);
    return down ? spike : spike.rotateZ(Math.PI);
  };
  // its steel: a row of teeth along each side of the upper jaw, lying over the lower one's flanks, two fangs
  // at the nose; and the lower jaw's own row, inside the mouth, with the pins of its hinge (on the jaw: on the
  // head they would widen its steel's box, which a dead head rests on)
  const upperTeeth: THREE.BufferGeometry[] = [], lowerTeeth: THREE.BufferGeometry[] = [];
  for (const flank of [-1, 1]) {
    for (let k = 0; k < 8; k++) {
      const z = .89 + k * .19, tall = [.245, .235, .26, .225, .27, .23, .365, .23][k];
      upperTeeth.push(laid(tooth(tall, .094 - .003 * k, true), flank * (jawHalf(z) + .064), HEAD.floor + .09 - tall / 2, z));
      if (k < 7) lowerTeeth.push(laid(tooth(.197, .073, false), flank * (jawHalf(z + .09) - .096), .068, z + .09 - JAW_HINGE));
    }
    upperTeeth.push(laid(tooth(.376, .098, true), flank * .208, HEAD.floor + .105 - .188, 2.367));
    lowerTeeth.push(lathe([[-0.04, 0.09], [0.04, 0.09]], 6).rotateY(Math.PI / 2).translate(flank * 1.1, -0.02, 0));
  }
  const headSteel = fuseParts(upperTeeth), jawSteel = fuseParts(lowerTeeth);
  /** The horns, a pair on each crown, built as a machine: hexagonal sleeves standing on edge, a ridge along the
   * top, each sleeve narrowing along it and the next coming out of a dark collar; a socket at the foot, a red
   * point. Each in an S seen from the side: back off the brow at about the snout's
   * own slope, so the head runs on into it, up behind the head, then level, the point aimed back; and an S seen
   * from ahead: up, out, the point turned back in. One geometry for each material, both horns in it, in the
   * head's frame. */
  const HORN_LINE = [[0, -0.13, 0.16], [0, 0, 0], [0.02, 0.2, -0.45], [0.06, 0.45, -0.88], [0.16, 0.8, -1.22],
    [0.32, 1.15, -1.5], [0.48, 1.42, -1.82], [0.58, 1.6, -2.2], [0.6, 1.7, -2.62], [0.56, 1.72, -3.0]];
  /** the section: a hexagon on edge, counter-clockwise seen from the point (x to the right, y up) */
  const HORN_SECTION = [[0, 1], [-0.78, 0.45], [-0.78, -0.45], [0, -0.9], [0.78, -0.45], [0.78, 0.45]];
  const hornParts = (material: 'sleeve' | 'collar' | 'point') => shared(`horn-${material}`, () => {
    const parts: THREE.BufferGeometry[] = [];
    for (const flank of [-1, 1]) {
      const line = new THREE.CatmullRomCurve3(HORN_LINE.map(([x, y, z]) =>
        new THREE.Vector3(flank * (0.5 + x), headAt(0).top - 0.02 + y, 0.6 + z)));
      /** the section round the line at `u` (0 foot … 1 point), `scale` times the horn's thickness there */
      const loopAt = (u: number, scale: number, section = HORN_SECTION) => {
        const at = line.getPointAt(u), along = line.getTangentAt(u);
        // to the right seen from the point (the horn runs back), and up
        const right = new THREE.Vector3(-1, 0, 0).addScaledVector(along, along.x).normalize(), over = along.clone().cross(right);
        const radius = (0.02 + 0.2 * (1 - u) ** 0.8) * scale;
        return section.map(([a, b]) => at.clone().addScaledVector(right, a * radius).addScaledVector(over, b * radius));
      };
      /** a piece from `u0` to `u1`, its thickness going from `scale0` to `scale1` times the horn's */
      const piece = (u0: number, u1: number, scale0: number, scale1: number, section = HORN_SECTION) => {
        const steps = Math.max(2, Math.ceil((u1 - u0) / 0.025));
        return Array.from({ length: steps + 1 }, (_, k) => loopAt(u0 + (u1 - u0) * k / steps, scale0 + (scale1 - scale0) * k / steps, section));
      };
      /** a short dark band round the line about `u`, its edges chamfered */
      const band = (u: number, length: number, scale: number) =>
        [loopAt(u - length / 2, scale * 0.9), loopAt(u - length / 2 + 0.008, scale), loopAt(u + length / 2 - 0.008, scale), loopAt(u + length / 2, scale * 0.9)];
      const sleeves = [[0.06, 0.38], [0.37, 0.69], [0.68, 0.87]];
      if (material === 'sleeve') for (const [u0, u1] of sleeves) parts.push(skinOver(piece(u0, u1, 1.12, 0.98), 0.3));
      if (material === 'collar') {
        parts.push(skinOver(band(0.05, 0.08, 1.45), 0.3));
        for (const u of [0.375, 0.685]) parts.push(skinOver(band(u, 0.04, 1.24), 0.3));
        parts.push(skinOver(band(0.87, 0.025, 1.12), 0.3));
      }
      if (material === 'point') parts.push(skinOver([loopAt(0.865, 0.95), loopAt(0.92, 0.86), loopAt(0.97, 0.52), loopAt(1, 0.12)], 0.3));
    }
    return mergeGeometries(parts);
  });
  const heads = [-1, 0, 1].map(side => {
    const base = joint(neckRoot, 'dragon-neck', side * 1.15, side === 0 ? 0.25 : 0, side === 0 ? 0.15 : -0.1);
    // the outer necks splay to their own side (+x is the dragon's left)
    base.rotation.y = side * 0.42;
    const segments: THREE.Group[] = [];
    let parent: THREE.Group = base;
    for (let i = 0; i < NECK_SEGMENTS; i++) {
      const segment = joint(parent, 'dragon-neck-segment', 0, 0, i === 0 ? 0 : NECK_LENGTH);
      segment.rotation.x = NECK_REST[i];
      const { r, tile, under, collar, glow } = neckParts[i];
      place(segment, collar, mats.joint, 0, 0, 0);
      block(segment, mats.armor, r * 2.08, r * 1.77, NECK_PLATE, 0, 0.05, NECK_MID, Math.min(0.3, r * 0.3), 1, NECK_TAPER);
      // the yellow tile on top and the light one beneath, a glow slit in either flank
      place(segment, tile, mats.stripe, 0, 0, 0);
      place(segment, under, mats.panel, 0, 0, 0);
      place(segment, glow, mats.glow, 0, 0, 0);
      segments.push(segment);
      parent = segment;
    }
    const pivot = joint(parent, 'dragon-head', 0, 0.1, NECK_LENGTH + 0.2);
    const head = joint(pivot, 'dragon-skull', 0, 0, 0);
    place(head, headGeometry, mats.armor, 0, 0, 0);
    place(head, headTrim, mats.stripe, 0, 0, 0);
    place(head, headDark, mats.joint, 0, 0, 0);
    place(head, headSteel, mats.steel, 0, 0, 0);
    place(head, hornParts('sleeve'), mats.armor, 0, 0, 0);
    place(head, hornParts('collar'), mats.joint, 0, 0, 0);
    place(head, hornParts('point'), mats.tip, 0, 0, 0);
    const lamps: ReturnType<typeof headlampBeam>[] = [];
    place(head, sockets.glass, mats.eye, 0, 0, 0);
    for (const lamp of sockets.lamps) {
      const beam = headlampBeam(8);
      beam.name = 'dragon-eye-headlight';
      beam.position.copy(lamp);
      beam.scale.setScalar(0.001);
      head.add(beam);
      lamps.push(beam);
    }
    const jaw = joint(head, 'dragon-jaw', 0, HEAD.floor - 0.01, JAW.back + 0.15);
    place(jaw, jawGeometry, mats.panel, 0, 0.01 - JAW.height / 2, (JAW.back + JAW.front) / 2 - jaw.position.z);
    place(jaw, jawSteel, mats.steel, 0, 0, 0);
    place(jaw, jawLiner, mats.joint, 0, 0, 0);
    const gullet = joint(pivot, 'dragon-gullet', 0, jaw.position.y, JAW_HINGE);
    place(gullet, cuff, mats.joint, 0, 0, 0);
    place(gullet, rim, mats.steel, 0, 0, 0);
    place(gullet, furnace, mats.throat, 0, 0, 0);
    const mouth = joint(pivot, 'dragon-mouth', 0, HEAD.floor - 0.05, HEAD.back + HEAD.length + 0.1);
    const throat = joint(pivot, 'dragon-throat', 0, mouth.position.y, JAW_HINGE + 0.72);
    function setJaw(angle: number) {
      jaw.rotation.x = angle;
      // Share the gape around the line from throat to lips. Keep the
      // hinge planted as the upper teeth lift and the lower row drops.
      head.rotation.x = Math.min(0, 0.02 - angle * 0.5);
      head.position.copy(jaw.position).applyQuaternion(head.quaternion).negate().add(jaw.position);
      gullet.rotation.x = head.rotation.x + .5 * angle;
      gullet.scale.y = Math.max(.035, Math.tan(.5 * angle));
    }
    setJaw(0);
    return { base, segments, head: pivot, skull: head, jaw, mouth, throat, setJaw, side, lamps, lampRange: 0 };
  });

  // ── tail: ten tapering plates on ribbed ball joints, a red spearhead at the tip
  const tail: THREE.Group[] = [];
  {
    /** how much a tail plate closes in toward its back end */
    const TAIL_TAPER = 0.88, TAIL_MEAN = (1 + TAIL_TAPER) / 2;
    let parent = rear;
    let previous = 0;
    for (let i = 0; i < TAIL_SEGMENTS; i++) {
      const length = 2.0 - i * 0.107, width = 2.7 - i * 0.187, height = 2.3 - i * 0.16;
      const segment = joint(parent, 'dragon-tail', 0, i === 0 ? -0.2 : 0, i === 0 ? REAR.z - REAR.d / 2 + 0.2 : -previous);
      segment.rotation.x = TAIL_REST[i];
      const span = length * 0.86, mid = -length * 0.56;
      const lean = Math.atan(width / 2 * (1 - TAIL_TAPER) / span);
      const onFlank = (geometry: THREE.BufferGeometry, side: number, out: number) =>
        laid(geometry, side * (width / 2 * TAIL_MEAN + out), 0, mid, 0, side * lean, 0);
      /** how much of the plate's section is left at `z` */
      const left = (z: number) => TAIL_TAPER + (1 - TAIL_TAPER) * ((z - mid) / span + 0.5);
      const slit = 0.07 + height * 0.02;
      // the joint: a ribbed ball about the pivot, filling the gap between the plates however they turn; with it the bezels of the glow slits
      place(segment, fuseParts([lathe(ribbedBall(height * 0.43, -50, 30, 10), 10, 0.5, width / height).translate(0, 0.03, 0),
        ...[-1, 1].map(side => onFlank(slab(0.07, slit + 0.07 + height * 0.05, length * 0.5 + 0.2), side, -0.005))]), mats.joint, 0, 0, 0);
      block(segment, mats.armor, width, height, span, 0, 0.03, mid, Math.min(0.32, height * 0.3), TAIL_TAPER, 1);
      // a thick yellow tile on top and a thin light one beneath; a glow slit in either flank
      place(segment, tileOn(z => width * 0.25 * left(z), z => height / 2 * left(z), mid - length * 0.32, mid + length * 0.32, 0.03, 0.07 + height * 0.05, 0.06), mats.stripe, 0, 0, 0);
      // (the light one curved across, round the plate's underside and on up its chamfers)
      {
        const chamfer = Math.min(0.32, height * 0.3);
        const skin = (u: number, v: number) => new THREE.Vector3(u, 0.03 - height / 2 * left(v) + hinge(Math.abs(u) - (width / 2 - chamfer) * left(v), 0.25), v);
        const reach = width * 0.42 * TAIL_MEAN;
        place(segment, armourPlate(-reach, reach, () => [mid - length * 0.33, mid + length * 0.33], skin, new THREE.Vector3(0, -1, 0),
          0.07, 0.035, 0.03, undefined, 24, 6).geometry, mats.panel, 0, 0, 0);
      }
      place(segment, fuseParts([-1, 1].map(side => onFlank(slab(0.08, slit, length * 0.5), side, 0.01))), mats.glow, 0, 0, 0);
      segment.userData.tailReach = length * 0.98;
      segment.userData.tailUnder = height / 2 - 0.03;
      tail.push(segment);
      parent = segment;
      previous = length;
    }
    const spear = joint(parent, 'dragon-tail-tip', 0, 0, -previous);
    // a ribbed dark socket, in it the red crystal: flared wide just behind the socket, from there one long point; six-sided and flat, an edge to either side
    place(spear, lathe([[-0.78, 0.26], [-0.62, 0.37], [-0.5, 0.31], [-0.34, 0.42], [-0.22, 0.36], [-0.04, 0.47], [0.14, 0.4]], 8, 0.5, 1.15), mats.dark, 0, 0, 0);
    place(spear, skinOver([ringLoop(6, 0.015, 0.015, -3.15, 0), ringLoop(6, 0.5, 0.29, -1.75, 0), ringLoop(6, 0.62, 0.35, -1.25, 0), ringLoop(6, 0.24, 0.18, -0.62, 0)], 0.2), mats.tip, 0, 0, 0);
  }

  // ── legs: armoured bones on round hinge hubs, chrome pistons across the joints, heavy clawed feet; the
  // elbows point back, the knees forward, the feet under the body (not splayed like the lizard's). A bone
  // is built in its own frame: y down along it from its upper joint (0) to its lower one (its length), z its
  // front, x across the hinge; both its ends are round about their joints, so they meet tidily at any angle,
  // each bone's lower end a fork round the narrower top of the next.
  type Pieces = Record<'armor' | 'panel' | 'stripe' | 'joint' | 'dark' | 'steel', THREE.BufferGeometry[]>;
  const assembled = new Map<string, [keyof Pieces, THREE.BufferGeometry][]>();
  /** A rigid part from its pieces: each material's merged into one mesh (made once: `key` names it). */
  const assemble = (parent: THREE.Object3D, key: string, make: (into: Pieces) => void) => {
    let parts = assembled.get(key);
    if (!parts) {
      const into: Pieces = { armor: [], panel: [], stripe: [], joint: [], dark: [], steel: [] };
      make(into);
      parts = (Object.keys(into) as (keyof Pieces)[]).filter(name => into[name].length)
        .map(name => [name, mergeGeometries(into[name].map(geometry => pieceAt(geometry)))] as [keyof Pieces, THREE.BufferGeometry]);
      assembled.set(key, parts);
    }
    for (const [name, geometry] of parts) place(parent, geometry, mats[name], 0, 0, 0);
  };
  /** An outline of (z, y) points extruded across x, `width` wide, its edges chamfered `bevel` in from the outline. */
  const extruded = (outline: number[][], width: number, bevel: number) => {
    const shape = new THREE.Shape();
    shape.moveTo(outline[0][0], outline[0][1]);
    for (const [z, y] of outline.slice(1)) shape.lineTo(z, y);
    shape.closePath();
    const depth = Math.max(0.01, width - 2 * bevel);
    return toCreasedNormals(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel,
      bevelOffset: -bevel, bevelSegments: 1, curveSegments: 1 }).translate(0, 0, -depth / 2).rotateY(-Math.PI / 2).deleteAttribute('normal'), 0.5);
  };
  /** (z, y) points round a joint at (0, y), `r` out, from angle `from` to `to` (0 the front, π/2 toward +y) */
  const arcRound = (y: number, r: number, from: number, to: number, n: number) =>
    Array.from({ length: n + 1 }, (_, i) => { const a = from + (to - from) * i / n; return [Math.cos(a) * r, y + Math.sin(a) * r]; });
  /** narrowed across x as a bone tapers: `wide` at its top (y 0), `narrow` at `length` down */
  const taper = (geometry: THREE.BufferGeometry, wide: number, narrow: number, length: number) => {
    const position = geometry.getAttribute('position');
    for (let i = 0; i < position.count; i++) {
      position.setX(i, position.getX(i) * THREE.MathUtils.lerp(1, narrow / wide, THREE.MathUtils.clamp(position.getY(i) / length, 0, 1)));
    }
    return toCreasedNormals(geometry.deleteAttribute('normal'), 0.5);
  };
  /** A hinge hub across a bone at (0, y, 0): a disc each side `half` out, `r` round, a thin yellow ring on
   * its face and a dark cap with a steel pin in the middle (`disc`, `ring`: without those). */
  const hingeHub = (into: Pieces, y: number, r: number, half: number, disc = true, ring = true) => {
    for (const s of [-1, 1]) {
      if (disc) into.armor.push(pieceAt(shared(`hub-disc|${r}|${s}`, () => spun([[0, -0.1], [r, -0.1], [r, 0.04], [0.94 * r, 0.1], [0, 0.1]], s, 28)), s * half, y, 0));
      if (ring) into.stripe.push(pieceAt(shared(`hub-ring|${r}|${s}`, () => spun([[0.6 * r, 0.07], [0.79 * r, 0.07], [0.79 * r, 0.13],
        [0.6 * r, 0.13], [0.6 * r, 0.07]], s, 28)), s * half, y, 0));
      into.joint.push(pieceAt(shared(`hub-cap|${r}|${s}`, () => spun([[0, 0.07], [0.52 * r, 0.07], [0.52 * r, 0.14], [0.42 * r, 0.19], [0, 0.19]], s, 24)), s * half, y, 0));
      into.steel.push(pieceAt(shared(`hub-pin|${r}|${s}`, () => spun([[0, 0.14], [0.16 * r, 0.14], [0.16 * r, 0.25], [0.1 * r, 0.28], [0, 0.28]], s, 12)), s * half, y, 0));
    }
  };
  /** A bone: its outline (round ends `top` and `end` out, the back and front edges from the top down), `wide`
   * across at its top narrowing to `narrow`, plates of armour on both its flanks, a hinge hub `hub` round at its
   * lower end. */
  type Bone = { length: number; top: number; end: number; back: number[][]; front: number[][]; wide: number; narrow: number;
    plates: [keyof Pieces, number[][]][]; hub: number };
  const boneParts = (into: Pieces, bone: Bone) => {
    const { length, top, end, wide, narrow } = bone;
    into.armor.push(taper(extruded([...arcRound(0, top, 0, -Math.PI, 16), ...bone.back, ...arcRound(length, end, Math.PI, 0, 12),
      ...[...bone.front].reverse()], wide, Math.min(0.2, wide * 0.13)), wide, narrow, length));
    for (const [material, outline] of bone.plates) {
      const plate = extruded(outline, 0.08, 0.03);
      for (const s of [-1, 1]) into[material].push(taper(pieceAt(plate, s * (wide / 2 + 0.02)), wide, narrow, length));
    }
    hingeHub(into, length, bone.hub, narrow / 2 + 0.07);
  };
  /** A lug for a piston's pin at (0, y, z) on a bone: two cheeks either side of the eye standing off it, the pin across. */
  const pinLug = (into: Pieces, y: number, z: number, out: number, eye: number) => {
    for (const s of [-1, 1]) into.joint.push(pieceAt(facet(0.09, eye * 2.1, out + eye, 0.03), s * (eye * 0.95 + 0.05), y, z - Math.sign(z) * (out - eye) / 2));
    into.steel.push(pieceAt(new THREE.CylinderGeometry(eye * 0.42, eye * 0.42, eye * 2.3, 12).rotateZ(Math.PI / 2), 0, y, z));
  };
  /** A claw from its root at (0, 0, 0) forward along z: a cone `r` round at the root, `length` long, its
   * axis bent down through `bend` (rad) to the point; a little narrower across than deep. */
  const talon = (length: number, r: number, bend: number) => shared(`talon|${length}|${r}|${bend}`, () => {
    const geometry = new THREE.CylinderGeometry(0.015, r, length, 12, 8).rotateX(Math.PI / 2).translate(0, 0, length / 2);
    const position = geometry.getAttribute('position'), radius = length / bend;
    for (let i = 0; i < position.count; i++) {
      const a = position.getZ(i) / radius, lift = position.getY(i);
      position.setXYZ(i, position.getX(i) * 0.8, -radius * (1 - Math.cos(a)) + lift * Math.cos(a), radius * Math.sin(a) + lift * Math.sin(a));
    }
    return toCreasedNormals(geometry.deleteAttribute('normal').deleteAttribute('uv'), 0.9);
  });
  /** A piston's sleeve: from its eye on the pin (0) along y, `length` long, `r` round; and its rod, from its own eye. */
  const pistonSleeve = (into: Pieces, length: number, r: number) => {
    into.panel.push(pieceAt(new THREE.CylinderGeometry(r, r, length - 0.16, 18), 0, 0.08 + (length - 0.16) / 2, 0));
    into.joint.push(pieceAt(new THREE.CylinderGeometry(r * 1.2, r * 1.2, 0.14, 18), 0, length - 0.07, 0));
    into.joint.push(pieceAt(new THREE.CylinderGeometry(r * 1.12, r * 1.12, 0.1, 18), 0, 0.3, 0));
    into.joint.push(pieceAt(new THREE.CylinderGeometry(r * 0.9, r * 0.9, r * 1.9, 16).rotateZ(Math.PI / 2), 0, 0, 0));
  };
  const pistonRod = (into: Pieces, length: number, r: number) => {
    into.steel.push(pieceAt(new THREE.CylinderGeometry(r, r, length, 12), 0, length / 2, 0));
    into.steel.push(pieceAt(new THREE.CylinderGeometry(r * 1.6, r * 1.6, r * 3.4, 14).rotateZ(Math.PI / 2), 0, 0, 0));
  };
  /** A heavy foot (`k` its size) on its sole under the ankle, toes forward: a dark pad on a black sole, a grey
   * cap over the heel, three thick toes with long silver claws hooked down to their points, a spur behind, and
   * a tongue rising to the ankle's hinge `ankle` up, inside the fork of the shin. */
  const footParts = (into: Pieces, k: number, ankle: number) => {
    // The heel guard flares around the saddle and tucks in above the spur.
    into.joint.push(footPlate([[-1.2, 0.34, 0, 0.18], [-0.88, 0.73, 0, 0.2], [-0.46, 0.86, 0, 0.2],
      [0.55, 0.88, 0, 0.2], [1.04, 0.7, 0, 0.2]], 0.05).scale(k, k, k));
    into.dark.push(footPlate([[-1.14, 0.35, 0.19, 0.56], [-0.91, 0.66, 0.16, 0.88], [-0.52, 0.8, 0.16, 0.82],
      [-0.36, 0.8, 0.16, 0.5], [0.36, 0.8, 0.16, 0.5], [0.52, 0.77, 0.16, 0.62], [0.7, 0.68, 0.16, 0.52]], 0.1).scale(k, k, k));
    into.panel.push(footPlate([[-1.2, 0.33, 0.46, 0.6], [-0.99, 0.62, 0.61, 0.94],
      [-0.76, 0.74, 0.76, 0.97], [-0.44, 0.54, 0.74, 0.88]], 0.05).scale(k, k, k));
    const at = (points: number[][]) => points.map(([z, y]) => [z * k, y * k]);
    // three thick toes, each of two joints with a grey cap over its knuckle, a long claw off its end
    for (const toe of [-1, 0, 1]) {
      const yaw = toe * 0.24, x = toe * 0.54 * k, long = toe ? 0.9 : 1;
      into.dark.push(pieceAt(extruded(at([[0.3, 0.14], [1.0, 0.14], [1.06, 0.6], [0.78, 0.76], [0.3, 0.74]]), 0.52 * k, 0.09 * k), x, 0, 0, 0, yaw));
      into.dark.push(pieceAt(extruded(at([[0.96, 0.16], [1.36 * long, 0.16], [1.46 * long, 0.32], [1.4 * long, 0.6], [1.08, 0.66], [0.96, 0.58]]), 0.44 * k, 0.08 * k), x, 0, 0, 0, yaw));
      into.panel.push(pieceAt(extruded(at([[0.5, 0.7], [0.86, 0.78], [1.02, 0.66], [0.9, 0.62], [0.52, 0.64]]), 0.46 * k, 0.03 * k), x, 0, 0, 0, yaw));
      const tip = 1.38 * long * k;
      into.steel.push(pieceAt(talon(1.0 * k * long, 0.21 * k, 1.0), x + Math.sin(yaw) * tip, 0.45 * k, Math.cos(yaw) * tip, 0, yaw));
    }
    // a spur off the heel
    into.steel.push(pieceAt(talon(0.62 * k, 0.15 * k, 0.9), 0, 0.42 * k, -1.08 * k, 0, Math.PI));
    // the tongue up to the ankle: round about the hinge, flaring onto the instep
    into.armor.push(extruded([...arcRound(ankle, 0.34 * k, 0, Math.PI, 12), [-0.5 * k, 0.45 * k], [0.46 * k, 0.45 * k]], 0.52 * k, 0.05));
  };
  const THIGH = 2.85, SHIN = 3.05;
  /** the hind legs: longer than the fore and heavier */
  const HIND_THIGH = 3.15, HIND_SHIN = 3.4;
  /** how much lower the body stands on its legs (model units) */
  const STAND_DROP = 0.7;
  /** how high the ankle stands over the sole: hind, fore */
  const HEEL = [0.92, 0.76];
  // the hind leg: a massive thigh, heaviest at the hip, a yellow plate on its front and a grey one behind; a
  // grey-plated shin, a yellow guard over the hock
  const HIND_BONES: Bone[] = [
    { length: HIND_THIGH, top: 1.0, end: 0.7, wide: 1.6, narrow: 1.2, hub: 0.84,
      back: [[-1.0, 0.35], [-1.04, 1.0], [-0.92, 1.8], [-0.8, 2.55]], front: [[1.0, 0.35], [1.2, 1.0], [1.1, 1.8], [0.86, 2.6]],
      plates: [['stripe', [[0.15, 0.95], [0.9, 1.1], [0.72, 2.3], [0.15, 2.15]]], ['panel', [[-0.78, 1.15], [-0.05, 1.2], [-0.05, 2.35], [-0.6, 2.5]]]] },
    { length: HIND_SHIN, top: 0.64, end: 0.42, wide: 1.1, narrow: 0.82, hub: 0.5,
      back: [[-0.64, 0.3], [-0.74, 1.1], [-0.6, 2.2], [-0.48, 2.95]], front: [[0.64, 0.3], [0.7, 1.3], [0.58, 2.4], [0.48, 2.95]],
      plates: [['panel', [[-0.55, 0.75], [0.5, 0.75], [0.42, 1.95], [-0.45, 1.95]]], ['stripe', [[-0.42, 2.15], [0.44, 2.15], [0.36, 2.75], [-0.36, 2.75]]]] },
  ];
  // the fore leg: lighter, of the same make
  const FORE_BONES: Bone[] = [
    { length: THIGH, top: 0.74, end: 0.58, wide: 1.3, narrow: 1.0, hub: 0.7,
      back: [[-0.74, 0.3], [-0.76, 1.1], [-0.64, 2.25]], front: [[0.74, 0.3], [0.88, 0.95], [0.76, 1.9], [0.64, 2.4]],
      plates: [['stripe', [[0.1, 0.7], [0.68, 0.82], [0.56, 1.95], [0.1, 1.85]]], ['panel', [[-0.56, 0.85], [-0.1, 0.9], [-0.1, 2.05], [-0.46, 2.2]]]] },
    { length: SHIN, top: 0.52, end: 0.36, wide: 0.95, narrow: 0.72, hub: 0.42,
      back: [[-0.52, 0.25], [-0.58, 1.0], [-0.46, 2.5]], front: [[0.52, 0.25], [0.56, 1.2], [0.44, 2.6]],
      plates: [['stripe', [[0.02, 0.6], [0.4, 0.65], [0.3, 2.45], [0.02, 2.4]]], ['panel', [[-0.44, 0.6], [-0.1, 0.6], [-0.1, 2.45], [-0.34, 2.45]]]] },
  ];
  /** The pistons: each a sleeve on a pin at `a` on one bone and a rod on a pin at `b` on the next (y, z in their
   * frames); how long the sleeve and the rod are (the rod always inside the sleeve, never through its end), how
   * thick. The hind leg's big one comes out from under the hip's housing at the back of the thigh and runs
   * to the back of the shin, a hamstring; another down the shin to the heel. The fore leg's lies across the
   * inside of the elbow. */
  const PISTONS = {
    hind: [{ from: 'upper', a: [0.5, -1.3], to: 'lower', b: [1.0, -0.95], sleeve: 1.3, rod: 1.45, r: 0.22 },
      { from: 'lower', a: [1.2, -0.8], to: 'foot', b: [0.9, -0.62], sleeve: 1.6, rod: 1.75, r: 0.13 }],
    fore: [{ from: 'upper', a: [0.75, 0.94], to: 'lower', b: [0.85, 0.68], sleeve: 1.0, rod: 1.1, r: 0.15 }],
  } as const;
  const legs = [false, true].flatMap((hind, row) => [-1, 1].map((side, column) => {
    const frame = hind ? rear : hull;
    const thigh = hind ? HIND_THIGH : THIGH, shin = hind ? HIND_SHIN : SHIN;
    const spec = { group: (row + column) % 2, side, thigh, shin, ankle: HEEL[row],
      hip: hind ? new THREE.Vector3(side * HIP.x, HIP.y, HIP.z) : new THREE.Vector3(side * 2.55, CHEST.y - 0.7, CHEST.z + 1.4),
      home: hind ? new THREE.Vector3(side * 3.7, -6.1 + STAND_DROP, REAR.z - 1.1) : new THREE.Vector3(side * 3.05, 0, CHEST.z + 2.0),
      frame } satisfies SpiderLeg;
    const kind = hind ? 'hind' : 'fore', [thighBone, shinBone] = hind ? HIND_BONES : FORE_BONES;
    /** the lugs for the pistons' pins on one of the bones */
    const lugs = (into: Pieces, bone: 'upper' | 'lower' | 'foot') => {
      for (const p of PISTONS[kind]) {
        if (p.from === bone) pinLug(into, p.a[0], p.a[1], 0.32, p.r);
        if (p.to === bone) pinLug(into, p.b[0], p.b[1], 0.32, p.r);
      }
    };
    const upper = joint(root, 'dragon-thigh', 0, 0, 0);
    assemble(upper, `${kind}-thigh`, into => {
      boneParts(into, thighBone);
      // where it turns in the housing: only the cap and the pin show
      hingeHub(into, 0, thighBone.top * 1.15, thighBone.wide / 2 + 0.02, false, false);
      lugs(into, 'upper');
    });
    const lower = joint(root, 'dragon-shin', 0, 0, 0);
    assemble(lower, `${kind}-shin`, into => { boneParts(into, shinBone); lugs(into, 'lower'); });
    const foot = joint(root, 'dragon-foot', 0, 0, 0);
    assemble(foot, `${kind}-foot`, into => { footParts(into, hind ? 1 : 0.9, HEEL[row]); lugs(into, 'foot'); });
    const bones = { upper, lower, foot };
    const pistons = PISTONS[kind].map((p, i) => {
      const sleeveGroup = joint(root, 'dragon-piston', 0, 0, 0);
      assemble(sleeveGroup, `${kind}-sleeve|${i}`, into => pistonSleeve(into, p.sleeve, p.r));
      const rodGroup = joint(root, 'dragon-piston-rod', 0, 0, 0);
      assemble(rodGroup, `${kind}-rod|${i}`, into => pistonRod(into, p.rod, p.r * 0.5));
      return { sleeve: sleeveGroup, rod: rodGroup, from: bones[p.from], a: new THREE.Vector3(0, ...p.a),
        to: bones[p.to], b: new THREE.Vector3(0, ...p.b), sleeveLength: p.sleeve, rodLength: p.rod };
    });
    return { spec, upper, lower, foot, hind, pistons };
  }));
  const up = new THREE.Vector3(0, 1, 0);
  /** a bone's frame while posing: y along it, z its front, x the hinge's axis */
  const legAxis = new THREE.Vector3(), legBend = new THREE.Vector3(), hingeAxis = new THREE.Vector3();
  const boneX = new THREE.Vector3(), boneY = new THREE.Vector3(), boneZ = new THREE.Vector3(), boneBasis = new THREE.Matrix4();
  const pinFrom = new THREE.Vector3(), pinTo = new THREE.Vector3(), footX = new THREE.Vector3();
  /** turn a part to point its y from `from` at `to`, its x along the hinge's axis */
  const orient = (part: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3) => {
    part.position.copy(from);
    boneY.subVectors(to, from).normalize();
    boneZ.crossVectors(hingeAxis, boneY).normalize();
    boneX.crossVectors(boneY, boneZ);
    part.quaternion.setFromRotationMatrix(boneBasis.makeBasis(boneX, boneY, boneZ));
  };
  // what overrides where the rig puts a foot: tucked up on the wing, flailing when reared
  let flight = 0, rise = 0, clock = 0;
  /** Repeatable variation in −1…1 for a head glance or paw swipe. */
  const poseVariation = (channel: number, n: number) => {
    const h = Math.sin(n * 12.9898 + channel * 78.233) * 43758.5453;
    return (h - Math.floor(h)) * 2 - 1;
  };
  const headRight = new THREE.Vector3();
  /** how far into the upright pose of sinking out of the portal (0…1) */
  let down = 0;
  const override = new THREE.Vector3(), overrideNormal = new THREE.Vector3();
  const pose = (index: number, given: THREE.Vector3, givenNormal: THREE.Vector3, kneeLift = 0) => {
    const leg = legs[index];
    let point = given, normal = givenNormal;
    const frame = leg.spec.frame ?? hull;
    const toRoot = spiderPartMatrix(frame, root);
    const side = leg.spec.side;
    if (rise > DRAGON_REAR_TOUCHDOWN_HEIGHT && !leg.hind) {
      // Each paw keeps moving through the reach, rake and recovery. Their offset drifts as one
      // speeds up or eases back, so the next rake can start while the other paw is still out.
      // In the reared body's frame, −y points out in front and +z points up.
      const beat = clock * SWIPE_RATE + (side > 0 ? 0 : Math.PI)
        + 0.55 * Math.sin(clock * 3.1 + index * 2.7) + 0.22 * Math.sin(clock * 5.7 + index * 1.8);
      const half = (beat - SWIPE_AT) / 2;
      const swing = SWIPE_AT + 2 * Math.atan2((1 + SWIPE_SNAP) * Math.sin(half), (1 - SWIPE_SNAP) * Math.cos(half));
      // The direction and reach change with the paw drawn in, where their influence is zero.
      const blow = Math.floor((beat - SWIPE_DRAWN) / (2 * Math.PI));
      const out = 0.5 + 0.5 * Math.sin(swing);
      const slash = poseVariation(index + 3, blow) * out;
      const aside = poseVariation(index + 5, blow) * 0.8 * out;
      const lift = (poseVariation(index + 7, blow) * 0.7 - 0.2) * out;
      const reach = poseVariation(index + 9, blow) * 0.45 * out;
      override.set(side * (3.25 + 0.45 * Math.cos(swing - 0.5)) + aside - SWIPE_SLASH * slash * Math.cos(swing),
        CHEST.y - 3.0 - 1.6 * Math.sin(swing) - reach, CHEST.z + 3.3 + 1.7 * Math.cos(swing) + lift).applyMatrix4(toRoot);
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
    // the knees a little out over the broad haunches; the elbows straight back, close in under the chest
    const bend = new THREE.Vector3(leg.hind ? leg.spec.side * 0.22 : 0, 0, leg.hind ? 0.9 : -0.9).transformDirection(spiderPartMatrix(leg.spec.frame ?? hull, root));
    bend.y += kneeLift;
    const { knee, ankle } = solveTwoBone(hip, point.clone().addScaledVector(normal, leg.spec.ankle), leg.spec.thigh, leg.spec.shin, bend);
    const k = new THREE.Vector3(knee.x, knee.y, knee.z), a = new THREE.Vector3(ankle.x, ankle.y, ankle.z);
    // the hinges' axis: square to the leg's plane (the hip, the ankle and the way it bends), toward the
    // dragon's right as it stands; each bone turns about it, its hubs with it, and the pistons follow their pins
    legAxis.subVectors(a, hip).normalize();
    hingeAxis.crossVectors(legAxis, legBend.copy(bend).addScaledVector(legAxis, -bend.dot(legAxis)));
    if (hingeAxis.lengthSq() < 1e-8) hingeAxis.set(-1, 0, 0);
    hingeAxis.normalize().multiplyScalar(leg.hind ? 1 : -1);
    orient(leg.upper, hip, k);
    orient(leg.lower, k, a);
    leg.foot.position.copy(a).addScaledVector(normal, -leg.spec.ankle);
    // a hind foot turns with its leg's plane, the ankle's hinge square across it (the toes a little out); a fore one points ahead
    footX.copy(hingeAxis).negate().addScaledVector(normal, hingeAxis.dot(normal));
    if (leg.hind && footX.lengthSq() > 1e-6) {
      footX.normalize();
      leg.foot.quaternion.setFromRotationMatrix(boneBasis.makeBasis(footX, normal, boneZ.crossVectors(footX, normal)));
    } else leg.foot.quaternion.setFromUnitVectors(up, normal);
    for (const piston of leg.pistons) {
      pinFrom.copy(piston.a).applyQuaternion(piston.from.quaternion).add(piston.from.position);
      pinTo.copy(piston.b).applyQuaternion(piston.to.quaternion).add(piston.to.position);
      orient(piston.sleeve, pinFrom, pinTo);
      orient(piston.rod, pinTo, pinFrom);
      // past the stroke it is made for (a leg flung straight or folded tight for a moment) the sleeve shortens
      // and the rod stretches or shortens, so the rod stays in the sleeve and neither passes the other's pin
      const reach = pinFrom.distanceTo(pinTo);
      piston.sleeve.scale.y = THREE.MathUtils.clamp((reach - 0.2) / piston.sleeveLength, 0.1, 1);
      const sleeve = piston.sleeveLength * piston.sleeve.scale.y;
      piston.rod.scale.y = Math.max(0.1, Math.min(Math.max(1, (reach - sleeve + 0.15) / piston.rodLength), (reach - 0.1) / piston.rodLength));
    }
  };

  // Give at the joint just enough for the posed limb to clear the ground. Measure
  // the mesh since a rotated wing's bounding box can reach metres below its tip.
  const clearGround = (joint: THREE.Group, axis: 'x' | 'z', raised: number, ground: number) => {
    if (modelFloor(joint, true, root) >= ground) return;
    let buried = joint.rotation[axis];
    for (let step = 0; step < 12; step++) {
      const mid = (buried + raised) / 2;
      joint.rotation[axis] = mid;
      if (modelFloor(joint, true, root) < ground) buried = mid;
      else raised = mid;
    }
    joint.rotation[axis] = raised;
  };
  // The showroom has no SpiderRig to settle the body, feet and tail on the street.
  if (standing) {
    hull.position.y = -STAND_DROP;
    clearGround(tail[0], 'x', 0, 0);
  }
  legs.forEach(({ spec }, index) => {
    const home = spec.home.clone().applyMatrix4(spiderPartMatrix(spec.frame ?? hull, hull));
    if (standing) home.y = 0;
    pose(index, home, up);
  });

  let limp: { position: THREE.Vector3; rotation: THREE.Quaternion; feet: { point: THREE.Vector3; normal: THREE.Vector3 }[];
    rear: THREE.Euler; necks: THREE.Euler[][]; heads: THREE.Euler[]; jaws: number[]; tail: THREE.Euler[];
    wings: { x: number; y: number; z: number; swing: number; twist: THREE.Quaternion; upper: number; fore: number; fingers: number[]; whip: number; arch: number }[] } | undefined;
  let biteIndex = -1, biteTime = 0, breathing = false, gathering = false;
  let breathLean = 0;
  let strikeSide = 0, strikeTime = 0, strikeUnder = false;
  let flying = false, hover = false, bank = 0, bankNow = 0, rearTime = -1, rearHeld = 0, held = 0;
  let descending = false;
  let headlightLevel = 0, groundClearance = 0;
  const lampMatrix = new THREE.Matrix4(), lampDirection = new THREE.Vector3(), lampPoint = new THREE.Vector3();
  const lampForward = new THREE.Vector3(0, 0, 1);
  const rearSeconds = DRAGON_REAR_MS / 1000;
  const rearHeight = (t: number) => t < REAR_UP ? smooth(t / REAR_UP) : t < REAR_DOWN ? 1 : 1 - smooth((t - REAR_DOWN) / (1 - REAR_DOWN));
  const pivot = new THREE.Vector3(0, 5.5, -4.3), turned = new THREE.Vector3(), xAxis = new THREE.Vector3(1, 0, 0);
  const biteSeconds = DRAGON_BITE_MS / 1000, strikeSeconds = DRAGON_TAIL_MS / 1000;
  const smooth = (x: number) => THREE.MathUtils.smootherstep(x, 0, 1);
  const lookMatrix = new THREE.Matrix4(), lookAt = new THREE.Vector3(), aimHull = new THREE.Vector3();
  const breathPoint = new THREE.Vector3();
  const lateral = new THREE.Vector3();
  const necks = heads.map(head => new DragonBitePose(head));
  let biteTarget: BiteTarget | undefined;
  const saucerRim = new THREE.Vector3(0, 8, -1.35);
  const model: DragonModel = {
    dragon: true, root, hull, rear, heads, headlightPairs: heads, tail, feet: legs.map(leg => leg.foot), armor: mats.armor,
    legData: legs.map(leg => leg.spec), guns: [], rocketMuzzles: [],
    bodyDrop: STAND_DROP, legScale: 1, swingLimit: 2, stepSeconds: 0.7, hitRadius: 26, hitCenter: 6 - STAND_DROP,
    // like a cat: left hind, left fore, right hind, right fore (+x, side 1, is its left)
    gaitOrder: [3, 1, 2, 0],
    // it barely rolls over the feet it stands on (no bear's waddle)
    sway: 0.15,
    // the run: walking, left hind, left fore, right hind, right fore a quarter apart; galloping,
    // the hinds close together and then the fores (legs: right fore, left fore, right hind, left hind)
    runPhases: { walk: [0.75, 0.25, 0.5, 0], gallop: [0.62, 0.5, 0.12, 0] },
    collapse(fall, amount, clearance, leanSide) {
      const start = limp ??= {
        position: hull.position.clone(), rotation: hull.quaternion.clone(),
        feet: legs.map(({ foot }) => ({ point: foot.position.clone(), normal: up.clone().applyQuaternion(foot.quaternion) })),
        rear: rear.rotation.clone(),
        necks: heads.map(entry => entry.segments.map(segment => segment.rotation.clone())),
        heads: heads.map(entry => entry.head.rotation.clone()), jaws: heads.map(entry => entry.jaw.rotation.x),
        tail: tail.map(segment => segment.rotation.clone()),
        // the wings as they are: read back off the bones (a wreck is posed by copying, not by articulate)
        wings: wings.map(entry => {
          const { wing, plane, upper, fore, hand, fingers, folded } = entry, last = fingers[3].rotation.z;
          // how far the plane has swung out: by how far it has rolled off the folded facing; and what
          // little turn is left over from that
          const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(plane.quaternion).dot(new THREE.Vector3(0, 0, 1).applyQuaternion(folded));
          const swing = THREE.MathUtils.clamp(Math.acos(THREE.MathUtils.clamp(facing, -1, 1)) / (Math.PI / 2 + WING_LEAN), 0, 1), twist = new THREE.Quaternion();
          swingWing(entry, swing, twist);
          twist.invert().multiply(plane.quaternion);
          return { x: wing.rotation.x, y: wing.rotation.y, z: wing.rotation.z, swing, twist, upper: upper.rotation.z,
            arch: entry.blades[0][0].rotation.z / WING_CROWN.arch[0],
            // the forearm's angle runs on past half a turn when it is doubled back
            fore: fore.rotation.z < -1 ? fore.rotation.z + 2 * Math.PI : fore.rotation.z, fingers: fingers.map(finger => finger.rotation.z),
            whip: 2 * Math.atan2(hand.quaternion.x * Math.cos(last) + hand.quaternion.y * Math.sin(last), hand.quaternion.w) };
        }),
      };
      // Reach for the ground without diving. The joints lag behind the falling body.
      flight = rise = down = breathLean = 0;
      const brace = smooth(fall) || smooth(amount / 0.32);
      const drift = Math.sin(Math.PI * fall);
      const body = THREE.MathUtils.smoothstep(amount, 0, 0.34);
      const roll = THREE.MathUtils.smoothstep(amount, 0.34, 0.83);
      const bank = leanSide * (0.94 * roll + 0.09 * Math.sin(Math.PI * roll));
      const pitch = 0.09 * Math.sin(Math.PI * body);
      // Rotate about the rib cage. The model origin is down between the feet.
      const centre = new THREE.Vector3(0, CHEST.y, 0);
      hull.rotation.set(pitch, 0, bank);
      const at = centre.clone().sub(centre.applyQuaternion(hull.quaternion));
      at.x -= leanSide * 2.2 * roll;
      // The hips carry the weight as the lower pair of legs folds beneath the flank.
      at.y -= STAND_DROP + 3.24 * body - 1.94 * Math.abs(Math.sin(bank));
      hull.position.copy(start.position).lerp(at, brace);
      hull.quaternion.slerp(start.rotation, 1 - brace);
      if (fall > 0 && fall < 1) {
        // Levelling a bank about the feet would lift the chest during a low fall.
        // Keep the rib cage on the falling arc while the legs swing under it.
        const rib = new THREE.Vector3(0, CHEST.y, 0);
        const from = rib.clone().applyQuaternion(start.rotation).y + start.position.y;
        hull.position.y = THREE.MathUtils.lerp(from, CHEST.y - STAND_DROP, fall * fall)
          - rib.applyQuaternion(hull.quaternion).y;
      }
      rear.rotation.set(start.rear.x * (1 - body), start.rear.y * (1 - body), start.rear.z * (1 - body));
      const rest = -clearance + 0.02;
      neckRoot.rotation.z = -bank * 0.85;
      legs.forEach(({ spec }, i) => {
        const { point, normal } = start.feet[i];
        const hip = spiderHip(spec, hull, root);
        const foot = new THREE.Vector3(spec.side * (i < 2 ? 3.1 : 3.7), 0.12, i < 2 ? 4.6 : -5.2);
        foot.y += drift * (i < 2 ? 0.2 : 2);
        const upper = leanSide * spec.side > 0;
        const reach = (spec.thigh + spec.shin) * (SLUMP_REACH - (upper ? 0.25 * roll : 0));
        const back = new THREE.Vector3(spec.side * (0.85 + 0.42 * roll), 0, -1).normalize();
        const folded = hip.addScaledVector(back, reach);
        folded.y = 0.12;
        foot.lerp(folded, body);
        pose(i, point.clone().lerp(foot, brace), normal.clone().lerp(up, brace).normalize(),
          !upper && i >= 2 ? 0.24 * Math.abs(Math.sin(bank)) : 0);
      });
      heads.forEach((entry, h) => {
        const delay = h * 0.08;
        const k = THREE.MathUtils.smoothstep(amount, 0.07 + delay, 0.75 + delay);
        const loose = smooth(fall / 0.45) * (1 - k);
        const phase = 7 * fall + 10 * amount - h * 0.85;
        entry.segments.forEach((segment, i) => {
          const from = start.necks[h][i];
          const wave = phase - i * 0.46;
          segment.rotation.set(THREE.MathUtils.lerp(from.x, NECK_LIMP[i], k) + loose * (0.055 - 0.105 * Math.sin(wave)),
            from.y * (1 - k) + entry.side * 0.1 * k + loose * 0.045 * Math.cos(wave), from.z * (1 - k));
        });
        const head = start.heads[h];
        entry.head.rotation.set(THREE.MathUtils.lerp(head.x, -0.08, k), THREE.MathUtils.lerp(head.y, entry.side * 0.1, k),
          THREE.MathUtils.lerp(head.z, entry.side * 0.36, k));
        entry.head.rotation.z += loose * 0.28 * Math.sin(phase - 2);
        entry.setJaw(THREE.MathUtils.lerp(start.jaws[h], 0.08, k) + loose * 0.12);
        clearGround(entry.segments[0], 'x', -Math.PI / 2, rest);
      });
      tail.forEach((segment, i) => {
        const from = start.tail[i];
        const k = THREE.MathUtils.smoothstep(amount, i * 0.025, 0.72 + i * 0.025);
        // curled round to one side of the body, more toward the tip
        segment.rotation.set(THREE.MathUtils.lerp(from.x, TAIL_LIMP[i], k), from.y * (1 - k) + leanSide * (0.1 + 0.025 * i) * k, from.z * (1 - k), 'YXZ');
      });
      // Curl along the ground even when the spine is resting on its side.
      tail[0].rotation.reorder('ZXY');
      tail[0].rotation.z -= bank;
      clearGround(tail[0], 'x', tail[0].rotation.x + 1.5, rest);
      wings.forEach((entry, i) => {
        const from = start.wings[i], { wing, side } = entry;
        // The lower wing hits first. The upper one follows the roll, covering the back.
        const lower = side * leanSide < 0;
        const delay = lower ? 0 : 0.09;
        const sag = THREE.MathUtils.smoothstep(amount, delay, 0.68 + delay);
        const fold = THREE.MathUtils.smoothstep(amount, 0.12 + delay, 0.79 + delay);
        const close = THREE.MathUtils.smoothstep(amount, 0.24 + delay, 0.91 + delay);
        const pose = WING_DRAPED;
        wingPose.swing = THREE.MathUtils.lerp(from.swing, lower ? 0.48 : 0.32, sag);
        swingWing(entry, wingPose.swing, entry.plane.quaternion);
        entry.plane.quaternion.multiply(wingLeft.identity().slerp(from.twist, 1 - sag));
        wingPose.upper = THREE.MathUtils.lerp(from.upper, pose.upper, fold);
        wingPose.fore = THREE.MathUtils.lerp(from.fore, pose.fore, fold);
        for (let finger = 0; finger < 4; finger++) wingPose.fingers[finger] = THREE.MathUtils.lerp(from.fingers[finger], pose.fingers[finger], close);
        wingPose.whip = from.whip * (1 - fold);
        wingPose.arch = from.arch * (1 - close);
        layWing(entry, wingPose);
        const lift = smooth(fall / 0.68);
        wing.rotation.y = THREE.MathUtils.lerp(from.y + side * 0.32 * drift, side * (lower ? 0.18 : 0.5), sag);
        wing.rotation.x = THREE.MathUtils.lerp(from.x, lower ? -0.35 : -0.64, sag);
        wing.rotation.z = THREE.MathUtils.lerp(THREE.MathUtils.lerp(from.z, side * 0.86, lift), -side * 0.38, sag) - bank;
        if (wingPose.swing > 0.65) clearGround(wing, 'z', side * Math.PI / 2 - bank, rest);
        else clearGround(wing, 'x', Math.PI / 2, rest);
      });
      sewWings();
    },
    pose,
    setHeadlights(level, clearance = 0) {
      headlightLevel = level;
      groundClearance = clearance;
      eyeGlow(level, mats.eye.color);
      for (const { lamps } of heads) setEyeBeams(lamps, level, 0.12);
    },
    bite(index, target) {
      biteIndex = index;
      biteTime = 0;
      biteTarget = target && { position: [...target.position], altitude: target.altitude };
    },
    biteReach: index => necks[index].reach * root.scale.x,
    biteUp(t) { necks[1].pose(saucerRim, 0, t, 0.55, 0.32); },
    biteState: () => biteIndex < 0 ? null : { index: biteIndex, progress: Math.min(1, biteTime / biteSeconds), target: biteTarget },
    tailStrike(side, under = false) { strikeSide = side || 1; strikeUnder = under; strikeTime = 0; },
    tailState: () => strikeSide === 0 ? null : { side: strikeSide, under: strikeUnder, progress: Math.min(1, strikeTime / strikeSeconds) },
    breathe(on) { breathing = on; },
    gather(on) { gathering = on; },
    fly(on, roll, hovering = false) { flying = on; bank = roll; hover = hovering; },
    rearUp() { if (rearTime < 0) rearTime = 0; },
    holdRear(height) { rearHeld = Number(height); },
    descend(on) { descending = on; },
    rearState: () => rearTime < 0 ? null : { progress: Math.min(1, rearTime / rearSeconds), height: rise },
    articulate({ dt, time, travel, turn, pitch, aim }) {
      for (const neck of necks) neck.release();
      const ease = (current: number, target: number, response = 7) => current + (target - current) * (1 - Math.exp(-dt * response));
      clock = time;
      flight = ease(flight, flying ? 1 : 0, flying ? 1.6 : 2.4);
      bankNow = ease(bankNow, bank * flight, 4);
      if (rearTime >= 0) { rearTime += dt; if (rearTime >= rearSeconds) rearTime = -1; }
      // held up it rises quickly; let go, it comes down onto its front feet over a second or so
      held = ease(held, rearHeld, rearHeld ? 3 : 1.8);
      if (!rearHeld && held < 0.01) held = 0;
      rise = Math.max(rearTime < 0 ? 0 : rearHeight(rearTime / rearSeconds), held);
      // sinking out of the portal it hangs upright; landed, it tips forward onto its front feet
      down = ease(down, descending ? 1 : 0, descending ? 2 : 1.3);
      if (!descending && down < 0.01) down = 0;
      // Plant the forefeet and tip the chest about the hips for a low sweep.
      // The necks follow the weight shift. Leave high targets and airborne attacks free.
      const sweeping = breathing && !flying && !descending && !gathering && !rearHeld
        && rearTime < 0 && biteIndex < 0 && strikeSide === 0;
      const low = aim ? 1 - THREE.MathUtils.smoothstep(aim.y, 0, 9) : 1;
      breathLean = ease(breathLean, sweeping ? low : 0, sweeping ? 5.5 : 3.8);
      if (!sweeping && breathLean < .001) breathLean = 0;
      const dip = breathLean * (1 - Math.max(flight, rise, down));
      const tilt = Math.max(REAR_RISE * rise, DESCENT_RISE * down) - .21 * dip;
      if (tilt !== 0) {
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
      // Open the arm before lifting the wrist. The leading tips curl back
      // towards the ground while the elbow and shoulder are still rising.
      const crown = THREE.MathUtils.smoothstep(rise, .31, 1) * (1 - flight);
      // hovering (coming down on the spot) the strokes are quicker and deeper: it holds itself up
      const wingRate = hover ? 4.2 : flight > 0.5 ? 2.1 : 3.4, wingDepth = (hover ? 0.62 : 0.42) * flight + 0.16 * rise;
      // (a wing still gathered does not beat)
      const flap = Math.sin(time * wingRate) * wingDepth * THREE.MathUtils.smoothstep(open, 0.3, 0.8);
      const beat = flap;
      // upright, the wings stand out level and beat up and down (about the body's own up, now level
      // and pointing back): slow and deep, the hands lagging into a whip
      const stroke = Math.sin(time * DESCENT_BEAT) - DESCENT_RAISE;
      // unfolding: the pack lifts off the back and swings out, the elbow opens and carries the hand
      // out from the shoulder while the fan spreads; folding, the same backwards
      const swing = THREE.MathUtils.smoothstep(open, WING_TIMING.swing[0], WING_TIMING.swing[1]);
      const extend = THREE.MathUtils.smoothstep(open, WING_TIMING.extend[0], WING_TIMING.extend[1]);
      const fan = THREE.MathUtils.smoothstep(open, WING_TIMING.fan[0], WING_TIMING.fan[1]);
      // the wing gives with the beat: rising, the elbow and the wrist close a little and the hand
      // trails below the arm; pushing down, they open flat again
      const rising = Math.cos(time * wingRate) * wingDepth * (1 - down) * fan, give = Math.max(0, rising);
      // upright, the hand trails the arm's sweep in the wing's own plane
      const trail = Math.cos(time * DESCENT_BEAT) * down * fan;
      for (const entry of wings) {
        const { wing, plane, side } = entry;
        swingWing(entry, swing, plane.quaternion);
        reachWing(extend, fan);
        wingPose.swing = swing;
        wingPose.upper += (WING_CROWN.upper - WING_SPREAD.upper) * crown - 0.1 * give;
        wingPose.fore += (WING_CROWN.fore - WING_SPREAD.fore) * crown + 0.32 * give + 0.12 * trail;
        wingPose.arch = crown * (1 + .06 * Math.sin(time * wingRate - .7));
        for (let i = 0; i < 4; i++) wingPose.fingers[i] += -(0.06 + 0.05 * i) * give + (0.1 + 0.04 * i) * trail
          + (WING_CROWN.fingers[i] - WING_SPREAD.fingers[i]) * crown;
        // (the hand's own up is the other way on the other wing)
        wingPose.whip = -side * (-0.55 * rising + 0.4 * down * Math.sin(time * DESCENT_BEAT - 0.7) * fan);
        layWing(entry, wingPose);
        wing.rotation.z = side * (beat * (1 - down) + 0.1 * open);
        // folded, the packs follow the rump as it turns against the chest and as it comes up under
        // them, less as it drops away
        const nod = rear.rotation.x > 0 ? rear.rotation.x : 0.3 * rear.rotation.x;
        wing.rotation.y = side * DESCENT_SWING * down * stroke + WING_FOLLOW * rear.rotation.y * (1 - swing);
        wing.rotation.x = WING_FOLLOW * nod * (1 - swing);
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
      // Release the ground target progressively for a sustained rise.
      // Keep the normal combat rear on its own timing.
      const tracking = rearHeld ? 1 - THREE.MathUtils.smoothstep(rise, 0, .35) : Number(rise < .05);
      for (const [index, entry] of heads.entries()) {
        const { base, segments, head, jaw, side } = entry;
        base.rotation.x = 0;
        const bite = biteIndex === index ? biteTime / biteSeconds : -1;
        // out to the target and back: fast out, a snap, slower back
        // A tracking direction alone (e.g. the intro camera) is not a bite target.
        const goal = bite >= 0 && biteTarget ? aim : null;
        const lunge = bite < 0 || goal ? 0 : bite < DRAGON_BITE_SNAP ? smooth(bite / DRAGON_BITE_SNAP) : 1 - smooth((bite - DRAGON_BITE_SNAP) / (1 - DRAGON_BITE_SNAP));
        let yaw = -steer * 0.35 + Math.sin(time * 0.7 + index * 2.1) * 0.12;
        let elevation = -0.1 + Math.sin(time * 0.55 + index) * 0.06;
        if (aim && tracking > 0) {
          // the middle head looks at the aim, the outer ones a little to either side of it
          // (breathing: a flat broom on the sight, each head glancing off at something of its own;
          // growing its fireballs, nearer the middle one's line: each along the way its own will go)
          lookAt.copy(aimHull);
          const reach = lookAt.length();
          if (breathing) {
            // Spread on the horizontal plane of the sight, before the chest leans.
            const glance = dragonBreathGlance(side, index, time);
            const left = glance.side / DRAGON_SCALE / (Math.hypot(aim.x, aim.z) || 1);
            breathPoint.set(aim.x + aim.z * left, aim.y + glance.up / DRAGON_SCALE, aim.z - aim.x * left);
            lookAt.copy(breathPoint).applyMatrix4(spiderPartMatrix(hull, root, lookMatrix).invert());
          } else {
            lateral.set(lookAt.z, 0, -lookAt.x).normalize().multiplyScalar(side * reach * (gathering ? Math.tan(DRAGON_FIREBALL_SPREAD) : 0.18));
            lookAt.add(lateral);
          }
          lookAt.applyMatrix4(lookMatrix.copy(spiderPartMatrix(base, hull)).invert());
          yaw = THREE.MathUtils.lerp(yaw, THREE.MathUtils.clamp(Math.atan2(lookAt.x, lookAt.z), -1.25, 1.25), tracking);
          const pitchToTarget = Math.atan2(lookAt.y - 3.6 * (1 - lunge), Math.hypot(lookAt.x, lookAt.z));
          elevation = THREE.MathUtils.lerp(elevation, THREE.MathUtils.clamp(pitchToTarget, -1.1, 0.9), tracking);
        }
        // breathing with nothing to aim at: the outer heads swing out to their sides
        else if (breathing) yaw += side * 0.35 * tracking;
        const roarBeat = time * ROAR_TOSS * (1 + 0.06 * (index - 1)) + index * 2.1;
        const roarSway = Math.sin(roarBeat + 0.6) * 0.1;
        yaw += (side * 0.42 + roarSway - yaw) * rise;
        // sinking upright: each head on its own slow round looks about and down at the ground
        // (a direction in the world, turned into the tilted body's frame)
        let stoop = 0;
        if (down > 0) {
          // each kept a little to its own side (a trident, not three necks crossing over the chest), looking
          // out and a little down; every couple of seconds a head snaps round to look somewhere else
          // and holds there, swaying a little on its neck meanwhile
          const beat = (time + index * 1.7) / (2.2 + index * 0.35);
          const glanceFrom = poseVariation(index, Math.floor(beat) - 1), glanceTo = poseVariation(index, Math.floor(beat));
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
          const rest = THREE.MathUtils.lerp(NECK_REST[i], NECK_FLY[i], flight + .62 * dip) * (1 - lunge);
          // a lunge straightens the neck along the line to the target
          const reachPitch = -elevation * lunge / NECK_SEGMENTS * 1.6;
          // the toss runs up the neck from its root, a whip: thrust (+) and pull back (-)
          const thrust = rise * (0.14 + 0.08 * Math.sin(roarBeat - i * 0.45));
          segment.rotation.x = ease(segment.rotation.x, rest + reachPitch + thrust + stoop + Math.sin(wave - i * 0.6) * 0.015 * pace, response);
          bent += segment.rotation.x;
        }
        let headPitch = THREE.MathUtils.clamp(-elevation - bent, -0.9, 0.9);
        let headYaw = Math.sin(time * 0.9 + index) * 0.05;
        if (rise > 0) {
          // Aim the mouths up and forward in the dragon's frame as its chest tips back.
          const azimuth = side * 0.65 + roarSway;
          const lift = 0.34 + 0.08 * Math.sin(roarBeat + 1.3);
          const level = Math.cos(lift);
          lookAt.set(Math.sin(azimuth) * level, Math.sin(lift), Math.cos(azimuth) * level)
            .transformDirection(spiderPartMatrix(segments[segments.length - 1], root, lookMatrix).invert());
          const roarAim = THREE.MathUtils.smoothstep(rise, 0, 0.4);
          headPitch = THREE.MathUtils.lerp(headPitch, Math.atan2(-lookAt.y, lookAt.z), roarAim);
          headYaw = THREE.MathUtils.lerp(headYaw, Math.asin(lookAt.x), roarAim);
        }
        if (breathing && aim && tracking === 1 && !goal && !down && !rise) {
          // The neck may lag during a sweep. Solve the last joint in its parent's
          // current frame so the throat and lips point down the outgoing ray.
          lookAt.copy(breathPoint).applyMatrix4(spiderPartMatrix(segments[segments.length - 1], root, lookMatrix).invert()).sub(head.position);
          const flat = Math.hypot(lookAt.x, lookAt.z);
          const offset = Math.asin(THREE.MathUtils.clamp(entry.mouth.position.y / Math.max(lookAt.length(), .001), -1, 1));
          head.rotation.y = THREE.MathUtils.clamp(Math.atan2(lookAt.x, lookAt.z), -.95, .95);
          head.rotation.x = THREE.MathUtils.clamp(Math.atan2(-lookAt.y, flat) + offset, -1.25, 1.25);
        } else {
          head.rotation.x = ease(head.rotation.x, headPitch, rise > 0 ? 18 : response + 2);
          head.rotation.y = ease(head.rotation.y, headYaw, rise > 0 ? 18 : 4);
        }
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
        entry.setJaw(ease(jaw.rotation.x, open, bite >= DRAGON_BITE_SNAP && bite < DRAGON_BITE_SNAP + 0.1 ? 60 : 14));
        if (goal) {
          lookAt.copy(goal).applyMatrix4(lookMatrix.copy(spiderPartMatrix(base, root)).invert());
          necks[index].pose(lookAt, side, bite - DRAGON_BITE_SNAP, DRAGON_BITE_SNAP, 1 - DRAGON_BITE_SNAP);
        }
        if (headlightLevel > 0.02) {
          spiderPartMatrix(entry.skull, root, lampMatrix);
          lampDirection.copy(lampForward).transformDirection(lampMatrix);
          const azimuth = Math.atan2(lampDirection.x, lampDirection.z);
          // Keep the head's heading and give the beam enough dip to reach the ground when it looks up.
          const dip = THREE.MathUtils.clamp(Math.atan2(-lampDirection.y, Math.hypot(lampDirection.x, lampDirection.z)), 0.31, 1.4);
          lampPoint.copy(entry.lamps[0].position).applyMatrix4(lampMatrix);
          const eyeHeight = Math.max(0, groundClearance + lampPoint.y * DRAGON_SCALE);
          entry.lampRange = Math.max(180, 1.5 * eyeHeight / Math.sin(dip));
          lampDirection.set(Math.sin(azimuth) * Math.cos(dip), -Math.sin(dip), Math.cos(azimuth) * Math.cos(dip))
            .transformDirection(lampMatrix.invert());
          const length = entry.lampRange / DRAGON_SCALE;
          for (const lamp of entry.lamps) {
            lamp.quaternion.setFromUnitVectors(lampForward, lampDirection);
            lamp.scale.set(0.25 * length / 2.6, 0.21 * length / 2.6, length / 16);
          }
        }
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
      sewWings();
    },
  };
  registerBeastPaint(root, mats.armor.color, mats.panel.color, mats.stripe.color);
  return model;
}
