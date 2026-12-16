// node --experimental-strip-types scripts/bench-facade-index.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildTile, transferables } from '../src/world3d/tiles/buildTile.ts';
import { prepareFacadeIndex } from '../src/world3d/tiles/facadeIndices.ts';
import { installFacadeIndex, selectFacadeSkin } from '../src/world3d/map/facadeIndex.ts';

const built = buildTile(readFileSync(new URL('../tests/fixtures/coimbra-14-7808-6190.pbf', import.meta.url)),
  { x: 7808, y: 6190, z: 14 }, { chunks: 4, detailed: { region: 'Portugal' }, windows: false, facadeSkin: 0 });
const tile = structuredClone(built, { transfer: transferables(built) });
const total = fn => tile.chunks.reduce((n, c) => n + fn(c), 0);

// Reference implementation used before moving the two scans to the worker.
function bitsAt(win, at) {
  if (win[at] < 0) return -win[at] & 31;
  return win[at + 1] < -0.5 ? win[at + 2] : 31;
}
function switchBefore(geometry, skin) {
  const data = geometry.userData;
  const source = data.sourceIndex;
  if (!source || data.facadeSkin === skin) return;
  const index = geometry.index, win = geometry.getAttribute('aWin').array;
  let n = 0, base = 0;
  for (let i = 0; i < source.length; i += 3) {
    if (!(bitsAt(win, 4 * source[i]) & (1 << skin))) continue;
    index.array[n++] = source[i];
    index.array[n++] = source[i + 1];
    index.array[n++] = source[i + 2];
    if (i < data.sourceBaseCount) base = n;
  }
  data.baseIndexCount = base;
  data.fullIndexCount = n;
  data.facadeSkin = skin;
  geometry.setDrawRange(0, data.facadeFar ? base : n);
  index.needsUpdate = true;
}
function installBefore(geometry, { index, win, baseIndexCount }, skin) {
  const counts = [0, 0, 0, 0, 0];
  let shared = 0;
  for (let i = 0; i < index.length; i += 3) {
    const bits = bitsAt(win, 4 * index[i]);
    if (bits === 31) shared += 3;
    else for (let k = 0; k < counts.length; k++) if (bits & (1 << k)) counts[k] += 3;
  }
  const data = geometry.userData;
  data.baseIndexCount = baseIndexCount;
  if (shared === index.length) {
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    data.fullIndexCount = index.length;
    return;
  }
  const capacity = shared + Math.max(...counts);
  const active = index instanceof Uint16Array ? new Uint16Array(capacity) : new Uint32Array(capacity);
  geometry.setIndex(new THREE.BufferAttribute(active, 1));
  data.sourceIndex = index;
  data.sourceBaseCount = baseIndexCount;
  switchBefore(geometry, skin);
}
const install = fn => tile.chunks.map(c => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('aWin', new THREE.BufferAttribute(c.win, 4));
  fn(geometry, c, 0);
  return geometry;
});
const chunks = install(installFacadeIndex), before = install(installBefore);
const rows = [{ skin: 'all', near: total(c => c.index.length) / 3, far: total(c => c.baseIndexCount) / 3 }];
for (let skin = 0; skin < 5; skin++) {
  let near = 0, far = 0;
  for (const [j, g] of chunks.entries()) {
    switchBefore(before[j], skin);
    selectFacadeSkin(g, skin);
    const n = g.userData.fullIndexCount;
    assert.equal(before[j].userData.baseIndexCount, g.userData.baseIndexCount);
    assert.equal(before[j].userData.fullIndexCount, n);
    assert.deepEqual(before[j].index.array.subarray(0, n), g.index.array.subarray(0, n));
    near += g.userData.fullIndexCount;
    far += g.userData.baseIndexCount;
  }
  rows.push({ skin, near: near / 3, far: far / 3 });
}
// Switch and install on separate buffers: every timed install must match the requested style.
const switchChunks = install((g, c, skin) => installFacadeIndex(g, { ...c, facadeIndex: structuredClone(c.facadeIndex) }, skin));
for (const g of chunks) selectFacadeSkin(g, 0);
const stages = {
  installBefore: () => install(installBefore),
  installAfter: () => install(installFacadeIndex),
  switchBefore: skin => { for (const g of before) switchBefore(g, skin); },
  switchAfter: skin => { for (const g of switchChunks) selectFacadeSkin(g, skin); },
  prepare: () => tile.chunks.map(c => prepareFacadeIndex(c.index, c.win, c.baseIndexCount, 0)),
};
const names = Object.keys(stages);
const times = Object.fromEntries(names.map(name => [name, []]));
for (let i = -6; i < 31; i++) {
  for (const name of names) {
    const start = performance.now();
    stages[name]((i + 6) % 5);
    if (i >= 0) times[name].push(performance.now() - start);
  }
  names.reverse();
}
console.table(rows);
console.log({ buildingBytes: tile.stats.bytes, chunks: chunks.length, originalBytes: total(c => c.index.byteLength),
  activeBytes: total(c => c.facadeIndex?.array.byteLength ?? 0),
  rangeBytes: total(c => c.facadeIndex?.ranges.byteLength ?? 0) });
console.table(names.map(stage => {
  const ms = times[stage].sort((a, b) => a - b);
  return { stage, medianMs: +ms[15].toFixed(3), p95Ms: +ms[29].toFixed(3) };
}));
