/**
 * Draw distance by how built up the land ahead is.
 *
 * Where the ring of land at the haze's edge is dense (a downtown of towers), every
 * metre of reach is many houses to build, upload, cull and draw: the haze comes in a
 * little and the tiles load a little less wide. Over fields, water and low suburbs the
 * same metres are nearly free: the haze stands a little further off.
 *
 * Gently, by design: a few hundred metres at most, eased over seconds, never further
 * than the ground already loaded (else the sun sets behind an empty strip of land).
 */

/** at most this much further off (m) over open land */
export const DENSITY_OUT_M = 250;
/** at most this much nearer (m) over the densest land */
export const DENSITY_IN_M = 300;
// Building triangles per km² of 64 sample tiles (Coimbra, Lisbon, San Francisco, Istanbul;
// lite builds, 2026-12-17): water and fields 0-3k, outskirts 4-13k, town centres 40-110k, San Francisco's
// rows of houses 125-200k. The haze stands where it always did at ~35k.
/** building triangles per km² at or below which the land counts as open */
export const OPEN_TRIS_KM2 = 10_000;
/** and at or above which it counts as the densest */
export const DENSE_TRIS_KM2 = 150_000;
/** a new aim is taken only when it differs this much (m) from the last: no breathing at a district's edge */
const DEAD_BAND_M = 60;
/** how fast (m/s) the haze moves out over open land, and in over dense land */
const EASE_OUT_MS = 20;
const EASE_IN_MS = 45;
/** the ground must be ready this far (m) past the haze's far edge before it moves out */
export const COVER_MARGIN_M = 200;
/** the aim needs at least this share of the measuring ring loaded */
const MIN_SHARE = 0.5;

/** Building triangles per km² of a tile, from its build stats. */
export function trianglesPerKm2(triangles: number, tileEdgeM: number) {
  const km2 = tileEdgeM * tileEdgeM / 1e6;
  return km2 > 0 ? triangles / km2 : 0;
}

/** Metres to add to the reach (negative: nearer) for land this built up. */
export function densityAim(perKm2: number) {
  if (!(perKm2 > OPEN_TRIS_KM2)) return DENSITY_OUT_M;
  if (perKm2 >= DENSE_TRIS_KM2) return -DENSITY_IN_M;
  // on a log scale: a suburb has a few times the houses of a village, a downtown a few times a suburb's
  const t = Math.log(perKm2 / OPEN_TRIS_KM2) / Math.log(DENSE_TRIS_KM2 / OPEN_TRIS_KM2);
  return DENSITY_OUT_M - t * (DENSITY_OUT_M + DENSITY_IN_M);
}

/** The eased offset. `measure` about once a second, `step` every frame. */
export class DensityReach {
  /** metres added to the reach now */
  offset = 0;
  /** where it is heading */
  aim = 0;
  /** the last measure (for the debug overlay) */
  perKm2 = NaN;
  share = 0;

  /** Take a new aim from the land around: its density and the share of the ring loaded. */
  measure(perKm2: number, share: number) {
    this.perKm2 = perKm2;
    this.share = share;
    if (!(share >= MIN_SHARE)) return;
    const aim = densityAim(perKm2);
    // (the ends are always taken, else land a little past "open" stops 60 m short of it)
    if (Math.abs(aim - this.aim) >= DEAD_BAND_M || aim === DENSITY_OUT_M || aim === -DENSITY_IN_M) this.aim = aim;
  }

  /**
   * Ease toward the aim. `roomOut` is how far (m) the ready ground reaches past the
   * haze's far edge as drawn now: the haze moves out only into ground that is there,
   * and comes back in (eased) when the ground falls short — to where it would stand with
   * no offset at most: a slow network is the stream's to mend, not this.
   */
  step(dt: number, roomOut = Infinity) {
    const aim = Math.max(Math.min(this.aim, 0), Math.min(this.aim, this.offset + roomOut - COVER_MARGIN_M));
    const d = aim - this.offset;
    const limit = (d > 0 ? EASE_OUT_MS : EASE_IN_MS) * Math.max(0, dt);
    this.offset += Math.max(-limit, Math.min(limit, d));
    return this.offset;
  }

  reset() {
    this.offset = 0;
    this.aim = 0;
  }
}
