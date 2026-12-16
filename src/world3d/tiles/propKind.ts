/**
 * Knockable street props in the tile `fell` buffer (first float of each FELL_STRIDE).
 * The numbers are the on-disk / mesh indices — do not renumber without retuning assets.
 */
export const PROP_KIND = {
  tree: 0,
  lamp: 1,
  shelter: 2,
  figure: 3,
  rider: 4,
  bollard: 5,
  bin: 6,
  dumpster: 7,
  fence: 8,
  railMast: 9,
} as const;

export type PropKind = (typeof PROP_KIND)[keyof typeof PROP_KIND];

export const isPropKind = (n: number): n is PropKind =>
  n === PROP_KIND.tree || n === PROP_KIND.lamp || n === PROP_KIND.shelter
  || n === PROP_KIND.figure || n === PROP_KIND.rider || n === PROP_KIND.bollard
  || n === PROP_KIND.bin || n === PROP_KIND.dumpster || n === PROP_KIND.fence
  || n === PROP_KIND.railMast;
