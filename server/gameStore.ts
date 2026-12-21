import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PHOTO_LIMIT } from '../src/photos.ts';

// Next and the relay run from the deployment directory. data/ survives releases.
let connection: DatabaseSync | undefined;
export function db() {
  if (connection) return connection;
  const dir = process.env.MP_DATA_DIR ?? join(process.cwd(), 'data');
  if (dir !== ':memory:') mkdirSync(dir, { recursive: true });
  const sql = new DatabaseSync(dir === ':memory:' ? dir : join(dir, 'players.sqlite'));
  sql.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY, login TEXT NOT NULL, normalized TEXT UNIQUE NOT NULL,
      salt TEXT NOT NULL, password BLOB NOT NULL, progress TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY, player TEXT NOT NULL REFERENCES players(id), expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS photos (
      owner TEXT NOT NULL, slot INTEGER NOT NULL CHECK (slot BETWEEN 1 AND ${PHOTO_LIMIT}),
      id TEXT NOT NULL UNIQUE, taken INTEGER NOT NULL, filter TEXT NOT NULL DEFAULT 'original',
      original BLOB NOT NULL, print BLOB, thumb BLOB NOT NULL, PRIMARY KEY (owner, slot)
    );
  `);
  connection = sql;
  return sql;
}

export const randomKey = () => randomBytes(24).toString('hex');
export const digest = (key: string) => createHash('sha256').update(key).digest('hex');
export const validKey = (key: unknown): key is string => typeof key === 'string' && /^[a-f0-9]{48}$/.test(key);

export function session(request: Request) {
  const match = /^Bearer ([a-f0-9]{48})$/.exec(request.headers.get('authorization') ?? '');
  if (!match) return;
  const token = digest(match[1]);
  const row = db().prepare('SELECT player FROM sessions WHERE token = ? AND expires > ?').get(token, Date.now());
  if (row) return { token, player: String(row.player) };
}

// The native desktop build has a static origin and calls the same API as the web game.
// No ambient cookies: the secret is presented explicitly with every private request.
export const headers = { 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' };
export function preflight() {
  return new Response(null, { status: 204, headers: {
    ...headers, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  } });
}
export function json(data: unknown, status = 200) {
  return Response.json(data, { headers, status });
}

// Bound chunked bodies too, before allocating a large buffer or invoking a decoder.
export async function readBody(request: Request, limit: number) {
  if (!request.body || Number(request.headers.get('content-length')) > limit) return;
  const stream = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await stream.read();
    if (done) return Buffer.concat(chunks, size);
    if ((size += value.byteLength) > limit) {
      await stream.cancel();
      return;
    }
    chunks.push(value);
  }
}
