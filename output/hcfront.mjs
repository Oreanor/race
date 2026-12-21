import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
if(!tier){let ray=(x,y,z,d)=>new T.Raycaster(new T.Vector3(x,y,z),new T.Vector3(d,0,0)).intersectObject(scene)[0]?.point.x;
let g=scene.children[0].geometry,ix=g.index.array,p=i=>new T.Vector3().fromBufferAttribute(g.attributes.position,i).applyMatrix4(scene.children[0].matrixWorld);
let vs=new Set
for(let i=0;i<ix.length;i++){
let {x,y,z}=p(ix[i]);if(x<98&&y>=108&&y<178&&z>=0)vs.add([Math.round(y),Math.round(z),Math.round(x)].join(' '))}

for(let y of [114,117,120,121,123,126,133,138,143,147,150,152,154,156,160,165]) console.log(y,[0,50,80,90,100,110,120,130,140,145,150,155,160,165,170].map(z=>Math.round(ray(-10,y,z,1))).join(' '))
}
}

