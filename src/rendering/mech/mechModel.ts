import * as THREE from 'three';
import { registerBeastPaint } from '../vehicleLayer/garagePaint.ts';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { solveTwoBone, type V3 } from '@/game/mech/legIK';
import {
  DINO_CHASSIS, DINO_SCALE, resolveLoadout, standHeight,
  type ArmsPart, type ChassisPart, type MechBuild, type MechLoadout, type ShouldersPart,
} from '@/game/mech/MechSpec';
import { cityHaze } from '../cityHaze.ts';
import { armorMaterial } from './mechMaterial.ts';
import { walkerFinishSwitch } from './nightSteel.ts';
import { metalSheen } from '../metalSheen.ts';
import { facet } from './facets.ts';
import {
  arcRound, bandTile, extruded, faceTile, headLoop, skinOver, fuse, hingeHub, pieceAt, ringAt, ringSkin, SIDES, slitEye, slot, spun, talon, taperDown,
  slitLampPosition, skullPlates, type HubPieces, type Ring,
} from './dinoParts.ts';
import type { JetFlame } from '../effects/JetFlame.ts';
import { setEyeBeams } from '../effects/eyeHeadlights.ts';
import { headlampBeam } from '../effects/headlampBeam.ts';
import { buildMechRocket } from '../vehicleLayer/fighterRocketModel.ts';
import {
  buildWalker, fitWalkerWeapon, walkerMaterials,
} from './walkerModel.ts';
import { loadWalkerParts, walkerParts, walkerSkin } from './walkerParts.ts';

export { headlampBeam } from '../effects/headlampBeam.ts';

/**
 * The mech, built in code from its five parts (see MechSpec): each part is its own group
 * hung on a mount of the one below — chassis → cabin → arms and shoulder pods — so an
 * upgrade rebuilds just that part. Frame: +z forward, +y up, +x the mech's left, metres;
 * the root sits on the ground under the body's middle. A walking tank: broad, low, heavy.
 */

export type Mats = ReturnType<typeof makeMaterials>;

function hazardTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.fillStyle = '#d9a71c';
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#1b1b1b';
  for (let i = -64; i < 128; i += 22) {
    g.beginPath();
    g.moveTo(i, 0); g.lineTo(i + 11, 0); g.lineTo(i + 11 - 64, 64); g.lineTo(i - 64, 64);
    g.closePath();
    g.fill();
  }
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** The materials: every armour plate in the one paint (the plates differ only in their pattern). */
export function makeMaterials(paint: string, accent?: string) {
  const mats = materialSet(paint);
  if (accent) mats.panel.color.set(accent);
  // all the paint's plates draw as the hull's material, their own plate sizes per vertex
  for (const m of [mats.dark, mats.red]) m.userData.master = mats.armor;
  if (!accent) mats.panel.userData.master = mats.armor;
  return mats;
}

function materialSet(paint: string) {
  const phong = (color: string, extra: THREE.MeshPhongMaterialParameters = {}) =>
    cityHaze(new THREE.MeshPhongMaterial({ color, shininess: 40, specular: new THREE.Color('#4a4f55'), ...extra }));
  return polishGiant({
    // the armour plates, all one paint: seams, rivets, hatches and wear painted by the shader,
    // big plates on the hull, smaller on the panels and the trim
    armor: armorMaterial(paint, { panel: 0.45, hatches: 0.16, wear: 0.5 }),
    panel: armorMaterial(paint, { panel: 0.6, hatches: 0.3, wear: 0.45 }),
    dark: armorMaterial(paint, { panel: 0.8, hatches: 0.12, wear: 0.4, detail: 0.8 }),
    joint: phong('#45484c', { shininess: 60 }),
    steel: phong('#a4aab0', { shininess: 110, specular: new THREE.Color('#e4e8ec') }),
    rubber: phong('#1c1d1e', { shininess: 12, specular: new THREE.Color('#222222') }),
    tube: phong('#0b0c0d'),
    // a jet's bell: steel outside, seen from inside too; its throat black with soot
    bell: phong('#a4aab0', { shininess: 110, specular: new THREE.Color('#e4e8ec'), side: THREE.DoubleSide }),
    soot: phong('#141312', { shininess: 8, side: THREE.BackSide }),
    // the bands that were red: the paint too (one colour all over)
    red: armorMaterial(paint, { panel: 1, hatches: 0, wear: 0.3, detail: 0.5 }),
    glass: phong('#c98b35', { emissive: new THREE.Color('#4a2a08'), shininess: 140, specular: new THREE.Color('#fff4dc') }),
    hazard: phong('#ffffff', { map: hazardTexture() }),
    orange: phong('#e5761c', { shininess: 60 }),
    warhead: phong('#e2261b', { emissive: new THREE.Color('#5a0a04'), shininess: 90 }),
    lamp: new THREE.MeshBasicMaterial({ color: '#ffe2a0' }),
    // the visor: lit from inside, brighter than white so the glow (bloom) takes it
    visor: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.22, 0.12) }),
    redLamp: new THREE.MeshBasicMaterial({ color: '#ff3b2a' }),
  });
}

/** How polished each of the giants' materials is (see metalSheen): paint and steel shine, rubber, soot and glass do not. */
const POLISH: Record<string, number> = {
  armor: 0.5, panel: 0.45, dark: 0.5, red: 0.5, joint: 0.55, ball: 0.55, stripe: 0.35, steel: 0.7, bell: 0.7,
  tip: 0.3, nose: 0.3, orange: 0.3, warhead: 0.3, membrane: 0.12,
};

/** Polish a giant's materials, each by its name's share in POLISH (the rest left as they are). */
export function polishGiant<T extends Record<string, THREE.Material>>(mats: T, polish: Record<string, number> = POLISH): T {
  for (const [name, material] of Object.entries(mats)) metalSheen(material, polish[name] ?? 0);
  return mats;
}

/** An armour block: chamfered edges and flat faces (the beasts' and the tank's style), `r` the old rounding's size. */
export function plate(w: number, h: number, d: number, r: number) {
  return facet(w, h, d, Math.max(0.03, r * 1.5));
}

export function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

/** Round things a good deal rounder than the faceted count asked for (12 sides read as a polygon). */
const round = (sides: number) => Math.max(8, Math.round(sides * 1.75));

/** A cylinder lying along x (a joint's axle). */
export function axle(r: number, length: number, material: THREE.Material, x = 0, y = 0, z = 0, sides = 16) {
  const m = mesh(new THREE.CylinderGeometry(r, r, length, round(sides)), material, x, y, z);
  m.rotation.z = Math.PI / 2;
  return m;
}

/** A cylinder lying along z (a barrel), its near end at `z`. */
export function barrel(r: number, length: number, material: THREE.Material, x: number, y: number, z: number, sides = 16) {
  const m = mesh(new THREE.CylinderGeometry(r, r, length, round(sides)), material, x, y, z + length / 2);
  m.rotation.x = Math.PI / 2;
  return m;
}

export type LegParts = { thigh: THREE.Group; shin: THREE.Group; foot: THREE.Group };

/**
 * Glue each part's pieces into one mesh per material: a part moves as one (a thigh, the
 * cabin, an arm), so its ~30 bits need not be ~30 draws. Meshes that change on their own
 * (flames, lamp beams: `beacon`) and everything that is not a mesh (mounts, muzzles, the
 * jets' pivots, the parts hung below) stay as they are.
 */
export function bake(group: THREE.Object3D) {
  const byMaterial = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const child of [...group.children]) {
    if (!(child instanceof THREE.Mesh) || child.userData.beacon || child.children.length || Array.isArray(child.material)) continue;
    child.updateMatrix();
    const g = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
    g.applyMatrix4(child.matrix);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv' && name !== 'aArmor') g.deleteAttribute(name);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
    g.morphAttributes = {};
    g.clearGroups();
    // armour plates of the one paint: under the hull's material, their plate sizes kept per vertex
    const own = child.material.userData.armor as THREE.Vector4 | undefined;
    const target = (child.material.userData.master as THREE.Material | undefined) ?? child.material;
    if (own) {
      const count = g.getAttribute('position').count;
      const data = new Float32Array(count * 4);
      for (let i = 0; i < count; i++) data.set([own.x, own.y, own.z, own.w], i * 4);
      g.setAttribute('aArmor', new THREE.Float32BufferAttribute(data, 4));
    }
    const list = byMaterial.get(target) ?? [];
    list.push(g);
    byMaterial.set(target, list);
    group.remove(child);
    child.geometry.dispose();
  }
  for (const [material, list] of byMaterial) {
    const merged = mergeGeometries(list, false);
    for (const g of list) g.dispose();
    if (merged) group.add(new THREE.Mesh(merged, material));
  }
}
export type Jet = JetFlame & { pivot: THREE.Group; nozzle: THREE.Object3D; rim: THREE.MeshPhongMaterial };

// ---- chassis: the bones the walker and the dinosaur dress ---------------------------

/** The chassis' bones, bare: the pelvis with the cabin's mount on it and each leg's thigh, shin and foot. */
function chassisBones() {
  const pelvis = new THREE.Group();
  pelvis.name = 'mech-chassis';
  const mount = new THREE.Object3D();
  mount.name = 'mount-cabin';
  pelvis.add(mount);
  const legs: LegParts[] = [0, 1].map(() => ({ thigh: new THREE.Group(), shin: new THREE.Group(), foot: new THREE.Group() }));
  return { pelvis, legs, mount, jets: [] as Jet[] };
}

// ---- arms: the primary weapon, a pair -----------------------------------------------

/** Apply the weapon mode to the walker, swapping the weapon in its forearms only if it looks different. */
export function replaceArms(model: MechModel, part: ArmsPart) {
  const previous = model.build.arms;
  model.build = { ...model.build, arms: part };
  if ((previous.weapon === 'laser') === (part.weapon === 'laser') && previous.barrel === part.barrel) return;
  model.elbows?.forEach((elbow, i) => fitWalkerWeapon(elbow, part, model.mats, i === 0 ? 1 : -1, walkerParts()));
}

// ---- shoulders: the secondary weapon, a pair of rocket pods -------------------------

export function buildPod(part: ShouldersPart, mats: Mats, side: number) {
  const pod = new THREE.Group();
  pod.name = side > 0 ? 'mech-pod-left' : 'mech-pod-right';
  const [rows, cols] = part.tubes;
  const pitch = 0.42;
  const w = cols * pitch + 0.4, h = rows * pitch + 0.36, d = 1.5;
  pod.add(mesh(plate(0.7, 0.45, 0.7, 0.1), mats.joint, 0, 0.12, 0));
  const lift = 0.32 + h / 2;
  const x0 = side * 0.15;
  pod.add(mesh(plate(w, h, d, 0.2), mats.dark, x0, lift, 0));
  pod.add(mesh(plate(w + 0.06, 0.12, d * 0.9, 0.04), mats.armor, x0, lift + h / 2 - 0.02, -0.02));
  pod.add(mesh(new THREE.BoxGeometry(0.03, h * 0.6, 0.26), mats.red, side * (0.15 + w / 2 + 0.005), lift + h * 0.12, d * 0.22));
  // the front: a recessed face with the tubes in it
  pod.add(mesh(new THREE.BoxGeometry(w - 0.18, h - 0.18, 0.04), mats.joint, x0, lift, d / 2 - 0.02));
  const muzzles: THREE.Object3D[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = x0 + (c - (cols - 1) / 2) * pitch;
    const y = lift + ((rows - 1) / 2 - r) * pitch;
    pod.add(barrel(0.165, 0.1, mats.steel, x, y, d / 2 - 0.04, 16));
    pod.add(barrel(0.14, 0.1, mats.tube, x, y, d / 2 - 0.02, 16));
    const muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle-rocket';
    muzzle.position.set(x, y, d / 2 + 0.1);
    // the loaded rocket's red warhead in the tube: gone when it is fired, back once reloaded
    const head = mesh(new THREE.ConeGeometry(0.12, 0.24, 8).rotateX(Math.PI / 2), mats.warhead, 0, 0, -0.08);
    muzzle.add(head);
    muzzle.userData.warhead = head;
    pod.add(muzzle);
    muzzles.push(muzzle);
  }
  return { pod, muzzles };
}

export type MechModel = {
  setNightSteel?: (environment: THREE.Texture | null) => void;
  root: THREE.Group;
  build: MechBuild;
  /** the chassis: pelvis (its origin at the hips) and the two legs [left, right] */
  pelvis: THREE.Group;
  legs: LegParts[];
  cabin: THREE.Group;
  /** [left, right]: the walker's turn at the shoulder, the tanks' guns */
  arms: THREE.Group[];
  /** the walker's forearms [left, right], each on its arm: they turn up, down and aside at the elbow */
  elbows?: THREE.Group[];
  pods: THREE.Group[];
  mgMuzzles: THREE.Object3D[];
  rocketMuzzles: THREE.Object3D[];
  /** the back pack's two jets [left, right] */
  jets: Jet[];
  /** the cabin's headlamp beams (lit at night) */
  beams: THREE.Mesh[];
  /** the materials, kept for parts built later (an arm swap) */
  mats: Mats;
  tracks?: { advance: (forward: number, yaw: number) => void };
  /** the battle tank's machine gun on the turret roof: it pitches with the cannon */
  roofGun?: { mount: THREE.Group; muzzle: THREE.Object3D };
  /**
   * the battle tank's cannon: a shot runs its barrel (the arm) `travel` back and lets it run out
   * again, and rocks `body` (the whole tank under the root) away from the shot
   */
  cannon?: { body: THREE.Object3D; travel: number };
  /** the battle tank's searchlight: its swivel (turned to the sight) and its lens, where the world's lamp light comes from */
  searchlight?: { mount: THREE.Object3D; lens: THREE.Object3D };
  dino?: {
    neck: THREE.Group; head: THREE.Group; jaw: THREE.Group;
    setJaw: (angle: number) => void;
    eyes: THREE.Object3D[];
    eyeLamps: ReturnType<typeof headlampBeam>[];
    setHeadlights: (night: number) => void;
    tail: THREE.Group[]; tailSkid: THREE.Object3D; tailRestPitch: number;
  };
};

/**
 * Pose one leg in the root's frame: the hip joint at `hip`, the ankle reaching for
 * `ankle`, the foot turned by `yaw` (rad, + to the right, from the body's forward) and
 * tilted to the ground under it (`pitch` nose up, `roll` right side down).
 */
export function poseLeg(leg: LegParts, chassis: ChassisPart, hip: V3, ankle: V3, yaw: number, pitch: number, roll: number) {
  const bend = { x: -Math.sin(yaw), y: 0, z: Math.cos(yaw) };
  const solved = solveTwoBone(hip, ankle, chassis.thigh, chassis.shin, bend);
  const orient = (group: THREE.Group, from: V3, to: V3) => {
    const up = new THREE.Vector3(from.x - to.x, from.y - to.y, from.z - to.z).normalize();
    const fwd = new THREE.Vector3(bend.x, bend.y, bend.z);
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    const side = new THREE.Vector3().crossVectors(up, fwd);
    group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, up, fwd));
    group.position.set(from.x, from.y, from.z);
  };
  orient(leg.thigh, hip, solved.knee);
  orient(leg.shin, solved.knee, solved.ankle);
  leg.foot.position.set(solved.ankle.x, solved.ankle.y, solved.ankle.z);
  leg.foot.rotation.order = 'YXZ';
  leg.foot.rotation.set(-pitch, -yaw, roll);
}

/** Stand still on flat ground (the showroom, other players' mechs). */
export function standPose(model: MechModel) {
  const c = model.build.chassis;
  const hipY = standHeight(c);
  model.pelvis.position.set(0, hipY, 0);
  model.legs.forEach((leg, i) => {
    const x = (i === 0 ? 1 : -1) * c.hipWidth / 2;
    poseLeg(leg, c, { x, y: hipY, z: 0 }, { x, y: c.ankle, z: 0.15 }, 0, 0, 0);
  });
}

/**
 * Build the walking mech from its loadout (the tanks are built in tankModel and battleTankModel):
 * the sculpture's parts (walkerParts) on the rig's bones, in its tones as polished fills, whatever
 * paint the loadout carries. Until the parts are read the bones stand bare; they
 * are dressed the moment they are.
 */
export function buildMech(loadout?: Partial<MechLoadout>): MechModel {
  const build = resolveLoadout(loadout);
  const mats = walkerMaterials();
  const root = new THREE.Group();
  root.name = 'car-model';
  const body = buildWalker(build, mats);
  root.add(body.pelvis);
  for (const leg of body.legs) root.add(leg.thigh, leg.shin, leg.foot);
  // the built bits (pod faces, jets, beams) glued into a few meshes, one per material
  for (const part of body.baked) bake(part);
  const model: MechModel = {
    root, build,
    pelvis: body.pelvis, legs: body.legs,
    cabin: body.cabin,
    arms: body.arms, elbows: body.elbows, pods: body.pods.map((p) => p.pod),
    mgMuzzles: body.mgMuzzles,
    rocketMuzzles: interleave(body.pods[0].muzzles, body.pods[1].muzzles),
    jets: body.jets,
    beams: body.beams,
    mats,
  };
  const dress = (parts: NonNullable<ReturnType<typeof walkerParts>>) => {
    const skin = walkerSkin(parts);
    body.dress(parts, skin, model.build.arms, model.build.chassis);
    model.setNightSteel = walkerFinishSwitch(root, skin, mats);
    root.traverse((child) => { if (child instanceof THREE.Mesh) child.frustumCulled = false; });
  };
  const parts = walkerParts();
  if (parts) dress(parts);
  else void loadWalkerParts().then(dress, (error) => console.warn(error));
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.frustumCulled = false;
    if (!child.userData.beacon) child.castShadow = true;
  });
  standPose(model);
  root.userData.width = build.chassis.hipWidth + build.chassis.footWidth;
  return model;
}

/** Join chamfered sections from the hinge forward, leaving flat facets on the armor. */
function taperedArmor(sections: readonly [z: number, width: number, lower: number, upper: number][]) {
  const corners = sections.flatMap(([z, width, lower, upper]) => {
    const x = width / 2, h = upper - lower;
    return [
      [-x * 0.72, lower, z], [x * 0.72, lower, z],
      [x, lower + h * 0.20, z], [x * 0.77, upper - h * 0.27, z],
      [x * 0.32, upper, z], [-x * 0.32, upper, z],
      [-x * 0.77, upper - h * 0.27, z], [-x, lower + h * 0.20, z],
    ];
  });
  const vertices: number[] = [];
  const triangle = (a: number, b: number, c: number) => vertices.push(...corners[a], ...corners[b], ...corners[c]);
  const sides = 8;
  for (let section = 1; section < sections.length; section++) {
    const rear = (section - 1) * sides, front = section * sides;
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      triangle(rear + i, rear + next, front + i);
      triangle(rear + next, front + next, front + i);
    }
  }
  const last = corners.length - sides;
  for (let i = 1; i < sides - 1; i++) {
    triangle(0, i + 1, i);
    triangle(last, last + i, last + i + 1);
  }
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * The T-rex's colours, in the dragon's make but its own: a near-black hull (the dragon's is dark grey),
 * warm amber trim and hub rings (the dragon's are lemon yellow), gunmetal plates underneath (the
 * dragon's are light grey), black joints, orange glow in the slits and red slit eyes.
 */
export const DINO_COLORS = { hull: '#2a2c30', dark: '#3a3d43', joint: '#151619', under: '#7d838c', trim: '#ffb11c', steel: '#b6bec6' };
/** The eyes' red glow (past 1, so the bloom takes it); lit as headlamps they go on toward white, as the dragon's. */
const DINO_EYE_GLOW = [4.6, 0.02, 0.008] as const;
export const DINO_JAW_REST = 0.205;

/** The T-rex's materials: plain polished paint as the dragon's (no painted seams), under the walker's names
 * (`panel` is the amber trim, `visor` the orange glow), with the gunmetal underside and the eyes' glass. */
export function dinoMaterials() {
  const phong = (color: string, extra: THREE.MeshPhongMaterialParameters = {}) =>
    cityHaze(new THREE.MeshPhongMaterial({ color, shininess: 34, specular: new THREE.Color('#5a5650'), ...extra }));
  const mats: Mats = polishGiant({
    armor: phong(DINO_COLORS.hull, { shininess: 40 }),
    panel: phong(DINO_COLORS.trim, { emissive: new THREE.Color('#2a1a00'), shininess: 50 }),
    dark: phong(DINO_COLORS.dark, { shininess: 46 }),
    joint: phong(DINO_COLORS.joint, { shininess: 70, specular: new THREE.Color('#7d838a') }),
    steel: phong(DINO_COLORS.steel, { shininess: 110, specular: new THREE.Color('#e4e8ec') }),
    rubber: phong('#1c1d1e', { shininess: 12, specular: new THREE.Color('#222222') }),
    tube: phong('#0e0f11'),
    bell: phong('#a4aab0', { shininess: 110, specular: new THREE.Color('#e4e8ec'), side: THREE.DoubleSide }),
    soot: phong('#141312', { shininess: 8, side: THREE.BackSide }),
    red: phong(DINO_COLORS.hull),
    glass: phong('#c98b35', { emissive: new THREE.Color('#4a2a08'), shininess: 140, specular: new THREE.Color('#fff4dc') }),
    hazard: phong(DINO_COLORS.trim),
    orange: phong('#e5761c', { shininess: 60 }),
    warhead: phong('#e2261b', { emissive: new THREE.Color('#4a0802'), shininess: 90, specular: new THREE.Color('#ffd2c8') }),
    lamp: new THREE.MeshBasicMaterial({ color: '#ffe2a0' }),
    // the glow in the slits: orange, brighter than white so the bloom takes it
    visor: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 0.58, 0.07) }),
    redLamp: new THREE.MeshBasicMaterial({ color: new THREE.Color(...DINO_EYE_GLOW) }),
  });
  const belly = metalSheen(phong(DINO_COLORS.under, { shininess: 46 }), 0.45);
  // one Color a paint, shared by every material wearing it, so the garage repaints them all at once
  mats.red.color = mats.armor.color;
  mats.hazard.color = mats.panel.color;
  return { mats, belly, eye: mats.redLamp };
}

/** How big the T-rex's rockets are against a walker's: as big in flight as the ones that show loaded in its pods. */
export const DINO_ROCKET_SCALE = 9;

export function buildDinoMech(paint: string, _accent?: string): MechModel {
  // its own chassis, not the stock one it is built on: the legs pace to its speed and stride
  // (with the stock 20 km/h one they planned steps for a third of its pace: the body ran on
  // ahead of the feet and sank down to reach them)
  const loadout = resolveLoadout({ chassis: DINO_CHASSIS.id, arms: 'flame', shoulders: 'rk6', paint });
  const build = { ...loadout, chassis: DINO_CHASSIS, shoulders: { ...loadout.shoulders, rocketScale: DINO_ROCKET_SCALE, rocketPaint: 'black' as const } };
  /** `belly`: the underside, jaw to tail tip, in gunmetal */
  const { mats, belly, eye: eyeMaterial } = dinoMaterials();
  const warhead = mats.warhead;
  const c = build.chassis;
  // the walker's bones, bare: the dinosaur dresses them its own way
  const { pelvis, mount, legs, jets } = chassisBones();
  const root = new THREE.Group();
  root.name = 'car-model';
  root.add(pelvis);
  /** Faceted armour: flat faces, hard creases, no bevelled boxes. */
  const F = (at: THREE.Object3D, material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number,
    chamfer = 0.18, back = 1, front = 1) => {
    const part = mesh(facet(w, h, d, chamfer, back, front), material, x, y, z);
    at.add(part);
    return part;
  };
  const put = (at: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) => {
    const part = mesh(geometry, material, x, y, z);
    at.add(part);
    return part;
  };
  /** Pieces gathered by material, laid on a part as one mesh each. */
  type Pieces = HubPieces & Record<'dark' | 'under' | 'glow', THREE.BufferGeometry[]>;
  const pieces = (): Pieces => ({ armor: [], stripe: [], joint: [], steel: [], dark: [], under: [], glow: [] });
  const PIECE_MATERIAL: Record<keyof Pieces, THREE.Material> = {
    armor: mats.armor, stripe: mats.panel, joint: mats.joint, steel: mats.steel, dark: mats.dark, under: belly, glow: mats.visor,
  };
  const lay = (at: THREE.Object3D, into: Pieces) => {
    for (const name of Object.keys(into) as (keyof Pieces)[]) if (into[name].length) put(at, fuse(into[name]), PIECE_MATERIAL[name]);
  };
  /** The meshes of `part` (not yet on anything) put straight on `at` with their places in their geometry, to bake with the rest. */
  const flatten = (part: THREE.Object3D, at: THREE.Object3D) => {
    part.updateMatrixWorld(true);
    part.traverse(child => {
      if (!(child instanceof THREE.Mesh)) return;
      const geometry = (child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone()).applyMatrix4(child.matrixWorld);
      if (child.matrixWorld.determinant() < 0) {
        // mirrored: each triangle turned back the right way out
        for (const attribute of Object.values(geometry.attributes) as THREE.BufferAttribute[]) {
          for (let i = 0; i < attribute.count; i += 3) for (let k = 0; k < attribute.itemSize; k++) {
            const second = attribute.getComponent(i + 1, k);
            attribute.setComponent(i + 1, k, attribute.getComponent(i + 2, k));
            attribute.setComponent(i + 2, k, second);
          }
        }
      }
      at.add(new THREE.Mesh(geometry, child.material));
    });
  };

  // ── the body, one beast from the head to the tail: a chain of twelve-sided armour sleeves, each reaching in under
  // the flared lip of the one before it, a black gasket showing where they part as it bends: the rump between the
  // legs, the chest out ahead of it on the waist, the neck rising off the chest's front, the head on its end and the
  // tail behind, the back line running on from one to the next. Down the spine amber plates in chevrons either side
  // of a black keel, across the belly gunmetal bands, on the flanks vents of upright glowing slits.
  const half = c.hipWidth / 2;
  /** How wide face `k` of the twelve is where the section is (half across, half up). */
  const faceWidth = ([rx, ry]: number[], k: number) => {
    const a0 = (k + 0.5) / SIDES * Math.PI * 2, a1 = a0 + Math.PI * 2 / SIDES;
    return Math.hypot(rx * (Math.cos(a1) - Math.cos(a0)), ry * (Math.sin(a1) - Math.sin(a0)));
  };
  /** The plates on the stretches of the body between its rings `from` … `to`. */
  const dress = (into: Pieces, rings: Ring[], from = 0, to = rings.length - 1) => {
    for (let i = from; i < to; i++) {
      const at = ringAt(rings[i], rings[i + 1]), z0 = rings[i][0], z1 = rings[i + 1][0];
      const chevron = Math.min(0.2, (z1 - z0) * 0.25);
      into.stripe.push(faceTile(at, 1, z0 + 0.07 + chevron, z1 - 0.07, 0.09, 0.04, 0.04, s => chevron * s));
      into.stripe.push(faceTile(at, 3, z0 + 0.07 + chevron, z1 - 0.07, 0.09, 0.04, 0.04, s => chevron * (1 - s)));
      into.joint.push(faceTile(at, 2, z0 + 0.04, z1 - 0.04, 0.06, 0.03, faceWidth(at((z0 + z1) / 2), 2) * 0.28));
      // under the belly two plates bent round it, either side of a seam down the middle
      for (const [from, to] of [[228, 268], [272, 312]]) into.under.push(bandTile(at, from * Math.PI / 180, to * Math.PI / 180, z0 + 0.06, z1 - 0.06, 0.07, 0.035));
    }
  };
  /** A vent low on both flanks of the stretch after ring `i`, from z0 to z1: a black panel, `n` upright glowing slits in it. */
  const gills = (into: Pieces, rings: Ring[], i: number, z0: number, z1: number, n: number) => {
    const at = ringAt(rings[i], rings[i + 1]);
    for (const side of [-1, 1]) {
      into.joint.push(faceTile(at, side > 0 ? 11 : 5, z0, z1, 0.05, 0.02, 0.04));
      for (let j = 0; j < n; j++) {
        const z = THREE.MathUtils.lerp(z0 + 0.1, z1 - 0.1, n === 1 ? 0.5 : j / (n - 1));
        const [rx, ry, yc] = at(z);
        into.glow.push(pieceAt(facet(0.06, ry * 0.34, 0.07, 0.02), side * (rx * Math.cos(Math.PI / SIDES) + 0.06), yc, z));
      }
    }
  };
  /**
   * One sleeve of the tail or the neck, from its pivot (0) back along −z, `length` long, `rx` × `ry` round: a black
   * gasket reaching forward under the lip of the one before it, the armour narrowing a little to a flared lip at
   * its end (`point`: closing instead to an amber tip); its plates as the body's, a glowing strip low on either flank.
   */
  const sleeve = (into: Pieces, length: number, rx: number, ry: number, point = false) => {
    const ring = (z: number, k: number): Ring => [z, rx * k, ry * k, 0];
    into.joint.push(ringSkin([ring(-0.12, 0.84), ring(0.26, 0.84)]));
    const rings = point ? [ring(-length - 0.3, 0.5), ring(-length + 0.08, 0.9), ring(-0.02, 1)]
      : [ring(-length - 0.04, 0.97), ring(-length + 0.08, 0.9), ring(-0.02, 1)];
    into.armor.push(ringSkin(rings));
    dress(into, rings, 1, 2);
    if (point) into.stripe.push(ringSkin([ring(-length - 0.66, 0.04), ring(-length - 0.26, 0.54)]));
    const at = ringAt(rings[1], rings[2]), width = faceWidth(at(-length / 2), 10);
    for (const k of [10, 6]) {
      into.joint.push(faceTile(at, k, -length * 0.84, -0.14, 0.03, 0.012, width / 2 - 0.075));
      into.glow.push(faceTile(at, k, -length * 0.8, -0.18, 0.05, 0.012, width / 2 - 0.038));
    }
  };

  /** Every piece of `into` moved by `matrix`: built along their own axis, then set into place. */
  const place = (into: Pieces, matrix: THREE.Matrix4) => {
    for (const name of Object.keys(into) as (keyof Pieces)[]) for (const geometry of into[name]) geometry.applyMatrix4(matrix);
    return into;
  };
  // It stands upright, as the city-wrecking lizards of the films do: the rump round about the hips, leaning back
  // toward the ground behind; the trunk rising steeply off it on the waist, the belly heavy in front; the tail hanging
  // off the rump's back and dragging. Each is built along its own axis and then tilted up (forward up, back down).
  const RUMP_TILT = 0.6, CHEST_TILT = 1.0;
  const rumpAxis = new THREE.Matrix4().makeRotationX(-RUMP_TILT);
  const chestAxis = new THREE.Matrix4().makeRotationX(-CHEST_TILT);

  // the rump, the legs coming out of the middle of it, the hip joints in round housings on its flanks
  // Carry the belly arc through the waist. Deepen the lower faces without
  // moving the spine, which seats the neck and tail.
  const RUMP: Ring[] = [[-1.42, 0.96, 0.88, 0.0], [-0.95, 1.14, 1.08, 0.0], [-0.25, 1.24, 1.3, -0.12], [0.45, 1.24, 1.37, -0.21],
    [0.85, 1.16, 1.335, -0.245]];
  {
    const into = pieces();
    into.armor.push(ringSkin(RUMP));
    dress(into, RUMP);
    gills(into, RUMP, 0, -1.32, -1.02, 3);
    place(into, rumpAxis);
    for (const side of [-1, 1]) {
      // the hip's housing: domed inside the rump, its face just inside the thigh, an amber rim round the face studded with bolts
      const r = 0.94, hx = side * (half - 0.6), face = 0.1 * r;
      into.joint.push(pieceAt(spun([[0, -0.64 * r], [0.45 * r, -0.61 * r], [0.75 * r, -0.53 * r], [0.93 * r, -0.41 * r],
        [r, -0.3 * r], [r, face - 0.3 * r], [0.975 * r, face - 0.14 * r], [0.93 * r, face - 0.04 * r], [0.9 * r, face],
        [0.74 * r, face], [0.73 * r, face - 0.07 * r], [0, face - 0.07 * r]], side, 40), hx));
      into.stripe.push(pieceAt(spun([[0.74 * r, face - 0.02], [0.93 * r, face - 0.02], [0.93 * r, face + 0.04], [0.91 * r, face + 0.07],
        [0.76 * r, face + 0.07], [0.74 * r, face + 0.04], [0.74 * r, face - 0.02]], side, 40), hx));
      for (let i = 0; i < 10; i++) {
        const a = (i + 0.5) / 10 * Math.PI * 2;
        into.steel.push(pieceAt(new THREE.CylinderGeometry(0.045, 0.055, 0.06, 6).rotateZ(Math.PI / 2),
          hx + side * (face + 0.09), Math.sin(a) * 0.835 * r, Math.cos(a) * 0.835 * r));
      }
    }
    lay(pelvis, into);
  }

  // the trunk on the waist, which turns in the rump's front: the belly deep and heavy in front, a broad chest above
  // it, closing in to the shoulders and the neck's root; a black gasket under its lip reaching down into the rump
  mount.position.set(0, 0, RUMP[RUMP.length - 1][0] - 0.4).applyMatrix4(rumpAxis);
  const cabin = new THREE.Group();
  cabin.name = 'dino-waist';
  mount.add(cabin);
  const CHEST: Ring[] = [[-0.41, 1.18, 1.32, -0.22], [-0.25, 1.26, 1.425, -0.285], [0.45, 1.44, 1.46, -0.3], [1.1, 1.46, 1.435, -0.255],
    [1.7, 1.3, 1.24, -0.1], [2.2, 1.0, 0.94, 0.14], [2.5, 0.82, 0.76, 0.22]];
  /** a point along the trunk's own axis (x across, y toward the back, z up it), in the waist's frame */
  const onTrunk = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(chestAxis);
  {
    const into = pieces();
    into.joint.push(ringSkin([[-0.8, 1.08, 1.04, -0.02], [-0.1, 1.08, 1.04, -0.04]]));
    into.armor.push(ringSkin(CHEST));
    dress(into, CHEST, 1);
    gills(into, CHEST, 2, 0.56, 1.0, 4);
    lay(cabin, place(into, chestAxis));
  }
  const pods: THREE.Group[] = [];
  /** Six tubes a pod; a double right click fires them all, left and right in turn. */
  const podTubes: THREE.Object3D[][] = [];
  // a rocket pod on either shoulder, lying on the back along the trunk and rolled out on its slope, the tubes up the
  // trunk's line: an amber frame round the black face, the noses of the rockets in it standing out of steel rings.
  // What sits in a tube is the rocket that flies, at the size it flies (DINO_ROCKET_SCALE against a walker's).
  const POD = { across: 0.42, rows: 0.42, width: 1.08, depth: 1.04, length: 1.5, roll: 0.6 };
  const rocket = buildMechRocket('black');
  rocket.geometry.computeBoundingBox();
  /** the loaded rocket's size in the pod's frame, and how far its nose stands out of the face */
  const loadedScale = DINO_ROCKET_SCALE / DINO_SCALE, face = POD.length / 2 + 0.11;
  const seat = face + 0.22 - rocket.geometry.boundingBox!.max.z * loadedScale;
  for (const side of [-1, 1]) {
    const pod = new THREE.Group();
    pod.name = 'dino-rocket-pod';
    // where the slope of the shoulder is rolled by POD.roll, the pod's underside on it
    const [rx, ry, yc] = ringAt(CHEST[4], CHEST[5])(1.75);
    const contact = new THREE.Vector2(rx * Math.sin(POD.roll), yc + ry * Math.cos(POD.roll));
    const normal = new THREE.Vector2(Math.sin(POD.roll) / rx, Math.cos(POD.roll) / ry).normalize();
    const centre = contact.addScaledVector(normal, POD.depth / 2 + 0.02);
    pod.position.copy(onTrunk(side * centre.x, centre.y, 1.75));
    pod.rotation.set(-CHEST_TILT, 0, -side * POD.roll);
    cabin.add(pod);
    pods.push(pod);
    F(pod, mats.armor, POD.width, POD.depth, POD.length, 0, 0, 0, 0.16);
    F(pod, mats.joint, POD.width - 0.2, 0.12, POD.length - 0.2, 0, -POD.depth / 2 - 0.02, -0.05, 0.04);
    F(pod, mats.panel, POD.width + 0.06, POD.depth + 0.06, 0.12, 0, 0, POD.length / 2 - 0.03, 0.08);
    F(pod, mats.joint, POD.width - 0.1, POD.depth - 0.1, 0.14, 0, 0, face - 0.07, 0.05);
    F(pod, mats.visor, 0.05, 0.08, 1.0, side * (POD.width / 2 + 0.01), 0.12, -0.12, 0.02);
    const tubes: THREE.Object3D[] = [];
    for (const y of [POD.rows / 2, -POD.rows / 2]) for (const x of [-POD.across / 2, POD.across / 2]) {
      put(pod, new THREE.TorusGeometry(0.18, 0.03, 6, 16), mats.steel, x, y, face + 0.01);
      const tube = new THREE.Object3D();
      tube.name = 'dino-rocket-tube';
      tube.position.set(x, y, seat);
      const loaded = rocket.clone();
      loaded.scale.setScalar(loadedScale);
      // (its fins on the diagonals, so they keep inside the pod)
      loaded.rotation.z = Math.PI / 4;
      tube.add(loaded);
      tube.userData.warhead = loaded;
      pod.add(tube);
      tubes.push(tube);
    }
    podTubes.push(tubes);
  }

  // ── neck: two thick sleeves leaning forward off the top of the trunk, the head on the end of the second
  const neck = new THREE.Group();
  neck.name = 'dino-neck';
  neck.position.copy(onTrunk(0, 0.2, 2.4));
  cabin.add(neck);
  const NECK_RISE = 0.65;
  let neckLength = 0;
  {
    const into = pieces();
    for (const { length, rx, ry } of [{ length: 0.69, rx: 0.84, ry: 0.8 }, { length: 0.63, rx: 0.76, ry: 0.72 }]) {
      const part = pieces();
      sleeve(part, length, rx, ry);
      // built back along −z from its pivot: turned to run forward, set on along the neck and raised
      place(part, new THREE.Matrix4().makeRotationX(-NECK_RISE).multiply(new THREE.Matrix4().makeTranslation(0, 0, neckLength))
        .multiply(new THREE.Matrix4().makeRotationY(Math.PI)));
      for (const name of Object.keys(part) as (keyof Pieces)[]) into[name].push(...part[name]);
      neckLength += length;
    }
    lay(neck, into);
  }

  // ── head: low crown, sloping bridge and a rounded, downturned nose.
  const head = new THREE.Group();
  head.name = 'dino-head';
  const throatY = -0.30;
  head.position.set(0, 0, neckLength + 0.04).applyAxisAngle(new THREE.Vector3(1, 0, 0), -NECK_RISE);
  head.scale.setScalar(0.88);
  neck.add(head);
  // The head pivots around the flame's axis while the skull sits above it.
  const skull = new THREE.Group();
  skull.position.y = -throatY;
  head.add(skull);
  /** the skull's sections from the back of the head to the snout: [z, half across, underside, top] */
  const SKULL = [
    [-0.81, 0.31, 0.16, 0.72], [-0.66, 0.58, 0.01, 0.96], [-0.42, 0.74, -0.12, 1.12], [-0.1, 0.82, -0.17, 1.2],
    [0.3, 0.85, -0.13, 1.19], [0.63, 0.8, -0.055, 1.1], [0.95, 0.695, -0.035, 0.97], [1.25, 0.61, -0.075, 0.855],
    [1.68, 0.55, -0.145, 0.765], [2, 0.525, -0.19, 0.68], [2.22, 0.5, -0.2, 0.585], [2.4, 0.445, -0.17, 0.455],
    [2.53, 0.36, -0.135, 0.285], [2.59, 0.245, -0.1, 0.105], [2.6, 0.17, -0.05, 0.035],
  ];
  const headAt = (z: number) => {
    z = Math.min(z, SKULL[SKULL.length - 1][0]);
    const i = Math.max(1, SKULL.findIndex(([at]) => at >= z));
    const [z0, ...a] = SKULL[i - 1], [z1, ...b] = SKULL[i], t = THREE.MathUtils.clamp((z - z0) / (z1 - z0), 0, 1);
    const [half, bottom, top] = a.map((value, j) => THREE.MathUtils.lerp(value, b[j], t));
    return { half, bottom, top };
  };
  {
    const into = pieces();
    const rings = SKULL.map(([z, half, bottom, top]) => headLoop(12, half, bottom, top, z, 0.3));
    into.armor.push(skinOver(rings, 0.42));
    skullPlates(into, rings, z => headAt(z).half);
    // A continuous rim beds the tooth roots all the way around the tip.
    into.dark.push(skinOver(SKULL.slice(5, -1).map(([z, half, bottom]) =>
      headLoop(10, half * 0.97, bottom - 0.065, bottom + 0.14, z, 0.65, 0.8)), 0.4));
    // where the neck goes in under the back of the skull: a black gasket round its end
    into.joint.push(ringSkin([[-0.55, 0.66, 0.62, 0], [0.05, 0.66, 0.62, 0]])
      .applyMatrix4(new THREE.Matrix4().makeTranslation(0, throatY, 0).multiply(new THREE.Matrix4().makeRotationX(-NECK_RISE))));
    lay(skull, into);
  }
  skull.add(mesh(taperedArmor([
    [0.55, 1.02, -0.19, -0.08], [1.42, 0.84, -0.19, -0.08], [2.34, 0.35, -0.16, -0.03],
  ]), mats.tube));
  skull.add(barrel(0.22, 0.14, mats.steel, 0, throatY, 0.50), barrel(0.14, 0.16, mats.visor, 0, throatY, 0.52));
  const jaw = new THREE.Group();
  jaw.name = 'dino-jaw';
  jaw.position.set(0, -0.16, 0.35);
  jaw.rotation.x = DINO_JAW_REST;
  skull.add(jaw);
  // A deep hinge, a scooped lower tooth line and a raised chin.
  const mandible = [[-0.38, 0.36, -0.19, 0.12], [-0.13, 0.68, -0.4, 0.14], [0.23, 0.69, -0.5, -0.02],
    [0.67, 0.55, -0.45, -0.14], [1.36, 0.48, -0.45, -0.13], [1.84, 0.44, -0.44, -0.06],
    [2.03, 0.37, -0.38, 0.01], [2.12, 0.25, -0.23, -0.025]];
  put(jaw, skinOver(mandible.map(([z, half, bottom, top]) => headLoop(12, half, bottom, top, z, 0.7)), 0.35), belly);
  put(jaw, taperedArmor([[0.24, 1.06, -0.17, 0], [0.72, 0.94, -0.22, -0.1],
    [1.45, 0.79, -0.2, -0.09], [1.98, 0.61, -0.17, 0]]), mats.joint);
  const mouth = new THREE.Object3D();
  mouth.name = 'muzzle-dino-mouth';
  mouth.position.z = 0.70;
  head.add(mouth);
  {
    // the jaw's hinges: round hubs on the cheeks
    const hinges = pieces();
    hingeHub(hinges, -0.12, 0.4, 0.24, headAt(0.4).half * 0.86, true, true, 0.6);
    lay(skull, hinges);
  }

  const claws: THREE.Group[] = [];
  const eyes: THREE.Object3D[] = [];
  const eyeLamps: ReturnType<typeof headlampBeam>[] = [];
  for (const side of [-1, 1]) {
    // a red slit eye in a black frame, set into the flank under the brow
    const eyeZ = 0.62, eyeY = 0.65, eyeX = headAt(eyeZ).half, eyeSize = 0.84;
    const eye = new THREE.Group();
    eye.name = 'dino-eye';
    // Clear the widest skull ring under the glass on both sides.
    eye.position.set(side * (headAt(0.3).half + 0.01), eyeY, 0.46);
    eye.rotation.y = -side * 0.03;
    eye.add(slitEye(mats.joint, eyeMaterial, side, eyeSize));
    flatten(eye, skull);
    const eyeMuzzle = new THREE.Object3D();
    eyeMuzzle.name = 'muzzle-dino-eye';
    eyeMuzzle.position.set(0, 0, 0.25).applyEuler(new THREE.Euler(0.1, -side * 0.1, 0)).add(new THREE.Vector3(side * (eyeX + 0.04), eyeY, eyeZ + 0.02));
    skull.add(eyeMuzzle);
    eyes.push(eyeMuzzle);
    const beam = headlampBeam(6);
    beam.name = 'dino-eye-headlight';
    beam.position.copy(slitLampPosition(eye, side, eyeSize)).sub(eyeMuzzle.position);
    beam.rotation.x = 0.47;
    // as wide as the light it casts on the ground (the shader's cone: ~24° across, ~20° up and down)
    beam.scale.set(3.56, 2.9, 1.3);
    eyeMuzzle.add(beam);
    eyeLamps.push(beam);
    // Recurved upper teeth; the shorter lower ones sit between them, inside the upper row.
    const teeth = [0.2, 0.25, 0.32, 0.36, 0.31, 0.39, 0.33, 0.29, 0.24];
    teeth.forEach((length, i) => {
      const z = 0.78 + i * 0.199;
      const { half, bottom } = headAt(z);
      put(skull, talon(length, 0.094, 0.5, 8, 3).rotateX(1.46), mats.steel, side * half * 0.72, bottom + 0.025, z);
      put(jaw, talon(length * 0.7, 0.07, -0.42, 8, 3).rotateX(-1.51), mats.steel,
        side * half * 0.6, -0.13 + 0.08 * Math.abs(i - 3) / 5, z - 0.44);
    });
    for (const x of [0.085, 0.25]) {
      put(skull, talon(0.24, 0.081, 0.42, 8, 3).rotateX(1.42), mats.steel, side * x, -0.125, 2.48 - x * 0.1);
      put(jaw, talon(0.16, 0.067, -0.36, 8, 3).rotateX(-1.5), mats.steel, side * x * 0.88, -0.035, 2.04 - x * 0.1);
    }

    // ── arms, small under the chest: a round shoulder hub, an upper arm hanging to a round elbow, a forearm
    // reaching forward with an amber plate on it, three steel claws hooked down
    const claw = new THREE.Group();
    claw.position.copy(onTrunk(side * 1.28, -0.7, 1.5));
    claw.rotation.x = -0.27;
    claw.scale.setScalar(0.85);
    cabin.add(claw);
    claws.push(claw);
    const arm = pieces();
    hingeHub(arm, 0, 0, 0.36, 0.3, true, true, 0.6);
    arm.armor.push(extruded([...arcRound(0, 0.32, 0, Math.PI, 10), [-0.3, -0.4], [-0.08, -0.78],
      ...arcRound(-0.8, 0.22, Math.PI, 2 * Math.PI, 8).map(([z, y]) => [z + 0.2, y]), [0.36, -0.42], [0.3, -0.16]], 0.46, 0.06));
    arm.dark.push(extruded([...arcRound(-0.8, 0.2, Math.PI / 2, 1.5 * Math.PI, 8).map(([z, y]) => [z + 0.2, y]),
      [0.82, -0.92], [0.96, -0.78], [0.84, -0.62]], 0.38, 0.05));
    for (const s of [-1, 1]) arm.stripe.push(pieceAt(extruded([[0.34, -0.68], [0.8, -0.7], [0.84, -0.84], [0.34, -0.9]], 0.05, 0.015), s * 0.2));
    hingeHub(arm, -0.8, 0.2, 0.19, 0.22, true, true, 0.5);
    for (const x of [-0.12, 0, 0.12]) arm.steel.push(pieceAt(talon(0.36, 0.07, 1.2), x, -0.76, 0.9, 0.2));
    lay(claw, arm);
  }

  // ── legs: round at every joint, as the dragon's, but built their own way. The thigh a massive drumstick,
  // round about the hip at its top and about the knee at its foot, amber and gunmetal plates on its flanks;
  // the shin a fork of two struts round the thigh's knee end and the foot's ankle knuckle, a window in each
  // strut onto the ram between them, an armoured guard down its front; hubs with amber rings at the hip,
  // knee and ankle. The foot three splayed toes with amber knuckle caps and steel talons, a dewclaw inside.
  // (Built in the legs' frames as poseLeg turns them: down −y from the joint, the knee bending to +z.)
  const tl = c.thigh, sl = c.shin, sole = -c.ankle;
  const THIGH = { top: 0.64, end: 0.48, wide: 1.15, narrow: 0.9 };
  /** the shin's struts: their middles this far out, this thick; round this much about the knee and the ankle */
  const STRUT = { x: 0.6, thick: 0.22, top: 0.46, end: 0.36 };
  for (const [index, leg] of legs.entries()) {
    const side = index === 0 ? 1 : -1;
    const { thigh, shin, foot } = leg;
    root.add(thigh, shin, foot);

    const upper = pieces();
    upper.armor.push(taperDown(extruded([
      ...arcRound(0, THIGH.top, 0, Math.PI, 16),
      [-0.74, -0.45], [-0.76, -0.95], [-0.64, -1.45], [-0.5, -1.82],
      ...arcRound(-tl, THIGH.end, Math.PI, 2 * Math.PI, 12),
      [0.6, -1.72], [0.82, -1.3], [0.9, -0.8], [0.8, -0.32],
    ], THIGH.wide, 0.12), THIGH.wide, THIGH.narrow, tl));
    // on both flanks an amber plate over the front of the thigh, a gunmetal one behind with three glowing slits
    const amber = extruded([[0.1, -0.74], [0.84, -0.64], [0.8, -1.3], [0.52, -1.66], [0.1, -1.5]], 0.08, 0.03);
    const plate = extruded([[-0.66, -0.74], [-0.02, -0.78], [-0.02, -1.42], [-0.52, -1.6]], 0.08, 0.03);
    for (const s of [-1, 1]) {
      upper.stripe.push(taperDown(pieceAt(amber, s * (THIGH.wide / 2 + 0.02)), THIGH.wide, THIGH.narrow, tl));
      upper.under.push(taperDown(pieceAt(plate, s * (THIGH.wide / 2 + 0.02)), THIGH.wide, THIGH.narrow, tl));
      for (const row of [0, 1, 2]) {
        upper.glow.push(taperDown(pieceAt(facet(0.06, 0.065, 0.4, 0.02), s * (THIGH.wide / 2 + 0.065), -0.98 - row * 0.16, -0.34 + row * 0.03, 0.25),
          THIGH.wide, THIGH.narrow, tl));
      }
    }
    // the hip's hub on the thigh's flanks
    hingeHub(upper, 0, 0, 0.58, THIGH.wide / 2 + 0.04);
    lay(thigh, upper);

    const lower = pieces();
    const strut = extruded([
      ...arcRound(0, STRUT.top, 0, Math.PI, 16),
      [-0.5, -0.45], [-0.44, -1.1], [-0.4, -1.7],
      ...arcRound(-sl, STRUT.end, Math.PI, 2 * Math.PI, 12),
      [0.42, -1.7], [0.48, -1.1], [0.54, -0.45],
    ], STRUT.thick, 0.05, [slot(-0.02, -0.62, -1.52, 0.15)]);
    const strip = extruded([[0.2, -0.5], [0.5, -0.47], [0.44, -1.4], [0.2, -1.4]], 0.07, 0.025);
    for (const s of [-1, 1]) {
      lower.armor.push(pieceAt(strut, s * STRUT.x));
      lower.stripe.push(pieceAt(strip, s * (STRUT.x + STRUT.thick / 2 + 0.02)));
    }
    // the ram between the struts: a black sleeve on a steel pin under the knee, its rod down to a pin over the ankle
    lower.joint.push(new THREE.CylinderGeometry(0.2, 0.2, 0.8, 20).translate(0, -0.88, -0.04));
    for (const y of [-0.5, -1.24]) lower.dark.push(new THREE.CylinderGeometry(0.245, 0.245, 0.1, 20).translate(0, y, -0.04));
    lower.steel.push(new THREE.CylinderGeometry(0.1, 0.1, 0.62, 14).translate(0, -1.55, -0.04));
    for (const y of [-0.36, -1.86]) lower.steel.push(new THREE.CylinderGeometry(0.09, 0.09, STRUT.x * 2, 14).rotateZ(Math.PI / 2).translate(0, y, -0.04));
    lower.steel.push(new THREE.CylinderGeometry(0.16, 0.16, STRUT.x * 2 + 0.1, 18).rotateZ(Math.PI / 2));
    // the guard down its front, between the struts, an amber plate on it
    lower.dark.push(extruded([[0.34, -0.3], [0.58, -0.4], [0.64, -0.95], [0.56, -1.55], [0.4, -1.78], [0.3, -1.6], [0.32, -0.9]], STRUT.x * 2 - STRUT.thick - 0.02, 0.06));
    lower.stripe.push(extruded([[0.57, -0.5], [0.64, -0.5], [0.69, -0.95], [0.62, -1.45], [0.553, -1.45], [0.62, -0.95]], 0.62, 0.025));
    lower.glow.push(pieceAt(facet(0.5, 0.06, 0.06, 0.02), 0, -1.62, 0.5, -0.5));
    // hubs at the knee and the ankle, on the struts' outer faces
    hingeHub(lower, 0, 0, 0.44, STRUT.x + STRUT.thick / 2);
    hingeHub(lower, -sl, 0, 0.33, STRUT.x + STRUT.thick / 2);
    lay(shin, lower);

    const paw = pieces();
    // the knuckle up to the ankle, between the struts: round about the hinge, flaring onto the instep
    paw.armor.push(extruded([...arcRound(0, 0.32, 0, Math.PI, 12), [-0.52, -0.36], [0.48, -0.36]], STRUT.x * 2 - STRUT.thick - 0.04, 0.05));
    paw.steel.push(new THREE.CylinderGeometry(0.12, 0.12, STRUT.x * 2 - STRUT.thick + 0.02, 14).rotateZ(Math.PI / 2));
    // the body of the foot, a gunmetal cap over the heel, a black sole
    paw.dark.push(extruded([[-0.78, sole + 0.04], [0.56, sole + 0.04], [0.64, -0.32], [0.36, -0.14], [-0.34, -0.14], [-0.66, -0.26], [-0.84, -0.46]], 1.3, 0.1));
    paw.armor.push(extruded([[-0.88, -0.44], [-0.68, -0.13], [-0.34, -0.07], [-0.32, -0.2], [-0.62, -0.27], [-0.76, -0.44]], 1.1, 0.04));
    paw.joint.push(extruded([[-0.9, sole], [0.64, sole], [0.7, sole + 0.1], [-0.94, sole + 0.1]], 1.42, 0.04));
    // three toes splayed out, each of two joints, an amber cap over its knuckle and a steel talon hooked down off its end
    for (const toe of [-1, 0, 1]) {
      const yaw = toe * 0.3, x = toe * 0.4, long = toe ? 0.9 : 1;
      paw.dark.push(pieceAt(extruded([[0.3, sole + 0.04], [0.92, sole + 0.04], [0.98, -0.3], [0.7, -0.2], [0.3, -0.22]], 0.42, 0.08), x, 0, 0, 0, yaw));
      paw.dark.push(pieceAt(extruded([[0.86, sole + 0.04], [1.2 * long, sole + 0.04], [1.3 * long, sole + 0.18], [1.24 * long, -0.34], [0.98, -0.28],
        [0.86, -0.36]], 0.36, 0.07), x, 0, 0, 0, yaw));
      paw.stripe.push(pieceAt(extruded([[0.5, -0.22], [0.82, -0.17], [0.98, -0.27], [0.86, -0.32], [0.52, -0.28]], 0.38, 0.03), x, 0, 0, 0, yaw));
      const tip = 1.24 * long;
      paw.steel.push(pieceAt(talon(0.62 * long, 0.14, 1.0), x + Math.sin(yaw) * tip, -0.37, Math.cos(yaw) * tip, 0, yaw));
    }
    // a dewclaw on the inside of the heel, hooked back
    paw.steel.push(pieceAt(talon(0.42, 0.1, 1.1), -side * 0.5, -0.3, -0.5, 0, Math.PI + side * 0.5));
    lay(foot, paw);
  }

  // ── tail: sleeves of the body's make going on from the rump, each smaller than the last, held up behind as a
  // counterweight to the head, drooping a little and coming to an amber point
  const tail: THREE.Group[] = [];
  const TAIL_PITCH = [-0.68, -0.72, -0.63, -0.43, -0.18, -0.03, 0];
  let parent: THREE.Object3D = pelvis, previous = 0, previousPitch = 0;
  for (const [i, pitch] of TAIL_PITCH.entries()) {
    const last = i === TAIL_PITCH.length - 1;
    const length = 1.17 - i * 0.06, rx = 0.9 * (1 - i * 0.09), ry = rx * (0.85 + i * 0.03);
    const segment = new THREE.Group();
    segment.name = 'dino-tail';
    // the first off the rump's back, under the lip of its last ring
    if (i) segment.position.set(0, 0, -previous);
    else segment.position.set(0, 0, RUMP[0][0] + 0.12).applyMatrix4(rumpAxis);
    segment.rotation.x = pitch - previousPitch;
    parent.add(segment);
    tail.push(segment);
    const into = pieces();
    sleeve(into, length, rx, ry, last);
    lay(segment, into);
    parent = segment;
    previous = length;
    previousPitch = pitch;
  }
  // where the rig looks for the ground under the tail: below its tip, on the ground as it stands (the tail is held
  // up off it, and lifts as the ground rises there)
  const tailSkid = new THREE.Object3D();
  tailSkid.name = 'dino-tail-skid';
  parent.add(tailSkid);

  for (const part of [pelvis, cabin, neck, skull, jaw, ...claws, ...pods, ...legs.flatMap(leg => [leg.thigh, leg.shin, leg.foot])]) bake(part);
  root.traverse(part => { if (part instanceof THREE.Mesh && !part.userData.beacon) part.castShadow = true; });
  root.userData.width = (build.chassis.hipWidth + build.chassis.footWidth) * DINO_SCALE;
  const eyesOff = new THREE.Color(...DINO_EYE_GLOW);
  const model: MechModel = {
    root, build, pelvis, legs, cabin, arms: claws, pods: [],
    mgMuzzles: [mouth], rocketMuzzles: interleave(podTubes[0], podTubes[1]), jets, beams: [],
    mats, dino: { neck, head, jaw, eyes, tail, tailSkid, tailRestPitch: TAIL_PITCH[0], eyeLamps,
      setJaw(angle) {
        jaw.rotation.x = angle;
        // The hinge sits 0.14 model units above the throat. Centre the
        // opening on the throat axis two units forward, keeping the hinge fixed.
        const opening = THREE.MathUtils.smoothstep(angle, DINO_JAW_REST, .35);
        skull.rotation.x = (Math.atan2(-throatY + jaw.position.y, 2) - angle * .5) * opening;
        skull.position.copy(jaw.position).applyQuaternion(skull.quaternion).negate().add(jaw.position);
        skull.position.y -= throatY;
      },
      setHeadlights(night) {
        // lit as headlamps the red goes on toward white, as the dragon's
        const level = THREE.MathUtils.smoothstep(night, 0.03, 0.45);
        eyeMaterial.color.setRGB(eyesOff.r + 5.2 * level, eyesOff.g + 4.2 * level, eyesOff.b + 3.2 * level);
        setEyeBeams(eyeLamps, night, 0.09);
      },
    },
  };
  standPose(model);
  // the probe under the tail's tip, on the ground (y 0 in the root's frame) as it stands
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(parent.matrixWorld);
  const tip = new THREE.Vector3(0, 0, -previous - 0.3).applyMatrix4(toRoot).setY(0);
  tailSkid.position.copy(tip.applyMatrix4(toRoot.invert()));
  root.scale.setScalar(DINO_SCALE);
  root.updateMatrix();
  registerBeastPaint(root, mats.armor.color, belly.color, mats.panel.color);
  return model;
}

/** left, right, left, right…: a salvo alternates the pods */
export function interleave<T>(a: T[], b: T[]) {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}
