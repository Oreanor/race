'use client';
import { useEffect, useState } from 'react';

/**
 * What can be moved on the stand, by name: the plaques and the controls in them. The innermost
 * one under the pointer moves (Shift: the one around it). CSS modules keep the class's own name
 * in the hashed one (`CarPaintPicker-module__x__swatches`), so those are found by it.
 */
const MOVABLE: [name: string, selector: string][] = [
  ['trip line', '.intro-trip'],
  ['car card', '.trip-card'],
  ['photo', '.car-photo'],
  ['plate', '.car-plate'],
  ['car name', '.car-plate-name'],
  ['logo and number', '.car-plate-mark'],
  ['numbers', '.car-specs'],
  ['buy button', '.car-buy'],
  ['tools', '[class*="-module__"][class*="__open"]'],
  ['group', '[class*="__section"]'],
  ['group title', '[class*="__section"] > h3'],
  ['swatches', '[class*="__swatches"]'],
  ['sticker', '[class*="__decals"]'],
  ['wheels', '[class*="-module__"][class*="__group"]'],
  ['slider', '[class*="__slide"]:not([class*="__slider"])'],
  ['squares', '[class*="__squares"]'],
  ['rims / rim colour', '[class*="__square"]:not([class*="__squares"]):not([class*="__squareButton"]):not([class*="__squareList"])'],
];
const ALL = MOVABLE.map(([, selector]) => selector).join(',');

export type Offsets = Record<string, { x: number; y: number }>;
const STORE = 'cityRider.menuCheck.layout';

/** The element's name and which of its kind it is, e.g. `slider #2`: how offsets are kept. */
function keyOf(el: Element) {
  const [name, selector] = MOVABLE.find(([, selector]) => el.matches(selector))!;
  const nth = [...document.querySelectorAll(selector)].indexOf(el) + 1;
  return `${name} #${nth}`;
}

function apply(offsets: Offsets) {
  for (const el of document.querySelectorAll<HTMLElement>(ALL)) {
    const at = offsets[keyOf(el)];
    el.style.translate = at ? `${at.x}px ${at.y}px` : '';
  }
}

/**
 * While `on`, a press on a plaque or a control drags it (by `translate`) instead of using it.
 * Offsets survive a reload and re-renders (a new car remounts the controls).
 */
export function useDragLayout(on: boolean) {
  const [offsets, setOffsets] = useState<Offsets>(() => {
    try { return JSON.parse(localStorage.getItem(STORE) ?? '{}'); } catch { return {}; }
  });
  const [picked, setPicked] = useState<string>();

  useEffect(() => {
    try { localStorage.setItem(STORE, JSON.stringify(offsets)); } catch { /* private mode */ }
    apply(offsets);
    // re-apply after React re-renders or remounts what was moved
    const watch = new MutationObserver(() => apply(offsets));
    watch.observe(document.body, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [offsets]);

  useEffect(() => {
    if (!on) return;
    document.body.classList.add('is-dragging-layout');
    let drag: { key: string; from: { x: number; y: number }; start: { x: number; y: number } } | undefined;
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest('[data-layout-panel]')) return;
      let el = e.target.closest(ALL);
      if (el && e.shiftKey) el = el.parentElement?.closest(ALL) ?? el;
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      const key = keyOf(el);
      setPicked(key);
      drag = { key, from: { x: e.clientX, y: e.clientY }, start: offsets[key] ?? { x: 0, y: 0 } };
    };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      e.preventDefault();
      const { key, from, start } = drag;
      const at = { x: Math.round(start.x + e.clientX - from.x), y: Math.round(start.y + e.clientY - from.y) };
      setOffsets(all => ({ ...all, [key]: at }));
    };
    const up = () => { drag = undefined; };
    // swallow the click a drag ends with, so no control under it acts
    const click = (e: MouseEvent) => {
      if (e.target instanceof Element && !e.target.closest('[data-layout-panel]') && e.target.closest(ALL)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const hover = (e: PointerEvent) => {
      for (const el of document.querySelectorAll('.is-layout-hover')) el.classList.remove('is-layout-hover');
      if (drag || !(e.target instanceof Element)) return;
      let el = e.target.closest(ALL);
      if (el && e.shiftKey) el = el.parentElement?.closest(ALL) ?? el;
      el?.classList.add('is-layout-hover');
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointermove', hover, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('click', click, true);
    return () => {
      document.body.classList.remove('is-dragging-layout');
      for (const el of document.querySelectorAll('.is-layout-hover')) el.classList.remove('is-layout-hover');
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointermove', hover, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('click', click, true);
    };
  }, [on, offsets]);

  return {
    offsets,
    picked,
    reset: (key?: string) => setOffsets(all => {
      if (!key) return {};
      const { [key]: _gone, ...rest } = all;
      return rest;
    }),
  };
}
