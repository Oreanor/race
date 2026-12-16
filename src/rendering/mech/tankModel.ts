import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { resolveLoadout, TANK_LASER, TANK_SCALE, TANK_WIDTH } from '@/game/mech/MechSpec';
import { bake, headlampBeam, interleave, type MechModel } from './mechModel.ts';
import { podFace, walkerMaterials } from './walkerModel.ts';
import { loadTankParts, tankParts, walkerSkin, type WalkerFinish, type WalkerParts } from './walkerParts.ts';
import { walkerFinishSwitch } from './nightSteel.ts';

// The tracked tank: a generated sculpture cut into the parts its rig moves (scripts/tank-glb.mjs,
// public/models/mech/tank.glb): the hull, the wheels, the turret, two lasers and two rocket pods.
// Its tracks' links were left out of the cut: they are laid here along the loop the sculpture's
// ran, and run as the tank drives, the wheels turning with them. The rig (MechRig) drives it like
// a mech: the turret turns as the cabin, the lasers aim as arms.

/** What the cut tells of the tracks (asset extras.track), in the tank's model units. */
type TrackCut = { half: number; width: number; length: number; thickness: number; pitch: number; loop: [number, number][] };

/** Until the model is read, the bones stand where the cut puts them (its points, as printed). */
const AT = {
  turret: new THREE.Vector3(0, 2.175, -0.16),
  arm: new THREE.Vector3(2.011, 1.585, -0.273),
  pod: new THREE.Vector3(1.807, 2.749, -1.12),
  muzzle: new THREE.Vector3(0.639, -0.811, 4.301),
  face: new THREE.Vector3(0.004, 0.648, 0.829),
  // The red lens is recessed behind the front edge used by the GLB's lamp marker.
  lamp: new THREE.Vector3(0, 1.163, 1.037),
};

/** The tank, painted `paint` (`accent`: the team's trim in a battle; the sculpture keeps its own colours). */
export function buildTank(paint: string, _accent?: string, finish?: WalkerFinish): MechModel {
  const build = { ...resolveLoadout({ paint, arms: 'laser', shoulders: 'rk6' }), arms: TANK_LASER };
  const mats = walkerMaterials();
  const root = new THREE.Group();
  root.name = 'car-model';
  const sides = [1, -1];
  const group = (name: string) => { const g = new THREE.Group(); g.name = name; return g; };

  // the bones: the hull's turret ring, the turret on it, the lasers and pods on the turret
  const pelvis = group('tank-ring');
  pelvis.position.copy(AT.turret);
  root.add(pelvis);
  const cabin = group('tank-turret');
  pelvis.add(cabin);
  const armMounts = sides.map((side) => {
    const o = new THREE.Object3D();
    o.name = side > 0 ? 'mount-arm-left' : 'mount-arm-right';
    o.position.copy(AT.arm).setX(side * AT.arm.x);
    cabin.add(o);
    return o;
  });
  const arms = sides.map((side, i) => {
    const arm = group(side > 0 ? 'mech-arm-left' : 'mech-arm-right');
    armMounts[i].add(arm);
    return arm;
  });
  const mgMuzzles = sides.map((side, i) => {
    const muzzle = new THREE.Object3D();
    muzzle.name = 'muzzle-laser';
    muzzle.position.copy(AT.muzzle).setX(side * AT.muzzle.x);
    arms[i].add(muzzle);
    return muzzle;
  });
  const podMounts = sides.map((side) => {
    const o = new THREE.Object3D();
    o.name = side > 0 ? 'mount-pod-left' : 'mount-pod-right';
    o.position.copy(AT.pod).setX(side * AT.pod.x);
    cabin.add(o);
    return o;
  });
  const pods = sides.map((side, i) => {
    const pod = group(side > 0 ? 'mech-pod-left' : 'mech-pod-right');
    podMounts[i].add(pod);
    const { face, muzzles } = podFace(mats, build.shoulders.tubes);
    face.position.copy(AT.face).setX(side * AT.face.x);
    pod.add(face);
    return { pod, face, muzzles };
  });
  // the lamp: one beam out of the turret's front, a little down the road ahead
  const beam = headlampBeam();
  beam.position.copy(AT.lamp);
  beam.rotation.set(0.3, 0, 0);
  beam.scale.set(3.4, 2.0, 1);
  cabin.add(beam);
  for (const p of pods) bake(p.face);

  // the tracks and wheels come with the model; till then the tracks run on nothing
  let run: ((forward: number, yaw: number) => void) | null = null;
  const tracks = { advance: (forward: number, yaw: number) => run?.(forward, yaw) };

  const model: MechModel = {
    root, build,
    pelvis, legs: [],
    cabin,
    arms, pods: pods.map((p) => p.pod),
    mgMuzzles,
    rocketMuzzles: interleave(pods[0].muzzles, pods[1].muzzles),
    jets: [],
    beams: [beam],
    mats,
    tracks,
  };

  const dress = (parts: WalkerParts) => {
    // the walker's polish: a clear coat over the paint, chrome close to a mirror
    const skin = walkerSkin(parts, finish, true);
    const wear = (bone: THREE.Object3D, name: string) => {
      const part = parts.parts.get(name);
      if (!part) throw new Error(`tank model has no ${name}`);
      const mesh = new THREE.Mesh(part.geometry, skin);
      mesh.name = name;
      mesh.userData.shared = true;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      bone.add(mesh);
      return part.points;
    };
    pelvis.position.copy(wear(root, 'hull')['mount-turret']);
    const at = wear(cabin, 'turret');
    cabin.add(...turretGrille(mats));
    sides.forEach((side, i) => {
      const name = side > 0 ? 'left' : 'right';
      armMounts[i].position.copy(at[`mount-arm-${name}`]);
      podMounts[i].position.copy(at[`mount-pod-${name}`]);
      mgMuzzles[i].position.copy(wear(arms[i], `arm-${name}`).muzzle);
      pods[i].face.position.copy(wear(pods[i].pod, `pod-${name}`).face);
    });
    run = runningGear(root, parts, mats.dark, wear);
    model.setNightSteel = walkerFinishSwitch(root, skin, mats);
    root.traverse((child) => { if (child instanceof THREE.Mesh) child.frustumCulled = false; });
  };
  const parts = tankParts();
  if (parts) dress(parts);
  else void loadTankParts().then(dress, (error) => console.warn(error));

  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.frustumCulled = false;
    if (!child.userData.beacon) child.castShadow = true;
  });
  root.scale.setScalar(TANK_SCALE);
  root.userData.width = TANK_WIDTH;
  return model;
}

/**
 * The wheels (the sculpture's, each spun on its hub) and the tracks: links laid round the loop
 * the cut gives, one instanced band a side. Returns what runs them: `forward` model units driven,
 * `yaw` radians turned (the outer track runs further).
 */
function runningGear(root: THREE.Group, parts: WalkerParts, links: THREE.Material,
  wear: (bone: THREE.Object3D, name: string) => Record<string, THREE.Vector3>) {
  const cut = parts.extras.track as TrackCut;
  const wheels = Object.entries(parts.extras.wheels as Record<string, [number, number, number, number]>).map(([name, [x, y, z, radius]]) => {
    const hub = new THREE.Group();
    hub.name = name;
    hub.position.set(x, y, z);
    root.add(hub);
    wear(hub, name);
    return { hub, side: Math.sign(x), radius };
  });
  const path = new THREE.CatmullRomCurve3(cut.loop.map(([y, z]) => new THREE.Vector3(0, y, z)), true, 'centripetal');
  const loop = path.getLength();
  const count = Math.round(loop / cut.pitch);
  const shoe = new THREE.BoxGeometry(cut.width, cut.thickness, cut.length);
  const head = new THREE.Object3D();
  const at = new THREE.Vector3(), ahead = new THREE.Vector3(), behind = new THREE.Vector3();
  const bands = [1, -1].map((side) => {
    const band = new THREE.InstancedMesh(shoe, links, count);
    band.name = 'tank-track';
    band.frustumCulled = false;
    band.castShadow = band.receiveShadow = true;
    band.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(band);
    return { side, band, offset: 0 };
  });
  const run = (forward: number, yaw: number) => {
    for (const state of bands) {
      const { side, band } = state;
      const travel = forward + side * yaw * cut.half;
      state.offset = ((state.offset - travel) % loop + loop) % loop;
      for (let i = 0; i < count; i++) {
        const t = (i / count + state.offset / loop) % 1;
        path.getPointAt(t, at);
        path.getPointAt((t + 0.001) % 1, ahead);
        path.getPointAt((t + 0.999) % 1, behind);
        head.position.set(side * cut.half, at.y, at.z);
        head.rotation.x = Math.atan2(behind.y - ahead.y, ahead.z - behind.z);
        head.updateMatrix();
        band.setMatrixAt(i, head.matrix);
      }
      band.instanceMatrix.needsUpdate = true;
    }
    for (const wheel of wheels) wheel.hub.rotation.x += (forward + wheel.side * yaw * cut.half) / wheel.radius;
  };
  run(0, 0);
  return run;
}

/**
 * The grille on the turret's sloped brow, in the turret's frame: the sculpture only paints it on
 * (flat, and as glossy as the plate round it). Here it is built: a dark recess, a frame round it,
 * and louvres stepped down it, each tilted out at its lower edge.
 */
function turretGrille(mats: { armor: THREE.Material; tube: THREE.Material }) {
  // the painted grille's middle, its size and the slope it lies on (measured on the model)
  const middle = new THREE.Vector3(0, 1.79, 0.884);
  const up = new THREE.Vector3(0, 0.618, -0.786);
  const out = new THREE.Vector3(0, 0.786, 0.618);
  const W = 1.24, H = 0.7, SLATS = 7;
  const box = (w: number, h: number, d: number, y: number, z: number, tilt = 0) =>
    new THREE.BoxGeometry(w, h, d).rotateX(tilt).translate(0, y, z);
  const recess = box(W, H, 0.01, 0, 0.006);
  const frame = [
    box(W + 0.1, 0.05, 0.08, H / 2 + 0.025, 0.04), box(W + 0.1, 0.05, 0.08, -H / 2 - 0.025, 0.04),
    box(0.05, H, 0.08, 0, 0.04).translate(W / 2 + 0.025, 0, 0), box(0.05, H, 0.08, 0, 0.04).translate(-W / 2 - 0.025, 0, 0),
  ];
  // louvres: each a little taller than its share, so seen from ahead they overlap like steps
  const pitch = H / SLATS;
  const slats = Array.from({ length: SLATS }, (_, i) => box(W, pitch * 1.25, 0.02, H / 2 - pitch * (i + 0.5), 0.045, -0.65));
  const place = new THREE.Matrix4().makeBasis(new THREE.Vector3(1, 0, 0), up, out).setPosition(middle);
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const m = new THREE.Mesh(geometry.applyMatrix4(place), material);
    m.name = 'tank-grille';
    m.castShadow = true;
    m.frustumCulled = false;
    return m;
  };
  return [mesh(recess, mats.tube), mesh(mergeGeometries([...frame, ...slats], false)!, mats.armor)];
}
