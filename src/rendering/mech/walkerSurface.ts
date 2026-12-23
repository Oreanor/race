import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MOVING_SHADOW_LAYER } from '../../world3d/map/sunShadow.ts';

type Panel = THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>;
type Layout = { geometry: THREE.BufferGeometry; panels: PanelKey[]; users: number };
type PanelKey = { geometry: THREE.BufferGeometry; stretch: number };
const layouts = new Set<Layout>();

/** One indexed surface per sculpture, ordered by finish. Each vertex belongs
 * entirely to one joint. Bake the fixed leg stretch into the normals too. */
function acquire(panels: Panel[]) {
  for (const layout of layouts) {
    if (layout.panels.length === panels.length && layout.panels.every((p, i) =>
      p.geometry === panels[i].geometry && p.stretch === panels[i].scale.y)) {
      layout.users++;
      return layout;
    }
  }
  const spans: { start: number; count: number }[][] = [];
  let offset = 0;
  const parts = panels.map((panel, joint) => {
    const g = panel.geometry.clone();
    if (panel.scale.y !== 1) g.scale(1, panel.scale.y, 1);
    const n = g.getAttribute('position').count;
    const bones = new Uint8Array(n * 4), weights = new Uint8Array(n * 4);
    for (let i = 0; i < bones.length; i += 4) {
      bones[i] = joint;
      weights[i] = 255;
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4, true));
    for (const { materialIndex = 0, start, count } of g.groups) {
      (spans[materialIndex] ??= []).push({ start: offset + start, count });
    }
    offset += g.index!.count;
    return g;
  });
  const geometry = mergeGeometries(parts)!;
  const index = geometry.index!.array, original = index.slice();
  let end = 0;
  spans.forEach((blocks, material) => {
    const first = end;
    for (const { start, count } of blocks) {
      index.set(original.subarray(start, start + count), end);
      end += count;
    }
    geometry.addGroup(first, end - first, material);
  });
  const layout = { geometry, users: 1, panels: panels.map(p => ({ geometry: p.geometry, stretch: p.scale.y })) };
  layouts.add(layout);
  return layout;
}

/**
 * Draw the articulated sculpture in two or three calls. The original joints
 * still drive shadows, bounds and gameplay. The scene updates this sibling
 * after the vehicle, so only visible models need to upload a pose.
 */
export class WalkerSurface extends THREE.SkinnedMesh<THREE.BufferGeometry, THREE.Material[]> {
  private readonly inverse = new THREE.Matrix4();
  private readonly model: THREE.Group;
  private readonly panels: Panel[];
  private readonly layout: Layout;

  static create(root: THREE.Group) {
    const panels: Panel[] = [];
    root.traverse(part => {
      if (part instanceof THREE.Mesh && part.userData.shared && !part.userData.weapon && Array.isArray(part.material)) {
        panels.push(part as Panel);
      }
    });
    if (!panels.length || panels.length > 256 || panels.some(p => p.material !== panels[0].material ||
      !p.geometry.index || !p.geometry.groups.length || p.position.lengthSq() || p.quaternion.w !== 1 ||
      p.scale.x !== 1 || p.scale.z !== 1 || p.layers.mask !== 1)) return null;
    return new WalkerSurface(root, panels, acquire(panels));
  }

  private constructor(model: THREE.Group, panels: Panel[], layout: Layout) {
    super(layout.geometry, panels[0].material);
    this.model = model;
    this.panels = panels;
    this.layout = layout;
    this.frustumCulled = false;
    // The vehicle layer culls the complete rig. Use its origin for depth
    // sorting instead of asking Three to skin every vertex on the CPU.
    this.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0);
    this.bindMode = THREE.DetachedBindMode;
    this.bind(new THREE.Skeleton(panels.map(() => new THREE.Bone())), new THREE.Matrix4());
    // The moving sun camera renders the original hierarchy with depth
    // materials, while the player camera sees just the grouped surface.
    for (const panel of panels) panel.layers.set(MOVING_SHADOW_LAYER);
  }

  override updateMatrixWorld() {
    if (!this.visible) return;
    // Keep the poses in model metres. Rounding world Mercator coordinates
    // to the bone texture's float32 precision would make the joints jitter.
    this.matrixWorld.copy(this.model.matrixWorld);
    this.inverse.copy(this.matrixWorld).invert();
    for (let i = 0; i < this.panels.length; i++) {
      this.skeleton.bones[i].matrixWorld.multiplyMatrices(this.inverse, this.panels[i].parent!.matrixWorld);
    }
  }

  release() {
    this.removeFromParent();
    for (const panel of this.panels) panel.layers.set(0);
    this.skeleton.dispose();
    if (--this.layout.users === 0) {
      this.geometry.dispose();
      layouts.delete(this.layout);
    }
  }
}
