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
  const shell = new THREE.CylinderGeometry(0.20, 0.26, 0.22, 14);
  const lip = new THREE.TorusGeometry(0.21, 0.045, 6, 14).rotateX(Math.PI / 2);
  const metal = cityHaze(new THREE.MeshPhongMaterial({ color: '#667783', shininess: 74 }));
  const collar = cityHaze(new THREE.MeshPhongMaterial({ color: '#282e35', shininess: 34 }));
  for (const side of [-1, 1]) for (const axle of [-0.228, 0.294]) {
    const nozzle = new THREE.Group();
    nozzle.position.set(side * width * 0.40, 0.14, axle * length);
    const housing = new THREE.Mesh(shell, metal);
    const rim = new THREE.Mesh(lip, collar);
    rim.position.y = -0.12;
    const flame = buildJetFlame();
    flame.flame.position.y = flame.core.position.y = -0.12;
    nozzle.add(housing, rim, flame.flame, flame.core);
    rig.add(nozzle);
    nozzles.push(flame);
  }
  mounts.set(model, nozzles);
}

export function updateTimeMachineJets(model: THREE.Object3D | undefined, thrust: number) {
  if (!model) return;
  for (const flame of mounts.get(model) ?? []) updateJetFlame(flame, thrust, 0.74);
}
