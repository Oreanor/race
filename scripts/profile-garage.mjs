// Disposable browser only. Select each road model on the actual player layer,
// without purchasing anything or writing to the player's save. The reference
// draws intentionally compile the old opaque variants after the warm check.
export async function checkGarage(cars) {
  const {map,car:original}=window.__cityRider;
  const layer=map.fused.find(l=>l.id==='vehicle');
  const {scene,renderer,sceneCamera}=map, gl=renderer.getContext();
  const next=()=>new Promise(requestAnimationFrame);
  const links=[], drawn=new Set(), painted=new Set(), differences=[];
  const root=layer.scene.children.find(obj=>obj.children[0]?.userData.roadModel===original.path);
  if(!root)throw Error('Missing selected model '+original.path);
  const draw=renderer.renderBufferDirect, link=gl.linkProgram;
  let active,checking=false,covered=0;
  try {
    renderer.renderBufferDirect=function(camera,s,g,mat,obj) {
      if(checking || camera!==sceneCamera)return draw.apply(this,arguments);
      let parent=obj;
      while(parent&&parent!==root)parent=parent.parent;
      if(parent){
        active=root.children[0]?.userData.roadModel;
        if(active)drawn.add(active);
      }
      try{return draw.apply(this,arguments);}
      finally{active=null;}
    };
    gl.linkProgram=function(...args){
      if(active)links.push(active);
      return link.apply(this,args);
    };
    for(const car of cars){
      layer.setCar(car);
      const start=performance.now();
      do {
        await next();
        if(performance.now()-start>4000)throw Error('No player draw for '+car.path);
      } while(!drawn.has(car.path));
      const paint=new Set();
      root.traverseVisible(obj=>{
        if(!obj.isMesh)return;
        for(const m of Array.isArray(obj.material)?obj.material:[obj.material]){
          if(m.isMeshPhongMaterial && m.alphaHash && m.customProgramCacheKey().includes('.glb'))paint.add(m);
        }
      });
      if(!paint.size)continue;
      painted.add(car.path);
      checking=true;
      const masks=new Map(), target=map.postFx.target, previous=renderer.getRenderTarget();
      const w=target.viewport.z,h=target.viewport.w;
      const read=()=>{
        renderer.setRenderTarget(target);
        renderer.render(scene,sceneCamera);
        const data=new Float32Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,data);
        if(gl.getError()!==gl.NO_ERROR)throw Error('Car readback failed');
        return data;
      };
      const count=(a,b)=>{
        let n=0;
        for(let i=0;i<a.length;i+=4)if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2])n++;
        return n;
      };
      const hash=on=>{for(const m of paint){m.alphaHash=on;m.needsUpdate=true;}};
      try {
        scene.traverse(obj=>{
          if(!(obj.isMesh||obj.isLine||obj.isPoints||obj.isSprite))return;
          for(let p=obj;p;p=p.parent)if(p===root)return;
          masks.set(obj,obj.layers.mask);
          obj.layers.mask=0;
        });
        const current=read();
        for(const m of paint)m.visible=false;
        const pixels=count(current,read());
        covered+=pixels;
        for(const m of paint)m.visible=true;
        hash(false);
        const different=count(current,read());
        if(!pixels||different)differences.push({car:car.id,pixels,different});
      } finally {
        for(const [obj,mask] of masks)obj.layers.mask=mask;
        for(const m of paint)m.visible=true;
        hash(true);
        renderer.setRenderTarget(previous);
        checking=false;
      }
    }
    return {selected:drawn.size,painted:painted.size,covered,differences,links};
  } finally {
    renderer.renderBufferDirect=draw;
    gl.linkProgram=link;
    layer.setCar(original);
  }
}
