// The game may live under a path of a shared host (http://host/cityrider) instead of at the
// root. NEXT_PUBLIC_BASE_PATH ('/cityrider') sets it at build time for the browser and at
// start for server/multiplayer.ts; unset, everything stays at the root (local dev).
// Next.js prefixes its own pages and bundles (basePath in next.config.ts); our own
// absolute paths (models, textures, API calls, the multiplayer socket) go through asset().

export const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH ?? '').trim().replace(/\/+$/, '');

/** An absolute path of ours ('/models/howler.glb', '/api/places') under the base path. */
export function asset(path: string) {
  return BASE_PATH + path;
}
