'use client';

// One master for every language. Only review copies bake in the localised text.
import { useEffect, useRef, useState } from 'react';
import { MESSAGES, type Lang } from '@/i18n/messages';
import { viewfinder } from '@/rendering/intro/lens';
import { introSound } from '@/rendering/intro/score';
import { makeStage } from '@/rendering/intro/stage';
import { atPose, EPIGRAPH_SECONDS, frameAt, STILL, storyAt } from '@/rendering/intro/timeline';
import { FINALE_FIRST, FINALE_FRAMES, FPS, FRAMES, PORT, RATE, SAMPLES, frameSeconds } from './format.ts';

type Status = (message: string) => void;

function canvas(width: number, height: number) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function ease(t: number) {
  const a = Math.max(0, Math.min(1, t));
  return a * a * (3 - 2 * a);
}

async function mixAudio(signal: AbortSignal) {
  const audio = new OfflineAudioContext(2, SAMPLES, RATE);
  const track = introSound(.55, signal, audio);
  if (!track) throw Error('Audio unavailable');
  await track.ready;
  signal.throwIfAborted();
  track.playFrom(-EPIGRAPH_SECONDS);
  const mix = await audio.startRendering();
  const stereo = new Float32Array(SAMPLES * 2);
  const l = mix.getChannelData(0), r = mix.getChannelData(1);
  let peak = 0;
  for (let i = 0; i < SAMPLES; i++) {
    stereo[i * 2] = l[i];
    stereo[i * 2 + 1] = r[i];
    peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
  }
  if (!Number.isFinite(peak) || peak < .01) throw Error('Empty audio');
  for (let i = 0; i < stereo.length; i++) stereo[i] *= .9 / peak;
  return stereo;
}

function reviewText(g: CanvasRenderingContext2D, lang: Lang, seconds: number) {
  const cue = storyAt(seconds);
  if (!cue) return;
  const text = MESSAGES[lang][cue.key];
  g.save();
  g.globalAlpha = cue.opacity;
  g.textBaseline = 'middle';
  if (cue.position === 'centre') {
    g.fillStyle = 'white';
    g.textAlign = 'center';
    g.font = 'italic 44px Georgia';
    g.letterSpacing = '.3px';
    g.fillText(text, g.canvas.width / 2, g.canvas.height / 2 - 19);
  } else {
    g.font = 'italic 800 23px Arial';
    g.letterSpacing = '.644px';
    const line = text.toUpperCase();
    const width = Math.ceil(g.measureText(line).width) + 43;
    const x = 77, y = cue.position === 'top' ? 65 : 903;
    g.fillStyle = '#111';
    g.fillRect(x + 3, y + 3, width, 59);
    g.fillStyle = '#13151c';
    g.fillRect(x, y, width, 59);
    g.fillStyle = '#fffbed';
    g.fillRect(x + 2, y + 2, width - 4, 55);
    g.fillStyle = '#171820';
    g.fillText(line, x + 21, y + 30);
  }
  g.restore();
}

function compositor(review?: Lang) {
  const still = canvas(1920, 1080), frame = canvas(1920, 1080);
  const g = frame.getContext('2d', { alpha: false })!;
  const overlay = canvas(1280, 720), lens = viewfinder(overlay);
  const { width: w, height: h } = frame;
  const spokes = new Path2D('M6 28h9c7 0 9-6 17-6s10 6 17 6h9v8h-9c-8 0-13 5-13 13v9h-8v-9c0-8-5-13-13-13H6ZM32 26a6 6 0 1 0 0 12 6 6 0 1 0 0-12Z');
  function drawBrand() {
    g.save();
    const em = Math.min(.075 * w, .1333 * h);
    g.font = '800 ' + em + 'px Arial';
    g.letterSpacing = (-.048 * em) + 'px';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.fillStyle = g.strokeStyle = 'white';
    const width = g.measureText('omni rider').width;
    const px = (w - width - em * 1.274) / 2;
    g.fillText('omni rider', px + 1.274 * em, h / 2 + .033 * em);
    g.translate(px + .517 * em, h / 2 + .103 * em);
    g.rotate(-Math.PI / 18);
    g.scale(em * 1.034 / 64, em * 1.034 / 64);
    g.translate(-32, -32);
    g.fill(spokes, 'evenodd');
    g.beginPath();
    g.arc(32, 32, 27, 0, Math.PI * 2);
    g.lineWidth = 6.5;
    g.stroke();
    g.restore();
  }

  let held = false;
  function paint(time: number, scene: HTMLCanvasElement) {
    g.globalAlpha = 1;
    g.fillStyle = 'black';
    g.fillRect(0, 0, w, h);
    if (time >= 0) {
      const f = frameAt(time);
      // The WebGL backbuffer can be discarded between animation frames.
      if (!held && time >= STILL) {
        still.getContext('2d')!.drawImage(scene, 0, 0);
        held = true;
      }
      g.globalAlpha = f.opacity;
      // The damaged viewfinder already includes the camera image. Fading
      // both layers separately would leak the next scene through the snow.
      if (!f.dropout) g.drawImage(held ? still : scene, 0, 0);
      lens(f, scene);
      if (!overlay.hidden) g.drawImage(overlay, 0, 0, w, h);
      if (f.logoOpacity > 0) {
        g.globalAlpha = f.logoOpacity;
        drawBrand();
      }
    }
    // Keep the black lead-in and dissolve under the separate epigraph.
    // Its duration is already included in the audio and caption clock.
    if (time >= 0 && time < .9) {
      g.globalAlpha = 1 - ease(time / .9);
      g.fillStyle = 'black';
      g.fillRect(0, 0, w, h);
    }
    if (review) reviewText(g, review, time + EPIGRAPH_SECONDS);
  }
  return { frame, paint };
}

function jpeg(frame: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    frame.toBlob(b => b ? resolve(b) : reject(Error('Could not encode frame')), 'image/jpeg', .973);
  });
}

async function render(token: string, review: Lang | undefined, preview: HTMLCanvasElement, status: Status, signal: AbortSignal) {
  async function send(name: string, body: BodyInit) {
    const url = 'http://127.0.0.1:' + PORT + '/' + token + '/' + name;
    const res = await fetch(url, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' }, signal });
    if (!res.ok) throw Error(await res.text());
    return res.text();
  }
  status('Loading');
  const scene = canvas(1920, 1080), out = preview.getContext('2d')!;
  const stage = await makeStage(scene, signal, 'capture');
  const { frame, paint } = compositor(review);
  const query = new URLSearchParams(window.location.search);
  if (!token || query.has('stills')) {
    // Quick lighting/pose checks, in MP4 seconds. Warm the rig before each sample.
    const take = query.get('take');
    const samples: Record<string, number[]> = {
      summer: [6.3, 10.1, 13.9, 17.6, 21.3, 23.8],
      jets: [31.68, 31.86, 32.12, 32.96, 33.78, 70.5],
      movement: [38.79, 39.25, 39.66, 46.96, 48.49, 50.63],
      perimeter: [31.68, 39.25, 46.96, 48.49, 69.86, 70.5],
      detail: [38.69, 39.25, 39.51, 40.62, 69.86, 70.5],
      smoke: [36.9, 38.55, 39.17, 53.42, 54.44, 55.55],
      wreck: [38.38, 38.85, 39.46, 39.85, 40.62, 41.45],
      sky: [62.71, 63.55, 64.12, 64.62, 65.35, 66.2],
      breath: [65.96, 66.38, 66.75, 66.96, 69.37, 70.3],
      straight: [67.63, 68.16, 68.94, 69.46, 69.67, 70.3],
      runway: [49.33, 49.72, 50.14, 50.96, 51.27, 51.68],
      action: [32.78, 34.17, 36.14, 39.46, 54.07, 56.36],
      text: [3, 7.24, 18.4, 42.96, 64.12, 75.7],
      overview: [8.4, 17.4, 30.72, 50.55, 59.14, 71.2],
    };
    if (token && (!take || !Object.hasOwn(samples, take))) throw Error('Unknown take');
    const sheet = take && Object.hasOwn(samples, take) ? samples[take] : samples.overview;
    const waterfront = Math.ceil((atPose(53.8) + EPIGRAPH_SECONDS) * FPS);
    let last = -1;
    for (const [i, seconds] of sheet.entries()) {
      const n = Math.round(seconds * FPS);
      // The dragon needs the full rear-up. Jumping straight to the bite
      // leaves its body low and changes the distance to the flame.
      const start = n >= waterfront ? waterfront : n - FPS * 2;
      for (let k = Math.max(last + 1, start); k <= n && frameSeconds(k) < STILL + 1 / FPS; k++) {
        if (frameSeconds(k) >= 0) stage.render(frameSeconds(k));
      }
      last = n;
      paint(frameSeconds(n), scene);
      if (token) await send(String(i), await jpeg(frame));
      out.drawImage(frame, (i % 2) * 960, Math.floor(i / 2) * 540, 960, 540);
      status(String(seconds));
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
    }
    if (token) await send('done', '');
    status('Proof ready');
    return;
  }
  const finale = query.has('finale');
  const first = finale ? FINALE_FIRST : 0;
  const count = finale ? FINALE_FRAMES : FRAMES;
  const audio = await mixAudio(signal);
  await send('audio', audio.subarray(first * 2 * RATE / FPS, (first + count) * 2 * RATE / FPS));
  // Bound the queue and preserve the frame order.
  let stream = Promise.resolve('');
  const pending: Promise<string>[] = [];
  for (let n = 0; n < count; n++) {
    signal.throwIfAborted();
    const time = frameSeconds(first + n);
    if (time >= 0 && time < STILL + 1 / FPS) stage.render(time);
    if (scene.width !== frame.width || scene.height !== frame.height) throw Error('Wrong resolution');
    paint(time, scene);
    if (n % 12 === 0) {
      status(n + ' / ' + count);
      out.drawImage(frame, 0, 0, 960, 540);
    }
    const image = jpeg(frame);
    stream = stream.then(async () => send(String(n), await image));
    pending.push(stream);
    if (pending.length > 3) await pending.shift();
  }
  await stream;
  status(await send('done', ''));
}

export default function Capture() {
  const [status, set] = useState('');
  const [proof, setProof] = useState(false);
  const preview = useRef<HTMLCanvasElement>(null);
  const current = useRef<AbortController | null>(null);
  const capture = window.location.hash.match(/^#capture(?:=([a-f0-9]{48}))?(?:&lang=(ru|en|pt))?$/);
  const token = capture?.[1], review = capture?.[2] as Lang | undefined;
  const stills = new URLSearchParams(window.location.search).has('stills');
  const ready = !status || status === 'Proof ready';
  const button = { background: '#e9eef8', color: '#131b28', borderRadius: 4, padding: '7px 14px', cursor: 'pointer' };
  useEffect(() => () => current.current?.abort(), []);
  function start(key = '') {
    const life = new AbortController();
    current.current = life;
    setProof(!key || stills);
    void render(key, review, preview.current!, set, life.signal)
      .catch(error => set(String(error))).finally(() => life.abort());
  }
  return <main style={{ position: 'fixed', inset: 0, background: '#10151d', color: 'white', textAlign: 'center', overflow: 'auto', zIndex: 99999 }}>
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 12 }}>
      {ready && <button style={button} onClick={() => start()}>Proof</button>}
      {token && ready && <button style={button} onClick={() => start(token)}>{stills ? 'Save stills' : review ? 'Record ' + review.toUpperCase() : 'Record master'}</button>}
      <span role="status">{status}</span>
    </div>
    <canvas ref={preview} width={proof ? 1920 : 960} height={proof ? 1620 : 540} style={{ maxWidth: '100%', height: 'auto' }} />
  </main>;
}
