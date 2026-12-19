import * as THREE from 'three';
import { outlineMiddle } from './outlineMiddle';

/**
 * A car's card, the same wherever it is shown (the menu, a showroom, the album, a new car's card):
 * how the car is framed on it, the floor it stands on and its shadow, over the card's own tone.
 * The car turns about the middle of its outline; the camera looks down on it from `elevation`.
 */

/** the logical height of a card's picture: the floor is painted to it, whatever its pixels */
export const CARD_H = 400;

/** Where the car came out on the card, in card units. */
export interface Shot {
  w: number; h: number;
  /** units a metre across the card */
  ppm: number;
  /** the camera's elevation: ground depth shows by sin, height by cos */
  sinE: number; cosE: number;
  /** the nearest and the farthest ground under the car */
  frontY: number; backY: number;
}

export type View = { x: number; y: number; w: number; h: number };
export type Pan = { x: number; y: number };

export interface CarFit {
  reach: number; projectedHeight: number; lift: number; height: number; y: number;
  /** the outline's vertices (a sample) about its middle */
  points: Float32Array;
  /** the footprint about the middle, its floor below it */
  foot: { minX: number; maxX: number; minZ: number; maxZ: number; floor: number };
}

/** Measures a car and sets it about its outline's middle (moves it across, never up). */
export function measureCar(m: THREE.Object3D, rise: number, level: number): CarFit {
  m.updateMatrixWorld(true);
  const box = new THREE.Box3();
  m.traverseVisible(part => { if (part instanceof THREE.Mesh) box.expandByObject(part); });
  const mid = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const point = new THREE.Vector3();
  // It turns about the middle of its outline seen from above, not of its box: a jet's long thin
  // nose drew the box's middle two metres ahead of the wings, and it swung round its nose root.
  // Along its length only: across, a vehicle is its own mirror, so the box's middle is it.
  mid.z = outlineMiddle(m, mid.z);
  let reach = 0, top = -Infinity, bottom = Infinity;
  const sample: number[] = [];
  let total = 0;
  m.traverseVisible(part => { if (part instanceof THREE.Mesh) total += part.geometry.getAttribute('position')?.count ?? 0; });
  // some 30 000 vertices are enough for an outline
  const stride = Math.max(1, Math.ceil(total / 30000));
  m.traverseVisible(part => {
    if (!(part instanceof THREE.Mesh)) return;
    if (part instanceof THREE.InstancedMesh || part instanceof THREE.SkinnedMesh) {
      const bounds = new THREE.Box3().setFromObject(part);
      const x = Math.max(Math.abs(bounds.min.x - mid.x), Math.abs(bounds.max.x - mid.x));
      const z = Math.max(Math.abs(bounds.min.z - mid.z), Math.abs(bounds.max.z - mid.z));
      const radius = Math.hypot(x, z);
      reach = Math.max(reach, radius);
      top = Math.max(top, (bounds.max.y - mid.y) * level + radius * rise);
      bottom = Math.min(bottom, (bounds.min.y - mid.y) * level - radius * rise);
      for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
        sample.push(x - mid.x, y - mid.y, z - mid.z);
      }
      return;
    }
    const vertices = part.geometry.getAttribute('position');
    if (!vertices) return;
    for (let i = 0; i < vertices.count; i++) {
      part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld).sub(mid);
      const radius = Math.hypot(point.x, point.z);
      reach = Math.max(reach, radius);
      top = Math.max(top, point.y * level + radius * rise);
      bottom = Math.min(bottom, point.y * level - radius * rise);
      if (i % stride === 0) sample.push(point.x, point.y, point.z);
    }
  });
  m.position.x -= mid.x;
  m.position.z -= mid.z;
  reach ||= Math.max(0.1, Math.hypot(size.x, size.z) / 2);
  if (!Number.isFinite(top)) { top = size.y / 2; bottom = -size.y / 2; }
  const empty = box.isEmpty();
  return {
    reach, projectedHeight: (top - bottom) / 2, lift: (top + bottom) / 2, height: size.y, y: mid.y, points: new Float32Array(sample),
    foot: empty ? { minX: -1, maxX: 1, minZ: -1, maxZ: 1, floor: -0.5 }
      : { minX: box.min.x - mid.x, maxX: box.max.x - mid.x, minZ: box.min.z - mid.z, maxZ: box.max.z - mid.z, floor: box.min.y - mid.y },
  };
}

/** The outline's middle and half sizes on the camera's plane, for the car turned by `turn`. */
export function viewOf(fit: CarFit, turn: number, rise: number, level: number, rideLift = 0): View {
  const points = fit.points;
  if (!points.length) return { x: 0, y: fit.lift, w: fit.reach, h: fit.projectedHeight };
  const c = Math.cos(turn), s = Math.sin(turn);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2];
    const across = x * c + z * s, toward = -x * s + z * c;
    const up = y * level - toward * rise;
    if (across < minX) minX = across;
    if (across > maxX) maxX = across;
    if (up < minY) minY = up;
    if (up > maxY) maxY = up;
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 + rideLift, w: (maxX - minX) / 2, h: (maxY - minY) / 2 };
}

/**
 * The camera's bounds for a car: as the menu always framed it, some room above and below and a
 * little at the sides; `zoom` under 1 brings it closer, `pan` moves it about the card (fractions
 * of the card's width and height, + right and up).
 */
export function cardFrame(view: View, aspect: number, zoom: number, pan: Pan = { x: 0, y: 0 }) {
  const half = Math.max(view.h / 0.86, view.w / (aspect * 0.94 * 0.94)) * zoom;
  const left = view.x - half * aspect - pan.x * half * aspect * 2;
  const bottom = view.y - half - pan.y * half * 2;
  return { left, right: left + half * aspect * 2, bottom, top: bottom + half * 2 };
}
export type Bounds = ReturnType<typeof cardFrame>;

/** how far a card's car may be moved off its middle, each way */
export const PAN_LIMIT = { x: 0.15, y: 0.12 };
export const clampPan = (pan: Pan): Pan => ({
  x: Math.max(-PAN_LIMIT.x, Math.min(PAN_LIMIT.x, pan.x)),
  y: Math.max(-PAN_LIMIT.y, Math.min(PAN_LIMIT.y, pan.y)),
});

/** Where the car came out on a card `CARD_H` high and `CARD_H * aspect` wide: for its floor. */
export function cardShot(fit: CarFit, turn: number, elevation: number, b: Bounds, aspect: number): Shot {
  const w = CARD_H * aspect, h = CARD_H;
  const rise = Math.sin(elevation), level = Math.cos(elevation);
  const py = (y: number) => (b.top - y) / (b.top - b.bottom) * h;
  const c = Math.cos(turn), s = Math.sin(turn);
  let frontY = -Infinity, backY = Infinity;
  const f = fit.foot;
  for (const x of [f.minX, f.maxX]) for (const z of [f.minZ, f.maxZ]) {
    const toward = -x * s + z * c;
    const y = py(f.floor * level - toward * rise);
    frontY = Math.max(frontY, y);
    backY = Math.min(backY, y);
  }
  return { w, h, ppm: h / (b.top - b.bottom), sinE: rise, cosE: level, frontY, backY };
}

/** The lights, the shadow-taking ground and the soft dark under the car, in a card's scene. */
export interface CardStage {
  hemi: THREE.HemisphereLight; key: THREE.DirectionalLight; rim: THREE.DirectionalLight;
  ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
  blob: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  dispose(): void;
}

export function cardStage(scene: THREE.Scene, renderer: THREE.WebGLRenderer): CardStage {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const hemi = new THREE.HemisphereLight(0xffffff, 0x6a6558, 1.9);
  const key = new THREE.DirectionalLight(0xffffff, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 4;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  const rim = new THREE.DirectionalLight(0xdfe8ff, 1.2);
  scene.add(hemi, key, key.target, rim);
  // the ground takes only the shadow: the floor under it is painted
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.4 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const soft = document.createElement('canvas');
  soft.width = soft.height = 64;
  const c = soft.getContext('2d')!;
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(0,0,0,1)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.6)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(soft), transparent: true, opacity: 0.5, depthWrite: false, color: 0x000000,
  }));
  blob.rotation.x = -Math.PI / 2;
  blob.renderOrder = -1;
  return {
    hemi, key, rim, ground, blob,
    dispose() {
      ground.geometry.dispose();
      ground.material.dispose();
      blob.geometry.dispose();
      blob.material.map?.dispose();
      blob.material.dispose();
    },
  };
}

/**
 * Lights a car as the card always lit it and lays its ground: `pivot` is what turns (the blob goes
 * into it), the car's middle at (0, fit.y, 0).
 */
export function setCardStage(st: CardStage, fit: CarFit, pivot: THREE.Object3D, renderer: THREE.WebGLRenderer) {
  renderer.toneMappingExposure = 1.05;
  st.hemi.color.set(0xffffff);
  st.hemi.groundColor.set(0x6a6558);
  st.hemi.intensity = 1.8;
  st.key.color.set(0xffffff);
  st.key.intensity = 3.2;
  const mid = new THREE.Vector3(0, fit.y, 0);
  const reach = Math.max(1, fit.reach * 2);
  const towards = new THREE.Vector3(3.2, 5.5, 4).normalize();
  st.key.position.copy(mid).addScaledVector(towards, reach * 2);
  st.key.target.position.copy(mid);
  st.key.target.updateMatrixWorld();
  const sc = st.key.shadow.camera;
  sc.left = sc.bottom = -reach;
  sc.right = sc.top = reach;
  sc.near = 0.1;
  sc.far = reach * 5;
  sc.updateProjectionMatrix();
  // soft rim: a light lacquer catch without a hard glare
  st.rim.color.set(0xdfe8ff);
  st.rim.intensity = 1.2;
  st.rim.position.copy(mid).add(new THREE.Vector3(-4, 3, -2.5));
  const f = fit.foot;
  st.ground.material.opacity = 0.32;
  st.ground.position.set(0, fit.y + f.floor + 0.002, 0);
  st.ground.scale.setScalar(reach * 8);
  if (st.blob.parent !== pivot) pivot.add(st.blob);
  st.blob.position.set((f.minX + f.maxX) / 2, fit.y + f.floor + 0.004, (f.minZ + f.maxZ) / 2);
  st.blob.scale.set((f.maxX - f.minX) * 1.25, (f.maxZ - f.minZ) * 1.35, 1);
}

/** Every mesh of a car throws its shadow on the card's ground. */
export function castShadows(model: THREE.Object3D) {
  model.traverse(part => { if (part instanceof THREE.Mesh) part.castShadow = true; });
}

/**
 * Paints the floor on a 2D canvas of any pixel size, over the card's tone: lighter where it meets
 * the tone a little behind the car, a touch darker toward the card's foot.
 */
export function paintFloor(canvas: HTMLCanvasElement, shot: Shot) {
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const k = canvas.height / CARD_H;
  const { h } = shot;
  const top = Math.max(h * 0.3, Math.min(shot.backY, shot.frontY) - 1.6 * shot.sinE * shot.ppm - 6);
  const soft = 14;
  const g = ctx.createLinearGradient(0, (top - soft) * k, 0, h * k);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(Math.min(0.5, soft * 2 / (h - top + soft)), 'rgba(255,255,255,0.3)');
  g.addColorStop(1, 'rgba(30,24,18,0.2)');
  ctx.fillStyle = g;
  ctx.fillRect(0, (top - soft) * k, canvas.width, canvas.height);
}
