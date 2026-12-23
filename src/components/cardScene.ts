import * as THREE from 'three';
import { outlineMiddle } from './outlineMiddle.ts';
import { cardPlace, SCENERY_DISTANCE } from './cardPlace.ts';
import { cardFire } from './cardFire.ts';

export type View = { x: number; y: number; w: number; h: number };
export type Pan = { x: number; y: number };

export interface CarFit {
  reach: number; height: number; y: number; distance: number;
  /** the outline's vertices (a sample) about its middle */
  points: Float32Array;
  /** the footprint about the middle, its floor below it */
  foot: { minX: number; maxX: number; minZ: number; maxZ: number; floor: number };
}

/** Measures a car and sets it about its outline's middle (moves it across, never up). */
export function measureCar(m: THREE.Object3D): CarFit {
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
  // A rotated shin's bounding box can reach below the sole. Measure the floor
  // from the same vertices as the silhouette, before sampling it.
  let reach = 0, floor = Infinity;
  const sample: number[] = [];
  let total = 0;
  m.traverseVisible(part => { if (part instanceof THREE.Mesh) total += part.geometry.getAttribute('position')?.count ?? 0; });
  // some 30 000 vertices are enough for an outline
  const stride = Math.max(1, Math.ceil(total / 30000));
  m.traverseVisible(part => {
    if (!(part instanceof THREE.Mesh)) return;
    if (part instanceof THREE.InstancedMesh || part instanceof THREE.SkinnedMesh) {
      const bounds = new THREE.Box3().setFromObject(part);
      floor = Math.min(floor, bounds.min.y - mid.y);
      const x = Math.max(Math.abs(bounds.min.x - mid.x), Math.abs(bounds.max.x - mid.x));
      const z = Math.max(Math.abs(bounds.min.z - mid.z), Math.abs(bounds.max.z - mid.z));
      const radius = Math.hypot(x, z);
      reach = Math.max(reach, radius);
      for (const x of [bounds.min.x, bounds.max.x]) for (const y of [bounds.min.y, bounds.max.y]) for (const z of [bounds.min.z, bounds.max.z]) {
        sample.push(x - mid.x, y - mid.y, z - mid.z);
      }
      return;
    }
    const vertices = part.geometry.getAttribute('position');
    if (!vertices) return;
    for (let i = 0; i < vertices.count; i++) {
      part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld).sub(mid);
      floor = Math.min(floor, point.y);
      const radius = Math.hypot(point.x, point.z);
      reach = Math.max(reach, radius);
      if (i % stride === 0) sample.push(point.x, point.y, point.z);
    }
  });
  m.position.x -= mid.x;
  m.position.z -= mid.z;
  reach ||= Math.max(0.1, Math.hypot(size.x, size.z) / 2);
  if (!Number.isFinite(floor)) floor = box.min.y - mid.y;
  const empty = box.isEmpty();
  return {
    // The same lens for the car and its surroundings. Even a tall mech fits inside the orbit.
    reach, height: size.y, y: mid.y, distance: 2.85 * Math.max(reach, size.y * 0.75), points: new Float32Array(sample),
    foot: empty ? { minX: -1, maxX: 1, minZ: -1, maxZ: 1, floor: -0.5 }
      : { minX: box.min.x - mid.x, maxX: box.max.x - mid.x, minZ: box.min.z - mid.z, maxZ: box.max.z - mid.z, floor },
  };
}

/** The outline's middle and half sizes on the camera's plane, for the car turned by `turn`. */
export function viewOf(fit: CarFit, turn: number, elevation: number, ride = 0): View {
  const points = fit.points;
  if (!points.length) return { x: 0, y: 0, w: fit.reach, h: fit.height / 2 };
  const c = Math.cos(turn), s = Math.sin(turn);
  const rise = Math.sin(elevation), level = Math.cos(elevation);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i], y = points[i + 1], z = points[i + 2];
    const toward = -x * s + z * c;
    // Project onto the plane through the pivot. The nearer end of a long vehicle is larger.
    const magnification = fit.distance / (fit.distance - y * rise - toward * level);
    const across = (x * c + z * s) * magnification;
    const up = (y * level - toward * rise) * magnification;
    if (across < minX) minX = across;
    if (across > maxX) maxX = across;
    if (up < minY) minY = up;
    if (up > maxY) maxY = up;
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY + ride * level) / 2, w: (maxX - minX) / 2, h: (maxY - minY) / 2 };
}

/**
 * The camera's bounds for a car: as the menu always framed it, some room above and below and a
 * little at the sides; `zoom` under 1 brings it closer, `pan` moves it about the card (fractions
 * of the card's width and height, + right and up).
 */
export function cardFrame(view: View, aspect: number, zoom: number, pan: Pan = { x: 0, y: 0 }) {
  const half = Math.max(view.h / 0.76, view.w / (aspect * 0.84)) * zoom;
  const left = view.x - half * aspect - pan.x * half * aspect * 2;
  // Leave a little more room for the skyline than the road in front of the wheels.
  const bottom = view.y - half * 0.88 - pan.y * half * 2;
  return { left, right: left + half * aspect * 2, bottom, top: bottom + half * 2 };
}
export type Bounds = ReturnType<typeof cardFrame>;

/** how far a card's car may be moved off its middle, each way */
export const PAN_LIMIT = { x: 0.15, y: 0.12 };
export const clampPan = (pan: Pan): Pan => ({
  x: Math.max(-PAN_LIMIT.x, Math.min(PAN_LIMIT.x, pan.x)),
  y: Math.max(-PAN_LIMIT.y, Math.min(PAN_LIMIT.y, pan.y)),
});

/** Off-axis framing keeps the pivot and floor in the same place when panning or zooming. */
export function frameCamera(camera: THREE.PerspectiveCamera, fit: CarFit, elevation: number, b: Bounds) {
  const d = fit.distance;
  const w = b.right - b.left, h = b.top - b.bottom;
  camera.near = Math.min(0.1, d / 100);
  camera.far = Math.max(150, d * 3);
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(h / (2 * d)));
  camera.setViewOffset(w, h, b.left + w / 2, h / 2 - b.top, w, h);
  camera.position.set(0, fit.y + Math.sin(elevation) * d, Math.cos(elevation) * d);
  camera.lookAt(0, fit.y, 0);
}

/** The lights, the shadow-taking ground and the soft dark under the car, in a card's scene. */
export interface CardStage {
  hemi: THREE.HemisphereLight; key: THREE.DirectionalLight; rim: THREE.DirectionalLight;
  ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
  blob: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  place?: ReturnType<typeof cardPlace>;
  fire?: ReturnType<typeof cardFire>;
  scenery: THREE.WebGLRenderTarget;
  lens: THREE.PerspectiveCamera;
  angle?: number;
  cameraY?: number;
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
  // the ground takes only the shadow: the street itself is in the background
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
  // A soft background like the printed cards. It only needs another exposure when the
  // scenery or camera moves, even while the player turns the wheels or changes the paint.
  const scenery = new THREE.WebGLRenderTarget(1, 1, { colorSpace: THREE.SRGBColorSpace, samples: 4 });
  scene.background = scenery.texture;
  return {
    hemi, key, rim, ground, blob, scenery, lens: new THREE.PerspectiveCamera(),
    dispose() {
      this.place?.dispose();
      this.fire?.dispose();
      scenery.dispose();
      key.shadow.dispose();
      ground.geometry.dispose();
      ground.material.dispose();
      blob.geometry.dispose();
      blob.material.map?.dispose();
      blob.material.dispose();
    },
  };
}

/** Change locations only when changing cards. The car's pivot also carries its contact shadow. */
export function setCardStage(st: CardStage, fit: CarFit, pivot: THREE.Object3D, id: string) {
  st.place?.dispose();
  st.place = cardPlace(id);
  st.fire?.dispose();
  const { night, sunset } = st.place;
  st.fire = night ? cardFire(pivot, fit.distance / 2.85) : undefined;
  st.angle = undefined;
  st.hemi.color.set(night ? 0x7394df : sunset ? 0xffefe3 : 0xffffff);
  st.hemi.groundColor.set(night ? 0x291e34 : 0x6a6558);
  st.key.color.set(night ? 0x88bbff : sunset ? 0xffd5a4 : 0xfff5e7);
  st.rim.color.set(night ? 0xff562e : 0xdfe8ff);
  st.rim.intensity = night ? 3.8 : 1.2;
  st.key.target.position.set(0, fit.y, 0);
  st.key.target.updateMatrixWorld();
  const reach = Math.max(1, fit.reach * 2, fit.height);
  const sc = st.key.shadow.camera;
  sc.left = sc.bottom = -reach;
  sc.right = sc.top = reach;
  sc.near = 0.1;
  sc.far = reach * 5;
  sc.updateProjectionMatrix();
  st.rim.position.set(-4, 3, -2.5);
  const f = fit.foot;
  st.ground.material.opacity = 0.32;
  st.ground.position.set(0, fit.y + f.floor + 0.002, 0);
  st.ground.scale.setScalar(reach * 8);
  if (st.blob.parent !== pivot) pivot.add(st.blob);
  st.blob.position.set((f.minX + f.maxX) / 2, fit.y + f.floor + 0.004, (f.minZ + f.maxZ) / 2);
  st.blob.scale.set((f.maxX - f.minX) * 1.25, (f.maxZ - f.minZ) * 1.35, 1);
}

type Program = { isReady: () => boolean; usedTimes: number };
/** a driver that never reports its programs ready must not leave the card without a picture */
const SHADERS_WAIT_MS = 20_000;

/**
 * The programs one drawing of `object` needs, asked for but not waited on. `scene` lights it; it
 * need not be in the scene yet.
 */
export function cardPrograms(renderer: THREE.WebGLRenderer, object: THREE.Object3D, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget | null = null) {
  const programs = new Set<Program>();
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  try {
    for (const material of renderer.compile(object, camera, scene)) {
      const { currentProgram } = renderer.properties.get(material) as { currentProgram?: Program };
      if (currentProgram) programs.add(currentProgram);
    }
  } finally {
    renderer.setRenderTarget(before);
  }
  return programs;
}

/**
 * Wait for programs without holding the page. Drawn straight away, a car's first frame stopped it
 * until the driver had linked all ten or so, one after another, half a second each on a laptop;
 * asked for ahead they link side by side on the driver's own threads.
 */
export async function programsReady(programs: Iterable<Program>, gone?: () => boolean) {
  const waiting = new Set(programs);
  const until = performance.now() + SHADERS_WAIT_MS;
  while (!gone?.() && performance.now() < until) {
    for (const program of waiting) if (program.isReady()) waiting.delete(program);
    if (!waiting.size) return;
    await new Promise(resolve => setTimeout(resolve, 10)); // also in a hidden tab, where no frame comes
  }
}

/** All a card's first frame links: its street, drawn into a target of its own, and what stands on it. */
export function cardSceneReady(st: CardStage, renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, gone?: () => boolean) {
  return programsReady([
    ...st.place ? cardPrograms(renderer, st.place.world, st.place.world, st.lens, st.scenery) : [],
    ...cardPrograms(renderer, scene, scene, camera),
  ], gone);
}

/** Every mesh of a car throws its shadow on the card's ground. */
export function castShadows(model: THREE.Object3D) {
  model.traverse(part => { if (part instanceof THREE.Mesh) part.castShadow = true; });
}

/** The scenery has its own metre scale, so the same street can frame a Beetle or a giant.
 * Both cameras look through exactly the same window and stand on the same ground plane. */
export function renderCard(st: CardStage, renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, fit: CarFit, angle: number, time?: number) {
  const { place, lens, scenery, key } = st;
  if (!place) return;
  const { width, height } = renderer.domElement;
  const w = Math.round(width * 0.66), h = Math.round(height * 0.66);
  if (st.angle !== angle || st.cameraY !== camera.position.y || !lens.projectionMatrix.equals(camera.projectionMatrix)
    || w !== scenery.width || h !== scenery.height) {
    scenery.setSize(w, h);
    lens.copy(camera);
    lens.position.y -= fit.y + fit.foot.floor;
    lens.position.multiplyScalar(SCENERY_DISTANCE / fit.distance);
    place.turn(angle, key.position, lens);
    key.position.multiplyScalar(Math.max(1, fit.reach * 2, fit.height) * 2).add(key.target.position);
    renderer.setRenderTarget(scenery);
    renderer.render(place.world, lens);
    renderer.setRenderTarget(null);
    st.angle = angle;
    st.cameraY = camera.position.y;
  }
  st.fire?.draw(time);
  renderer.render(scene, camera);
}
