// Clean window frames for scan-cars.mjs. A scan gives a pane two or three corners a side, each a little off.
// Here every side of a pane becomes one even curve through them, the corners become arcs, and the sheet
// metal is sewn anew to a trim that runs along that outline: body, bright strip or rubber, glass.
import earcut from 'earcut';
import * as THREE from 'three';
import { grid } from './fittedShell.mjs';
import { border, fit, loops } from './scanShell.mjs';

const sub = (a, b) => a.map((v, k) => v-b[k]);
const dot = (a, b) => a.reduce((s, v, k) => s+v*b[k], 0);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const unit = a => { const l = Math.hypot(...a) || 1; return a.map(v => v/l); };
const key = p => p.join();
const area = line => line.reduce((s, [x, y], i) => { const [u, v] = line[(i+1)%line.length]; return s+(x*v-u*y)/2; }, 0);
const inside = ([x, y], line) => line.reduce((odd, [a, b], i) => {
  const [c, d] = line[(i+1)%line.length];
  return (b > y) !== (d > y) && x < a+(y-b)*(c-a)/(d-b) ? !odd : odd;
}, false);
const crosses = (a, b, c, d) => {
  const s = (p, q, r) => (q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0]);
  return s(a,b,c)*s(a,b,d) < 0 && s(c,d,a)*s(c,d,b) < 0;
};
const touches = (t, line) => t.some(p => inside(p, line)) || line.some(p => inside(p, t))
  || t.some((p, i) => line.some((q, k) => crosses(p, t[(i+1)%3], q, line[(k+1)%line.length])));

/** How finely an outline is drawn: the longest step, how far a chord may cut a curve, steps in a corner. */
const DETAIL = { near: [34, 0.12, 5], mid: [70, 0.5, 3], far: [130, 1.4, 1] };

/** The line moved out by `d`, corner by corner. */
const offset = (line, d) => line.map((p, i) => {
  const a = line[(i+line.length-1)%line.length], b = line[(i+1)%line.length];
  const n = [a, b].map((q, k) => { const [x, y] = unit(k ? sub(q, p) : sub(p, q)); return [y, -x]; });
  const m = unit([n[0][0]+n[1][0], n[0][1]+n[1][1]]);
  return p.map((v, k) => v+m[k]*d/Math.max(0.5, dot(m, n[0])));
});

/**
 * Even curves through the scan's edge between `corners`, met by arcs of `radii`; counter-clockwise.
 * With `bows` (how far each side bulges) the corners are the drawing's own and the scan's edge is not asked.
 */
function outline(rim, corners, radii, level, even, bows) {
  const [step, sag, arc] = DETAIL[level], n = corners.length;
  const at = corners.map(c => rim.reduce((best, p, i) => Math.hypot(...sub(p, c)) < Math.hypot(...sub(rim[best], c)) ? i : best, 0));
  const sides = corners.map((_, i) => {
    if (bows) {
      const a = corners[i], b = corners[(i+1)%n], d = sub(b, a), [x, y] = unit(d);
      return t => [a[0]+d[0]*t+y*bows[i]*4*t*(1-t), a[1]+d[1]*t-x*bows[i]*4*t*(1-t)];
    }
    const a = rim[at[i]], b = rim[at[(i+1)%n]], along = unit(sub(b, a)), out = [along[1], -along[0]], length = Math.hypot(...sub(b, a));
    const run = [];
    for (let k = at[i]; ; k = (k+1)%rim.length) { run.push(rim[k]); if (k === at[(i+1)%n]) break; }
    // points of the rounded corners say nothing about the side
    const own = run.map(p => [dot(sub(p, a), along)/length, dot(sub(p, a), out)]).filter(([t]) => t*length > radii[i]*0.9 && (1-t)*length > radii[(i+1)%n]*0.9);
    const list = own.length > 1 ? own : [[0, 0], [1, 0]], bowed = own.length > 3;
    const symmetric = even && Math.abs(a[0]+b[0]) < 1;
    const terms = t => symmetric ? [1, (t-0.5)**2] : bowed ? [1, t, t*t] : [1, t];
    // weights by the stretch each point stands for
    const k = fit(list.map(([t, d], j) => ({ t: terms(t), v: d, w: (list[Math.min(j+1, list.length-1)][0]-list[Math.max(j-1, 0)][0])/2+0.02 })));
    return t => { const d = dot(terms(t), k); return a.map((v, j) => v+along[j]*t*length+out[j]*d); };
  });
  const dense = sides.map(f => Array.from({ length: 121 }, (_, i) => f(-0.1+1.2*i/120)));
  const meet = (p, q) => {
    let best = [Infinity];
    for (let i = 60; i < 121; i++) for (let j = 0; j < 61; j++) { const d = Math.hypot(...sub(p[i], q[j])); if (d < best[0]) best = [d, i, j]; }
    return best;
  };
  const ends = sides.map((_, i) => meet(dense[i], dense[(i+1)%n])), points = [];
  sides.forEach((f, i) => {
    let from = -0.1+1.2*ends[(i+n-1)%n][2]/120, to = -0.1+1.2*ends[i][1]/120;
    const length = Math.hypot(...sub(f(1), f(0))), turn = j => {
      const g = sides[j], h = sides[(j+1)%n], u = unit(sub(g(1), g(0.9))), v = unit(sub(h(0.1), h(0)));
      return radii[(j+1)%n]*Math.tan(Math.acos(Math.max(-1, Math.min(1, dot(u, v))))/2)/Math.hypot(...sub(g(1), g(0)));
    };
    const back = j => turn(j)*Math.hypot(...sub(sides[j](1), sides[j](0)))/length;
    from += Math.min(0.45, back((i+n-1)%n));
    to -= Math.min(0.45, back(i));
    const mid = f((from+to)/2), chord = f(from).map((v, k) => (v+f(to)[k])/2);
    const count = Math.max(1, Math.ceil(length*(to-from)/step), Math.ceil(Math.sqrt(Math.hypot(...sub(mid, chord))/sag)));
    for (let k = 0; k <= count; k++) points.push({ p: f(from+(to-from)*k/count), end: k === count ? i : -1, dir: k === count ? unit(sub(f(to), f(to-0.02))) : k ? null : unit(sub(f(from+0.02), f(from))) });
  });
  const line = [];
  points.forEach((a, i) => {
    line.push(a.p);
    if (a.end < 0) return;
    const b = points[(i+1)%points.length], turned = Math.acos(Math.max(-1, Math.min(1, dot(a.dir, b.dir))));
    const hand = 4/3*Math.tan(turned/4)*Math.hypot(...sub(b.p, a.p))/(2*Math.sin(turned/2) || 1);
    for (let k = 1; k < arc; k++) {
      const t = k/arc, s = 1-t;
      line.push(a.p.map((v, j) => s**3*v+3*s*s*t*(v+a.dir[j]*hand)+3*s*t*t*(b.p[j]-b.dir[j]*hand)+t**3*b.p[j]));
    }
  });
  return line.filter((p, i) => Math.hypot(...sub(p, line[(i+1)%line.length])) > 0.2);
}

/** Triangles between an outline and what lies in it, turned to the Delaunay ones: no long slivers over the bend of a sheet. */
function fill(points, holes) {
  const index = earcut(points.flatMap(p => p.slice(0, 2)), holes), tris = [];
  for (let i = 0; i < index.length; i += 3) {
    const t = index.slice(i, i+3);
    tris.push(area(t.map(v => points[v])) < 0 ? t.reverse() : t);
  }
  const side = (a, b, c) => (points[b][0]-points[a][0])*(points[c][1]-points[a][1])-(points[b][1]-points[a][1])*(points[c][0]-points[a][0]);
  for (let pass = 0, turned = true; turned && pass < 60; pass++) {
    turned = false;
    const edges = new Map();
    tris.forEach((t, f) => t.forEach((a, k) => edges.set(a+'|'+t[(k+1)%3], [f, t[(k+2)%3]])));
    const done = new Set();
    for (const [e, [f, c]] of edges) {
      const [a, b] = e.split('|').map(Number), other = edges.get(b+'|'+a);
      if (!other || done.has(f) || done.has(other[0])) continue;
      const [g, d] = other;
      if (side(c, a, d) <= 1e-6 || side(d, b, c) <= 1e-6) continue;
      const angle = (p, q, r) => Math.acos(Math.max(-1, Math.min(1, dot(unit(sub(points[q].slice(0,2), points[p].slice(0,2))), unit(sub(points[r].slice(0,2), points[p].slice(0,2)))))));
      if (angle(c, a, b)+angle(d, a, b) <= Math.PI+1e-6) continue;
      tris[f] = [c, a, d];
      tris[g] = [d, b, c];
      done.add(f).add(g);
      turned = true;
    }
  }
  return tris;
}

/**
 * Gives a pane its frame. `spec`: corners in order (rough places), radii, the trim's width and the rubber's
 * beside the glass, `swallow` how much of the scan's own frame beyond the trim goes, `sink` the least depth.
 */
export function frame(faces, pane, spec, level) {
  const list = pane.filter(t => t.length === 3), across = spec.corners.every(c => Math.abs(c[2]) < 1) || spec.even;
  let n = unit(list.reduce((s, [a, b, c]) => s.map((v, k) => v+cross(sub(b, a), sub(c, a))[k]), [0,0,0]));
  if (across) n = unit([n[0], n[1], 0]);
  if (spec.out && dot(n, spec.out) < 0) n = n.map(v => -v);
  // u runs along the pane, v up it, seen from outside
  const u = across ? unit(cross([0,1,0], n)) : unit(cross([0,1,0], n)), v = cross(n, u);
  const points = [...new Map(list.flat().map(p => [key(p), p])).values()], mid = [0,1,2].map(k => points.reduce((s, p) => s+p[k], 0)/points.length);
  if (across) mid[2] = 0;
  const flat = p => { const d = sub(p, mid); return [dot(d, u), dot(d, v), dot(d, n)]; };
  const back = (a, b, h) => grid(mid.map((m, k) => m+u[k]*a+v[k]*b+n[k]*h));
  const terms = across ? ([a, b]) => [1, b/100, b*b/1e4, a*a/1e4, a*a*b/1e6, a**4/1e8] : ([a, b]) => [1, a/100, b/100, a*a/1e4, a*b/1e4, b*b/1e4];
  const k = fit(points.map(p => { const f = flat(p); return { t: terms(f), v: f[2], w: 1 }; }));
  let k2 = k;
  const sheet = p => dot(terms(p), k2);

  let rim = loops(border(list)).map(l => l.map(flat)).sort((a, b) => Math.abs(area(b))-Math.abs(area(a)))[0];
  if (area(rim) < 0) rim.reverse();
  let corners = spec.corners.map(flat);
  let radii = [...spec.radii];
  let bows = spec.bows && [...spec.bows];
  if (area(corners) < 0) { corners.reverse(); radii.reverse(); if (bows) bows = [...bows.slice(0, -1).reverse(), bows.at(-1)]; }
  const drawn = detail => outline(rim.map(p => p.slice(0, 2)), corners.map(p => p.slice(0, 2)), radii, detail, spec.even, bows);
  const glassLine = drawn(level);
  const width = spec.trim+spec.rubber, outer = offset(glassLine, width), reach = offset(glassLine, width+(spec.swallow ?? 1.5));

  // the scan's own frame goes: every face from the old edge out that lies under the new one
  const plan = faces.map(t => t.map(flat)), byEdge = new Map(), edge = (a, b) => key(a) < key(b) ? key(a)+'|'+key(b) : key(b)+'|'+key(a);
  faces.forEach((t, f) => t.forEach((a, i) => { const e = edge(a, t[(i+1)%3]); byEdge.set(e, [...byEdge.get(e) ?? [], f]); }));
  const old = new Set(border(list).flat().map(key)), round = new Map(), gone = new Set();
  faces.forEach((t, f) => t.forEach(p => round.set(key(p), [...round.get(key(p)) ?? [], f])));
  const queue = [...old].flatMap(p => round.get(p) ?? []), bound = new Set(queue);
  // a pane that hangs in a slot of the roof: the roof's own edge is not joined to the pane's
  if (spec.loose) plan.forEach((t, f) => { if (Math.abs((t[0][2]+t[1][2]+t[2][2])/3-sheet(t[0])) < 14 && touches(t, reach)) { queue.push(f); bound.add(f); } });
  if (!queue.length) throw Error('the pane shares no corner with the body');
  const flood = () => {
    for (const f of queue) {
      if (gone.has(f) || !bound.has(f) && !touches(plan[f], reach)) continue;
      gone.add(f);
      faces[f].forEach((a, i) => queue.push(...byEdge.get(edge(a, faces[f][(i+1)%3]))));
    }
  };
  // the hole's edge must be one plain ring: where it meets itself in a corner, all round that corner goes too
  for (let pinched = true; pinched;) {
    flood();
    pinched = false;
    const starts = new Map();
    for (const [a] of border([...gone].map(f => faces[f]))) starts.set(key(a), (starts.get(key(a)) ?? 0)+1);
    for (const [p, count] of starts) if (count > 1) for (const f of round.get(p)) if (!gone.has(f)) { bound.add(f); queue.push(f); pinched = true; }
  }
  const removed = [...gone].map(f => faces[f]), ring = loops(border(removed)).sort((a, b) => Math.abs(area(b.map(flat)))-Math.abs(area(a.map(flat))))[0];
  const hole = ring.map(flat);
  if (area(hole) < 0) { ring.reverse(); hole.reverse(); }
  const stray = outer.filter(p => !inside(p, hole)).length;
  if (stray) throw Error(`${stray} corners of the frame lie outside its hole at ${mid.map(Math.round)}`);

  // the trim lies on the metal: its height is the old surface's, evened along the line
  const under = [...gone].map(f => plan[f]), beside = p => {
    let best = [Infinity, 0];
    hole.forEach((a, i) => {
      const b = hole[(i+1)%hole.length], d = sub(b, a), t = Math.max(0, Math.min(1, ((p[0]-a[0])*d[0]+(p[1]-a[1])*d[1])/(d[0]*d[0]+d[1]*d[1] || 1)));
      const far = Math.hypot(a[0]+d[0]*t-p[0], a[1]+d[1]*t-p[1]);
      if (far < best[0]) best = [far, a[2]+d[2]*t];
    });
    return best[1];
  };
  const metalAt = p => {
    let best = -Infinity;
    if (!spec.flush) for (const t of under) if (inside(p, t)) {
      const [a, b, c] = t, w = area(t), s = area([p, b, c])/w, r = area([a, p, c])/w;
      best = Math.max(best, s*a[2]+r*b[2]+(1-s-r)*c[2]);
    }
    return best === -Infinity ? beside(p) : best;
  };
  // the glass is one even sheet a little below the metal all round, whatever the scan's own did; from
  // every distance the same one, laid through the finest outline
  const fine = offset(drawn('near'), width), raw = fine.map(metalAt), stretch = fine.map((q, j) => Math.hypot(...sub(fine[(j+1)%fine.length], q)));
  k2 = fit(fine.map((p, i) => ({ t: terms(p), v: raw[i], w: stretch[i]+1 })));
  const spread = spec.spread ?? 16, high = outer.map(p => {
    let sum = 0, all = 0;
    fine.forEach((q, j) => { const d = Math.hypot(q[0]-p[0], q[1]-p[1]), w = Math.exp(-d*d/spread/spread)*(1+stretch[j]); sum += w*(raw[j]-sheet(q)); all += w; });
    return all > 1e-6 ? sum/all : 0;
  });
  const sink = Math.max(spec.sink ?? 3, 1.4-Math.min(...high)), depth = high.map(h => h+sink);
  const O = outer.map((p, i) => back(...p, sheet(p)+high[i]));
  const R = offset(glassLine, spec.rubber).map((p, i) => back(...p, sheet(p)-sink+depth[i]*0.72));
  const G = glassLine.map(p => back(...p, sheet(p)-sink));

  const all = [...hole, ...outer], corner = [...ring, ...O], n0 = ring.length;
  const sewn = fill(all, [n0]);
  const sum = sewn.reduce((s, t) => s+area(t.map(i => all[i])), 0), want = area(hole)-area(outer);
  if (Math.abs(sum-want) > 0.02*want+1) throw Error(`the metal round the frame at ${mid.map(Math.round)} folds: ${sum.toFixed(1)} of ${want.toFixed(1)}`);
  const wound = removed.reduce((s, t) => s+area(t.map(flat)), 0) > 0 ? 1 : -1, turn = t => wound > 0 ? t : [t[2], t[1], t[0]];
  const metal = sewn.map(t => turn(t.map(i => corner[i]))).filter(t => new Set(t.map(key)).size === 3);
  const glass = fill(glassLine, []).map(t => t.map(i => G[i]));

  // the strip is half round: its normals lean out at the metal and in at the rubber
  const out = glassLine.map((p, i) => { const q = outer[i], d = unit(sub(q, p)); return u.map((a, j) => a*d[0]+v[j]*d[1]); });
  const slope = p => { const e = 0.5, s = [(sheet([p[0]+e, p[1]])-sheet([p[0]-e, p[1]]))/2/e, (sheet([p[0], p[1]+e])-sheet([p[0], p[1]-e]))/2/e]; return unit(n.map((a, j) => a-u[j]*s[0]-v[j]*s[1])); };
  const strip = (A, B, normalA, normalB, color) => {
    const m = A.length, index = [];
    for (let i = 0; i < m; i++) { const j = (i+1)%m; index.push(i, j, m+j, i, m+j, m+i); }
    const lean = (i, t) => unit(slope(glassLine[i]).map((a, j) => a+out[i][j]*t));
    return new THREE.BufferGeometry()
      .setAttribute('position', new THREE.Float32BufferAttribute([...A, ...B].flat(), 3))
      .setAttribute('normal', new THREE.Float32BufferAttribute([...A.map((_, i) => lean(i, normalA)), ...B.map((_, i) => lean(i, normalB))].flat(), 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(Array(2*m).fill(color).flat(), 3)).setIndex(index);
  };
  // posts and quarter-light bars stand on the glass from edge to edge: [x at the foot, x at the head, width, bulge, colour]
  const posts = (spec.posts ?? []).flatMap(([foot, head, wide, bulge, color]) => {
    const sx = u[0] < 0 ? -1 : 1, steps = level === 'near' ? 6 : level === 'mid' ? 3 : 1;
    const at = x => { const p = flat([x, mid[1], mid[2]]); return p[0]; };
    const hits = x0 => { const v = []; glassLine.forEach((a, i) => { const b = glassLine[(i+1)%glassLine.length]; if ((a[0] > x0) !== (b[0] > x0)) v.push(a[1]+(x0-a[0])*(b[1]-a[1])/(b[0]-a[0])); }); return [Math.min(...v), Math.max(...v)]; };
    const rows = Array.from({ length: steps+1 }, (_, i) => {
      const t = i/steps, x = at(foot+(head-foot)*t)+sx*bulge*4*t*(1-t);
      return [x-wide/2, x+wide/2].map((q, e) => { const [a, b] = [hits(at(foot)+(e ? wide/2 : -wide/2))[0], hits(at(head)+(e ? wide/2 : -wide/2))[1]]; return [q, a-0.6+(b-a+1.2)*t]; });
    });
    const rise = Math.min(1.8, sink*0.6), P = [], N = [], I = [];
    for (const [a, b] of rows) for (const [q, h, lean] of [[a, -0.5, -1], [a, rise, -0.5], [b, rise, 0.5], [b, -0.5, 1]]) {
      P.push(...back(q[0], q[1], sheet(q)-sink+h));
      N.push(...unit(slope(q).map((v, j) => v+u[j]*lean)));
    }
    for (let i = 0; i < steps; i++) for (let j = 0; j < 3; j++) { const a = 4*i+j; I.push(a, a+1, a+5, a, a+5, a+4); }
    return new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(P, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(N, 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(Array(P.length/3).fill(color).flat(), 3)).setIndex(I);
  });
  // rivets along a flat flange
  const studs = [];
  if (spec.studs && level === 'near') {
    const line = offset(glassLine, spec.rubber+spec.trim*0.5), P = [], N = [], I = [];
    let left = spec.studs/2;
    line.forEach((a, i) => {
      const b = line[(i+1)%line.length], d = sub(b, a), l = Math.hypot(...d), t = unit(d), n2 = [t[1], -t[0]];
      const top = [i, (i+1)%line.length].map(j => high[j]*0.5+(depth[j]*0.72-sink)*0.5);
      for (; left < l; left += spec.studs) {
        const c = a.map((v, j) => v+d[j]*left/l), h = top[0]+(top[1]-top[0])*left/l+0.35, at = P.length/3;
        for (const [e, f] of [[-1.3,-1.3],[1.3,-1.3],[1.3,1.3],[-1.3,1.3]]) { const q = c.map((v, j) => v+t[j]*e+n2[j]*f); P.push(...back(...q, sheet(q)+h)); N.push(...slope(q)); }
        I.push(at, at+1, at+2, at, at+2, at+3);
      }
      left -= l;
    });
    studs.push(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(P, 3)).setAttribute('normal', new THREE.Float32BufferAttribute(N, 3))
      .setAttribute('color', new THREE.Float32BufferAttribute(Array(P.length/3).fill([0.55, 0.56, 0.58]).flat(), 3)).setIndex(I));
  }
  const dark = [0.012, 0.013, 0.015], bright = spec.color ?? dark;
  const trims = level === 'far' ? [strip(O, G, 0.5, -0.4, bright), ...posts] : [...posts, strip(O, R, spec.studs ? 0.1 : 0.8, spec.studs ? -0.1 : -0.7, bright), ...studs, strip(R, G, -0.9, -0.9, dark)];
  return { faces: [...faces.filter((_, f) => !gone.has(f)), ...metal], glass, trims, edge: [...O, ...G], normal: p => slope(flat(p)), removed: removed.length, count: O.length, high: [Math.min(...high), Math.max(...high)] };
}
