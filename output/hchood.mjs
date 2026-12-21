import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
if(!tier)for(let x of [65,70,75,80,85,90,95,100])console.log(x,[40,55,70,80,90].map(z=>Math.round(new T.Raycaster(new T.Vector3(x,400,z),new T.Vector3(0,-1,0)).intersectObject(scene)[0].point.y)))
}
