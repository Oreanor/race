// npm run deploy: push, build the game here, put it on the server and restart it there.
//
// Settings in .env.deploy (not in git; see README "Deploy"):
//   DEPLOY_HOST=user@host            ssh target (key login)
//   DEPLOY_DIR=projects/cityrider    folder on the server (relative to the user's home)
//   DEPLOY_BASE_PATH=/cityrider      the path the reverse proxy serves the game under
//   DEPLOY_PORT=3102                 the front door the proxy talks to (DEPLOY_NEXT_PORT=3100 behind it)
// Flags: --no-push (deploy without pushing), --dirty (allow uncommitted changes: deploys the
// commit, not the working tree, so they are left out anyway).
//
// The server only unpacks and starts: building there took minutes on its two weak cores.
// What is built is the current commit (git archive), in a folder outside the working tree,
// so a running `next dev` keeps its .next.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const host = process.env.DEPLOY_HOST;
const dir = process.env.DEPLOY_DIR || 'projects/cityrider';
const base = (process.env.DEPLOY_BASE_PATH ?? '/cityrider').replace(/\/+$/, '');
const port = process.env.DEPLOY_PORT || '3102';
const nextPort = process.env.DEPLOY_NEXT_PORT || '3100';
if (!host) fail('DEPLOY_HOST is not set: put DEPLOY_HOST=user@host into .env.deploy');
if (base && !base.startsWith('/')) fail(`DEPLOY_BASE_PATH must start with "/": ${base}`);

function fail(message) {
  console.error(`[deploy] ${message}`);
  process.exit(1);
}
function step(message) { console.log(`[deploy] ${message}`); }
function run(command, argv, options = {}) {
  const result = spawnSync(command, argv, { cwd: repo, stdio: 'inherit', ...options });
  if (result.status !== 0) fail(`${command} ${argv.join(' ')} failed (${result.status ?? result.error})`);
}
function read(command, argv) {
  return spawnSync(command, argv, { cwd: repo, encoding: 'utf8' }).stdout.trim();
}

// 1. what goes out is a commit, and it is on GitHub first
if (read('git', ['status', '--porcelain']) && !args.has('--dirty')) fail('uncommitted changes: commit them (or pass --dirty to deploy the last commit anyway)');
const commit = read('git', ['rev-parse', '--short', 'HEAD']);
if (!args.has('--no-push')) {
  step('git push');
  run('git', ['push']);
}

// 2. the commit, unpacked outside the tree, built with the base path
const build = path.join(os.tmpdir(), 'cityrider-deploy');
step(`building ${commit} in ${build}`);
fs.rmSync(build, { recursive: true, force: true });
fs.mkdirSync(build, { recursive: true });
await pipe(
  ['git', ['archive', '--format=tar', 'HEAD', '--', '.', ':!.browser-render-check', ':!src-tauri', ':!docs/*.png'], { cwd: repo }],
  ['tar', ['-xf', '-'], { cwd: build }],
);
fs.symlinkSync(path.join(repo, 'node_modules'), path.join(build, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
run(process.execPath, [path.join(repo, 'node_modules/next/dist/bin/next'), 'build', '--webpack'], {
  cwd: build,
  env: { ...process.env, NEXT_PUBLIC_BASE_PATH: base, NODE_ENV: 'production' },
});

// 3. onto the server: the build and what the server runs from; then deploy/remote.sh there
step(`sending to ${host}:${dir}`);
const env = `CITYRIDER_BASE_PATH='${base}' CITYRIDER_PORT='${port}' CITYRIDER_NEXT_PORT='${nextPort}'`;
const remote = `set -e; mkdir -p ${dir} && cd ${dir} && rm -rf .next src server public deploy && tar -xf - && echo ${commit} > .deployed-commit && ${env} sh deploy/remote.sh`;
await pipe(
  ['tar', ['-cf', '-', '--exclude=.next/cache', '--exclude=.next/trace', '--exclude=.next/trace-build',
    '.next', 'public', 'src', 'server', 'deploy', 'package.json', 'package-lock.json', 'next.config.ts', 'tsconfig.json'], { cwd: build }],
  ['ssh', ['-o', 'BatchMode=yes', host, remote], { stdio: ['pipe', 'inherit', 'inherit'] }],
);
fs.rmSync(build, { recursive: true, force: true });
step(`${commit} is live`);

/** a | b, both to completion; fails the deploy if either does */
function pipe([aCmd, aArgs, aOpts], [bCmd, bArgs, bOpts]) {
  return new Promise((resolve) => {
    const a = spawn(aCmd, aArgs, { ...aOpts, stdio: ['ignore', 'pipe', 'inherit'] });
    const b = spawn(bCmd, bArgs, { stdio: ['pipe', 'inherit', 'inherit'], ...bOpts });
    a.stdout.pipe(b.stdin);
    let left = 2;
    const done = (name) => (code) => {
      if (code !== 0) fail(`${name} failed (${code})`);
      if (--left === 0) resolve();
    };
    a.on('close', done(aCmd));
    b.on('close', done(bCmd));
  });
}
