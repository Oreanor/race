// Fences round woods and parks: what each is built of and painted with.
// Shared by the tile worker (which plants them) and the renderer (which has the shapes:
// map/fenceModels), so nothing of three.js in here.

/**
 * The instanced shapes a fence is built of, in the order of VegetationData.fence: posts
 * (metres), then panels (one a bay: x is the bay's length, y and z metres). A `Half` panel is
 * the same pattern with half the uprights, for a short bay.
 */
export const FENCE_PARTS = [
  'fencePostIron', 'fencePostWood', 'fencePier',
  'fenceSpear', 'fenceSpearHalf', 'fenceEstate', 'fencePicket', 'fencePicketHalf', 'fenceCross', 'fenceLattice', 'fenceLatticeHalf',
  'fenceMilitaryPost', 'fenceMilitaryPanel',
] as const;
export type FencePart = (typeof FENCE_PARTS)[number];

export const MILITARY_FENCE_HEIGHT = 3;
export const MILITARY_FENCE_HALF_DEPTH = 0.1;
/** Each bay's tile-local endpoints, followed by its ground height. */
export const MILITARY_FENCE_STRIDE = 5;

/** a post at most this far from the next (m) */
export const FENCE_BAY = 2.4;
/** a bay shorter than this (m) takes the style's half panel */
export const FENCE_HALF_BELOW = 1.3;
/** the bay lengths the panels are drawn for (m): uprights are true to size at these */
export const FENCE_FULL_M = 1.85;
export const FENCE_HALF_M = 0.9;

export type FenceStyle = {
  post: FencePart;
  panel: FencePart;
  /** the panel of a short bay (the same one where the pattern has no uprights to thin out) */
  half: FencePart;
  /** the panel's top (m above the ground): how far it reaches when knocked flat */
  top: number;
  /** one paint a fence (sRGB) */
  paints: string[];
  /** the posts' own colour where it is not the paint (stone piers) */
  postPaint?: string;
  /** share of the fences */
  weight: number;
};

// Parks reuse the open ironwork batches. The large park's upright bars are
// stretched vertically only, preserving the gap between rods and the bay width.
export const PARK_IRON: FenceStyle = { post: 'fencePostIron', panel: 'fenceSpear', half: 'fenceSpearHalf', top: 1.4, paints: ['#1b211e', '#22252a', '#24382c'], weight: 0.2 };
export const PARK_RAIL: FenceStyle = { post: 'fencePostIron', panel: 'fenceEstate', half: 'fenceEstate', top: 1.15, paints: ['#1d1f22', '#2b2e30', '#d9d6cc'], weight: 0.2 };
export const LARGE_PARK_HEIGHT = 3;

export const FENCE_STYLES: FenceStyle[] = [
  PARK_IRON,
  // the same ironwork between stone piers
  { post: 'fencePier', panel: 'fenceSpear', half: 'fenceSpearHalf', top: 1.4, paints: ['#1b211e', '#22252a'], postPaint: '#cdc5b6', weight: 0.12 },
  PARK_RAIL,
  // pickets, their tops dipping from post to post
  { post: 'fencePostWood', panel: 'fencePicket', half: 'fencePicketHalf', top: 1.2, paints: ['#ebe7db', '#d6d0c0', '#a3b394', '#8d7255'], weight: 0.18 },
  // two rails and a cross of boards between them
  { post: 'fencePostWood', panel: 'fenceCross', half: 'fenceCross', top: 1.1, paints: ['#715639', '#ebe7db', '#54443a'], weight: 0.18 },
  // garden trellis: thin laths crossing on the slant in a frame
  { post: 'fencePostWood', panel: 'fenceLattice', half: 'fenceLatticeHalf', top: 1.16, paints: ['#e6e2d6', '#5d7357', '#7c6147'], weight: 0.12 },
];

/** The style of a fence from its seed (0..1, one a wood). */
export function fenceStyle(seed: number): FenceStyle {
  let total = 0;
  for (const style of FENCE_STYLES) total += style.weight;
  let at = (((seed % 1) + 1) % 1) * total;
  for (const style of FENCE_STYLES) {
    at -= style.weight;
    if (at < 0) return style;
  }
  return FENCE_STYLES[FENCE_STYLES.length - 1];
}
