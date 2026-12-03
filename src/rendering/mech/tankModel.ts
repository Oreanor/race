import * as THREE from 'three';
import { resolveLoadout, TANK_LASER, TANK_SCALE, TANK_WIDTH, type ArmsPart } from '@/game/mech/MechSpec';
import { axle, bake, buildPod, headlampBeam, interleave, makeMaterials, mesh, type Mats, type MechModel } from './mechModel.ts';
import { symmetricPlating } from './mechMaterial.ts';
import { axleDrum, facet } from './facets.ts';

// The tracked tank: its own hull, tracks, turret and lasers. It borrows only small helpers
// (materials, baking, the rocket pod) from the walker, so a change to one never reaches the other.
// The rig (MechRig) drives it like a mech: the turret turns as the cabin, the lasers aim as arms.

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
  // the hull: a dark lower box, a sloped glacis, a flat rear deck with grilles, a nose plate,
  // a bumper frame with two orange tow hooks and a lamp bar — flat faces, hard creases
  const F = (material: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number,
    chamfer = 0.14, back = 1, front = 1) => {
    const part = mesh(facet(w, h, d, chamfer, back, front), material, x, y, z);
    root.add(part);
    return part;
  };
  const hook = new THREE.MeshPhongMaterial({ color: '#e5761c', shininess: 60 });
  F(mats.dark, 3.2, 1.35, 5.4, 0, 1.2, 0, 0.26, 0.92, 0.95);
  F(mats.armor, 3.1, 0.62, 3.0, 0, 1.86, 1.4, 0.2).rotation.x = 0.42;
  F(mats.armor, 3.25, 0.55, 3.7, 0, 2.36, -0.9, 0.2, 0.96, 1);
  F(mats.panel, 2.2, 0.08, 1.4, 0, 2.66, -1.9, 0.04);
  for (let i = 0; i < 5; i++) F(mats.dark, 1.9, 0.06, 0.1, 0, 2.72, -2.4 + i * 0.25, 0.02);
  F(mats.armor, 2.7, 0.52, 0.46, 0, 0.98, 2.86, 0.14, 1, 0.9);
  F(mats.dark, 2.2, 0.18, 0.12, 0, 1.2, 3.1, 0.04);
  F(mats.lamp, 1.5, 0.1, 0.06, 0, 1.2, 3.17, 0.02);
  F(mats.joint, 2.9, 0.14, 0.16, 0, 0.62, 3.22, 0.04);
  for (const side of [1, -1]) {
    F(mats.joint, 0.14, 0.5, 0.16, side * 1.3, 0.8, 3.18, 0.04);
    F(hook, 0.1, 0.34, 0.1, side * 0.72 - 0.1, 0.52, 3.3, 0.03);
    F(hook, 0.1, 0.34, 0.1, side * 0.72 + 0.1, 0.52, 3.3, 0.03);
    F(hook, 0.3, 0.09, 0.1, side * 0.72, 0.38, 3.3, 0.03);
    F(mats.lamp, 0.3, 0.12, 0.06, side * 0.96, 1.42, 3.02, 0.02);
    // side armour over the deck edge, with a dark grille
    F(mats.armor, 0.3, 0.6, 3.2, side * 1.62, 2.2, -0.9, 0.1, 0.9, 1);
    F(mats.dark, 0.08, 0.36, 1.4, side * 1.78, 2.2, -1.3, 0.03);
  }
  root.add(mesh(axleDrum(1.36, 0.34).rotateZ(Math.PI / 2), mats.joint, 0, 2.82, -0.22));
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

/**
 * The turret: a broad ring and a wide two-tier core reaching out to the guns, a brow leaning
 * back with a louvred grille in a dark frame and a lit slit, cheeks on the laser drums with an
 * X-braced truss before them, a rear box with marker lamps, two whip antennas.
 */
function buildTurret(mats: Mats, w: number) {
  const cabin = new THREE.Group();
  cabin.name = 'tank-turret';
  const F = (parent: THREE.Object3D, material: THREE.Material, width: number, h: number, d: number, x: number, y: number, z: number,
    chamfer = 0.12, back = 1, front = 1) => {
    const part = mesh(facet(width, h, d, chamfer, back, front), material, x, y, z);
    parent.add(part);
    return part;
  };
  const arm = w / 2 + 0.55;
  // a broad ring and a wide core reaching out to the guns, a narrower upper tier on it
  cabin.add(mesh(new THREE.CylinderGeometry(1.65, 1.75, 0.32, 8), mats.joint, 0, 0.12, 0));
  F(cabin, mats.armor, w * 0.92, 1.55, 3.0, 0, 0.9, -0.15, 0.32, 1, 0.86);
  F(cabin, mats.armor, w * 0.62, 0.55, 2.4, 0, 1.9, -0.4, 0.2, 1, 0.8);
  F(cabin, mats.panel, w * 0.3, 0.08, 1.4, 0, 2.2, -0.55, 0.03);
  F(cabin, mats.dark, 0.9, 0.14, 0.8, 0, 2.22, -1.1, 0.04);
  // the brow, leaning back, carrying a louvred grille in a dark frame and the lamp slit below
  const brow = new THREE.Group();
  brow.position.set(0, 0.95, 1.45);
  brow.rotation.x = -0.4;
  cabin.add(brow);
  F(brow, mats.armor, w * 0.78, 1.3, 0.62, 0, 0, 0, 0.22, 1, 0.92);
  F(brow, mats.dark, w * 0.52, 0.98, 0.12, 0, 0.05, 0.33, 0.05);
  for (let i = 0; i < 6; i++) F(brow, mats.joint, w * 0.48, 0.07, 0.16, 0, -0.34 + i * 0.15, 0.4, 0.02).rotation.x = 0.55;
  F(cabin, mats.dark, w * 0.42, 0.24, 0.22, 0, 0.32, 1.72, 0.06);
  F(cabin, mats.lamp, w * 0.3, 0.09, 0.06, 0, 0.32, 1.84, 0.02);
  // the rear box with its marker lamps
  F(cabin, mats.dark, w * 0.7, 1.05, 0.9, 0, 0.82, -1.95, 0.18, 0.85, 1);
  for (const side of [-1, 1]) F(cabin, mats.redLamp, 0.2, 0.09, 0.04, side * w * 0.2, 0.95, -2.41, 0.01);
  for (const side of [-1, 1]) {
    // cheeks reaching the gun's drum, an armour plate over each, an X-braced truss in front
    F(cabin, mats.dark, 0.8, 1.2, 1.9, side * (arm - 0.55), 0.85, 0.05, 0.16);
    F(cabin, mats.armor, 0.22, 0.75, 1.4, side * (arm - 0.92), 1.05, -0.1, 0.06, 0.9, 1);
    for (const tilt of [0.7, -0.7]) {
      const strut = F(cabin, mats.joint, 0.1, 1.25, 0.1, side * (arm - 0.65), 0.75, 1.05, 0.02);
      strut.rotation.z = tilt;
    }
    F(cabin, mats.joint, 0.1, 0.1, 0.7, side * (arm - 0.65), 1.25, 0.75, 0.02);
    F(cabin, mats.joint, 0.1, 0.1, 0.7, side * (arm - 0.65), 0.25, 0.75, 0.02);
  }
  // two whip antennas on the rear (they also set the tank's height: twice the walker's)
  cabin.add(mesh(new THREE.CylinderGeometry(0.02, 0.035, 2.0, 6), mats.joint, -0.65, 2.55, -0.9));
  cabin.add(mesh(new THREE.CylinderGeometry(0.015, 0.03, 1.4, 6), mats.joint, -0.85, 2.25, -1.0));
  // the lamp beams from the lit slit, a little down the road ahead
  const beams = [-1, 1].map((side) => {
    const beam = headlampBeam();
    beam.position.set(side * 1.0, 0.42, 2.02);
    beam.rotation.order = 'YXZ';
    beam.rotation.set(0.3, side * 0.22, 0);
    // as wide as the light it casts on the ground (the shader's cone: ~24° across, ~20° up and down)
    beam.scale.set(2.74, 2.24, 1);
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
    cabin, beams,
    armMounts: [mount('mount-arm-left', w / 2 + 0.55, 0.85, 0.1), mount('mount-arm-right', -(w / 2 + 0.55), 0.85, 0.1)],
    shoulderMounts: [mount('mount-pod-left', w / 2 - 0.25, 1.6, -0.45), mount('mount-pod-right', -(w / 2 - 0.25), 1.6, -0.45)],
  };
}

/**
 * The tank's laser, one of a pair: a faceted shoulder block with an orange collar, a dark elbow,
 * two collars with glowing slits, a long squared emitter and an eight-sided lens housing.
 */
function buildLaserArm(part: ArmsPart, mats: Mats, side: number) {
  const arm = new THREE.Group();
  arm.name = side > 0 ? 'mech-arm-left' : 'mech-arm-right';
  const x = side * 0.62;
  const F = (material: THREE.Material, w: number, h: number, d: number, px: number, py: number, pz: number,
    chamfer = 0.12, back = 1, front = 1) => {
    const block = mesh(facet(w, h, d, chamfer, back, front), material, px, py, pz);
    arm.add(block);
    return block;
  };
  const collar = new THREE.MeshPhongMaterial({ color: '#e5761c', shininess: 60 });
  arm.add(mesh(axleDrum(0.52, 0.55), mats.joint));
  arm.add(mesh(axleDrum(0.3, 0.62), mats.steel));
  F(mats.panel, 1.2, 1.15, 1.45, x, -0.02, 0.1, 0.26, 1, 0.9);
  F(collar, 1.06, 1.0, 0.16, x, -0.1, 0.93, 0.18);
  F(mats.joint, 0.85, 0.85, 0.46, x, -0.12, 1.1, 0.16);
  for (const [z, len] of [[1.5, 0.5], [2.0, 0.45]] as const) {
    F(mats.panel, 1.0, 0.95, len, x, -0.12, z, 0.2, 1, 0.92);
    for (let k = -1; k <= 1; k++) F(mats.visor, 0.06, 0.26, 0.03, x + k * 0.13, -0.05, z + len / 2 + 0.005, 0.01);
  }
  const emitZ = 2.2, emitLen = part.barrel;
  F(mats.dark, 0.5, 0.5, emitLen, x, -0.16, emitZ + emitLen / 2, 0.13, 1, 0.82);
  F(mats.visor, 0.03, 0.08, emitLen * 0.7, x + side * 0.24, -0.16, emitZ + emitLen * 0.45, 0.01);
  arm.add(mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.28, 8).rotateX(Math.PI / 2), mats.joint, x, -0.16, emitZ + emitLen - 0.05));
  arm.add(mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.05, 8).rotateX(Math.PI / 2), mats.visor, x, -0.16, emitZ + emitLen + 0.12));
  const muzzle = new THREE.Object3D();
  muzzle.name = 'muzzle-laser';
  muzzle.position.set(x, -0.16, emitZ + emitLen + 0.3);
  arm.add(muzzle);
  return { arm, muzzle };
}

/** The tank, painted `paint` (`accent`: the team's trim in a battle). */
export function buildTank(paint: string, accent?: string): MechModel {
  const build = { ...resolveLoadout({ paint, arms: 'laser', shoulders: 'rk6' }), arms: TANK_LASER };
  const mats = makeMaterials(build.paint, accent);
  for (const plating of [mats.armor, mats.panel, mats.dark, mats.red]) symmetricPlating(plating);
  const root = new THREE.Group();
  root.name = 'car-model';
  const chassis = buildTracks(root, mats);
  root.add(chassis.pelvis);
  const w = build.cabin.width;
  const turret = buildTurret(mats, w);
  chassis.mount.add(turret.cabin);
  const arms = [1, -1].map((side, i) => {
    const built = buildLaserArm(build.arms, mats, side);
    turret.armMounts[i].add(built.arm);
    return built;
  });
  const pods = [1, -1].map((side, i) => {
    const built = buildPod(build.shoulders, mats, side);
    turret.shoulderMounts[i].add(built.pod);
    return built;
  });
  for (const part of [chassis.pelvis, turret.cabin, ...arms.map((a) => a.arm), ...pods.map((p) => p.pod)]) bake(part);
  root.traverse((child) => { if (child instanceof THREE.Mesh) child.frustumCulled = false; });
  root.traverse(part => { if (part instanceof THREE.Mesh && !part.userData.beacon) part.castShadow = true; });
  root.scale.setScalar(TANK_SCALE);
  root.userData.width = TANK_WIDTH;
  return {
    root, build,
    pelvis: chassis.pelvis, legs: [],
    cabin: turret.cabin,
    arms: arms.map((a) => a.arm), pods: pods.map((p) => p.pod),
    mgMuzzles: arms.map((a) => a.muzzle),
    rocketMuzzles: interleave(pods[0].muzzles, pods[1].muzzles),
    jets: [],
    beams: turret.beams,
    mats,
    tracks: chassis.tracks,
  };
}
