// Used only inside the disposable desktop benchmark tab. No blocking GPU reads.
function installProbe(isolate, rayCosts) {
  const g = window.__cityRider, m = g.map, w = m.world, gl = m.renderer.getContext();
  const sources = new WeakMap(), programs = new WeakMap();
  const links = [], stalls = [];
  let collapses = 0, updateMax = 0, refreshMax = 0, groundDraws = 0;
  const source = gl.shaderSource, attach = gl.attachShader;
  gl.shaderSource = function(shader, text) {
    const tags = ['#define BROKEN_STREETS', '#define TRACK', '#define GROUND_FIRE', 'startPoint',
      'USE_INSTANCING_COLOR','uLampMap','uFogFar'].filter(tag => text.includes(tag));
    sources.set(shader, [text.match(/#define SHADER_NAME (\w+)/)?.[1], ...tags].filter(Boolean).join(' '));
    return source.apply(this, arguments);
  };
  gl.attachShader = function(program, shader) {
    programs.set(program, ((programs.get(program) ?? '') + ' ' + sources.get(shader)).trim());
    return attach.apply(this, arguments);
  };
  for (const name of ['linkProgram', 'getProgramParameter', 'getUniformLocation', 'useProgram']) {
    const original = gl[name];
    gl[name] = function(program) {
      const start = performance.now(), result = original.apply(this, arguments), ms = performance.now() - start;
      if (name === 'linkProgram') links.push(programs.get(program));
      if (ms > 3) stalls.push({ name, ms, program: programs.get(program) });
      return result;
    };
  }
  const draw = m.renderer.renderBufferDirect;
  const fires = new WeakSet();
  let startTime, firstDraw, fireMs, newFires, reused, previous;
  m.renderer.renderBufferDirect = function(camera, scene, geometry, material) {
    if (!material.defines?.GROUND_FIRE) return draw.apply(this, arguments);
    if (window.skipGroundDraw) return;
    const now = performance.now();
    if (!groundDraws++) firstDraw = now - startTime;
    if (!fires.has(geometry)) {
      fires.add(geometry);
      newFires++;
      if (window.warmFires?.has(geometry)) reused++;
    }
    const value = draw.apply(this, arguments);
    fireMs = Math.max(fireMs, performance.now() - now);
    return value;
  };
  const refresh = w.refreshDamage;
  w.refreshDamage = function(...args) {
    const start = performance.now();
    refresh.apply(this,args);
    refreshMax = Math.max(refreshMax,performance.now()-start);
  };
  const update = w.updateDestruction;
  w.updateDestruction = function(now) {
    const start = performance.now();
    update.call(this, now);
    updateMax = Math.max(updateMax, performance.now() - start);
    collapses += w.destruction?.collapses.length ?? 0;
  };
  const [x,y] = g.vehicle.position, h = g.vehicle.heading;
  const forward = d => [x + Math.sin(h)*d/(111320*Math.cos(y*Math.PI/180)), y + Math.cos(h)*d/111320];
  const dragon = isolate === 'dragon';
  // Keep the entire grid in view even if the dragon starts above the district.
  // Use exposed surfaces so roofs cannot hide the fragment shader workload.
  let exposed = false;
  window.frameGrid = () => {
    exposed = true;
    const center = forward(67), jump = m.jumpTo.bind(m);
    // Look back toward the player so the creature never sits between
    // the camera and the nearest row of fires.
    const view = { center, zoom:18.65, pitch:38, bearing:h*180/Math.PI+180,
      elevation:(m.groundAt(center) ?? 0)+8 };
    m.jumpTo = () => jump(view);
    m.jumpTo();
    return view;
  };
  window.fireGrid = (start,count) => {
    for(let i=start;i<start+count;i++){
      const side = ((i%8)-3.5)*12, distance = 35+Math.floor(i/8)*16;
      const at = forward(distance);
      at[0]+=Math.cos(h)*side/(111320*Math.cos(y*Math.PI/180));
      at[1]-=Math.sin(h)*side/111320;
      const ground=m.groundAt(at)??g.altitude;
      const floor=exposed ? Math.max(ground,w.roofAt(...at,w.uniforms.uExag.value)??ground) : ground;
      w.destruction.groundFires.push({at,floor,radius:12});
    }
  };
  let rayFrames, sourcesByStack, rayGroups, saves, trace = 'world';
  function recordRay(group, ms, result, horizontal) {
    const bucket = rayGroups[group] ??= { count:0, hits:0, ms:0, horizontal:0 };
    bucket.count++;
    bucket.ms += ms;
    if (result) bucket.hits++;
    if (horizontal) bucket.horizontal++;
    const frame = rayFrames[window.samples.length] ??= { count:0, ms:0 };
    frame.count++;
    frame.ms += ms;
    return bucket;
  }
  if (rayCosts) {
    for (const [object,name] of [[g,'snapshot'],[Storage.prototype,'setItem']]) {
      const original = object[name];
      object[name] = function(...args) {
        const start = performance.now();
        try { return original.apply(this,args); } finally {
          if (saves) {
            const stat = saves[name] ??= {count:0,ms:0,max:0};
            const ms = performance.now()-start;
            stat.count++; stat.ms+=ms; stat.max=Math.max(stat.max,ms);
          }
        }
      };
    }
    if (w.footWalls) {
      const prepare = w.footWalls;
      w.footWalls = function(...args) {
        const start = performance.now(), cast = prepare.apply(this,args);
        if (rayGroups) recordRay('pose',performance.now()-start,false,false);
        return (...probe) => {
          const begin = performance.now(), result = cast(...probe);
          if (rayGroups) recordRay('foot',performance.now()-begin,result,true);
          return result;
        };
      };
    }
    const mapRay = m.raycastBuildings;
    m.raycastBuildings = function(...args) {
      const prev = trace;
      trace = args[4] ? 'mark' : 'map';
      try { return mapRay.apply(this,args); } finally { trace = prev; }
    };
  }
  let jets = 0, firstJet, peaks, calls;
  if (dragon) {
    const aim = g.combatLayer.setAim.bind(g.combatLayer);
    const point = forward(85);
    g.combatLayer.setAim = () => aim({ ground: point, altitude: (m.groundAt(point) ?? g.altitude) + 2,
      screen:[innerWidth / 2, innerHeight / 2], wall:true });
    g.combatLayer.setAim();
    const render = g.combatLayer.render;
    g.combatLayer.render = function(...args) {
      const result = render.apply(this, args);
      if (this.flameIntensity() && !jets++) firstJet = performance.now() - startTime;
      return result;
    };
    for (const [object, name] of [[w,'scorchTrees'], [w,'raycastBuildings'], [w,'smallHouse'],
        [m,'markFlameScorch'], [m,'fireFacadesNear']]) {
      const fn = object[name];
      object[name] = function(...args) {
        const start = performance.now(), result = fn.apply(this, args);
        if (peaks) {
          const ms = performance.now() - start;
          peaks[name] = Math.max(peaks[name] ?? 0, ms);
          calls[name] = (calls[name] ?? 0) + 1;
          if (rayCosts && name === 'raycastBuildings') {
            const group = args[5] ? 'shadow' : trace;
            const bucket = recordRay(group,ms,result,args[1] === args[3]);
            // Sparse stacks for attribution only, outside the ray timer.
            if (bucket.count % 97 === 1) {
              const stack = group + ' ' + new Error().stack.split('\n').slice(2,7).join(' ').replaceAll(/https?:[^ ]*?\.js:/g,'');
              sourcesByStack[stack] = (sourcesByStack[stack] ?? 0) + 1;
            }
          }
        }
        return result;
      };
    }
  }
  window.destructionStage = phase => {
    jets = 0; firstJet = null; peaks = {}; calls = {};
    rayFrames = []; sourcesByStack = {}; rayGroups = {}; saves = {};
    startTime = performance.now();
    previous = window.samples.at(-1);
    firstDraw = null;
    newFires = reused = fireMs = 0;
    if (window.glStalls) window.glStalls.length = 0;
    if (window.slowSubmissions) window.slowSubmissions.length = 0;
    links.length = stalls.length = window.samples.length = collapses = updateMax = refreshMax = groundDraws = 0;
    if (phase === 'begin') {
      w.beginDestruction(() => {});
      // The stationary dinosaur normally crushes houses before the first
      // fire command. Separate those fires from the one under measurement.
      if (isolate) {
        const hit = w.destruction.hit.bind(w.destruction);
        w.destruction.hit = impact => !impact.contact && hit(impact);
      }
    }
    if (dragon) g.combatLayer.setFiring(phase.startsWith('fire'));
    else if (phase.startsWith('fire')) {
      const at = forward(24);
      w.destruction.groundFires.push({at, floor: m.groundAt(at) ?? g.altitude, radius: 10});
    }
    if (phase.startsWith('shot')) {
      const at = forward(phase === 'shot' ? 45 : 90);
      w.destruction.hit({at, altitude: (m.groundAt(at) ?? g.altitude) + 2, power: 2.1, radius: 48, fire: true, arrival: 0});
    }
  };
  window.panoramaReport = () => window.samples.slice(0,-1).map((f,i)=>{
    const time=window.samples[i+1].interval;
    const parts=Object.entries(f).filter(([k,v])=>k.startsWith('cost.') && v>=.25);
    return {t:f.start-startTime,time,gap:time-f.cpu,game:f['perf.stage.game'],sim:f['perf.stage.sim'],
      pending:f.pendingGPU,oldest:f.oldestGPU,submissions:f.submissions,switches:f.switches,
      draw:f['perf.stage.draw'],layers:f['perf.stage.layers'],scene:f['perf.stage.scene'],post:f['perf.stage.post'],
      gpu:f.gpuWindow,gl:f.blockedGL??0,calls:f.callsWindow,tri:f.trianglesWindow,bytes:f.uploadBytes,tiles:f.tiles,
      parts:Object.fromEntries(parts.map(([k,v])=>[k.slice(5),v]))};
  });
  window.destructionReport = () => {
    // Intervals end on a tick. The preceding tick is the work that ran.
    const events = window.samples.map((end, i) => {
      const f = window.samples[i - 1] ?? previous;
      if (!f) return null;
      const stages = Object.entries(f).filter(([k]) => k.startsWith('perf.stage.')).sort((a,b) => b[1]-a[1]);
      return { t:f.start-startTime, ms:end.interval, cpu:f.cpu, gap:end.interval-f.cpu,
        vehicle:f['layer-'+m.fused.findIndex(l=>l.id==='vehicle')+'-vehicle'],
        gpuWindow:f.gpuWindow, blockedGL:f.blockedGL, stages:stages.slice(0,3),
        uploads:f.uploadCalls && [f.uploadCalls,f.uploadBytes,f.uploadCost] };
    }).filter(e => e && e.t >= 0);
    const times = events.map(e => e.ms).sort((a,b) => a-b);
    const first = events.slice(0,4);
    const slow = events.sort((a,b) => b.ms-a.ms).slice(0,3);
    const ignition = firstJet == null ? [] : events.filter(e=>e.t <= firstJet && e.t + e.ms >= firstJet);
    const groundIgnition = firstDraw == null ? [] : events.filter(e=>e.t <= firstDraw && e.t + e.ms >= firstDraw);
    const rayTimes = window.samples.map((_,i)=>rayFrames[i]?.ms ?? 0).sort((a,b)=>a-b);
    const rays = rayCosts ? { bySource:rayGroups, saves, stacks:Object.entries(sourcesByStack).sort((a,b)=>b[1]-a[1]).slice(0,5),
      mean:rayTimes.reduce((a,b)=>a+b,0)/rayTimes.length, p95:rayTimes[Math.ceil(rayTimes.length*.95)-1], max:rayTimes.at(-1) } : undefined;
    return { car: g.car.id, startTime, rays, links, stalls, collapses, groundDraws, firstDraw, newFires, reused, fireMs, first, slow, jets, firstJet, ignition, groundIgnition, peaks,
      gl:window.glStalls?.slice(0,6), submissions:window.slowSubmissions?.slice(0,6), updateMax, refreshMax, calls, frames: times.length,
      p95: times[Math.ceil(times.length * 0.95)-1], max: times.at(-1), ruins: w.destruction?.ruins };
  };
}

export async function profileDestruction(evaluate, capture, isolate = false, send) {
  const gaps = [];
  let origin;
  if (send) {
    await send('Performance.enable');
    origin=(await send('Performance.getMetrics')).metrics.find(m=>m.name==='NavigationStart').value*1e6;
    await send('Profiler.enable');
  }
  await evaluate('(' + installProbe.toString() + ')(' + JSON.stringify(isolate) + ',' + process.argv.includes('--ray-costs') + ')');
  if (process.argv.includes('--tower')) {
    const { profileTower } = await import('./profile-tower.mjs');
    await profileTower(evaluate, capture);
    return gaps;
  }
  if (process.argv.includes('--fire-control')) {
    // Measure the draw alone. The smoke, lights, NPCs and all 40 patches
    // keep updating, including when the draw is suppressed.
    const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
    await evaluate("destructionStage('begin')");
    console.log('fire viewpoint',await evaluate("frameGrid()"));
    await wait(4000);
    for (const count of [0,40]) {
      await evaluate("destructionStage('idle');fireGrid(0,"+count+")");
      await wait(3000);
      const sample=await evaluate(`(()=>{
        const r=destructionReport();
        return {count:${count},frames:r.frames,p95:r.p95,max:r.max,slow:r.slow[0],first:r.first[0],
          gl:r.gl,submissions:r.groundDraws,warmed:r.reused,geometries:r.newFires,links:r.links.length};
      })()`);
      console.log('SURGE',JSON.stringify(sample,(_,v)=>typeof v==='number'?+v.toFixed(2):v));
      if (!sample.frames || (count && (sample.warmed!==1 || sample.geometries!==1 || !sample.submissions)))
        throw Error('Ground fire did not reuse the prepared geometry');
    }
    if(capture) await capture('control');
    for (const enabled of [true,false,false,true,false,true,true,false]) {
      await evaluate("window.skipGroundDraw="+!enabled+";fireGrid(0,40)");
      await wait(600);
      await evaluate("destructionStage('idle')");
      await wait(2000);
      const row=await evaluate(`(()=>{
        const r=destructionReport(), s=window.samples.slice(1);
        const quant=(key,q)=>s.map(f=>f[key]??0).sort((a,b)=>a-b)[Math.ceil(q*s.length)-1];
        return {enabled:!window.skipGroundDraw,frames:r.frames,p50:quant('interval',.5),p95:r.p95,max:r.max,
          gpu:quant('gpuWindow',.5),draw:quant('perf.stage.draw',.5),slow:r.slow[0],gl:r.gl,
          submissions:r.groundDraws,fireMs:r.fireMs};
      })()`);
      if(!row.frames || !!row.submissions!==enabled) throw Error('Missing fire control sample');
      console.log('CONTROL',JSON.stringify(row,(_,v)=>typeof v==='number'?+v.toFixed(2):v));
    }
    return gaps;
  }
  if (process.argv.includes('--mass-fire')) {
    await evaluate("destructionStage('begin')");
    if(process.argv.includes('--frame-grid')) console.log('fire viewpoint',await evaluate("frameGrid()"));
    const wait = ms=>new Promise(resolve=>setTimeout(resolve,ms));
    await wait(4000);
    for (let run=0;run<3;run++) {
      for (const [count,start] of [[0,0],[8,0],[40,8]]) {
        await evaluate("destructionStage('idle');fireGrid("+start+","+(count-start)+")");
        await wait(2700);
        const row=await evaluate(`(()=>{
          const r=destructionReport(), s=window.samples.slice(1);
          const quant=(key,q)=>s.map(f=>f[key]??0).sort((a,b)=>a-b)[Math.ceil(q*s.length)-1];
          return {frames:r.frames,p95:r.p95,max:r.max,cpu:quant('cpu',.95),draw:quant('perf.stage.draw',.95),
            gpu:quant('gpuWindow',.95),calls:quant('callsWindow',.5),bytes:quant('uploadBytes',.5),
            groundDraws:r.groundDraws/(r.frames+1),geometries:r.newFires,first:r.first[0],slow:r.slow[0],gl:r.gl,links:r.links.length};
        })()`);
        console.log('GRID',run,count,JSON.stringify(row,(_,v)=>typeof v==='number'?+v.toFixed(2):v));
        if(!row.frames || (count && Math.abs(row.groundDraws-1)>.05)) throw Error('Expected one ground fire draw per frame');
      }
      if(run<2) {
        await wait(11500);
        // A slow frame can clamp the game clock. Wait for the last flame
        // to leave the scene before timing the next zero-fire control.
        for(let i=0;i<30;i++) {
          await evaluate("destructionStage('idle')");
          await wait(400);
          const ready=await evaluate("(()=>{const r=destructionReport();return r.frames && !r.groundDraws})()");
          if(ready) break;
          if(i===29) throw Error('Previous fire still visible');
        }
      }
    }
    return gaps;
  }
  for (const [phase, ms] of [['city', 2500], ['begin', 5000], ...(isolate ? [['idle', 3300]] : []), ['fire', 3300],
    ...(isolate === 'dragon' ? [['release', 1800]] : []), ['fire2', 3300],
    ...(process.argv.includes('--salvos') ? [['release2',1800],['fire3',3300],['release3',1800],['fire4',3300]] : []),
    ['shot', 5400], ['shot2', 5500]]) {
    const record = send && ['idle','fire','fire2','fire3','fire4','shot'].includes(phase);
    if (record) await send('Profiler.start');
    await evaluate('destructionStage(' + JSON.stringify(phase) + ')');
    await new Promise(resolve => setTimeout(resolve, ms));
    const report = await evaluate('destructionReport()');
    if(process.argv.includes('--panorama')) {
      const frames=await evaluate('panoramaReport()');
      console.log('PANO',phase,JSON.stringify(frames,(_,v)=>typeof v==='number'?+v.toFixed(2):v));
    }
    if (record) {
      const {profile} = await send('Profiler.stop');
      const parents=new Map(), frames=new Map();
      for (const {id,callFrame:f,children} of profile.nodes) {
        frames.set(id,(f.functionName||'?')+'@'+f.url.split('/').pop().slice(-15)+':'+(f.lineNumber+1)+':'+(f.columnNumber+1));
        for (const child of children??[]) parents.set(child,id);
      }
      const windows=[{t:0,ms},...report.slow].map(({t,ms})=>({t,ms,hits:new Map()}));
      let t=(profile.startTime-origin)/1000-report.startTime;
      for(let i=0;i<profile.samples.length;i++){
        t+=profile.timeDeltas[i]/1000;
        const id=profile.samples[i];
        const label=frames.get(id)+' '+(frames.get(parents.get(id))??'');
        for(const w of windows)if(t>=w.t && t<w.t+w.ms)w.hits.set(label,(w.hits.get(label)??0)+1);
      }
      for(const w of windows) console.log('CPU',phase,Math.round(w.t),JSON.stringify([...w.hits].sort((a,b)=>b[1]-a[1]).slice(0,16)));
    }
    for (const {gap,t,cpu,ms} of report.slow) {
      if (gap > 40) gaps.push({phase,at:report.startTime+t,cpu,ms});
    }
    console.log('SAMPLE', phase, JSON.stringify(report, (_, v) => typeof v === 'number' ? +v.toFixed(2) : v));
    if (isolate === 'dragon' && phase.startsWith('fire') && !report.jets) throw Error('Dragon did not fire');
    if (isolate && phase === 'fire' && !process.argv.includes('--cold-streets') && report.reused !== 1)
      throw Error('The first ground fire did not reuse its warm geometry');
    if (isolate === true && ((phase === 'idle' || phase === 'begin') && report.groundDraws ||
        phase === 'fire' && !report.newFires)) throw Error('Ground fire was not isolated at ' + phase);
    if (capture && ['city', 'fire', 'shot'].includes(phase)) await capture(phase);
    if (phase==='fire4' && process.argv.includes('--salvo-trials')) {
      const { opaqueOrder } = await import('../src/world3d/map/opaqueOrder.ts');
      const { profileMain } = await import('./profile-main.mjs');
      const {pixels,results}=await evaluate('('+profileMain.toString()+')(false,false,false,false,false,'+opaqueOrder.toString()+')');
      console.log('TRIAL cars',JSON.stringify({pixels,results}));
    }
    if (!report.frames || (isolate !== 'dragon' && ((phase === 'fire' && !report.groundDraws) || (phase === 'shot' && !report.collapses)))) {
      throw Error('Empty destruction probe at ' + phase);
    }
  }
  return gaps;
}
