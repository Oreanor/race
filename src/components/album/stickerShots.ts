import type { LotLook } from '@/game/economy/lotLook';
import * as THREE from 'three';
import { loadCar, disposeObject, applyBeaconPower } from '@/rendering/vehicleLayer/carModel.ts';
import { garagePaint } from '@/rendering/vehicleLayer/garagePaint';
import { setTones } from '@/rendering/vehicleLayer/savedTones';
import { decalsByDefault } from '@/rendering/vehicleLayer/bodyPaint';
import { carStance } from '@/rendering/vehicleLayer/carStance';
import { loadCarDecals, loadCarInsignia, loadCarPaint, loadCarStance, writeCarPose } from '@/game/save';
import { cardControls, cardPose, type CardPose } from '../cardControls.ts';
import { SERVICE_IDS, type Car } from '@/config/vehicle.config.ts';
import { cardFrame, cardPrograms, cardSceneReady, cardStage, castShadows, frameCamera, measureCar, renderCard, setCardStage, viewOf, type CardStage } from '../cardScene.ts';
import { encodeSticker, HEIGHT, keepPicture, picture, WIDTH } from './stickerCache.ts';

// Only a newly acquired vehicle, an old save without a photograph, or an active drag
// needs the studio. The rest of the album is ordinary images.
interface Studio {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera;
  stage: CardStage;
  /** programs held for the next car, see keepPrograms */
  kept: Set<{ usedTimes: number }>;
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
  renderer.toneMappingExposure = 1.05;
  const camera = new THREE.PerspectiveCamera();
  studio = { renderer, scene, camera, stage: cardStage(scene, renderer), kept: new Set() };
  return studio;
}

/**
 * three.js drops a program with the last material that uses it, and every car leaves with its
 * materials: the next one linked the same shaders again. Held until the studio closes.
 */
function keepPrograms({ renderer, kept }: Studio) {
  for (const program of renderer.info.programs ?? []) {
    if (kept.has(program)) continue;
    kept.add(program);
    program.usedTimes++;
  }
}

/** Let the WebGL context go (the stickers already taken stay). */
export function closeStudio() {
  queue = queue.then(() => {
    const s = studio;
    studio = null;
    if (!s) return;
    s.stage.dispose();
    s.renderer.dispose();
    s.renderer.forceContextLoss();
  });
}

function enqueue(car: Car, pose: CardPose, edit?: Edit, lot?: LotLook) {
  // the models of a spread come in side by side, and their shaders link side by side too: most
  // cars bring some of their own. Only the pictures are taken in turn
  const model = loadCar(car).then(loaded => {
    const { renderer, scene, camera } = stage();
    cardPrograms(renderer, loaded, scene, camera);
    return loaded;
  });
  model.catch(() => {}); // reported by the shot
  const shot = queue.then(() => shoot(car, model, pose, edit, lot));
  queue = shot.catch(() => undefined);
  return shot;
}

export function sticker(car: Car, owned = true) {
  return picture(car.id, () => enqueue(car, cardPose(car.id)), owned);
}

/** A dealer's paint and pose belong only to this visit, never to the garage. */
export function lotPicture(car: Car, seed: string, lot: LotLook) {
  return enqueue(car, cardPose(car.id, seed), undefined, lot).then(blob => URL.createObjectURL(blob));
}

interface Edit {
  host: HTMLElement;
  done: boolean;
  draw?: () => void;
  finish?: () => void;
  shot?: Promise<Blob>;
}

/** Keep the same live model between drags. Only leaving the picture makes a WebP. */
export function interactiveSticker(card: HTMLElement, el: HTMLElement, car: Car, update: (url: string) => void, owned: boolean) {
  let pose = cardPose(car.id);
  let live: Edit | undefined;
  const open = () => {
    if (live) return;
    card.focus({ preventScroll: true });
    const edit: Edit = { host: el, done: false };
    edit.shot = enqueue(car, pose, edit);
    live = edit;
    void edit.shot.catch(error => {
      if (live !== edit) return;
      live = undefined;
      console.warn('Album scene', car.id, error);
    });
  };
  const click = (event: MouseEvent) => {
    event.stopPropagation();
    open();
  };
  const controls = cardControls(el, () => pose, () => {
    if (live) live.draw?.();
    else open();
  }, () => {});
  const leave = () => {
    if (!live || controls.dragging) return;
    controls.finish();
    const edit = live;
    live = undefined;
    edit.done = true;
    edit.finish?.();
    void keepPicture(car.id, edit.shot!, owned, pose).then(update, error => console.warn('Album picture', car.id, error));
    pose = { ...pose };
  };
  card.addEventListener('click', click);
  card.addEventListener('pointerleave', leave);
  card.addEventListener('blur', leave);
  window.addEventListener('blur', leave);
  return () => {
    controls.dispose();
    leave();
    card.removeEventListener('click', click);
    card.removeEventListener('pointerleave', leave);
    card.removeEventListener('blur', leave);
    window.removeEventListener('blur', leave);
  };
}

/** Taken as the menu's card shows it (CarPreview): the same frame, place, light and shadow. */
async function shoot(car: Car, loading: Promise<THREE.Object3D>, pose: CardPose, edit?: Edit, lot?: LotLook): Promise<Blob> {
  const model = await loading;
  try {
    const st = stage();
    const { renderer, scene, camera } = st;
    const paint = garagePaint(model);
    if (paint) {
      paint.color.set(lot?.color ?? (SERVICE_IDS.has(car.id) ? undefined : loadCarPaint(car.id)) ?? paint.stock);
      paint.decals.value = (lot?.decals ?? loadCarDecals(car.id, decalsByDefault(car.path))) ? 1 : 0;
      paint.insignia?.set(lot ? undefined : loadCarInsignia(car.id));
      setTones(paint, car.id, !!lot);
    }
    applyBeaconPower(model, false);
    castShadows(model);
    // measured at the factory height, as the menu measures it, then lowered
    const fit = measureCar(model);
    const stance = lot ? { ride: 0, track: 0 } : loadCarStance(car.id);
    const range = carStance(model);
    range?.set(stance);
    const pivot = new THREE.Group();
    pivot.add(model);
    scene.add(pivot);
    try {
      const ride = range ? stance.ride : 0;
      setCardStage(st.stage, fit, pivot, car.id);
      await cardSceneReady(st.stage, renderer, scene, camera);
      keepPrograms(st);
      if (edit && !edit.done) {
        renderer.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
        edit.host.appendChild(renderer.domElement);
      }
      const draw = () => {
        const { turn, sceneTurn, elevation, zoom, pan } = pose;
        pivot.rotation.y = turn;
        const view = viewOf(fit, turn, elevation, ride);
        frameCamera(camera, fit, elevation, cardFrame(view, WIDTH / HEIGHT, zoom, pan));
        renderCard(st.stage, renderer, scene, camera, fit, sceneTurn);
        return view;
      };
      let view = draw();
      keepPrograms(st); // the shadow's own too
      if (edit) {
        let frame = 0;
        edit.draw = () => {
          if (!frame) frame = requestAnimationFrame(() => { frame = 0; view = draw(); });
        };
        if (!edit.done) await new Promise<void>(resolve => { edit.finish = resolve; });
        if (frame) { cancelAnimationFrame(frame); view = draw(); }
        writeCarPose(car.id, { ...pose, view });
      }
      return await encodeSticker(renderer.domElement);
    } finally {
      renderer.domElement.remove();
      st.stage.fire?.dispose();
      st.stage.fire = undefined;
      pivot.remove(st.stage.blob);
      scene.remove(pivot);
    }
  } finally {
    disposeObject(model);
  }
}
