import robotLines from './robotLines.json' with { type: 'json' };
import dragonLines from './dragonLines.json' with { type: 'json' };
import { asset } from '../config/basePath.ts';
import { overRadio } from './policeRadio.ts';
import type { RobotVoice } from '@/game/mech/MechSpec';

export type Voice = RobotVoice | 'dragon';
export type RobotLine = keyof typeof robotLines;
export type DragonLine = keyof typeof dragonLines;
export const lines = { ...robotLines, ...dragonLines };
export type Line = keyof typeof lines;
const atlasIds = Object.keys(robotLines) as RobotLine[];
const dragonIds = Object.keys(dragonLines) as DragonLine[];
export const lineIds = [...atlasIds, ...dragonIds];
/** the Hunter's own words over its radio (GameAudio's HUNTER_SAYS): the walker and the tank do not say them */
export const hunterOnly: readonly RobotLine[] = ['sight', 'terminated', 'activated'];
const walkerIds = atlasIds.filter(id => !hunterOnly.includes(id));
export function linesFor(voice: Voice): readonly Line[] {
  return voice === 'dragon' ? dragonIds : voice === 'hunter' ? atlasIds : walkerIds;
}
export const rate = 24000;
const bands = 40, hop = 192; // 8 ms, see scripts/robot-voices.py

export const controls = {
  bass: ['Bass', 0, 100, '%'],
  hall: ['Hall', 0, 100, '%'],
  pitch: ['Pitch', 40, 180, ' Hz'],
  speed: ['Speed', 55, 145, '%'],
  formant: ['Formant', 70, 120, '%'],
  brightness: ['Brightness', 0, 100, '%'],
  sub: ['Sub octave', 0, 100, '%'],
  metal: ['Ring mod', 0, 100, '%'],
  drive: ['Overdrive', 0, 100, '%'],
  echo: ['Tape echo', 0, 100, '%'],
  accent: ['Accent', 0, 100, '%'],
} as const;
export type Patch = Record<keyof typeof controls, number>;
// Abyss is the tank's mix; the mech and the dragon have their own below.
export const presets = {
  abyss: { bass: 100, hall: 55, pitch: 42, speed: 95, formant: 70, brightness: 87, sub: 18, metal: 35, drive: 50, echo: 49, accent: 10 },
  standard: { bass: 0, hall: 0, pitch: 87, speed: 86, formant: 93, brightness: 43, sub: 37, metal: 14, drive: 24, echo: 24, accent: 0 },
} satisfies Record<string, Patch>;
export type Preset = keyof typeof presets;

// Voice Lab could save the brighter trial preset just by selecting the dragon.
const previousDragonAbyss: Patch = {
  bass: 33, hall: 25, pitch: 76, speed: 60, formant: 95, brightness: 68, sub: 17, metal: 12, drive: 20, echo: 7, accent: 0,
};

export function defaultPatch(voice: Voice, preset: Preset): Patch {
  if (preset === 'abyss' && voice === 'dragon') {
    return { bass: 100, hall: 48, pitch: 40, speed: 83, formant: 70, brightness: 100, sub: 28, metal: 0, drive: 58, echo: 32, accent: 11 };
  }
  if (preset === 'abyss' && voice === 'mech') {
    return { bass: 98, hall: 25, pitch: 44, speed: 100, formant: 70, brightness: 100, sub: 18, metal: 0, drive: 41, echo: 46, accent: 10 };
  }
  // the Hunter: a clipped machine voice, dry; the radio (radioVoice) takes its lows and highs away
  if (preset === 'abyss' && voice === 'hunter') {
    return { bass: 100, hall: 0, pitch: 47, speed: 105, formant: 71, brightness: 92, sub: 24, metal: 38, drive: 63, echo: 0, accent: 4 };
  }
  return { ...presets[preset] };
}

const storageKey = (voice: Voice) => voice === 'dragon' ? 'omni.voice.2.dragon' : 'omni.voice.2.atlas.' + voice;
export function activePreset(voice: Voice): Preset {
  try {
    return localStorage.getItem(storageKey(voice) + '.preset') === 'standard' ? 'standard' : 'abyss';
  } catch { return 'abyss'; }
}

export function readPatch(voice: Voice, preset = activePreset(voice)): Patch {
  const patch = defaultPatch(voice, preset);
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey(voice) + '.' + preset) || '{}');
    const keys = Object.keys(controls) as (keyof Patch)[];
    if (voice === 'dragon' && preset === 'abyss' && keys.every(key => key === 'accent' || saved[key] === previousDragonAbyss[key])) return patch;
    for (const key of keys) {
      const [, min, max] = controls[key];
      if (Number.isInteger(saved[key]) && saved[key] >= min && saved[key] <= max) patch[key] = saved[key];
    }
  } catch { /* Storage is optional. */ }
  return patch;
}

export function savePatch(voice: Voice, patch: Patch, preset: Preset) {
  try {
    localStorage.setItem(storageKey(voice) + '.' + preset, JSON.stringify(patch));
    localStorage.setItem(storageKey(voice) + '.preset', preset);
    return true;
  } catch { return false; }
}

export type Bank = Record<Line, Uint8Array> & { growl: Int8Array };
export function parseBank(data: ArrayBuffer): Bank {
  const view = new DataView(data);
  let offset = 0;
  const bank = {} as Bank;
  for (const key of lineIds) {
    const size = view.getUint32(offset, true);
    if (!size || size % bands || size > 50000) throw Error('Invalid voice clip');
    bank[key] = new Uint8Array(data, offset + 4, size);
    offset += size + 4;
  }
  // Four seconds of the dragon's roar at 3 kHz, shared by every spoken line.
  if (data.byteLength - offset !== 4 * 3000) throw Error('Invalid voice bank');
  bank.growl = new Int8Array(data, offset);
  return bank;
}

let bank: Promise<Bank> | undefined;
export function loadVoice() {
  return bank ??= fetch(asset('/sfx/voices/en.bin') + '?v=4').then(async r => {
    if (!r.ok) throw Error('Missing voice bank');
    return parseBank(await r.arrayBuffer());
  }).catch(error => {
    bank = undefined;
    throw error;
  });
}

// Track the energy in the vowel bands, so the sub and growl close with each syllable.
function voicedLayer(clip: Uint8Array, stride: number, shape: number, sample: (i: number, level: number) => number) {
  const envelope = new Float32Array(clip.length / bands);
  let peak = 0;
  for (let frame = 0; frame < envelope.length; frame++) {
    let power = 0;
    for (let b = 0; b < 11; b++) power += (clip[frame * bands + b] / 255) ** 4;
    envelope[frame] = Math.sqrt(power);
    peak = Math.max(peak, envelope[frame]);
  }
  const out = new Float32Array(envelope.length * stride);
  if (!peak) return out;
  let level = 0;
  for (let frame = 0, i = 0; frame < envelope.length; frame++) {
    const target = Math.max(0, envelope[frame] / peak - .025) ** shape;
    const delta = (target - level) / stride;
    for (let j = 0; j < stride; j++, i++) {
      level += delta;
      out[i] = sample(i, level);
    }
  }
  return out;
}

function bassLayer(clip: Uint8Array, stride: number, pitch: number, contour?: (i: number) => number) {
  const step = 2 * Math.PI * (pitch > 95 ? pitch / 2 : pitch) / rate;
  let phase = 0;
  return voicedLayer(clip, stride, .68, (i, level) => {
    const w = contour ? phase : step * i;
    if (contour) phase += step * contour(i);
    return level * (Math.sin(w) + .75 * Math.sin(2*w) + .55 * Math.sin(3*w) + .3 * Math.sin(4*w));
  });
}

function dragonGrowl(clip: Uint8Array, stride: number, roar: Int8Array) {
  // Follow each vowel immediately, then let its low rumble decay over about 40 ms.
  let release = 0;
  return voicedLayer(clip, stride, .44, (i, level) => {
    release = Math.max(level, release * .9989);
    const pos = i * 3000 / rate, j = Math.floor(pos);
    if (j + 1 >= roar.length) return 0;
    const sample = roar[j] + (roar[j + 1] - roar[j]) * (pos - j);
    return sample / 128 * release;
  });
}

// At 40–45 Hz even the fourth harmonic of the sub is below 200 Hz.
// Boost the voice's own low harmonics as well, so bass survives a small speaker.
// Peaking EQ, +0…12 dB at 285 Hz. Leave the unvoiced high bands alone.
function boostBody(samples: Float32Array, length: number, bass: number) {
  const w = 2 * Math.PI * 285 / rate;
  const A = 10 ** (12 * bass / 4000);
  const alpha = Math.sin(w) / (2 * .9);
  const norm = 1 / (1 + alpha / A);
  const gain = alpha * (A - 1 / A) * norm;
  const a = 2 * Math.cos(w) * norm, r = (1 - alpha / A) * norm;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < length; i++) {
    const x = samples[i];
    const y = gain * (x - x2) + a * y1 - r * y2;
    samples[i] = x + y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
}

// Four damped delay lines with orthogonal feedback. Filter the return so
// consonants stay up front and each successive reflection gets darker.
function addHall(samples: Float32Array, amount: number) {
  const delays = [887, 1093, 1361, 1613].map(n => new Float32Array(n));
  const taps = new Float32Array(4);
  const wet = amount / 100;
  let low = 0;
  for (let i = 0; i < samples.length; i++) {
    // Keep most of the sub-bass dry to avoid a sustained rumble between words.
    low += .03 * (samples[i] - low);
    let sum = 0;
    for (let j = 0; j < delays.length; j++) {
      const line = delays[j];
      taps[j] += .35 * (line[i % line.length] - taps[j]);
      sum += taps[j];
    }
    for (let j = 0; j < delays.length; j++) {
      const line = delays[j];
      line[i % line.length] = (samples[i] - .8 * low) * .5 + .73 * (sum * .5 - taps[j]);
    }
    const reflected = taps[0] - taps[1] + taps[2] - taps[3];
    const mix = (1 - .16 * wet) * samples[i] + .56 * wet * Math.tanh(reflected);
    samples[i] = Math.abs(mix) < .82 ? mix : Math.sign(mix) * (.82 + .17 * Math.tanh((Math.abs(mix) - .82) / .17));
  }
}

/** Frames (8 ms) at the vowels of each line's main stresses, read off the clips' energy. Equal stresses get equal weight. Unsure lines are left out. */
export const stressFrame: Partial<Record<Line, readonly number[]>> = {
  // Every content word gets its own stress; function words (the, to, is, thou, thy) get none.
  purging: [15, 77], humans: [12, 73], destroy: [53], order: [8, 62], pathetic: [36], obey: [40], silence: [22],
  burn: [18], kneel: [14, 92], ashes: [12, 53, 129], die: [103], doom: [46, 104], begone: [38], dust: [11, 76],
  locked: [16, 76], spotted: [10, 81], destroyed: [16, 114], online: [11, 54, 156], scan: [25, 79],
  shield: [23, 61], lost: [16, 98], damage: [10, 69], pursuit: [36, 82], contact: [16, 127],
  multiple: [15, 87], human: [21, 84], silent: [19, 71], lifeless: [47, 94], search: [21, 95],
  signal: [20, 76], reboot: [37], offline: [14, 78], clear: [20, 98],
};

/** 0…1 per frame: a bump around the stressed vowel, quick to rise and slower to let go. */
function stressCurve(frames: number, marks: readonly number[]) {
  const stress = new Float32Array(frames);
  for (const at of marks) {
    for (let f = 0; f < frames; f++) stress[f] = Math.max(stress[f], Math.exp(-(((f - at) / (f < at ? 7 : 12)) ** 2)));
  }
  return stress;
}

// A channel vocoder. The speech supplies only band levels. Two fixed-frequency
// pulse trains supply the harmonics, with noise for fricatives and plosives.
// Accent lifts the main stresses. The final threat has its own continuous descent.
export function synthesize(clip: Uint8Array, patch: Patch, stressAt?: readonly number[], descending = false) {
  const frames = clip.length / bands;
  const stride = Math.round(hop * 100 / patch.speed);
  const length = frames * stride;
  const delay = Math.round(rate * .154);
  const tail = Math.max(patch.echo ? delay * 3 : 0, patch.hall ? Math.round(rate * .94) : 0);
  const out = new Float32Array(length + tail);
  const pulse = new Float32Array(length);
  const noise = new Float32Array(length);
  const stress = patch.accent && stressAt?.length ? stressCurve(frames, stressAt) : null;
  // Start at the speaker's usual pitch and fall two semitones into the held vowel.
  const contour = descending ? (i: number) => 2 ** (-2 * Math.min(1, i / (length * .8)) / 12) : undefined;
  const push = (i: number) => stress ? patch.accent / 100 * stress[Math.min(frames - 1, Math.floor(i / stride))] : 0;
  for (let t = 0, n = 0, period = 0; t < length - 1; t += period, n++) {
    period = rate / (patch.pitch * (contour ? contour(t) : 2 ** (push(t) * 3 / 12)));
    const i = Math.floor(t), f = t - i;
    const strength = Math.sqrt(period) * (1 + (n % 2 ? -1 : 1) * patch.sub / 110);
    pulse[i] = strength * (1 - f);
    pulse[i+1] = strength * f;
  }
  let seed = 41;
  for (let i = 0; i < length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    noise[i] = seed / 1240000000;
  }
  for (let b = 0; b < bands; b++) {
    const center = 1500 * (7 ** ((b + 1) / 41) - 1);
    const freq = center * patch.formant / 100;
    const w = 2 * Math.PI * freq / rate;
    const width = Math.max(120, (freq + 1500) * .063);
    const alpha = Math.sin(w) * width / (2 * freq);
    const a = 2 * Math.cos(w) / (1 + alpha), r = (1 - alpha) / (1 + alpha);
    const hiss = Math.min(1, .035 + (center / 4700) ** 2);
    const tilt = ((center + 250) / 1250) ** ((patch.brightness - 44) / 92);
    const gain = Math.sqrt(alpha / (1 + alpha)) * tilt;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, level = 0;
    for (let frame = 0, i = 0; frame < frames; frame++) {
      const target = (clip[frame * bands + b] / 255) ** 1.8;
      const delta = (target - level) / stride;
      for (let j = 0; j < stride; j++, i++) {
        const x = pulse[i] * (1 - hiss) + noise[i] * hiss;
        const y = gain * (x - x2) + a * y1 - r * y2;
        x2 = x1; x1 = x; y2 = y1; y1 = y;
        level += delta;
        out[i] += y * level;
      }
    }
  }
  let energy = 0;
  for (let i = 0; i < length; i++) energy += out[i] ** 2;
  const gain = (.16 + patch.drive / 180) / Math.max(.001, Math.sqrt(energy / length));
  const depth = patch.metal / 120, echo = patch.echo / 155;
  const bass = patch.bass ? bassLayer(clip, stride, patch.pitch, contour) : null;
  for (let i = 0; i < length; i++) {
    const ring = 1 - depth + depth * Math.cos(i * 2 * Math.PI * 37 / rate);
    out[i] = Math.tanh(out[i] * ring * gain * (1 + .9 * push(i))) * (.93 - patch.drive * .004);
  }
  if (bass) boostBody(out, length, patch.bass);
  let tape = 0;
  for (let i = 0; i < out.length; i++) {
    if (i >= delay) tape += .48 * (out[i - delay] - tape);
    const low = bass && i < length ? bass[i] * patch.bass * .004 : 0;
    out[i] = Math.min(1, (out.length - i) / 360) * .95 * Math.tanh(out[i] + low + tape * echo);
  }
  if (patch.hall) addHall(out, patch.hall);
  return out;
}

/** Restore articulation lost to heavy overdrive. Both paths use the same pulse train and timing. */
export function synthesizeLine(bank: Bank, line: Line, patch: Patch) {
  const voice = synthesize(bank[line], patch, stressFrame[line], line === 'return');
  if (!(line in dragonLines) || patch.drive <= 50) return voice;

  // Use the original speech bands for the dry detail. Keep the dragon's bass and reverb tail.
  const detail = synthesize(bank[line], {
    ...patch, bass: 0, hall: 0, formant: 100, brightness: 62, metal: 0, drive: 16, echo: 0,
  }, stressFrame[line], line === 'return');
  const mix = (patch.drive - 50) / 50;
  const bass = mix * patch.bass / 100;
  const growl = dragonGrowl(bank[line], Math.round(hop * 100 / patch.speed), bank.growl);
  // High-pass the difference in both directions so the two paths stay in phase.
  const k = 1 - Math.exp(-2 * Math.PI * 530 / rate);
  let low = 0;
  for (let i = 0; i < detail.length; i++) {
    const delta = 1.85 * detail[i] - .85 * voice[i];
    low += k * (delta - low);
    detail[i] = delta - low;
  }
  low = 0;
  for (let i = detail.length - 1; i >= 0; i--) {
    low += k * (detail[i] - low);
    const speech = voice[i] + mix * (detail[i] - low);
    const sample = speech * (1 - .12 * bass) + growl[i] * bass * Math.min(1, (detail.length - i) / 360);
    // Reserve headroom for peaks introduced by MP3 encoding.
    voice[i] = Math.abs(sample) < .64 ? sample : Math.sign(sample) * (.64 + .16 * Math.tanh((Math.abs(sample) - .64) / .16));
  }
  return voice;
}

export function voiceBuffer(ctx: AudioContext, samples: Float32Array) {
  const buffer = ctx.createBuffer(1, samples.length, rate);
  buffer.getChannelData(0).set(samples);
  return buffer;
}

/** The voices that come over a radio: the machine's own, then a handset's narrow band. */
export const radioVoices: ReadonlySet<Voice> = new Set<Voice>(['hunter']);

/** A line keyed over the same handset as the police patrols (overRadio), with the Hunter's own chirp. */
export function radioVoice(line: Float32Array) {
  return overRadio(line, rate, 1480, 977);
}

/** One track per voice, with cuts in native samples. Keep MP3 padding clear of the next word. */
export function renderVoiceTrack(bank: Bank, voice: Voice, patch: Patch) {
  const cuts: Partial<Record<Line, [number, number]>> = {};
  const gap = Math.round(rate * 0.08);
  let length = 0;
  const parts = linesFor(voice).map(line => {
    const said = synthesizeLine(bank, line, patch);
    const part = radioVoices.has(voice) ? radioVoice(said) : said;
    cuts[line] = [length, part.length];
    length += part.length + gap;
    return part;
  });
  const samples = new Float32Array(length);
  let offset = 0;
  for (const part of parts) {
    samples.set(part, offset);
    offset += part.length + gap;
  }
  return { samples, cuts };
}
