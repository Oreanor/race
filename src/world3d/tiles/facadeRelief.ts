import { HIGH_RISE_HEIGHT, unitRand } from '../../game/buildings/BuildingStyles.ts';
import { DISPLAY, seeded3 } from './doorSteps.ts';
import type { facadeGrid } from '../../game/buildings/FacadeGenerator.ts';
import { isCastleStyle, type SkinId } from '../buildings/skins.ts';

type V3 = [number, number, number];
type Grid = NonNullable<ReturnType<typeof facadeGrid>>;
type Wall = {
  ax: number; az: number; bx: number; bz: number; nx: number; nz: number;
  facadeOffset: number; wall: V3; styleValues: V3; glass: number; crest: number; top: number;
  recipe: { seed: number };
};
type Batch = {
  grid: [number, number, number, number, number, number];
  relief: number[];
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number,
    rgb: V3, u: number, v: number, glass: number, ground: number): number;
};

// Independent choices per skin. Matching features share one prism and the door-step skin mask.
const profiles = {
  original:   { balcony: .36, pier: .23, belt: .28, bay: 0 },
  modern:     { balcony: .52, pier: .45, belt: .24, bay: 0 },
  futuristic: { balcony: 0, pier: .88, belt: .72, bay: 0 },
  victorian:  { balcony: 0, pier: .29, belt: .57, bay: .49 },
} satisfies Record<Exclude<SkinId, 'mixed' | 'southern'>, Record<string, number>>;

export const RELIEF = { balcony: 1, pier: 2, belt: 3, bay: 4 } as const;
type Feature = keyof typeof RELIEF;

export const BALCONY_DOOR = { threshold: .04, height: 2.45, headroom: .24, widthRatio: .68 } as const;

/** Upper bits of aFacade.z, above the sign and glazing limits. The low two bits
 * select left/right, then one bit for the inner bay, two for the number of
 * storeys minus one, and two for the original/modern skin mask. */
export function balconyAt(plan: number, style: number, cols: number, column: number, row: number) {
  if (plan <= 0 || plan >= DISPLAY.side || style > 1 || !(plan & (32 << style)) || row < 1 || row > 1 + ((plan >> 3) & 3)) return false;
  const offset = (plan >> 2) & 1;
  return !!((plan & 1) && column === offset || (plan & 2) && column === cols - 1 - offset);
}

/** Mounting footprint and offset shared with the instanced model, in metres. */
export const COOLER = { width: .85, height: .58, offset: .2, clearance: .12, returnWidth: 1.25 } as const;
const mountRadius = COOLER.width / 2 + COOLER.clearance;

/** Centre of a wall unit, as a fraction of the original wall. Keep clear
 * of the entire grid, the flanking piers and the edges of clipped faces. */
export function coolerMount(stretches: { t0: number; t1: number; grid: Grid | null }[],
  length: number, offset: number, roll: number): number | null {
  const half = mountRadius;
  let best = 2 * half, at: number | null = null;
  function consider(left: number, right: number) {
    if (right - left < best) return;
    best = right - left;
    at = (left + half + roll * (best - 2 * half)) / length;
  }
  for (const { t0, t1, grid } of stretches) {
    const left = t0 * length, right = t1 * length;
    if (!grid) consider(left, right);
    else {
      const start = grid.u0 - offset;
      consider(left, Math.min(right, start));
      consider(Math.max(left, start + grid.n * grid.step), right);
    }
  }
  return at;
}

/** The openings plan of a wall (balconyAt), with its relief written into the batch. `bare`: the plan alone. A far
 * tile's walls (buildTile, `lite`) are never near enough for relief, but their windows are those of the near one. */
export function addFacadeRelief(batch: Batch, wall: Wall, g: Grid, scale: number,
  blocked: (x: number, z: number, xx: number, zz: number, depth: number) => boolean, mount: number | null = null,
  terrainAt?: (x: number, z: number) => number, bare = false) {
  const { nx, nz, wall: rgb, crest, styleValues } = wall;
  const seed = wall.recipe.seed ^ Math.imul(Math.round(nx * 127), 997) ^ Math.imul(Math.round(nz * 127), 7919);
  // Limit work on heavily subdivided blocks. Keep the roll independent of the tile origin.
  if (unitRand(seed ^ 0x7539) > .64) return 0;
  const mixed = styleValues[0];
  const oldTown = isCastleStyle(styleValues[1]);
  function mask(key: Feature) {
    const r = unitRand(seed ^ Math.imul(RELIEF[key], 0x7f4a7c15));
    if (oldTown) return r < profiles.original[key] ? 1 : 0;
    if (styleValues[1] >= 2) return r < profiles.futuristic[key] ? 31 : 0;
    const bits = Number(r < profiles.original[key]) | Number(r < profiles.modern[key]) << 1
      | Number(r < profiles.futuristic[key]) << 2 | Number(r < profiles.victorian[key]) << 3;
    return bits | ((bits >> mixed) & 1) << 4;
  }
  const len = Math.hypot(wall.bx - wall.ax, wall.bz - wall.az);
  const ux = (wall.bx - wall.ax) / len, uz = (wall.bz - wall.az) / len;
  const flip = ux * nz - uz * nx < 0;
  const saved = batch.grid, indices = batch.relief;
  const floor = g.v0 + g.rowStep;
  const ceiling = Math.min(wall.top - .32, g.v0 + g.m * g.rowStep);
  const start = g.u0 - wall.facadeOffset;
  const end = start + g.n * g.step;

  function prism(key: Feature, bits: number, left: number, right: number, low: number, high: number, depth: number) {
    if (!bits || left < .08 || right > len / scale - .08 || high <= low) return;
    const x = wall.ax + ux * left * scale, z = wall.az + uz * left * scale;
    const width = right - left;
    if (blocked(x, z, x + ux * width * scale, z + uz * width * scale, depth + .04)) return;
    if (bare) return true;
    // Negative columns exclude these vertices from gameplay window scans. Local UVs in
    // metres (including depth) let the material cut out the rails without a second pass.
    batch.grid = [oldTown ? -31 : -bits, 0, RELIEF[key], high - low, width, depth];
    function vertex(u: number, v: number, d: number, front = false) {
      // Narrow the bay front physically, but map the entire sash onto it.
      const column = (left + u - start) / g.step;
      if (key === 'bay' && d > 0) u += (u ? -1 : 1) * Math.min(.38, width * .09);
      return batch.vertex(x + (ux * u + nx * d) * scale, low + v, z + (uz * u + nz * d) * scale,
        nx, 0, nz, rgb, front ? column : u,
        front ? (low + v - g.v0) / g.rowStep : v, front ? wall.glass : d, crest);
    }
    function quad(a: number, b: number, c: number, d: number) {
      if (flip) indices.push(a, c, b, a, d, c);
      else indices.push(a, b, c, a, c, d);
    }
    function ring(v: number) {
      const i = vertex(0, v, 0);
      vertex(width, v, 0); vertex(width, v, depth); vertex(0, v, depth);
      return i;
    }
    const a = ring(0), b = ring(high - low);
    quad(a, a + 1, a + 2, a + 3);
    quad(a, a + 3, b + 3, b);
    quad(a + 2, a + 1, b + 1, b + 2);
    const cap = key === 'balcony' ? ring(.16) : b;
    quad(cap, cap + 3, cap + 2, cap + 1);
    if (key === 'bay') {
      // The projecting front reuses the actual wall's grid, sash texture and lighting.
      batch.grid = [-(bits + 32 * g.n), g.m, g.step, g.rowStep, g.w, g.h];
      const i = vertex(0, 0, depth, true);
      vertex(width, 0, depth, true); vertex(width, high - low, depth, true); vertex(0, high - low, depth, true);
      quad(i, i + 1, i + 2, i + 3);
    } else quad(a + 3, a + 2, b + 2, b + 3);
    batch.grid = saved;
    return true;
  }

  const belt = bare ? 0 : mask('belt');
  prism('belt', belt, start + .08, end - .08, floor - .16, floor + .04, .23);
  const bay = bare ? 0 : mask('bay');
  const mid = start + g.step * Math.floor((g.n - 1) / 2);
  prism('bay', bay, mid, end - (mid - start), floor + .05, ceiling, .57);
  const pier = bare ? 0 : mask('pier');
  const margin = Math.min(start, len / scale - end);
  const w = Math.min(.78, margin - .085);
  if (pier && w > .14) {
    for (const l of [start - w, end]) {
      if (mount !== null && Math.abs(mount * len / scale - (l + w * .5)) < mountRadius + w * .5) continue;
      // The corner pier belongs to the masonry, independent of the
      // first and last visible window rows. Sink both ends into the grade.
      const foot = (u: number) => (terrainAt?.(wall.ax + ux * u * scale, wall.az + uz * u * scale) ?? crest) - crest;
      prism('pier', pier, l, l + w, Math.min(foot(l), foot(l + w)) - .25, wall.top, .38);
    }
  }
  let balcony = mask('balcony') & 3;
  // The original tower has an office grid. In modern mode keep projections
  // for homes and hotels, never interrupting a ribbon office window.
  if (styleValues[2] >= HIGH_RISE_HEIGHT) balcony &= ~1;
  if (balcony & 2) {
    const use = seeded3(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, 51.7);
    if (use >= .4 && (use < .75 || use >= .9)) balcony &= ~2;
  }
  if (balcony && g.rowStep >= 2.4 && g.step >= 1.8) {
    const bits = balcony | ((balcony >> mixed) & 1) << 4;
    const modernOnly = !(balcony & 1);
    const stack = g.m >= 3 && (modernOnly || unitRand(seed ^ 0x4ab1) < .52);
    const inner = stack && g.n >= 3 && (modernOnly || g.step > 2.6);
    const pair = inner && g.n === 4 && g.step < 4.1;
    const half = Math.min(g.step * .46, g.w * .5 + (modernOnly ? .65 : .41)) + (pair ? .5 * g.step : 0);
    const offset = g.step * (pair ? 2 : inner ? 1.5 : .5);
    const count = stack ? Math.min(4, g.m - 1) : 2;
    const right = unitRand(seed ^ 0xf3da) < .5;
    let sides = 0, levels = 0;
    for (let i = 0; i < count; i++) {
      const onRight = stack ? right : i > 0;
      const center = onRight ? end - offset : start + offset;
      const y = floor + (stack ? i * g.rowStep : 0);
      if (prism('balcony', bits, center - half, center + half, y - .13, y + .97, modernOnly || pair ? .98 : .76)) {
        sides |= pair ? 3 : onRight ? 2 : 1;
        levels = stack ? i + 1 : 1;
      } else if (stack) break;
    }
    // Only the slabs that survived clearance checks get a matching opening.
    if (sides) return sides | (inner ? 4 : 0) | ((levels - 1) << 3) | (balcony << 5);
  }
  return 0;
}
