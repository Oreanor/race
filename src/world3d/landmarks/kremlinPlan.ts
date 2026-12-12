import type { LandmarkSolid } from './registry.ts';
import { KREMLIN_GROUND, KREMLIN_TOWER_SITES, type KremlinTowerSite } from './kremlinLayout.ts';

// The Moscow Kremlin as the game draws it (a simplified fortress, not a survey): the twenty
// towers where OSM has them (kremlinLayout, baked from the tiles), the wall straight from tower
// to tower round the hill, Kutafya out front on its bridge to the Trinity gate. Plain data and
// arithmetic, no three.js: the registry (and with it the tile worker) reads the solids and the
// ground it clears from here; landmarks/kremlin builds the meshes.
//
// Frame: x east, z south, metres from the anchor; y up from the ground at the anchor. Every
// part rises and falls with the relief: `groundAt` is the ground over the anchor's at a point.
//
// Heights are the published ones rounded (Спасская 71 m with the star, Троицкая 80, Никольская
// 70, Боровицкая 54, Водовзводная 61.5, …; the wall 5–19 m, 3.5–6.5 m thick) — from memory of
// the standard references, NOT surveyed; the tiers' proportions are by eye from photos and the
// user's infographic «Что можно увидеть в главной крепости нашей страны».

export type KremlinTier = { shape: 'square' | 'oct' | 'round'; scale: number; top: number };

export type KremlinTowerSpec = {
  body: 'square' | 'round';
  /** the main shaft's top over the ground (m) */
  shaft: number;
  /** a gate tower's forward works: the whole OSM footprint up to this height, the shaft square on it */
  annex?: number;
  tiers: KremlinTier[];
  /** the tented roof: its sides and its tip; null: none (Кутафья's crown) */
  tent: { sides: 4 | 8; top: number } | null;
  crown: 'star' | 'vane' | 'none';
  /** the very top: the star's or the vane's tip (m) */
  crownTop: number;
  starSpan?: number;
  /** the tier (index) whose four sides carry clock faces */
  clock?: number;
  /** the upper tiers in white stone (Кутафья) */
  whiteTiers?: boolean;
};

const sq = (scale: number, top: number): KremlinTier => ({ shape: 'square', scale, top });
const oct = (scale: number, top: number): KremlinTier => ({ shape: 'oct', scale, top });

export const KREMLIN_TOWERS: Record<string, KremlinTowerSpec> = {
  'Спасская': { body: 'square', annex: 12, shaft: 28, tiers: [sq(0.82, 36), sq(0.64, 44), oct(0.5, 52)], tent: { sides: 8, top: 65 }, crown: 'star', crownTop: 71, starSpan: 3.75, clock: 0 },
  'Царская': { body: 'square', shaft: 13, tiers: [sq(0.85, 14.6)], tent: { sides: 4, top: 16.3 }, crown: 'vane', crownTop: 17.6 },
  'Набатная': { body: 'square', shaft: 17, tiers: [sq(0.75, 22)], tent: { sides: 4, top: 35.5 }, crown: 'vane', crownTop: 38 },
  'Константино-Еленинская': { body: 'square', shaft: 18, tiers: [sq(0.75, 24)], tent: { sides: 4, top: 35 }, crown: 'vane', crownTop: 36.8 },
  'Беклемишевская': { body: 'round', shaft: 24, tiers: [oct(0.62, 31)], tent: { sides: 8, top: 44 }, crown: 'vane', crownTop: 46.4 },
  'Петровская': { body: 'square', shaft: 14, tiers: [sq(0.72, 18.5)], tent: { sides: 8, top: 25.5 }, crown: 'vane', crownTop: 27.2 },
  'Вторая безымянная': { body: 'square', shaft: 14, tiers: [sq(0.72, 19)], tent: { sides: 8, top: 28 }, crown: 'vane', crownTop: 30.2 },
  'Первая безымянная': { body: 'square', shaft: 15, tiers: [sq(0.72, 20)], tent: { sides: 4, top: 32 }, crown: 'vane', crownTop: 34.2 },
  'Тайницкая': { body: 'square', shaft: 17, tiers: [sq(0.72, 24)], tent: { sides: 4, top: 36 }, crown: 'vane', crownTop: 38.4 },
  'Благовещенская': { body: 'square', shaft: 15, tiers: [sq(0.75, 20)], tent: { sides: 4, top: 29 }, crown: 'vane', crownTop: 30.7 },
  'Водовзводная': { body: 'round', shaft: 26, tiers: [oct(0.62, 36), oct(0.48, 42)], tent: { sides: 8, top: 57 }, crown: 'star', crownTop: 61.5, starSpan: 3 },
  'Боровицкая': { body: 'square', annex: 9, shaft: 17, tiers: [sq(0.82, 24), sq(0.66, 30), sq(0.5, 35), oct(0.38, 40)], tent: { sides: 8, top: 50 }, crown: 'star', crownTop: 54, starSpan: 3.2 },
  'Оружейная': { body: 'square', shaft: 16, tiers: [sq(0.75, 21)], tent: { sides: 4, top: 31 }, crown: 'vane', crownTop: 32.7 },
  'Комендантская': { body: 'square', shaft: 20, tiers: [sq(0.75, 26)], tent: { sides: 4, top: 39 }, crown: 'vane', crownTop: 41.3 },
  'Троицкая': { body: 'square', annex: 14, shaft: 30, tiers: [sq(0.8, 40), sq(0.62, 50), oct(0.48, 58)], tent: { sides: 8, top: 74 }, crown: 'star', crownTop: 80, starSpan: 3.5 },
  'Средняя Арсенальная': { body: 'square', annex: 6, shaft: 18, tiers: [sq(0.75, 24)], tent: { sides: 4, top: 37 }, crown: 'vane', crownTop: 38.9 },
  'Угловая Арсенальная': { body: 'round', shaft: 30, tiers: [oct(0.6, 38), oct(0.46, 43)], tent: { sides: 8, top: 57 }, crown: 'vane', crownTop: 60.2 },
  'Никольская': { body: 'square', annex: 12, shaft: 28, tiers: [oct(0.62, 42)], tent: { sides: 8, top: 63 }, crown: 'star', crownTop: 70, starSpan: 3.75 },
  'Сенатская': { body: 'square', shaft: 17, tiers: [sq(0.75, 22)], tent: { sides: 4, top: 32.5 }, crown: 'vane', crownTop: 34.3 },
  'Кутафья': { body: 'square', shaft: 10, tiers: [sq(0.92, 13.5)], tent: null, crown: 'none', crownTop: 13.5, whiteTiers: true },
};

/** the wall's round, tower to tower (Кутафья stands out front, on its bridge) */
const LOOP = [
  'Спасская', 'Царская', 'Набатная', 'Константино-Еленинская', 'Беклемишевская', 'Петровская',
  'Вторая безымянная', 'Первая безымянная', 'Тайницкая', 'Благовещенская', 'Водовзводная',
  'Боровицкая', 'Оружейная', 'Комендантская', 'Троицкая', 'Средняя Арсенальная',
  'Угловая Арсенальная', 'Никольская', 'Сенатская',
];

/** the wall's height over the ground from each tower to the next: tallest on Red Square, lowest along the river */
const WALL_HEIGHT: Record<string, number> = {
  'Спасская': 12.5, 'Царская': 12.5, 'Набатная': 13, 'Константино-Еленинская': 13,
  'Беклемишевская': 10, 'Петровская': 10, 'Вторая безымянная': 10, 'Первая безымянная': 10, 'Тайницкая': 10, 'Благовещенская': 10,
  'Водовзводная': 11, 'Боровицкая': 11, 'Оружейная': 11, 'Комендантская': 11, 'Троицкая': 11, 'Средняя Арсенальная': 11,
  'Угловая Арсенальная': 12.5, 'Никольская': 12.5, 'Сенатская': 12.5,
};

export const KREMLIN_WALL = { thickness: 4.5, merlonHeight: 2.4, merlonWidth: 1.5, merlonPitch: 2.15, merlonDepth: 0.65, notch: 0.7 };
export const KREMLIN_BRIDGE = { width: 7, parapet: 1.3, deck: 0.6 };

/** The ground over the anchor's at a point (m): the baked grid, bilinear, held at its edge. */
export function groundAt(x: number, z: number) {
  const g = KREMLIN_GROUND;
  const fx = Math.min(g.nx - 1.0001, Math.max(0, (x - g.x0) / g.step));
  const fz = Math.min(g.nz - 1.0001, Math.max(0, (z - g.z0) / g.step));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const h = (a: number, b: number) => g.heights[b * g.nx + a];
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}

export type KremlinTower = KremlinTowerSite & {
  spec: KremlinTowerSpec;
  yaw: number;
  hx: number;
  hz: number;
  /** the ground at its middle over the anchor's */
  ground: number;
  /** how far from its middle the wall's merlons keep off (m) */
  reach: number;
};

export const kremlinTowers: KremlinTower[] = KREMLIN_TOWER_SITES.map((site) => {
  const spec = KREMLIN_TOWERS[site.name];
  if (!spec) throw new Error(`No spec for ${site.name}`);
  const hx = Math.max(2, site.hx ?? 5), hz = Math.max(2, site.hz ?? 5);
  return { ...site, spec, yaw: site.yaw ?? 0, hx, hz, ground: groundAt(site.x, site.z), reach: Math.hypot(hx, hz) * (spec.body === 'round' ? 0.72 : 0.62) + 0.8 };
});

const towerByName = new Map(kremlinTowers.map((t) => [t.name, t]));
const tower = (name: string) => {
  const t = towerByName.get(name);
  if (!t) throw new Error(`No tower ${name}`);
  return t;
};

export type KremlinWallRun = {
  from: KremlinTower;
  to: KremlinTower;
  height: number;
  /** unit along (from → to) and out of the fortress, in x, z */
  along: [number, number];
  out: [number, number];
  length: number;
};

/** The wall's runs round the loop, each with its way out (away from the fortress's middle). */
export const kremlinWall: KremlinWallRun[] = (() => {
  const ring = LOOP.map(tower);
  let area = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    area += a.x * b.z - b.x * a.z;
  }
  // area > 0: the loop turns from +x to +z (clockwise seen from above, z south); its outside is then (along.z, −along.x)
  const side = area > 0 ? 1 : -1;
  return ring.map((from, i) => {
    const to = ring[(i + 1) % ring.length];
    const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz);
    const along: [number, number] = [dx / length, dz / length];
    return { from, to, height: WALL_HEIGHT[from.name], along, out: [along[1] * side, -along[0] * side], length };
  });
})();

/** Троицкий мост: Кутафья to the Trinity gate, its deck sloping from the one's ground to the other's */
export const kremlinBridge = { from: tower('Кутафья'), to: tower('Троицкая') };

/** A tower's footprint ring (frame metres), grown by `pad`: its box, or an octagon for a round one. */
export function towerRing(t: KremlinTower, pad = 0, wholeFootprint = true): [number, number][] {
  const c = Math.cos(t.yaw), s = Math.sin(t.yaw);
  const put = (u: number, v: number): [number, number] => [t.x + u * c - v * s, t.z + u * s + v * c];
  if (t.spec.body === 'round') {
    const r = Math.max(t.hx, t.hz) + pad;
    return Array.from({ length: 8 }, (_, k) => put(Math.cos((k + 0.5) / 8 * Math.PI * 2) * r, Math.sin((k + 0.5) / 8 * Math.PI * 2) * r));
  }
  const shaft = t.spec.annex && !wholeFootprint ? Math.min(t.hx, t.hz) : 0;
  const hx = (shaft || t.hx) + pad, hz = (shaft || t.hz) + pad;
  return [put(-hx, -hz), put(hx, -hz), put(hx, hz), put(-hx, hz)];
}

/** A band `half` either side of the line a → b (frame metres), ends included. */
function band(a: [number, number], b: [number, number], half: number): [number, number][] {
  const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
  const nx = -dz / l * half, nz = dx / l * half;
  return [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]];
}

/** Where the tiles' own parts give way: the towers (a little grown), the wall's line, the bridge. OSM's wall
 *  may bow a few metres off a straight run: the band is wider than the wall. */
export const kremlinClear: [number, number][][] = [
  ...kremlinTowers.map((t) => towerRing(t, 2)),
  ...kremlinWall.map((w) => band([w.from.x, w.from.z], [w.to.x, w.to.z], 6)),
  band([kremlinBridge.from.x, kremlinBridge.from.z], [kremlinBridge.to.x, kremlinBridge.to.z], KREMLIN_BRIDGE.width / 2 + 2),
];

/** What a car hits: the wall in pieces (each at its own ground), the towers' shafts, the bridge. */
export const kremlinSolids: LandmarkSolid[] = (() => {
  const out: LandmarkSolid[] = [];
  const W = KREMLIN_WALL;
  for (const w of kremlinWall) {
    const pieces = Math.max(1, Math.ceil(w.length / 25));
    for (let k = 0; k < pieces; k++) {
      const t0 = k / pieces, t1 = (k + 1) / pieces;
      const a: [number, number] = [w.from.x + (w.to.x - w.from.x) * t0, w.from.z + (w.to.z - w.from.z) * t0];
      const b: [number, number] = [w.from.x + (w.to.x - w.from.x) * t1, w.from.z + (w.to.z - w.from.z) * t1];
      out.push({ rings: [band(a, b, W.thickness / 2)], base: -4, top: w.height + W.merlonHeight, lift: groundAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) });
    }
  }
  for (const t of kremlinTowers) {
    out.push({ rings: [towerRing(t, 0, false)], base: -6, top: t.spec.shaft, lift: t.ground });
    if (t.spec.annex) out.push({ rings: [towerRing(t)], base: -6, top: t.spec.annex, lift: t.ground });
  }
  const { from, to } = kremlinBridge;
  for (let k = 0; k < 3; k++) {
    const t0 = k / 3, t1 = (k + 1) / 3, tm = (t0 + t1) / 2;
    const at = (t: number): [number, number] => [from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t];
    out.push({ rings: [band(at(t0), at(t1), KREMLIN_BRIDGE.width / 2)], base: -10, top: KREMLIN_BRIDGE.deck + KREMLIN_BRIDGE.parapet, lift: from.ground + (to.ground - from.ground) * tm });
  }
  return out;
})();

/** The model's box: the towers' reach and the tallest crown. */
export const kremlinBounds: [number, number, number, number, number, number] = (() => {
  const b: [number, number, number, number, number, number] = [Infinity, -10, Infinity, -Infinity, 0, -Infinity];
  for (const t of kremlinTowers) {
    const r = Math.hypot(t.hx, t.hz);
    b[0] = Math.min(b[0], t.x - r); b[2] = Math.min(b[2], t.z - r);
    b[3] = Math.max(b[3], t.x + r); b[5] = Math.max(b[5], t.z + r);
    b[4] = Math.max(b[4], t.spec.crownTop + t.ground);
  }
  return b.map((v) => Math.round(v * 10) / 10) as typeof b;
})();
