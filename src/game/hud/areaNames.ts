import { ThreeMarker, type ThreeMap } from '@/world3d/map/ThreeMap';
import type { GeoFeature } from '@/world3d/tiles/worldTile';
import { metersBetween } from '../meters.ts';

// The names of a city's districts and quarters, and of the villages round it, written
// across their ground on the map from above, as on a paper map. The city itself is not
// written: where it has no parts named, nothing is.

/** big parts: a district of a city, a village, a small town */
const MAJOR = new Set(['suburb', 'borough', 'village', 'town']);
/** small ones: a quarter, a neighbourhood, a hamlet */
const MINOR = new Set(['quarter', 'neighbourhood', 'hamlet']);

type Area = { key: string; name: string; at: [number, number]; major: boolean; rank: number; reach: number };

/** read the tiles' places again at most this often (ms) */
const READ_EVERY_MS = 1500;
/** a part's ground: half the way to its nearest neighbour of its size, within these (m) */
const REACH_MIN = 120;
const REACH_MAX = 1400;
/** font sizes (px): a name narrower than the smallest is not written */
const MAJOR_FONT = [14, 40] as const;
const MINOR_FONT = [11, 18] as const;
/** letter spacing (em) and the width of a capital with it (em), for the size guess */
const MAJOR_SPACING = 0.5;
const MINOR_SPACING = 0.24;
const GLYPH_EM = 0.66;

function nameOf(properties: Record<string, unknown> | undefined) {
  return String(properties?.name ?? properties?.['name:latin'] ?? '').trim();
}

export class AreaNames {
  private areas = new Map<string, Area>();
  private readAt = -Infinity;
  private dirty = false;
  private view = '';
  private shown = new Map<string, ThreeMarker>();
  /** zoomed in on one part (it fills the view): its name, for the map's title; nothing is written on the map then */
  focus: string | null = null;

  /** Each frame: `open` while the map is seen straight from above. */
  update(map: ThreeMap, open: boolean) {
    if (!open) {
      this.clear();
      return;
    }
    const now = performance.now();
    if (now - this.readAt > READ_EVERY_MS) {
      this.readAt = now;
      this.read(map);
    }
    const c = map.getCenter();
    const { width, height } = map.viewSize();
    const view = `${c.lng.toFixed(5)},${c.lat.toFixed(5)},${map.getZoom().toFixed(3)},${width}x${height}`;
    if (view === this.view && !this.dirty) return;
    this.view = view;
    this.dirty = false;
    this.layout(map);
  }

  clear() {
    for (const marker of this.shown.values()) marker.remove();
    this.shown.clear();
    this.view = '';
    this.focus = null;
  }

  private read(map: ThreeMap) {
    let features: GeoFeature[];
    try { features = map.features('place') as GeoFeature[]; } catch { return; }
    let added = false;
    for (const feature of features) {
      const p = feature.properties as Record<string, unknown> | undefined;
      const kind = String(p?.class ?? '');
      const major = MAJOR.has(kind);
      if (!major && !MINOR.has(kind)) continue;
      if (feature.geometry?.type !== 'Point') continue;
      const name = nameOf(p);
      if (!name) continue;
      const at = feature.geometry.coordinates as unknown as [number, number];
      // the same place comes in every tile round it
      const key = `${major ? 'M' : 'm'}:${name}:${at[0].toFixed(3)},${at[1].toFixed(3)}`;
      if (this.areas.has(key)) continue;
      if ([...this.areas.values()].some((a) => a.name === name && metersBetween(a.at, at) < 400)) continue;
      this.areas.set(key, { key, name, at: [at[0], at[1]], major, rank: Number(p?.rank) || 99, reach: REACH_MAX });
      added = true;
    }
    // keep those round the view; far ones come back when the tiles there do
    const c = map.getCenter();
    for (const [key, area] of this.areas) if (metersBetween(area.at, [c.lng, c.lat]) > 12000) { this.areas.delete(key); added = true; }
    if (!added) return;
    // a part's ground reaches half way to the nearest part as big as it (a quarter: to any)
    const all = [...this.areas.values()];
    for (const area of all) {
      let nearest = Infinity;
      for (const other of all) {
        if (other === area || (area.major && !other.major)) continue;
        nearest = Math.min(nearest, metersBetween(area.at, other.at));
      }
      area.reach = Math.min(REACH_MAX, Math.max(REACH_MIN, nearest / 2));
    }
    this.dirty = true;
  }

  private layout(map: ThreeMap) {
    const { width, height } = map.viewSize();
    const c = map.getCenter();
    // top-down: pixels per metre from the zoom (512 px tiles)
    const pxPerM = 512 * 2 ** map.getZoom() / (2 * Math.PI * 6371008.8 * Math.cos(c.lat * Math.PI / 180));
    // the part the view's centre is in (the nearest big one): does it fill the view?
    const across = Math.min(width, height) / pxPerM;
    let home: Area | null = null;
    for (const area of this.areas.values()) {
      if (area.major && (!home || metersBetween(area.at, [c.lng, c.lat]) < metersBetween(home.at, [c.lng, c.lat]))) home = area;
    }
    this.focus = home && metersBetween(home.at, [c.lng, c.lat]) < home.reach && across < home.reach * 2 ? home.name : null;
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const wanted = new Map<string, { area: Area; font: number; x: number; y: number }>();
    const order = [...this.areas.values()].sort((a, b) => Number(b.major) - Number(a.major) || b.reach - a.reach || a.rank - b.rank);
    for (const area of this.focus ? [] : order) {
      const p = map.project(area.at);
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      if (p.x < -200 || p.x > width + 200 || p.y < -100 || p.y > height + 100) continue;
      const [min, max] = area.major ? MAJOR_FONT : MINOR_FONT;
      const spacing = area.major ? MAJOR_SPACING : MINOR_SPACING;
      // across most of its ground
      const across = area.reach * 2 * 0.8 * pxPerM;
      const ems = area.name.length * (GLYPH_EM + spacing);
      const font = Math.min(max, across / ems);
      if (font < min) continue;
      const half = font * ems / 2;
      const box = { x0: p.x - half - 8, x1: p.x + half + 8, y0: p.y - font * 0.75, y1: p.y + font * 0.75 };
      if (placed.some((b) => b.x0 < box.x1 && box.x0 < b.x1 && b.y0 < box.y1 && box.y0 < b.y1)) continue;
      placed.push(box);
      wanted.set(area.key, { area, font: Math.round(font), x: p.x, y: p.y });
    }
    for (const [key, marker] of this.shown) {
      if (wanted.has(key)) continue;
      marker.remove();
      this.shown.delete(key);
    }
    for (const [key, { area, font }] of wanted) {
      let marker = this.shown.get(key);
      if (!marker) {
        const element = document.createElement('div');
        element.className = `area-name ${area.major ? 'is-major' : 'is-minor'}`;
        element.textContent = area.name;
        element.setAttribute('aria-hidden', 'true');
        marker = new ThreeMarker({ element, anchor: 'center' }).setLngLat(area.at).addTo(map);
        this.shown.set(key, marker);
      }
      const style = marker.getElement().style;
      const size = `${font}px`;
      if (style.fontSize !== size) style.fontSize = size;
    }
  }
}
