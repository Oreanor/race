import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
let map=new Map;
scene.traverse(o=>{if(!o.isMesh)return;let g=o.geometry,ps=Array.from({length:g.attributes.position.count},(_,i)=>new T.Vector3().fromBufferAttribute(g.attributes.position,i).applyMatrix4(o.matrixWorld).toArray().map(x=>x.toFixed(2)).join());let ix=g.index.array;for(let i=0;i<ix.length;i++){let a=ps[ix[i]],c=ps[ix[i%3===2?i-2:i+1]],key=[a,c].sort().join('|');let r=map.get(key)||[0,0];r[0]++;r[1]+=a<c?1:-1;map.set(key,r)}})
let err=[...map].filter(([k,[n,w]])=>n!==2||w);console.log(tier,err.length,err.slice(0,8))
}
