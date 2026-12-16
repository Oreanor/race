// Executed inside the disposable Edge profile. Reuse the same camera, lights,
// materials and vertex attributes, with independent index buffers for each path.
export function profileVisibility() {
  const { world, scene, renderer, sceneCamera, nearShadow, sunShadow, uniforms } = window.__cityRider.map;
  const target = window.sceneTarget, prev = renderer.getRenderTarget();
  const gl = renderer.getContext(), tiles = [], meshes = [];
  const shadows = [nearShadow, sunShadow];
  const checks = shadows.map(s => s.buildingInView);
  const counts = shadows.map(s => s.propCount);
  let scratchBytes = 0, metadataBytes = 0;
  for (const tile of world.tiles.values()) {
    const old = [];
    for (const mesh of tile.group.children) {
      const current = mesh.geometry;
      if (!current || !tile.surfaces.includes(current)) continue;
      const selection = current.userData.selection;
      if (selection) {
        metadataBytes += selection.cells.boxes.byteLength + selection.cells.ends.byteLength;
        if (selection.partial) scratchBytes += selection.source.byteLength;
      }
      if (!tile.group.visible) continue;
      const full = new current.constructor();
      full.attributes = { ...current.attributes };
      full.boundingBox = current.boundingBox;
      full.boundingSphere = current.boundingSphere;
      full.userData.groundSpan = current.userData.groundSpan;
      full.setIndex(new current.index.constructor(selection?.source ?? current.index.array, 1));
      if (!current.attributes.aShore) old.push(full);
      meshes.push({mesh, current, full});
    }
    if (tile.group.visible) tiles.push({tile, current:tile.surfaces, old});
  }
  if (!meshes.some(m => m.current.userData.selection)) throw Error('Missing surface cells');
  const select = fast => {
    for (const {mesh,current,full} of meshes) mesh.geometry = fast ? current : full;
    for (const {tile,current,old} of tiles) tile.surfaces = fast ? current : old;
    for (let i=0; i<2; i++) {
      shadows[i].buildingInView = fast ? checks[i] : () => true;
      shadows[i].propCount = fast ? counts[i] : function(mesh) {
        return counts[i].call(this,mesh) ? mesh.count : 0;
      };
    }
  };
  const main = () => {
    world.cullBuildings(sceneCamera.projectionMatrix, uniforms.uCameraPos.value,
      uniforms.uFogNear.value * .15 + uniforms.uFogFar.value * .85);
    renderer.setRenderTarget(target);
    renderer.render(scene,sceneCamera);
  };
  const near = () => nearShadow.draw(renderer,scene);
  const wide = () => sunShadow.draw(renderer,world.root);
  const read = () => {
    near(); wide(); main();
    const data = new Float32Array(target.width * target.height * 4);
    gl.readPixels(0,0,target.width,target.height,gl.RGBA,gl.FLOAT,data);
    if (!data.some((v,i)=>i%4!==3 && v>0)) throw Error('Empty frame readback');
    return data;
  };
  try {
    const results = { scratchBytes, metadataBytes, pixels:target.width * target.height, different:0 };
    for (const [name,draw] of Object.entries({main,near,wide})) {
      const times = [[],[]], triangles = [], calls = [];
      for (let i=-3;i<15;i++) for (const p of i%2?[1,0]:[0,1]) {
        select(p);
        gl.finish();
        const start = performance.now();
        draw();
        if (i>=0) times[p].push(performance.now()-start);
        triangles[p] = renderer.info.render.triangles;
        calls[p] = renderer.info.render.calls;
      }
      results[name] = {triangles,calls,medianMs:times.map(a=>+a.sort((x,y)=>x-y)[7].toFixed(2))};
    }
    select(false);
    const a=read();
    select(true);
    const b=read();
    for (let i=0; i<a.length; i+=4) if (a[i]!==b[i] || a[i+1]!==b[i+1] || a[i+2]!==b[i+2]) results.different++;
    return results;
  } finally {
    select(true);
    renderer.setRenderTarget(prev);
    for (const {full} of meshes) {
      full.attributes = {};
      full.dispose();
    }
  }
}
