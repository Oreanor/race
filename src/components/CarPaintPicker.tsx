import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { loadCarDecals, loadCarPaint, writeCarDecals, writeCarPaint } from '@/game/save';
import { t } from '@/i18n';
import type { GaragePaint } from '@/rendering/vehicleLayer/garagePaint';
import { hexToHsv, hsvToHex, type HSV } from './paintColor';
import styles from './CarPaintPicker.module.css';

const clamp = (n: number) => Math.max(0, Math.min(1, n));

export default function CarPaintPicker({ carId, paint, decals }: { carId: string; paint?: GaragePaint; decals?: boolean }) {
  if (!paint) return (
    <button type="button" className={styles.tile} disabled title={t('paint.unavailable')} aria-label={t('paint.unavailable')}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" />
      </svg>
    </button>
  );
  return <>
    <Picker carId={carId} paint={paint} />
    {decals && <Decals carId={carId} paint={paint} />}
  </>;
}

/** The makers' stripes on or off; without them the body is one plain colour. */
function Decals({ carId, paint }: { carId: string; paint: GaragePaint }) {
  const [on, setOn] = useState(() => loadCarDecals(carId));
  return (
    <button type="button" className={styles.decals} aria-pressed={on} title={t('paint.decals')} aria-label={t('paint.decals')}
      onClick={() => { paint.decals.value = on ? 0 : 1; setOn(!on); writeCarDecals(carId, !on); }}>
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M21 13V6a3 3 0 0 0-3-3H6a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h7z" /><path d="M13 21v-5a3 3 0 0 1 3-3h5" />
      </svg>
    </button>
  );
}

function Picker({ carId, paint }: { carId: string; paint: GaragePaint }) {
  const [open, setOpen] = useState(false);
  // Keep the hue even when dragging through white or black.
  const [hsv, setHsv] = useState(() => hexToHsv('#' + paint.color.getHexString()));
  const hex = hsvToHex(hsv);
  const { r, g, b } = paint.color;
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.21;
  const tile = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  function close() {
    setOpen(false);
    tile.current?.focus({ preventScroll: true });
  }

  function commit() {
    const color = '#' + paint.color.getHexString();
    const custom = color === paint.stock ? undefined : color;
    if (custom !== loadCarPaint(carId)) writeCarPaint(carId, custom);
  }

  useEffect(() => {
    if (!open) return;
    panel.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const outside = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || tile.current?.contains(target) || panel.current?.contains(target)) return;
      // Allow spinning and zooming the preview while mixing a colour.
      if (!target.closest('.car-preview')) setOpen(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    document.addEventListener('click', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('click', outside, true);
      window.removeEventListener('keydown', escape, true);
      commit();
    };
  }, [open, paint, carId]);

  function change(next: HSV) {
    paint.color.set(hsvToHex(next));
    setHsv(next);
  }

  function drag(e: PointerEvent<HTMLDivElement>, hue: boolean) {
    if (!e.isPrimary) return;
    const el = e.currentTarget;
    if (e.type === 'pointerdown') {
      if (e.button !== 0) return;
      el.setPointerCapture(e.pointerId);
    } else if (!el.hasPointerCapture(e.pointerId)) return;
    const box = el.getBoundingClientRect();
    const x = clamp((e.clientX - box.left) / box.width);
    change(hue ? { ...hsv, h: x * 360 } : { ...hsv, s: x, v: 1 - clamp((e.clientY - box.top) / box.height) });
  }

  // The plane has two independently focusable axes for keyboard and screen reader users.
  function axis(key: keyof HSV, label: string) {
    const scale = key === 'h' ? 1 : 100;
    return <input type="range" aria-label={label} max={key === 'h' ? 360 : 100} value={Math.round(hsv[key] * scale)}
      onChange={e => { change({ ...hsv, [key]: e.target.valueAsNumber / scale }); commit(); }} />;
  }

  return (
    <>
      <button type="button" ref={tile} className={styles.tile} title={t('paint.title')} aria-label={t('paint.title')}
        aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(!open)}
        style={{ backgroundColor: hex, color: light ? '#15212a' : 'white' }}>
        <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="m14 5 3-3a3 3 0 0 1 4 4l-3 3m-6-5 8 8m-7-7L4 14c-1 1-1 3-1 4l-1 3 3-1c1 0 3 0 4-1l9-9" />
        </svg>
      </button>
      {open && (
        <div ref={panel} id={panelId} className={styles.panel} role="group" aria-label={t('paint.title')}>
          <div className={styles.row}>
            <strong>{t('paint.title')}</strong>
            <span className={styles.hex}>{hex.toUpperCase()}</span>
          </div>
          <div className={styles.plane} style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
            onPointerDown={e => drag(e, false)} onPointerMove={e => drag(e, false)} onLostPointerCapture={commit}>
            {axis('s', t('paint.saturation'))}
            {axis('v', t('paint.brightness'))}
            <i style={{ left: `${100 * hsv.s}%`, top: `${100 * (1 - hsv.v)}%`, backgroundColor: hex }} />
          </div>
          <div className={styles.hue}
            onPointerDown={e => drag(e, true)} onPointerMove={e => drag(e, true)} onLostPointerCapture={commit}>
            {axis('h', t('paint.hue'))}
            <i style={{ left: `${hsv.h / 3.6}%`, backgroundColor: `hsl(${hsv.h} 100% 50%)` }} />
          </div>
          <div className={styles.row}>
            <button type="button" className={styles.reset} disabled={hex === paint.stock}
              onClick={() => { change(hexToHsv(paint.stock)); commit(); }}>
              <i style={{ backgroundColor: paint.stock }} />{t('paint.stock')}
            </button>
            <button type="button" className={styles.done} onClick={close}>{t('paint.done')}</button>
          </div>
        </div>
      )}
    </>
  );
}
