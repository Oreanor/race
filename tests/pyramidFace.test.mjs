import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readGlb, readAccessor } from '../scripts/glb.mjs';
const { pyramidFaceAt } = await import('../src/game/buildings/RoofGenerator.ts');

test('the pyramid face table is the model as drawn: its steps, not a smooth slope', () => {
  // the model's skin over a point, found afresh: the highest triangle over it (up is the mesh's -z, see the script)
  const glb = readGlb(new URL('../public/models/landmarks/pyramid.glb', import.meta.url));
  const primitive = glb.json.meshes[0].primitives[0];
  const position = readAccessor(glb, primitive.attributes.POSITION), index = readAccessor(glb, primitive.indices);
  const n = position.length / 3, p = [];
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < n; i++) {
    const v = [position[i * 3], -position[i * 3 + 2], position[i * 3 + 1]];
    v.forEach((c, k) => { lo[k] = Math.min(lo[k], c); hi[k] = Math.max(hi[k], c); });
    p.push(v);
  }
  const fit = p.map(([x, y, z]) => [(x - (lo[0] + hi[0]) / 2) / (hi[0] - lo[0]), (y - lo[1]) / (hi[1] - lo[1]), (z - (lo[2] + hi[2]) / 2) / (hi[2] - lo[2])]);
  const skin = (x, z) => {
    let best = 0;
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [fit[index[t]], fit[index[t + 1]], fit[index[t + 2]]];
      const d = (b[2] - c[2]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[2] - c[2]);
      if (Math.abs(d) < 1e-14) continue;
      const l1 = ((b[2] - c[2]) * (x - c[0]) + (c[0] - b[0]) * (z - c[2])) / d, l2 = ((c[2] - a[2]) * (x - c[0]) + (a[0] - c[0]) * (z - c[2])) / d;
      if (l1 < -1e-9 || l2 < -1e-9 || l1 + l2 > 1 + 1e-9) continue;
      best = Math.max(best, l1 * a[1] + l2 * b[1] + (1 - l1 - l2) * c[1]);
    }
    return best;
  };
  // up a face and up a hip of the largest (146 m tall as drawn): mostly within a metre, steps blur over a cell
  const misses = [], smoothMisses = [];
  for (let k = 0; k < 60; k++) {
    const r = 0.02 + 0.47 * k / 60;
    for (const [x, z] of [[r, 0.013], [-0.021, -r], [r * 0.7, r * 0.9]]) {
      misses.push(Math.abs(pyramidFaceAt(x, z) - skin(x, z)) * 146);
      smoothMisses.push(Math.abs(Math.max(0, 1 - 2 * Math.max(Math.abs(x), Math.abs(z))) - skin(x, z)) * 146);
    }
  }
  const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  assert.ok(median(misses) < 0.6, `median ${median(misses)} m`);
  assert.ok(misses[Math.floor(misses.length * 0.9)] < 2, `90th ${misses[Math.floor(misses.length * 0.9)]} m`);
  // a smooth face would be metres off: the steps stand out of it
  assert.ok(median(smoothMisses) > 2.5, `smooth median ${median(smoothMisses)} m`);
});
