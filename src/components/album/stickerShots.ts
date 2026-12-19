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
import { cardFrame, cardShot, cardStage, castShadows, measureCar, paintFloor, setCardStage, viewOf, type CardStage } from '../cardScene';

/**
 * The album's cards: each car of the garage photographed once, as it is painted now and as its
 * card in the menu shows it (the pose kept for it, or the card's own), framed as there, on its floor
 * with its shadow (cardScene): the card's tone shows through above. One small WebGL context for all of them, let go when the album shuts.
 */

/** the card's picture: 1.65 wide to high */
const WIDTH = 660;
const HEIGHT = 400;

/** photos kept for the session: the car's id with its paint, so a repaint takes a new one */
const shots = new Map<string, Promise<string>>();

interface Studio {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.OrthographicCamera;
  stage: CardStage; canvas: HTMLCanvasElement;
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
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  studio = { renderer, scene, camera, stage: cardStage(scene, renderer), canvas };
  return studio;
}

/** Let the WebGL context go (the stickers already taken stay). */
export function closeStudio() {
  const s = studio;
  studio = null;
  if (!s) return;
  queue = queue.then(() => {
    s.stage.dispose();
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
  if (kept) return { turn: kept.turn, elevation: kept.elevation, zoom: kept.zoom, pan: kept.pan };
  return { ...pose(car.id), zoom: 1, pan: undefined };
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

/** Taken as the menu's card shows it (CarPreview): the same frame, place, light and shadow. */
async function shoot(car: Car): Promise<string> {
  const model = await loadCar(car);
  const st = stage();
  const { renderer, scene, camera } = st;
  try {
    const paint = garagePaint(model);
    if (paint) {
      paint.color.set((SERVICE_IDS.has(car.id) ? undefined : loadCarPaint(car.id)) ?? paint.stock);
      paint.decals.value = loadCarDecals(car.id, decalsByDefault(car.path)) ? 1 : 0;
      paint.insignia?.set(loadCarInsignia(car.id));
      setTones(paint, car.id);
    }
    applyBeaconPower(model, false);
    castShadows(model);
    const { turn, elevation, zoom, pan } = look(car);
    const rise = Math.sin(elevation), level = Math.cos(elevation);
    // measured at the factory height, as the menu measures it, then lowered
    const fit = measureCar(model, rise, level);
    const stance = loadCarStance(car.id);
    carStance(model)?.set(stance);
    const pivot = new THREE.Group();
    pivot.add(model);
    pivot.rotation.y = turn;
    scene.add(pivot);
    try {
      const rideLift = carStance(model) ? stance.ride * level / 2 : 0;
      const view = viewOf(fit, turn, rise, level, rideLift);
      const aspect = WIDTH / HEIGHT;
      const b = cardFrame(view, aspect, zoom ?? 1, pan);
      const center = new THREE.Vector3(0, fit.y, 0);
      const distance = 2 * fit.reach + fit.height + 1;
      camera.left = b.left;
      camera.right = b.right;
      camera.top = b.top;
      camera.bottom = b.bottom;
      camera.near = 0.1;
      camera.far = Math.max(100, distance + 2 * fit.reach);
      camera.updateProjectionMatrix();
      camera.position.set(0, center.y + rise * distance, level * distance);
      camera.lookAt(center);
      setCardStage(st.stage, fit, pivot, renderer);
      renderer.render(scene, camera);
      paintFloor(st.canvas, cardShot(fit, turn, elevation, b, aspect));
      st.canvas.getContext('2d')!.drawImage(renderer.domElement, 0, 0);
      const picture = await new Promise<Blob | null>(resolve => st.canvas.toBlob(resolve, 'image/webp', 0.9));
      if (!picture) throw new Error('no sticker');
      return URL.createObjectURL(picture);
    } finally {
      pivot.remove(st.stage.blob);
      scene.remove(pivot);
    }
  } finally {
    disposeObject(model);
  }
}
