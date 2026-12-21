// Vegetation of one tile, planned once and completely in the tile worker.
// Positions come from the park / green-area planting (game/Vegetation) and the
// street planting (streetscape); species from the place's climate preset
// (tiles/flora): parks and woods mix the preset's trees and understory, streets
// get its urban species, one per street. No plant cap and no re-planting:
// a tile's trees exist from the moment it arrives and never change after.

import { planParkFences, planVegetation, type VegetationInput } from '../../game/Vegetation.ts';
import type { MapFeature } from '../../game/WaterCollisionController.ts';
import { latFromMercator, lngFromMercator, mercatorX, mercatorY } from '../mercator.ts';
import { PROP_KIND } from './propKind.ts';
import { hash, planStreets, type StreetTreeSpecies } from './streetscape.ts';
import { plantCourts, type Courts, type Scatter } from './courtyards.ts';
import { MONUMENTS, PLINTH_TONES, STATUE_TONES, monumentAt, monumentBaseTop, monumentHeight, monumentTones } from './monuments.ts';
import { emptyFurniture, type Furniture } from './furniture.ts';
import { isPedestrianPaving, RAIL_MAST_HEIGHT, RAIL_MAST_KIND, RAIL_MAST_OFFSET, type RailMast } from './roadStyle.ts';
import { FENCE_BAY, FENCE_HALF_BELOW, FENCE_PARTS, LARGE_PARK_HEIGHT, PARK_IRON, PARK_RAIL } from './fenceStyle.ts';
import { FLORA_MODELS, MODEL_HEIGHT, PRESETS, VARIANTS, pickMix, selectPreset, tundraCover, POLAR, ICE, type FloraModel } from './flora.ts';

export type InstanceSet = {
  count: number;
  /** column-major mat4 per instance, tile-local (mercator meters horizontally, meters up) */
  matrices: Float32Array;
  /** raw DEM height under each instance; the shader adds it × terrain exaggeration */
  ground: Float32Array;
  /** linear RGB per instance (foliage) */
  colors?: Float32Array;
  /** flora only: linear bark RGB per instance */
  bark?: Float32Array;
  /** flora only: habit, autumn linear RGB per instance */
  traits?: Float32Array;
};

export type VegetationData = {
  /** trees and shrubs, one set per base shape in FLORA_MODELS order */
  flora: InstanceSet[];
  /** climate preset the tile was planted with */
  preset: string;
  /** Fence posts and panels, one set per shape in FENCE_PARTS order. */
  fence: InstanceSet[];
  /** Permanent fence bays, in MILITARY_FENCE_STRIDE order. */
  militaryFences: Float32Array;
  /** street lamps (model in meters, arm along +X) */
  lamps: InstanceSet;
  railMasts: InstanceSet;
  /** statues, one set per model (MONUMENTS): the stone bases, and the bronzes standing on them */
  statueBases: InstanceSet[];
  statues: InstanceSet[];
  /** fountains: the stone basin and column, the water */
  fountains: InstanceSet;
  fountainWater: InstanceSet;
  /** bus shelters: the frame, roof and bench; the glass */
  shelters: InstanceSet;
  shelterGlass: InstanceSet;
  /**
   * Shelter glass panes gunfire can shatter, GLASS_STRIDE floats each:
   * x, z (tile-local mercator), ground, yaw — instance index = i / stride.
   */
  glass: Float32Array;
  /** football goals */
  goals: InstanceSet;
  /** mapped street fixtures and litter bins by stops */
  bins: InstanceSet;
  dumpsters: InstanceSet;
  /**
   * What a car cannot drive through (pedestals, basins, shelters), SOLID_STRIDE
   * floats each: x, z (tile-local mercator), ground, half width, half length (m), yaw, height (m)
   */
  solids: Float32Array;
  /**
   * Things gunfire or a car can knock over, FELL_STRIDE floats each: kind
   * (`PROP_KIND`: tree, lamp, shelter, figure, rider, bin, dumpster,
   * fence, railMast), x, z (tile-local mercator), ground, top (m above ground),
   * instance (prop slot), flora shape / glass / fence panel shape (FENCE_PARTS index; −1 none),
   * solid index into `solids` (−1 if none).
   */
  fell: Float32Array;
  /**
   * Street light on the ground, LAMP_MAP² texels over the tile (0..255): every lamp's
   * pool baked once, so at night all lamps shine at once and none switches on in view.
   */
  lampLight: Uint8Array;
};

/** texels per tile edge of the baked street light (≈3 m each) */
export const LAMP_MAP = 768;
/** floats per solid (see VegetationData.solids) */
export const SOLID_STRIDE = 7;
/** floats per shelter glass entry (see VegetationData.glass) */
export const GLASS_STRIDE = 4;



/** radius of a lamp's pool of light on the street (m) */
const LAMP_POOL = 11;
/** the head hangs this far out over the road from the pole (m) */
export const LAMP_ARM = 1.42;

/**
 * Bake street light into `out` (LAMP_MAP² texels over a tile of `span` mercator m):
 * a soft pool under every head (tile-local mercator x, z pairs). Only the texels in
 * `region` [i0, j0, i1, j1] are written — the whole map in the worker, a patch
 * around one lamp when it is knocked down or stands up again.
 */
export function bakeLampLight(heads: ArrayLike<number>, span: number, metersScale: number, out: Uint8Array, region: [number, number, number, number] = [0, 0, LAMP_MAP - 1, LAMP_MAP - 1]) {
  const [ri0, rj0, ri1, rj1] = region;
  const w = ri1 - ri0 + 1;
  const light = new Float32Array(w * (rj1 - rj0 + 1));
  const texel = span / LAMP_MAP;
  const reach = LAMP_POOL / metersScale;
  for (let h = 0; h + 1 < heads.length; h += 2) {
    const hx = heads[h], hz = heads[h + 1];
    const i0 = Math.max(ri0, Math.floor((hx - reach) / texel)), i1 = Math.min(ri1, Math.floor((hx + reach) / texel));
    const j0 = Math.max(rj0, Math.floor((hz - reach) / texel)), j1 = Math.min(rj1, Math.floor((hz + reach) / texel));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot((i + 0.5) * texel - hx, (j + 0.5) * texel - hz) / reach;
      if (d < 1) light[(j - rj0) * w + (i - ri0)] += (1 - d * d) * (1 - d * d);
    }
  }
  for (let j = rj0; j <= rj1; j++) for (let i = ri0; i <= ri1; i++) out[j * LAMP_MAP + i] = Math.min(255, Math.round(light[(j - rj0) * w + (i - ri0)] * 230));
}

/** Texels a lamp's pool may touch around the head at (hx, hz): [i0, j0, i1, j1]. */
export function lampRegion(hx: number, hz: number, span: number, metersScale: number): [number, number, number, number] {
  const texel = span / LAMP_MAP, reach = LAMP_POOL / metersScale;
  const clamp = (v: number) => Math.max(0, Math.min(LAMP_MAP - 1, v));
  return [clamp(Math.floor((hx - reach) / texel)), clamp(Math.floor((hz - reach) / texel)), clamp(Math.floor((hx + reach) / texel)), clamp(Math.floor((hz + reach) / texel))];
}

export const FELL_STRIDE = 8;

/** species come in patches this big (m), not salt and pepper */
const PATCH = 70;

function linear(hex: string): [number, number, number] {
  const v = Number.parseInt(hex.slice(1), 16);
  const f = (c: number) => { const x = c / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return [f((v >> 16) & 255), f((v >> 8) & 255), f(v & 255)];
}

class Instances {
  matrices: number[] = [];
  ground: number[] = [];
  colors: number[] = [];
  bark: number[] = [];
  traits: number[] = [];
  get count() { return this.ground.length; }
  /** rotation about Y, scale, translation; sx/sz in mercator meters already */
  push(x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, ground: number, rgb?: [number, number, number]) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    this.matrices.push(c * sx, 0, -s * sx, 0, 0, sy, 0, 0, s * sz, 0, c * sz, 0, x, y, z, 1);
    this.ground.push(ground);
    if (rgb) this.colors.push(rgb[0], rgb[1], rgb[2]);
  }
  /**
   * A whole tree: yaw, a small lean, scale in meters (w across, h up), placed
   * at (x, z) tile-local. toMerc turns the horizontal meters into mercator.
   */
  tree(x: number, z: number, yaw: number, leanX: number, leanZ: number, w: number, h: number, toMerc: number, ground: number, long = w) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cx = Math.cos(leanX), sx = Math.sin(leanX), cz = Math.cos(leanZ), sz = Math.sin(leanZ);
    // R = Ry · Rx · Rz, row-major
    const r = [
      [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx],
      [cx * sz, cx * cz, -sx],
      [-sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx],
    ];
    const rowScale = [toMerc, 1, toMerc], colScale = [long, h, w];
    for (let col = 0; col < 3; col++) {
      for (let row = 0; row < 3; row++) this.matrices.push(rowScale[row] * r[row][col] * colScale[col]);
      this.matrices.push(0);
    }
    this.matrices.push(x, 0, z, 1);
    this.ground.push(ground);
  }
  done(withColors = false): InstanceSet {
    return {
      count: this.ground.length,
      matrices: new Float32Array(this.matrices),
      ground: new Float32Array(this.ground),
      colors: withColors ? new Float32Array(this.colors) : undefined,
      bark: this.bark.length ? new Float32Array(this.bark) : undefined,
      traits: this.traits.length ? new Float32Array(this.traits) : undefined,
    };
  }
}

function drain<T>(gen: Generator<null, T>): T {
  let step = gen.next();
  while (!step.done) step = gen.next();
  return step.value;
}

export function buildVegetation(
  corner: [number, number],
  span: number,
  metersScale: number,
  features: Record<string, MapFeature[]>,
  groundAt: (x: number, z: number) => number,
  furniture: Furniture = emptyFurniture(),
  /** the planted streets, when the caller has them already */
  planned?: ReturnType<typeof planStreets>,
  masts: RailMast[] = [],
  militaryEdges: readonly [number, number, number, number][] = [],
  onBeach?: (x: number, z: number) => boolean,
  courts?: Courts,
): VegetationData {
  const toMerc = 1 / metersScale;
  const center: [number, number] = [lngFromMercator(corner[0] + span / 2), latFromMercator(corner[1] - span / 2)];
  const presetId = selectPreset(center[1], center[0]);
  // Tiles can straddle either latitude. Keep the usual one lookup per
  // tile elsewhere, including tiles crossing a regional palette boundary.
  const north = latFromMercator(corner[1]), south = latFromMercator(corner[1] - span);
  const split = [POLAR, -POLAR, ICE, -ICE].some(lat => south <= lat && north >= lat);
  const climate = (z: number) => split ? selectPreset(latFromMercator(corner[1] - z), center[0]) : presetId;
  const landuse = features.landuse ?? [];
  const input: VegetationInput = {
    green: [...(features.landcover ?? []), ...landuse, ...(features.park ?? [])],
    obstacles: [
      ...(features.water ?? []),
      ...(features.transportation ?? []).filter(f => f.geometry.type.endsWith('Polygon') && isPedestrianPaving(f.properties)),
      ...landuse.filter((f) => /^(pitch|playground|track|stadium|parking)$/.test(String(f.properties?.class ?? ''))),
      ...(features.building ?? []),
      // airfields are paved: no trees on the field or the aprons
      ...(features.airfields ?? []),
    ],
    roads: features.transportation ?? [],
    roadside: false,
    focus: center,
    origin: center,
    // cover the whole tile, keep every plant
    plantCap: Infinity,
    reachScale: (span * metersScale * Math.SQRT1_2 + 40) / 430,
    fenceReach: span * metersScale * Math.SQRT1_2 + 40,
  };
  const flora = FLORA_MODELS.map(() => new Instances());
  const fell: number[] = [];
  const inside = (x: number, z: number) => x >= 0 && z >= 0 && x < span && z < span;
  const streets = planned ?? planStreets(corner, span, metersScale, features, furniture.shelters, furniture.fixtures, undefined, { furniture });
  const railMasts = new Instances();
  for (const mast of masts) {
    let { x, z, yaw } = mast;
    if (!streets.placeMast(mast, 0.7)) {
      x += Math.cos(yaw) * 2 * RAIL_MAST_OFFSET * toMerc;
      z -= Math.sin(yaw) * 2 * RAIL_MAST_OFFSET * toMerc;
      yaw += Math.PI;
      const opposite = { x, z, yaw };
      if (!streets.placeMast(opposite, 0.7)) {
        // A tight yard may have only a narrow strip clear between two trains.
        if (streets.placeMast(mast, 0.18)) ({ x, z, yaw } = mast);
        else if (!streets.placeMast(opposite, 0.18)) continue;
      }
    }
    railMasts.push(x, 0, z, yaw, toMerc, 1, toMerc, mast.ground);
  }

  /**
   * Plant one specimen of a species. `w`/`h` stretch it, `s` is its size; `shape`
   * puts the species' colours on another base shape (a hedge of boxwood).
   */
  const plant = (id: string, x: number, z: number, yaw: number, s: number, seed: number, w = 1, h = 1, shape?: FloraModel, long?: number) => {
    const variant = VARIANTS[id];
    if (!variant || variant.model === 'grass_tuft' && onBeach?.(x, z)) return;
    const m = FLORA_MODELS.indexOf(shape ?? variant.model);
    const set = flora[m];
    const ground = groundAt(x, z);
    const r1 = hash(Math.round(x * 97), Math.round(z * 97), 5), r2 = hash(Math.round(x * 89), Math.round(z * 89), 9);
    // a hedge stands straight: tilted sections would break the line
    const lean = shape === 'hedge' ? 0 : (5 * Math.PI / 180) * (variant.model.startsWith('tree') ? 1 : 0.4);
    set.tree(x, z, yaw, (r1 - 0.5) * 2 * lean, (r2 - 0.5) * 2 * lean, variant.w * s * w, variant.h * s * h, toMerc, ground, long);
    // each specimen its own shade of the species' colour
    const light = 1 + (seed - 0.5) * 0.24, warm = (r1 - 0.5) * 0.08;
    const leaf = linear(variant.leaf);
    set.colors.push(leaf[0] * light * (1 + warm), leaf[1] * light, leaf[2] * light * (1 - warm));
    const bark = linear(variant.bark);
    set.bark.push(...bark);
    const autumn = linear(variant.autumn);
    set.traits.push(variant.habit, autumn[0], autumn[1], autumn[2]);
    if (variant.model.startsWith('tree')) fell.push(PROP_KIND.tree, x, z, ground, MODEL_HEIGHT[variant.model as FloraModel] * variant.h * s * h, set.count - 1, m, 0);
  };

  // Fence lines take precedence over scattered planting. Plan complete
  // runs first, so their own posts cannot split the row or close a gate.
  for (const [ax, az, bx, bz] of militaryEdges) streets.reserveLine([ax, az], [bx, bz], 0.2);
  const fits = (x: number, z: number) => streets.fenceFits(span / 2 + x * toMerc, span / 2 + z * toMerc);
  const edges = drain(planParkFences(input, fits));
  for (const e of edges) streets.reserveLine([span / 2 + e.ax * toMerc, span / 2 + e.az * toMerc],
    [span / 2 + e.bx * toMerc, span / 2 + e.bz * toMerc], 0.2);

  // parks, woods, green areas: the preset's mix, species in patches
  const plants = drain(planVegetation(input));
  const scattered: Scatter[] = [];
  const patch = PATCH * toMerc;
  for (const p of plants) {
    const x = mercatorX(p.position[0]) - corner[0];
    const z = corner[1] - mercatorY(p.position[1]);
    if (!inside(x, z) || !streets.clearOfRails(x, z, 1) || !streets.available(x, z, p.bush ? 0.8 : 2)) continue;
    const gx = Math.floor((corner[0] + x) / patch), gz = Math.floor((corner[1] - z) / patch);
    const roll = (hash(gx, gz, p.bush ? 17 : 13) * 0.75 + p.seed * 0.25) % 1;
    const zone = climate(z), preset = PRESETS[zone];
    if (zone === 'tundra') {
      const cover = tundraCover(corner[0] + x, corner[1] - z);
      if (p.garden && !p.bush && p.seed < 0.4) {
        plant('tundra_planted_willow', x, z, p.seed * Math.PI * 2, 0.85 + p.seed * 0.65, p.seed);
        continue;
      }
      // The ground carries the moss. Leave large patches without
      // upright plants, even where landcover is mapped as forest.
      if (!p.garden && cover < 0.34) continue;
      if (cover > 0.69 && p.seed < 0.75) {
        plant('tundra_willow', x, z, p.seed * Math.PI * 2, 0.78 + p.seed * 0.38, p.seed);
        continue;
      }
    }
    const id = p.bush ? pickMix(preset.under, roll) : pickMix(preset.trees, roll) ?? pickMix(preset.under, roll);
    if (!id) continue;
    const model = VARIANTS[id].model;
    const size = (0.75 + p.seed * 0.55) * (model === 'grass_tuft' ? 1.4 : 1);
    if (courts && zone !== 'tundra' && (model.startsWith('tree') || model.startsWith('bush'))) {
      scattered.push({ id, x, z, seed: p.seed, yaw: p.seed * Math.PI * 2, size });
    } else plant(id, x, z, p.seed * Math.PI * 2, size, p.seed);
  }
  if (courts) plantCourts(courts, streets, metersScale, scattered);
  for (const p of scattered) if (p.size) plant(p.id, p.x, p.z, p.yaw, p.size, p.seed, p.width, p.height, undefined, p.long);

  // Planted streets: one species per street from the preset's urban list.
  const slot: Record<StreetTreeSpecies, number> = { plane: 0, jacaranda: 1, pine: 2, cypress: 3 };
  // A railing runs on past the street trees: a tree right on its line is left out.
  const onFence = (x: number, z: number) => edges.some(e => {
    const px = (x - span / 2) * metersScale - e.ax, pz = (z - span / 2) * metersScale - e.az;
    const dx = e.bx - e.ax, dz = e.bz - e.az;
    const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / (dx * dx + dz * dz)));
    return Math.hypot(px - t * dx, pz - t * dz) < 0.7;
  });
  for (const p of streets.plants) {
    const zone = climate(p.z), preset = PRESETS[zone];
    if (p.species === 'hedge') {
      // one section of bushes 7.2 m long, overlapping the next (fitted to its run: `len`);
      // each a shade of its own, as trees are
      if (preset.hedge) plant(preset.hedge, p.x, p.z, p.yaw, 1, hash(Math.round(p.x * 31), Math.round(p.z * 31), 7), 1, 1, 'hedge', p.len ?? 1);
      continue;
    }
    if (!preset.street.length || onFence(p.x, p.z)) continue;
    const id = preset.street[slot[p.species] % preset.street.length];
    plant(id, p.x, p.z, p.yaw, zone === 'tundra' ? Math.min(1.12, p.s) : p.s, (p.s - 0.9) / 0.25);
  }
  const lamps = new Instances();
  for (const lamp of streets.lamps) {
    const ground = groundAt(lamp.x, lamp.z);
    lamps.push(lamp.x, 0, lamp.z, lamp.yaw, toMerc, lamp.heightScale, toMerc, ground);
    fell.push(PROP_KIND.lamp, lamp.x, lamp.z, ground, 7.1 * lamp.heightScale, lamps.count - 1, -1, 0);
  }
  for (let i = 0; i < railMasts.count; i++) {
    fell.push(RAIL_MAST_KIND, railMasts.matrices[i * 16 + 12], railMasts.matrices[i * 16 + 14],
      railMasts.ground[i], RAIL_MAST_HEIGHT, i, -1, -1);
  }

  // Park fences: edges are in meters around the tile centre (x east, z south).
  // Open ironwork around parks. The posts and breakable panels share their height scale.
  // Each bay (the panel between two posts) is a fell kind=8 so a car or shot can break just that section.
  const fence = FENCE_PARTS.map(() => new Instances());
  const posted = new Set<number>();
  const postKey = (x: number, z: number) => Math.round(x * metersScale * 4) * 65536 + Math.round(z * metersScale * 4);
  for (const edge of edges) {
    const ax = span / 2 + edge.ax * toMerc, az = span / 2 + edge.az * toMerc;
    const bx = span / 2 + edge.bx * toMerc, bz = span / 2 + edge.bz * toMerc;
    if (!inside((ax + bx) / 2, (az + bz) / 2)) continue;
    const lengthM = Math.hypot(edge.bx - edge.ax, edge.bz - edge.az);
    const style = edge.kind === 'largePark' ? PARK_IRON : PARK_RAIL;
    const height = edge.kind === 'largePark' ? LARGE_PARK_HEIGHT : style.top;
    const heightScale = height / style.top;
    const paint = linear(style.paints[Math.floor(hash(Math.floor(edge.seed * 1e6), 7, 31) * style.paints.length)]);
    const posts = fence[FENCE_PARTS.indexOf(style.post)];
    const yaw = Math.atan2(edge.bx - edge.ax, edge.bz - edge.az) - Math.PI / 2;
    const count = Math.max(1, Math.ceil(lengthM / FENCE_BAY));
    const bayM = lengthM / count;
    const part = FENCE_PARTS.indexOf(bayM < FENCE_HALF_BELOW ? style.half : style.panel);
    const panels = fence[part];
    let px = ax, pz = az, pg = groundAt(ax, az);
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const x = ax + (bx - ax) * t, z = az + (bz - az) * t;
      const g = groundAt(x, z);
      // one post where two runs meet (a corner of the park), not one of each
      const spot = postKey(x, z);
      if (!posted.has(spot)) {
        posted.add(spot);
        posts.push(x, 0, z, yaw, toMerc, heightScale, toMerc, g, paint);
      }
      if (i > 0) {
        const midX = (px + x) / 2, midZ = (pz + z) / 2;
        panels.push(midX, 0, midZ, yaw, bayM * toMerc, heightScale, toMerc, (pg + g) / 2, paint);
        // one knockable bay: its panel; posts stay (shared with neighbours)
        fell.push(PROP_KIND.fence, midX, midZ, (pg + g) / 2, height, panels.count - 1, part, -1);
      }
      px = x; pz = z; pg = g;
    }
  }
  const militaryFences: number[] = [];
  const militaryPosts = fence[FENCE_PARTS.indexOf('fenceMilitaryPost')];
  const militaryPanels = fence[FENCE_PARTS.indexOf('fenceMilitaryPanel')];
  const militaryPaint = linear('#515c54');
  const militaryPosted = new Set<string>();
  for (const [ax, az, bx, bz] of militaryEdges) {
    const length = Math.hypot(bx - ax, bz - az);
    const count = Math.ceil(length * metersScale / FENCE_BAY);
    const yaw = Math.atan2(az - bz, bx - ax);
    let px = ax, pz = az;
    for (let i = 0; i <= count; i++) {
      const x = i === count ? bx : ax + (bx - ax) * i / count;
      const z = i === count ? bz : az + (bz - az) * i / count;
      const key = `${Math.round(x * 1000)}:${Math.round(z * 1000)}`;
      if (!militaryPosted.has(key)) {
        militaryPosted.add(key);
        militaryPosts.push(x, 0, z, 0, toMerc, 1, toMerc, groundAt(x, z), militaryPaint);
      }
      if (i > 0) {
        const midX = (px + x) / 2, midZ = (pz + z) / 2;
        const ground = groundAt(midX, midZ);
        militaryPanels.push(midX, 0, midZ, yaw, length / count, 1, toMerc, ground, militaryPaint);
        militaryFences.push(px, pz, x, z, ground);
      }
      px = x; pz = z;
    }
  }
  // ---- baked street light: a soft pool under every lamp head ------------------
  // Use the same +X column as WorldTiles.lampOut when it re-bakes the pool.
  const heads: number[] = [];
  for (let i = 0; i < lamps.matrices.length; i += 16) {
    heads.push(lamps.matrices[i + 12] + lamps.matrices[i] * LAMP_ARM, lamps.matrices[i + 14] + lamps.matrices[i + 2] * LAMP_ARM);
  }
  const lampLight = new Uint8Array(LAMP_MAP * LAMP_MAP);
  bakeLampLight(heads, span, metersScale, lampLight);
  // ---- street furniture: statues, fountains, bus shelters, goals -------------------
  const statueBases = MONUMENTS.map(() => new Instances()), statues = MONUMENTS.map(() => new Instances());
  const fountains = new Instances(), fountainWater = new Instances();
  const shelters = new Instances(), shelterGlass = new Instances(), goals = new Instances();
  const solids: number[] = [];
  const glass: number[] = [];
  const at = (set: Instances, spot: { x: number; z: number; yaw: number }, y: number, ground: number, scale = 1) =>
    set.push(spot.x, y, spot.z, spot.yaw, toMerc * scale, scale, toMerc * scale, ground);
  for (const spot of streets.monuments) {
    const ground = groundAt(spot.x, spot.z);
    // one of the sculpted statues, the same one each time for this spot — the bronze can
    // fall; the stone base stays solid. fell: kind 4 on horseback (only tips), 3 the others;
    // field 6 is which model
    const model = monumentAt(spot.seed), m = MONUMENTS[model], top = monumentBaseTop(m);
    // every monument its own stone and metal (or marble)
    const [metal, stone] = monumentTones(spot.seed);
    statueBases[model].push(spot.x, 0, spot.z, spot.yaw, toMerc, 1, toMerc, ground, linear(PLINTH_TONES[stone]));
    statues[model].push(spot.x, top, spot.z, spot.yaw, toMerc, 1, toMerc, ground, linear(STATUE_TONES[metal]));
    const solid = solids.length / SOLID_STRIDE;
    solids.push(spot.x, spot.z, ground, m.half[0], m.half[1], spot.yaw, top);
    fell.push(m.rider ? PROP_KIND.rider : PROP_KIND.figure, spot.x, spot.z, ground, monumentHeight(m), statues[model].count - 1, model, solid);
  }
  for (const spot of streets.fountains) {
    const ground = groundAt(spot.x, spot.z);
    at(fountains, spot, 0, ground); at(fountainWater, spot, 0, ground);
    solids.push(spot.x, spot.z, ground, 3, 3, spot.yaw, 0.7);
  }
  for (const spot of streets.shelters) {
    const ground = groundAt(spot.x, spot.z);
    at(shelters, spot, 0, ground); at(shelterGlass, spot, 0, ground);
    const solid = solids.length / SOLID_STRIDE;
    solids.push(spot.x, spot.z, ground, 1.7, 0.75, spot.yaw, 2.6);
    glass.push(spot.x, spot.z, ground, spot.yaw);
    // glass slot in field 6 so a knock takes the panes with the frame
    fell.push(PROP_KIND.shelter, spot.x, spot.z, ground, 2.6, shelters.count - 1, shelterGlass.count - 1, solid);
  }
  for (const goal of furniture.goals) at(goals, goal, 0, groundAt(goal.x, goal.z), goal.scale);
  const bins = new Instances(), dumpsters = new Instances();
  for (const s of streets.bins) {
    const ground = groundAt(s.x, s.z);
    at(bins, s, 0, ground);
    fell.push(PROP_KIND.bin, s.x, s.z, ground, 1.1, bins.count - 1, -1, -1);
  }
  for (const s of streets.dumpsters) {
    const ground = groundAt(s.x, s.z);
    at(dumpsters, s, 0, ground);
    const solid = solids.length / SOLID_STRIDE;
    solids.push(s.x, s.z, ground, 0.85, 0.6, s.yaw, 1.3);
    fell.push(PROP_KIND.dumpster, s.x, s.z, ground, 1.3, dumpsters.count - 1, -1, solid);
  }
  return {
    flora: flora.map((f) => f.done(true)), preset: presetId, fence: fence.map((f) => f.done(true)), lamps: lamps.done(), railMasts: railMasts.done(),
    statueBases: statueBases.map((s) => s.done(true)), statues: statues.map((s) => s.done(true)),
    fountains: fountains.done(), fountainWater: fountainWater.done(), shelters: shelters.done(), shelterGlass: shelterGlass.done(), goals: goals.done(),
    bins: bins.done(), dumpsters: dumpsters.done(),
    solids: new Float32Array(solids), militaryFences: new Float32Array(militaryFences),
    glass: new Float32Array(glass),
    fell: new Float32Array(fell), lampLight,
  };
}

export function vegetationTransferables(v: VegetationData): ArrayBuffer[] {
  const out: ArrayBuffer[] = [];
  for (const set of [...v.flora, ...v.fence, v.lamps, v.railMasts, ...v.statueBases, ...v.statues, v.fountains, v.fountainWater, v.shelters, v.shelterGlass, v.goals, v.bins, v.dumpsters]) {
    out.push(set.matrices.buffer as ArrayBuffer, set.ground.buffer as ArrayBuffer);
    for (const extra of [set.colors, set.bark, set.traits]) if (extra) out.push(extra.buffer as ArrayBuffer);
  }
  out.push(v.fell.buffer as ArrayBuffer, v.lampLight.buffer as ArrayBuffer, v.solids.buffer as ArrayBuffer, v.glass.buffer as ArrayBuffer, v.militaryFences.buffer as ArrayBuffer);
  return out;
}
