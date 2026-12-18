'use client';
import { useEffect } from 'react';

/** The menu's plaques that can be dragged aside to see the map under them. */
const PLAQUES = '.intro .trip-card';
/** What a press on is to use, not to drag by. */
const CONTROLS = 'input, button, select, textarea, a, label, canvas, .car-preview, [role=slider], [role=listbox], .city-list';

/** Where each plaque was dragged to; kept while the page lives, so a return to the menu keeps it. */
const offsets = new Map<string, { x: number; y: number }>();

function place(el: HTMLElement, at?: { x: number; y: number }) {
  el.style.translate = at && (at.x || at.y) ? `${at.x}px ${at.y}px` : '';
}

/**
 * While the menu shows (`on`), the plaques drag by their background with the mouse; a
 * double click on a plaque's background puts them all back.
 */
export function useDragPlaques(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const restore = () => {
      for (const el of document.querySelectorAll<HTMLElement>(PLAQUES)) place(el, offsets.get(keyOf(el)));
    };
    restore();
    // the menu remounts (settings and back): place them again
    const watch = new MutationObserver(restore);
    watch.observe(document.body, { childList: true, subtree: true });

    let drag: { el: HTMLElement; key: string; from: { x: number; y: number }; start: { x: number; y: number } } | undefined;
    const plaqueOf = (target: EventTarget | null) =>
      target instanceof Element && !target.closest(CONTROLS) ? target.closest<HTMLElement>(PLAQUES) : null;
    const down = (e: PointerEvent) => {
      const el = e.button === 0 ? plaqueOf(e.target) : null;
      if (!el) return;
      const key = keyOf(el);
      drag = { el, key, from: { x: e.clientX, y: e.clientY }, start: offsets.get(key) ?? { x: 0, y: 0 } };
      el.setPointerCapture(e.pointerId);
      el.classList.add('is-dragged');
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const at = { x: drag.start.x + e.clientX - drag.from.x, y: drag.start.y + e.clientY - drag.from.y };
      offsets.set(drag.key, at);
      place(drag.el, at);
    };
    const up = () => {
      drag?.el.classList.remove('is-dragged');
      drag = undefined;
    };
    const reset = (e: MouseEvent) => {
      if (!plaqueOf(e.target)) return;
      offsets.clear();
      restore();
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', up);
    document.addEventListener('pointercancel', up);
    document.addEventListener('dblclick', reset);
    return () => {
      watch.disconnect();
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', up);
      document.removeEventListener('pointercancel', up);
      document.removeEventListener('dblclick', reset);
    };
  }, [on]);
}

const keyOf = (el: Element) => el.matches('.intro-trip') ? 'trip' : 'card';
