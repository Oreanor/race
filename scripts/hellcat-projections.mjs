// node scripts/hellcat-projections.mjs drawing.png comparison.png [body.glb]
// Orthographic depth test in drawing coordinates. All views share the same scale.
// The supplied four-view sheet is 1150 x 776, with a 719 px overall length.
import '../tests/register-game.mjs';
import fs from 'node:fs';
import sharp from 'sharp';
import * as THREE from 'three';
import { modelLoader } from '../src/rendering/modelLoader.ts';
const { fitWheels } = await import('../src/rendering/vehicleLayer/wheel/carWheels.ts');
const [drawing, out, file='public/models/dodge-hellcat.glb'] = process.argv.slice(2);
const b = fs.readFileSync(file);
const { scene } = await modelLoader().parseAsync(b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength),'');
await fitWheels(scene,'dodge-hellcat');
scene.updateMatrixWorld(true);

const ss=3, width=1150*ss, height=776*ss, scale=0.719;
const depth = new Float32Array(width*height).fill(-Infinity);
const tag = new Uint8Array(width*height);
function triangle([a,b,c],[d,e,f],[g,h,i],kind) {
  const den=(e-h)*(a-g)+(g-d)*(b-h);
  if (!den) return;
  for(let y=Math.ceil(Math.min(b,e,h));y<=Math.max(b,e,h);y++) {
    for(let x=Math.ceil(Math.min(a,d,g));x<=Math.max(a,d,g);x++) {
      const u=((e-h)*(x-g)+(g-d)*(y-h))/den;
      const v=((h-b)*(x-g)+(a-g)*(y-h))/den;
      const w=1-u-v;
      if(Math.min(u,v,w)<-1e-6) continue;
      const k=y*width+x, z=u*c+v*f+w*i;
      if(z>depth[k]) { depth[k]=z; tag[k]=kind; }
    }
  }
}

for (const project of [
  (x,y,z)=>[751-x,314.7-y,z],
  (x,y,z)=>[751-x,564.5-z,y],
  (x,y,z)=>[949.5+z,314.7-y,-x],
  (x,y,z)=>[949.5-z,634.7-y,x],
]) {
  scene.traverse(mesh=>{
    if(!mesh.isMesh) return;
    const {index,attributes:{position}}=mesh.geometry;
    const pts=Array.from({length:position.count},(_,i)=>{
      const p=new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
      const [x,y,z]=project(p.x*scale,p.y*scale,p.z*scale);
      return [x*ss,y*ss,z];
    });
    const kind=mesh.name==='glass'?2:mesh.userData.wheelStyle?3:1;
    const point=i=>pts[index?index.getX(i):i];
    for(let j=0;j<(index?.count??position.count);j+=3) triangle(point(j),point(j+1),point(j+2),kind);
  });
}

const rgba=Buffer.alloc(width*height*4);
for(let k=0;k<tag.length;k++) {
  if(!tag[k]) continue;
  const edge=[-1,1,-width,width].some(step=>tag[k+step]!==tag[k]||tag[k+2*step]!==tag[k]);
  const glass=tag[k]===2;
  rgba.set(glass?[0,94,207,edge?255:65]:[0,136,116,edge?245:22],k*4);
}
const overlay = await sharp(rgba,{raw:{width,height,channels:4}}).resize(width/ss,height/ss).png().toBuffer();
await sharp(drawing).flatten({background:'white'}).composite([{input:overlay}]).png().toFile(out);
