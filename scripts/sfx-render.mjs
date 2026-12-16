// Small, offline mono mixer for scripts/sfx-generate.mjs. Times are seconds, frequencies Hz.
import { readFileSync } from 'node:fs';

const file = name => new URL('../art/sfx/' + name + '.wav', import.meta.url);
export const renders = new Map();
export const rate = 32_000;
export const tau = 2 * Math.PI;
export const clamp = x => Math.max(0, Math.min(1, x));
const peaks = data => data.reduce((p, x) => Math.max(p, Math.abs(x)), 0);
const recordings = new Map();

// The game's existing PCM takes supply the irregular sounds of bending metal, grit, water, etc.
function recording(name) {
  if (recordings.has(name)) return recordings.get(name);
  const b = readFileSync(file(name));
  const fmt = b.indexOf('fmt ') + 8, start = b.indexOf('data') + 8;
  const channels = b.readUInt16LE(fmt + 2), hz = b.readUInt32LE(fmt + 4);
  if (fmt < 8 || start < 8 || b.readUInt16LE(fmt + 14) !== 16) throw Error('Expected PCM16 ' + name);
  const data = new Float32Array(b.readUInt32LE(start - 4) / (2 * channels));
  for (let i = 0; i < data.length; i++) {
    for (let c = 0; c < channels; c++) data[i] += b.readInt16LE(start + 2 * (i * channels + c)) / (32768 * channels);
  }
  const take = { hz, data };
  recordings.set(name, take);
  return take;
}

// Constant skirt-gain bandpass, scaled for similar noise power across bandwidths.
export function band(hz, q) {
  const w = tau * hz / rate, a = Math.sin(w) / (2 * q);
  const b = Math.sqrt(a / (1 + a)), c = 2 * Math.cos(w) / (1 + a), d = (1 - a) / (1 + a);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => {
    const y = b * (x - x2) + c * y1 - d * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    return y;
  };
}

// Each file has its own seed so edits to one take don't change the rest of the bank.
let seed;
export const random = (lo = 0, hi = 1) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return lo + (hi - lo) * seed / 4294967296;
};
export const white = () => random(-1, 1);
let mix;
export function layer(at, seconds, fn) {
  const first = Math.round(at * rate), end = Math.min(mix.length, first + Math.round(seconds * rate));
  for (let i = first; i < end; i++) mix[i] += fn((i - first) / rate, i - first);
}

// A damped resonant mode. Bend (Hz) settles rapidly as the struck material relaxes.
export function ring(at, hz, level, decay, bend = 0) {
  let phase = 0;
  layer(at, 7 * decay, t => {
    phase += tau / rate * (hz + bend * Math.exp(-t / (decay * 0.45)));
    return level * Math.exp(-t / decay) * Math.sin(phase) * clamp(t / 0.0004);
  });
}

export function noise(at, hz, q, level, attack, decay) {
  const filter = band(hz, q);
  layer(at, attack + 7 * decay, t =>
    level * filter(white()) * (t < attack ? t / attack : Math.exp((attack - t) / decay)));
}

export function take(name, at, offset, seconds, speed, level, cutoff = 11000, attack = 0.001) {
  const { hz, data } = recording(name);
  const k = 1 - Math.exp(-tau * cutoff / rate);
  let lp = 0;
  layer(at, seconds, t => {
    const p = (offset + t * speed) * hz, i = Math.floor(p);
    if (i + 1 >= data.length) return 0;
    const x = data[i] + (p - i) * (data[i + 1] - data[i]);
    lp += k * (x - lp);
    return lp * level * clamp(t / attack) * clamp((seconds - t) / (seconds * 0.32));
  });
}

// Early reflections, with the top end rolled off at each bounce.
function room(amount) {
  const dry = mix.slice();
  for (const [ms, gain] of [[7.3, 0.41], [13.7, -0.29], [24.1, 0.21], [38, 0.15], [62.5, -0.1], [92, 0.06]]) {
    let lp = 0;
    const offset = Math.round(ms * rate / 1000);
    for (let i = offset; i < mix.length; i++) {
      lp += 0.57 * (dry[i - offset] - lp);
      mix[i] += amount * gain * lp;
    }
  }
}

// Crossfade the extra tail into the head. Pitched loops span whole cycles.
export function render(name, seconds, play, { overlap = 0, reflections = 0.32, drive = 1.5 } = {}) {
  seed = 5381;
  for (const c of name) seed = Math.imul(seed, 33) ^ c.charCodeAt(0);
  const length = Math.round(rate * seconds), fade = Math.round(rate * overlap);
  mix = new Float32Array(length + fade);
  play(mix.length / rate);
  if (reflections) room(reflections);
  for (let i = 0; i < fade; i++) {
    const k = 0.5 - 0.5 * Math.cos(Math.PI * i / fade);
    mix[i] = mix[i] * k + mix[length + i] * (1 - k);
  }
  mix = mix.subarray(0, length);
  if (!fade) {
    for (let i = 0; i < length; i++) mix[i] *= clamp(i / 12) * clamp((length - 1 - i) / (rate * 0.035));
  } else {
    const dc = mix.reduce((sum, value) => sum + value, 0) / length;
    for (let i = 0; i < length; i++) mix[i] -= dc;
  }
  const peak = peaks(mix);
  if (!Number.isFinite(peak) || peak === 0) throw Error('Invalid render ' + name);
  const pcm = Buffer.alloc(2 * length);
  for (let i = 0; i < length; i++) mix[i] = Math.tanh(drive * mix[i] / peak);
  const dc = fade ? mix.reduce((sum, value) => sum + value, 0) / length : 0;
  const scale = 0.85 / (Math.tanh(drive) + Math.abs(dc));
  for (let i = 0; i < length; i++) {
    const v = scale * (mix[i] - dc);
    pcm.writeInt16LE(Math.round(32767 * v), 2 * i);
  }
  renders.set(name, { pcm, loop: fade > 0 });
}
