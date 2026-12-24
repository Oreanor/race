import { PYRAMID_FACE_RISE, PYRAMID_FACE_SIZE, PYRAMID_FACE_STEP } from './pyramidFace.ts';

export type RoofPoint = { x: number; z: number };
export type RoofKind = 'gable' | 'hip' | 'tile' | 'mansard' | 'gableFront' | 'compound';

export function simplifyRing(points: RoofPoint[]): RoofPoint[] {
  if (points.length <= 3) return points.slice();
  const kept: RoofPoint[] = [];
  for (let i = 0; i < points.length; i++) {
    const prev = points[(i + points.length - 1) % points.length];
    const next = points[(i + 1) % points.length];
    const cur = points[i];
    if (Math.hypot(cur.x - prev.x, cur.z - prev.z) < 0.3) continue;
    const ax = cur.x - prev.x;
    const az = cur.z - prev.z;
    const bx = next.x - cur.x;
    const bz = next.z - cur.z;
    const base = Math.hypot(ax, az) * Math.hypot(bx, bz);
    const cross = ax * bz - az * bx;
    if (base > 0 && Math.abs(cross) / base < 0.09) continue;
    kept.push(cur);
  }
  return kept.length >= 3 ? kept : points.slice();
}

function edgeLength(a: RoofPoint, b: RoofPoint) {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

export function canPitch(points: RoofPoint[]) {
  const ring = simplifyRing(points);
  if (ring.length !== 4) return false;
  const lens = ring.map((point, index) => edgeLength(point, ring[(index + 1) % 4]));
  if (lens.some((length) => length < 3.2) || Math.max(...lens) > 44) return false;
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    const c = ring[(i + 2) % 4];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const bcx = c.x - b.x;
    const bcz = c.z - b.z;
    const denom = Math.hypot(abx, abz) * Math.hypot(bcx, bcz) || 1;
    if (Math.abs((abx * bcx + abz * bcz) / denom) > 0.28) return false;
  }
  const opposite = (index: number) => Math.abs(lens[index] - lens[(index + 2) % 4]) / Math.max(lens[index], lens[(index + 2) % 4]);
  return opposite(0) < 0.16 && opposite(1) < 0.16;
}

type V3 = { x: number; y: number; z: number };

/** What each roof triangle is, for its colour: a slope, a gable end (the wall's), a board or soffit under the eaves. */
export const ROOF_SLOPE = 0;
export const ROOF_GABLE = 1;
export const ROOF_TRIM = 2;
export const ROOF_DORMER = 3;

/**
 * How far the eaves stand out past the walls, and the slopes past a gable end (m). A `bare` roof is
 * for a house seen from far off: its slopes, gable ends and dormers alone, without the soffits, the
 * boards and the ridge's cap, all of them a few centimetres deep.
 */
export type RoofOverhang = { eaves: number; rake: number; bare?: boolean };

export type RoofMesh = {
  positions: number[];
  normals: number[];
  /** one per triangle: ROOF_SLOPE, ROOF_GABLE, ROOF_TRIM or ROOF_DORMER */
  parts: number[];
  ridgeY: number;
  eavesY: number;
  halfWidth: number;
  ridgeA: RoofPoint;
  ridgeB: RoofPoint;
  /** triangles a bare roof goes without */
  left: number;
};

/** Roof as a collision surface: flat (half ≤ 0) or pitched down from the ridge. */
export type RoofProfile = {
  eaves: number;
  peak: number;
  half: number;
  ridgeA: RoofPoint | null;
  ridgeB: RoofPoint | null;
  /** A walk following the hillside. Triangles of (x, z, height) in the
   * same frame as the ridge points. Heights include the wall clearance. */
  surface?: Float64Array;
  /**
   * A pyramid: its faces climb from the eaves all along the outline (a box, its corners in the model's x, z
   * order) to the peak over ridgeA, and are stood on just where the model draws its steps and worn blocks.
   */
  hip?: FaceScan;
};

/**
 * A pyramid's face as the model draws it (pyramidFace.ts). `span`: the share of the whole pyramid's outline that
 * the solid's is; `sink`: how far the model is set into the ground (m).
 */
export type FaceScan = { span: number; sink: number };

let rise: Int8Array | null = null;

/** The model pyramid's drawn height (share of its height) at (x, z) across its box (-0.5 to 0.5). */
export function pyramidFaceAt(x: number, z: number) {
  if (Math.abs(x) > 0.5 || Math.abs(z) > 0.5) return 0;
  rise ??= new Int8Array(Uint8Array.from(atob(PYRAMID_FACE_RISE), (c) => c.charCodeAt(0)).buffer);
  const last = PYRAMID_FACE_SIZE - 1;
  const gx = (x + 0.5) * last, gz = (z + 0.5) * last;
  const i = Math.min(last - 1, Math.floor(gx)), j = Math.min(last - 1, Math.floor(gz)), fx = gx - i, fz = gz - j;
  const at = (a: number, b: number) => rise![b * PYRAMID_FACE_SIZE + a];
  const r = (at(i, j) * (1 - fx) + at(i + 1, j) * fx) * (1 - fz) + (at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx) * fz;
  return Math.max(0, 1 - 2 * Math.max(Math.abs(x), Math.abs(z)) + r * PYRAMID_FACE_STEP);
}

/** A pyramid's height over its base at (x, z) as it is drawn, `outline` its outer ring (same frame; see RoofProfile.hip). */
export function hipClearance(x: number, z: number, outline: readonly (readonly [number, number])[], peak: number, scan: FaceScan) {
  const [o, a, , b] = outline;
  const ax = a[0] - o[0], az = a[1] - o[1], bx = b[0] - o[0], bz = b[1] - o[1];
  const den = ax * bz - az * bx, px = x - o[0], pz = z - o[1];
  // across the pyramid's outline from -0.5 to 0.5, then the model's box: grown so its cut at the ground is that wide
  const tall = peak + scan.sink, grow = tall / peak;
  const u = ((px * bz - pz * bx) / den - 0.5) * scan.span / grow, w = ((ax * pz - az * px) / den - 0.5) * scan.span / grow;
  return Math.max(0, tall * pyramidFaceAt(u, w) - scan.sink);
}

/**
 * The same with smooth faces: the share of the way from the outline (any convex one) in to the apex, along the
 * line through both.
 */
export function smoothHipClearance(x: number, z: number, outline: readonly (readonly [number, number])[], roof: RoofProfile) {
  const apex = roof.ridgeA;
  if (!apex) return roof.eaves;
  const dx = x - apex.x, dz = z - apex.z;
  // how far along apex → point the outline is: the point is 1 / that of the way out
  let reach = Infinity;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [px, pz] = outline[j], ex = outline[i][0] - px, ez = outline[i][1] - pz;
    const den = dx * ez - dz * ex;
    if (Math.abs(den) < 1e-12) continue;
    const s = ((px - apex.x) * ez - (pz - apex.z) * ex) / den;
    const u = ((px - apex.x) * dz - (pz - apex.z) * dx) / den;
    if (u >= -1e-9 && u <= 1 + 1e-9 && s > 1e-9) reach = Math.min(reach, s);
  }
  if (!Number.isFinite(reach)) return roof.peak;
  return roof.peak - (roof.peak - roof.eaves) * Math.min(1, 1 / reach);
}

/** Interpolate on the very triangles that cover the walk. A wheel or a
 * stone can sit slightly across the boundary, so clamp to its nearest face. */
export function surfaceHeight(surface: Float32Array | Float64Array, x: number, z: number) {
  let best=Infinity, height=0;
  for(let i=0;i<surface.length;i+=9) {
    const ax=surface[i], az=surface[i+1], dx=x-ax, dz=z-az;
    const ux=surface[i+3]-ax, uz=surface[i+4]-az, vx=surface[i+6]-ax, vz=surface[i+7]-az;
    const det=ux*vz-uz*vx;
    if (!det) continue;
    const u=(dx*vz-dz*vx)/det, v=(dz*ux-dx*uz)/det;
    if (u>=0 && v>=0 && u+v<=1) return surface[i+2]*(1-u-v)+surface[i+5]*u+surface[i+8]*v;
    for(let j=i;j<i+9;j+=3) {
      const k=j===i+6 ? i : j+3;
      const a=surface[k]-surface[j], b=surface[k+1]-surface[j+1];
      const p=x-surface[j], q=z-surface[j+1];
      const t=Math.max(0,Math.min(1,(p*a+q*b)/(a*a+b*b)));
      const d=(p-t*a)**2+(q-t*b)**2;
      if (d<best) { best=d; height=surface[j+2]+t*(surface[k+2]-surface[j+2]); }
    }
  }
  return height;
}

/** Height of the roof skin above the building base at (x, z); a pyramid roof's here is its eaves (see hipClearance). */
export function roofClearanceAt(x: number, z: number, roof: RoofProfile) {
  if (roof.surface) return surfaceHeight(roof.surface,x,z);
  if (roof.hip) return roof.eaves;
  if (roof.half <= 0 || !roof.ridgeA || !roof.ridgeB) return roof.peak;
  const ax = roof.ridgeA.x, az = roof.ridgeA.z;
  const bx = roof.ridgeB.x, bz = roof.ridgeB.z;
  const dx = bx - ax, dz = bz - az;
  const span = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / span));
  const dist = Math.hypot(x - ax - t * dx, z - az - t * dz);
  const fall = Math.min(1, dist / roof.half);
  return roof.peak - fall * (roof.peak - roof.eaves);
}

/** Depth of the boards along the eaves and up the gable ends (m). */
const FASCIA = 0.14;

class Mesh {
  positions: number[] = [];
  normals: number[] = [];
  parts: number[] = [];
  left = 0;
  bare: boolean;
  constructor(bare = false) { this.bare = bare; }
  tri(a: V3, b: V3, c: V3, upward: boolean, center?: V3, part = ROOF_SLOPE) {
    pushTri(this.positions, this.normals, a, b, c, upward, center);
    this.parts.push(part);
  }
  /** a slope quad; with `under`, also its underside, seen from below where it hangs past the walls */
  slope(a: V3, b: V3, c: V3, d: V3, under: boolean) {
    const last = Math.hypot(c.x - d.x, c.z - d.z) > 0.05;
    this.tri(a, b, c, true);
    if (last) this.tri(a, c, d, true);
    if (!under) return;
    if (this.bare) { this.left += last ? 2 : 1; return; }
    const above = { x: (a.x + c.x) / 2, y: Math.max(a.y, b.y, c.y, d.y) + 100, z: (a.z + c.z) / 2 };
    this.tri(a, b, c, false, above, ROOF_TRIM);
    if (last) this.tri(a, c, d, false, above, ROOF_TRIM);
  }
  /** a board hanging FASCIA below the edge a→b, facing away from `inside` */
  fascia(a: V3, b: V3, inside: V3) {
    if (this.bare) { this.left += 2; return; }
    const a1 = { ...a, y: a.y - FASCIA }, b1 = { ...b, y: b.y - FASCIA };
    this.tri(a, b, b1, false, inside, ROOF_TRIM);
    this.tri(a, b1, a1, false, inside, ROOF_TRIM);
  }
  done(rest: Omit<RoofMesh, 'positions' | 'normals' | 'parts' | 'left'>): RoofMesh {
    return { positions: this.positions, normals: this.normals, parts: this.parts, left: this.left, ...rest };
  }
}

/**
 * A low-poly roof over a footprint, or null when the shape doesn't take one.
 * gable / tile (gable + ridge cap) / hip on near-rectangles; gableFront turns the ridge
 * across (the gable end on the long side) on squat footprints; mansard has steep lower
 * slopes all round, a low hip on top and, from `seed`, 0–2 small dormers; compound puts
 * two crossing gables on an L-shaped footprint. With `over` the slopes run on down past
 * the walls (soffit beneath, a board along the edge); yBase stays the height at the walls.
 */
export function buildRoof(points: RoofPoint[], yBase: number, kind: RoofKind, seed = 0, over?: RoofOverhang): RoofMesh | null {
  const ring = simplifyRing(points);
  if (kind === 'compound') return buildCompound(ring, yBase, over) ?? (canPitch(ring) ? pitched(ring, yBase, 'gable', 'long', Infinity, over) : null);
  if (!canPitch(ring)) return null;
  if (kind === 'mansard') return buildMansard(ring, yBase, seed, over);
  if (kind === 'gableFront') {
    const lens = ring.map((point, index) => edgeLength(point, ring[(index + 1) % 4]));
    const ratio = Math.max(lens[0] + lens[2], lens[1] + lens[3]) / Math.max(1e-6, Math.min(lens[0] + lens[2], lens[1] + lens[3]));
    // a ridge across a long block would tower over it: only squat footprints turn
    return pitched(ring, yBase, 'gable', ratio < 1.5 ? 'short' : 'long', Infinity, over);
  }
  return pitched(ring, yBase, kind, 'long', Infinity, over);
}

/**
 * Gable, tile or hip over a 4-corner ring; `axis` picks the ridge direction, `riseCap` limits its height.
 * `rakeA` / `rakeB`: whether the gable end at ridgeA / ridgeB gets its overhang (not where it runs into another roof).
 */
function pitched(ring: RoofPoint[], yBase: number, kind: 'gable' | 'hip' | 'tile', axis: 'long' | 'short' | 'edge0' = 'long',
  riseCap = Infinity, over?: RoofOverhang, rakeA = true, rakeB = true): RoofMesh {
  const lens = ring.map((point, index) => edgeLength(point, ring[(index + 1) % 4]));
  const longest = lens[0] + lens[2] >= lens[1] + lens[3];
  const longIs0 = axis === 'edge0' ? true : axis === 'long' ? longest : !longest;
  const eave1a = longIs0 ? ring[0] : ring[1];
  const eave1b = longIs0 ? ring[1] : ring[2];
  const eave2a = longIs0 ? ring[3] : ring[0];
  const eave2b = longIs0 ? ring[2] : ring[3];
  const length = edgeLength(eave1a, eave1b);
  const width = Math.hypot((eave1a.x + eave1b.x) / 2 - (eave2a.x + eave2b.x) / 2, (eave1a.z + eave1b.z) / 2 - (eave2a.z + eave2b.z) / 2);
  const rise = Math.min(riseCap, Math.max(0.75, Math.min(3.3, width * (kind === 'hip' ? 0.34 : 0.38))));
  const mesh = new Mesh(over?.bare);
  const center = {
    x: ring.reduce((sum, point) => sum + point.x, 0) / ring.length,
    y: yBase,
    z: ring.reduce((sum, point) => sum + point.z, 0) / ring.length,
  };
  const at = (point: RoofPoint, y: number): V3 => ({ x: point.x, y, z: point.z });
  const y = yBase + rise;
  let ridgeA: V3;
  let ridgeB: V3;
  if (kind === 'hip') {
    const dirX = (eave1b.x - eave1a.x) / (length || 1);
    const dirZ = (eave1b.z - eave1a.z) / (length || 1);
    const center = {
      x: (eave1a.x + eave1b.x + eave2a.x + eave2b.x) / 4,
      z: (eave1a.z + eave1b.z + eave2a.z + eave2b.z) / 4,
    };
    const ridge = Math.max(0, length - width);
    ridgeA = { x: center.x - dirX * ridge / 2, y, z: center.z - dirZ * ridge / 2 };
    ridgeB = { x: center.x + dirX * ridge / 2, y, z: center.z + dirZ * ridge / 2 };
  } else {
    ridgeA = { x: (eave1a.x + eave2a.x) / 2, y, z: (eave1a.z + eave2a.z) / 2 };
    ridgeB = { x: (eave1b.x + eave2b.x) / 2, y, z: (eave1b.z + eave2b.z) / 2 };
  }
  // Overhang: each corner slides out along the line from its ridge end (the slopes keep their
  // pitch, the eaves drop below yBase), the gable ends' corners and the ridge on along the ridge.
  const half = Math.max(0.5, width / 2);
  const eaves = over ? over.eaves : 0;
  const grow = 1 + eaves / half, drop = rise * eaves / half;
  const ridgeLen = Math.hypot(ridgeB.x - ridgeA.x, ridgeB.z - ridgeA.z);
  const ux = ridgeLen > 1e-6 ? (ridgeB.x - ridgeA.x) / ridgeLen : 0, uz = ridgeLen > 1e-6 ? (ridgeB.z - ridgeA.z) / ridgeLen : 0;
  const ra = over && kind !== 'hip' && rakeA ? over.rake : 0, rb = over && kind !== 'hip' && rakeB ? over.rake : 0;
  const out = (c: RoofPoint, r: V3, along: number): V3 => ({
    x: r.x + (c.x - r.x) * grow + ux * along, y: yBase - drop, z: r.z + (c.z - r.z) * grow + uz * along,
  });
  const e1a = out(eave1a, ridgeA, -ra), e2a = out(eave2a, ridgeA, -ra);
  const e1b = out(eave1b, ridgeB, rb), e2b = out(eave2b, ridgeB, rb);
  const rA = { x: ridgeA.x - ux * ra, y, z: ridgeA.z - uz * ra };
  const rB = { x: ridgeB.x + ux * rb, y, z: ridgeB.z + uz * rb };
  const hangs = Boolean(over);
  mesh.slope(e1a, e1b, rB, rA, hangs);
  mesh.slope(e2b, e2a, rA, rB, hangs);
  if (kind === 'hip') {
    mesh.slope(e1a, rA, e2a, e2a, hangs);
    mesh.slope(e1b, e2b, rB, rB, hangs);
  } else {
    // the gable ends stand in the walls' plane, under the slopes
    mesh.tri(at(eave1a, yBase), at(eave2a, yBase), ridgeA, false, center, ROOF_GABLE);
    mesh.tri(at(eave1b, yBase), ridgeB, at(eave2b, yBase), false, center, ROOF_GABLE);
  }
  if (hangs) {
    mesh.fascia(e1a, e1b, center);
    mesh.fascia(e2b, e2a, center);
    if (kind === 'hip') {
      mesh.fascia(e2a, e1a, center);
      mesh.fascia(e1b, e2b, center);
    } else {
      mesh.fascia(e1a, rA, center); mesh.fascia(rA, e2a, center);
      mesh.fascia(e1b, rB, center); mesh.fascia(rB, e2b, center);
    }
  }
  if (kind === 'tile') addRidge(mesh, rA, rB);
  return mesh.done({ ridgeY: y, eavesY: yBase, halfWidth: width / 2, ridgeA, ridgeB });
}

/** Mansard: steep lower slopes on all four sides, a low hip over them, a few dormers. */
function buildMansard(ring: RoofPoint[], yBase: number, seed: number, over?: RoofOverhang): RoofMesh {
  const lens = ring.map((point, index) => edgeLength(point, ring[(index + 1) % 4]));
  const d = Math.min(1.5, Math.min(...lens) * 0.2);
  const h1 = Math.min(2.6, Math.max(1.6, d * 1.9));
  const inner = ring.map((p, i) => {
    const next = ring[(i + 1) % 4], prev = ring[(i + 3) % 4];
    const ul = edgeLength(p, next) || 1, vl = edgeLength(p, prev) || 1;
    return { x: p.x + ((next.x - p.x) / ul + (prev.x - p.x) / vl) * d, z: p.z + ((next.z - p.z) / ul + (prev.z - p.z) / vl) * d };
  });
  const mesh = new Mesh(over?.bare);
  const y1 = yBase + h1;
  // the steep slopes only just past the walls: their pitch would take a wider eave far down
  const eaves = over ? Math.min(0.18, over.eaves) : 0;
  const low = ring.map((p, i) => ({ x: p.x + (p.x - inner[i].x) * eaves / d, y: yBase - h1 * eaves / d, z: p.z + (p.z - inner[i].z) * eaves / d }));
  const middle = { x: ring.reduce((s, p) => s + p.x, 0) / 4, y: yBase, z: ring.reduce((s, p) => s + p.z, 0) / 4 };
  for (let i = 0; i < 4; i++) {
    const a = low[i], b = low[(i + 1) % 4], ib = inner[(i + 1) % 4], ia = inner[i];
    mesh.slope(a, b, { x: ib.x, y: y1, z: ib.z }, { x: ia.x, y: y1, z: ia.z }, Boolean(over));
    if (over) mesh.fascia(a, b, middle);
  }
  const innerLens = inner.map((point, index) => edgeLength(point, inner[(index + 1) % 4]));
  const top = pitched(inner, y1, 'hip', 'long', Math.min(0.7, Math.min(...innerLens) * 0.12));
  mesh.positions.push(...top.positions);
  mesh.normals.push(...top.normals);
  mesh.parts.push(...top.parts);
  // One or two casements per long side. Leave short mansards clear.
  const longIs0 = lens[0] + lens[2] >= lens[1] + lens[3];
  const cx = ring.reduce((s, p) => s + p.x, 0) / 4, cz = ring.reduce((s, p) => s + p.z, 0) / 4;
  for (const e of longIs0 ? [0, 2] : [1, 3]) {
    const a = ring[e], b = ring[(e + 1) % 4];
    const len = edgeLength(a, b);
    if (len < 5 || seed % 7 === 0) continue;
    const count = len >= 9 && (seed >>> 3) % 4 !== 0 ? 2 : 1;
    const ux = (b.x - a.x) / len, uz = (b.z - a.z) / len;
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    // inward (toward the middle of the roof), across the edge
    let nx = -uz, nz = ux;
    if (nx * (cx - mx) + nz * (cz - mz) < 0) { nx = -nx; nz = -nz; }
    const w = Math.min(0.68, len * 0.08);
    const xf = d * 0.18;                                  // front face, in from the eaves
    const yf = yBase + h1 * 0.18;                         // where the front meets the slope
    const yt = Math.min(y1 - 0.15, yf + 1.48);           // flat top
    const xb = d * (yt - yBase) / h1;                    // where the top meets the slope
    for (let k = 0; k < count; k++) {
      const t = count === 1 ? 0.5 : k === 0 ? 0.32 : 0.68;
      const px = a.x + (b.x - a.x) * t, pz = a.z + (b.z - a.z) * t;
      const P = (along: number, depth: number, y: number): V3 => ({ x: px + ux * along + nx * depth, y, z: pz + uz * along + nz * depth });
      const dc = { x: px + nx * d * 2, y: yt, z: pz + nz * d * 2 };   // a point inside, for facing
      // front, in the wall's colour
      mesh.tri(P(-w, xf, yf), P(w, xf, yf), P(w, xf, yt), false, dc, ROOF_DORMER);
      mesh.tri(P(-w, xf, yf), P(w, xf, yt), P(-w, xf, yt), false, dc, ROOF_DORMER);
      // top
      mesh.tri(P(-w, xf, yt), P(w, xf, yt), P(w, xb, yt), true);
      mesh.tri(P(-w, xf, yt), P(w, xb, yt), P(-w, xb, yt), true);
      // cheeks
      mesh.tri(P(-w, xf, yf), P(-w, xf, yt), P(-w, xb, yt), false, P(0, xb, yt));
      mesh.tri(P(w, xf, yf), P(w, xb, yt), P(w, xf, yt), false, P(0, xb, yt));
    }
  }
  return mesh.done({ ridgeY: top.ridgeY, eavesY: yBase, halfWidth: Math.min(...lens) / 2, ridgeA: top.ridgeA, ridgeB: top.ridgeB });
}

/**
 * Two crossing gables on an L-shaped footprint (6 right-angled corners): the long arm
 * keeps its ridge along it, the short arm runs across and meets the main ridge, never higher.
 */
function buildCompound(ring: RoofPoint[], yBase: number, over?: RoofOverhang): RoofMesh | null {
  if (ring.length !== 6) return null;
  const lens = ring.map((point, index) => edgeLength(point, ring[(index + 1) % 6]));
  if (lens.some((l) => l < 2.5) || Math.max(...lens) > 44) return null;
  let area = 0;
  for (let i = 0; i < 6; i++) { const a = ring[i], b = ring[(i + 1) % 6]; area += a.x * b.z - b.x * a.z; }
  const turn = (i: number) => {
    const p = ring[(i + 5) % 6], c = ring[i], n = ring[(i + 1) % 6];
    const ax = c.x - p.x, az = c.z - p.z, bx = n.x - c.x, bz = n.z - c.z;
    const dot = (ax * bx + az * bz) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
    return { cross: ax * bz - az * bx, dot };
  };
  let reflex = -1;
  for (let i = 0; i < 6; i++) {
    const { cross, dot } = turn(i);
    if (Math.abs(dot) > 0.2) return null;
    if (cross * area < 0) { if (reflex >= 0) return null; reflex = i; }
  }
  if (reflex < 0) return null;
  // local frame along the longest edge
  const li = lens.indexOf(Math.max(...lens));
  const ux = (ring[(li + 1) % 6].x - ring[li].x) / lens[li], uz = (ring[(li + 1) % 6].z - ring[li].z) / lens[li];
  const vx = -uz, vz = ux;
  const st = ring.map((p) => ({ s: p.x * ux + p.z * uz, t: p.x * vx + p.z * vz }));
  const s0 = Math.min(...st.map((q) => q.s)), s1 = Math.max(...st.map((q) => q.s));
  const t0 = Math.min(...st.map((q) => q.t)), t1 = Math.max(...st.map((q) => q.t));
  const r = st[reflex];
  const highS = r.s > (s0 + s1) / 2, highT = r.t > (t0 + t1) / 2;
  // the main arm runs the full length; the short arm is the rest
  const [at0, at1] = highT ? [t0, r.t] : [r.t, t1];
  const [bs0, bs1] = highS ? [s0, r.s] : [r.s, s1];
  const overlap = (at1 - at0) / 2;
  const [bt0, bt1] = highT ? [r.t - overlap, t1] : [t0, r.t + overlap];
  const back = (s: number, t: number): RoofPoint => ({ x: s * ux + t * vx, z: s * uz + t * vz });
  const rectA = [back(s0, at0), back(s1, at0), back(s1, at1), back(s0, at1)];
  const rectB = [back(bs0, bt0), back(bs0, bt1), back(bs1, bt1), back(bs1, bt0)];
  if (s1 - s0 < 3.2 || at1 - at0 < 3.2 || bs1 - bs0 < 3.2) return null;
  const main = pitched(rectA, yBase, 'gable', 'edge0', Infinity, over);
  // the arm's inner end runs into the main roof: no overhang there
  const arm = pitched(rectB, yBase, 'gable', 'edge0', main.ridgeY - yBase, over, !highT, highT);
  return {
    positions: [...main.positions, ...arm.positions],
    normals: [...main.normals, ...arm.normals],
    parts: [...main.parts, ...arm.parts],
    ridgeY: main.ridgeY, eavesY: yBase, halfWidth: main.halfWidth, ridgeA: main.ridgeA, ridgeB: main.ridgeB,
    left: main.left + arm.left,
  };
}

function pushTri(positions: number[], normals: number[], a: V3, b: V3, c: V3, upward: boolean, center?: V3) {
  let nx = (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y);
  let ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
  let nz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const length = Math.hypot(nx, ny, nz) || 1;
  nx /= length;
  ny /= length;
  nz /= length;
  let pb = b;
  let pc = c;
  const midX = (a.x + b.x + c.x) / 3;
  const midY = (a.y + b.y + c.y) / 3;
  const midZ = (a.z + b.z + c.z) / 3;
  const inward = center ? nx * (center.x - midX) + ny * (center.y - midY) + nz * (center.z - midZ) : 0;
  if ((upward && ny < 0) || (!upward && inward > 0)) {
    pb = c;
    pc = b;
    nx = -nx;
    ny = -ny;
    nz = -nz;
  }
  positions.push(a.x, a.y, a.z, pb.x, pb.y, pb.z, pc.x, pc.y, pc.z);
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
}

function addRidge(mesh: Mesh, a: V3, b: V3) {
  if (mesh.bare) { mesh.left += 6; return; }
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dz) || 1;
  const px = -dz / length * 0.14;
  const pz = dx / length * 0.14;
  const lift = (point: V3, x: number, z: number, y: number): V3 => ({ x: point.x + x, y, z: point.z + z });
  const a1 = lift(a, px, pz, a.y);
  const a2 = lift(a, -px, -pz, a.y);
  const b1 = lift(b, px, pz, b.y);
  const b2 = lift(b, -px, -pz, b.y);
  const top = a.y + 0.16;
  const a1t = { ...a1, y: top };
  const a2t = { ...a2, y: top };
  const b1t = { ...b1, y: top };
  const b2t = { ...b2, y: top };
  const quad = (p: V3, q: V3, r: V3, s: V3) => {
    mesh.tri(p, q, r, false);
    mesh.tri(p, r, s, false);
  };
  quad(a1t, b1t, b2t, a2t);
  quad(a1, b1, b1t, a1t);
  quad(b2, a2, a2t, b2t);
}
