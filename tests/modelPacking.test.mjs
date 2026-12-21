import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { readGlb, MESHOPT } from '../scripts/glb.mjs';

const models = new URL('../public/models/', import.meta.url);
const names = tier => readdirSync(new URL(tier, models)).filter(name => name.endsWith('.glb')).sort();

function triangles(path) {
  const file = new URL(path, models);
  const raw = readFileSync(file);
  const header = JSON.parse(raw.toString('utf8', 20, 20 + raw.readUInt32LE(12)));
  assert.ok(header.extensionsUsed?.includes(MESHOPT), path + ' needs packing');
  assert.ok(header.bufferViews.some(view => view.extensions?.[MESHOPT]), path);
  const { json, bin } = readGlb(file);
  for (const view of json.bufferViews) assert.ok((view.byteOffset ?? 0) + view.byteLength <= bin.length, path);
  let count = 0;
  for (const mesh of json.meshes) for (const primitive of mesh.primitives) {
    const indices = json.accessors[primitive.indices].count;
    assert.ok(indices > 0 && indices % 3 === 0, path);
    count += indices / 3;
  }
  return count;
}

test('every three-tier vehicle ships decodable meshopt data and progressively simpler geometry', t => {
  const cars = names('mid/');
  assert.ok(cars.length > 0);
  assert.deepEqual(names('lod/'), cars);
  const totals = [0, 0, 0];
  for (const name of cars) {
    const counts = ['', 'mid/', 'lod/'].map(tier => triangles(tier + name));
    const [near, mid, far] = counts;
    assert.ok(near >= mid && mid >= far && far > 0, name + ' ' + counts);
    counts.forEach((count, i) => { totals[i] += count; });
  }
  t.diagnostic(cars.length + ' vehicles, near / mid / far triangles ' + totals.join(' / '));
});
