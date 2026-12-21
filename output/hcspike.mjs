import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
if(!tier){
let g=scene.children[0].geometry,ix=g.index.array,p=i=>new T.Vector3().fromBufferAttribute(g.attributes.position,i).applyMatrix4(scene.children[0].matrixWorld);
for(let i=0;i<ix.length;i+=3){
let t=Array.from(ix.slice(i,i+3),p);
if(t.some(({x,y,z})=>z>125 && Math.hypot(Math.min(Math.abs(x-194),Math.abs(x-780)),y-72)<76))console.log(t.map(q=>q.toArray().map(n=>n.toFixed(1)).join()).join(' '))
}}
}
