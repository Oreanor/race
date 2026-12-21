import type { NextConfig } from 'next';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const tauri = Boolean(process.env.TAURI || process.env.TAURI_ENV_PLATFORM);
const isProd = process.env.NODE_ENV === 'production';
const internalHost = process.env.TAURI_DEV_HOST || 'localhost';

// Album cards show the close-up model. Keep a photo across releases unless
// that vehicle changed. Only the short public content IDs go into the bundle.
const models = path.join(process.cwd(), 'public', 'models');
const cardModels = Object.fromEntries(readdirSync(models).filter(file => file.endsWith('.glb')).map(file => [
  '/models/' + file,
  createHash('sha256').update(readFileSync(path.join(models, file))).digest('hex').slice(0, 16),
]));

const config: NextConfig = {
  env: { NEXT_PUBLIC_CARD_MODELS: JSON.stringify(cardModels) },
  // Avoid reusing a dev cache that Windows may still have memory-mapped after a restart.
  experimental: { turbopackFileSystemCacheForDev: false },
  // the game under a path of a shared host (src/config/basePath.ts); unset: at the root
  ...(process.env.NEXT_PUBLIC_BASE_PATH ? { basePath: process.env.NEXT_PUBLIC_BASE_PATH.replace(/\/+$/, '') } : {}),
  // the dev server opened through a tunnel to server/multiplayer.ts (docs/multiplayer.md)
  allowedDevOrigins: ['*.trycloudflare.com', '*.ngrok-free.app', '*.ngrok.app', '*.ngrok.io', '*.loca.lt'],
  ...(tauri
    ? {
        // Tauri embeds a static site; no Node server in the desktop binary
        output: 'export' as const,
        images: { unoptimized: true },
        // dev: assets resolve through the Next server; prod: relative paths inside the bundle
        assetPrefix: isProd ? undefined : `http://${internalHost}:3000`,
      }
    : {}),
};

export default config;
