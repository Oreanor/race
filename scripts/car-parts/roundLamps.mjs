import { readFileSync } from 'node:fs';
// Round lamps made round again. A scan's headlamp is often crumpled: seen from in front, the lamp's
// rim is a sharp bend round a smooth patch. That patch, if it is round, is cut out and a clean dome
// of the same size and bulge put in its place.
const STEP = 0.75, AROUND = 80, EDGE = 0.3;

/**
 * `lamps`: [z, y] middles, in the body's units (z from the middle, y up from its lowest point),
 * looked at from the nose. Returns what was done to each.
 */
export function roundLamps(body, lamps) {
  const notes = [], found = [];
  for (const [z0, y0] of lamps) notes.push(roundLamp(body, z0, y0, null, found));
  // a lamp found on one side only: look for its twin just where it should be
  // (not where a lamp of that side already is: a car need not be the same both sides)
  for (const [z, y, radius] of [...found]) if (!found.some(([z1, y1, r1]) => Math.hypot(z1 + z, y1 - y) < radius + r1)) {
    const note = roundLamp(body, -z, y, [-z, y, radius], found);
    if (note !== 'none found') notes.push('twin ' + note);
  }
  notes.found = found;
  return notes;
}

/** The lamps found on the detailed body put on a coarser one of the same car, whatever is there now. */
export function placeLamps(body, found) {
  return found.map(([z, y, radius]) => roundLamp(body, z, y, [z, y, radius], [], true));
}

function roundLamp(body, z0, y0, twin, found, anyway = false) {
  const roundness = 0.8;
  const W = Math.round(2 * AROUND / STEP), cells = W * W, low = [z0 - AROUND, y0 - AROUND];
  const at = (i, j) => j * W + i, cz = i => low[0] + (i + 0.5) * STEP, cy = j => low[1] + (j + 0.5) * STEP;
  // how far forward (towards the nose, -x) the skin is
  const front = new Float32Array(cells).fill(-Infinity), { index } = body;
  for (let t = 0; t < index.length; t += 3) {
    const p = [0, 1, 2].map(k => body.at(index[t + k]));
    const q = p.map(v => [(v[2] - low[0]) / STEP - 0.5, (v[1] - low[1]) / STEP - 0.5, -v[0]]);
    const i0 = Math.max(0, Math.ceil(Math.min(q[0][0], q[1][0], q[2][0]))), i1 = Math.min(W - 1, Math.floor(Math.max(q[0][0], q[1][0], q[2][0])));
    const j0 = Math.max(0, Math.ceil(Math.min(q[0][1], q[1][1], q[2][1]))), j1 = Math.min(W - 1, Math.floor(Math.max(q[0][1], q[1][1], q[2][1])));
    if (i0 > i1 || j0 > j1) continue;
    const all = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
    if (Math.abs(all) < 1e-9) continue;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const s = ((i - q[0][0]) * (q[2][1] - q[0][1]) - (j - q[0][1]) * (q[2][0] - q[0][0])) / all;
      const r = ((q[1][0] - q[0][0]) * (j - q[0][1]) - (q[1][1] - q[0][1]) * (i - q[0][0])) / all;
      if (s < 0 || r < 0 || s + r > 1) continue;
      const d = q[0][2] + s * (q[1][2] - q[0][2]) + r * (q[2][2] - q[0][2]);
      if (d > front[at(i, j)]) front[at(i, j)] = d;
    }
  }
  const bend = new Float32Array(cells).fill(Infinity);
  for (let j = 1; j < W - 1; j++) for (let i = 1; i < W - 1; i++) {
    const c = at(i, j), b = Math.abs(4 * front[c] - front[c - 1] - front[c + 1] - front[c - W] - front[c + W]);
    if (!Number.isNaN(b)) bend[c] = b;
  }
  // every smooth patch near the lens that is a round lamp: twin lamps, a lamp beside its lens row
  const taken = new Uint8Array(cells), notes = [];
  // a lamp found on the other side: the same lamp, mirrored
  if (twin) return dome(...twin) ?? 'none found';
  const seeds = [];
  for (let dy = -24; dy <= 24; dy += 4) for (let dz = -72; dz <= 72; dz += 4) seeds.push([z0 + dz, y0 + dy]);
  for (const [sz, sy] of seeds) {
    const start = at(Math.round((sz - low[0]) / STEP - 0.5), Math.round((sy - low[1]) / STEP - 0.5));
    if (taken[start] || !(bend[start] < EDGE)) continue;
    const patch = new Uint8Array(cells), queue = [start];
    patch[start] = 1;
    let open = false;
    while (queue.length) {
      const c = queue.pop(), x0 = c % W, y1 = Math.floor(c / W);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = x0 + di, y = y1 + dj;
        if (x < 1 || y < 1 || x >= W - 1 || y >= W - 1) { open = true; continue; }
        const k = at(x, y);
        if (!patch[k] && bend[k] < EDGE) { patch[k] = 1; queue.push(k); }
      }
    }
    for (let c = 0; c < cells; c++) if (patch[c]) taken[c] = 1;
    if (open) continue;
    const note = lamp(patch);
    if (note) notes.push(note);
  }
  return notes.length ? notes.join(', ') : 'none found';

  function lamp(patch) {
    let area = 0, mz = 0, my = 0;
    for (let c = 0; c < cells; c++) if (patch[c]) { area++; mz += cz(c % W); my += cy(Math.floor(c / W)); }
    mz /= area; my /= area;
    const radius = Math.sqrt(area / Math.PI) * STEP;
    if (process.env.LAMP_DEBUG) console.log("  patch", mz.toFixed(0), my.toFixed(0), "r", radius.toFixed(1));
    if (radius < 10 || radius > 45) return null;
    // round: nearly all of it inside its circle and the circle nearly all of it
    let filled = 0, disc = 0;
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      if (Math.hypot(cz(i) - mz, cy(j) - my) > radius) continue;
      disc++;
      if (patch[at(i, j)]) filled++;
    }
    if (process.env.LAMP_DEBUG) console.log("  round", (filled / area).toFixed(2), (filled / disc).toFixed(2));
    if (filled / area < roundness || filled / disc < roundness) return null;
    return dome(mz, my, radius);
  }

  function dome(mz, my, radius) {
    // the dome lies in front of all of the old lens: the most forward skin at each distance from the middle
    const ahead = new Float32Array(Math.ceil(radius / STEP) + 1).fill(-Infinity), rimDepths = [];
    for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const r = Math.hypot(cz(i) - mz, cy(j) - my), d = front[at(i, j)];
      if (!Number.isFinite(d) || r >= radius) continue;
      if (r > radius - 2 * STEP) rimDepths.push(d);
      // (a coarse body may have a hole where the lamp is: its rim is then the housing round it)
      const k = Math.floor(r / STEP);
      if (d > ahead[k]) ahead[k] = d;
    }
    if (!rimDepths.length) for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
      const r = Math.hypot(cz(i) - mz, cy(j) - my), d = front[at(i, j)];
      if (Number.isFinite(d) && r >= radius && r < radius + 4 * STEP) rimDepths.push(d);
    }
    if (!rimDepths.length) return null;
    const rim = rimDepths.sort((a, b) => a - b)[rimDepths.length >> 2], out = radius + STEP;
    // a glass lens bulges like a piece of a ball, near half as high as its radius (never a flat disc);
    // the old lens in front of the rim goes, so nothing has to be cleared
    const bulge = 0.45 * out, peak = rim + bulge, ball = (out * out + bulge * bulge) / (2 * bulge);
    const depthAt = r => peak - (ball - Math.sqrt(ball * ball - r * r));
    // out with the crumpled lens: whatever lies inside the rim in front of the lamp's bowl. A lamp with
    // next to nothing there is no crumpled lens but a flat patch of paint: left alone
    const inLens = v => Math.hypot(v[2] - mz, v[1] - my) < out && -v[0] > rim - 10;
    let lens = 0;
    for (let t = 0; t < body.index.length; t += 3) if ([0, 1, 2].every(k => inLens(body.at(body.index[t + k])))) lens++;
    if (process.env.LAMP_DEBUG) console.log("  lens", lens);
    if (lens < (anyway ? 0 : twin ? 1 : 10)) return null;
    // the crumpled housing round the lens goes too, out to a clean flat bezel (short of a lamp next to it)
    const near = found.map(([z, y, r]) => Math.hypot(z - mz, y - my) - r - STEP);
    const bezel = anyway ? out : Math.max(out * 1.05, Math.min(out * 1.3, ...near));
    const others = v => found.some(([z, y, r]) => Math.hypot(v[2] - z, v[1] - y) < r + STEP);
    found.push([mz, my, radius]);
    // (and a grille bar running into the lens stops at its edge)
    const off = v => Math.hypot(v[2] - mz, v[1] - my), before = v => -v[0] > rim - 10;
    const gone = body.filter((p, q, r) => {
      const corners = [p, q, r];
      if (corners.every(v => off(v) < bezel && before(v) && !others(v))) return false;
      return !(corners.some(v => off(v) < 0.9 * out && before(v)) && corners.every(v => off(v) < 2.5 * out && before(v) && !others(v)));
    });
    // what still reaches into the lens from outside it (a long grille bar) is drawn back to its edge,
    // along the way across the car
    body.reshape((x, y, z) => {
      const v = [x, y, z], dy = y - my;
      if (off(v) >= 0.98 * out || !before(v) || others(v) || Math.abs(dy) >= out) return null;
      const edge = Math.sqrt(out * out - dy * dy), way = Math.sign(z - mz) || -Math.sign(mz);
      return [x, y, mz + way * edge];
    });
    // in with a clean dome, its edge tucked a little back under the rim
    const rings = anyway ? 2 : 6, around = anyway ? 12 : 32, points = [[-peak, my, mz]], normals = [[-1, 0, 0]], triangles = [];
    const ring = (r, d, normal) => {
      for (let s = 0; s < around; s++) {
        const angle = 2 * Math.PI * s / around, c = Math.cos(angle), n = Math.sin(angle);
        points.push([-d, my + r * n, mz + r * c]);
        normals.push(normal(c, n));
      }
    };
    for (let k = 1; k <= rings; k++) {
      const r = out * k / rings, d = depthAt(r) - (k === rings ? 1.5 : 0), centre = peak - ball;
      ring(r, d, (c, n) => [-(d - centre) / ball, r * n / ball, r * c / ball]);
    }
    // behind its edge the lamp's bucket, so the gap the crumpled lens leaves round it is no hole, and in
    // front of that a narrow chrome-like ring flush with the rim
    if (!anyway) {
      ring(out, rim - 12, (c, n) => [0, n, c]);
      ring(out, rim - 0.8, () => [-1, 0, 0]);
      ring(bezel, rim - 0.8, () => [-1, 0, 0]);
      ring(bezel, rim - 10, (c, n) => [0, n, c]);
    }
    const band = (from, to) => { for (let s = 0; s < around; s++) {
      const a0 = 1 + from * around + s, a1 = 1 + from * around + (s + 1) % around, b0 = 1 + to * around + s, b1 = 1 + to * around + (s + 1) % around;
      triangles.push(a0, a1, b1, a0, b1, b0);
    } };
    for (let s = 0; s < around; s++) triangles.push(0, 1 + (s + 1) % around, 1 + s);
    for (let k = 1; k < rings; k++) band(k - 1, k);
    if (!anyway) { band(rings - 1, rings); band(rings + 1, rings + 2); band(rings + 2, rings + 3); }
    body.add(points, normals, body.facing(points, normals, triangles), true);
    return `r ${radius.toFixed(1)} at ${mz.toFixed(0)},${my.toFixed(0)} (${gone} cut)`;
  }
}

/** the headlamps' middles for a car, from the road beams' lens rows (both sides), in body units */
export function lampsOf(name, body) {
  const text = readFileSync(new URL('../../src/rendering/vehicleLayer/roadHeadlights.ts', import.meta.url), 'utf8');
  const row = new RegExp(`'/models/${name}\\.glb': \\[([^\\]]+)\\]`).exec(text);
  if (!row) return [];
  const [x, y] = row[1].split(',').map(Number);
  const ground = Math.min(...body.wheels().map(w => w.y - w.r));
  return [[x, y + ground], [-x, y + ground]];
}

/**
 * Lamps too crumpled to find by their rim, measured by eye from in front: [z, y, radius] in body
 * units on the left side (the right one mirrored).
 */
const MEASURED = {
  'mustang-65': [[148, 114, 21], [138, 40, 10]],
  'golf-mk2': [[99, 134, 18]],
};

export function measuredLamps(body, name, found = []) {
  return (MEASURED[name] ?? []).flatMap(([z, y, radius]) => [z, -z].map(side => roundLamp(body, side, y, [side, y, radius], found)));
}
