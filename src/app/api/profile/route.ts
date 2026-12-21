import { scrypt, timingSafeEqual } from 'node:crypto';
import { db, digest, json, preflight, randomKey, readBody, session, validKey } from '../../../../server/gameStore.ts';
import { validProgress } from '../../../net/profileData.ts';

export const OPTIONS = preflight;
const SESSION_MS = 90 * 86400_000;
const LIMIT = 2 * 1024 * 1024;
const invalid = () => json({ error: 'invalid' }, 400);
const unauthorized = () => json({ error: 'credentials' }, 401);

function profile(id: string) {
  const row = db().prepare('SELECT id, login, revision, progress FROM players WHERE id = ?').get(id)!;
  return { id, login: String(row.login), revision: Number(row.revision), progress: JSON.parse(String(row.progress)) };
}

async function body(request: Request, limit: number) {
  const bytes = await readBody(request, limit);
  if (!bytes) return;
  try { return JSON.parse(bytes.toString('utf8')); } catch { return; }
}

export function GET(request: Request) {
  const user = session(request);
  return user ? json(profile(user.player)) : unauthorized();
}

// Bound concurrent password work as well as guesses for a single login.
let computing = 0;
const attempts = new Map<string, { count: number; until: number }>();
async function derive(password: string, salt: string) {
  computing++;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 },
        (error, hash) => error ? reject(error) : resolve(hash));
    });
  } finally { computing--; }
}

export async function POST(request: Request) {
  const input = await body(request, LIMIT + 2048);
  if (!input || typeof input.login !== 'string' || typeof input.password !== 'string') return invalid();
  const { action, password, guest, progress } = input;
  const login = input.login.trim().normalize('NFKC');
  const normalized = login.toLowerCase();
  if (!/^[\p{L}\p{N}_.-]{3,32}$/u.test(login) || password.length < 8 || password.length > 128) return invalid();
  if (action !== 'register' && action !== 'login') return invalid();
  if (action === 'register' && (!validProgress(progress) || Buffer.byteLength(JSON.stringify(progress)) > LIMIT)) return invalid();
  const now = Date.now();
  for (const [key, entry] of attempts) if (entry.until <= now) attempts.delete(key);
  const recent = attempts.get(normalized) ?? { count: 0, until: now + 60_000 };
  if (computing >= 2 || recent.count >= 8 || attempts.size >= 1000) return json({ error: 'busy' }, 429);
  recent.count++;
  attempts.set(normalized, recent);
  const sql = db();
  const old = sql.prepare('SELECT id, salt, password FROM players WHERE normalized = ?').get(normalized);
  if (action === 'register' && old) return json({ error: 'taken' }, 409);
  const salt = String(old?.salt ?? randomKey());
  const hash = await derive(password, salt);
  const id = String(old?.id ?? randomKey());
  if (action === 'login' && (!old || !timingSafeEqual(hash, old.password as Uint8Array))) return unauthorized();
  const token = randomKey();
  sql.exec('BEGIN IMMEDIATE');
  try {
    if (action === 'register') {
      const row = sql.prepare('INSERT OR IGNORE INTO players(id,login,normalized,salt,password,progress) VALUES (?,?,?,?,?,?)')
        .run(id, login, normalized, salt, hash, JSON.stringify(progress));
      if (!row.changes) {
        sql.exec('ROLLBACK');
        return json({ error: 'taken' }, 409);
      }
      if (validKey(guest)) sql.prepare('UPDATE photos SET owner = ? WHERE owner = ?').run(id, 'guest:' + digest(guest));
    }
    sql.prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
    sql.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), id, now + SESSION_MS);
    sql.exec('COMMIT');
  } catch (error) {
    sql.exec('ROLLBACK');
    throw error;
  }
  attempts.delete(normalized);
  return json({ token, profile: profile(id) });
}

export async function PUT(request: Request) {
  const user = session(request);
  if (!user) return unauthorized();
  const input = await body(request, LIMIT + 128);
  if (!input || !Number.isSafeInteger(input.revision) || !validProgress(input.progress)) return invalid();
  const data = JSON.stringify(input.progress);
  if (Buffer.byteLength(data) > LIMIT) return invalid();
  const row = db().prepare('UPDATE players SET progress = ?, revision = revision + 1 WHERE id = ? AND revision = ?')
    .run(data, user.player, input.revision);
  if (!row.changes) {
    // The last response may have been lost on pagehide. A retry of that save is harmless.
    const current = profile(user.player);
    if (JSON.stringify(current.progress) === data) return json({ revision: current.revision });
    return json({ error: 'conflict' }, 409);
  }
  return json({ revision: input.revision + 1 });
}

export function DELETE(request: Request) {
  const user = session(request);
  if (user) db().prepare('DELETE FROM sessions WHERE token = ?').run(user.token);
  return json({});
}
