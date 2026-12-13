// Web Audio mixes synthesised sounds and recorded effects with the game's music.
// One AudioContext, made on the first key or click (browsers keep audio locked until then).
// The engine sets the scene once a frame (`frame`); short sounds are one-shot calls.

import { synthesizeSiren, type SirenKind } from './siren.ts';
import { asset } from '@/config/basePath';

/**
 * The music under a fight, tracks in public/music (the soundtrack, docs/ost): the dragon has its own
 * (Overload Protocol), the visitors from the future theirs (MAP-), every robomonster fight plays the rest at random.
 * The intro's theme (public/intro/theme.mp3, Fixed Mechanical Ostinato) is the intro's alone: no fight plays it.
 */
export const FIGHT_MUSIC = {
  dragon: ['overload-protocol'],
  future: ['map'],
  robomonsters: ['acid-metal-assault', 'blade-of-the-future', 'map-mechanical-cosmos',
    'mechanical-cosmos', 'overload-protocol-cover', 'overload-protocol-goa', 'ritual-of-the-machine', 'warehouse-ostinato'],
} as const satisfies Record<string, readonly string[]>;
export type FightMusic = keyof typeof FIGHT_MUSIC;

const MUSIC_TRACKS = { ...FIGHT_MUSIC, errands: ['sunny-morning-in-the-city'] } as const;
type MusicSet = keyof typeof MUSIC_TRACKS;

/** The music's loudness against the game's own volume, and how long it takes to die away. */
const MUSIC_LEVEL = 0.55;
const MUSIC_FADE_S = 2;
const MACHINE_GUN_SAMPLES = ['machine-gun-1', 'machine-gun-2', 'machine-gun-3'] as const;
const SAMPLES = ['window-break-crash', 'window-break-sfx', 'zap-hiphop-a', 'zap-huntemann', 'big-gun-blast', 'missile-launch', 'explosion', 'monster-roar', 'dragon-roar',
  'pole-hit', 'tree-fall', 'stop-crash-1', 'stop-crash-2', 'stop-crash-3', 'stop-crash-4', 'saucer-hum', 'flame-jet', 'water-spray', ...MACHINE_GUN_SAMPLES] as const;
const STOP_CRASHES = ['stop-crash-1', 'stop-crash-2', 'stop-crash-3', 'stop-crash-4'] as const;
/**
 * what is loaded only when the page has a moment after the first click (or at once, when first
 * wanted): the loops of one vehicle and the dragon's roar, the bigger files. All twenty-one at
 * the first click (5.6 MB) queued with the city's tiles on a slow server.
 */
const LATER_SAMPLES: ReadonlySet<string> = new Set(['dragon-roar', 'saucer-hum', 'flame-jet', 'water-spray']);
/** recordings kept as mp3 (the rest are wav) */
const MP3_SAMPLES: ReadonlySet<string> = new Set(['monster-roar']);
/** the roar recording opens on a strained rasp: start a fifth of the way in, where the roar itself begins */
const ROAR_SKIP = 0.2;

/** Run when the page has a spare moment (a timer where idle callbacks are missing). */
function idle(fn: () => void) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 2000 });
  else setTimeout(fn, 50);
}
type Sample = typeof SAMPLES[number];

type Position = [number, number];

/** a car heard around us: where it is, how it moves (m/s east / north) */
export type HeardCar = { id: string; position: Position; velocity: [number, number] };

export type AudioFrame = {
  /** driving (not the menu, not paused): the car and the street are heard */
  active: boolean;
  /** our engine, 0 (idle) … 1 (redline) */
  revs: number;
  /** our speed, m/s */
  speed: number;
  /** throttle down */
  throttle: boolean;
  boost: boolean;
  /** body vs travel angle (rad): the tyres squeal on a big one */
  slip: number;
  /** engine size, litres: the voice — a thin four or a deep V8 */
  litres: number;
  /** listener */
  position: Position;
  heading: number;
  velocity: [number, number];
  /** metres from the camera (the ear) to our car: higher camera, everything farther */
  ear: number;
  /** 0 day … 1 night */
  night: number;
  /** 0 open country … 1 dense town */
  urban: number;
  /** Emergency vehicles with active sirens. */
  police: (HeardCar & { kind?: SirenKind })[];
  /** our own siren while our lights are on */
  ownSiren: SirenKind | null;
  /** rivals and traffic close by (their engines) */
  engines: HeardCar[];
  /** trains and trams around: the lead car of each */
  trains: (HeardCar & { kind: 'rail' | 'tram'; vintage: boolean })[];
  /** Vehicles that don't use the synthesized car engine. */
  muteEngine?: boolean;
  /** the mech's jets, 0 off … 1 full roar */
  jet?: number;
  /** Active flamethrower, scaled by the strength of the jet. */
  flame?: number;
  flames?: { position: Position; strength: number }[];
  waterSpraying?: boolean;
  /** we fly the saucer: how fast, 0 (hanging) … 1 (flat out) — its drone swells and rises with it */
  saucer?: number;
  /** the invaders' saucer about the city, heard from afar */
  ufo?: HeardCar | null;
};

const SOUND = 343; // m/s
const METERS_PER_DEGREE = 111_319.49;

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const ENGINE_PITCH_RATIO = 2 ** (-4 / 12);

/** east / north metres from `a` to `b` */
function offset(a: Position, b: Position): [number, number] {
  return [
    (b[0] - a[0]) * METERS_PER_DEGREE * Math.cos(a[1] * Math.PI / 180),
    (b[1] - a[1]) * METERS_PER_DEGREE,
  ];
}

/** a sound source out in the world: loudness by distance, left/right, Doppler */
function spatial(frame: AudioFrame, car: HeardCar, reach: number) {
  const [e, n] = offset(frame.position, car.position);
  // heard from the camera: up above the car, so nothing is ever closer than it
  const d = Math.hypot(e, n, frame.ear) || 0.001;
  // closing speed along the line between us (+: coming together)
  const ue = e / d, un = n / d;
  const closing = (frame.velocity[0] - car.velocity[0]) * ue + (frame.velocity[1] - car.velocity[1]) * un;
  const doppler = clamp(SOUND / Math.max(60, SOUND - closing), 0.7, 1.4);
  const gain = d > reach ? 0 : Math.min(1, 25 / (d + 10)) ** 1.1;
  // right of our heading → +pan
  const right = e * Math.cos(frame.heading) - n * Math.sin(frame.heading);
  const pan = clamp(right / Math.max(8, d), -0.85, 0.85);
  return { d, gain, pan, doppler };
}

/** A recording looped for as long as it is heard (the saucers' drone): through a lowpass and a gain, left/right. */
type LoopVoice = { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode };

export class GameAudio {
  private ctx: AudioContext | null = null;
  /** the saucers' drone: ours, and the invaders' */
  private hums: { own: LoopVoice | null; ufo: LoopVoice | null } = { own: null, ufo: null };
  private master: GainNode | null = null;
  private volume = 0.5;
  private noise: AudioBuffer | null = null;
  private brown: AudioBuffer | null = null;
  // our car
  private engine: { a: OscillatorNode; b: OscillatorNode; drive: WaveShaperNode; filter: BiquadFilterNode; gain: GainNode } | null = null;
  private tyres: { a: OscillatorNode; b: OscillatorNode; lfo: OscillatorNode; gain: GainNode } | null = null;
  private wind: { filter: BiquadFilterNode; gain: GainNode } | null = null;
  private town: { gain: GainNode } | null = null;
  private horn: GainNode | null = null;
  private jets: { roar: GainNode; roarFilter: BiquadFilterNode; hiss: GainNode } | null = null;
  private flame: { gain: GainNode; air: BiquadFilterNode } | null = null;
  private flameVoices: { own: LoopVoice | null; nearby: LoopVoice | null } = { own: null, nearby: null };
  private waterVoice: LoopVoice | null = null;
  private sirenBuffers = new Map<SirenKind, AudioBuffer>();
  private sirens = new Map<string, { source: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode; kind: SirenKind }>();
  private motors = new Map<string, { osc: OscillatorNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode }>();
  private trainVoices = new Map<string, { osc: OscillatorNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode; clack: number; chuff: number; whistled: boolean; rang: number }>();
  private lastFrame = 0;
  private boosting = false;
  /** our car's loudness from where the camera is (one-shots and the horn use it too) */
  private nearness = 1;
  /** the last frame (for placing one-shots out in the world) */
  private heard: AudioFrame | null = null;
  /** the last blast and the last launch out in the world: a dragon's fire spiral is a hundred of each in
   * a few seconds, heard as a rolling barrage rather than a hundred sounds on top of one another */
  private lastBoom = -Infinity;
  private lastImpact = -Infinity;
  private lastLaunch = -Infinity;
  private lastGlass = -Infinity;
  private lastGlassSample: Sample | null = null;
  private lastGunSample = -1;
  private sampleBuffers = new Map<Sample, AudioBuffer>();
  private sampleLoads = new Map<Sample, Promise<AudioBuffer | null>>();
  private samplePending = new Map<Sample, symbol>();
  private hidden = false;
  private music: { set: MusicSet; element: HTMLAudioElement; gain: GainNode } | null = null;
  /** the last track picked, so a random set never plays the same one twice running */
  private lastTrack: string | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility);
    }
  }

  private onVisibility = () => {
    this.hidden = document.hidden;
    if (!this.ctx) return;
    if (document.hidden) void this.ctx.suspend();
    else void this.ctx.resume();
  };

  /** 0 … 1 (0: off) */
  setVolume(v: number) {
    this.volume = clamp(v);
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    if (this.music && this.ctx) this.music.gain.gain.setTargetAtTime(this.volume * MUSIC_LEVEL, this.ctx.currentTime, 0.05);
  }

  /** A fight starts from a key press, so it can also wake the audio context. */
  fightMusic(set: FightMusic | null) {
    if (set) this.unlock();
    if (set || this.music?.set !== 'errands') this.playMusic(set);
  }

  errandMusic(active: boolean) {
    if (this.music && this.music.set !== 'errands') return;
    this.playMusic(active ? 'errands' : null);
  }

  /** A single track loops. A playlist picks a different track at random when one ends. */
  private playMusic(set: MusicSet | null) {
    if ((this.music?.set ?? null) === set) return;
    const ctx = this.ctx;
    const old = this.music;
    if (old) {
      this.music = null;
      if (ctx) {
        const now = ctx.currentTime;
        old.gain.gain.cancelScheduledValues(now);
        old.gain.gain.setValueAtTime(old.gain.gain.value, now);
        old.gain.gain.linearRampToValueAtTime(0, now + MUSIC_FADE_S);
      }
      window.setTimeout(() => { old.element.pause(); old.element.removeAttribute('src'); old.gain.disconnect(); }, MUSIC_FADE_S * 1000 + 100);
    }
    if (!set || !ctx) return;
    const tracks = MUSIC_TRACKS[set];
    const pick = () => {
      const choices = tracks.length > 1 ? tracks.filter(track => track !== this.lastTrack) : tracks;
      const track = choices[Math.floor(Math.random() * choices.length)];
      if (set !== 'errands') this.lastTrack = track;
      return asset(`/music/${track}.mp3`);
    };
    const element = new Audio(pick());
    element.loop = tracks.length === 1;
    if (!element.loop) {
      element.addEventListener('ended', () => {
        if (this.music?.element !== element) return;
        element.src = pick();
        element.play().catch(() => {});
      });
    }
    const gain = ctx.createGain();
    // past the limiter: it would pump the music under every shot
    ctx.createMediaElementSource(element).connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(this.volume * MUSIC_LEVEL, ctx.currentTime + 1.2);
    element.play().catch(() => {});
    this.music = { set, element, gain };
  }

  /** Call from a key / click: makes (or wakes) the audio context. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.hidden) void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10;
    limiter.ratio.value = 6;
    limiter.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(limiter);
    this.noise = this.makeNoise(false);
    this.brown = this.makeNoise(true);
    this.buildCar();
    for (const sample of SAMPLES) if (!LATER_SAMPLES.has(sample)) this.loadSample(ctx, sample);
    // the sirens are synthesized now, one at a time when the page is idle: the first patrol of
    // a chase used to render one (~10-20 ms of sines) in the frame it switched on; then the
    // bigger recordings, one at a time
    const kinds: SirenKind[] = ['police', 'ambulance', 'fire'];
    const later = SAMPLES.filter(sample => LATER_SAMPLES.has(sample));
    const next = () => {
      if (this.ctx !== ctx) return;
      const kind = kinds.shift();
      if (kind) { this.sirenBuffer(ctx, kind); idle(next); return; }
      const sample = later.shift();
      if (sample) void this.loadSample(ctx, sample).then(() => idle(next));
    };
    idle(next);
  }

  dispose() {
    this.music?.element.pause();
    this.music = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    void this.ctx?.close();
    this.ctx = null;
    this.sirenBuffers.clear();
    this.sirens.clear();
    this.sampleBuffers.clear();
    this.sampleLoads.clear();
    this.samplePending.clear();
    this.hums = { own: null, ufo: null };
    this.flameVoices = { own: null, nearby: null };
    this.waterVoice = null;
  }

  /** A loop of the recording, started once it has loaded (silent till then). */
  private loopVoice(name: Sample): LoopVoice | null {
    const ctx = this.ctx, buffer = this.sampleBuffers.get(name);
    if (ctx && !buffer) void this.loadSample(ctx, name); // wanted before its turn: now (asked again next frame)
    if (!ctx || !buffer || !this.master) return null;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner();
    src.connect(filter).connect(gain).connect(pan).connect(this.master);
    // the two saucers start at different places in the loop, so they never drone in step
    src.start(0, Math.random() * buffer.duration);
    return { src, filter, gain, pan };
  }

  /** The saucers' drone: ours swells and rises as it flies faster; the invaders' is heard from far off. */
  private humFrame(f: AudioFrame, t: number, on: number) {
    const own = f.saucer;
    if (own != null || this.hums.own) {
      const voice = this.hums.own ??= this.loopVoice('saucer-hum');
      if (voice) {
        const speed = clamp(own ?? 0);
        voice.gain.gain.setTargetAtTime(own == null ? 0 : (0.3 + 0.55 * speed) * on, t, 0.25);
        voice.src.playbackRate.setTargetAtTime(0.85 + 0.35 * speed, t, 0.3);
        voice.filter.frequency.setTargetAtTime(700 + 4500 * speed, t, 0.3);
      }
    }
    const ufo = f.ufo;
    if (ufo || this.hums.ufo) {
      const voice = this.hums.ufo ??= this.loopVoice('saucer-hum');
      if (voice) {
        const s = ufo ? spatial(f, ufo, 1800) : null;
        // a hundred metres across: it fills the street long after a car would have faded
        const loud = s ? Math.min(1, 90 / (s.d + 40)) : 0;
        voice.gain.gain.setTargetAtTime(loud * 0.9 * (f.active ? 1 : 0), t, 0.3);
        voice.pan.pan.setTargetAtTime(s?.pan ?? 0, t, 0.2);
        voice.src.playbackRate.setTargetAtTime(0.7 * (s?.doppler ?? 1), t, 0.3);
        voice.filter.frequency.setTargetAtTime(s ? 300 + 2500 * loud : 300, t, 0.3);
      }
    }
  }

  private flameFrame(f: AudioFrame, t: number, near: number) {
    const own = f.active ? clamp(f.flame ?? 0) : 0;
    const ownGain = Math.sqrt(near);
    let nearby = { strength: 0, gain: 0, pan: 0 };
    if (f.active) {
      for (const flame of f.flames ?? []) {
        const { gain, pan } = this.placed(flame.position, flame.strength >= 1 ? 650 : 220);
        if (gain * flame.strength > nearby.gain * nearby.strength) nearby = { strength: flame.strength, gain, pan };
      }
    }
    if (own > 0) this.flameVoices.own ??= this.loopVoice('flame-jet');
    if (nearby.gain > 0.01) this.flameVoices.nearby ??= this.loopVoice('flame-jet');

    const turbulence = 1 + 0.035 * Math.sin(t * 16) + 0.02 * Math.sin(t * 37);
    const update = (voice: LoopVoice | null, strength: number, gain: number, pan: number) => {
      if (!voice) return;
      const size = clamp((strength - 0.73) / 0.27);
      voice.gain.gain.setTargetAtTime(gain * strength * (0.85 + 0.32 * size) * turbulence, t, strength ? 0.028 : 0.075);
      if (!strength) return;
      voice.src.playbackRate.setTargetAtTime(1 - 0.36 * size + 0.024 * Math.sin(t * 8 + pan), t, 0.045);
      voice.filter.frequency.setTargetAtTime(7200 - 4000 * size, t, 0.06);
      voice.pan.pan.setTargetAtTime(pan, t, 0.06);
    };
    update(this.flameVoices.own, own, ownGain, 0);
    update(this.flameVoices.nearby, nearby.strength, 0.68 * nearby.gain, nearby.pan);
    if (this.flame) {
      // Keep a little low rumble under the recording, and cover its first load.
      const body = this.flameVoices.own ? 0.14 + 0.16 * own : 0.85;
      this.flame.gain.gain.setTargetAtTime(body * own * ownGain * turbulence, t, own ? 0.028 : 0.06);
      if (own > 0) this.flame.air.frequency.setTargetAtTime(1780 - 580 * own + 155 * Math.sin(t * 13), t, 0.04);
    }
  }

  private loadSample(ctx: AudioContext, name: Sample) {
    let loading = this.sampleLoads.get(name);
    if (!loading) {
      loading = fetch(asset(`/sfx/${name}.${MP3_SAMPLES.has(name) ? 'mp3' : 'wav'}`))
        .then(response => {
          if (!response.ok) return null;
          return response.arrayBuffer().then(bytes => ctx.decodeAudioData(bytes));
        })
        .then(buffer => {
          if (buffer && this.ctx === ctx) this.sampleBuffers.set(name, buffer);
          return buffer;
        })
        .catch(() => null);
      this.sampleLoads.set(name, loading);
    }
    return loading;
  }

  /**
   * One recording: `duration` (s) cuts it short with a fade; `skip` starts that fraction of the way in
   * (faded in, so the cut does not click); `delay` (s) holds it back; `lowpass` (Hz) dulls it.
   */
  private sample(name: Sample, gain: number, pan: number, rate: number, duration?: number,
    opts: { skip?: number; delay?: number; lowpass?: number } = {}) {
    const ctx = this.ctx, out = this.master;
    if (!ctx || !out || gain < 0.01) return;
    const play = (buffer: AudioBuffer) => {
      const source = ctx.createBufferSource(), level = ctx.createGain(), panner = ctx.createStereoPanner();
      const now = ctx.currentTime + (opts.delay ?? 0);
      const offset = (opts.skip ?? 0) * buffer.duration;
      source.buffer = buffer;
      source.playbackRate.value = rate;
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      if (offset > 0) {
        level.gain.setValueAtTime(0, now);
        level.gain.linearRampToValueAtTime(gain, now + 0.03);
      } else level.gain.setValueAtTime(gain, now);
      const fade = duration !== undefined && duration < (buffer.duration - offset) / rate;
      if (fade) {
        level.gain.setValueAtTime(gain, now + duration * 0.65);
        level.gain.linearRampToValueAtTime(0, now + duration);
      }
      const filter = opts.lowpass ? ctx.createBiquadFilter() : null;
      if (filter) {
        filter.type = 'lowpass';
        filter.frequency.value = opts.lowpass!;
        source.connect(filter).connect(level);
      } else source.connect(level);
      level.connect(panner).connect(out);
      source.onended = () => { source.disconnect(); filter?.disconnect(); level.disconnect(); panner.disconnect(); };
      source.start(now, offset);
      if (fade) source.stop(now + duration);
    };
    const buffer = this.sampleBuffers.get(name);
    if (buffer) {
      play(buffer);
      return;
    }
    // Keep only the newest shot per file while it is decoding.
    const started = performance.now();
    const request = Symbol();
    this.samplePending.set(name, request);
    void this.loadSample(ctx, name).then(decoded => {
      if (this.ctx !== ctx || this.samplePending.get(name) !== request) return;
      this.samplePending.delete(name);
      if (decoded && performance.now() - started < 180) play(decoded);
    });
  }

  private sirenBuffer(ctx: AudioContext, kind: SirenKind) {
    const cached = this.sirenBuffers.get(kind);
    if (cached) return cached;
    const rate = 24_000;
    const samples = synthesizeSiren(kind, rate);
    const buffer = ctx.createBuffer(1, samples.length, rate);
    buffer.getChannelData(0).set(samples);
    this.sirenBuffers.set(kind, buffer);
    return buffer;
  }

  private makeNoise(brown: boolean) {
    const ctx = this.ctx!;
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * white) / 1.02; data[i] = last * 3.5; }
      else data[i] = white;
    }
    return buffer;
  }

  private loop(buffer: AudioBuffer) {
    const src = this.ctx!.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.start();
    return src;
  }

  private buildCar() {
    const ctx = this.ctx!, out = this.master!;
    // engine: a sawtooth at the firing rate and a square an octave down, through a soft clip and a lowpass
    const a = ctx.createOscillator(); a.type = 'sawtooth';
    const b = ctx.createOscillator(); b.type = 'square';
    const mix = ctx.createGain(); mix.gain.value = 0.5;
    const drive = ctx.createWaveShaper(); drive.curve = this.curve(1.3);
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = 0.9;
    const gain = ctx.createGain(); gain.gain.value = 0;
    a.connect(mix); b.connect(mix); mix.connect(drive); drive.connect(filter); filter.connect(gain); gain.connect(out);
    a.start(); b.start();
    this.engine = { a, b, drive, filter, gain };
    // tyres scrubbing: a pulsing "uh-uh-uh" — a hum on the vowel "oo" with a breath of
    // "h" in it, chopped by a tremolo that runs faster as the car slides faster
    const ta = ctx.createOscillator(); ta.type = 'triangle'; ta.frequency.value = 330;
    const tb = ctx.createOscillator(); tb.type = 'triangle'; tb.frequency.value = 495;
    const vowel = ctx.createBiquadFilter(); vowel.type = 'bandpass'; vowel.frequency.value = 850; vowel.Q.value = 1.4;
    const breathSrc = this.loop(this.noise!);
    const breathFilter = ctx.createBiquadFilter(); breathFilter.type = 'lowpass'; breathFilter.frequency.value = 1600;
    const breath = ctx.createGain(); breath.gain.value = 0.35;
    const chop = ctx.createGain(); chop.gain.value = 0.5;
    const lfo = ctx.createOscillator(); lfo.type = 'sine'; lfo.frequency.value = 10;
    const depth = ctx.createGain(); depth.gain.value = 0.5;
    const tg = ctx.createGain(); tg.gain.value = 0;
    ta.connect(vowel); tb.connect(vowel); vowel.connect(chop);
    breathSrc.connect(breathFilter); breathFilter.connect(breath); breath.connect(chop);
    lfo.connect(depth); depth.connect(chop.gain);
    chop.connect(tg); tg.connect(out);
    ta.start(); tb.start(); lfo.start();
    this.tyres = { a: ta, b: tb, lfo, gain: tg };
    // wind: low noise rising with speed
    const windSrc = this.loop(this.noise!);
    const wf = ctx.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 500;
    const wg = ctx.createGain(); wg.gain.value = 0;
    windSrc.connect(wf); wf.connect(wg); wg.connect(out);
    this.wind = { filter: wf, gain: wg };
    // the town: a deep rumble of far traffic
    const townSrc = this.loop(this.brown!);
    const nf = ctx.createBiquadFilter(); nf.type = 'lowpass'; nf.frequency.value = 350;
    const ng = ctx.createGain(); ng.gain.value = 0;
    townSrc.connect(nf); nf.connect(ng); ng.connect(out);
    this.town = { gain: ng };
    // horn: two square tones a third apart
    const hg = ctx.createGain(); hg.gain.value = 0;
    const hf = ctx.createBiquadFilter(); hf.type = 'lowpass'; hf.frequency.value = 1800;
    for (const f of [415, 520]) {
      const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = f; o.connect(hf); o.start();
    }
    hf.connect(hg); hg.connect(out);
    this.horn = hg;
    // the mech's jets: a deep roar of brown noise and a hiss of white over it
    const roarSrc = this.loop(this.brown!);
    const rf = ctx.createBiquadFilter(); rf.type = 'lowpass'; rf.frequency.value = 600;
    const rg = ctx.createGain(); rg.gain.value = 0;
    roarSrc.connect(rf); rf.connect(rg); rg.connect(out);
    const hissSrc = this.loop(this.noise!);
    const sf = ctx.createBiquadFilter(); sf.type = 'bandpass'; sf.frequency.value = 2200; sf.Q.value = 0.6;
    const sg = ctx.createGain(); sg.gain.value = 0;
    hissSrc.connect(sf); sf.connect(sg); sg.connect(out);
    this.jets = { roar: rg, roarFilter: rf, hiss: sg };

    const fireGain = ctx.createGain();
    fireGain.gain.value = 0;
    const fireBody = ctx.createBiquadFilter();
    fireBody.type = 'lowpass';
    fireBody.frequency.value = 460;
    fireBody.Q.value = 0.65;
    this.loop(this.brown!).connect(fireBody).connect(fireGain);
    const fireAir = ctx.createBiquadFilter();
    fireAir.type = 'bandpass';
    fireAir.frequency.value = 1400;
    fireAir.Q.value = 0.65;
    const airGain = ctx.createGain();
    airGain.gain.value = 0.37;
    this.loop(this.noise!).connect(fireAir).connect(airGain).connect(fireGain);
    fireGain.connect(out);
    this.flame = { gain: fireGain, air: fireAir };
  }

  private curve(amount: number): Float32Array<ArrayBuffer> {
    const n = 1024, curve = new Float32Array(new ArrayBuffer(n * 4));
    for (let i = 0; i < n; i++) {
      const x = i / (n - 1) * 2 - 1;
      curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
    }
    return curve;
  }

  /** Once a frame: our car, the street, sirens and engines around. */
  frame(f: AudioFrame) {
    const ctx = this.ctx;
    if (!ctx || !this.engine || !this.tyres || !this.wind || !this.town) return;
    const t = ctx.currentTime;
    const smooth = 0.06;
    // our own car and the air around it fade as the camera rises (the M map: barely a murmur)
    const near = clamp(22 / Math.max(1, f.ear), 0.06, 1) ** 0.7;
    this.heard = f;
    const on = (f.active ? 1 : 0) * near;
    this.nearness = near;
    // ---- our engine: pitch from revs; a bigger engine sits lower (a small four buzzes,
    // a V8 rumbles) — the tone stays under ~225 Hz and the filter keeps it warm
    const size = f.litres < 1.9 ? 1.2 : f.litres < 3.2 ? 1 : f.litres < 5.5 ? 0.82 : 0.7;
    const pitch = (48 + clamp(f.revs) * 185) * size * ENGINE_PITCH_RATIO;
    this.engine.a.frequency.setTargetAtTime(pitch, t, 0.03);
    this.engine.b.frequency.setTargetAtTime(pitch / 2, t, 0.03);
    this.engine.filter.frequency.setTargetAtTime(220 + clamp(f.revs) * 1300 + (f.boost ? 450 : 0), t, smooth);
    // the boost growls: a harder clip (swapped only when it changes)
    if (f.boost !== this.boosting) {
      this.boosting = f.boost;
      this.engine.drive.curve = this.curve(f.boost ? 2.2 : 1.3);
    }
    const engineLevel = f.muteEngine ? 0 : (0.09 + (f.throttle ? 0.07 : 0) + clamp(f.revs) * 0.06 + (f.boost ? 0.05 : 0)) * on;
    if (this.jets) {
      const jet = clamp(f.jet ?? 0);
      this.jets.roar.gain.setTargetAtTime(jet * 0.55 * on, t, 0.08);
      this.jets.roarFilter.frequency.setTargetAtTime(350 + jet * 900, t, 0.1);
      this.jets.hiss.gain.setTargetAtTime(jet * 0.07 * on, t, 0.08);
    }
    this.flameFrame(f, t, near);
    const spraying = f.active && f.waterSpraying;
    if (spraying && !this.waterVoice) {
      this.waterVoice = this.loopVoice('water-spray');
      if (this.waterVoice) this.waterVoice.filter.frequency.value = 9000;
    }
    this.waterVoice?.gain.gain.setTargetAtTime(spraying ? 0.72 * Math.sqrt(near) : 0, t, spraying ? 0.035 : 0.065);
    this.engine.gain.gain.setTargetAtTime(engineLevel, t, smooth);
    this.humFrame(f, t, on);
    // ---- tyres: squeal on a big slide at speed
    // a hard corner at speed whimpers (the everyday drift tops out at ~0.42 rad), a real
    // slide or a spin screams; the pitch wavers a little like rubber does
    const squeal = clamp((Math.abs(f.slip) - 0.34) * 2.2) * clamp(Math.abs(f.speed) / 10);
    // "uh-uh-uh": 7 … 15 pulses a second as the slide gets faster, the hum a touch higher
    const pulse = 7 + clamp(Math.abs(f.speed) / 25) * 8;
    this.tyres.lfo.frequency.setTargetAtTime(pulse, t, 0.05);
    this.tyres.a.frequency.setTargetAtTime(600 + squeal * 160, t, 0.05);
    this.tyres.b.frequency.setTargetAtTime((600 + squeal * 160) * 1.5, t, 0.05);
    this.tyres.gain.gain.setTargetAtTime(squeal * 0.3 * on, t, 0.04);
    // ---- wind with speed
    const rush = clamp(Math.abs(f.speed) / 70);
    this.wind.gain.gain.setTargetAtTime(rush * rush * 0.1 * on, t, 0.3);
    this.wind.filter.frequency.setTargetAtTime(300 + rush * 700, t, 0.3);
    // ---- the town by day, softer at night; nearly nothing out in the fields
    this.town.gain.gain.setTargetAtTime(f.urban * (0.11 - 0.07 * f.night) * on, t, 0.8);
    // ---- sirens: the police after us, and ours
    const wanted = new Map<string, { kind: SirenKind; s: ReturnType<typeof spatial> }>();
    if (f.active) {
      for (const car of f.police) {
        const s = spatial(f, car, 1500);
        if (s.gain > 0.01) wanted.set(car.id, { kind: car.kind ?? 'police', s });
      }
      if (f.ownSiren) wanted.set('__own', { kind: f.ownSiren, s: { d: 0, gain: 0.55 * near, pan: 0, doppler: 1 } });
    }
    for (const [id, voice] of this.sirens) {
      if (wanted.has(id)) continue;
      voice.gain.gain.setTargetAtTime(0, t, 0.1);
      voice.source.stop(t + 0.5);
      this.sirens.delete(id);
    }
    for (const [id, want] of wanted) {
      let voice = this.sirens.get(id);
      if (!voice || voice.kind !== want.kind) {
        if (voice) { voice.gain.gain.setTargetAtTime(0, t, 0.05); voice.source.stop(t + 0.3); }
        const source = ctx.createBufferSource();
        const buffer = this.sirenBuffer(ctx, want.kind);
        source.buffer = buffer;
        source.loop = true;
        source.playbackRate.value = want.s.doppler;
        const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.Q.value = 0.2;
        const gain = ctx.createGain(); gain.gain.value = 0;
        const pan = ctx.createStereoPanner();
        source.connect(filter); filter.connect(gain); gain.connect(pan); pan.connect(this.master!);
        source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); pan.disconnect(); };
        source.start(t, id === '__own' ? 0 : Math.random() * buffer.duration);
        voice = { source, filter, gain, pan, kind: want.kind };
        this.sirens.set(id, voice);
      }
      voice.source.playbackRate.setTargetAtTime(want.s.doppler, t, 0.08);
      voice.filter.frequency.setTargetAtTime(1250 + 3000 / (1 + want.s.d / 145), t, 0.1);
      voice.gain.gain.setTargetAtTime(want.s.gain * 0.22, t, 0.08);
      voice.pan.pan.setTargetAtTime(want.s.pan, t, 0.08);
    }
    // ---- other cars' engines nearby (the closest few)
    const nearby = f.active
      ? f.engines.map((car) => ({ car, s: spatial(f, car, 120) })).filter((e) => e.s.gain > 0.02).sort((a, b) => a.s.d - b.s.d).slice(0, 4)
      : [];
    const keep = new Set(nearby.map((e) => e.car.id));
    for (const [id, voice] of this.motors) {
      if (keep.has(id)) continue;
      voice.gain.gain.setTargetAtTime(0, t, 0.1);
      voice.osc.stop(t + 0.5);
      this.motors.delete(id);
    }
    for (const { car, s } of nearby) {
      let voice = this.motors.get(car.id);
      if (!voice) {
        const osc = ctx.createOscillator(); osc.type = 'sawtooth';
        const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 700;
        const gain = ctx.createGain(); gain.gain.value = 0;
        const pan = ctx.createStereoPanner();
        osc.connect(filter); filter.connect(gain); gain.connect(pan); pan.connect(this.master!);
        osc.start();
        voice = { osc, filter, gain, pan };
        this.motors.set(car.id, voice);
      }
      const speed = Math.hypot(car.velocity[0], car.velocity[1]);
      const pitch = (40 + speed * 3.2) * s.doppler * ENGINE_PITCH_RATIO;
      voice.osc.frequency.setTargetAtTime(pitch, t, 0.08);
      voice.filter.frequency.setTargetAtTime(400 + speed * 30, t, 0.1);
      voice.gain.gain.setTargetAtTime(s.gain * 0.07, t, 0.1);
      voice.pan.pan.setTargetAtTime(s.pan, t, 0.1);
    }
    const dt = this.lastFrame ? Math.min(0.2, t - this.lastFrame) : 0;
    this.lastFrame = t;
    this.trainsFrame(f, t, dt);
  }

  /**
   * Trains: a new one hums (electric) and clacks over the rail joints; an old one chuffs in
   * time with its speed, clacks and whistles once as it comes near. Trams: a soft hum,
   * the old ones ring their bell now and then.
   */
  private trainsFrame(f: AudioFrame, t: number, dt: number) {
    const ctx = this.ctx!;
    const near = f.active
      ? f.trains.map((train) => ({ train, s: spatial(f, train, 450) })).filter((e) => e.s.gain > 0.01).sort((a, b) => a.s.d - b.s.d).slice(0, 3)
      : [];
    const keep = new Set(near.map((e) => e.train.id));
    for (const [id, voice] of this.trainVoices) {
      if (keep.has(id)) continue;
      voice.gain.gain.setTargetAtTime(0, t, 0.2);
      voice.osc.stop(t + 1);
      this.trainVoices.delete(id);
    }
    for (const { train, s } of near) {
      let voice = this.trainVoices.get(train.id);
      if (!voice) {
        const osc = ctx.createOscillator(); osc.type = 'sawtooth';
        const filter = ctx.createBiquadFilter(); filter.type = 'lowpass';
        const gain = ctx.createGain(); gain.gain.value = 0;
        const pan = ctx.createStereoPanner();
        osc.connect(filter); filter.connect(gain); gain.connect(pan); pan.connect(this.master!);
        osc.start();
        voice = { osc, filter, gain, pan, clack: 0, chuff: 0, whistled: false, rang: 0 };
        this.trainVoices.set(train.id, voice);
      }
      const speed = Math.hypot(train.velocity[0], train.velocity[1]);
      const steam = train.kind === 'rail' && train.vintage;
      // the steady voice: an electric hum (higher with speed), or a low firebox rumble
      const hum = steam ? 45 : train.kind === 'tram' ? 120 + speed * 9 : 70 + speed * 6;
      voice.osc.frequency.setTargetAtTime(hum * s.doppler, t, 0.2);
      voice.filter.frequency.setTargetAtTime(steam ? 260 : 600 + speed * 25, t, 0.2);
      voice.gain.gain.setTargetAtTime(s.gain * (steam ? 0.05 : 0.06) * clamp(0.3 + speed / 10), t, 0.2);
      voice.pan.pan.setTargetAtTime(s.pan, t, 0.1);
      const level = s.gain;
      // clack-clack over the joints: a pair every rail length (25 m)
      if (speed > 1) {
        voice.clack += dt * speed / 25;
        if (voice.clack >= 1) {
          voice.clack %= 1;
          const loud = level * (train.kind === 'tram' ? 0.12 : 0.22);
          this.burstAt(0, { type: 'bandpass', from: 1500, to: 700, q: 3, level: loud, length: 0.05 }, s.pan);
          this.burstAt(0.11, { type: 'bandpass', from: 1300, to: 600, q: 3, level: loud * 0.85, length: 0.05 }, s.pan);
        }
      }
      // steam: four chuffs per wheel turn (2 m driving wheels), even standing a little
      if (steam) {
        voice.chuff += dt * Math.max(0.6, speed / (Math.PI * 2) * 4);
        if (voice.chuff >= 1) {
          voice.chuff %= 1;
          this.burstAt(0, { type: 'bandpass', from: 900, to: 300, q: 0.7, level: level * 0.3, length: 0.22, attack: 0.02 }, s.pan);
        }
        if (!voice.whistled && s.d < 250) {
          voice.whistled = true;
          this.whistle(level, s.pan, s.doppler);
        }
      }
      // an old tram rings now and then when close
      if (train.kind === 'tram' && train.vintage && s.d < 120 && t - voice.rang > 7) {
        voice.rang = t;
        for (const at of [0, 0.32]) this.bell(at, level, s.pan);
      }
    }
  }

  private whistle(level: number, pan: number, doppler: number) {
    const ctx = this.ctx!, t = ctx.currentTime;
    const p = ctx.createStereoPanner(); p.pan.value = pan; p.connect(this.master!);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12 * level + 0.0001, t + 0.15);
    g.gain.setValueAtTime(0.12 * level + 0.0001, t + 1.1);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
    g.connect(p);
    // a chord of three pipes
    for (const f of [440, 554, 659]) {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f * doppler;
      o.connect(g); o.start(t); o.stop(t + 1.6);
    }
  }

  private bell(at: number, level: number, pan: number) {
    const ctx = this.ctx!, t = ctx.currentTime + at;
    const p = ctx.createStereoPanner(); p.pan.value = pan; p.connect(this.master!);
    for (const [f, l] of [[1180, 1], [2950, 0.4]] as const) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12 * level * l + 0.0001, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(g); g.connect(p); o.start(t); o.stop(t + 1);
    }
  }

  // ---- one-shots -----------------------------------------------------------

  private burstAt(at: number, opts: { type: BiquadFilterType; from: number; to: number; q?: number; level: number; length: number; attack?: number }, pan: number) {
    const ctx = this.ctx;
    if (!ctx || !this.noise || opts.level < 0.002) return;
    const t = ctx.currentTime + at;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const filter = ctx.createBiquadFilter(); filter.type = opts.type; filter.Q.value = opts.q ?? 1;
    filter.frequency.setValueAtTime(opts.from, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t + opts.length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(opts.level, t + (opts.attack ?? 0.005));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + opts.length);
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    src.connect(filter); filter.connect(gain); gain.connect(p); p.connect(this.master!);
    src.start(t, Math.random() * 1.5);
    src.stop(t + opts.length + 0.05);
  }


  private burst(opts: { type: BiquadFilterType; from: number; to: number; q?: number; level: number; length: number; attack?: number }) {
    const ctx = this.ctx;
    if (!ctx || !this.noise) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const filter = ctx.createBiquadFilter(); filter.type = opts.type; filter.Q.value = opts.q ?? 1;
    filter.frequency.setValueAtTime(opts.from, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, opts.to), t + opts.length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(opts.level, t + (opts.attack ?? 0.005));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + opts.length);
    src.connect(filter); filter.connect(gain); gain.connect(this.master!);
    src.start(t, Math.random() * 1.5);
    src.stop(t + opts.length + 0.05);
  }

  private tone(freq: number, at: number, length: number, level: number, type: OscillatorType = 'sine', to?: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + at;
    const osc = ctx.createOscillator(); osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, t + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain); gain.connect(this.master!);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  /** the rocket lock: two quick high pips from the cockpit */
  lockOn() {
    this.tone(2200, 0, 0.06, 0.07, 'square');
    this.tone(2200, 0.09, 0.06, 0.07, 'square');
  }

  /** a coin picked up: a bright two-note chime */
  coin() {
    const k = this.nearness;
    this.tone(1320, 0, 0.09, 0.16 * k);
    this.tone(1980, 0.07, 0.16, 0.13 * k);
  }

  private lastCrashAt = 0;

  /** hitting a car or a wall; `strength` 0 … 1 */
  crash(strength: number) {
    // a car held against a wall hits it on every physics step: one crash at a time
    const at = performance.now();
    if (at - this.lastCrashAt < 180) return;
    this.lastCrashAt = at;
    const s = clamp(strength, 0.1, 1), k = this.nearness;
    this.burst({ type: 'lowpass', from: 1800 + s * 2500, to: 200, level: (0.12 + s * 0.4) * k, length: 0.25 + s * 0.35 });
    this.tone(70 + s * 30, 0, 0.18 + s * 0.2, (0.15 + s * 0.3) * k, 'sine', 40);
  }

  /**
   * Something by the road knocked over by our car (fell kind: 0 a tree, 1 a lamp post, 2 a bus shelter; `speed` m/s,
   * `height` m): a tree cracks and crashes down, a small one higher, quicker, lighter and shorter, a tall one slow,
   * deep and dull; a post rings with one clang of scrap metal, a shelter goes over in one of four crashes, never the
   * same twice running.
   */
  knocked(kind: number, speed: number, height = 0) {
    const hard = clamp(speed / 25, 0.45, 1) * this.nearness;
    if (kind === 0) {
      const size = clamp((height - 5) / 14, 0, 1); // ~5 m gnarled tree … ~19 m tall pine / eucalyptus
      const rate = 1.25 - size * 0.43 + (Math.random() - 0.5) * 0.08;
      this.sample('tree-fall', (0.55 + size * 0.45) * hard, 0, rate, 1.0 + size * 0.7,
        { lowpass: 14000 - size * 9000 });
    } else if (kind === 1) {
      this.sample('pole-hit', 0.85 * hard, 0, 0.94 + Math.random() * 0.12);
    } else if (kind === 2) {
      let pick: number;
      do pick = Math.floor(Math.random() * STOP_CRASHES.length); while (pick === this.lastStopCrash && STOP_CRASHES.length > 1);
      this.lastStopCrash = pick;
      this.sample(STOP_CRASHES[pick], 0.95 * hard, 0, 0.95 + Math.random() * 0.1);
    }
  }
  private lastStopCrash = -1;

  /** the car comes down on the ground after a jump or a drop; `strength` 0 … 1 */
  land(strength: number) {
    const s = clamp(strength, 0.15, 1), k = this.nearness;
    this.tone(62, 0, 0.22 + s * 0.25, (0.25 + s * 0.45) * k, 'sine', 32);
    this.burst({ type: 'lowpass', from: 700 + s * 600, to: 90, level: (0.12 + s * 0.3) * k, length: 0.2 + s * 0.25 });
    // a rattle of the body
    this.burst({ type: 'bandpass', from: 1800, to: 900, q: 2, level: 0.05 * s * k, length: 0.12 });
  }

  /** a car blows up — `at` out in the world (null: ours, right here) */
  explosion(at: Position | null) {
    const now = performance.now();
    if (now - this.lastBoom < 70) return;
    const { gain, pan } = this.placed(at, 2500);
    if (gain < 0.01) return;
    this.lastBoom = now;
    // the recorded blast slowed right down into a long roar, the deep boom under it
    this.sample('explosion', 1.25 * gain, pan, 0.58 + Math.random() * 0.08);
    this.tone(55, 0, 1.1, 0.5 * gain, 'sine', 24);
    // debris patter
    for (let i = 0; i < 5; i++) {
      this.burstAt(0.35 + Math.random() * 0.9, { type: 'bandpass', from: 2500, to: 1200, q: 3, level: (0.05 + Math.random() * 0.06) * gain, length: 0.06 }, pan);
    }
  }

  /** a warhead going off against a wall or the ground: the recorded blast, quicker and cut short */
  impact(at: Position | null) {
    const now = performance.now();
    if (now - this.lastImpact < 45) return;
    const { gain, pan } = this.placed(at, 1800);
    if (gain < 0.01) return;
    this.lastImpact = now;
    this.sample('explosion', 0.9 * gain, pan, 1.05 + Math.random() * 0.15, 0.7);
  }

  /** how loud (and which side) a sound out in the world is to us: `at` null is ours, right here */
  /**
   * A dragon's fireball bursting: the explosion, heard much further off than a rocket's (they land up to a
   * kilometre away, and a volley's three each get their own), never fading below a distant thud.
   */
  fireballBlast(at: Position | null) {
    const ctx = this.ctx;
    if (!ctx || ctx.currentTime - this.lastFireballBoom < 0.03) return;
    const placed = this.placed(at, 9000);
    const gain = Math.max(placed.gain, 0.3 * this.nearness), pan = placed.pan;
    if (gain < 0.01) return;
    this.lastFireballBoom = ctx.currentTime;
    this.sample('explosion', 1.1 * gain, pan, 0.55 + Math.random() * 0.08);
    this.tone(48, 0, 1.2, 0.55 * gain, 'sine', 22);
  }
  private lastFireballBoom = 0;

  private placed(at: Position | null, reach: number) {
    if (!at || !this.heard) return { gain: this.nearness, pan: 0 };
    const s = spatial(this.heard, { id: 'placed', position: at, velocity: [0, 0] }, reach);
    return { gain: Math.min(1, s.gain * 1.6), pan: s.pan };
  }

  /** Alternate the two recordings on fresh panes; cracked panes use the shorter take. */
  glassBreak(at: Position, cracked = false) {
    const ctx = this.ctx;
    if (!ctx || ctx.currentTime - this.lastGlass < (cracked ? 0.26 : 0.08)) return;
    const { gain, pan } = this.placed(at, 280);
    if (gain < 0.01) return;
    this.lastGlass = ctx.currentTime;
    const name = cracked || this.lastGlassSample === 'window-break-crash' ? 'window-break-sfx' : 'window-break-crash';
    if (!cracked) this.lastGlassSample = name;
    const level = cracked ? 0.65 : name === 'window-break-crash' ? 0.95 : 1.15;
    this.sample(name, Math.sqrt(gain) * level, pan, 0.96 + Math.random() * 0.08);
  }

  /** something else's rocket off its rail, or a fireball spat, out in the world */
  launchAt(at: Position, kind: 'launch' | 'jetLaunch' | 'fireball') {
    const now = performance.now();
    if (now - this.lastLaunch < 45) return;
    const { gain, pan } = this.placed(at, 1500);
    if (gain < 0.01) return;
    this.lastLaunch = now;
    if (kind === 'fireball') {
      // a big gout of flame: a roaring whoosh, low under it
      this.burstAt(0, { type: 'bandpass', from: 900, to: 300, q: 0.7, level: 0.4 * gain, length: 0.32, attack: 0.02 }, pan);
      this.tone(90, 0, 0.2, 0.16 * gain, 'sine', 45);
      return;
    }
    this.rocketLaunch(kind === 'jetLaunch', gain, pan);
  }

  /** a rocket off its rail: a jet's is the whole recording, a mech's or a monster's pod the same higher and cut short */
  private rocketLaunch(jet: boolean, gain: number, pan: number) {
    const jitter = Math.random() * 0.06;
    if (jet) this.sample('missile-launch', 0.95 * gain, pan, 0.97 + jitter);
    else this.sample('missile-launch', 0.62 * gain, pan, 1.42 + jitter, 0.75);
  }

  /** into the water */
  splash() {
    const k = this.nearness;
    this.burst({ type: 'bandpass', from: 1400, to: 300, q: 0.8, level: 0.4 * k, length: 0.9, attack: 0.02 });
    this.burst({ type: 'lowpass', from: 500, to: 120, level: 0.3 * k, length: 1.2, attack: 0.04 });
  }

  /** a mech's foot comes down: a deep thud and a low, heavy clunk of steel; `strength` 0 … 1 */
  stomp(strength: number) {
    const s = clamp(strength, 0.2, 1), k = this.nearness;
    // the weight hitting the ground: a falling sub-bass thump and a dull rumble
    this.tone(52, 0, 0.38 + s * 0.15, (0.3 + s * 0.3) * k, 'sine', 30);
    this.burst({ type: 'lowpass', from: 320, to: 50, level: (0.16 + s * 0.2) * k, length: 0.3 });
    // the leg's steel taking it: a short, low clunk (no ring), a little different every step
    const tone = 0.9 + Math.random() * 0.2;
    this.tone(95 * tone, 0, 0.12, 0.1 * s * k, 'square', 70 * tone);
    this.burst({ type: 'bandpass', from: 420 * tone, to: 260, q: 3, level: 0.07 * s * k, length: 0.12 });
    // grit under the sole
    this.burst({ type: 'lowpass', from: 1200, to: 400, level: 0.025 * s * k, length: 0.18, attack: 0.02 });
  }

  lizardStep(onWall: boolean) {
    const level = this.nearness * (0.85 + Math.random() * 0.3);
    if (level < 0.01) return;
    const pitch = 0.9 + Math.random() * 0.2;
    this.tone((onWall ? 170 : 110) * pitch, 0, 0.065, (onWall ? 0.036 : 0.05) * level, 'sine', 63 * pitch);
    this.burst({ type: 'bandpass', from: (onWall ? 1150 : 680) * pitch, to: onWall ? 460 : 270,
      q: 1.3, level: 0.038 * level, length: 0.07 });
  }

  /** the mech landing off its jets: a deep boom, steel ringing, the hydraulics hissing; `strength` 0 … 1 */
  mechLand(strength: number) {
    const s = clamp(strength, 0.25, 1), k = this.nearness;
    this.tone(38, 0, 0.7 + s * 0.4, (0.4 + s * 0.45) * k, 'sine', 22);
    this.burst({ type: 'lowpass', from: 900, to: 60, level: (0.3 + s * 0.35) * k, length: 0.6 + s * 0.4 });
    // the plates and the frame ringing out, a few struck bells out of tune with each other
    // the frame groaning under it: low, heavy, no chime
    this.tone(72 * (0.95 + Math.random() * 0.1), 0.02, 0.6, 0.12 * s * k, 'square', 48);
    this.burst({ type: 'bandpass', from: 380, to: 160, q: 2.5, level: 0.16 * s * k, length: 0.45 });
    // the legs taking the weight: a hydraulic hiss a moment later
    this.burst({ type: 'bandpass', from: 1600, to: 900, q: 1, level: 0.04 * s * k, length: 0.55, attack: 0.08 });
  }

  /** our T-rex: the recorded roar, as it is (it is mastered right up to full scale: kept under the limiter) */
  dinoRoar() {
    this.sample('monster-roar', 0.75 * Math.sqrt(this.nearness), 0, 0.97 + Math.random() * 0.06, undefined,
      { skip: ROAR_SKIP, delay: 0.055 });
  }

  dragonRoar(at: Position | null, duration?: number) {
    const { gain, pan } = this.placed(at, 4000);
    if (gain >= 0.01) this.sample('dragon-roar', 0.75 * Math.sqrt(gain), pan, 1, duration);
  }

  dragonRearVolley(at: Position | null) {
    const { gain, pan } = this.placed(at, 1500);
    if (gain < 0.01) return;
    this.burstAt(0, { type: 'bandpass', from: 1180, to: 410, q: 0.7, level: 0.19 * gain, length: 0.14, attack: 0.014 }, pan);
  }

  /**
   * The worm: the dino's recorded roar pitched up and torn into a stuttering, throaty bark: a rasp of
   * distortion, the throat's resonance pushed up, the level fluttering with two out-of-step wobbles, the ground grinding under it.
   */
  wormRoar() {
    const ctx = this.ctx, out = this.master, buffer = this.sampleBuffers.get('monster-roar');
    if (!ctx || !out || !buffer) return;
    const k = Math.sqrt(this.nearness);
    const start = ctx.currentTime + 0.055, length = 1.1;
    const voice = ctx.createBufferSource();
    voice.buffer = buffer;
    voice.playbackRate.value = 1.3 + Math.random() * 0.08;
    // the rasp: soft-clip it so the roar crackles
    const rasp = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let n = 0; n < curve.length; n++) curve[n] = Math.tanh((n / (curve.length - 1) * 2 - 1) * 3.5);
    rasp.curve = curve;
    rasp.oversample = '2x';
    // a narrow throat: the low end thinned, a nasal ring up where the dino's chest is
    const thin = ctx.createBiquadFilter();
    thin.type = 'highpass'; thin.frequency.value = 260;
    const throat = ctx.createBiquadFilter();
    throat.type = 'peaking'; throat.frequency.value = 900; throat.Q.value = 2.5; throat.gain.value = 9;
    // the flutter: the level wobbles, softly, twice out of step, so the bark comes in gulps with a rattle in it
    const chop = ctx.createGain();
    chop.gain.value = 0.7;
    const rattle = ctx.createOscillator(), rattleDepth = ctx.createGain();
    rattle.type = 'sine'; rattle.frequency.value = 15 + Math.random() * 4; rattleDepth.gain.value = 0.16;
    const gulp = ctx.createOscillator(), gulpDepth = ctx.createGain();
    gulp.type = 'sine'; gulp.frequency.value = 5 + Math.random() * 1.5; gulpDepth.gain.value = 0.12;
    rattle.connect(rattleDepth).connect(chop.gain);
    gulp.connect(gulpDepth).connect(chop.gain);
    const level = ctx.createGain();
    level.gain.setValueAtTime(0, start);
    level.gain.linearRampToValueAtTime(0.65 * k, start + 0.03);
    level.gain.setValueAtTime(0.65 * k, start + length - 0.3);
    level.gain.linearRampToValueAtTime(0, start + length);
    voice.connect(rasp).connect(thin).connect(throat).connect(chop).connect(level).connect(out);
    const nodes: AudioNode[] = [voice, rasp, thin, throat, chop, rattle, rattleDepth, gulp, gulpDepth, level];
    voice.onended = () => { rattle.stop(); gulp.stop(); for (const node of nodes) node.disconnect(); };
    rattle.start(start); gulp.start(start);
    voice.start(start, ROAR_SKIP * buffer.duration);
    voice.stop(start + length);
    // earth grinding round it as it heaves
    this.burst({ type: 'lowpass', from: 420, to: 90, q: 0.7, level: 0.3 * this.nearness, length: 0.8, attack: 0.15 });
  }

  /** One recording per shot, pitched down and reinforced with a thump on heavier vehicles. */
  machineGun(mass: number, at: Position | null = null) {
    if (!this.ctx) return;
    const weight = clamp(Math.log2(Math.max(1, mass / 2500)) / 3);
    const { gain, pan } = this.placed(at, 230 + 170 * weight);
    if (gain < 0.01) return;
    const count = MACHINE_GUN_SAMPLES.length;
    const index = this.lastGunSample < 0 ? Math.floor(Math.random() * count)
      : (this.lastGunSample + 1 + Math.floor(Math.random() * (count - 1))) % count;
    this.lastGunSample = index;
    const sample = MACHINE_GUN_SAMPLES[index];
    const pitch = 0.96 + Math.random() * 0.08 - 0.39 * weight;
    if (this.sampleBuffers.has(sample)) {
      this.sample(sample, (0.72 + 0.18 * weight) * gain, pan, pitch, undefined,
        { lowpass: weight > 0 || at ? 8500 - 4400 * weight : undefined });
    } else {
      this.burstAt(0, { type: 'bandpass', from: 2800 * pitch, to: 740 * pitch, level: 0.42 * gain, length: 0.07 }, pan);
    }
    if (weight > 0.05) this.tone(88 * pitch, 0, 0.11, 0.19 * weight * gain, 'sine', 37 * pitch);
  }

  /** one shot of our other weapons (the hose: a soft hiss; a rocket leaving its tube: a rushing hiss) */
  shot(kind: 'cannon' | 'heavyCannon' | 'water' | 'launch' | 'jetLaunch' | 'bolt' | 'laser' | 'tankLaser' | 'laserEyes' | 'fireball' | 'mine' | 'bite' | 'tail') {
    const k = this.nearness;
    if (kind === 'bite') {
      // a dragon's jaws: a deep growl as the neck lunges, then steel slamming shut
      this.tone(70, 0, 0.32, 0.22 * k, 'sawtooth', 48);
      this.burst({ type: 'lowpass', from: 900, to: 220, q: 0.8, level: 0.28 * k, length: 0.22, attack: 0.18 });
      this.tone(160, 0.22, 0.12, 0.26 * k, 'square', 60);
      window.setTimeout(() => this.burst({ type: 'bandpass', from: 2400, to: 900, q: 1.6, level: 0.22 * k, length: 0.09 }), 220);
      return;
    }
    if (kind === 'tail') {
      // the tail: a long rushing swing
      this.burst({ type: 'bandpass', from: 220, to: 1300, q: 1.1, level: 0.26 * k, length: 0.55, attack: 0.12 });
      this.tone(52, 0.18, 0.45, 0.18 * k, 'sine', 34);
      return;
    }
    if (kind === 'mine') {
      // a mine set down: a heavy clunk on the ground, a metal click, then two rising arming beeps
      this.tone(95, 0, 0.14, 0.2 * k, 'sine', 48);
      this.burst({ type: 'bandpass', from: 2600, to: 1500, q: 2.2, level: 0.1 * k, length: 0.05 });
      this.tone(1320, 0.16, 0.06, 0.05 * k, 'sine', 1320);
      this.tone(1760, 0.26, 0.08, 0.05 * k, 'sine', 1760);
      return;
    }
    if (kind === 'fireball') {
      this.burst({ type: 'bandpass', from: 1180, to: 410, q: 0.7, level: 0.36 * k, length: 0.2, attack: 0.014 });
      this.tone(135, 0, 0.11, 0.13 * k, 'sine', 55);
      return;
    }
    if (kind === 'cannon' || kind === 'heavyCannon') {
      const heavy = kind === 'heavyCannon';
      // the battle tank's shell: the same blast, lower and dulled, with a soft thump under it,
      // so it is a boom and not a crack
      this.sample('big-gun-blast', (heavy ? 1.25 : 1.15) * k, 0,
        (heavy ? 0.8 : 1.08) + Math.random() * 0.04, heavy ? 1.4 : 0.62,
        heavy ? { lowpass: 2800 } : undefined);
      if (heavy) this.tone(56, 0, 0.36, 0.16 * k, 'sine', 32);
      return;
    }
    if (kind === 'tankLaser') {
      // the tracked tank's lasers: the mech's zap played lower and louder, a deep thump under it
      // and a low rush after, so the shot has weight
      this.sample('zap-hiphop-a', 1.25 * k, 0, 0.7 + Math.random() * 0.05, undefined, { lowpass: 5200 });
      this.tone(92, 0, 0.16, 0.24 * k, 'sine', 44);
      this.tone(150, 0, 0.07, 0.08 * k, 'triangle', 70);
      this.burst({ type: 'lowpass', from: 1500, to: 260, q: 0.7, level: 0.16 * k, length: 0.24, attack: 0.008 });
      return;
    }
    if (kind === 'laser' || kind === 'laserEyes') {
      const eyes = kind === 'laserEyes';
      this.sample(eyes ? 'zap-huntemann' : 'zap-hiphop-a', (eyes ? 0.88 : 1.05) * k, 0,
        (eyes ? 0.84 : 0.96) + Math.random() * 0.08);
      return;
    }
    if (kind === 'launch' || kind === 'jetLaunch') {
      this.rocketLaunch(kind === 'jetLaunch', k, 0);
      return;
    }
    if (kind === 'bolt') {
      this.burst({ type: 'bandpass', from: 3000, to: 540, q: 0.7, level: 0.42 * k, length: 0.45, attack: 0.005 });
      this.tone(132, 0, 0.17, 0.23 * k, 'triangle', 51);
      return;
    }
    if (kind === 'water' && !this.sampleBuffers.has('water-spray')) {
      this.burst({ type: 'highpass', from: 2500, to: 1800, level: 0.03 * k, length: 0.08 });
      return;
    }
  }

  /** the horn held / let go */
  hornOn(on: boolean) {
    if (!this.ctx || !this.horn) return;
    this.horn.gain.setTargetAtTime(on ? 0.09 * this.nearness : 0, this.ctx.currentTime, 0.015);
  }
}
