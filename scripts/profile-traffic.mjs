// Runs in the disposable benchmark page. Drive the real traffic LOD transition
// after the far model has finished fading, then repeat with a fresh nearby spawn.
export async function profileTraffic(cars, checkPixels = false, isolate = false) {
  const {map,vehicle} = window.__cityRider;
  const layer = map.fused.find(l => l.id === 'vehicle');
  const renderer = map.renderer, gl = renderer.getContext();
  const draw = renderer.renderBufferDirect, link = gl.linkProgram, query = gl.getProgramParameter;
  const {heading,position:[lng,lat]} = vehicle;
  const roots = new Map(), records = {}, cold = [];
  const lateMaterials = new Set();
  let phase, since, active, lastDraw, target, pixels, checking = false;
  const next = () => new Promise(requestAnimationFrame);
  const targets = distance => cars.map((car,i) => {
    const side = (i - (cars.length - 1) / 2) * 7, c = Math.cos(heading), s = Math.sin(heading);
    return { car, id:'traffic-check-'+car.id, driver:'', parked:true, heading,
      position:[lng+(s*distance+c*side)/(111319.49*Math.cos(lat*Math.PI/180)),lat+(c*distance-s*side)/111319.49] };
  });
  const spawn = distance => {
    const previous = new Set(layer.scene.children);
    layer.setTargets(targets(distance));
    const groups = layer.scene.children.filter(o => o.isGroup && !previous.has(o));
    if (groups.length !== cars.length) throw Error('Traffic roots unavailable: '+groups.length);
    groups.forEach((root,i) => roots.set(root,cars[i].id));
  };
  const waitFor = async (label, action) => {
    since = performance.now();
    phase = label;
    action();
    do {
      await next();
      if (cars.every(c => records[label+c.id]?.draws)) return;
    } while (performance.now()-since < 15000);
    throw Error('Missing traffic draws for '+label+': '+JSON.stringify(records));
  };
  try {
    gl.linkProgram = function(...args) {
      if (active) {
        active.links++;
        cold.push(lastDraw);
      }
      return link.apply(this,args);
    };
    gl.getProgramParameter = function(...args) {
      if (!active) return query.apply(this,args);
      const t = performance.now(), result = query.apply(this,args);
      active.queryMs += performance.now()-t;
      return result;
    };
    renderer.renderBufferDirect = function(camera,scene,geometry,mat,obj) {
      if (checking || camera !== map.sceneCamera) return draw.apply(this,arguments);
      let root = obj, model;
      while (root && !roots.has(root)) {
        if (root.name === 'car-model') model = root;
        root = root.parent;
      }
      if (!root || !model) return draw.apply(this,arguments);
      const far = model.parent.children[0] === model;
      const key = (far ? 'far' : phase) + roots.get(root);
      if (checkPixels && phase === 'late' && !far && mat.alphaHash) {
        target = renderer.getRenderTarget();
        lateMaterials.add(mat);
      }
      const row = records[key] ??= { draws:0, links:0, queryMs:0, maxMs:0 };
      const vertices = geometry.attributes.position.count;
      const body = mat.isMeshPhongMaterial && !obj.userData.wheelStyle && vertices > 1000;
      lastDraw = { key, vertices, type:mat.type, hashed:mat.alphaHash, cache:mat.customProgramCacheKey().split('|').slice(-4).join('|').slice(-125) };
      active = row;
      const start = performance.now();
      try { return draw.apply(this,arguments); }
      finally {
        active = null;
        const now = performance.now(), ms = now - start;
        row.maxMs = Math.max(row.maxMs, ms);
        if (body && !row.draws++) Object.assign(row,{vertices, hashed:mat.alphaHash, firstMs:ms, appearedMs:now-since});
      }
    };
    await waitFor('far', () => spawn(225));
    const visibleAt = performance.now();
    while (performance.now()-visibleAt < 1200) await next();
    await waitFor('late', () => layer.updateTargets(targets(42)));
    await next();
    if (checkPixels) {
      // Re-render this pose with the former material flags. The extra draws
      // deliberately compile old programs and are excluded from traffic timings.
      if (!target || !lateMaterials.size) throw Error('No detailed traffic to compare');
      const previous = renderer.getRenderTarget();
      const visible = new Map([...roots.keys()].map(root=>[root,root.visible]));
      const show = enabled => { for (const [root,shown] of visible) root.visible = enabled && shown; };
      const paint = [...lateMaterials].filter(m=>m.customProgramCacheKey().includes('.glb'));
      const hash = (value, materials=lateMaterials) => {
        for (const mat of materials) if(mat.alphaHash!==value){ mat.alphaHash = value; mat.needsUpdate = true; }
      };
      const read = () => {
        renderer.setRenderTarget(target);
        renderer.render(map.scene,map.sceneCamera);
        const data = new Float32Array(target.width * target.height * 4);
        gl.readPixels(0,0,target.width,target.height,gl.RGBA,gl.FLOAT,data);
        return data;
      };
      const diff = (a,b) => {
        let count = 0;
        for (let i=0;i<a.length;i+=4) if (a[i]!==b[i] || a[i+1]!==b[i+1] || a[i+2]!==b[i+2]) count++;
        return count;
      };
      checking = true;
      // Other draws can change even on an immediate repeat of the same view.
      // Keep lights, transforms, camera, shaders and target; mask unrelated draws.
      const masked = new Map();
      try {
        if(isolate)map.scene.traverse(obj=>{
          if(!(obj.isMesh||obj.isLine||obj.isPoints||obj.isSprite))return;
          for(let p=obj;p;p=p.parent)if(roots.has(p))return;
          masked.set(obj,obj.layers.mask);
          obj.layers.mask=0;
        });
        const current = read();
        const repeat = diff(current,read());
        show(false);
        const hidden = read(), covered = diff(current,hidden);
        show(true);
        const compare = () => {
          const image=read();
          let max=0, outside=0, aboveByte=0;
          for(let i=0;i<image.length;i+=4){
            const d=Math.max(Math.abs(current[i]-image[i]),Math.abs(current[i+1]-image[i+1]),Math.abs(current[i+2]-image[i+2]));
            if(!d)continue;
            if(d>1/255)aboveByte++;
            if([0,1,2].every(c=>current[i+c]===hidden[i+c]))outside++;
            max=Math.max(max,d);
          }
          return {different:diff(current,image),outside,aboveByte,max};
        };
        hash(false,paint);
        const bodyOnly=compare();
        hash(false);
        pixels = {total:current.length/4, isolated:isolate, covered, repeat, paint:paint.length, bodyOnly, ...compare()};
      } finally {
        for(const [obj,mask] of masked)obj.layers.mask=mask;
        show(true);
        hash(true);
        renderer.setRenderTarget(previous);
        checking = false;
      }
    }
    layer.setTargets([]);
    roots.clear();
    await next();
    await waitFor('immediate', () => spawn(42));
    await next();
    for (const row of Object.values(records)) for (const key of ['firstMs','appearedMs','maxMs','queryMs'])
      row[key] = +row[key].toFixed(2);
    return { records, cold, pixels };
  } finally {
    renderer.renderBufferDirect = draw;
    gl.linkProgram = link;
    gl.getProgramParameter = query;
    layer.setTargets([]);
  }
}
