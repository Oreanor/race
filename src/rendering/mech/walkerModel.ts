import * as THREE from 'three';
import type { ArmsPart, ChassisPart, MechBuild } from '@/game/mech/MechSpec';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';
import { buildJetFlame } from '../effects/JetFlame.ts';
import { headlampBeam } from '../effects/headlampBeam.ts';
import { spun } from './dinoParts.ts';
import { facet } from './facets.ts';
import type { Jet, LegParts, Mats } from './mechModel.ts';
import type { WalkerParts } from './walkerParts.ts';

/**
 * The walking mech: its body is the sculpture cut into parts (walkerParts, scripts/walker-glb.mjs),
 * hung on the rig's bones — the pelvis, the torso on its turntable, each arm turning round at the
 * shoulder and again at the elbow, each rocket pod tilting on its stalk, each leg's thigh, shin
 * and foot. What the sculpture lacks is built here: the rocket tubes in the pods' faces, the
 * laser's emitter, the jets on the back, the lamps' beams. Frame: +z forward, +y up, +x the
 * mech's left, metres.
 */

export const WALKER_COLORS = {
  /** the armour: neutral polished steel (the cold cast comes from the night's light, not the paint) */
  hull: '#6f7276',
  /** the plates laid over it: a shade lighter */
  plate: '#85888c',
  /** the frame between the plates: dark gunmetal, duller */
  frame: '#2c2e31',
  /** the joints' drums */
  joint: '#212325',
  chrome: '#e8ecf0',
};

/** The materials of the walker's built bits, under the names the other giants' parts use (`steel` is chrome). */
export function walkerMaterials(): Mats {
  const phong = (color: string, extra: THREE.MeshPhongMaterialParameters = {}) =>
    cityHaze(new THREE.MeshPhongMaterial({ color, shininess: 50, specular: new THREE.Color('#5d5f62'), ...extra }));
  const chrome = (extra: THREE.MeshPhongMaterialParameters = {}) =>
    metalSheen(phong(WALKER_COLORS.chrome, { shininess: 180, specular: new THREE.Color('#ffffff'), ...extra }), 1, 1);
  const hull = metalSheen(phong(WALKER_COLORS.hull, { shininess: 70 }), 0.5, 0.15);
  return {
    armor: hull,
    panel: metalSheen(phong(WALKER_COLORS.plate, { shininess: 70 }), 0.45, 0.12),
    dark: metalSheen(phong(WALKER_COLORS.frame, { shininess: 60, specular: new THREE.Color('#6d7682') }), 0.45, 0.1),
    joint: metalSheen(phong(WALKER_COLORS.joint, { shininess: 80, specular: new THREE.Color('#7d8794') }), 0.5, 0.1),
    steel: chrome(),
    rubber: phong('#131416', { shininess: 18, specular: new THREE.Color('#2a2c30') }),
    tube: phong('#0b0c0e', { shininess: 10, specular: new THREE.Color('#111111') }),
    bell: chrome({ side: THREE.DoubleSide }),
    soot: phong('#141312', { shininess: 8, side: THREE.BackSide }),
    red: hull,
    glass: phong('#1a1d22', { shininess: 140, specular: new THREE.Color('#d8e2ee') }),
    hazard: hull,
    orange: hull,
    // the loaded rockets' noses in the tubes: the walker's steel, as the rockets are
    warhead: metalSheen(phong(WALKER_COLORS.plate, { shininess: 90, specular: new THREE.Color('#d8e2ee') }), 0.4, 0.1),
    lamp: new THREE.MeshBasicMaterial({ color: '#ffe9c4' }),
    // the eyes: lit from inside, brighter than white so the glow (bloom) takes them
    visor: new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 0.035, 0.015) }),
    redLamp: new THREE.MeshBasicMaterial({ color: '#ff3b2a' }),
  };
}

// ---- pieces ---------------------------------------------------------------------------

function put(group: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  group.add(m);
  return m;
}

/** A chamfered block lying along z. */
const block = (w: number, h: number, d: number, c = 0.12) => facet(w, h, d, c, 1, 1);
/** Round things: a drum across (x), a tube along (z). */
const drumX = (r: number, length: number, sides = 24) => new THREE.CylinderGeometry(r, r, length, sides).rotateZ(Math.PI / 2);
const tubeZ = (r: number, length: number, sides = 24) => new THREE.CylinderGeometry(r, r, length, sides).rotateX(Math.PI / 2);

/** A flat plate cut to `outline` (x, y), `depth` thick toward +z from z = 0, its edges bevelled. */
function plateCut(outline: [number, number][], depth: number, bevel: number) {
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.01, depth - 2 * bevel), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 1, curveSegments: 1,
  });
  return geometry.translate(0, 0, bevel);
}

/** A rectangle `w` × `h` round (0, 0), its corners cut `c` across. */
const chamfered = (w: number, h: number, c: number): [number, number][] => {
  const x = w / 2, y = h / 2;
  return [[-x + c, -y], [x - c, -y], [x, -y + c], [x, y - c], [x - c, y], [-x + c, y], [-x, y - c], [-x, -y + c]];
};

// ---- the jets ---------------------------------------------------------------------------

/**
 * A jet on the back: it swings from pointing down (lift) to pointing back (a dash). The rig keeps
 * it turned to the chassis (`userData.chassisYaw`), so it blows along the way the legs go however
 * far the torso has turned.
 */
function backJet(mats: Mats, x: number, y: number, z: number): Jet {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  pivot.rotation.order = 'YXZ';
  pivot.userData.chassisYaw = true;
  pivot.add(new THREE.Mesh(drumX(0.24, 0.56, 20), mats.joint));
  for (const s of [1, -1]) {
    const hub = new THREE.Mesh(drumX(0.15, 0.06, 16), mats.steel);
    hub.position.x = s * 0.3;
    pivot.add(hub);
  }
  // the bell opens down its −y: 0 rad points the blast at the ground
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 0.22, 24), mats.dark);
  collar.position.y = -0.14;
  pivot.add(collar);
  const bell = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.36, 0.62, 24, 1, true), mats.bell);
  bell.position.y = -0.52;
  pivot.add(bell);
  const soot = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.33, 0.6, 24, 1, true), mats.soot);
  soot.position.y = -0.53;
  pivot.add(soot);
  const rim = cityHaze(new THREE.MeshPhongMaterial({ color: WALKER_COLORS.joint, shininess: 80 }));
  const lip = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.03, 8, 28).rotateX(Math.PI / 2), rim);
  lip.position.y = -0.83;
  pivot.add(lip);
  const nozzle = new THREE.Object3D();
  nozzle.name = 'jet-nozzle';
  nozzle.position.y = -0.88;
  pivot.add(nozzle);
  // the flames: cones from the bell's mouth down its axis, sized by the thrust
  const { flame, core } = buildJetFlame();
  for (const f of [flame, core]) { f.position.y = -0.85; f.userData.beacon = true; pivot.add(f); }
  return { pivot, nozzle, flame, core, rim };
}

/** Where the jets sit on the back, in the torso's frame: on the shoulder blades either side of the hatch's block. */
const JETS: [number, number, number] = [0.98, 1.62, -1.36];

/** How much further than the knee the thigh's plates reach down. */
const THIGH_REACH = 1.1;

/** The torso's flat top, under the antenna and the pods (the hit box stops there). */
export const WALKER_ROOF = 2.75;

// ---- the knees ----------------------------------------------------------------------------

/**
 * Under the knee the sculpture has only two thin pistons between the knee block and the greave:
 * the sky showed through round them. A dark bone fills the space behind them, and their rods run
 * on up into the knee block and down into the greave. In the shin's frame; `side` +1 the left leg.
 */
function kneeFill(shin: THREE.Group, mats: Mats, side: number) {
  const bone = put(shin, block(0.7, 1.25, 0.6, 0.1), mats.joint, side * 0.24, -0.75, -0.17);
  const rods = [side * 0.51, side * -0.02].map((x, i) =>
    put(shin, new THREE.CylinderGeometry(0.1, 0.1, 1.4, 16), mats.steel, x, -0.75, i ? 0.22 : 0.15));
  for (const m of [bone, ...rods]) { m.castShadow = true; m.frustumCulled = false; }
}

// ---- the rocket pods' faces ----------------------------------------------------------------

/**
 * A rocket pod's face, laid over the sculpture's own: a dark plate with `rows` × `cols` tubes,
 * each with its muzzle and the loaded rocket's nose in it. Faces +z from z 0.
 */
export function podFace(mats: Mats, [rows, cols]: readonly [number, number], pitch = 0.3) {
  const face = new THREE.Group();
  face.name = 'pod-face';
  put(face, plateCut(chamfered(cols * pitch + 0.42, rows * pitch + 0.16, 0.14), 0.06, 0.015), mats.tube, 0, 0, -0.03);
  const muzzles: THREE.Object3D[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = (c - (cols - 1) / 2) * pitch, y = ((rows - 1) / 2 - r) * pitch;
    put(face, tubeZ(0.125, 0.1, 20), mats.dark, x, y, 0.04);
    put(face, tubeZ(0.1, 0.04, 20), mats.tube, x, y, 0.08);
    const muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle-rocket';
    muzzle.position.set(x, y, 0.15);
    // the loaded rocket's nose in the tube: gone when it is fired, back once reloaded
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.088, 0.2, 10).rotateX(Math.PI / 2), mats.warhead);
    head.position.z = -0.08;
    muzzle.add(head);
    muzzle.userData.warhead = head;
    face.add(muzzle);
    muzzles.push(muzzle);
  }
  return { face, muzzles };
}

// ---- the weapons in the forearms --------------------------------------------------------

/**
 * Put `part`'s weapon in a forearm: the sculpture's own barrel for the guns and jets, a squared
 * emitter for the laser; the muzzle moved to its mouth.
 */
export function fitWalkerWeapon(elbow: THREE.Group, part: ArmsPart, mats: Mats, side: number, parts: WalkerParts | null) {
  const muzzle = elbow.userData.muzzle as THREE.Object3D;
  for (const child of [...elbow.children]) {
    if (!child.userData.weapon) continue;
    child.removeFromParent();
    child.traverse((m) => { if (m instanceof THREE.Mesh && !m.userData.shared) m.geometry.dispose(); });
  }
  const name = side > 0 ? 'left' : 'right';
  const mouth = parts?.parts.get(`forearm-${name}`)?.points.muzzle ?? new THREE.Vector3(side * -0.2, -0.62, 2.83);
  if (part.weapon === 'laser') {
    // its pieces straight on the forearm, so the forearm's hit box takes them in
    const length = part.barrel, z = 1.0;
    const bits = [
      put(elbow, block(0.5, 0.5, length, 0.14), mats.dark, mouth.x, mouth.y, z + length / 2),
      ...[0.25, 0.6].map((t) => put(elbow, tubeZ(0.29, 0.08, 28), mats.steel, mouth.x, mouth.y, z + length * t)),
      put(elbow, tubeZ(0.31, 0.26, 28), mats.joint, mouth.x, mouth.y, z + length - 0.02),
      put(elbow, tubeZ(0.21, 0.04, 24), mats.glass, mouth.x, mouth.y, z + length + 0.12),
    ];
    for (const m of bits) { m.userData.weapon = true; m.castShadow = true; m.frustumCulled = false; }
    muzzle.name = 'muzzle-laser';
    muzzle.position.set(mouth.x, mouth.y, z + length + 0.16);
    return;
  }
  const barrel = parts?.parts.get(`barrel-${name}`);
  const skin = elbow.userData.skin as THREE.Material[] | undefined;
  if (barrel && skin) {
    const mesh = new THREE.Mesh(barrel.geometry, skin);
    mesh.userData.weapon = true;
    mesh.userData.shared = true;
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    elbow.add(mesh);
  }
  muzzle.name = 'muzzle-mg';
  muzzle.position.copy(mouth);
}

// ---- the whole walker -------------------------------------------------------------------

/**
 * The walker's bones, its built bits on them, and `dress`, which hangs the sculpture's parts on the
 * bones and moves the mounts to where the sculpture has its joints (called once the parts are read).
 */
export function buildWalker(build: MechBuild, mats: Mats) {
  const group = (name: string) => {
    const g = new THREE.Group();
    g.name = name;
    return g;
  };
  const pelvis = group('mech-chassis');
  const mount = new THREE.Object3D();
  mount.name = 'mount-cabin';
  pelvis.add(mount);
  const legs: LegParts[] = [0, 1].map(() => ({ thigh: group('mech-thigh'), shin: group('mech-shin'), foot: group('mech-foot') }));
  const cabin = group('mech-cabin');
  cabin.userData.roof = WALKER_ROOF;
  mount.add(cabin);

  const sides = [1, -1];
  // Both collars stay on the pelvis axle. Only the narrower shafts enter the
  // moving thigh plates, so the polished bevels stay parallel throughout a step.
  const hipProfile = [
    [0, 0.24], [0.335, 0.24], [0.335, 0.565], [0.405, 0.565],
    [0.45, 0.61], [0.45, 0.85], [0.405, 0.895], [0.335, 0.895],
    [0.335, 1.28], [0, 1.28],
  ];
  for (const side of sides) put(pelvis, spun(hipProfile, side, 24), mats.joint);

  // the arms: the shoulder turns the whole arm round its axle, the elbow the forearm up, down and aside
  const armMounts = sides.map((side) => {
    const o = new THREE.Object3D();
    o.name = side > 0 ? 'mount-arm-left' : 'mount-arm-right';
    cabin.add(o);
    return o;
  });
  const arms = sides.map((side, i) => {
    const arm = group(side > 0 ? 'mech-arm-left' : 'mech-arm-right');
    armMounts[i].add(arm);
    return arm;
  });
  const elbows = sides.map((side, i) => {
    const elbow = group(side > 0 ? 'mech-forearm-left' : 'mech-forearm-right');
    elbow.rotation.order = 'YXZ';
    const muzzle = new THREE.Object3D();
    elbow.add(muzzle);
    elbow.userData.muzzle = muzzle;
    arms[i].add(elbow);
    fitWalkerWeapon(elbow, build.arms, mats, side, null);
    return elbow;
  });

  // the pods: each tilts on its stalk; its face a dark plate with the rocket tubes in it
  const podMounts = sides.map((side) => {
    const o = new THREE.Object3D();
    o.name = side > 0 ? 'mount-pod-left' : 'mount-pod-right';
    cabin.add(o);
    return o;
  });
  const pods = sides.map((side, i) => {
    const pod = group(side > 0 ? 'mech-pod-left' : 'mech-pod-right');
    podMounts[i].add(pod);
    const { face, muzzles } = podFace(mats, build.shoulders.tubes);
    pod.add(face);
    return { pod, face, muzzles };
  });

  const jets = sides.map((side) => {
    const jet = backJet(mats, side * JETS[0], JETS[1], JETS[2]);
    cabin.add(jet.pivot);
    return jet;
  });

  // The two glowing strips on the chest, below the central visor.
  const beams = [-1, 1].map((side) => {
    const beam = headlampBeam();
    beam.position.set(side * 1.072, 1.198, 1.083);
    beam.rotation.order = 'YXZ';
    beam.rotation.set(0.3, side * 0.22, 0);
    // as wide as the light it casts on the ground (the shader's cone: ~24° across, ~20° up and down)
    beam.scale.set(2.74, 2.24, 1);
    cabin.add(beam);
    return beam;
  });

  /**
   * Hang the sculpture's parts on the bones, in `skin` (its materials by kind), `weapon` in the
   * forearms; the legs' parts drawn out to `chassis`' lengths.
   */
  const dress = (parts: WalkerParts, skin: THREE.Material[], weapon: ArmsPart, chassis: ChassisPart) => {
    const stretch = (key: 'thigh' | 'shin' | 'ankle') => chassis[key] / Number(parts.extras[key] ?? chassis[key]);
    const wear = (bone: THREE.Object3D, name: string, length = 1) => {
      const part = parts.parts.get(name);
      if (!part) throw new Error(`walker model has no ${name}`);
      const mesh = new THREE.Mesh(part.geometry, skin);
      mesh.name = name;
      mesh.userData.shared = true;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      mesh.scale.y = length;
      bone.add(mesh);
      return part.points;
    };
    mount.position.copy(wear(pelvis, 'pelvis')['mount-cabin']);
    const at = wear(cabin, 'cabin');
    sides.forEach((side, i) => {
      const name = side > 0 ? 'left' : 'right';
      armMounts[i].position.copy(at[`mount-arm-${name}`]);
      podMounts[i].position.copy(at[`mount-pod-${name}`]);
      const elbowAt = wear(arms[i], `arm-${name}`).elbow;
      elbows[i].position.copy(elbowAt);
      elbows[i].userData.rest = elbowAt.clone();
      wear(elbows[i], `forearm-${name}`);
      elbows[i].userData.skin = skin;
      fitWalkerWeapon(elbows[i], weapon, mats, side, parts);
      pods[i].face.position.copy(wear(pods[i].pod, `pod-${name}`).face);
      // the thigh drawn down a little more: posed for walking the knee bends further than in the
      // sculpture, and a slit opened between the thigh's plates and the knee
      wear(legs[i].thigh, `thigh-${name}`, stretch('thigh') * THIGH_REACH);
      wear(legs[i].shin, `shin-${name}`, stretch('shin'));
      kneeFill(legs[i].shin, mats, side);
      wear(legs[i].foot, `foot-${name}`, stretch('ankle'));
    });
  };

  return {
    pelvis, legs, cabin, arms, elbows, pods, jets, beams, dress,
    /** the groups whose built bits are glued into a few meshes */
    baked: [pelvis, cabin, ...jets.map((j) => j.pivot), ...pods.map((p) => p.face)],
    mgMuzzles: elbows.map((e) => e.userData.muzzle as THREE.Object3D),
  };
}
