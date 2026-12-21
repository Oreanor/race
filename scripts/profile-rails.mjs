// Disposable benchmark scene only. Keep the same consist and viewpoint in all variants.
function install(bend) {
  const g = window.__cityRider, m = g.map, renderer = m.renderer;
  const layer = m.fused.find(l=>l.id==='trains');
  const [x,y] = g.vehicle.position, h = g.vehicle.heading;
  const p = d => [x+Math.sin(h)*d/(111319.49*Math.cos(y*Math.PI/180)), y+Math.cos(h)*d/111319.49];
  const cars = Array.from({length:6},(_,index)=>({kind:'rail',trainId:'rail-1',index,
    front:p(130-index*13.35),back:p(117-index*13.35),reversed:false}));
  const place = layer.setCars.bind(layer);
  let start;
  const curve = s => {
    const r=85, a=s/r, ahead=98+r*(1-Math.cos(a)), side=r*Math.sin(a);
    const at=p(ahead);
    at[0]+=Math.cos(h)*side/(111319.49*Math.cos(y*Math.PI/180));
    at[1]-=Math.sin(h)*side/111319.49;
    return at;
  };
  layer.setCars = (_, ...args) => {
    if (bend) {
      const s=(performance.now()-start)*.024;
      for(const car of cars) {
        car.front=curve(s-car.index*13.35);
        car.back=curve(s-car.index*13.35-13);
      }
    }
    place(cars,...args);
  };
  const buffer = renderer.renderBufferDirect, filtered = new WeakMap();
  let off, stats;
  // The two overhead ribbons are packed into the road mesh with a unique
  // RGB triplet. Keep cell culling and replace only the selected index prefix.
  function withoutWire(geo) {
    const colors = geo.attributes.aColor?.array, index = geo.index;
    if (!colors || !index || !geo.attributes.aGround) return;
    const start = geo.drawRange.start, end = Math.min(index.count,start+geo.drawRange.count);
    let entry = filtered.get(geo);
    if (entry?.version === index.version && entry.end === end && entry.start === start) return entry;
    const ids=index.array;
    let n=start;
    const wire = j => colors[j*3]===42 && colors[j*3+1]===45 && colors[j*3+2]===48;
    let copy=entry?.copy;
    for (let i=start;i<end;i+=3) {
      if (wire(ids[i]) && wire(ids[i+1]) && wire(ids[i+2])) {
        if (!copy) copy = index.clone();
        continue;
      }
      if(copy) {
        copy.array[n]=ids[i];copy.array[n+1]=ids[i+1];copy.array[n+2]=ids[i+2];
      }
      n+=3;
    }
    if (copy) copy.needsUpdate=true;
    entry={version:index.version,start,end,copy,count:n-start,removed:(end-n)/3};
    filtered.set(geo,entry);
    return entry;
  }
  renderer.renderBufferDirect = function(camera,scene,geo,mat,obj) {
    let owner=obj;
    while (owner.parent && owner!==layer.scene) owner=owner.parent;
    const part = owner===layer.scene ? 'cars' : obj.name==='railMast' ? 'masts'
      : mat.defines?.TRACK != null || mat===m.world.railMat ? 'bed' : null;
    const wire = !part && obj.isMesh && !obj.isInstancedMesh ? withoutWire(geo) : null;
    if (part) {
      const row = stats[part];
      row.draws++;
      row.triangles+=Math.min(geo.drawRange.count,geo.index?.count ?? geo.attributes.position.count)/3*(obj.isInstancedMesh?obj.count:1);
      if (off===part) return;
    }
    if (wire?.removed) {
      stats.wires.triangles+=wire.removed;
      if (off==='wires') {
        const original=geo.index, count=geo.drawRange.count;
        geo.index=wire.copy;
        geo.drawRange.count=wire.count;
        try { return buffer.apply(this,arguments); }
        finally {geo.index=original;geo.drawRange.count=count;}
      }
    }
    return buffer.apply(this,arguments);
  };
  window.phaseRails = mode => {
    start = performance.now();
    window.samples.length = 0;
    off=mode;
    stats=Object.fromEntries(['bed','masts','cars','wires'].map(k=>[k,{draws:0,triangles:0}]));
  };
  window.phaseRails('all');
  window.reportRails = () => {
    const frames=window.samples;
    const p95=key=>{
      const a=frames.map(f=>f[key]).filter(Number.isFinite).sort((a,b)=>a-b);
      return a[Math.ceil(a.length*.95)-1];
    };
    return {off,frames:frames.length,cpu:p95('cpu'),draw:p95('perf.stage.draw'),gpuWindow:p95('gpuWindow'),
      interval:p95('interval'),mean:frames.reduce((s,f)=>s+f.interval,0)/frames.length,
      counts:Object.fromEntries(Object.entries(stats).map(([k,v])=>[k,[v.draws/frames.length,v.triangles/frames.length]]))};
  };
  return {x,y,h,bend};
}

export async function profileRails(evaluate) {
  console.log('rail viewpoint',await evaluate('('+install.toString()+')('+process.argv.includes('--rail-bend')+')'));
  const wait = ms=>new Promise(r=>setTimeout(r,ms));
  await wait(6000);
  for (const phase of ['all','bed','masts','wires','cars','all']) {
    const reset = 'phaseRails('+JSON.stringify(phase)+')';
    await evaluate(reset);
    await wait(1100);
    await evaluate(reset);
    await wait(3500);
    const report = await evaluate('reportRails()');
    console.log('RAIL',JSON.stringify(report,(_,v)=>typeof v==='number'?+v.toFixed(2):v));
    if (!report.frames) throw Error('Empty rail sample');
  }
}
