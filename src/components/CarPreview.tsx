'use client';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { loadCar, disposeObject } from '@/rendering/VehicleLayer';
import { applyBeaconPower } from '@/rendering/vehicleLayer/carModel';
import { garagePaint, type GaragePaint } from '@/rendering/vehicleLayer/garagePaint';
import { setTones } from '@/rendering/vehicleLayer/savedTones';
import { decalsByDefault } from '@/rendering/vehicleLayer/bodyPaint';
import { loadCarDecals, loadCarInsignia, loadCarPaint, loadCarPose, loadCarStance, writeCarPose } from '@/game/save';
import { carStance, type StanceRange } from '@/rendering/vehicleLayer/carStance';
import type { LotLook } from '@/game/economy/lotLook';
import { rollWheels } from '@/rendering/vehicleLayer/wheel/carWheels';
import { SERVICE_IDS, type Car } from '@/config/vehicle.config';
import { t } from '@/i18n';
import { useLang } from '@/i18n/react';
import { outlineMiddle } from './outlineMiddle';

/** Car preview: drag to spin, scroll to zoom, hold A/D to steer the front wheels. */
export default function CarPreview({ car, cars, onTools, look, seed }: {
  car: Car; cars: Car[];
  /** a showroom's own colour for a car it sells, in place of the one saved for it */
  look?: (car: Car) => LotLook | undefined;
  /** a showroom's chance for this card: a pose of its own, neither the one kept nor kept itself */
  seed?: string;
  /** what of the car shown can be changed, as soon as it is known (nothing while it loads) */
  onTools?: (tools: { paint?: GaragePaint; stance?: StanceRange }) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const select = useRef<(car: Car, cars: Car[]) => void>(() => {});
  const lookOf = useRef(look);
  lookOf.current = look;
  const seedOf = useRef(seed);
  seedOf.current = seed;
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
    // looked at from low, 10° to 18° above, each card its own (pose below)
    let rise = Math.sin(THREE.MathUtils.degToRad(14));
    let level = Math.cos(THREE.MathUtils.degToRad(14));
    let projectedHeight = height / 2 * level + reach * rise;
    let lift = 0;
    // The car is framed as it stands now, not for any turn it might take: a dragon's tail and neck
    // reach far round, and framing every turn left it small. After it is turned by hand the frame
    // follows, easing. `points` are its outline's vertices (a sample) about its middle.
    type View = { x: number; y: number; w: number; h: number };
    let points: Float32Array | undefined;
    let rideLift = 0;
    let view: View | undefined;
    let target: View | undefined;
    const viewOf = (turn: number): View => {
      if (!points || !points.length) return { x: 0, y: lift, w: reach, h: projectedHeight };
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
    };
    const scope = el.parentElement?.classList.contains('car-pick') ? el.parentElement : el;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let elevation = THREE.MathUtils.degToRad(14);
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
      const shown = view ?? { x: 0, y: lift, w: reach, h: projectedHeight };
      const halfHeight = Math.max(shown.h / 0.86, shown.w / (aspect * clearWidth * 0.94)) * zoom.current;
      const distance = 2 * reach + height + 1;
      camera.left = shown.x - halfHeight * aspect;
      camera.right = shown.x + halfHeight * aspect;
      camera.top = shown.y + halfHeight;
      camera.bottom = shown.y - halfHeight;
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
    const fits = new WeakMap<THREE.Object3D, { reach: number; projectedHeight: number; lift: number; height: number; y: number; points: Float32Array }>();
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
      // It turns about the middle of its outline seen from above, not of its box: a jet's long thin
      // nose drew the box's middle two metres ahead of the wings, and it swung round its nose root.
      // Along its length only: across, a vehicle is its own mirror, so the box's middle is it.
      mid.z = outlineMiddle(m, mid.z);
      // the silhouette's top and bottom on screen through the spin: the far side rises, the near side sinks
      let reach = 0, top = -Infinity, bottom = Infinity;
      const sample: number[] = [];
      let total = 0;
      m.traverseVisible((part) => {
        if (part instanceof THREE.Mesh) total += part.geometry.getAttribute('position')?.count ?? 0;
      });
      // some 30 000 vertices are enough for an outline
      const stride = Math.max(1, Math.ceil(total / 30000));
      // Fit the model throughout its spin, using the silhouette instead of empty box corners.
      m.traverseVisible((part) => {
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
      // framed on the silhouette's own middle, not the box's (a car shows more below its middle than above)
      const fit = { reach, projectedHeight: (top - bottom) / 2, lift: (top + bottom) / 2, height: size.y, y: mid.y, points: new Float32Array(sample) };
      fits.set(m, fit);
      return fit;
    };
    // How the car stands on its card: as the player last left it, kept between visits, or else
    // the card's own pose, as photographed: a three-quarter view from the front, from either side,
    // turned a little more or less and seen a little higher or lower; never tilted off upright.
    let shownId: string | undefined;
    let keepTimer = 0;
    const posed = () => {
      if (!model || !shownId) return;
      const kept = seedOf.current === undefined ? loadCarPose(shownId) : undefined;
      const look = kept ?? pose(shownId + (seedOf.current ?? ''));
      elevation = look.elevation;
      rise = Math.sin(elevation);
      level = Math.cos(elevation);
      model.rotation.y = look.turn;
      zoom.current = kept?.zoom ?? 1;
      // the frame from the model as it is now, for the kept turn: a kept frame was measured on the
      // model of its day (rebuilt since) or before a turn, and left cars off the middle
      view = target = viewOf(model.rotation.y);
      frameCar();
    };
    const keepPose = () => {
      if (!model || !shownId || !view || seedOf.current !== undefined) return;
      writeCarPose(shownId, { turn: model.rotation.y, elevation, zoom: zoom.current, view: { ...(target ?? view) } });
    };
    const display = (m: THREE.Object3D, car: Car) => {
      const paint = garagePaint(m);
      if (paint) {
        const sold = lookOf.current?.(car);
        // a service car keeps its livery, whatever an older save painted it
        paint.color.set(sold?.color ?? (SERVICE_IDS.has(car.id) ? undefined : loadCarPaint(car.id)) ?? paint.stock);
        paint.decals.value = (sold ? sold.decals : loadCarDecals(car.id, decalsByDefault(car.path))) ? 1 : 0;
        paint.insignia?.set(sold ? undefined : loadCarInsignia(car.id));
        setTones(paint, car.id, !!sold);
      }
      // a car on sale is shown as it is sold: nothing to change on it yet
      setFinish(paint && !lookOf.current?.(car) ? { car, paint } : undefined);
      const fit = measure(m);
      // measured at the factory height, so the camera does not follow the body down
      const range = carStance(m);
      range?.set(lookOf.current?.(car) ? { ride: 0, track: 0 } : loadCarStance(car.id));
      setStance(range && !lookOf.current?.(car) ? { car, stance: range } : undefined);
      ({ reach, projectedHeight, height } = fit);
      // on the body's height as shown when it comes up (half its drop: the wheels stay put),
      // not following the slider after, so the car is seen going down
      const ride = range && !lookOf.current?.(car) ? loadCarStance(car.id).ride : 0;
      lift = fit.lift + ride * level / 2;
      rideLift = ride * level / 2;
      points = fit.points;
      center.y = fit.y;
      const pivot = new THREE.Group();
      pivot.add(m);
      model = pivot;
      scene.add(pivot);
      shownId = car.id;
      posed();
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
      lastY = e.clientY;
      el.style.cursor = 'grabbing';
      el.setPointerCapture(e.pointerId);
      e.preventDefault();
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging || !model) return;
      const x = pointerX(e);
      model.rotation.y += (x - lastX) * 0.01;
      lastX = x;
      // up and down: the camera goes over or under it, from just above the ground to well above,
      // the car always upright
      const y = e.clientY;
      if (y !== lastY) {
        elevation = Math.max(THREE.MathUtils.degToRad(0.5), Math.min(THREE.MathUtils.degToRad(50), elevation + (y - lastY) * 0.006));
        rise = Math.sin(elevation);
        level = Math.cos(elevation);
        lastY = y;
        frameCar();
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      el.style.cursor = 'grab';
      // the frame follows the car to where it was turned, easing (the zoom stays the player's):
      // a frame kept from before the turn cut a car turned side on at its ends
      if (model) target = viewOf(model.rotation.y);
      keepPose();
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
      clearTimeout(keepTimer);
      keepTimer = window.setTimeout(keepPose, 300);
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
      // The car stands still unless turned by hand: idle, 30 draws/s is plenty (paint and stance
      // changes, wheels coming back straight). Keep interaction at display rate.
      const easing = !!view && !!target && view !== target;
      if (!dragging && !steerKeys.size && !easing && now - lastFrame < 1000 / 30 - 1) return;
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
      rollWheels(model, 0, 0, dt, steer);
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
      clearTimeout(keepTimer);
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

/** A card's pose by its car: the turn about the upright axis and the camera's height, kept. */
export function pose(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  h >>>= 0;
  const side = h & 1 ? 1 : -1;
  const turn = side * (0.45 + ((h >>> 1) % 100) / 100 * 0.5);
  // one card in four or five shot from the ground, as racing photos are
  const low = (h >>> 16) % 9 < 2;
  const elevation = THREE.MathUtils.degToRad(low ? 1 + ((h >>> 8) % 100) / 100 * 3 : 10 + ((h >>> 8) % 100) / 100 * 8);
  return { turn, elevation };
}
