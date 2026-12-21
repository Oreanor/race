// CPU cost of charged impacts vs. sustained breath in a real Coimbra tile.
// Run with node scripts/bench-purgatory.mjs. Excludes GPU, shadow passes, AI and ordinary traffic.
import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const { buildTile } = await import('../src/world3d/tiles/buildTile.ts');
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { Destruction } = await import('../src/world3d/map/destruction.ts');
const { FallingPanels } = await import('../src/rendering/effects/FallingPanels.ts');
const { latFromMercator, lngFromMercator } = await import('../src/world3d/mercator.ts');

const tile = { z: 14, x: 7808, y: 6190 };
const bytes = readFileSync(new URL('../tests/fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
for (const [weapon, radius, power] of [['breath', 18, 0.18], ['charged', 48, 1.65]]) {
  const data = buildTile(bytes, tile, { chunks: 4, detailed: { region: 'Portugal' }, facadeSkin: 1 });
  const f = data.footprints;
  const props = new Map();
  for (const [key, set] of Object.entries(data.accents)) {
    const mesh = new THREE.InstancedMesh(undefined, undefined, set.count);
    mesh.instanceMatrix.array.set(set.matrices);
    props.set(key, [mesh]);
  }
  const run = new Destruction(() => {});
  const live = { key: '14/7808/6190', tile, data: { ...data, buildings: data }, props, disposables: [],
    group: new THREE.Group(), buildings: data.chunks.map(c =>
      new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(c.positions, 3)))) };
  const world = Object.assign(Object.create(WorldTiles.prototype), {
    tiles: new Map([[live.key, live]]), destruction: run, uniforms: { uExag: { value: 1 } }, footprintQuery: 0,
    groundAt: () => 0, onShape() {}, rubbleMat: new THREE.MeshBasicMaterial(),
  });
  const panels = new FallingPanels(new THREE.Scene());
  const times = [], debris = [], fx = {footDustCloud() {}};
  let peak = 0, now = 0, queued = 0;
  const shots = 360;
  for (let k = 0; k < shots || run.pending.length || world.impact; k++) {
    const n = Math.floor(k / (weapon === 'breath' ? 7 : 1)) * 181 % f.heights.length;
    const i = f.ringStart[f.buildingStart[n]] * 2;
    const at = [lngFromMercator(data.corner[0] + f.coords[i]), latFromMercator(data.corner[1] - f.coords[i + 1])];
    if (k < shots) run.hit({ at, radius, power, altitude: 2, arrival: now });
    const start = performance.now();
    world.updateDestruction(now);
    times.push(performance.now() - start);
    queued = Math.max(queued, run.pending.length);
    const draw = performance.now();
    for (const event of run.collapses) panels.shed(event);
    run.collapses.length = 0;
    panels.update(1 / 60, now, at, 0, 0, () => 0, fx);
    peak = Math.max(peak, panels.mesh.count);
    debris.push(performance.now() - draw);
    now += 1000 / 60;
  }
  const stats = xs => {
    const sorted = xs.slice().sort((a, b) => a - b);
    return { first: xs[0], median: sorted[Math.floor(xs.length / 2)], p95: sorted[Math.floor(xs.length * 0.95)], max: sorted.at(-1) };
  };
  console.log(JSON.stringify({ weapon, shots, frames: times.length, peakQueue: queued, damageMs: stats(times), panelMs: stats(debris),
    ruins: run.ruins, peakPanels: peak, rubbleTriangles: live.group.children[0]?.geometry.drawRange.count / 3 },
    (_, v) => typeof v === 'number' ? +v.toFixed(3) : v));
  panels.dispose();
  live.damage?.dispose();
}
