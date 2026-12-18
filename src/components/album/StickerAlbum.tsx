'use client';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type WheelEvent as ReactWheelEvent } from 'react';
import { cardNumber, cars, compareCards, displayTopKmh, vehicleName, type Car } from '@/config/vehicle.config';
import { asset } from '@/config/basePath';
import { formatNumber, t } from '@/i18n';
import { useLang } from '@/i18n/react';
import { closeStudio, sticker } from './stickerShots';
import styles from './StickerAlbum.module.css';

/**
 * Settings → Garage: the comic's last pages, a sticker album. Every vehicle has its panel,
 * by its card number; the ones in the garage are stuck in (a photo of the car as it is
 * painted now), the rest are empty frames with their captions, faded. The cover is the
 * comic's own. Leaves turn by a click on a page, by dragging a page across, by the arrows
 * or the mouse wheel.
 */

const PER_PAGE = 5;
const PAGES = 8;
/** leaves: the cover with page 1 on its back, then pages 2/3 … 6/7, and page 8 with the back cover */
const LEAVES = PAGES / 2 + 1;
const SPREADS = PAGES / 2;

const album = [...cars].sort(compareCards);

export default function StickerAlbum({ owned, onClose, open = 0 }: {
  owned: readonly string[]; onClose: () => void;
  /** leaves already turned when it opens (0: shut, on its cover) */
  open?: number;
}) {
  useLang();
  const have = useMemo(() => new Set(owned), [owned]);
  const found = album.filter(car => have.has(car.id)).length;
  const book = useRef<HTMLDivElement>(null);
  const leaves = useRef<(HTMLDivElement | null)[]>([]);
  const [turned, setTurned] = useState(() => Math.max(0, Math.min(LEAVES, open)));
  const photos = usePhotos(have, turned);
  const flip = useFlip(book, leaves, turned, setTurned);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat && e.code === 'Escape') return;
      if (e.code === 'Escape') onClose();
      else if (e.code === 'ArrowRight' || e.code === 'PageDown' || e.code === 'KeyD' || e.code === 'Space') flip.go(1);
      else if (e.code === 'ArrowLeft' || e.code === 'PageUp' || e.code === 'KeyA') flip.go(-1);
      else if (e.code === 'Home') flip.to(0);
      else if (e.code === 'End') flip.to(LEAVES);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, flip]);

  const page = (n: number) => <Page n={n} have={have} photos={photos} />;
  const faces: [ReactNode, ReactNode][] = [
    [<Cover key="c" found={found} />, page(0)],
    [page(1), page(2)],
    [page(3), page(4)],
    [page(5), page(6)],
    [page(7), <BackCover key="b" />],
  ];
  const spread = turned === 0 ? t('album.cover') : turned > SPREADS ? t('album.back') : t('album.spread', { n: turned, of: SPREADS });

  return (
    <div className={styles.backdrop} role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <section className={styles.shell} role="dialog" aria-label={t('album.title')}>
        <div ref={book} className={styles.book} onPointerDown={flip.down} onWheel={flip.wheel}>
          {faces.map(([front, back], i) => (
            <div key={i} ref={el => { leaves.current[i] = el; }} className={styles.leaf}>
              <div className={`${styles.face} ${styles.front}`}>{front}<i className={styles.shade} /></div>
              <div className={`${styles.face} ${styles.back}`}>{back}<i className={styles.shade} /></div>
            </div>
          ))}
        </div>
        <footer className={styles.bar}>
          <button type="button" className={styles.arrow} onClick={() => flip.go(-1)} disabled={turned === 0} aria-label={t('album.prev')}>‹</button>
          <span className={styles.where}>{spread} · {t('album.found', { n: found, of: album.length })}</span>
          <button type="button" className={styles.arrow} onClick={() => flip.go(1)} disabled={turned === LEAVES} aria-label={t('album.next')}>›</button>
          <button type="button" className={styles.close} onClick={onClose}>{t('album.close')}</button>
        </footer>
      </section>
    </div>
  );
}

/** The stickers of the cars we have, taken one by one as the album opens: the open pages' first. */
function usePhotos(have: ReadonlySet<string>, turned: number) {
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const open = useRef(turned);
  open.current = turned;
  useEffect(() => {
    let live = true;
    (async () => {
      const left = album.filter(car => have.has(car.id));
      while (left.length && live) {
        // the pages in view: the first one on the cover, the last one on the back
        const shown = open.current === 0 ? [0] : open.current > SPREADS ? [PAGES - 1] : [2 * open.current - 2, 2 * open.current - 1];
        const far = (car: Car) => Math.min(...shown.map(n => Math.abs(Math.floor(album.indexOf(car) / PER_PAGE) - n)));
        const car = left.reduce((best, next) => far(next) < far(best) ? next : best);
        left.splice(left.indexOf(car), 1);
        try {
          const url = await sticker(car);
          if (!live) return;
          setPhotos(p => p[car.id] === url ? p : { ...p, [car.id]: url });
        } catch (error) {
          console.warn('No sticker for', car.id, error);
        }
      }
      if (live) closeStudio();
    })();
    return () => { live = false; closeStudio(); };
  }, [have]);
  return photos;
}

function Cover({ found }: { found: number }) {
  return (
    <div className={styles.cover}>
      <img src={asset('/album/cover.webp')} alt="" draggable={false} />
      <div className={styles.coverBadge}>
        <b>{t('album.title')}</b>
        <span>{t('album.found', { n: found, of: album.length })}</span>
      </div>
    </div>
  );
}

function BackCover() {
  return (
    <div className={styles.backCover}>
      <div className={styles.backBrand}>omni rider</div>
      <p>{t('album.backNote')}</p>
    </div>
  );
}

function Page({ n, have, photos }: { n: number; have: ReadonlySet<string>; photos: Record<string, string> }) {
  const slots = Array.from({ length: PER_PAGE }, (_, i) => album[n * PER_PAGE + i]);
  return (
    <div className={`${styles.page} ${n % 2 ? styles.right : styles.left}`}>
      <div className={styles.panels}>
        {slots.map((car, i) => car
          ? <Slot key={car.id} car={car} wide={i === 0} have={have.has(car.id)} photo={photos[car.id]} tilt={tiltOf(car.id)} />
          : <div key={'end' + i} className={`${styles.panel} ${styles.ending}`}><p className={styles.caption}>{t('album.continued')}</p></div>)}
      </div>
      <span className={styles.folio}>{n + 1}</span>
    </div>
  );
}

function Slot({ car, wide, have, photo, tilt }: { car: Car; wide: boolean; have: boolean; photo?: string; tilt: number }) {
  return (
    <div className={`${styles.panel}${wide ? ' ' + styles.wide : ''}${have ? '' : ' ' + styles.missing}`}
      style={{ '--tint': car.color } as CSSProperties}>
      {have && (
        <div className={styles.sticker} style={{ transform: `rotate(${tilt}deg)` }}>
          {photo ? <img src={photo} alt="" draggable={false} /> : <i className={styles.developing} />}
        </div>
      )}
      <p className={styles.caption}>{vehicleName(car)}</p>
      <span className={styles.number}>№{cardNumber(car)}</span>
      <span className={styles.stats}>
        {t('car.topValue', { n: formatNumber(displayTopKmh(car.maxSpeed)) })} · {formatNumber(car.maxHp)} HP
      </span>
    </div>
  );
}

/** each sticker stuck in a little crooked, the same way every time */
function tiltOf(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return (((h >>> 0) % 1000) / 1000 - 0.5) * 2.4;
}

/**
 * The leaves' turning, by hand: each leaf's angle eases to where it belongs (0 on the right,
 * −180 on the left) or follows the pointer while dragged, its edge under the cursor. Drawn
 * straight into the leaves' styles, not through React, frame by frame.
 */
function useFlip(
  book: RefObject<HTMLDivElement | null>,
  leaves: RefObject<(HTMLDivElement | null)[]>,
  turned: number,
  setTurned: (n: number) => void,
) {
  const state = useRef({ angles: Array.from({ length: LEAVES }, (_, i): number => i < turned ? -180 : 0), turned, drag: null as null | { leaf: number; angle: number }, frame: 0, last: 0, wheelAt: 0 });
  state.current.turned = turned;

  const api = useMemo(() => {
    const s = state.current;
    const draw = () => {
      const list = leaves.current;
      const pageW = (book.current?.clientWidth ?? 0) / 2;
      for (let i = 0; i < LEAVES; i++) {
        const leaf = list[i];
        if (!leaf) continue;
        const a = s.angles[i];
        const moving = (a < -0.5 && a > -179.5) || s.drag?.leaf === i;
        leaf.style.transform = `rotateY(${a}deg)`;
        leaf.style.zIndex = String(moving ? 3 * LEAVES : a < -90 ? i + 1 : LEAVES * 2 - i);
        leaf.style.setProperty('--bend', String(Math.sin((-a * Math.PI) / 180)));
      }
      // shut, the cover sits in the middle; open on the back cover, that does
      const first = -s.angles[0] / 180, lastLeaf = -s.angles[LEAVES - 1] / 180;
      if (book.current) book.current.style.transform = `translateX(${(pageW / 2) * (-(1 - first) + lastLeaf)}px)`;
    };
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - s.last) / 1000);
      s.last = now;
      let busy = false;
      for (let i = 0; i < LEAVES; i++) {
        const goal = s.drag?.leaf === i ? s.drag.angle : i < s.turned ? -180 : 0;
        const a = s.angles[i];
        // a leaf the hand lets go falls the rest of the way a little faster than one sent by a click
        const next = a + (goal - a) * (1 - Math.exp(-dt * (s.drag?.leaf === i ? 22 : 6.5)));
        s.angles[i] = Math.abs(goal - next) < 0.15 ? goal : next;
        if (s.angles[i] !== goal) busy = true;
      }
      draw();
      s.frame = busy || s.drag ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => {
      if (s.frame) return;
      s.last = performance.now();
      s.frame = requestAnimationFrame(tick);
    };
    const to = (n: number) => {
      const next = Math.max(0, Math.min(LEAVES, n));
      if (next === s.turned) return;
      s.turned = next;
      setTurned(next);
      wake();
    };
    const go = (step: number) => to(s.turned + step);

    const down = (e: ReactPointerEvent) => {
      if (e.button !== 0 || !book.current) return;
      const target = e.target as HTMLElement;
      if (target.closest('button')) return;
      const box = book.current.getBoundingClientRect();
      const pageW = box.width / 2;
      const spine = box.left + pageW;
      const startX = e.clientX;
      const side = startX > spine ? 1 : -1;
      // the leaf that lies on top on that side
      const leaf = side > 0 ? s.turned : s.turned - 1;
      if (leaf < 0 || leaf >= LEAVES) return;
      e.preventDefault();
      const el = e.currentTarget as HTMLElement;
      el.setPointerCapture(e.pointerId);
      let moved = false;
      const move = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientX - startX) < 6) return;
        moved = true;
        const x = Math.max(-1, Math.min(1, (ev.clientX - spine) / pageW));
        s.drag = { leaf, angle: (-Math.acos(x) * 180) / Math.PI };
        wake();
      };
      const up = (ev: PointerEvent) => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        const drag = s.drag;
        s.drag = null;
        if (!moved) { go(side); return; }
        // past the middle, or flicked that way, it goes over
        const over = ev.type !== 'pointercancel' && drag != null && drag.angle < -90;
        to(over ? leaf + 1 : leaf);
        wake();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    };
    const wheel = (e: ReactWheelEvent) => {
      const now = performance.now();
      if (Math.abs(e.deltaY) + Math.abs(e.deltaX) < 4 || now - s.wheelAt < 380) return;
      s.wheelAt = now;
      go((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1);
    };
    return { go, to, down, wheel, draw, stop: () => cancelAnimationFrame(s.frame) };
  }, [book, leaves, setTurned]);

  useEffect(() => {
    api.draw();
    const onResize = () => api.draw();
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('resize', onResize); api.stop(); };
  }, [api]);
  return api;
}
