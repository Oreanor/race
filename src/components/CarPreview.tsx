'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { loadCar, disposeObject } from '@/rendering/VehicleLayer';
import { applyBeaconPower } from '@/rendering/vehicleLayer/carModel';
import { garagePaint, type GaragePaint } from '@/rendering/vehicleLayer/garagePaint';
import { setTones } from '@/rendering/vehicleLayer/savedTones';
import { decalsByDefault } from '@/rendering/vehicleLayer/bodyPaint';
import { loadCarDecals, loadCarInsignia, loadCarPaint, loadCarStance, onCarPose, onCarDecals, onCarInsignia, onCarPaint, onCarStance, writeCarPose } from '@/game/save';
import { carStance, type StanceRange } from '@/rendering/vehicleLayer/carStance';
import type { LotLook } from '@/game/economy/lotLook';
import { rollWheels } from '@/rendering/vehicleLayer/wheel/carWheels';
import { SERVICE_IDS, type Car } from '@/config/vehicle.config';
import { t } from '@/i18n';
import { useLang } from '@/i18n/react';
import { cardFrame, cardSceneReady, cardStage, castShadows, frameCamera, measureCar, renderCard, setCardStage, viewOf, type CarFit, type View } from './cardScene';
import { cardControls, cardPose, type CardPose } from './cardControls';
import { HEIGHT, WIDTH, savePreview, savedSticker, stickerKey } from './album/stickerCache';
import { lotPicture, sticker } from './album/stickerShots';

type PreviewProps = {
  car: Car; owned: boolean; sold?: LotLook; seed?: string;
  onTools: (tools: { paint?: GaragePaint; stance?: StanceRange }) => void;
};

export default function CarPreview({ lotPhotos, ...props }: PreviewProps & { lotPhotos: Map<string, Promise<string>> }) {
  const { car, owned, sold, seed, onTools } = props;
  const [active, setActive] = useState(false);
  const [photo, setPhoto] = useState<string>();
  const host = useRef<HTMLDivElement>(null);
  const color = sold?.color, decals = sold?.decals;
  useEffect(() => {
    if (active) {
      const card = host.current!.closest('.car-pick')!;
      const close = () => setActive(false);
      const outside = (e: Event) => { if (!card.contains(e.target as Node)) close(); };
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('focusin', outside);
      window.addEventListener('blur', close);
      return () => {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('focusin', outside);
        window.removeEventListener('blur', close);
        onTools({});
      };
    }
    let cancelled = false;
    let timer: number | undefined;
    const show = (url: string) => { if (!cancelled) setPhoto(url); };
    const prepare = async () => {
      const lot = seed !== undefined && color !== undefined && decals !== undefined;
      const key = JSON.stringify([car.id, seed, color, decals]);
      const cached = lot ? await lotPhotos.get(key) : await savedSticker(car.id, owned);
      if (cancelled) return;
      if (cached) return show(cached);
      // Skip transient selections while the player flips through the pile.
      timer = window.setTimeout(() => {
        const shot = lot ? lotPicture(car, seed, { color, decals }) : sticker(car, owned);
        if (lot) lotPhotos.set(key, shot);
        void shot.then(show, error => {
          if (lot) lotPhotos.delete(key);
          console.warn('Carousel picture', car.id, error);
        });
      }, 120);
    };
    void prepare().catch(error => console.warn('Carousel picture', car.id, error));
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, car, owned, seed, color, decals, lotPhotos, onTools]);
  return (
    <div className="car-preview" ref={host}>
      {photo && <img className="car-raster" src={photo} alt="" draggable={false} />}
      {active ? <LivePreview {...props} /> : (
        <button type="button" className="car-activate" onClick={() => setActive(true)} title={t('car.activate')} aria-label={t('car.activate')}>
          {!photo && <span className="car-preview-spinner" aria-hidden />}
          <span className="car-3d">3D</span>
        </button>
      )}
    </div>
  );
}

/**
 * Drag the vehicle to spin it, middle-drag to turn the location, drag with the right button (or
 * Shift) to move it about the card, scroll to zoom, hold A/D to steer the front wheels.
 */
function LivePreview({ car, sold, onTools, seed, owned }: PreviewProps) {
  const host = useRef<HTMLDivElement>(null);
  const color = sold?.color, decals = sold?.decals;
  const [loading, setLoading] = useState(true);
  const [finish, setFinish] = useState<{ car: Car; paint: GaragePaint }>();
  const [stance, setStance] = useState<{ car: Car; stance: StanceRange }>();
  const lang = useLang();
  useEffect(() => {
    const el = host.current!;
    let disposed = false;
    let frame = 0;
    setLoading(true);
    delete el.dataset.error;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    // The browser may allow the map but refuse a second WebGL context.
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true });
    if (!context || context.isContextLost()) {
      el.dataset.error = t('car.preview');
      setLoading(false);
      return;
    }
    const renderer = new THREE.WebGLRenderer({ canvas, context, alpha: true, antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
    renderer.setClearColor(0, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.position = 'relative';
    el.appendChild(renderer.domElement);
    const stage = cardStage(scene, renderer);
    let pose: CardPose;

    let model: THREE.Object3D | undefined;
    let linked = false;
    let fit: CarFit | undefined;
    let ride = 0;
    let view: View | undefined;
    let target: View | undefined;
    const frameView = (fit: CarFit) => viewOf(fit, pose.turn, pose.elevation, ride);
    const steerKeys = new Set<string>();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'KeyA' && e.code !== 'KeyD') return;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
      const target = e.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select'))) return;
      steerKeys.add(e.code);
    };
    const onKeyUp = (e: KeyboardEvent) => { steerKeys.delete(e.code); };
    const clearSteer = () => { steerKeys.clear(); };

    const aspectOf = () => Math.max(1, el.clientWidth) / Math.max(1, el.clientHeight);
    // A daylight card can sleep until the camera or the car actually changes.
    let dirty = true, returning = false;
    const invalidate = () => { dirty = true; };
    const stopChanges = [onCarPaint(invalidate), onCarDecals(invalidate), onCarInsignia(invalidate), onCarStance(invalidate)];
    const frameCar = () => {
      invalidate();
      if (fit && view) frameCamera(camera, fit, pose.elevation, cardFrame(view, aspectOf(), pose.zoom, pose.pan));
    };
    let original = '';
    let loaded: THREE.Object3D | undefined;
    const posed = () => {
      if (!model || !fit) return;
      pose = cardPose(car.id, seed);
      model.rotation.y = pose.turn;
      view = target = frameView(fit);
      frameCar();
    };
    // A sticker may be turned in the album while this menu is still mounted underneath.
    const stopPose = onCarPose((id, saved) => {
      if (car.id === id && seed === undefined && saved?.view !== target) posed();
    });
    const controls = cardControls(el, () => model ? pose : undefined, () => {
      if (!model || !fit) return;
      if (view && (model.rotation.y !== pose.turn || Math.abs(camera.rotation.x + pose.elevation) > 1e-6)) {
        // Hold the frame steady while turning. Pull back only when a long end would be
        // cropped, then ease to the new framing on release. Manual zoom is applied on top.
        const next = frameView(fit);
        const w = Math.max(view.w, (next.w + Math.abs(view.x - next.x)) * 0.9);
        const h = Math.max(view.h, (next.h + Math.abs(view.y - next.y)) * 0.9);
        view = target = { ...view, w, h };
      }
      model.rotation.y = pose.turn;
      frameCar();
    }, () => {
      if (!fit) return;
      target = frameView(fit);
      if (seed === undefined) writeCarPose(car.id, { ...pose, view: target });
    });
    // Keep an edited starter in memory until purchase. A dealer's own pose stays temporary.
    const photograph = () => {
      if (seed !== undefined || !model || !fit || !linked || context.isContextLost()) return;
      const key = stickerKey(car.id);
      if (original === key) return;
      const final = viewOf(fit, pose.turn, pose.elevation, loadCarStance(car.id).ride);
      frameCamera(camera, fit, pose.elevation, cardFrame(final, WIDTH / HEIGHT, pose.zoom, pose.pan));
      renderCard(stage, renderer, scene, camera, fit, pose.sceneTurn);
      savePreview(car.id, canvas, owned);
      original = key;
      frameCar();
    };
    const display = (m: THREE.Object3D) => {
      const sold = color !== undefined && decals !== undefined ? { color, decals } : undefined;
      const paint = garagePaint(m);
      if (paint) {
        // a service car keeps its livery, whatever an older save painted it
        paint.color.set(sold?.color ?? (SERVICE_IDS.has(car.id) ? undefined : loadCarPaint(car.id)) ?? paint.stock);
        paint.decals.value = (sold ? sold.decals : loadCarDecals(car.id, decalsByDefault(car.path))) ? 1 : 0;
        paint.insignia?.set(sold ? undefined : loadCarInsignia(car.id));
        setTones(paint, car.id, !!sold);
      }
      // a car on sale is shown as it is sold: nothing to change on it yet
      setFinish(paint && !sold ? { car, paint } : undefined);
      applyBeaconPower(m, false);
      castShadows(m);
      fit = measureCar(m);
      // measured at the factory height, so the camera does not follow the body down
      const range = carStance(m);
      range?.set(sold ? { ride: 0, track: 0 } : loadCarStance(car.id));
      setStance(range && !sold ? { car, stance: range } : undefined);
      // Frame once at the saved ride height so a live adjustment stays visible.
      ride = range && !sold ? loadCarStance(car.id).ride : 0;
      const pivot = new THREE.Group();
      pivot.add(m);
      model = pivot;
      scene.add(pivot);
      setCardStage(stage, fit, pivot, car.id);
      posed();
      original = stickerKey(car.id);
      // the picture stays up until the driver has the shaders: the page does not stop for them
      void cardSceneReady(stage, renderer, scene, camera, () => disposed).then(() => {
        if (disposed) return;
        linked = true;
        setLoading(false);
      });
    };
    void loadCar(car).then(current => {
      if (disposed) return disposeObject(current);
      loaded = current;
      display(current);
    }).catch(() => {
      if (disposed) return;
      el.dataset.error = t('car.preview');
      setLoading(false);
    });

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearSteer);
    document.addEventListener('visibilitychange', clearSteer);

    let visibleSize = false;
    const resize = () => {
      visibleSize = el.clientWidth > 0 && el.clientHeight > 0;
      if (!visibleSize) return;
      renderer.setSize(el.clientWidth, el.clientHeight);
      frameCar();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    let lastFrame = 0;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      if (!model || !fit || !linked || document.hidden || !visibleSize) {
        lastFrame = 0;
        return;
      }
      const easing = !!view && !!target && view !== target;
      if (!dirty && !controls.dragging && !steerKeys.size && !easing && lastFrame) {
        if (!stage.fire && !returning) return;
        if (now - lastFrame < 1000 / 30 - 1) return;
      }
      const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.08) : 0;
      lastFrame = now;
      if (easing && view && target) {
        const k = 1 - Math.exp(-dt * 9);
        const next = { x: view.x + (target.x - view.x) * k, y: view.y + (target.y - view.y) * k, w: view.w + (target.w - view.w) * k, h: view.h + (target.h - view.h) * k };
        const done = Math.abs(next.w - target.w) + Math.abs(next.h - target.h) + Math.abs(next.x - target.x) + Math.abs(next.y - target.y) < 1e-3;
        view = done ? target : next;
        frameCar();
      }
      const steer = Number(steerKeys.has('KeyD')) - Number(steerKeys.has('KeyA'));
      returning = !!rollWheels(model, 0, 0, dt, steer);
      dirty = false;
      renderCard(stage, renderer, scene, camera, fit, pose.sceneTurn, now);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      disposed = true;
      cancelAnimationFrame(frame);
      observer.disconnect();
      stopPose();
      for (const stop of stopChanges) stop();
      controls.dispose();
      photograph();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearSteer);
      document.removeEventListener('visibilitychange', clearSteer);
      if (loaded) disposeObject(loaded);
      stage.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [car, owned, seed, color, decals]);
  useEffect(() => {
    const el = host.current;
    if (el?.dataset.error) el.dataset.error = t('car.preview');
  }, [lang]);
  // what of the car shown can be changed: its paint, its wheels (CarTools, beside the numbers)
  const paint = finish?.car === car ? finish.paint : undefined;
  const wheels = stance?.car === car ? stance.stance : undefined;
  useEffect(() => { onTools({ paint, stance: wheels }); }, [paint, wheels, onTools]);
  return (
    <div className="car-preview" ref={host} title={t('car.rotate')}>
      {loading && <span className="car-preview-spinner" aria-hidden />}
    </div>
  );
}
