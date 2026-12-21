import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
let ray=(x,y,z,d)=>new T.Raycaster(new T.Vector3(x,y,z),new T.Vector3(d,0,0)).intersectObject(scene)[0]?.point.x;
for(let d of [1,-1])for(let y of (tier?[138]:d>0?[65,95,120,128,138,150,155,165,175]:[65,120,140,155,165,180,190,205,215]))console.log(tier,d,y,[0,50,80,100,110,120,130,140,145,150,160,170,180].map(z=>Math.round(ray(d>0?-10:1100,y,z,d))).join(' '))
}
