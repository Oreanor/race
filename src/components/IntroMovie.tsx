'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { asset } from '@/config/basePath';
import { t, type MessageKey } from '@/i18n';
import { useLang } from '@/i18n/react';

/**
 * The opening story: seven stills, each rising out of black with a barely moving pan or
 * push-in, under a comic caption. Shown fullscreen the first time the game opens and
 * again from Settings. Click / Space / Enter / → goes to the next still, Esc skips.
 */

/** remembered once the story was seen (or skipped), so it does not open on its own again */
export const INTRO_SEEN_KEY = 'cityRider.introSeen';

type Move = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
/**
 * img: /public/intro/<img>.webp; story: its caption (story.<n>), none for the cover;
 * cover: shown whole on black (a portrait comic cover), not cropped to the screen
 */
type Shot = { img: string; move: Move; caption?: 'top' | 'bottom'; story?: number; cover?: boolean; ms: number };

/** in story order */
const SHOTS: Shot[] = [
  { img: 'cover', move: 'zoom-in', cover: true, ms: 6000 },            // the old comic the game is from
  { img: '0', story: 0, move: 'zoom-in', caption: 'top', ms: 7500 },     // a quiet city
  { img: '1', story: 1, move: 'pan-right', caption: 'bottom', ms: 9000 }, // the mech beasts arrive
  { img: '2', story: 2, move: 'pan-left', caption: 'top', ms: 8000 },     // the army strikes back
  { img: '3', story: 3, move: 'zoom-in', caption: 'top', ms: 8000 },      // and loses
  { img: '4', story: 4, move: 'zoom-out', caption: 'bottom', ms: 8500 },  // help through the portal
  { img: '5', story: 5, move: 'pan-right', caption: 'top', ms: 8000 },    // side by side
  { img: '6', story: 6, move: 'zoom-in', caption: 'top', ms: 9500 },      // the three-headed dragon
];

const LEAVE_MS = 700;

export function introSeen() {
  try { return localStorage.getItem(INTRO_SEEN_KEY) === '1'; } catch { return true; }
}

export default function IntroMovie({ onClose }: { onClose: () => void }) {
  useLang();
  const root = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const indexRef = useRef(0);
  indexRef.current = index;
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef(0);
  const closed = useRef(false);

  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    try { localStorage.setItem(INTRO_SEEN_KEY, '1'); } catch { /* private mode */ }
    if (document.fullscreenElement === root.current) document.exitFullscreen().catch(() => {});
    onClose();
  }, [onClose]);

  /** fade the current still to black, then the next one (or the end) */
  const next = useCallback(() => {
    if (leaveTimer.current) return;
    setLeaving(true);
    leaveTimer.current = window.setTimeout(() => {
      leaveTimer.current = 0;
      // closing calls the parent's setState: never from inside a state updater
      if (indexRef.current + 1 >= SHOTS.length) { close(); return; }
      setLeaving(false);
      setIndex(indexRef.current + 1);
    }, LEAVE_MS);
  }, [close]);

  // each still runs its time, then hands over
  useEffect(() => {
    const id = window.setTimeout(next, SHOTS[index].ms);
    return () => window.clearTimeout(id);
  }, [index, next]);

  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  // warm the next stills so none of them pops in half loaded
  useEffect(() => {
    for (const shot of SHOTS) { const img = new Image(); img.src = asset(`/intro/${shot.img}.webp`); }
  }, []);

  // the real fullscreen where the browser allows it (from a click it does; on first load it may not)
  useEffect(() => {
    const el = root.current;
    if (el && !document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
    return () => { if (document.fullscreenElement === el) document.exitFullscreen().catch(() => {}); };
  }, []);

  // keys win over the game's own (Esc for settings, W to drive...) while the story runs
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') { e.preventDefault(); close(); return; }
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowRight' || e.code === 'NumpadEnter') { e.preventDefault(); next(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close, next]);

  const shot = SHOTS[index];
  return (
    <div ref={root} className="intro-movie" role="dialog" aria-modal="true" aria-label={t('story.title')} onClick={next}>
      <div key={index} className={`intro-movie-shot${leaving ? ' is-leaving' : ''}`} style={{ ['--shot-ms' as string]: `${shot.ms + LEAVE_MS}ms` }}>
        <img className={`intro-movie-img is-${shot.move}${shot.cover ? ' is-cover' : ''}`} src={asset(`/intro/${shot.img}.webp`)} alt="" draggable={false} />
        {shot.story != null && <p className={`intro-movie-caption is-${shot.caption ?? 'top'}`}>{t(`story.${shot.story}` as MessageKey)}</p>}
      </div>
      <div className="intro-movie-dots" aria-hidden="true">
        {SHOTS.map((_, i) => <i key={i} className={i === index ? 'is-on' : i < index ? 'is-past' : undefined} />)}
      </div>
      <button type="button" className="intro-movie-skip" onClick={(e) => { e.stopPropagation(); close(); }}>{t('story.skip')} · Esc</button>
    </div>
  );
}
