'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { loadCar, disposeObject } from '@/rendering/VehicleLayer';
import { applyBeaconPower } from '@/rendering/vehicleLayer/carModel';
import { garagePaint, type GaragePaint } from '@/rendering/vehicleLayer/garagePaint';
import { loadCarDecals, loadCarPaint, loadCarStance } from '@/game/save';
import { carStance, type StanceRange } from '@/rendering/vehicleLayer/carStance';
import type { LotLook } from '@/game/economy/lotLook';
import { rollWheels } from '@/rendering/vehicleLayer/wheel/carWheels';
import type { Car } from '@/config/vehicle.config';
import { t } from '@/i18n';
import { useLang } from '@/i18n/react';

/** Car preview: drag to spin, scroll to zoom, hold A/D to steer the front wheels. */
export default function CarPreview({ car, cars, onTools, look }: {
  car: Car; cars: Car[];
  /** a showroom's own colour for a car it sells, in place of the one saved for it */
  look?: (car: Car) => LotLook | undefined;
  /** what of the car shown can be changed, as soon as it is known (nothing while it loads) */
  onTools?: (tools: { paint?: GaragePaint; stance?: StanceRange }) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const select = useRef<(car: Car, cars: Car[]) => void>(() => {});
  const lookOf = useRef(look);
  lookOf.current = look;
  const zoom = useRef(1);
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
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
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
    el.appendChild(renderer.domElement);
    el.style.cursor = 'grab';
    el.style.touchAction = 'none';
    scene.add(new THREE.HemisphereLight(0xffffff, 0x6a6558, 1.8));
    const key = new THREE.DirectionalLight(0xffffff, 3.2);
    key.position.set(3.2, 5.5, 4);
    scene.add(key);
    // soft rim — light lacquer catch without a hard glare
    const rim = new THREE.DirectionalLight(0xdfe8ff, 1.2);
    rim.position.set(-4, 3, -2.5);
    scene.add(rim);

    let model: THREE.Object3D | undefined;
    let reach = 2.3;
    let height = 1.4;
    const center = new THREE.Vector3(0, 0.7, 0);
    const ELEVATION = THREE.MathUtils.degToRad(25);
    const rise = Math.sin(ELEVATION);
    const level = Math.cos(ELEVATION);
    let projectedHeight = height / 2 * level + reach * rise;
    const scope = el.parentElement?.classList.contains('car-pick') ? el.parentElement : el;
    let dragging = false;
    let lastX = 0;
    let autoResumeAt = 0;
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

    const frameCar = () => {
      const width = Math.max(1, el.clientWidth);
      const aspect = width / Math.max(1, el.clientHeight);
      const clearWidth = scope === el ? 0.94 : Math.max(0.65, 1 - 92 / width);
      const halfHeight = Math.max(projectedHeight / 0.92, reach / (aspect * clearWidth)) * zoom.current;
      const distance = 2 * reach + height + 1;
      camera.left = -halfHeight * aspect;
      camera.right = halfHeight * aspect;
      camera.top = halfHeight;
      camera.bottom = -halfHeight;
      camera.far = Math.max(100, distance + 2 * reach);
      camera.updateProjectionMatrix();
      camera.position.set(0, center.y + rise * distance, level * distance);
      camera.lookAt(center);
    };
    // Keep the WebGL context, programs and the two neighbouring previews across clicks.
    const cache = new Map<Car, Promise<THREE.Object3D>>();
    let selected: Car | undefined;
    let generation = 0;
    const get = (spec: Car) => {
      let pending = cache.get(spec);
      if (!pending) {
        pending = loadCar(spec);
        cache.set(spec, pending);
      }
      return pending;
    };
    const release = (spec: Car) => {
      cache.get(spec)?.then(disposeObject, () => {});
      cache.delete(spec);
    };
    const fits = new WeakMap<THREE.Object3D, { reach: number; projectedHeight: number; height: number; y: number }>();
    const measure = (m: THREE.Object3D) => {
      const known = fits.get(m);
      if (known) return known;
      applyBeaconPower(m, false);
      m.updateMatrixWorld(true);
      const box = new THREE.Box3();
      m.traverseVisible((part) => {
        if (part instanceof THREE.Mesh) box.expandByObject(part);
      });
      const mid = box.getCenter(new THREE.Vector3());
      const size = box.getSize(new THREE.Vector3());
      const point = new THREE.Vector3();
      let reach = 0, projectedHeight = 0;
      // Fit the model throughout its spin, using the silhouette instead of empty box corners.
      m.traverseVisible((part) => {
        if (!(part instanceof THREE.Mesh)) return;
        if (part instanceof THREE.InstancedMesh || part instanceof THREE.SkinnedMesh) {
          const bounds = new THREE.Box3().setFromObject(part);
          const x = Math.max(Math.abs(bounds.min.x - mid.x), Math.abs(bounds.max.x - mid.x));
          const y = Math.max(Math.abs(bounds.min.y - mid.y), Math.abs(bounds.max.y - mid.y));
          const z = Math.max(Math.abs(bounds.min.z - mid.z), Math.abs(bounds.max.z - mid.z));
          const radius = Math.hypot(x, z);
          reach = Math.max(reach, radius);
          projectedHeight = Math.max(projectedHeight, y * level + radius * rise);
          return;
        }
        const vertices = part.geometry.getAttribute('position');
        if (!vertices) return;
        for (let i = 0; i < vertices.count; i++) {
          part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld).sub(mid);
          const radius = Math.hypot(point.x, point.z);
          reach = Math.max(reach, radius);
          projectedHeight = Math.max(projectedHeight, Math.abs(point.y) * level + radius * rise);
        }
      });
      m.position.x -= mid.x;
      m.position.z -= mid.z;
      reach ||= Math.max(0.1, Math.hypot(size.x, size.z) / 2);
      const fit = { reach, projectedHeight, height: size.y, y: mid.y };
      fits.set(m, fit);
      return fit;
    };
    const display = (m: THREE.Object3D, car: Car) => {
      const paint = garagePaint(m);
      if (paint) {
        const sold = lookOf.current?.(car);
        paint.color.set(sold?.color ?? loadCarPaint(car.id) ?? paint.stock);
        paint.decals.value = (sold ? sold.decals : loadCarDecals(car.id)) ? 1 : 0;
      }
      // a car on sale is shown as it is sold: nothing to change on it yet
      setFinish(paint && !lookOf.current?.(car) ? { car, paint } : undefined);
      const fit = measure(m);
      // measured at the factory height, so the camera does not follow the body down
      const range = carStance(m);
      range?.set(lookOf.current?.(car) ? { ride: 0, track: 0 } : loadCarStance(car.id));
      setStance(range && !lookOf.current?.(car) ? { car, stance: range } : undefined);
      ({ reach, projectedHeight, height } = fit);
      center.y = fit.y;
      const pivot = new THREE.Group();
      pivot.add(m);
      model = pivot;
      scene.add(pivot);
      pivot.rotation.y = Math.PI / 5;
      frameCar();
      setLoading(false);
    };
    select.current = async (spec, list) => {
      const token = ++generation;
      const i = list.indexOf(spec);
      const neighbours = [list[(i + 1) % list.length], list[(i + list.length - 1) % list.length]];
      if (selected !== spec) {
        if (model) { scene.remove(model); renderer.clear(); }
        setFinish(undefined);
        setStance(undefined);
        model = undefined;
        selected = spec;
        delete el.dataset.error;
        setLoading(!cache.has(spec));
      }
      // A vehicle built in code (the dragon, the T-rex) takes up to half a second to build and has no
      // file cache behind it: it stays until the carousel closes, so coming back to it is instant.
      for (const key of cache.keys()) if (key !== spec && !neighbours.includes(key) && key.path.endsWith('.glb')) release(key);
      try {
        const current = await get(spec);
        if (disposed || generation !== token) return;
        if (!model) display(current, spec);
      } catch {
        if (disposed || generation !== token) return;
        release(spec);
        el.dataset.error = t('car.preview');
        setLoading(false);
      }
      for (const next of neighbours) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        if (disposed || generation !== token) return;
        if (!next || cache.has(next)) continue;
        try {
          const preview = await get(next);
          if (disposed || generation !== token) return;
          measure(preview);
          const materials = renderer.compile(preview, camera, scene);
          // The showroom has its own WebGL context. A texture uploaded to the
          // game renderer is still cold here.
          const maps = new Set<THREE.Texture>();
          for (const material of materials) {
            if ('map' in material && material.map instanceof THREE.Texture && material.map.image) maps.add(material.map);
          }
          for (const texture of maps) {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
            if (disposed || generation !== token) return;
            renderer.initTexture(texture);
          }
        } catch { if (generation === token) release(next); }
      }
    };

    const pointerX = (e: PointerEvent) => e.clientX;
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || !model) return;
      dragging = true;
      lastX = pointerX(e);
      el.style.cursor = 'grabbing';
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging || !model) return;
      const x = pointerX(e);
      model.rotation.y += (x - lastX) * 0.01;
      lastX = x;
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      el.style.cursor = 'grab';
      autoResumeAt = performance.now() + 1800;
      try { el.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    };
    const onWheel = (e: WheelEvent) => {
      const target = e.target;
      const overCar = target instanceof Node && el.contains(target);
      const overArrow = target instanceof Element && target.classList.contains('car-arrow');
      if (!overCar && !overArrow) return;
      e.preventDefault();
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
      // A short half-turn of the wheel (~250px, two or three notches) scales the car by 1.5.
      zoom.current = Math.max(0.4, Math.min(2.6, zoom.current * Math.exp(delta * Math.log(1.5) / 250)));
      frameCar();
    };
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);
    scope.addEventListener('wheel', onWheel, { passive: false });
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
      if (!model || document.hidden || !visibleSize) {
        lastFrame = 0;
        return;
      }
      // Idle rotation needs no more than 30 draws/s. Keep interaction at display rate.
      if (!dragging && !steerKeys.size && now >= autoResumeAt && now - lastFrame < 1000 / 30 - 1) return;
      const dt = lastFrame ? Math.min((now - lastFrame) / 1000, 0.08) : 0;
      lastFrame = now;
      const steer = Number(steerKeys.has('KeyD')) - Number(steerKeys.has('KeyA'));
      rollWheels(model, 0, 0, dt, steer);
      if (!dragging && now >= autoResumeAt) model.rotation.y += 0.24 * dt;
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(draw);
    return () => {
      disposed = true;
      select.current = () => {};
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      scope.removeEventListener('wheel', onWheel);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearSteer);
      document.removeEventListener('visibilitychange', clearSteer);
      for (const key of cache.keys()) release(key);
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);
  useEffect(() => { select.current(car, cars); }, [car, cars]);
  useEffect(() => {
    const el = host.current;
    if (el?.dataset.error) el.dataset.error = t('car.preview');
  }, [lang]);
  // what of the car shown can be changed: its paint, its wheels (CarTools, beside the numbers)
  const paint = finish?.car === car ? finish.paint : undefined;
  const wheels = stance?.car === car ? stance.stance : undefined;
  useEffect(() => { onTools?.({ paint, stance: wheels }); }, [paint, wheels, onTools]);
  return (
    <div className="car-preview" ref={host}>
      {loading && <span className="car-preview-spinner" aria-hidden />}
    </div>
  );
}
