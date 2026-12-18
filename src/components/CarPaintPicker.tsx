import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { loadCarDecals, loadCarPaint, loadCarStance, writeCarDecals, writeCarPaint, writeCarStance, type CarStance } from '@/game/save';
import { t } from '@/i18n';
import type { GaragePaint } from '@/rendering/vehicleLayer/garagePaint';
import { RIMS, TINTS, restyle, type StanceRange } from '@/rendering/vehicleLayer/carStance';
import type { WheelStyle } from '@/rendering/vehicleLayer/wheel/wheelStyle';
import { drawRim } from './rimPicture';
import { hexToHsv, hsvToHex, type HSV } from './paintColor';
import styles from './CarPaintPicker.module.css';

const clamp = (n: number) => Math.max(0, Math.min(1, n));

/**
 * What of a car can be changed, beside its numbers: its paint and its wheels, and the makers'
 * stripes where they are a layer of their own (on the rest they are part of the paint).
 */
export function CarTools({ carId, paint, decals, stance }: { carId: string; paint?: GaragePaint; decals?: boolean; stance?: StanceRange }) {
  return (
    <div className={styles.tools}>
      <div className={styles.buttons}>
        {paint ? <Picker carId={carId} paint={paint} /> : (
          <button type="button" className={styles.tile} disabled title={t('paint.unavailable')} aria-label={t('paint.unavailable')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" />
            </svg>
          </button>
        )}
        {stance && <CarStancePicker carId={carId} stance={stance} />}
      </div>
      {paint && decals && <Decals carId={carId} paint={paint} />}
    </div>
  );
}

/** The makers' stripes on or off; without them the body is one plain colour. */
function Decals({ carId, paint }: { carId: string; paint: GaragePaint }) {
  const [on, setOn] = useState(() => loadCarDecals(carId));
  return (
    <label className={styles.decals}>
      <input type="checkbox" checked={on}
        onChange={() => { paint.decals.value = on ? 0 : 1; setOn(!on); writeCarDecals(carId, !on); }} />
      {t('paint.decals')}
    </label>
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
            <span />
            <button type="button" className={styles.done} onClick={close}>{t('paint.done')}</button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * The wheels: how the car stands on them (the body's height, the track), their size, the rims'
 * shape and colour. Opens over the card.
 */
function CarStancePicker({ carId, stance: range }: { carId: string; stance: StanceRange }) {
  const [open, setOpen] = useState(false);
  const [stance, setStance] = useState(() => {
    const saved = loadCarStance(carId);
    const tyre = fit(saved.tyre ?? 1, range.tyre);
    return { ...saved, tyre, ride: fit(saved.ride, range.ride(tyre)), track: fit(saved.track, range.track) };
  });
  const tile = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const rim = stance.rim ?? range.rim, tint = stance.tint ?? range.tint;

  function close() {
    setOpen(false);
    tile.current?.focus({ preventScroll: true });
  }

  function change(next: CarStance) {
    const tyre = fit(next.tyre ?? 1, range.tyre);
    // a smaller wheel leaves less room under the body
    const set = { ...next, tyre, ride: fit(next.ride, range.ride(tyre)) };
    range.set(set);
    setStance(set);
    next = set;
    // half a centimetre, or a hundredth of the size, is none
    const even = (n: number, by = 0.005) => Math.abs(n) < by ? 0 : n;
    writeCarStance(carId, { ...next, ride: even(next.ride), track: even(next.track), tyre: even(tyre - 1, 0.01) ? tyre : undefined });
  }

  useEffect(() => {
    if (!open) return;
    panel.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const outside = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || tile.current?.contains(target) || panel.current?.contains(target)) return;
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
    };
  }, [open]);

  const cm = (n: number) => {
    const whole = Math.round(n * 100);
    return (whole > 0 ? '+' : whole < 0 ? '−' : '') + Math.abs(whole) + ' ' + t('ride.cm');
  };
  // in steps of five millimetres (of a hundredth of the size), so none is a step of its own
  const slider = (label: string, value: number, { low, high }: { low: number; high: number }, shown: string,
    ends: [string, string], set: (n: number) => void, unit = 1000, step = 5) => (
    <div className={styles.setting}>
      <div className={styles.row}>
        <strong>{label}</strong>
        <span className={styles.hex}>{shown}</span>
      </div>
      <input type="range" className={styles.slider} aria-label={label}
        min={Math.ceil(low * unit / step) * step} max={Math.floor(high * unit / step) * step} step={step}
        value={Math.round(value * unit)} onChange={e => set(e.target.valueAsNumber / unit)} />
      <div className={styles.ends}><span>{ends[0]}</span><span>{ends[1]}</span></div>
    </div>
  );

  return (
    <>
      <button type="button" ref={tile} className={styles.ride} title={t('ride.title')} aria-label={t('ride.title')}
        aria-expanded={open} aria-controls={open ? panelId : undefined} onClick={() => setOpen(!open)}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" />
          <path d="M12 3v6.5M12 14.5V21M3.4 9.2l6.2 2M14.4 12.8l6.2 2M6.7 19.3l3.8-5.2M13.5 9.9l3.8-5.2" strokeWidth="1.6" />
        </svg>
      </button>
      {open && (
        <div ref={panel} id={panelId} className={styles.popover} role="dialog" aria-label={t('ride.title')}>
          {slider(t('ride.title'), stance.ride, range.ride(stance.tyre), cm(stance.ride), [t('ride.low'), t('ride.high')],
            ride => change({ ...stance, ride }))}
          {slider(t('ride.track'), stance.track, range.track, cm(stance.track), [t('ride.narrow'), t('ride.wide')],
            track => change({ ...stance, track }))}
          {slider(t('ride.tyre'), stance.tyre, range.tyre, Math.round(stance.tyre * 100) + '%', [t('ride.smaller'), t('ride.bigger')],
            tyre => change({ ...stance, tyre }), 100, 1)}
          {range.rims && (
            <PictureMenus menus={[{
              label: t('ride.rims'), current: rim, pick: (key?: string) => change({ ...stance, rim: key }),
              options: Object.keys(RIMS).map(key => ({
                key, name: t(`ride.rim.${key}` as 'ride.rim.five'), style: restyle(range.own, key, tint),
              })),
            }]} />
          )}
          <div className={styles.setting} role="radiogroup" aria-label={t('ride.tint')}>
            <strong>{t('ride.tint')}</strong>
            <div className={styles.tints}>
              {Object.entries(TINTS).map(([key, { color, finish }]) => (
                <button key={key} type="button" role="radio" aria-checked={tint === key} className={styles.tint}
                  style={{ background: finish === 'chrome' ? `linear-gradient(150deg,#fff,${color} 45%,#8d949b 62%,#f4f6f8)` : color }}
                  title={t(`ride.tint.${key}` as 'ride.tint.chrome')} aria-label={t(`ride.tint.${key}` as 'ride.tint.chrome')}
                  onClick={() => change({ ...stance, tint: key })} />
              ))}
            </div>
          </div>
          <div className={styles.row}>
            <span />
            <button type="button" className={styles.done} onClick={close}>{t('paint.done')}</button>
          </div>
        </div>
      )}
    </>
  );
}

const fit = (n: number, { low, high }: { low: number; high: number }) => Math.max(low, Math.min(high, n));

type Menu = { label: string; options: { key?: string; name: string; style: WheelStyle }[]; current?: string; pick: (key?: string) => void };

/**
 * Picks among wheels, side by side: each a button with the one on now drawn; the open one's
 * choices drawn close together under them all (the rim's shape, its colour).
 */
function PictureMenus({ menus }: { menus: (Menu | false)[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const listId = useId();
  const shown = menus.filter((menu): menu is Menu => !!menu);
  const chosen = (menu: Menu) => menu.options.find(option => option.key === menu.current) ?? menu.options[0];
  const list = open !== null ? shown[open] : undefined;
  return (
    <div className={styles.setting}>
      <div className={styles.menus}>
        {shown.map((menu, k) => (
          <div key={menu.label} className={styles.setting}>
            <strong>{menu.label}</strong>
            <button type="button" className={styles.rimButton} aria-haspopup="listbox" aria-expanded={open === k}
              aria-controls={open === k ? listId : undefined} onClick={() => setOpen(open === k ? null : k)}>
              <RimPicture style={chosen(menu).style} size={30} />
              <span>{chosen(menu).name}</span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden>
                <path d={open === k ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
              </svg>
            </button>
          </div>
        ))}
      </div>
      {list && (
        <div id={listId} className={styles.rimList} role="listbox" aria-label={list.label}>
          {list.options.map(option => (
            <button key={option.key ?? 'own'} type="button" role="option" aria-selected={option === chosen(list)}
              title={option.name} aria-label={option.name} onClick={() => { list.pick(option.key); setOpen(null); }}>
              <RimPicture style={option.style} size={52} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RimPicture({ style, size }: { style: WheelStyle; size: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const key = JSON.stringify(style);
  useEffect(() => { if (canvas.current) drawRim(canvas.current, style); }, [key]);
  const pixels = Math.round(size * Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  return <canvas ref={canvas} width={pixels} height={pixels} style={{ width: size, height: size }} aria-hidden />;
}
