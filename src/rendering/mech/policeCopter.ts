import * as THREE from 'three';
import { asset } from '@/config/basePath';
import { POLICE_COPTER_HEIGHT, POLICE_COPTER_PIVOT, resolveLoadout, type ArmsPart } from '@/game/mech/MechSpec';
import { modelLoader } from '../modelLoader.ts';
import { modelDeadline } from '../startupVehicles.ts';
import { cityHaze } from '../cityHaze.ts';
import { axle, bake, barrel, headlampBeam, mesh, plate, type MechModel } from './mechModel.ts';
import { walkerMaterials } from './walkerModel.ts';

const GUNS: ArmsPart = { id: 'police-mg', name: 'Twin machine guns', weapon: 'mg', barrel: 0.84, fireMs: 60, damage: 30 };

// The livery and main rotor geometry are shared. Damage, lights and angles belong to each aircraft.
let source: THREE.Group | undefined;
let loading: Promise<THREE.Group> | undefined;
export function loadPoliceCopter() {
  if (!loading) {
    const manager = new THREE.LoadingManager();
    const work = modelLoader(manager).loadAsync(asset('/models/mech/police-copter.glb'));
    loading = modelDeadline(work, () => manager.abort()).then(({ scene }) => source = scene, error => {
      loading = undefined;
      throw error;
    });
  }
  return loading;
}

/** The shapes modelled here in code, merged a material each: one set for every helicopter. */
type Finish = 'dark' | 'panel' | 'joint' | 'tube' | 'steel' | 'lamp' | 'tip';
const solids = new Map<string, { geometry: THREE.BufferGeometry; finish: Finish }[]>();

export function buildPoliceCopter(paint: string): MechModel {
  const mats = walkerMaterials();
  /**
   * What `model` hangs on `parent`, merged. Modelled for the first helicopter only: one flies in
   * every minute or so, and each time the same boxes and tubes held a frame.
   */
  const solid = (key: string, parent: THREE.Object3D, model: (parts: THREE.Group) => void) => {
    const finishes: Record<Finish, THREE.Material> = { ...mats, tip };
    let shapes = solids.get(key);
    if (!shapes) {
      const parts = new THREE.Group();
      model(parts);
      bake(parts);
      const names = Object.keys({ dark: 0, panel: 0, joint: 0, tube: 0, steel: 0, lamp: 0, tip: 0 } satisfies Record<Finish, number>) as Finish[];
      shapes = (parts.children as THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]).map(part => ({
        geometry: part.geometry, finish: names.find(name => finishes[name] === part.material)!,
      }));
      solids.set(key, shapes);
    }
    for (const { geometry, finish } of shapes) {
      const part = new THREE.Mesh(geometry, finishes[finish]);
      part.userData.shared = true;
      parent.add(part);
    }
  };
  const group = (parent: THREE.Object3D, name: string, x = 0, y = 0, z = 0) => {
    const node = new THREE.Group();
    node.name = name;
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  };
  const root = new THREE.Group();
  root.name = 'car-model';
  root.userData.width = 11.6;
  root.userData.height = POLICE_COPTER_HEIGHT;
  const pivot = POLICE_COPTER_PIVOT;
  const tilt = group(root, 'copter-tilt', 0, pivot);
  const pelvis = group(tilt, 'police-hull', 0, -pivot);
  const cabin = group(pelvis, 'copter-sight');
  const main = group(pelvis, 'main-shaft');
  // The original tail rotor had broken blades. A shaft passes from the end of
  // the boom through a bearing, leaving clearance between the disc and the fin.
  const tail = group(pelvis, 'tail-rotor', 0.44, 1.83, -7.53);
  const shaft = new THREE.Vector3(1, 0, 0);
  const tip = cityHaze(new THREE.MeshPhongMaterial({ color: '#ffb829', shininess: 25 }));
  solid('tail', tail, parts => {
    for (let i = 0; i < 3; i++) {
      const angle = 2 * Math.PI * i / 3 + 0.22;
      const blade = (start: number, end: number, width: number, material: THREE.Material) => {
        const strip = mesh(new THREE.BoxGeometry(0.039, end - start, width), material, 0, (end + start) / 2, 0);
        strip.rotation.set(angle, 0.19, 0);
        strip.position.applyAxisAngle(shaft, angle);
        parts.add(strip);
      };
      blade(0.06, 0.24, 0.083, mats.panel);
      blade(0.24, 1.015, 0.165, mats.dark);
      blade(1.015, 1.115, 0.165, tip);
      blade(1.115, 1.155, 0.165, mats.dark);
    }
    parts.add(axle(0.142, 0.135, mats.dark), axle(0.091, 0.053, mats.panel, 0.083),
      axle(0.043, 0.04, mats.joint, 0.117, 0, 0, 4));
  });

  // A trunnion through the old black fittings on either side of the windscreen.
  const arms = [1, -1].map(side => {
    const arm = group(pelvis, side > 0 ? 'gun-left' : 'gun-right', side * 0.95, 1, 2.42);
    solid('gun', arm, parts => {
      parts.add(mesh(plate(0.175, 0.18, 0.405, 0.03), mats.dark, 0, 0, 0.03),
        axle(0.063, 0.195, mats.panel), barrel(0.078, 0.09, mats.panel, 0, 0, 0.225));
      // Three tubes in a pair of steel collars, with dark recessed bores.
      for (let i = 0; i < 3; i++) {
        const a = i * 2 * Math.PI / 3;
        const x = Math.sin(a) * 0.042, y = Math.cos(a) * 0.042;
        parts.add(barrel(0.027, GUNS.barrel - 0.3, mats.dark, x, y, 0.3, 7),
          barrel(0.018, 0.008, mats.tube, x, y, GUNS.barrel - 0.004, 7));
      }
      for (const z of [0.41, 0.724]) parts.add(barrel(0.073, 0.04, mats.panel, 0, 0, z));
    });
    return arm;
  });
  const mgMuzzles = arms.map(arm => group(arm, 'muzzle-mg', 0, 0, GUNS.barrel));

  // Gimballed belly lamp between the skids. The lens, cone and city illumination
  // all follow the same joint, including while banking.
  const mount = group(pelvis, 'searchlight', 0, 0.235, 1.98);
  mount.rotation.x = 0.85;
  solid('lamp', mount, parts => {
    parts.add(mesh(new THREE.SphereGeometry(0.155, 16, 10), mats.dark), barrel(0.144, 0.08, mats.panel, 0, 0, 0.072));
  });
  const lens = mesh(new THREE.CylinderGeometry(0.119, 0.119, 0.009, 24).rotateX(Math.PI / 2), mats.lamp, 0, 0, 0.156);
  mats.lamp.color.set('#829db2');
  const beam = headlampBeam(1, 0.115, 14, 90);
  lens.add(beam);
  mount.add(lens);

  // A swivel under the chin, ahead of the lamp and clear of the skids.
  const monitor = group(pelvis, 'water-cannon', 0, 0.61, 3.08);
  solid('monitor', monitor, parts => {
    parts.add(mesh(new THREE.SphereGeometry(0.115, 12, 8), mats.dark),
      barrel(0.073, 0.31, mats.steel, 0, 0, 0.07),
      barrel(0.09, 0.075, mats.panel, 0, 0, 0.31),
      barrel(0.061, 0.012, mats.tube, 0, 0, 0.385));
  });
  const waterNozzle = group(monitor, 'muzzle-water', 0, 0, 0.397);
  // what holds them all to the hull: the tail rotor's bearing, the guns' trunnions, the necks of the lamp and the cannon
  solid('hull', pelvis, parts => {
    parts.add(axle(0.134, 0.23, mats.joint, 0.22, tail.position.y, tail.position.z),
      axle(0.069, 0.17, mats.panel, 0.36, tail.position.y, tail.position.z),
      axle(0.077, 0.26, mats.dark, 0.819, 1, 2.42), axle(0.077, 0.26, mats.dark, -0.819, 1, 2.42),
      mesh(new THREE.CylinderGeometry(0.13, 0.103, 0.18, 12), mats.joint, 0, 0.35, 1.98),
      mesh(new THREE.CylinderGeometry(0.115, 0.085, 0.29, 12), mats.joint, 0, 0.76, 3.08));
  });
  const gimbals = [...arms, mount, monitor];
  const direction = new THREE.Vector3();

  const model: MechModel = {
    root, pelvis, cabin, arms, mgMuzzles, mats, beams: [beam], searchlight: { mount, lens },
    legs: [], jets: [], pods: [], rocketMuzzles: [],
    build: { ...resolveLoadout({ paint }), arms: GUNS },
    copter: {
      tilt, pivot, rings: [main], legs: 1, waterNozzle,
      pose({ pitch, roll, spin }) {
        tilt.rotation.set(pitch, 0, roll, 'YXZ');
        main.rotation.y = spin;
        tail.rotation.x = -spin * 4.7;
        this.lastSpin = spin;
      },
      aim(target, night) {
        mats.lamp.color.setRGB(0.22 + 3 * night, 0.33 + 3 * night, 0.44 + 2.5 * night);
        for (const node of gimbals) {
          const lamp = node === mount;
          const d = target && direction.subVectors(target, node.position);
          const yaw = d ? Math.atan2(d.x, Math.max(0.1, d.z)) : 0;
          const dip = d ? Math.atan2(-d.y, Math.hypot(d.x, d.z)) : lamp ? 0.85 : 0;
          const sweep = lamp || node === monitor ? 1.4 : 0.55;
          node.rotation.set(THREE.MathUtils.clamp(dip, lamp ? 0.12 : -0.5, lamp || node === monitor ? 1.55 : 1.35),
            THREE.MathUtils.clamp(yaw, -sweep, sweep), 0, 'YXZ');
        }
      },
    },
  };

  function dress(scene: THREE.Group) {
    for (const child of scene.children) {
      if (!(child instanceof THREE.Mesh)) continue;
      const parent = child.name === 'main-rotor' ? main : pelvis;
      if (parent !== pelvis) parent.position.copy(child.position);
      const part = new THREE.Mesh(child.geometry, cityHaze(child.material.clone()));
      part.name = child.name;
      part.userData.shared = true;
      part.castShadow = true;
      part.frustumCulled = false;
      parent.add(part);
    }
    root.userData.shadowPending = false;
    tilt.visible = true;
  }
  root.traverse(child => {
    if (child instanceof THREE.Mesh && !child.userData.beacon) child.castShadow = true;
  });
  if (source) dress(source);
  else {
    tilt.visible = false;
    root.userData.shadowPending = true;
    void loadPoliceCopter().then(dress, error => console.warn(error));
  }
  return model;
}
