// CPU cost of synthetic area hits on a real Coimbra tile. "breath" models the
// ground hit only. It does not simulate window fires or the dragon's aiming.
// Run with node scripts/bench-purgatory.mjs. Excludes particles, GPU, shadows, AI and traffic.
import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const { buildTile } = await import('../src/world3d/tiles/buildTile.ts');
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { Destruction, DamagedTile, keyFor } = await import('../src/world3d/map/destruction.ts');
const { FallingPanels } = await import('../src/rendering/effects/FallingPanels.ts');
const { latFromMercator, lngFromMercator } = await import('../src/world3d/mercator.ts');

const tile = { z: 14, x: 7808, y: 6190 };
const bytes = readFileSync(new URL('../tests/fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
for (const [weapon, radius, power] of [['breath', 18, 0.18], ['charged', 48, 1.65]]) {
  const data = buildTile(bytes, tile, { chunks: 4, detailed: { region: 'Portugal' }, facadeSkin: 1 });
  const f = data.footprints;
  if (process.argv.includes('--glow')) {
    const live = { tile, data:{buildings:data} };
    const world = Object.assign(Object.create(WorldTiles.prototype),{tiles:new Map([['test',live]])});
    const at = [lngFromMercator(data.corner[0]+1200),latFromMercator(data.corner[1]-1200)];
    const expected = world.housesAround(at);
    if (!(expected>0)) throw Error('Empty lighting fixture');
    const runs=[[],[]];
    for(let i=0;i<11;i++)for(let j=0;j<2;j++){
      const cached=(i+j)%2, start=performance.now();
      for(let k=0;k<100;k++){
        if(!cached)live.glowSample=undefined;
        if(world.housesAround(at)!==expected)throw Error('Density changed');
      }
      if(i>=2)runs[cached].push(performance.now()-start);
    }
    console.log(JSON.stringify({houses:f.heights.length,queries:100,median:runs.map(a=>+a.sort((x,y)=>x-y)[4].toFixed(3))}));
    break;
  }
  if (process.argv.includes('--roof-pass')) {
    const {VegetationRenderer,roofBatches}=await import('../src/world3d/map/vegetation.ts');
    const material=new THREE.MeshBasicMaterial(), geometry=new THREE.BoxGeometry();
    const kinds=Object.keys(data.accents);
    const renderer=Object.assign(Object.create(VegetationRenderer.prototype),{
      geometries:Object.fromEntries(kinds.map(k=>[k,geometry])),
      materials:Object.fromEntries(kinds.map(k=>[k,material])),skinBit:1,
    });
    const meshes=renderer.buildAccents(data.accents,data.metersScale);
    const arrays=meshes.flatMap(m=>[m.instanceMatrix.array,...(roofBatches(m)??[]).map(g=>g.data.matrices)]);
    const copies=arrays.map(a=>a.slice());
    const saved={buildings:new Map([[keyFor(f,0),{heat:1}]]),streets:[]};
    const damage=new DamagedTile(data,saved,new THREE.Group(),[],material);
    const passes=Array.from({length:128},(_,i)=>{
      const b=i*181%f.heights.length;
      const x=f.bounds[b*4], z=f.bounds[b*4+1];
      const ids=[b];
      for(let j=0;j<f.heights.length && ids.length<8;j++)
        if(j!==b && Math.hypot(f.bounds[j*4]-x,f.bounds[j*4+1]-z)<45) ids.push(j);
      return ids;
    });
    const times=[];
    let expected;
    for(let i=0;i<11;i++){
      arrays.forEach((a,k)=>a.set(copies[k]));
      for(const m of meshes) m.instanceMatrix.clearUpdateRanges();
      const t=performance.now();
      for(const ids of passes) for(const m of meshes) damage.clearProps(m,ids);
      const ms=performance.now()-t;
      if(i>=2)times.push(+ms.toFixed(3));
      const result=arrays.map((a,k)=>Array.from({length:a.length/16},(_,i)=>i)
        .filter(i=>copies[k][i*16+15] && !a[i*16+15]));
      // The unsubmitted tail is overwritten before it can return to the screen.
      for (const mesh of meshes) {
        const k=arrays.indexOf(mesh.instanceMatrix.array);
        result[k]=result[k].filter(i=>i<mesh.count);
      }
      expected??=JSON.stringify(result);
      if(!result.flat().length || JSON.stringify(result)!==expected) throw Error('Roof mismatch');
    }
    console.log(JSON.stringify({passes:passes.length,slots:meshes.reduce((s,m)=>s+m.instanceMatrix.count,0),
      cleared:JSON.parse(expected).flat().length,median:times.slice().sort((x,y)=>x-y)[4],times}));
    damage.dispose();
    for(const mesh of meshes) { mesh.dispose(); mesh.geometry.dispose(); }
    geometry.dispose();
    material.dispose();
    break;
  }
  if (weapon === 'breath' && process.argv.includes('--mirror')) {
    const material = new THREE.MeshBasicMaterial();
    const ms = [];
    for (let i=0; i<15; i++) {
      const saved = {buildings:new Map(),streets:[]};
      const old = new DamagedTile(data,saved,new THREE.Group(),[],material);
      // Matching only. The old tile has already received the same roof height.
      const id = (i*191+92) % f.heights.length;
      saved.buildings.set(keyFor(f,id),{heat:1});
      const start = performance.now();
      const changed = old.mirrorCuts(f,[id]);
      ms.push(+(performance.now()-start).toFixed(3));
      if (changed.length!==1 || changed[0]!==id) throw Error('Wrong retiring footprint');
      old.dispose();
    }
    console.log(JSON.stringify({retiring:f.heights.length,ms,median:ms.slice().sort((a,b)=>a-b)[7]}));
    material.dispose();
    break;
  }
  if (weapon === 'breath' && process.argv.includes('--restore')) {
    // Clone only the arrays this full-collapse replay writes. Keep the copy
    // cost and fixture construction out of the measured tile attachment.
    const material = new THREE.MeshBasicMaterial();
    const scars = new Map();
    for (let b = 0; b < f.heights.length && scars.size < 1000; b++) scars.set(keyFor(f, b), { heat: 1 });
    for (const count of [10, 100, 500, 1000]) {
      const saved = { buildings: new Map([...scars].slice(0, count)), streets: [] };
      const ms = [], propsMs = [], slices = [], totals = [];
      let cleared = 0;
      const props = Object.values(data.accents).map(set => ({
        mesh: new THREE.InstancedMesh(undefined, material, set.count), matrices: set.matrices,
      }));
      for (let i = 0; i < 5; i++) {
        const footprints = { ...f, heights: f.heights.slice(), bases: f.bases.slice(), roofs: f.roofs.slice() };
        const chunks = data.chunks.map(c => ({ ...c, positions: c.positions.slice() }));
        const buildings = chunks.map(c => new THREE.Mesh(new THREE.BufferGeometry()
          .setAttribute('position', new THREE.BufferAttribute(c.positions, 3)), material));
        const group = new THREE.Group();
        for (const {mesh, matrices} of props) {
          mesh.instanceMatrix.clearUpdateRanges();
          mesh.instanceMatrix.array.set(matrices);
        }
        const start = performance.now();
        const damage = new DamagedTile({ ...data, footprints, chunks }, saved, group, buildings, material, undefined, undefined, true);
        const restored = performance.now();
        while (damage.pendingRubble) {
          const begin = performance.now();
          damage.restoreRubble();
          slices.push(+(performance.now() - begin).toFixed(3));
        }
        const propsStart = performance.now();
        totals.push(+(propsStart - start).toFixed(3));
        for (const {mesh} of props) damage.clearProps(mesh);
        propsMs.push(+(performance.now() - propsStart).toFixed(3));
        ms.push(+(restored - start).toFixed(3));
        const removed = props.reduce((n, {mesh}) => n + mesh.instanceMatrix.updateRanges.length, 0);
        if (i && removed !== cleared) throw Error('Inconsistent prop replay');
        cleared = removed;
        if (saved.buildings.size !== count || !group.children.length) throw Error('Empty damage replay');
        damage.dispose();
        for (const mesh of buildings) mesh.geometry.dispose();
      }
      for (const {mesh} of props) { mesh.dispose(); mesh.geometry.dispose(); }
      const median = values => values.slice().sort((a,b) => a-b)[2];
      slices.sort((a,b) => a-b);
      console.log(JSON.stringify({ restoreBuildings: count, ms, median: median(ms), includingRubble: median(totals),
        sliceP95: slices[Math.ceil(slices.length * .95)-1] ?? 0, sliceMax: slices.at(-1) ?? 0,
        propsMs, propsMedian: median(propsMs), cleared }));
    }
    material.dispose();
  }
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
  panels.prepareFire();
  const times = [], debris = [], fx = { footDustCloud() {}, scorchSmoke() {} };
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
    panels.shedBatch(run.collapses);
    run.collapses.length = 0;
    panels.update(1 / 60, now, at, 0, 0, () => 0, fx);
    peak = Math.max(peak, panels.mesh.count);
    debris.push(performance.now() - draw);
    now += 1000 / 60;
  }
  const stats = xs => {
    const sorted = xs.slice().sort((a, b) => a - b);
    return { first: xs[0], median: sorted[Math.floor(xs.length / 2)], p95: sorted[Math.floor(xs.length * 0.95)],
      p99: sorted[Math.ceil(xs.length * 0.99) - 1], max: sorted.at(-1) };
  };
  console.log(JSON.stringify({ weapon, shots, frames: times.length, peakQueue: queued, damageMs: stats(times), panelMs: stats(debris),
    ruins: run.ruins, peakPanels: peak, rubbleTriangles: live.group.children[0]?.geometry.drawRange.count / 3 },
    (_, v) => typeof v === 'number' ? +v.toFixed(3) : v));
  panels.dispose();
  live.damage?.dispose();
}
