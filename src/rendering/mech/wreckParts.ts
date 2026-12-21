import * as THREE from 'three';
import type { MechModel } from './mechModel.ts';
import { splitHunter } from './copterModel.ts';
import { modelFloor } from '../vehicleLayer/modelFloor.ts';
import { WreckFire } from '../effects/WreckFire.ts';

const gravity = 15;
const up = new THREE.Vector3(0, 1, 0);

/** Keep the original pose at release. Turn about the part's own centre, not the parent joint.
 * The frame stays level even when the remaining machine rolls over underneath it. */
export class WreckPiece {
  readonly frame = new THREE.Group();
  readonly pivot = new THREE.Group();
  private start = new THREE.Vector3();
  private turn = new THREE.Quaternion();
  private flight: number;
  private gravity: number;
  private settled = false;
  private fire?: WreckFire;
  private size: number;
  private burnTime = 2.4 + Math.random() * 1.6;
  private puffAt = 0;

  constructor(part: THREE.Object3D, parent: THREE.Group, base: THREE.Vector3, yaw: number,
    private velocity: THREE.Vector3, rotation: THREE.Euler | THREE.Quaternion, floor = 0) {
    parent.add(this.frame);
    this.place(base, yaw);
    this.frame.add(this.pivot);
    this.pivot.attach(part);
    const inverse = this.frame.matrixWorld.clone().invert();
    const box = new THREE.Box3(), bounds = new THREE.Box3(), matrix = new THREE.Matrix4();
    part.updateWorldMatrix(true, true);
    part.traverseVisible(mesh => {
      if (!(mesh instanceof THREE.Mesh) || mesh.userData.beacon || mesh.userData.noContact) return;
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      box.union(bounds.copy(mesh.geometry.boundingBox).applyMatrix4(matrix.multiplyMatrices(inverse, mesh.matrixWorld)));
    });
    box.getCenter(this.start);
    this.size = THREE.MathUtils.clamp(box.getSize(new THREE.Vector3()).length() / 4.5, 0.8, 3.2);
    part.position.sub(this.start);
    this.pivot.position.copy(this.start);
    if (rotation instanceof THREE.Quaternion) this.turn.copy(rotation);
    else this.turn.setFromEuler(rotation);
    this.pivot.quaternion.copy(this.turn);
    const bottom = modelFloor(this.pivot, true, this.frame);
    const drop = Number.isFinite(bottom) ? Math.max(0, bottom - floor) : 0;
    // High-altitude wrecks use the same compressed time scale as their parent.
    this.gravity = Math.max(gravity, 2 * (drop + velocity.y * 2.2) / 2.2 ** 2);
    this.flight = (velocity.y + Math.sqrt(velocity.y ** 2 + 2 * this.gravity * drop)) / this.gravity;
    this.pivot.quaternion.identity();
  }

  /** Base and heading in the vehicle layer, relative to a moving, possibly tilted parent. */
  place(base: THREE.Vector3, yaw: number) {
    const parent = this.frame.parent!;
    this.frame.quaternion.copy(parent.quaternion).invert();
    this.frame.position.copy(base).sub(parent.position).applyQuaternion(this.frame.quaternion);
    this.frame.rotateOnAxis(up, yaw);
  }

  pose(seconds: number, floor: number) {
    if (this.settled) return;
    const t = Math.min(seconds, this.flight);
    const travel = t + 0.13 * (1 - Math.exp(-8 * (seconds - t)));
    this.pivot.position.copy(this.start).addScaledVector(this.velocity, travel);
    this.pivot.position.y = this.start.y + this.velocity.y * seconds - this.gravity * seconds ** 2 / 2;
    this.pivot.quaternion.identity().slerp(this.turn, t / this.flight);
    const clearance = modelFloor(this.pivot, true, this.frame) - floor;
    if (Number.isFinite(clearance) && (clearance < 0 || seconds >= this.flight)) this.pivot.position.y -= clearance;
    this.settled = seconds >= this.flight + 0.75;
  }

  burn(scene: THREE.Scene, seconds: number, smoke: (at: THREE.Vector3) => void) {
    if (seconds >= this.burnTime) { this.putOut(); return; }
    if (!this.fire) {
      this.fire = new WreckFire(1.7, 1.25);
      scene.add(this.fire.group);
    }
    const p = this.fire.group.position;
    scene.worldToLocal(this.pivot.getWorldPosition(p));
    p.y += 0.22 * this.size;
    const strength = 1 - THREE.MathUtils.smoothstep(seconds / this.burnTime, 0.28, 0.93);
    this.fire.strength = strength;
    this.fire.group.scale.setScalar(this.size * (0.32 + strength * 0.42));
    if (seconds >= this.puffAt) {
      this.puffAt = seconds + 0.08 + 0.16 * (1 - strength);
      smoke(p);
    }
  }

  putOut() {
    this.fire?.dispose();
    this.fire = undefined;
  }
}

/** Keep the moving parts with the skin that supports them, and preserve the pose at the hit. */
export function releaseParts(root: THREE.Group, model: MechModel, base: THREE.Vector3, yaw: number,
  side: number, forward: number, floor: number): WreckPiece[] {
  if (model.dino) return [];
  if (model.copter) {
    const level = model.copter.tilt.quaternion.clone().invert();
    return splitHunter(model, Math.random() < 0.6).map(({ part, side: sign }) => {
      const velocity = new THREE.Vector3(sign * (2.1 + Math.random() * 1.8) - side * 1.6,
        1.1 + Math.random() * 2, forward * 2.6 + (sign ? Math.random() * 2 - 1 : -2.7));
      const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(
        sign ? 0.04 : 0.14, sign * (0.22 + 0.55 * Math.random()), sign ? -sign * 0.08 : side * 0.54, 'YXZ'));
      return new WreckPiece(part, root, base, yaw, velocity, turn.multiply(level), floor);
    });
  }
  const tank = !!model.tracks;
  const sign = Math.abs(side) > 0.25 ? -Math.sign(side) : Math.random() < 0.5 ? -1 : 1;
  const pair = model.pods.length === 2 && Math.random() < 0.5 ? model.pods : model.arms;
  const part = tank ? model.cabin : pair[sign > 0 ? 0 : 1];
  if (!part) return [];
  const width = model.root.userData.width ?? 4;
  const across = tank ? 2.6 + Math.sqrt(width) * 2.55 : 2.65;
  const velocity = new THREE.Vector3(sign * (across + Math.random()), tank ? 4.3 : 1.6, forward * 1.8 + Math.random() - 0.5);
  const turn = new THREE.Euler(0.15 * forward, 0, -sign * (0.65 + Math.random() * 0.68));
  return [new WreckPiece(part, root, base, yaw, velocity, turn, floor)];
}
