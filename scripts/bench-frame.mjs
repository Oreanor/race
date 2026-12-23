// Windows, Node 26. Run npm run build first. Only the disposable browser profile
// and the Next server launched by this script are used.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { watchLinks, watchUpdates, summarizeUpdates } from './profile-costs.mjs';
import { profileMain } from './profile-main.mjs';
import { watchSurfaces } from './profile-surfaces.mjs';
import { profileVisibility } from './profile-visibility.mjs';
import { profileTraffic } from './profile-traffic.mjs';

// --fixed holds pose AND quality. --fixed-pose keeps the game's adaptive quality.
// Example: node scripts/bench-frame.mjs --fixed-pose --viewport=1920x1080 --dpr=1
const option = (key, fallback) => process.argv.find(arg=>arg.startsWith(key+'='))?.slice(key.length+1) ?? fallback;
const viewport = option('--viewport', '1280x720');
const dpr = Number(option('--dpr', '1'));
if (!/^[1-9]\d*x[1-9]\d*$/.test(viewport) || !Number.isFinite(dpr) || dpr <= 0) throw Error('Expected --viewport=WIDTHxHEIGHT and a positive --dpr');
const [width, height] = viewport.split('x').map(Number);
const allocations = process.argv.includes('--alloc');
const destructionProbe = process.argv.includes('--destruction-probe');
const railProbe = option('--rail-probe','');
const traceDestruction = destructionProbe && process.argv.includes('--trace-gaps');
const gapEvents = [];
const dragonFire = process.argv.includes('--dragon-fire');
const qualityCheck = process.argv.includes('--quality-check');
const indexCheck = process.argv.includes('--index-check');
const surfaceControl = process.argv.includes('--surface-control');
const surfaceCheck = surfaceControl || process.argv.includes('--surface-check');
const visibilityControl = process.argv.includes('--visibility-control');
if (visibilityControl && process.argv.includes('--visibility-check')) throw Error('Run the visibility control separately');
const spawnCars = process.argv.includes('--spawn');
const isolateTraffic = process.argv.includes('--isolated-traffic');
const checkPixels = isolateTraffic || process.argv.includes('--traffic-pixels');
const trafficCheck = checkPixels || process.argv.includes('--traffic-check');
const trainCheck = process.argv.includes('--train-check');
if (trainCheck && (!process.argv.includes('--render') || !process.argv.includes('--gl-stalls')))
  throw Error('Use --train-check with --render --gl-stalls');
const rig = process.argv.find(arg=>arg.startsWith('--rig='))?.slice(6) || (process.argv.includes('--rig')?'36':null);
if(rig && spawnCars)throw Error('Use --rig and --spawn in separate runs');
const floraCheck=process.argv.includes('--flora-check'), facadeCheck=process.argv.includes('--facade-check');
const distantCheck=process.argv.includes('--distant-check');
if(!distantCheck&&(process.argv.includes('--distant-probe')||process.argv.includes('--styles-check')))
  throw Error('Use --distant-check --gpu --render to compare facade styles or visibility');
if([floraCheck,facadeCheck,distantCheck].filter(Boolean).length>1)throw Error('Compare one change at a time');
if((floraCheck||facadeCheck||distantCheck)&&(!process.argv.includes('--gpu')||!process.argv.includes('--render')))throw Error('Scene comparisons require --gpu --render');
let fixtures;
if (spawnCars || rig || trafficCheck) {
  await import('../tests/register-game.mjs');
  const {cars} = await import('../src/config/vehicle.config.ts');
  fixtures=(trafficCheck?['03','19','10']:rig?[rig]:['04','24']).map(id=>cars.find(car=>car.id===id));
  if(fixtures.some(c=>!c))throw Error('Missing traffic fixture');
}
function reportAllocations({head}) {
  const rows=[];
  function visit(node, parent) {
    const f=node.callFrame;
    const location=[f.functionName||'anonymous', f.url.split('/').pop(), f.lineNumber+1, f.columnNumber+1].join(':');
    if(node.selfSize) rows.push([node.selfSize,location,parent]);
    for (const child of node.children) visit(child, location);
  }
  visit(head,'');
  console.log('allocationKiB',Math.round(rows.reduce((n,r)=>n+r[0],0)/1024));
  for(const [bytes,site,parent] of rows.sort((a,b)=>b[0]-a[0]).slice(0,14))
    console.log('alloc',Math.round(bytes/1024),site,'from',parent);
}

function reportPauses(frames, gc, mark, start) {
  if (!mark) throw Error('Missing trace clock marker');
  const events=gc.filter(e=>e.pid===mark.pid && e.tid===mark.tid).sort((a,b)=>a.ts-b.ts);
  const intervals=[];
  // reportFrame timestamps are frame starts. Charge the following interval
  // to the CPU stages of the preceding sample. Clip and union nested GC.
  for(let i=1;i<frames.length;i++){
    const f=frames[i-1], dt=frames[i].interval;
    const left=mark.ts+(f.start-start)*1000,right=left+dt*1000;
    if(left<mark.ts) continue;
    let end=left,us=0;
    for(const e of events){
      if(e.ts>=right) break;
      const until=Math.min(right,e.ts+e.dur);
      us+=Math.max(0,until-Math.max(end,e.ts));
      end=Math.max(end,until);
    }
    intervals.push({dt,gc:us/1000,cpu:f.cpu,draw:f['perf.stage.draw'],shadows:f['perf.stage.shadows'],game:f['perf.stage.game'],
      warm:f['perf.stage.warm'],meshes:f.warmMeshes??0,upload:f.uploadMs??0,blockedGL:f.blockedGL});
  }
  const slow=intervals.filter(f=>f.dt>1000/30);
  console.log('pauses',JSON.stringify({frames:intervals.length,slow:slow.length,
    slowWithGC:slow.filter(f=>f.gc>0).length,slowWith5msGC:slow.filter(f=>f.gc>=5).length,
    mainMs:+intervals.reduce((s,f)=>s+f.gc,0).toFixed(2),peakMs:+Math.max(...intervals.map(f=>f.gc)).toFixed(2),
    worst:intervals.sort((a,b)=>b.dt-a.dt).slice(0,6)},(_,v)=>typeof v==='number'?+v.toFixed(2):v));
}

const portProbe = createServer().listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const port = portProbe.address().port;
portProbe.close();
const origin = 'http://127.0.0.1:' + port;
const profile = await mkdtemp(join(tmpdir(), 'cityrider-frame-'));
const server = spawn(process.execPath, [fileURLToPath(import.meta.resolve('next/dist/bin/next')),'start','-H','127.0.0.1','-p',String(port)],
  { windowsHide:true, stdio:'inherit' });
let browser, ws, send, counters;
async function until(fn, ms) {
  const end = Date.now()+ms;
  while (Date.now()<end) {
    const value = await fn();
    if (value) return value;
    await sleep(500);
  }
  throw Error('Timed out: '+String(fn).slice(0,110));
}
try {
  await until(() => fetch(origin).then(r=>r.ok).catch(()=>false),30000);
  browser = spawn(process.env.EDGE_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new','--no-first-run','--disable-background-networking','--remote-debugging-port=0',
    '--user-data-dir='+profile,'--window-size='+width+','+height,'about:blank',
  ],{windowsHide:true,stdio:'ignore'});
  const debug = await until(async()=> (await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(()=>'' )).split('\n')[0],20000);
  const target = await until(async()=> (await (await fetch('http://127.0.0.1:'+debug.trim()+'/json/list')).json()).find(p=>p.type==='page'),10000);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await once(ws,'open');
  let serial=0, mark;
  const pending = new Map(), gc = [];
  ws.onmessage = ({data})=>{
    const msg=JSON.parse(data);
    if (msg.id) pending.get(msg.id)?.(msg);
    if(msg.method==='Runtime.consoleAPICalled' && msg.params.type==='error') {
      const error=msg.params.args.map(a=>a.value||a.description).join(' ');
      if(/Shader Error|VALIDATE_STATUS|Could not compile/i.test(error)){
        console.error(error.slice(0,2000));
        process.exitCode=1;
      }
    }
    if (msg.method==='Runtime.exceptionThrown') console.warn(msg.params.exceptionDetails.exception?.description?.slice(0,240));
    if (msg.method==='Tracing.dataCollected') for (const e of msg.params.value) {
      if(e.name==='cityrider-start') mark=e;
      if (traceDestruction && e.ph === 'X' && e.dur >= 3000)
        gapEvents.push({pid:e.pid,tid:e.tid,name:e.name,ts:e.ts,dur:e.dur,tdur:e.tdur});
      if (e.ph==='X' && ['MinorGC','MajorGC'].includes(e.name)) gc.push(e);
    }
    if (msg.method==='Tracing.tracingComplete') gc.done=true;
  };
  send = (method,params={},timeoutMs)=>new Promise((resolve,reject)=>{
    const id=++serial;
    const timer=setTimeout(()=>{pending.delete(id); reject(Error(method+' timeout'));},
      timeoutMs ?? (method==='Runtime.evaluate'||method==='Input.dispatchKeyEvent'?120000:45000));
    pending.set(id,msg=>{ clearTimeout(timer); pending.delete(id); msg.error ? reject(Error(msg.error.message)) : resolve(msg.result); });
    ws.send(JSON.stringify({id,method,params}));
  });
  const evaluate=async (expression,timeoutMs)=>{
    const reply=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true},timeoutMs);
    if(reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description);
    return reply.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:dpr,mobile:false});
  await send('Page.addScriptToEvaluateOnNewDocument',{source:"performance.setResourceTimingBufferSize(4000);localStorage.setItem('cityRider.introSeen','1')"});
  if (process.argv.includes('--no-multi')) await send('Page.addScriptToEvaluateOnNewDocument',{source:`{
    const proto=WebGL2RenderingContext.prototype, get=proto.getExtension;
    proto.getExtension=function(name){return name==='WEBGL_multi_draw'?null:get.call(this,name);};
  }`});
  if (qualityCheck) await send('Page.addScriptToEvaluateOnNewDocument',{source:
    "localStorage.setItem('cityRider.settings', JSON.stringify({quality:'high'}))"});
  if (process.argv.includes('--pinned-map')) {
    // Same map edition as scripts/city-samples.mjs. Only the manifest is pinned.
    const version='20261122_124456_pt';
    const url='https://tiles.openfreemap.org/planet';
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`{
      const fetchOriginal=window.fetch;
      window.fetch=(input,init)=>input===${JSON.stringify(url)}
        ? Promise.resolve(Response.json({tiles:[${JSON.stringify(url+'/'+version+'/{z}/{x}/{y}.pbf')}] }))
        : fetchOriginal(input,init);
    }`});
    console.log('pinned manifest',version);
  }
  if(visibilityControl)await send('Page.addScriptToEvaluateOnNewDocument',{source:`
    (function control(){
      const m = window.__cityRider?.map;
      if (!m?.world) { requestAnimationFrame(control); return; }
      const {world} = m;
      const mesh = world.mesh;
      world.mesh = function(data,...args) {
        return mesh.call(this, {...data,cells:undefined},...args);
      };
      for (const shadow of [m.sunShadow,m.nearShadow]) {
        shadow.buildingInView = () => true;
        const count = shadow.propCount;
        shadow.propCount = function(obj) { return count.call(this,obj) ? obj.count : 0; };
      }
      window.visibilityControl = true;
    })()`});
  if(surfaceCheck)await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+watchSurfaces.toString()+')('+surfaceControl+')'});
  if(indexCheck)await send('Page.addScriptToEvaluateOnNewDocument',{source:`
    (function watch(){
      const world=window.__cityRider?.map?.world;
      if(!world){requestAnimationFrame(watch);return;}
      const add=world.addChunk, times=[];
      world.addChunk=function(live,chunk){
        const start=performance.now();
        add.call(this,live,chunk);
        times.push(performance.now()-start);
      };
      window.checkChunkInstall=()=>{
        world.addChunk=add;
        const live=world.tiles.get('14/7808/6190');
        if(!live)throw Error('Missing Coimbra test tile');
        const chunks=live.data.buildings.chunks;
        // Repeat CPU installation on a detached tile, without queuing GPU uploads.
        const isolated=Object.create(world);
        isolated.onMesh=()=>{};
        const replay=[];
        let triangles,extraBytes,prepared;
        for(let i=-6;i<31;i++){
          const copy={group:new live.group.constructor(),bytes:0,buildings:[],disposables:[]};
          const start=performance.now();
          for(const chunk of chunks)add.call(isolated,copy,chunk);
          if(i>=0)replay.push(performance.now()-start);
          triangles=copy.buildings.reduce((n,m)=>n+m.geometry.userData.fullIndexCount/3,0);
          extraBytes=copy.bytes;
          prepared=copy.buildings.filter((m,j)=>m.geometry.index.array===chunks[j].facadeIndex?.array).length;
          for(const g of copy.disposables)g.dispose();
        }
        const summary=a=>{
          a.sort((x,y)=>x-y);
          return {count:a.length,total:a.reduce((s,n)=>s+n,0),median:a[Math.floor(a.length/2)],p95:a[Math.ceil(.95*a.length)-1],max:a.at(-1)};
        };
        return {key:live.key,lite:live.data.lite,skin:world.uniforms.uSkin.value,chunks:chunks.length,
          triangles,prepared,extraBytes,transferBytes:live.data.bufferBytes,residentBytes:live.bytes,
          startup:summary(times),replay:summary(replay)};
      };
    })()`});
  const costs=process.argv.includes('--costs');
  const plainPaint=process.argv.includes('--plain-paint-probe');
  const oneStyle=process.argv.includes('--one-style-probe'),onePaint=process.argv.includes('--one-paint-probe');
  const probes=[plainPaint,oneStyle,onePaint].filter(Boolean).length;
  if(probes>1 || (probes&&!costs))throw Error('Use --costs with at most one shader probe');
  if(costs) await send('Page.addScriptToEvaluateOnNewDocument',{source:'('+watchLinks.toString()+')('+JSON.stringify({plainPaint,oneStyle,onePaint})+')'});
  const retryCheck = process.argv.includes('--retry-check');
  if (retryCheck) await send('Page.addScriptToEvaluateOnNewDocument',{source:`{
    const original = window.fetch;
    window.retryProbe = {requests:0,clicked:false};
    window.fetch = (input,init) => {
      if(new URL(input.url ?? input, location.href).pathname.endsWith('/models/howler.glb')
          && ++retryProbe.requests===1) return Promise.resolve(new Response(null,{status:503}));
      return original(input,init);
    };
  }`});
  const railPose = railProbe === 'station' ? {position:[-122.38334477,37.74464440], heading:124.57*Math.PI/180}
    : railProbe === 'line' ? {position:[-8.42516184,40.21067098], heading:5.19*Math.PI/180} : null;
  if (railProbe && !railPose) throw Error('Expected --rail-probe=line or --rail-probe=station');
  const at = railPose ? railPose.position.join(',')+'&heading='+railPose.heading*180/Math.PI : '-8.4292,40.2082';
  await send('Page.navigate',{url:origin+'/?at='+at+'&perf'});
  const state = () => evaluate(`(()=>{const g=window.__cityRider;return {ready:!!g?.map?.perfMonitor,driving:g?.driving,paused:g?.paused,approach:!!g?.approachFrom,tiles:g?.map?.world?.tileKeys().length,roads:g?.cachedRoads?.length,elapsed:g&&Math.round(performance.now()-g.bootAt),streets:g?.map?.startupShare(g.vehicle.position),ui:document.body?.innerText.slice(0,24)}})()`);
  let checks=0;
  const boot = {peakQueue:0,peakTiles:0,peakMiB:0};
  const sampleBoot = async () => {
    const s = await state();
    if (retryCheck && !s.ready) await evaluate(`(()=>{
      const button=document.querySelector('.loading-screen-caption button');
      if (button && (!button.parentElement.textContent.includes('Howler') || retryProbe.clicked && retryProbe.requests>1))
        throw Error('Unexpected loading error: '+button.parentElement.textContent);
      if(!retryProbe.clicked && button?.parentElement.textContent.includes('Howler')){
        retryProbe.clicked=true;
        button.click();
      }
    })()`);
    const m = await evaluate('(()=>{const m=window.__cityRider?.map;return {queue:m?.gpuWarmQueue?.length??0,mib:m?.world?.stats()?.residentMB??0}})()');
    boot.peakQueue=Math.max(boot.peakQueue,m.queue);
    boot.peakTiles=Math.max(boot.peakTiles,s.tiles??0);
    boot.peakMiB=Math.max(boot.peakMiB,m.mib);
    if (!(checks++%15)) {
      console.log({...s,...m});
      if(process.argv.includes('--boot-trace')) console.log('bootTrace',JSON.stringify(await evaluate(`(()=>{
        const g=window.__cityRider,m=g?.map;
        if(!m)return {};
        const waiting={};
        for(const mesh of m.gpuWarmQueue){
          const id=mesh.isInstancedMesh?(mesh.instanceColor?2:1):0;
          const state=m.startupWarmVariants.get(mesh.material)?.get(id);
          const phase=!state?'unseen':state.pending.length?'linking':'linked';
          waiting[phase]=(waiting[phase]??0)+1;
        }
        return {waiting,first:m.gpuWarmQueue[0]?.name,fence:!!m.gpuWarmFence,submitted:m.gpuWarmSubmitted.length,
          hidden:document.hidden,calm:m.streamCalm,starting:m.starting,settled:g.feed.settleFrames,
          ageMs:Math.round(performance.now()-m.lastStartupFrame),models:performance.getEntriesByType('resource').filter(r=>r.name.endsWith('.glb')).length};
      })()`)));
    }
    return {...s,...m};
  };
  // The menu comes up without a city. A new profile must pay for its starter before "Let's go"
  // sends for one; what is timed is the way from the page to the landing map.
  await until(() => evaluate(`(() => {
    const go = document.querySelector('.intro .drive');
    if (go && !go.disabled) { go.click(); return true; }
    document.querySelector('.intro .car-buy button:first-child:not(:disabled)')?.click();
    return false;
  })()`), 60000);
  const menu = await until(async()=>{const s=await sampleBoot(); return s.ready && s;},240000);
  if(costs){
    const report=await evaluate('linkReport()');
    console.log('shaderCosts',JSON.stringify(report));
    if((plainPaint&&!report.simplified)||(oneStyle&&!report.fixed)||(onePaint&&!report.hashed&&!report.alreadyHashed))
      throw Error('Shader probe did not affect any material');
  }
  let garageCars;
  // over the landing map the streets' detail and the vehicles are still coming in; the drive waits for them
  await until(() => evaluate('window.__cityRider.driveReady()'), 60000);
  if(process.argv.includes('--garage-check')){
    await import('../tests/register-game.mjs');
    const {cars,isWheeledCar}=await import('../src/config/vehicle.config.ts');
    garageCars=cars.filter(car=>isWheeledCar(car.id));
    const paths=garageCars.map(c=>c.path);
    const files=await evaluate("performance.getEntriesByType('resource').filter(r=>r.name.endsWith('.glb')&&r.decodedBodySize>0).map(r=>new URL(r.name).pathname)");
    const missing=paths.flatMap(p=>[p,p.replace('/models/','/models/lod/')]).filter(p=>!files.includes(p));
    console.log('garageMenu',JSON.stringify({road:paths.length,missing}));
    if(missing.length)throw Error('Missing road assets before the drive');
  }
  if (retryCheck) {
    const probe = await evaluate('retryProbe');
    console.log('retryCheck', JSON.stringify(probe));
    if (!probe.clicked || probe.requests !== 2) throw Error('Expected one failed GLB and one successful retry');
  }
  const restCheck = async name => {
    await sleep(2500);
    const report = await evaluate(`(async()=>{
      const g=__cityRider,m=g.map,r=m.renderer,original=r.render;
      let draws=0;
      r.render=function(s,c,...args){
        if(s===m.scene&&c===m.sceneCamera) draws++;
        return original.call(this,s,c,...args);
      };
      const frame=m.renderFrame;
      const measure=async()=>{
        draws=0;
        const start=performance.now();
        await new Promise(resolve=>setTimeout(resolve,5000));
        return {draws,hz:draws*1000/(performance.now()-start),paused:g.paused,driving:g.driving,queue:m.gpuWarmQueue.length};
      };
      try {
        const normal=await measure();
        m.renderFrame=function(ms){return frame.call(this,ms,false)};
        return {normal,uncapped:await measure()};
      } finally { r.render=original; m.renderFrame=frame; }
    })()`);
    console.log('restCheck',name,JSON.stringify(report));
    if(report.normal.hz>21 || report.normal.hz===0 || report.normal.paused!==(name==='pause'))
      throw Error('Unexpected resting draw rate or state in '+name);
  };
  if(process.argv.includes('--rest-check')) await restCheck('menu');
  if(indexCheck)console.log('indexCheck',JSON.stringify(await evaluate('checkChunkInstall()')));
  if(surfaceCheck)console.log('surfaceCheck',JSON.stringify(await evaluate('reportSurfaces(true)')));
  const key=type=>send('Input.dispatchKeyEvent',{type,code:'KeyW',key:'w',windowsVirtualKeyCode:87});
  if (destructionProbe) {
    await import('../tests/register-game.mjs');
    const { cars } = await import('../src/config/vehicle.config.ts');
    const { DINO_ID, DRAGON_ID } = await import('../src/game/mech/MechSpec.ts');
    // Same beast and position for both runs. Only the disposable benchmark profile changes.
    await evaluate(`(car => {
      const g = __cityRider;
      if (${process.argv.includes('--cold-streets')}) g.map.world.destructionSamples = undefined;
      if (${dragonFire || process.argv.includes('--first-fire')}) {
        const renderer = g.map.renderer, draw = renderer.renderBufferDirect;
        window.warmFires = new WeakSet();
        renderer.renderBufferDirect = function(camera, scene, geometry, material) {
          if (material.defines?.GROUND_FIRE && this.getRenderTarget()) window.warmFires.add(geometry);
          return draw.apply(this, arguments);
        };
        window.endWarmProbe = () => { renderer.renderBufferDirect = draw; };
      }
      g.garage.add(car.id);
      g.setCar(car);
      if (${process.argv.includes('--day')}) g.map.setTimeMode('day');
    })(${JSON.stringify(cars.find(c => c.id === (dragonFire ? DRAGON_ID : DINO_ID)))})`);
  }
  if (railPose) await evaluate(`__cityRider.resumeFrom(${JSON.stringify(railPose)})`);
  else if (process.argv.includes('--fixed') || process.argv.includes('--fixed-pose')) await evaluate(`__cityRider.resumeFrom({
    position:[-8.429941534996033,40.21217853734595],heading:-0.604
  })`);
  await key('keyDown'); await key('keyUp');
  const control = await until(async()=>{const s=await sampleBoot();return s.driving&&!s.paused&&!s.approach&&s;},90000);
  console.log('boot',JSON.stringify({...boot,menuMs:menu.elapsed,controlMs:control.elapsed,queueAtControl:control.queue,viewport,dpr}));
  const resources=()=>evaluate(`(()=>{
    const groups={};
    for(const entry of performance.getEntriesByType('resource')){
      const url=new URL(entry.name);
      if(url.origin!==location.origin)continue; // remote tiles may not expose timing data
      const type=url.pathname.split('.').at(-1);
      const key=type==='glb'&&url.pathname.includes('/lod/')?'lod':type;
      if(!['glb','lod','mp3','webp','js','woff2','png'].includes(key))continue;
      const r=groups[key]??={count:0,encoded:0,transfer:0};
      r.count++;r.encoded+=entry.encodedBodySize;r.transfer+=entry.transferSize;
    }
    return groups;
  })()`);
  console.log('resourcesAtControl',JSON.stringify(await resources()));
  if (qualityCheck) {
    const report = await evaluate(`(async () => {
      const g = __cityRider, m = g.map;
      const snapshot = () => ({
        preset:g.settings.quality, ratio:m.renderer.getPixelRatio(), reach:m.extraReach, sight:m.sightRange(),
        af:m.world.farMat.uniforms.uMatA?.value?.anisotropy,
        canvas:[m.canvas.width, m.canvas.height], details:m.world.detailBoost,
      });
      const old = snapshot(), maxAF = Math.max(1, m.renderer.capabilities.getMaxAnisotropy());
      const change = async quality => {
        g.applySettings({...g.settings,quality});
        for(let i=0;i<5;i++) await new Promise(requestAnimationFrame);
        return snapshot();
      };
      return { old, maxAF, high:await change('high'), back:await change('medium') };
    })()`);
    console.log('QUALITY', JSON.stringify(report));
    const {old, maxAF, high, back} = report;
    if (old.preset !== 'medium' || old.reach !== 1000 || high.reach !== 1750 ||
        high.ratio !== Math.min(1.5, Math.max(1.15,dpr)) || high.af !== Math.min(16,maxAF) ||
        back.af !== Math.min(4,maxAF) || back.ratio !== old.ratio || back.reach !== old.reach)
      throw Error('Quality switch did not apply or restore the expected settings');
  }
  if (process.argv.includes('--fixed')) await evaluate(`(()=>{
    __cityRider.map.flightResolution.update=()=>({scale:0.88,multisample:false,haze:1});
  })()`);
  if (process.argv.includes('--settled')) {
    let quiet=0;
    await until(async()=> {
      const empty=await evaluate('!__cityRider.map.gpuWarmQueue.length && !__cityRider.map.gpuWarmFence && !__cityRider.map.world.busy()');
      return (quiet=empty?quiet+1:0)>=3;
    },120000);
  }
  await sleep(4000);
  if(visibilityControl && !await evaluate('window.visibilityControl'))throw Error('Visibility control failed to install');
  const drivingState=await state();
  console.log(drivingState);
  const buildings=await evaluate('__cityRider.map.world.stats().buildings');
  if(!drivingState.roads || !buildings)throw Error('Empty Coimbra scene: check the tile source before comparing performance');
  console.log('buildings',buildings);
  console.log(await evaluate(`(()=>{const g=window.__cityRider,m=g.map.perfMonitor,gl=m.gl;
    // Restore the loader wrapper before installing the per-draw probes.
    // Restoring it later silently removed material attribution for all salvos.
    window.endWarmProbe?.();
    delete window.endWarmProbe;
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    let frame={},last=0,vehicle=false;
    const fences=[], watchQueue=${process.argv.includes('--salvos')};
    // reportFrame starts *after* simulation. Measure from the tick so a
    // slow update and its render are charged to the same interval.
    const note=g.noteFrame;
    g.noteFrame=function(...args){
      frame.start=performance.now();
      if(watchQueue){
        while(fences.length){
          const first=fences[0];
          if(gl.clientWaitSync(first.sync,0,0)===gl.TIMEOUT_EXPIRED)break;
          gl.deleteSync(first.sync);
          fences.shift();
        }
        frame.pendingGPU=fences.length;
        frame.oldestGPU=fences.length?frame.start-fences[0].at:0;
      }
      return note.apply(this,args);
    };
    ${costs||process.argv.includes('--panorama')?'('+watchUpdates.toString()+')(g,()=>frame);':''}
    if (${process.argv.includes('--geometry')}) for (const name of ['sunShadow','nearShadow','movingShadow']) {
      const shadow=g.map[name], key=name==='movingShadow'?'drawMoving':'update', original=shadow[key];
      shadow[key]=function(...args){
        const calls=glRenderer.info.render.calls,start=performance.now();
        const drawn=original.apply(this,args);
        frame[name]=performance.now()-start;
        if(drawn)frame[name+'Calls']=glRenderer.info.render.calls-calls;
        return drawn;
      };
    }
    const glRenderer=g.map.renderer;
    let activeMesh, activeMaterial, links=0;
    if (${process.argv.includes('--gl-stalls')}) {
      window.glStalls=[];
      let slot=gl.getParameter(gl.ACTIVE_TEXTURE)-gl.TEXTURE0, prior;
      const describe=(obj,mat,texture)=>{
        const names=[];
        const matches=t=>texture&&t?.isTexture&&glRenderer.properties.get(t).__webglTexture===texture;
        if(texture&&mat){
          for(const k of Object.keys(mat))if(matches(mat[k]))names.push(k);
          for(const [k,v] of Object.entries(mat.uniforms??{}))if(matches(v?.value))names.push(k);
          for(const [k,v] of Object.entries(g.map.uniforms))if(matches(v?.value))names.push(k);
          if(matches(obj?._matricesTexture))names.push('batchMatrix');
          if(matches(obj?._indirectTexture))names.push('batchIndex');
        }
        return {id:mat?.id,name:mat?.name||mat?.type,mesh:obj?.name,slot,names};
      };
      const link=gl.linkProgram;
      gl.linkProgram=function(...args){links++;return link.apply(this,args);};
      const multi=gl.getExtension('WEBGL_multi_draw');
      for (const name of ['drawElements','drawArrays','drawElementsInstanced','drawArraysInstanced',
        'multiDrawElementsWEBGL','multiDrawArraysWEBGL','bindTexture','activeTexture',
        'uniformMatrix3fv','uniform3fv','uniform4fv','uniform1i','uniform1f',
        'getParameter','getShaderParameter','getProgramParameter','getUniformLocation','getUniformBlockIndex',
        'getQueryParameter','bindFramebuffer','bufferData','bufferSubData','texImage2D','texSubImage2D',
        'uniformMatrix4fv','bindVertexArray','useProgram','clientWaitSync','flush','clear']) {
        const owner=name.startsWith('multiDraw')?multi:gl;
        const method=owner?.[name];
        if(!method)continue;
        owner[name]=function(...args){
          const begin=performance.now(),result=method.apply(this,args);
          const ms=performance.now()-begin;
          if(name==='activeTexture')slot=args[0]-gl.TEXTURE0;
          if (name==='bufferSubData'||name==='bufferData') {
            const data=args[name==='bufferData'?1:2];
            const bytes=typeof data==='number'?data:(args[4] ? args[4]*data.BYTES_PER_ELEMENT : data?.byteLength??0);
            frame.uploadBytes=(frame.uploadBytes??0)+bytes;
            frame.uploadCost=(frame.uploadCost??0)+ms;
            frame.uploadCalls=(frame.uploadCalls??0)+1;
          }
          if (name==='bufferSubData' && activeMesh?.geometry.userData.selection) {
            frame.surfaceWrites = (frame.surfaceWrites??0) + 1;
            frame.surfaceWriteMs = (frame.surfaceWriteMs??0) + ms;
            frame.surfaceWriteBytes = (frame.surfaceWriteBytes??0) + (args[4]??args[2].length)*args[2].BYTES_PER_ELEMENT;
          }
          if(ms>5){
            frame.blockedGL=(frame.blockedGL??0)+ms;
            if(glStalls.length<80){
              const path=[];
              let layer;
              for(let p=activeMesh;p;p=p.parent){
                if(p.name)path.push(p.name);
                if(p===g.map.world.root)layer='world';
                for(const item of g.map.fused)if(p===item.scene)layer=item.id;
              }
              const mat=activeMaterial;
              glStalls.push([name,+ms.toFixed(1),{
                ...describe(activeMesh,mat,name==='bindTexture'?args[1]:null),prior:prior?.id,
                pendingGPU:frame.pendingGPU,oldestGPU:frame.oldestGPU,
                param:name==='getProgramParameter'?args[1]:undefined,
                path,material:mat?.type,hashed:mat?.alphaHash,
                layer, groundFire:mat?.defines?.GROUND_FIRE,
                ...(links&&mat?{cache:mat.customProgramCacheKey().slice(-120),
                  geometry:activeMesh.geometry.type,attributes:Object.keys(activeMesh.geometry.attributes),
                  instances:activeMesh.isInstancedMesh?activeMesh.count:undefined,side:mat.side,
                  transparent:mat.transparent,flat:mat.flatShading,vertexColors:mat.vertexColors,color:mat.color?.getHexString(),
                  maps:Object.keys(mat).filter(k=>mat[k]?.isTexture),tags:Object.keys(activeMesh.userData)}:{}),
                vertices:activeMesh?.geometry.attributes.position?.count,
                texture:mat?.map?.name,links:activeMesh?links:undefined,frameStart:frame.start,
              }]);
            }
          }
          prior=activeMaterial??prior;
          return result;
        };
      }
    }
    if (${spawnCars}) {
      const render=glRenderer.render;
      glRenderer.render=function(root,camera){
        if(root===g.map.gpuWarmScene){
          frame.warmPasses=(frame.warmPasses??0)+1;
          for(const obj of root.children)if(obj.isMesh)frame.warmMeshes=(frame.warmMeshes??0)+1;
        }
        return render.call(this,root,camera);
      };
      const layer=g.map.fused.find(l=>l.id==='vehicle'), cars=${JSON.stringify(fixtures)};
      const {heading,position:[lng,lat]}=g.vehicle;
      const specs=d=>cars.map((car,i)=>{
        const side=(i-.5)*8, c=Math.cos(heading), s=Math.sin(heading);
        return {car,driver:'',parked:true,id:'profile-'+car.id,heading,
          position:[lng+(s*d+c*side)/(111319.49*Math.cos(lat*Math.PI/180)),lat+(c*d-s*side)/111319.49]};
      });
      const roots=new Map(), first={}, original=glRenderer.renderBufferDirect;
      window.spawnReport=first;
      window.showCars=distance=>{
        const targets=specs(distance);
        if(!roots.size){
          const previous=layer.scene.children.length;
          layer.setTargets(targets);
          layer.scene.children.slice(previous).filter(o=>o.isGroup).forEach((o,i)=>roots.set(o,targets[i].car.id));
          if(roots.size!==2)throw Error('Unexpected traffic root count '+roots.size);
        }else layer.updateTargets(targets);
        window.spawnAt=performance.now();
      };
      glRenderer.renderBufferDirect=function(camera,scene,geometry,mat,obj,group){
        if(camera!==g.map.sceneCamera || !mat.isMeshPhongMaterial || obj.userData.wheelStyle)
          return original.call(this,camera,scene,geometry,mat,obj,group);
        let parent=obj, model;
        while(parent&&!roots.has(parent)){
          if(parent.name==='car-model')model=parent;
          parent=parent.parent;
        }
        const begin=performance.now();
        const result=original.call(this,camera,scene,geometry,mat,obj,group);
        if(parent){
          const id=roots.get(parent), vertices=geometry.attributes.position.count;
          if(vertices<1000)return result;
          if(!model)return result;
          const key=id+(model.parent.children[0]===model?'-far':'-near');
          const row=first[key]??={vertices,hashed:mat.alphaHash,firstMs:+(performance.now()-begin).toFixed(2),appearsMs:Math.round(performance.now()-spawnAt),draws:0};
          row.draws++;
        }
        return result;
      };
      for (const name of ['bufferData','texImage2D','texSubImage2D','generateMipmap']) {
        const original=gl[name];
        gl[name]=function(...args){
          const start=performance.now();
          const result=original.apply(gl,args);
          frame.uploadMs=(frame.uploadMs??0)+performance.now()-start;
          frame[name]=(frame[name]??0)+1;
          return result;
        };
      }
    }
    if (${process.argv.includes('--gl-stalls') && !process.argv.includes('--render')}) {
      const buffer=glRenderer.renderBufferDirect;
      glRenderer.renderBufferDirect=function(camera,scene,geometry,mat,obj,group){
        activeMesh=obj;
        activeMaterial=mat;
        links=0;
        try { return buffer.call(this,camera,scene,geometry,mat,obj,group); }
        finally { activeMesh=activeMaterial=undefined; }
      };
    }
    if (${process.argv.includes('--render')}) {
      const {scene,sceneCamera,world,fused}=g.map;
      const versions=new WeakMap();
      window.materialChurn=new Set();
      const slow=${process.argv.includes('--slow')};
      window.slowSubmissions=[];
      window.trafficDraws={};
      if (${trainCheck}) window.railPaint={
        prepared:glRenderer.info.programs.some(p=>p.cacheKey.includes('rail-paint-hazed')),
        draws:0,links:0,maxMs:0
      };
      let main=false,previous=null;
      for (const [object,key] of [[scene,'sceneMatrices'],[world.root,'tileMatrices'],
          ...fused.map(layer=>[layer.scene,layer.id+'Matrices'])]) {
        const update=object.updateMatrixWorld;
        object.updateMatrixWorld=function(force){
          const begin=performance.now();
          update.call(this,force);
          frame[key]=(frame[key]??0)+performance.now()-begin;
          if(object===scene)frame.matrixPasses=(frame.matrixPasses??0)+1;
        };
      }
      const render=glRenderer.render,buffer=glRenderer.renderBufferDirect;
      glRenderer.render=function(root,camera){
        const nested=main;
        main=root===scene && camera===sceneCamera;
        if(main && ${process.argv.includes('--passes')||process.argv.includes('--gpu')})window.sceneTarget=this.getRenderTarget();
        if(main)previous=null;
        try{return render.call(this,root,camera);}finally{main=nested;}
      };
      glRenderer.renderBufferDirect=function(camera,scene,geometry,mat,obj,group){
        if(main){
          frame.submissions=(frame.submissions??0)+1;
          if(previous!==mat)frame.switches=(frame.switches??0)+1;
          if(versions.get(mat)!==mat.version){
            frame.changedMaterials=(frame.changedMaterials??0)+1;
            if(versions.has(mat)&&materialChurn.size<24)materialChurn.add([mat.name||mat.type,mat.color?.getHexString(),obj.name,
              geometry.type,geometry.attributes.position?.count,mat.transparent,mat.side,mat.blending].join('/'));
          }
          if(mat.uniformsNeedUpdate)frame.uniformRefresh=(frame.uniformRefresh??0)+1;
          versions.set(mat,mat.version);
          previous=mat;
        }
        if(${process.argv.includes('--gl-stalls')}){
          activeMesh=obj;
          activeMaterial=mat;
          links=0;
        }
        const rail=${trainCheck}&&main&&obj.isInstancedMesh&&mat.isMeshStandardMaterial&&
          mat.customProgramCacheKey()==='rail-paint-hazed';
        const start=slow||rail?performance.now():0;
        const result=buffer.call(this,camera,scene,geometry,mat,obj,group);
        activeMesh=activeMaterial=undefined;
        if(rail){
          const stats=window.railPaint;
          stats.draws++;
          stats.links+=links;
          stats.maxMs=Math.max(stats.maxMs,performance.now()-start);
        }
        if(slow&&main&&((obj.name==='mesh_0'&&mat.isMeshPhongMaterial)||
            (mat.isMeshStandardMaterial&&geometry.attributes.position.count===180))){
          const key=mat.isMeshPhongMaterial?geometry.attributes.position.count:'standard-'+mat.color.getHexString();
          const row=trafficDraws[key]??={draws:0,hashed:0,maxMs:0};
          row.draws++;
          if(mat.alphaHash)row.hashed++;
          row.maxMs=Math.max(row.maxMs,Math.round(performance.now()-start));
        }
        if(slow&&performance.now()-start>25&&slowSubmissions.length<40){
          slowSubmissions.push({ms:Math.round(performance.now()-start),main,material:mat.name||mat.type,
            tint:mat.color?.getHexString(),name:obj.name,batch:obj.isBatchedMesh,geometry:geometry.type,vertices:geometry.attributes.position?.count,
            links:${process.argv.includes('--gl-stalls')}?links:undefined});
        }
        return result;
      };
      for(const object of [scene,world.root,...fused.map(l=>l.scene)]){
        let total=0,visible=0;
        object.traverse(()=>total++);
        object.traverseVisible(()=>visible++);
        (window.branchCounts??=[]).push([object.name,total,visible]);
      }
    }
    if (${process.argv.includes('--geometry')}) for (const name of ['groundAt','drawnGroundAt','waterLevelAt','castMovingShadow']) {
      const orig=g.map[name].bind(g.map);
      g.map[name]=(...args)=>{
        if(!vehicle)return orig(...args);
        const start=performance.now();
        const result=orig(...args);
        frame[name]=(frame[name]??0)+performance.now()-start;
        frame[name+'Count']=(frame[name+'Count']??0)+1;
        return result;
      };
    }
    window.samples=[];
    for (const [i, layer] of g.map.fused.entries()) {
      if (!layer.render) continue;
      const render=layer.render.bind(layer);
      const key='layer-'+i+'-'+(layer.id??'');
      layer.render=(...args)=>{
        const start=performance.now();
        vehicle=layer.id==='vehicle';
        try { return render(...args); } finally { frame[key]=performance.now()-start; vehicle=false; }
      };
    }
    for (const name of ['reportStages','reportCpu','reportFrame']) {
      const orig=m[name].bind(m);
      m[name]=value=>{
        if(name==='reportStages')Object.assign(frame,value);
        if(name==='reportFrame'){frame.start??=value;frame.interval=last?frame.start-last:0;last=frame.start;}
        if(name==='reportCpu'){
          if(watchQueue && fences.length<8){
            const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
            if(sync)fences.push({sync,at:performance.now()});
          }
          if(frame.interval) samples.push({...frame,cpu:value,speed:Math.abs(g.vehicle.speed)*3.6,
            botCount:g.trafficBots.length,tiles:g.map.world.tileKeys().length,
            scale:g.map.flightResolution.current.scale,haze:g.map.flightResolution.current.haze,queue:g.map.gpuWarmQueue.length,
            gpuWindow:m.latest.gpuMs, callsWindow:m.latest.drawCalls, trianglesWindow:m.latest.triangles});
          frame={};
        }
        return orig(value);
      };
    }
    return {gpu:ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown',scene:m.latest.scene,canvas:[gl.drawingBufferWidth,gl.drawingBufferHeight],position:g.vehicle.position,branches:window.branchCounts};
  })()`));
  if (railProbe) {
    const { profileRails } = await import('./profile-rails.mjs');
    await profileRails(evaluate);
    if (process.argv.includes('--save-probe')) {
      const { profileSave } = await import('./profile-save.mjs');
      console.log('SAVE', JSON.stringify(await evaluate('('+profileSave.toString()+')()')));
    }
  } else if (destructionProbe) {
    const { profileDestruction } = await import('./profile-destruction.mjs');
    if(process.argv.includes('--system-load')){
      const {createInterface}=await import('node:readline');
      const epoch=await evaluate('performance.timeOrigin');
      counters=spawn('pwsh.exe',['-NoProfile','-NonInteractive','-File',
        fileURLToPath(new URL('./frame-counters.ps1',import.meta.url))],{windowsHide:true,stdio:['ignore','pipe','inherit']});
      createInterface({input:counters.stdout}).on('line',line=>{
        if(!line.startsWith('{'))return;
        const row=JSON.parse(line);
        console.log('SYSTEM',JSON.stringify({...row,at:Math.round(row.at-epoch)}));
      });
    }
    const dir = option('--destruction-shots', '');
    if (traceDestruction) await send('Tracing.start',{categories:'devtools.timeline,blink.user_timing,toplevel',transferMode:'ReportEvents'});
    const start = traceDestruction && await evaluate("performance.mark('cityrider-start').startTime");
    const gaps = await profileDestruction(evaluate, dir ? async phase => {
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
      await writeFile(join(dir, 'destruction-' + phase + '.jpg'), Buffer.from(data, 'base64'));
    } : undefined, dragonFire ? 'dragon' : process.argv.includes('--first-fire'),
      process.argv.includes('--fire-cpu') ? send : undefined);
    if (process.argv.includes('--panorama') && process.argv.includes('--gpu')) {
      if (!process.argv.includes('--render')) throw Error('Panorama GPU probe requires --render');
      const pair=process.argv.includes('--dragon-pair');
      console.log('PAN_GPU',JSON.stringify(await evaluate('('+profileMain.toString()+')(false,false,false,false,'+pair+')')));
    }
    if (traceDestruction) {
      await send('Tracing.end');
      await until(()=>gc.done,20000);
      if (!mark) throw Error('Missing trace clock marker');
      const tasks = gapEvents.filter(e=>e.pid===mark.pid && e.tid===mark.tid);
      console.log('MAIN',JSON.stringify(tasks.filter(e=>e.dur>12000 || /GC$/.test(e.name)).map(e=>
        [e.name,Math.round((e.ts-mark.ts)/1000+start),+(e.dur/1000).toFixed(2),e.tdur==null?null:+(e.tdur/1000).toFixed(2)])));
      for (const {phase,at,cpu,ms} of gaps) {
        const left=mark.ts+(at+cpu-start)*1000,right=left+(ms-cpu)*1000;
        const overlap = tasks.map(e=>[e.name,Math.min(right,e.ts+e.dur)-Math.max(left,e.ts)])
          .filter(([,us])=>us>2000).sort((a,b)=>b[1]-a[1]).slice(0,8);
        console.log('GAP',phase,Math.round(ms),Math.round(ms-cpu),JSON.stringify(overlap.map(([key,us])=>[key,Math.round(us/1000)])));
      }
    }
  } else {
  const failures=[];
  const checkOpenings=async indexed=>{
    const {compareOpenings,legacyLookup}=await import('./profile-openings.mjs');
    const {OPENINGS}=await import('../src/world3d/map/buildingOpenings.ts');
    const result=await evaluate('('+compareOpenings.toString()+')('+JSON.stringify(legacyLookup(OPENINGS))+','+JSON.stringify(indexed?OPENINGS:null)+')',300000);
    console.log(indexed?'indexedProbe':'openingParity',JSON.stringify(result));
    if(!result.covered||result.repeat.pixels||!result.sameLookup)failures.push('Invalid facade reference');
    if(!indexed&&result.styles.some(s=>s.pixels))failures.push('Facade pixel mismatch');
  };
  // Use the fixed spawn pose. At the end of the drive braking distance and
  // traffic change the geometry in view and can spoil repeatability.
  if(process.argv.includes('--opening-parity'))await checkOpenings(false);
  let pixelMismatch=false;
  if(trafficCheck){
    const result = await evaluate('('+profileTraffic.toString()+')('+JSON.stringify(fixtures)+','+checkPixels+','+isolateTraffic+')');
    console.log('trafficCheck', JSON.stringify(result));
    // Keep the strict comparison, but finish collecting frame costs before reporting a difference.
    pixelMismatch=!!result.pixels && ((onePaint&&!result.pixels.paint) || !result.pixels.covered || !!result.pixels.different || !!result.pixels.bodyOnly.different || !!result.pixels.repeat);
    if (process.argv.includes('--expect-warm')) {
      if (result.cold.length) throw Error('Visible traffic linked a new program');
      for (const {id} of fixtures) {
        const {records} = result;
        if (!records['far'+id].hashed || !records['late'+id].hashed || !records['immediate'+id].hashed ||
          records['late'+id].vertices !== records['immediate'+id].vertices ||
          records['far'+id].vertices >= records['late'+id].vertices) throw Error('Unexpected traffic LOD or fade variant for '+id);
      }
    }
  }
  if(rig){
    const result=await evaluate(`(async car=>{
      const {map,vehicle}=__cityRider, renderer=map.renderer, gl=renderer.getContext();
      const layer=map.fused.find(l=>l.id==='vehicle'), {heading,position:[lng,lat]}=vehicle;
      const draw=renderer.renderBufferDirect, link=gl.linkProgram, query=gl.getProgramParameter;
      let links=0, calls=0, maxMs=0, queryMs=0, firstMs=0, worstVertices=0, active=false;
      const start=performance.now(), previous=new Set(layer.scene.children);
      layer.setTargets([{car,driver:'',parked:true,id:'profile-'+car.id,heading,
        position:[lng+Math.sin(heading)*70/(111319.49*Math.cos(lat*Math.PI/180)),lat+Math.cos(heading)*70/111319.49]}]);
      const buildMs=performance.now()-start;
      const root=layer.scene.children.find(o=>o.isGroup&&!previous.has(o));
      if(!root)throw Error('Missing rig root');
      // Some rigs attach their meshes after the model and textures finish loading.
      const linksByPart=[], programs=new Set();
      let part;
      try{
        gl.linkProgram=function(...args){if(active){links++;linksByPart.push(part);}return link.apply(gl,args);};
        gl.getProgramParameter=function(...args){
          if(!active)return query.apply(gl,args);
          const begin=performance.now(), value=query.apply(gl,args);
          queryMs+=performance.now()-begin;
          return value;
        };
        renderer.renderBufferDirect=function(camera,scene,geo,mat,obj,group){
          if(camera!==map.sceneCamera)return draw.apply(this,arguments);
          let ancestor=obj;
          while(ancestor&&ancestor!==root)ancestor=ancestor.parent;
          if(!ancestor)return draw.apply(this,arguments);
          part=[obj.name,mat.type,mat.alphaHash,!!mat.map,mat.side,!!obj.isInstancedMesh,mat.vertexColors];
          programs.add(part.slice(1).join('/'));
          const begin=performance.now();
          active=true;
          try{return draw.apply(this,arguments);}
          finally{
            active=false;
            const ms=performance.now()-begin;
            if(ms>maxMs){maxMs=ms;worstVertices=geo.attributes.position.count;}
            if(!calls++)firstMs=performance.now()-start;
          }
        };
        while(!calls && performance.now()-start<8000)await new Promise(requestAnimationFrame);
        return {id:car.id,buildMs,firstMs,links,linksByPart,variants:[...programs],queryMs,maxMs,worstVertices,calls};
      }finally{
        gl.linkProgram=link;
        gl.getProgramParameter=query;
        renderer.renderBufferDirect=draw;
        layer.setTargets([]);
      }
    })(${JSON.stringify(fixtures[0])})`);
    console.log('rig',JSON.stringify(result));
    if(!result.calls)throw Error('Missing rig draw');
    if(process.argv.includes('--expect-warm')&&result.links)throw Error('Unexpected program link during first draw');
  }
  const shots=option('--shots','');
  const profileScene=async(label)=>{
    // The street view can occlude every distant wall. Lift the chase camera
    // above the rooftops for the style checks, without entering flight/map mode.
    const overhead=/^(day|night)-/.test(label);
    const lift=overhead?`(()=>{const m=__cityRider.map;m.jumpTo({pitch:72,zoom:15.5,elevation:__cityRider.altitude+80});m.redraw();})();`:'';
    const profile=await evaluate(lift+'('+profileMain.toString()+')('+floraCheck+','+facadeCheck+','+distantCheck+','+process.argv.includes('--distant-probe')+')');
    console.log(label,JSON.stringify(profile));
    if(shots && (label==='gpuProfile'||label==='gpuEnd'||label.endsWith('-original'))){
      const image=overhead?await evaluate(lift+'__cityRider.map.renderer.domElement.toDataURL("image/jpeg",.9).split(",")[1]')
        :(await send('Page.captureScreenshot',{format:'jpeg',quality:90})).data;
      await writeFile(join(shots,'cityrider-'+label+'.jpg'),Buffer.from(image,'base64'));
    }
    if(!distantCheck&&profile.pixels.after?.diff)process.exitCode=1;
    if(distantCheck&&(profile.pixels.after.triangles!==profile.pixels.before.triangles ||
        profile.pixels.after.calls!==profile.pixels.before.calls || !profile.results.after[2] || !profile.results.before[2]))
      throw Error('Distant comparison needs identical geometry and valid GPU queries');
  };
  if(process.argv.includes('--passes')||process.argv.includes('--gpu')){
    if(!process.argv.includes('--render'))throw Error('--passes requires --render');
    let settled=0;
    await until(async()=>{
      const state=await evaluate(`(()=>{
        const m=__cityRider.map;
        let props=0;
        m.world.root.traverseVisible(o=>{if(o.isInstancedMesh&&o.material.uniforms?.uFade&&o.layers.mask)props++;});
        return {props,queue:m.gpuWarmQueue.length,ready:!!window.sceneTarget&&!m.gpuWarmFence};
      })()`);
      settled=state.ready&&state.props>10&&!state.queue?settled+1:0;
      return settled>=3;
    },90000);
    if(process.argv.includes('--gpu')){
      await profileScene('gpuProfile');
      if(process.argv.includes('--slow'))await evaluate('slowSubmissions.length=0');
      await sleep(2000);
    }
  }
  const visibilityCheck = async () => {
    if (!process.argv.includes('--visibility-check')) return;
    const profile = await evaluate('('+profileVisibility.toString()+')()');
    console.log('visibilityCheck', JSON.stringify(profile));
    if (profile.different) process.exitCode = 1;
  };
  if(process.argv.includes('--passes')){
    const report=await evaluate(`(()=>{
      const m=__cityRider.map,{scene,world,renderer,sceneCamera,nearShadow,sunShadow}=m;
      const target=renderer.getRenderTarget(),gl=renderer.getContext();
      const draw=renderer.renderBufferDirect,render=renderer.render;
      const results={};
      try{
        if(!window.sceneTarget)throw Error('Use --render for pass measurements');
        for(const [name,pass] of [
          ['main',()=>{renderer.setRenderTarget(sceneTarget);renderer.render(scene,sceneCamera);}],
          ['near',()=>nearShadow.draw(renderer,scene)],
          ['wide',()=>sunShadow.draw(renderer,world.root)]
        ]){
          const row=results[name]={calls:0,triangles:0,empty:0,props:0,propTriangles:0};
          const classes={};
          renderer.renderBufferDirect=function(camera,root,geo,mat,obj,group){
            const before=this.info.render.triangles;
            draw.call(this,camera,root,geo,mat,obj,group);
            const n=this.info.render.triangles-before;
            const key=geo.attributes.aFacade||geo.attributes.aWin?'buildings':
              obj.isInstancedMesh?(obj.name.replace(/^flora[0-9]+$/,'flora')||'instances'):
              geo.attributes.aGround?(geo.attributes.uv?'roads':'terrain'):'other';
            const item=classes[key]??={calls:0,tri:0,max:0};
            item.calls++;
            item.tri+=n;
            item.max=Math.max(item.max,n);
            row.calls++;
            row.triangles+=n;
            if(!n)row.empty++;
            if(obj.isInstancedMesh && mat.uniforms?.uFade){row.props++;row.propTriangles+=n;}
          };
          pass();
          row.groups=Object.fromEntries(Object.entries(classes).sort((a,b)=>b[1].tri-a[1].tri).slice(0,12));
          renderer.renderBufferDirect=draw;
          let submit=0;
          renderer.render=function(...args){
            const start=performance.now();
            render.apply(this,args);
            submit+=performance.now()-start;
          };
          const total=[],prep=[],renderMs=[];
          for(let i=-2;i<11;i++){
            gl.finish();
            submit=0;
            const start=performance.now();
            pass();
            const dt=performance.now()-start;
            if(i>=0){total.push(dt);prep.push(dt-submit);renderMs.push(submit);}
          }
          renderer.render=render;
          row.medians=[total,prep,renderMs].map(a=>+a.sort((a,b)=>a-b)[5].toFixed(2));
        }
        if(${process.argv.includes('--pixel-check')}){
          const hidden=[],tiles=[];
          for(const live of world.tiles.values())if(live.group.visible&&live.fadeProps){
            tiles.push([live,live.fadeProps]);
            for(const mesh of live.fadeProps)if(mesh.visible&&mesh.layers.mask&&!mesh.layers.isEnabled(0))hidden.push(mesh);
          }
          if(!hidden.length)throw Error('No hidden prop batches to verify');
          // Replay the previous full hierarchy traversal using the same linked
          // depth variants. Keep the comparison local to this frozen frame.
          const wideOnly=new Set(['statue','statueBase','antenna','ac','vent','chimney','dish']);
          function fullShadow(shadow,root){
            const prev=renderer.getRenderTarget(),skipped=[],swapped=[];
            try{
              renderer.setRenderTarget(shadow.target);
              root.traverseVisible(mesh=>{
                if(!mesh.isMesh||!mesh.layers.test(shadow.camera.layers))return;
                if(shadow===nearShadow&&wideOnly.has(mesh.name.replace(/[0-9]+$/,''))){
                  mesh.visible=false;skipped.push(mesh);return;
                }
                if(mesh.frustumCulled&&!shadow.frustum.intersectsObject(mesh))return;
                let entry=shadow.casters.get(mesh);
                if(!entry||entry.material!==mesh.material){
                  const variant=Array.isArray(mesh.material)?null:shadow.variant(mesh.material);
                  entry={material:mesh.material,variant,program:variant&&shadow.program(renderer,mesh,variant)};
                  shadow.casters.set(mesh,entry);
                }
                if(!entry.variant||!entry.program?.isReady()){
                  mesh.visible=false;skipped.push(mesh);return;
                }
                swapped.push([mesh,mesh.material]);
                mesh.material=entry.variant;
              });
              renderer.render(root,shadow.camera);
            }finally{
              for(const [mesh,mat] of swapped)mesh.material=mat;
              for(const mesh of skipped)mesh.visible=true;
              renderer.setRenderTarget(prev);
            }
          }
          const select=fast=>{
            for(const [tile,props] of tiles)tile.fadeProps=fast?props:undefined;
            for(const mesh of hidden)if(fast)mesh.layers.disable(0);else mesh.layers.enable(0);
          };
          const {uFogNear,uFogFar,uCameraPos}=m.uniforms;
          const main=()=>{
            world.cullBuildings(sceneCamera.projectionMatrix,uCameraPos.value,uFogNear.value*.15+uFogFar.value*.85);
            renderer.setRenderTarget(sceneTarget);
            renderer.render(scene,sceneCamera);
          };
          const passes=[
            ['main',main,main],
            ['near',()=>fullShadow(nearShadow,scene),()=>nearShadow.draw(renderer,scene)],
            ['wide',()=>fullShadow(sunShadow,world.root),()=>sunShadow.draw(renderer,world.root)]
          ];
          results.paired={};
          const sample=()=>{
            renderer.setRenderTarget(sceneTarget);
            renderer.render(scene,sceneCamera);
            const {width,height}=sceneTarget;
            const floats=sceneTarget.texture.type!==1009;
            const data=floats?new Float32Array(width*height*4):new Uint8Array(width*height*4);
            gl.readPixels(0,0,width,height,gl.RGBA,floats?gl.FLOAT:gl.UNSIGNED_BYTE,data);
            if(!data.some((v,i)=>i%4!==3 && v>0))throw Error('Empty frame readback');
            return {data,triangles:renderer.info.render.triangles};
          };
          try{
            for(const [name,old,current] of passes){
              const times=[[],[]],triangles=[],calls=[];
              for(let i=-3;i<15;i++)for(const p of i%2?[1,0]:[0,1]){
                select(p);
                gl.finish();
                const start=performance.now();
                if(p)current();else old();
                const elapsed=performance.now()-start;
                if(i>=0)times[p].push(elapsed);
                triangles[p]=renderer.info.render.triangles;
                calls[p]=renderer.info.render.calls;
              }
              results.paired[name]={triangles,calls,medianMs:times.map(t=>+t.sort((a,b)=>a-b)[7].toFixed(2))};
            }
            select(false);
            fullShadow(nearShadow,scene);
            fullShadow(sunShadow,world.root);
            const all=sample();
            select(true);
            nearShadow.draw(renderer,scene);
            sunShadow.draw(renderer,world.root);
            const filtered=sample();
            let different=0;
            for(let i=0;i<all.data.length;i+=4)for(let c=0;c<4;c++){
              if(all.data[i+c]!==filtered.data[i+c]){different++;break;}
            }
            results.pixels={hidden:hidden.length,count:all.data.length/4,different,triangles:[all.triangles,filtered.triangles]};
          }finally{select(true);}
        }
      }finally{
        renderer.render=render;
        renderer.renderBufferDirect=draw;
        renderer.setRenderTarget(target);
      }
      return results;
    })()`);
    console.log('passes',JSON.stringify(report));
    await visibilityCheck();
    if(report.pixels?.different)process.exitCode=1;
    await sleep(2000);
  }
  // Isolate culling cost in one loaded scene, even when the map data changes
  // between builds. Restore the original methods before the driving sample.
  const compare = process.argv.includes('--compare');
  if (compare) await evaluate(`(()=>{
    const world=__cityRider.map.world;
    const layer=__cityRider.map.fused.find(l=>l.id==='vehicle');
    const proto=Object.getPrototypeOf(world.frustum);
    const intersects=proto.intersectsSphere, render=layer.render, cull=world.cullBuildings;
    world.cullBuildings=function(...args){
      cull.apply(this,args);
      for (const live of this.tiles.values()) if(live.group.visible)
        for(const g of live.surfaces)g.setDrawRange(0,Infinity);
    };
    layer.render=function(...args){
      proto.intersectsSphere=function(sphere){
        return sphere.radius===0.6 || intersects.call(this,sphere);
      };
      try{return render.apply(this,args);}finally{proto.intersectsSphere=intersects;}
    };
    window.restoreCulling=()=>{world.cullBuildings=cull;layer.render=render;};
  })()`);
  for (const mode of rig ? [] : compare ? ['unculled','idle','drive'] : ['idle','drive']) {
    if (compare && mode==='idle') {
      await evaluate('restoreCulling()');
      await sleep(1200);
    }
    if (process.argv.includes('--geometry')) console.log('geometry',await evaluate(`new Promise(resolve=>{
      const {renderer}=__cityRider.map, original=renderer.renderBufferDirect;
      const totals={};
      renderer.renderBufferDirect=function(camera,scene,geometry,material,obj,group) {
        const before=this.info.render.triangles;
        original.call(this,camera,scene,geometry,material,obj,group);
        const key=[material.name||material.type,obj.name, Object.keys(geometry.attributes).join(',')].join('|');
        const row=totals[key]??={tri:0,calls:0};
        row.tri+=this.info.render.triangles-before;
        row.calls++;
      };
      requestAnimationFrame(()=>{
        renderer.renderBufferDirect=original;
        resolve(Object.entries(totals).sort((a,b)=>b[1].tri-a[1].tri).slice(0,12));
      });
    })`));
    if (mode==='drive') await key('keyDown');
    if(surfaceCheck)await evaluate('reportSurfaces(false)');
    gc.length=0; gc.done=false; mark=undefined;
    if(allocations) await send('HeapProfiler.startSampling',{samplingInterval:32768,
      includeObjectsCollectedByMajorGC:true,includeObjectsCollectedByMinorGC:true});
    await send('Tracing.start',{categories:'devtools.timeline,blink.user_timing',transferMode:'ReportEvents'});
    const start=await evaluate("samples.length=0;window.glStalls?.splice(0);window.slowSubmissions?.splice(0);performance.mark('cityrider-start').startTime");
    if(spawnCars&&mode==='idle'){
      await sleep(1000);
      await evaluate('showCars(225)');
      await sleep(300);
      await evaluate('showCars(42)');
      await sleep(13700);
    }else await sleep(15000);
    const {frames,latest,position}=await evaluate('({frames:samples,latest:__cityRider.map.perfMonitor.latest,position:__cityRider.vehicle.position})');
    await send('Tracing.end');
    if(mode==='drive')await key('keyUp');
    if(allocations) reportAllocations((await send('HeapProfiler.stopSampling')).profile);
    await until(()=>gc.done,20000);
    if(!frames.length) throw Error('No rendered frames');
    if(costs) console.log('updateCosts',mode,JSON.stringify(summarizeUpdates(frames)));
    reportPauses(frames,gc,mark,start);
    // Inspect completed transfers only after the timed interval. A short
    // correlation window includes deferred parse/upload, without claiming causality.
    const models=await evaluate(`performance.getEntriesByType('resource')
      .filter(e=>e.responseEnd>=${start}-250 && e.name.endsWith('.glb'))
      .map(e=>({path:new URL(e.name).pathname,end:e.responseEnd,bytes:e.encodedBodySize}))`);
    const windows=frames.slice(1).map((next,i)=>{
      const f=frames[i];
      const recent=models.filter(e=>e.end>=f.start-250&&e.end<next.start).map(e=>e.path);
      return {ms:Math.round(f.start-start),dt:+next.interval.toFixed(1),recent,
        cpu:+f.cpu.toFixed(1),game:f['perf.stage.game'],draw:f['perf.stage.draw'],layers:f['perf.stage.layers']};
    });
    const assetFrames=windows.filter(w=>w.recent.length);
    console.log('modelTiming',mode,JSON.stringify({models:models.length,frames:windows.length,withRecent:assetFrames.length,
      over50:windows.filter(w=>w.dt>50).length,over50WithRecent:assetFrames.filter(w=>w.dt>50).length,
      worst:windows.sort((a,b)=>b.dt-a.dt).slice(0,8)}));
    if(surfaceCheck)console.log('surfaceCheck',mode,JSON.stringify(await evaluate('reportSurfaces(false)')));
    if(process.argv.includes('--gl-stalls'))console.log('glStalls',JSON.stringify(await evaluate('glStalls.slice()')));
    if(mode==='drive')await visibilityCheck();
    if(spawnCars){
      const fixture=await evaluate('spawnReport');
      console.log('fixture',JSON.stringify(fixture));
      if(mode==='idle'&&Object.keys(fixture).length!==4)throw Error('Missing far or near car draw');
      const sum=key=>frames.reduce((n,f)=>n+(f[key]||0),0);
      console.log('uploads',JSON.stringify({peakMs:Math.max(...frames.map(f=>f.uploadMs||0)),totalMs:sum('uploadMs'),
        passes:sum('warmPasses'),meshes:sum('warmMeshes'),activeFrames:frames.filter(f=>f.warmMeshes).length,
        activeMs:frames.reduce((n,f)=>n+(f.warmMeshes?f['perf.stage.warm']:0),0)}));
      if(mode==='idle')await evaluate("__cityRider.map.fused.find(l=>l.id==='vehicle').setTargets([])");
    }
    if(process.argv.includes('--render'))console.log('changes',JSON.stringify(await evaluate('[...materialChurn]')));
    if(process.argv.includes('--render')&&process.argv.includes('--slow')){
      console.log('stalls',JSON.stringify(await evaluate('slowSubmissions.splice(0)')));
      console.log('trafficDraws',JSON.stringify(await evaluate('trafficDraws')));
    }
    if(process.argv.includes('--geometry')) for(const k of ['sunShadow','nearShadow','movingShadow']){
      const draws=frames.filter(f=>f[k+'Calls']!=null);
      console.log(k,{draws:draws.length,both:draws.filter(f=>f.sunShadowCalls!=null&&f.nearShadowCalls!=null).length,
        meanMs:+(draws.reduce((sum,f)=>sum+f[k],0)/(draws.length||1)).toFixed(2)});
    }
    const stats={};
    for(const k of new Set(frames.flatMap(Object.keys))){
      if(k==='start')continue;
      const a=frames.map(f=>f[k]??0).sort((a,b)=>a-b);
      stats[k.replace('perf.stage.','')]=[.5,.95,.99].map(q=>+a[Math.ceil(a.length*q)-1].toFixed(2));
    }
    console.log(mode, {count:frames.length, fps:+(1000*frames.length/frames.reduce((n,f)=>n+f.interval,0)).toFixed(1),
      over33:frames.filter(f=>f.interval>1000/30).length,over50:frames.filter(f=>f.interval>50).length,
      over100:frames.filter(f=>f.interval>100).length,position,stats,scene:latest.scene,gpuLast:latest.gpuMs,
      drawCallsLast:latest.drawCalls, trianglesLast:latest.triangles,gcEvents:gc.length,gcMs:gc.reduce((s,e)=>s+e.dur,0)/1000});
  }
  if(costs)console.log('shaderUsage',JSON.stringify(await evaluate('usedLinks()')));
  console.log('resourcesAfterDrive',JSON.stringify(await resources()));
  if(garageCars){
    try {
      const {checkGarage}=await import('./profile-garage.mjs');
      const result=await evaluate('('+checkGarage.toString()+')('+JSON.stringify(garageCars)+')',300000);
      console.log('garageCheck',JSON.stringify(result));
      if(result.selected!==garageCars.length||!result.painted||result.differences.length||result.links.length)
        failures.push('Cold, missing or different car');
    } catch(error) { failures.push(String(error)); }
  }
  if(process.argv.includes('--opening-parity-after-drive'))await checkOpenings(false);
  if(process.argv.includes('--indexed-openings-probe'))await checkOpenings(true);
  if(failures.length)throw Error(failures.join(', '));
  if(process.argv.includes('--rest-check')){
    await evaluate('__cityRider.setPaused(true)');
    try { await restCheck('pause'); } finally { await evaluate('__cityRider.setPaused(false)'); }
  }
  if(distantCheck) {
    await profileScene('gpuEnd');
    if(process.argv.includes('--styles-check')){
      for(const mode of ['day','night']){
        await evaluate('__cityRider.map.setTimeMode('+JSON.stringify(mode)+')');
        await sleep(3500);
        for(const skin of ['original','modern','futuristic','victorian','mixed']){
          await evaluate('__cityRider.map.setSkin('+JSON.stringify(skin)+')');
          await sleep(1200);
          await profileScene(mode+'-'+skin);
        }
      }
    }
  }
  if(trainCheck) {
    const stats=await evaluate('window.railPaint');
    console.log('railPaint', JSON.stringify(stats));
    if(process.argv.includes('--expect-warm') && (!stats.prepared || stats.links))
      throw Error('Rail paint was not prepared before the route or linked during rendering');
  }
  // After timing, compare both traversal policies on one frozen scene. Use
  // the stock Three.js traversal on the layer and tile roots for the control.
  if(process.argv.includes('--matrix-check')) {
    const result=await evaluate(`(()=>{
      const {scene,world,fused}=__cityRider.map;
      const vehicle=fused.find(l=>l.id==='vehicle').scene;
      const objects=[vehicle,...world.root.children];
      const originals=objects.map(obj=>Object.getOwnPropertyDescriptor(obj,'updateMatrixWorld'));
      const native=Object.getPrototypeOf(scene).updateMatrixWorld;
      const select=fast=>objects.forEach((obj,i)=>{
        if(!fast)obj.updateMatrixWorld=native;
        else if(originals[i])Object.defineProperty(obj,'updateMatrixWorld',originals[i]);
        else delete obj.updateMatrixWorld;
      });
      function walk(){
        vehicle.matrixWorldNeedsUpdate=true;
        scene.updateMatrixWorld();
      }
      const times=[[],[]],visible=[];
      let differences=0;
      try{
        walk();
        scene.traverseVisible(obj=>visible.push([obj,obj.matrixWorld.clone()]));
        select(false);
        walk();
        for(const [obj,matrix] of visible)if(!obj.matrixWorld.equals(matrix))differences++;
        for(let i=-3;i<15;i++)for(const fast of i%2?[1,0]:[0,1]){
          select(fast);
          const start=performance.now();
          for(let j=0;j<10;j++)walk();
          if(i>=0)times[fast].push((performance.now()-start)/10);
        }
      }finally{select(true);}
      return {visible:visible.length,differences,medianMs:times.map(t=>t.sort((a,b)=>a-b)[7])};
    })()`);
    console.log('matrixCheck',JSON.stringify(result));
    if(result.differences)throw Error('Visible world matrix mismatch');
  }
  // Use one frozen set of resident tile meshes for both submission policies.
  // Re-send the same dynamic buffers each time. This measures CPU submission
  // with buffer updates, not cold shader compilation or GPU execution time.
  if(process.argv.includes('--warm-check')) {
    const result=await evaluate(`(()=>{
      const m=__cityRider.map,{renderer,world,warmBatch,gpuWarmScene,sceneCamera}=m;
      const gl=renderer.getContext(),target=renderer.getRenderTarget();
      const meshes=[],attributes=new Set();
      world.root.traverseVisible(obj=>{
        if(meshes.length>=96||!obj.isMesh||!obj.layers.mask||!obj.geometry.attributes.position)return;
        const attrs=obj.isInstancedMesh?[obj.instanceMatrix,obj.instanceColor].filter(Boolean)
          :Object.values(obj.geometry.attributes).concat(obj.geometry.index||[]);
        if(attrs.reduce((n,a)=>n+a.array.byteLength,0)>256*1024)return;
        meshes.push(obj);
        for(const a of attrs)attributes.add(a);
      });
      if(meshes.length!==96)throw Error('Insufficient meshes for upload comparison');
      const times=[[],[]],calls=[0,0],draw=renderer.renderBufferDirect;
      let policy=0;
      renderer.renderBufferDirect=function(...args){calls[policy]++;return draw.apply(this,args);};
      try{
        renderer.setRenderTarget(m.compileTarget());
        for(let i=-3;i<16;i++)for(const p of i%2?[1,0]:[0,1]){
          policy=p;
          const size=p?4:1;
          for(const attribute of attributes)attribute.needsUpdate=true;
          gl.finish();
          const start=performance.now();
          for(let j=0;j<meshes.length;j+=size)warmBatch.render(renderer,gpuWarmScene,sceneCamera,meshes,j,j+size);
          if(i>=0)times[p].push(performance.now()-start);
        }
      }finally{
        renderer.renderBufferDirect=draw;
        renderer.setRenderTarget(target);
      }
      return {meshes:meshes.length,bytes:[...attributes].reduce((n,a)=>n+a.array.byteLength,0),calls,
        medianMs:times.map(t=>{t.sort((a,b)=>a-b);return (t[7]+t[8])/2;})};
    })()`);
    console.log('warmCheck',JSON.stringify(result));
    if(!result.calls[0]||result.calls[0]!==result.calls[1])throw Error('Warm draw count mismatch');
  }
  if(pixelMismatch)throw Error('Traffic pixel comparison failed');
  }
} finally {
  counters?.kill();
  if(ws?.readyState===1) { await send('Browser.close').catch(()=>{}); ws.close(); }
  if(browser && browser.exitCode===null) {
    await Promise.race([once(browser,'exit'),sleep(2000)]);
    if(browser.exitCode===null) browser.kill();
  }
  server.kill();
  await rm(profile,{recursive:true,force:true,maxRetries:5}).catch(()=>console.warn('Profile still locked',profile));
}
