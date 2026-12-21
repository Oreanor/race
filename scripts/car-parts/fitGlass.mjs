// Panes fitted to the openings the body leaves for them. A pane drawn by hand (windows.ts) only says
// roughly where a window is: looked at straight through it, the body shows its frame all round and
// a hole inside. The glass fills that hole and runs on a little under the frame, so no corner falls
// short, and it bends as the frame does (a curved windscreen stays curved).
import { MeshoptSimplifier } from 'meshoptimizer';
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

await MeshoptSimplifier.ready;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** in body units: a cell's side; how far round a pane to look; how deep a hole is; glass behind the frame; how far under it */
/** the most the skin rises or falls from one cell to the next */
const STEP_RISE = 2.4;
/** laid glass off the skin under it: more than the skin moves when it is simplified */
const LAID = 1, RECESS = 1.5;
/** a closed window's glass behind the sheet it replaces: its own frame is the one rim round it, no step of ours */
const FLUSH = 0.8;
/** glass fitted to the scan's own: this far behind it */
const SHEET_INSET = 0.5;
/** the most triangles a sheet of the scan's glass has */
const SHEET_TRIANGLES = +(process.env.SHEET_TRIANGLES ?? 800);
/** how sharply the skin bends (its depth against its four neighbours') where a closed window's frame is */
const EDGE = +(process.env.GLASS_EDGE ?? 0.25);
/** how far in front of a pane the skin over a notch of its outline is cut */
const NOTCH = 40;
/** a screen's glass standing more than this over the pillar beside its end is bent down to it, over so far, by at most so much */
const BEND_SLACK = 4, BEND_EASE = 36, BEND_MOST = 45;
const STEP = 1.25, MARGIN = 28, DEEP = 5, INSET = 1, UNDER = 6, AHEAD = 14, SLIT = 2, REACH = 12;

/**
 * Fits each pane (three.js geometry in model space, wound to face out) to the body (Body). Returns
 * `fitted`, the glass to put in, and `exact`, the opening alone (for cutting what hangs in it).
 * A pane whose opening is not found stays as it was.
 */
export function fitPanes(body, panes, coarse = false) {
  const { translation = [0, 0, 0], scale = [1, 1, 1] } = body.node, origin = [body.low[0], body.low[1], body.middle];
  const toHere = p => p.map((v, k) => 1000 * ((v - translation[k]) / scale[k] - origin[k]) / body.size);
  const toModel = p => p.map((v, k) => (v * body.size / 1000 + origin[k]) * scale[k] + translation[k]);
  const fitted = [], exact = [], report = [], taken = new Set(), cut = new Set();
  cutBefore = cut;
  // the scan's own glass: thin sheets of few triangles, each a piece of its own
  const pieces = body.pieces(), pieceOf = new Int32Array(body.index.length / 3).fill(-1);
  pieces.forEach((piece, k) => { if (piece.triangles.size <= SHEET_TRIANGLES) for (const t of piece.triangles) pieceOf[t] = k; });
  for (const pane of panes) {
    const result = fitPane(body, pane, toHere, toModel, pieces, pieceOf, taken, coarse);
    report.push(result.note);
    if (result.sheets) {
      for (const k of result.sheets) taken.add(k);
      fitted.push(...result.sheets.map(k => sheetOf(body, pieces[k], toModel, 0, result.n)));
      exact.push(...result.sheets.map(k => sheetOf(body, pieces[k], toModel, 3, result.n)));
      continue;
    }
    for (const k of result.opened ?? []) taken.add(k);
    for (const t of result.cut ?? []) cut.add(t);
    fitted.push(result.fitted ?? pane);
    if (!result.laid) exact.push(result.exact ?? pane);
  }
  // the scan's sheets are the glass now, not the body
  const gone = new Set([...taken].flatMap(k => [...pieces[k].triangles]).concat([...cut]));
  body.filter((a, b, c, t) => !gone.has(t));
  return { fitted, exact, report };
}

// the triangles the panes fitted so far cut out (they leave the body only once all are in, so a later
// pane must pass them by: cut again along its own outline, their bits outside it came back as new skin,
// and a lump of a door's old glass, cut out by the door, was left standing in its opening by the screen)
let cutBefore = new Set();

/** one of the scan's sheets as a pane in model space; `inward`: drawn in from its edge so much */
function sheetOf(body, { triangles }, toModel, inward, n) {
  // a sheet doubled back to back keeps its outer face only
  const faces = [...triangles].map(t => [0, 1, 2].map(k => body.at(body.index[3 * t + k])));
  const outer = faces.filter(([a, b, c]) => dot(cross(sub(b, a), sub(c, a)), n) > 0);
  const corners = (outer.length && outer.length < faces.length ? outer : faces).flat();
  const middle = [0, 1, 2].map(k => corners.reduce((sum, p) => sum + p[k], 0) / corners.length);
  const reach = Math.max(...corners.map(p => Math.hypot(...sub(p, middle))));
  const pull = inward ? Math.max(0, 1 - inward / reach) : 1;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners.flatMap(p => toModel(p.map((v, k) => middle[k] + (v - middle[k]) * pull))), 3));
  geometry.setIndex(corners.map((_, i) => i));
  // corners shared, so the glass shades smoothly and not facet by facet
  const smooth = mergeVertices(geometry, 1e-6);
  smooth.computeVertexNormals();
  return smooth;
}

function fitPane(body, pane, toHere, toModel, pieces, pieceOf, taken, coarse) {
  const { position, index } = pane.attributes.position ? { position: pane.attributes.position, index: pane.index } : pane;
  const points = Array.from({ length: position.count }, (_, i) => toHere([position.getX(i), position.getY(i), position.getZ(i)]));
  const mean = [0, 0, 0], middle = [0, 0, 0];
  for (let t = 0; t < index.count; t += 3) {
    const [a, b, c] = [0, 1, 2].map(k => points[index.getX(t + k)]);
    cross(sub(b, a), sub(c, a)).forEach((v, k) => { mean[k] += v; });
  }
  points.forEach(p => p.forEach((v, k) => { middle[k] += v / points.length; }));
  const n = unit(mean), u = unit(cross(Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], n)), v = cross(n, u);
  const flat = p => { const d = sub(p, middle); return [dot(d, u), dot(d, v), dot(d, n)]; };
  const back = (a, b, d) => [0, 1, 2].map(k => middle[k] + a * u[k] + b * v[k] + d * n[k]);
  const own = points.map(flat);
  const seed = !!pane.userData?.seed, margin = seed ? 2 * MARGIN : MARGIN;
  const lowU = Math.min(...own.map(p => p[0])) - margin, highU = Math.max(...own.map(p => p[0])) + margin;
  const lowV = Math.min(...own.map(p => p[1])) - margin, highV = Math.max(...own.map(p => p[1])) + margin;
  const W = Math.ceil((highU - lowU) / STEP), H = Math.ceil((highV - lowV) / STEP), cells = W * H;
  const at = (i, j) => j * W + i, cu = i => lowU + (i + 0.5) * STEP, cv = j => lowV + (j + 0.5) * STEP;

  // inside the pane as drawn
  const drawn = new Uint8Array(cells);
  for (let t = 0; t < index.count; t += 3) {
    const q = [0, 1, 2].map(k => own[index.getX(t + k)]);
    const all = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
    if (Math.abs(all) < 1e-9) continue;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      const px = cu(i), py = cv(j);
      const s = ((px - q[0][0]) * (q[2][1] - q[0][1]) - (py - q[0][1]) * (q[2][0] - q[0][0])) / all;
      const r = ((q[1][0] - q[0][0]) * (py - q[0][1]) - (q[1][1] - q[0][1]) * (px - q[0][0])) / all;
      if (s >= 0 && r >= 0 && s + r <= 1) drawn[at(i, j)] = 1;
    }
  }

  // the outermost skin straight in front, past what sticks out well ahead (a mirror, a spoiler);
  // first how far off the drawing the frame round it is, for a pane may be drawn deep in the car
  let { depth, owner } = rasterize(80);
  const round = grow(drawn, W, H, Math.round(14 / STEP)), off = [];
  for (let c = 0; c < cells; c++) if (round[c] && !drawn[c] && Number.isFinite(depth[c])) off.push(depth[c]);
  off.sort((a, b) => a - b);
  const shift = off.length > 20 ? off[Math.floor(off.length / 2)] : 0;
  if (Math.abs(shift) > 3) {
    for (let k = 0; k < 3; k++) middle[k] += shift * n[k];
    ({ depth, owner } = rasterize(AHEAD));
  } else ({ depth, owner } = rasterize(AHEAD));
  function rasterize(ahead) {
  const depth = new Float32Array(cells).fill(-Infinity), owner = new Int32Array(cells).fill(-1);
  const { index: tris } = body;
  for (let t = 0; t < tris.length; t += 3) {
    const q = [0, 1, 2].map(k => flat(body.at(tris[t + k])));
    if (q.every(p => p[2] > ahead) || q.every(p => p[2] < -120)) continue;
    const i0 = Math.max(0, Math.floor((Math.min(q[0][0], q[1][0], q[2][0]) - lowU) / STEP)), i1 = Math.min(W - 1, Math.floor((Math.max(q[0][0], q[1][0], q[2][0]) - lowU) / STEP));
    const j0 = Math.max(0, Math.floor((Math.min(q[0][1], q[1][1], q[2][1]) - lowV) / STEP)), j1 = Math.min(H - 1, Math.floor((Math.max(q[0][1], q[1][1], q[2][1]) - lowV) / STEP));
    if (i0 > i1 || j0 > j1) continue;
    const all = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
    if (Math.abs(all) < 1e-9) continue;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = cu(i), py = cv(j);
      const s = ((px - q[0][0]) * (q[2][1] - q[0][1]) - (py - q[0][1]) * (q[2][0] - q[0][0])) / all;
      const r = ((q[1][0] - q[0][0]) * (py - q[0][1]) - (q[1][1] - q[0][1]) * (px - q[0][0])) / all;
      if (s < -1e-6 || r < -1e-6 || s + r > 1 + 1e-6) continue;
      const d = q[0][2] + s * (q[1][2] - q[0][2]) + r * (q[2][2] - q[0][2]);
      if (d <= ahead && d > depth[at(i, j)]) { depth[at(i, j)] = d; owner[at(i, j)] = t / 3; }
    }
  }
  return { depth, owner };
  }

  // the scan's glass where the pane is drawn: sheets seen there, flat enough, not reaching far past it
  const room = grow(drawn, W, H, Math.round(margin / STEP) - 2), seen = new Map();
  let drawnCells = 0;
  for (let c = 0; c < cells; c++) {
    drawnCells += drawn[c];
    const k = owner[c] >= 0 ? pieceOf[owner[c]] ?? -1 : -1;
    if (k < 0 || taken.has(k)) continue;
    const entry = seen.get(k) ?? { over: 0, out: 0 };
    if (drawn[c]) entry.over++;
    if (!room[c]) entry.out++;
    seen.set(k, entry);
  }
  const sheets = [...seen].filter(([k, { over, out }]) => over > 0.12 * drawnCells && out < 0.05 * over && flatSheet(body, pieces[k], n)).map(([k]) => k);
  if (process.env.GLASS_DEBUG) console.log('  drawn', drawnCells, [...seen].sort((a, b) => b[1].over - a[1].over).slice(0, 4).map(([k, e]) => `#${k} over ${e.over} out ${e.out} tris ${pieces[k].triangles.size} flat ${flatSheet(body, pieces[k], n)}`).join('; '));
  const covered = sheets.reduce((sum, k) => sum + seen.get(k).over, 0);
  // a sheet that leaves part of the window open: its place counts as the hole, the glass is fitted to the whole
  // (one that fills nearly all of it is the window itself: out with it all, and the glass fitted to the
  // frame it leaves, even and with no gap at its corners)
  let opened = null, footprint = drawn;
  // where the scan's glass was: its shape is the one the glass keeps (a screen bent back at its ends)
  const sheetAt = new Float32Array(cells).fill(NaN);
  if (sheets.length && covered > 0.2 * drawnCells) {
    opened = sheets;
    const whole = covered >= 0.85 * drawnCells;
    if (whole) footprint = Uint8Array.from(drawn);
    // only inside the drawing: a sheet running on over a pillar leaves the pillar its frame
    for (let c = 0; c < cells; c++) if (owner[c] >= 0 && sheets.includes(pieceOf[owner[c]])) {
      sheetAt[c] = depth[c];
      if (whole || drawn[c]) { depth[c] = -Infinity; if (whole) footprint[c] = 1; }
    }
  }

  // the frame's own surface, a plane through the skin round the drawn pane (it may sit off it)
  const near = grow(drawn, W, H, Math.round(14 / STEP));
  const ring = [];
  for (let c = 0; c < cells; c++) if (near[c] && !drawn[c] && Math.abs(depth[c]) < 14) ring.push(c);
  let plane = [0, 0, 0];
  for (let round = 0; round < 3; round++) {
    const use = ring.filter(c => round === 0 || Math.abs(depth[c] - level(plane, c)) < 3);
    if (use.length < 12) break;
    plane = fitPlane(use.map(c => [cu(c % W), cv(Math.floor(c / W)), depth[c]]));
  }
  function level([a, b, c0], c) { return a * cu(c % W) + b * cv(Math.floor(c / W)) + c0; }

  // the hole: deep or empty; slits (door gaps) closed off; the part that has the drawn pane's middle
  // the skin: what runs on without a step from the frame round the drawing (a roof bending away is
  // skin however deep it goes; what is seen through a window lies behind a step)
  const skin = new Uint8Array(cells), queue = [];
  for (const c of ring) if (Math.abs(depth[c] - level(plane, c)) < 3) { skin[c] = 1; queue.push(c); }
  while (queue.length) {
    const c = queue.pop(), i = c % W, j = Math.floor(c / W);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = i + di, y = j + dj;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const k = at(x, y);
      if (!skin[k] && Math.abs(depth[k] - depth[c]) < STEP_RISE) { skin[k] = 1; queue.push(k); }
    }
  }
  const hole = new Uint8Array(cells);
  for (let c = 0; c < cells; c++) hole[c] = depth[c] === -Infinity || (!skin[c] && depth[c] < level(plane, c) - DEEP) ? 1 : 0;
  const thin = shrink(hole, W, H, SLIT);
  let region = new Uint8Array(cells), seeds = 0;
  const stack = [];
  for (let c = 0; c < cells; c++) if (thin[c] && drawn[c]) { region[c] = 1; stack.push(c); seeds++; }
  while (stack.length) {
    const c = stack.pop(), i = c % W, j = Math.floor(c / W);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = i + di, y = j + dj;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const k = at(x, y);
      if (thin[k] && !region[k]) { region[k] = 1; stack.push(k); }
    }
  }
  region = grow(region, W, H, SLIT);
  for (let c = 0; c < cells; c++) region[c] &= hole[c];
  // spilling out of the window: kept to the drawn pane and a little round it
  let spilt = false;
  for (let i = 0; i < W; i++) if (region[at(i, 0)] || region[at(i, H - 1)]) spilt = true;
  for (let j = 0; j < H; j++) if (region[at(0, j)] || region[at(W - 1, j)]) spilt = true;
  // what hangs inside the opening and is not joined to the frame belongs to it
  if (!spilt) fillIslands(region, W, H);
  // where the scan had its own glass the drawing was fitted to it: the hole round it fills no further than that
  // an open window whose sill runs off into the cabin: the hole, kept to the drawing
  if (spilt) {
    const near = grow(drawn, W, H, Math.round((seed ? 10 : 4) / STEP)), kept = region.map((v, c) => v & near[c]);
    let inside = 0, drawnCells = 0;
    for (let c = 0; c < cells; c++) { inside += kept[c] & drawn[c]; drawnCells += drawn[c]; }
    if (inside > 0.6 * drawnCells) { region = kept; spilt = false; fillIslands(region, W, H); }
  }
  // (and on a coarse body, whose frames are too rough to stop it)
  if (opened || coarse) { const near = grow(footprint, W, H, Math.round(4 / STEP)); for (let c = 0; c < cells; c++) region[c] &= near[c]; }
  // the scan's glass goes out whole: the new pane covers all of it, or where it ran on past the hole
  // the body is left open there (the LaFerrari's screen, a slot into the pillar at each top corner)
  if (opened) for (let c = 0; c < cells; c++) if (Number.isFinite(sheetAt[c])) region[c] = 1;
  if (process.env.GLASS_DEBUG) debugMaps.push({ W, H, owner, depth: Float32Array.from(depth, (d, c) => d - level(plane, c)), drawn, region, plane });
  let area = 0, drawnArea = 0;
  for (let c = 0; c < cells; c++) { area += region[c]; drawnArea += drawn[c]; }
  let mode = 'hole', glass = new Float32Array(cells), cutHere = [], recess = RECESS;
  let ownOpening = false;
  // how far a screen's glass is bent back to its pillars (see bendToPillars)
  const bendBy = new Float32Array(cells);
  if (spilt || !seeds || area < 0.25 * drawnArea) {
    const out = fallback(spilt ? 'no frame all round' : seeds ? 'small hole' : 'no hole');
    if (out) return out;
  }
  /**
   * No hole: the scan closed the window with a sheet of the body itself. The window is the smooth
   * stretch round the drawing's middle that a step or a fold parts from its frame.
   */
  function fallback(why) {
    glass = new Float32Array(cells);
    ownOpening = false;
    let closed = closedWindow();
    // a rough outline lies inside the window: a crumple in a corner of the scan's sheet does not bite into it
    // (and its islands, a crumple inside the window, are window too)
    // (the islands alone left the Volga's door glass short of its crumpled top corners: holes)
    // (on an opening found as itself only what of the drawing lies sunk below the frame: a pillar's face,
    // level with the frame, stays out (the Fleetline's B-pillar), the crumpled top corners of a door's
    // sheet come in (the Volga's rear doors))
    if (closed && seed) {
      fillIslands(closed, W, H);
      const inner = shrink(drawn, W, H, Math.round(4 / STEP));
      closed = closed.map((v, c) => v || (inner[c] && Number.isFinite(depth[c]) && (!ownOpening || depth[c] < level(plane, c) - 2)) ? 1 : 0);
    }
    // nothing at all parts the window from the body: the glass lies on it as drawn, nothing cut
    region = closed ?? Uint8Array.from(drawn, (v, c) => v && Number.isFinite(depth[c]) ? 1 : 0);
    if (process.env.GLASS_DEBUG) debugMaps.push({ W, H, owner, depth: Float32Array.from(depth, (d, c) => d - level(plane, c)), drawn, region: Uint8Array.from(region), plane, final: true });
    const near6 = grow(drawn, W, H, Math.round(18 / STEP));
    mode = closed ? 'closed' : 'laid';
    area = 0;
    for (let c = 0; c < cells; c++) area += region[c];
    if (!closed && area < 0.8 * drawnArea) return { note: `kept (${why}, the drawing not over the body)` };
    // a closed window's cells far under its frame are holes in the scan's sheet, the cabin seen through
    // them (the Volga's rear doors): the glass goes over them at the sheet's own depth, not down into the car
    let sheet = depth;
    if (closed) {
      const hole = Uint8Array.from(region, (v, c) => v && depth[c] < level(plane, c) - 15 ? 1 : 0);
      let holes = 0;
      for (let c = 0; c < cells; c++) holes += hole[c];
      if (holes) {
        const rest = region.map((v, c) => v && !hole[c] ? 1 : 0), over = smoothest(rest, c => depth[c]);
        sheet = Float32Array.from(depth, (d, c) => hole[c] ? over(c) : d);
        if (process.env.GLASS_DEBUG) console.log('  closed window: holes in its sheet', holes, 'cells');
      }
    }
    // glass is smooth: the body there with its dents and bumps smoothed right out, or, where that is
    // near enough one even curved sheet, that sheet (smoother still)
    let smooth = Float32Array.from(sheet, (d, c) => region[c] ? d : 0);
    for (let sweep = 0; sweep < 80; sweep++) {
      const next = Float32Array.from(smooth);
      for (let c = 0; c < cells; c++) {
        if (!region[c]) continue;
        const i = c % W, j = Math.floor(c / W);
        let sum = smooth[c], count = 1;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = i + di, y = j + dj;
          if (x >= 0 && y >= 0 && x < W && y < H && region[at(x, y)]) { sum += smooth[at(x, y)]; count++; }
        }
        next[c] = sum / count;
      }
      smooth = next;
    }
    const fit = smoothest(region, c => sheet[c]);
    let off = 0;
    for (let c = 0; c < cells; c++) if (region[c]) off = Math.max(off, Math.abs(fit(c) - smooth[c]));
    let base = off < 3 ? fit : c => smooth[c];
    // a closed window's glass keeps to the frame round it, not to the old sheet inside it, which sags
    // in from the frame (it left the pane deep under the header while flush at the bottom)
    // (the frame's face, a little way out: a scan's frame is often a channel with a lip round it, and
    // glass laid to the channel's floor shows three lines; it runs out over the channel to the face)
    if (closed) {
      const inner = grow(region, W, H, 1), outer = grow(region, W, H, Math.round(9 / STEP));
      const rim = outer.map((v, c) => v && !inner[c] && Number.isFinite(depth[c]) && Math.abs(depth[c] - base(c)) < 20 ? 1 : 0);
      let count = 0;
      for (let c = 0; c < cells; c++) count += rim[c];
      if (count > 24) {
        // curved one way only, as glass is: a sheet fitted to the ring alone, free to bend both ways, has
        // nothing inside to hold it and bellies out (the Volga's screen stood 6 cm proud in the middle and
        // rolled over onto the roof at the top)
        // stretched over the frame like a skin: its edge held on the ring all round, smooth in between,
        // never standing out past the ring or sagging in under it (no formula of its own to belly out)
        const frame = membrane(outer, rim, c => depth[c], base);
        let far = 0;
        for (let c = 0; c < cells; c++) if (region[c]) far = Math.max(far, Math.abs(frame(c) - base(c)));
        if (process.env.GLASS_DEBUG) console.log('  closed window to its frame: off the old sheet by', far.toFixed(1));
        if (far < 15) {
          base = frame;
          // the channel between the old sheet and the face: glass too
          for (let r = 0; r < Math.round(9 / STEP); r++) {
            const next = grow(region, W, H, 1);
            let grew = 0;
            for (let c = 0; c < cells; c++) if (next[c] && !region[c] && near6[c] && Number.isFinite(depth[c]) && depth[c] < frame(c) - 1.5) { region[c] = 1; grew++; }
            if (!grew) break;
          }
        }
      }
    }
    const above = [];
    for (let c = 0; c < cells; c++) if (region[c]) above.push(depth[c] - base(c));
    above.sort((a, b) => a - b);
    const lift = Math.min(4, Math.max(0, above[Math.floor(0.98 * (above.length - 1))] ?? 0));
    // set into the window, not laid on it: the skin there (the scan's own window, painted like the body)
    // goes, and the glass sits a little behind where it was, so that the frame round it stands proud
    if (closed) recess = FLUSH;
    for (let c = 0; c < cells; c++) if (region[c]) glass[c] = base(c) - recess;
    if (!closed) return { note: `set in the body as drawn (${why})`, fitted: insert(region, region, glass, lift), exact: null, laid: true, cut: cutHere };
    return null;
  }
  function closedWindow() {
    // the frame round a closed window is a line where the skin bends sharply; inside it is smooth
    const bend = new Float32Array(cells).fill(Infinity);
    for (let j = 1; j < H - 1; j++) for (let i = 1; i < W - 1; i++) {
      const c = at(i, j);
      bend[c] = Math.abs(4 * depth[c] - depth[c - 1] - depth[c + 1] - depth[c - W] - depth[c + W]);
      if (Number.isNaN(bend[c])) bend[c] = Infinity;
    }
    const start = shrink(drawn, W, H, Math.round(8 / STEP)), found = new Uint8Array(cells), queue = [];
    for (let c = 0; c < cells; c++) if (start[c] && bend[c] < EDGE) { found[c] = 1; queue.push(c); }
    if (queue.length < 20) { if (process.env.GLASS_DEBUG) console.log('  closed window? no smooth start', queue.length); return null; }
    while (queue.length) {
      const c = queue.pop(), i = c % W, j = Math.floor(c / W);
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = i + di, y = j + dj;
        if (x < 0 || y < 0 || x >= W || y >= H) { if (process.env.GLASS_DEBUG) console.log('  closed window? ran to the edge'); return null; }
        const k = at(x, y);
        if (found[k] || bend[k] >= EDGE) continue;
        found[k] = 1; queue.push(k);
      }
    }
    let size = 0, drawnSize = 0;
    for (let c = 0; c < cells; c++) { size += found[c]; drawnSize += drawn[c]; }
    // the whole side, not a window: nothing parts it
    if (process.env.GLASS_DEBUG) console.log('  closed window?', size, 'cells against', drawnSize, 'drawn');
    // never far past the outline: a frame line with a gap lets it run on over the roof (a rough outline
    // is drawn round its frame, so what runs past it is the roof or the deck: it is the window up to it)
    const near = grow(drawn, W, H, Math.round(6 / STEP));
    {
      // an outline (a rough one, or one drawn by hand off the old painted windows) only says where the window is: the opening found is the window, the thin leaks
      // along a door gap cut off, the part over the drawing kept, if it stays near the drawing; one that
      // runs on far (over a roof, through a gap in the frame line) is cut to the drawing
      // (a side window lies set into its frame: what is level with the frame round it, a pillar's face
      // running on smooth past a crumpled corner, is frame, not window)
      const sunk = Math.abs(n[2]) >= 0.7 ? found.map((v, c) => v && depth[c] < level(plane, c) - 2 ? 1 : 0) : found;
      const opened = grow(shrink(sunk, W, H, 3), W, H, 3).map((v, c) => v & sunk[c]);
      const wide = grow(drawn, W, H, Math.round(20 / STEP)), keep = new Uint8Array(cells), stack = [];
      for (let c = 0; c < cells; c++) if (opened[c] && drawn[c]) { keep[c] = 1; stack.push(c); }
      let spills = false;
      while (stack.length) {
        const c = stack.pop(), i = c % W, j = Math.floor(c / W);
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = i + di, y = j + dj;
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const k = at(x, y);
          if (keep[k] || !opened[k]) continue;
          if (!wide[k]) { spills = true; continue; }
          keep[k] = 1; stack.push(k);
        }
      }
      if (!spills) {
        size = 0;
        for (let c = 0; c < cells; c++) size += keep[c];
        if (process.env.GLASS_DEBUG) console.log('  closed window: the opening itself,', size, 'cells');
        if (size > 1.8 * drawnSize) return null;
        // (an opening well short of the drawing: the scan's sheet stands level with the frame over much
        // of the window, and glass on its sunk part alone leaves the rest of that sheet in the pane, a
        // crease across it (the Volga's doors): the window as found, the old way)
        // (0.76: the Volga's rear vents come out at 0.745 and 0.757 and want the old way, both alike; the
        // Fleetline's side windows, at 0.768 and up, want their opening)
        if (size >= 0.76 * drawnSize) { fillIslands(keep, W, H); ownOpening = true; return keep; }
      }
      // it runs on past the band somewhere: cut back to the drawing only round where it leaks, and kept
      // to its own frame line everywhere else (a screen's top edge where the roof's crease is)
      if (spills) {
      const leak = new Uint8Array(cells);
      for (let c = 0; c < cells; c++) if (keep[c]) {
        const i = c % W, j = Math.floor(c / W);
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = i + di, y = j + dj;
          if (x >= 0 && y >= 0 && x < W && y < H && opened[at(x, y)] && !wide[at(x, y)]) leak[c] = 1;
        }
      }
      const round = grow(leak, W, H, Math.round(30 / STEP));
      const cut = keep.map((v, c) => v && (!round[c] || near[c]) ? 1 : 0);
      size = 0;
      for (let c = 0; c < cells; c++) size += cut[c];
      if (process.env.GLASS_DEBUG) console.log('  closed window: the opening cut back where it leaks,', size, 'cells');
      if (size <= 1.8 * drawnSize && size >= 0.4 * drawnSize) { fillIslands(cut, W, H); ownOpening = true; return cut; }
      }
      size = 0; for (let c = 0; c < cells; c++) size += found[c] & near[c];
    }
    if (size > (seed ? 1.8 : 1.2) * drawnSize || size < 0.4 * drawnSize) return null;
    return grow(shrink(found, W, H, 1), W, H, 1).map((v, c) => v & found[c] & near[c]);
  }
  if (mode === 'hole') {

  // the glass: through the frame round the hole, smooth in between, a little behind it
  const fixedAt = new Float32Array(cells).fill(NaN);
  for (let c = 0; c < cells; c++) {
    if (!region[c]) continue;
    const i = c % W, j = Math.floor(c / W);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = i + di, y = j + dj;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const k = at(x, y);
      if (!region[k] && depth[k] > level(plane, k) - DEEP && depth[k] < level(plane, k) + 6) fixedAt[k] = depth[k];
    }
    glass[c] = level(plane, c);
  }
  for (let sweep = 0; sweep < 400; sweep++) {
    for (let c = 0; c < cells; c++) {
      if (!region[c]) continue;
      const i = c % W, j = Math.floor(c / W);
      let sum = 0, count = 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = i + di, y = j + dj;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const k = at(x, y);
        if (region[k]) { sum += glass[k]; count++; } else if (!Number.isNaN(fixedAt[k])) { sum += fixedAt[k]; count++; }
      }
      if (count) glass[c] += 1.6 * (sum / count - glass[c]);
    }
  }
  // a frame is never quite even: the glass is the even curved sheet that fits it best
  {
    const ring = Uint8Array.from(fixedAt, v => Number.isNaN(v) ? 0 : 1);
    let count = 0;
    for (let c = 0; c < cells; c++) count += ring[c];
    // (only where that sheet keeps to the glass the frame itself gives: a frame seen along one side
    // only leaves it free to fly off)
    if (count > 24) {
      const fit = smoothest(ring, c => fixedAt[c]);
      let off = 0;
      for (let c = 0; c < cells; c++) if (region[c]) off = Math.max(off, Math.abs(fit(c) - glass[c]));
      if (off < 2.5) for (let c = 0; c < cells; c++) if (region[c]) glass[c] = fit(c);
    }
  }
  // the scan's own glass over most of the hole: its curve, where it was (not the frame's, flatter and behind it)
  if (opened) {
    const kept = region.map((v, c) => v && Number.isFinite(sheetAt[c]) ? 1 : 0);
    let count = 0;
    for (let c = 0; c < cells; c++) count += kept[c];
    if (count > 0.5 * area) {
      const fit = smoothest(kept, c => sheetAt[c]);
      for (let c = 0; c < cells; c++) if (region[c]) glass[c] = fit(c) + RECESS - SHEET_INSET;
    }
  }
  // the body in front of the glass so found over much of it: a closed window after all (it bends away)
  let blocked = 0;
  for (let c = 0; c < cells; c++) if (region[c] && depth[c] > glass[c] - 1) blocked++;
  if (blocked > 0.15 * area) {
    const out = fallback(`the body before the glass in ${Math.round(100 * blocked / area)}%`);
    if (out) return out;
  }
  }
  // a frame stepped down to the hole (a lip, then a channel): the glass comes out to its face, over the
  // steps, rather than three lines round a pane sunk to the innermost one
  if (mode === 'hole') {
    const inner = grow(region, W, H, 1), outer = grow(region, W, H, Math.round(9 / STEP)), reach = grow(drawn, W, H, Math.round(18 / STEP));
    const rim = outer.map((v, c) => v && !inner[c] && Number.isFinite(depth[c]) && depth[c] > level(plane, c) - DEEP && depth[c] < level(plane, c) + 8 ? 1 : 0);
    let count = 0;
    for (let c = 0; c < cells; c++) count += rim[c];
    if (count > 24) {
      const face = smoothest(rim, c => depth[c]);
      const rise = [];
      for (let c = 0; c < cells; c++) if (region[c]) rise.push(face(c) - glass[c]);
      rise.sort((a, b) => a - b);
      const lift = rise[rise.length >> 1] ?? 0;
      if (process.env.GLASS_DEBUG) console.log('  hole: the frame\'s face stands', lift.toFixed(1), 'over the glass');
      if (lift > 1.5 && lift < 12) {
        for (let c = 0; c < cells; c++) if (region[c]) glass[c] += lift;
        for (let r = 0; r < Math.round(9 / STEP); r++) {
          const next = grow(region, W, H, 1);
          let grew = 0;
          for (let c = 0; c < cells; c++) if (next[c] && !region[c] && reach[c] && Number.isFinite(depth[c]) && depth[c] < face(c) - 1.5) {
            region[c] = 1; grew++;
            let sum = 0, n = 0;
            for (const k of [c - 1, c + 1, c - W, c + W]) if (k >= 0 && k < cells && region[k] && k !== c) { sum += glass[k]; n++; }
            glass[c] = n ? sum / n : face(c);
          }
          if (!grew) break;
        }
      }
    }
  }
  // a screen's glass bent back at its ends to the pillars: the even sheet through the scan's flat middle,
  // brought out to the frame above and below, stood in the air over pillars that wrap back (the Niva's
  // screen, whose own glass curled back there in strips of its own)
  if (mode === 'hole' && Math.abs(n[2]) < 0.7) bendToPillars();
  // behind the frame's face, set in it
  if (mode === 'hole') for (let c = 0; c < cells; c++) if (region[c]) glass[c] -= RECESS;
  // on under the frame, the slope carried on
  let sheet = region;
  for (let r = 0; r < Math.round(UNDER / STEP); r++) {
    const next = grow(sheet, W, H, 1);
    for (let c = 0; c < cells; c++) {
      if (!next[c] || sheet[c]) continue;
      const i = c % W, j = Math.floor(c / W);
      let sum = 0, count = 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = i + di, y = j + dj, x2 = i + 2 * di, y2 = j + 2 * dj;
        if (x < 0 || y < 0 || x >= W || y >= H || !sheet[at(x, y)]) continue;
        const inner = x2 >= 0 && y2 >= 0 && x2 < W && y2 < H && sheet[at(x2, y2)] ? glass[at(x2, y2)] : glass[at(x, y)];
        sum += 2 * glass[at(x, y)] - inner; count++;
      }
      glass[c] = sum / count;
    }
    sheet = next;
  }

  const fittedPane = insert(region, sheet, glass, 0);
  return {
    opened,
    cut: cutHere,
    note: `${opened ? 'the scan\'s glass and the hole round it, ' : ''}${mode === 'closed' ? 'closed window, ' : ''}${Math.round(area * STEP * STEP)} of ${Math.round(drawnArea * STEP * STEP)} drawn`,
    fitted: fittedPane,
    exact: mesh(shrink(region, W, H, 1), glass, 0),
  };

  /**
   * Row by row across the window: where the glass at the end of the row stands more than BEND_SLACK over
   * the frame's face just beyond it, it is brought down to that face, eased in over BEND_EASE towards the
   * middle (smoothed from row to row, so the bend runs on evenly). Whether any row was bent.
   */
  function bendToPillars() {
    const drop = [new Float32Array(H), new Float32Array(H)], ends = [new Int32Array(H).fill(-1), new Int32Array(H).fill(-1)];
    let any = 0;
    for (let j = 0; j < H; j++) {
      let left = -1, right = -1;
      for (let i = 0; i < W; i++) if (region[at(i, j)]) { if (left < 0) left = i; right = i; }
      if (left < 0) continue;
      ends[0][j] = left; ends[1][j] = right;
      for (const [s, edge, way] of [[0, left, -1], [1, right, 1]]) {
        for (let k = 1; k <= Math.round(8 / STEP); k++) {
          const i = edge + way * k;
          if (i < 0 || i >= W) break;
          const c = at(i, j);
          if (region[c] || !Number.isFinite(depth[c])) continue;
          const excess = glass[at(edge, j)] - depth[c];
          if (excess > BEND_SLACK) { drop[s][j] = Math.min(excess, BEND_MOST); any++; }
          break;
        }
      }
    }
    // (along most of both sides, or not at all: rows proud here and there are the frame's own corners
    // and lumps, and a bend in some rows only would dent the glass)
    let rows = 0;
    for (let j = 0; j < H; j++) if (ends[0][j] >= 0) rows += 2;
    if (any < 0.6 * rows) return false;
    const reach = Math.round(20 / STEP);
    for (const s of [0, 1]) {
      const was = Float32Array.from(drop[s]);
      for (let j = 0; j < H; j++) {
        if (ends[s][j] < 0) continue;
        let sum = 0, count = 0;
        for (let k = Math.max(0, j - reach); k <= Math.min(H - 1, j + reach); k++) if (ends[s][k] >= 0) { sum += was[k]; count++; }
        drop[s][j] = sum / count;
      }
    }
    // the bend as a field of its own over the whole grid (past the ends as at them, the rows above and
    // below as the nearest bent row), so the pane laid through the glass later keeps it apart
    const rowOf = Int32Array.from({ length: H }, (_, j) => {
      for (let d = 0; d < H; d++) for (const k of [j - d, j + d]) if (k >= 0 && k < H && ends[0][k] >= 0) return k;
      return j;
    });
    for (let j = 0; j < H; j++) {
      const r = rowOf[j];
      if (ends[0][r] < 0) continue;
      for (let i = 0; i < W; i++) {
        let by = 0;
        for (const s of [0, 1]) {
          const inward = s === 0 ? i - ends[0][r] : ends[1][r] - i;
          const t = Math.min(1, Math.max(0, inward) * STEP / BEND_EASE);
          by += drop[s][r] * (1 - t * t * (3 - 2 * t));
        }
        bendBy[at(i, j)] = by;
        if (region[at(i, j)]) glass[at(i, j)] -= by;
      }
    }
    if (process.env.GLASS_DEBUG) console.log('  bent to the pillars: rows', any, 'most', Math.max(...drop[0], ...drop[1]).toFixed(1));
    return true;
  }

  /**
   * The pane set into the body along one clean line: the hull of the window's cells, so its edge runs
   * straight from corner to corner and does not follow the grid. The skin over the window goes up to
   * that line (a triangle across it is cut there), the pane is laid out from it, and a seal runs from
   * the cut edge down to the pane. `lift`: how far the skin stands over the pane's surface besides the recess.
   */
  function insert(cellsIn, valued, surface, lift) {
    // the pane's depth anywhere: one even curved sheet through it, for glass has no dents
    // (a screen bent to its pillars: the even sheet through it with the bend taken out, the bend put back)
    const even = smoothest(valued, c => surface[c] + bendBy[c]), near = new Float32Array(cells);
    for (let c = 0; c < cells; c++) near[c] = even(c) - bendBy[c];
    const paneAt = (a, b) => {
      const x = Math.min(W - 1.001, Math.max(0, (a - lowU) / STEP - 0.5)), y = Math.min(H - 1.001, Math.max(0, (b - lowV) / STEP - 0.5));
      const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, i1 = Math.min(W - 1, i + 1), j1 = Math.min(H - 1, j + 1);
      return (near[at(i, j)] * (1 - fx) + near[at(i1, j)] * fx) * (1 - fy) + (near[at(i, j1)] * (1 - fx) + near[at(i1, j1)] * fx) * fy;
    };
    const skinAt = (a, b) => paneAt(a, b) + recess + lift;
    // the outline: the hull of the cells' corners, counter-clockwise; a window drawn by hand is all of it
    // the opening, where a quarter light's frame or a lump of skin made it look shut (and on a coarse
    // body, whose openings run on over pillars and roof, it is the drawing alone)
    const within = c => !seed && coarse ? drawn[c] : cellsIn[c] || (!seed && drawn[c]);
    const corners = [];
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) if (within(at(i, j))) {
      const a = lowU + i * STEP, b = lowV + j * STEP;
      corners.push([a, b], [a + STEP, b], [a, b + STEP], [a + STEP, b + STEP]);
    }
    const hull = toFrame(hullOf(corners));
    const edges = hull.map((a, k) => [a, hull[(k + 1) % hull.length]]);
    /**
     * A side window's outline pushed out to its frame: an edge that a see-through gap parts from the frame
     * moves out over the gap (at most REACH), so no slit is left between the pane and the frame round it.
     */
    function toFrame(outline) {
      if (Math.abs(n[2]) < 0.7 || outline.length < 3) return outline;
      const open = (a, b) => {
        const i = Math.floor((a - lowU) / STEP), j = Math.floor((b - lowV) / STEP);
        return i >= 0 && j >= 0 && i < W && j < H && hole[at(i, j)] === 1;
      };
      const m = outline.length;
      const out = outline.map((p, k) => {
        const q = outline[(k + 1) % m], length = Math.hypot(q[0] - p[0], q[1] - p[1]);
        if (length < 4 * STEP) return 0;
        const nx = (q[1] - p[1]) / length, ny = -(q[0] - p[0]) / length;
        let reached = 0;
        for (let d = STEP; d <= REACH; d += STEP) {
          let seen = 0, all = 0;
          for (let t = 0.1; t <= 0.901; t += 0.05) { all++; if (open(p[0] + (q[0] - p[0]) * t + nx * d, p[1] + (q[1] - p[1]) * t + ny * d)) seen++; }
          if (seen < 0.7 * all) break;
          reached = d;
        }
        return reached;
      });
      if (out.every(d => d === 0)) return outline;
      // each corner where its two edges, moved out, meet (or moved along their middle where they run on)
      return outline.map((p, k) => {
        const e0 = (k + m - 1) % m, prev = outline[e0], next = outline[(k + 1) % m];
        const line = (a, b, d) => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = (b[1] - a[1]) / l, ny = -(b[0] - a[0]) / l; return [a[0] + nx * d, a[1] + ny * d, (b[0] - a[0]) / l, (b[1] - a[1]) / l, nx, ny]; };
        const [ax, ay, adx, ady, anx, any] = line(prev, p, out[e0]), [bx, by, bdx, bdy, bnx, bny] = line(p, next, out[k]);
        const det = adx * bdy - ady * bdx;
        if (Math.abs(det) < 0.2) {
          const d = Math.max(out[e0], out[k]), nx = anx + bnx, ny = any + bny, l = Math.hypot(nx, ny) || 1;
          return [p[0] + nx / l * d, p[1] + ny / l * d];
        }
        const t = ((bx - ax) * bdy - (by - ay) * bdx) / det;
        const c = [ax + adx * t, ay + ady * t];
        const moved = Math.hypot(c[0] - p[0], c[1] - p[1]);
        if (moved <= 2 * REACH) return c;
        return [p[0] + (c[0] - p[0]) * 2 * REACH / moved, p[1] + (c[1] - p[1]) * 2 * REACH / moved];
      });
    }
    const side = ([a, b], p) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]);
    const lowA = Math.min(...hull.map(p => p[0])), highA = Math.max(...hull.map(p => p[0])), lowB = Math.min(...hull.map(p => p[1])), highB = Math.max(...hull.map(p => p[1]));
    // how far out the skin over the window is cut: just past its own surface; but over a closed window
    // (the scan's own sheet there is the old window, crumpled out well past the even pane) and where the
    // outline bridges a notch the window's cells leave, all of it that hangs in front of the pane, so no
    // lump of it is left over the glass with slits round it
    const cutTop = (a, b) => {
      const i = Math.floor((a - lowU) / STEP), j = Math.floor((b - lowV) / STEP);
      const notch = i >= 0 && j >= 0 && i < W && j < H && !cellsIn[at(i, j)];
      // (a screen's: a side window's outline runs along pillars, which so deep a cut would tear)
      const screen = Math.abs(n[2]) < 0.7;
      return screen && (mode === 'closed' || notch) ? Math.max(skinAt(a, b) + 12, paneAt(a, b) + NOTCH) : skinAt(a, b) + 12;
    };
    // the skin over the window: dropped, or cut along the outline
    const { index: tris } = body, count = tris.length, kept = [], keptNormals = [], keptTris = [];
    for (let t = 0; t < count; t += 3) {
      if (cutBefore.has(t / 3) || taken.has(pieceOf[t / 3])) continue;
      const ids = [0, 1, 2].map(k => tris[t + k]), q = ids.map(v => flat(body.at(v)));
      if (q.every(p => p[0] < lowA) || q.every(p => p[0] > highA) || q.every(p => p[1] < lowB) || q.every(p => p[1] > highB)) continue;
      // inside the outline everything goes from a little behind the pane out to just past the skin: the
      // scan's old glass, the frames of quarter lights and the seals. The cabin lies further in and stays
      // (a triangle across the outline, even one bigger than the window, is judged by its part inside it:
      // what lies outside is kept anyway, cut off edge by edge)
      const inside = q.map(p => edges.every(e => side(e, p) >= 0));
      let poly = ids.map((v, k) => ({ p: body.at(v), n: body.normal.slice(3 * v, 3 * v + 3), f: q[k] }));
      const outside = [];
      for (const e of edges) {
        const keep = [], rest = [];
        for (let k = 0; k < poly.length; k++) {
          const P = poly[k], Q = poly[(k + 1) % poly.length], dP = side(e, P.f), dQ = side(e, Q.f);
          (dP >= 0 ? rest : keep).push(P);
          if ((dP >= 0) !== (dQ >= 0)) {
            const w = dP / (dP - dQ), mix = (x, y) => x.map((value, i) => value + w * (y[i] - value));
            const cut = { p: mix(P.p, Q.p), n: mix(P.n, Q.n), f: mix(P.f, Q.f) };
            keep.push(cut); rest.push(cut);
          }
        }
        if (keep.length >= 3) outside.push(keep);
        poly = rest;
        if (poly.length < 3) break;
      }
      if (poly.length < 3) continue;
      if (!poly.every(({ f: p }) => p[2] <= cutTop(p[0], p[1]) && p[2] >= paneAt(p[0], p[1]) - 25)) continue;
      cutHere.push(t / 3);
      if (inside.every(Boolean)) continue;
      for (const keep of outside) {
        const base = kept.length;
        for (const c of keep) { kept.push(c.p); keptNormals.push(c.n); }
        for (let k = 1; k + 1 < keep.length; k++) keptTris.push(base, base + k, base + k + 1);
      }
    }
    if (kept.length) body.add(kept, keptNormals, keptTris, true);
    // the outline at most this far between its points
    const ring = [];
    for (const [a, b] of edges) {
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 10));
      for (let k = 0; k < steps; k++) ring.push([a[0] + (b[0] - a[0]) * k / steps, a[1] + (b[1] - a[1]) * k / steps]);
    }
    // the seal: from the cut edge down to the pane, facing in
    const mid = [ring.reduce((sum, p) => sum + p[0], 0) / ring.length, ring.reduce((sum, p) => sum + p[1], 0) / ring.length];
    const sealPoints = [], sealNormals = [], sealTris = [];
    ring.forEach(([a, b], k) => {
      const inward = unit(sub(back(mid[0], mid[1], 0), back(a, b, 0)));
      sealPoints.push(back(a, b, skinAt(a, b) + 0.5), back(a, b, paneAt(a, b) - INSET - 0.5));
      sealNormals.push(inward, inward);
      const k1 = (k + 1) % ring.length;
      sealTris.push(2 * k, 2 * k1, 2 * k1 + 1, 2 * k, 2 * k1 + 1, 2 * k + 1);
    });
    body.add(sealPoints, sealNormals, body.facing(sealPoints, sealNormals, sealTris), true);
    // the pane: rings from the outline in to its middle
    // (closer together by the edge where the glass is bent back to its pillars: four rings alone made long
    // triangles across the bend, and the glass shaded in folds fanning out from its corners)
    const scales = bendBy.some(v => v > 0.5) ? [1, 0.98, 0.95, 0.92, 0.88, 0.83, 0.76, 0.6, 0.4, 0.2] : [1, 0.75, 0.5, 0.25];
    const place = [mid], tri = [], R = scales.length;
    for (const k of scales) for (const p of ring) place.push([mid[0] + (p[0] - mid[0]) * k, mid[1] + (p[1] - mid[1]) * k]);
    // (ring r counted in from the outline)
    const N = ring.length, id = (r, s) => 1 + r * N + (s % N);
    for (let s = 0; s < N; s++) tri.push(0, id(R - 1, s), id(R - 1, s + 1));
    for (let r = 0; r + 1 < R; r++) for (let s = 0; s < N; s++) tri.push(id(r + 1, s), id(r, s), id(r, s + 1), id(r + 1, s), id(r, s + 1), id(r + 1, s + 1));
    const positions = place.flatMap(([a, b]) => toModel(back(a, b, paneAt(a, b) - INSET)));
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    // (the bent glass's many rings thinned where it is flat, its outline kept: the near car's triangles
    // are shared with the body, which lost its finer parts to them)
    let thinned = tri;
    if (R > 4) {
      const flatPlaces = new Float32Array(place.flatMap(([a, b]) => [a, b, paneAt(a, b)]));
      [thinned] = MeshoptSimplifier.simplify(new Uint32Array(tri), flatPlaces, 3, 0, 0.15, ['ErrorAbsolute', 'LockBorder']);
    }
    // (shaded from all the rings, not the few big triangles left)
    geometry.setIndex(tri);
    geometry.computeVertexNormals();
    geometry.setIndex(Array.from(thinned));
    return geometry;
  }

  /** the triangles of the skin over the cells, no further out than `top` and not far behind it */
  function skinIn(mask, top) {
    const cut = [], { index: tris } = body;
    for (let t = 0; t < tris.length; t += 3) {
      const inside = [0, 1, 2].every(k => {
        const p = flat(body.at(tris[t + k])), i = Math.floor((p[0] - lowU) / STEP), j = Math.floor((p[1] - lowV) / STEP);
        if (i < 0 || j < 0 || i >= W || j >= H || !mask[at(i, j)]) return false;
        const c = at(i, j);
        return p[2] <= top(c) + 6 && p[2] >= top(c) - 14;
      });
      if (inside) cut.push(t / 3);
    }
    return cut;
  }

  /**
   * A taut sheet over `inside`: held at `value` on the `held` cells, every other one the mean of its
   * neighbours (a soap film), started from `start`; outside `inside`, `start` as it was.
   */
  function membrane(inside, held, value, start) {
    const sheet = new Float64Array(cells);
    const free = [];
    for (let c = 0; c < cells; c++) {
      if (!inside[c]) continue;
      if (held[c]) sheet[c] = value(c); else { sheet[c] = start(c); free.push(c); }
    }
    const takes = c => inside[c];
    for (let sweep = 0; sweep < 1500; sweep++) {
      let change = 0;
      for (const c of free) {
        const i = c % W, j = Math.floor(c / W);
        let sum = 0, count = 0;
        if (i > 0 && takes(c - 1)) { sum += sheet[c - 1]; count++; }
        if (i < W - 1 && takes(c + 1)) { sum += sheet[c + 1]; count++; }
        if (j > 0 && takes(c - W)) { sum += sheet[c - W]; count++; }
        if (j < H - 1 && takes(c + W)) { sum += sheet[c + W]; count++; }
        if (!count) continue;
        const next = sheet[c] + 1.9 * (sum / count - sheet[c]);
        change = Math.max(change, Math.abs(next - sheet[c]));
        sheet[c] = next;
      }
      if (change < 0.002) break;
    }
    return c => inside[c] ? sheet[c] : start(c);
  }

  /**
   * The even curved sheet (depth a quadratic of the grid's two ways, with a fourth power across) that fits `value` over `mask` best,
   * fitted again without what lies far off it (a bump, a fold, a strip of frame).
   */
  function smoothest(mask, value, oneWay = false) {
    // (and the fourth power across: a screen flat in the middle may bend back at its ends)
    // oneWay: bent only the way glass is, a screen across the car (u), a side window up its height (v)
    const side = Math.abs(n[2]) > 0.7;
    const terms = c => {
      const u = (c % W) / W - 0.5, v = Math.floor(c / W) / H - 0.5;
      if (!oneWay) return [1, u, v, u * u, v * v, u * v, u ** 4, u * u * v];
      return side ? [1, u, v, v * v, u * v] : [1, u, v, u * u, u * v, u ** 4];
    };
    const N = terms(0).length;
    let weights = null, spread = Infinity;
    for (let round = 0; round < 3; round++) {
      const A = Array.from({ length: N }, () => new Float64Array(N)), B = new Float64Array(N), misses = [];
      for (let c = 0; c < cells; c++) {
        if (!mask[c]) continue;
        const t = terms(c), d = value(c);
        if (weights) { const miss = Math.abs(d - t.reduce((sum, x, k) => sum + x * weights[k], 0)); if (miss > 2.5 * spread) continue; }
        for (let a = 0; a < N; a++) { B[a] += t[a] * d; for (let b = 0; b < N; b++) A[a][b] += t[a] * t[b]; }
      }
      weights = solveSmall(A, B);
      for (let c = 0; c < cells; c++) if (mask[c]) misses.push(Math.abs(value(c) - terms(c).reduce((sum, x, k) => sum + x * weights[k], 0)));
      misses.sort((a, b) => a - b);
      spread = Math.max(0.5, misses[misses.length >> 1] ?? 0);
    }
    return c => terms(c).reduce((sum, x, k) => sum + x * weights[k], 0);
  }

  /** a pane over the cells, simplified, in model space, wound to face out */
  function mesh(cellsIn, surface, shift, highest = mode !== 'hole') {
    const corner = new Map(), place = [], idx = [];
    const id = (i, j) => {
      const key = j * (W + 1) + i;
      if (!corner.has(key)) {
        // a grid corner takes the mean of the cells round it that are glass
        let sum = 0, count = 0;
        let top = -Infinity;
        for (const [x, y] of [[i - 1, j - 1], [i, j - 1], [i - 1, j], [i, j]]) if (x >= 0 && y >= 0 && x < W && y < H && cellsIn[at(x, y)]) { sum += surface[at(x, y)]; count++; top = Math.max(top, surface[at(x, y)]); }
        corner.set(key, place.length / 3);
        place.push(lowU + i * STEP, lowV + j * STEP, (highest ? top : sum / count) + shift);
      }
      return corner.get(key);
    };
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      if (!cellsIn[at(i, j)]) continue;
      const a = id(i, j), b = id(i + 1, j), c = id(i + 1, j + 1), d = id(i, j + 1);
      idx.push(a, b, c, a, c, d);
    }
    const flatPoints = new Float32Array(place);
    const [out] = MeshoptSimplifier.simplify(new Uint32Array(idx), flatPoints, 3, 0, 0.25, ['ErrorAbsolute']);
    // the normals from the whole grid: on the few big triangles left the glass would shade in bands
    const dense = new THREE.BufferGeometry(), all = [];
    for (let k = 0; k < flatPoints.length / 3; k++) all.push(...toModel(back(flatPoints[3 * k], flatPoints[3 * k + 1], flatPoints[3 * k + 2])));
    dense.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
    dense.setIndex(idx);
    dense.computeVertexNormals();
    const smooth = dense.attributes.normal.array;
    const used = new Map(), positions = [], normals = [], final = [];
    for (const k of out) {
      if (!used.has(k)) {
        used.set(k, positions.length / 3);
        positions.push(all[3 * k], all[3 * k + 1], all[3 * k + 2]);
        normals.push(smooth[3 * k], smooth[3 * k + 1], smooth[3 * k + 2]);
      }
      final.push(used.get(k));
    }
    // u × v is n: the grid's turn faces out already
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(final);
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    return geometry;
  }
}

export const debugMaps = [];

/** a sheet facing much as the pane does, not a lump */
function flatSheet(body, { triangles }, n) {
  let area = 0;
  const mean = [0, 0, 0], faces = [];
  for (const t of triangles) {
    const [a, b, c] = [0, 1, 2].map(k => body.at(body.index[3 * t + k]));
    const f = cross(sub(b, a), sub(c, a)), size = Math.hypot(...f);
    if (size < 1e-9) continue;
    // either way round: a sheet may be wound inwards, or doubled back to back
    const way = dot(f, n) < 0 ? -1 : 1;
    faces.push([f.map(x => way * x / size), size]);
    area += size;
    f.forEach((x, k) => { mean[k] += way * x; });
  }
  const m = unit(mean);
  return area > 0 && dot(m, n) > 0.7 && faces.every(([f, size]) => dot(f, m) > 0.25 || size < 0.02 * area);
}

function fitPlane(rows) {
  // least squares d = a u + b v + c
  let suu = 0, suv = 0, svv = 0, su = 0, sv = 0, s1 = 0, sud = 0, svd = 0, sd = 0;
  for (const [x, y, d] of rows) { suu += x * x; suv += x * y; svv += y * y; su += x; sv += y; s1++; sud += x * d; svd += y * d; sd += d; }
  const m = [[suu, suv, su], [suv, svv, sv], [su, sv, s1]], r = [sud, svd, sd];
  const det = a => a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const D = det(m);
  if (Math.abs(D) < 1e-9) return [0, 0, sd / s1];
  return [0, 1, 2].map(k => det(m.map((row, i) => row.map((value, j) => j === k ? r[i] : value))) / D);
}

function grow(mask, W, H, r) {
  let cur = mask;
  for (let s = 0; s < r; s++) {
    const next = Uint8Array.from(cur);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      if (cur[j * W + i]) continue;
      if ((i > 0 && cur[j * W + i - 1]) || (i < W - 1 && cur[j * W + i + 1]) || (j > 0 && cur[(j - 1) * W + i]) || (j < H - 1 && cur[(j + 1) * W + i])) next[j * W + i] = 1;
    }
    cur = next;
  }
  return cur;
}

function shrink(mask, W, H, r) {
  let cur = mask;
  for (let s = 0; s < r; s++) {
    const next = Uint8Array.from(cur);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      if (!cur[j * W + i]) continue;
      if (i === 0 || j === 0 || i === W - 1 || j === H - 1 || !cur[j * W + i - 1] || !cur[j * W + i + 1] || !cur[(j - 1) * W + i] || !cur[(j + 1) * W + i]) next[j * W + i] = 0;
    }
    cur = next;
  }
  return cur;
}

/** cells not in the region that cannot reach the grid's edge without crossing it join it */
function fillIslands(region, W, H) {
  const outside = new Uint8Array(W * H), stack = [];
  const push = c => { if (!region[c] && !outside[c]) { outside[c] = 1; stack.push(c); } };
  for (let i = 0; i < W; i++) { push(i); push((H - 1) * W + i); }
  for (let j = 0; j < H; j++) { push(j * W); push(j * W + W - 1); }
  while (stack.length) {
    const c = stack.pop(), i = c % W, j = Math.floor(c / W);
    if (i > 0) push(c - 1); if (i < W - 1) push(c + 1); if (j > 0) push(c - W); if (j < H - 1) push(c + W);
  }
  for (let c = 0; c < W * H; c++) if (!outside[c]) region[c] = 1;
}

/**
 * Where a window is for the cars no pane was drawn for: rough outlines (thousandths of the length) as
 * seen from one side (x across, y up; the right side is the left one mirrored), from the front or from
 * the back (z to the car's left across, y up). They are fitted as the drawn panes are.
 */
export const SEEDS = {
  'chevy-taxi': [
    { look: 'front', points: [[-135, 207], [135, 207], [125, 272], [-125, 272]] },
  ],
  'gaz-24-militia': [
    { look: 'side', points: [[333, 170], [392, 170], [392, 240]] },
    { look: 'side', points: [[401, 170], [492, 170], [492, 243], [401, 243]] },
    { look: 'side', points: [[513, 170], [622, 170], [622, 245], [513, 245]] },
    { look: 'side', points: [[632, 170], [680, 170], [632, 240]] },
    { look: 'front', points: [[-148, 182], [148, 182], [136, 255], [122, 262], [-122, 262], [-136, 255]] },
    { look: 'back', points: [[-148, 183], [148, 183], [134, 250], [120, 257], [-120, 257], [-134, 250]] },
  ],
  optimus: [
    { look: 'side', points: [[56, 325], [82, 325], [82, 392], [56, 392]] },
    { look: 'side', points: [[108, 325], [136, 325], [136, 392], [108, 392]] },
    { look: 'front', points: [[-140, 322], [-28, 322], [-28, 386], [-140, 386]] },
    { look: 'front', points: [[22, 322], [140, 322], [140, 386], [22, 386]] },
  ],
  'ford-32-tudor': [
    { look: 'front', points: [[-110, 282], [110, 282], [110, 345], [-110, 345]] },
  ],
  'datsun-280zx-turbo': [
    { look: 'side', points: [[460, 178], [628, 178], [628, 236], [522, 236]] },
    { look: 'side', points: [[650, 178], [785, 180], [785, 188], [700, 225], [650, 236]] },
    { look: 'front', points: [[-115, 170], [115, 170], [98, 236], [-98, 236]] },
    { look: 'back', points: [[-110, 205], [110, 205], [98, 238], [-98, 238]] },
  ],
  // each drawn along the inner edge of its frame's outer line (measured on the scan, rounded corners
  // cut): the window found then runs out to that line, over the step inside it, and is not cut back
  'family-car': [
    { look: 'side', points: [[558, 177], [561, 174], [697, 174], [700, 178], [663, 258], [659, 261], [561, 261], [558, 258]] },
    { look: 'front', points: [[-162, 180], [-158, 177], [158, 177], [162, 180], [154, 217], [138, 253], [134, 256], [-134, 256], [-138, 253], [-154, 217]] },
    // (the rear window stands almost upright: from the boot lid up to the roof's edge)
    { look: 'back', points: [[-165, 178], [-161, 175], [161, 175], [165, 178], [157, 217], [139, 255], [135, 258], [-135, 258], [-139, 255], [-157, 217]] },
  ],
  'mustang-65': [
    { look: 'front', points: [[-130, 183], [130, 183], [125, 236], [-125, 236]] },
    { look: 'back', points: [[-112, 186], [112, 186], [104, 248], [-104, 248]] },
  ],
  'vw-bug': [
    { look: 'side', points: [[385, 258], [535, 258], [535, 318], [415, 318]] },
    { look: 'side', points: [[595, 265], [725, 265], [715, 320], [600, 320]] },
    { look: 'front', points: [[-130, 285], [130, 285], [125, 335], [-125, 335]] },
    { look: 'back', points: [[-75, 305], [75, 305], [75, 338], [-75, 338]] },
  ],
  'mustang-2018': [
    { look: 'front', points: [[-115, 185], [115, 185], [105, 230], [-105, 230]] },
    { look: 'back', points: [[-110, 185], [110, 185], [100, 212], [-100, 212]] },
    { look: 'side', points: [[635, 180], [700, 180], [635, 212]] },
  ],
};

/** The seeds of a car as panes in model space, laid on its body. */
// where each rough outline's corners came out on the detailed body: the coarse one (built after it)
// takes the same, for its own surface can send a corner onto the roof
const seedCorners = new Map();

export function seedPanes(body, name) {
  const { translation = [0, 0, 0], scale = [1, 1, 1] } = body.node, origin = [body.low[0], body.low[1], body.middle];
  const toModel = p => p.map((v, k) => (v * body.size / 1000 + origin[k]) * scale[k] + translation[k]);
  const panes = [];
  // (the profiles' heights are from the floor the tyres stand on, which is below the body's lowest point)
  const floor = Math.min(...body.wheels().map(w => w.y - w.r));
  for (const [n, { look, points: drawn, fromFloor }] of [...(SEEDS[name] ?? []), ...profileSeeds(name)].entries()) {
    const points = fromFloor ? drawn.map(([a, b]) => [a, b + floor]) : drawn;
    for (const side of look === 'side' ? [1, -1] : [1]) {
      const key = [name, n, side].join('/');
      const corners = seedCorners.get(key) ?? points.map(([a, b]) => {
        if (look === 'side') return [a, b, outermost(body, 2, side, a, b)];
        // from above: (x along, z across)
        if (look === 'top') return [a, outermost(body, 1, 1, a, b), b];
        return [outermost(body, 0, look === 'front' ? -1 : 1, a, b), b, a];
      });
      if (process.env.SEED_DEBUG) console.log('seed', name, look, side, JSON.stringify(corners.map(p => p.map(Math.round))));
      if (corners.some(p => p.some(v => !Number.isFinite(v)))) continue;
      if (!seedCorners.has(key)) seedCorners.set(key, corners);
      const middle = [0, 1, 2].map(k => corners.reduce((sum, p) => sum + p[k], 0) / corners.length);
      const all = [middle, ...corners], index = [];
      for (let i = 0; i < corners.length; i++) index.push(0, 1 + i, 1 + (i + 1) % corners.length);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(all.flatMap(toModel), 3));
      geometry.setIndex(index);
      // wound to face out: the way it looks from
      const out = look === 'side' ? [0, 0, side] : look === 'top' ? [0, 1, 0] : [look === 'front' ? -1 : 1, 0, 0];
      const [a, b, c] = [0, 1, 2].map(k => all[index[k]]);
      if (dot(cross(sub(b, a), sub(c, a)), out) < 0) for (let t = 0; t < index.length; t += 3) [index[t + 1], index[t + 2]] = [index[t + 2], index[t + 1]];
      geometry.setIndex(index);
      geometry.computeVertexNormals();
      // a rough outline: the window found may well be bigger
      geometry.userData.seed = true;
      panes.push(geometry);
    }
  }
  return panes;
}

/** How far out the body is at (a, b) along `axis` (0: x, 2: z) on its `sign` end; a and b the other two (z or x first, then y). */
function outermost(body, axis, sign, a, b) {
  let best = -Infinity;
  const { index } = body, [ia, ib] = axis === 2 ? [0, 1] : axis === 0 ? [2, 1] : [0, 2];
  for (let t = 0; t < index.length; t += 3) {
    const p = [0, 1, 2].map(k => body.at(index[t + k])), q = p.map(v => [v[ia], v[ib]]);
    const all = (q[1][0] - q[0][0]) * (q[2][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[2][0] - q[0][0]);
    if (Math.abs(all) < 1e-9) continue;
    const s = ((a - q[0][0]) * (q[2][1] - q[0][1]) - (b - q[0][1]) * (q[2][0] - q[0][0])) / all;
    const r = ((q[1][0] - q[0][0]) * (b - q[0][1]) - (q[1][1] - q[0][1]) * (a - q[0][0])) / all;
    if (s < 0 || r < 0 || s + r > 1) continue;
    best = Math.max(best, sign * (p[0][axis] + s * (p[1][axis] - p[0][axis]) + r * (p[2][axis] - p[0][axis])));
  }
  return sign * best;
}

/** Gaussian elimination for a small square system (a singular one gives zeros where it cannot say). */
export function solveSmall(A, B) {
  const n = B.length, M = A.map((row, i) => [...row, B[i]]);
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pivot][c])) pivot = r;
    [M[c], M[pivot]] = [M[pivot], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) continue;
    for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
  }
  return M.map((row, i) => Math.abs(row[i]) < 1e-12 ? 0 : row[n] / row[i]);
}

/** The convex hull of points [a, b], counter-clockwise. */
function hullOf(points) {
  const sorted = points.slice().sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const p of sorted) { while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (const p of sorted.reverse()) { while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * The windows of the cars whose scans have none to find, as they were once painted on in the game:
 * side windows [bottom, top, lower start, lower end, upper start, upper end] seen from the side, and the
 * screens [start, end, half width at start, at end, -, bow, top bow] seen from above, in thousandths of the
 * length from the nose, the floor and the middle (top bow: how far back the top edge's ends lie, so it
 * keeps to a frame that runs straight across while the roof falls away at its sides).
 */
const PROFILES = {
  'ferrari-f40': { ends: [[273, 451, 154, 113, 166, 43]] },
  'laferrari': { sides: [[149, 206, 390, 562, 458, 597]], ends: [[241, 438, 130, 101, 132, 67]] },
  'mclaren-f1-gtr': { sides: [[155, 235, 352, 603, 474, 553], [165, 211, 619, 725, 597, 625]], ends: [[205, 441, 147, 101, 144, 72]] },
  'gallardo-police': { sides: [[207, 251, 622, 737, 596, 626]], ends: [[181, 410, 171, 135, 150, 56]] },
  'fleetline-police': { sides: [[240, 312, 348, 505, 399, 504], [236, 309, 535, 742, 535, 649]], ends: [[311, 360, 127, 116, 237, 10, 18]] },
  'batmobile': { sides: [[126, 155, 450, 626, 491, 601]], ends: [[434, 614, 76, 71, 122, 42]] },
  'ferrari-diaboro': { ends: [[350, 491, 138, 106, 171, 29]] },
  'howler': { ends: [[211, 239, 91, 79, 197, 6], [398, 414, 75, 75, 201, 0]] },
};
function profileSeeds(name) {
  const { sides = [], ends = [] } = PROFILES[name] ?? {}, seeds = [];
  for (const [bottom, top, lowStart, lowEnd, highStart, highEnd] of sides)
    seeds.push({ look: 'side', fromFloor: true, points: [[lowStart, bottom], [lowEnd, bottom], [highEnd, top], [highStart, top]] });
  for (const [start, end, w0, w1, , bow, topBow = 0] of ends) {
    const points = [];
    for (let k = 0; k <= 6; k++) { const z = -w0 + 2 * w0 * k / 6; points.push([start + Math.max(bow, 0) * (z / w0) ** 2, z]); }
    for (let k = 0; k <= 6; k++) { const z = w1 - 2 * w1 * k / 6; points.push([end + (Math.min(bow, 0) + topBow) * (z / w1) ** 2, z]); }
    seeds.push({ look: 'top', points });
  }
  return seeds;
}
