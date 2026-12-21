import { loadCarPose } from '@/game/save';
import { clampPan, type Pan } from './cardScene.ts';

export type CardPose = { turn: number; sceneTurn: number; elevation: number; zoom: number; pan: Pan };

/** A showroom deals its own pose. Everywhere else the vehicle keeps its last photograph. */
export function cardPose(id: string, seed?: string): CardPose {
  const kept = seed === undefined ? loadCarPose(id) : undefined;
  if (kept) return {
    turn: kept.turn, sceneTurn: kept.sceneTurn ?? 0, elevation: kept.elevation,
    zoom: kept.zoom, pan: kept.pan ?? { x: 0, y: 0 },
  };
  const key = id + (seed ?? '');
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h >>>= 0;
  const turn = (h & 1 ? 1 : -1) * (0.45 + ((h >>> 1) % 100) / 100 * 0.5);
  const low = (h >>> 16) % 9 < 2;
  const elevation = ((low ? 1 : 3) + ((h >>> 8) % 100) / 100 * (low ? 2 : 4)) * Math.PI / 180;
  return { turn, sceneTurn: 0, elevation, zoom: 1, pan: { x: 0, y: 0 } };
}

/** Shared by the carousel and the individual stickers. Capture stays on the picture even
 * when the cursor crosses another card. An ordinary click can still turn an album page. */
export function cardControls(el: HTMLElement, current: () => CardPose | undefined, change: () => void, commit: () => void) {
  let drag: { pointer: number; mode: 'scene' | 'turn' | 'move'; x: number; y: number } | undefined;
  let moved = false;
  let dirty = false;
  let timer = 0;
  function down(e: PointerEvent) {
    if (e.button === 1) e.preventDefault(); // suppress Windows autoscroll
    if (drag || e.button > 2 || !current()) return;
    moved = false;
    const mode = e.button === 1 ? 'scene' : e.button === 2 || e.shiftKey ? 'move' : 'turn';
    drag = { pointer: e.pointerId, mode, x: e.clientX, y: e.clientY };
    el.style.cursor = 'grabbing';
    el.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    if (!drag || drag.pointer !== e.pointerId) return;
    const pose = current();
    if (!pose) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.mode === 'move') {
      const { width, height } = el.getBoundingClientRect();
      pose.pan = clampPan({ x: pose.pan.x + dx / width, y: pose.pan.y - dy / height });
    } else {
      if (drag.mode === 'scene') pose.sceneTurn += dx * 0.01;
      else pose.turn += dx * 0.01;
      // Raise the camera with either button, keeping the vehicle upright.
      pose.elevation = Math.max(Math.PI / 360, Math.min(50 * Math.PI / 180, pose.elevation + dy * 0.006));
    }
    dirty = moved = true;
    change();
  }
  function finish() {
    clearTimeout(timer);
    const pointer = drag?.pointer;
    drag = undefined;
    el.style.cursor = 'grab';
    if (pointer !== undefined && el.hasPointerCapture(pointer)) el.releasePointerCapture(pointer);
    if (dirty) { dirty = false; commit(); }
  }
  function up(e: PointerEvent) { if (drag?.pointer === e.pointerId) finish(); }
  function wheel(e: WheelEvent) {
    e.preventDefault();
    const pose = current();
    if (!pose) return;
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
    pose.zoom = Math.max(0.4, Math.min(2.6, pose.zoom * Math.exp(delta * Math.log(1.5) / 250)));
    dirty = true;
    change();
    clearTimeout(timer);
    timer = window.setTimeout(() => { if (!drag) finish(); }, 300);
  }
  const click = (e: MouseEvent) => { if (moved) e.stopPropagation(); };
  const wheelClick = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
  const noMenu = (e: Event) => e.preventDefault();
  const events = new AbortController();
  const { signal } = events;
  el.style.cursor = 'grab';
  el.addEventListener('contextmenu', noMenu, { signal });
  el.addEventListener('auxclick', wheelClick, { signal });
  el.addEventListener('click', click, { signal });
  el.addEventListener('pointerdown', down, { signal });
  el.addEventListener('pointermove', move, { signal });
  el.addEventListener('pointerup', up, { signal });
  el.addEventListener('pointercancel', up, { signal });
  el.addEventListener('lostpointercapture', up, { signal });
  el.addEventListener('wheel', wheel, { passive: false, signal });
  window.addEventListener('blur', finish, { signal });
  return {
    finish,
    get dragging() { return !!drag; },
    dispose() { finish(); events.abort(); el.style.cursor = ''; },
  };
}
