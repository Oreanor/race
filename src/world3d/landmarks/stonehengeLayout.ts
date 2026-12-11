// Stonehenge as it stands today (docs/OCR_LANDMARKS_TASKS.md, 023): every stone's place, size
// and state, shared by the model (landmarks/stonehenge) and its colliders (landmarks/registry).
// No three.js: the tile worker reads the registry.
//
// The frame: the middle of the sarsen circle at the ground, +z along the solstice axis towards
// the Heel Stone (north-east), y up. Ring places are read clockwise from above, from the axis:
// φ = 0 is +z, φ = 90° is −x (south-east).
//
// Sources (measured: the plan's sizes; from the user's pictures: the layout):
// - sarsen circle: 30 uprights on a ring 29.6 m across inside, 32.9 m outside (centre line
//   r = 15.35 m), ~2.1 m wide, ~1.1 m thick, 4.1 m over the ground; lintels ~0.8 m deep, curved
//   to the ring, butted over the uprights. The entrance gap (stones 30 and 1) on the axis.
// - five trilithons in a horseshoe open to the axis, rising to the Great Trilithon (7.3 m) at
//   the far end; the bluestone circle (~23 m across) and the bluestone horseshoe inside it.
// - today: 17 sarsen uprights stand (1–7, 10, 11, 16, 21–23, 27–30) and 6 lintels lie on them
//   (130, 101, 102, 105, 106, 122); of the trilithons 51–52, 53–54 and 57–58 stand whole, of
//   the Great Trilithon only 56 (its tenon showing), 55 and the lintel lie broken over the Altar
//   Stone; of 59–60 only 60 stands. Outside: the Heel Stone (leaning, ~77 m out on the axis),
//   the Slaughter Stone lying at the entrance, two Station Stones (93 standing, 91 fallen).
// - from memory of the published plans, checked against the user's aerial photos and the
//   19th-century plan; NOT surveyed: which bluestones stand where (laid out by a seeded draw
//   to match the photos' density), the fallen stones' exact places, the Slaughter and Station
//   stones' places (±several metres).

export type StoneMaterial = 'sarsen' | 'sarsenAged' | 'bluestone' | 'altar';

/**
 * One stone. Standing: `w` wide (local x), `d` deep (local z), `h` over the ground (its foot
 * 0.5 m under it); `lean` turns it about its foot: [about local x (+: its top towards +z), about
 * local z (+: its top towards −x)]. Lying: `h` long (local x), `d` across (local z), `w` thick
 * (vertical), sunk a little into the turf. `yaw` turns local x about the vertical as three.js
 * does (local x → (cos yaw, −sin yaw) in x, z).
 */
export type Stone = {
  id: string;
  material: StoneMaterial;
  pose: 'stand' | 'lie';
  x: number;
  z: number;
  yaw: number;
  w: number;
  d: number;
  h: number;
  lean?: [number, number];
  /** raised off the ground (a tenon on its upright) */
  lift?: number;
  /** how rough: 0 dressed smooth, 1 a sarsen's usual, 2 the unworked Heel Stone */
  rough: number;
  /** a level top a lintel sits on */
  flatTop?: boolean;
  /** drawn at every distance (the big standing sarsens) */
  big?: boolean;
  /** no collider (too small to matter) */
  ghost?: boolean;
};

/** A lintel: along the sarsen ring from φ0 to φ1 (radians), or straight over a trilithon. */
export type Lintel =
  | { id: string; kind: 'arc'; r: number; a0: number; a1: number; y0: number; y1: number; width: number }
  | { id: string; kind: 'straight'; x: number; z: number; yaw: number; length: number; y0: number; y1: number; width: number };

export const STONEHENGE = {
  /** the sarsen ring's centre line */
  ringR: 15.35,
  uprightW: 2.1,
  uprightD: 1.1,
  uprightH: 4.1,
  lintelH: 0.8,
  bluestoneR: 11.5,
  heelStone: 77,
  /** the stones' feet sit this deep in the ground */
  footing: 0.5,
};

const S = STONEHENGE;
const DEG = Math.PI / 180;

/** a point at radius r, φ clockwise from the axis */
export const ringPoint = (r: number, phi: number): [number, number] => [-Math.sin(phi) * r, Math.cos(phi) * r];
/** the yaw that lays a stone's width along the ring at φ (its depth then points outward) */
const tangentYaw = (phi: number) => -phi;
/** the yaw that lays a lying stone's length along the radius at φ */
const radialYaw = (phi: number) => -phi - Math.PI / 2;
/** the yaw whose local x runs along (dx, dz) */
const yawAlong = (dx: number, dz: number) => Math.atan2(-dz, dx);

/** sarsen k's place on the ring */
export const sarsenPhi = (k: number) => (k - 0.5) * 12 * DEG;

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function layout(): { stones: Stone[]; lintels: Lintel[] } {
  const stones: Stone[] = [];
  const lintels: Lintel[] = [];
  const rand = mulberry32(23);
  const between = (a: number, b: number) => a + (b - a) * rand();

  // ---- the sarsen circle ---------------------------------------------------------------------
  const standing = new Set([1, 2, 3, 4, 5, 6, 7, 10, 11, 16, 21, 22, 23, 27, 28, 29, 30]);
  // lintel n lies on uprights n and n+1
  const capped = new Set([30, 1, 2, 5, 6, 22]);
  const fallen: Record<number, 'in' | 'out' | 'stump'> = { 8: 'out', 9: 'in', 12: 'stump', 14: 'in', 15: 'out', 19: 'in', 25: 'out', 26: 'stump' };
  const underLintel = (k: number) => capped.has(k) || capped.has(k === 1 ? 30 : k - 1);
  for (let k = 1; k <= 30; k++) {
    const phi = sarsenPhi(k);
    const [x, z] = ringPoint(S.ringR, phi);
    const tone = rand() < 0.35 ? 'sarsenAged' : 'sarsen';
    if (standing.has(k)) {
      // stone 11 is the short, slender one; 16 leans out a little
      const small = k === 11;
      stones.push({
        id: `sarsen${k}`, material: tone, pose: 'stand', x, z, yaw: tangentYaw(phi) + between(-0.04, 0.04),
        w: small ? 1.2 : between(1.95, 2.25), d: small ? 0.8 : between(1.0, 1.2),
        h: small ? 2.4 : underLintel(k) ? S.uprightH : between(3.9, 4.25),
        lean: k === 16 ? [0.07, 0.02] : [between(-0.015, 0.015), between(-0.015, 0.015)],
        rough: 1, flatTop: underLintel(k), big: true,
      });
    } else if (fallen[k] === 'stump') {
      stones.push({ id: `sarsen${k}`, material: tone, pose: 'stand', x, z, yaw: tangentYaw(phi), w: 2.0, d: 1.0, h: between(0.8, 1.1), rough: 1.2 });
    } else if (fallen[k]) {
      const out = fallen[k] === 'out' ? 1 : -1;
      const len = between(4.2, 5.0);
      const [lx, lz] = ringPoint(S.ringR + out * (len / 2 - 0.4), phi + between(-0.03, 0.03));
      stones.push({ id: `sarsen${k}`, material: 'sarsenAged', pose: 'lie', x: lx, z: lz, yaw: radialYaw(phi) + between(-0.25, 0.25), w: 1.0, d: 2.0, h: len, rough: 1.2 });
    }
  }
  for (const n of capped) {
    const gap = 0.025 / S.ringR;
    lintels.push({ id: `lintel1${String(n).padStart(2, '0')}`, kind: 'arc', r: S.ringR, a0: sarsenPhi(n) + gap, a1: sarsenPhi(n + 1) - gap, y0: S.uprightH, y1: S.uprightH + S.lintelH, width: 1.05 });
  }
  // two fallen lintels lying in the grass
  for (const [id, phi, out] of [['lintel108', sarsenPhi(8.6), -1], ['lintel120', sarsenPhi(20.4), 1]] as const) {
    const [x, z] = ringPoint(S.ringR + out * 1.6, phi);
    stones.push({ id, material: 'sarsenAged', pose: 'lie', x, z, yaw: tangentYaw(phi) + out * 0.35, w: 0.8, d: 1.05, h: 3.2, rough: 0.7 });
  }

  // ---- the trilithons ------------------------------------------------------------------------
  type Tri = { n: number; x: number; z: number; dir: [number, number]; h: number; w: number; stands: [boolean, boolean] };
  // a: the upright on the trilithon's −x side (local), b: the +x side
  const tris: Tri[] = [
    { n: 51, x: -6.9, z: 3.4, dir: [0.15, -1], h: 6.0, w: 2.2, stands: [true, true] },
    { n: 53, x: -6.0, z: -3.1, dir: [0.6, -0.8], h: 6.5, w: 2.2, stands: [true, true] },
    { n: 55, x: 0, z: -7.4, dir: [1, 0], h: 7.3, w: 2.4, stands: [false, true] },
    { n: 57, x: 6.0, z: -3.1, dir: [0.6, 0.8], h: 6.5, w: 2.2, stands: [true, true] },
    { n: 59, x: 6.9, z: 3.4, dir: [0.15, 1], h: 6.0, w: 2.2, stands: [false, true] },
  ];
  for (const t of tris) {
    const len = Math.hypot(t.dir[0], t.dir[1]);
    const ux = t.dir[0] / len, uz = t.dir[1] / len;
    const yaw = yawAlong(ux, uz);
    const half = t.w / 2 + 0.15;
    for (const side of [0, 1] as const) {
      if (!t.stands[side]) continue;
      const s = side ? 1 : -1;
      const great = t.n === 55;
      stones.push({
        id: `trilithon${t.n + side}`, material: 'sarsen', pose: 'stand', x: t.x + ux * s * half, z: t.z + uz * s * half, yaw,
        w: t.w, d: 1.2, h: t.h, lean: great ? [0.03, -0.02] : undefined, rough: 0.9, flatTop: !great && t.n !== 59, big: true,
      });
    }
    if (t.stands[0] && t.stands[1]) {
      lintels.push({ id: `lintel${t.n + 101}`, kind: 'straight', x: t.x, z: t.z, yaw, length: t.w * 2 + 0.3 + 0.2, y0: t.h, y1: t.h + 0.95, width: 1.15 });
    }
  }
  // 56's tenon, bare since its lintel fell
  {
    const t = tris[2];
    stones.push({ id: 'tenon56', material: 'sarsen', pose: 'stand', x: t.x + t.w / 2 + 0.15, z: t.z, yaw: 0, w: 0.55, d: 0.5, h: 0.32, lift: t.h + 0.45, rough: 0.4, ghost: true });
  }
  // the Altar Stone, under the Great Trilithon's fallen upright and lintel
  stones.push({ id: 'altar', material: 'altar', pose: 'lie', x: 0.3, z: -5.5, yaw: yawAlong(1, 0.08), w: 0.5, d: 1.0, h: 4.9, rough: 0.5 });
  stones.push({ id: 'trilithon55a', material: 'sarsenAged', pose: 'lie', x: -1.6, z: -4.9, yaw: yawAlong(0.25, 1), w: 1.1, d: 2.3, h: 4.4, rough: 1 });
  stones.push({ id: 'trilithon55b', material: 'sarsenAged', pose: 'lie', x: -0.8, z: -1.6, yaw: yawAlong(0.45, 1), w: 1.0, d: 2.2, h: 3.4, rough: 1.1 });
  stones.push({ id: 'lintel156', material: 'sarsenAged', pose: 'lie', x: 2.0, z: -3.9, yaw: yawAlong(1, 0.6), w: 0.95, d: 1.15, h: 4.6, rough: 0.8 });
  // 59 fell inward, broken; its lintel beside it
  stones.push({ id: 'trilithon59a', material: 'sarsenAged', pose: 'lie', x: 4.2, z: 0.6, yaw: yawAlong(-1, 0.35), w: 1.1, d: 2.1, h: 3.9, rough: 1 });
  stones.push({ id: 'trilithon59b', material: 'sarsenAged', pose: 'lie', x: 2.2, z: 2.6, yaw: yawAlong(-0.8, 0.9), w: 1.0, d: 2.0, h: 2.6, rough: 1.1 });
  stones.push({ id: 'lintel160', material: 'sarsenAged', pose: 'lie', x: 9.3, z: 6.8, yaw: yawAlong(0.3, 1), w: 0.9, d: 1.1, h: 4.4, rough: 0.8 });

  // ---- the bluestones: a circle and a horseshoe, where nothing bigger lies ---------------------
  const taken = (x: number, z: number) => stones.some((s) => {
    const c = Math.cos(s.yaw), n = Math.sin(s.yaw);
    const dx = x - s.x, dz = z - s.z;
    const lx = dx * c - dz * n, lz = dx * n + dz * c;
    const hx = (s.pose === 'lie' ? s.h : s.w) / 2 + 0.25, hz = s.d / 2 + 0.25;
    return Math.abs(lx) < hx && Math.abs(lz) < hz;
  });
  for (let k = 0; k < 60; k++) {
    const phi = (k + 0.5) * 6 * DEG + between(-0.02, 0.02);
    const [x, z] = ringPoint(S.bluestoneR + between(-0.3, 0.3), phi);
    const roll = rand();
    const id = `blue${k}`;
    // the axis' entrance kept open
    if (roll < 0.34 || taken(x, z) || Math.abs(Math.sin(phi / 2)) < 0.06) continue;
    const w = between(0.7, 1.1), d = between(0.45, 0.7);
    if (roll < 0.7) stones.push({ id, material: 'bluestone', pose: 'stand', x, z, yaw: tangentYaw(phi) + between(-0.15, 0.15), w, d, h: between(1.4, 2.2), lean: [between(-0.08, 0.08), between(-0.06, 0.06)], rough: 1 });
    else if (roll < 0.78) stones.push({ id, material: 'bluestone', pose: 'stand', x, z, yaw: tangentYaw(phi), w, d, h: between(1.4, 1.9), lean: [between(0.2, 0.35) * (rand() < 0.5 ? -1 : 1), 0], rough: 1 });
    else if (roll < 0.9) stones.push({ id, material: 'bluestone', pose: 'stand', x, z, yaw: tangentYaw(phi), w, d, h: between(0.25, 0.55), rough: 1.2, ghost: true });
    else stones.push({ id, material: 'bluestone', pose: 'lie', x, z, yaw: radialYaw(phi) + between(-0.6, 0.6), w: d, d: w, h: between(1.6, 2.3), rough: 1 });
  }
  // the horseshoe: arms at x = ±4 from z = 3 to −1.5, round to its apex at z = −4.6
  // each: x, z and the U's direction there
  const shoe: [number, number, number, number][] = [];
  {
    const a = 4.0, b = 3.1, arm = 4.5;
    const curve = Math.PI * Math.sqrt((a * a + b * b) / 2);
    const total = arm * 2 + curve;
    for (let k = 0; k < 19; k++) {
      const s = (k + 0.5) / 19 * total;
      if (s < arm) shoe.push([-a, 3 - s, 0, 1]);
      else if (s > total - arm) shoe.push([a, -1.5 + (s - (total - arm)), 0, 1]);
      else {
        const t = (s - arm) / curve * Math.PI;
        shoe.push([-a * Math.cos(t), -1.5 - b * Math.sin(t), a * Math.sin(t), -b * Math.cos(t)]);
      }
    }
  }
  shoe.forEach(([x, z, tx, tz], k) => {
    const id = `shoe${k}`;
    if (rand() < 0.15 || taken(x, z)) return;
    // the width along the U
    const yaw = yawAlong(tx, tz);
    const apex = 1 - Math.abs(x) / 4;
    stones.push({ id, material: 'bluestone', pose: 'stand', x, z, yaw, w: between(0.55, 0.7), d: between(0.4, 0.5), h: between(1.8, 2.2) + apex * 0.5, lean: [between(-0.05, 0.05), between(-0.05, 0.05)], rough: 0.6 });
  });

  // ---- outside the circle ----------------------------------------------------------------------
  {
    // the Heel Stone: just east of the axis, leaning towards the circle
    const phi = 2.4 * DEG;
    const [x, z] = ringPoint(S.heelStone, phi);
    stones.push({ id: 'heel', material: 'sarsenAged', pose: 'stand', x, z, yaw: tangentYaw(phi), w: 2.4, d: 2.1, h: 4.7, lean: [-0.42, 0.05], rough: 2, big: true });
    const [sx, sz] = ringPoint(47, 4 * DEG);
    stones.push({ id: 'slaughter', material: 'sarsenAged', pose: 'lie', x: sx, z: sz, yaw: yawAlong(1, 0.5), w: 0.8, d: 2.1, h: 6.4, rough: 1.3 });
    const [ax, az] = ringPoint(40, 72 * DEG);
    stones.push({ id: 'station91', material: 'sarsenAged', pose: 'lie', x: ax, z: az, yaw: radialYaw(72 * DEG) + 0.4, w: 0.9, d: 1.4, h: 2.7, rough: 1.4 });
    const [bx, bz] = ringPoint(40, 252 * DEG);
    stones.push({ id: 'station93', material: 'sarsenAged', pose: 'stand', x: bx, z: bz, yaw: tangentYaw(252 * DEG), w: 1.3, d: 0.9, h: 1.9, rough: 1.4 });
  }
  return { stones, lintels };
}

export const STONEHENGE_LAYOUT = layout();

/** A stone's footprint on the ground (its frame: x, z) and how high it reaches. */
export function stoneFootprint(s: Stone): { ring: [number, number][]; top: number } {
  let x0: number, x1: number, z0: number, z1: number, top: number;
  if (s.pose === 'lie') {
    x0 = -s.h / 2; x1 = s.h / 2; z0 = -s.d / 2; z1 = s.d / 2; top = s.w - 0.12;
  } else {
    const [lx, lz] = s.lean ?? [0, 0];
    const sx = -s.h * Math.sin(lz), sz = s.h * Math.sin(lx);
    x0 = -s.w / 2 + Math.min(0, sx); x1 = s.w / 2 + Math.max(0, sx);
    z0 = -s.d / 2 + Math.min(0, sz); z1 = s.d / 2 + Math.max(0, sz);
    top = s.h * Math.cos(Math.hypot(lx, lz)) + (s.lift ?? 0);
  }
  const c = Math.cos(s.yaw), n = Math.sin(s.yaw);
  // local x → (c, −n), local z → (n, c)
  const at = (u: number, v: number): [number, number] => [s.x + u * c + v * n, s.z - u * n + v * c];
  return { ring: [at(x0, z0), at(x1, z0), at(x1, z1), at(x0, z1)], top };
}
