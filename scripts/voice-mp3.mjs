// After changing voice settings or regenerating en.bin, run node scripts/voice-mp3.mjs.
// Requires FFmpeg with libmp3lame. Set FFMPEG_PATH if it isn't on PATH.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defaultPatch, parseBank, rate, renderVoiceTrack } from '../src/audio/robotVoice.ts';

const dir = new URL('../public/sfx/voices/', import.meta.url);
const bytes = readFileSync(new URL('en.bin', dir));
const bank = parseBank(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
// Names on the command line render only those tracks (node scripts/voice-mp3.mjs hunter); the
// others keep their files and their cuts.
const only = process.argv.slice(2);
const indexFile = new URL('../src/audio/voiceClips.json', import.meta.url);
const index = only.length ? JSON.parse(readFileSync(indexFile, 'utf8')) : {};
// Standard uses the same Atlas voice for both vehicles.
for (const [name, voice, preset] of [
  ['dragon', 'dragon', 'abyss'], ['dragon-standard', 'dragon', 'standard'],
  ['mech', 'mech', 'abyss'], ['tank', 'tank', 'abyss'], ['hunter', 'hunter', 'abyss'], ['atlas-standard', 'mech', 'standard'],
].filter(([name]) => !only.length || only.includes(name))) {
  const { samples, cuts } = renderVoiceTrack(bank, voice, defaultPatch(voice, preset));
  const path = fileURLToPath(new URL(name + '.mp3', dir));
  execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-v', 'error', '-f', 'f32le', '-ar', String(rate), '-ac', '1',
    '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '96k', '-y', path], { input: samples, windowsHide: true });
  index[name] = cuts;
  console.log(name, Object.keys(cuts).length, 'lines,', statSync(path).size, 'bytes');
}
writeFileSync(indexFile, JSON.stringify(index, null, 2) + '\n');
