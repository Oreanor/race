// Small, independently decodable MP3s. Group related effects so a cold start only
// needs one request for driving and nearby collisions, even on a high-latency link.
import { execFileSync } from 'node:child_process';
import { statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { rate, renders } from './sfx-render.mjs';

// art/sfx/coin.wav is the original 350876__cabled_mess__coin_c_09.wav.
const banks = {
  drive: ['engine-idle', 'engine-cruise', 'engine-power', 'horn', 'skid', 'suspension',
    'coin', 'bump-1', 'bump-2', 'crash-1', 'crash-2', 'wreck-1', 'wreck-2'],
  street: ['road', 'city', 'splash', 'pole-hit', 'tree-fall', 'debris', 'window-break-crash'],
  action: ['machine-gun-1', 'machine-gun-2', 'machine-gun-3', 'missile-launch', 'big-gun-blast', 'explosion',
    'lock-on', 'deploy', 'punch', 'rumble', 'fireball', 'bolt', 'zap-hiphop-a'],
  sirens: ['siren-police', 'siren-ambulance', 'siren-fire', 'siren-alarm'],
  rail: ['rail', 'clack', 'steam', 'tram-bell', 'whistle'],
  props: ['stop-crash-1', 'stop-crash-2', 'stop-crash-3', 'stop-crash-4'],
  movement: ['thruster', 'stomp', 'mech-land', 'footstep', 'claw', 'bite', 'swing', 'flame-jet', 'water-spray'],
  stereo: ['window-break-sfx', 'zap-huntemann', 'dragon-roar', 'saucer-hum'],
};
const recordedLoops = new Set(['flame-jet', 'water-spray', 'saucer-hum']);
const path = relative => fileURLToPath(new URL('../' + relative, import.meta.url));
const ffmpeg = (args, input) => execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-v', 'error', ...args],
  { input, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });

function coinSound() {
  const pcm = ffmpeg(['-i', path('art/sfx/coin.wav'), '-af', 'treble=f=2800:g=3.5',
    '-ar', String(rate), '-ac', '1', '-f', 's16le', 'pipe:1']);
  const original = new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2);
  const start = Math.round(0.09 * rate), stretch = 1.875;
  const out = new Int16Array(start + Math.round((original.length - start) * stretch));
  // The second note (1568 Hz) fades linearly. Blend copies five cycles apart
  // (almost exactly 102 samples) to stretch its envelope without bending pitch.
  const step = Math.round(5 * rate / 1568), fadeStart = start + step;
  const steps = (out.length - original.length) / step;
  out.set(original.subarray(0, fadeStart));
  for (let i = fadeStart; i < out.length; i++) {
    const t = (i - fadeStart) / (out.length - fadeStart);
    const delay = steps * t;
    const whole = Math.floor(delay), blend = delay - whole;
    const j = i - whole * step;
    const sample = (original[j] ?? 0) * (1 - blend) + original[j - step] * blend;
    // Round off the linear decay near silence, leaving the attack intact.
    out[i] = Math.round(sample * (1 - t ** 4));
  }
  return Buffer.from(out.buffer);
}

export function packSounds() {
  renders.set('coin', { pcm: coinSound(), loop: false });
  const index = new Map();
  for (const [bank, names] of Object.entries(banks)) {
    const stereo = bank === 'stereo', hz = stereo ? 48000 : rate, stride = stereo ? 4 : 2;
    const format = ['-ar', String(hz), '-ac', stereo ? '2' : '1', '-f', 's16le'];
    const bytes = seconds => Math.round(hz * seconds) * stride;
    // A reference pulse in the discarded leader locates sample zero even when a
    // decoder keeps the MP3 encoder's priming frames. All offsets are from it.
    const leader = Buffer.alloc(bytes(0.16));
    const marker = bytes(0.025);
    for (let c = 0; c < stride; c += 2) leader.writeInt16LE(24000, marker + c);
    const chunks = [leader];
    let cursor = leader.length - marker;
    for (const name of names) {
      if (index.has(name)) throw Error('Duplicate sound ' + name);
      const { pcm, loop } = renders.get(name) ?? {
        pcm: ffmpeg(['-i', path('art/sfx/' + name + '.wav'), ...format, 'pipe:1']),
        loop: recordedLoops.has(name),
      };
      const guard = bytes(0.06);
      // Extend the loop on both sides before encoding, so its ends are never
      // quantised against silence. Keep adjacent transients out of each other.
      if (loop) {
        chunks.push(pcm.subarray(-guard));
        cursor += guard;
      }
      index.set(name, [bank, cursor / stride / hz, pcm.length / stride / hz, loop]);
      chunks.push(pcm);
      cursor += pcm.length;
      if (loop) {
        chunks.push(pcm.subarray(0, guard));
        cursor += guard;
      }
      chunks.push(Buffer.alloc(guard));
      cursor += guard;
    }
    const output = path('public/sfx/' + bank + '.mp3');
    const bitrate = stereo ? '160k' : bank === 'sirens' ? '64k' : '96k';
    ffmpeg([...format, '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', bitrate, '-y', output], Buffer.concat(chunks));
    console.log(bank, names.length, 'effects,', statSync(output).size, 'bytes');
  }
  for (const name of renders.keys()) if (!index.has(name)) throw Error('Unpacked sound ' + name);
  // The original roar is already MP3. Use it as-is without another lossy encode.
  index.set('monster-roar', ['monster-roar', 0, 0, false]);
  const lines = ['// Generated by node scripts/sfx-generate.mjs. Bank, seconds from the reference pulse, length (0 = whole file), loop.',
    'export const CLIPS = {'];
  for (const [name, [bank, at, length, loop]] of index) {
    lines.push(`  '${name}': ['${bank}', ${+at.toFixed(7)}, ${+length.toFixed(7)}, ${loop}],`);
  }
  lines.push('} as const;', '');
  writeFileSync(path('src/audio/clips.ts'), lines.join('\n'));
}
