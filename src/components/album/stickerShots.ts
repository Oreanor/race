import * as THREE from 'three';
import { loadCar, disposeObject } from '@/rendering/VehicleLayer';
import { applyBeaconPower } from '@/rendering/vehicleLayer/carModel';
import { garagePaint } from '@/rendering/vehicleLayer/garagePaint';
import { decalsByDefault } from '@/rendering/vehicleLayer/bodyPaint';
import { carStance } from '@/rendering/vehicleLayer/carStance';
import { loadCarDecals, loadCarInsignia, loadCarPaint, loadCarPose, loadCarStance } from '@/game/save';
import { pose } from '../CarPreview';
import { SERVICE_IDS, type Car } from '@/config/vehicle.config';

/**
 * The album's cards: each car of the garage photographed once, as it is painted now and as its
 * card in the menu shows it (the pose kept for it, or the card's own), on a clear background:
 * the card's tone shows through. One small WebGL context for all of them, let go when the album shuts.
 */

/** the card's picture: 1.65 wide to high */
const WIDTH = 660;
const HEIGHT = 400;

/** photos kept for the session: the car's id with its paint, so a repaint takes a new one */
const shots = new Map<string, Promise<string>>();

let studio: { renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.OrthographicCamera } | null = null;
let queue: Promise<unknown> = Promise.resolve();

function stage() {
  if (studio) return studio;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(WIDTH, HEIGHT, false);
  renderer.setClearColor(0, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6a6558, 1.9));
  const key = new THREE.DirectionalLight(0xffffff, 3.2);
  key.position.set(3.2, 5.5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xdfe8ff, 1.2);
  rim.position.set(-4, 3, -2.5);
  scene.add(rim);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  studio = { renderer, scene, camera };
  return studio;
}

/** Let the WebGL context go (the stickers already taken stay). */
export function closeStudio() {
  const s = studio;
  studio = null;
  if (!s) return;
  queue = queue.then(() => {
    s.renderer.dispose();
    s.renderer.forceContextLoss();
  });
}

function paintKey(car: Car) {
  const service = SERVICE_IDS.has(car.id);
  return [car.id, service ? '' : loadCarPaint(car.id) ?? '', loadCarDecals(car.id, decalsByDefault(car.path)) ? 1 : 0,
    service ? '' : loadCarInsignia(car.id) ?? '', JSON.stringify(loadCarStance(car.id)), JSON.stringify(look(car))].join('|');
}

function look(car: Car) {
  const kept = loadCarPose(car.id);
  return kept ? { turn: kept.turn, elevation: kept.elevation } : pose(car.id);
}

/** The sticker of a car as it is now: a picture's address (a blob), taken once per paint job. */
export function sticker(car: Car): Promise<string> {
  const key = paintKey(car);
  let shot = shots.get(key);
  if (!shot) {
    // one at a time: they share the one camera
    shot = queue.then(() => shoot(car));
    queue = shot.catch(() => undefined);
    shots.set(key, shot);
    shot.catch(() => shots.delete(key));
  }
  return shot;
}

async function shoot(car: Car): Promise<string> {
  const model = await loadCar(car);
  const { renderer, scene, camera } = stage();
  try {
    const paint = garagePaint(model);
    if (paint) {
      paint.color.set((SERVICE_IDS.has(car.id) ? undefined : loadCarPaint(car.id)) ?? paint.stock);
      paint.decals.value = loadCarDecals(car.id, decalsByDefault(car.path)) ? 1 : 0;
      paint.insignia?.set(loadCarInsignia(car.id));
    }
    carStance(model)?.set(loadCarStance(car.id));
    applyBeaconPower(model, false);
    const pivot = new THREE.Group();
    pivot.add(model);
    const { turn, elevation } = look(car);
    pivot.rotation.y = turn;
    scene.add(pivot);
    try {
      frame(pivot, camera, elevation);
      renderer.render(scene, camera);
      const blob = await new Promise<Blob | null>(resolve => renderer.domElement.toBlob(resolve, 'image/webp', 0.9));
      if (!blob) throw new Error('no sticker');
      return URL.createObjectURL(blob);
    } finally {
      scene.remove(pivot);
    }
  } finally {
    disposeObject(model);
  }
}

/** Points the camera at the model from the sticker's angle and fits its outline, not its box. */
function frame(root: THREE.Object3D, camera: THREE.OrthographicCamera, elevation: number) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverseVisible(part => { if (part instanceof THREE.Mesh) box.expandByObject(part); });
  const mid = box.getCenter(new THREE.Vector3());
  const reach = Math.max(1, box.getSize(new THREE.Vector3()).length());
  const away = new THREE.Vector3(0, Math.sin(elevation), Math.cos(elevation)).multiplyScalar(reach * 2);
  camera.position.copy(mid).add(away);
  camera.near = 0.1;
  camera.far = reach * 5;
  camera.lookAt(mid);
  camera.updateMatrixWorld(true);
  const view = camera.matrixWorldInverse;

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const point = new THREE.Vector3();
  const take = () => {
    point.applyMatrix4(view);
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.y > maxY) maxY = point.y;
  };
  let total = 0;
  root.traverseVisible(part => { if (part instanceof THREE.Mesh) total += part.geometry.getAttribute('position')?.count ?? 0; });
  const stride = Math.max(1, Math.ceil(total / 40000));
  root.traverseVisible(part => {
    if (!(part instanceof THREE.Mesh)) return;
    if (part instanceof THREE.InstancedMesh || part instanceof THREE.SkinnedMesh) {
      const b = new THREE.Box3().setFromObject(part);
      for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
        point.set(x, y, z);
        take();
      }
      return;
    }
    const vertices = part.geometry.getAttribute('position');
    if (!vertices) return;
    for (let i = 0; i < vertices.count; i += stride) {
      part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld);
      take();
    }
  });
  if (!Number.isFinite(minX)) { minX = -reach / 2; maxX = reach / 2; minY = -reach / 4; maxY = reach / 4; }
  const aspect = WIDTH / HEIGHT;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  // framed as the menu's preview frames it: some room above and below, a little at the sides
  const half = Math.max((maxY - minY) / 2 / 0.86, (maxX - minX) / 2 / (aspect * 0.94 * 0.94));
  camera.left = cx - half * aspect;
  camera.right = cx + half * aspect;
  camera.top = cy + half;
  camera.bottom = cy - half;
  camera.updateProjectionMatrix();
}
