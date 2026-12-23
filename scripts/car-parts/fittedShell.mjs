// Build the fitted car shells in thousandths of the car length, from nose to tail.
// Cut the glass after simplifying each half, so its edges still match the sheet metal.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { readGlb } from '../glb.mjs';
import { Body } from './body.mjs';
import { ROOT, LEVELS, bakeParts, fittedGlass } from './bake.mjs';

export const grid = p => p.map(n => Math.round(n * 100) / 100);
export const mix = (a, b, t) => a.map((n, k) => n + (b[k] - n) * t);
const distance = (a, b) => Math.hypot(...a.map((n, k) => n - b[k]));

// Clip both neighbours at every plane, even where only one loses a face.
export function split(poly, plane, onCut) {
  const ds = poly.map(plane);
  if (!ds.some(d => d < 0) || !ds.some(d => d > 0)) return [poly];
  const a = [], b = [];
  poly.forEach((p, i) => {
    const j = (i + 1) % poly.length;
    if (ds[i] <= 0) a.push(p);
    if (ds[i] >= 0) b.push(p);
    if (ds[i] * ds[j] < 0) {
      const q = ds[i] < 0 ? mix(p, poly[j], ds[i] / (ds[i] - ds[j]))
        : mix(poly[j], p, ds[j] / (ds[j] - ds[i]));
      onCut?.(p, poly[j], q);
      a.push(q);
      b.push(q);
    }
  });
  return [a, b];
}

// Join polylines, including the uneven stations along the edge of the scan.
// A step along the first line follows its winding. The other line runs back.
export function bridge(faces, a, b) {
  let i = 0, j = 0;
  while (i + 1 < a.length || j + 1 < b.length) {
    if (j + 1 === b.length || (i + 1 < a.length &&
        (a.length === b.length ? i <= j : distance(a[i + 1], b[j]) < distance(a[i], b[j + 1])))) {
      faces.push([a[i], a[++i], b[j]]);
    } else faces.push([a[i], b[j + 1], b[j++]]);
  }
}

// Each split also puts its new vertex on the other panel sharing that
// edge. Even cuts ending at a window corner leave no T-junction.
export function glaze(faces, panes) {
  const edgeKey = (a,b) => [a,b].sort().join();
  let pieces = faces.map(poly => ({ poly }));
  for (const [pane, planes] of panes.entries()) {
    for (const piece of pieces) piece.cut = piece.pane == null &&
      planes.every(side => piece.poly.some(p => side(p) > 0));
    for (const distanceToPlane of planes) {
      // A repeated cut along a shared sill must not split off another sliver.
      const side = p => Math.abs(distanceToPlane(p)) < 0.01 ? 0 : distanceToPlane(p);
      const corners = new Map(), next = [];
      for (const piece of pieces) {
        const { poly } = piece;
        if (!piece.cut || poly.every(p => side(p) >= 0)) { next.push(piece); continue; }
        const [outside, inside] = split(poly, side, (a,b,p) => corners.set(edgeKey(a,b), grid(p)));
        next.push({ poly: outside.map(grid) });
        if (inside) next.push({ poly: inside.map(grid), cut:true });
      }
      for (const piece of next) {
        const { poly } = piece;
        const extended = poly.flatMap((a,i) => {
          const b = poly[(i+1)%poly.length], p = corners.get(edgeKey(a,b));
          return p ? [a,p] : [a];
        });
        piece.poly = [...new Map(extended.map(p => [p.join(),p])).values()];
      }
      pieces = next.filter(piece => piece.poly.length >= 3);
    }
    for (const piece of pieces) if (piece.cut) piece.pane = pane;
  }
  const shell = [], glass = panes.map(() => []);
  for (const { poly, pane } of pieces) {
    const target = glass[pane] ?? shell;
    if (poly.length === 3) target.push(poly);
    else {
      const centre = grid([0,1,2].map(k => poly.reduce((sum,p) => sum+p[k],0)/poly.length));
      poly.forEach((a,i) => target.push([a, poly[(i+1)%poly.length], centre]));
    }
  }
  return { shell, glass };
}

// Bake both sides from one tessellation, after simplification. Keep the
// centre seam smooth, including on the two windscreens.
function mesh(body, faces, crease, mirror = true) {
  body.position = [];
  body.index = [];
  body.normal = [];
  const half = faces.map(t => t.map(grid)).filter(t => new Set(t.map(p => p.join())).size === 3);
  for (const s of mirror ? [1,-1] : [1]) {
    for (const t of half) for (const i of s === 1 ? [0,1,2] : [2,1,0]) {
      const [x,y,z] = t[i];
      body.position.push(x,y,s*z);
      body.index.push(body.index.length);
    }
  }
  body.weld(crease);
  if (!mirror) return;
  for (let i = 2; i < body.position.length; i += 3) {
    if (body.position[i] || Math.abs(body.normal[i]) > 0.4) continue;
    const length = Math.hypot(body.normal[i-2],body.normal[i-1]) || 1;
    body.normal[i-2] /= length;
    body.normal[i-1] /= length;
    body.normal[i] = 0;
  }
}

// First two panes are the screens, followed by one side's door and quarter panes.
// `whole`: the faces and the panes are those of both sides already, nothing is mirrored.
export async function buildShell({ name, source, faces, panes, glassNormal, wheelMounts,
  details, fittings, trims, extras, preserve, whole = false, crease = 47, tiers = [['near', Infinity, 0], ['mid', 1230, 5], ['far', 650, 12]] }) {
  const files = [];
  for (const [level, limit, tolerance] of tiers) {
    const file = LEVELS[level] + name + '.glb', dest = path.join(ROOT,file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const body = new Body(readGlb(source)), { json } = body.glb;
    body.dropPicture();
    mesh(body, typeof faces === 'function' ? faces(level) : faces, 80, false);
    for (let i=2; i<body.position.length; i+=3) if ((!whole && !body.position[i]) || preserve?.(body.at((i-2)/3))) body.fixed.add((i-2)/3);
    body.simplify(limit, tolerance);
    const half = [];
    for (let i = 0; i < body.index.length; i += 3) {
      const tri = body.index.slice(i,i+3).map(v => body.at(v));
      if (whole || tri.some(p => p[2])) half.push(tri);
    }
    const { shell, glass } = typeof panes === 'function' ? panes(half, level) : glaze(half, panes);
    if (level === 'near') details?.(shell);
    const windows = glass.flatMap((surface, id) => {
      mesh(body, surface, 60, !whole);
      // Smooth glass reflects one continuous horizon, even over long triangles.
      const p = body.position, n = [];
      for (let i=0; i<p.length; i+=3) {
        const [x,y,z] = p.slice(i,i+3);
        n.push(...glassNormal(id, x, y, z));
      }
      // Orient each pane from its own centre when baking the glass.
      const sides = whole || id < 2 ? [0] : [1,-1];
      return sides.map(side => {
        const index = body.index.filter(i => !side || p[3*i+2]*side > 0);
        const ids = [...new Set(index)], map = new Map(ids.map((v,i) => [v,i]));
        const pick = array => new THREE.Float32BufferAttribute(ids.flatMap(i => array.slice(3*i,3*i+3)),3);
        return new THREE.BufferGeometry().setAttribute('position',pick(p)).setAttribute('normal',pick(n))
          .setIndex(index.map(i => map.get(i)));
      });
    });
    fittedGlass.set(name + '/' + level, windows);
    mesh(body, shell, crease, !whole);
    const chrome = fittings?.(body, level, windows);

    body.low = [0,0,0];
    body.middle = 0;
    body.size = 1000;
    body.node.scale = [1,1,1];
    body.node.translation = [0,0,0];
    json.materials = [{ doubleSided:true, pbrMetallicRoughness:{ metallicFactor:0 } }];
    body.primitive.material = 0;
    json.nodes = [body.node];
    json.scenes = [{ nodes: [0], extras: { wheelMounts } }];
    json.asset.extras = { packed: 1, rebuilt: 1, refined: 1, masterSide: 1, ...extras };
    body.write(dest, { keepNormals:true });
    files.push(await bakeParts(name, level, trims?.(level).chrome ?? chrome, trims?.(level).matte));
    console.log(file, (body.index.length + windows.reduce((sum,p) => sum+p.index.count,0))/3, 'triangles');
  }
  execFileSync(process.execPath, ['scripts/optimize-models.mjs', ...files, '--write'], { stdio:'inherit' });
}
