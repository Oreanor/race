// Executed in the benchmark page. All samples use one frozen pose. Query results
// are read asynchronously once WebGL has run the commands, outside the timings.
export async function profileMain(flora=false,facades=false,distant=false,probe=false) {
  const compare=flora||facades||distant;
  const m=window.__cityRider.map;
  const {renderer:r,scene,sceneCamera:camera,world}=m;
  const gl=r.getContext(), timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const target=window.sceneTarget, prev=r.getRenderTarget();
  const vehicle=m.fused.find(l=>l.id==='vehicle').scene;
  const scissor=target.scissor.clone(), scissorTest=target.scissorTest;
  const variants=compare?['before','after']:['base','reset','tiny','noTerrain','noRoad','noBuildings','noVehicle','noProps'];
  if(probe)variants.push('hideFar');
  const gpu=[], results={}, groups={};
  for(const name of variants)results[name]={cpu:[],gpu:[]};
  const buffer=r.renderBufferDirect;
  const original=new Map(),commands={};
  const draw=()=>{r.setRenderTarget(target);r.render(scene,camera);};
  const classify=mat=>mat===world.roadMat||mat===world.railMat?'Road':
    mat===world.groundMat||world.overlayMats.includes(mat)?'Terrain':(mat===world.farMat||mat===world.distantMat)?'Buildings':'Props';
  const meshes=[];
  world.root.traverseVisible(o=>{if(o.isMesh)meshes.push([o,classify(o.material)]);});
  const tiles=[],plants=[],buildings=[],pixels={};
  const distantMeshes=distant?meshes.filter(([mesh])=>mesh.material===world.distantMat&&mesh.layers.isEnabled(0)):[];
  if(distant&&!distantMeshes.length)throw Error('Missing distant buildings');
  if(facades){
    for(const [mesh,key] of meshes){
      const active=mesh.geometry, data=active.userData;
      if(key!=='Buildings'||!data.sourceIndex)continue;
      // A separate VAO per variant avoids rebuilding attribute bindings in the paired test.
      const source=new active.constructor();
      source.attributes={...active.attributes};
      source.boundingBox=active.boundingBox;
      source.boundingSphere=active.boundingSphere;
      source.setIndex(new active.index.constructor(data.sourceIndex,1));
      source.setDrawRange(0,data.facadeFar?data.sourceBaseCount:Infinity);
      buildings.push({mesh,source,active});
    }
    if(!buildings.length)throw Error('Missing style-specific facade geometry');
  }
  if(flora){
    for(const tile of world.tiles.values()){
      if(!tile.group.visible||!tile.fadeProps)continue;
      const all=tile.fadeProps, props=all.filter(mesh=>!mesh.userData.floraExtent);
      tiles.push({tile,all,props});
      for(const mesh of all)if(mesh.userData.floraExtent)plants.push([mesh,mesh.userData.floraExtent,mesh.layers.mask]);
    }
    if(!plants.length)throw Error('Missing plant groups');
  }
  const {uFogNear,uFogFar,uCameraPos}=m.uniforms;
  const cull=()=>world.cullBuildings(camera.projectionMatrix,uCameraPos.value,uFogNear.value*.15+uFogFar.value*.85);
  const shown=vehicle.visible;
  const select=name=>{
    for(const [obj,key] of meshes)obj.visible=name!=='no'+key;
    vehicle.visible=shown&&name!=='noVehicle';
    target.scissor.copy(scissor);
    target.scissorTest=scissorTest;
    if(name==='tiny'){target.scissor.set(0,0,1,1);target.scissorTest=true;}
    for(const [mesh] of distantMeshes){
      mesh.material=name==='before'?world.farMat:world.distantMat;
      if(name==='hideFar')mesh.visible=false;
    }
    for(const {mesh,source,active} of buildings)mesh.geometry=name==='before'?source:active;
    if(flora){
      const before=name==='before';
      for(const {tile,all,props} of tiles)tile.fadeProps=before?props:all;
      for(const [mesh,extent,mask] of plants){
        mesh.userData.floraExtent=before?undefined:extent;
        mesh.layers.mask=mask;
        if(before&&mask)mesh.layers.enable(0);
      }
    }
  };
  try{
    draw();
    for(const name of ['getParameter','getProgramParameter','getUniformLocation','getShaderParameter',
      'uniformMatrix4fv','uniformMatrix3fv','uniform1f','uniform1i','uniform3fv','uniform4fv',
      'bindTexture','useProgram','bindVertexArray','drawElements','drawArrays','drawElementsInstanced',
      'bufferData','bufferSubData','activeTexture','getError','getExtension','texSubImage2D']){
      const method=gl[name];
      original.set(name,method);
      gl[name]=function(...args){
        commands[name]=(commands[name]??0)+1;
        return method.apply(gl,args);
      };
    }
    r.renderBufferDirect=function(cam,root,geo,mat,obj,group){
      let p=obj;
      while(p&&p!==world.root&&p!==vehicle)p=p.parent;
      const key=p===world.root?classify(mat):p===vehicle?'Vehicle':'Other';
      const stat=groups[key]??={calls:0,triangles:0,empty:0};
      const before=this.info.render.triangles;
      buffer.call(this,cam,root,geo,mat,obj,group);
      const n=this.info.render.triangles-before;
      stat.triangles+=n; stat.calls++;
      if(!n)stat.empty++;
    };
    draw();
    r.renderBufferDirect=buffer;
    for(const [name,method] of original)gl[name]=method;
    if(compare){
      let ref;
      for(const name of variants){
        select(name);
        if(flora)cull();
        m.nearShadow.draw(r,scene);
        m.sunShadow.draw(r,world.root);
        draw();
        const data=new Float32Array(target.viewport.z*target.viewport.w*4);
        gl.readPixels(0,0,target.viewport.z,target.viewport.w,gl.RGBA,gl.FLOAT,data);
        if(!data.some((v,i)=>i%4!==3 && v>0))throw Error('Empty frame readback');
        ref??=data;
        let diff=0,max=0,total=0,above=0;
        for(let i=0;i<data.length;i+=4){
          const d=Math.max(Math.abs(data[i]-ref[i]),Math.abs(data[i+1]-ref[i+1]),Math.abs(data[i+2]-ref[i+2]));
          if(d>0)diff++;
          total+=d;
          if(d>0.02)above++;
          max=Math.max(max,d);
        }
        pixels[name]={diff,max,mean:total*4/data.length,above,count:data.length/4,calls:r.info.render.calls,triangles:r.info.render.triangles};
      }
    }
    for(let i=-2;i<(compare?31:11);i++)for(let j=0;j<variants.length;j++){
      const name=variants[(j+i+variants.length)%variants.length];
      select(name);
      const q=timer&&i>=0?gl.createQuery():null;
      if(q)gl.beginQuery(timer.TIME_ELAPSED_EXT,q);
      const start=performance.now();
      if(flora)cull();
      if(name==='reset'||(flora&&name==='before'))r.resetState();
      draw();
      const elapsed=performance.now()-start;
      if(q){gl.endQuery(timer.TIME_ELAPSED_EXT);gpu.push([q,name]);}
      if(i>=0)results[name].cpu.push(elapsed);
    }
    gl.flush();
  }finally{
    select('base');
    for(const {source} of buildings){
      source.attributes={}; // borrowed from the live chunk
      source.dispose();
    }
    r.renderBufferDirect=buffer;
    for(const [name,method] of original)gl[name]=method;
    r.setRenderTarget(prev);
  }
  try{
    if(gpu.length){
      const deadline=performance.now()+15000;
      while(!gl.getQueryParameter(gpu.at(-1)[0],gl.QUERY_RESULT_AVAILABLE)&&performance.now()<deadline)
        await new Promise(resolve=>setTimeout(resolve,16));
      if(!gl.getParameter(timer.GPU_DISJOINT_EXT))for(const [q,name] of gpu)
        if(gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))results[name].gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);
    }
  }finally{for(const [q] of gpu)gl.deleteQuery(q);}
  const median=a=>a.length?+a.sort((a,b)=>a-b)[Math.floor(a.length/2)].toFixed(2):null;
  for(const [name,{cpu,gpu}] of Object.entries(results))results[name]=[median(cpu),median(gpu),gpu.length];
  return {groups,commands,pixels,results,distantMeshes:distantMeshes.length,
    width:target.viewport.z,height:target.viewport.w,samples:target.samples,night:m.uniforms.uNight.value,skin:m.uniforms.uSkin.value};
}
