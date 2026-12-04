'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { asset } from '@/config/basePath';
import { t, type MessageKey } from '@/i18n';
import { useLang } from '@/i18n/react';

/**
 * The opening story: six stills, about a minute in all, each rising out of black with a barely moving pan or
 * push-in, under a comic caption. Shown fullscreen the first time the game opens and
 * again from Settings, over its own track (public/intro/theme.mp3, a minute long like the stills). Click / Space / Enter / → goes to the next still, Esc skips.
 */

/** remembered once the story was seen (or skipped), so it does not open on its own again */
export const INTRO_SEEN_KEY = 'cityRider.introSeen';

type Move = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right';
/**
 * img: /public/intro/<img>.webp; story: its caption (story.<n>);
 * ms: how long it stays up, before the LEAVE_MS fade to the next
 */
type Shot = { img: string; move: Move; caption: 'top' | 'bottom' | 'bottom-left'; story: number; ms: number };

/** in story order; with the fades, a minute end to end */
const SHOTS: Shot[] = [
  { img: '0', story: 0, move: 'zoom-in', caption: 'top', ms: 9500 },      // a quiet city
  { img: '1', story: 1, move: 'pan-right', caption: 'bottom-left', ms: 10000 }, // the mech beasts arrive
  { img: '2', story: 2, move: 'pan-left', caption: 'top', ms: 7000 },      // the army strikes back
  { img: '3', story: 3, move: 'zoom-in', caption: 'bottom-left', ms: 9000 },       // and loses
  { img: '4', story: 4, move: 'zoom-out', caption: 'bottom', ms: 9800 },   // help through the portal
  { img: '5', story: 5, move: 'zoom-in', caption: 'bottom-left', ms: 10500 },      // side by side against the three-headed dragon
];

const LEAVE_MS = 700;
/** the track dies away this long after the story is skipped or over */
const MUSIC_FADE_MS = 900;
/** the track's own ending is a hard swoosh: it dies away over this many last seconds instead */
const MUSIC_TAIL_S = 3.5;

export function introSeen() {
  try { return localStorage.getItem(INTRO_SEEN_KEY) === '1'; } catch { return true; }
}

/** volume: the game's own setting, 0..1 (0: the story runs silent) */
export default function IntroMovie({ onClose, volume }: { onClose: () => void; volume: number }) {
  useLang();
  const root = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const indexRef = useRef(0);
  indexRef.current = index;
  const [leaving, setLeaving] = useState(false);
  const leaveTimer = useRef(0);
  const closed = useRef(false);
  const music = useRef<HTMLAudioElement | null>(null);

  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    try { localStorage.setItem(INTRO_SEEN_KEY, '1'); } catch { /* private mode */ }
    if (document.fullscreenElement === root.current) document.exitFullscreen().catch(() => {});
    fadeOut(music.current);
    music.current = null;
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

  // the track: from the first still; where the browser holds back sound until the player
  // touches the page (the story opening on its own), from that first click or key
  useEffect(() => {
    if (volume <= 0) return;
    const audio = new Audio(asset('/intro/theme.mp3'));
    const base = Math.min(1, volume);
    audio.volume = base;
    music.current = audio;
    let tail = 0;
    const ease = () => {
      if (music.current !== audio) return;
      const left = audio.duration - audio.currentTime;
      if (Number.isFinite(left)) audio.volume = base * Math.max(0, Math.min(1, left / MUSIC_TAIL_S)) ** 2;
      tail = requestAnimationFrame(ease);
    };
    tail = requestAnimationFrame(ease);
    const start = () => { if (music.current === audio) audio.play().catch(() => {}); };
    audio.play().catch(() => {
      window.addEventListener('pointerdown', start, { once: true, capture: true });
      window.addEventListener('keydown', start, { once: true, capture: true });
    });
    return () => {
      window.removeEventListener('pointerdown', start, true);
      window.removeEventListener('keydown', start, true);
      cancelAnimationFrame(tail);
      if (music.current === audio) { fadeOut(audio); music.current = null; }
    };
    // the volume it starts at; the settings are not open while the story runs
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
        <img className={`intro-movie-img is-${shot.move}`} src={asset(`/intro/${shot.img}.webp`)} alt="" draggable={false} />
        <p className={`intro-movie-caption is-${shot.caption}`}>{t(`story.${shot.story}` as MessageKey)}</p>
      </div>
      <div className="intro-movie-dots" aria-hidden="true">
        {SHOTS.map((_, i) => <i key={i} className={i === index ? 'is-on' : i < index ? 'is-past' : undefined} />)}
      </div>
      <button type="button" className="intro-movie-skip" onClick={(e) => { e.stopPropagation(); close(); }}>{t('story.skip')} · Esc</button>
    </div>
  );
}

/** let the track die away, then let it go */
function fadeOut(audio: HTMLAudioElement | null) {
  if (!audio) return;
  const from = audio.volume, start = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - start) / MUSIC_FADE_MS);
    audio.volume = from * (1 - k);
    if (k < 1) requestAnimationFrame(step); else { audio.pause(); audio.src = ''; }
  };
  requestAnimationFrame(step);
}
