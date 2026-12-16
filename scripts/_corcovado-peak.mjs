// One-off: where the z14 terrain grid peaks around Christ the Redeemer.
import zlib from 'node:zlib';
import { decodeTerrarium, sampleDem, DEM_SIZE } from '../src/world3d/tiles/dem.ts';
import { mercatorX, mercatorY, lngFromMercator, latFromMercator, tileAt, tileCorner, tileSpan, WORLD_SIZE } from '../src/world3d/mercator.ts';

import { LANDMARKS } from '../src/world3d/landmarks/registry.ts';
const ANCHOR = LANDMARKS.find(l => l.id === 'christ_the_redeemer').anchor;
const GRID = 64;

function decodePng(buf) {
  let o = 8;
  const chunks = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString('ascii', o + 4, o + 8);
    chunks.push({ type, data: buf.subarray(o + 8, o + 8 + len) });
    o += 12 + len;
  }
  const ihdr = chunks.find((c) => c.type === 'IHDR').data;
  const w = ihdr.readUInt32BE(0), h = ihdr.readUInt32BE(4);
  const colorType = ihdr[8 + 1];
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const raw = zlib.inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  const stride = w * bpp;
  const out = Buffer.alloc(w * h * 4);
  let p = 0;
  const paeth = (a, b, c) => {
    const q = a + b - c;
    const pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < h; y++) {
    const filter = raw[p++];
    const rowStart = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? out[rowStart + x - bpp] : 0;
      const up = y > 0 ? out[rowStart - stride + x] : 0;
      const ul = y > 0 && x >= bpp ? out[rowStart - stride + x - bpp] : 0;
      let v = raw[p++];
      if (filter === 1) v = (v + left) & 255;
      else if (filter === 2) v = (v + up) & 255;
      else if (filter === 3) v = (v + ((left + up) >> 1)) & 255;
      else if (filter === 4) v = (v + paeth(left, up, ul)) & 255;
      out[rowStart + x] = v;
    }
  }
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    if (bpp === 3) { rgba[i * 4] = out[i * 3]; rgba[i * 4 + 1] = out[i * 3 + 1]; rgba[i * 4 + 2] = out[i * 3 + 2]; rgba[i * 4 + 3] = 255; }
    else { rgba[i * 4] = out[i * bpp]; rgba[i * 4 + 1] = out[i * bpp + 1]; rgba[i * 4 + 2] = out[i * bpp + 2]; rgba[i * 4 + 3] = bpp === 4 ? out[i * bpp + 3] : 255; }
  }
  return { w, h, rgba };
}

const tile = tileAt(ANCHOR[0], ANCHOR[1], 14);
const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${tile.z}/${tile.x}/${tile.y}.png`;
const png = Buffer.from(await (await fetch(url)).arrayBuffer());
const { rgba } = decodePng(png);
const dem = decodeTerrarium(rgba);
const span = tileSpan(14);
const [west, north] = tileCorner(tile);
const n = GRID + 1;
const H = new Float32Array(n * n);
for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = sampleDem(dem, i / GRID * DEM_SIZE, j / GRID * DEM_SIZE);

function lngLatOf(i, j) {
  const x = west + i / GRID * span;
  const y = north - j / GRID * span;
  return [lngFromMercator(x), latFromMercator(y)];
}
function cellOf(lng, lat) {
  const u = (mercatorX(lng) - west) / span;
  const v = (north - mercatorY(lat)) / span;
  return { u, v, x: u * GRID, y: v * GRID };
}
function heightAt(lng, lat) {
  const { x, y } = cellOf(lng, lat);
  const i = Math.min(GRID - 1, Math.floor(x)), j = Math.min(GRID - 1, Math.floor(y));
  const fu = x - i, fv = y - j;
  const ha = H[j * n + i], hb = H[j * n + i + 1], hc = H[(j + 1) * n + i], hd = H[(j + 1) * n + i + 1];
  const h = fu + fv <= 1 ? ha + (hb - ha) * fu + (hc - ha) * fv : hd + (hc - hd) * (1 - fu) + (hb - hd) * (1 - fv);
  return { h, i, j, fu, fv, ha, hb, hc, hd, tri: fu + fv <= 1 ? 'NW' : 'SE' };
}

const here = heightAt(ANCHOR[0], ANCHOR[1]);
const cos = Math.cos(ANCHOR[1] * Math.PI / 180);
const mPerDegLng = 111194.9 * cos;
const mPerDegLat = 111194.9;

let peak = { h: -Infinity, i: 0, j: 0 };
const near = [];
for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
  const h = H[j * n + i];
  const [lng, lat] = lngLatOf(i, j);
  const east = (lng - ANCHOR[0]) * mPerDegLng;
  const northM = (lat - ANCHOR[1]) * mPerDegLat;
  const d = Math.hypot(east, northM);
  if (d < 400 && h > peak.h) peak = { h, i, j, lng, lat, east, northM, d };
  if (d < 180) near.push({ h: Math.round(h * 10) / 10, east: Math.round(east), north: Math.round(northM), d: Math.round(d) });
}
near.sort((a, b) => b.h - a.h);

const cell = span / GRID;
const atPeak = heightAt(peak.lng, peak.lat);
const drops = [];
for (const [di, dj, name] of [[1, 0, 'east'], [-1, 0, 'west'], [0, -1, 'north'], [0, 1, 'south'], [1, 1, 'se'], [-1, 1, 'sw'], [1, -1, 'ne'], [-1, -1, 'nw']]) {
  const h = H[(peak.j + dj) * n + (peak.i + di)];
  drops.push({ name, drop: Math.round((peak.h - h) * 10) / 10 });
}

// pixel peak within 600 m (the mesh peak is still a vertex; this checks the DEM agrees)
let pix = { h: -Infinity };
for (let py = 0; py < DEM_SIZE; py++) for (let px = 0; px < DEM_SIZE; px++) {
  const h = dem[py * DEM_SIZE + px];
  const x = west + (px + 0.5) / DEM_SIZE * span;
  const y = north - (py + 0.5) / DEM_SIZE * span;
  const lng = lngFromMercator(x), lat = latFromMercator(y);
  const east = (lng - ANCHOR[0]) * mPerDegLng;
  const northM = (lat - ANCHOR[1]) * mPerDegLat;
  const d = Math.hypot(east, northM);
  if (d < 600 && h > pix.h) pix = { h, east, northM, d, lng, lat };
}

const { VectorTile } = await import('@mapbox/vector-tile');
const { PbfReader: Pbf } = await import('pbf');
const { roadSegments, roadMask } = await import('../src/world3d/tiles/groundVector.ts');
const pbfUrl = `https://tiles.openfreemap.org/planet/14/${tile.x}/${tile.y}.pbf`;
const pbf = new Pbf(Buffer.from(await (await fetch(pbfUrl)).arrayBuffer()));
const vt = new VectorTile(pbf);

const enOf = (lng, lat) => [(lng - ANCHOR[0]) * mPerDegLng, (lat - ANCHOR[1]) * mPerDegLat];
const lines = [];
const layer = vt.layers.transportation;
if (layer) {
  const k = span / layer.extent;
  for (let f = 0; f < layer.length; f++) {
    const feature = layer.feature(f);
    if (feature.type !== 2) continue;
    const p = feature.properties;
    for (const line of feature.loadGeometry()) {
      const pts = line.map((q) => {
        const x = west + q.x * k, y = north - q.y * k;
        const lng = lngFromMercator(x), lat = latFromMercator(y);
        const [east, northM] = enOf(lng, lat);
        return { lng, lat, east, north: northM, h: heightAt(lng, lat).h, d: Math.hypot(east, northM) };
      });
      if (pts.some((q) => q.d < 800)) lines.push({ cls: String(p.class), sub: String(p.subclass ?? ''), brunnel: p.brunnel ?? '', pts });
    }
  }
}
const hairpins = [];
for (const line of lines) {
  const pts = line.pts;
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    if (b.d > 600) continue;
    const v1x = b.east - a.east, v1y = b.north - a.north;
    const v2x = c.east - b.east, v2y = c.north - b.north;
    const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
    if (l1 < 6 || l2 < 6) continue;
    const turn = Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)))) * 180 / Math.PI;
    if (turn > 60) hairpins.push({ cls: line.cls, sub: line.sub, turn: Math.round(turn), h: Math.round(b.h), east: Math.round(b.east), north: Math.round(b.north), lng: +b.lng.toFixed(6), lat: +b.lat.toFixed(6) });
  }
}
hairpins.sort((a, b) => b.h - a.h || b.turn - a.turn);
let highRoad = null;
for (const line of lines) for (const q of line.pts) {
  if (q.d > 600) continue;
  if (!highRoad || q.h > highRoad.h) highRoad = { cls: line.cls, sub: line.sub, h: Math.round(q.h), east: Math.round(q.east), north: Math.round(q.north), lng: +q.lng.toFixed(6), lat: +q.lat.toFixed(6) };
}
console.log('HAIRPINS', JSON.stringify(hairpins.slice(0, 18), null, 2));
console.log('HIGHROAD', JSON.stringify(highRoad));

const metersScale = Math.cos(ANCHOR[1] * Math.PI / 180);
const mask = roadMask(GRID, span / GRID, roadSegments(vt, span, metersScale));
const roadAt = (i, j) => mask[j * n + i] === 1;

console.log(JSON.stringify({
  tile, url,
  spanM: Math.round(span * cos),
  cellM: Math.round(cell * cos),
  anchor: { ...here, h: Math.round(here.h * 10) / 10 },
  corners: { ha: Math.round(here.ha), hb: Math.round(here.hb), hc: Math.round(here.hc), hd: Math.round(here.hd) },
  peakWithin400m: { ...peak, h: Math.round(peak.h * 10) / 10, east: Math.round(peak.east), north: Math.round(peak.northM), d: Math.round(peak.d) },
  atPeak: { h: Math.round(atPeak.h * 10) / 10, fu: atPeak.fu, fv: atPeak.fv, tri: atPeak.tri },
  drops,
  pixelPeak600m: { h: Math.round(pix.h * 10) / 10, east: Math.round(pix.east), north: Math.round(pix.northM), d: Math.round(pix.d), lng: pix.lng, lat: pix.lat },
  roadOnAnchorCell: [[here.i, here.j], [here.i + 1, here.j], [here.i, here.j + 1], [here.i + 1, here.j + 1]].map(([i, j]) => roadAt(i, j)),
  roadOnPeak: roadAt(peak.i, peak.j),
  highestNear: near.slice(0, 8),
}, null, 2));
