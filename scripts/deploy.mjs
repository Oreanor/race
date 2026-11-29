// Build the committed game on this computer, then activate it on the Linux server.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const host = process.env.DEPLOY_HOST;
const dir = process.env.DEPLOY_DIR || 'projects/cityrider';
const base = (process.env.DEPLOY_BASE_PATH ?? '/cityrider').replace(/\/+$/, '');
const port = process.env.DEPLOY_PORT || '3102';

function step(message) { console.log(`[deploy] ${message}`); }

function run(command, argv, options = {}) {
  const result = spawnSync(command, argv, { cwd: repo, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed (${result.status ?? result.signal})`);
  return result.stdout;
}

function read(command, argv) {
  return run(command, argv, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

function quote(value) {
  return "'" + value.replaceAll("'", "'\"'\"'") + "'";
}

function completed(child, command) {
  return new Promise(resolve => {
    child.on('error', resolve);
    child.on('close', (code, signal) => resolve(code === 0 ? null : new Error(`${command} failed (${code ?? signal})`)));
  });
}

async function pipe([aCmd, aArgs, aDir], [bCmd, bArgs, bDir], capture = false) {
  const a = spawn(aCmd, aArgs, { cwd: aDir, stdio: ['ignore', 'pipe', 'inherit'] });
  const b = spawn(bCmd, bArgs, { cwd: bDir, stdio: ['pipe', capture ? 'pipe' : 'inherit', 'inherit'] });
  let output = '';
  if (capture) b.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
  const [aError, bError, connection] = await Promise.all([
    completed(a, aCmd), completed(b, bCmd), pipeline(a.stdout, b.stdin).catch(error => error),
  ]);
  if (aError || bError || connection) throw bError || aError || connection;
  return output.trim();
}

async function deploy() {
  if (!host || host.startsWith('-')) throw new Error('set DEPLOY_HOST=user@host in .env.deploy');
  if (path.posix.isAbsolute(dir) || dir.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error('DEPLOY_DIR must be a path relative to the server home directory');
  }
  if (base && !base.startsWith('/')) throw new Error('DEPLOY_BASE_PATH must start with "/"');
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error('invalid DEPLOY_PORT');
  if (read('git', ['status', '--porcelain']) && !args.has('--dirty')) {
    throw new Error('uncommitted changes: commit them (or pass --dirty to deploy the last commit anyway)');
  }
  const commit = read('git', ['rev-parse', 'HEAD']);
  if (!args.has('--no-push')) run('git', ['push']);

  const build = fs.mkdtempSync(path.join(os.tmpdir(), 'cityrider-deploy-'));
  try {
    step(`building ${commit.slice(0, 7)} in ${build}`);
    await pipe(
      ['git', ['archive', '--format=tar', commit, '--', '.', ':!.browser-render-check', ':!src-tauri', ':!docs/*.png'], repo],
      ['tar', ['-xf', '-'], build],
    );
    fs.symlinkSync(path.join(repo, 'node_modules'), path.join(build, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    run(process.execPath, [path.join(repo, 'node_modules/next/dist/bin/next'), 'build', '--webpack'], {
      cwd: build,
      env: { ...process.env, NEXT_PUBLIC_BASE_PATH: base, NODE_ENV: 'production' },
    });

    // The current deployment helper can publish an older app commit with --dirty.
    fs.mkdirSync(path.join(build, 'deploy'), { recursive: true });
    const helper = fs.readFileSync(path.join(repo, 'deploy', 'remote.sh'), 'utf8');
    fs.writeFileSync(path.join(build, 'deploy', 'remote.sh'), helper.replaceAll('\r\n', '\n'));
    fs.writeFileSync(path.join(build, '.deployed-commit'), `${commit}\n`);
    const live = `"$HOME"/${quote(dir)}`;
    const upload = `set -eu; umask 077; live=${live}; test -d "$live"; ` +
      'stage=$(mktemp -d "${live%/*}/.city-rider-deploy.XXXXXXXX"); ' +
      'trap \'rm -rf -- "$stage"\' EXIT; mkdir "$stage/release"; ' +
      'tar -xf - -C "$stage/release"; printf "%s\\n" "$stage"; trap - EXIT';
    const ssh = ['-o', 'BatchMode=yes', host];
    step(`uploading to ${host}:${dir}`);
    const stage = await pipe(
      ['tar', ['-cf', '-', '--exclude=.next/cache', '--exclude=.next/trace', '--exclude=.next/trace-build',
        '.next', 'public', 'src', 'server', 'deploy/remote.sh', 'package.json', 'package-lock.json',
        'next.config.ts', 'tsconfig.json', '.deployed-commit'], build],
      ['ssh', [...ssh, `bash -c ${quote(upload)}`], repo],
      true,
    );
    if (!/^\/[^\r\n]+\/\.city-rider-deploy\.[a-zA-Z0-9]{8}$/.test(stage)) throw new Error('invalid staging path returned by SSH');
    const activate = `bash ${quote(`${stage}/release/deploy/remote.sh`)} ${live} ${quote(stage)} ${quote(base)} ${quote(port)}`;
    // The archive travels without a TTY. Activation has a TTY for sudo on the server.
    run('ssh', ['-tt', ...ssh, activate]);
    step(`${commit.slice(0, 7)} is live`);
  } finally {
    fs.rmSync(build, { recursive: true, force: true });
  }
}

try {
  await deploy();
} catch (error) {
  console.error(`[deploy] ${error.message}`);
  process.exitCode = 1;
}