import { CLIPS } from '../../audio/clips.ts';
import { asset } from '../../config/basePath.ts';
import { atPose, BLACK_AT, BURST, DRAGON_FIRE, DRAGON_ROAR, END, exchange, FIRST_BREATH, HIT_DELAY, response, REX_BREATH, REX_FALL, SCORE_AT,
  SCORE_RELEASE, SIGNAL_LOSS_POSE, SIGNAL_SECONDS, SPIDER_SHOTS, TANK_BLASTS } from './timeline.ts';

type Sample = keyof typeof CLIPS | 'theme' | 'shield-arc' | 'static';
type Cue = readonly [pose: number, sample: Sample, level: number, rate?: number, pan?: number, length?: number];

// Make space for the inhale, then let the strings hit with the first jet.
// Times are on the playback clock, even during the speed ramp.
const dip = [
  [FIRST_BREATH - .64, 1], [FIRST_BREATH - .19, .34],
  [FIRST_BREATH - .035, .34], [FIRST_BREATH + .115, 1],
] as const;

// Reconstruct the current level if playback resumes inside the dip.
function musicLevelAt(time: number) {
  const i = dip.findIndex(([at]) => at > time);
  if (i <= 0) return 1;
  const [before, from] = dip[i - 1], [at, to] = dip[i];
  return from + (to - from) * (time - before) / (at - before);
}

const cues: Cue[] = [
  [.25, 'engine-cruise', .13, .86, -.34, .87],
  [1.06, 'engine-cruise', .095, 1.06, .52, .94],
  // Two impatient drivers on opposite sides of the block, off the beat.
  [.82, 'horn', .043, 1.08, -.49, .049], [.907, 'horn', .04, 1.08, -.48, .146],
  [1.99, 'engine-cruise', .12, .68, -.42, .97],
  [2.28, 'horn', .038, .74, .44, .352],
  [6.36, 'rumble', .59, .74, .68],
  [7.54, 'explosion', .3, .85, .27], [8.78, 'monster-roar', .5, .82, .18, 4.8],
  [SIGNAL_LOSS_POSE, 'crash-1', .49, 1.24, -.1, .31], [SIGNAL_LOSS_POSE, 'static', .26],
  ...REX_BREATH.map(({ start, end }, i): Cue => [start, 'flame-jet', i ? .41 : .33, i ? .71 : .93, i ? .31 : -.23, end - start]),
  [10.21, 'explosion', .46, .84, -.54], [10.6, 'debris', .4, .91, -.42],
  [12.73, 'stomp', .34, .82, .22], [13.71, 'rumble', .35, 1.1],
  [SPIDER_SHOTS[0], 'bolt', .39, .82, -.28], [SPIDER_SHOTS[1], 'bolt', .38, .77, .28],
  [14.14, 'explosion', .46, 1.12],
  [14.2, 'thruster', .52, .78, .45, 2.95], [15.64, 'swing', .4, .67, -.32],
  [16.4, 'thruster', .29, 1.21, -.44, 3.13], [17.71, 'thruster', .27, .84, .39, 1.11],
  [18.8, 'missile-launch', .44, .96, -.31], [18.98, 'missile-launch', .28, 1.14, .57],
  [19.95, 'swing', .31, .75, -.36],
  [20.32, 'explosion', .54, .83], [20.74, 'explosion', .31, .99, -.36], [21.1, 'rumble', .43, .73],
  // The sample has a soft lead-in. Peak on the head toss, clear the breath.
  [23.9, 'monster-roar', .46, .92, -.08, 2.71],
  [24.21, 'big-gun-blast', .41, .81, -.5], [24.38, 'big-gun-blast', .22, .9, -.31],
  [24.64, 'explosion', .53, .86, -.5], [25.01, 'big-gun-blast', .28, .84, .51],
  [25.39, 'explosion', .46, .93, .64], [25.81, 'big-gun-blast', .25, .79, -.4],
  [26.13, 'explosion', .5, .77, -.45], [26.9, 'debris', .35, .63],
  [30.59, 'saucer-hum', .44, .68, 0, 7.85],
  [31.3, 'rumble', .46, .71], [32.68, 'mech-land', .31, .82, -.21],
  [33.8, 'stomp', .35, .78], [34.39, 'stomp', .35, .79],
  ...exchange.flatMap(([t, i], n): Cue[] => [
    [t, 'big-gun-blast', n ? .44 : .57, .77 + .041 * i, -.47],
    [t, 'punch', .24, .71 + .039 * i, -.42],
  ]),
  ...exchange.map(([t], n): Cue => n < 2
    ? [t + HIT_DELAY, 'explosion', .41, .96 - n * .12, .48]
    : [t + HIT_DELAY, 'shield-arc', .63, .93 + .04 * (n % 4), .46]),
  ...response.flatMap(([t, i]): Cue[] => [
    ...BURST.map((offset, k): Cue => [t + offset, 'bolt', k ? .2 : .34, .94 + .07 * i + .03 * k, .4, .21]),
    [t + HIT_DELAY, 'debris', .3, 1.22, -.45, .71],
  ]),
  ...TANK_BLASTS.map(({ index, delay }): Cue => [
    response.find(([, , j]) => j === index)![0] + HIT_DELAY + delay,
    'explosion', index ? .36 : .42, index ? .97 : .81, -.48,
  ]),
  ...Array.from({ length: 5 }, (_, i): Cue => [42.78 + i * .93, 'big-gun-blast', .32, .85, -.42]),
  [43.25, 'bolt', .34, .76, .64], [44.39, 'explosion', .43, 1, -.42],
  [46.02, 'explosion', .42, .84], [46.52, 'rumble', .46, .78],
  [REX_FALL, 'mech-land', .67, .56], [REX_FALL + .08, 'rumble', .31, .67], [48.36, 'debris', .31, .77],
  [49.41, 'water-spray', .33, .85, .2, 4.18],
  [53.8, 'stomp', .38, .85], [54.64, 'rumble', .32, .81, .23], [55.34, 'stomp', .4, .71, -.34],
  [DRAGON_ROAR, 'dragon-roar', .94, 1.03, 0, 3.2], [59.23, 'swing', .51, .87],
  [DRAGON_FIRE[1], 'flame-jet', .39, .68, 0, .54],
  [DRAGON_FIRE[2], 'flame-jet', .16, .82, .64, .46], [DRAGON_FIRE[0], 'flame-jet', .18, .77, -.63, .42],
  [59.43, 'missile-launch', .45, .73, .37],
  [59.506, 'big-gun-blast', .48, .7, -.16], [59.54, 'punch', .21, .71, .12], [59.6, 'bite', .79, .78],
  [59.62, 'rumble', .39, .58],
];

/** The broken camcorder and the shield share a band of filtered noise.
 * The shield adds three irregular discharges with a short falling buzz. */
function interference(ctx: BaseAudioContext, kind: 'shield-arc' | 'static') {
  const rate = ctx.sampleRate;
  const audio = ctx.createBuffer(1, Math.ceil(rate * (kind === 'static' ? SIGNAL_SECONDS : .215)), rate);
  const data = audio.getChannelData(0);
  const treble = 1 - Math.exp(-40500 / rate), bass = 1 - Math.exp(-5300 / rate);
  let seed = 15561, low = 0, high = 0, phase = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate;
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    high += (noise - high) * treble;
    low += (high - low) * bass;
    if (kind === 'static') {
      const gate = Math.sin(t * 233 + Math.sin(t * 73)) > .38 ? 1 : .53;
      const hiss = .64 + .36 * Math.exp(-t * 6);
      data[i] = (high - low) * gate * hiss * Math.min(1, (SIGNAL_SECONDS - t) / .28);
      continue;
    }
    phase += (215 + 680 * Math.exp(-t * 29) + 240 * noise) * 2 * Math.PI / rate;
    const sparks = Math.exp(-t * 65) + .75 * Math.exp(-Math.abs(t - .029) * 215)
      + .48 * Math.exp(-Math.abs(t - .067) * 260);
    const arc = Math.tanh(3.2 * (Math.sin(phase) + .4 * noise));
    data[i] = Math.tanh((high - low) * (1.42 * Math.exp(-t * 16) + 1.35 * sparks) + .42 * sparks * arc);
  }
  return audio;
}

// A short stereo decay for the last phrase. A fixed seed keeps the export
// and playback alike. Only a little low-passed ambience survives the fade.
function roomResponse(ctx: BaseAudioContext) {
  const rate = ctx.sampleRate, decay = 1.75;
  const response = ctx.createBuffer(2, Math.ceil(rate * 3.2), rate);
  const scale = Math.sqrt(6 * decay / rate);
  let seed = 62541;
  for (let channel = 0; channel < 2; channel++) {
    const data = response.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < data.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      smooth += .26 * (seed / 2147483648 - 1 - smooth);
      data[i] = smooth * scale * Math.min(1, i / (.05 * rate)) * Math.exp(-decay * i / rate);
    }
  }
  return response;
}

/** Schedule against one audio clock. After a tab switch, resume at the same offset. */
export function introSound(volume: number, signal: AbortSignal, offline?: OfflineAudioContext) {
  if (volume <= 0 || (!offline && !window.AudioContext)) return null;
  let ctx: AudioContext | OfflineAudioContext;
  try { ctx = offline ?? new AudioContext(); } catch { return null; }
  const master = ctx.createGain();
  master.gain.value = Math.min(1, volume);
  master.connect(ctx.destination);
  const buffers = new Map<string, { audio: AudioBuffer; zero: number }>();
  const sources: AudioBufferSourceNode[] = [];
  let room: ConvolverNode | undefined;
  let impulse: AudioBuffer | undefined;
  const packed = (name: Sample): name is keyof typeof CLIPS => name in CLIPS;
  const bank = (name: Sample) => packed(name) ? CLIPS[name][0] : name;
  const ready = Promise.all([...new Set(['theme', ...cues.map(c => bank(c[1]))])].map(async id => {
    if (id === 'shield-arc' || id === 'static') {
      buffers.set(id, { audio: interference(ctx, id), zero: 0 });
      return;
    }
    try {
      const url = id === 'theme' ? '/intro/theme.mp3' : '/sfx/' + id + '.mp3';
      const response = await fetch(asset(url), { signal });
      if (!response.ok) throw Error('Could not load ' + id);
      if (signal.aborted) return;
      const audio = await ctx.decodeAudioData(await response.arrayBuffer());
      // The game's packed MP3s have a sync pulse to account for decoder priming.
      let zero = 0;
      if (id !== 'theme' && id !== 'monster-roar') {
        const channel = audio.getChannelData(0);
        for (let i = 1; i < audio.sampleRate * .13; i++) if (Math.abs(channel[i]) > Math.abs(channel[zero])) zero = i;
      }
      buffers.set(id, { audio, zero: zero / audio.sampleRate });
    } catch (error) {
      // Only a live replay can continue with an unavailable sound bank.
      if (offline && !signal.aborted) throw error;
    }
  }));

  const stop = () => {
    for (const source of sources) source.stop();
    sources.length = 0;
    room?.disconnect();
    room = undefined;
  };
  function playFrom(time: number) {
    stop();
    const now = ctx.currentTime;
    function schedule(cue: Cue) {
      const [pose, sample, gain, rate = 1, pan = 0, length] = cue;
      const entry = buffers.get(bank(sample));
      if (!entry) return;
      const theme = sample === 'theme';
      const at = theme ? SCORE_AT : atPose(pose);
      const { audio, zero } = entry;
      const [, offset, size, loop] = packed(sample) ? CLIPS[sample] : ['', 0, 0, false] as const;
      // Only loops can outlast their region in a packed bank.
      const clipEnd = loop && length ? END : at + (size || audio.duration) / rate;
      const end = Math.min(clipEnd, length ? atPose(pose + length) : END);
      if (end <= time) return;
      const skip = Math.max(0, time - at) * rate;
      const start = now + Math.max(0, at - time);
      const finish = now + end - time;
      const source = ctx.createBufferSource();
      source.buffer = audio;
      source.playbackRate.value = rate;
      source.loop = loop;
      source.loopStart = zero + offset;
      source.loopEnd = source.loopStart + size;
      const level = ctx.createGain();
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      const horn = sample === 'horn';
      if (horn) {
        const distance = ctx.createBiquadFilter();
        distance.type = 'lowpass';
        distance.frequency.value = 1150;
        distance.Q.value = .55;
        source.connect(distance).connect(level);
      } else source.connect(level);
      level.connect(panner).connect(master);
      const passing = sample === 'engine-cruise';
      if (passing) {
        panner.pan.setValueAtTime(pan, start);
        source.playbackRate.setValueAtTime(rate, start);
        panner.pan.linearRampToValueAtTime(-pan, finish);
        source.playbackRate.linearRampToValueAtTime(rate * .84, finish);
      }
      const duration = finish - start;
      const fade = theme ? 2.65 : passing ? duration * .54 : sample === 'dragon-roar' ? .92
        : sample === 'monster-roar' ? .31 : loop && !horn ? .52 : .06;
      const up = passing ? duration * .44 : Math.min(duration * .25, horn ? .025 : loop ? .25 : sample === 'shield-arc' ? .001 : .008);
      level.gain.setValueAtTime(0, start);
      const curve = (x: number) => x * x * (3 - 2 * x);
      const remaining = Math.min(1, duration / fade);
      const attackEnd = Math.max(time, at) + up;
      level.gain.linearRampToValueAtTime(gain * (theme ? curve(remaining) * musicLevelAt(attackEnd) : remaining), start + up);
      if (theme) for (const [mark, amount] of dip) {
        if (mark > attackEnd && mark < end - fade) level.gain.linearRampToValueAtTime(gain * amount, now + mark - time);
      }
      if (duration > fade + up) level.gain.setValueAtTime(gain, finish - fade);
      if (theme) {
        // The source ends at full level. Release the dry track over its last
        // bars, then let the room ring across the held shot, with no restart.
        const send = ctx.createGain();
        room = ctx.createConvolver();
        room.normalize = false;
        room.buffer = impulse ??= roomResponse(ctx);
        const tail = ctx.createGain();
        tail.gain.setValueAtTime(1, Math.max(start, now + SCORE_RELEASE - time));
        tail.gain.linearRampToValueAtTime(0, now + BLACK_AT - time);
        source.connect(send).connect(room).connect(tail).connect(master);
        send.gain.setValueAtTime(0, Math.max(start, finish - fade));
        for (let i = 15; i > 0; i--) {
          const x = i / 16, at = finish - fade * x;
          if (at <= start + up) continue;
          level.gain.linearRampToValueAtTime(gain * curve(x), at);
          send.gain.linearRampToValueAtTime(gain * .39 * Math.sin(Math.PI * x), at);
        }
        send.gain.linearRampToValueAtTime(0, finish);
      }
      level.gain.linearRampToValueAtTime(0, finish);
      source.start(start, zero + offset + (loop ? skip % size : skip));
      source.stop(finish);
      sources.push(source);
    }
    schedule([0, 'theme', .74]);
    cues.forEach(schedule);
    return now;
  }
  signal.addEventListener('abort', () => {
    master.gain.setTargetAtTime(0, ctx.currentTime, .052);
    if ('close' in ctx) window.setTimeout(() => { void ctx.close().catch(() => {}); }, 280);
  }, { once: true });
  return {
    ready, stop, playFrom,
    clock: () => ctx.state === 'running' ? ctx.currentTime : null,
    blocked: () => buffers.size > 0 && ctx.state === 'suspended',
    unlock: () => { if (ctx.state === 'suspended') void ctx.resume().catch(() => {}); },
  };
}
