import * as THREE from 'three';
import { buildJetFlame, updateJetFlame, type JetFlame } from '../effects/JetFlame.ts';
import { cityHaze } from '../cityHaze.ts';

const mounts = new WeakMap<THREE.Object3D, JetFlame[]>();

export function mountTimeMachineJets(model: THREE.Group, length: number, width: number) {
  const nozzles: JetFlame[] = [];
  const rig = new THREE.Group();
  rig.name = 'time-machine-jets';
  // The GLB is turned sideways before loading. These anchors use the car's driving axes.
  rig.rotation.y = -model.rotation.y;
  model.add(rig);
  const shell = new THREE.CylinderGeometry(0.17, 0.22, 0.22, 14);
  const lip = new THREE.TorusGeometry(0.18, 0.038, 6, 14).rotateX(Math.PI / 2);
  const metal = cityHaze(new THREE.MeshPhongMaterial({ color: '#667783', shininess: 74 }));
  const collar = cityHaze(new THREE.MeshPhongMaterial({ color: '#282e35', shininess: 34 }));
  // Under the floor pan, inside the wheelbase and inboard of the tyres: the car stands and
  // rolls on its wheels (their bottoms are at 0), the lips hang a hand's width over the road.
  for (const side of [-1, 1]) for (const along of [-0.09, 0.13]) {
    const nozzle = new THREE.Group();
    nozzle.position.set(side * width * 0.19, 0.25, along * length);
    const housing = new THREE.Mesh(shell, metal);
    const rim = new THREE.Mesh(lip, collar);
    rim.position.y = -0.11;
    const flame = buildJetFlame();
    flame.flame.position.y = flame.core.position.y = -0.11;
    nozzle.add(housing, rim, flame.flame, flame.core);
    rig.add(nozzle);
    nozzles.push(flame);
  }
  mounts.set(model, nozzles);
}

export function timeMachineFlames(model: THREE.Object3D | undefined): readonly JetFlame[] {
  return (model && mounts.get(model)) || [];
}

export function updateTimeMachineJets(model: THREE.Object3D | undefined, thrust: number) {
  if (!model) return;
  for (const flame of mounts.get(model) ?? []) updateJetFlame(flame, thrust, 0.74);
}
