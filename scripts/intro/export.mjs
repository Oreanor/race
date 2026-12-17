// Run from the project root after starting next dev. Only accepts a numbered
// sequence from this session's local development page. No browser extension needed.
import { randomBytes } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FINALE_FRAMES, FPS, FRAMES as TOTAL, ORIGIN, PORT, RATE, exportProfile } from './format.ts';

if (process.argv.length > 4) throw Error('Choose one output per invocation');
const finale = process.argv[3] === '--finale';
const FRAMES = finale ? FINALE_FRAMES : TOTAL;
const SAMPLES = FRAMES * RATE / FPS;
const stills = process.argv[3]?.match(/^--stills=([a-z]+)$/)?.[1];
const profile = exportProfile(process.argv[2], stills || finale ? undefined : process.argv[3]);
const folder = resolve('output', 'intro', stills ? 'stills' : 'videos');
mkdirSync(folder, { recursive: true });
const output = resolve(folder, stills ? profile.file.replace('.mp4', '-' + stills) : profile.file);
if (existsSync(output)) throw Error('Choose a new version. Output already exists.');
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
if (!stills) execFileSync(ffmpeg, ['-version'], { windowsHide: true, stdio: 'ignore' });
const token = randomBytes(24).toString('hex');
let work, pcm, temp, encoder, done, timeout;
let next = 0, busy = false, stopped = false;

function shutdown(error) {
  if (stopped) return;
  stopped = true;
  clearTimeout(timeout);
  server.close();
  if (error) {
    process.exitCode = 1;
    console.error(error.message);
    encoder?.kill();
  }
  // Release only the files created by this invocation, once FFmpeg lets go.
  void Promise.resolve(done).then(() => {
    if (!work) return;
    for (const f of [pcm, temp]) if (f && existsSync(f)) unlinkSync(f);
    rmdirSync(work);
  });
}

function start(audio) {
  work = mkdtempSync(resolve(folder, '.intro-encode-'));
  pcm = resolve(work, 'stereo.pcm');
  writeFileSync(pcm, audio, { flag: 'wx' });
  temp = resolve(work, 'movie.mp4');
  encoder = spawn(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-n',
    '-f', 'image2pipe', '-framerate', String(FPS), '-vcodec', 'mjpeg', '-i', 'pipe:0',
    '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', pcm,
    '-vf', 'scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '4', '-crf', '16', '-g', String(2 * FPS),
    '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart',
    '-metadata', 'title=' + profile.title,
    '-metadata:s:v:0', 'language=' + profile.language,
    '-metadata:s:a:0', 'language=und', temp,
  ], { windowsHide: true, stdio: ['pipe', 'ignore', 'inherit'] });
  encoder.stdin.on('error', shutdown);
  encoder.on('error', shutdown);
  done = new Promise(complete => encoder.once('close', exit => {
    if (exit !== 0) shutdown(Error('FFmpeg exited with code ' + exit));
    complete(exit);
  }));
}

async function ingest(key, data) {
  if (stills) {
    if (key === 'done' && next === 6) {
      console.log('Saved stills', output);
      return 'done';
    }
    if (key !== String(next) || next >= 6 || data[0] !== 255 || data[1] !== 216) throw Error('Invalid still');
    if (!next) mkdirSync(output);
    writeFileSync(resolve(output, (next + 1) + '.jpg'), data, { flag: 'wx' });
    next++;
    return 'ok';
  }
  if (key === 'audio' && !work && data.length === SAMPLES * 8) {
    start(data);
    return 'ready';
  }
  if (key === 'done' && next === FRAMES) {
    encoder.stdin.end();
    if (await done !== 0 || stopped) throw Error('Encoding failed');
    // Publishing by hard link never overwrites an earlier export.
    linkSync(temp, output);
    console.log('Saved', FRAMES, 'frames', output);
    return 'done';
  }
  if (!encoder || data[0] !== 255 || data[1] !== 216) throw Error('Invalid capture packet');
  if (key !== String(next) || next >= FRAMES) throw Error('Unexpected frame ' + key);
  if (!encoder.stdin.write(data)) await once(encoder.stdin, 'drain');
  next++;
  if (next % 120 === 0) console.log(next, '/', FRAMES);
  return 'ok';
}

const server = createServer(async (req, res) => {
  if (req.method !== 'POST' || req.headers.origin !== ORIGIN || !req.url.startsWith('/' + token + '/')) {
    res.writeHead(403).end();
    return;
  }
  res.setHeader('Access-Control-Allow-Origin', ORIGIN);
  if (busy || stopped) {
    res.writeHead(409).end('Busy');
    return;
  }
  busy = true;
  clearTimeout(timeout);
  try {
    const key = req.url.slice(token.length + 2);
    const chunks = [];
    let bytes = 0;
    for await (const part of req) {
      bytes += part.length;
      if (bytes > (key === 'audio' ? SAMPLES * 8 : 10_000_000)) throw Error('Oversize payload');
      chunks.push(part);
    }
    const result = await ingest(key, Buffer.concat(chunks));
    res.end(result);
    if (result === 'done') shutdown();
    else timeout = setTimeout(() => shutdown(Error('Capture disconnected')), 120000);
  } catch (error) {
    res.writeHead(400).end(error.message);
    shutdown(error);
  } finally {
    busy = false;
  }
});
process.once('SIGINT', () => shutdown(Error('Cancelled')));
process.once('SIGTERM', () => shutdown(Error('Cancelled')));
server.listen(PORT, '127.0.0.1', () => {
  const query = finale ? '?finale=1' : stills ? '?take=' + stills + '&stills=1' : '';
  console.log(ORIGIN + '/intro-3d' + query + '#capture=' + token + profile.suffix);
  timeout = setTimeout(() => shutdown(Error('No capture started')), 600000);
});
