import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
if(!tier) {
let f=(y,z)=>new T.Raycaster(new T.Vector3(-10,y,z),new T.Vector3(1,0,0)).intersectObject(scene)[0].point.x;
for(let z of [115,149]) console.log(z,f(154,z),f(138,z),(f(138,z)-f(154,z))*5.02)
let g=scene.children[0].geometry,ix=g.index.array,p=i=>new T.Vector3().fromBufferAttribute(g.attributes.position,i).applyMatrix4(scene.children[0].matrixWorld);
let v=Array.from(new Set(ix),p);
console.log('x y z max',Math.min(...v.map(q=>q.x)),Math.max(...v.map(q=>q.x)),Math.max(...v.filter(q=>q.y<=290).map(q=>q.y)),Math.max(...v.filter(q=>q.y<175).map(q=>q.z)))
}
}
