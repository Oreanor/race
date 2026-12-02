import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { solveTwoBone, type V3 } from '@/game/mech/legIK';
import {
  BEAST_PANEL, BEAST_TRIM, DINO_CHASSIS, DINO_SCALE, TANK_SCALE, TANK_WIDTH, resolveLoadout, standHeight,
  type ArmsPart, type CabinPart, type ChassisPart, type MechBuild, type MechLoadout, type ShouldersPart,
} from '@/game/mech/MechSpec';
import { cityHaze } from '../cityHaze.ts';
import { armorMaterial, symmetricPlating } from './mechMaterial.ts';
import { axleDrum, facet, wedge, wedgeTaper } from './facets.ts';
import { buildJetFlame, type JetFlame } from '../effects/JetFlame.ts';
import { setEyeBeams } from '../effects/eyeHeadlights.ts';

/**
 * The mech, built in code from its five parts (see MechSpec): each part is its own group
 * hung on a mount of the one below — chassis → cabin → arms and shoulder pods — so an
 * upgrade rebuilds just that part. Frame: +z forward, +y up, +x the mech's left, metres;
 * the root sits on the ground under the body's middle. A walking tank: broad, low, heavy.
 */

type Mats = ReturnType<typeof makeMaterials>;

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
function makeMaterials(paint: string, accent?: string) {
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
  return {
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
    lamp: new THREE.MeshBasicMaterial({ color: '#ffe2a0' }),
    // the visor: lit from inside, brighter than white so the glow (bloom) takes it
    visor: new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 0.22, 0.12) }),
    redLamp: new THREE.MeshBasicMaterial({ color: '#ff3b2a' }),
  };
}

/** A box with rounded-off edges: armour that looks cast and machined, not folded card. */
export function plate(w: number, h: number, d: number, r: number) {
  r = Math.min(r, w / 2 - 0.01, h / 2 - 0.01, d / 2 - 0.01);
  const x = w / 2 - r, y = h / 2 - r;
  const shape = new THREE.Shape();
  // the outline's own corners rounded too (seen from the front)
  const k = Math.min(r * 0.8, x * 0.5, y * 0.5);
  shape.moveTo(-x + k, -y);
  shape.lineTo(x - k, -y); shape.quadraticCurveTo(x, -y, x, -y + k);
  shape.lineTo(x, y - k); shape.quadraticCurveTo(x, y, x - k, y);
  shape.lineTo(-x + k, y); shape.quadraticCurveTo(-x, y, -x, y - k);
  shape.lineTo(-x, -y + k); shape.quadraticCurveTo(-x, -y, -x + k, -y);
  const depth = d - 2 * r;
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 5, curveSegments: 6 });
  geometry.translate(0, 0, -depth / 2);
  // the rounded edges shade smooth (their steps are under the crease angle), the faces stay flat
  return toCreasedNormals(geometry, Math.PI / 4.5);
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

/** Round things a good deal rounder than the faceted count asked for (12 sides read as a polygon). */
const round = (sides: number) => Math.max(8, Math.round(sides * 1.75));

/** A cylinder lying along x (a joint's axle). */
function axle(r: number, length: number, material: THREE.Material, x = 0, y = 0, z = 0, sides = 16) {
  const m = mesh(new THREE.CylinderGeometry(r, r, length, round(sides)), material, x, y, z);
  m.rotation.z = Math.PI / 2;
  return m;
}

/** A cylinder lying along z (a barrel), its near end at `z`. */
function barrel(r: number, length: number, material: THREE.Material, x: number, y: number, z: number, sides = 16) {
  const m = mesh(new THREE.CylinderGeometry(r, r, length, round(sides)), material, x, y, z + length / 2);
  m.rotation.x = Math.PI / 2;
  return m;
}

/** A grille of slats on a face: `axis` the way the face looks (x or z), centred at (x, y, z). */
function vents(group: THREE.Object3D, mats: Mats, axis: 'x' | 'z', x: number, y: number, z: number, w: number, h: number, n = 5) {
  const frame = axis === 'x' ? new THREE.BoxGeometry(0.06, h + 0.08, w + 0.08) : new THREE.BoxGeometry(w + 0.08, h + 0.08, 0.06);
  group.add(mesh(frame, mats.tube, x, y, z));
  for (let i = 0; i < n; i++) {
    const yy = y - h / 2 + (i + 0.5) * h / n;
    const slat = axis === 'x' ? new THREE.BoxGeometry(0.08, h / n * 0.45, w) : new THREE.BoxGeometry(w, h / n * 0.45, 0.08);
    const s = mesh(slat, mats.joint, x + (axis === 'x' ? Math.sign(x || 1) * 0.02 : 0), yy, z + (axis === 'z' ? Math.sign(z || 1) * 0.02 : 0));
    s.rotation[axis === 'x' ? 'z' : 'x'] = 0.35 * (axis === 'x' ? Math.sign(x || 1) : -Math.sign(z || 1));
    group.add(s);
  }
}

/** A hose along a few points, with a collar at each end. */
function hose(group: THREE.Object3D, mats: Mats, points: [number, number, number][], r = 0.07) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 28, r, 12, false), mats.rubber));
  for (const p of [points[0], points[points.length - 1]]) group.add(mesh(new THREE.SphereGeometry(r * 1.6, 16, 12), mats.steel, ...p));
}

/** Bolt heads in a row along x. */
function bolts(group: THREE.Object3D, mats: Mats, x0: number, x1: number, y: number, z: number, n: number, r = 0.05) {
  for (let i = 0; i < n; i++) {
    const b = mesh(new THREE.CylinderGeometry(r, r, 0.05, 6), mats.steel, x0 + (x1 - x0) * (n === 1 ? 0.5 : i / (n - 1)), y, z);
    b.rotation.x = Math.PI / 2;
    group.add(b);
  }
}

export type LegParts = { thigh: THREE.Group; shin: THREE.Group; foot: THREE.Group };

/**
 * Glue each part's pieces into one mesh per material: a part moves as one (a thigh, the
 * cabin, an arm), so its ~30 bits need not be ~30 draws. Meshes that change on their own
 * (flames, lamp beams: `beacon`) and everything that is not a mesh (mounts, muzzles, the
 * jets' pivots, the parts hung below) stay as they are.
 */
function bake(group: THREE.Object3D) {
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
export type Jet = JetFlame & { pivot: THREE.Group; nozzle: THREE.Object3D };

/** A headlamp's beam: a long cone of light fading out, seen in the night air. */
export function headlampBeam(segments = 1) {
  const g = new THREE.ConeGeometry(2.6, 16, 20, segments, true).rotateX(-Math.PI / 2).translate(0, 0, 8);
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = Math.max(0, 1 - pos.getZ(i) / 16) ** 1.5;
    colors.set([k, 0.93 * k, 0.78 * k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  m.renderOrder = 8;
  m.visible = false;
  m.userData.beacon = true;
  m.userData.ownMaterial = true;
  return m;
}

// ---- chassis: pelvis, legs and the back-pack jets -----------------------------------

function buildChassis(part: ChassisPart, mats: Mats, jetPack = true) {
  const pelvis = new THREE.Group();
  pelvis.name = 'mech-chassis';
  const half = part.hipWidth / 2;
  // a broad, deep hip block: the legs hang off its ends
  pelvis.add(mesh(plate(part.hipWidth - 0.4, 1.05, 1.9, 0.2), mats.armor, 0, 0.05, 0));
  pelvis.add(mesh(plate(1.6, 0.75, 0.5, 0.14), mats.panel, 0, -0.15, 1.02));
  bolts(pelvis, mats, -0.6, 0.6, 0.12, 1.28, 4);
  // armour skirts hanging front and back
  for (const z of [0.85, -0.85]) {
    const skirt = mesh(plate(part.hipWidth - 1.3, 0.55, 0.22, 0.08), mats.dark, 0, -0.62, z);
    skirt.rotation.x = z > 0 ? 0.18 : -0.18;
    pelvis.add(skirt);
  }
  pelvis.add(mesh(new THREE.CylinderGeometry(1.15, 1.25, 0.45, 32), mats.joint, 0, 0.75, 0));
  pelvis.add(mesh(new THREE.TorusGeometry(1.2, 0.05, 6, 40).rotateX(Math.PI / 2), mats.steel, 0, 0.98, 0));
  for (const side of [-1, 1]) {
    pelvis.add(axle(0.64, 0.7, mats.joint, side * half, 0, 0, 24));
    pelvis.add(axle(0.36, 0.78, mats.steel, side * half, 0, 0, 16));
    pelvis.add(axle(0.5, 0.06, mats.dark, side * (half + 0.36), 0, 0, 24));
  }
  const mount = new THREE.Object3D();
  mount.name = 'mount-cabin';
  mount.position.y = 0.98;
  pelvis.add(mount);

  // the back pack: two jets that swing from pointing back (a dash) to pointing down (lift)
  if (jetPack) {
    pelvis.add(mesh(plate(2.4, 1.25, 1.0, 0.22), mats.dark, 0, 0.27, -1.38));
    pelvis.add(mesh(new THREE.BoxGeometry(1.9, 0.14, 0.04), mats.red, 0, 0.72, -1.9));
    vents(pelvis, mats, 'z', 0, 0.28, -1.9, 1.0, 0.55, 5);
    hose(pelvis, mats, [[-0.9, 0.7, -0.95], [-1.1, 0.85, -0.6], [-1.0, 0.6, -0.3]], 0.08);
    hose(pelvis, mats, [[0.9, 0.7, -0.95], [1.1, 0.85, -0.6], [1.0, 0.6, -0.3]], 0.08);
  } else {
    pelvis.add(mesh(plate(2.65, 1.28, 2.55, 0.27), mats.armor, 0, 0.13, -0.38));
  }
  const jets: Jet[] = (jetPack ? [1, -1] : []).map((side) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.82, 0.0, -2.02);
    pivot.add(axle(0.27, 0.62, mats.joint, 0, 0, 0, 16));
    // the bell opens down its −y: 0 rad points the blast at the ground
    const bell = mesh(new THREE.CylinderGeometry(0.24, 0.42, 0.75, 20, 1, true), mats.bell, 0, -0.42, 0);
    pivot.add(bell);
    pivot.add(mesh(new THREE.CylinderGeometry(0.2, 0.38, 0.72, 20, 1, true), mats.soot, 0, -0.43, 0));
    pivot.add(mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.05, 20), mats.tube, 0, -0.78, 0));
    pivot.add(mesh(new THREE.TorusGeometry(0.43, 0.04, 6, 24).rotateX(Math.PI / 2), mats.joint, 0, -0.8, 0));
    pivot.add(mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.22, 20), mats.dark, 0, -0.08, 0));
    const nozzle = new THREE.Object3D();
    nozzle.name = 'jet-nozzle';
    nozzle.position.y = -0.85;
    pivot.add(nozzle);
    // the flames: cones from the bell's mouth down its axis, sized by the thrust
    const { flame, core } = buildJetFlame();
    for (const f of [flame, core]) { f.position.y = -0.82; f.userData.beacon = true; pivot.add(f); }
    pelvis.add(pivot);
    return { pivot, nozzle, flame, core };
  });

  const legs: LegParts[] = [1, -1].map((side) => {
    // thigh: from the hip (origin) down −y
    const thigh = new THREE.Group();
    const tl = part.thigh;
    thigh.add(mesh(plate(1.1, tl * 0.82, 1.3, 0.2), mats.armor, 0, -tl * 0.5, -0.05));
    thigh.add(mesh(plate(0.9, tl * 0.5, 0.26, 0.08), mats.panel, 0, -tl * 0.42, 0.66));
    thigh.add(mesh(plate(0.24, tl * 0.6, 0.9, 0.06), mats.dark, side * 0.58, -tl * 0.5, -0.1));
    // the hydraulic rams down the front, like the reference
    for (const off of [-0.3, 0.3]) {
      const ram = barrel(0.11, tl * 0.62, mats.steel, 0, 0, 0);
      ram.rotation.x = 0;
      ram.position.set(off, -tl * 0.58, 0.62);
      thigh.add(ram);
      thigh.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.5, 16), mats.joint, off, -tl * 0.22, 0.62));
    }
    hose(thigh, mats, [[side * -0.45, -0.25, -0.62], [side * -0.62, -tl * 0.45, -0.75], [side * -0.45, -tl * 0.85, -0.6]], 0.07);
    // shin: from the knee (origin) down −y
    const shin = new THREE.Group();
    const sl = part.shin;
    shin.add(axle(0.6, 1.22, mats.joint, 0, 0, 0, 24));
    shin.add(axle(0.3, 1.3, mats.steel, 0, 0, 0, 16));
    shin.add(mesh(plate(1.25, sl * 0.84, 1.4, 0.22), mats.armor, 0, -sl * 0.5, -0.08));
    // the big knee plate over the front of the shin, bolted on
    const plateMesh = mesh(plate(1.42, sl * 0.6, 0.45, 0.16), mats.panel, 0, -sl * 0.32, 0.74);
    plateMesh.rotation.x = -0.08;
    shin.add(plateMesh);
    bolts(shin, mats, -0.5, 0.5, -sl * 0.08, 0.99, 3, 0.045);
    shin.add(mesh(new THREE.BoxGeometry(0.5, 0.07, 0.03), mats.redLamp, 0, -sl * 0.52, 0.98));
    shin.add(axle(0.54, 0.32, mats.dark, side * 0.76, -sl * 0.42, -0.08, 24));
    shin.add(axle(0.3, 0.38, mats.joint, side * 0.8, -sl * 0.42, -0.08, 16));
    vents(shin, mats, 'z', 0, -sl * 0.55, -0.79, 0.7, 0.55, 4);
    // foot: at the ankle (origin), the sole `ankle` below it
    const foot = new THREE.Group();
    const sole = -part.ankle;
    foot.add(axle(0.44, 1.05, mats.joint, 0, 0, 0, 20));
    foot.add(mesh(plate(1.3, 0.52, 1.3, 0.18), mats.armor, 0, sole + 0.56, 0.05));
    foot.add(mesh(plate(part.footWidth * 0.86, 0.34, part.footLength * 0.6, 0.1), mats.dark, 0, sole + 0.17, 0));
    // split toes, each with a small ram, and a heel spur
    for (const toe of [-1, 1]) {
      const tx = toe * part.footWidth * 0.27;
      foot.add(mesh(plate(part.footWidth * 0.47, 0.44, part.footLength * 0.42, 0.13), mats.dark, tx, sole + 0.22, part.footLength * 0.3));
      const ram = barrel(0.06, 0.55, mats.steel, tx, sole + 0.5, part.footLength * 0.05);
      ram.rotation.x = Math.PI / 2 + 0.35;
      foot.add(ram);
    }
    foot.add(mesh(plate(part.footWidth * 0.7, 0.4, part.footLength * 0.32, 0.12), mats.dark, 0, sole + 0.2, -part.footLength * 0.36));
    foot.add(mesh(plate(part.footWidth * 0.9, 0.08, part.footLength * 0.95, 0.03), mats.rubber, 0, sole + 0.04, 0.02));
    return { thigh, shin, foot };
  });
  return { pelvis, legs, mount, jets };
}

// ---- cabin --------------------------------------------------------------------------

function buildCabin(part: CabinPart, mats: Mats) {
  const cabin = new THREE.Group();
  cabin.name = 'mech-cabin';
  const w = part.width;
  // low and broad: wider than it is tall, as in the reference
  cabin.add(mesh(plate(w, 1.55, 2.9, 0.4), mats.armor, 0, 0.82, -0.1));
  cabin.add(mesh(plate(w * 0.78, 0.95, 1.0, 0.28), mats.panel, 0, 0.62, 1.45));
  bolts(cabin, mats, -w * 0.3, w * 0.3, 0.98, 1.96, 5, 0.045);
  // the canopy: amber glass leaning back in a framed, bolted surround
  // the visor: a narrow slit glowing red in a dark armoured frame, leaning back
  const frame = mesh(plate(w * 0.52, 0.42, 1.15, 0.16), mats.dark, 0, 1.5, 0.85);
  frame.rotation.x = 0.22;
  cabin.add(frame);
  const visor = mesh(plate(w * 0.44, 0.16, 1.0, 0.06), mats.visor, 0, 1.53, 0.97);
  visor.rotation.x = 0.22;
  cabin.add(visor);
  for (const side of [-1, 1]) {
    // headlamps in hoods, and the side bulkheads with their grilles
    cabin.add(mesh(plate(0.5, 0.26, 0.3, 0.06), mats.joint, side * 1.0, 0.42, 1.84));
    cabin.add(mesh(new THREE.BoxGeometry(0.34, 0.11, 0.04), mats.lamp, side * 1.0, 0.42, 2.0));
    cabin.add(mesh(plate(0.6, 1.2, 1.8, 0.14), mats.dark, side * (w / 2 + 0.1), 0.82, 0.0));
    vents(cabin, mats, 'x', side * (w / 2 + 0.42), 0.82, 0.05, 1.1, 0.7, 5);
    // a marker light at each end of the back wall, in a little housing set on it
    // (on the rounded corner it hung in the air)
    cabin.add(mesh(new THREE.BoxGeometry(0.26, 0.16, 0.06), mats.joint, side * (w / 2 - 0.75), 0.95, -1.575));
    cabin.add(mesh(new THREE.BoxGeometry(0.18, 0.09, 0.03), mats.redLamp, side * (w / 2 - 0.75), 0.95, -1.615));
  }
  // the roof: a hatch with a hand wheel, a sensor dome, two whip antennas
  cabin.add(mesh(plate(1.1, 0.24, 0.9, 0.08), mats.dark, 0, 1.68, -0.6));
  cabin.add(mesh(new THREE.TorusGeometry(0.2, 0.035, 6, 18).rotateX(Math.PI / 2), mats.steel, 0, 1.83, -0.6));
  cabin.add(mesh(new THREE.SphereGeometry(0.22, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), mats.glass, 0.75, 1.6, -0.2));
  cabin.add(mesh(new THREE.CylinderGeometry(0.02, 0.035, 2.0, 6), mats.joint, -0.65, 2.55, -0.9));
  cabin.add(mesh(new THREE.CylinderGeometry(0.015, 0.03, 1.4, 6), mats.joint, -0.85, 2.25, -1.0));
  // the back: a radiator grille
  vents(cabin, mats, 'z', 0, 0.85, -1.58, w * 0.45, 0.8, 6);
  // the lamps' beams, aimed a little down the road ahead of the cabin
  const beams = [-1, 1].map((side) => {
    const beam = headlampBeam();
    // set wide apart and toed out, so the two pools of light lie side by side
    beam.position.set(side * 1.0, 0.42, 2.02);
    beam.rotation.order = 'YXZ';
    beam.rotation.set(0.3, side * 0.22, 0);
    cabin.add(beam);
    return beam;
  });
  const mount = (name: string, x: number, y: number, z: number) => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(x, y, z);
    cabin.add(o);
    return o;
  };
  return {
    cabin,
    beams,
    armMounts: [mount('mount-arm-left', w / 2 + 0.55, 0.85, 0.1), mount('mount-arm-right', -(w / 2 + 0.55), 0.85, 0.1)],
    shoulderMounts: [mount('mount-pod-left', w / 2 - 0.25, 1.6, -0.45), mount('mount-pod-right', -(w / 2 - 0.25), 1.6, -0.45)],
  };
}

// ---- arms: the primary weapon, a pair -----------------------------------------------

function buildArm(part: ArmsPart, mats: Mats, side: number) {
  const arm = new THREE.Group();
  arm.name = side > 0 ? 'mech-arm-left' : 'mech-arm-right';
  const x = side * 0.62;
  arm.add(axle(0.52, 0.55, mats.joint, 0, 0, 0, 24));
  arm.add(axle(0.3, 0.62, mats.steel, 0, 0, 0, 16));
  arm.add(mesh(plate(1.2, 1.25, 1.75, 0.22), mats.panel, x, -0.05, 0.2));
  arm.add(mesh(new THREE.BoxGeometry(0.04, 0.4, 0.75), mats.hazard, side * 1.23, -0.12, 0.4));
  // the ammunition box under the arm and the belt feeding the gun
  arm.add(mesh(plate(0.7, 0.5, 0.8, 0.08), mats.dark, x, -0.85, 0.1));
  hose(arm, mats, [[x, -0.65, 0.45], [x - side * 0.05, -0.55, 0.85], [x, -0.35, 1.1]], 0.09);
  arm.add(mesh(plate(0.85, 0.78, 1.2, 0.14), mats.dark, x, -0.12, 1.2));
  const gunZ = 1.8;
  arm.add(barrel(0.27, 0.6, mats.joint, x, -0.12, gunZ - 0.05, 20));
  // the cooling jacket: rings down the barrel
  arm.add(barrel(0.15, part.barrel, mats.joint, x, -0.12, gunZ, 16));
  for (let i = 0; i < 5; i++) arm.add(barrel(0.2, 0.06, mats.dark, x, -0.12, gunZ + 0.15 + i * (part.barrel - 0.5) / 5, 16));
  arm.add(barrel(0.23, 0.36, mats.dark, x, -0.12, gunZ + part.barrel - 0.1, 16));
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle-mg';
  muzzle.position.set(x, -0.12, gunZ + part.barrel + 0.3);
  arm.add(muzzle);
  return { arm, muzzle };
}

/**
 * The laser arm: the same shoulder, then a segmented forearm with glowing red slits, a hose
 * looped round it, and a long squared emitter with a red strip down its side and a lens
 * glowing at its tip. Its "muzzle" is the lens.
 */
function buildLaserArm(part: ArmsPart, mats: Mats, side: number) {
  const arm = new THREE.Group();
  arm.name = side > 0 ? 'mech-arm-left' : 'mech-arm-right';
  const x = side * 0.62;
  arm.add(axle(0.52, 0.55, mats.joint, 0, 0, 0, 24));
  arm.add(axle(0.3, 0.62, mats.steel, 0, 0, 0, 16));
  // the shoulder block, its stripe
  arm.add(mesh(plate(1.2, 1.2, 1.45, 0.22), mats.panel, x, -0.02, 0.1));
  arm.add(mesh(new THREE.BoxGeometry(0.04, 0.4, 0.7), mats.hazard, side * 1.23, 0.1, 0.1));
  // a dark elbow joint, then the forearm in two collars, each with three glowing slits
  arm.add(mesh(plate(0.85, 0.85, 0.5, 0.12), mats.joint, x, -0.12, 0.9));
  for (const [z, len] of [[1.3, 0.55], [1.85, 0.5]] as const) {
    arm.add(mesh(plate(1.0, 0.95, len, 0.14), mats.panel, x, -0.12, z));
    for (let k = -1; k <= 1; k++) {
      arm.add(mesh(new THREE.BoxGeometry(0.06, 0.26, 0.03), mats.visor, x + k * 0.13, -0.05, z + len / 2 + 0.005));
    }
  }
  // the emitter: long, squared, a red strip down its outer side
  const emitZ = 2.1, emitLen = part.barrel;
  arm.add(mesh(plate(0.5, 0.5, emitLen, 0.1), mats.dark, x, -0.16, emitZ + emitLen / 2));
  arm.add(mesh(new THREE.BoxGeometry(0.03, 0.08, emitLen * 0.7), mats.visor, x + side * 0.255, -0.16, emitZ + emitLen * 0.45));
  // the lens housing: a wider ring, the glowing lens set in it
  arm.add(barrel(0.3, 0.28, mats.joint, x, -0.16, emitZ + emitLen - 0.05, 20));
  arm.add(barrel(0.2, 0.05, mats.visor, x, -0.16, emitZ + emitLen + 0.2, 20));
  // the coolant hose from the shoulder looping under the forearm into the emitter
  hose(arm, mats, [[x - side * 0.35, -0.55, 0.5], [x - side * 0.55, -0.85, 1.3], [x - side * 0.4, -0.6, 2.2], [x - side * 0.2, -0.38, 2.6]], 0.08);
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle-laser';
  muzzle.position.set(x, -0.16, emitZ + emitLen + 0.3);
  arm.add(muzzle);
  return { arm, muzzle };
}

/** Apply the weapon mode, rebuilding the arms only if their geometry changes. */
export function replaceArms(model: MechModel, part: ArmsPart) {
  const previous = model.build.arms;
  model.build = { ...model.build, arms: part };
  if ((previous.weapon === 'laser') === (part.weapon === 'laser') && previous.barrel === part.barrel) return;
  model.arms.forEach((old, i) => {
    const mount = old.parent;
    old.removeFromParent();
    old.traverse((child) => { if (child instanceof THREE.Mesh) child.geometry.dispose(); });
    const built = (part.weapon === 'laser' ? buildLaserArm : buildArm)(part, model.mats, i === 0 ? 1 : -1);
    bake(built.arm);
    built.arm.traverse((child) => { if (child instanceof THREE.Mesh) child.frustumCulled = false; });
    mount?.add(built.arm);
    model.arms[i] = built.arm;
    model.mgMuzzles[i] = built.muzzle;
  });
}

// ---- shoulders: the secondary weapon, a pair of rocket pods -------------------------

function buildPod(part: ShouldersPart, mats: Mats, side: number) {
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
    pod.add(muzzle);
    muzzles.push(muzzle);
  }
  return { pod, muzzles };
}

export type MechModel = {
  root: THREE.Group;
  build: MechBuild;
  /** the chassis: pelvis (its origin at the hips) and the two legs [left, right] */
  pelvis: THREE.Group;
  legs: LegParts[];
  cabin: THREE.Group;
  /** [left, right] */
  arms: THREE.Group[];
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
  dino?: {
    neck: THREE.Group; head: THREE.Group; jaw: THREE.Group;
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

function buildTracks(root: THREE.Group, mats: Mats) {
  const pelvis = new THREE.Group();
  const mount = new THREE.Group();
  const trackSpan = 2.02;
  // Side elevation from the bottom rear. The front climbs into a high shoulder,
  // with a shorter angled return dropping from the rear to the ground.
  const outline = [
    [0.15, -2.52], [0.15, 2.63], [0.76, 3.24], [2.88, 1.07], [2.62, -1.84], [0.76, -3.05],
  ].map(([y, z]) => new THREE.Vector3(0, y, z));
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 0; i < outline.length; i++) {
    const previous = outline[(i + outline.length - 1) % outline.length];
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const before = a.clone().lerp(previous, 0.28 / a.distanceTo(previous));
    const after = a.clone().lerp(b, 0.28 / a.distanceTo(b));
    const end = b.clone().lerp(a, 0.28 / a.distanceTo(b));
    path.add(new THREE.QuadraticBezierCurve3(before, a, after));
    path.add(new THREE.LineCurve3(after, end));
  }
  const loop = path.getLength();
  const count = Math.round(loop / 0.26);
  const shoes = new THREE.BoxGeometry(1.15, 0.24, 0.246);
  const head = new THREE.Object3D();
  const at = new THREE.Vector3(), ahead = new THREE.Vector3(), behind = new THREE.Vector3();
  const skirtShape = new THREE.Shape();
  skirtShape.moveTo(-2.18, 0.49);
  skirtShape.lineTo(2.53, 0.49);
  skirtShape.lineTo(2.82, 0.76);
  skirtShape.lineTo(1.03, 2.49);
  skirtShape.lineTo(-1.63, 2.29);
  skirtShape.lineTo(-2.61, 0.78);
  skirtShape.closePath();
  const skirtGeometry = new THREE.ExtrudeGeometry(skirtShape, { depth: 0.2, bevelEnabled: true, bevelSize: 0.055, bevelThickness: 0.045, bevelSegments: 1 })
    .translate(0, 0, -0.10).rotateY(-Math.PI / 2);
  const tread = [1, -1].map(side => {
    const band = new THREE.InstancedMesh(shoes, mats.joint, count);
    band.frustumCulled = false;
    band.castShadow = band.receiveShadow = true;
    band.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(band);
    const wheels = [[0.84, -2.28, 0.58], [0.82, -1.23, 0.60], [0.82, -0.06, 0.60], [0.82, 1.13, 0.60],
      [0.76, 2.41, 0.53], [2.01, -1.51, 0.44], [2.20, 0.93, 0.46]];
    for (const [y, z, radius] of wheels) {
      const wheel = axle(radius, 0.86, mats.rubber, side * trackSpan, y, z, 12);
      const hub = axle(radius * 0.56, 0.18, mats.steel, side * (trackSpan + 0.47), y, z, 10);
      root.add(wheel, hub);
    }
    root.add(mesh(skirtGeometry, mats.armor, side * (trackSpan + 0.54)));
    for (const [y, z] of [[0.67, -2.12], [0.67, -1.24], [0.67, -0.33], [0.67, 0.59], [0.67, 1.48],
      [0.67, 2.38], [1.18, 2.18], [1.81, 1.52], [2.24, 0.89], [2.14, -0.44], [1.99, -1.42], [1.34, -1.90]]) {
      root.add(axle(0.064, 0.08, mats.joint, side * (trackSpan + 0.66), y, z, 5));
    }
    return { side, band, offset: 0 };
  });
  root.add(mesh(plate(3.2, 1.45, 5.45, 0.20), mats.dark, 0, 1.23, 0));
  const glacis = mesh(plate(3.1, 0.64, 3.1, 0.16), mats.armor, 0, 1.85, 1.40);
  glacis.rotation.x = 0.42;
  root.add(glacis, mesh(plate(3.21, 0.6, 3.8, 0.11), mats.armor, 0, 2.38, -0.9));
  root.add(axle(1.36, 0.34, mats.joint, 0, 2.82, -0.22).rotateZ(Math.PI / 2));
  root.add(mesh(plate(2.6, 0.44, 0.4, 0.08), mats.armor, 0, 0.97, 2.86));
  for (const side of [1, -1]) root.add(mesh(plate(0.3, 0.13, 0.16, 0.02), mats.lamp, side * 0.96, 1.15, 3.06));
  pelvis.position.y = 2.92;
  mount.position.z = -0.18;
  pelvis.add(mount);
  const advance = (forward: number, yaw: number) => {
    for (const state of tread) {
      const { side, band } = state;
      state.offset = ((state.offset - forward - side * yaw * trackSpan) % loop + loop) % loop;
      for (let i = 0; i < count; i++) {
        const t = (i / count + state.offset / loop) % 1;
        at.copy(path.getPoint(t));
        ahead.copy(path.getPoint((t + 0.001) % 1));
        behind.copy(path.getPoint((t + 0.999) % 1));
        head.position.set(side * trackSpan, at.y, at.z);
        head.rotation.x = Math.atan2(behind.y - ahead.y, ahead.z - behind.z);
        head.updateMatrix();
        band.setMatrixAt(i, head.matrix);
      }
      band.instanceMatrix.needsUpdate = true;
    }
  };
  advance(0, 0);
  return { pelvis, mount, legs: [], jets: [], tracks: { advance } };
}

/** Build the mech or fit its weapons and turret to a tracked chassis. */
export function buildMech(loadout?: Partial<MechLoadout>, tracked = false, accent?: string): MechModel {
  const build = resolveLoadout(loadout);
  const mats = makeMaterials(build.paint, accent);
  const root = new THREE.Group();
  root.name = 'car-model';
  const trackedChassis = tracked ? buildTracks(root, mats) : null;
  const chassis = trackedChassis ?? buildChassis(build.chassis, mats);
  root.add(chassis.pelvis);
  for (const leg of chassis.legs) root.add(leg.thigh, leg.shin, leg.foot);
  const cabin = buildCabin(build.cabin, mats);
  chassis.mount.add(cabin.cabin);
  const arms = [1, -1].map((side, i) => {
    const built = (build.arms.weapon === 'laser' ? buildLaserArm : buildArm)(build.arms, mats, side);
    cabin.armMounts[i].add(built.arm);
    return built;
  });
  const pods = [1, -1].map((side, i) => {
    const built = buildPod(build.shoulders, mats, side);
    cabin.shoulderMounts[i].add(built.pod);
    return built;
  });
  // every part (and every jet's pivot) glued into a few meshes, one per material
  const parts: THREE.Object3D[] = [chassis.pelvis, cabin.cabin, ...chassis.jets.map((j) => j.pivot), ...arms.map((a) => a.arm), ...pods.map((p) => p.pod)];
  for (const leg of chassis.legs) parts.push(leg.thigh, leg.shin, leg.foot);
  for (const part of parts) bake(part);
  root.traverse((child) => { if (child instanceof THREE.Mesh) child.frustumCulled = false; });
  const model: MechModel = {
    root, build,
    pelvis: chassis.pelvis, legs: chassis.legs,
    cabin: cabin.cabin,
    arms: arms.map((a) => a.arm), pods: pods.map((p) => p.pod),
    mgMuzzles: arms.map((a) => a.muzzle),
    rocketMuzzles: interleave(pods[0].muzzles, pods[1].muzzles),
    jets: chassis.jets,
    beams: cabin.beams,
    mats,
    tracks: trackedChassis?.tracks,
  };
  if (tracked) root.scale.setScalar(TANK_SCALE);
  else standPose(model);
  root.userData.width = tracked ? TANK_WIDTH : build.chassis.hipWidth + build.chassis.footWidth;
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

export function dinoMaterials(paint: string, accent?: string) {
  const mats = makeMaterials(paint, accent);
  // the beast's plating: even, mirrored panels (the walker's staggered, split plates read as brickwork)
  for (const plating of [mats.armor, mats.panel, mats.dark, mats.red]) symmetricPlating(plating);
  for (const metal of [mats.armor, mats.panel]) {
    metal.shininess = 56;
    metal.specular.set('#b2c0cc');
  }
  mats.joint.color.set('#30373e');
  mats.steel.color.set('#b8c5d0');
  mats.visor.color.setRGB(2.8, 1.23, 0.12);
  mats.redLamp.color.setRGB(2.8, 0.045, 0.025);
  return mats;
}

export function buildDinoMech(paint: string, _accent?: string): MechModel {
  const accent = BEAST_TRIM;
  const build = resolveLoadout({ chassis: DINO_CHASSIS.id, arms: 'flame', shoulders: 'rk6', paint });
  const mats = dinoMaterials(build.paint, accent);
  /** The underside, jaw to tail tip: light grey like the lizard's belly. */
  const belly = armorMaterial(BEAST_PANEL, { panel: 0.6, hatches: 0.2, wear: 0, symmetric: true });
  const warhead = cityHaze(new THREE.MeshPhongMaterial({ color: '#e2261b', emissive: '#4a0802', shininess: 90, specular: '#ffd2c8' }));
  const c = build.chassis;
  const { pelvis, mount, legs, jets } = buildChassis(c, mats, false);
  // The chassis' own plates are the walker's: the dinosaur keeps the joints and dresses them anew.
  for (const child of [...pelvis.children]) if (child !== mount) pelvis.remove(child);
  for (const leg of legs) for (const part of [leg.thigh, leg.shin, leg.foot]) part.clear();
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

  // ── hips: a block narrowing into the tail root, drums at the hip joints, light grey under
  const half = c.hipWidth / 2;
  F(pelvis, mats.armor, 2.7, 1.2, 2.3, 0, 0.1, -0.3, 0.32, 0.9, 1);
  F(pelvis, mats.joint, 2.0, 0.85, 1.2, 0, 0.35, -1.45, 0.22, 0.8, 1);
  F(pelvis, belly, 2.2, 0.18, 2.0, 0, -0.55, -0.35, 0.07);
  F(pelvis, belly, 1.5, 0.6, 0.24, 0, -0.5, 0.82, 0.08).rotation.x = 0.18;
  for (const side of [-1, 1]) {
    put(pelvis, axleDrum(0.66, 0.75), mats.joint, side * half, 0, 0);
    put(pelvis, axleDrum(0.36, 0.86), mats.steel, side * half, 0, 0);
    F(pelvis, mats.panel, 0.07, 0.4, 1.0, side * 1.36, 0.2, -0.45, 0.03);
  }

  // ── torso: a dark core under an angular back that rises to the shoulders, the chest
  // leaning forward, a light grey breast and belly, yellow plates, amber slits, two rocket pods
  const cabin = new THREE.Group();
  cabin.name = 'dino-waist';
  mount.add(cabin);
  F(cabin, mats.joint, 2.3, 1.5, 2.1, 0, 0.72, -0.3, 0.3);
  F(cabin, mats.armor, 2.75, 1.05, 2.6, 0, 1.45, -0.35, 0.34, 0.86, 1).rotation.x = -0.1;
  F(cabin, belly, 2.35, 1.35, 0.75, 0, 0.95, 0.85, 0.28, 1, 0.9).rotation.x = -0.32;
  F(cabin, belly, 1.7, 0.95, 0.4, 0, 0.32, 1.12, 0.16, 1, 0.9).rotation.x = -0.18;
  F(cabin, belly, 2.0, 0.16, 1.9, 0, -0.1, -0.3, 0.06);
  F(cabin, mats.visor, 0.8, 0.1, 0.06, 0, 0.42, 1.34, 0.02).rotation.x = -0.18;
  F(cabin, mats.panel, 1.0, 0.1, 1.3, 0, 2.0, -0.45, 0.04).rotation.x = -0.1;
  const pods: THREE.Group[] = [];
  /** Six tubes a pod; a double right click fires them all, left and right in turn. */
  const podTubes: THREE.Object3D[][] = [];
  for (const side of [-1, 1]) {
    F(cabin, mats.panel, 0.08, 0.5, 0.9, side * 1.37, 1.05, -0.5, 0.03);
    F(cabin, mats.visor, 0.06, 0.1, 0.7, side * 1.17, 0.45, -0.3, 0.02);
    const pod = new THREE.Group();
    pod.name = 'dino-rocket-pod';
    pod.position.set(side * 0.95, 2.05, -0.95);
    pod.rotation.x = -0.35;
    cabin.add(pod);
    pods.push(pod);
    F(pod, mats.joint, 0.55, 0.5, 0.6, 0, -0.2, 0, 0.12);
    F(pod, mats.armor, 1.05, 0.9, 1.55, 0, 0.35, 0.05, 0.16);
    F(pod, mats.joint, 0.92, 0.78, 0.12, 0, 0.35, 0.86, 0.06);
    F(pod, mats.panel, 0.08, 0.3, 0.9, side * 0.53, 0.35, 0, 0.03);
    F(pod, belly, 0.6, 0.06, 1.0, 0, 0.82, 0.0, 0.02);
    const nose = new THREE.ConeGeometry(0.11, 0.18, 8).rotateX(Math.PI / 2);
    const tubes: THREE.Object3D[] = [];
    for (const y of [0.53, 0.17]) for (const x of [-0.27, 0, 0.27]) {
      put(pod, nose, warhead, x, y, 0.96);
      const tube = new THREE.Object3D();
      tube.name = 'dino-rocket-tube';
      tube.position.set(x, y, 1.08);
      pod.add(tube);
      tubes.push(tube);
    }
    podTubes.push(tubes);
  }

  // ── neck: a dark collar, an armoured top, a light grey throat
  const neck = new THREE.Group();
  neck.name = 'dino-neck';
  neck.position.set(0, 1.47, 0.85);
  cabin.add(neck);
  F(neck, mats.joint, 1.1, 0.95, 1.45, 0, 0.28, 0.46, 0.24).rotation.x = -0.40;
  F(neck, mats.armor, 1.28, 0.36, 1.25, 0, 0.76, 0.36, 0.12, 1, 0.9).rotation.x = -0.42;
  F(neck, belly, 0.95, 0.18, 1.25, 0, -0.25, 0.69, 0.06).rotation.x = -0.40;
  for (const side of [-1, 1]) {
    put(neck, axleDrum(0.29, 0.2), mats.steel, side * 0.57, 0.24, 0.45);
    F(neck, mats.visor, 0.06, 0.15, 0.5, side * 0.58, 0.22, 0.62, 0.02).rotation.x = -0.45;
  }

  // ── head: one wedge, level over the brain case and sloping to the snout, a yellow stripe
  // down the crown and forehead, yellow cheeks, red eyes under the head's own edge,
  // steel teeth, and a light grey lower jaw that follows the face
  const head = new THREE.Group();
  head.name = 'dino-head';
  const throatY = -0.30;
  head.position.set(0, 0.63 + throatY, 0.97);
  neck.add(head);
  // The head pivots around the flame's axis while the skull sits above it.
  const skull = new THREE.Group();
  skull.position.y = -throatY;
  head.add(skull);
  const HEAD = { back: -0.38, length: 2.8, width: 1.62, height: 1.52, floor: -0.14,
    frontWidth: 0.52, frontHeight: 0.45, holdWidth: 0.42, holdTop: 0.34 };
  const headAt = (z: number) => {
    const t = THREE.MathUtils.clamp((z - HEAD.back) / HEAD.length, 0, 1);
    return { half: HEAD.width / 2 * wedgeTaper(t, HEAD.holdWidth, HEAD.frontWidth),
      top: HEAD.floor + HEAD.height * wedgeTaper(t, HEAD.holdTop, HEAD.frontHeight) };
  };
  put(skull, wedge(HEAD.width, HEAD.height, HEAD.length, 0.26, HEAD.frontWidth, HEAD.frontHeight, HEAD.holdWidth, HEAD.holdTop),
    mats.armor, 0, HEAD.floor + HEAD.height / 2, HEAD.back + HEAD.length / 2);
  F(skull, mats.joint, 1.3, 0.95, 0.8, 0, 0.3, -0.3, 0.2);
  const crease = HEAD.back + HEAD.length * HEAD.holdTop;
  const slope = Math.atan(HEAD.height * (1 - HEAD.frontHeight) / (HEAD.length * (1 - HEAD.holdTop)));
  const foreheadEnd = (crease + HEAD.back + HEAD.length) / 2;
  F(skull, mats.panel, 0.62, 0.07, crease + 0.2, 0, headAt(0).top + 0.03, (crease - 0.2) / 2, 0.03);
  F(skull, mats.panel, 0.62, 0.07, (foreheadEnd - crease) / Math.cos(slope), 0,
    headAt((crease + foreheadEnd) / 2).top + 0.03, (crease + foreheadEnd) / 2, 0.03, 1, 0.7).rotation.x = slope;
  skull.add(mesh(taperedArmor([
    [0.55, 1.02, -0.19, -0.08], [1.42, 0.84, -0.19, -0.08], [2.34, 0.35, -0.16, -0.03],
  ]), mats.tube));
  skull.add(barrel(0.22, 0.14, mats.steel, 0, throatY, 0.50), barrel(0.14, 0.16, mats.visor, 0, throatY, 0.52));
  const jaw = new THREE.Group();
  jaw.name = 'dino-jaw';
  jaw.position.set(0, -0.16, 0.35);
  jaw.rotation.x = 0.13;
  skull.add(jaw);
  const jawFront = headAt(2.3).half * 2 / HEAD.width;
  put(jaw, wedge(1.05, 0.42, 2.1, 0.12, jawFront, 0.55, 0.3, 0.3).rotateZ(Math.PI), belly, 0, 0.02 - 0.21, 0.9);
  const mouth = new THREE.Object3D();
  mouth.name = 'muzzle-dino-mouth';
  mouth.position.z = 0.70;
  head.add(mouth);

  const claws: THREE.Group[] = [];
  const eyes: THREE.Object3D[] = [];
  const eyeLamps: ReturnType<typeof headlampBeam>[] = [];
  const eyeMaterial = mats.redLamp.clone();
  const eyesOff = eyeMaterial.color.clone(), eyesOn = new THREE.Color().setRGB(2.8, 2.45, 1.95);
  for (const side of [-1, 1]) {
    put(skull, axleDrum(0.24, 0.15), mats.joint, side * 0.70, -0.12, 0.40);
    const eyeZ = 0.62, eyeY = 0.72, eyeX = headAt(eyeZ).half;
    F(skull, mats.tube, 0.1, 0.27, 0.6, side * eyeX, eyeY, eyeZ, 0.04).rotation.set(0.1, -side * 0.1, 0);
    const eye = F(skull, eyeMaterial, 0.08, 0.12, 0.48, side * (eyeX + 0.04), eyeY, eyeZ + 0.02, 0.03);
    eye.rotation.set(0.1, -side * 0.1, 0);
    const eyeMuzzle = new THREE.Object3D();
    eyeMuzzle.name = 'muzzle-dino-eye';
    eyeMuzzle.position.set(0, 0, 0.25).applyEuler(eye.rotation).add(eye.position);
    skull.add(eyeMuzzle);
    eyes.push(eyeMuzzle);
    const beam = headlampBeam(6);
    beam.name = 'dino-eye-headlight';
    beam.rotation.x = 0.47;
    beam.scale.set(0.65, 0.65, 1.3);
    eyeMuzzle.add(beam);
    eyeLamps.push(beam);
    F(skull, mats.panel, 0.06, 0.3, 0.55, side * (headAt(0.15).half + 0.01), 0.18, 0.15, 0.03);
    for (let tooth = 0; tooth < 6; tooth++) {
      const z = 0.72 + tooth * 0.267;
      const x = side * headAt(z).half * 0.62;
      const fang = mesh(new THREE.ConeGeometry(0.081, 0.19, 5), mats.steel, x, -0.23, z);
      fang.rotation.z = Math.PI;
      skull.add(fang);
      jaw.add(mesh(new THREE.ConeGeometry(0.064, 0.14, 5), mats.steel, x * 0.92, 0.01, z - 0.28));
    }

    // ── arms: shoulder drum and pad, a dark upper arm, an armoured forearm, three steel claws
    const claw = new THREE.Group();
    claw.position.set(side * 1.39, 1.04, 0.57);
    claw.rotation.x = -0.27;
    cabin.add(claw);
    claws.push(claw);
    put(claw, axleDrum(0.4, 0.62), mats.joint);
    F(claw, mats.armor, 0.66, 0.72, 0.72, 0, 0.08, -0.05, 0.18);
    F(claw, mats.panel, 0.07, 0.36, 0.42, side * 0.34, 0.1, -0.05, 0.03);
    F(claw, mats.joint, 0.36, 0.78, 0.38, 0, -0.40, 0.20, 0.1).rotation.x = -0.30;
    F(claw, mats.armor, 0.5, 0.42, 0.86, 0, -0.75, 0.6, 0.13, 1, 0.82).rotation.x = 0.13;
    F(claw, belly, 0.4, 0.06, 0.62, 0, -0.97, 0.6, 0.02).rotation.x = 0.13;
    for (const x of [-0.16, 0, 0.16]) {
      F(claw, mats.steel, 0.12, 0.17, 0.36, x, -0.83, 1.10, 0.04, 1, 0.8).rotation.x = 0.34;
      F(claw, mats.steel, 0.09, 0.27, 0.14, x, -0.99, 1.21, 0.03).rotation.x = -0.42;
    }
    bake(claw);
  }

  // ── legs: big armoured thighs, drum knees under a knee plate, a dark calf, two toes and a heel
  for (const [index, leg] of legs.entries()) {
    const side = index === 0 ? 1 : -1;
    const tl = c.thigh, sl = c.shin, sole = -c.ankle;
    const { thigh, shin, foot } = leg;
    root.add(thigh, shin, foot);
    F(thigh, mats.armor, 1.3, tl * 0.92, 1.65, 0, -tl * 0.47, 0.05, 0.34);
    F(thigh, mats.armor, 0.2, tl * 0.66, 1.25, side * 0.72, -tl * 0.45, 0.05, 0.07);
    F(thigh, mats.panel, 0.07, tl * 0.3, 0.7, side * 0.83, -tl * 0.4, 0.1, 0.03);
    F(thigh, mats.visor, 0.6, 0.1, 0.06, 0, -tl * 0.62, 0.86, 0.02);
    F(thigh, mats.joint, 0.8, tl * 0.5, 0.4, 0, -tl * 0.5, -0.82, 0.12);
    put(shin, axleDrum(0.58, 1.25), mats.joint);
    put(shin, axleDrum(0.3, 1.35), mats.steel);
    F(shin, mats.armor, 1.15, sl * 0.84, 1.25, 0, -sl * 0.52, -0.08, 0.28);
    F(shin, mats.armor, 1.32, sl * 0.55, 0.42, 0, -sl * 0.3, 0.7, 0.16, 1, 0.9).rotation.x = -0.08;
    F(shin, mats.panel, 0.9, sl * 0.22, 0.06, 0, -sl * 0.22, 0.93, 0.03).rotation.x = -0.08;
    F(shin, mats.visor, 0.5, 0.08, 0.05, 0, -sl * 0.5, 0.92, 0.02);
    F(shin, mats.joint, 0.85, sl * 0.6, 0.45, 0, -sl * 0.55, -0.78, 0.14);
    put(foot, axleDrum(0.44, 1.05), mats.joint);
    F(foot, mats.armor, 1.3, 0.55, 1.3, 0, sole + 0.58, 0.05, 0.18);
    F(foot, mats.joint, c.footWidth * 0.8, 0.32, c.footLength * 0.55, 0, sole + 0.2, 0, 0.1);
    for (const toe of [-1, 1]) {
      const tx = toe * c.footWidth * 0.27;
      F(foot, mats.dark, c.footWidth * 0.46, 0.46, c.footLength * 0.42, tx, sole + 0.24, c.footLength * 0.3, 0.14, 1, 0.8);
      F(foot, mats.steel, c.footWidth * 0.36, 0.3, 0.34, tx, sole + 0.16, c.footLength * 0.55, 0.08, 1, 0.6);
    }
    F(foot, mats.dark, c.footWidth * 0.66, 0.4, c.footLength * 0.3, 0, sole + 0.2, -c.footLength * 0.36, 0.12);
    put(foot, new THREE.BoxGeometry(c.footWidth * 0.9, 0.08, c.footLength * 0.95), mats.rubber, 0, sole + 0.04, 0.02);
  }

  // ── tail: dark cores under tapering armour, a yellow strip on top, amber slots on the sides,
  // light grey underneath to the tip
  const tail: THREE.Group[] = [];
  const links = [
    { length: 1.52, width: 2.30, pitch: -0.52, depth: 0.67, drop: 0.07 },
    { length: 1.45, width: 2.10, pitch: -0.65, depth: 0.67, drop: 0.07 },
    { length: 1.35, width: 1.88, pitch: -0.67, depth: 0.67, drop: 0.07 },
    { length: 1.26, width: 1.62, pitch: -0.64, depth: 0.62, drop: 0.06 },
    { length: 1.15, width: 1.38, pitch: -0.50, depth: 0.52, drop: 0.05 },
    { length: 1.03, width: 1.10, pitch: -0.20, depth: 0.36, drop: 0.015 },
    { length: 0.94, width: 0.84, pitch: 0, depth: 0.40, drop: 0.045 },
  ].map(({ length, width, pitch, depth, drop }) => ({
    length: length * 0.9, width, pitch: pitch - 0.067, depth, drop,
  }));
  let parent = pelvis;
  for (const [i, { length, width, pitch, depth, drop }] of links.entries()) {
    const previous = links[i - 1];
    const segment = new THREE.Group();
    segment.position.set(0, previous ? 0 : 0.23, -(previous?.length ?? 1.35));
    segment.rotation.x = pitch - (previous?.pitch ?? 0);
    parent.add(segment);
    tail.push(segment);
    parent = segment;
    F(segment, mats.joint, width * 0.87, width * depth, length + 0.12, 0, -drop, -length / 2, Math.min(0.24, width * 0.12));
    F(segment, mats.armor, width, width * 0.55, length * 0.97, 0, width * 0.14, -length / 2, Math.min(0.3, width * 0.15), 0.88, 1);
    F(segment, mats.panel, width * 0.42, 0.15, length * 0.56, 0, width * 0.43, -length / 2, 0.05);
    for (const side of [-1, 1]) F(segment, mats.visor, 0.06, width * 0.26, length * 0.3, side * width / 2, width * 0.12, -length * 0.47, 0.02);
    F(segment, belly, width * 0.66, 0.14, length * 0.92, 0, -drop - width * depth / 2 - 0.02, -length / 2, 0.05);
    bake(segment);
  }
  const tailSkid = new THREE.Object3D();
  tailSkid.name = 'dino-tail-skid';
  tailSkid.position.set(0, -0.24, -0.50);
  F(parent, mats.steel, 0.62, 0.17, 0.60, 0, tailSkid.position.y + 0.085, tailSkid.position.z, 0.06);
  parent.add(tailSkid);

  for (const part of [pelvis, cabin, neck, skull, jaw, ...pods, ...legs.flatMap(leg => [leg.thigh, leg.shin, leg.foot])]) bake(part);
  root.traverse(part => { if (part instanceof THREE.Mesh && !part.userData.beacon) part.castShadow = true; });
  root.scale.setScalar(DINO_SCALE);
  root.userData.width = (build.chassis.hipWidth + build.chassis.footWidth) * DINO_SCALE;
  root.updateMatrix();
  const model: MechModel = {
    root, build, pelvis, legs, cabin, arms: claws, pods: [],
    mgMuzzles: [mouth], rocketMuzzles: interleave(podTubes[0], podTubes[1]), jets, beams: [],
    mats, dino: { neck, head, jaw, eyes, tail, tailSkid, tailRestPitch: links[0].pitch, eyeLamps,
      setHeadlights(night) {
        eyeMaterial.color.copy(eyesOff).lerp(eyesOn, THREE.MathUtils.smoothstep(night, 0.03, 0.45));
        setEyeBeams(eyeLamps, night, 0.09);
      },
    },
  };
  standPose(model);
  return model;
}

/** left, right, left, right…: a salvo alternates the pods */
function interleave<T>(a: T[], b: T[]) {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}
