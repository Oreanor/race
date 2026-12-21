import assert from 'node:assert/strict';
import test from 'node:test';
import { startProfile, progressStore, profileState, flushProfile, signIn } from '../src/net/profile.ts';
import * as account from '../src/app/api/profile/route.ts';

test('a guest stays local, registration imports progress and separate devices load the same server save', async t => {
  process.env.MP_DATA_DIR = ':memory:';
  const values = new Map<string, string>([
    ['cityRider.name', 'Серёга'], ['cityRider.mech', '{"arms":2}'], ['cityRider.lang', 'ru'],
    ['cityRider.save', '{"money":120,"garage":["01"],"position":[0,1]}'],
  ]);
  let reloads = 0;
  const replace = (key: string, value: unknown) => {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : Reflect.deleteProperty(globalThis, key));
  };
  replace('window', { location: { reload() { reloads++; } } });
  replace('location', new URL('http://game.example'));
  replace('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  });
  let offline = false;
  replace('fetch', async (url: string, init: RequestInit) => {
    if (offline) throw Error('offline');
    const req = new Request(url, init);
    if (req.method === 'GET') return account.GET(req);
    if (req.method === 'POST') return account.POST(req);
    if (req.method === 'PUT') return account.PUT(req);
    return account.DELETE(req);
  });
  // Each import is a fresh page with the same browser storage.
  const page = async (id: number): Promise<typeof import('../src/net/profile.ts')> => {
    const module = await import('../src/net/profile.ts?test=' + id);
    await module.startProfile();
    return module;
  };
  await startProfile();
  const old = progressStore.getItem('cityRider.save');
  assert.ok(values.get('cityRider.guest'));
  assert.equal(await flushProfile(), true);
  assert.equal(await signIn('driver1', 'testing1234', true), undefined);
  assert.equal(reloads, 1);
  assert.equal(profileState(), 'ready');
  const first = await page(1);
  assert.equal(first.progressStore.getItem('cityRider.save'), old);
  assert.equal(first.progressStore.getItem('cityRider.name'), 'Серёга');
  assert.equal(first.progressStore.getItem('cityRider.lang'), null);
  const updated = '{"money":155,"garage":["01","02"],"position":[15,20]}';
  first.progressStore.setItem('cityRider.save', updated);
  offline = true;
  assert.equal(await first.flushProfile(), false);
  assert.equal(first.profileState(), 'offline');
  offline = false;
  assert.equal(await first.flushProfile(), true);
  assert.equal(values.get('cityRider.save'), old);
  assert.equal(await first.signOut(), true);
  assert.equal(values.has('cityRider.session'), false);
  const other = await page(2);
  assert.equal(other.progressStore.getItem('cityRider.save'), old);
  assert.equal(await other.signIn('DRIVER1', 'testing1234', false), undefined);
  const signedIn = await page(3);
  assert.equal(signedIn.progressStore.getItem('cityRider.save'), updated);
  assert.equal(signedIn.progressStore.getItem('cityRider.mech'), '{"arms":2}');
  const stale = await page(4);
  signedIn.progressStore.removeItem('cityRider.save');
  assert.equal(await signedIn.flushProfile(), true);
  stale.progressStore.setItem('cityRider.name', 'Второй');
  assert.equal(await stale.flushProfile(), false);
  assert.equal(stale.profileState(), 'conflict');
  await stale.loadRemote();
  assert.equal((await page(5)).progressStore.getItem('cityRider.save'), null);
});
