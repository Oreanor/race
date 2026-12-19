import { BATTLE_TANK_ID, DINO_ID, DRAGON_ID, MECH_ID, TANK_ID, WORM_ID } from '@/game/mech/MechSpec';
import { LIZARD_ID, SPIDER_ID } from '@/game/Spider';
import { FIGHTER_ID } from '@/game/Fighter';
import { SAUCER_ID } from '@/game/Saucer';

/**
 * Where each sticker's car stands: a place painted behind it in layers, like theatre flats. The sky
 * and the far view are painted to the card; everything standing near the car (a parapet, the
 * houses of a square, bollards) to the car's own scale, in the same flat projection as the car,
 * so a door is a door's height beside it. Tall props stand only clear of the car's outline.
 * Each car has its own place and hour, drawn from its id: the same for every player.
 */

export type PlaceId = 'embankment' | 'overlook' | 'square' | 'pier' | 'country' | 'airfield' | 'cliff' | 'beastBattle' | 'machineBattle';
export type Hour = 'morning' | 'noon' | 'golden' | 'night';

export interface Place { id: PlaceId; hour: Hour; seed: number }

/** Where the car came out on the picture, in its pixels, and the projection's numbers. */
export interface Shot {
  w: number; h: number;
  /** pixels a metre across the picture */
  ppm: number;
  /** the camera's elevation: ground depth shows by sin, height by cos */
  sinE: number; cosE: number;
  /** the nearest and the farthest ground under the car */
  frontY: number; backY: number;
  /** the car's outline */
  left: number; right: number; top: number;
}

/** How the car is lit to sit in the picture (the key light also throws the shadow). */
export interface Light {
  exposure: number;
  sky: number; ground: number; hemi: number;
  key: number; keyI: number;
  /** the key's direction: round from the camera's side (radians, + to the right) and up */
  keyAz: number; keyEl: number;
  rim: number; rimI: number;
  /** how dark the cast shadow is */
  shadow: number;
}

const BEASTS = new Set([DINO_ID, DRAGON_ID, WORM_ID, LIZARD_ID]);
const MACHINES = new Set([MECH_ID, SPIDER_ID, TANK_ID, BATTLE_TANK_ID]);

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The car's own place and hour. */
export function placeFor(car: { id: string; maxSpeed: number }): Place {
  const h = hash('place' + car.id);
  const pick = <T,>(list: readonly T[], salt = 0) => list[((h >>> salt) % list.length + list.length) % list.length];
  const day: Hour[] = ['morning', 'noon', 'golden'];
  const id = car.id;
  if (MACHINES.has(id)) return { id: 'machineBattle', hour: 'night', seed: h };
  if (BEASTS.has(id)) return { id: 'beastBattle', hour: pick(['noon', 'golden'] as Hour[], 3), seed: h };
  if (id === FIGHTER_ID) return { id: 'airfield', hour: pick(day, 3), seed: h };
  if (id === SAUCER_ID) return { id: 'overlook', hour: 'night', seed: h };
  let places: PlaceId[];
  if (['18', '20', '16', '09', '21', '19'].includes(id)) places = ['square'];
  else if (['03', '14'].includes(id)) places = ['pier'];
  else if (id === '24') places = ['country'];
  else if (['02', '08', '15'].includes(id)) places = ['country', 'square'];
  else if (id === '10') places = ['square', 'embankment'];
  else if (car.maxSpeed * 3.6 >= 240) places = ['embankment', 'overlook', 'cliff', 'country'];
  else places = ['embankment', 'overlook', 'square', 'country', 'pier', 'cliff'];
  return { id: pick(places, 7), hour: pick(day, 3), seed: h };
}

export function lightOf(place: Place): Light {
  const side = place.seed & 1 ? 1 : -1;
  switch (place.hour) {
    case 'morning': return { exposure: 1.05, sky: 0xe4eef8, ground: 0x7d7564, hemi: 1.7, key: 0xfff0dc, keyI: 3.0, keyAz: side * 0.9, keyEl: 0.6, rim: 0xd8e6ff, rimI: 1.1, shadow: 0.42 };
    case 'noon': return { exposure: 1.08, sky: 0xffffff, ground: 0x6a6558, hemi: 1.9, key: 0xffffff, keyI: 3.2, keyAz: side * 0.55, keyEl: 1.0, rim: 0xdfe8ff, rimI: 1.2, shadow: 0.45 };
    case 'golden': return { exposure: 1.04, sky: 0xd7dcf0, ground: 0x7a5d48, hemi: 1.6, key: 0xffcf98, keyI: 3.1, keyAz: side * 1.15, keyEl: 0.4, rim: 0xb9c8ff, rimI: 1.3, shadow: 0.4 };
    case 'night': return place.id === 'machineBattle'
      ? { exposure: 1.0, sky: 0x5a6f9c, ground: 0x241c18, hemi: 1.2, key: 0x9ab8ff, keyI: 2.2, keyAz: side * 0.8, keyEl: 0.8, rim: 0xff7a4a, rimI: 2.4, shadow: 0.5 }
      : { exposure: 1.0, sky: 0x6c7aa8, ground: 0x2a2420, hemi: 1.3, key: 0xc4d2ff, keyI: 2.0, keyAz: side * 0.7, keyEl: 0.9, rim: 0xffc890, rimI: 1.4, shadow: 0.45 };
  }
}

// ---------- small tools ----------

type Ctx = CanvasRenderingContext2D;
type Rng = () => number;

function rng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16 & 255, n >> 8 & 255, n & 255];
}
/** a colour between two, t of the way to the second */
function mix(a: string, b: string, t: number, alpha = 1) {
  const x = rgb(a), y = rgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * Math.min(1, Math.max(0, t))));
  return alpha < 1 ? `rgba(${c[0]},${c[1]},${c[2]},${alpha})` : `rgb(${c[0]},${c[1]},${c[2]})`;
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

interface Palette {
  skyTop: string; skyLow: string; haze: string; sun: string;
  cloud: string; cloudShade: string; hill: string; far: string;
  water: string; waterDeep: string; glint: string;
  /** daylight on near things, a multiplier toward this */
  tint: string; tintBy: number;
  night: boolean;
}

const PALETTES: Record<Hour, Palette> = {
  morning: { skyTop: '#8fbbe0', skyLow: '#f2e6d0', haze: '#e6e3d6', sun: '#fff3d6', cloud: '#fffaf0', cloudShade: '#c9d4e2', hill: '#8fa58c', far: '#b9c3c4', water: '#9fc0cc', waterDeep: '#4f7d8e', glint: '#fff8e6', tint: '#fff4e0', tintBy: 0.08, night: false },
  noon: { skyTop: '#5f9fd8', skyLow: '#d6e8f2', haze: '#d7e4ea', sun: '#ffffff', cloud: '#ffffff', cloudShade: '#bfd0e2', hill: '#7f9e7a', far: '#a9bcc4', water: '#7fb0c4', waterDeep: '#336f86', glint: '#ffffff', tint: '#ffffff', tintBy: 0, night: false },
  golden: { skyTop: '#6c82b8', skyLow: '#f7c993', haze: '#efc9a0', sun: '#ffe2b0', cloud: '#ffe3c4', cloudShade: '#c99aa0', hill: '#8a8a6e', far: '#c0a594', water: '#c7a58e', waterDeep: '#5e5f78', glint: '#fff0c8', tint: '#ffd9a8', tintBy: 0.16, night: false },
  night: { skyTop: '#070b1c', skyLow: '#26304e', haze: '#2a3352', sun: '#dfe6ff', cloud: '#3a4566', cloudShade: '#1a2038', hill: '#151b2e', far: '#1d2540', water: '#1b2540', waterDeep: '#0b1022', glint: '#ffd9a0', tint: '#7d8cc0', tintBy: 0.5, night: true },
};

/** a near thing's colour under the hour's light */
function lit(p: Palette, color: string, extra = 0) {
  return p.night ? mix(color, '#141a30', 0.62 + extra) : mix(color, p.tint, p.tintBy + extra);
}

// ---------- the painting ----------

export function paintPlace(ctx: Ctx, s: Shot, place: Place) {
  const p = PALETTES[place.hour];
  const r = rng(place.seed);
  // the line behind the car where the near props stand: a step back from its farthest wheel
  const base = Math.min(s.backY, s.frontY) - 1.4 * s.sinE * s.ppm;
  const t = clamp((Math.asin(s.sinE) * 180 / Math.PI - 1) / 17, 0, 1);
  const horizon = clamp(s.h * lerp(0.44, 0.2, t), s.h * 0.08, base - 14);
  const scene = { ctx, s, p, r, base, horizon, place };
  switch (place.id) {
    case 'embankment': return embankment(scene);
    case 'overlook': return overlook(scene);
    case 'square': return square(scene);
    case 'pier': return pier(scene);
    case 'country': return country(scene);
    case 'airfield': return airfield(scene);
    case 'cliff': return cliff(scene);
    case 'beastBattle': return battle(scene, 'beast');
    case 'machineBattle': return battle(scene, 'machine');
  }
}

interface Scene { ctx: Ctx; s: Shot; p: Palette; r: Rng; base: number; horizon: number; place: Place }

/** metres up at the near line, in pixels */
const up = (s: Shot, m: number) => m * s.cosE * s.ppm;
/** metres across */
const across = (s: Shot, m: number) => m * s.ppm;
/** the shot as seen for props standing farther back: smaller, as a long lens shows them */
const shrink = (s: Shot, q: number): Shot => ({ ...s, ppm: s.ppm * q });
/** the houses across a square: so small that their roofs and a strip of sky show over them */
function squareScale({ s, base }: Scene) {
  const facade = base - 2.2 * s.sinE * s.ppm;
  return clamp((facade - s.h * 0.16) / (12.5 * s.cosE * s.ppm), 0.12, 1);
}
/** may a tall prop stand at x (width w) without growing out of the car? */
const clear = (s: Shot, x: number, w: number) => x + w / 2 < s.left - 6 || x - w / 2 > s.right + 6;

function sky({ ctx, s, p, r, place }: Scene, to: number) {
  const g = ctx.createLinearGradient(0, 0, 0, to);
  g.addColorStop(0, p.skyTop);
  g.addColorStop(1, p.skyLow);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s.w, to + 2);
  const side = place.seed & 1 ? 1 : -1;
  if (p.night) {
    for (let i = 0; i < 140; i++) {
      const y = r() * to * 0.95;
      ctx.fillStyle = `rgba(255,255,255,${(0.25 + r() * 0.65) * (1 - y / to)})`;
      const z = r() < 0.08 ? 1.6 : 1;
      ctx.fillRect(r() * s.w, y, z, z);
    }
    if (place.id !== 'machineBattle') {
      const mx = s.w * (side > 0 ? 0.16 : 0.84), my = to * 0.3;
      halo(ctx, mx, my, 70, 'rgba(200,215,255,0.25)');
      ctx.fillStyle = '#eef2ff';
      ctx.beginPath(); ctx.arc(mx, my, 13, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = mix('#eef2ff', '#9aa6c8', 0.5);
      ctx.beginPath(); ctx.arc(mx + 4, my - 3, 3, 0, Math.PI * 2); ctx.arc(mx - 4, my + 4, 2, 0, Math.PI * 2); ctx.fill();
    }
    return;
  }
  // the sun's glow on the side the key light comes from
  const gx = s.w * (side > 0 ? 0.9 : 0.1);
  halo(ctx, gx, to * (place.hour === 'golden' ? 0.92 : 0.5), s.w * (place.hour === 'golden' ? 0.55 : 0.4), mix(p.sun, p.sun, 0, place.hour === 'golden' ? 0.55 : 0.3));
  // painted cumulus: round tops, flat shaded bellies
  const n = 2 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) cloud(ctx, p, r, r() * s.w, to * (0.18 + r() * 0.5), s.w * (0.12 + r() * 0.16));
}

function halo(ctx: Ctx, x: number, y: number, radius: number, color: string) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  g.addColorStop(0, color);
  g.addColorStop(1, color.replace(/[\d.]+\)$/, '0)'));
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function cloud(ctx: Ctx, p: Palette, r: Rng, x: number, y: number, w: number) {
  const puffs: [number, number, number][] = [];
  const k = 5 + Math.floor(r() * 4);
  for (let i = 0; i < k; i++) {
    const f = i / (k - 1);
    const rad = w * (0.12 + Math.sin(f * Math.PI) * (0.16 + r() * 0.1));
    puffs.push([x - w / 2 + f * w, y - rad * 0.55, rad]);
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(x - w, y - w, w * 2, w);
  ctx.clip();
  ctx.fillStyle = p.cloudShade;
  for (const [cx, cy, rad] of puffs) { ctx.beginPath(); ctx.arc(cx, cy + rad * 0.18, rad, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = p.cloud;
  for (const [cx, cy, rad] of puffs) { ctx.beginPath(); ctx.arc(cx - rad * 0.08, cy - rad * 0.05, rad * 0.94, 0, Math.PI * 2); ctx.fill(); }
  ctx.restore();
}

/** a soft ridge of hills standing on y */
function hills(ctx: Ctx, s: Shot, r: Rng, y: number, height: number, color: string) {
  const a = r() * 6, b = r() * 6, f1 = 1.5 + r() * 2, f2 = 4 + r() * 4;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, y + 1);
  for (let x = 0; x <= s.w; x += 6) {
    const u = x / s.w;
    ctx.lineTo(x, y - height * (0.55 + 0.3 * Math.sin(u * f1 * Math.PI + a) + 0.15 * Math.sin(u * f2 * Math.PI + b)));
  }
  ctx.lineTo(s.w, y + 1);
  ctx.closePath();
  ctx.fill();
}

const WALLS = ['#f1e4c8', '#efd3b8', '#e8dcc0', '#f4ead8', '#dfe3cf', '#f0cfbf', '#e6d7b0', '#d9e2e0'];
const ROOFS = ['#b5563c', '#c0684a', '#9c4a3a', '#7a5a4e', '#5f6f7d', '#a65c45'];

/** a far town strung along y: small houses, a tower, trees; lit windows by night */
function farTown(ctx: Ctx, p: Palette, r: Rng, s: Shot, y: number, scale: number, haze: number) {
  let x = -10;
  while (x < s.w + 10) {
    const w = (8 + r() * 14) * scale, h = (7 + r() * 12) * scale;
    if (r() < 0.18) {
      // a round tree
      ctx.fillStyle = p.night ? mix('#2e3d33', p.haze, 0.5) : mix('#5f7d55', p.haze, haze);
      ctx.beginPath(); ctx.ellipse(x + w / 2, y - h * 0.5, w * 0.55, h * 0.6, 0, 0, Math.PI * 2); ctx.fill();
      x += w * 0.8;
      continue;
    }
    const tower = r() < 0.06;
    const hh = tower ? h * 2.6 : h;
    const ww = tower ? w * 0.5 : w;
    const wall = WALLS[Math.floor(r() * WALLS.length)], roof = ROOFS[Math.floor(r() * ROOFS.length)];
    ctx.fillStyle = p.night ? mix('#2a3050', p.haze, 0.2) : mix(wall, p.haze, haze);
    ctx.fillRect(x, y - hh, ww, hh);
    ctx.fillStyle = p.night ? mix('#1a1f36', p.haze, 0.15) : mix(roof, p.haze, haze);
    ctx.beginPath();
    ctx.moveTo(x - 1, y - hh);
    ctx.lineTo(x + ww / 2, y - hh - (tower ? ww * 1.4 : ww * 0.45));
    ctx.lineTo(x + ww + 1, y - hh);
    ctx.fill();
    if (p.night) {
      for (let k = 0; k < 3; k++) if (r() < 0.45) {
        ctx.fillStyle = `rgba(255,${200 + Math.floor(r() * 40)},${120 + Math.floor(r() * 60)},${0.6 + r() * 0.4})`;
        ctx.fillRect(x + ww * (0.2 + r() * 0.6), y - hh * (0.25 + r() * 0.55), Math.max(1, 1.6 * scale), Math.max(1, 2 * scale));
      }
    }
    x += ww + (r() < 0.3 ? r() * 6 * scale : 0);
  }
}

function water(ctx: Ctx, s: Shot, p: Palette, r: Rng, top: number, bottom: number) {
  const g = ctx.createLinearGradient(0, top, 0, bottom);
  g.addColorStop(0, mix(p.water, p.haze, 0.45));
  g.addColorStop(1, p.waterDeep);
  ctx.fillStyle = g;
  ctx.fillRect(0, top, s.w, bottom - top);
  const n = Math.round((bottom - top) * 1.2);
  for (let i = 0; i < n; i++) {
    const f = r();
    const y = lerp(top, bottom, f * f);
    const len = lerp(4, 30, (y - top) / Math.max(1, bottom - top)) * (0.5 + r());
    ctx.fillStyle = p.night ? `rgba(255,214,150,${0.15 + r() * 0.35})` : mix(p.glint, p.glint, 0, 0.18 + r() * 0.35);
    ctx.fillRect(r() * s.w, y, len, 1);
  }
}

/** rows of stones, slabs or boards on the ground from y down: their seams in the car's projection */
function paving(ctx: Ctx, s: Shot, r: Rng, top: number, colors: string[], depthM: number, widthM: number, seam: string, stagger = true) {
  ctx.fillStyle = colors[0];
  ctx.fillRect(0, top, s.w, s.h - top);
  const rowH = depthM * s.sinE * s.ppm;
  const stoneW = widthM * s.ppm;
  if (rowH < 2.2) {
    for (let i = 0; i < 400; i++) {
      ctx.fillStyle = colors[1 + Math.floor(r() * (colors.length - 1))];
      ctx.globalAlpha = 0.35;
      ctx.fillRect(r() * s.w, lerp(top, s.h, r()), stoneW * (0.4 + r()), 1);
    }
    ctx.globalAlpha = 1;
    return;
  }
  let row = 0;
  for (let y = top; y < s.h; y += rowH, row++) {
    let x = stagger && row % 2 ? -stoneW / 2 : 0;
    x -= r() * stoneW * 0.3;
    while (x < s.w) {
      const w = stoneW * (0.75 + r() * 0.5);
      ctx.fillStyle = colors[Math.floor(r() * colors.length)];
      ctx.fillRect(x, y, w, rowH);
      ctx.fillStyle = seam;
      ctx.fillRect(x, y, Math.max(1, w * 0.03), rowH);
      x += w;
    }
    ctx.fillStyle = seam;
    ctx.fillRect(0, y, s.w, Math.max(1, rowH * 0.12));
  }
}

/** light falling off toward the picture's foot, so the car sits on lit ground */
function groundShade(ctx: Ctx, s: Shot, p: Palette, top: number) {
  const g = ctx.createLinearGradient(0, top, 0, s.h);
  g.addColorStop(0, p.night ? 'rgba(10,14,30,0.15)' : 'rgba(255,250,235,0.1)');
  g.addColorStop(1, p.night ? 'rgba(5,6,14,0.6)' : 'rgba(40,30,20,0.22)');
  ctx.fillStyle = g;
  ctx.fillRect(0, top, s.w, s.h - top);
}

/** a cast-iron street lamp standing on y (4 m) */
function lamp(ctx: Ctx, s: Shot, p: Palette, x: number, y: number) {
  const h = up(s, 4.2), w = Math.max(2, across(s, 0.12));
  ctx.fillStyle = lit(p, '#2f3a3a');
  ctx.fillRect(x - w / 2, y - h, w, h);
  ctx.fillRect(x - w * 1.6, y - up(s, 0.5), w * 3.2, up(s, 0.5));
  const lw = across(s, 0.42), lh = up(s, 0.55);
  ctx.beginPath();
  ctx.moveTo(x - lw / 2, y - h);
  ctx.lineTo(x + lw / 2, y - h);
  ctx.lineTo(x + lw * 0.32, y - h - lh);
  ctx.lineTo(x - lw * 0.32, y - h - lh);
  ctx.fill();
  ctx.fillStyle = p.night ? '#ffe2a6' : mix('#f6efd6', p.tint, 0.3);
  ctx.fillRect(x - lw * 0.3, y - h - lh * 0.85, lw * 0.6, lh * 0.7);
  ctx.fillStyle = lit(p, '#2f3a3a');
  ctx.beginPath();
  ctx.moveTo(x - lw * 0.45, y - h - lh); ctx.lineTo(x, y - h - lh * 1.45); ctx.lineTo(x + lw * 0.45, y - h - lh); ctx.fill();
  if (p.night) halo(ctx, x, y - h - lh / 2, across(s, 2.2), 'rgba(255,214,140,0.35)');
}

/** props along the near line, clear of the car: at the two sides, a few metres apart */
function alongSides(s: Shot, r: Rng, gapM: number, widthPx: number) {
  const out: number[] = [];
  const gap = across(s, gapM);
  for (let x = s.left - gap * (0.4 + r() * 0.4); x > -widthPx; x -= gap) if (clear(s, x, widthPx)) out.push(x);
  for (let x = s.right + gap * (0.4 + r() * 0.4); x < s.w + widthPx; x += gap) if (clear(s, x, widthPx)) out.push(x);
  return out;
}

// ---------- the places ----------

function embankment(sc: Scene) {
  const { ctx, s, p, r, base, horizon } = sc;
  const n = shrink(s, 0.55);
  sky(sc, horizon);
  hills(ctx, s, r, horizon, s.h * 0.07, mix(p.hill, p.haze, 0.55));
  farTown(ctx, p, r, s, horizon + 1, 1, 0.5);
  const wallTop = base - up(n, 0.9);
  water(ctx, s, p, r, horizon, wallTop + 2);
  // the parapet: dressed stone with a coping
  ctx.fillStyle = lit(p, '#cbbfa6');
  ctx.fillRect(0, wallTop, s.w, base - wallTop);
  const course = up(n, 0.3);
  ctx.fillStyle = lit(p, '#a99c84');
  for (let y = wallTop + course; y < base; y += course) ctx.fillRect(0, y, s.w, 1);
  let row = 0;
  for (let y = wallTop; y < base; y += course, row++) for (let x = row % 2 ? across(n, 0.4) : 0; x < s.w; x += across(n, 0.8)) ctx.fillRect(x, y, 1, course);
  ctx.fillStyle = lit(p, '#ddd3bd');
  ctx.fillRect(0, wallTop - up(n, 0.12), s.w, up(n, 0.14));
  paving(ctx, s, r, base, ['#b9b0a0', '#aaa192', '#c4bba9', '#a39a8b'].map(c => lit(p, c)), 0.4, 0.6, lit(p, '#9a9283'));
  groundShade(ctx, s, p, base);
  for (const x of alongSides(n, r, 9, across(n, 0.5))) lamp(ctx, n, p, x, base);
}

function overlook(sc: Scene) {
  const { ctx, s, p, r, base, horizon } = sc;
  const n = shrink(s, 0.5);
  sky(sc, horizon);
  hills(ctx, s, r, horizon, s.h * 0.1, mix(p.hill, p.haze, 0.55));
  hills(ctx, s, r, horizon + 3, s.h * 0.05, mix(p.hill, p.haze, 0.3));
  const wallTop = base - up(n, 0.75);
  // the town below, roof after roof, nearer rows larger and clearer
  const rows = 9;
  for (let k = 0; k < rows; k++) {
    const f = k / (rows - 1);
    const y = lerp(horizon + 4, wallTop + up(n, 0.6), Math.pow(f, 1.3));
    const sc2 = lerp(0.7, 2.6, f);
    if (k === 3 && !p.night) {
      // a river through the town
      ctx.fillStyle = mix(p.water, p.haze, 0.35);
      ctx.fillRect(0, y - 4 * sc2, s.w, 3 * sc2);
    }
    roofs(ctx, p, r, s, y, sc2, (1 - f) * 0.6);
  }
  // a low wall with an iron railing on it
  ctx.fillStyle = lit(p, '#bfb29a');
  ctx.fillRect(0, wallTop, s.w, base - wallTop);
  ctx.fillStyle = lit(p, '#d4c9b2');
  ctx.fillRect(0, wallTop - up(n, 0.1), s.w, up(n, 0.12));
  const railTop = wallTop - up(n, 0.75);
  ctx.fillStyle = lit(p, '#2f3634');
  ctx.fillRect(0, railTop, s.w, Math.max(2, up(n, 0.06)));
  ctx.fillRect(0, lerp(railTop, wallTop, 0.75), s.w, Math.max(1, up(n, 0.03)));
  for (let x = across(n, 0.07); x < s.w; x += across(n, 0.16)) ctx.fillRect(x, railTop, Math.max(1, across(n, 0.025)), wallTop - railTop);
  paving(ctx, s, r, base, ['#c9bda5', '#bfb39b', '#d2c7b0'].map(c => lit(p, c)), 0.9, 1.4, lit(p, '#a69a83'));
  groundShade(ctx, s, p, base);
  for (const x of alongSides(n, r, 12, across(n, 0.5))) lamp(ctx, n, p, x, base);
}

/** a row of town houses seen from above, at scale sc */
function roofs(ctx: Ctx, p: Palette, r: Rng, s: Shot, y: number, sc: number, haze: number) {
  let x = -r() * 20 * sc;
  while (x < s.w) {
    const w = (14 + r() * 18) * sc, wallH = (4 + r() * 6) * sc, roofH = (4 + r() * 5) * sc;
    if (r() < 0.15) {
      ctx.fillStyle = p.night ? mix('#1c2a26', p.haze, 0.3) : mix('#58784f', p.haze, haze);
      ctx.beginPath(); ctx.ellipse(x + w / 2, y - wallH * 0.7, w * 0.55, wallH * 0.9, 0, 0, Math.PI * 2); ctx.fill();
      x += w * 0.9;
      continue;
    }
    const wall = WALLS[Math.floor(r() * WALLS.length)], roof = ROOFS[Math.floor(r() * 4)];
    ctx.fillStyle = p.night ? mix('#262c48', p.haze, 0.2) : mix(wall, p.haze, haze);
    ctx.fillRect(x, y - wallH, w, wallH);
    // seen from above: the roof's slope shows as a wide band over the wall
    ctx.fillStyle = p.night ? mix('#171b30', p.haze, 0.15) : mix(roof, p.haze, haze);
    ctx.beginPath();
    ctx.moveTo(x - sc, y - wallH);
    ctx.lineTo(x + w * 0.12, y - wallH - roofH);
    ctx.lineTo(x + w * 0.88, y - wallH - roofH);
    ctx.lineTo(x + w + sc, y - wallH);
    ctx.fill();
    ctx.fillStyle = p.night ? 'rgba(0,0,0,0.25)' : mix(roof, '#000000', 0.25, 0.35);
    ctx.fillRect(x + w * 0.12, y - wallH - roofH, w * 0.76, Math.max(1, sc * 0.6));
    const windows = Math.floor(w / (6 * sc));
    for (let i = 0; i < windows; i++) {
      const wx = x + (i + 0.5) * w / windows - sc;
      if (p.night) {
        if (r() < 0.5) { ctx.fillStyle = `rgba(255,${205 + Math.floor(r() * 35)},140,${0.7 + r() * 0.3})`; ctx.fillRect(wx, y - wallH * 0.7, sc * 1.8, sc * 2.2); }
      } else {
        ctx.fillStyle = mix('#4b4f58', p.haze, haze);
        ctx.fillRect(wx, y - wallH * 0.7, sc * 1.8, sc * 2.2);
      }
    }
    if (r() < 0.35) {
      ctx.fillStyle = p.night ? '#141828' : mix('#8a6a5a', p.haze, haze);
      ctx.fillRect(x + w * (0.25 + r() * 0.5), y - wallH - roofH - 2.5 * sc, 2 * sc, 3 * sc);
    }
    x += w + (r() < 0.25 ? r() * 5 * sc : 0);
  }
}

function square(sc: Scene) {
  const { ctx, s, p, r, base } = sc;
  const n = shrink(s, squareScale(sc));
  // the sky shows only over the roofs, where it shows at all
  sky(sc, base);
  const walk = base;
  const facade = walk - 2.2 * s.sinE * s.ppm;
  let x = -r() * across(n, 3);
  while (x < s.w) {
    const w = across(n, 6 + r() * 3);
    house(ctx, n, p, r, x, facade, w);
    x += w;
  }
  // the pavement before the houses, then the kerb and the cobbled square
  paving(ctx, s, r, facade, ['#cfc6b4', '#c4bba9'].map(c => lit(p, c)), 0.6, 0.6, lit(p, '#aba28f'), false);
  ctx.fillStyle = lit(p, '#9d9585');
  ctx.fillRect(0, walk - Math.max(1, up(n, 0.12)), s.w, Math.max(2, up(n, 0.14)));
  paving(ctx, s, r, walk, ['#9d9488', '#8e8579', '#a89e90', '#877f74'].map(c => lit(p, c)), 0.14, 0.16, lit(p, '#6e675d'));
  groundShade(ctx, s, p, facade);
  for (const lx of alongSides(n, r, 11, across(n, 0.5))) lamp(ctx, n, p, lx, walk);
}

/** one town house from the pavement: a plinth, a shop or a door below, windows above, the eaves */
function house(ctx: Ctx, s: Shot, p: Palette, r: Rng, x: number, y: number, w: number) {
  const floors = 3 + Math.floor(r() * 2);
  const floorH = 3.1, groundH = 3.6;
  const height = groundH + (floors - 1) * floorH;
  const wall = lit(p, WALLS[Math.floor(r() * WALLS.length)]);
  const trim = lit(p, '#f7f1e4');
  const dark = p.night ? '#141a2c' : lit(p, '#3a4048');
  const top = y - up(s, height);
  ctx.fillStyle = wall;
  ctx.fillRect(x, top, w + 1, y - top);
  // a seam between neighbours
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(x, top, Math.max(1, across(s, 0.06)), y - top);
  // the plinth and the band over the ground floor
  ctx.fillStyle = lit(p, '#a99d8a');
  ctx.fillRect(x, y - up(s, 0.45), w + 1, up(s, 0.45));
  ctx.fillStyle = trim;
  ctx.fillRect(x, y - up(s, groundH), w + 1, Math.max(2, up(s, 0.18)));
  // the eaves and the roof's edge
  ctx.fillRect(x, top, w + 1, Math.max(2, up(s, 0.3)));
  ctx.fillStyle = lit(p, ROOFS[Math.floor(r() * ROOFS.length)]);
  ctx.beginPath();
  ctx.moveTo(x - 1, top); ctx.lineTo(x + w + 1, top); ctx.lineTo(x + w - across(s, 1.2), top - up(s, 2.2)); ctx.lineTo(x + across(s, 1.2), top - up(s, 2.2));
  ctx.fill();
  // bays: the same rhythm on every floor, quiet wall between them
  const bays = Math.max(2, Math.round(w / across(s, 2.4)));
  const bay = w / bays;
  const shop = r() < 0.55;
  const doorBay = Math.floor(r() * bays);
  for (let i = 0; i < bays; i++) {
    const cx = x + (i + 0.5) * bay;
    // the ground floor
    if (i === doorBay) {
      const dw = across(s, 1.1), dh = up(s, 2.4);
      ctx.fillStyle = lit(p, ['#5b3b2a', '#2f4a5a', '#4a5a3a'][Math.floor(r() * 3)]);
      ctx.fillRect(cx - dw / 2, y - dh, dw, dh);
      ctx.fillStyle = trim;
      ctx.fillRect(cx - dw / 2 - across(s, 0.1), y - dh - up(s, 0.15), dw + across(s, 0.2), up(s, 0.15));
      ctx.fillStyle = lit(p, '#a99d8a', 0.05);
      ctx.fillRect(cx - dw / 2 - across(s, 0.15), y - up(s, 0.1), dw + across(s, 0.3), up(s, 0.1));
    } else if (shop) {
      const sw = Math.min(bay * 0.8, across(s, 1.8)), sh = up(s, 2.2);
      ctx.fillStyle = p.night ? '#ffd99a' : mix('#4c5a66', p.skyLow, 0.25);
      ctx.fillRect(cx - sw / 2, y - up(s, 0.55) - sh, sw, sh);
      ctx.fillStyle = lit(p, '#3b3530');
      ctx.fillRect(cx - Math.max(0.5, across(s, 0.03)), y - up(s, 0.55) - sh, Math.max(1, across(s, 0.06)), sh);
    } else {
      windowAt(ctx, s, p, r, cx, y - up(s, 1.0), 1.0, 1.6, dark, trim, false);
    }
    // the upper floors
    for (let f = 1; f < floors; f++) {
      const sill = y - up(s, groundH + (f - 1) * floorH + 0.9);
      windowAt(ctx, s, p, r, cx, sill, 0.95, 1.6, dark, trim, f === 1 && i % 2 === 0 && r() < 0.5);
    }
  }
  if (shop) {
    // an awning over the shop windows, striped
    const aw = up(s, 0.9), ay = y - up(s, 2.9);
    const stripe = [['#c8553d', '#f3ead8'], ['#2f6b5a', '#f3ead8'], ['#36518a', '#f3ead8']][Math.floor(r() * 3)];
    const n = Math.max(4, Math.round(w / across(s, 0.5)));
    for (let i = 0; i < n; i++) {
      ctx.fillStyle = lit(p, stripe[i % 2]);
      ctx.beginPath();
      const x0 = x + across(s, 0.3) + i * (w - across(s, 0.6)) / n, x1 = x0 + (w - across(s, 0.6)) / n;
      ctx.moveTo(x0, ay); ctx.lineTo(x1, ay); ctx.lineTo(x1 + across(s, 0.05), ay + aw); ctx.lineTo(x0 + across(s, 0.05), ay + aw);
      ctx.fill();
    }
  }
}

/** a window with its sill at y; a balcony door gets a little railed slab in front */
function windowAt(ctx: Ctx, s: Shot, p: Palette, r: Rng, cx: number, sill: number, wm: number, hm: number, dark: string, trim: string, balcony: boolean) {
  const w = across(s, wm), h = up(s, balcony ? hm + 0.9 : hm);
  const bottom = balcony ? sill + up(s, 0.9) : sill;
  ctx.fillStyle = trim;
  ctx.fillRect(cx - w / 2 - across(s, 0.08), bottom - h - up(s, 0.08), w + across(s, 0.16), h + up(s, 0.08));
  ctx.fillStyle = p.night && r() < 0.55 ? '#ffd690' : dark;
  ctx.fillRect(cx - w / 2, bottom - h, w, h);
  ctx.fillStyle = trim;
  ctx.fillRect(cx - Math.max(0.5, across(s, 0.025)), bottom - h, Math.max(1, across(s, 0.05)), h);
  ctx.fillRect(cx - w / 2, bottom - h * 0.62, w, Math.max(1, up(s, 0.05)));
  if (!balcony) {
    ctx.fillRect(cx - w / 2 - across(s, 0.12), sill, w + across(s, 0.24), Math.max(1, up(s, 0.08)));
    return;
  }
  const bw = w + across(s, 0.7);
  ctx.fillStyle = lit(p, '#bdb3a0');
  ctx.fillRect(cx - bw / 2, bottom, bw, Math.max(2, up(s, 0.15)));
  ctx.fillStyle = lit(p, '#2f3634');
  const railH = up(s, 0.95);
  ctx.fillRect(cx - bw / 2, bottom - railH, bw, Math.max(1, up(s, 0.05)));
  for (let x = cx - bw / 2; x <= cx + bw / 2; x += across(s, 0.14)) ctx.fillRect(x, bottom - railH, Math.max(1, across(s, 0.02)), railH);
}

function pier(sc: Scene) {
  const { ctx, s, p, r, base, horizon } = sc;
  const n = shrink(s, 0.6);
  sky(sc, horizon);
  hills(ctx, s, r, horizon, s.h * 0.05, mix(p.hill, p.haze, 0.6));
  // the port across the water: sheds, ships, cranes
  const far = mix('#6c7680', p.haze, p.night ? 0.2 : 0.5);
  ctx.fillStyle = far;
  let x = 0;
  while (x < s.w) {
    const kind = r();
    if (kind < 0.25) {
      const h = 30 + r() * 25, w = 4;
      ctx.fillRect(x, horizon - h, w, h);
      ctx.fillRect(x - 6, horizon - h, w + 30, 3);
      ctx.fillRect(x + 20, horizon - h, 1, h * 0.5);
      x += 40;
    } else if (kind < 0.5) {
      const w = 40 + r() * 40, h = 6 + r() * 5;
      ctx.beginPath(); ctx.moveTo(x, horizon - h); ctx.lineTo(x + w, horizon - h); ctx.lineTo(x + w - 6, horizon); ctx.lineTo(x + 4, horizon); ctx.fill();
      ctx.fillRect(x + w * 0.6, horizon - h - 7, w * 0.2, 7);
      x += w + 10;
    } else {
      const w = 20 + r() * 25, h = 6 + r() * 8;
      ctx.fillRect(x, horizon - h, w, h);
      x += w + 2;
    }
  }
  const edge = base - up(n, 0.35);
  water(ctx, s, p, r, horizon, edge + 2);
  // the quay's timber edge, then the boards
  paving(ctx, s, r, base, ['#8a7058', '#7d6450', '#957b62', '#735c48'].map(c => lit(p, c)), 0.28, 3.5, lit(p, '#4f3f31'));
  ctx.fillStyle = lit(p, '#5c4a3a');
  ctx.fillRect(0, edge, s.w, base - edge);
  ctx.fillStyle = lit(p, '#6e5a46');
  ctx.fillRect(0, edge, s.w, Math.max(1, up(n, 0.08)));
  groundShade(ctx, s, p, base);
  for (const bx of alongSides(n, r, 6, across(n, 0.5))) {
    // an iron bollard
    const bw = across(n, 0.38), bh = up(n, 0.55);
    ctx.fillStyle = lit(p, '#2c3236');
    ctx.fillRect(bx - bw / 2, base - bh, bw, bh);
    ctx.fillRect(bx - bw * 0.7, base - bh - up(n, 0.12), bw * 1.4, up(n, 0.14));
    ctx.fillStyle = 'rgba(255,255,255,0.15)';
    ctx.fillRect(bx - bw / 2, base - bh, bw * 0.25, bh);
  }
}

function country(sc: Scene) {
  const { ctx, s, p, r, base, horizon } = sc;
  const n = shrink(s, 0.55);
  sky(sc, horizon);
  hills(ctx, s, r, horizon, s.h * 0.09, mix(p.hill, p.haze, 0.55));
  hills(ctx, s, r, horizon + 2, s.h * 0.04, mix(p.hill, p.haze, 0.3));
  const verge = base - 1.0 * s.sinE * s.ppm;
  const wallTop = verge - up(n, 0.6);
  // fields in bands, nearer bands deeper, poplars on some of their edges
  const greens = ['#9db36e', '#c8b866', '#8ca866', '#b9a95e', '#a3b874'];
  const bands = 6;
  let prev = horizon;
  for (let k = 0; k < bands; k++) {
    const f = (k + 1) / bands;
    const y = lerp(horizon, wallTop + 4, Math.pow(f, 1.6));
    const haze = (1 - f) * 0.55;
    ctx.fillStyle = mix(greens[Math.floor(r() * greens.length)], p.haze, haze);
    ctx.fillRect(0, prev, s.w, y - prev + 1);
    ctx.fillStyle = mix('#000000', p.haze, 0.6, 0.12);
    for (let i = 0; i < 6; i++) ctx.fillRect(0, lerp(prev, y, i / 6), s.w, 1);
    if (k < bands - 1 && r() < 0.7) {
      const scale = lerp(0.6, 2.2, f);
      for (let px = r() * 40; px < s.w; px += (14 + r() * 18) * scale) {
        if (r() < 0.25) continue;
        ctx.fillStyle = mix('#3f5a3a', p.haze, haze);
        ctx.beginPath(); ctx.ellipse(px, prev - 9 * scale, 2.6 * scale, 10 * scale, 0, 0, Math.PI * 2); ctx.fill();
      }
    }
    if (k === 2) farmhouse(ctx, p, r, s, prev + 1, 1.4, haze);
    prev = y;
  }
  // a dry-stone wall along the road and its grass verge
  ctx.fillStyle = lit(p, '#7f9a55');
  ctx.fillRect(0, wallTop, s.w, base - wallTop);
  for (let x = 0; x < s.w; x += across(n, 0.35) * (0.6 + r() * 0.8)) {
    const sw = across(n, 0.4) * (0.6 + r() * 0.8);
    ctx.fillStyle = lit(p, ['#b4aa96', '#a59b88', '#c2b8a3'][Math.floor(r() * 3)]);
    ctx.fillRect(x, wallTop + r() * up(n, 0.1), sw, verge - wallTop - up(n, 0.05));
  }
  ctx.fillStyle = lit(p, '#8a8a62');
  ctx.fillRect(0, wallTop - up(n, 0.08), s.w, up(n, 0.1));
  ctx.fillStyle = lit(p, '#86a35c');
  ctx.fillRect(0, verge, s.w, base - verge);
  // the road
  paving(ctx, s, r, base, ['#6f6e6a', '#686763', '#76756f'].map(c => lit(p, c)), 0.6, 0.6, lit(p, '#64635f'), false);
  groundShade(ctx, s, p, base);
}

function farmhouse(ctx: Ctx, p: Palette, r: Rng, s: Shot, y: number, sc: number, haze: number) {
  const x = s.w * (r() < 0.5 ? 0.08 + r() * 0.15 : 0.72 + r() * 0.15);
  const w = 26 * sc, h = 11 * sc;
  ctx.fillStyle = mix('#f1e6cf', p.haze, haze);
  ctx.fillRect(x, y - h, w, h);
  ctx.fillStyle = mix('#b5563c', p.haze, haze);
  ctx.beginPath(); ctx.moveTo(x - 2 * sc, y - h); ctx.lineTo(x + w / 2, y - h - 8 * sc); ctx.lineTo(x + w + 2 * sc, y - h); ctx.fill();
  ctx.fillStyle = mix('#4b4f58', p.haze, haze);
  ctx.fillRect(x + 4 * sc, y - h * 0.6, 3 * sc, 3.5 * sc);
  ctx.fillRect(x + w - 7 * sc, y - h * 0.6, 3 * sc, 3.5 * sc);
  ctx.fillRect(x + w / 2 - 2 * sc, y - 6 * sc, 4 * sc, 6 * sc);
}

function airfield(sc: Scene) {
  const { ctx, s, p, r, base, horizon } = sc;
  const n = shrink(s, 0.6);
  sky(sc, horizon);
  hills(ctx, s, r, horizon, s.h * 0.08, mix(p.hill, p.haze, 0.55));
  // grass to the far hangars
  const grass = ctx.createLinearGradient(0, horizon, 0, base);
  grass.addColorStop(0, mix('#9fae78', p.haze, 0.5));
  grass.addColorStop(1, lit(p, '#8ea35e'));
  ctx.fillStyle = grass;
  ctx.fillRect(0, horizon, s.w, base - horizon);
  // hangars: round roofs, dark open doors; a tower
  const far = (c: string) => mix(c, p.haze, 0.45);
  for (let i = 0; i < 3; i++) {
    const x = s.w * (0.08 + i * 0.3 + r() * 0.08), w = 70 + r() * 30, h = 22 + r() * 6;
    ctx.fillStyle = far('#9aa2a8');
    ctx.beginPath(); ctx.moveTo(x, horizon + 2); ctx.lineTo(x, horizon - h * 0.4); ctx.quadraticCurveTo(x + w / 2, horizon - h * 1.4, x + w, horizon - h * 0.4); ctx.lineTo(x + w, horizon + 2); ctx.fill();
    ctx.fillStyle = far('#3c4248');
    ctx.fillRect(x + w * 0.2, horizon - h * 0.5, w * 0.6, h * 0.5 + 2);
  }
  const tx = s.w * (r() < 0.5 ? 0.04 : 0.92);
  ctx.fillStyle = far('#c9c4b6');
  ctx.fillRect(tx, horizon - 46, 10, 48);
  ctx.fillStyle = far('#3f5566');
  ctx.fillRect(tx - 4, horizon - 56, 18, 10);
  // the runway's edge lights along the near line
  const apron = base;
  paving(ctx, s, r, apron, ['#b7b4aa', '#aeaba1', '#bfbcb2'].map(c => lit(p, c)), 5, 5, lit(p, '#8f8c83'));
  ctx.fillStyle = lit(p, '#e2b93b');
  ctx.fillRect(0, lerp(apron, s.h, 0.45), s.w, Math.max(2, 0.2 * s.sinE * s.ppm));
  groundShade(ctx, s, p, apron);
  for (const x of alongSides(n, r, 14, across(n, 0.4))) {
    ctx.fillStyle = lit(p, '#3b3f44');
    ctx.fillRect(x - across(n, 0.06), apron - up(n, 0.4), across(n, 0.12), up(n, 0.4));
    ctx.fillStyle = '#f4d27a';
    ctx.fillRect(x - across(n, 0.12), apron - up(n, 0.55), across(n, 0.24), up(n, 0.16));
  }
}

function cliff(sc: Scene) {
  const { ctx, s, p, r, base, horizon } = sc;
  const n = shrink(s, 0.6);
  sky(sc, horizon);
  // the sea right below the edge, from the far line to the grass
  const edge = base - up(n, 0.3);
  water(ctx, s, p, r, horizon, edge + 2);
  // a headland with a lighthouse
  const side = r() < 0.5;
  const hx = side ? 0 : s.w * 0.62, hw = s.w * 0.38;
  ctx.fillStyle = mix('#7d8a66', p.haze, 0.45);
  ctx.beginPath(); ctx.moveTo(hx, horizon + 6); ctx.quadraticCurveTo(hx + hw * 0.5, horizon - 22, hx + hw, horizon + 6); ctx.fill();
  const lx = hx + hw * (side ? 0.3 : 0.7);
  ctx.fillStyle = mix('#f3efe6', p.haze, 0.3);
  ctx.fillRect(lx - 3, horizon - 36, 6, 22);
  ctx.fillStyle = mix('#b5463c', p.haze, 0.3);
  ctx.fillRect(lx - 3, horizon - 30, 6, 4);
  ctx.fillRect(lx - 4, horizon - 40, 8, 4);
  // rocks with foam in the sea
  for (let i = 0; i < 4; i++) {
    const rx = r() * s.w, ry = lerp(horizon + 10, edge - 6, r()), rw = 8 + r() * 18;
    ctx.fillStyle = mix('#5a5a55', p.haze, 0.3);
    ctx.beginPath(); ctx.ellipse(rx, ry, rw, rw * 0.35, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.fillRect(rx - rw * 1.1, ry, rw * 2.2, 1.5);
  }
  // the grass top with its tufts at the edge
  const g = ctx.createLinearGradient(0, edge, 0, s.h);
  g.addColorStop(0, lit(p, '#93aa62'));
  g.addColorStop(1, lit(p, '#6f8a48'));
  ctx.fillStyle = g;
  ctx.fillRect(0, edge, s.w, s.h - edge);
  for (let x = 0; x < s.w; x += 2 + r() * 9) {
    ctx.fillStyle = lit(p, r() < 0.5 ? '#7d9852' : '#a7b872');
    const th = up(n, 0.04 + r() * r() * 0.3);
    ctx.beginPath(); ctx.moveTo(x - 2, edge + 2); ctx.lineTo(x + (r() - 0.5) * 3, edge - th); ctx.lineTo(x + 2, edge + 2); ctx.fill();
  }
  groundShade(ctx, s, p, edge);
}

// ---------- the battles ----------

type Enemy = 'tank' | 'walker' | 'dino' | 'dragon' | 'worm';
interface Fighter { x: number; y: number; mouth: [number, number]; kind: Enemy }

function battle(sc: Scene, hero: 'beast' | 'machine') {
  const { ctx, s, p, r, base, horizon } = sc;
  const night = hero === 'machine';
  sky(sc, horizon);
  if (night) {
    // fire on the sky behind the ruins
    const glow = ctx.createLinearGradient(0, horizon - s.h * 0.25, 0, horizon);
    glow.addColorStop(0, 'rgba(255,90,40,0)');
    glow.addColorStop(1, 'rgba(255,110,50,0.38)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, horizon - s.h * 0.25, s.w, s.h * 0.25);
    // searchlights sweeping
    for (let i = 0; i < 3; i++) {
      const x0 = s.w * (0.1 + r() * 0.8), ang = -Math.PI / 2 + (r() - 0.5) * 1.1;
      const len = s.h * 1.1, spread = 0.05;
      const g = ctx.createLinearGradient(x0, horizon, x0 + Math.cos(ang) * len, horizon + Math.sin(ang) * len);
      g.addColorStop(0, 'rgba(190,215,255,0.35)');
      g.addColorStop(1, 'rgba(190,215,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(x0, horizon);
      ctx.lineTo(x0 + Math.cos(ang - spread) * len, horizon + Math.sin(ang - spread) * len);
      ctx.lineTo(x0 + Math.cos(ang + spread) * len, horizon + Math.sin(ang + spread) * len);
      ctx.fill();
    }
  }
  // ruins on the skyline: broken blocks, bare floors; smoke columns
  ruins(ctx, s, p, r, horizon, night);
  for (let i = 0; i < 3; i++) smoke(ctx, r, s.w * (0.1 + r() * 0.8), horizon - 4, s.h * (0.35 + r() * 0.25), night);
  // the torn ground to the near line
  const g = ctx.createLinearGradient(0, horizon, 0, s.h);
  g.addColorStop(0, night ? '#2a2630' : mix('#8f8574', p.haze, 0.45));
  g.addColorStop(1, night ? '#120f14' : lit(p, '#6a6152'));
  ctx.fillStyle = g;
  ctx.fillRect(0, horizon, s.w, s.h - horizon);
  for (let i = 0; i < 26; i++) {
    const f = r();
    const y = lerp(horizon + 4, s.h, f * f);
    const sc2 = lerp(0.3, 1.6, (y - horizon) / (s.h - horizon));
    rubble(ctx, r, r() * s.w, y, sc2, night, p);
  }
  for (let i = 0; i < 5; i++) {
    const y = lerp(horizon + 10, s.h, r());
    const sc2 = lerp(0.3, 1.4, (y - horizon) / (s.h - horizon));
    ctx.fillStyle = night ? 'rgba(0,0,0,0.45)' : 'rgba(50,40,30,0.35)';
    ctx.beginPath(); ctx.ellipse(r() * s.w, y, 40 * sc2, 8 * sc2, 0, 0, Math.PI * 2); ctx.fill();
  }
  if (night) for (let i = 0; i < 4; i++) {
    // fires burning on the field
    const y = lerp(horizon + 6, base, r()), x = r() * s.w, sc2 = lerp(0.5, 1.4, (y - horizon) / Math.max(1, base - horizon));
    halo(ctx, x, y - 6 * sc2, 40 * sc2, 'rgba(255,120,40,0.45)');
    flame(ctx, x, y, 10 * sc2);
  }

  // the enemies in the middle distance, clear of the hero where they can be
  const kinds: Enemy[] = hero === 'machine' ? ['dino', 'dragon', 'worm', 'dino'] : ['tank', 'walker', 'tank', 'walker'];
  const enemies: Fighter[] = [];
  const spots = [0.12, 0.88, 0.3, 0.72].map(f => f + (r() - 0.5) * 0.06);
  const count = 3 + (r() < 0.5 ? 1 : 0);
  for (let i = 0; i < count; i++) {
    const kind = kinds[i % kinds.length];
    const x = s.w * spots[i];
    const flying = kind === 'dragon';
    const y = flying ? lerp(s.h * 0.08, horizon - 10, r()) : lerp(horizon + 4, Math.min(base, horizon + (base - horizon) * 0.55), r());
    const size = s.h * (flying ? 0.22 : lerp(0.17, 0.28, (y - horizon) / Math.max(1, base - horizon)));
    // fire behind them, so their outline stands out of the dark
    if (night) halo(ctx, x, y - size * 0.5, size * 1.1, 'rgba(255,110,50,0.4)');
    const facing = x < s.w / 2 ? 1 : -1;
    enemies.push(drawEnemy(ctx, kind, x, y, size, facing, night, p));
  }

  // the exchange of fire: theirs at the hero, the hero's at them; they cross behind the car
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const heroAt = () => [lerp(s.left, s.right, 0.2 + r() * 0.6), lerp(s.top, Math.min(s.frontY, s.h), 0.25 + r() * 0.4)] as [number, number];
  for (const e of enemies) {
    const [hx, hy] = heroAt();
    if (e.kind === 'dino' || e.kind === 'dragon') breath(ctx, e.mouth, [hx, hy], night);
    else if (e.kind === 'worm') bolt(ctx, e.mouth, [hx, hy], '#b7ff6a');
    else tracer(ctx, r, e.mouth, [hx, hy], night ? '#ff5a3c' : '#ffd36a');
    muzzle(ctx, e.mouth[0], e.mouth[1], s.h * 0.03, e.kind === 'worm' ? '#c8ff8a' : '#ffd49a');
  }
  for (const e of enemies) {
    if (r() < 0.25) continue;
    const from = heroAt();
    const target: [number, number] = [e.x + (r() - 0.5) * s.h * 0.08, e.y - s.h * 0.05 * r()];
    if (hero === 'machine') tracer(ctx, r, from, target, r() < 0.5 ? '#ff3b2f' : '#7fb6ff');
    else breath(ctx, from, target, false);
    blast(ctx, r, target[0], target[1], s.h * 0.05, night);
  }
  ctx.restore();
  // dust and embers in the air
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = night ? `rgba(255,${120 + Math.floor(r() * 80)},60,${0.4 + r() * 0.5})` : `rgba(255,240,210,${0.15 + r() * 0.25})`;
    ctx.fillRect(r() * s.w, r() * s.h, 1.5, 1.5);
  }
  groundShade(ctx, s, p, base);
}

function ruins(ctx: Ctx, s: Shot, p: Palette, r: Rng, y: number, night: boolean) {
  let x = -10;
  while (x < s.w) {
    const w = 18 + r() * 40, h = 14 + r() * 55;
    ctx.fillStyle = night ? '#0d0f1a' : mix('#7a7468', p.haze, 0.5);
    ctx.beginPath();
    ctx.moveTo(x, y + 1);
    ctx.lineTo(x, y - h);
    // a broken top
    const steps = 3 + Math.floor(r() * 3);
    for (let i = 1; i <= steps; i++) ctx.lineTo(x + w * i / steps, y - h * (0.55 + r() * 0.45));
    ctx.lineTo(x + w, y + 1);
    ctx.fill();
    // empty window holes
    ctx.fillStyle = night ? (r() < 0.4 ? 'rgba(255,120,50,0.8)' : '#05060b') : mix('#3e3a34', p.haze, 0.45);
    for (let fy = y - h * 0.4; fy > y - h * 0.9; fy -= 8) for (let fx = x + 3; fx < x + w - 4; fx += 7) if (r() < 0.6) ctx.fillRect(fx, fy, 3, 4);
    x += w + r() * 10;
  }
}

function smoke(ctx: Ctx, r: Rng, x: number, y: number, h: number, night: boolean) {
  for (let i = 0; i < 14; i++) {
    const f = i / 13;
    const rad = 8 + f * h * 0.18;
    ctx.fillStyle = night ? `rgba(30,30,40,${0.45 - f * 0.25})` : `rgba(90,84,78,${0.42 - f * 0.28})`;
    ctx.beginPath();
    ctx.arc(x + Math.sin(f * 3 + r()) * h * 0.08 + f * h * 0.15, y - f * h, rad, 0, Math.PI * 2);
    ctx.fill();
  }
}

function rubble(ctx: Ctx, r: Rng, x: number, y: number, sc: number, night: boolean, p: Palette) {
  const n = 2 + Math.floor(r() * 4);
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = night ? ['#2a2730', '#1c1a22', '#36323c'][i % 3] : lit(p, ['#7c7366', '#9a8f7f', '#655d52'][i % 3]);
    const w = (4 + r() * 10) * sc, h = (2 + r() * 5) * sc;
    ctx.beginPath();
    ctx.moveTo(x + (r() - 0.5) * 14 * sc, y);
    ctx.lineTo(x + w * 0.2, y - h);
    ctx.lineTo(x + w, y - h * 0.4);
    ctx.lineTo(x + w * 1.1, y);
    ctx.fill();
    x += w * 0.7;
  }
}

function flame(ctx: Ctx, x: number, y: number, h: number) {
  const g = ctx.createLinearGradient(x, y, x, y - h * 2);
  g.addColorStop(0, '#fff2b0');
  g.addColorStop(0.4, '#ff9a3c');
  g.addColorStop(1, 'rgba(255,60,20,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(x - h * 0.6, y);
  ctx.quadraticCurveTo(x - h * 0.5, y - h, x, y - h * 2);
  ctx.quadraticCurveTo(x + h * 0.5, y - h, x + h * 0.6, y);
  ctx.fill();
}

function drawEnemy(ctx: Ctx, kind: Enemy, x: number, y: number, size: number, facing: number, night: boolean, p: Palette): Fighter {
  const body = night ? '#161826' : mix('#4c5048', p.haze, 0.3);
  const rim = night ? 'rgba(255,120,60,0.7)' : 'rgba(255,255,255,0.25)';
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(facing, 1);
  ctx.fillStyle = body;
  let mouth: [number, number] = [0, 0];
  const S = size;
  switch (kind) {
    case 'tank': {
      ctx.beginPath(); ctx.roundRect(-S * 0.6, -S * 0.22, S * 1.2, S * 0.22, S * 0.1); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-S * 0.55, -S * 0.22); ctx.lineTo(-S * 0.45, -S * 0.38); ctx.lineTo(S * 0.5, -S * 0.38); ctx.lineTo(S * 0.58, -S * 0.22); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-S * 0.05, -S * 0.42, S * 0.28, S * 0.12, 0, 0, Math.PI * 2); ctx.fill();
      ctx.save(); ctx.translate(S * 0.15, -S * 0.46); ctx.rotate(-0.12); ctx.fillRect(0, -S * 0.025, S * 0.75, S * 0.05); ctx.restore();
      mouth = [S * 0.15 + Math.cos(-0.12) * S * 0.75, -S * 0.46 + Math.sin(-0.12) * S * 0.75];
      ctx.fillStyle = rim; ctx.fillRect(-S * 0.45, -S * 0.4, S * 0.9, Math.max(1, S * 0.015));
      break;
    }
    case 'walker': {
      ctx.fillRect(-S * 0.3, -S * 1.0, S * 0.6, S * 0.35);
      ctx.fillRect(-S * 0.05, -S * 1.12, S * 0.22, S * 0.12);
      for (const k of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(k * S * 0.15, -S * 0.66); ctx.lineTo(k * S * 0.32, -S * 0.36); ctx.lineTo(k * S * 0.18, 0); ctx.lineTo(k * S * 0.28, 0); ctx.lineTo(k * S * 0.42, -S * 0.36); ctx.lineTo(k * S * 0.25, -S * 0.66); ctx.fill();
      }
      ctx.fillRect(S * 0.25, -S * 0.86, S * 0.5, S * 0.07);
      mouth = [S * 0.75, -S * 0.83];
      ctx.fillStyle = night ? '#ff3b2f' : '#ffcf6a'; ctx.fillRect(S * 0.06, -S * 1.08, S * 0.08, S * 0.04);
      break;
    }
    case 'dino': {
      ctx.beginPath(); ctx.ellipse(0, -S * 0.55, S * 0.35, S * 0.2, -0.15, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-S * 0.3, -S * 0.6); ctx.quadraticCurveTo(-S * 0.8, -S * 0.55, -S * 1.05, -S * 0.3); ctx.lineTo(-S * 0.3, -S * 0.45); ctx.fill();
      ctx.beginPath(); ctx.moveTo(S * 0.2, -S * 0.65); ctx.lineTo(S * 0.35, -S * 0.95); ctx.lineTo(S * 0.72, -S * 0.92); ctx.lineTo(S * 0.72, -S * 0.82); ctx.lineTo(S * 0.42, -S * 0.78); ctx.lineTo(S * 0.3, -S * 0.5); ctx.fill();
      ctx.beginPath(); ctx.moveTo(S * 0.4, -S * 0.8); ctx.lineTo(S * 0.7, -S * 0.74); ctx.lineTo(S * 0.42, -S * 0.72); ctx.fill();
      for (const k of [-0.12, 0.1]) { ctx.beginPath(); ctx.moveTo(S * k - S * 0.08, -S * 0.5); ctx.lineTo(S * k + S * 0.1, -S * 0.5); ctx.lineTo(S * k + S * 0.06, 0); ctx.lineTo(S * k - S * 0.08, 0); ctx.fill(); }
      ctx.fillRect(S * 0.28, -S * 0.55, S * 0.12, S * 0.04);
      mouth = [S * 0.72, -S * 0.8];
      ctx.fillStyle = night ? '#ffb347' : '#ff6a3c'; ctx.fillRect(S * 0.52, -S * 0.9, S * 0.05, S * 0.03);
      break;
    }
    case 'dragon': {
      ctx.beginPath(); ctx.ellipse(0, 0, S * 0.32, S * 0.1, -0.1, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-S * 0.1, -S * 0.04); ctx.lineTo(-S * 0.55, -S * 0.7); ctx.lineTo(-S * 0.35, -S * 0.25); ctx.lineTo(-S * 0.75, -S * 0.45); ctx.lineTo(-S * 0.3, -S * 0.05); ctx.fill();
      ctx.beginPath(); ctx.moveTo(S * 0.05, -S * 0.05); ctx.lineTo(S * 0.15, -S * 0.75); ctx.lineTo(S * 0.2, -S * 0.3); ctx.lineTo(S * 0.45, -S * 0.55); ctx.lineTo(S * 0.15, 0); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-S * 0.3, 0); ctx.quadraticCurveTo(-S * 0.7, S * 0.1, -S * 0.9, -S * 0.05); ctx.lineTo(-S * 0.3, S * 0.05); ctx.fill();
      ctx.beginPath(); ctx.moveTo(S * 0.28, -S * 0.04); ctx.lineTo(S * 0.5, S * 0.02); ctx.lineTo(S * 0.58, S * 0.08); ctx.lineTo(S * 0.3, S * 0.06); ctx.fill();
      mouth = [S * 0.58, S * 0.07];
      break;
    }
    case 'worm': {
      ctx.lineCap = 'round';
      ctx.strokeStyle = body;
      ctx.lineWidth = S * 0.22;
      ctx.beginPath(); ctx.moveTo(-S * 0.6, 0); ctx.quadraticCurveTo(-S * 0.4, -S * 1.2, S * 0.25, -S * 0.85); ctx.stroke();
      ctx.lineWidth = S * 0.04;
      ctx.strokeStyle = night ? '#1b1d2a' : mix('#3a3d36', p.haze, 0.3);
      for (let i = 0; i < 7; i++) { const f = i / 7; ctx.beginPath(); ctx.arc(lerp(-S * 0.55, S * 0.2, f), lerp(-S * 0.2, -S * 0.88, Math.sin(f * Math.PI / 2)), S * 0.11, 0, Math.PI * 2); ctx.stroke(); }
      ctx.fillStyle = body;
      ctx.beginPath(); ctx.ellipse(S * 0.32, -S * 0.82, S * 0.14, S * 0.16, 0.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = night ? '#d6ff7a' : '#9ccf4a';
      ctx.beginPath(); ctx.arc(S * 0.42, -S * 0.78, S * 0.05, 0, Math.PI * 2); ctx.fill();
      // dirt thrown up where it broke out
      ctx.fillStyle = night ? '#1d1a20' : mix('#6a5e4c', p.haze, 0.3);
      ctx.beginPath(); ctx.ellipse(-S * 0.6, 0, S * 0.3, S * 0.08, 0, Math.PI, 0); ctx.fill();
      mouth = [S * 0.44, -S * 0.78];
      break;
    }
  }
  ctx.restore();
  return { x, y, kind, mouth: [x + mouth[0] * facing, y + mouth[1]] };
}

/** a burst of tracer: short bright dashes along the line */
function tracer(ctx: Ctx, r: Rng, a: [number, number], b: [number, number], color: string) {
  const n = 3 + Math.floor(r() * 3);
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (let i = 0; i < n; i++) {
    const t0 = 0.1 + r() * 0.75, t1 = t0 + 0.06 + r() * 0.06;
    for (const [width, alpha] of [[6, 0.18], [2.4, 0.6], [1, 1]] as const) {
      ctx.strokeStyle = width === 1 ? '#fff6e0' : color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = width;
      ctx.beginPath(); ctx.moveTo(a[0] + dx * t0, a[1] + dy * t0); ctx.lineTo(a[0] + dx * t1, a[1] + dy * t1); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
}

/** a plasma bolt: one long glowing streak */
function bolt(ctx: Ctx, a: [number, number], b: [number, number], color: string) {
  for (const [width, alpha] of [[10, 0.15], [4, 0.45], [1.5, 1]] as const) {
    ctx.strokeStyle = width === 1.5 ? '#f6ffe8' : color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.beginPath(); ctx.moveTo(lerp(a[0], b[0], 0.15), lerp(a[1], b[1], 0.15)); ctx.lineTo(lerp(a[0], b[0], 0.55), lerp(a[1], b[1], 0.55)); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/** a jet of fire widening from the mouth */
function breath(ctx: Ctx, a: [number, number], b: [number, number], night: boolean) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) * 0.6;
  const ang = Math.atan2(dy, dx);
  ctx.save();
  ctx.translate(a[0], a[1]);
  ctx.rotate(ang);
  const g = ctx.createLinearGradient(0, 0, len, 0);
  g.addColorStop(0, 'rgba(255,250,200,0.95)');
  g.addColorStop(0.35, night ? 'rgba(255,150,60,0.75)' : 'rgba(255,140,50,0.7)');
  g.addColorStop(1, 'rgba(255,60,20,0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -2);
  ctx.quadraticCurveTo(len * 0.5, -len * 0.12, len, -len * 0.16);
  ctx.lineTo(len, len * 0.16);
  ctx.quadraticCurveTo(len * 0.5, len * 0.12, 0, 2);
  ctx.fill();
  ctx.restore();
}

function muzzle(ctx: Ctx, x: number, y: number, size: number, color: string) {
  halo(ctx, x, y, size * 2.2, 'rgba(255,210,140,0.55)');
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, rad = i % 2 ? size * 0.35 : size;
    ctx.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
  }
  ctx.fill();
}

function blast(ctx: Ctx, r: Rng, x: number, y: number, size: number, night: boolean) {
  halo(ctx, x, y, size * 2.4, night ? 'rgba(255,130,50,0.6)' : 'rgba(255,190,110,0.5)');
  for (let i = 0; i < 7; i++) {
    ctx.fillStyle = i < 3 ? '#fff0b8' : 'rgba(255,140,60,0.8)';
    ctx.beginPath();
    ctx.arc(x + (r() - 0.5) * size, y + (r() - 0.5) * size * 0.7, size * (0.2 + r() * 0.35), 0, Math.PI * 2);
    ctx.fill();
  }
}
