import { FLORA_MODELS, MODEL_HEIGHT, type FloraModel } from '../tiles/flora.ts';

/**
 * Where the foliage mass begins, in the model's own metres. A shot breaks the bare
 * trunk at or below this — under the crown, never through it. Bushes, grass and
 * hedges are not here: they are not felled as trees and are not cut.
 */
const TRUNK_TOP: Partial<Record<FloraModel, number>> = {
  tree_round: 3.0,
  tree_spreading: 2.2,
  tree_columnar: 0.4,
  tree_birch_airy: 3.7,
  tree_spruce: 0.85,
  tree_pine: 9.8,
  tree_pine_umbrella: 6.1,
  tree_gnarled: 2.0,
  tree_acacia: 1.5,
  tree_palm: 9.5,
  tree_tropical: 12.8,
  tree_eucalyptus: 10.8,
};

/** How wide the foliage reads, as a fraction of the tree's height, above the bare trunk. */
const CROWN_RADIUS: Partial<Record<FloraModel, number>> = {
  tree_round: 0.32,
  tree_spreading: 0.4,
  tree_columnar: 0.09,
  tree_birch_airy: 0.2,
  tree_spruce: 0.22,
  tree_pine: 0.18,
  tree_pine_umbrella: 0.38,
  tree_gnarled: 0.4,
  tree_acacia: 0.5,
  tree_palm: 0.34,
  tree_tropical: 0.26,
  tree_eucalyptus: 0.2,
};

function treeId(floraIndex: number): FloraModel | undefined {
  const id = FLORA_MODELS[floraIndex];
  return id?.startsWith('tree_') ? id : undefined;
}

/** Bare trunk, metres up this specimen. 0 for a bush or anything that is not a tree. */
export function trunkTopMeters(floraIndex: number, height: number) {
  const id = treeId(floraIndex);
  const top = id ? TRUNK_TOP[id] : undefined;
  const model = id ? MODEL_HEIGHT[id] : 0;
  if (!top || !model || !(height > 0)) return 0;
  return height * (top / model);
}

/** Foliage radius in metres. 0 under the crown and for anything that is not a tree. */
export function crownRadius(floraIndex: number, height: number) {
  const id = treeId(floraIndex);
  const fraction = id ? CROWN_RADIUS[id] : undefined;
  if (!fraction || !(height > 0)) return 0;
  return Math.min(4, Math.max(0.85, height * fraction));
}

/** Spruce cones, model metres: each tier sits here and is taken whole, not sliced. */
const SPRUCE_SEATS = [1, 3, 5, 7, 9, 11, 12.6];

/**
 * Where a shot breaks the tree, in metres above the foot.
 * A long bare trunk breaks at the shot. A hit in the crown breaks at the top of that
 * trunk, so the crown comes off whole. A spruce breaks on the cone it was hit in.
 * `null` uproots the whole tree (a bite, a tail, a ram) or the thing is not a tree.
 */
export function treeSnap(above: number, height: number, floraIndex: number, holeScale: number, scorch: number, treeForce?: number): { cut: number; force: number } | null {
  if (!(height > 1.2) || holeScale >= 8) return null;
  const id = treeId(floraIndex);
  if (!id) return null;
  const model = MODEL_HEIGHT[id];
  let cut: number;
  if (id === 'tree_spruce') {
    const hit = above / height * model;
    let seat = 0;
    for (const y of SPRUCE_SEATS) if (y <= hit + 0.2) seat = y;
    if (seat < 0.5) {
      const hi = height * (0.9 / model);
      const lo = Math.min(hi, Math.max(0.3, height * 0.04));
      cut = Math.max(lo, Math.min(hi, above));
    } else cut = height * (seat / model);
  } else {
    const trunkTop = trunkTopMeters(floraIndex, height);
    if (!(trunkTop > 0.2)) return null;
    const hi = Math.min(trunkTop, height * 0.92);
    if (!(hi > 0.2)) return null;
    const lo = Math.min(hi, Math.max(0.3, Math.min(hi * 0.45, height * 0.08)));
    // on the bare trunk, at the shot; in the foliage, just under the crown
    cut = above >= hi ? hi : Math.max(lo, Math.min(hi, above));
  }
  const force = treeForce ?? (scorch >= 3 ? 0.88 : holeScale >= 1.8 ? 0.72 : holeScale >= 1.4 ? 0.5 : holeScale >= 1.05 ? 0.3 : 0.2);
  return { cut, force: Math.min(1, Math.max(0, force)) };
}

/** Model-space height of a cut `cutMeters` up a tree `height` metres tall. */
export function cutLocalY(floraIndex: number, cutMeters: number, height: number) {
  const id = treeId(floraIndex);
  const modelH = id ? MODEL_HEIGHT[id] : Math.max(height, 0.2);
  return Math.min(modelH, Math.max(0.05, cutMeters * modelH / Math.max(height, 0.2)));
}

/**
 * First fraction along the segment that meets the trunk, or the foliage above `crownAt`.
 * The wide radius applies only up in the crown: a shot past the bare trunk misses,
 * a shot into the crown counts and the trunk breaks under it.
 * Tile-local mercator for x/z; altitudes in metres. Returns a t in [0, 1], or Infinity.
 */
export function treeRayT(
  ax: number, az: number, dx: number, dz: number, a: number,
  tx: number, tz: number,
  fromAlt: number, toAlt: number,
  base: number, top: number, crownAt: number, crownR: number,
  metersScale: number,
) {
  const ox = ax - tx, oz = az - tz;
  const band = (radiusM: number, low: number, high: number) => {
    if (!(high > low)) return Infinity;
    const r = radiusM / metersScale;
    const dAlt = toAlt - fromAlt;
    let t0 = 0, t1 = 1;
    if (Math.abs(dAlt) < 1e-8) {
      if (fromAlt < low || fromAlt > high) return Infinity;
    } else {
      const u0 = (low - fromAlt) / dAlt, u1 = (high - fromAlt) / dAlt;
      t0 = Math.max(0, Math.min(u0, u1));
      t1 = Math.min(1, Math.max(u0, u1));
      if (t0 > t1) return Infinity;
    }
    const r2 = r * r;
    const b = 2 * (ox * dx + oz * dz);
    const c = ox * ox + oz * oz - r2;
    const disc = b * b - 4 * a * c;
    const inside = (t: number) => {
      const px = ox + t * dx, pz = oz + t * dz;
      return px * px + pz * pz <= r2;
    };
    if (disc >= 0) {
      const enter = (-b - Math.sqrt(disc)) / (2 * a);
      if (enter >= t0 && enter <= t1) return enter;
    }
    if (inside(t0)) return t0;
    return Infinity;
  };
  const trunk = band(0.55, base - 0.35, Math.min(top, crownAt + 0.05));
  const crown = crownR > 0.6 ? band(crownR, Math.max(crownAt, base), top + 0.15) : Infinity;
  return Math.min(trunk, crown);
}
