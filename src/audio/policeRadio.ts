import clips from './policeClips.json' with { type: 'json' };
import groups from './policeLines.json' with { type: 'json' };
import { asset } from '../config/basePath.ts';

export const rate = 22050;
export const lines = { ...groups.radio, ...groups.megaphone };
export type Line = keyof typeof lines;
export type Voice = keyof typeof clips;
export const voices = Object.keys(clips) as Voice[];
export const radio = Object.keys(groups.radio) as Line[];
export const megaphone = Object.keys(groups.megaphone) as Line[];
export type Call = { line: Line; voice: Voice; unit: number; gap: number };
export const units = [12, 24, 36, 48];

export const defaults = {
  radio: { filter: 78, drive: 55, static: 46, squelch: 66, chirp: 35, dropout: 16 },
  megaphone: { filter: 54, drive: 70, resonance: 54, echo: 47, distance: 45, decay: 38 },
};
export type Settings = typeof defaults;

export const storage = 'omni.policeRadio.v1';

export function readSettings(): Settings {
  const saved = JSON.parse(localStorage.getItem(storage) || 'null');
  const result = structuredClone(defaults);
  for (const channel of ['radio', 'megaphone'] as const) {
    const values: Record<string, number> = result[channel];
    for (const key of Object.keys(values)) {
      const n = saved?.[channel]?.[key];
      if (Number.isFinite(n) && n >= 0 && n <= 100) values[key] = n;
    }
  }
  return result;
}

export async function loadPoliceBank() {
  const response = await fetch(asset('/sfx/voices/police.mp3'));
  if (!response.ok) throw new Error('Speech unavailable');
  // The cut points are in native samples, independent of the output device.
  const decoder = new OfflineAudioContext(1, 1, rate);
  const bank = (await decoder.decodeAudioData(await response.arrayBuffer())).getChannelData(0);
  // Reject bad cuts here, before transmission() runs inside the driving frame.
  for (const voice of voices) {
    for (const [start, end] of Object.values(clips[voice])) {
      if (end > bank.length || !bank.subarray(start, end).some(x => Math.abs(x) >= .004)) {
        throw new Error('Incomplete police speech sprite');
      }
    }
  }
  return bank;
}

function shuffleCrew(random: () => number) {
  const crew = [...voices];
  for (let i = crew.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [crew[i], crew[j]] = [crew[j], crew[i]];
  }
  return crew;
}

// Joe's takes are already brisk. Give the slower speakers a firmer push.
const pace: Record<Voice, number> = { joe: 1.07, kristin: 1.085, kathleen: 1.105, bryce: 1.12 };
const replyGap = (random: () => number) => .09 + random() * .15;

/** Live patrols only report the stages they reach. All cars share one exchange. */
export class PatrolRadio {
  private crew = shuffleCrew(Math.random);
  private speaker = 0;
  private stage = 0;
  private reply?: Line;
  private last = -Infinity;

  cancelReply() { this.reply = undefined; }

  /** Called when the voice channel is free. Drop a reply delayed by another speaker. */
  next(distance: number, now: number): Call | undefined {
    let line = this.reply;
    this.reply = undefined;
    if (!line || now - this.last > 4) {
      const stage = distance <= 75 ? 3 : distance <= 230 ? 2 : 1;
      if (stage <= this.stage || now - this.last < 2.2) return;
      if (stage === 1) [line, this.reply] = ['backup', 'responding'];
      else if (stage === 2) [line, this.reply] = ['spotted', 'pursuit'];
      else [line, this.reply] = ['arrived', this.stage === 2 ? 'joining' : 'spotted'];
      this.stage = stage;
    }
    this.last = now;
    const car = this.speaker++ % this.crew.length;
    return { unit: units[car], voice: this.crew[car], line, gap: replyGap(Math.random) };
  }
}

/** Shuffle the crew once, then keep each voice with its car until arrival. */
export function chase(random = Math.random): Call[] {
  const crew = shuffleCrew(random);
  const pick = (...choices: Line[]) => choices[Math.floor(random() * choices.length)];
  const calls: Call[] = [];
  function say(car: number, line: Line) {
    calls.push({ unit: units[car], voice: crew[car], line, gap: replyGap(random) });
  }
  say(0, 'spotted');
  if (random() < .5) {
    say(1, 'pursuit');
    say(0, 'backup');
    say(2, 'responding');
  } else {
    say(2, 'responding');
    say(1, 'pursuit');
    say(0, pick('turn', 'traffic'));
  }
  say(1, pick('north', 'bridge', 'speed'));
  say(3, 'joining');
  const hazard = pick('traffic', 'turn', 'red');
  say(0, calls.some(call => call.line === hazard) ? 'red' : hazard);
  say(1, 'lost');
  say(0, 'visual');
  if (random() < .5) say(2, 'negative');
  say(3, pick('found', 'ahead'));
  say(2, 'slowing');
  say(3, 'stopped');
  say(0, 'arrived');
  say(1 + Math.floor(random() * 3), pick(...megaphone));
  return calls;
}

// Two-pole Butterworth filters, with an optional resonant peak for the PA horn.
function filter(hz: number, high: boolean, q = Math.SQRT1_2, sampleRate = rate) {
  const k = Math.tan(Math.PI * hz / sampleRate);
  const norm = 1 / (1 + k / q + k * k);
  const b = (high ? 1 : k * k) * norm;
  const a1 = 2 * (k * k - 1) * norm, a2 = (1 - k / q + k * k) * norm;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return (x: number) => {
    const y = b * (x + (high ? -2 : 2) * x1 + x2) - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

const frames = (seconds: number) => Math.round(seconds * rate);
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** A brisk attack and finish, with a little more room for the words in between. */
function radioSample(clip: Float32Array, u: number) {
  const pos = clip.length * (u + .065 * u * (1 - u) * (1 - 2 * u));
  const j = Math.floor(pos);
  return clip[j] + (clip[Math.min(j + 1, clip.length - 1)] - clip[j]) * (pos - j);
}

export function transmission(bank: Float32Array, { voice, line }: Call, settings: Settings) {
  let [start, end] = clips[voice][line];
  if (end > bank.length) throw new Error('Incomplete police speech sprite');
  // Trim the sprite margins and any codec delay, preserving soft consonants.
  while (start < end && Math.abs(bank[start]) < .004) start++;
  while (end > start && Math.abs(bank[end - 1]) < .004) end--;
  if (start === end) throw new Error('Empty police line');
  const pa = megaphone.includes(line);
  const r = settings.radio, m = settings.megaphone;
  const patch = pa ? m : r;
  const width = patch.filter / 100;
  const hp = filter(120 + width * (pa ? 450 : 600), true);
  const lp = filter(5800 - width * 3600, false);
  const speaker = filter(5400 - width * 3100, false);
  const horn = filter(1550, false, 1 + m.resonance * .042);
  const hiss = filter(4150, false), rumble = filter(680, true);
  const lead = frames(pa ? .045 : .127);
  // Change the delivery before the effects so the radio chirp and squelch keep their timing.
  const clip = bank.subarray(start, end);
  const speed = pace[voice] + (line === 'backup' || line === 'pursuit' ? .025 : 0);
  const length = pa ? clip.length : Math.round(clip.length / speed);
  const release = lead + length;
  const delay = frames(.055 + m.distance * .0016);
  const samples = new Float32Array(release + (pa ? delay * 5 : frames(.17)));
  const drive = 1.8 + patch.drive * .115;
  const compression = pa ? 5 : 2.8; // let stressed syllables stand out on the radio
  // A repeatable noise track keeps preview, live edits and WAV export in sync.
  let seed = start + 1;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  let envelope = 0, fade = 1, target = 1;
  for (let i = 0; i < samples.length; i++) {
    const j = i - lead;
    const raw = j < 0 || j >= length ? 0 : pa ? clip[j] : radioSample(clip, j / length);
    const x = lp(hp(raw));
    // Fast attack, slower release to lift quiet syllables before saturation.
    envelope += (Math.abs(x) - envelope) * (Math.abs(x) > envelope ? .021 : .0008);
    const mic = Math.tanh(x * drive / (.52 + envelope * compression));
    if (pa) {
      samples[i] = speaker(mic + horn(mic) * m.resonance * .009);
    } else {
      const t = i / rate, tail = (i - release) / rate;
      const open = Math.exp(-t * 26);
      const close = tail < 0 ? 0 : Math.exp(-tail * 19);
      const burst = (open + close) * r.squelch * .013;
      const key = t - .034;
      const beep = key > 0 && key < .058
        ? Math.sin(2 * Math.PI * (1120 + voices.indexOf(voice) * 90) * key)
          * clamp(Math.min(key, .058 - key) * 300) * r.chirp * .005 : 0;
      if (i % 480 === 0) target = noise() < -.78 ? 1 - r.dropout * .01 : 1;
      fade += (target - fade) * .018;
      const fuzz = hiss(rumble(noise())) * (burst + r.static * .0024 + (1 - fade) * .18);
      samples[i] = speaker(mic * fade) + fuzz + beep;
    }
  }
  if (pa) {
    // Distinct street reflections, progressively quieter with distance.
    for (let i = samples.length - 1; i >= delay; i--) {
      let level = m.echo * .007;
      for (let j = i - delay; j >= 0 && j >= i - 4 * delay; j -= delay) {
        samples[i] += samples[j] * level;
        level *= .22 + m.decay * .006;
      }
    }
  }
  for (let i = 0; i < samples.length; i++) {
    const edge = clamp(Math.min(i, samples.length - 1 - i) / 90);
    samples[i] = edge * .86 * Math.tanh(samples[i] * (pa ? .66 : .88));
  }
  return samples;
}

/**
 * Any voice keyed over the patrol's handset, as transmission() sends a radio line: the same band,
 * compressed drive, squelch bursts, key chirp, static and dropouts, at the voice's own sample rate.
 * `seed` fixes the noise (the same line sounds the same), `chirp` is the key's tone in Hz.
 */
export function overRadio(clip: Float32Array, sampleRate: number, chirp: number, seed: number, r = defaults.radio) {
  const at = (s: number) => Math.round(s * sampleRate);
  const width = r.filter / 100;
  const hp = filter(120 + width * 600, true, undefined, sampleRate);
  const lp = filter(5800 - width * 3600, false, undefined, sampleRate);
  const speaker = filter(5400 - width * 3100, false, undefined, sampleRate);
  const hiss = filter(4150, false, undefined, sampleRate), rumble = filter(680, true, undefined, sampleRate);
  const lead = at(.127), release = lead + clip.length;
  const samples = new Float32Array(release + at(.17));
  const drive = 1.8 + r.drive * .115;
  const step = Math.round(480 * sampleRate / rate), follow = rate / sampleRate;
  const noise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2147483648 - 1;
  };
  let envelope = 0, fade = 1, target = 1;
  for (let i = 0; i < samples.length; i++) {
    const j = i - lead;
    const x = lp(hp(j < 0 || j >= clip.length ? 0 : clip[j]));
    envelope += (Math.abs(x) - envelope) * (Math.abs(x) > envelope ? .021 : .0008) * follow;
    const mic = Math.tanh(x * drive / (.52 + envelope * 2.8));
    const t = i / sampleRate, tail = (i - release) / sampleRate;
    const burst = (Math.exp(-t * 26) + (tail < 0 ? 0 : Math.exp(-tail * 19))) * r.squelch * .013;
    const key = t - .034;
    const beep = key > 0 && key < .058
      ? Math.sin(2 * Math.PI * chirp * key) * clamp(Math.min(key, .058 - key) * 300) * r.chirp * .005 : 0;
    if (i % step === 0) target = noise() < -.78 ? 1 - r.dropout * .01 : 1;
    fade += (target - fade) * .018 * follow;
    const fuzz = hiss(rumble(noise())) * (burst + r.static * .0024 + (1 - fade) * .18);
    samples[i] = speaker(mic * fade) + fuzz + beep;
  }
  for (let i = 0; i < samples.length; i++) {
    const edge = clamp(Math.min(i, samples.length - 1 - i) / 90);
    samples[i] = edge * .86 * Math.tanh(samples[i] * .88);
  }
  return samples;
}

export function mix(bank: Float32Array, calls: Call[], settings: Settings) {
  let length = 0;
  const cues = calls.map(call => {
    const samples = transmission(bank, call, settings);
    const start = length;
    length += samples.length + frames(call.gap);
    return { call, start, samples };
  });
  const pcm = new Float32Array(length);
  for (const { start, samples } of cues) pcm.set(samples, start);
  return { pcm, cues };
}
