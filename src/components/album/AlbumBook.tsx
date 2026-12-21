'use client';
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import styles from './StickerAlbum.module.css';

/** how long a leaf takes to turn over */
const TURN_MS = 400;

type Flip = { from: number; to: number };

export function useBook(open: number, last: number, first = 0) {
  const [view, setView] = useState(() => Math.max(first, Math.min(last, open)));
  const [flip, setFlip] = useState<Flip | null>(null);
  const turning = useRef(false);
  turning.current = flip !== null;
  const go = useCallback((step: number) => {
    if (turning.current) return;
    const to = Math.max(first, Math.min(last, view + step));
    if (to === view) return;
    turning.current = true;
    setFlip({ from: view, to });
  }, [view, first, last]);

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

  return { view, flip, go, leaf };
}

export function AlbumBook({ book, left, right }: {
  book: ReturnType<typeof useBook>; left: (view: number) => ReactNode; right: (view: number) => ReactNode;
}) {
  const { view, flip, go, leaf } = book;
  // while a leaf turns: the pages it uncovers lie under it, its own two sides are the leaf
  const lo = flip ? Math.min(flip.from, flip.to) : view;
  const hi = flip ? Math.max(flip.from, flip.to) : view;
  const shut = (flip ? flip.to : view) === 0;
  return (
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
  );
}
