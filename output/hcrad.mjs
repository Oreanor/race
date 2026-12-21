import '../tests/register-game.mjs';
import {modelLoader} from '../src/rendering/modelLoader.ts';
import * as T from 'three';
import fs from 'node:fs';
for(let tier of ['','mid/','lod/']){
const b=fs.readFileSync('public/models/'+tier+'dodge-hellcat.glb'),{scene}=await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
scene.updateMatrixWorld(true);
for(let x of [194,780])console.log(tier,x,Array.from({length:17},(_,i)=>{let a=i*Math.PI/16;return Math.round(new T.Raycaster(new T.Vector3(x+73*Math.cos(a),73+73*Math.sin(a),260),new T.Vector3(0,0,-1)).intersectObject(scene)[0]?.point.z)}))
}
