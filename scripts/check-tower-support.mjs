// node scripts/city-samples.mjs --tower && node scripts/check-tower-support.mjs
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { pinnedTile } from './pinned-tile.mjs';
const { DamagedTile } = await import('../src/world3d/map/destruction.ts');
const { towerSupports } = await import('../src/world3d/map/towerSupport.ts');
const tile=(await pinnedTile(4578,5979,'USA')).buildings, f=tile.footprints;
const id=f.bases.findIndex((b,i)=>b===38 && Math.abs(f.heights[i]-81.42)<.01 && Math.abs(f.bounds[i*4]-2144)<1);
if(id===-1)throw Error('Missing tower');
const bases=[];
for(let i=0;i<f.heights.length;i++) {
 const supports=towerSupports(f,i,f.heights[i],id);
 if(supports)bases.push(...supports);
}
const ids=[...new Set(bases)];

assert.equal(ids.length,3);
const original = f.heights[id];
const copy = () => ({
  ...tile, footprints:{...f,heights:f.heights.slice(),roofs:f.roofs.slice()},
  chunks:tile.chunks.map(c=>({...c,positions:c.positions.slice()})),
});
function hit(order) {
  const part=copy(), saved={buildings:new Map(),streets:[]}, material=new THREE.MeshBasicMaterial();
  const damage=new DamagedTile(part,saved,new THREE.Group(),[],material);
  const remaining=[];
  for(const i of order) {
    const start=2*f.ringStart[f.buildingStart[i]];
    assert.ok(damage.burn(i,f.coords[start],f.coords[start+1],0,0,1,1,undefined,'dig'));
    remaining.push(part.footprints.heights[id]);
  }
  assert.deepEqual(remaining,[original,original,0]);
  const restored=copy();
  new DamagedTile(restored,saved,new THREE.Group(),[],material);
  assert.equal(restored.footprints.heights[id],0);
  console.log({order,remaining,reload:0});
}
for(const i of ids) {
  const rest=ids.filter(j=>j!==i);
  hit([i,...rest]);
  hit([i,...rest.reverse()]);
}
