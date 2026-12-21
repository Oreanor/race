// Tauri only needs the game. Stage it without development stands or server routes.
// Never rename files under src or let Next's static export clear the artist's out/ folder.
import { cp, lstat, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import nextEnv from '@next/env';

const root = fileURLToPath(new URL('../', import.meta.url));
const stage = path.join(root, '.desktop-build');
nextEnv.loadEnvConfig(root, false);
await mkdir(stage, { recursive: true });
if ((await lstat(stage)).isSymbolicLink()) throw new Error('Expected a local .desktop-build directory');
for (const name of ['src', 'public', 'package.json', 'tsconfig.json', 'next.config.ts', 'postcss.config.mjs']) {
  const target = path.join(stage, name);
  if (name === 'src' || name === 'public') await rm(target, { recursive: true, force: true });
  await cp(path.join(root, name), target, {
    recursive: true,
    // Wheel fitting is shared with the editor, only its route is development-only.
    filter: (file) => {
      const [dir, child] = path.relative(path.join(root, 'src', 'app'), file).split(path.sep);
      if (dir === 'wheels') return child !== 'page.tsx';
      return !dir || dir === '..' || /\.(tsx|css|svg)$/.test(dir);
    },
  });
}
execFileSync(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'build', '--webpack'], {
  cwd: stage, stdio: 'inherit', env: { ...process.env, TAURI: '1', NEXT_TELEMETRY_DISABLED: '1' },
});
