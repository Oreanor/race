import * as THREE from 'three';
import { loadCar, disposeObject } from '@/rendering/VehicleLayer';
import { applyBeaconPower } from '@/rendering/vehicleLayer/carModel';
import { garagePaint } from '@/rendering/vehicleLayer/garagePaint';
import { setTones } from '@/rendering/vehicleLayer/savedTones';
import { decalsByDefault } from '@/rendering/vehicleLayer/bodyPaint';
import { carStance } from '@/rendering/vehicleLayer/carStance';
import { loadCarDecals, loadCarInsignia, loadCarPaint, loadCarPose, loadCarStance } from '@/game/save';
import { pose } from '../CarPreview';
import { SERVICE_IDS, type Car } from '@/config/vehicle.config';
import { lightOf, paintPlace, placeFor, type Shot } from './stickerPlaces';

/**
 * The album's cards: each car of the garage photographed once, as it is painted now and as its
 * card in the menu shows it (the pose kept for it, or the card's own), standing in its own place
 * (stickerPlaces): the place is painted behind, the car is lit for it and throws its shadow on
 * the ground. One small WebGL context for all of them, let go when the album shuts.
 */

/** the card's picture: 1.65 wide to high */
const WIDTH = 660;
const HEIGHT = 400;

/** photos kept for the session: the car's id with its paint, so a repaint takes a new one */
const shots = new Map<string, Promise<string>>();

interface Studio {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.OrthographicCamera;
  hemi: THREE.HemisphereLight; key: THREE.DirectionalLight; rim: THREE.DirectionalLight;
  ground: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
  blob: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  canvas: HTMLCanvasElement;
}

let studio: Studio | null = null;
let queue: Promise<unknown> = Promise.resolve();

function stage(): Studio {
  if (studio) return studio;
  const glCanvas = document.createElement('canvas');
  glCanvas.width = WIDTH;
  glCanvas.height = HEIGHT;
  const renderer = new THREE.WebGLRenderer({ canvas: glCanvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(WIDTH, HEIGHT, false);
  renderer.setClearColor(0, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xffffff, 0x6a6558, 1.9);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(0xffffff, 3.2);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.radius = 4;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xdfe8ff, 1.2);
  scene.add(rim);
  // the ground takes only the shadow: the place under it is painted
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.4 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  // the soft dark where the car meets the ground, whatever the sun does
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
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  studio = { renderer, scene, camera, hemi, key, rim, ground, blob, canvas };
  return studio;
}

/** Let the WebGL context go (the stickers already taken stay). */
export function closeStudio() {
  const s = studio;
  studio = null;
  if (!s) return;
  queue = queue.then(() => {
    s.ground.geometry.dispose();
    s.ground.material.dispose();
    s.blob.geometry.dispose();
    s.blob.material.map?.dispose();
    s.blob.material.dispose();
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

function meshBox(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  root.traverseVisible(part => { if (part instanceof THREE.Mesh) box.expandByObject(part); });
  return box;
}

async function shoot(car: Car): Promise<string> {
  const model = await loadCar(car);
  const st = stage();
  const { renderer, scene, camera, hemi, key, rim, ground, blob } = st;
  try {
    const paint = garagePaint(model);
    if (paint) {
      paint.color.set((SERVICE_IDS.has(car.id) ? undefined : loadCarPaint(car.id)) ?? paint.stock);
      paint.decals.value = loadCarDecals(car.id, decalsByDefault(car.path)) ? 1 : 0;
      paint.insignia?.set(loadCarInsignia(car.id));
      setTones(paint, car.id);
    }
    carStance(model)?.set(loadCarStance(car.id));
    applyBeaconPower(model, false);
    model.traverse(part => { if (part instanceof THREE.Mesh) part.castShadow = true; });
    const pivot = new THREE.Group();
    pivot.add(model);
    // the footprint in the car's own frame, before it is turned
    const own = meshBox(pivot);
    const { turn, elevation } = look(car);
    pivot.rotation.y = turn;
    scene.add(pivot);
    try {
      const outline = frame(pivot, camera, elevation);
      pivot.add(blob);
      const floor = own.min.y;
      const size = own.getSize(new THREE.Vector3());
      blob.position.set((own.min.x + own.max.x) / 2, floor + 0.004, (own.min.z + own.max.z) / 2);
      blob.scale.set(size.x * 1.25, size.z * 1.35, 1);
      const reach = Math.max(1, size.length());
      const mid = meshBox(model).getCenter(new THREE.Vector3());
      ground.position.set(mid.x, floor + 0.002, mid.z);
      ground.scale.setScalar(reach * 8);

      const place = placeFor(car);
      const light = lightOf(place);
      renderer.toneMappingExposure = light.exposure;
      hemi.color.set(light.sky);
      hemi.groundColor.set(light.ground);
      hemi.intensity = light.hemi;
      key.color.set(light.key);
      key.intensity = light.keyI;
      const towards = new THREE.Vector3(Math.sin(light.keyAz) * Math.cos(light.keyEl), Math.sin(light.keyEl), Math.cos(light.keyAz) * Math.cos(light.keyEl));
      key.position.copy(mid).addScaledVector(towards, reach * 2);
      key.target.position.copy(mid);
      key.target.updateMatrixWorld();
      const sc = key.shadow.camera;
      sc.left = sc.bottom = -reach;
      sc.right = sc.top = reach;
      sc.near = 0.1;
      sc.far = reach * 5;
      sc.updateProjectionMatrix();
      rim.color.set(light.rim);
      rim.intensity = light.rimI;
      rim.position.copy(mid).add(new THREE.Vector3(-towards.x * 4, 3, -towards.z * 4 - 2.5));
      ground.material.opacity = light.shadow;

      // where the ground under the car came out on the picture
      const px = (v: THREE.Vector3) => {
        v.project(camera);
        return [(v.x + 1) / 2 * WIDTH, (1 - v.y) / 2 * HEIGHT] as const;
      };
      let frontY = -Infinity, backY = Infinity;
      for (const x of [own.min.x, own.max.x]) for (const z of [own.min.z, own.max.z]) {
        const [, y] = px(pivot.localToWorld(new THREE.Vector3(x, floor, z)));
        frontY = Math.max(frontY, y);
        backY = Math.min(backY, y);
      }
      const shot: Shot = {
        w: WIDTH, h: HEIGHT, ppm: HEIGHT / (camera.top - camera.bottom),
        sinE: Math.sin(elevation), cosE: Math.cos(elevation),
        frontY, backY, ...outline,
      };

      renderer.render(scene, camera);
      const ctx = st.canvas.getContext('2d')!;
      ctx.clearRect(0, 0, WIDTH, HEIGHT);
      paintPlace(ctx, shot, place);
      ctx.drawImage(renderer.domElement, 0, 0);
      const picture = await new Promise<Blob | null>(resolve => st.canvas.toBlob(resolve, 'image/webp', 0.9));
      if (!picture) throw new Error('no sticker');
      return URL.createObjectURL(picture);
    } finally {
      pivot.remove(blob);
      scene.remove(pivot);
    }
  } finally {
    disposeObject(model);
  }
}

/**
 * Points the camera at the model from the sticker's angle and fits its outline, not its box, with
 * room left round it for the place; the car stands low in the frame, the sky above it.
 * Gives the outline's left, right and top on the picture.
 */
function frame(root: THREE.Object3D, camera: THREE.OrthographicCamera, elevation: number) {
  const box = meshBox(root);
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
    if (!(part instanceof THREE.Mesh) || part.material instanceof THREE.ShadowMaterial || !part.castShadow) return;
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
  const cx = (minX + maxX) / 2;
  // smaller than in the menu, so the place shows round it; its wheels a little over the picture's foot
  const half = Math.max((maxY - minY) / 2 / 0.68, (maxX - minX) / 2 / (aspect * 0.72));
  camera.left = cx - half * aspect;
  camera.right = cx + half * aspect;
  camera.bottom = minY - half * 2 * 0.07;
  camera.top = camera.bottom + half * 2;
  camera.updateProjectionMatrix();
  const toX = (x: number) => (x - camera.left) / (camera.right - camera.left) * WIDTH;
  const toY = (y: number) => (camera.top - y) / (camera.top - camera.bottom) * HEIGHT;
  return { left: toX(minX), right: toX(maxX), top: toY(maxY) };
}
