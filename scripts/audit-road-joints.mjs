// Offline audit of barrier joints on real cached tiles. Run city-samples.mjs once first, then:
// node --experimental-strip-types scripts/audit-road-joints.mjs [city] [--list]
// A hole: two open barrier ends close together at one height. A stub: a short barrier
// with both ends open. Both are what a player sees as a torn guard rail.
import { existsSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { area, cache, cities, key } from './city-samples.mjs';
import '../tests/register-game.mjs';
const { buildWorldTile } = await import('../src/world3d/tiles/worldTile.ts');
const { decodeTerrarium, padDem } = await import('../src/world3d/tiles/dem.ts');
const { lngFromMercator, latFromMercator, tileSpan } = await import('../src/world3d/mercator.ts');
const offsets = { nw: [-1, -1], n: [0, -1], ne: [1, -1], w: [-1, 0], e: [1, 0], sw: [-1, 1], s: [0, 1], se: [1, 1] };
const inputs = new Map();
async function load(t) {
  const k = key(t);
  if (!inputs.has(k)) {
    const raw = readFileSync(cache + k + '.pbf');
    inputs.set(k, { buffer: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length),
      dem: decodeTerrarium(await sharp(cache + k + '.png', { ignoreIcc: true }).ensureAlpha().raw().toBuffer()) });
  }
  return inputs.get(k);
}
export async function build(tile, region = 'Portugal') {
  const own = await load(tile), sides = {}, neighbours = [];
  for (const [name, [dx, dy]] of Object.entries(offsets)) {
    const t = { ...tile, x: tile.x + dx, y: tile.y + dy };
    if (!existsSync(cache + key(t) + '.pbf') || !existsSync(cache + key(t) + '.png')) continue;
    const n = await load(t);
    neighbours.push({ ...n, dx, dy });
    sides[name] = n.dem;
  }
  return buildWorldTile(own.buffer.slice(0), tile, { grid: 64, chunks: 4, inset: 0, region, dem: padDem(own.dem, sides), neighbours });
}
export function barriers(data) {
  const s = data.bridgeSolids, m = data.metersScale, walls = [];
  for (let i = 0; i < s.length; i += 13) {
    if (s[i + 12] || Math.abs(s[i + 9] - s[i + 8] - 0.7) > 0.001 || Math.abs(s[i + 11] - s[i + 10] - 0.7) > 0.001) continue;
    walls.push({ a: [s[i] * m, s[i + 1] * m, s[i + 8]], b: [s[i + 2] * m, s[i + 3] * m, s[i + 10]], ib: [s[i + 4] * m, s[i + 5] * m], ia: [s[i + 6] * m, s[i + 7] * m], bevel: s[i] === s[i + 6] && s[i + 1] === s[i + 7] });
  }
  const real = walls.filter(w => !w.bevel), id = p => Math.round(p[0] * 50) + ',' + Math.round(p[1] * 50);
  const at = new Map();
  real.forEach((w, i) => [w.a, w.b].forEach(p => (at.get(id(p)) ?? at.set(id(p), []).get(id(p))).push([i, p])));
  const root = real.map((_, i) => i), find = i => root[i] === i ? i : root[i] = find(root[i]);
  const open = [];
  for (const list of at.values()) list.forEach(([i, p]) => {
    const mates = list.filter(([j, q]) => j !== i && Math.abs(p[2] - q[2]) < 0.5);
    if (!mates.length) open.push({ i, p, inner: p === real[i].a ? real[i].ia : real[i].ib });
    for (const [j] of mates) root[find(i)] = find(j);
  });
  const length = new Map();
  real.forEach((w, i) => length.set(find(i), (length.get(find(i)) ?? 0) + Math.hypot(w.a[0] - w.b[0], w.a[1] - w.b[1])));
  const size = tileSpan(14) * m, inside = p => p[0] > 4 && p[1] > 4 && p[0] < size - 4 && p[1] < size - 4;
  const holes = [], stubs = [];
  for (let i = 0; i < open.length; i++) for (let j = i + 1; j < open.length; j++) {
    const p = open[i].p, q = open[j].p, d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    // the mouth of a narrow bridge: its two guards face each other across the way in
    const facing = (t, u) => (t.inner[0] - t.p[0]) * (u.p[0] - t.p[0]) + (t.inner[1] - t.p[1]) * (u.p[1] - t.p[1]) > 0.2 * d;
    if (d > 1 && facing(open[i], open[j]) && facing(open[j], open[i])) continue;
    if (open[i].i !== open[j].i && d < 4 && Math.abs(p[2] - q[2]) < 0.9 && inside(p)) holes.push({ p, q, d, same: find(open[i].i) === find(open[j].i) });
  }
  const ends = new Map();
  for (const o of open) ends.set(find(o.i), [...(ends.get(find(o.i)) ?? []), o.p]);
  for (const [k, list] of ends) if (list.every(inside) && length.get(k) < 25) stubs.push({ p: list[0], length: length.get(k) });
  return { walls: real.length, open: open.length, holes, stubs };
}
if (process.argv[1].endsWith('audit-road-joints.mjs')) {
  const only = process.argv[2]?.startsWith('--') ? undefined : process.argv[2];
  for (const city of cities) {
    if (only && city[0] !== only) continue;
    const sum = { tiles: 0, walls: 0, open: 0, holes: 0, stubs: 0 };
    for (const tile of area(city)) {
      const data = await build(tile, city[3]), r = barriers(data);
      sum.tiles++; sum.walls += r.walls; sum.open += r.open; sum.holes += r.holes.length; sum.stubs += r.stubs.length;
      if (process.argv.includes('--list')) for (const [kind, list] of [['hole', r.holes], ['stub', r.stubs]]) for (const { p, d, length } of list) {
        const m = data.metersScale;
        console.log(kind, (d ?? length).toFixed(2), key(tile), lngFromMercator(data.corner[0] + p[0] / m).toFixed(6), latFromMercator(data.corner[1] - p[1] / m).toFixed(6), 'h', p[2].toFixed(1));
      }
    }
    console.log(city[0], JSON.stringify(sum));
  }
}
