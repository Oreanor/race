'use client';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { cardNumber, cars, compareCards, displayTopKmh, vehicleName, type Car } from '@/config/vehicle.config';
import { asset } from '@/config/basePath';
import { formatNumber, t } from '@/i18n';
import { useLang } from '@/i18n/react';
import { BrandWheel } from '../BrandWheel';
import { backdrop } from '../CarCarousel';
import { closeStudio, sticker } from './stickerShots';
import styles from './StickerAlbum.module.css';

/**
 * Settings → Garage: the comic's last pages, an album of the cards. Every vehicle has its place,
 * by its card number, two to a row and five rows to a page; the ones in the garage are stuck in
 * as the menu's cards (a picture of the car as it is painted and posed there), the rest are
 * empty frames with all their writing, faded. The cover is the comic's own. A click on a page,
 * the arrows or the keys turn one leaf over: a single CSS animation, nothing redrawn meanwhile.
 */

const COLUMNS = 2;
const ROWS = 5;
const PER_PAGE = COLUMNS * ROWS;
/** the width the menu's card is laid out at (StickerAlbum.module.css .card) */
const CARD_WIDTH = 560;

const album = [...cars].sort(compareCards);
const PAGES = Math.ceil(album.length / PER_PAGE / 2) * 2;
/** 0 is the cover, then the spreads */
const VIEWS = 1 + PAGES / 2;

/** how long a leaf takes to turn over */
const TURN_MS = 620;

type Flip = { from: number; to: number };

export default function StickerAlbum({ owned, onClose, open = 0 }: {
  owned: readonly string[]; onClose: () => void;
  /** what it opens on: 0 the cover, 1… a spread */
  open?: number;
}) {
  useLang();
  const have = useMemo(() => new Set(owned), [owned]);
  const found = album.filter(car => have.has(car.id)).length;
  const [view, setView] = useState(() => Math.max(0, Math.min(VIEWS - 1, open)));
  const [flip, setFlip] = useState<Flip | null>(null);
  // the pictures wait while a leaf is in the air: taking one holds the page up for a moment
  const turning = useRef(false);
  turning.current = flip !== null;
  const photos = usePhotos(have, flip?.to ?? view, turning);

  const go = useCallback((step: number) => {
    if (turning.current) return;
    const to = Math.max(0, Math.min(VIEWS - 1, view + step));
    if (to === view) return;
    turning.current = true;
    setFlip({ from: view, to });
  }, [view]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.repeat && e.code === 'Escape') return;
      if (e.code === 'Escape') onClose();
      else if (e.code === 'ArrowRight' || e.code === 'PageDown' || e.code === 'KeyD') go(1);
      else if (e.code === 'ArrowLeft' || e.code === 'PageUp' || e.code === 'KeyA') go(-1);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, go]);

  // the menu's card is laid out at its own width and drawn at the album's
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current!;
    const fit = () => {
      // a ruler a card wide: there is no card to measure on the cover
      const ruler = el.querySelector<HTMLElement>('.' + styles.ruler);
      if (ruler) el.style.setProperty('--z', String(ruler.clientWidth / CARD_WIDTH));
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, []);

  // One leaf turns, nothing else moves: a CSS animation on the compositor, played once.
  const leaf = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!flip || !leaf.current) return;
    const forward = flip.to > flip.from;
    const turned = [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-180deg)' }];
    const easing = 'cubic-bezier(.45,.05,.3,1)';
    const turn = leaf.current.animate(forward ? turned : [...turned].reverse(), { duration: TURN_MS, easing, fill: 'forwards' });
    // the light on it: darkest as it stands up
    const shades = [...leaf.current.querySelectorAll('.' + styles.shade)].map(el =>
      el.animate([{ opacity: 0 }, { opacity: .45 }, { opacity: 0 }], { duration: TURN_MS, easing }));
    // (a timer as well: a page out of sight never finishes its animations)
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setView(flip.to);
      setFlip(null);
    };
    turn.onfinish = finish;
    const late = window.setTimeout(finish, TURN_MS + 150);
    return () => { window.clearTimeout(late); turn.cancel(); shades.forEach(a => a.cancel()); };
  }, [flip]);

  const left = (v: number) => v === 0 ? null : <Page n={2 * v - 2} have={have} photos={photos} />;
  const right = (v: number) => v === 0 ? <Cover onOpen={() => go(1)} /> : <Page n={2 * v - 1} have={have} photos={photos} />;
  // while a leaf turns: the pages it uncovers lie under it, its own two sides are the leaf
  const lo = flip ? Math.min(flip.from, flip.to) : view;
  const hi = flip ? Math.max(flip.from, flip.to) : view;
  const shut = (flip ? flip.to : view) === 0;
  const where = view === 0 ? t('album.cover') : t('album.spread', { n: view, of: VIEWS - 1 });
  return (
    <div ref={root} className={styles.backdrop} role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <i className={styles.ruler} aria-hidden />
      <section className={styles.shell} role="dialog" aria-label={t('album.title')}>
        <div className={`${styles.book}${shut ? ' ' + styles.shut : ''}`}
          onClick={e => { if (!(e.target as HTMLElement).closest('button')) go(e.clientX > e.currentTarget.getBoundingClientRect().left + e.currentTarget.clientWidth / 2 ? 1 : -1); }}>
          <div className={styles.half}>{left(lo)}</div>
          <div className={styles.half}>{right(hi)}</div>
          {flip && (
            <div ref={leaf} className={styles.leaf} style={{ transform: flip.to > flip.from ? undefined : 'rotateY(-180deg)' }}>
              <div className={`${styles.face} ${styles.front}`}>{right(lo)}<i className={styles.shade} /></div>
              <div className={`${styles.face} ${styles.back}`}>{left(hi)}<i className={styles.shade} /></div>
            </div>
          )}
        </div>
        <footer className={styles.bar}>
          <button type="button" className={styles.arrow} onClick={() => go(-1)} disabled={view === 0} aria-label={t('album.prev')}>‹</button>
          <span className={styles.where}>{where} · {t('album.found', { n: found, of: album.length })}</span>
          <button type="button" className={styles.arrow} onClick={() => go(1)} disabled={view === VIEWS - 1} aria-label={t('album.next')}>›</button>
          <button type="button" className={styles.close} onClick={onClose}>{t('album.close')}</button>
        </footer>
      </section>
    </div>
  );
}

function Cover({ onOpen }: { onOpen: () => void }) {
  return (
    <button type="button" className={styles.cover} onClick={onOpen} aria-label={t('album.next')}>
      <img src={asset('/album/cover.webp')} alt="" draggable={false} />
    </button>
  );
}

/** The pictures of the cars we have, taken one by one as the album opens: the pages in view first. */
function usePhotos(have: ReadonlySet<string>, view: number, turning: RefObject<boolean>) {
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const open = useRef(view);
  open.current = view;
  useEffect(() => {
    let live = true;
    const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
    (async () => {
      const left = album.filter(car => have.has(car.id));
      while (left.length && live) {
        // never while a leaf turns, and a breath between pictures for the page to answer
        while (turning.current && live) await pause(80);
        await pause(30);
        if (!live) return;
        const shown = open.current === 0 ? [0, 1] : [2 * open.current - 2, 2 * open.current - 1];
        const far = (car: Car) => Math.min(...shown.map(n => Math.abs(Math.floor(album.indexOf(car) / PER_PAGE) - n)));
        const car = left.reduce((best, next) => far(next) < far(best) ? next : best);
        left.splice(left.indexOf(car), 1);
        try {
          const url = await sticker(car);
          if (!live) return;
          setPhotos(p => p[car.id] === url ? p : { ...p, [car.id]: url });
        } catch (error) {
          console.warn('No picture for the card of', car.id, error);
        }
      }
      if (live) closeStudio();
    })();
    return () => { live = false; closeStudio(); };
  }, [have, turning]);
  return photos;
}

function Page({ n, have, photos }: { n: number; have: ReadonlySet<string>; photos: Record<string, string> }) {
  const slots = Array.from({ length: PER_PAGE }, (_, i) => album[n * PER_PAGE + i]);
  return (
    <div className={`${styles.page} ${n % 2 ? styles.right : styles.left}`}>
      <div className={styles.grid}>
        {slots.map((car, i) => car
          ? <Card key={car.id} car={car} have={have.has(car.id)} photo={photos[car.id]} />
          : <i key={'none' + i} />)}
      </div>
      <span className={styles.folio}>{n + 1}</span>
    </div>
  );
}

/** A card as the menu's: the car on its tone, the plate with its name, numbers and number. */
export function Card({ car, have, photo }: { car: Car; have: boolean; photo?: string }) {
  const [make, ...model] = vehicleName(car).split(' ');
  return (
    <div className={`${styles.slot}${have ? '' : ' ' + styles.missing}`}>
      <div className={`car-pick ${styles.card}`}>
        <div className="car-face">
          <div className="car-photo" style={have ? { background: backdrop(car) } : { background: 'transparent' }}>
            {have && (photo ? <img className={styles.photo} src={photo} alt="" draggable={false} /> : <i className="car-preview-spinner" />)}
          </div>
          <div className="car-plate">
            <div className="car-plate-name" title={vehicleName(car)}>
              <strong style={make.length > 9 ? { fontSize: `${Math.max(15, Math.round(27 * 9 / make.length))}px` } : undefined}>{make}</strong>
              {model.length > 0 && <span>{model.join(' ')}</span>}
            </div>
            <dl className="car-specs">
              <div><dt>{t('car.engine')}</dt><dd>{car.engine === 0 ? '—' : t('car.engineValue', { l: formatNumber(car.engine) })}</dd></div>
              <div><dt>{t('car.mass')}</dt><dd>{t('car.massValue', { n: formatNumber(car.mass) })}</dd></div>
              <div><dt>{t('car.top')}</dt><dd>{t('car.topValue', { n: formatNumber(displayTopKmh(car.maxSpeed)) })}</dd></div>
            </dl>
            <div className="car-plate-mark">
              <span className="car-plate-logo"><BrandWheel />omni rider</span>
              <strong>{cardNumber(car)}</strong>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
