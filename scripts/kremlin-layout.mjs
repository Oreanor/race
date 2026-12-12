// Bakes the Moscow Kremlin's plan into src/world3d/landmarks/kremlinLayout.ts from the very
// tiles the game draws (OpenFreeMap vector tiles, terrarium DEM at z14):
//  - each tower where its OSM POI stands, its footprint's size and turn from the ground-level
//    building part under that point (OSM's tallest part over it: its height);
//  - the ground's height round the fortress on a grid, relative to the anchor.
// Run: node scripts/kremlin-layout.mjs   (needs network; overpass is not used)

import { writeFileSync } from 'node:fs';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader as Pbf } from 'pbf';
import sharp from 'sharp';

const Z = 14;
const ANCHOR = [37.6175, 55.7516];
const BOX = { west: 37.6095, east: 37.6250, south: 55.7470, north: 55.7560 };
const TOWERS = [
  'Спасская', 'Царская', 'Набатная', 'Константино-Еленинская', 'Беклемишевская', 'Петровская',
  'Вторая безымянная', 'Первая безымянная', 'Тайницкая', 'Благовещенская', 'Водовзводная',
  'Боровицкая', 'Оружейная', 'Комендантская', 'Троицкая', 'Средняя Арсенальная',
  'Угловая Арсенальная', 'Никольская', 'Сенатская', 'Кутафья',
];

const M_PER_DEG = 111_194.9;
const cosA = Math.cos(ANCHOR[1] * Math.PI / 180);
/** the landmark frame (heading 0): x east, z south, metres from the anchor */
const frame = (lng, lat) => [(lng - ANCHOR[0]) * M_PER_DEG * cosA, -(lat - ANCHOR[1]) * M_PER_DEG];
const unframe = (x, z) => [ANCHOR[0] + x / (M_PER_DEG * cosA), ANCHOR[1] - z / M_PER_DEG];

const n = 2 ** Z;
const tileX = (lng) => (lng + 180) / 360 * n;
const tileY = (lat) => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n; };
const lngOf = (x) => x / n * 360 - 180;
const latOf = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI;

const tiles = [];
for (let x = Math.floor(tileX(BOX.west)); x <= Math.floor(tileX(BOX.east)); x++)
  for (let y = Math.floor(tileY(BOX.north)); y <= Math.floor(tileY(BOX.south)); y++) tiles.push([x, y]);

const tj = await (await fetch('https://tiles.openfreemap.org/planet')).json();
const template = tj.tiles[0];

const pois = new Map();
const parts = [];
for (const [x, y] of tiles) {
  const buf = new Uint8Array(await (await fetch(template.replace('{z}', Z).replace('{x}', x).replace('{y}', y))).arrayBuffer());
  const vt = new VectorTile(new Pbf(buf));
  const toFrame = (p, extent) => frame(lngOf(x + p.x / extent), latOf(y + p.y / extent));
  const P = vt.layers.poi;
  for (let i = 0; P && i < P.length; i++) {
    const f = P.feature(i);
    const name = String(f.properties['name:ru'] ?? f.properties.name ?? '');
    const tower = TOWERS.find((t) => name === `${t} башня`);
    if (!tower) continue;
    const at = toFrame(f.loadGeometry()[0][0], P.extent);
    // a tile's buffer repeats its neighbours' points: the one inside its own tile wins
    const g = f.loadGeometry()[0][0];
    const own = g.x >= 0 && g.y >= 0 && g.x < P.extent && g.y < P.extent;
    if (own || !pois.has(tower)) pois.set(tower, at);
  }
  const B = vt.layers.building;
  for (let i = 0; B && i < B.length; i++) {
    const f = B.feature(i);
    for (const ring of f.loadGeometry()) {
      if (ring.length < 4) continue;
      parts.push({ ring: ring.map((p) => toFrame(p, B.extent)), base: Number(f.properties.render_min_height ?? 0), top: Number(f.properties.render_height ?? 0) });
    }
  }
}

const inside = ([x, z], ring) => {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
};
const area = (ring) => { let s = 0; for (let i = 0; i < ring.length; i++) { const a = ring[i], b = ring[(i + 1) % ring.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s / 2); };

/** the smallest box round a ring over its edges' directions: its turn and half sizes */
function fitBox(ring) {
  let best = null;
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i], b = ring[i + 1];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.5) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of ring) {
      const u = x * ux + z * uz, v = -x * uz + z * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const a2 = (u1 - u0) * (v1 - v0);
    if (!best || a2 < best.area) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
      best = { area: a2, yaw: Math.atan2(uz, ux), hx: (u1 - u0) / 2, hz: (v1 - v0) / 2, cx: cu * ux - cv * uz, cz: cu * uz + cv * ux };
    }
  }
  return best;
}

const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;
const towers = [];
for (const name of TOWERS) {
  const at = pois.get(name);
  if (!at) { console.warn('no POI for', name); continue; }
  const over = parts.filter((p) => inside(at, p.ring));
  const foot = over.filter((p) => p.base < 0.5).sort((a, b) => area(b.ring) - area(a.ring))[0];
  const box = foot ? fitBox(foot.ring) : null;
  const height = over.reduce((m, p) => Math.max(m, p.top), 0);
  towers.push({
    name,
    x: round(box ? box.cx : at[0]), z: round(box ? box.cz : at[1]),
    // the turn folded into [0, π/2): a square tower's sides
    yaw: box ? round(((box.yaw % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2), 3) : null,
    hx: box ? round(box.hx) : null, hz: box ? round(box.hz) : null,
    osmHeight: height ? round(height) : null,
  });
  console.log(name.padEnd(24), towers.at(-1));
}

// the ground: terrarium z14, bilinear, on a 20 m grid over the fortress
const dems = new Map();
async function dem(x, y) {
  const key = `${x}/${y}`;
  if (!dems.has(key)) {
    const png = await (await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`)).arrayBuffer();
    const { data, info } = await sharp(Buffer.from(png)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const h = new Float32Array(info.width * info.height);
    for (let i = 0; i < h.length; i++) h[i] = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768;
    dems.set(key, { h, size: info.width });
  }
  return dems.get(key);
}
async function height(lng, lat) {
  const fx = tileX(lng), fy = tileY(lat);
  const tx = Math.floor(fx), ty = Math.floor(fy);
  const d = await dem(tx, ty);
  // pixel centres (the game's sampleDem reads pixel centres too)
  const px = Math.min(d.size - 1.001, Math.max(0, (fx - tx) * d.size - 0.5)), py = Math.min(d.size - 1.001, Math.max(0, (fy - ty) * d.size - 0.5));
  const x0 = Math.floor(px), y0 = Math.floor(py), u = px - x0, v = py - y0;
  const at = (x, y) => d.h[y * d.size + x];
  return (at(x0, y0) * (1 - u) + at(x0 + 1, y0) * u) * (1 - v) + (at(x0, y0 + 1) * (1 - u) + at(x0 + 1, y0 + 1) * u) * v;
}
const STEP = 20;
const [gx0, gz0] = frame(BOX.west, BOX.north), [gx1, gz1] = frame(BOX.east, BOX.south);
const x0 = Math.floor(gx0 / STEP) * STEP, z0 = Math.floor(gz0 / STEP) * STEP;
const nx = Math.ceil((gx1 - x0) / STEP) + 1, nz = Math.ceil((gz1 - z0) / STEP) + 1;
const zero = await height(...ANCHOR);
const grid = [];
for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) grid.push(round(await height(...unframe(x0 + i * STEP, z0 + j * STEP)) - zero));
console.log('ground', nx, '×', nz, 'from', Math.min(...grid), 'to', Math.max(...grid), 'm');

const out = `// GENERATED by scripts/kremlin-layout.mjs from OpenFreeMap tiles (OSM) and the terrarium DEM — do not edit by hand.
// The Kremlin's towers (where their POIs stand; size and turn from the ground-level OSM part under
// each) and the ground round it, in the landmark's frame: x east, z south, metres from the anchor.

export type KremlinTowerSite = {
  name: string;
  x: number;
  z: number;
  /** the turn of its sides from east, radians in [0, π/2); null: no OSM footprint found */
  yaw: number | null;
  /** half sizes along its sides (m); null: no footprint */
  hx: number | null;
  hz: number | null;
  /** OSM's tallest part over it (m), for reference */
  osmHeight: number | null;
};

export const KREMLIN_ANCHOR: [number, number] = ${JSON.stringify(ANCHOR)};

export const KREMLIN_TOWER_SITES: KremlinTowerSite[] = [
${towers.map((t) => `  ${JSON.stringify(t)},`).join('\n')}
];

/** The ground's height over the anchor's (m) on a ${STEP} m grid: row by row from (x0, z0) east, then south. */
export const KREMLIN_GROUND = {
  x0: ${x0}, z0: ${z0}, step: ${STEP}, nx: ${nx}, nz: ${nz},
  heights: [${grid.join(',')}],
};
`;
writeFileSync(new URL('../src/world3d/landmarks/kremlinLayout.ts', import.meta.url), out);
console.log('written');
