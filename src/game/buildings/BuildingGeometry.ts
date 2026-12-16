import { BoxGeometry, BufferGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PIECES, type MeshName } from './pieces.ts';

function box(w: number, h: number, d: number, x: number, y: number, z: number) {
  const geometry = new BoxGeometry(Math.max(0.02, w), Math.max(0.02, h), Math.max(0.02, d));
  geometry.translate(x, y, z);
  return geometry;
}

// A single box per plant unit. The top and the four sides use two padded
// patches of the same small texture (shared by every tile, no extra pass).
function ventBox() {
  const { w, h, d } = PIECES.vent;
  const g = box(w, h, d, 0, 0, 0);
  const { normal, uv } = g.attributes;
  for (let i = 0; i < uv.count; i++) {
    const row = normal.getY(i) > 0.5 ? 64 : 0;
    uv.setXY(i, (2 + uv.getX(i) * 124) / 128, (row + 2 + uv.getY(i) * 60) / 128);
  }
  return g;
}

/** Baked louvres and twin fan grilles. Values are linear reflectance. */
export function ventTexture() {
  const rgba = new Uint8Array(128 * 128 * 4);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const dx = Math.abs(x % 64 - 31.5), dy = Math.abs(y % 64 - 31.5);
    let value = 205;
    if (y >= 64) {
      const r = Math.hypot(dx, dy);
      if (r < 25) value = r > 22 || r < 5 ? 94 : (r % 4 < 1 || dx < 1 || dy < 1) ? 58 : 19;
      else if (r < 27) value = 248;
    } else if (y < 7 || y > 55) value = y > 57 ? 245 : 83;
    else if (dx < 24 && dy < 18) value = y % 5 < 2 ? 18 : y % 5 === 2 ? 145 : 65;
    const i = 4 * (128 * y + x);
    rgba[i] = rgba[i + 1] = rgba[i + 2] = value;
    rgba[i + 3] = 255;
  }
  const map = new DataTexture(rgba, 128, 128);
  map.generateMipmaps = true;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

function merge(parts: BufferGeometry[]) {
  const geometry = mergeGeometries(parts, false) ?? new BufferGeometry();
  for (const part of parts) part.dispose();
  return geometry;
}

function windowFrame(w: number, h: number, d: number) {
  const t = Math.min(0.085, w * 0.1, h * 0.07);
  const parts = [
    box(t, h, d, -w / 2 + t / 2, 0, 0),
    box(t, h, d, w / 2 - t / 2, 0, 0),
    box(Math.max(0.04, w - t * 2), t, d, 0, h / 2 - t / 2, 0),
    box(Math.max(0.04, w - t * 2), t, d, 0, -h / 2 + t / 2, 0),
    box(w * 0.94, 0.05, d * 0.55, 0, -h / 2 + 0.045, d * 0.16),
  ];
  if (w > 0.55 && h > 0.75) {
    parts.push(box(t * 0.62, h - t * 2 - 0.04, d * 0.34, 0, 0.02, d * 0.24));
    parts.push(box(w - t * 2 - 0.04, t * 0.55, d * 0.34, 0, h * 0.04, d * 0.24));
  }
  return merge(parts);
}

function windowGlass(w: number, h: number, d: number) {
  const t = Math.min(0.085, w * 0.1, h * 0.07);
  return box(Math.max(0.08, w - t * 2 - 0.04), Math.max(0.08, h - t * 2 - 0.04), 0.028, 0, 0.01, -d * 0.12);
}

function doorFrame(w: number, h: number, d: number) {
  const t = 0.09;
  return merge([
    box(t, h, d, -w / 2 + t / 2, 0, 0),
    box(t, h, d, w / 2 - t / 2, 0, 0),
    box(Math.max(0.08, w - t * 2), t, d, 0, h / 2 - t / 2, 0),
  ]);
}

function doorPanel(w: number, h: number, d: number) {
  const t = 0.09;
  const pw = Math.max(0.2, w - t * 2 - 0.06);
  const ph = Math.max(0.4, h - t - 0.1);
  return merge([
    box(pw, ph, 0.045, 0, -0.03, d * 0.12),
    box(pw * 0.72, ph * 0.28, 0.03, 0, ph * 0.22, d * 0.2),
  ]);
}

function balcony(w: number, h: number, d: number) {
  return merge([
    box(w, 0.07, d * 0.92, 0, -h * 0.28, d * 0.46),
    box(w, 0.045, 0.04, 0, 0.08, d * 0.9),
    box(0.04, h * 0.72, d * 0.9, -w / 2 + 0.02, 0, d * 0.46),
    box(0.04, h * 0.72, d * 0.9, w / 2 - 0.02, 0, d * 0.46),
    box(0.045, h * 0.78, 0.045, -w / 2, 0.02, d * 0.9),
    box(0.045, h * 0.78, 0.045, 0, 0.02, d * 0.9),
    box(0.045, h * 0.78, 0.045, w / 2, 0.02, d * 0.9),
  ]);
}

export function createPieceGeometries(): Record<MeshName, BufferGeometry> {
  const window = PIECES.window;
  const simple = PIECES.windowSimple;
  const store = PIECES.store;
  const door = PIECES.door;
  const shutter = PIECES.shutter;
  const awning = PIECES.awning;
  const cornice = PIECES.cornice;
  const band = PIECES.band;
  const spout = PIECES.downspout;
  const chimney = PIECES.chimney;
  return {
    window: windowFrame(window.w, window.h, window.d),
    glass: windowGlass(window.w, window.h, window.d),
    windowSimple: windowFrame(simple.w, simple.h, simple.d),
    glassSimple: windowGlass(simple.w, simple.h, simple.d),
    store: windowFrame(store.w, store.h, store.d),
    storeGlass: windowGlass(store.w, store.h, store.d),
    door: doorFrame(door.w, door.h, door.d),
    doorPanel: doorPanel(door.w, door.h, door.d),
    balcony: balcony(PIECES.balcony.w, PIECES.balcony.h, PIECES.balcony.d),
    shutter: box(shutter.w, shutter.h, shutter.d, 0, 0, 0),
    awning: box(awning.w, awning.h, awning.d, 0, 0, awning.d / 2),
    cornice: box(cornice.w, cornice.h, cornice.d, 0, 0, cornice.d / 2),
    band: box(band.w, band.h, band.d, 0, 0, band.d / 2),
    downspout: box(spout.w, spout.h, spout.d, 0, 0, spout.d / 2),
    chimney: merge([
      box(chimney.w * 0.82, chimney.h * 0.78, chimney.d * 0.82, 0, -chimney.h * 0.06, 0),
      box(chimney.w, chimney.h * 0.14, chimney.d, 0, chimney.h * 0.36, 0),
      ...[-1, 1].map(side => box(chimney.w * 0.23, chimney.h * 0.25, chimney.d * 0.3,
        side * chimney.w * 0.22, chimney.h * 0.54, 0)),
    ]),
    vent: ventBox(),
  };
}
