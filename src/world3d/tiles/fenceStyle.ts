// Fences round parks and military bases: what each is built of and painted with.
// Shared by the tile worker (which plants them) and the renderer (which has the shapes:
// map/fenceModels), so nothing of three.js in here.

/**
 * The instanced shapes a fence is built of, in the order of VegetationData.fence: posts
 * (metres), then panels (one a bay: x is the bay's length, y and z metres). A `Half` panel is
 * the same pattern with half the uprights, for a short bay.
 */
export const FENCE_PARTS = [
  'fencePostIron', 'fenceSpear', 'fenceSpearHalf', 'fenceEstate',
  'fenceMilitaryPost', 'fenceMilitaryPanel',
] as const;
export type FencePart = (typeof FENCE_PARTS)[number];

export const MILITARY_FENCE_HEIGHT = 3;
export const MILITARY_FENCE_HALF_DEPTH = 0.1;
/** Each bay's tile-local endpoints, followed by its ground height. */
export const MILITARY_FENCE_STRIDE = 5;

/** a post at most this far from the next (m) */
export const FENCE_BAY = 3.2;
/** a bay shorter than this (m) takes the style's half panel */
export const FENCE_HALF_BELOW = 1.6;
/** the bay lengths the panels are drawn for (m): uprights are true to size at these */
export const FENCE_FULL_M = 2.9;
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
};

// Parks reuse the open ironwork batches. The large park's upright bars are
// stretched vertically only, preserving the gap between rods and the bay width.
export const PARK_IRON: FenceStyle = { post: 'fencePostIron', panel: 'fenceSpear', half: 'fenceSpearHalf', top: 1.4, paints: ['#1b211e', '#22252a', '#24382c'] };
export const PARK_RAIL: FenceStyle = { post: 'fencePostIron', panel: 'fenceEstate', half: 'fenceEstate', top: 1.15, paints: ['#1d1f22', '#2b2e30', '#d9d6cc'] };
export const LARGE_PARK_HEIGHT = 3;
