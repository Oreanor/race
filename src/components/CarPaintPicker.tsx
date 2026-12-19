import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { loadCarDecals, loadCarPaint, loadCarStance, writeCarDecals, writeCarInsignia, writeCarPaint, writeCarStance, type CarStance } from '@/game/save';
import { t } from '@/i18n';
import { toneId, TONES, type GaragePaint, type Tone } from '@/rendering/vehicleLayer/garagePaint';
import { RIMS, TINTS, restyle, type StanceRange } from '@/rendering/vehicleLayer/carStance';
import type { WheelStyle } from '@/rendering/vehicleLayer/wheel/wheelStyle';
import { drawArmyInsignia, drawInsignia, INSIGNIA, type InsigniaKey } from '@/rendering/vehicleLayer/insignia';
import { drawRim } from './rimPicture';
import styles from './CarPaintPicker.module.css';

/**
 * What of a car can be changed, beside its numbers: its paint and its wheels, and the makers'
 * stripes where they are a layer of their own (on the rest they are part of the paint).
 * With `open` (the menu) they stand open there; without it they are two buttons, each opening
 * over the card (the showroom in town).
 */
export function CarTools({ carId, paint, decals, stance, open }: {
  carId: string; paint?: GaragePaint; decals?: Stripes; stance?: StanceRange; open?: boolean;
}) {
  // in the menu: a row of titled squares (the body's colour with what is stuck on it, the rims), each
  // dropping its choices, and the wheels' three short sliders under them
  if (open) return (
    <div className={styles.open}>
      {/* the body's colour, and under it what is stuck on the body (stripes, markings), as the
          wheels' column has the rims over their colour */}
      {paint && (
        <Section title={t('tools.body')} area="body">
          <div className={`${styles.squares} ${styles.bodySquares}`}>
            {/* a beast's second main colour (underside, panels) and its stripes, in a row beside the
                body's: the column stays as tall as a car's */}
            <div className={styles.toneRow}>
              {/* a model in its own colours (the battle tank) changes only its markings */}
              {!paint.fixed && <BodyMenu saveId={carId} tone={paint} label={t('paint.title')} />}
              {paint.tones && TONES.map(key => <BodyMenu key={key} saveId={toneId(carId, key)} tone={paint.tones![key]} label={t(`paint.${key}`)} />)}
            </div>
            {decals && <Decals carId={carId} paint={paint} decals={decals} />}
            {paint.insignia && <InsigniaMenu carId={carId} paint={paint} />}
          </div>
        </Section>
      )}
      {stance && <OpenStance carId={carId} range={stance} />}
    </div>
  );
  return (
    <div className={styles.tools}>
      <div className={styles.buttons}>
        {paint && !paint.fixed ? <Picker carId={carId} paint={paint} /> : (
          <button type="button" className={styles.tile} disabled title={t('paint.unavailable')} aria-label={t('paint.unavailable')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <circle cx="12" cy="12" r="9" /><path d="M6 6l12 12" />
            </svg>
          </button>
        )}
        {stance && <CarStancePicker carId={carId} stance={stance} />}
        {paint && decals && <Decals carId={carId} paint={paint} decals={decals} />}
      </div>
    </div>
  );
}

function Section({ title, area, children }: { title: string; area: string; children: ReactNode }) {
  return (
    <section className={styles.section} aria-label={title} style={{ gridArea: area }}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** The fighter's national markings: a square showing the one on, the rest in a grid under it. */
function InsigniaMenu({ carId, paint }: { carId: string; paint: GaragePaint }) {
  const [key, setKey] = useState(() => paint.insignia?.key ?? NONE);
  return (
    <SquareMenu label={t('insignia.title')} bare current={key} pick={next => {
      const chosen = next === NONE ? undefined : next;
      paint.insignia?.set(chosen);
      setKey(next);
      writeCarInsignia(carId, chosen);
    }} options={[NONE, ...INSIGNIA].map(option => ({
      key: option, name: t(`insignia.${option}` as 'insignia.none'),
      face: (size: number) => <InsigniaPicture insignia={option === NONE ? undefined : option as InsigniaKey} size={size} army={paint.insignia?.army} />,
    }))} />
  );
}
const NONE = 'none';

function InsigniaPicture({ insignia, size, army }: { insignia?: InsigniaKey; size: number; army?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const pixels = Math.round(size * Math.min(2, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  useEffect(() => {
    const g = canvas.current?.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, pixels, pixels);
    if (insignia) (army ? drawArmyInsignia : drawInsignia)(g, insignia, pixels);
  }, [insignia, pixels, army]);
  // none: an empty dashed ring
  return insignia ? <canvas ref={canvas} width={pixels} height={pixels} style={{ width: size, height: size }} aria-hidden />
    : <span className={styles.noInsignia} style={{ width: size, height: size }} aria-hidden />;
}

/** A car's stripes as a layer of their own: worn unless told not to, or only when asked. */
type Stripes = { byDefault: boolean };

/** The makers' stripes on or off, a sticker button; without them the body is one plain colour. */
function Decals({ carId, paint, decals: { byDefault } }: { carId: string; paint: GaragePaint; decals: Stripes }) {
  const [on, setOn] = useState(() => loadCarDecals(carId, byDefault));
  return (
    <button type="button" className={styles.decals} aria-pressed={on} title={t('paint.decals')} aria-label={t('paint.decals')}
      onClick={() => { paint.decals.value = on ? 0 : 1; setOn(!on); writeCarDecals(carId, !on, byDefault); }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" />
        <path d="M15 3v4a2 2 0 0 0 2 2h4" /><path d="M7 16 15 8M7 12l4-4" strokeWidth="1.6" />
      </svg>
    </button>
  );
}

/**
 * The colours a body can be painted, one click each. On top white, the metallics (shown with a
 * sheen) and black, after the car's own colour; under them the rainbow, a column a colour:
 * warmer above, the plain one, cooler below (yellow: tangerine, yellow, lemon).
 */
const NEUTRALS = ['#f3f2ec', '#c2c6ca', '#555b61', '#16181a'];
const METALLIC = new Set(['#c2c6ca', '#555b61']);
const RAINBOW = [
  ['#e0553a', '#c8262e', '#9e1838'], // coral, red, cherry
  ['#e05a24', '#e8742a', '#eb9a2c'], // red-orange, orange, amber
  ['#f29a1e', '#ecc22e', '#e4dc3e'], // tangerine, yellow, lemon
  ['#7fae38', '#3f9a45', '#23866a'], // yellow-green, green, sea green
  ['#2fae9c', '#2aa0b8', '#2a86c4'], // turquoise, cyan, sky
  ['#1f7fb8', '#2459b0', '#3a48b0'], // turquoise blue, blue, blue-violet
  ['#8a3a8e', '#6a3d9a', '#5640a8'], // plum, violet, indigo
];
// row by row, for a grid a rainbow colour wide
const SHADES = [0, 1, 2].flatMap(row => RAINBOW.map(column => column[row]));

/** A paint's colour (the body's, or a beast's other two), and picking (and saving, under `saveId`) another. */
function usePaint(saveId: string, paint: Tone) {
  const [hex, setHex] = useState(() => '#' + paint.color.getHexString());
  return {
    hex,
    pick(color: string) {
      paint.color.set(color);
      const set = '#' + paint.color.getHexString();
      setHex(set);
      const custom = set === paint.stock ? undefined : set;
      if (custom !== loadCarPaint(saveId)) writeCarPaint(saveId, custom);
    },
  };
}

/** The colours side by side, the car's own first; the one on now marked. */
function Swatches({ paint, mixing: { hex, pick }, titled }: { paint: GaragePaint; mixing: ReturnType<typeof usePaint>; titled?: boolean }) {
  const own = paint.stock.toLowerCase();
  // the first row the car's own and the neutrals, padded out, so each rainbow colour keeps its column
  const top = [own, ...NEUTRALS.filter(colour => colour !== own)];
  const colours: (string | null)[] = [...top, ...Array(RAINBOW.length - top.length).fill(null), ...SHADES];
  return (
    <>
      {titled && <div className={styles.row}><strong>{t('paint.title')}</strong></div>}
      <div className={styles.swatches} role="radiogroup" aria-label={t('paint.title')}>
        {colours.map((colour, k) => colour === null ? <span key={k} /> : (
          <button key={k} type="button" role="radio" aria-checked={colour === hex.toLowerCase() && (k === 0 || colour !== own)}
            className={k === 0 ? `${styles.colour} ${styles.own}` : styles.colour}
            style={{ background: paintFace(colour) }}
            title={k === 0 ? t('paint.stock') : colour.toUpperCase()} aria-label={k === 0 ? t('paint.stock') : colour.toUpperCase()}
            onClick={() => pick(colour)} />
        ))}
      </div>
    </>
  );
}

/** A paint's colour in the menu: a square of the colour on, the palette dropping from it. */
function BodyMenu({ saveId, tone: paint, label }: { saveId: string; tone: Tone; label: string }) {
  const { hex, pick } = usePaint(saveId, paint);
  const own = paint.stock.toLowerCase();
  const top = [own, ...NEUTRALS.filter(colour => colour !== own)];
  const colours = [...top, ...Array(RAINBOW.length - top.length).fill(null), ...SHADES] as (string | null)[];
  const current = hex.toLowerCase() === own ? 'c0' : `c${colours.indexOf(hex.toLowerCase())}`;
  return (
    <SquareMenu label={label} bare columns={RAINBOW.length} listFace={26} current={current}
      pick={key => pick(colours[Number(key.slice(1))]!)}
      options={colours.map((colour, k) => colour === null ? { key: `c${k}`, name: '', blank: true, face: () => null } : {
        key: `c${k}`, name: k === 0 ? t('paint.stock') : colour.toUpperCase(),
        face: (size: number) => <span className={k === 0 ? `${styles.swatch} ${styles.own}` : styles.swatch}
          style={{ width: size, height: size, background: paintFace(colour) }} />,
      })} />
  );
}

const paintFace = (colour: string) =>
  METALLIC.has(colour) ? `linear-gradient(150deg,#fff8,${colour} 45%,#0003 70%,${colour})` : colour;

/** Closes what is open on a click outside `inside` (but the car's preview) and on Escape. */
function useDismiss(open: boolean, inside: () => (Element | null | undefined)[], close: (escaped: boolean) => void) {
  useEffect(() => {
    if (!open) return;
    const outside = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element) || inside().some(el => el?.contains(target))) return;
      // Allow spinning and zooming the preview meanwhile.
      if (!target.closest('.car-preview')) close(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      close(true);
    };
    document.addEventListener('click', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('click', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [open]);
}

function Picker({ carId, paint }: { carId: string; paint: GaragePaint }) {
  const [open, setOpen] = useState(false);
  const mixing = usePaint(carId, paint);
  const hex = mixing.hex;
  const { r, g, b } = paint.color;
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.21;
  const tile = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  function close() {
    setOpen(false);
    tile.current?.focus({ preventScroll: true });
  }

  useDismiss(open, () => [tile.current, panel.current], escaped => escaped ? close() : setOpen(false));
  useEffect(() => {
    if (open) panel.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open]);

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
          <Swatches paint={paint} mixing={mixing} titled />
          {paint.insignia && <InsigniaMenu carId={carId} paint={paint} />}
          <div className={styles.row}>
            <span />
            <button type="button" className={styles.done} onClick={close}>{t('paint.done')}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** How the car stands on its wheels as it is set, and saving it. */
function useStance(carId: string, range: StanceRange) {
  const [stance, setStance] = useState(() => {
    const saved = loadCarStance(carId);
    const tyre = fit(saved.tyre ?? 1, range.tyre);
    return { ...saved, tyre, ride: fit(saved.ride, range.ride(tyre)), track: fit(saved.track, range.track) };
  });
  function change(next: CarStance) {
    const tyre = fit(next.tyre ?? 1, range.tyre);
    // a smaller wheel leaves less room under the body
    const set = { ...next, tyre, ride: fit(next.ride, range.ride(tyre)) };
    range.set(set);
    setStance(set);
    // half a centimetre, or a hundredth of the size, is none
    const even = (n: number, by = 0.005) => Math.abs(n) < by ? 0 : n;
    writeCarStance(carId, { ...set, ride: even(set.ride), track: even(set.track), tyre: even(tyre - 1, 0.01) ? tyre : undefined });
  }
  return { stance, change };
}

/**
 * The wheels: how the car stands on them (the body's height, the track), their size, and the
 * rims' shape and colour, each a square showing the one on now that drops down the rest.
 */
function StanceSettings({ range, stance, change, part }: { range: StanceRange; part?: 'sliders' | 'squares' } & ReturnType<typeof useStance>) {
  const rim = stance.rim ?? range.rim, tint = stance.tint ?? range.tint;
  const cm = (n: number) => {
    const whole = Math.round(n * 100);
    return (whole > 0 ? '+' : whole < 0 ? '−' : '') + Math.abs(whole) + ' ' + t('ride.cm');
  };
  // one short line each: the name, the slider (its ends its title), the value;
  // in steps of five millimetres (of a hundredth of the size), so none is a step of its own
  const slider = (label: string, value: number, { low, high }: { low: number; high: number }, shown: string,
    ends: [string, string], set: (n: number) => void, unit = 1000, step = 5) => (
    <label className={styles.slide}>
      <strong>{label}</strong>
      <input type="range" className={styles.slider} title={`${ends[0]} – ${ends[1]}`}
        min={Math.ceil(low * unit / step) * step} max={Math.floor(high * unit / step) * step} step={step}
        value={Math.round(value * unit)} onChange={e => set(e.target.valueAsNumber / unit)} />
      <span className={styles.hex}>{shown}</span>
    </label>
  );
  const swatch = (key: string) => {
    const { color, finish } = TINTS[key as keyof typeof TINTS];
    return <span className={styles.swatch}
      style={{ background: finish === 'chrome' ? `linear-gradient(150deg,#fff,${color} 45%,#8d949b 62%,#f4f6f8)` : color }} />;
  };
  const sliders = (
    <>
      {slider(t('ride.title'), stance.ride, range.ride(stance.tyre), cm(stance.ride), [t('ride.low'), t('ride.high')],
        ride => change({ ...stance, ride }))}
      {slider(t('ride.track'), stance.track, range.track, cm(stance.track), [t('ride.narrow'), t('ride.wide')],
        track => change({ ...stance, track }))}
      {slider(t('ride.tyre'), stance.tyre, range.tyre, Math.round(stance.tyre * 100) + '%', [t('ride.smaller'), t('ride.bigger')],
        tyre => change({ ...stance, tyre }), 100, 1)}
    </>
  );
  const bare = part === 'squares';
  const squares = (
      <div className={styles.squares}>
        {range.rims && (
          <SquareMenu label={t('ride.rims')} bare={bare} current={rim} pick={key => change({ ...stance, rim: key })}
            options={Object.keys(RIMS).map(key => ({
              key, name: t(`ride.rim.${key}` as 'ride.rim.five'),
              face: (size: number) => <RimPicture style={restyle(range.own, key, tint)} size={size} />,
            }))} />
        )}
        <SquareMenu label={t('ride.tint')} bare={bare} current={tint} pick={key => change({ ...stance, tint: key })}
          options={Object.keys(TINTS).map(key => ({ key, name: t(`ride.tint.${key}` as 'ride.tint.chrome'), face: () => swatch(key) }))} />
      </div>
  );
  if (part === 'sliders') return sliders;
  if (part === 'squares') return squares;
  return <>{sliders}{squares}</>;
}

/** The wheels in the menu, a group under the body's: the rims' two squares one over the other, the sliders beside them. */
function OpenStance({ carId, range }: { carId: string; range: StanceRange }) {
  const setting = useStance(carId, range);
  return (
    <Section title={t('tools.wheels')} area="wheels">
      <div className={styles.wheels}>
        <StanceSettings range={range} part="squares" {...setting} />
        <div className={styles.group}><StanceSettings range={range} part="sliders" {...setting} /></div>
      </div>
    </Section>
  );
}

/** The wheels behind a button, opening over the card. */
function CarStancePicker({ carId, stance: range }: { carId: string; stance: StanceRange }) {
  const [open, setOpen] = useState(false);
  const setting = useStance(carId, range);
  const tile = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const panelId = useId();

  function close() {
    setOpen(false);
    tile.current?.focus({ preventScroll: true });
  }

  useDismiss(open, () => [tile.current, panel.current], escaped => escaped ? close() : setOpen(false));
  useEffect(() => {
    if (open) panel.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [open]);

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
          <StanceSettings range={range} {...setting} />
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

/** `blank`: an empty cell in the grid, to keep the others in their columns. */
type Option = { key: string; name: string; face: (size: number) => ReactNode; blank?: boolean };

/**
 * A square showing the choice on now; a click opens the rest above it, drawn, without
 * names (they are the squares' titles).
 */
function SquareMenu({ label, options, current, pick, bare, columns, listFace = 40 }: {
  label: string; options: Option[]; current: string; pick: (key: string) => void;
  /** no name beside the square (the group's title says it) */
  bare?: boolean;
  columns?: number;
  listFace?: number;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const chosen = options.find(option => option.key === current && !option.blank) ?? options[0];
  useDismiss(open, () => [button.current, list.current], escaped => {
    setOpen(false);
    if (escaped) button.current?.focus({ preventScroll: true });
  });
  return (
    <div className={styles.square}>
      {!bare && <strong>{label}</strong>}
      <button type="button" ref={button} className={styles.squareButton} title={chosen.name} aria-label={`${label}: ${chosen.name}`}
        aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} onClick={() => setOpen(!open)}>
        {chosen.face(28)}
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" aria-hidden>
          <path d={open ? 'm6 15 6-6 6 6' : 'm6 9 6 6 6-6'} />
        </svg>
      </button>
      {open && (
        <div ref={list} id={listId} className={styles.squareList} role="listbox" aria-label={label}
          // in one or two even rows, or six wide when there are many
          style={{ gridTemplateColumns: `repeat(${columns ?? (options.length > 5 ? Math.min(6, Math.ceil(options.length / 2)) : options.length)},auto)` }}>
          {options.map(option => option.blank ? <span key={option.key} /> : (
            <button key={option.key} type="button" role="option" aria-selected={option === chosen}
              title={option.name} aria-label={option.name} onClick={() => { pick(option.key); setOpen(false); }}>
              {option.face(listFace)}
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
