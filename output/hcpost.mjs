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
let [a,b,c]=Array.from(ix.slice(i,i+3),p),cen=a.clone().add(b).add(c).divideScalar(3),n=b.clone().sub(a).cross(c.clone().sub(a)).normalize();
if(cen.x>665&&cen.x<820&&cen.y>219&&cen.z>130)console.log([a,b,c].map(q=>q.toArray().map(Math.round).join()).join(' '),n.toArray().map(q=>+q.toFixed(1)).join())
}}
}

