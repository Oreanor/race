// The outline of all the asphalt on the ground: every road segment is a capsule, and the edge of
// their union is made of straight sides and round ends. Whatever follows this outline (streetKerbs)
// is continuous round any junction by construction, with nothing to pair up or to join.

/** A straight piece of road, in metres. */
export type Capsule = { ax: number; az: number; bx: number; bz: number; half: number };

/** Part of one side (`arc` 0) or one round end of a road, with the asphalt on its left.
 * `from` and `to` are metres along a side, radians round an end. */
export type Edge = {
  road: number;
  /** 0: the right side, 1: the end at b, 2: the left side, 3: the end at a */
  part: number;
  from: number; to: number;
  /** the start of a side with its direction, or the centre of an end with its first angle */
  x: number; z: number; dx: number; dz: number; angle: number; radius: number;
  next: number;
};

/** Edges this close (m) are one line. Two roads at a slight angle must not count as that for long. */
const EPS = 1e-7;
/** Pieces that meet are this close (m), whatever the rounding. */
const SNAP = 0.01;
const CELL = 16;

export const isArc = (e: Edge) => e.part % 2 === 1;

/** Point `t` of an edge, moved `out` metres away from the asphalt. */
export function edgePoint(e: Edge, t: number, out = 0): [number, number] {
  if (!isArc(e)) return [e.x + e.dx * t + e.dz * out, e.z + e.dz * t - e.dx * out];
  const a = e.angle + t, r = e.radius + out;
  return [e.x + Math.cos(a) * r, e.z + Math.sin(a) * r];
}

/** Away from the asphalt. */
export function edgeNormal(e: Edge, t: number): [number, number] {
  return isArc(e) ? [Math.cos(e.angle + t), Math.sin(e.angle + t)] : [e.dz, -e.dx];
}

/** A capsule with its direction and length worked out: every edge asks its neighbours for them many times. */
type Road = Capsule & { ux: number; uz: number; len: number };

function distance(r: Road, x: number, z: number) {
  const px = x - r.ax, pz = z - r.az, t = Math.max(0, Math.min(r.len, px * r.ux + pz * r.uz));
  const dx = px - t * r.ux, dz = pz - t * r.uz;
  return Math.sqrt(dx * dx + dz * dz);
}

/** The roads near each other, for any `grow` up to `reach`. */
export function nearRoads(roads: readonly Capsule[], reach: number): number[][] {
  const cells = new Map<number, number[]>();
  const near: number[][] = roads.map(() => []);
  const seen = new Int32Array(roads.length).fill(-1);
  roads.forEach((r, i) => {
    const pad = r.half + reach;
    const x0 = Math.floor((Math.min(r.ax, r.bx) - pad) / CELL), x1 = Math.floor((Math.max(r.ax, r.bx) + pad) / CELL);
    const z0 = Math.floor((Math.min(r.az, r.bz) - pad) / CELL), z1 = Math.floor((Math.max(r.az, r.bz) + pad) / CELL);
    const len = Math.hypot(r.bx - r.ax, r.bz - r.az), nx = (r.bz - r.az) / len, nz = (r.ax - r.bx) / len;
    for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
      // A long diagonal crosses few of the cells in its box.
      const mx = (cx + 0.5) * CELL - r.ax, mz = (cz + 0.5) * CELL - r.az;
      if (Math.abs(mx * nx + mz * nz) > pad + CELL * 0.71) continue;
      const key = (cx + 4096) * 16384 + cz + 4096;
      const list = cells.get(key);
      if (!list) { cells.set(key, [i]); continue; }
      for (const j of list) {
        if (seen[j] === i) continue;
        seen[j] = i;
        const o = roads[j], gap = pad + o.half + reach;
        if (Math.min(o.ax, o.bx) - Math.max(r.ax, r.bx) > gap || Math.min(r.ax, r.bx) - Math.max(o.ax, o.bx) > gap ||
            Math.min(o.az, o.bz) - Math.max(r.az, r.bz) > gap || Math.min(r.az, r.bz) - Math.max(o.az, o.bz) > gap) continue;
        near[i].push(j);
        near[j].push(i);
      }
      list.push(i);
    }
  });
  return near;
}

/** The edge of the asphalt with every road `grow` metres wider on each side. */
export function asphaltOutline(capsules: readonly Capsule[], near: readonly number[][], grow: number): Edge[] {
  const out: Edge[] = [];
  const cuts: number[] = [], close: number[] = [];
  const roads = capsules.map(({ ax, az, bx, bz, half }): Road => {
    const len = Math.hypot(bx - ax, bz - az);
    return { ax, az, bx, bz, half, ux: (bx - ax) / len, uz: (bz - az) / len, len };
  });
  roads.forEach((r, i) => {
    const { ux, uz, len } = r, radius = r.half + grow;
    // Where two edges coincide, the first road draws the one line.
    const covers = (j: number, x: number, z: number) => distance(roads[j], x, z) < roads[j].half + grow + (j < i ? EPS : -EPS);
    for (let part = 0; part < 4; part++) {
      const right = part === 0 || part === 3;
      const e: Edge = part % 2 === 0
        ? { road: i, part, from: 0, to: len, x: right ? r.ax + uz * radius : r.bx - uz * radius, z: right ? r.az - ux * radius : r.bz + ux * radius,
          dx: right ? ux : -ux, dz: right ? uz : -uz, angle: 0, radius: 0, next: -1 }
        : { road: i, part, from: 0, to: Math.PI, x: part === 1 ? r.bx : r.ax, z: part === 1 ? r.bz : r.az,
          dx: 0, dz: 0, angle: part === 1 ? Math.atan2(-ux, uz) : Math.atan2(ux, -uz), radius, next: -1 };
      // Of the roads near this one only a few come near this very edge. It lies within a circle: a road
      // over the whole circle hides the edge, one that does not reach the circle has nothing to do with it.
      const mx = e.x + e.dx * len / 2, mz = e.z + e.dz * len / 2, reach = (part % 2 ? radius : len / 2) + SNAP;
      let hidden = false;
      close.length = 0;
      for (const j of near[i]) {
        const apart = distance(roads[j], mx, mz) - roads[j].half - grow;
        if (apart < -reach) { hidden = true; break; }
        if (apart < reach) close.push(j);
      }
      if (hidden) continue;
      cuts.length = 0;
      cuts.push(0, e.to);
      for (const j of close) cross(e, roads[j], roads[j].half + grow, cuts);
      cuts.sort((a, b) => a - b);
      // Pieces shorter than a hair cannot be told from a touch.
      const least = 10 * EPS / (part % 2 ? radius : 1);
      let n = 1;
      for (let c = 1; c < cuts.length; c++) if (cuts[c] - cuts[n - 1] >= least) cuts[n++] = cuts[c];
      cuts.length = n;
      if (n > 1 && e.to - cuts[n - 1] < least) cuts[n - 1] = e.to;
      let from = -1, last = -1;
      for (let c = 1; c < n; c++) {
        const [x, z] = edgePoint(e, (cuts[c - 1] + cuts[c]) / 2);
        // The road over the piece before is mostly over this one as well.
        let clear = last < 0 || !covers(last, x, z);
        if (clear) for (const j of close) if (covers(j, x, z)) { clear = false; last = j; break; }
        if (clear && from < 0) from = cuts[c - 1];
        if (from >= 0 && (!clear || c === n - 1)) {
          out.push({ ...e, from, to: clear ? cuts[c] : cuts[c - 1] });
          from = -1;
        }
      }
    }
  });
  link(out);
  return out;
}

/** Where the edge of another road crosses this one. */
function cross(e: Edge, r: Road, radius: number, cuts: number[]) {
  const add = (t: number) => {
    if (!(t > 0 && t < e.to)) return;
    const [x, z] = edgePoint(e, t);
    if (Math.abs(distance(r, x, z) - radius) < 1e-4) cuts.push(t);
  };
  const { ux, uz } = r;
  if (!isArc(e)) {
    const turn = e.dx * uz - e.dz * ux;
    if (Math.abs(turn) > 1e-9) for (const side of [-1, 1]) {
      const px = r.ax - uz * side * radius - e.x, pz = r.az + ux * side * radius - e.z;
      add((px * uz - pz * ux) / turn);
    }
    for (let end = 0; end < 2; end++) {
      const px = (end ? r.bx : r.ax) - e.x, pz = (end ? r.bz : r.az) - e.z;
      const along = px * e.dx + pz * e.dz, off = px * e.dz - pz * e.dx, room = radius * radius - off * off;
      // A continuing road touches this one without crossing it.
      if (room < -1e-4) continue;
      const half = Math.sqrt(Math.max(0, room));
      add(along - half);
      if (half) add(along + half);
    }
    return;
  }
  const at = (x: number, z: number) => {
    let a = Math.atan2(z, x) - e.angle;
    a -= Math.floor(a / (2 * Math.PI)) * 2 * Math.PI;
    add(a);
  };
  for (const side of [-1, 1]) {
    const px = r.ax - uz * side * radius - e.x, pz = r.az + ux * side * radius - e.z;
    const along = -(px * ux + pz * uz), fx = px + along * ux, fz = pz + along * uz;
    const room = e.radius * e.radius - fx * fx - fz * fz;
    if (room < -1e-4) continue;
    const half = Math.sqrt(Math.max(0, room));
    at(fx + ux * half, fz + uz * half);
    at(fx - ux * half, fz - uz * half);
  }
  for (let end = 0; end < 2; end++) {
    const px = (end ? r.bx : r.ax) - e.x, pz = (end ? r.bz : r.az) - e.z, d = Math.sqrt(px * px + pz * pz);
    if (d < 1e-6) continue;
    const along = (d * d + e.radius * e.radius - radius * radius) / (2 * d), room = e.radius * e.radius - along * along;
    if (room < -1e-4) continue;
    const half = Math.sqrt(Math.max(0, room)), vx = px / d, vz = pz / d;
    at(vx * along - vz * half, vz * along + vx * half);
    at(vx * along + vz * half, vz * along - vx * half);
  }
}

function link(edges: Edge[]) {
  const size = 4 * SNAP, starts = new Map<string, number[]>();
  const cell = (v: number) => Math.floor(v / size);
  edges.forEach((e, i) => {
    const [x, z] = edgePoint(e, e.from), key = cell(x) + ',' + cell(z);
    const list = starts.get(key);
    if (list) list.push(i); else starts.set(key, [i]);
  });
  const taken = new Uint8Array(edges.length);
  edges.forEach((e, i) => {
    const [x, z] = edgePoint(e, e.to);
    let best = -1, gap = SNAP;
    for (let cx = cell(x - SNAP); cx <= cell(x + SNAP); cx++) for (let cz = cell(z - SNAP); cz <= cell(z + SNAP); cz++) {
      for (const j of starts.get(cx + ',' + cz) ?? []) {
        if (taken[j] || j === i) continue;
        const [sx, sz] = edgePoint(edges[j], edges[j].from), d = Math.hypot(sx - x, sz - z);
        if (d < gap) { best = j; gap = d; }
      }
    }
    if (best >= 0) { taken[best] = 1; e.next = best; }
  });
}

/** The edges in order, closed rings and the odd open line. */
export function outlineRings(edges: readonly Edge[]): { edges: number[]; closed: boolean }[] {
  const entered = new Uint8Array(edges.length), used = new Uint8Array(edges.length);
  for (const e of edges) if (e.next >= 0) entered[e.next] = 1;
  const rings: { edges: number[]; closed: boolean }[] = [];
  const follow = (first: number) => {
    const list: number[] = [];
    let i = first;
    while (i >= 0 && !used[i]) { used[i] = 1; list.push(i); i = edges[i].next; }
    rings.push({ edges: list, closed: i === first });
  };
  edges.forEach((_, i) => { if (!entered[i]) follow(i); });
  edges.forEach((_, i) => { if (!used[i]) follow(i); });
  return rings;
}
