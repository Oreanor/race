export const PHOTO_WIDTH = 1920;
export const PHOTO_HEIGHT = 1080;
export const PHOTO_LIMIT = 36;
export const FILTERS = ['original', 'mono', 'sepia', 'film'] as const;
export type PhotoFilter = typeof FILTERS[number];
export type Photo = { id: string; slot: number; taken: number; filter: PhotoFilter };

/** Both the editor and the server start with the original sRGB pixels. Alpha stays intact. */
export function developPhoto(rgba: Uint8ClampedArray, filter: PhotoFilter) {
  if (filter === 'original') return;
  let grain = 17;
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
    const light = .299 * r + .587 * g + .114 * b;
    if (filter === 'mono') {
      rgba[i] = rgba[i + 1] = rgba[i + 2] = light;
    } else if (filter === 'sepia') {
      rgba[i] = light * 1.03 + 16;
      rgba[i + 1] = light * .93 + 8;
      rgba[i + 2] = light * .76 + 4;
    } else {
      // Faded colour print: cool lifted blacks, warm paper whites and fine, repeatable grain.
      grain = (Math.imul(grain, 1664525) + 1013904223) >>> 0;
      const base = light * .23 + (grain >>> 24) / 42 - 3;
      rgba[i] = r * .70 + base + 22;
      rgba[i + 1] = g * .65 + base + 21;
      rgba[i + 2] = b * .54 + base + 30;
    }
  }
}
