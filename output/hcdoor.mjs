import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
for(let x of [440,510,580,641,670]){
for(let y of [195,198,200,204,208,211,214,218,222,228]){let hits=new T.Raycaster(new T.Vector3(x,y,260),new T.Vector3(0,0,-1)).intersectObject(scene).filter(h=>h.point.z>0); if(tier==='lod/') console.log(x,y,hits.map(h=>h.object.name+'@'+h.point.z.toFixed(1)).join(','))}
}
}
