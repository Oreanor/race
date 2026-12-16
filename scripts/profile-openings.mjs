// Benchmark only. Reconstruct the old branch tables from the same atlas as the build.
export function legacyLookup(openings) {
  const num = n => Number.isInteger(n) ? n.toFixed(1) : String(+n.toFixed(6));
  const table = (name, type, value) => `${type} ${name}(float k) {
    ${openings.map((o,i) => (i===openings.length-1 ? '' : 'if (k < '+i+'.5) ')+'return '+value(o)+';').join('\n')}
  }`;
  return [
    table('openingPane','vec4',o=>'vec4('+o.pane.map(num).join(', ')+')'),
    table('openingGlassAspect','float',o=>num((o.pane[2]-o.pane[0])/(o.pane[3]-o.pane[1])*o.aspect)),
    table('openingAspect','float',o=>num(o.aspect)),
    table('openingRect','vec4',o=>'vec4('+o.rect.map(num).join(', ')+')'),
  ].join('\n');
}

// Runs after the measured drive. Keep camera, uniforms, texture sampling and
// render target identical. Only change the four picture lookup functions.
export async function compareOpenings(legacy, indexed) {
  const map=window.__cityRider.map, {renderer,scene,sceneCamera}=map;
  const mat=map.world.farMat, gl=renderer.getContext();
  const start=mat.fragmentShader.indexOf('vec4 openingPane(');
  const end=mat.fragmentShader.indexOf('// picture k at uv',start);
  if(start<0||end<=start||!mat.uniforms.uTexOn.value) throw Error('Missing opening lookup or unloaded atlas');
  const ref=new mat.constructor();
  ref.vertexShader=mat.vertexShader;
  const normalized=s=>s.replace(/\s+/g,'');
  const sameLookup=normalized(mat.fragmentShader.slice(start,end))===normalized(legacy);
  ref.fragmentShader=sameLookup ? mat.fragmentShader : mat.fragmentShader.slice(0,start)+legacy+'\n'+mat.fragmentShader.slice(end);
  ref.uniforms=mat.uniforms;
  ref.uniformsGroups=mat.uniformsGroups;
  // Optional rejected candidate. Build its own block, without changing production uniforms.
  if(indexed){
    const count=indexed.length;
    const block=source=>source.replace('vec4 uSkinOpt[3];',`
      vec4 uSkinOpt[3];
      vec4 uOpeningPane[${count}];
      vec4 uOpeningRect[${count}];
      vec4 uOpeningAspect[${count}];`);
    ref.vertexShader=block(mat.vertexShader);
    ref.fragmentShader=block(mat.fragmentShader.slice(0,start)+`
      int openingIndex(float k) { return clamp(int(floor(k + 0.5)), 0, ${count-1}); }
      vec4 openingPane(float k) { return uOpeningPane[openingIndex(k)]; }
      float openingGlassAspect(float k) { return uOpeningAspect[openingIndex(k)].y; }
      float openingAspect(float k) { return uOpeningAspect[openingIndex(k)].x; }
      vec4 openingRect(float k) { return uOpeningRect[openingIndex(k)]; }
    `+mat.fragmentShader.slice(end));
    const source=mat.uniformsGroups[0], group=new source.constructor().setName(source.name);
    const vector=source.uniforms[0][0];
    const uniform=values=>new vector.constructor(vector.value.clone().fromArray(values.map(v=>Number(v.toFixed(6)))));
    for(const row of source.uniforms)group.add(row.map(u=>new u.constructor(u.value)));
    group.add(indexed.map(o=>uniform(o.pane)));
    group.add(indexed.map(o=>uniform(o.rect)));
    group.add(indexed.map(({aspect,pane:p})=>uniform([aspect,(p[2]-p[0])/(p[3]-p[1])*aspect,0,0])));
    ref.uniformsGroups=[group];
  }
  ref.side=mat.side;
  ref.defines=mat.defines;
  let sample;
  scene.traverse(obj=>{if(obj.material===mat)sample=obj;});
  if(!sample)throw Error('Missing full facade');
  const probe=sample.clone(false);
  probe.material=ref;
  // Compile against the offscreen format used by the game. Compiling for
  // the canvas first would link another variant during the pixel comparison.
  const before=renderer.getRenderTarget();
  let ready;
  try {
    renderer.setRenderTarget(map.postFx.target);
    ready=renderer.compileAsync(probe,sceneCamera,scene);
  } finally { renderer.setRenderTarget(before); }
  await ready;
  const previous=renderer.getRenderTarget(), target=map.postFx.target;
  const masks=new Map(), meshes=[];
  const {uSkin,uNight}=mat.uniforms, oldSkin=uSkin.value, oldNight=uNight.value;
  const read=material=>{
    for(const obj of meshes)obj.material=material;
    renderer.setRenderTarget(target);
    renderer.render(scene,sceneCamera);
    const [w,h]=[target.viewport.z,target.viewport.w];
    const data=new Float32Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,data);
    if(gl.getError()!==gl.NO_ERROR)throw Error('Facade readback failed');
    return data;
  };
  const diff=(a,b)=>{
    let pixels=0, peak=0;
    for(let i=0;i<a.length;i+=4){
      const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
      if(d>0){ pixels++; peak=Math.max(peak,d); }
    }
    return {pixels,peak};
  };
  try {
    scene.traverse(obj=>{
      if(obj.material===mat)meshes.push(obj);
      else if(obj.isMesh||obj.isLine||obj.isPoints||obj.isSprite){masks.set(obj,obj.layers.mask); obj.layers.mask=0;}
    });
    // If even two unchanged draws differ, isolate the largest visible chunk.
    // Keep the full-scene control in the report. Never subtract noise from a diff.
    const drawn=new Set(), draw=renderer.renderBufferDirect;
    let first;
    try {
      renderer.renderBufferDirect=function(camera,s,g,m,obj){
        if(camera===sceneCamera&&m===mat)drawn.add(obj);
        return draw.apply(this,arguments);
      };
      first=read(mat);
    } finally {renderer.renderBufferDirect=draw;}
    const control=diff(first,read(mat));
    for(const obj of meshes){masks.set(obj,obj.layers.mask);obj.layers.mask=0;}
    const empty=read(mat);
    const largest=[...drawn].sort((a,b)=>b.geometry.attributes.position.count-a.geometry.attributes.position.count)[0];
    for(const obj of meshes)if(!control.pixels||obj===largest)obj.layers.mask=masks.get(obj);
    if(control.pixels)first=read(mat);
    const covered=diff(first,empty).pixels, repeat=diff(first,read(mat));
    const styles=[];
    for(const skin of [0,1,2,3,4])for(const night of [0,1]){
      uSkin.value=skin;
      uNight.value=night;
      styles.push({skin,night,...diff(read(mat),read(ref))});
    }
    // Alternate order at one frozen pose. A 1-pixel read forces completion, so
    // this is end-to-end draw cost including the readback, not a pure GPU timer.
    uSkin.value=oldSkin;
    uNight.value=oldNight;
    const pixel=new Float32Array(4), times=[[],[]];
    for(let i=0;i<18;i++)for(const k of i%2?[1,0]:[0,1]){
      const material=k?mat:ref;
      for(const obj of meshes)obj.material=material;
      renderer.setRenderTarget(target);
      const start=performance.now();
      renderer.render(scene,sceneCamera);
      gl.readPixels(0,0,1,1,gl.RGBA,gl.FLOAT,pixel);
      if(i>=2)times[k].push(performance.now()-start);
    }
    const medianMs=times.map(a=>{a.sort((x,y)=>x-y);return +((a[7]+a[8])/2).toFixed(2);});
    return {covered,control,repeat,styles,sameLookup,referenceMs:medianMs[0],gameMs:medianMs[1]};
  } finally {
    for(const [obj,mask] of masks)obj.layers.mask=mask;
    for(const obj of meshes)obj.material=mat;
    uSkin.value=oldSkin;
    uNight.value=oldNight;
    renderer.setRenderTarget(previous);
    if(indexed)ref.uniformsGroups[0].dispose();
    ref.dispose();
  }
}
