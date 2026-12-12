import * as THREE from 'three';
import { MeshKit, v3, type V3 } from './meshKit.ts';
import {
  groundAt, KREMLIN_BRIDGE, KREMLIN_WALL, kremlinBridge, kremlinTowers, kremlinWall,
  type KremlinTier, type KremlinTower,
} from './kremlinPlan.ts';

// The Moscow Kremlin (landmarks/kremlinPlan: where the towers stand, how tall, the wall's runs):
// red brick, white stone bands, green tented roofs, ruby stars on the five gate towers, gilt
// vanes on the rest, the clock on the Spasskaya, swallow-tail merlons along the wall.
//
// Every vertex rises with the relief by the ground under it (MeshKit.lift → iGround): the wall
// follows the hill, each tower stands level on the ground at its middle.
//
// detail 0 (near): swallow-tail merlons, the wall's inner parapet, bands, windows, the clock;
// 1: plain merlons, bands; 2 (far): the wall, the shafts, the tiers, the tents and the stars.

export const KREMLIN_PALETTE: Record<string, string> = {
  brick: '#a5402f',
  white: '#ebe4d3',
  tent: '#2f6b4b',
  star: '#d0182e',
  gold: '#d6aa4a',
  dark: '#2a2622',
  clock: '#1e2b50',
};

const DOWN = v3(0, -1, 0);
/** how deep every footing goes below its ground (hides the relief's small mismatches) */
const FOOT = -10;

type Frame = { x: number; z: number; c: number; s: number };
const frameOf = (t: KremlinTower): Frame => ({ x: t.x, z: t.z, c: Math.cos(t.yaw), s: Math.sin(t.yaw) });
/** a point given along a tower's own sides (u, v) at height y */
const at = (f: Frame, u: number, v: number, y: number) => v3(f.x + u * f.c - v * f.s, y, f.z + u * f.s + v * f.c);

/** A level ring round a tower's middle: a box (hu × hv), an octagon or a circle of radius `r`. */
function ring(f: Frame, shape: 'square' | 'oct' | 'round', hu: number, hv: number, y: number, segments: number): V3[] {
  if (shape === 'square') return [at(f, -hu, -hv, y), at(f, hu, -hv, y), at(f, hu, hv, y), at(f, -hu, hv, y)];
  const n = shape === 'oct' ? 8 : segments;
  // an octagon's flats face the tower's sides; its across-flats is 2r
  const r = shape === 'oct' ? hu / Math.cos(Math.PI / 8) : hu;
  return Array.from({ length: n }, (_, k) => {
    const a = (k + 0.5) / n * Math.PI * 2;
    return at(f, Math.cos(a) * r, Math.sin(a) * r, y);
  });
}

/** A prism between two levels of the same ring, its top closed. */
function prism(kit: MeshKit, make: (y: number) => V3[], y0: number, y1: number, top = true) {
  kit.loft(make(y0), make(y1), [false, top]);
}

/** A box turned along `a` (unit x, z), `ha` along, `hn` across, from y0 to y1. */
function turnedBox(kit: MeshKit, cx: number, cz: number, a: [number, number], ha: number, hn: number, y0: number, y1: number, caps: [boolean, boolean] = [false, true]) {
  const n: [number, number] = [-a[1], a[0]];
  const p = (sa: number, sn: number, y: number) => v3(cx + a[0] * sa + n[0] * sn, y, cz + a[1] * sa + n[1] * sn);
  const r = (y: number) => [p(-ha, -hn, y), p(ha, -hn, y), p(ha, hn, y), p(-ha, hn, y)];
  kit.loft(r(y0), r(y1), caps);
}

/**
 * A merlon on a wall's outer edge: middle (cx, cz), `a` along the wall, `n` out of it, from y0 up.
 * The swallow-tail: two horns with a notch between (detail 0); a plain block otherwise.
 */
function merlon(kit: MeshKit, cx: number, cz: number, a: [number, number], n: [number, number], y0: number, size: { w: number; h: number; d: number; notch: number }, swallow: boolean) {
  const { w, h, d, notch } = size;
  if (!swallow) { turnedBox(kit, cx, cz, a, w / 2, d / 2, y0, y0 + h); return; }
  const P = (s: number, y: number, side: number) => v3(cx + a[0] * s + n[0] * side * d / 2, y0 + y, cz + a[1] * s + n[1] * side * d / 2);
  const profile: [number, number][] = [[-w / 2, 0], [w / 2, 0], [w / 2, h], [0, h - notch], [-w / 2, h]];
  const out = v3(n[0], 0, n[1]), back = v3(-n[0], 0, -n[1]);
  for (const [side, dir] of [[1, out], [-1, back]] as const) {
    const q = (i: number) => P(profile[i][0], profile[i][1], side);
    // the face as two convex halves either side of the notch
    kit.quad(P(-w / 2, 0, side), P(0, 0, side), q(3), q(4), dir);
    kit.quad(P(0, 0, side), q(1), q(2), q(3), dir);
  }
  for (let i = 1; i < profile.length; i++) {
    const [s0, y0e] = profile[i], [s1, y1e] = profile[(i + 1) % profile.length];
    // the edge's outward normal in the profile's plane (it runs anticlockwise)
    const ns = y1e - y0e, ny = -(s1 - s0);
    const dir = v3(a[0] * ns, ny, a[1] * ns);
    kit.quad(P(s0, y0e, 1), P(s1, y1e, 1), P(s1, y1e, -1), P(s0, y0e, -1), dir);
  }
}

/** Merlons all round a tower's shaft top (detail 0). */
function shaftMerlons(kit: MeshKit, f: Frame, t: KremlinTower, hu: number, hv: number, y: number) {
  const size = { w: 1.2, h: 1.9, d: 0.5, notch: 0.55 };
  if (t.spec.body === 'round') {
    const r = hu - 0.3, count = Math.max(8, Math.floor(Math.PI * 2 * r / 1.9));
    for (let k = 0; k < count; k++) {
      const ang = k / count * Math.PI * 2;
      const p = at(f, Math.cos(ang) * r, Math.sin(ang) * r, 0);
      const out = at(f, Math.cos(ang), Math.sin(ang), 0).sub(at(f, 0, 0, 0));
      merlon(kit, p.x, p.z, [-out.z, out.x], [out.x, out.z], y - 0.2, size, true);
    }
    return;
  }
  for (const [su, sv] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const half = su ? hv : hu, edge = su ? hu : hv;
    const count = Math.floor((2 * half - 1) / 1.9);
    const out = at(f, su, sv, 0).sub(at(f, 0, 0, 0));
    for (let k = 0; k < count; k++) {
      const s = -half + 0.5 + (k + 0.5) * (2 * half - 1) / count;
      const p = su ? at(f, su * (edge - 0.3), s, 0) : at(f, s, sv * (edge - 0.3), 0);
      merlon(kit, p.x, p.z, [-out.z, out.x], [out.x, out.z], y - 0.2, size, true);
    }
  }
}

/** A flat face on a tower's side: a window or a clock, `proud` off the wall, `u` along the side. */
function sidePlate(kit: MeshKit, f: Frame, side: [number, number], face: number, u: number, y0: number, y1: number, half: number, proud: number) {
  const [su, sv] = side;
  const out = at(f, su, sv, 0).sub(at(f, 0, 0, 0));
  const p = (s: number, y: number) => su ? at(f, su * (face + proud), s, y) : at(f, s, sv * (face + proud), y);
  kit.quad(p(u - half, y0), p(u + half, y0), p(u + half, y1), p(u - half, y1), out);
}

/** A round plate on a tower's side (the clock): `n` corners. */
function sideDisc(kit: MeshKit, f: Frame, side: [number, number], face: number, y: number, r: number, proud: number, n: number) {
  const [su, sv] = side;
  const out = at(f, su, sv, 0).sub(at(f, 0, 0, 0));
  const p = (s: number, yy: number) => su ? at(f, su * (face + proud), s, yy) : at(f, s, sv * (face + proud), yy);
  const pts = Array.from({ length: n }, (_, k) => p(Math.cos(k / n * Math.PI * 2) * r, y + Math.sin(k / n * Math.PI * 2) * r));
  kit.fan(pts, out);
}

/** The ruby star: five points, faceted (each face rises to the middle), in the tower's u–y plane. */
function star(kit: MeshKit, f: Frame, y: number, span: number) {
  const R = span / 2, r = R * 0.42, bulge = R * 0.2;
  const pts = Array.from({ length: 10 }, (_, k) => {
    const a = Math.PI / 2 + k / 10 * Math.PI * 2;
    const rr = k % 2 ? r : R;
    return at(f, Math.cos(a) * rr, 0, y + Math.sin(a) * rr);
  });
  for (const side of [1, -1]) {
    const tip = at(f, 0, side * bulge, y);
    const out = at(f, 0, side, 0).sub(at(f, 0, 0, 0));
    for (let k = 0; k < 10; k++) kit.tri(tip, pts[k], pts[(k + 1) % 10], out);
  }
}

/** A gilt vane: a thin spire, a knob, a little flag. */
function vane(kit: MeshKit, f: Frame, y0: number, y1: number, detail: number) {
  kit.material = 'gold';
  kit.box(f.x, f.z, y0, y1, 0.09, 0.09);
  if (detail > 0) return;
  const k = y0 + (y1 - y0) * 0.35;
  const knob = [at(f, 0.35, 0, k), at(f, 0, 0.35, k), at(f, -0.35, 0, k), at(f, 0, -0.35, k)];
  for (let i = 0; i < 4; i++) {
    const a = knob[i], b = knob[(i + 1) % 4];
    const side = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5).sub(v3(f.x, k, f.z));
    kit.tri(a, b, v3(f.x, k + 0.45, f.z), side.clone().setY(0.4));
    kit.tri(a, b, v3(f.x, k - 0.45, f.z), side.clone().setY(-0.4));
  }
  const top = y1 - 0.25;
  for (const side of [1, -1]) {
    const out = at(f, 0, side, 0).sub(at(f, 0, 0, 0));
    kit.quad(at(f, 0.1, 0, top), at(f, 1.0, 0, top), at(f, 1.0, 0, top - 0.6), at(f, 0.1, 0, top - 0.6), out);
  }
}

function tierRing(f: Frame, tier: KremlinTier, base: number, y: number, segments: number, grow = 0) {
  const h = tier.scale * base + grow;
  return ring(f, tier.shape, h, h, y, segments);
}

function addTower(kit: MeshKit, t: KremlinTower, detail: 0 | 1 | 2) {
  const f = frameOf(t), spec = t.spec;
  kit.lift = t.ground;
  const segments = detail === 0 ? 16 : detail === 1 ? 12 : 8;
  const bands = detail < 2;
  // the shaft: the whole footprint, or a square on a gate tower's forward works
  const side = Math.min(t.hx, t.hz);
  const round = spec.body === 'round';
  const hu = round ? Math.max(t.hx, t.hz) : spec.annex ? side : t.hx;
  const hv = round ? hu : spec.annex ? side : t.hz;
  const shaftRing = (grow: number) => (y: number) => round ? ring(f, 'round', hu + grow, hu + grow, y, segments) : ring(f, 'square', hu + grow, hv + grow, y, 4);
  if (spec.annex) {
    kit.material = 'brick';
    const annex = (grow: number) => (y: number) => ring(f, 'square', t.hx + grow, t.hz + grow, y, 4);
    prism(kit, annex(0), FOOT, spec.annex - (bands ? 0.7 : 0));
    if (bands) { kit.material = 'white'; prism(kit, annex(0.2), spec.annex - 0.7, spec.annex); }
  }
  kit.material = 'brick';
  // a round tower narrows a little to its top
  if (round) {
    kit.loft(ring(f, 'round', hu * 1.04, hu * 1.04, FOOT, segments), ring(f, 'round', hu, hu, spec.shaft - (bands ? 1 : 0), segments), [false, !bands]);
  } else prism(kit, shaftRing(0), FOOT, spec.shaft - (bands ? 1 : 0), !bands);
  if (bands) {
    kit.material = 'white';
    prism(kit, shaftRing(0.3), spec.shaft - 1, spec.shaft);
    if (detail === 0 && spec.tiers.length) { kit.material = 'brick'; shaftMerlons(kit, f, t, hu + 0.3, hv + 0.3, spec.shaft); }
  }
  // the tiers, each with a band at its top; windows and the clock on square ones
  const base = Math.min(hu, hv);
  let y = spec.shaft;
  spec.tiers.forEach((tier, i) => {
    const body = spec.whiteTiers ? 'white' : 'brick';
    kit.material = body;
    prism(kit, (yy) => tierRing(f, tier, base, yy, segments), y, tier.top - (bands ? 0.6 : 0), !bands);
    if (bands) { kit.material = 'white'; prism(kit, (yy) => tierRing(f, tier, base, yy, segments, 0.15), tier.top - 0.6, tier.top); }
    if (detail === 0 && tier.shape === 'square') {
      const h = tier.scale * base, mid = (y + tier.top) / 2;
      for (const s of [[1, 0], [-1, 0], [0, 1], [0, -1]] as [number, number][]) {
        if (spec.clock === i) {
          const r = Math.min(h * 0.62, 3.1);
          kit.material = 'gold';
          sideDisc(kit, f, s, h, mid, r + 0.35, 0.06, 16);
          kit.material = 'clock';
          sideDisc(kit, f, s, h, mid, r, 0.12, 16);
        } else if (tier.top - y > 3.5) {
          kit.material = 'dark';
          sidePlate(kit, f, s, h, 0, mid - 1.1, mid + 0.9, Math.min(0.55, h * 0.18), 0.05);
        }
      }
    }
    y = tier.top;
  });
  // the tent, a little wider than the tier it stands on (its eaves)
  if (spec.tent) {
    kit.material = 'tent';
    const last = spec.tiers.at(-1);
    const h = (last ? last.scale * base : base) + 0.45;
    const eaves = spec.tent.sides === 4 ? ring(f, 'square', h, h, y, 4) : ring(f, 'oct', h, h, y, 8);
    const tip = v3(f.x, spec.tent.top, f.z);
    for (let k = 0; k < eaves.length; k++) {
      const a = eaves[k], b = eaves[(k + 1) % eaves.length];
      kit.tri(a, b, tip, new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5).sub(v3(f.x, y, f.z)).setY(0.5));
    }
    kit.fan(eaves, DOWN);
    y = spec.tent.top;
  }
  if (spec.crown === 'star') {
    const span = spec.starSpan ?? 3;
    kit.material = 'gold';
    kit.box(f.x, f.z, y - 0.5, spec.crownTop - span * 0.85, 0.14, 0.14);
    kit.material = 'star';
    star(kit, f, spec.crownTop - span / 2, span);
  } else if (spec.crown === 'vane' && detail < 2) vane(kit, f, y - 0.3, spec.crownTop, detail);
}

function addWall(kit: MeshKit, detail: 0 | 1 | 2) {
  const W = KREMLIN_WALL;
  const step = detail === 0 ? 8 : detail === 1 ? 16 : 40;
  const size = { w: W.merlonWidth, h: W.merlonHeight, d: W.merlonDepth, notch: W.notch };
  for (const run of kremlinWall) {
    const { from, along, out, length, height: H } = run;
    const half = W.thickness / 2;
    const point = (s: number) => [from.x + along[0] * s, from.z + along[1] * s] as const;
    const pieces = Math.max(1, Math.ceil(length / step));
    // the body: outer face, walk, inner face, footing; it follows the ground
    kit.lift = groundAt;
    kit.material = 'brick';
    const section = (s: number) => {
      const [x, z] = point(s);
      return [
        v3(x + out[0] * half, FOOT, z + out[1] * half), v3(x + out[0] * half, H, z + out[1] * half),
        v3(x - out[0] * half, H, z - out[1] * half), v3(x - out[0] * half, FOOT, z - out[1] * half),
      ];
    };
    for (let k = 0; k < pieces; k++) kit.loft(section(length * k / pieces), section(length * (k + 1) / pieces));
    if (detail === 0) {
      // the low parapet on the inner edge of the walk
      const inner = (s: number) => {
        const [x, z] = point(s);
        const e = half, i = half - 0.5;
        return [v3(x - out[0] * i, H - 0.2, z - out[1] * i), v3(x - out[0] * i, H + 1.1, z - out[1] * i), v3(x - out[0] * e, H + 1.1, z - out[1] * e), v3(x - out[0] * e, H - 0.2, z - out[1] * e)];
      };
      for (let k = 0; k < pieces; k++) kit.loft(inner(length * k / pieces), inner(length * (k + 1) / pieces));
    }
    if (detail === 2) continue;
    // the merlons, kept off the towers
    const s0 = from.reach, s1 = length - run.to.reach;
    const count = Math.floor((s1 - s0) / W.merlonPitch);
    if (count < 1) continue;
    const first = s0 + ((s1 - s0) - (count - 1) * W.merlonPitch) / 2;
    for (let k = 0; k < count; k++) {
      const [x, z] = point(first + k * W.merlonPitch);
      const cx = x + out[0] * (half - W.merlonDepth / 2), cz = z + out[1] * (half - W.merlonDepth / 2);
      kit.lift = groundAt(cx, cz);
      merlon(kit, cx, cz, along, out, H - 0.3, size, detail === 0);
    }
  }
}

/** Троицкий мост: a walled ramp from Кутафья up to the Trinity gate. */
function addBridge(kit: MeshKit, detail: 0 | 1 | 2) {
  const B = KREMLIN_BRIDGE, { from, to } = kremlinBridge;
  const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz);
  const a: [number, number] = [dx / length, dz / length], n: [number, number] = [-a[1], a[0]];
  const along = (x: number, z: number) => Math.min(1, Math.max(0, ((x - from.x) * a[0] + (z - from.z) * a[1]) / length));
  kit.lift = (x, z) => from.ground + (to.ground - from.ground) * along(x, z);
  kit.material = 'brick';
  const pieces = detail === 2 ? 1 : 4;
  const mid = (t: number) => [from.x + dx * t, from.z + dz * t] as const;
  for (let k = 0; k < pieces; k++) {
    const t0 = k / pieces, t1 = (k + 1) / pieces;
    const sec = (t: number, y0: number, y1: number, o0: number, o1: number) => {
      const [x, z] = mid(t);
      return [v3(x + n[0] * o1, y0, z + n[1] * o1), v3(x + n[0] * o1, y1, z + n[1] * o1), v3(x + n[0] * o0, y1, z + n[1] * o0), v3(x + n[0] * o0, y0, z + n[1] * o0)];
    };
    kit.loft(sec(t0, -10, B.deck, -B.width / 2, B.width / 2), sec(t1, -10, B.deck, -B.width / 2, B.width / 2));
    for (const side of [1, -1]) {
      const o0 = side * (B.width / 2 - 0.6), o1 = side * B.width / 2;
      kit.loft(sec(t0, B.deck - 0.1, B.deck + B.parapet, Math.min(o0, o1), Math.max(o0, o1)), sec(t1, B.deck - 0.1, B.deck + B.parapet, Math.min(o0, o1), Math.max(o0, o1)));
    }
  }
  if (detail === 2) return;
  const size = { w: 1.1, h: 1.5, d: 0.55, notch: 0.45 };
  const s0 = from.reach, s1 = length - to.reach;
  const count = Math.floor((s1 - s0) / 1.8);
  for (let k = 0; k < count; k++) {
    const s = s0 + (k + 0.5) * (s1 - s0) / count;
    for (const side of [1, -1]) {
      const cx = from.x + a[0] * s + n[0] * side * (B.width / 2 - 0.3), cz = from.z + a[1] * s + n[1] * side * (B.width / 2 - 0.3);
      kit.lift = from.ground + (to.ground - from.ground) * along(cx, cz);
      merlon(kit, cx, cz, [a[0] * side, a[1] * side], [n[0] * side, n[1] * side], B.deck + B.parapet - 0.2, size, detail === 0);
    }
  }
}

export function buildKremlin(detail: 0 | 1 | 2): Map<string, THREE.BufferGeometry> {
  const kit = new MeshKit();
  addWall(kit, detail);
  addBridge(kit, detail);
  for (const t of kremlinTowers) addTower(kit, t, detail);
  return kit.finish();
}
