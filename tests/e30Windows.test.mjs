import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readGlb, readAccessor } from '../scripts/glb.mjs';

test('the six E30 panes meet their seals and the seals meet the painted shell', () => {
  const glb = readGlb(new URL('../public/models/bmw-m3-e30.glb', import.meta.url));
  const edges = new Map();
  const joints = new Map();
  // The body and glass use different local scales. Weld coincident positions
  // to within a micron in file space, ignoring split normals at trim edges.
  function joint(p) {
    const [x, y, z] = p.map(v => Math.round(v * 1e6));
    for (let i = x-1; i <= x+1; i++) for (let j = y-1; j <= y+1; j++) for (let k = z-1; k <= z+1; k++) {
      const id = joints.get(`${i}/${j}/${k}`);
      if (id !== undefined) return id;
    }
    const id = joints.size;
    joints.set(`${x}/${y}/${z}`, id);
    return id;
  }
  const panes = [];
  for (const node of glb.json.nodes) {
    if (node.mesh == null) continue;
    for (const prim of glb.json.meshes[node.mesh].primitives) {
      const name = glb.json.materials[prim.material]?.name ?? 'body';
      const pos = readAccessor(glb, prim.attributes.POSITION);
      const idx = readAccessor(glb, prim.indices);
      const points = Array.from({length: pos.length / 3}, (_,i) =>
        [0,1,2].map(k => pos[3*i+k] * (node.scale?.[k] ?? 1) + (node.translation?.[k] ?? 0)));
      const ids = points.map(joint);
      const parent = points.map((_,i) => i);
      const root = i => parent[i] === i ? i : (parent[i] = root(parent[i]));
      for (let i = 0; i < idx.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const a = idx[i+k], b = idx[i+(k+1)%3];
          parent[root(a)] = root(b);
          const key = [ids[a], ids[b]].sort((u,v) => u-v).join('/');
          if (!edges.has(key)) edges.set(key, []);
          edges.get(key).push(name);
        }
      }
      if (name === 'glass') {
        for (const r of new Set(parent.map((_,i) => root(i)))) {
          panes.push(points.filter((_,i) => root(i) === r));
        }
      }
    }
  }
  assert.equal(panes.length, 6);
  let seat = 0, lip = 0;
  for (const faces of edges.values()) {
    if (!faces.includes('glass') && !faces.includes('matte')) continue;
    assert.equal(faces.length, 2, 'open or overlapping seam');
    if (faces.includes('glass') && faces.includes('matte')) seat++;
    if (faces.includes('matte') && faces.includes('body')) lip++;
  }
  assert.ok(seat && lip);
  // Only the windscreen rises above the common rail, gently at its centre.
  const frontX = pane => Math.min(...pane.map(p => p[0]));
  const [screen, ...others] = panes.sort((a, b) => frontX(a) - frontX(b));
  const tops = others.map(p => Math.max(...p.map(v => v[1])));
  assert.ok(Math.max(...tops) - Math.min(...tops) < 1e-5);
  const peak = screen.reduce((a, b) => a[1] > b[1] ? a : b);
  assert.ok(Math.abs(peak[2]) < .001);
  const width = Math.max(...screen.map(p => p[2])) - Math.min(...screen.map(p => p[2]));
  const rise = (peak[1] - tops[0]) / width;
  assert.ok(rise > .005 && rise < .012, 'small windscreen crown');
});
