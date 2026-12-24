'use client';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { COMIC_STILLS } from '@/config/loadingPictures';
import { MESSAGES, type Lang, type MessageKey } from '@/i18n/messages';
import { useLang } from '@/i18n/react';
import { atPose, captionAt, captionSeconds, END, EPIGRAPH_SECONDS, frameAt, RETURN_AT, type Shot } from '@/rendering/intro/timeline';
import { BrandWheel } from './BrandWheel';
import { introSound } from '@/rendering/intro/score';
import { viewfinder } from '@/rendering/intro/lens';
import { playIntroVideo, type StoryCue } from '@/rendering/intro/video';
import type { Stage } from '@/rendering/intro/stage';

export const INTRO_SEEN_KEY = 'cityRider.introSeen';

export function introSeen() {
  try { return localStorage.getItem(INTRO_SEEN_KEY) === '1'; } catch { return true; }
}

const EPIGRAPH_MS = EPIGRAPH_SECONDS * 1000;
const SOUND_WAIT_MS = 18000;
type Props = { onClose: () => void; volume: number; preview?: Lang; take?: 'straight' | 'runway' | 'engine'; loadingLogo?: RefObject<HTMLDivElement | null> };

/** Rewatch without starting the game or setting its first-run flag. */
export function IntroReplay() {
  const [open, setOpen] = useState(true);
  const gameLanguage = useLang();
  const query = new URLSearchParams(window.location.search);
  const requested = query.get('lang');
  const part = process.env.NODE_ENV === 'development' ? query.get('take') : null;
  const take = part === 'straight' || part === 'runway' || part === 'engine' ? part : undefined;
  const lang = requested === 'ru' || requested === 'pt' || requested === 'en' ? requested : gameLanguage;
  if (open) return <IntroMovie preview={lang} take={take} volume={.55} onClose={() => setOpen(false)} />;
  return <main className="intro-end"><div className="brand"><BrandWheel /> omni rider</div></main>;
}

/** The game and normal replay use the same video. Only development
 * takes render the 3D set. Reduced motion keeps the illustrated cut. */
export default function IntroMovie({ onClose, volume, preview, take, loadingLogo }: Props) {
  const gameLanguage = useLang();
  const lang = preview ?? gameLanguage;
  const t = (key: MessageKey) => MESSAGES[lang][key];
  const surface = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const logo = useRef<HTMLDivElement>(null);
  const curtain = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const text = useRef<HTMLParagraphElement>(null);
  const [cue, setCue] = useState<StoryCue>();
  const [fallbackAt, setFallbackAt] = useState<number>();
  const stream = !take && fallbackAt === undefined;
  const partial = take === 'straight' || take === 'runway';
  const standalone = !!preview;
  const activate = useRef<() => void>(() => {});
  const done = useRef(onClose);
  useEffect(() => { done.current = onClose; }, [onClose]);
  const [mode, setMode] = useState<'epigraph' | 'loading' | 'tap' | 'playing'>('epigraph');
  const [shot, setShot] = useState<Shot>('street');
  const [chapter, setChapter] = useState(0);
  const [stills, setStills] = useState(false);

  useEffect(() => {
    if (video.current) {
      video.current.volume = Math.min(1, Math.max(0, volume));
      video.current.muted = volume <= 0;
    }
  }, [volume]);
  const liveVolume = stream ? 0 : volume;
  useEffect(() => {
    const life = new AbortController();
    const title = logo.current!;
    if (stream) {
      const movie = video.current!;
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setFallbackAt(0);
        return;
      }
      let key: MessageKey | undefined;
      activate.current = playIntroVideo(movie, life.signal, {
        status: setMode,
        caption(next) {
          if (key !== next?.key) {
            key = next?.key;
            setCue(next);
          }
          text.current!.style.opacity = String(next?.opacity ?? 0);
        },
        fallback(seconds) {
          setMode('epigraph');
          setFallbackAt(seconds);
        },
        finish() {
          movie.style.visibility = 'hidden';
          title.style.opacity = '1';
          if (standalone) close();
          else revealGame();
        },
      });
      window.addEventListener('keydown', keyDown, { capture: true, signal: life.signal });
      return () => life.abort();
    }
    const canvas = surface.current!, picture = frame.current!;
    const lens = viewfinder(overlay.current!);
    const scene = new AbortController();
    const sound = introSound(liveVolume, life.signal);
    let stage: Stage | null = null;
    let playing = false, prepared = false;
    let time = take === 'runway' ? RETURN_AT : take === 'straight' ? atPose(53.8) : Math.max(0, (fallbackAt ?? 0) - EPIGRAPH_SECONDS);
    let origin = 0, animation = 0;
    let audioOrigin: number | null = null;
    let currentShot: Shot | undefined;
    let timer = 0;
    const epigraph = new Promise<void>(resolve => {
      timer = window.setTimeout(() => { setMode('loading'); resolve(); }, partial ? 0 : Math.max(0, EPIGRAPH_MS - (fallbackAt ?? 0) * 1000));
    });
    let fallback = false;
    const showStills = () => {
      if (life.signal.aborted || fallback) return;
      fallback = true;
      stage = null;
      scene.abort();
      setStills(true);
      overlay.current!.hidden = true;
      for (const src of COMIC_STILLS) { const image = new Image(); image.src = src; }
    };
    const prepare = async () => {
      if (fallbackAt !== undefined || window.matchMedia('(prefers-reduced-motion: reduce)').matches) { showStills(); return; }
      try {
        const { makeStage } = await import('@/rendering/intro/stage');
        if (scene.signal.aborted) return;
        stage = await makeStage(canvas, scene.signal);
      } catch (error) {
        if (!scene.signal.aborted) {
          console.warn('Using the illustrated intro', error);
          showStills();
        }
      }
    };
    function close() {
      if (life.signal.aborted) return;
      life.abort();
      if (!standalone) {
        try { localStorage.setItem(INTRO_SEEN_KEY, '1'); } catch { /* private mode */ }
      }
      done.current();
    }

    // On the last black frame, hand the title to the real loading logo.
    // Its parent can continue rising if the map becomes ready mid-transition.
    function revealGame() {
      const cover = curtain.current!;
      const target = loadingLogo?.current;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const duration = reduced ? 500 : 1350;
      const easing = 'cubic-bezier(.44,0,.24,1)';
      const animations: Animation[] = [];
      if (target && !reduced && target.offsetWidth > 0) {
        const from = title.firstElementChild!.getBoundingClientRect();
        const to = target.getBoundingClientRect();
        const dx = from.x - to.x + (from.width - to.width) / 2;
        const dy = from.y - to.y + (from.height - to.height) / 2;
        // (on the page's root, for the menu under us: see globals.css)
        const shell = cover.closest('.game-shell');
        shell?.setAttribute('data-intro-leaving', '');
        life.signal.addEventListener('abort', () => shell?.removeAttribute('data-intro-leaving'), { once: true });
        title.style.opacity = '0';
        animations.push(target.animate([
          { transform: `translate(${dx}px,${dy}px) scale(${from.width / to.width})`, color: '#fff', textShadow: 'none' },
          { transform: 'none' },
        ], { duration, easing }));
      }
      const fade = cover.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing, fill: 'forwards' });
      animations.push(fade);
      fade.onfinish = () => {
        cover.style.opacity = '0';
        close();
      };
      life.signal.addEventListener('abort', () => animations.forEach(a => a.cancel()), { once: true });
    }

    function draw(now: number) {
      if (!playing || document.hidden || life.signal.aborted) return;
      // Follow the same clock that schedules the music. Muted playback uses the frame timestamp.
      const audioTime = sound?.clock();
      time = Math.max(0, audioTime != null && audioOrigin != null ? audioTime - audioOrigin : (now - origin) / 1000);
      if (time >= END) {
        // A suspended tab may have skipped the entire fade.
        picture.style.opacity = '0';
        title.style.opacity = '1';
        playing = false;
        sound?.stop();
        // The standalone player can release WebGL and audio on its static end card.
        if (standalone) close();
        else revealGame();
        return;
      }
      const f = frameAt(time);
      if (currentShot !== f.shot) {
        currentShot = f.shot;
        setShot(f.shot);
        setChapter(f.chapter);
      }
      if (stage) {
        try {
          stage.render(time);
          lens(f, canvas);
        } catch (error) {
          console.warn('Could not render the intro. Continuing with illustrations.', error);
          showStills();
        }
      }
      // Illustrated fallback has one picture per chapter, without the intermediate dips to black.
      picture.style.opacity = String(fallback ? Math.min(1, time) * f.sceneOpacity : f.opacity);
      title.style.opacity = String(f.logoOpacity);
      animation = requestAnimationFrame(draw);
    }
    function resume() {
      if (document.hidden || life.signal.aborted) return;
      cancelAnimationFrame(animation);
      origin = performance.now() - time * 1000;
      const start = sound?.playFrom(time);
      audioOrigin = start == null ? null : start - time;
      animation = requestAnimationFrame(draw);
    }
    function start() {
      playing = true;
      setMode('playing');
      resume();
    }
    function visibility() {
      if (!playing) return;
      if (document.hidden) {
        cancelAnimationFrame(animation);
        sound?.stop();
      } else resume();
    }
    function keyDown(event: KeyboardEvent) {
      event.stopPropagation();
      if (event.code === 'Escape' && !event.repeat) { event.preventDefault(); close(); }
    }

    // A gesture is only needed on browsers that block audio before the first interaction.
    activate.current = () => {
      if (playing || life.signal.aborted) return;
      sound?.unlock();
      if (prepared) start();
    };
    canvas.addEventListener('webglcontextlost', showStills, { signal: life.signal });
    document.addEventListener('visibilitychange', visibility, { signal: life.signal });
    window.addEventListener('keydown', keyDown, { capture: true, signal: life.signal });
    // Keep Esc in the player. Browser fullscreen would consume the first press itself.
    let deadline = 0;
    const timeout = new Promise<void>(resolve => {
      deadline = window.setTimeout(resolve, SOUND_WAIT_MS);
    });
    // Vehicle loads have their own deadline. Never abandon the scene during shader compilation.
    void Promise.all([prepare(), epigraph, Promise.race([sound?.ready, timeout])]).then(() => {
      window.clearTimeout(deadline);
      if (life.signal.aborted) return;
      prepared = true;
      if (sound?.blocked()) setMode('tap');
      else start();
    });
    return () => {
      life.abort();
      scene.abort();
      window.clearTimeout(timer);
      window.clearTimeout(deadline);
      cancelAnimationFrame(animation);
    };
  }, [stream, fallbackAt, liveVolume, standalone, partial, take, loadingLogo]);

  const caption = captionAt(shot);
  const running = mode === 'playing';
  return (
    <div ref={curtain} lang={lang} className="intro-movie" role="dialog" aria-modal="true" aria-label={t('story.title')}
      onClick={running ? undefined : () => activate.current()}>
      <div className={'intro-movie-epigraph' + (running ? ' is-out' : '')}>
        {!stream && !partial && (fallbackAt ?? 0) < EPIGRAPH_SECONDS && <p>{t('story.epigraph')}</p>}
        <small aria-live="polite">{mode === 'loading' ? t('loading.title') : mode === 'tap' ? t('story.start') : ''}</small>
      </div>
      {stream ? <div className="intro-video">
        <video ref={video} preload="auto" playsInline disablePictureInPicture aria-hidden="true" />
        <p ref={text} className={cue?.position === 'centre' ? 'intro-video-quote' : 'intro-movie-caption is-' + cue?.position}>
          {cue && t(cue.key)}
        </p>
      </div> : <div ref={frame} className="intro-movie-frame">
        <canvas ref={surface} hidden={stills} aria-hidden="true" />
        <canvas ref={overlay} hidden aria-hidden="true" />
        {stills && <img src={COMIC_STILLS[chapter]} alt="" draggable={false} />}
        {running && caption && <p key={caption[0]} className={'intro-movie-caption is-' + caption[1]}
          style={{ animationDuration: captionSeconds(shot) + 's' }}>{t(caption[0])}</p>}
      </div>}
      <div ref={logo} className="intro-movie-logo" aria-hidden="true">
        <div className="brand"><BrandWheel /> omni rider</div>
      </div>
    </div>
  );
}
