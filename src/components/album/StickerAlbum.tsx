'use client';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cardNumber, cardSeries, cars, displayTopKmh, vehicleName, type Car } from '@/config/vehicle.config';
import { asset } from '@/config/basePath';
import { formatNumber, t } from '@/i18n';
import { useLang } from '@/i18n/react';
import { BrandWheel } from '../BrandWheel';
import { closeStudio, interactiveSticker, sticker } from './stickerShots';
import { savedSticker, warmPictures } from './stickerCache';
import styles from './StickerAlbum.module.css';

/**
 * Settings → Garage: the comic's last pages, an album of the cards. Every vehicle has its place,
 * by its card number, two to a row and four rows to a page; the ones in the garage are stuck in
 * as the menu's cards (a picture of the car as it is painted and posed there), the rest are
 * empty frames with all their writing, faded. The cover is the comic's own. A click on a page,
 * the arrows or the keys turn one leaf over: a single CSS animation, nothing redrawn meanwhile.
 */

const COLUMNS = 2;
const ROWS = 4;
const PER_PAGE = COLUMNS * ROWS;
/** the width the menu's card is laid out at (StickerAlbum.module.css .card) */
const CARD_WIDTH = 560;

const byId = new Map(cars.map(car => [car.id, car]));
// Start every series on a fresh page. Unused slots have no sticker number.
const pages = cardSeries.flatMap(({ title, ids }) =>
  Array.from({ length: Math.ceil(ids.length / PER_PAGE) }, (_, i) => ({
    title,
    cards: ids.slice(i * PER_PAGE, (i + 1) * PER_PAGE).map(id => byId.get(id)!),
  })));
const album = pages.flatMap(page => page.cards);
const VIEWS = 1 + Math.ceil(pages.length / 2);

/** how long a leaf takes to turn over */
const TURN_MS = 400;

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
  const turning = useRef(false);
  turning.current = flip !== null;
  const pictures = useStickers();
  const { update } = pictures;
  const spread = flip?.to ?? view;
  const reads = useRef(new Map<string, Promise<string | undefined>>());
  const [restoring, setRestoring] = useState<{ done: number; total: number }>();
  useEffect(() => {
    setRestoring(undefined);
    if (!spread) {
      if (!flip) return warmPictures(album.filter(car => have.has(car.id)), sticker, closeStudio);
      return;
    }
    let live = true;
    const start = (spread - 1) * 2;
    const shown = pages.slice(start, start + 2).flatMap(page => page.cards).filter(car => have.has(car.id));
    void (async () => {
      const missing: Car[] = [];
      await Promise.all(shown.map(async car => {
        // The turning leaf and the settled spread share one lookup.
        let read = reads.current.get(car.id);
        if (!read) {
          read = savedSticker(car.id).catch(() => undefined);
          reads.current.set(car.id, read);
        }
        const url = await read;
        if (live && !flip) reads.current.delete(car.id);
        if (!url) missing.push(car);
        else if (live) update(car.id, url);
      }));
      // Old saves and cleared browser storage: repair this spread once. Never start a
      // hidden page's remaining pictures or stall a page turn to build another model.
      if (!live || flip || !missing.length) return;
      const total = missing.length;
      setRestoring({ done: 0, total });
      for (let i = 0; i < total; i++) {
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (!live) return;
        const car = missing[i];
        try {
          const url = await sticker(car);
          if (live) update(car.id, url);
        } catch (error) {
          console.warn('Album picture', car.id, error);
        }
        if (!live) return;
        setRestoring(i + 1 < total ? { done: i + 1, total } : undefined);
      }
    })();
    return () => { live = false; };
  }, [have, spread, flip, update]);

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
      if (ruler) el.style.setProperty('--z', String(ruler.getBoundingClientRect().width / CARD_WIDTH));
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

  const left = (v: number) => v === 0 ? null : <Page n={2 * v - 2} have={have} {...pictures} />;
  const right = (v: number) => v === 0 ? <Cover onOpen={() => go(1)} /> : <Page n={2 * v - 1} have={have} {...pictures} />;
  // while a leaf turns: the pages it uncovers lie under it, its own two sides are the leaf
  const lo = flip ? Math.min(flip.from, flip.to) : view;
  const hi = flip ? Math.max(flip.from, flip.to) : view;
  const shut = (flip ? flip.to : view) === 0;
  const where = view === 0 ? t('album.cover') : t('album.spread', { n: view, of: VIEWS - 1 });
  return (
    <div ref={root} className={styles.backdrop} role="presentation" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <i className={styles.ruler} aria-hidden />
      <section className={styles.shell} role="dialog" aria-label={t('album.title')}>
        <div className={`${styles.book}${shut ? ' ' + styles.shut : ''}`} style={{ transitionDuration: TURN_MS + 'ms' }}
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
          <span className={styles.where}>{restoring
            ? <><progress value={restoring.done} max={restoring.total} aria-label={t('album.title')} /> {restoring.done} / {restoring.total}</>
            : <>{where} · {t('album.found', { n: found, of: album.length })}</>}</span>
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

export function useStickers() {
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const update = useCallback((id: string, url: string) => {
    setPhotos(p => p[id] === url ? p : { ...p, [id]: url });
  }, []);
  useEffect(() => closeStudio, []);
  return { photos, update };
}

function Page({ n, have, photos, update }: { n: number; have: ReadonlySet<string> } & ReturnType<typeof useStickers>) {
  const page = pages[n];
  return (
    <div className={`${styles.page} ${n % 2 ? styles.right : styles.left}`}>
      <div className={styles.grid}>
        {page?.cards.map(car => (
          <Card key={car.id} car={car} have={have.has(car.id)} photo={photos[car.id]} update={update} />
        ))}
      </div>
      <span className={styles.folio}>{n + 1}{page && ` · ${t(page.title)}`}</span>
    </div>
  );
}

/** Only owned stickers can be turned. An empty frame remains part of the page. */
export const Card = memo(function Card({ car, have, photo, update, owned = true }: { car: Car; have: boolean; photo?: string; owned?: boolean; update: (id: string, url: string) => void }) {
  useLang();
  const card = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const ready = have && !!photo;
  useEffect(() => {
    if (ready && card.current && picture.current) return interactiveSticker(card.current, picture.current, car, url => update(car.id, url), owned);
  }, [car, ready, update, owned]);
  const [make, ...model] = vehicleName(car).split(' ');
  return (
    <div className={`${styles.slot}${have ? '' : ' ' + styles.missing}`}>
      <div ref={card} tabIndex={ready ? -1 : undefined} className={`car-pick ${styles.card}`}>
        <div className="car-face">
          <div className="car-photo" ref={picture} title={have ? t('car.rotate') : undefined} style={have ? undefined : { background: 'transparent' }}>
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
});
