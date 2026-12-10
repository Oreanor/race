'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { asset } from '@/config/basePath';
import { t } from '@/i18n';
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
type Shot = { img: string; move: Move; caption: 'top' | 'bottom' | 'bottom-left'; story: 0 | 1 | 2 | 3 | 4 | 5; ms: number };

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
/** the epigraph stands alone on black, in silence, at least this long (the rest loads meanwhile) */
const EPIGRAPH_MS = 4500;
/** then fades away over the first still (as .intro-movie-epigraph in globals.css) */
const EPIGRAPH_FADE_MS = 900;
/** the track dies away this long after the story is skipped or over */
const MUSIC_FADE_MS = 900;
/** the track's own ending is a hard swoosh: it dies away over this many last seconds instead */
const MUSIC_TAIL_S = 3.5;
/** the most the story waits for its stills and track (a slow line): then it runs with what it has */
const LOAD_WAIT_MS = 15000;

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
  // The first still waits for its image and the whole track. Later stills preload one at a time.
  const [ready, setReady] = useState(false);
  /** how much of the track is in, 0..1 (null: no length to tell) */
  const [progress, setProgress] = useState<number | null>(null);
  // the stills run only once the track sounds; where the browser holds sound back, from a click
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  runningRef.current = running;
  const [needTap, setNeedTap] = useState(false);
  const needTapRef = useRef(false);
  needTapRef.current = needTap;
  const stills = useRef(new Map<number, Promise<void>>());
  const loadStill = useCallback((frame: number) => {
    const shot = SHOTS[frame];
    if (!shot) return Promise.resolve();
    let decoded = stills.current.get(frame);
    if (!decoded) {
      const img = new Image();
      img.src = asset(`/intro/${shot.img}.webp`);
      decoded = new Promise<void>(resolve => {
        const timer = window.setTimeout(resolve, LOAD_WAIT_MS);
        const done = () => { window.clearTimeout(timer); resolve(); };
        void img.decode().then(done, done);
      });
      stills.current.set(frame, decoded);
    }
    return decoded;
  }, []);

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
    if (leaveTimer.current || !runningRef.current) return;
    setLeaving(true);
    const following = indexRef.current + 1;
    leaveTimer.current = window.setTimeout(async () => {
      // closing calls the parent's setState: never from inside a state updater
      if (following >= SHOTS.length) { close(); return; }
      await loadStill(following);
      leaveTimer.current = 0;
      if (closed.current) return;
      setLeaving(false);
      setIndex(following);
    }, LEAVE_MS);
  }, [close, loadStill]);

  // each still runs its time, then hands over
  useEffect(() => {
    if (!running) return;
    void loadStill(index + 1);
    const id = window.setTimeout(next, SHOTS[index].ms);
    return () => window.clearTimeout(id);
  }, [index, next, running, loadStill]);

  useEffect(() => () => window.clearTimeout(leaveTimer.current), []);

  // Load the first still and the whole track before playback: the browser's own "can play
  // through" is a guess, and on a slow line the stills ran on half the story in silence.
  // The track is not given up on a timer: Esc / Skip is always there.
  useEffect(() => {
    let live = true;
    let url = '';
    const track = volume > 0 ? fetchTrack(asset('/intro/theme.mp3'), k => { if (live) setProgress(k); }).then(blob => {
      if (!live || !blob) return;
      url = URL.createObjectURL(blob);
      const audio = new Audio();
      audio.preload = 'auto';
      audio.src = url;
      audio.volume = Math.min(1, volume);
      music.current = audio;
      return new Promise<void>(done => {
        if (audio.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA) { done(); return; }
        audio.addEventListener('canplaythrough', () => done(), { once: true });
        audio.addEventListener('error', () => { if (music.current === audio) music.current = null; done(); }, { once: true });
        audio.load();
      });
    }) : Promise.resolve();
    void Promise.all([loadStill(0), track]).then(() => { if (live) setReady(true); });
    return () => {
      live = false;
      // the track lets go of its bytes once it has faded away
      if (url) window.setTimeout(() => URL.revokeObjectURL(url), MUSIC_FADE_MS + 500);
    };
    // the volume it starts at; the settings are not open while the story runs
  }, []);

  /** sound the track; the stills start with it (or at once, with no track) */
  const start = useCallback(() => {
    const audio = music.current;
    if (!audio) { setNeedTap(false); setRunning(true); return; }
    audio.play().then(() => { setNeedTap(false); setRunning(true); }, () => setNeedTap(true));
  }, []);

  // the epigraph first: its time on black, then (with everything in) the track and the stills
  const [epigraphDone, setEpigraphDone] = useState(false);
  const [epigraphGone, setEpigraphGone] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setEpigraphDone(true), EPIGRAPH_MS);
    return () => window.clearTimeout(id);
  }, []);
  useEffect(() => { if (ready && epigraphDone) start(); }, [ready, epigraphDone, start]);
  useEffect(() => {
    if (!running) return;
    const id = window.setTimeout(() => setEpigraphGone(true), EPIGRAPH_FADE_MS);
    return () => window.clearTimeout(id);
  }, [running]);

  // the track's own ending is a hard swoosh: ease it out; and let it go when the story closes
  useEffect(() => {
    const audio = music.current;
    if (!ready || !audio) return;
    const base = audio.volume;
    let tail = 0;
    const ease = () => {
      if (music.current !== audio) return;
      const left = audio.duration - audio.currentTime;
      if (Number.isFinite(left)) audio.volume = base * Math.max(0, Math.min(1, left / MUSIC_TAIL_S)) ** 2;
      tail = requestAnimationFrame(ease);
    };
    tail = requestAnimationFrame(ease);
    return () => {
      cancelAnimationFrame(tail);
      if (music.current === audio) { fadeOut(audio); music.current = null; }
    };
  }, [ready]);

  // the real fullscreen where the browser allows it (from a click it does; on first load it may not);
  // not in the desktop app: its window is already maximized, and an element going fullscreen
  // in its webview freezes the picture on the first still while the track plays on
  useEffect(() => {
    const el = root.current;
    if ('__TAURI_INTERNALS__' in window) return;
    if (el && !document.fullscreenElement && el.requestFullscreen) el.requestFullscreen().catch(() => {});
    return () => { if (document.fullscreenElement === el) document.exitFullscreen().catch(() => {}); };
  }, []);

  // keys win over the game's own (Esc for settings, W to drive...) while the story runs
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') { e.preventDefault(); close(); return; }
      if (needTapRef.current) { e.preventDefault(); start(); return; }
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowRight' || e.code === 'NumpadEnter') { e.preventDefault(); next(); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close, next, start]);

  const shot = SHOTS[index];
  // under the epigraph only once its own time is up and the story still waits
  const waitText = running || !epigraphDone ? '' : needTap ? t('story.start')
    : progress != null && progress < 1 ? `${t('loading.title')} ${Math.round(progress * 100)}%` : t('loading.title');
  return (
    <div ref={root} className="intro-movie" role="dialog" aria-modal="true" aria-label={t('story.title')}
      onClick={() => { if (needTapRef.current) start(); else next(); }}>
      {!epigraphGone && <div className={`intro-movie-epigraph${running ? ' is-out' : ''}`}>
        <p>{t('story.epigraph')}</p>
        <small aria-live="polite">{waitText}</small>
      </div>}
      {running && <div key={index} className={`intro-movie-shot${leaving ? ' is-leaving' : ''}`} style={{ ['--shot-ms' as string]: `${shot.ms + LEAVE_MS}ms` }}>
        <img className={`intro-movie-img is-${shot.move}`} src={asset(`/intro/${shot.img}.webp`)} alt="" draggable={false} />
        <p className={`intro-movie-caption is-${shot.caption}`}>{t(`story.${shot.story}`)}</p>
      </div>}
      {running && <div className="intro-movie-dots" aria-hidden="true">
        {SHOTS.map((_, i) => <i key={i} className={i === index ? 'is-on' : i < index ? 'is-past' : undefined} />)}
      </div>}
      <button type="button" className="intro-movie-skip" onClick={(e) => { e.stopPropagation(); close(); }}>{t('story.skip')} · Esc</button>
    </div>
  );
}

/** the whole track as bytes, telling how much is in; null when it cannot be had (the story then runs silent) */
async function fetchTrack(url: string, onProgress: (k: number | null) => void): Promise<Blob | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const total = Number(res.headers.get('content-length')) || 0;
    if (!res.body || !total) return await res.blob();
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    onProgress(0);
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      onProgress(Math.min(1, got / total));
    }
    return new Blob(parts as BlobPart[], { type: res.headers.get('content-type') || 'audio/mpeg' });
  } catch {
    return null;
  }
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
