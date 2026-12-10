// The wheel editor (/wheels) saves a car's edit here, into public/models/wheels/<model>.json,
// to be committed with the rest. Only the dev server writes files: anywhere else this is 404.

import { mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const MODEL = /^[a-z0-9][a-z0-9-]{0,60}$/;

export async function POST(request: Request) {
  if (process.env.NODE_ENV !== 'development') return new Response('not found', { status: 404 });
  let body: { model?: unknown; file?: unknown };
  try { body = await request.json(); } catch { return new Response('bad json', { status: 400 }); }
  if (typeof body.model !== 'string' || !MODEL.test(body.model)) return new Response('bad model name', { status: 400 });
  if (!body.file || typeof body.file !== 'object') return new Response('no file', { status: 400 });
  const folder = path.join(process.cwd(), 'public', 'models', 'wheels');
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, `${body.model}.json`), `${JSON.stringify(body.file)}\n`);
  // the game asks only for the cars listed here
  const saved = (await readdir(folder)).filter(name => name.endsWith('.json') && name !== 'index.json').map(name => name.slice(0, -5)).sort();
  await writeFile(path.join(folder, 'index.json'), `${JSON.stringify(saved)}\n`);
  return Response.json({ ok: true });
}
