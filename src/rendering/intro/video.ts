import { asset } from '../../config/basePath.ts';
import { storyAt } from './timeline.ts';

export const INTRO_VIDEO = asset('/intro/omni-rider-v14.mp4');
export type StoryCue = ReturnType<typeof storyAt>;

type Hooks = {
  status: (state: 'loading' | 'tap' | 'playing') => void;
  caption: (cue: StoryCue) => void;
  fallback: (seconds: number) => void;
  finish: () => void;
};

/** The media element owns the clock, including the silent black lead-in.
 * Language changes only affect the caption rendered by React. */
export function playIntroVideo(video: HTMLVideoElement, signal: AbortSignal, hooks: Hooks) {
  let finished = false, blocked = false, started = false;
  let animation = 0, deadline = 0, attempt = 0;
  const frameClock = typeof video.requestVideoFrameCallback === 'function';
  let lastTime = -1;
  const active = () => !finished && !signal.aborted;
  function paint(seconds: number) {
    if (seconds === lastTime) return;
    lastTime = seconds;
    hooks.caption(storyAt(lastTime));
  }
  function tick(_now: number, frame?: VideoFrameCallbackMetadata) {
    if (!active()) return;
    // Audio and currentTime can run ahead of a slow decoder. Keep both
    // the words and their opacity on the last frame sent to the screen.
    paint(frame?.mediaTime ?? video.currentTime);
    nextFrame();
  }
  function nextFrame() {
    animation = frameClock ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  }
  function hold() {
    if (frameClock) video.cancelVideoFrameCallback(animation);
    else cancelAnimationFrame(animation);
  }
  function pause() {
    attempt++;
    window.clearTimeout(deadline);
    hold();
    video.pause();
  }
  function fallback() {
    if (!active()) return;
    finished = true;
    pause();
    hooks.fallback(video.currentTime);
  }
  function waiting() {
    if (!active() || blocked || document.hidden) return;
    hold();
    // The startup timeout must not advance a movie that is buffering.
    if (started) return;
    window.clearTimeout(deadline);
    deadline = window.setTimeout(fallback, 18000);
  }
  function start() {
    if (!active() || document.hidden) return;
    blocked = false;
    const id = ++attempt;
    waiting();
    void video.play().catch(error => {
      if (!active() || id !== attempt) return;
      if (error.name !== 'NotAllowedError') return fallback();
      window.clearTimeout(deadline);
      blocked = true;
      hooks.status('tap');
    });
  }
  video.addEventListener('playing', () => {
    if (!active() || document.hidden) return;
    started = true;
    window.clearTimeout(deadline);
    hooks.status('playing');
    hold();
    nextFrame();
  }, { signal });
  video.addEventListener('ended', () => {
    if (!active()) return;
    finished = true;
    pause();
    hooks.caption(undefined);
    hooks.finish();
  }, { signal });
  video.addEventListener('waiting', waiting, { signal });
  video.addEventListener('pause', hold, { signal });
  video.addEventListener('error', fallback, { signal });
  document.addEventListener('visibilitychange', () => {
    if (!active() || blocked) return;
    if (document.hidden) pause();
    else start();
  }, { signal });
  signal.addEventListener('abort', () => {
    pause();
    video.removeAttribute('src');
    video.load();
  }, { once: true });
  video.src = INTRO_VIDEO;
  start();
  return () => { if (blocked) start(); };
}
