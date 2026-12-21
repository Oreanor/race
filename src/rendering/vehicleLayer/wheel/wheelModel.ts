// A wheel built in code: tyre, rim and a face in one of a few styles. It turns about z, its
// outer face looks along +z, and it is one tyre radius big — scale it to the car.

import * as THREE from 'three';
import { metalSheen } from '../../metalSheen.ts';
import type { Finish, WheelStyle } from './wheelStyle.ts';

/**
 * How many sections a ring of this radius (in tyre radii) is cut into. The tyre's outline is the
 * one seen against the road; the rings inside it (the lip, the hub, the cap) are smaller on the
 * screen and need fewer: a chord sags under 1% of the radius on the tyre and the rim, 2% on the small rings.
 */
const around = (radius: number) => radius >= 0.75 ? 28 : radius >= 0.3 ? 24 : 16;
/** A wheel's triangles at most, whatever its style (the tyre ~560, spokes ~720 of them). */
export const WHEEL_TRIANGLES = 1800;
type Rgb = [number, number, number];

function rgb(hex: string, shade = 1): Rgb {
  const color = new THREE.Color(hex);
  return [color.r * shade, color.g * shade, color.b * shade];
}

// tyres are black, whatever the model was painted with
const RUBBER = rgb('#171717'), TREAD = rgb('#111111');
const HOLE: Rgb = [0.004, 0.004, 0.004];

/** Triangles with flat or given normals, a colour per corner. */
class Part {
  position: number[] = [];
  normal: number[] = [];
  color: number[] = [];

  corner(p: readonly number[], n: readonly number[], c: Rgb) {
    this.position.push(p[0], p[1], p[2]);
    this.normal.push(n[0], n[1], n[2]);
    this.color.push(c[0], c[1], c[2]);
  }

  /** Counter-clockwise seen from the side it faces. */
  flat(points: readonly (readonly number[])[], c: Rgb) {
    const [a, b, d] = [points[0], points[1], points[points.length - 1]];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(n[0], n[1], n[2]) || 1;
    n[0] /= length; n[1] /= length; n[2] /= length;
    for (let k = 1; k + 1 < points.length; k++) for (const p of [points[0], points[k], points[k + 1]]) this.corner(p, n, c);
  }

  /** Four corners with a normal and a colour each. */
  quad(points: readonly (readonly number[])[], normals: readonly (readonly number[])[], colors: readonly Rgb[]) {
    for (const k of [0, 1, 2, 0, 2, 3]) this.corner(points[k], normals[k], colors[k]);
  }

  /**
   * A surface of revolution about z from a profile of (radius, z) points. It faces the side
   * that is on the right when walking the profile with the axis below: up over a tyre from
   * its inner bead to its outer one faces out.
   */
  lathe(profile: readonly { r: number; z: number; c: Rgb; hard?: boolean }[]) {
    // one count for the whole surface, by its widest ring: its rings stay joined
    const sections = around(Math.max(...profile.map(point => point.r)));
    const normals: [number, number][] = [];
    for (let i = 0; i + 1 < profile.length; i++) {
      const dr = profile[i + 1].r - profile[i].r, dz = profile[i + 1].z - profile[i].z, length = Math.hypot(dr, dz) || 1;
      normals.push([dz / length, -dr / length]);
    }
    for (let i = 0; i + 1 < profile.length; i++) {
      const a = profile[i], b = profile[i + 1];
      if (Math.hypot(b.r - a.r, b.z - a.z) < 1e-6) continue;
      // rounded where the profile bends gently, creased where it turns sharply or is marked hard
      const blend = (own: [number, number], other: [number, number] | undefined, hard: boolean | undefined): [number, number] => {
        if (!other || hard || own[0] * other[0] + own[1] * other[1] < 0.45) return own;
        const r = own[0] + other[0], z = own[1] + other[1], length = Math.hypot(r, z) || 1;
        return [r / length, z / length];
      };
      const na = blend(normals[i], normals[i - 1], a.hard), nb = blend(normals[i], normals[i + 1], b.hard);
      for (let s = 0; s < sections; s++) {
        const t0 = s / sections * Math.PI * 2, t1 = (s + 1) / sections * Math.PI * 2;
        const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
        const a0 = [a.r * c0, a.r * s0, a.z], a1 = [a.r * c1, a.r * s1, a.z], b0 = [b.r * c0, b.r * s0, b.z], b1 = [b.r * c1, b.r * s1, b.z];
        const na0 = [na[0] * c0, na[0] * s0, na[1]], na1 = [na[0] * c1, na[0] * s1, na[1]], nb0 = [nb[0] * c0, nb[0] * s0, nb[1]], nb1 = [nb[0] * c1, nb[0] * s1, nb[1]];
        if (a.r > 1e-6) { this.corner(a0, na0, a.c); this.corner(a1, na1, a.c); this.corner(b0, nb0, a.c); }
        if (b.r > 1e-6) { this.corner(b0, nb0, a.c); this.corner(a1, na1, a.c); this.corner(b1, nb1, a.c); }
      }
    }
  }

  /**
   * A bar lying in the wheel's face from one point to another, tapering, `thick` deep. Its top
   * is rounded over into its flanks (by its normals: a spoke is cast, not cut from plate), so a
   * polished one catches the light along its length.
   */
  bar(from: readonly [number, number, number], to: readonly [number, number, number], halfFrom: number, halfTo: number, thick: number, c: Rgb, side: Rgb) {
    const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2], flat = Math.hypot(dx, dy) || 1, length = Math.hypot(dx, dy, dz) || 1;
    const p = [-dy / flat, dx / flat, 0];
    // across the bar and along it: the way its top looks
    const up = [-dz * p[1] / length, dz * p[0] / length, (dx * p[1] - dy * p[0]) / length];
    const lean = (way: number, by: number) => {
      const n = [up[0] * by + p[0] * way, up[1] * by + p[1] * way, up[2] * by];
      const size = Math.hypot(n[0], n[1], n[2]) || 1;
      return [n[0] / size, n[1] / size, n[2] / size];
    };
    const a = [from[0] - p[0] * halfFrom, from[1] - p[1] * halfFrom, from[2]], d = [from[0] + p[0] * halfFrom, from[1] + p[1] * halfFrom, from[2]];
    const b = [to[0] - p[0] * halfTo, to[1] - p[1] * halfTo, to[2]], e = [to[0] + p[0] * halfTo, to[1] + p[1] * halfTo, to[2]];
    const back = (point: number[]) => [point[0], point[1], point[2] - thick];
    const left = lean(-0.8, 1), right = lean(0.8, 1), leftWall = lean(-1, 0), rightWall = lean(1, 0);
    this.quad([a, b, e, d], [left, left, right, right], [c, c, c, c]);
    this.quad([a, back(a), back(b), b], [left, leftWall, leftWall, left], [c, side, side, c]);
    this.quad([d, e, back(e), back(d)], [right, right, rightWall, rightWall], [c, c, side, side]);
  }

  /**
   * A cast spoke along a path in the wheel's face: two top facets meeting in a low ridge,
   * chamfered edges, flanks that lean in under it — a blade with bright lines along it, not a
   * tube. `at(u)` gives the section at each station: the middle of its top, its half-width and
   * its depth, and how much of a chamfer its edges have there (none where spokes run together).
   * Shaded smooth along its length and creased across.
   */
  blade(stations: readonly number[], at: (u: number) => { p: readonly number[]; half: number; deep: number; edge?: number }, c: Rgb, side: Rgb) {
    // stations in order, no two at one place
    const sections = stations.filter((u, i) => i === 0 || u > stations[i - 1] + 1e-4).map(at);
    const sub = (a: readonly number[], b: readonly number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    const cross = (a: readonly number[], b: readonly number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a: readonly number[], b: readonly number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const unit = (a: readonly number[]) => { const size = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / size, a[1] / size, a[2] / size]; };
    // on either hand: ridge, top edge, shoulder, foot
    const rows = sections.map((section, i) => {
      const before = sections[Math.max(0, i - 1)].p, after = sections[Math.min(sections.length - 1, i + 1)].p;
      const along = unit([after[0] - before[0], after[1] - before[1], 0]), across = [-along[1], along[0]];
      const { p, half, deep } = section;
      const bevel = Math.min(half * 0.4, 0.02) * (section.edge ?? 1), drop = Math.min(deep * 0.4, bevel * 0.9), crown = Math.min(half * 0.2, 0.012);
      const point = (way: number, out: number, down: number) => [p[0] + across[0] * out * way, p[1] + across[1] * out * way, p[2] - down];
      return [-1, 1].map(way => ({ way, across, points: [point(way, 0, -crown), point(way, half - bevel, 0), point(way, half, drop), point(way, half * 0.8, deep)] }));
    });
    for (const hand of [0, 1]) for (let k = 0; k < 3; k++) {
      // the facet's normal at each station, by the way the facet runs there
      const normals = rows.map((row, i) => {
        const here = row[hand], a = here.points[k], b = here.points[k + 1];
        const before = rows[Math.max(0, i - 1)][hand].points, after = rows[Math.min(rows.length - 1, i + 1)][hand].points;
        const along = sub([(after[k][0] + after[k + 1][0]) / 2, (after[k][1] + after[k + 1][1]) / 2, (after[k][2] + after[k + 1][2]) / 2], [(before[k][0] + before[k + 1][0]) / 2, (before[k][1] + before[k + 1][1]) / 2, (before[k][2] + before[k + 1][2]) / 2]);
        const raw = cross(sub(b, a), along);
        // tops and chamfers look out of the wheel, flanks away from the spoke
        const out = k < 2 ? [0, 0, 1] : [here.across[0] * here.way, here.across[1] * here.way, 0.2];
        // a chamfer may have no width where spokes run together
        if (Math.hypot(raw[0], raw[1], raw[2]) < 1e-9) return unit(out);
        const n = unit(raw);
        return dot(n, out) < 0 ? [-n[0], -n[1], -n[2]] : n;
      });
      const inner: Rgb = c, outer: Rgb = k === 2 ? side : c;
      for (let i = 0; i + 1 < rows.length; i++) {
        const a0 = rows[i][hand].points[k], b0 = rows[i][hand].points[k + 1], a1 = rows[i + 1][hand].points[k], b1 = rows[i + 1][hand].points[k + 1];
        const faces = dot(cross(sub(a1, a0), sub(b0, a0)), normals[i]) > 0;
        if (faces) this.quad([a0, a1, b1, b0], [normals[i], normals[i + 1], normals[i + 1], normals[i]], [inner, inner, outer, outer]);
        else this.quad([a0, b0, b1, a1], [normals[i], normals[i], normals[i + 1], normals[i + 1]], [inner, outer, outer, inner]);
      }
    }
  }

  /** A disc facing +z. */
  disc(x: number, y: number, z: number, radius: number, c: Rgb, sides = 14, stretch = 1, turn = 0) {
    const points: number[][] = [];
    const ct = Math.cos(turn), st = Math.sin(turn);
    for (let i = 0; i < sides; i++) {
      const t = i / sides * Math.PI * 2, u = Math.cos(t) * radius * stretch, v = Math.sin(t) * radius;
      points.push([x + u * ct - v * st, y + u * st + v * ct, z]);
    }
    this.flat(points, c);
  }

  /** A stub standing out of the face: a nut, a cap. */
  stub(x: number, y: number, z0: number, z1: number, radius: number, sides: number, c: Rgb, side: Rgb) {
    const top: number[][] = [];
    for (let i = 0; i < sides; i++) {
      const t = i / sides * Math.PI * 2;
      top.push([x + Math.cos(t) * radius, y + Math.sin(t) * radius, z1]);
    }
    this.flat(top, c);
    for (let i = 0; i < sides; i++) {
      const a = top[i], b = top[(i + 1) % sides];
      this.flat([a, [a[0], a[1], z0], [b[0], b[1], z0], b], side);
    }
  }
}

/** The wheel's parts by what they are made of: each is a group of the geometry and has its own material. */
type Parts = { rubber: Part; face: Part; lip: Part; cap: Part; dark: Part };
const ORDER: (keyof Parts)[] = ['rubber', 'face', 'lip', 'cap', 'dark'];

const polar = (radius: number, angle: number, z: number): [number, number, number] => [Math.cos(angle) * radius, Math.sin(angle) * radius, z];

function tyre(part: Part, style: WheelStyle, width: number) {
  const half = width / 2, rim = style.rim, wall = 1 - rim;
  // the outer sidewall, with a band across it if there is one
  const sidewall = (z: number, bulge: number, band: WheelStyle['band'], hidden = false) => {
    const points: { r: number; z: number; c: Rgb; hard?: boolean }[] = [];
    const at = (r: number) => {
      const t = (r - rim) / (0.955 - rim);
      return z * (0.92 + 0.08 * Math.sin(Math.PI * Math.min(1, Math.max(0, t)))) + Math.sign(z) * bulge * Math.sin(Math.PI * t);
    };
    // the inner wall faces the car and is all but hidden by it: a plain cone
    const stops = hidden ? [0.955, rim] : [0.955, rim + wall * 0.62, rim + wall * 0.3, rim];
    if (band) {
      const from = Math.max(rim + 0.004, Math.min(band.from, band.to)), to = Math.min(0.95, Math.max(band.from, band.to));
      const paint = rgb(band.color);
      const all = [...stops.filter(r => r > to + 0.004 || r < from - 0.004), to, from].sort((a, b) => b - a);
      for (const r of all) {
        if (r === to) { points.push({ r, z: at(r), c: paint, hard: true }); continue; }
        if (r === from) { points.push({ r, z: at(r), c: RUBBER, hard: true }); continue; }
        points.push({ r, z: at(r), c: r < to && r > from ? paint : RUBBER });
      }
      // the stretch before the band is rubber: the colour of a segment is its first point's
    } else if (style.kind === 'tractor' && z > 0) {
      // Narrow raised mouldings on the tyre wall.
      for (const offset of [1, 0.81, 0.76, 0.71, 0.32, 0.27, 0.22, 0]) {
        const r = rim + (0.955 - rim) * offset;
        const ridge = offset === 0.76 || offset === 0.27;
        points.push({ r, z: at(r) + (ridge ? 0.012 : 0), c: ridge ? rgb('#2e2e2e') : rgb('#202020') });
      }
    } else for (const r of stops) points.push({ r, z: at(r), c: RUBBER });
    return points;
  };
  const outer = sidewall(half, wall * 0.05, style.band);
  const inner = sidewall(-half, wall * 0.05, null, true).reverse();
  part.lathe([
    ...inner,
    { r: 0.99, z: -half * 0.84, c: TREAD },
    { r: 1, z: -half * 0.6, c: TREAD },
    { r: 1, z: half * 0.6, c: TREAD },
    { r: 0.99, z: half * 0.84, c: RUBBER },
    ...outer,
  ]);
  if (style.kind === 'tractor') {
    const block = rgb('#222222'), pitch = Math.PI * 2 / 48;
    for (let i = 0; i < 48; i++) {
      const a = i * pitch, b = a + pitch * 0.65;
      part.flat([polar(0.994,a,half*0.846), polar(0.994,b,half*0.846),
        polar(0.954,b+0.02,half*0.94), polar(0.954,a+0.02,half*0.94)], block);
      part.flat([polar(1,a,half*0.6), polar(1,b,half*0.6),
        polar(0.994,b,half*0.846), polar(0.994,a,half*0.846)], RUBBER);
    }
  }
}

/** How many sides a hole has when there are `count` of them round the wheel: many are small, a few pixels each. */
const holeSides = (count: number, sides: number) => count > 16 ? 6 : count > 10 ? Math.min(sides, 8) : sides;

/** How much of the rim is a broad lip, and the radius the face inside it is left with. */
const dishOf = (style: WheelStyle) => Math.min(0.5, Math.max(0, style.dish));
const faceRadius = (style: WheelStyle) => style.rim * (1 - dishOf(style));

/** The rim's barrel and lip, and a dark plate behind the face so nothing shows through. */
function barrel(parts: Parts, style: WheelStyle, width: number, face: number) {
  const half = width / 2, rim = style.rim, color = style.lip ?? style.metal;
  const metal = rgb(color), deep = rgb(color, 0.38);
  const broad = dishOf(style) > 0.03, inner = faceRadius(style);
  parts.lip.lathe([
    { r: rim + 0.012, z: half * 0.9, c: metal },
    { r: rim + 0.004, z: half * 0.96, c: metal },
    { r: rim - 0.022, z: half * 0.93, c: metal, hard: !broad },
    // a broad lip slopes in to where the face sits, then the barrel goes back from there
    ...(broad ? [{ r: inner - 0.012, z: Math.min(half * 0.9, face + 0.014), c: metal, hard: true }] : []),
    { r: inner - 0.04, z: Math.min(half * 0.8, face + 0.02) - (broad ? 0.03 : 0), c: deep },
    { r: inner - 0.05, z: -half * 0.9, c: deep },
  ]);
  const plate = Math.min(face - 0.09, half * 0.2);
  parts.dark.lathe([
    { r: rim - 0.045, z: plate, c: HOLE, hard: true },
    { r: rim * 0.72, z: plate, c: [0.045, 0.047, 0.05], hard: true },
    { r: rim * 0.3, z: plate + 0.004, c: [0.045, 0.047, 0.05], hard: true },
    { r: 0, z: plate + 0.004, c: [0.02, 0.02, 0.022] },
  ]);
}

function nuts(part: Part, count: number, radius: number, z: number) {
  const steel = rgb('#d3d6d9'), dark = rgb('#6c7075');
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) / count * Math.PI * 2;
    part.stub(Math.cos(t) * radius, Math.sin(t) * radius, z - 0.01, z + 0.022, 0.024, 6, steel, dark);
  }
}

// On the drive axles the steel dish is turned inwards. Only the rolled lip
// and the bolted hub project out into the light.
function tractorFace(parts: Parts, style: WheelStyle, width: number, front: boolean) {
  const rim = faceRadius(style), hub = rim * Math.min(0.6, style.hub);
  const metal = rgb(style.metal), shade = rgb(style.metal, 0.46), deep = rgb(style.metal, 0.085);
  const lip = rgb(style.lip ?? style.metal);
  const edge = width * (0.5 - style.inset), centre = edge + style.cone * width;
  const dish = edge - width * (front ? 0.035 : 0.29);
  parts.lip.lathe([
    { r: style.rim, z: width*0.46, c: lip },
    { r: style.rim*0.975, z: width*0.49, c: lip },
    { r: rim*0.94, z: width*0.48, c: lip },
    { r: rim*0.9, z: edge, c: lip },
  ]);
  parts.face.lathe([
    { r: rim*0.9, z: edge, c: front ? shade : deep },
    { r: rim*0.83, z: dish, c: front ? metal : deep, hard: true },
    { r: hub*1.12, z: dish, c: front ? shade : deep, hard: true },
    { r: hub, z: dish+0.016, c: shade },
    { r: hub*0.99, z: centre-0.014, c: metal },
    { r: hub*0.92, z: centre, c: metal },
    { r: hub*0.48, z: centre, c: shade, hard: true },
    { r: hub*0.42, z: centre-0.02, c: shade },
  ]);
  parts.cap.disc(0, 0, centre-0.02, hub*0.43, rgb(style.cap), 24);
  if (front && style.count > 0) {
    const ring = (rim*0.83 + hub*1.12) / 2;
    const vent = Math.min(rim*(0.03 + style.spoke*0.067), ring*2.4/style.count);
    for (let i = 0; i < style.count; i++) {
      const [x,y] = polar(ring, i * Math.PI*2/style.count, dish);
      parts.face.disc(x, y, dish+0.002, vent*1.25, shade, holeSides(style.count, 10));
      parts.dark.disc(x, y, dish+0.005, vent, HOLE, holeSides(style.count, 10));
    }
  }
  for (let i = 0; i < style.lugs; i++) {
    const [x,y] = polar(hub*0.71, (i+0.5)*Math.PI*2/style.lugs, centre);
    parts.dark.disc(x, y, centre+0.002, hub*0.142, HOLE, 10);
    parts.face.stub(x, y, centre, centre+0.026, hub*0.104, 6, shade, deep);
  }
}

function face(parts: Parts, style: WheelStyle, width: number) {
  // the face is as big as the rim's lip leaves it
  const half = width / 2, rim = faceRadius(style);
  // the plane of the rim's outer edge, and of the hub
  const edge = half - style.inset * width, centre = edge + style.cone * width;
  const metal = rgb(style.metal), shade = rgb(style.metal, 0.55), cap = rgb(style.cap), capSide = rgb(style.cap, 0.6);
  const hub = Math.min(0.6, style.hub) * rim, count = Math.max(3, Math.round(style.count));
  // a disc may have no holes at all
  const holes = Math.max(0, Math.round(style.count));
  const reach = rim - 0.03, sector = Math.PI / count;
  barrel(parts, style, width, Math.min(edge, centre));

  const hubDisc = (radius: number) => {
    parts.face.lathe([
      { r: radius, z: centre - 0.03, c: shade, hard: true },
      { r: radius, z: centre - 0.004, c: metal },
      { r: radius * 0.9, z: centre + 0.008, c: metal },
      { r: radius * 0.55, z: centre + 0.014, c: metal, hard: true },
    ]);
    parts.cap.lathe([
      { r: radius * 0.5, z: centre, c: capSide, hard: true },
      { r: radius * 0.5, z: centre + 0.022, c: cap },
      { r: radius * 0.3, z: centre + 0.034, c: cap },
      { r: 0, z: centre + 0.036, c: cap },
    ]);
    if (style.lugs) nuts(parts.face, style.lugs, radius * 0.78, centre + 0.006);
  };

  switch (style.kind) {
    case 'spokes': {
      // the spokes start under the hub, near enough the middle that where two of them meet is under it too
      const inner = hub * 0.9 * Math.cos(sector), outer = reach + 0.012, broad = reach * Math.sin(sector) * style.spoke * 0.36;
      const halfIn = broad * (1 + style.taper * 0.6), halfOut = Math.max(0.009, broad * (1 - style.taper * 0.6));
      // the face is dished a little between hub and rim
      const sag = Math.min(0.022, width * 0.04);
      // the window between two spokes ends round, just clear of the hub
      const span = outer - inner, clear = Math.min(0.3, Math.max(0, (hub * 1.04 * Math.cos(sector) - inner) / span)), fillet = 0.26;
      // many thin spokes need fewer sections each: their curves are a few pixels. A section of a
      // spoke is 12 triangles, and all the spokes share about 720 (WHEEL_TRIANGLES)
      const sections = Math.floor(720 / 12 / count);
      const stations = sections >= 8 ? [0, clear, clear + 0.015, clear + 0.05, clear + 0.12, clear + fillet, 0.7, 0.88, 1]
        : sections >= 6 ? [0, clear, clear + 0.03, clear + 0.1, clear + fillet, 0.9, 1]
        : sections >= 3 ? [0, clear + 0.03, clear + fillet, 1]
        : sections >= 2 ? [0, clear + fillet, 1] : [0, 1];
      for (let i = 0; i < count; i++) {
        const t = i / count * Math.PI * 2;
        parts.face.blade(stations, u => {
          const r = inner + span * u;
          // a waist: broad out of the hub, slimmest past the middle, a small flare into the rim
          const waist = halfOut + (halfIn - halfOut) * Math.pow(1 - u, 1.7);
          // at the hub the spokes run into each other and never overlap; the gap opens as an arc
          const touch = r * Math.tan(sector) * 0.995, root = Math.min(1, Math.max(0, 1 - (u - clear) / fillet)), tip = Math.max(0, (u - 0.84) / 0.16);
          const gap = Math.max(0, touch - waist) * Math.sqrt(1 - root * root);
          const half = touch - gap + halfOut * 0.6 * tip * tip;
          return { p: polar(r, t, centre + (edge - 0.006 - centre) * u - sag * Math.sin(Math.PI * u)), half, deep: 0.07 - 0.03 * u, edge: Math.min(1, gap / 0.03) };
        }, metal, shade);
      }
      hubDisc(hub);
      break;
    }
    case 'split': {
      const thin = reach * Math.sin(sector * style.spoke * 0.3);
      // two blades a spoke, sharing the spokes' ~720 triangles (12 a section); with too many for
      // a section each, a plain bar of 6
      const sections = Math.floor(720 / 12 / (2 * count));
      for (let i = 0; i < count; i++) {
        const t = i / count * Math.PI * 2;
        for (const way of [-1, 1]) {
          const from = polar(hub * 0.86, t + way * sector * 0.14, centre), to = polar(reach + 0.012, t + way * sector * 0.44, edge - 0.006);
          if (!sections) { parts.face.bar(from, to, thin * 1.25, thin * 0.95, 0.05, metal, shade); continue; }
          parts.face.blade(sections >= 4 ? [0, 0.2, 0.5, 0.85, 1] : sections >= 2 ? [0, 0.5, 1] : [0, 1], u => ({
            p: [from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u, from[2] + (to[2] - from[2]) * u],
            half: thin * (1.25 - 0.3 * u + 0.5 * Math.max(0, (u - 0.85) / 0.15) ** 2),
            deep: 0.06 - 0.02 * u,
          }), metal, shade);
        }
      }
      hubDisc(hub);
      break;
    }
    case 'mesh':
    case 'wire': {
      const wire = style.kind === 'wire';
      const thin = reach * Math.sin(sector * style.spoke * (wire ? 0.22 : 0.3));
      const lean = sector * (wire ? 2.6 : 1.15);
      for (let i = 0; i < count; i++) {
        const t = i / count * Math.PI * 2;
        for (const way of [-1, 1]) parts.face.bar(polar(hub * 0.95, t, centre - (way < 0 ? 0.012 : 0)), polar(reach, t + way * lean, edge - (way < 0 ? 0.012 : 0)), thin, thin * 0.85, 0.03, metal, shade);
      }
      if (wire) {
        // the long hub of a wire wheel and its knock-off cap
        parts.face.lathe([{ r: hub, z: centre - 0.05, c: shade, hard: true }, { r: hub, z: centre + 0.02, c: metal, hard: true }, { r: hub * 0.92, z: centre + 0.024, c: metal }]);
        parts.cap.lathe([{ r: hub * 0.92, z: centre + 0.02, c: capSide, hard: true }, { r: hub * 0.86, z: centre + 0.045, c: cap }, { r: hub * 0.5, z: centre + 0.075, c: cap }, { r: 0, z: centre + 0.082, c: cap }]);
      } else hubDisc(hub);
      break;
    }
    case 'disc':
    case 'slots': {
      parts.face.lathe([
        { r: reach + 0.005, z: edge - 0.012, c: metal },
        { r: rim * 0.86, z: edge, c: metal },
        { r: rim * 0.5, z: (edge + centre) / 2, c: metal },
        { r: hub, z: centre, c: metal },
        { r: hub * 0.5, z: centre + 0.004, c: metal },
      ]);
      // the holes lie on the cone of the disc: lifted clear of it at their far edge
      const at = rim * 0.69, mid = (edge + centre) / 2, slope = Math.abs(mid - edge) / (rim * 0.36);
      // how big the holes are goes by the same setting as how broad spokes are
      const round = Math.min(rim * (0.05 + 0.14 * style.spoke), at * Math.sin(sector) * 0.72, rim * 0.17), slot = rim * (0.045 + 0.08 * style.spoke);
      const z = edge + (mid - edge) * (rim * 0.86 - at) / (rim * 0.36) + 0.004 + slope * (style.kind === 'disc' ? round : slot);
      for (let i = 0; i < holes; i++) {
        const t = i / count * Math.PI * 2;
        if (style.kind === 'disc') parts.dark.disc(Math.cos(t) * at, Math.sin(t) * at, z, round, HOLE, holeSides(holes, 14));
        else parts.dark.disc(Math.cos(t) * at, Math.sin(t) * at, z, slot, HOLE, holeSides(holes, 14), Math.min(2.6, at * Math.sin(sector) * 0.8 / slot), t + Math.PI / 2);
      }
      parts.cap.lathe([
        { r: hub * 0.55, z: centre, c: capSide, hard: true },
        { r: hub * 0.55, z: centre + 0.024, c: cap },
        { r: hub * 0.32, z: centre + 0.038, c: cap },
        { r: 0, z: centre + 0.04, c: cap },
      ]);
      if (style.lugs) nuts(parts.face, style.lugs, hub * 0.82, centre + 0.004);
      break;
    }
    case 'cap': {
      // a hubcap over a steel wheel: a small one leaves the wheel showing round it
      const cover = Math.min(0.97, Math.max(0.3, style.hub)), radius = reach * cover, full = cover >= 0.88;
      const seat = edge - (full ? 0.006 : 0.03);
      if (!full) {
        parts.face.lathe([
          { r: reach + 0.008, z: edge - 0.015, c: metal },
          { r: rim * 0.92, z: edge + 0.008, c: metal },
          { r: (rim * 0.92 + radius) / 2, z: (edge + seat) / 2 - 0.006, c: shade },
          { r: radius * 0.94, z: seat, c: metal },
        ]);
      }
      const dome = Math.max(0.015, 0.06 + style.cone * width);
      if (style.centreBadge) {
        const crown = seat + 0.014 + dome;
        parts.cap.lathe([
          { r: radius + 0.004, z: seat - 0.012, c: capSide, hard: true },
          { r: radius, z: seat + 0.018, c: cap },
          { r: radius * 0.94, z: seat + 0.023, c: cap },
          { r: radius * 0.90, z: seat + 0.012, c: capSide, hard: true },
          { r: radius * 0.83, z: seat + 0.014 + dome * 0.48, c: cap },
          { r: radius * 0.62, z: crown - dome * 0.14, c: cap },
          { r: radius * 0.33, z: crown, c: cap },
          { r: radius * 0.29, z: crown + 0.006, c: cap },
          { r: radius * 0.27, z: crown - 0.004, c: capSide },
        ]);
        parts.dark.disc(0, 0, crown - 0.004, radius * 0.272, HOLE, 32);
        break;
      }
      parts.cap.lathe([
        { r: radius + (full ? 0.025 : 0.004), z: seat - 0.012, c: capSide, hard: true },
        { r: radius, z: seat + 0.014, c: cap },
        { r: radius * 0.86, z: seat + 0.014 + dome * 0.42, c: cap },
        { r: radius * 0.56, z: seat + 0.014 + dome * 0.86, c: cap },
        { r: radius * 0.24, z: seat + 0.014 + dome, c: cap },
        { r: 0, z: seat + 0.014 + dome, c: cap },
      ]);
      break;
    }
    case 'truck': {
      const depth = Math.max(0.1, width * 0.3);
      parts.face.lathe([
        { r: reach + 0.005, z: edge, c: metal },
        { r: rim * 0.88, z: edge - depth * 0.85, c: shade },
        { r: rim * 0.52, z: edge - depth, c: shade, hard: true },
        { r: rim * 0.5, z: centre - 0.01, c: metal, hard: true },
        { r: rim * 0.3, z: centre, c: metal, hard: true },
        { r: rim * 0.27, z: centre + 0.008, c: metal },
      ]);
      parts.cap.lathe([
        { r: rim * 0.27, z: centre, c: capSide, hard: true },
        { r: rim * 0.24, z: centre + 0.05, c: cap },
        { r: 0, z: centre + 0.055, c: cap },
      ]);
      for (let i = 0; i < holes; i++) {
        const t = i / count * Math.PI * 2;
        parts.dark.disc(Math.cos(t) * rim * 0.7, Math.sin(t) * rim * 0.7, edge - depth * 0.93 + 0.004, rim * (0.045 + 0.06 * style.spoke), HOLE, holeSides(holes, 12), 1.5, t + Math.PI / 2);
      }
      if (style.lugs) nuts(parts.face, style.lugs, rim * 0.4, centre - 0.004);
      break;
    }
  }
}

/**
 * Which material each part of a wheel takes (see wheelMaterials). The tyre and what is dark
 * behind the disc share the matte one (both near black: the glint told apart was not to be
 * seen); the disc, the lip and the cap take one per finish among them, most often a single one.
 * A group is a draw: a wheel was five, four wheels to a car.
 */
function wheelSlots(style: WheelStyle) {
  const lip = style.lip ? style.lipFinish : style.finish;
  const finishes = [...new Set([style.finish, lip, style.capFinish])];
  const slot: Record<keyof Parts, number> = {
    rubber: 0, dark: 0,
    face: 1 + finishes.indexOf(style.finish), lip: 1 + finishes.indexOf(lip), cap: 1 + finishes.indexOf(style.capFinish),
  };
  return { finishes, slot };
}

/**
 * A unit wheel's geometry, a group for each of its materials (see wheelSlots): the rubber and
 * what is dark behind the disc first, then the disc, the rim's lip and the cap, by finish.
 * `width` is in tyre radii.
 */
export function wheelGeometry(style: WheelStyle, width: number, front = true) {
  const parts: Parts = { rubber: new Part(), face: new Part(), lip: new Part(), cap: new Part(), dark: new Part() };
  tyre(parts.rubber, style, width);
  if (style.kind === 'tractor') tractorFace(parts, style, width, front);
  else face(parts, style, width);
  const geometry = new THREE.BufferGeometry();
  const { finishes, slot } = wheelSlots(style);
  const runs: Part[][] = Array.from({ length: finishes.length + 1 }, () => []);
  for (const name of ORDER) runs[slot[name]].push(parts[name]);
  const all = runs.flat();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(all.flatMap(part => part.position), 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(all.flatMap(part => part.normal), 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(all.flatMap(part => part.color), 3));
  let start = 0;
  runs.forEach((run, group) => {
    const count = run.reduce((sum, part) => sum + part.position.length / 3, 0);
    if (count) geometry.addGroup(start, count, group);
    start += count;
  });
  return geometry;
}

/** How each finish takes the light: how much of it is a reflection, how much of its own colour is left, how tight its glints. */
const looks: Record<Finish, { sheen: number; mirror: number; shininess: number; specular: string }> = {
  chrome: { sheen: 1, mirror: 1, shininess: 180, specular: '#ffffff' },
  polished: { sheen: 0.62, mirror: 0.72, shininess: 96, specular: '#dfe3e8' },
  satin: { sheen: 0.26, mirror: 0.3, shininess: 34, specular: '#8d9299' },
  paint: { sheen: 0.13, mirror: 0, shininess: 62, specular: '#d8dde8' },
  matte: { sheen: 0, mirror: 0, shininess: 8, specular: '#1c1c1c' },
};

function finished(finish: Finish) {
  const look = looks[finish];
  return metalSheen(new THREE.MeshPhongMaterial({ vertexColors: true, shininess: look.shininess, specular: new THREE.Color(look.specular) }), look.sheen, look.mirror);
}

/** What tells two styles' materials apart: the same key, the same materials. */
export const wheelFinishKey = (style: WheelStyle) => `${style.finish}|${style.lip ? style.lipFinish : style.finish}|${style.capFinish}`;

/** The materials of a wheel's groups, in the geometry's order: the rubber's, then one per finish (wheelSlots). */
export function wheelMaterials(style: WheelStyle): THREE.Material[] {
  return [
    new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 12, specular: new THREE.Color('#242424') }),
    ...wheelSlots(style).finishes.map(finished),
  ];
}
