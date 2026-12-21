// Optional benchmark probes, injected only into the isolated browser.
export function watchLinks({plainPaint,oneStyle,onePaint}) {
  let simplified=0, fixed=0, hashed=0, alreadyHashed=0;
  // Benchmark only. Reuse the traffic variant on opaque parked/showroom paint.
  // Leave the actual player and unrelated scene materials unchanged.
  let restore;
  const setup=onePaint && setInterval(()=>{
    const map=window.__cityRider?.map;
    if(!map?.prepareObject)return;
    clearInterval(setup);
    const original=map.prepareObject;
    restore=()=>{map.prepareObject=original;};
    map.prepareObject=function(root,...rest){
      root.traverse(mesh=>{
        if(!mesh.isMesh)return;
        for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
          if(m.isMeshPhongMaterial&&!m.transparent&&m.customProgramCacheKey().includes('.glb')){
            if(m.alphaHash){alreadyHashed++;continue;}
            m.alphaHash=true;
            m.needsUpdate=true;
            hashed++;
          }
        }
      });
      return original.call(this,root,...rest);
    };
  },50);
  const proto = WebGL2RenderingContext.prototype, src = new WeakMap(), programs = new Map();
  const original = {};
  const hook = (name, fn) => {
    original[name] = proto[name];
    proto[name] = function(...args) {
      return fn(this, original[name], ...args);
    };
  };
  hook('shaderSource', (gl, fn, shader, text) => {
    // Diagnostic only. Leave the lighting, shadows, geometry, material keys and
    // uploads intact. Replace the procedural livery between two Three chunks.
    if(plainPaint && text.includes('uniform vec3 uBodyColor, uGlassTint;')){
      const log=text.indexOf('gl_FragDepth = vIsPerspective');
      const from=text.indexOf('#endif',log), to=text.indexOf('#if defined( USE_COLOR_ALPHA )',from);
      if(log<0||from<0||to<from)throw Error('Missing Phong paint boundaries');
      text=text.slice(0,from+6)+'\n diffuseColor.rgb=uBodyColor; float paintMatte=0.0;\n'+text.slice(to);
      simplified++;
    }
    if(oneStyle && text.includes('float skin = uSkin > 3.5 ? vStyle.x : uSkin;')){
      text=text.replace('float skin = uSkin > 3.5 ? vStyle.x : uSkin;', 'float skin = 0.0;')
        .replace('if (vStyle.y >= 2.0) skin = 2.0;', '');
      fixed++;
    }
    src.set(shader,text);
    return fn.call(gl,shader,text);
  });
  hook('attachShader', (gl, fn, program, shader) => {
    if (!programs.has(program)) programs.set(program,{source:[]});
    programs.get(program).source.push(src.get(shader)??'');
    return fn.call(gl,program,shader);
  });
  const pending = new Map();
  hook('linkProgram',(gl,fn,program)=>{
    const row=programs.get(program);
    const start=performance.now();
    const result=fn.call(gl,program);
    if(row){
      row.start=start;
      row.submit=performance.now()-start;
      if(gl.getExtension('KHR_parallel_shader_compile')) pending.set(program,gl);
    }
    return result;
  });
  hook('deleteProgram',(gl,fn,program)=>{
    pending.delete(program);
    return fn.call(gl,program);
  });
  // Check all programs independently. The game's own .every() stops at the first one.
  const poll=()=>{
    for(const [p,gl] of pending){
      if(!gl.getProgramParameter(p,0x91b1))continue;
      programs.get(p).end=performance.now();
      pending.delete(p);
    }
  };
  const timer=setInterval(poll,150);
  window.linkReport=()=>{
    clearInterval(timer);
    if(setup)clearInterval(setup);
    restore?.();
    poll();
    Object.assign(proto,original);
    const g=window.__cityRider;
    const active=new Map(g.map.renderer.info.programs.map(p=>[p.program,p]));
    const unique=new Set(), groups={}, rows=[], large=[];
    const pairs=new Map(), codes=new WeakMap(), seen=new Set(), names=new WeakMap();
    let pendingAtMenu=0;
    const mask=s=>s.replace(/#define USE_ALPHAHASH\b/g,'').replace(/\s+/g,' ').trim();
    for(const [id,p] of programs){
      if(!p.start)continue;
      const program=active.get(id);
      const body=p.source.join('\n');
      const car=program?.cacheKey.match(/[\w-]+\.glb/)?.[0];
      const name=car?'car':body.includes('uBodyColor')?'paint':program?.name||program?.type||'released';
      const key=name+(body.includes('#define USE_ALPHAHASH')?'/hash':'');
      const code=key+':'+(car??rows.length);
      codes.set(id,code);
      names.set(id,key);
      const norm=mask(body);
      if(!pairs.has(norm))pairs.set(norm,[]);
      pairs.get(norm).push(code);
      if(pending.has(id))pendingAtMenu++;
      const row=groups[key]??={n:0,chars:0,peak:0,duplicates:0,pending:0};
      row.n++;
      row.chars+=body.length;
      if(unique.has(body))row.duplicates++;
      unique.add(body);
      if(!p.end)row.pending++;
      const ms=p.end?Math.round(p.end-p.start):0;
      row.peak=Math.max(row.peak,ms);
      rows.push([key,car??'',Math.round(p.start-g.bootAt),ms,body.length,+p.submit.toFixed(1)]);
      if(name==='ShaderMaterial' && (body.length>40000 || ms>2500)){
        const uniforms=[...body.matchAll(/uniform\s+\w+\s+(u\w+)/g)].map(m=>m[1]);
        large.push([ms,body.length,p.source.map(s=>s.length),[...new Set(uniforms)].slice(0,20),program?.cacheKey.slice(-90)]);
      }
    }
    const similar=[...pairs.values()].filter(items=>items.some(x=>x.includes('/hash:'))&&items.some(x=>!x.includes('/hash:')));
    const use=proto.useProgram;
    proto.useProgram=function(program){
      if(codes.has(program))seen.add(codes.get(program));
      return use.call(this,program);
    };
    const late=[];
    const check=setInterval(()=>{
      for(const [p,gl] of pending)if(gl.getProgramParameter(p,0x91b1)){
        late.push([names.get(p),Math.round(performance.now()-programs.get(p).start)]);
        pending.delete(p);
      }
      if(!pending.size)clearInterval(check);
    },150);
    for(const [id,p] of programs){if(!pending.has(id))programs.delete(id);else p.source=[];}
    window.usedLinks=()=>{
      clearInterval(check);
      proto.useProgram=use;
      return {seen:seen.size,paint:[...seen].filter(n=>n.includes('.glb')).sort(),late,pending:pending.size};
    };
    return {similar,pendingAtMenu,count:rows.length,unique:unique.size,simplified,fixed,hashed,alreadyHashed,groups,large,slow:rows.sort((a,b)=>b[3]-a[3]).slice(0,12),
      cars:rows.filter(r=>r[0].startsWith('car')).sort((a,b)=>a[2]-b[2])};
  };
}

export function watchUpdates(game, frame) {
  const scene=game.map.scene;
  const objects={
    game, scene, world:game.map.world, host:game.sharedTraffic?.host, tiles:game.map.world.root,
    cars:game.combatLayer?.scene, renderer:game.map.renderer,
  };
  const methods={
    scene:'updateMatrixWorld', tiles:'updateMatrixWorld', cars:'updateMatrixWorld', renderer:'render',
    feed:'pumpWorld residentKeys',
    collisions:'update resolve',
    ground:'plantWheels trainBlock waterBridgeSupport',
    combat:'syncExtraTargets updateHealthMarkers updateTrafficMarkers resolveVehicleContacts meterTargets',
    board:'refillMissions updateEventMarkers updateEvents syncMissionVisuals missionAltitude focusGoals',
    coins:'collectRoadPickups updateFieldCoins syncRoadPickups syncRoadPickupSteps',
    sound:'updateTrains soundFrame',
    map:'knockDown updateDamage warmGpu updateLighting placeLamps',
    players:'update', water:'resolve collect collectSteps', travel:'update', emergency:'update',
    trafficNetwork:'beginFrame addFeatures kerbSpots pickupLocations route randomAway', botDriver:'step', vehicle:'step',
    sharedTraffic:'park drive follow trafficSnapshot', combatLayer:'setExtraTargets', trainTraffic:'update poses', places:'paintFuelStations labelServices',
    crime:'hijackHint tickAlarm', host:'canPark hitWalls sightBlocked',
    world:'update featuresOf buildingsNear updateFallen updateFloraDetail cullBuildings cullBeyond',
    game:'updateAim updateFuel hud chaseViewAt updateSelfMarker placeTargetIndicator setMapPinRange',
  };
  for (const [part,names] of Object.entries(methods)){
    const obj=objects[part]??game[part];
    for(const name of names.split(' ')){
      const fn=obj?.[name];
      if(typeof fn!=='function')continue;
      const label='cost.'+part+'.'+name;
      if(name.endsWith('Steps')){
        // Only time actual work. The generator may be suspended across multiple frames.
        obj[name]=function(...args){
          const job=fn.apply(this,args), next=job.next;
          job.next=function(...values){
            const t=performance.now();
            try{return next.apply(this,values);}
            finally{const f=frame(); f[label]=(f[label]??0)+performance.now()-t;}
          };
          return job;
        };
        continue;
      }
      obj[name]=function(...args){
        if(part==='renderer' && (args[0]!==scene || args[1]!==game.map.sceneCamera))return fn.apply(this,args);
        const t=performance.now();
        try{return fn.apply(this,args);}
        finally{
          const f=frame();
          if(name==='drive'&&part==='sharedTraffic') f['cost.phase'+this.frame%3]=performance.now()-t;
          f[label]=(f[label]??0)+performance.now()-t;
        }
      };
    }
  }
}

export function summarizeUpdates(frames){
  const sums={},worst=[];
  for(const [i,f] of frames.entries()){
    const entries=[];
    for(const [name,value] of Object.entries(f)){
      if(!name.startsWith('cost.'))continue;
      const key=name.slice(5);
      const row=sums[key]??={total:0,max:0,over3:0,frames:0};
      row.total+=value;
      row.max=Math.max(row.max,value);
      row.frames++;
      if(value>3)row.over3++;
      if(!['scene','tiles','cars','renderer','world','map.warmGpu','map.updateLighting','map.placeLamps'].some(k=>key===k||key.startsWith(k+'.')))
        entries.push([key,+value.toFixed(2)]);
      delete f[name];
    }
    const dt=frames[i+1]?.interval??0;
    worst.push({ms:Math.round(f.start-frames[0].start),dt:+dt.toFixed(1),game:+(f['perf.stage.game']??0).toFixed(1),
      draw:+(f['perf.stage.draw']??0).toFixed(1),cost:entries.sort((a,b)=>b[1]-a[1]).slice(0,4)});
  }
  // Inclusive times. A nested call is part of its parent, never add them up.
  return {columns:['method','meanPerFrame','max','over3ms','frames','meanWhenCalled'],
    top:Object.entries(sums).sort((a,b)=>b[1].total-a[1].total)
    .map(([k,r])=>[k,+(r.total/frames.length).toFixed(2),+r.max.toFixed(2),r.over3,r.frames,+(r.total/r.frames).toFixed(2)]),
    game:worst.sort((a,b)=>b.game-a.game).slice(0,6),interval:worst.sort((a,b)=>b.dt-a.dt).slice(0,5)};
}
