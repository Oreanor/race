import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
if(!tier)for(let y of [187,178,170,162,154,146,138,130,120,110,100,90,80,70,60,50]) console.log(y,Array.from({length:35},(_,i)=>Math.round(new T.Raycaster(new T.Vector3(80+i*26,y,260),new T.Vector3(0,0,-1)).intersectObject(scene)[0]?.point.z*10)/10).join(' '))
}
