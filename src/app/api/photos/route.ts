import sharp from 'sharp';
import { db, digest, headers, json, preflight, randomKey, readBody, session, validKey } from '../../../../server/gameStore.ts';
import { developPhoto, FILTERS, PHOTO_HEIGHT, PHOTO_LIMIT, PHOTO_WIDTH, type PhotoFilter } from '../../../photos.ts';

export const OPTIONS = preflight;
const invalid = () => json({ error: 'invalid' }, 400);
const missing = () => json({ error: 'missing' }, 404);
const unauthorized = () => json({ error: 'credentials' }, 401);

function ownerOf(request: Request) {
  const guest = /^Guest ([a-f0-9]{48})$/.exec(request.headers.get('authorization') ?? '');
  return guest ? 'guest:' + digest(guest[1]) : session(request)?.player;
}

function album(owner: string) {
  return db().prepare('SELECT id, slot, taken, filter FROM photos WHERE owner = ? ORDER BY slot').all(owner);
}

function jpeg(data: Uint8Array) {
  return new Response(new Uint8Array(data), { headers: {
    ...headers, 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex',
  } });
}

export function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  // This high-entropy read-only link addresses a single print, never an album or a slot.
  const share = params.get('share');
  if (share !== null) {
    if (!validKey(share)) return missing();
    const field = params.has('thumb') ? 'thumb' : 'COALESCE(print, original)';
    const row = db().prepare(`SELECT ${field} AS image FROM photos WHERE id = ?`).get(share);
    return row ? jpeg(row.image as Uint8Array) : missing();
  }
  const owner = ownerOf(request);
  if (!owner) return unauthorized();
  const id = params.get('original');
  if (id === null) return json(album(owner));
  const row = db().prepare('SELECT original FROM photos WHERE owner = ? AND id = ?').get(owner, id);
  return row ? jpeg(row.original as Uint8Array) : missing();
}

const quality = { quality: 95, chromaSubsampling: '4:4:4' };
const thumbnail = (bytes: Uint8Array) => sharp(bytes).resize(640, 360).jpeg({ quality: 86 }).toBuffer();
const conflict = (owner: string) => json({ photos: album(owner) }, 409);

export async function POST(request: Request) {
  const owner = ownerOf(request);
  if (!owner) return unauthorized();
  const replace = new URL(request.url).searchParams.get('replace');
  if (replace !== null && !validKey(replace)) return invalid();
  if (request.headers.get('content-type') !== 'image/jpeg') return invalid();
  if (!replace && album(owner).length >= PHOTO_LIMIT) return conflict(owner);
  const bytes = await readBody(request, 5 * 1024 * 1024);
  if (!bytes) return json({ error: 'size' }, 413);
  let original: Buffer;
  try {
    if (bytes[0] !== 255 || bytes[1] !== 216) return invalid();
    const image = sharp(bytes, { limitInputPixels: PHOTO_WIDTH * PHOTO_HEIGHT, failOn: 'warning' });
    const meta = await image.metadata();
    if (meta.format !== 'jpeg' || meta.width !== PHOTO_WIDTH || meta.height !== PHOTO_HEIGHT) return invalid();
    // Fully decode and strip metadata before serving any uploaded bytes publicly.
    original = await image.jpeg(quality).toBuffer();
  } catch { return invalid(); }
  const thumb = await thumbnail(original);
  const id = randomKey(), taken = Date.now();
  // One atomic statement, including the slot decision. A stale selection never replaces
  // a different frame that has just been put in its place from another computer.
  const result = replace
    ? db().prepare(`UPDATE photos SET id=?, taken=?, filter='original', original=?, print=NULL, thumb=?
        WHERE owner=? AND id=? RETURNING slot`).get(id, taken, original, thumb, owner, replace)
    : db().prepare(`WITH RECURSIVE slots(slot) AS (
        SELECT 1 UNION ALL SELECT slot+1 FROM slots WHERE slot < ?
      ) INSERT INTO photos(owner,slot,id,taken,original,thumb)
        SELECT ?, slot, ?, ?, ?, ? FROM slots
        WHERE slot NOT IN (SELECT slot FROM photos WHERE owner=?)
        ORDER BY slot LIMIT 1 RETURNING slot`).get(PHOTO_LIMIT, owner, id, taken, original, thumb, owner);
  return result ? json({ id, slot: result.slot, taken, filter: 'original' }, 201) : conflict(owner);
}

export async function PATCH(request: Request) {
  const owner = ownerOf(request);
  if (!owner) return unauthorized();
  const params = new URL(request.url).searchParams;
  const id = params.get('id'), filter = params.get('filter') as PhotoFilter;
  if (!validKey(id) || !FILTERS.includes(filter)) return invalid();
  const row = db().prepare('SELECT original FROM photos WHERE owner=? AND id=?').get(owner, id);
  if (!row) return missing();
  const original = row.original as Uint8Array;
  let print = null;
  if (filter !== 'original') {
    const { data, info } = await sharp(original).toColourspace('srgb').ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    developPhoto(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), filter);
    print = await sharp(data, { raw: info }).jpeg(quality).toBuffer();
  }
  const thumb = await thumbnail(print ?? original);
  const result = db().prepare('UPDATE photos SET filter=?, print=?, thumb=? WHERE owner=? AND id=?')
    .run(filter, print, thumb, owner, id);
  return result.changes ? json({ filter }) : missing();
}

export function DELETE(request: Request) {
  const owner = ownerOf(request);
  if (!owner) return unauthorized();
  const id = new URL(request.url).searchParams.get('id');
  if (!validKey(id)) return invalid();
  const result = db().prepare('DELETE FROM photos WHERE owner=? AND id=?').run(owner, id);
  return result.changes ? json(album(owner)) : missing();
}
