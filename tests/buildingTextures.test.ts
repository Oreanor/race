import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PAINTED_SKINS, SKIN_DATA } from '../src/world3d/buildings/skins.ts';
import { makeBuildingTextures, type TextureLoad } from '../src/world3d/map/buildingAtlas.ts';
import { baseUniforms } from '../src/world3d/map/shaders/uniforms.ts';

const FILES = ['building-mat-a', 'building-mat-b', 'building-mat-c', 'building-openings'];

test('all facade palettes are ready before the first skin switch, including airport glass', () => {
  const u = baseUniforms('#ffffff');
  assert.equal(u.uSkin.value, 0);
  assert.equal(u.uSkinWall.value.length, 15);
  assert.equal(u.uSkinRoof.value.length, 15);
  assert.equal(u.uSkinColors.value.length, 72);
  for (const id of PAINTED_SKINS) {
    const skin = SKIN_DATA[id], bank = skin.index - 1;
    for (const [tones, packed] of [[skin.wall, u.uSkinWall.value], [skin.roof, u.uSkinRoof.value]] as const) {
      const total = tones.reduce((sum, [, w]) => sum + w, 0);
      let weight = 0;
      for (const [i, [hex, w]] of tones.entries()) {
        weight += w;
        const tone = packed[bank * 5 + i];
        assert.deepEqual(tone.toArray(), [...new THREE.Color(hex).toArray(), weight / total]);
      }
    }
    assert.deepEqual(u.uSkinColors.value[bank * 24 + 4].toArray(), new THREE.Color(skin.glass[0]).toArray());
    assert.equal(u.uSkinOpt.value[bank].y, skin.accentChance);
    assert.equal(u.uSkinRoofRange.value.getComponent(bank), skin.roofRange);
  }
});

/** A loader that holds each request until the test settles it, and counts them. */
function heldLoader() {
  const waiting = new Map<string, { ok: () => void; fail: () => void }>();
  const requests: string[] = [];
  const load: TextureLoad = (url, onLoad, onError) => {
    const name = FILES.find((f) => url.includes(f))!;
    requests.push(name);
    waiting.set(name, { ok: onLoad, fail: onError });
    return new THREE.Texture();
  };
  const settle = (name: string, ok: boolean) => { const w = waiting.get(name)!; waiting.delete(name); if (ok) w.ok(); else w.fail(); };
  return { load, requests, settle };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

test('filtering follows quality switches before and after the atlas loads without refetching', async () => {
  const loader = heldLoader();
  const set = makeBuildingTextures(loader.load, () => true);
  set.setAnisotropy(16);
  const done = set.loaded();
  const { uMatA, uMatB, uMatC, uOpenings } = set.facade;
  const textures = [uMatA, uMatB, uMatC, uOpenings].map(u => u.value!);
  assert.ok(textures.every(t => t.anisotropy === 16));
  for (const name of FILES) loader.settle(name, true);
  await done;
  for (const texture of textures) texture.image = { width: 4, height: 4 };
  set.setAnisotropy(4);
  const updates = textures.map(t => t.version);
  assert.ok(textures.every(t => t.anisotropy === 4 && t.version > 0));
  set.setAnisotropy(4);
  assert.deepEqual(textures.map(t => t.version), updates);
  assert.equal(loader.requests.length, 4);
});

for (const order of [FILES, [...FILES].reverse()]) {
  test(`all four in (${order[0]} first): both switches on, one signal, no polling`, async () => {
    const loader = heldLoader();
    const warnings: string[] = [];
    const set = makeBuildingTextures(loader.load, () => true, (m) => warnings.push(m));
    const uniforms = set.loadFacade();
    set.loadFacade();
    set.loadAtlas();
    assert.equal(loader.requests.length, 4, 'each file asked for once');
    let settled = false;
    const done = set.loaded().then((r) => { settled = true; return r; });
    for (const name of order.slice(0, 3)) loader.settle(name, true);
    await tick();
    assert.equal(settled, false);
    assert.equal(uniforms.uTexOn.value, 0);
    loader.settle(order[3], true);
    assert.deepEqual(await done, { ok: true });
    assert.equal(set.atlas.uAtlasOn.value, 1);
    assert.equal(uniforms.uTexOn.value, 1);
    assert.deepEqual(warnings, []);
    // once in, a retry asks for nothing
    set.retry();
    set.loadFacade();
    assert.equal(loader.requests.length, 4);
  });
}

for (const blocked of FILES) {
  test(`${blocked} blocked: procedural walls, said once, no rejection, a retry asks for it alone`, async () => {
    const loader = heldLoader();
    const warnings: string[] = [];
    const set = makeBuildingTextures(loader.load, () => true, (m) => warnings.push(m));
    const uniforms = set.loadFacade();
    const done = set.loaded();
    for (const name of FILES) loader.settle(name, name !== blocked);
    const result = await done;
    assert.equal(result.ok, false);
    assert.deepEqual(!result.ok && result.failed.map((f) => FILES.find((n) => f.includes(n))), [blocked]);
    assert.equal(uniforms.uTexOn.value, 0, 'no half-textured facades');
    const atlasBlocked = blocked !== 'building-openings';
    assert.equal(set.atlas.uAtlasOn.value, atlasBlocked ? 0 : 1);
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes(blocked));
    // the failed texture is let go; the others are kept
    const failedUniform = { 'building-mat-a': uniforms.uMatA, 'building-mat-b': uniforms.uMatB, 'building-mat-c': uniforms.uMatC, 'building-openings': uniforms.uOpenings }[blocked]!;
    assert.equal(failedUniform.value, null);
    // no new request until the next map asks for one
    set.loadFacade();
    assert.equal(loader.requests.length, 4);
    set.retry();
    set.loadFacade();
    set.loadFacade();
    assert.deepEqual(loader.requests.slice(4), [blocked], 'only what failed, once');
    const again = set.loaded();
    loader.settle(blocked, true);
    assert.deepEqual(await again, { ok: true });
    assert.equal(uniforms.uTexOn.value, 1);
    assert.equal(set.atlas.uAtlasOn.value, 1);
  });
}

test('on the server nothing is loaded', async () => {
  const loader = heldLoader();
  const set = makeBuildingTextures(loader.load, () => false);
  set.loadFacade();
  assert.equal(loader.requests.length, 0);
  assert.deepEqual(await set.loaded(), { ok: false, failed: [] });
});

test('a loader that fails at once still lets the texture go', async () => {
  const set = makeBuildingTextures((_url, _ok, fail) => { fail(); return new THREE.Texture(); }, () => true, () => {});
  const uniforms = set.loadFacade();
  const result = await set.loaded();
  assert.equal(result.ok, false);
  assert.equal(uniforms.uOpenings.value, null);
  assert.equal(uniforms.uMatA.value, null);
});
