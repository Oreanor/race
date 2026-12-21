import * as THREE from 'three';
import { buildJetFlame, updateJetFlame, type JetFlame } from '../effects/JetFlame.ts';
import { cityHaze } from '../cityHaze.ts';

type Pod = {
  steer: THREE.Object3D;
  tyre: THREE.Object3D;
  nozzle: THREE.Group;
  jet: JetFlame;
};
const mounts = new WeakMap<THREE.Object3D, { pods: Pod[]; jets: JetFlame[]; fold: number }>();

export function mountTimeMachineJets(model: THREE.Group) {
  if (mounts.has(model)) return;
  const pods: Pod[] = [];
  const wheels: THREE.Object3D[] = [];
  model.traverse(node => { if (node.userData.wheel) wheels.push(node); });
  const shell = new THREE.CylinderGeometry(0.135, 0.175, 0.105, 16);
  const lip = new THREE.TorusGeometry(0.16, 0.025, 6, 16).rotateX(Math.PI / 2);
  const piston = new THREE.CylinderGeometry(0.075, 0.095, 0.38, 12);
  const metal = cityHaze(new THREE.MeshPhongMaterial({ color: '#667783', shininess: 74 }));
  const collar = cityHaze(new THREE.MeshPhongMaterial({ color: '#282e35', shininess: 34 }));
  for (const spin of wheels) {
    const steer = spin.parent, holder = steer?.parent, tyre = spin.children[0];
    if (!steer || !holder || !tyre) continue;
    // The hub follows garage track and ride changes. Its sibling jet never spins or steers.
    const nozzle = new THREE.Group();
    nozzle.name = 'time-machine-nozzle';
    nozzle.visible = false;
    nozzle.scale.setScalar(tyre.scale.x / spin.userData.wheel.radius);
    const housing = new THREE.Mesh(shell, metal);
    housing.position.y = 0.0525;
    const rim = new THREE.Mesh(lip, collar);
    const jet = buildJetFlame();
    // Keep a visible link between each lowered hub and its suspension inside the arch.
    const strut = new THREE.Mesh(piston, metal);
    strut.position.y = 0.36;
    nozzle.add(housing, rim, strut, jet.flame, jet.core);
    holder.add(nozzle);
    pods.push({ steer, tyre, nozzle, jet });
  }
  mounts.set(model, { pods, jets: pods.map(pod => pod.jet), fold: 0 });
}

export function timeMachineFlames(model: THREE.Object3D | undefined): readonly JetFlame[] {
  return (model && mounts.get(model)?.jets) || [];
}

export function updateTimeMachineJets(model: THREE.Object3D | undefined, thrust: number, dt = 1) {
  const rig = model && mounts.get(model);
  if (!rig) return;
  const powered = thrust > 0.03;
  const step = Math.max(0, dt) / 0.32;
  rig.fold = powered ? Math.min(1, rig.fold + step) : Math.max(0, rig.fold - step);
  const fold = rig.fold * rig.fold * (3 - 2 * rig.fold);
  const angle = fold * Math.PI / 2;
  for (const { steer, tyre, nozzle, jet } of rig.pods) {
    // Both holders face outwards (+Z), so the same local X rotation points both rims down.
    if (fold > 0) steer.rotation.y = 0;
    steer.rotation.x = angle;
    const r = tyre.scale.x;
    const halfWidth = r * tyre.userData.wheelShape.width / 2;
    steer.position.y = -r * 0.82 * fold;
    nozzle.position.y = steer.position.y - Math.cos(angle) * r - Math.sin(angle) * halfWidth - 0.045 * nozzle.scale.x;
    nozzle.visible = powered;
    updateJetFlame(jet, thrust, 0.74);
    if (powered) {
      // The exhaust starts inside the collar, narrower than the tyre.
      jet.flame.scale.x = jet.flame.scale.z = 0.52 * jet.flame.scale.x;
      jet.core.scale.x = jet.core.scale.z = 0.58;
    }
  }
}
