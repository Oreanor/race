import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const storage = new Map();
const album = new Map();
const writes = [];
const { writeCarPaint, writeCarStance, writeCarDecals, writeCarInsignia, writeCarPose } = await import('../src/game/save.ts');
const { default: config } = await import('../next.config.ts');
const versions = config.env.NEXT_PUBLIC_CARD_MODELS;
const prior = process.env.NEXT_PUBLIC_CARD_MODELS;
process.env.NEXT_PUBLIC_CARD_MODELS = versions;
const { savedSticker, picture, keepPicture, stickerKey, clearPictures, warmPictures } = await import('../src/components/album/stickerCache.ts');
if (prior == null) delete process.env.NEXT_PUBLIC_CARD_MODELS;
else process.env.NEXT_PUBLIC_CARD_MODELS = prior;
const { COPTER_CUT, TANK_CUT } = await import('../src/rendering/mech/walkerParts.ts');

test.before(() => {
  globalThis.localStorage = { getItem: id => storage.get(id) ?? null, setItem: (id, value) => storage.set(id, value), removeItem: id => storage.delete(id) };
  globalThis.indexedDB = { open() {
    const request = { result: { transaction() {
      const tx = { objectStore: () => ({
        clear() { album.clear(); queueMicrotask(() => tx.oncomplete()); },
        put(photo, id) { writes.push(id); album.set(id, photo); },
        get(id) {
          const read = { result: album.get(id) };
          queueMicrotask(() => read.onsuccess());
          return read;
        },
      }) };
      return tx;
    } } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
});

test.after(() => { delete globalThis.localStorage; delete globalThis.indexedDB; });
const tick = () => new Promise(resolve => setImmediate(resolve));
const shot = () => Promise.resolve(new Blob(['picture']));

test('garage warms only missing photos, one per idle callback, and stops on page change', async t => {
  const idle = new Map();
  globalThis.requestIdleCallback = fn => { idle.set(fn, fn); return fn; };
  globalThis.cancelIdleCallback = fn => idle.delete(fn);
  t.after(() => { delete globalThis.requestIdleCallback; delete globalThis.cancelIdleCallback; });
  const advance = () => {
    const [fn] = idle.keys();
    idle.delete(fn);
    return fn();
  };
  await clearPictures();
  album.set('15', { key: stickerKey('15'), blob: await shot() });
  const calls = [];
  const stop = warmPictures(['15', '21', '24'].map(id => ({ id })), async ({ id }) => {
    calls.push(id);
    return picture(id, shot, true);
  }, () => calls.push('close'));
  await advance();
  assert.deepEqual(calls, []);
  await advance();
  assert.deepEqual(calls, ['21']);
  const reading = advance();
  stop();
  await reading;
  assert.deepEqual(calls, ['21', 'close']);
  assert.equal(idle.size, 0);
  await clearPictures();
});

test('an album entry includes the content version of its own close-up model', () => {
  const models = JSON.parse(versions);
  const key = JSON.parse(stickerKey('15'));
  assert.match(models['/models/vw-bug.glb'], /^[0-9a-f]{16}$/);
  assert.equal(key[1], models['/models/vw-bug.glb']);
  assert.notEqual(key[1], JSON.parse(stickerKey('25'))[1]);
});

test('the Hunter and tracked tank photos follow their respective sculpture revisions', () => {
  for (const [id, name, revision] of [['40', 'copter', COPTER_CUT], ['34', 'tank', TANK_CUT]]) {
    const file = readFileSync(new URL(`../public/models/mech/${name}.glb`, import.meta.url));
    const { asset } = JSON.parse(file.toString('utf8', 20, 20 + file.readUInt32LE(12)));
    assert.equal(asset.extras.cut, `${name} cut ${revision}`);
    assert.equal(JSON.parse(stickerKey(id))[0], `night-${name}-${revision}`);
  }
});

test('the album replaces a saved dragon photo from before the standing pose', async () => {
  const { DRAGON_ID } = await import('../src/game/mech/MechSpec.ts');
  const old = JSON.parse(stickerKey(DRAGON_ID));
  old[0] = 1;
  album.set(DRAGON_ID, { key: JSON.stringify(old), blob: await shot() });
  assert.equal(await savedSticker(DRAGON_ID), undefined);
  album.delete(DRAGON_ID);
});

test('a stolen vehicle is only filed once it joins the garage and reuses its reward picture', async () => {
  const preview = await picture('15', shot, false);
  assert.equal(await savedSticker('15', false), preview);
  await tick();
  assert.equal(album.has('15'), false);
  const duplicate = () => assert.fail('unexpected second shot');
  assert.equal(await picture('15', duplicate, true), preview);
  assert.equal(await picture('15', duplicate, true), preview);
  await tick();
  assert.deepEqual(writes.filter(id => id === '15'), ['15']);
  assert.equal(await savedSticker('15'), preview);
});

test('an earlier slow encoding cannot replace a later photograph of that car', async () => {
  let finish;
  const old = keepPicture('24', new Promise(resolve => { finish = resolve; }), true);
  writeCarPaint('24', '#11ccdd');
  const fresh = await keepPicture('24', shot(), true);
  finish(new Blob(['obsolete']));
  await old;
  await tick();
  assert.equal(await savedSticker('24'), fresh);
  assert.equal(await album.get('24').blob.text(), 'picture');
  assert.deepEqual(writes.filter(id => id === '24'), ['24']);
});

test('a previous session supplies a photograph without another render, until a visible setting changes', async () => {
  const id = '37';
  album.set(id, { key: stickerKey(id), blob: await shot() });
  assert.ok(await savedSticker(id));
  assert.equal(await savedSticker('21'), undefined);
  const other = stickerKey('21');
  const pose = { turn: 1, elevation: 0.1, zoom: 1, view: { x: 0, y: 0, w: 1, h: 1 } };
  for (const change of [
    () => writeCarPose(id, pose),
    () => writeCarPose(id, { ...pose, sceneTurn: 1.25 }),
    () => writeCarPose(id, { ...pose, sceneTurn: 1.25, pan: { x: 0.2, y: -0.3 } }),
    () => writeCarPaint(id, '#009900'),
    () => writeCarPaint(id + '/under', '#eeeeee'),
    () => writeCarPaint(id + '/stripe', '#aacc22'),
    () => writeCarStance(id, { ride: 0.02, track: 0, tint: 'ink' }),
    () => writeCarDecals(id, true),
    () => writeCarInsignia(id, 'flag'),
  ]) {
    const previous = stickerKey(id);
    change();
    assert.notEqual(stickerKey(id), previous);
    assert.equal(stickerKey('21'), other);
  }
  assert.equal(await savedSticker(id), undefined);
});

test('reset empties both caches and a late encoding cannot restore an old photo', async () => {
  let finish;
  const pending = keepPicture('24', new Promise(resolve => { finish = resolve; }), true);
  await keepPicture('15', shot(), true);
  await tick();
  assert.ok(album.has('15'));
  await clearPictures();
  finish(new Blob(['old run']));
  await pending;
  await tick();
  assert.equal(album.size, 0);
  assert.equal(await savedSticker('15'), undefined);
  assert.equal(await savedSticker('24'), undefined);
});
