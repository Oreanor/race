// The tails of scan-cars.mjs, where the scans are weakest: rebuilt after their drawings (docs/refs).
// Everything is in thousandths of the car's length, already in the drawing's proportions.
import * as THREE from 'three';
import { bridge, glaze, grid, mix } from './fittedShell.mjs';
import { border, fit, flip, loops } from './scanShell.mjs';

const smooth = (a, b, v) => { const t = Math.max(0, Math.min(1, (v-a)/(b-a))); return t*t*(3-2*t); };
/** Straight runs through [at, value] pairs, going on with the end slopes outside them. */
const knots = pairs => v => {
  let i = 1;
  while (i < pairs.length-1 && v > pairs[i][0]) i++;
  const [a, A] = pairs[i-1], [b, B] = pairs[i];
  return A+(B-A)*(v-a)/(b-a);
};
const whole = faces => faces.map(t => t.map(grid)).filter(t => new Set(t.map(p => p.join())).size === 3);
const normal = ([a, b, c]) => new THREE.Vector3(...b).sub(new THREE.Vector3(...a)).cross(new THREE.Vector3(...c).sub(new THREE.Vector3(...a)));
/** The faces, each turned to look along `out`. */
const looking = (faces, out) => faces.map(t => normal(t).dot(new THREE.Vector3(...(typeof out === 'function' ? out(t) : out))) < 0 ? [t[2], t[1], t[0]] : t);

/** Lays the corners that `inside(p)` picks (0..1) onto one curved sheet x = f(y, z) through them all. */
function press(faces, inside) {
  const terms = ([, y, z]) => { const a = (y-200)/50, b = z/100; return [1, a, a*a, b*b, a*b*b, b**4]; };
  const points = [...new Map(faces.flat().filter(p => inside(p) > 0).map(p => [p.join(), p])).values()];
  let weights = points.map(() => 1), k;
  for (let pass = 0; pass < 6; pass++) {
    k = fit(points.map((p, i) => ({ t: terms(p), v: p[0], w: weights[i]*inside(p) })));
    weights = points.map(p => 1/(1+(p[0]-terms(p).reduce((s, v, i) => s+v*k[i], 0))**2));
  }
  return whole(faces.map(t => t.map(p => { const w = inside(p); return w > 0 ? [p[0]+(terms(p).reduce((s, v, i) => s+v*k[i], 0)-p[0])*w, p[1], p[2]] : p; })));
}

/** Stands the skin inside `planes` out by `push`, with walls along its edge: a lamp of the body's own shape. */
function emboss(faces, planes, push) {
  const { shell, glass: [inside] } = glaze(faces, [planes]);
  if (!inside.length) throw Error('nothing to emboss');
  const out = p => p.map((v, k) => v+push[k]);
  const walls = border(inside).flatMap(([a, b]) => [[a, b, out(b)], [a, out(b), out(a)]]);
  return whole([...shell, ...walls, ...inside.map(t => t.map(out))]);
}

/** A solid bar: the outline (x, y) at every z of `stations`, closed at its ends. `bend(x, y, z)` curves it. */
function bar(outline, stations, bend = (...p) => p) {
  const rings = stations.map(z => outline.map(([x, y]) => bend(x, y, z))), faces = [];
  for (let i = 1; i < rings.length; i++) outline.forEach((_, k) => {
    const n = (k+1)%outline.length, a = rings[i-1][k], b = rings[i-1][n], c = rings[i][n], d = rings[i][k];
    faces.push([a, b, c], [a, c, d]);
  });
  const caps = THREE.ShapeUtils.triangulateShape(outline.map(p => new THREE.Vector2(...p)), []);
  for (const t of caps) faces.push(t.map(i => rings[0][i]), t.map(i => rings.at(-1)[i]));
  const mid = [0,1,2].map(k => rings.flat().reduce((s, p) => s+p[k], 0)/rings.flat().length);
  const centre = z => { const near = rings.reduce((s, r) => Math.abs(r[0][2]-z) < Math.abs(s[0][2]-z) ? r : s); return [0,1].map(k => near.reduce((s, p) => s+p[k], 0)/near.length); };
  return whole(looking(faces, t => {
    const c = [0,1,2].map(k => (t[0][k]+t[1][k]+t[2][k])/3), n = normal(t).normalize();
    return Math.abs(n.z) > 0.9 ? [0, 0, c[2]-mid[2]] : [c[0]-centre(c[2])[0], c[1]-centre(c[2])[1], 0];
  }));
}

/** Rings about the axis `x` through (y, z): [radius, x] pairs from the rim in; a last radius of 0 closes it. */
function turned(y, z, profile, sides = 12) {
  const ring = ([r, x]) => Array.from({ length: sides }, (_, i) => {
    const a = 2*Math.PI*(i+0.5)/sides;
    return [x, y+r*Math.cos(a), z+r*Math.sin(a)];
  });
  const rings = profile.map(ring), faces = [];
  for (let i = 1; i < rings.length; i++) for (let k = 0; k < sides; k++) {
    const n = (k+1)%sides, [a, b, c, d] = [rings[i-1][k], rings[i-1][n], rings[i][n], rings[i][k]];
    // in the order of the profile its left side is the outside
    faces.push([a, b, c], [a, c, d]);
  }
  return whole(faces);
}

/** The GT40's tail: a flat panel under the lip with four round lamps, two pipes and the open engine bay. */
function gtTail(faces) {
  const TOP = 146, FRONT = 893, plane = y => 950+(y-50)*0.36;
  // the lip's ends flick out over a hollow in the scan; the wing runs straight back to them
  faces = faces.map(t => t.map(([x, y, z]) => {
    const w = (1-smooth(150, 162, y))*smooth(895, 920, x)*smooth(176, 190, Math.abs(z)), to = 211-(x-FRONT)*0.09;
    return grid([x, y, Math.sign(z)*(Math.abs(z)+(to-Math.abs(z))*w)]);
  }));
  const { shell, glass: [old] } = glaze(faces, [[([x]) => x-FRONT, ([, y]) => TOP-y]]);
  if (!old.length) throw Error('no tail to replace');
  const edge = loops(border(shell).filter(([a, b]) => [a, b].every(p => p[0] > FRONT-0.1 && p[1] < TOP+0.1)))
    .sort((a, b) => b.length-a.length)[0];
  // half the edge: from the floor's middle up the front cut, back under the wing and in across the lip
  const at = edge.findIndex(p => p[2] === 0 && p[1] < 80);
  let half = [...edge.slice(at), ...edge.slice(0, at)];
  if (half[1][2] < 0) half = [half[0], ...half.slice(1).reverse()];
  half = half.slice(0, half.findIndex((p, i) => i && p[2] === 0)+1);
  const top = half.findIndex(p => p[1] > TOP-0.05 && p[0] < FRONT+0.1);
  let corner = half.findIndex((p, i) => i > top && p[0] > plane(TOP)-6 && p[2] < half[top][2]-4);
  if (corner < 0) corner = half.length-2;
  const front = half.slice(0, top+1).reverse(), wing = half.slice(top, corner+1), lip = half.slice(corner);

  const rounded = (inset, count) => {
    // from the corner under the lip down the side and in along the floor
    const side = wing.at(-1)[2]-inset, r = 26-inset, low = 49+inset, high = TOP-inset, points = [];
    const runs = [high-low-r, r*Math.PI/2, side-r], total = runs.reduce((s, v) => s+v, 0);
    for (let i = 0; i <= count; i++) {
      let s = total*i/count;
      if (s <= runs[0]) points.push([high-s, side]);
      else if ((s -= runs[0]) <= runs[1]) { const a = s/r; points.push([low+r-r*Math.sin(a), side-r+r*Math.cos(a)]); }
      else points.push([low, Math.max(0, side-r-(s-runs[1]))]);
    }
    points.at(-1)[1] = 0;
    return points;
  };
  const along = (line, t) => {
    const l = [0];
    for (let i = 1; i < line.length; i++) l.push(l[i-1]+Math.hypot(...line[i].map((v, k) => v-line[i-1][k])));
    let i = 1;
    while (i < line.length-1 && l[i] < t*l.at(-1)) i++;
    return mix(line[i-1], line[i], (t*l.at(-1)-l[i-1])/(l[i]-l[i-1] || 1));
  };
  const rim = rounded(0, 22).map(([y, z]) => [plane(y), y, z]);
  rim[0] = wing.at(-1);
  const floor = [front.at(-1), rim.at(-1)];
  const coons = (u, t) => {
    const a = along(front, t), b = along(rim, t), c = along(wing, u), d = along(floor, u);
    const corners = [[front[0], front.at(-1)], [rim[0], rim.at(-1)]];
    return a.map((_, k) => (1-u)*a[k]+u*b[k]+(1-t)*c[k]+t*d[k]
      -(1-u)*(1-t)*corners[0][0][k]-(1-u)*t*corners[0][1][k]-u*(1-t)*corners[1][0][k]-u*t*corners[1][1][k]);
  };
  const rows = rim.map((_, i) => i/22), us = [0.1, 0.3, 0.55, 0.8, 1], sides = [];
  const cell = (u, i) => u === 1 ? rim[i] : coons(u, rows[i]);
  for (let c = 1; c < us.length; c++) for (let i = 2; i < rows.length; i++) {
    const [a, b, d, e] = [cell(us[c-1], i-1), cell(us[c], i-1), cell(us[c], i), cell(us[c-1], i)];
    sides.push([a, b, d], [a, d, e]);
  }
  bridge(sides, [...front].reverse().concat(wing.slice(1)), [...rows.map((_, i) => cell(us[0], i)).slice(1).reverse(), ...us.slice(1).map(u => cell(u, 1)), rim[0]]);
  const quarter = whole(looking(sides, t => { const c = t.reduce((s, p) => s+p[2]/3, 0), y = t.reduce((s, p) => s+p[1]/3, 0); return [0, (y-95)/60, c/150]; }));

  // the panel: a crisp rim, a step in, and the flat back with its openings
  const outer = [...[...lip].reverse(), ...rim.slice(1)], back = [];
  const ring = (inset, dx) => {
    const line = rounded(inset, 22).map(([y, z]) => [plane(y)+dx, y, z]), high = line[0];
    return [...Array.from({ length: 8 }, (_, i) => [high[0], high[1], high[2]*i/8]), ...line];
  };
  const one = ring(5, 0), two = ring(8, -3);
  bridge(back, outer, one);
  bridge(back, one, two);
  const rear = whole(looking(back, [1, 0, 0])), panel = [];
  const outline = [...two, ...[...two].reverse().filter(p => p[2]).map(([x, y, z]) => [x, y, -z])];
  const holes = [[38, 100, 24], [-35, 35, 5]].map(([z0, z1, deep]) => ({ deep, line: [[61,z0],[61,z1],[128,z1],[128,z0]] }));
  const flat = list => list.map(p => new THREE.Vector2(p[2], p[1]));
  const cuts = holes.map(({ line }) => line.map(([y, z]) => [plane(y)-3, y, z])), points = [...outline, ...cuts.flat()];
  for (const t of THREE.ShapeUtils.triangulateShape(flat(outline), cuts.map(flat))) panel.push(t.map(i => points[i]));
  const bays = holes.flatMap(({ deep }, h) => {
    const near = cuts[h], far = near.map(([x, y, z]) => [x-deep, y, z]), mid = [0,1,2].map(k => near.reduce((s, p) => s+p[k]/4, 0));
    const walls = near.flatMap((a, i) => { const n = (i+1)%4; return [[a, near[n], far[n]], [a, far[n], far[i]]]; });
    return [...looking(walls, t => [0, ...[1,2].map(k => mid[k]-(t[0][k]+t[1][k]+t[2][k])/3)]), ...looking([[far[0],far[1],far[2]],[far[0],far[2],far[3]]], [1,0,0])];
  });
  const lamps = [1,-1].flatMap(s => [119, 86].flatMap(y => {
    const x = plane(y)-3;
    return turned(y, 150*s, [[14,x-4],[14,x+5],[11.5,x+5.6],[11,x+4],[0,x+5.4]], 14);
  }));
  const pipes = [20, -20].flatMap(z => turned(83, z, [[8,plane(83)-10],[8,plane(83)+9],[6.4,plane(83)+9],[6.4,plane(83)-6],[0,plane(83)-6]], 12));
  return { faces: [...shell, ...quarter, ...flip(quarter), ...rear, ...flip(rear), ...whole(looking(panel, [1,0,0])), ...whole(bays)], parts: [...lamps, ...pipes] };
}

/** The Niva's back door: the scan's glass is a seventh too wide and sits high, its lamp panel is too tall. */
const door = knots([[140,980],[170,981],[258,982],[285,969],[300,958],[310,951],[410,888],[424,876],[440,840]]);
const doorHeight = knots([[140,140],[150,148],[180,157],[258,213],[284,270],[310,296],[410,399],[430,430]]);
const glassWidth = knots([[0,0],[164,143],[181,179],[190,190],[220,220]]), panelWidth = knots([[0,0],[172,182],[192,195],[200,201],[205,205],[230,230]]);
const nivaTail = ([x, y, z]) => {
  const w = Math.abs(z);
  if (y < 141 || y > 430 || x < door(y)-34) return [x, y, z];
  const on = smooth(door(y)-34, door(y)-14, x)*(1-smooth(178, 198, w)), to = y+(doorHeight(y)-y)*on;
  const wide = panelWidth(w)+(glassWidth(w)-panelWidth(w))*smooth(262, 300, y), k = smooth(door(y)-34, door(y)-14, x);
  return [x+(door(to)-door(y))*(on ? 1 : 0), to, Math.sign(z)*(w+(wide-w)*k)];
};

export const tails = {
  'gt40': { rebuild: gtTail },
  'lada-niva': {
    move: nivaTail,
    // the door is torn between its glass and its lamps
    rebuild: faces => ({ faces: [1,-1].reduce((list, s) => emboss(list,
      [([x]) => x-950, ([,y]) => y-164, ([,y]) => 208-y, ([,,z]) => s*z-90, ([,,z]) => 174-s*z], [3,0,0]),
      press(faces, ([x, y, z]) => x > 945 && y > 215 && y < 276 && Math.abs(z) < 160 ? 1-smooth(140, 160, Math.abs(z)) : 0)), parts: [] }),
  },
  'supra-82': {
    rebuild: (faces) => {
      // the drawing's spoiler stands on three posts over the glass, and a visor shades the glass from the roof
      const bow = (x, y, z) => [x-6*(z/132)**2, y-3*(z/132)**2, z];
      const blade = bar([[899,211.5],[928,216],[956,218.5],[954,214],[928,211.5]], [-132,-88,-44,0,44,88,132], bow);
      const post = [[902,209],[930,214],[954,216.5],[950,190],[936,189]];
      const posts = [[-132,-121],[-4.5,4.5],[121,132]].flatMap(ends => bar(post, ends, bow));
      const visor = bar([[731,265],[755,268],[781,268],[780,265.5],[755,264.5]], [-104,-52,0,52,104], (x, y, z) => [x-4*(z/104)**2, y-6*(z/104)**2, z]);
      const cheeks = [[-104,-101],[101,104]].flatMap(ends => bar([[731,257],[755,261.5],[780,261.5],[774,238],[752,246]], ends));
      return { faces, parts: [...blade, ...posts, ...visor, ...cheeks] };
    },
  },
  'gaz-24-militia': {
    rebuild: faces => ({ faces: [1,-1].reduce((list, s) => emboss(list,
      [([x]) => x-974, ([,y]) => y-129, ([,y]) => 184-y, ([,,z]) => s*z-146, ([,,z]) => 171-s*z], [2.5,0,0]), faces), parts: [] }),
  },
};
