import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opaqueOrder } from '../src/world3d/map/opaqueOrder.ts';

test('opaque vehicle parts group by linked program within a single draw priority', () => {
  const materials = new Map();
  function part(id, program, shared=true) {
    const material={id,depthTest:true,depthWrite:true};
    materials.set(material,program==null?{}:{currentProgram:{id:program}});
    return {material,object:{userData:{shared}},renderOrder:0,groupOrder:0,id,z:1};
  }
  const compare=opaqueOrder({properties:materials});
  const a=part(1,7), b=part(2,3), c=part(3,7), d=part(4,null), terrain=part(5,9,false), road=part(6,1,false);
  const overlay=part(7,8), late=part(8,3), early=part(9,8);
  overlay.material.depthWrite=false;
  late.renderOrder=1;
  early.groupOrder=-1;
  const items=[a,b,c,d,terrain,road,overlay,late,early];
  assert.deepEqual(items.sort(compare).map(x=>x.id),[9,5,6,7,4,2,1,3,8]);
  assert.ok(compare({...a,z:0},a)<0);
  assert.ok(compare({...a,id:10},a)>0);
});
