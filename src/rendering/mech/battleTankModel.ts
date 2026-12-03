import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BATTLE_TANK_CANNON, BATTLE_TANK_ID, resolveLoadout, SEARCHLIGHT_DIP, SEARCHLIGHT_HALF_ANGLE, trackedOf, type ArmsPart } from '@/game/mech/MechSpec';
import { axle, bake, makeMaterials, mesh, type Mats, type MechModel } from './mechModel.ts';
import { symmetricPlating } from './mechMaterial.ts';
import { axleDrum, facet } from './facets.ts';

// The battle tank: a hull of its own, built the same fore and aft — a track run that climbs
// alike to the drive sprocket at the back and the idler at the front, six double road wheels,
// side skirts over only the top of the wheels — under a low turret with one long laser cannon
// and a machine gun on the roof. Orange lamps in dark frames all round, as on the concept.
// Model units: the hull is 6.6 long; the root is scaled to BATTLE_TANK_SCALE.

/** Half the distance between the two tracks' centres. */
const SPAN = 1.1;
/** One track's width. */
const TREAD = 0.74;
/** The turret is drawn at this size on the hull. */
const TURRET_SIZE = 0.8;
/** The hull is drawn with its deck at 1.84 and set down this much, onto the lowered running gear. */
const HULL_DROP = 0.2;

type Face = 'front' | 'back' | 'left' | 'right';
const OUT: Record<Face, [number, number]> = { front: [0, 1], back: [0, -1], left: [1, 0], right: [-1, 0] };

/** A side profile ([z, y] points) extruded `width` across x, centred on x = 0. */
function prism(points: [number, number][], width: number, bevel = 0.04) {
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const depth = Math.max(0.01, width - 2 * bevel);
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1 })
    .translate(0, 0, -depth / 2).rotateY(-Math.PI / 2);
}

/** The orange glow of every lamp: brighter than white, so the bloom takes it. */
function glowMaterial() {
  return new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 0.3, 0.02) });
}

/**
 * A lamp: a dark frame with a lit face a touch proud of it, looking `face` ways.
 * `w` is its span across that face, `h` its height.
 */
function lamp(parent: THREE.Object3D, frame: THREE.Material, glow: THREE.Material,
  w: number, h: number, x: number, y: number, z: number, face: Face) {
  const [ox, oz] = OUT[face];
  const across = face === 'front' || face === 'back';
  const box = (a: number, b: number, d: number) => across ? new THREE.BoxGeometry(a, b, d) : new THREE.BoxGeometry(d, b, a);
  parent.add(mesh(box(w + 0.1, h + 0.1, 0.06), frame, x, y, z));
  parent.add(mesh(box(w, h, 0.04), glow, x + ox * 0.03, y, z + oz * 0.03));
}

/**
 * A searchlight's beam seen in the night air: a truncated cone leaving the whole lens (`lens`
 * across at z = 0), `spread` across at `length`, fading out along it. Lit by the rig at night
 * like the headlamps' beams (a beacon: never baked, never shadowed).
 */
function searchlightBeam(lens: number, spread: number, length: number) {
  const g = new THREE.CylinderGeometry(lens, spread, length, 24, 6, true).rotateX(-Math.PI / 2).translate(0, 0, length / 2);
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = Math.max(0, 1 - pos.getZ(i) / length) ** 1.6;
    colors.set([k, 0.95 * k, 0.85 * k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  m.renderOrder = 8;
  m.visible = false;
  m.userData.beacon = true;
  m.userData.ownMaterial = true;
  return m;
}

/** The two tracks, their wheels and the skirts over the wheels' tops; `advance` rolls the shoes. */
function buildRunningGear(root: THREE.Group, body: THREE.Group, mats: Mats, glow: THREE.Material) {
  // the run of a track seen from the side ([y, z]): flat along the ground, climbing alike to the
  // sprocket at the back and the idler at the front, flat again along the top
  const outline = [[0.1, -2.5], [0.1, 2.5], [0.54, 3.22], [0.88, 2.86], [0.88, -2.86], [0.54, -3.22]]
    .map(([y, z]) => new THREE.Vector3(0, y, z));
  const path = new THREE.CurvePath<THREE.Vector3>();
  const round = 0.26;
  for (let i = 0; i < outline.length; i++) {
    const previous = outline[(i + outline.length - 1) % outline.length];
    const a = outline[i], b = outline[(i + 1) % outline.length];
    const before = a.clone().lerp(previous, round / a.distanceTo(previous));
    const after = a.clone().lerp(b, round / a.distanceTo(b));
    const end = b.clone().lerp(a, round / a.distanceTo(b));
    path.add(new THREE.QuadraticBezierCurve3(before, a, after));
    path.add(new THREE.LineCurve3(after, end));
  }
  const loop = path.getLength();
  const count = Math.round(loop / 0.22);
  // a shoe: the plate, a grouser bar across its outer face, a guide horn inside
  const shoe = mergeGeometries([
    new THREE.BoxGeometry(TREAD, 0.08, 0.19),
    new THREE.BoxGeometry(TREAD, 0.05, 0.05).translate(0, -0.06, 0),
    new THREE.BoxGeometry(0.08, 0.08, 0.1).translate(0, 0.07, 0),
  ], false)!;
  const head = new THREE.Object3D();
  const at = new THREE.Vector3(), ahead = new THREE.Vector3(), behind = new THREE.Vector3();
  const roadWheels = [-2.0, -1.2, -0.4, 0.4, 1.2, 2.0];
  const tread = [1, -1].map((side) => {
    const band = new THREE.InstancedMesh(shoe, mats.joint, count);
    band.frustumCulled = false;
    band.castShadow = band.receiveShadow = true;
    band.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(band);
    const x = side * SPAN;
    // six double road wheels: two rubber-tyred discs either side of the guide horns
    for (const z of roadWheels) {
      for (const k of [-1, 1]) {
        body.add(axle(0.3, 0.24, mats.rubber, x + k * 0.2, 0.44, z, 14));
        body.add(axle(0.23, 0.26, mats.armor, x + k * 0.2, 0.44, z, 12));
      }
      body.add(axle(0.08, 0.12, mats.joint, x + side * 0.37, 0.44, z, 8));
    }
    // the sprocket (back) and the idler (front): the same size, so the ends match
    for (const z of [-2.86, 2.86]) {
      body.add(axle(0.3, 0.58, mats.dark, x, 0.54, z, 14));
      body.add(axle(0.22, 0.62, mats.armor, x, 0.54, z, 10));
      body.add(axle(0.09, 0.16, mats.joint, x + side * 0.36, 0.54, z, 8));
      if (z < 0) {
        // the sprocket's teeth
        for (let t = 0; t < 10; t++) {
          const angle = t / 10 * Math.PI * 2;
          body.add(mesh(new THREE.BoxGeometry(0.5, 0.08, 0.1), mats.joint, x, 0.54 + Math.sin(angle) * 0.29, z + Math.cos(angle) * 0.29));
        }
      }
    }
    // return rollers under the top run
    for (const z of [-1.6, 0, 1.6]) body.add(axle(0.08, 0.5, mats.dark, x, 0.75, z, 8));
    // the skirt: three plates hanging off the fender down to about the wheels' axles, the end ones out
    // over the sprocket and the idler; a little under half of each wheel shows below
    const skirtX = side * 1.68;
    const panels: [number, number][] = [[-3.22, -1.08], [-1.04, 1.04], [1.08, 3.22]];
    const SKIRT_LOW = 0.42, CUT = 0.24, CUT_UP = 0.56;
    for (const [z0, z1] of panels) {
      const outerBack = z0 < -2, outerFront = z1 > 2;
      const plate = prism([
        [z0 + (outerBack ? CUT : 0), SKIRT_LOW], [z1 - (outerFront ? CUT : 0), SKIRT_LOW],
        [z1, outerFront ? CUT_UP : SKIRT_LOW], [z1, 1.05], [z0, 1.05], [z0, outerBack ? CUT_UP : SKIRT_LOW],
      ], 0.07, 0.02);
      body.add(mesh(plate, mats.armor, skirtX));
      for (const z of [z0 + 0.25, (z0 + z1) / 2, z1 - 0.25]) {
        body.add(axle(0.035, 0.04, mats.joint, skirtX + side * 0.05, 0.94, z, 6));
      }
      // a lower lip, a shade darker
      body.add(mesh(new THREE.BoxGeometry(0.09, 0.06, (z1 - z0) - (outerBack || outerFront ? CUT + 0.06 : 0.05)), mats.dark,
        skirtX, SKIRT_LOW + 0.03, (z0 + z1) / 2 + (outerFront ? -CUT / 2 : outerBack ? CUT / 2 : 0)));
    }
    // orange markers along the skirt, front and back
    for (const z of [2.25, -2.25]) lamp(body, mats.dark, glow, 0.5, 0.15, skirtX + side * 0.05, 0.82, z, side > 0 ? 'left' : 'right');
    return { side, band, offset: 0 };
  });
  const advance = (forward: number, yaw: number) => {
    for (const state of tread) {
      const { side, band } = state;
      state.offset = ((state.offset - forward - side * yaw * SPAN) % loop + loop) % loop;
      for (let i = 0; i < count; i++) {
        const t = (i / count + state.offset / loop) % 1;
        at.copy(path.getPoint(t));
        ahead.copy(path.getPoint((t + 0.001) % 1));
        behind.copy(path.getPoint((t + 0.999) % 1));
        head.position.set(side * SPAN, at.y, at.z);
        head.rotation.x = Math.atan2(behind.y - ahead.y, ahead.z - behind.z);
        head.updateMatrix();
        band.setMatrixAt(i, head.matrix);
      }
      band.instanceMatrix.needsUpdate = true;
    }
  };
  advance(0, 0);
  return { advance };
}

/**
 * The hull: a narrow lower body between the tracks, the upper body over them as wide as the
 * fenders, its glacis and its rear plate sloping alike; lamps at the four corners (the
 * flanks carry theirs on the skirts), a driver's hatch, spare track links on the glacis, the engine deck's grille and two
 * exhausts at the back, tow hooks at either end.
 */
function buildHull(root: THREE.Group, mats: Mats, glow: THREE.Material) {
  const first = root.children.length;
  const F = (material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, chamfer = 0.08) => {
    const part = mesh(facet(w, h, d, chamfer), material, x, y, z);
    root.add(part);
    return part;
  };
  root.add(mesh(prism([[-2.55, 0.5], [2.55, 0.5], [3.12, 0.86], [3.12, 1.26], [-3.12, 1.26], [-3.12, 0.86]], SPAN * 2 - TREAD + 0.04), mats.dark));
  root.add(mesh(prism([[-3.22, 1.24], [3.22, 1.24], [3.3, 1.38], [2.35, 1.84], [-2.35, 1.84], [-3.3, 1.38]], 3.44, 0.05), mats.armor));
  // panel seams on the deck and the glacis
  F(mats.panel, 2.4, 0.04, 1.0, 0, 1.86, 1.75, 0.02);
  F(mats.panel, 0.05, 0.04, 4.4, 1.35, 1.86, 0, 0.01);
  F(mats.panel, 0.05, 0.04, 4.4, -1.35, 1.86, 0, 0.01);
  const glacis = Math.atan2(1.84 - 1.38, 3.3 - 2.35);
  // the driver's hatch and periscopes, front left
  root.add(mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.1, 10), mats.armor, 0.75, 1.9, 1.95));
  for (const dx of [-0.16, 0.16]) F(mats.dark, 0.14, 0.08, 0.1, 0.75 + dx, 1.9, 2.26, 0.02);
  // spare track links on the glacis
  const spares = new THREE.Group();
  spares.position.set(0, 1.62, 2.82);
  spares.rotation.x = glacis;
  root.add(spares);
  for (let i = 0; i < 4; i++) {
    for (const side of [-1, 1]) spares.add(mesh(new THREE.BoxGeometry(0.62, 0.06, 0.17), mats.joint, side * 0.4, 0.04, -0.27 + i * 0.19));
  }
  for (const side of [-1, 1]) {
    // headlamp clusters in the front corners and on the rear ones (red at the back)
    F(mats.dark, 0.62, 0.32, 0.3, side * 1.3, 1.42, 3.12, 0.06);
    lamp(root, mats.dark, glow, 0.5, 0.22, side * 1.3, 1.44, 3.28, 'front');
    F(mats.dark, 0.62, 0.32, 0.3, side * 1.3, 1.42, -3.12, 0.06);
    lamp(root, mats.dark, mats.redLamp, 0.3, 0.12, side * 1.45, 1.44, -3.28, 'back');
    lamp(root, mats.dark, glow, 0.14, 0.12, side * 1.12, 1.44, -3.28, 'back');
    // the lower plates' lamps and tow hooks, at both ends alike
    for (const end of [1, -1]) {
      lamp(root, mats.dark, glow, 0.3, 0.08, side * 0.45, 1.06, end * 3.14, end > 0 ? 'front' : 'back');
      const hook = mesh(new THREE.TorusGeometry(0.11, 0.035, 6, 10, Math.PI), mats.steel, side * 0.55, 0.66, end * 3.0);
      hook.rotation.set(Math.PI, Math.PI / 2, 0);
      root.add(hook);
      F(mats.joint, 0.12, 0.16, 0.16, side * 0.55, 0.78, end * 2.94, 0.02);
    }
    // the exhausts at the back of the deck
    F(mats.dark, 0.5, 0.2, 0.5, side * 1.1, 1.92, -2.6, 0.05);
    root.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.24, 8), mats.joint, side * 1.1, 2.06, -2.6));
  }
  // the engine deck's grille
  F(mats.dark, 1.5, 0.05, 1.1, 0, 1.86, -2.35, 0.02);
  for (let i = 0; i < 6; i++) F(mats.joint, 1.36, 0.05, 0.07, 0, 1.89, -2.8 + i * 0.18, 0.01);
  // the whole hull sits HULL_DROP lower than it is drawn above: low over the running gear
  for (const part of root.children.slice(first)) part.position.y -= HULL_DROP;
}

/**
 * The turret: a low wedge with sloped cheeks, a mantlet holding the cannon, a cupola on the
 * roof with the machine gun, a stowage box at the back, lamps on its flanks and the box at the back.
 */
function buildTurret(mats: Mats, glow: THREE.Material) {
  const cabin = new THREE.Group();
  cabin.name = 'tank-turret';
  const F = (parent: THREE.Object3D, material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number,
    chamfer = 0.12, back = 1, front = 1) => {
    const part = mesh(facet(w, h, d, chamfer, back, front), material, x, y, z);
    parent.add(part);
    return part;
  };
  cabin.add(mesh(new THREE.CylinderGeometry(1.5, 1.6, 0.3, 12), mats.joint, 0, 0.1, 0));
  F(cabin, mats.armor, 3.3, 1.0, 3.4, 0, 0.72, -0.2, 0.26, 1, 0.82);
  F(cabin, mats.armor, 2.7, 0.55, 2.7, 0, 1.45, -0.35, 0.2, 1, 0.84);
  for (const side of [-1, 1]) {
    // the cheeks beside the mantlet: inside the turret's sides and no taller than its lower tier
    const cheek = F(cabin, mats.armor, 0.5, 0.7, 1.2, side * 1.1, 0.68, 1.3, 0.14, 1, 0.75);
    cheek.rotation.y = -side * 0.3;
    F(cabin, mats.panel, 0.06, 0.5, 1.6, side * 1.67, 0.8, -0.4, 0.02);
    // a lamp strip on each flank, toward the back
    lamp(cabin, mats.dark, glow, 0.3, 0.12, side * 1.69, 1.0, -1.0, side > 0 ? 'left' : 'right');
    // smoke dischargers on the cheeks
    for (let k = 0; k < 3; k++) cabin.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.4, 8).rotateX(Math.PI / 2 - 0.4),
      mats.dark, side * (1.25 + k * 0.14), 1.62, 0.65));
  }
  // a plate a step below the roof, jutting from the upper tier down onto the mantlet: no gap above
  // the gun (it stays with the turret; raised high, the mantlet runs into it a little)
  F(cabin, mats.armor, 1.5, 0.26, 0.9, 0, 1.4, 1.3, 0.08, 1, 0.9);
  F(cabin, mats.panel, 1.4, 0.06, 1.2, 0, 1.75, -0.6, 0.03);
  // the stowage box at the back, lit along its back and sides
  F(cabin, mats.dark, 2.6, 0.8, 0.9, 0, 0.8, -2.25, 0.14, 0.9, 1);
  for (const side of [-1, 1]) {
    lamp(cabin, mats.dark, mats.redLamp, 0.26, 0.1, side * 0.9, 0.95, -2.72, 'back');
    lamp(cabin, mats.dark, glow, 0.4, 0.1, side * 1.32, 0.95, -2.25, side > 0 ? 'left' : 'right');
  }
  cabin.add(mesh(new THREE.CylinderGeometry(0.02, 0.035, 2.2, 6), mats.joint, -1.0, 2.6, -1.6));
  // the cupola, a lamp on its brow, and its machine gun (turns with the turret, pitches to the sight)
  cabin.add(mesh(new THREE.CylinderGeometry(0.45, 0.5, 0.36, 10), mats.armor, 0.65, 1.9, -0.6));
  cabin.add(mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.08, 10), mats.dark, 0.65, 2.1, -0.6));
  lamp(cabin, mats.dark, glow, 0.24, 0.08, 0.65, 1.95, -0.12, 'front');
  const gun = new THREE.Group();
  gun.name = 'tank-roof-gun';
  gun.position.set(0.65, 2.32, -0.45);
  cabin.add(gun);
  F(gun, mats.dark, 0.3, 0.3, 0.7, 0, 0, 0.05, 0.05);
  F(gun, mats.armor, 0.5, 0.36, 0.08, 0, 0.05, 0.42, 0.03);
  gun.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.0, 6).rotateX(Math.PI / 2), mats.joint, 0, 0.02, 0.9));
  gun.add(mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.16, 6).rotateX(Math.PI / 2), mats.joint, 0, 0.02, 1.38));
  const gunMuzzle = new THREE.Object3D();
  gunMuzzle.name = 'muzzle-roof-gun';
  gunMuzzle.position.set(0, 0.02, 1.5);
  gun.add(gunMuzzle);
  // the searchlight up on the roof's right front corner, on a post and a yoke: a big ribbed drum,
  // a white-hot lens, and its beam leaving the whole lens (two layers: a wide glow, a dense core)
  const light = new THREE.Group();
  light.name = 'tank-searchlight';
  light.position.set(-1.05, 2.3, 0.35);
  // at rest aimed a little down; the rig turns and tilts it to the sight (MechRig), the light on
  // the ground follows the lens
  light.rotation.x = SEARCHLIGHT_DIP;
  cabin.add(light);
  F(cabin, mats.dark, 0.26, 0.32, 0.26, -1.05, 1.86, 0.35, 0.04);
  for (const side of [-1, 1]) F(cabin, mats.joint, 0.08, 0.5, 0.2, -1.05 + side * 0.6, 2.2, 0.35, 0.02);
  F(cabin, mats.joint, 1.28, 0.08, 0.2, -1.05, 1.97, 0.35, 0.02);
  light.add(mesh(new THREE.CylinderGeometry(0.52, 0.46, 0.95, 18).rotateX(Math.PI / 2), mats.armor, 0, 0, 0));
  for (const z of [-0.3, -0.1, 0.1]) light.add(mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.06, 18).rotateX(Math.PI / 2), mats.dark, 0, 0, z));
  light.add(mesh(new THREE.CylinderGeometry(0.56, 0.56, 0.1, 18).rotateX(Math.PI / 2), mats.joint, 0, 0, 0.5));
  const LENS = 0.45;
  light.add(mesh(new THREE.CylinderGeometry(LENS, LENS, 0.03, 18).rotateX(Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.85, 2.4) }), 0, 0, 0.55));
  const searchlight = new THREE.Object3D();
  searchlight.name = 'searchlight-lens';
  searchlight.position.set(0, 0, 0.57);
  light.add(searchlight);
  // long enough to reach the ground ahead (the ground hides the rest); the glow as wide as the light the world
  // shader casts, the core narrower
  const BEAM = 70;
  const beams = [SEARCHLIGHT_HALF_ANGLE, SEARCHLIGHT_HALF_ANGLE * 0.4].map((half) => {
    const beam = searchlightBeam(LENS, LENS + BEAM * Math.tan(half), BEAM);
    beam.position.set(0, 0, 0.57);
    light.add(beam);
    return beam;
  });
  const pivot = new THREE.Object3D();
  pivot.name = 'mount-cannon';
  pivot.position.set(0, 0.95, 1.55);
  cabin.add(pivot);
  return { cabin, beams, pivot, gun, gunMuzzle, searchlight: { mount: light, lens: searchlight } };
}

/** The laser cannon: the mantlet block, a thick sleeve with lit slits, a long barrel with lit bands, a brake. */
function buildCannon(part: ArmsPart, mats: Mats, glow: THREE.Material) {
  const arm = new THREE.Group();
  arm.name = 'mech-arm-left';
  const F = (material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, chamfer = 0.1, back = 1, front = 1) => {
    const block = mesh(facet(w, h, d, chamfer, back, front), material, x, y, z);
    arm.add(block);
    return block;
  };
  arm.add(mesh(axleDrum(0.45, 1.1), mats.joint));
  F(mats.armor, 1.3, 0.9, 0.7, 0, 0, 0.2, 0.18, 1, 0.85);
  F(mats.dark, 0.7, 0.62, 1.1, 0, 0, 1.0, 0.12);
  // a thick sleeve over the barrel's root, a dark collar at its front
  arm.add(mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.9, 12).rotateX(Math.PI / 2), mats.armor, 0, 0, 1.55));
  arm.add(mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.12, 12).rotateX(Math.PI / 2), mats.dark, 0, 0, 2.0));
  for (let k = 0; k < 2; k++) {
    for (const side of [-1, 1]) F(glow, 0.04, 0.26, 0.16, side * 0.36, 0, 0.65 + k * 0.32, 0.01);
  }
  const len = part.barrel;
  arm.add(mesh(new THREE.CylinderGeometry(0.2, 0.24, len, 12).rotateX(Math.PI / 2), mats.armor, 0, 0, 1.5 + len / 2));
  for (const at of [0.25, 0.55]) {
    arm.add(mesh(new THREE.CylinderGeometry(0.29, 0.29, 0.3, 12).rotateX(Math.PI / 2), mats.dark, 0, 0, 1.5 + len * at));
    for (const side of [-1, 1]) F(glow, 0.04, 0.12, 0.2, side * 0.3, 0, 1.5 + len * at, 0.01);
    F(glow, 0.2, 0.04, 0.2, 0, 0.3, 1.5 + len * at, 0.01);
  }
  const tip = 1.5 + len;
  arm.add(mesh(new THREE.CylinderGeometry(0.34, 0.32, 0.6, 10).rotateX(Math.PI / 2), mats.dark, 0, 0, tip + 0.2));
  for (const side of [-1, 1]) F(mats.joint, 0.08, 0.3, 0.36, side * 0.35, 0, tip + 0.2, 0.02);
  arm.add(mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.04, 10).rotateX(Math.PI / 2), mats.visor, 0, 0, tip + 0.51));
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle-laser';
  muzzle.position.set(0, 0, tip + 0.6);
  arm.add(muzzle);
  return { arm, muzzle };
}

/** The battle tank, painted `paint` (`accent`: the team's trim in a battle). */
export function buildBattleTank(paint: string, accent?: string): MechModel {
  const build = { ...resolveLoadout({ paint, arms: 'laser', shoulders: 'rk6' }), arms: BATTLE_TANK_CANNON };
  const mats = makeMaterials(build.paint, accent);
  for (const plating of [mats.armor, mats.panel, mats.dark, mats.red]) symmetricPlating(plating);
  const glow = glowMaterial();
  const root = new THREE.Group();
  root.name = 'car-model';
  // the hull and the wheels are one baked body; the shoes (instanced, they roll) stay apart
  const body = new THREE.Group();
  root.add(body);
  const tracks = buildRunningGear(root, body, mats, glow);
  buildHull(body, mats, glow);
  const pelvis = new THREE.Group();
  pelvis.position.y = 1.84 - HULL_DROP;
  root.add(pelvis);
  const mount = new THREE.Group();
  mount.position.z = -0.3;
  pelvis.add(mount);
  const turret = buildTurret(mats, glow);
  turret.cabin.scale.setScalar(TURRET_SIZE);
  mount.add(turret.cabin);
  const cannon = buildCannon(build.arms, mats, glow);
  turret.pivot.add(cannon.arm);
  for (const part of [body, turret.cabin, cannon.arm, turret.gun]) bake(part);
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.frustumCulled = false;
    if (!child.userData.beacon) child.castShadow = true;
  });
  const size = trackedOf(BATTLE_TANK_ID)!;
  root.scale.setScalar(size.scale);
  root.userData.width = size.width;
  return {
    root, build, pelvis, legs: [],
    cabin: turret.cabin,
    arms: [cannon.arm], pods: [],
    mgMuzzles: [cannon.muzzle],
    rocketMuzzles: [],
    jets: [],
    beams: turret.beams,
    mats,
    tracks,
    roofGun: { mount: turret.gun, muzzle: turret.gunMuzzle },
    searchlight: turret.searchlight,
  };
}
