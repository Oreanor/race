import * as THREE from 'three';
import { wheelGeometry, wheelMaterials } from './wheel/wheelModel.ts';
import { defaultWheelStyle, type Finish, type WheelStyle } from './wheel/wheelStyle.ts';

/**
 * How a car stands on its wheels, as the showroom sets it. `ride`: how high the body sits, in
 * metres from the factory height (negative lowers); the wheels stay on the floor and the body
 * (and all else in the copy) goes down or up, their mounts the other way by as much. `track`:
 * how far each wheel moves out from the factory place (negative: in, under the wing).
 */
export type Stance = { ride: number; track: number; rim?: string; tint?: string };

/** The wheels the showroom offers: the rim's shape, the colours left as they were. */
export const RIMS = {
  five: { kind: 'spokes', count: 5, spoke: 0.56, taper: 0.4, rim: 0.68, hub: 0.28, lugs: 5, inset: 0.15, dish: 0, cone: 0.02 },
  ten: { kind: 'spokes', count: 10, spoke: 0.3, taper: 0.3, rim: 0.68, hub: 0.28, lugs: 0, inset: 0.16, dish: 0, cone: 0.02 },
  split: { kind: 'split', count: 5, spoke: 0.5, taper: 0.3, rim: 0.7, hub: 0.26, lugs: 5, inset: 0.14, dish: 0, cone: 0.02 },
  mesh: { kind: 'mesh', count: 22, spoke: 0.62, taper: 0.3, rim: 0.8, hub: 0.24, lugs: 0, inset: 0.16, dish: 0.12, cone: 0.02 },
  wire: { kind: 'wire', count: 20, spoke: 0.5, taper: 0.3, rim: 0.62, hub: 0.44, lugs: 0, inset: 0.1, dish: 0, cone: 0.06 },
  steel: { kind: 'disc', count: 8, spoke: 0.2, taper: 0, rim: 0.68, hub: 0.34, lugs: 5, inset: 0.12, dish: 0, cone: 0.02 },
  slots: { kind: 'slots', count: 6, spoke: 0.4, taper: 0, rim: 0.68, hub: 0.3, lugs: 4, inset: 0.14, dish: 0, cone: 0.02 },
  cap: { kind: 'cap', count: 5, spoke: 0.5, taper: 0, rim: 0.64, hub: 0.92, lugs: 0, inset: 0.08, dish: 0, cone: 0.02 },
} satisfies Record<string, Partial<WheelStyle>>;

/** The colours a rim can be. Only its main part takes it; a lip and a centre cap stay its own. */
export const TINTS = {
  chrome: { color: '#d4d7da', finish: 'chrome' },
  steel: { color: '#9da3a8', finish: 'satin' },
  gold: { color: '#c9a443', finish: 'polished' },
  white: { color: '#eeeeea', finish: 'paint' },
  black: { color: '#1c1c1b', finish: 'paint' },
} satisfies Record<string, { color: string; finish: Finish }>;

/** A wheel's style with the showroom's picks on it. */
export function restyle(own: WheelStyle, rim?: string, tint?: string): WheelStyle {
  let style = own;
  const shape = rim && rim in RIMS ? RIMS[rim as keyof typeof RIMS] : undefined;
  // a lorry's or a tractor's own wheels have no other shape to take
  if (shape && own.kind !== 'tractor' && own.kind !== 'truck') style = { ...style, ...shape };
  const colour = tint && tint in TINTS ? TINTS[tint as keyof typeof TINTS] : undefined;
  // the main part: of a hubcap wheel the cap that covers it, of the rest the disc or the spokes
  if (colour) style = style.kind === 'cap'
    ? { ...style, cap: colour.color, capFinish: colour.finish }
    : { ...style, metal: colour.color, finish: colour.finish };
  return style;
}

/** Wheels built in a style, shared by every copy that wears it: a handful at most. */
const builtWheels = new Map<string, THREE.BufferGeometry>();
function wheelIn(style: WheelStyle, width: number, front: boolean) {
  const key = JSON.stringify(style) + width + front;
  let geometry = builtWheels.get(key);
  if (!geometry) builtWheels.set(key, geometry = wheelGeometry(style, width, front));
  return geometry;
}
export type StanceRange = {
  ride: { low: number; high: number };
  track: { low: number; high: number };
  /** whether these wheels can take another shape (a lorry's cannot) */
  rims: boolean;
  /** the front wheels' own style, for the showroom's pictures of the rims */
  own: WheelStyle;
  set(stance: Stance): void;
};

const RIDE_UP = 0.14;
/** a couple of centimetres stay under the lowest point of the body */
const LEFT_UNDER = 0.015;
const TRACK_IN = 0.14;
const TRACK_OUT = 0.06;
const stances = new WeakMap<THREE.Object3D, StanceRange>();

/** The stance of a loaded car copy (loadCar's root); undefined if it has no turning wheels. */
export function carStance(root: THREE.Object3D): StanceRange | undefined {
  const known = stances.get(root);
  if (known) return known;
  // a wheel's turning part sits in a steering group, in its mount on the body
  const mounts: { mount: THREE.Object3D; side: number }[] = [];
  root.traverse((node) => {
    const mount = node.userData.wheel && node.parent?.parent;
    if (mount && !mounts.some(m => m.mount === mount)) mounts.push({ mount, side: node.userData.wheel.side });
  });
  if (!mounts.length) return;
  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const inMount = (node: THREE.Object3D) => mounts.some(({ mount }) => node === mount || isInside(node, mount));
  const box = new THREE.Box3(), part = new THREE.Box3(), wheels = new THREE.Box3();
  root.traverseVisible((node) => {
    if (!(node instanceof THREE.Mesh) || !node.geometry) return;
    node.geometry.boundingBox ?? node.geometry.computeBoundingBox();
    part.copy(node.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, node.matrixWorld));
    (inMount(node) ? wheels : box).union(part);
  });
  if (box.isEmpty() || wheels.isEmpty()) return;
  const clearance = box.min.y - wheels.min.y;
  // how far across the root a metre of a mount's own space reaches
  const scales = mounts.map(({ mount }) => {
    const scale = new THREE.Vector3();
    new THREE.Matrix4().multiplyMatrices(toRoot, mount.parent!.matrixWorld).decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    return scale.y || 1;
  });
  // the wheels as they came, and what they are built in now
  const wheelMeshes: { mesh: THREE.Mesh; own: WheelStyle; geometry: THREE.BufferGeometry; shape: { width: number; front: boolean } }[] = [];
  // (a spare on the body among them: it takes the rims, and goes up and down with the body)
  root.traverse((node) => {
    if (node instanceof THREE.Mesh && node.userData.wheelStyle && node.userData.wheelShape) {
      wheelMeshes.push({ mesh: node, own: node.userData.wheelStyle, geometry: node.geometry, shape: node.userData.wheelShape });
    }
  });
  let worn = '';
  let made: THREE.Material[] | null = null;
  const wear = (rim?: string, tint?: string) => {
    if (worn === (rim ?? '') + '|' + (tint ?? '') || !wheelMeshes.length) return;
    worn = (rim ?? '') + '|' + (tint ?? '');
    // one set of materials for all the copy's wheels, as ownWheelMaterials gives them
    const sets = new Map<string, THREE.Material[]>();
    const old = made;
    made = null;
    for (const wheel of wheelMeshes) {
      const style = restyle(wheel.own, rim, tint);
      wheel.mesh.userData.wheelStyle = style;
      if (style === wheel.own) {
        wheel.mesh.geometry = wheel.geometry;
      } else {
        wheel.mesh.geometry = wheelIn(style, wheel.shape.width, wheel.shape.front);
      }
      const key = JSON.stringify([style.finish, style.lip ? style.lipFinish : style.finish, style.capFinish]);
      let set = sets.get(key);
      if (!set) sets.set(key, set = wheelMaterials(style));
      wheel.mesh.material = set;
    }
    made = [...sets.values()].flat();
    old?.forEach(material => material.dispose());
  };
  const parts = [...root.children];
  const height = new Map([...parts, ...mounts.map(m => m.mount)].map(node => [node, node.position.y]));
  const across = mounts.map(({ mount }) => mount.position.z);
  const clamp = (n: number, { low, high }: { low: number; high: number }) => Math.max(low, Math.min(high, n));
  const range: StanceRange = {
    ride: { low: -Math.max(0, clearance - LEFT_UNDER), high: RIDE_UP },
    track: { low: -TRACK_IN, high: TRACK_OUT },
    own: wheelMeshes[0]?.own ?? defaultWheelStyle,
    rims: wheelMeshes.some(({ own }) => own.kind !== 'tractor' && own.kind !== 'truck'),
    set(stance) {
      wear(stance.rim, stance.tint);
      const y = clamp(stance.ride, range.ride), out = clamp(stance.track, range.track);
      for (const node of parts) node.position.y = height.get(node)! + y;
      mounts.forEach(({ mount, side }, k) => {
        mount.position.y = height.get(mount)! - y / scales[k];
        // a wheel's outer face looks to its side
        mount.position.z = across[k] + side * out / scales[k];
      });
    },
  };
  stances.set(root, range);
  return range;
}

function isInside(node: THREE.Object3D, holder: THREE.Object3D) {
  for (let up = node.parent; up; up = up.parent) if (up === holder) return true;
  return false;
}
