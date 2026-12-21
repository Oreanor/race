// Final fit in thousandths of body length, after simplification. The constraint on
// each triangle is a plane through its centre. Solve for shared positions, keeping
// the several shading normals of a crease separate.
import { Vector3 } from 'three';
import { inFireLadders } from '../car-body-fixes.mjs';
import { lampsOf } from './roundLamps.mjs';

const sub = (a, b) => new Vector3().subVectors(a, b);
const clamp = x => Math.max(0, Math.min(1, x));
const ease = x => clamp(x) ** 2 * (3 - 2 * clamp(x));

// Measured half-width, rise, optional superellipse exponent and offset from the axle.
// Skirts are shallow. Leave solid spats, open wheels and already circular, built
// mudguards alone.
const arches = {
  'audi-quattro-87': [[82, 79], [82, 81]],
  batmobile: [[60, 60], [68, 70]],
  'bmw-m3-e30': [[84, 79], [82, 79]],
  'cadillac-ambulance': [[68, 50, 2.8]],
  'chevy-taxi': [[91, 85, 2, 4], [79, 49, 3.6]],
  'datsun-280zx-turbo': [[81, 75], [82, 80]],
  'family-car': [[83, 51, 4.5], [81, 51, 4.5]],
  'ferrari-diaboro': [[89, 96], [87, 95]],
  'ferrari-f40': [[83, 82], [88, 82, 2, -3]],
  'fleetline-police': [[80, 78], [78, 17, 4.2]],
  'ford-32-tudor': [[113, 102]],
  'gallardo-police': [[99, 100], [91, 92, 2, 3]],
  'gaz-24-militia': [[90, 82, 2, 4], [81, 72]],
  'golf-mk2': [[87, 85], [90, 85, 2, 4]],
  gt40: [[86, 77], [92, 82]],
  howler: [[59, 26, 4], [66, 65]],
  'lada-niva': [[116, 126], [114, 130, 2, 5]],
  laferrari: [[82, 76], [85, 81]],
  'mclaren-f1-gtr': [[88, 81], [93, 92]],
  'mustang-2018': [[85, 81], [87, 82]],
  'mustang-65': [[81, 76, 2, 3], [93, 84]],
  optimus: [[100, 95]],
  'supra-82': [[83, 82], [81, 77]],
  'vw-bug': [[106, 110, 2, -5], [111, 119]],
  'vw-passat-b3': [[85, 84, 2, -2], [84, 82]],
};

// Trace the inner edge of the lip in radial cross sections. Move the whole
// thickness together and fade out into the surrounding metal and wheel well.
function arch(vertices, faces, wheel, [rx, ry, power = 2, offset = 0], name) {
  const { x, y, face, width } = wheel, side = Math.sign(face);
  const inward = name === 'vw-bug' ? 82 : ry < rx * 0.8 ? -2 : Math.max(16, 0.68 * width);
  const local = p => [p.x - x - offset, p.y - y, (face - p.z) * side];
  const edges = [];
  for (const { points } of faces) {
    const tri = points.map(v => local(v.p));
    if (tri.every(([u, v, d]) => Math.abs(u) > rx + 23 || v > ry + 23 || d > inward)) continue;
    tri.forEach((a, i) => edges.push([a, tri[(i + 1) % 3]]));
  }
  const sample = (c, s, target) => {
    let radius = Infinity;
    for (const [[u, v, d], [a, b, e]] of edges) {
      const start = c * v - s * u, end = c * b - s * a;
      if (start * end > 0 || start === end) continue;
      const t = start / (start - end);
      if (d + t * (e - d) > inward) continue;
      const r = (u + t * (a - u)) * c + (v + t * (b - v)) * s;
      if (r > target - 14 && r < radius) radius = r;
    }
    return radius;
  };
  for (const vertex of vertices) {
    const [u, v, depth] = local(vertex.p);
    if (depth > inward + 24 || Math.abs(u) > rx + 33 || v > ry + 33 || v < -24) continue;
    const r = Math.hypot(u, v);
    if (!r) continue;
    const c = u / r, s = v / r;
    const target = (Math.abs(c / rx) ** power + (Math.max(0, s) / ry) ** power) ** (-1 / power);
    if (Math.abs(r - target) > 30) continue;
    const edge = sample(c, s, target);
    if (Math.abs(edge - target) > 13) continue;
    const weight = ease((24 + v) / 24) * ease((inward + 24 - depth) / 24) * ease((28 - Math.abs(r - edge)) / 25);
    const shift = Math.min(5, Math.max(-5, target - edge)) * weight * 0.94;
    vertex.next.addScaledVector(new Vector3(c, s, 0), shift);
    vertex.lip = weight;
  }
}

function area([a, b, c], key) {
  return sub(b[key], a[key]).cross(sub(c[key], a[key]));
}

// Retain the winding and a positive projected area even on the long, narrow
// triangles beside a trim strip. Recheck neighbours when limiting a step.
function accept(vertices, faces) {
  for (const v of vertices) {
    if (v.fixed) v.next.copy(v.p);
    v.next.clamp(v.min, v.max);
  }
  for (let pass = 0; ; pass++) {
    let bad = false;
    for (const f of faces) {
      if (area(f.points, 'next').dot(f.original) >= 0.24 * f.original.lengthSq()) continue;
      for (const v of f.points) v.next.lerp(v.p, pass < 7 ? 0.55 : 1);
      bad = true;
    }
    if (!bad) break;
  }
  for (const v of vertices) v.p.copy(v.next);
}

// Nearby triangles with similar tangent planes vote for the panel's slope.
// The distance to the plane rejects parallel surfaces on separate levels.
// Area weights stop narrow slivers from pulling a whole door out of line.
function slopes(faces) {
  const bins = new Map(), cell = 63;
  const key = (x, y, z) => x * 65536 + y * 256 + z;
  for (const f of faces) {
    const [a, b, c] = f.points;
    f.center = a.p.clone().add(b.p).add(c.p).multiplyScalar(1 / 3);
    f.n = area(f.points, 'p').normalize();
    f.bin = f.center.clone().divideScalar(cell).floor();
    const id = key(f.bin.x, f.bin.y, f.bin.z);
    if (!bins.has(id)) bins.set(id, []);
    bins.get(id).push(f);
  }
  const delta = new Vector3();
  for (const f of faces) {
    const { x, y, z } = f.bin;
    const sum = new Vector3();
    for (let i = x - 1; i <= x + 1; i++) for (let j = y - 1; j <= y + 1; j++) for (let k = z - 1; k <= z + 1; k++) {
      const bucket = bins.get(key(i, j, k));
      if (!bucket) continue;
      for (const g of bucket) {
        const angle = 1 - g.n.dot(f.n);
        if (angle > 0.105) continue;
        delta.subVectors(g.center, f.center);
        const dist = delta.lengthSq() / cell ** 2;
        if (dist >= 1) continue;
        const height = delta.dot(g.n) + delta.dot(f.n);
        const w = (1 - dist) ** 2 * (1 - angle / 0.105) ** 2 / (1 + height ** 2 / 44);
        sum.addScaledVector(g.n, w * g.weight);
      }
    }
    f.slope = sum.normalize();
  }
}

function straighten(v) {
  if (v.fixed || !v.faces.length) return;
  const shift = new Vector3();
  let total = 0;
  for (const f of v.faces) {
    const dist = sub(f.center, v.p).dot(f.slope);
    const w = Math.sqrt(f.weight);
    shift.addScaledVector(f.slope, w * dist);
    total += w;
  }
  // Also straighten almost collinear runs on a fold or border. The chord
  // constrains only the perpendicular error, never the spacing along it.
  if (v.ridge.length === 2) {
    const a = sub(v.ridge[0].p, v.p), b = sub(v.ridge[1].p, v.p);
    const l = a.length(), m = b.length();
    if (a.dot(b) < -0.974 * l * m && Math.abs(a.x) > 0.85 * l) {
      shift.addScaledVector(a.lerp(b, l / (l + m)), 0.33 * total);
    }
  }
  if (total) v.next.addScaledVector(shift, (1 - (v.lip ?? 0)) / total);
}

// Long uninterrupted stampings. Cross-sections measured on the intact spans,
// with a longitudinal correction for the sweep of the wing. A narrow moulding,
// swage line or handle has a different depth or slope and keeps its own shape.
const panels = {
  'bmw-m3-e30': [
    [300, 666, [[39,174],[60,182],[82,183.5],[106,183],[128,181],[146,177]], x => 0.00006 * (x - 460) ** 2],
    [645, 929, [[72,191],[110,190],[128,188],[148,181],[158,174]], x => -0.00043 * (x - 760) ** 2],
  ],
  'vw-passat-b3': [
    [292, 704, [[37,184],[55,189],[72,193],[90,194.5],[97,194]]],
    [230, 890, [[103,188],[124,188.5],[142,188],[164,185.5],[185,180]], x => 0.003 * (x - 500)],
  ],
  'golf-mk2': [
    [289, 730, [[42,190],[68,198],[82,200]]],
    [235, 894, [[114,201],[155,201],[177,196],[199,189]], x => -0.00004 * (x - 515) ** 2],
  ],
  'lada-niva': [
    [130, 916, [[83,216],[112,219],[136,220],[161,218],[180,216]], x => -0.000063 * (x - 497) ** 2],
    [213, 858, [[188,216],[207,214],[225,207]], x => -0.00004 * (x - 499) ** 2],
  ],
  'supra-82': [[225, 878, [[87,177],[105,176],[124,174],[141,166]], x => 0.006 * (x - 492)]],
  'gaz-24-militia': [[32, 955, [[30,179],[51,186],[76,189],[97,187.6],[121,184.7],[129,184.7],[146,181],[162,174]], x => -0.00002 * (x - 490) ** 2 - 0.00019 * Math.max(0, x - 793) ** 2]],
  'chevy-taxi': [
    [282, 706, [[20,174],[48,179],[75,182.5],[102,182.7],[138,179],[151,176],[167,171]]],
    [635, 921, [[105,177],[135,176],[155,173],[168,170]], x => -0.013 * (x - 706)],
  ],
  'family-car': [[94, 910, [[39,214],[68,217],[99,218.5],[120,218],[139,215],[156,209]], x => -0.00033 * Math.max(0, x - 700) ** 2]],
  'fleetline-police': [
    [245, 615, [[25,166],[50,172],[78,175],[106,175],[126,173],[147,168]], x => -0.00012 * (x - 321) ** 2],
    [578, 920, [[35,175],[55,178],[79,180],[103,179],[126,177],[141,173],[155,163]],
      x => -0.052 * (x - 714) - 0.00023 * (x - 695) ** 2],
  ],
  'mustang-2018': [[341, 679, [[88,179],[109,182.5],[137,183],[154,175]]]],
};

// Flat rear lights and hatch faces should carry a continuous horizontal
// highlight, including over the very long triangles across the blank plate.
const tailFaces = {
  'chevy-taxi': [[78,107,131, y => 967 - 0.005 * (y - 95) ** 2, 0.00063],
    [107,175,126, y => 965 - 0.257 * (y - 107), 0.00056]],
  'fleetline-police': [[78,221,103, y => 958 - 0.52 * (y - 85) - 0.0025 * (y - 85) ** 2, 0.00155]],
  'vw-passat-b3': [[122,161,154, y => 965 - (y - 125) * 0.066, 0.00013], [174,195,140, y => 966 - (y - 175) * 0.18, 0.00028]],
  'supra-82': [[94,122,142, () => 978, 0.00022], [124,154,149, y => 972.7 - 0.048 * (y - 129), 0.00012]],
};

function stamping(p, name) {
  for (const [bottom, top, half, centre, bow] of tailFaces[name] ?? []) {
    const { x, y, z } = p;
    if (y < bottom || y > top || Math.abs(z) > half) continue;
    const depth = centre(y) - bow * z * z;
    const weight = ease((6 - Math.abs(x - depth)) / 3) * ease((half - Math.abs(z)) / 13);
    if (weight) return { weight, depth, axis: 'x', n: new Vector3(1, (centre(y-1) - centre(y+1)) / 2, 2 * bow * z).normalize() };
  }
  for (const [left, right, row, sweep = () => 0] of panels[name] ?? []) {
    const { x, y, z } = p;
    const edge = Math.min((x - left) / 32, (right - x) / 32, (y - row[0][0]) / 8, (row.at(-1)[0] - y) / 8);
    if (edge <= 0) continue;
    const i = row.findIndex(([h]) => y <= h);
    const [y0, z0] = row[i-1], [y1, z1] = row[i], span = y1 - y0, t = (y - y0) / span;
    const slope = k => {
      const a = row[Math.max(0, k - 1)], b = row[Math.min(row.length - 1, k + 1)];
      return (b[1] - a[1]) / (b[0] - a[0]);
    };
    const a = slope(i - 1), b = slope(i), d = (z1 - z0) / span;
    const bend = 3 * d - 2 * a - b, cubic = a + b - 2 * d;
    const depth = z0 + span * t * (a + t * (bend + cubic * t)) + sweep(x);
    const weight = ease(edge) * ease((6 - Math.abs(depth - Math.abs(z))) / 3);
    if (weight) return { weight, axis: 'z', depth: Math.sign(z) * depth, n: new Vector3(
      (sweep(x - 1) - sweep(x + 1)) / 2, -a - t * (2 * bend + 3 * cubic * t), Math.sign(z)).normalize() };
  }
}

export function restorePanels(body, name) {
  const raw = body.raw(), vertices = [], faces = [], at = [], places = new Map(), edges = new Map();
  const lamps = lampsOf(name, body);
  const bounds = new Vector3(...body.high.map((a, k) => (a - body.low[k]) * 1000 / body.size));
  const min = new Vector3(0, 0, -bounds.z / 2), max = new Vector3(1000, bounds.y, bounds.z / 2);
  const corners = [];
  for (let i = 0; i < body.position.length / 3; i++) {
    const xyz = body.at(i), key = xyz.join(',');
    if (!places.has(key)) {
      const p = new Vector3(...xyz);
      const fixed =
        xyz.some((x, k) => Math.min(x - min.getComponent(k), max.getComponent(k) - x) < 0.001) ||
        (name === 'fire-truck-no5' && inFireLadders(raw, i)) ||
        (name === 'gaz-24-militia' && p.x > 940) ||
        (name === 'supra-82' && p.x > 675 && p.y > 136 && Math.abs(p.z) < 126) ||
        (name === 'vaz2108' || name === 'double-decker' || name === 'optimus') && p.x > 300;
      const v = { id: vertices.length, p, next: p.clone(), start: p.clone(), min, max, fixed, faces: [], ridge: [] };
      vertices.push(v);
      places.set(key, v);
    }
    at.push(places.get(key));
    corners.push([]);
  }
  for (let t = 0; t < body.index.length; t += 3) {
    const indices = body.index.slice(t, t + 3), points = indices.map(i => at[i]);
    const original = area(points, 'p');
    if (original.lengthSq() < 1e-10) continue;
    const f = { points, original, weight: Math.min(1400, original.length()) ** 0.97 };
    // The beams originate on the physical lens. Keep the triangles at
    // the two measured points fixed even when a fender is being reshaped.
    if (points.some(v => v.p.x < 225) && lamps.some(([z, y]) =>
      ![1, -1].some(s => points.every(v => (v.p.z - z) * s > 3) || points.every(v => (v.p.y - y) * s > 3)))) {
      for (const v of points) v.fixed = true;
    }
    faces.push(f);
    points.forEach((v, k) => {
      v.faces.push(f);
      corners[indices[k]].push(f);
      const u = points[(k + 1) % 3];
      const id = Math.min(v.id, u.id) * vertices.length + Math.max(v.id, u.id);
      if (!edges.has(id)) edges.set(id, { v, u, ns: [] });
      edges.get(id).ns.push(original.clone().normalize());
    });
  }
  for (const { v, u, ns } of edges.values()) {
    if (ns.length === 2 && ns[0].dot(ns[1]) > 0.83) continue;
    if (ns.length !== 2) v.border = u.border = true;
    v.ridge.push(u);
    u.ridge.push(v);
  }
  body.wheels().forEach((w, i) => {
    const profile = arches[name]?.[i >> 1];
    if (profile) arch(vertices, faces, w, profile, name);
  });
  accept(vertices, faces);
  for (const v of vertices) {
    v.anchor = v.p.clone();
    v.form = stamping(v.p, name);
    if (v.border || v.faces.length < 3) v.fixed = true;
  }
  for (let step = 0; step < 4; step++) {
    slopes(faces);
    for (const v of vertices) {
      straighten(v);
      if (v.form && !v.fixed) {
        const { axis, depth, weight } = v.form;
        v.next[axis] += (depth - v.next[axis]) * weight * 0.7 * (1 - 0.65 * (v.lip ?? 0));
      }
      v.next.sub(v.anchor).clampLength(0, v.form ? 3.2 : 2).add(v.anchor);
    }
    accept(vertices, faces);
  }
  slopes(faces);
  for (const [i, v] of at.entries()) {
    v.p.toArray(body.position, i * 3);
    const group = corners[i];
    if (!group.length) continue;
    const n = new Vector3();
    for (const f of group) n.addScaledVector(f.slope, f.weight);
    if (!n.lengthSq()) continue;
    n.normalize();
    // The generator often split a smooth panel into separate normal groups.
    // Reconcile those splits, retaining both sides of a real fold.
    if (!v.fixed && group.length < v.faces.length) {
      const shared = new Vector3();
      for (const f of v.faces) {
        const agreement = ease((n.dot(f.slope) - 0.90) / 0.065);
        shared.addScaledVector(f.slope, f.weight * agreement);
      }
      if (shared.lengthSq()) n.lerp(shared.normalize(), 0.91).normalize();
    }
    if (v.form) {
      const alignment = ease((v.form.n.dot(n) - 0.78) / 0.14);
      n.lerp(v.form.n, v.form.weight * alignment);
    }
    n.normalize().toArray(body.normal, i * 3);
  }
  if (name === 'vw-passat-b3') {
    // The full-width reflector was pinched into a V between its lamps.
    // Replace the face and return it into the original recess on all sides.
    body.cutVolume(([x]) => x - 935, ([,y]) => y - 126, ([,y]) => 173 - y,
      ([,,z]) => z + 143, ([,,z]) => 143 - z);
    const across = [-148,-144,-141,-120,-90,-60,-30,0,30,60,90,120,141,144,148];
    const row = (y, x) => across.map(z => [x - 0.000099*z*z - Math.max(0, Math.abs(z)-141)*0.45, y, z]);
    const lower = row(127,966), upper = row(172,963);
    body.sheet([row(123,958),lower], [1,-1,0]);
    body.sheet([lower,row(150,964.5),upper], [1,0,0]);
    body.sheet([upper,row(175,960)], [1,1,0]);
  }
  return vertices.filter(v => v.start.distanceTo(v.p) > 0.05).length;
}
