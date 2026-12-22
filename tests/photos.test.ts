import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import * as account from '../src/app/api/profile/route.ts';
import * as photos from '../src/app/api/photos/route.ts';
import { developPhoto, PHOTO_LIMIT } from '../src/photos.ts';
import { randomKey } from '../server/gameStore.ts';

process.env.MP_DATA_DIR = ':memory:';

function request(method: string, auth = '', query = '', data?: object | Blob) {
  return new Request('http://localhost/api/test' + query, {
    method, headers: { authorization: auth },
    body: data instanceof Blob ? data : data ? JSON.stringify(data) : undefined,
  });
}

async function frame(width = 1920) {
  const img = await sharp({ create: { width, height: 1080, channels: 3, background: '#7b3626' } }).jpeg().toBuffer();
  return new Blob([new Uint8Array(img)], { type: 'image/jpeg' });
}

test('original, neutral monochrome, sepia and faded colour prints', () => {
  const input = new Uint8ClampedArray([40, 100, 160, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
  const mono = input.slice(), sepia = input.slice(), film = input.slice();
  developPhoto(mono, 'mono');
  assert.equal(mono[0], mono[1]);
  assert.equal(mono[1], mono[2]);
  developPhoto(sepia, 'sepia');
  assert.ok(sepia[0] > sepia[1] && sepia[1] > sepia[2]);
  developPhoto(film, 'film');
  assert.ok(film[4] > 10 && film[6] > film[4] && film[8] > film[10] && film[2] > film[1]);
  const again = input.slice();
  developPhoto(again, 'film');
  assert.deepEqual(again, film);
  developPhoto(again, 'original');
  assert.deepEqual(again, film);
});

test('registration takes guest photos, devices share progress, stale writes and leaked read links cannot edit', async () => {
  const guest = randomKey(), auth = 'Guest ' + guest;
  assert.equal(photos.GET(request('GET')).status, 401);
  assert.equal((await photos.POST(request('POST', auth, '', await frame(320)))).status, 400);
  assert.equal((await photos.POST(request('POST', auth, '', new Blob(['bad'], { type: 'image/jpeg' })))).status, 400);
  const added = await photos.POST(request('POST', auth, '', await frame()));
  assert.equal(added.status, 201);
  const photo = await added.json();
  const credentials = { login: 'Шофёр', password: 'testing1234' };
  const progress = { 'cityRider.save': '{"money":50}', 'cityRider.paint': '{"01":"#123456"}' };
  const signup = { ...credentials, guest, progress, action: 'register' };
  const newAccount = await account.POST(request('POST', '', '', signup));
  assert.equal(newAccount.status, 200);
  const first = 'Bearer ' + (await newAccount.json()).token;
  assert.equal((await account.POST(request('POST', '', '', { ...signup, login: 'шофёр' }))).status, 409);
  assert.equal((await account.POST(request('POST', '', '', { ...credentials, action: 'login', password: 'wrong-password' }))).status, 401);
  const login = await account.POST(request('POST', '', '', { ...credentials, action: 'login' }));
  const second = 'Bearer ' + (await login.json()).token;
  assert.notEqual(first, second);
  assert.deepEqual((await account.GET(request('GET', second)).json()).progress, progress);
  const changed = { ...progress, 'cityRider.save': '{"money":60}' };
  assert.equal((await account.PUT(request('PUT', first, '', { revision: 0, progress: changed }))).status, 200);
  assert.equal((await account.PUT(request('PUT', second, '', { revision: 0, progress }))).status, 409);
  assert.deepEqual((await account.GET(request('GET', second)).json()).progress, changed);
  assert.deepEqual(await photos.GET(request('GET', auth)).json(), []);
  assert.deepEqual(await photos.GET(request('GET', second)).json(), [photo]);
  const get = (user = '') => photos.GET(request('GET', user, user ? '?original=' + photo.id : '?share=' + photo.id));
  const edit = (user: string, filter: string) => photos.PATCH(request('PATCH', user, '?id=' + photo.id + '&filter=' + filter));
  assert.equal(get(auth).status, 404);
  assert.equal((await edit(auth, 'film')).status, 404);
  assert.equal((await edit(first, 'bad')).status, 400);
  const original = Buffer.from(await get().arrayBuffer());
  const info = await sharp(original).metadata();
  assert.equal(info.width, 1920);
  assert.equal(info.height, 1080);
  for (const f of ['film', 'mono', 'sepia', 'original']) {
    assert.equal((await edit(first, f)).status, 200);
    assert.equal((await photos.GET(request('GET', second)).json())[0].filter, f);
    assert.ok(original.equals(Buffer.from(await get(second).arrayBuffer())));
    assert.equal(original.equals(Buffer.from(await get().arrayBuffer())), f === 'original');
  }
  account.DELETE(request('DELETE', first));
  assert.equal(account.GET(request('GET', first)).status, 401);
  assert.equal(account.GET(request('GET', second)).status, 200);
  assert.equal(photos.DELETE(request('DELETE', auth, '?id=' + photo.id)).status, 404);
  assert.equal(photos.DELETE(request('DELETE', first, '?id=' + photo.id)).status, 401);
  assert.deepEqual(await photos.DELETE(request('DELETE', second, '?id=' + photo.id)).json(), []);
  assert.equal(get().status, 404);
});

test('two simultaneous last shots cannot overfill an album, only an explicit current selection can replace a shot', async () => {
  const auth = 'Guest ' + randomKey(), jpeg = await frame();
  const add = (replace = '', key = auth) => photos.POST(request('POST', key, replace ? '?replace=' + replace : '', jpeg));
  for (let i = 1; i < PHOTO_LIMIT; i++) assert.equal((await (await add()).json()).slot, i);
  const last = await Promise.all([add(), add()]);
  assert.deepEqual(last.map(r => r.status).sort(), [201, 409]);
  const full = await add();
  assert.equal(full.status, 409);
  const { photos: list } = await full.json();
  assert.equal(list.length, 36);
  const old = list[4];
  assert.equal((await add(old.id, 'Guest ' + randomKey())).status, 409);
  const replaced = await add(old.id);
  assert.equal((await replaced.json()).slot, 5);
  assert.equal(photos.GET(request('GET', '', '?share=' + old.id)).status, 404);
  assert.equal((await add(old.id)).status, 409);
  const after = await photos.GET(request('GET', auth)).json();
  assert.equal(after.length, list.length);
  assert.notEqual(after[4].id, old.id);
  assert.deepEqual(after.slice(5), list.slice(5));
});

test('only the owner can delete a photo, and simultaneous new shots reuse free slots', async () => {
  const auth = 'Guest ' + randomKey(), jpeg = await frame();
  const add = () => photos.POST(request('POST', auth, '', jpeg));
  const first = await (await add()).json();
  const middle = await (await add()).json();
  const last = await (await add()).json();
  const remove = (id: string, key = auth) => photos.DELETE(request('DELETE', key, '?id=' + id));
  assert.equal(remove(middle.id, '').status, 401);
  assert.equal(remove('bad').status, 400);
  assert.equal(remove(middle.id, 'Guest ' + randomKey()).status, 404);
  assert.equal((await photos.PATCH(request('PATCH', auth, '?id=' + middle.id + '&filter=mono'))).status, 200);
  const deleted = remove(middle.id);
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), [first, last]);
  assert.equal(photos.GET(request('GET', '', '?share=' + middle.id)).status, 404);
  assert.equal(photos.GET(request('GET', '', '?share=' + middle.id + '&thumb=1')).status, 404);
  assert.equal(photos.GET(request('GET', auth, '?original=' + middle.id)).status, 404);
  const added = await Promise.all([add(), add()]);
  assert.deepEqual(added.map(r => r.status), [201, 201]);
  const slots = (await Promise.all(added.map(r => r.json()))).map(p => p.slot).sort();
  assert.deepEqual(slots, [2, 4]);
  assert.equal(remove(middle.id).status, 404);
  assert.equal((await photos.GET(request('GET', auth)).json()).length, 4);
});
