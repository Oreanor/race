import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: 'string', default: 'output/vehicle-cards' },
    browser: { type: 'string' },
    manual: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
if (values.help) {
  console.log('node scripts/render-vehicle-cards.mjs [vehicle IDs] [--out DIR] [--browser EXE | --manual]');
  console.log('No IDs exports the full vehicle catalog. ID 15 exports the VW Beetle.');
  process.exit(0);
}
if (positionals.some(id => !/^\d+$/.test(id))) throw new Error('Vehicle IDs must be numeric.');
const ids = [...new Set(positionals.map(id => id.padStart(2, '0')))];
const output = path.resolve(root, values.out);
await mkdir(output, { recursive: true });

async function findBrowser() {
  if (values.browser) return values.browser;
  const cache = path.join(root, 'output', 'card-render-browser');
  const shells = (await readdir(cache).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  })).filter(name => /^chromium_headless_shell-\d+$/.test(name)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const cached = shells.flatMap(name => [
    path.join(cache, name, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
    path.join(cache, name, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    path.join(cache, name, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
    path.join(cache, name, 'chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
  ]);
  const dirs = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const locations = [...cached, ...dirs.flatMap(dir => [
    path.join(dir, 'Google/Chrome/Application/chrome.exe'),
    path.join(dir, 'Microsoft/Edge/Application/msedge.exe'),
  ])];
  locations.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  );
  for (const location of locations) {
    if (await access(location).then(() => true, () => false)) return location;
  }
  throw new Error('Chrome or Edge is required. Pass --browser EXE or use --manual.');
}

const browser = values.manual ? null : await findBrowser();
const profileRoot = path.resolve(tmpdir());
const profile = browser && await mkdtemp(path.join(profileRoot, 'cityrider-cards-'));
const requests = new Map();
const saved = new Map();
const failures = [];
let finish;
let fail;
const finished = new Promise((resolve, reject) => { finish = resolve; fail = reject; });

const html = `<!doctype html>
<meta charset="utf-8"><title>CityRider vehicle cards</title>
<style>body{background:#f7f5ef;color:#302e28;font:18px Georgia,serif;margin:2rem}canvas{display:block;width:min(100%,1000px)}</style>
<script>globalThis.process = { env: {} };</script>
<script type="importmap">{"imports":{"@/":"/src/","three":"/three/build/three.module.js","three/":"/three/"}}</script>
<p id="status">Loading vehicle catalogue…</p>
<script type="module">
  import('/card-renderer.mjs').then(({ renderCards }) => renderCards(${JSON.stringify(ids)}))
    .catch(error => fetch('/error', { method: 'POST', body: String(error.stack || error) })
      .then(() => fetch('/done', { method: 'POST' })));
</script>`;

function localFile(directory, relative) {
  const file = path.resolve(directory, relative);
  if (!file.startsWith(directory + path.sep)) throw new Error('Invalid asset path');
  return file;
}

async function sourceModule(url) {
  if (!requests.has(url)) {
    requests.set(url, (async () => {
      const base = localFile(path.join(root, 'src'), url.slice('/src/'.length));
      const candidates = path.extname(base) ? [base] : [base + '.ts', path.join(base, 'index.ts')];
      for (const file of candidates) {
        const source = await readFile(file, 'utf8').catch(error => {
          if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
        });
        if (source !== undefined) {
          return ts.transpileModule(source, {
            fileName: file,
            compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext },
          }).outputText;
        }
      }
      throw Object.assign(new Error('Missing source module ' + url), { code: 'ENOENT' });
    })());
  }
  return requests.get(url);
}

async function body(req, limit = 12 * 1024 * 1024) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error('Render payload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const route = url.pathname;
    if (req.method === 'POST') {
      if (req.headers.origin !== `http://127.0.0.1:${server.address().port}`) return res.writeHead(403).end();
      if (route === '/error') {
        const message = (await body(req, 32 * 1024)).toString();
        failures.push(message);
        console.error(message);
        return res.end('OK');
      }
      if (route === '/done') {
        res.end('OK');
        finish();
        return;
      }
      const match = /^\/cards\/(\d+-[a-z0-9-]+\.png)$/.exec(route);
      if (match) {
        const png = await body(req);
        if (!png.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) throw new Error('Expected PNG data');
        await writeFile(path.join(output, match[1]), png);
        saved.set(match[1], png.length);
        console.log(match[1]);
        return res.end('OK');
      }
    } else if (req.method === 'GET') {
      if (route === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(html);
      if (route.startsWith('/src/')) {
        const source = await sourceModule(route);
        return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(source);
      }
      let file;
      if (route === '/card-renderer.mjs') file = path.join(root, 'scripts', 'vehicle-card-renderer.mjs');
      if (route.startsWith('/three/')) {
        file = localFile(path.join(root, 'node_modules', 'three'), route.slice('/three/'.length));
      }
      if (/^\/(models|textures)\//.test(route)) file = localFile(path.join(root, 'public'), route.slice(1));
      if (file) {
        const content = await readFile(file);
        const types = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
          '.glb': 'model/gltf-binary', '.png': 'image/png', '.webp': 'image/webp' };
        return res.writeHead(200, { 'Content-Type': types[path.extname(file)] ?? 'application/octet-stream' }).end(content);
      }
    }
    res.writeHead(404).end();
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(error.message);
    res.writeHead(error.code === 'ENOENT' ? 404 : 500).end(error.message);
  }
});

await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
const url = `http://127.0.0.1:${server.address().port}/`;
console.log(`Rendering to ${output}`);
let child;
let diagnostics = '';
const timer = setTimeout(() => fail(new Error('Renderer timed out. ' + diagnostics.trim())), 12 * 60_000);
try {
  if (browser) {
    child = spawn(browser, [
      '--headless=new', '--no-first-run', '--disable-background-networking',
      '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
      `--user-data-dir=${profile}`, url,
    ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-6000); });
    child.once('error', fail);
    child.once('exit', code => fail(new Error(`Browser exited (${code}). ${diagnostics.trim()}\nTry --manual.`)));
  } else {
    console.log(`Open this address in Chrome or Edge to render: ${url}`);
  }
  await finished;
  console.log(`${saved.size} PNG files written.`);
  if (failures.length || !saved.size) process.exitCode = 1;
} finally {
  clearTimeout(timer);
  if (child && child.exitCode === null && child.signalCode === null) {
    const exited = new Promise(resolve => child.once('exit', resolve));
    child.kill();
    await exited;
  }
  server.closeAllConnections();
  server.close();
  if (profile && path.dirname(path.resolve(profile)) === profileRoot && path.basename(profile).startsWith('cityrider-cards-')) {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}
