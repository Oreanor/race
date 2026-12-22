// Web Audio mixes the recordings and offline renders (scripts/sfx-generate.mjs) with music.
// One AudioContext, made on the first key or click (browsers keep audio locked until then).
// The engine sets the scene once a frame (`frame`); short sounds are one-shot calls.

import { CLIPS } from './clips.ts';
import {
  defaults as policeDefaults, loadPoliceBank, PatrolRadio, rate as policeRate,
  readSettings as policeSettings, transmission, type Call as PoliceCall,
} from './policeRadio.ts';
import { rate as voiceRate, type DragonLine, type Line, type RobotLine, type Voice } from './robotVoice.ts';
import { VoiceTracks } from './voiceTracks.ts';
import type { RobotVoice } from '@/game/mech/MechSpec';
import type { SirenKind } from './siren.ts';
import { asset } from '@/config/basePath';
import { keySeed } from '../world3d/map/sharedRandom.ts';
import { PROP_KIND } from '@/world3d/tiles/propKind';

/**
 * The visitors from the future loop MAP- (public/music/map.mp3). The dragon finale and Chaos in the City loop Warehouse Ostinato.
 * Robomonster fights shuffle their playlist.
 * The intro's theme (public/intro/theme.mp3, Fixed Mechanical Ostinato) is the intro's alone: no fight plays it.
 */
export const FIGHT_MUSIC = {
  dragon: ['warehouse-ostinato'],
  future: ['map'],
  robomonsters: ['overload-protocol-goa', 'ritual-of-the-machine'],
} as const satisfies Record<string, readonly string[]>;
export type FightMusic = keyof typeof FIGHT_MUSIC;

const MUSIC_TRACKS = {
  ...FIGHT_MUSIC,
  errands: ['sunny-morning-in-the-city', 'dangerous-summer', 'dangerous-summer-bossa-nova'],
} as const;
type MusicSet = keyof typeof MUSIC_TRACKS;

/** The music's loudness against the game's own volume, and how long it takes to die away. */
const MUSIC_LEVEL = 0.55;
const MUSIC_FADE_S = 2;
const POLICE_GAIN = 0.8; // sirens, radio and loudspeaker
/** The Hunter says its own words for some of the machines' reports. */
const HUNTER_SAYS: Partial<Record<RobotLine, RobotLine>> = { destroyed: 'terminated', spotted: 'sight', contact: 'sight', online: 'activated' };
const MACHINE_GUN_SAMPLES = ['machine-gun-1', 'machine-gun-2', 'machine-gun-3'] as const;
const STOP_CRASHES = ['stop-crash-1', 'stop-crash-2', 'stop-crash-3', 'stop-crash-4'] as const;
const BUMPS = ['bump-1', 'bump-2'] as const;
const CRASHES = ['crash-1', 'crash-2'] as const;
const WRECKS = ['wreck-1', 'wreck-2'] as const;
type Sample = keyof typeof CLIPS;
type Bank = typeof CLIPS[Sample][0];
const LATER_BANKS = [...new Set(Object.values(CLIPS).map(([bank]) => bank))].filter(bank => bank !== 'drive');
/** the roar recording opens on a strained rasp: start a fifth of the way in, where the roar itself begins */
const ROAR_SKIP = 0.2;
const DRAGON_LINES = {
  arrival: ['order'],
  spiral: ['purging'],
  rear: ['order', 'kneel', 'humans'],
  tail: ['obey', 'begone', 'pathetic', 'silence'],
  attack: ['destroy', 'die', 'burn', 'doom', 'humans'],
  kill: ['pathetic', 'dust', 'ashes', 'silence'],
  death: ['return'],
} as const satisfies Record<string, readonly DragonLine[]>;
type DragonCue = keyof typeof DRAGON_LINES;
const DRAGON_TAUNTS = [...new Set(Object.values(DRAGON_LINES).flat())].filter(line => line !== 'return');

/** Run when the page has a spare moment (a timer where idle callbacks are missing). */
function idle(fn: () => void) {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 2000 });
  else setTimeout(fn, 50);
}

type Position = [number, number];

/** a car heard around us: where it is, how it moves (m/s east / north) */
export type HeardCar = { id: string; position: Position; velocity: [number, number] };
type HeardHorn = HeardCar & { beats: readonly number[]; elapsed: number };

export type AudioFrame = {
  /** driving (not the menu, not paused): the car and the street are heard */
  active: boolean;
  /** our engine, 0 (idle) … 1 (redline) */
  revs: number;
  /** 0..1: held too long on the handbrake at full revs, the driver blips the revs higher still */
  fidget?: number;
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
  horns?: HeardHorn[];
  /** trains and trams around: the lead car of each */
  trains: (HeardCar & { kind: 'rail' | 'tram'; vintage: boolean })[];
  /** Vehicles that don't use the car engine. */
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

/** A loop through a lowpass and a gain, positioned left/right. */
type LoopVoice = { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode };

export class GameAudio {
  private ctx: AudioContext | null = null;
  /** the saucers' drone: ours, and the invaders' */
  private hums: { own: LoopVoice | null; ufo: LoopVoice | null } = { own: null, ufo: null };
  private master: GainNode | null = null;
  private volume = 0.5;
  private carLoops = new Map<Sample, LoopVoice>();
  private hornHeld = false;
  private trafficHorns = new Map<string, LoopVoice & { pitch: number }>();
  private flameVoices: { own: LoopVoice | null; nearby: LoopVoice | null } = { own: null, nearby: null };
  private waterVoice: LoopVoice | null = null;
  private sirens = new Map<string, LoopVoice & { kind: SirenKind }>();
  private motors = new Map<string, LoopVoice>();
  private trainVoices = new Map<string, LoopVoice & { clack: number; chuff: number; whistled: boolean; rang: number }>();
  private lastFrame = 0;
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
  private lastTake = new Map<readonly Sample[], number>();
  private sampleBuffers = new Map<Sample, AudioBuffer>();
  private bankLoads = new Map<Bank, Promise<void>>();
  private samplePending = new Map<Sample, symbol>();
  private hidden = false;
  private musicPaused = false;
  private music: { set: MusicSet; element: HTMLAudioElement; gain: GainNode } | null = null;
  /** the last track picked, so a random set never plays the same one twice running */
  private lastTrack: string | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      this.hidden = document.hidden;
      document.addEventListener('visibilitychange', this.onVisibility);
    }
  }

  private onVisibility = () => {
    this.hidden = document.hidden;
    if (!this.ctx) return;
    if (document.hidden) void this.ctx.suspend();
    else void this.ctx.resume();
    this.syncMusic();
  };

  setMusicPaused(paused: boolean) {
    this.musicPaused = paused;
    this.syncMusic();
  }

  // Suspending Web Audio alone doesn't stop the media element's playback clock.
  private syncMusic() {
    const element = this.music?.element;
    if (!element) return;
    if (this.hidden || this.musicPaused) {
      if (!element.paused) element.pause();
    } else if (element.paused) {
      // If the browser requires a gesture, unlock retries on the next key or click.
      element.play().catch(() => {});
    }
  }

  /** 0 … 1 (0: off) */
  setVolume(v: number) {
    this.volume = clamp(v);
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05);
    if (this.music && this.ctx) this.music.gain.gain.setTargetAtTime(this.volume * MUSIC_LEVEL, this.ctx.currentTime, 0.05);
  }

  private voices = new VoiceTracks();

  /** Decode during the approach or button hold, before the short spiral wind-up. */
  prepareVoice() {
    if (this.volume && this.ctx) void this.voices.get(this.ctx, 'dragon').catch(() => {}); // speak retries
  }

  /** A fight starts from a key press, so it can also wake the audio context. */
  fightMusic(set: FightMusic | null, dragonPresent = set === 'dragon') {
    if (set) this.unlock();
    if (dragonPresent) this.prepareVoice();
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
      this.lastTrack = track;
      return asset(`/music/${track}.mp3`);
    };
    const element = new Audio(pick());
    element.loop = tracks.length === 1;
    if (!element.loop) {
      element.addEventListener('ended', () => {
        if (this.music?.element !== element) return;
        element.src = pick();
        this.syncMusic();
      });
    }
    const gain = ctx.createGain();
    // past the limiter: it would pump the music under every shot
    ctx.createMediaElementSource(element).connect(gain);
    gain.connect(ctx.destination);
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(this.volume * MUSIC_LEVEL, ctx.currentTime + 1.2);
    this.music = { set, element, gain };
    this.syncMusic();
  }

  /** Call from a key / click: makes (or wakes) the audio context. */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.hidden) void this.ctx.resume();
      this.syncMusic();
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
    // One small request competes with the city tiles. Warm the others one at a
    // time when idle. A sound needed sooner requests its own bank immediately.
    let index = 0;
    const next = () => {
      if (this.ctx !== ctx) return;
      const bank = LATER_BANKS[index++];
      if (bank) void this.loadBank(ctx, bank).then(() => idle(next));
    };
    void this.loadBank(ctx, 'drive').then(() => idle(next));
  }

  dispose() {
    this.stopRadio();
    this.voices.dispose();
    this.patrol = this.policeBank = undefined;
    this.policeLoadAt = 0;
    this.music?.element.pause();
    this.music = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    void this.ctx?.close();
    this.ctx = null;
    this.carLoops.clear();
    this.hornHeld = false;
    this.trafficHorns.clear();
    this.motors.clear();
    this.trainVoices.clear();
    this.sirens.clear();
    this.sampleBuffers.clear();
    this.bankLoads.clear();
    this.samplePending.clear();
    this.hums = { own: null, ufo: null };
    this.flameVoices = { own: null, nearby: null };
    this.waterVoice = null;
  }

  /** A loop of the recording, started once it has loaded (silent till then). */
  private loopVoice(name: Sample, fromStart = false, gate?: GainNode): LoopVoice | null {
    const ctx = this.ctx, buffer = this.sampleBuffers.get(name);
    if (ctx && !buffer) void this.loadBank(ctx, CLIPS[name][0]); // wanted before its turn: now (asked again next frame)
    if (!ctx || !buffer || !this.master) return null;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner();
    src.connect(filter).connect(gain).connect(pan).connect(gate ?? this.master);
    gate?.connect(this.master);
    src.onended = () => { src.disconnect(); filter.disconnect(); gain.disconnect(); pan.disconnect(); gate?.disconnect(); };
    // Keep nearby vehicles from droning in step.
    src.start(0, fromStart ? 0 : Math.random() * buffer.duration);
    return { src, filter, gain, pan };
  }

  /** Time the taps on the audio clock so a slow frame can't merge them into one long note. */
  private hornsFrame(ctx: AudioContext, f: AudioFrame, t: number) {
    if (!this.trafficHorns.size && !f.horns?.length) return;
    const near = f.active && f.horns
      ? f.horns.map(car => ({ car, s: spatial(f, car, 160) })).filter(e => e.s.gain > 0)
        .sort((a, b) => a.s.d - b.s.d).slice(0, 3)
      : [];
    for (const [id, voice] of this.trafficHorns) {
      if (near.some(e => e.car.id === id)) continue;
      voice.gain.gain.setTargetAtTime(0, t, 0.012);
      voice.src.stop(t + 0.07);
      this.trafficHorns.delete(id);
    }
    for (const { car, s } of near) {
      let voice = this.trafficHorns.get(car.id);
      if (!voice) {
        const gate = ctx.createGain();
        const loop = this.loopVoice('horn', false, gate);
        if (!loop) continue;
        // A car can come into earshot mid-call. Join the rhythm where it is.
        for (let i = 0; i < car.beats.length; i++) {
          const delay = car.beats[i] - car.elapsed;
          const level = i % 2 === 0 ? 1 : 0;
          if (delay <= 0) gate.gain.value = level;
          else gate.gain.setTargetAtTime(level, t + delay, 0.01);
        }
        voice = { ...loop, pitch: 0.89 + (keySeed(car.id) % 23) / 100 };
        voice.src.playbackRate.value = voice.pitch * s.doppler;
        this.trafficHorns.set(car.id, voice);
      }
      voice.src.playbackRate.setTargetAtTime(voice.pitch * s.doppler, t, 0.05);
      voice.filter.frequency.setTargetAtTime(1800 + 3650 * s.gain, t, 0.04);
      voice.gain.gain.setTargetAtTime(s.gain * 0.25, t, 0.012);
      voice.pan.pan.setTargetAtTime(s.pan, t, 0.04);
    }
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
  }

  private loadBank(ctx: AudioContext, bank: Bank) {
    let loading = this.bankLoads.get(bank);
    if (!loading) {
      loading = fetch(asset(`/sfx/${bank}.mp3`))
        .then(response => {
          if (!response.ok) throw Error(response.statusText);
          return response.arrayBuffer();
        })
        .then(bytes => ctx.decodeAudioData(bytes))
        .then(buffer => {
          if (this.ctx === ctx) this.unpack(ctx, bank, buffer);
        })
        .catch(() => {
          // A failed loop is requested every frame. Back off before retrying.
          setTimeout(() => {
            if (this.ctx === ctx) this.bankLoads.delete(bank);
          }, 3000);
        });
      this.bankLoads.set(bank, loading);
    }
    return loading;
  }

  private unpack(ctx: AudioContext, bank: Bank, audio: AudioBuffer) {
    if (bank === 'monster-roar') {
      this.sampleBuffers.set('monster-roar', audio);
      return;
    }
    const hz = audio.sampleRate;
    // Some decoders retain MP3 priming samples. The strongest sample in the
    // silent leader is a reference pulse, never part of a playable clip.
    const data = audio.getChannelData(0);
    let zero = 0;
    for (let i = 1; i < hz * 0.13; i++) if (Math.abs(data[i]) > Math.abs(data[zero])) zero = i;

    for (const name of Object.keys(CLIPS) as Sample[]) {
      const [group, offset, seconds, loop] = CLIPS[name];
      if (group !== bank) continue;
      const start = zero + Math.round(offset * hz), length = Math.round(seconds * hz);
      const fade = loop ? Math.round(hz * 0.012) : 0;
      if (start + length + fade > data.length) throw Error('Incomplete audio bank: ' + bank);
      const clip = ctx.createBuffer(audio.numberOfChannels, length, hz);
      for (let channel = 0; channel < audio.numberOfChannels; channel++) {
        const src = audio.getChannelData(channel), dst = clip.getChannelData(channel);
        dst.set(src.subarray(start, start + length));
        // The extra tail contains a second copy of the head. Blend from it to
        // hide small codec differences at the seam, keeping the exact period.
        for (let i = 0; i < fade; i++) dst[i] += (src[start + length + i] - dst[i]) * (1 - i / fade);
      }
      this.sampleBuffers.set(name, clip);
    }
  }

  /**
   * One recording: `duration` (s) cuts it short with a fade; `skip` starts that fraction of the way in
   * (faded in, so the cut does not click); `delay` (s) holds it back; `lowpass` (Hz) dulls it.
   */
  private sample(name: Sample, gain: number, pan: number, rate: number, duration?: number,
    opts: { skip?: number; delay?: number; lowpass?: number } = {}) {
    const ctx = this.ctx, out = this.master;
    if (!ctx || !out || gain < 0.01) return;
    this.whenReady(ctx, name, buffer => {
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
    });
  }

  private whenReady(ctx: AudioContext, name: Sample, play: (buffer: AudioBuffer) => void) {
    const buffer = this.sampleBuffers.get(name);
    if (buffer) {
      play(buffer);
      return;
    }
    // Keep only the newest shot per file while it is decoding.
    const started = performance.now();
    const request = Symbol();
    this.samplePending.set(name, request);
    void this.loadBank(ctx, CLIPS[name][0]).then(() => {
      const decoded = this.sampleBuffers.get(name);
      if (this.ctx !== ctx || this.samplePending.get(name) !== request) return;
      this.samplePending.delete(name);
      if (decoded && performance.now() - started < 180) play(decoded);
    });
  }

  /** Hold a continuous sound across frames. Pick up a pending decode next frame. */
  private carLoop(name: Sample, level: number, rate: number, cutoff: number, t: number, smooth = 0.06) {
    let voice = this.carLoops.get(name);
    if (!voice) {
      if (!level) return;
      const loaded = this.loopVoice(name);
      if (!loaded) return;
      voice = loaded;
      voice.src.playbackRate.value = rate;
      voice.filter.frequency.value = cutoff;
      this.carLoops.set(name, voice);
    }
    voice.gain.gain.setTargetAtTime(level, t, smooth);
    if (level > 0) {
      voice.src.playbackRate.setTargetAtTime(rate, t, 0.04);
      voice.filter.frequency.setTargetAtTime(cutoff, t, smooth);
    }
  }

  /** Once a frame: our car, the street, sirens and engines around. */
  frame(f: AudioFrame) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!f.active && (this.radio || this.pendingRadio)) this.stopRadio();
    const t = ctx.currentTime;
    // Our own car and the air around it fade as the camera rises.
    const near = clamp(22 / Math.max(1, f.ear), 0.06, 1) ** 0.7;
    this.heard = f;
    const on = f.active ? near : 0;
    this.nearness = near;

    // Equal-power crossfades. The takes have 36, 80 and 164 firings per second.
    // Match firing rates at each crossover so revs stay continuous on the throttle.
    // Nervous blips on the handbrake: each one flares the revs above the held note, past the redline.
    const flare = clamp(f.fidget ?? 0);
    const rev = clamp((f.revs - 0.08) / 0.92) + flare * 0.3;
    const size = f.litres < 1.9 ? 1.13 : f.litres < 3.2 ? 1 : f.litres < 5.5 ? 0.88 : 0.77;
    const hz = 36 + 142 * rev, pitch = hz * size;
    const mid = clamp((hz - 36) / 44), high = clamp((hz - 80) / 84);
    const level = f.muteEngine ? 0 : (0.117 + (f.throttle ? 0.095 : 0) + rev * 0.09 + (f.boost ? 0.06 : 0)) * on;
    const cutoff = 590 + rev * 2250 + (f.throttle ? 920 : 0) + (f.boost ? 1200 : 0);
    this.carLoop('engine-idle', level * Math.sqrt(1 - mid), pitch / 36, cutoff, t);
    this.carLoop('engine-cruise', level * Math.sqrt(mid - high), pitch / 80, cutoff, t);
    this.carLoop('engine-power', level * 0.82 * Math.sqrt(high), pitch / 164, cutoff, t);
    const jet = clamp(f.jet ?? 0);
    this.carLoop('thruster', jet * 0.42 * on, 0.77 + jet * 0.32, 900 + jet * 3600, t, 0.08);
    this.flameFrame(f, t, near);
    const spraying = f.active && f.waterSpraying;
    if (spraying && !this.waterVoice) {
      this.waterVoice = this.loopVoice('water-spray');
      if (this.waterVoice) this.waterVoice.filter.frequency.value = 9000;
    }
    this.waterVoice?.gain.gain.setTargetAtTime(spraying ? 0.72 * Math.sqrt(near) : 0, t, spraying ? 0.035 : 0.065);
    this.humFrame(f, t, on);

    const speed = Math.abs(f.speed);
    const squeal = clamp((Math.abs(f.slip) - 0.34) * 2.2) * clamp(speed / 10);
    this.carLoop('skid', squeal * 0.32 * on, 0.8 + squeal * 0.23 + clamp(speed / 45) * 0.13,
      1450 + 3750 * squeal, t, 0.04);
    const rush = clamp(speed / 70);
    this.carLoop('road', Math.sqrt(rush) * (0.052 + 0.133 * rush) * on, 0.73 + rush * 0.51, 920 + rush * 2900, t, 0.21);
    this.carLoop('city', f.urban * (0.058 - 0.037 * f.night) * on, 1, 1200, t, 0.8);
    this.carLoop('horn', this.hornHeld ? 0.32 * on : 0, 1, 5500, t, 0.015);
    this.hornsFrame(ctx, f, t);

    // ---- sirens: the police after us, and ours
    const wanted = new Map<string, { kind: SirenKind; s: ReturnType<typeof spatial> }>();
    let nearestPatrol = Infinity;
    if (f.active) {
      for (const car of f.police) {
        const s = spatial(f, car, 1500);
        if (s.gain <= 0.01) continue;
        const kind = car.kind ?? 'police';
        wanted.set(car.id, { kind, s });
        if (kind === 'police') nearestPatrol = Math.min(nearestPatrol, s.d);
      }
      if (f.ownSiren) wanted.set('__own', { kind: f.ownSiren, s: { d: 0, gain: 0.55 * near, pan: 0, doppler: 1 } });
    }
    // Pausing silences the exchange without announcing the same arrival again on resume.
    if (!f.active && f.police.length) this.patrol?.cancelReply();
    else this.patrolFrame(ctx, nearestPatrol, f.ear);
    const sirenLevel = this.radio?.police ? 0.07 : 0.116;
    for (const [id, voice] of this.sirens) {
      if (wanted.has(id)) continue;
      voice.gain.gain.setTargetAtTime(0, t, 0.1);
      voice.src.stop(t + 0.5);
      this.sirens.delete(id);
    }
    for (const [id, want] of wanted) {
      let voice = this.sirens.get(id);
      if (!voice || voice.kind !== want.kind) {
        if (voice) {
          voice.gain.gain.setTargetAtTime(0, t, 0.05);
          voice.src.stop(t + 0.3);
          this.sirens.delete(id);
        }
        const loop = this.loopVoice(`siren-${want.kind}`, id === '__own');
        if (!loop) continue;
        loop.src.playbackRate.value = want.s.doppler;
        voice = { ...loop, kind: want.kind };
        this.sirens.set(id, voice);
      }
      voice.src.playbackRate.setTargetAtTime(want.s.doppler, t, 0.08);
      voice.filter.frequency.setTargetAtTime(1250 + 3000 / (1 + want.s.d / 145), t, 0.1);
      const gain = want.kind === 'police' ? sirenLevel * POLICE_GAIN : sirenLevel;
      voice.gain.gain.setTargetAtTime(want.s.gain * gain, t, 0.08);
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
      voice.src.stop(t + 0.5);
      this.motors.delete(id);
    }
    for (const { car, s } of nearby) {
      let voice = this.motors.get(car.id);
      if (!voice) {
        const loop = this.loopVoice('engine-cruise');
        if (!loop) continue;
        voice = loop;
        this.motors.set(car.id, voice);
      }
      const speed = Math.hypot(car.velocity[0], car.velocity[1]);
      voice.src.playbackRate.setTargetAtTime((0.55 + clamp(speed / 46) * 1.26) * s.doppler, t, 0.08);
      voice.filter.frequency.setTargetAtTime(480 + speed * 33, t, 0.1);
      voice.gain.gain.setTargetAtTime(s.gain * 0.102, t, 0.1);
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
    const near = f.active
      ? f.trains.map((train) => ({ train, s: spatial(f, train, 450) })).filter((e) => e.s.gain > 0.01).sort((a, b) => a.s.d - b.s.d).slice(0, 3)
      : [];
    const keep = new Set(near.map((e) => e.train.id));
    for (const [id, voice] of this.trainVoices) {
      if (keep.has(id)) continue;
      voice.gain.gain.setTargetAtTime(0, t, 0.2);
      voice.src.stop(t + 1);
      this.trainVoices.delete(id);
    }
    for (const { train, s } of near) {
      let voice = this.trainVoices.get(train.id);
      if (!voice) {
        const loop = this.loopVoice('rail');
        if (!loop) continue;
        voice = { ...loop, clack: 0, chuff: 0, whistled: false, rang: 0 };
        this.trainVoices.set(train.id, voice);
      }
      const speed = Math.hypot(train.velocity[0], train.velocity[1]);
      const steam = train.kind === 'rail' && train.vintage;
      // the steady voice: an electric hum (higher with speed), or a low firebox rumble
      const speedFactor = clamp(speed / 32);
      const rate = steam ? 0.56 : (train.kind === 'tram' ? 0.81 : 0.58) + speedFactor * 0.86;
      voice.src.playbackRate.setTargetAtTime(rate * s.doppler, t, 0.2);
      voice.filter.frequency.setTargetAtTime(steam ? 510 : 830 + speedFactor * 2900, t, 0.2);
      voice.gain.gain.setTargetAtTime(s.gain * (steam ? 0.13 : 0.16) * clamp(0.3 + speed / 10), t, 0.2);
      voice.pan.pan.setTargetAtTime(s.pan, t, 0.1);
      const level = s.gain;
      // clack-clack over the joints: a pair every rail length (25 m)
      if (speed > 1) {
        voice.clack += dt * speed / 25;
        if (voice.clack >= 1) {
          voice.clack %= 1;
          const loud = level * (train.kind === 'tram' ? 0.21 : 0.36);
          this.sample('clack', loud, s.pan, s.doppler);
          this.sample('clack', loud * 0.85, s.pan, s.doppler * 0.93, undefined, { delay: clamp(2.4 / speed, 0.06, 0.25) });
        }
      }
      // steam: four chuffs per wheel turn (2 m driving wheels), even standing a little
      if (steam) {
        voice.chuff += dt * Math.max(0.6, speed / (Math.PI * 2) * 4);
        if (voice.chuff >= 1) {
          voice.chuff %= 1;
          this.sample('steam', level * 0.27, s.pan, s.doppler * (0.96 + Math.random() * 0.08));
        }
        if (!voice.whistled && s.d < 250) {
          voice.whistled = true;
          this.sample('whistle', level * 0.31, s.pan, s.doppler);
        }
      }
      // an old tram rings now and then when close
      if (train.kind === 'tram' && train.vintage && s.d < 120 && t - voice.rang > 7) {
        voice.rang = t;
        for (const delay of [0, 0.32]) this.sample('tram-bell', level * 0.36, s.pan, s.doppler, undefined, { delay });
      }
    }
  }

  // ---- one-shots -----------------------------------------------------------

  /** Pick a different take on consecutive hits, even when the groups are interleaved. */
  private variation(group: readonly Sample[]) {
    const last = this.lastTake.get(group);
    const index = last == null ? Math.floor(Math.random() * group.length)
      : (last + 1 + Math.floor(Math.random() * (group.length - 1))) % group.length;
    this.lastTake.set(group, index);
    return group[index];
  }

  lockOn() {
    this.sample('lock-on', 0.088 * this.nearness, 0, 1);
  }

  private radio?: { source: AudioBufferSourceNode; level: GainNode; police: boolean };
  private patrol?: PatrolRadio;
  private policeBank?: Float32Array;
  private policeLoadAt = 0;
  private pendingRadio?: symbol;
  private radioReady = 0;
  private botReady = 0;
  private contactIndex = 0;
  private dragonReady = 0;
  private dragonIndex = { arrival: 0, spiral: 0, rear: 0, tail: 0, attack: 0, kill: 0, death: 0 };
  private lastReport = new Map<Line, number>();

  private stopRadio() {
    this.pendingRadio = undefined;
    this.radio?.source.stop();
    this.radio = undefined;
    this.radioReady = this.botReady = this.dragonReady = 0;
    this.lastReport.clear();
  }

  private patrolFrame(ctx: AudioContext, distance: number, ear: number) {
    if (distance === Infinity) {
      this.patrol = undefined;
      if (this.radio?.police) this.fadeRadio(ctx.currentTime);
      return;
    }
    if (this.hidden || !this.volume || !this.master) return;
    const now = ctx.currentTime;
    // Load once on demand. Only a live frame can start a transmission after decoding.
    if (!this.policeBank) {
      if (now < this.policeLoadAt) return;
      this.policeLoadAt = Infinity;
      void loadPoliceBank().then(bank => {
        if (this.ctx === ctx) this.policeBank = bank;
      }).catch(() => {
        if (this.ctx === ctx) this.policeLoadAt = ctx.currentTime + 3;
      });
      return;
    }
    if (this.pendingRadio || now < this.radioReady) return;
    // Zoom changes the ear's height, not the patrol's distance along the ground.
    const ground = Math.sqrt(Math.max(0, distance * distance - ear * ear));
    const call = (this.patrol ??= new PatrolRadio()).next(ground, now);
    if (!call) return;
    let settings = policeDefaults;
    try { settings = policeSettings(); } catch { /* Storage is optional. */ }
    const samples = transmission(this.policeBank, call, settings);
    const buffer = ctx.createBuffer(1, samples.length, policeRate);
    buffer.getChannelData(0).set(samples);
    this.playRadio(buffer, 0.75 * POLICE_GAIN, 0, call);
  }

  private fadeRadio(now: number) {
    if (!this.radio) return;
    this.radio.level.gain.setTargetAtTime(0, now, .006);
    this.radio.source.stop(now + .03);
    this.radio = undefined;
    this.radioReady = now + .03;
  }

  private playRadio(buffer: AudioBuffer, gain: number, pan: number, police?: PoliceCall, offset = 0, duration = buffer.duration) {
    const ctx = this.ctx, out = this.master;
    if (!ctx || !out) return;
    const source = ctx.createBufferSource(), level = ctx.createGain(), panner = ctx.createStereoPanner();
    source.buffer = buffer;
    level.gain.value = gain;
    panner.pan.value = pan;
    source.connect(level).connect(panner).connect(out);
    this.radio = { source, level, police: !!police };
    this.radioReady = ctx.currentTime + duration + (police?.gap ?? 0.4);
    source.onended = () => {
      if (this.radio?.source === source) this.radio = undefined;
      source.disconnect(); level.disconnect(); panner.disconnect();
    };
    source.start(0, offset, duration);
  }

  robotContact(voice: RobotVoice, at: Position) {
    if (!this.ctx || this.ctx.currentTime < this.botReady || this.ctx.currentTime < this.radioReady) return;
    const { gain, pan } = this.placed(at, 190);
    if (gain < 0.1) return;
    const reports: RobotLine[] = voice === 'hunter' ? ['sight', 'locked'] : ['spotted', 'contact', 'locked'];
    if (this.robotLine(voice, reports[this.contactIndex % reports.length], Math.sqrt(gain), pan)) {
      this.contactIndex++;
      this.botReady = this.ctx.currentTime + 11;
    }
  }

  robotLine(voice: RobotVoice, line: RobotLine, gain = 1, pan = 0) {
    return this.speak(voice, voice === 'hunter' ? HUNTER_SAYS[line] ?? line : line, gain, pan);
  }

  dragonLine(cue: DragonCue, at: Position | null = null) {
    const ctx = this.ctx;
    const story = cue === 'arrival' || cue === 'death';
    const priority = story || cue === 'spiral';
    if (!ctx || (!priority && ctx.currentTime < this.dragonReady)) return false;
    const { gain, pan } = at ? this.placed(at, story ? 4000 : 1200) : { gain: 1, pan: 0 };
    if (!gain) return false;
    const lines = DRAGON_LINES[cue];
    const line = lines[this.dragonIndex[cue] % lines.length];
    // Both story lines have to carry over the score from far away.
    const level = Math.min(1, (story ? 3.5 : 2) * Math.sqrt(gain));
    if (!this.speak('dragon', line, level, pan, priority)) return false;
    this.dragonIndex[cue]++;
    this.dragonReady = ctx.currentTime + 8;
    return true;
  }

  /** The player's dragon answers the horn key with one of its lines, never the one just said. */
  dragonTaunt() {
    const ctx = this.ctx;
    if (!ctx || this.pendingRadio || (this.radio && !this.radio.police)) return false;
    const now = ctx.currentTime;
    const fresh = DRAGON_TAUNTS.filter(line => now - (this.lastReport.get(line) ?? -Infinity) >= 6);
    if (!fresh.length) return false;
    const line = fresh[Math.floor(Math.random() * fresh.length)];
    if (!this.speak('dragon', line, 1, 0, true)) return false;
    this.dragonReady = now + 8;
    return true;
  }

  /** The dragon's entrance, farewell and spiral warning take priority over radio chatter. */
  private speak(voice: Voice, line: Line, gain: number, pan: number, priority = false) {
    const ctx = this.ctx, out = this.master;
    if (!ctx || !out || this.hidden || !this.volume || !this.heard?.active) return false;
    const now = ctx.currentTime;
    if (!priority && (now < this.radioReady || this.pendingRadio)) return false;
    if (now - (this.lastReport.get(line) ?? -Infinity) < (line === 'purging' ? 2.5 : 6)) return false;
    const request = this.pendingRadio = Symbol();
    void this.voices.get(ctx, voice).then(({ buffer, cuts }) => {
      if (this.pendingRadio !== request || this.ctx !== ctx || this.hidden || !this.volume || !this.heard?.active || ctx.currentTime - now > 1.2) return;
      const cut = cuts[line];
      if (!cut) return;
      if (priority) this.fadeRadio(ctx.currentTime);
      this.playRadio(buffer, gain, pan, undefined, cut[0] / voiceRate, cut[1] / voiceRate);
      this.lastReport.set(line, now);
    }).catch(() => {
      if (this.pendingRadio === request) this.radioReady = ctx.currentTime + 3;
    }).finally(() => {
      if (this.pendingRadio === request) this.pendingRadio = undefined;
    });
    return true;
  }

  private lastCoinAt = -Infinity;

  coin() {
    // A pile of coins can be collected in one or two frames. Ring once for the pile.
    const now = performance.now();
    if (now - this.lastCoinAt < 85) return;
    this.lastCoinAt = now;
    this.sample('coin', this.nearness, 0, 1);
  }

  private lastCrashAt = -Infinity;

  /** Hitting a car or a wall. A car held against the wall can hit it on every physics step. */
  crash(strength: number) {
    const at = performance.now();
    if (at - this.lastCrashAt < 180) return;
    this.lastCrashAt = at;
    const s = clamp(strength, 0.1, 1);
    const takes = s < 0.3 ? BUMPS : s < 0.73 ? CRASHES : WRECKS;
    this.sample(this.variation(takes), (0.19 + 0.84 * s) * this.nearness, 0,
      1.07 - s * 0.15 + Math.random() * 0.065, undefined, { lowpass: 2200 + 9200 * s });
  }

  /**
   * Something by the road knocked over by our car (fell kind: 0 a tree, 1 a lamp post, 2 a bus shelter; `speed` m/s,
   * `height` m): a tree cracks and crashes down, a small one higher, quicker, lighter and shorter, a tall one slow,
   * deep and dull; a post rings with one clang of scrap metal, a shelter goes over in one of four crashes, never the
   * same twice running.
   */
  knocked(kind: number, speed: number, height = 0) {
    const hard = clamp(speed / 25, 0.45, 1) * this.nearness;
    if (kind === PROP_KIND.tree) {
      const size = clamp((height - 5) / 14, 0, 1); // ~5 m gnarled tree … ~19 m tall pine / eucalyptus
      const rate = 1.25 - size * 0.43 + (Math.random() - 0.5) * 0.08;
      this.sample('tree-fall', (0.55 + size * 0.45) * hard, 0, rate, 1.0 + size * 0.7,
        { lowpass: 14000 - size * 9000 });
    } else if (kind === PROP_KIND.lamp) {
      this.sample('pole-hit', 0.85 * hard, 0, 0.94 + Math.random() * 0.12);
    } else if (kind === PROP_KIND.shelter) {
      this.sample(this.variation(STOP_CRASHES), 0.95 * hard, 0, 0.95 + Math.random() * 0.1);
    } else if (kind === PROP_KIND.railMast || kind === PROP_KIND.fence
      || kind === PROP_KIND.bin || kind === PROP_KIND.dumpster) {
      // A fence can shed several panels in consecutive frames.
      const now = performance.now();
      if (now - this.lastPropHit < 95) return;
      this.lastPropHit = now;
      const heavy = kind === PROP_KIND.dumpster || kind === PROP_KIND.railMast;
      this.sample(this.variation(heavy ? CRASHES : BUMPS), 0.65 * hard, 0, heavy ? 0.91 : 1.15);
      this.sample('debris', 0.32 * hard, 0, 1 + Math.random() * 0.25, heavy ? 0.76 : 0.4);
    }
  }
  private lastPropHit = -Infinity;

  /** the car comes down on the ground after a jump or a drop; `strength` 0 … 1 */
  land(strength: number) {
    const s = clamp(strength, 0.15, 1);
    this.sample('suspension', (0.32 + s * 0.65) * this.nearness, 0, 1.13 - 0.25 * s + Math.random() * 0.05);
  }

  /** a car blows up — `at` out in the world (null: ours, right here) */
  explosion(at: Position | null, dragonDeath = false) {
    const now = performance.now();
    if (!dragonDeath && now - this.lastBoom < 70) return;
    const placed = this.placed(at, dragonDeath ? 4000 : 2500);
    // The final burst must carry over the score just as the farewell does.
    const gain = dragonDeath ? Math.min(1, 3.5 * Math.sqrt(placed.gain)) : placed.gain;
    const { pan } = placed;
    if (gain < 0.01) return;
    this.lastBoom = now;
    // the recorded blast slowed right down into a long roar, the deep boom under it
    this.sample('explosion', 1.25 * gain, pan, 0.58 + Math.random() * 0.08);
    this.sample('rumble', 0.54 * gain, pan, 0.91 + Math.random() * 0.13);
    this.sample('debris', 0.27 * gain, pan, 0.88 + Math.random() * 0.24, undefined, { delay: 0.31 });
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
    this.sample('rumble', 0.6 * gain, pan, 0.84 + Math.random() * 0.1);
  }
  private lastFireballBoom = 0;

  /** How loud and which side. A null position is ours, right here. */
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
      this.sample('fireball', 0.57 * gain, pan, 0.78 + Math.random() * 0.09);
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

  /** A shot into the water: a plop, deeper and louder the bigger the blast it would have made on land. */
  splashAt(at: Position | null, size = 1) {
    const now = performance.now();
    if (now - this.lastPlop < 40) return;
    const s = Math.max(0.3, Math.min(16, size));
    const { gain, pan } = this.placed(at, 400 + s * 120);
    if (gain < 0.01) return;
    this.lastPlop = now;
    this.sample('splash', Math.min(1, 0.25 + 0.2 * Math.sqrt(s)) * gain, pan, Math.max(0.45, 1.5 - 0.25 * Math.sqrt(s)) + Math.random() * 0.12);
  }
  private lastPlop = 0;

  splash() {
    this.sample('splash', 0.77 * this.nearness, 0, 0.91 + Math.random() * 0.16);
  }

  stomp(strength: number) {
    const s = clamp(strength, 0.2, 1);
    this.sample('stomp', (0.23 + s * 0.38) * this.nearness, 0, 0.92 + Math.random() * 0.16);
  }

  /**
   * A foot set down in the water: a soft swish of the same recorded water as the hose, not the road's thud.
   * Wide and over half a second long: a short narrow burst squelches. Each step takes another piece of the recording.
   */
  wadeStep(strength: number) {
    const s = clamp(strength, 0.25, 1);
    this.sample('water-spray', (0.7 + s * 0.6) * this.nearness, 0, 0.55 + Math.random() * 0.13, 0.62,
      { skip: 0.05 + Math.random() * 0.7, lowpass: 3600 });
  }

  lizardStep(onWall: boolean) {
    this.sample(onWall ? 'claw' : 'footstep', (onWall ? 0.057 : 0.075) * this.nearness, 0, 0.86 + Math.random() * 0.28);
  }

  mechLand(strength: number) {
    const s = clamp(strength, 0.25, 1);
    this.sample('mech-land', (0.4 + s * 0.66) * this.nearness, 0, 1.15 - s * 0.21);
  }

  /** our T-rex: the recorded roar, as it is (it is mastered right up to full scale: kept under the limiter) */
  dinoRoar() {
    this.sample('monster-roar', 0.75 * Math.sqrt(this.nearness), 0, 0.97 + Math.random() * 0.06, undefined,
      { skip: ROAR_SKIP, delay: 0.055 });
  }

  dragonRoar(at: Position | null, duration?: number, cue?: 'spiral' | 'rear' | 'tail') {
    const { gain, pan } = this.placed(at, 4000);
    if (gain < 0.01) return;
    // The boss already spoke on the way down. Only the player's rear-up speaks over the roar.
    const speaking = cue && !(cue === 'rear' && at) && this.dragonLine(cue, at);
    this.sample('dragon-roar', (speaking ? .18 : .75) * Math.sqrt(gain), pan, 1, duration);
  }

  dragonRearVolley(at: Position | null) {
    const { gain, pan } = this.placed(at, 1500);
    if (gain < 0.01) return;
    this.sample('fireball', 0.22 * gain, pan, 1.25 + 0.1 * Math.random(), 0.21);
  }

  /**
   * The worm: the dino's recorded roar pitched up and torn into a stuttering, throaty bark: a rasp of
   * distortion, the throat's resonance pushed up, the level fluttering with two out-of-step wobbles, the ground grinding under it.
   */
  wormRoar() {
    const ctx = this.ctx, out = this.master;
    if (ctx && out) this.whenReady(ctx, 'monster-roar', buffer => this.playWorm(ctx, out, buffer));
  }

  private playWorm(ctx: AudioContext, out: GainNode, buffer: AudioBuffer) {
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
    const flutter = new Float32Array(256);
    const rattle = 15 + Math.random() * 4, gulp = 5 + Math.random() * 1.5;
    for (let i = 0; i < flutter.length; i++) {
      const t = length * i / (flutter.length - 1);
      const fade = clamp(Math.min(t / 0.03, (length - t) / 0.3));
      flutter[i] = 0.65 * k * fade * (0.7 + 0.16 * Math.sin(2 * Math.PI * rattle * t) + 0.12 * Math.sin(2 * Math.PI * gulp * t));
    }
    const level = ctx.createGain();
    level.gain.setValueCurveAtTime(flutter, start, length);
    voice.connect(rasp).connect(thin).connect(throat).connect(level).connect(out);
    voice.onended = () => { for (const node of [voice, rasp, thin, throat, level]) node.disconnect(); };
    voice.start(start, ROAR_SKIP * buffer.duration);
    voice.stop(start + length);
    // earth grinding round it as it heaves
    this.sample('rumble', 0.36 * this.nearness, 0, 1.08, 0.8);
  }

  /** One recording per shot, pitched down and reinforced with a thump on heavier vehicles. */
  machineGun(mass: number, at: Position | null = null) {
    if (!this.ctx) return;
    const weight = clamp(Math.log2(Math.max(1, mass / 2500)) / 3);
    const { gain, pan } = this.placed(at, 230 + 170 * weight);
    if (gain < 0.01) return;
    const pitch = 0.96 + Math.random() * 0.08 - 0.39 * weight;
    this.sample(this.variation(MACHINE_GUN_SAMPLES), (0.72 + 0.18 * weight) * gain, pan, pitch, undefined,
      { lowpass: weight > 0 || at ? 8500 - 4400 * weight : undefined });
    if (weight > 0.05) this.sample('punch', 0.26 * weight * gain, pan, pitch * 1.4);
  }

  /** one shot of our other weapons (the hose: a soft hiss; a rocket leaving its tube: a rushing hiss) */
  shot(kind: 'cannon' | 'heavyCannon' | 'water' | 'launch' | 'jetLaunch' | 'bolt' | 'laser' | 'tankLaser' | 'laserEyes' | 'fireball' | 'mine' | 'bite' | 'tail') {
    const k = this.nearness;
    if (kind === 'bite') {
      this.sample('bite', 0.62 * k, 0, 0.94 + Math.random() * 0.12);
      return;
    }
    if (kind === 'tail') {
      this.sample('swing', 0.46 * k, 0, 0.95 + Math.random() * 0.1);
      return;
    }
    if (kind === 'mine') {
      this.sample('deploy', 0.29 * k, 0, 1);
      return;
    }
    if (kind === 'fireball') {
      this.sample('fireball', 0.51 * k, 0, 0.98 + Math.random() * 0.1);
      return;
    }
    if (kind === 'cannon' || kind === 'heavyCannon') {
      const heavy = kind === 'heavyCannon';
      // the battle tank's shell: the same blast, lower and dulled, with a soft thump under it,
      // so it is a boom and not a crack
      this.sample('big-gun-blast', (heavy ? 1.25 : 1.15) * k, 0,
        (heavy ? 0.8 : 1.08) + Math.random() * 0.04, heavy ? 1.4 : 0.62,
        heavy ? { lowpass: 2800 } : undefined);
      if (heavy) this.sample('punch', 0.31 * k, 0, 0.76);
      return;
    }
    if (kind === 'tankLaser') {
      // the tracked tank's lasers: the mech's zap played lower and louder, a deep thump under it
      // and a low rush after, so the shot has weight
      this.sample('zap-hiphop-a', 1.25 * k, 0, 0.7 + Math.random() * 0.05, undefined, { lowpass: 5200 });
      this.sample('punch', 0.41 * k, 0, 1.07);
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
      this.sample('bolt', 0.64 * k, 0, 0.94 + Math.random() * 0.12);
      return;
    }
    if (kind === 'water' && !this.sampleBuffers.has('water-spray')) {
      // Short lead-in until the continuous spray has decoded.
      this.sample('steam', 0.09 * k, 0, 1.62, 0.09);
    }
  }

  /** the horn held / let go */
  hornOn(on: boolean) {
    this.hornHeld = on;
    if (this.ctx) this.carLoop('horn', on && this.heard?.active ? 0.32 * this.nearness : 0, 1, 5500, this.ctx.currentTime, 0.015);
  }
}
