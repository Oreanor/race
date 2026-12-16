import { test } from 'node:test';
import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import { BASE_PATH, asset } from '../src/config/basePath.ts';
import { COMIC_STILLS, LOADING_PICTURES, nextLoadingPicture } from '../src/config/loadingPictures.ts';

test('loading includes all six comic chapters and all six scenes with the boy', async () => {
  const series = folder => Array.from({ length: 6 }, (_, i) => asset(`/${folder}/${i}.webp`));
  assert.deepEqual(COMIC_STILLS, series('intro'));
  assert.deepEqual(LOADING_PICTURES, [...series('loading'), ...series('intro')]);
  for (const src of LOADING_PICTURES) {
    await access(new URL('../public' + src.slice(BASE_PATH.length), import.meta.url));
  }
});

test('each loading cycle shows every picture once and never repeats at the boundary', () => {
  let seen = [];
  for (let cycle = 0; cycle < 3; cycle++) {
    const pictures = new Set();
    for (let i = 0; i < LOADING_PICTURES.length; i++) {
      const picture = nextLoadingPicture(seen);
      assert.notEqual(picture.src, seen.at(-1));
      pictures.add(picture.src);
      seen = picture.seen;
    }
    assert.deepEqual(pictures, new Set(LOADING_PICTURES));
  }
});
