import * as THREE from 'three';
import { solveTwoBone, type V3 } from '@/game/mech/legIK';
import {
  resolveLoadout, standHeight,
  type ArmsPart, type CabinPart, type ChassisPart, type MechBuild, type MechLoadout, type ShouldersPart,
} from '@/game/mech/MechSpec';
import { armorMaterial } from './mechMaterial.ts';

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

function makeMaterials() {
  const phong = (color: string, extra: THREE.MeshPhongMaterialParameters = {}) =>
    new THREE.MeshPhongMaterial({ color, shininess: 40, specular: new THREE.Color('#4a4f55'), ...extra });
  return {
    // the armour plates: seams, rivets, hatches and wear painted by the shader
    armor: armorMaterial('#a9ad9c', { panel: 0.45, hatches: 0.16, wear: 0.5 }),
    panel: armorMaterial('#c2c399', { panel: 0.6, hatches: 0.3, wear: 0.45 }),
    dark: armorMaterial('#6f7377', { panel: 0.8, hatches: 0.12, wear: 0.4, detail: 0.8 }),
    joint: phong('#45484c', { shininess: 60 }),
    steel: phong('#a4aab0', { shininess: 110, specular: new THREE.Color('#e4e8ec') }),
    rubber: phong('#1c1d1e', { shininess: 12, specular: new THREE.Color('#222222') }),
    tube: phong('#0b0c0d'),
    // a jet's bell: steel outside, seen from inside too; its throat black with soot
    bell: phong('#a4aab0', { shininess: 110, specular: new THREE.Color('#e4e8ec'), side: THREE.DoubleSide }),
    soot: phong('#141312', { shininess: 8, side: THREE.BackSide }),
    red: phong('#8a2019', { shininess: 50 }),
    glass: phong('#c98b35', { emissive: new THREE.Color('#4a2a08'), shininess: 140, specular: new THREE.Color('#fff4dc') }),
    hazard: phong('#ffffff', { map: hazardTexture() }),
    lamp: new THREE.MeshBasicMaterial({ color: '#ffe2a0' }),
    redLamp: new THREE.MeshBasicMaterial({ color: '#ff3b2a' }),
  };
}

/** A box with rounded-off edges: armour that looks cast and machined, not folded card. */
function plate(w: number, h: number, d: number, r: number) {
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
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 3, curveSegments: 3 });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  return m;
}

/** A cylinder lying along x (a joint's axle). */
function axle(r: number, length: number, material: THREE.Material, x = 0, y = 0, z = 0, sides = 16) {
  const m = mesh(new THREE.CylinderGeometry(r, r, length, sides), material, x, y, z);
  m.rotation.z = Math.PI / 2;
  return m;
}

/** A cylinder lying along z (a barrel), its near end at `z`. */
function barrel(r: number, length: number, material: THREE.Material, x: number, y: number, z: number, sides = 16) {
  const m = mesh(new THREE.CylinderGeometry(r, r, length, sides), material, x, y, z + length / 2);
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
  group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, r, 8, false), mats.rubber));
  for (const p of [points[0], points[points.length - 1]]) group.add(mesh(new THREE.SphereGeometry(r * 1.6, 10, 8), mats.steel, ...p));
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
export type Jet = { pivot: THREE.Group; nozzle: THREE.Object3D; flame: THREE.Mesh; core: THREE.Mesh };

/** A headlamp's beam: a long cone of light fading out, seen in the night air. */
function beamMesh() {
  const g = new THREE.ConeGeometry(2.6, 16, 20, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 8);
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
  return m;
}

function flameMaterial(color: string) {
  return new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
}

// ---- chassis: pelvis, legs and the back-pack jets -----------------------------------

function buildChassis(part: ChassisPart, mats: Mats) {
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
  pelvis.add(mesh(plate(2.4, 1.25, 1.0, 0.22), mats.dark, 0, 0.27, -1.38));
  pelvis.add(mesh(new THREE.BoxGeometry(1.9, 0.14, 0.04), mats.red, 0, 0.72, -1.9));
  vents(pelvis, mats, 'z', 0, 0.28, -1.9, 1.0, 0.55, 5);
  hose(pelvis, mats, [[-0.9, 0.7, -0.95], [-1.1, 0.85, -0.6], [-1.0, 0.6, -0.3]], 0.08);
  hose(pelvis, mats, [[0.9, 0.7, -0.95], [1.1, 0.85, -0.6], [1.0, 0.6, -0.3]], 0.08);
  const jets: Jet[] = [1, -1].map((side) => {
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
    const flame = mesh(new THREE.ConeGeometry(0.38, 1, 16, 1, true).rotateX(Math.PI).translate(0, -0.5, 0), flameMaterial('#ff8a2a'), 0, -0.82, 0);
    const core = mesh(new THREE.ConeGeometry(0.2, 1, 12, 1, true).rotateX(Math.PI).translate(0, -0.5, 0), flameMaterial('#fff3cc'), 0, -0.82, 0);
    for (const f of [flame, core]) { f.visible = false; f.renderOrder = 6; f.userData.beacon = true; pivot.add(f); }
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
  const frame = mesh(plate(w * 0.52, 0.68, 1.15, 0.2), mats.dark, 0, 1.55, 0.85);
  frame.rotation.x = 0.22;
  cabin.add(frame);
  const glass = mesh(plate(w * 0.42, 0.5, 1.0, 0.16), mats.glass, 0, 1.6, 0.97);
  glass.rotation.x = 0.22;
  cabin.add(glass);
  for (const bar of [-0.25, 0, 0.25]) {
    const strut = mesh(new THREE.BoxGeometry(0.05, 0.06, 0.9), mats.joint, bar * w * 0.6, 1.86, 0.92);
    strut.rotation.x = 0.22;
    cabin.add(strut);
  }
  for (const side of [-1, 1]) {
    // headlamps in hoods, and the side bulkheads with their grilles
    cabin.add(mesh(plate(0.5, 0.26, 0.3, 0.06), mats.joint, side * 1.0, 0.42, 1.84));
    cabin.add(mesh(new THREE.BoxGeometry(0.34, 0.11, 0.04), mats.lamp, side * 1.0, 0.42, 2.0));
    cabin.add(mesh(plate(0.6, 1.2, 1.8, 0.14), mats.dark, side * (w / 2 + 0.1), 0.82, 0.0));
    vents(cabin, mats, 'x', side * (w / 2 + 0.42), 0.82, 0.05, 1.1, 0.7, 5);
    // a marker light on each rear corner
    cabin.add(mesh(new THREE.SphereGeometry(0.06, 8, 6), mats.redLamp, side * (w / 2 - 0.2), 1.6, -1.5));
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
    const beam = beamMesh();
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

/** Build the whole mech from a loadout. */
export function buildMech(loadout?: Partial<MechLoadout>): MechModel {
  const build = resolveLoadout(loadout);
  const mats = makeMaterials();
  const root = new THREE.Group();
  root.name = 'car-model';
  const chassis = buildChassis(build.chassis, mats);
  root.add(chassis.pelvis);
  for (const leg of chassis.legs) root.add(leg.thigh, leg.shin, leg.foot);
  const cabin = buildCabin(build.cabin, mats);
  chassis.mount.add(cabin.cabin);
  const arms = [1, -1].map((side, i) => {
    const built = buildArm(build.arms, mats, side);
    cabin.armMounts[i].add(built.arm);
    return built;
  });
  const pods = [1, -1].map((side, i) => {
    const built = buildPod(build.shoulders, mats, side);
    cabin.shoulderMounts[i].add(built.pod);
    return built;
  });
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
  };
  standPose(model);
  root.userData.width = build.chassis.hipWidth + build.chassis.footWidth;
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
