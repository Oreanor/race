import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { playIntroVideo, INTRO_VIDEO, INTRO_VIDEO_AV1 } = await import('../src/rendering/intro/video.ts');

function player(t) {
  const life = new AbortController();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  let frame, timeout;
  const previous = new Map();
  for (const [k,v] of Object.entries({
    document: doc,
    window: { setTimeout(fn) { timeout = fn; return 1; }, clearTimeout() { timeout = null; } },
    requestAnimationFrame(fn) { frame = fn; return 1; }, cancelAnimationFrame() { frame = null; },
  })) {
    previous.set(k, globalThis[k]);
    globalThis[k] = v;
  }
  t.after(() => {
    life.abort();
    for (const [k,v] of previous) {
      if (v === undefined) delete globalThis[k];
      else globalThis[k] = v;
    }
  });
  const video = Object.assign(new EventTarget(), {
    currentTime: 0, canPlayType: t.mock.fn(() => ''), play: t.mock.fn(async () => {}), pause: t.mock.fn(),
    load: t.mock.fn(), removeAttribute(key) { delete this[key]; },
  });
  const hooks = { status: t.mock.fn(), caption: t.mock.fn(), finish: t.mock.fn(), fallback: t.mock.fn() };
  return {
    doc, video, hooks, life, start: () => playIntroVideo(video, life.signal, hooks),
    tick: () => frame?.(), timeout: () => timeout?.(),
  };
}

test('stream overlays follow the decoded time, stay put while stalled and stop on exit', t => {
  const { doc, video, hooks, life, start, tick } = player(t);
  start();
  assert.equal(video.src, INTRO_VIDEO);
  assert.ok(INTRO_VIDEO.endsWith('/intro/omni-rider-v17.mp4'));
  video.dispatchEvent(new Event('playing'));
  const current = () => hooks.caption.mock.calls.at(-1).arguments[0]?.key;
  for (const [time, key] of [[2, 'story.epigraph'], [7, 'story.0'], [18, undefined], [64, 'story.present']]) {
    video.currentTime = time;
    tick();
    assert.equal(current(), key);
    const count = hooks.caption.mock.callCount();
    tick();
    assert.equal(hooks.caption.mock.callCount(), count);
  }
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(video.pause.mock.callCount(), 1);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(video.play.mock.callCount(), 2);
  video.dispatchEvent(new Event('ended'));
  assert.equal(hooks.finish.mock.callCount(), 1);
  assert.equal(current(), undefined);
  life.abort();
  assert.equal(video.src, undefined);
  video.dispatchEvent(new Event('error'));
  assert.equal(hooks.fallback.mock.callCount(), 0);
});

test('a stalled decoder holds a half-faded caption until a new frame is presented', t => {
  const { video, hooks, start, timeout } = player(t);
  let present;
  video.requestVideoFrameCallback = fn => { present = fn; return 1; };
  video.cancelVideoFrameCallback = () => { present = null; };
  start();
  video.dispatchEvent(new Event('playing'));
  video.currentTime = 7;
  present(0, { mediaTime: 5.65 });
  const cue = () => hooks.caption.mock.calls.at(-1).arguments[0];
  assert.equal(cue().key, 'story.0');
  assert.ok(cue().opacity > 0 && cue().opacity < 1);
  video.dispatchEvent(new Event('waiting'));
  timeout();
  assert.equal(present, null);
  assert.equal(hooks.fallback.mock.callCount(), 0);
  video.dispatchEvent(new Event('playing'));
  assert.equal(hooks.caption.mock.callCount(), 1);
  present(1, { mediaTime: 7 });
  assert.equal(cue().opacity, 1);
  present(2, { mediaTime: 18 });
  assert.equal(cue(), undefined);
});

test('AV1 is asked for where it plays, and H.264 takes over from the same second if it fails', async t => {
  const { video, hooks, start } = player(t);
  video.canPlayType = () => 'probably';
  const failure = Promise.withResolvers();
  video.play.mock.mockImplementationOnce(() => failure.promise);
  start();
  assert.equal(video.src, INTRO_VIDEO_AV1);
  video.currentTime = 12;
  failure.reject(new DOMException('decode', 'NotSupportedError'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(hooks.fallback.mock.callCount(), 0);
  video.dispatchEvent(new Event('error'));
  assert.equal(video.src, INTRO_VIDEO);
  assert.equal(video.currentTime, 12);
  assert.equal(video.play.mock.callCount(), 2);
  video.dispatchEvent(new Event('error'));
  assert.deepEqual(hooks.fallback.mock.calls.map(call => call.arguments), [[12]]);
});

test('both cuts of the intro are in place and AV1 is the smaller', async () => {
  const { statSync } = await import('node:fs');
  const size = url => statSync(new URL('../public' + url, import.meta.url)).size;
  assert.ok(size(INTRO_VIDEO_AV1) < size(INTRO_VIDEO) * .75);
});

test('a missing video still times out during initial loading', t => {
  const { start, hooks, timeout } = player(t);
  start();
  timeout();
  assert.equal(hooks.fallback.mock.callCount(), 1);
});

test('blocked audio waits for a gesture, buffering waits for playback and errors fall back', async t => {
  const { video, hooks, start, timeout, tick } = player(t);
  video.play.mock.mockImplementationOnce(async () => { throw new DOMException('gesture', 'NotAllowedError'); });
  const activate = start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(hooks.status.mock.calls[0].arguments[0], 'tap');
  timeout();
  assert.equal(hooks.fallback.mock.callCount(), 0);
  activate();
  assert.equal(video.play.mock.callCount(), 2);
  video.dispatchEvent(new Event('playing'));
  video.currentTime = 31.7;
  tick();
  video.dispatchEvent(new Event('waiting'));
  const count = hooks.caption.mock.callCount();
  video.currentTime = 32;
  tick();
  timeout();
  assert.equal(hooks.caption.mock.callCount(), count);
  assert.equal(hooks.fallback.mock.callCount(), 0);
  video.currentTime = 31.7;
  video.dispatchEvent(new Event('error'));
  assert.equal(hooks.fallback.mock.callCount(), 1);
  assert.equal(hooks.fallback.mock.calls[0].arguments[0], 31.7);
});
