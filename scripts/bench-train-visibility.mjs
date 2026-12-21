// Offline, real train models, no browser or GPU. Compare submitted geometry with and without frustum checks.
import '../tests/register-game.mjs';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Frustum, PerspectiveCamera, Matrix4, Sphere } from 'three';
const {trainsLayer}=await import('../src/rendering/TrainsLayer.ts');
const layer=trainsLayer();
const original=GLTFLoader.prototype.loadAsync;
const requests=[];
GLTFLoader.prototype.loadAsync=function(url) {
  const request = readFile(new URL('../public'+url,import.meta.url)).then(data=>
    this.parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),''));
  requests.push(request);
  return request;
};
try {
  layer.onAdd({groundAt:()=>0,triggerRepaint(){},async prepareObject(){}});
  const camera = new PerspectiveCamera(65,1.6,.1,2200);
  const frustum = new Frustum();
  const point=d=>[0,d/111319.49];
  const cars=Array.from({length:6},(_,index)=>({index,trainId:'rail-1',kind:'rail',reversed:false,
    front:point(130-13.35*index),back:point(117-13.35*index)}));
  for (const distance of [0,1100,0]) {
    const place=()=>layer.setCars(cars,point(-distance),true);
    place();
    await Promise.all(requests);
    place();
    const counts=angle=>{
      camera.rotation.y=angle;
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
      const active=layer.scene.children.filter(m=>m.visible && m.count);
      const visible=active.filter(m=>!m.frustumCulled || frustum.intersectsObject(m));
      const triangles=list=>list.reduce((sum,m)=>sum+(m.geometry.index?.count??m.geometry.attributes.position.count)/3*m.count,0);
      return {draws:visible.length,triangles:triangles(visible),unculled:triangles(active)};
    };
    const forward=counts(0),back=counts(Math.PI);
    assert.ok(forward.triangles && forward.triangles===forward.unculled);
    assert.equal(back.triangles,0);
    assert.equal(layer.carAltitude('rail-1',0),0);
    console.log(JSON.stringify({distance,forward,back}));
  }
  // Move the entire consist around a bend. Compare the batched bound to
  // individually transformed car parts on every step, including re-entry.
  const radius=110, origin=point(0), part=new Sphere(), matrix=new Matrix4();
  const arc=s=>[radius*Math.sin(s/radius)/111319.49,radius*Math.cos(s/radius)/111319.49];
  const result={frames:180,submitted:0,unculled:0,empty:0,visible:0,misses:0};
  camera.rotation.y=0;
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
  for(let f=0;f<result.frames;f++) {
    const s=f*2*Math.PI*radius/result.frames;
    for(const car of cars){
      car.front=arc(s-car.index*13.35);
      car.back=arc(s-car.index*13.35-13);
    }
    layer.setCars(cars,origin,true);
    let active=0, visible=0;
    for(const mesh of layer.scene.children.filter(m=>m.visible && m.count)){
      const show=!mesh.frustumCulled || frustum.intersectsObject(mesh);
      const triangles=(mesh.geometry.index?.count??mesh.geometry.attributes.position.count)/3*mesh.count;
      active+=triangles;
      if(show) visible+=triangles;
      if(!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      for (let i=0;i<mesh.count;i++) {
        mesh.getMatrixAt(i,matrix);
        part.copy(mesh.geometry.boundingSphere).applyMatrix4(matrix);
        if(!show && frustum.intersectsSphere(part)) result.misses++;
      }
    }
    assert.ok(active);
    result.unculled+=active;
    result.submitted+=visible;
    if(!visible) result.empty++;
    if(visible===active) result.visible++;
  }
  console.log(JSON.stringify(result));
  assert.ok(result.empty && result.visible && !result.misses);
} finally {
  GLTFLoader.prototype.loadAsync=original;
  layer.onRemove();
}
