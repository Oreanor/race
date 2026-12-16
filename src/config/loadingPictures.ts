import { asset } from './basePath.ts';

// Keep the chapter order for the illustrated fallback. Loading screens can use any still.
export const COMIC_STILLS = Array.from({ length: 6 }, (_, i) => asset(`/intro/${i}.webp`));
export const LOADING_PICTURES = [
  ...Array.from({ length: 6 }, (_, i) => asset(`/loading/${i}.webp`)),
  ...COMIC_STILLS,
];

export function nextLoadingPicture(seen: readonly string[]) {
  const unused = LOADING_PICTURES.filter(src => !seen.includes(src));
  // Don't start the next cycle with the picture that just finished the last one.
  const pool = unused.length ? unused : LOADING_PICTURES.filter(src => src !== seen.at(-1));
  const src = pool[Math.floor(Math.random() * pool.length)];
  return { src, seen: unused.length ? [...seen, src] : [src] };
}
