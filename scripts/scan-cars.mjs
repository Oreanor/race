// node scripts/scan-cars.mjs [gaz-24-militia gt40 supra-82 lada-niva]
// Builds the four cars from the clean scans in docs/models: the scan's wheels go, the body takes the
// proportions of its drawing (car-parts/scanShapes.mjs), its panels are evened between their creases, holes
// are closed along their own border, and the panes become glass that shares every corner with its frame.
// All places are in thousandths of the scan's length: x from the nose back, y up from the ground, z to the left.
import '../tests/register-game.mjs';
import { pathToFileURL } from 'node:url';

const { buildShell, glaze, grid } = await import('./car-parts/fittedShell.mjs');
const { border, even, facesOf, flip, loops, mirrored, readScan, region, sheetNormal, skin } = await import('./car-parts/scanShell.mjs');
const { shaper, shapes } = await import('./car-parts/scanShapes.mjs');
const { frame } = await import('./car-parts/scanFrames.mjs');
const { nivaNose } = await import('./car-parts/scanNose.mjs');
const { tails } = await import('./car-parts/scanTails.mjs');

const key = p => p.join();
const spans = (points, k) => [Math.min(...points.map(p => p[k])), Math.max(...points.map(p => p[k]))];
const facing = ([a, b, c]) => {
  const u = b.map((v, k) => v-a[k]), w = c.map((v, k) => v-a[k]);
  const n = [u[1]*w[2]-u[2]*w[1], u[2]*w[0]-u[0]*w[2], u[0]*w[1]-u[1]*w[0]], l = Math.hypot(...n) || 1;
  return n.map(v => v/l);
};
const near = (points, box) => box.every((side, k) => !side || (([lo, hi]) => Math.abs(lo-side[0]) < 6 && Math.abs(hi-side[1]) < 6)(spans(points, k)));

// The frames of the panes, by the pane's place in the file: left ones are given, right ones are their mirrors.
const across = (radii, ...corners) => ({ even: true, radii: [...radii, ...[...radii].reverse()],
  corners: [...corners, ...[...corners].reverse().map(([x, y, z]) => [x, y, -z])] });
const frames = (common, own, pairs) => Object.fromEntries(Object.entries({ ...own,
  ...Object.fromEntries(Object.entries(pairs).map(([left, right]) => [right, { ...own[left], right: true }])) }).map(([i, spec]) => [i, { ...common, ...spec }]));
const CHROME = [0.74, 0.76, 0.79], RUBBER = [0.020, 0.021, 0.024];

export const cars = {
  'gaz-24-militia': {
    source: 'docs/models/gaz24.glb', side: -1, crease: 48,
    // tyres and axle beams; the screen comes back in its own frame below
    drop: ({ low, high }) => (low[1] < 5 && high[1] < 140 && low[0] > 50) || (low[1] < 45 && high[1] < 75 && low[0] > 100 && high[0] < 780)
      || (low[0] > 270 && high[0] < 385 && low[2] < -150 && high[2] > 150)
      // the bars of the quarter lights: the frames bring their own
      || (high[0]-low[0] < 16 && high[1]-low[1] > 30 && low[1] > 200 && high[1] < 300 && Math.min(Math.abs(low[2]), Math.abs(high[2])) > 120)
      // the searchlight on the cowl
      || (low[0] > 273 && high[0] < 306 && low[2] > 130 && low[1] > 208),
    // the scan has no glass in the screen and the front doors: it is drawn over the frame's inner edge
    open: [{ box: [[283,379],[220,300]], pane: 0 }, { box: [[335,481],[209,293]], pane: 2 }],
    // the radiator grille is a part of its own in the first; the others are under the engine
    leave: [[[16,43],[131,190]]],
    // a torn sheet under the engine
    scrap: ([x, y, z]) => x > 124 && x < 264 && y < 67 && Math.abs(z) < 115,
    panes: [{ fold: 6, seeds: [[740,265,0]], pane: 1 }, { fold: 15, seeds: [[590,250,155]], pane: 3 }, { fold: 15, seeds: [[590,250,-155]], pane: 4 }],
    trim: 'chrome', frames: frames({ trim: 3.2, rubber: 1.6, color: CHROME, swallow: 5 }, {
      0: across([14, 14], [300,222,157], [375,290,127]),
      1: across([6, 16], [784,212,157], [709,296,131]),
      2: { corners: [[332,213,169],[480,213,168],[479,287,149],[392,285,150]], radii: [6,4,8,40], bows: [0,0,1.5,1], posts: [[416,421,2.6,0,CHROME]] },
      3: { corners: [[507,213.5,169],[675,213.5,169],[612,288,154],[508,289,152]], radii: [5,6,22,7], bows: [0,3,2,0], swallow: 9, posts: [[601,604,2.6,0,CHROME]] },
    }, { 2: 5, 3: 4 }),
    wheels: { face: 173, width: 43 },
  },
  'supra-82': {
    source: 'docs/models/supra82.glb', side: 1, crease: 46,
    // tyres; the strip over the hatch's hinge gives way to skin
    drop: ({ low, high }) => (low[1] < 5 && high[1] < 140) || (low[0] > 700 && high[0] < 731 && low[1] > 288)
      // the wipers lie half sunk in the cowl, on one side only
      || (low[0] > 305 && high[0] < 350 && low[1] > 180 && high[1] < 225 && high[2] < 20),
    leave: [[[541,669],[292,297]], [[741,808],[261,287]]],
    // a second sheet under the roof's edge
    scrap: ([x, y, z]) => (x > 703 && x < 703.75 || x > 728.7 && x < 729.1) && y > 290 && y < 295.8 && Math.abs(z) < 93.2,
    // the hatch glass runs straight down its sides
    tidy: ([x, y, z]) => {
      const w = Math.abs(z), line = 106+(x-742)*0.199, far = Math.abs(w-line);
      if (x < 742 || x > 918 || y < 215 || far > 18) return [x, y, z];
      const i = [742,808,857,894,918].findIndex(v => x <= v) || 1, at = [742,808,857,894,918], off = [0,6,-5,-4,0], t = (x-at[i-1])/(at[i]-at[i-1]);
      return [x, y, Math.sign(z)*(w+(off[i-1]+(off[i]-off[i-1])*t)*(1-Math.max(0, far-7)/11))];
    },
    panes: [{ fold: 12, seeds: [[415,245,0]], pane: 0 }, { fold: 5, seeds: [[800,268,0],[800,262,105],[800,262,-105]], pane: 1 },
      { fold: 12, seeds: [[520,240,150]], pane: 2 }, { fold: 12, seeds: [[520,240,-150]], pane: 3 }, { fold: 12, seeds: [[610,295,0]], pane: 4 }],
    frames: frames({ trim: 4.2, rubber: 1, color: RUBBER, swallow: 2 }, {
      0: across([12, 5], [350,188,141], [487,260,113]),
      1: { ...across([5, 6], [736,261,98], [911,199,131]), swallow: 5 },
      2: { corners: [[398,180.5,161],[798,193.5,152],[690,259,115],[512,262,115],[391,196,155]], radii: [4,8,14,14,4], bows: [0,2.5,0,0,0], swallow: 15, posts: [[637,634,24,-2,RUBBER]] },
      4: { even: true, corners: [[542,275,100],[663,272,100],[663,272,-100],[542,275,-100]], radii: [7,7,7,7], bows: [0,1,0,1.5], swallow: 9, flush: true, loose: true },
    }, { 2: 3 }),
    wheels: { face: 173, width: 46 },
  },
  'lada-niva': {
    source: 'docs/models/niva.glb', side: 1, crease: 34, nose: nivaNose,
    // the grille's back comes out in front of its face at the lamps, and is never seen
    blind: ({ low, high, triangles }) => triangles.size === 156 && high[0] < 100,
    // tyres, springs, axles and the frame under the floor; mudflaps, hooks and plates stay
    drop: ({ low, high, triangles }) => (triangles.size > 500 && triangles.size < 700) ||
      triangles.size === 84 || (triangles.size === 28 && high[0] < 70) || (high[1] < 165 && low[0] > 70 && high[0] < 890 && !(low[0] > 315 && high[0] < 330)),
    panes: [{ fold: 20, seeds: [[373,350,0]], pane: 0 }, { fold: 20, seeds: [[910,350,0]], pane: 1 },
      { fold: 20, seeds: [[500,340,178]], pane: 2 }, { fold: 20, seeds: [[500,340,-178]], pane: 3 },
      { fold: 20, seeds: [[740,340,175]], pane: 4 }, { fold: 20, seeds: [[740,340,-175]], pane: 5 }],
    trim: 'chrome', frames: frames({ trim: 2.8, rubber: 2.6, color: CHROME }, {
      0: across([8, 14], [336,311,177], [429,424,163]),
      1: across([10, 12], [951,297,139], [896,396,130]),
      2: { corners: [[386,302,192],[611,302,192],[610,415,179],[467,412,181]], radii: [12,6,7,18], bows: [0,0,1.5,0] },
      4: { corners: [[640,302,191],[865,301,189],[832,402,176],[640,414,178]], radii: [7,14,24,7], bows: [0,7,4,0] },
    }, { 2: 3, 4: 5 }),
    wheels: { face: 214, width: 52 },
  },
  gt40: {
    source: 'docs/models/ford_gt40.glb', side: 1, crease: 40,
    drop: ({ low, high }) => low[1] < 5 && high[1] < 160,
    panes: [{ fold: 20, seeds: [[745,198,0]], pane: 1 }],
    // the skin runs on over its screen and doors: the outlines are its picture's
    cuts: [
      [([,y]) => y-150, ([x,,z]) => x-297-9.33e-4*z*z-1.266e-7*z**4, ([x,,z]) => 403.3+0.0024*z*z-x,
        ([x,,z]) => 120-0.364*(x-373)-Math.abs(z), ([,,z]) => 131-Math.abs(z)],
      ...[1,-1].map(s => [([,,z]) => s*z-90, ([x,y]) => y-166.5+0.03*(x-400), ([x]) => 559-x, ([,y]) => 206-y, ([x,y]) => 158+0.603*(x-405)-y]),
    ],
    cutPanes: [0, 2, 3],
    frames: frames({ trim: 8, rubber: 0.8, color: RUBBER, studs: 13, sink: 1.6 }, {
      0: across([16, 6], [345,165,131], [424,205,99]),
      1: across([8, 8], [636,217,50], [829,190,60]),
      2: { corners: [[416,165.5,140],[559,161.5,141],[561,206,112],[486,206,112]], radii: [5,5,6,8], bows: [0,0,1,0] },
    }, { 2: 3 }),
    wheels: { face: 200, width: 60 },
  },
};

/** The car's faces and panes in its drawing's proportions, before any level is simplified. */
export function shell(name, { smooth = true, shape = true, log = true, level = 'near', framed = true } = {}) {
  const car = cars[name], body = readScan(car.source);
  const pieces = body.pieces().sort((a, b) => b.triangles.size-a.triangles.size), [main, ...others] = pieces;
  let faces = mirrored(facesOf(body, main.triangles), car.side);
  const parts = others.filter(piece => !car.drop(piece)).map(piece => {
    const list = facesOf(body, piece.triangles);
    return car.blind?.(piece) ? list.filter(t => facing(t)[0] < 0.5) : list;
  }), glass = [];
  const add = (pane, list) => { glass[pane] = [...glass[pane] ?? [], ...list]; };

  // panes first: a slit between the glass and its frame is closed with bodywork, not with more glass
  if (car.tidy) faces = faces.map(t => t.map(p => grid(car.tidy(p))));
  if (car.scrap) faces = faces.filter(t => !t.every(car.scrap));
  const holes = loops(border(faces)), gone = new Set();
  for (const { fold, seeds, pane } of car.panes) {
    const found = new Set(seeds.flatMap(seed => [...region(faces, seed, fold)]));
    if (found.size < 6 || found.size > 260) throw Error(`${name}: pane ${pane} of ${found.size} faces`);
    add(pane, [...found].map(i => faces[i]));
    for (const i of found) gone.add(i);
  }
  faces = faces.filter((_, i) => !gone.has(i));
  for (const { box, pane } of car.open ?? []) for (const loop of holes.filter(l => near(l, box))) {
    add(loop.every(p => p[2] < 0) ? `r${pane}` : pane, skin(loop));
    loop.used = true;
  }
  for (const loop of holes) {
    if (loop.used || (car.leave ?? []).some(box => near(loop, box))) continue;
    if (log) console.log('  closed', loop.length, 'corners at', [0,1,2].map(k => spans(loop, k).map(Math.round).join('..')).join(' '));
    faces.push(...skin(loop));
  }
  if (car.cuts) {
    const cut = glaze(faces, car.cuts);
    faces = cut.shell;
    cut.glass.forEach((list, i) => add(car.cutPanes[i], list));
  }
  // a pane may have slits of its own where its triangles did not meet
  let panes = Object.values(glass).map(list => {
    const edge = loops(border(list)).sort((a, b) => b.length-a.length);
    return [...list, ...edge.slice(1).filter(l => l.length < 8).flatMap(skin)];
  });

  const drawn = shape ? shaper(name) : p => p, tail = shape ? tails[name] : {};
  const at = tail.move ? p => tail.move(drawn(p)) : drawn, move = list => list.map(t => t.map(p => grid(at(p)))).filter(t => new Set(t.map(key)).size === 3);
  faces = move(faces);
  panes = panes.map(move);
  const built = tail.rebuild?.(faces) ?? { faces, parts: [] };
  faces = shape && car.nose ? car.nose(built.faces) : built.faces;
  const rim = new Set(panes.flatMap(list => border(list).flat().map(key)));
  if (smooth) faces = even(faces, p => rim.has(key(p)));
  // clean frames over the scan's own; the right side is the left one's mirror
  const trims = [], slopes = [];
  for (const [i, spec] of Object.entries(framed ? car.frames ?? {} : {})) {
    const turned = spec.right ? flip : list => list, made = frame(turned(faces), turned(panes[i]), spec, level);
    faces = turned(made.faces);
    panes[i] = turned(made.glass);
    const over = spec.right ? ([x, y, z]) => [x, y, -z || 0] : p => p;
    for (const p of made.edge) rim.add(key(over(p)));
    slopes[i] = p => over(made.normal(over(p)));
    if (spec.right) for (const g of made.trims) g.scale(1, 1, -1).index.array.reverse();
    trims.push(...made.trims);
    if (log) console.log(`  frame ${i}: ${made.removed} faces of the scan's gone, ${made.count} corners, metal ${made.high.map(v => v.toFixed(1)).join('..')} over the glass`);
  }
  // fittings by their size: from afar the small ones only cost triangles
  const fittings = [built.parts, ...parts.map(move)].map(list => ({ list, size: list.length && Math.hypot(...[0,1,2].map(k => { const [lo, hi] = spans(list.flat(), k); return hi-lo; })) }));
  const all = least => [...faces, ...fittings.filter(part => part.size >= least).flatMap(part => part.list)];
  return { faces: all(0), panes, rim, all, trims, slopes };
}

export async function build(name) {
  const car = cars[name], levels = Object.fromEntries(['near', 'mid', 'far'].map(level => [level, shell(name, { level, log: level === 'near' })]));
  const slopes = levels.near.panes.map((list, i) => {
    const wide = spans(list.flat(), 2), side = wide[0] > 0 || wide[1] < 0;
    return levels.near.slopes[i] ?? sheetNormal(list, side ? 2 : 1);
  });
  await buildShell({
    name, source: car.source, faces: level => levels[level].all({ near: 0, mid: 20, far: 45 }[level]), whole: true, crease: car.crease,
    panes: (half, level) => ({ shell: half, glass: levels[level].panes }),
    glassNormal: (id, ...p) => slopes[id](p),
    preserve: p => Object.values(levels).some(({ rim }) => rim.has(key(p))),
    trims: level => ({ [car.trim ?? 'matte']: levels[level].trims }),
    tiers: [['near', Infinity, 0], ['mid', 2700, 4], ['far', 1300, 9]],
    extras: { fittedCabin: 1 },
    wheelMounts: shapes[name].arches.flatMap(([,,, x, , , r]) => [1,-1].map(side => ({
      x, y: r, r, side, face: car.wheels.face*side, width: car.wheels.width, margin: 0.05, depth: 1.15,
    }))),
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = process.argv.slice(2);
  for (const name of names.length ? names : Object.keys(cars)) {
    console.log(name);
    await build(name);
  }
}
