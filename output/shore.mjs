import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
const width=1440,height=900,dpr=1,origin="http://localhost:3000";
const profile = await mkdtemp(join(tmpdir(), 'cityrider-frame-'));
let browser, ws, send;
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
      if (e.ph==='X' && ['MinorGC','MajorGC'].includes(e.name)) gc.push(e);
    }
    if (msg.method==='Tracing.tracingComplete') gc.done=true;
  };
  send = (method,params={},timeoutMs)=>new Promise((resolve,reject)=>{
    const id=++serial;
    const timer=setTimeout(()=>{pending.delete(id); reject(Error(method+' timeout'));},
      timeoutMs ?? (method==='Runtime.evaluate'||method==='Input.dispatchKeyEvent'?120000:120000));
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
  const handle=ws.onmessage;
  ws.onmessage=async e=>{
    handle(e);
    const msg=JSON.parse(e.data);
    if(msg.method!=='Fetch.requestPaused')return;
    const {requestId,request}=msg.params;
    const path=new URL(request.url).pathname;
    const tile=path.match(/\/14\/(\d+)\/(\d+\.(png|pbf))$/);
    const data=tile?await readFile('node_modules/.cache/city-seams/20261122_124456_pt/'+tile[1]+'-'+tile[2]).catch(()=>null):Buffer.from(JSON.stringify({tiles:['https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf']}));
    await send('Fetch.fulfillRequest',{requestId,responseCode:data?200:404,responseHeaders:[{name:'Access-Control-Allow-Origin',value:'*'},{name:'Content-Type',value:!tile?'application/json':tile[3]==='png'?'image/png':'application/octet-stream'}],body:data?.toString('base64')}).catch(()=>{});
  };
  await send('Fetch.enable',{patterns:[{urlPattern:'https://tiles.openfreemap.org/planet*'},{urlPattern:'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/*'}]});
  await send('Page.navigate',{url:origin+'/?at=-8.4292,40.2082&perf&time=day'});
  const shot=async n=>{let r=await send('Page.captureScreenshot',{format:'png'});await writeFile('output/shore-'+n+'.png',Buffer.from(r.data,'base64'));};
  await until(()=>evaluate("!!window.__cityRider?.map?.world.liveAt(...__cityRider.vehicle.position)?.data?.dem"),180000);
  console.log('terrain ready');  const candidates=await evaluate(`(()=>{
    const g=__cityRider,m=g.map,w=m.world,p=g.vehicle.position,t=w.liveAt(...p),[cx,cy]=t.data.corner;
    m.finishStartup();m.setTimeMode('day');m.timeRoll=null;
    const out=[];
    const pt=(x,z)=>[(cx+x)/111319.49079,(2*Math.atan(Math.exp((cy-z)/6378137))-Math.PI/2)*180/Math.PI];
    for(const a of t.data.ground.waterAreas)for(const ring of a.rings)for(let i=1;i<ring.length;i++){
      const [x0,z0]=ring[i-1],[x1,z1]=ring[i],len=Math.hypot(x1-x0,z1-z0);if(len<8)continue;
      const x=(x0+x1)/2,z=(z0+z1)/2;if(Math.min(x,z,2446-x,2446-z)<30)continue;
      for(const sign of [-1,1]){
        const nx=sign*(z1-z0)/len,nz=sign*(x0-x1)/len;
        const water=w.waterLevelAt(...pt(x-nx,z-nz)),land=pt(x+nx,z+nz);
        if(water==null||w.waterLevelAt(...land)!=null)continue;
        const h=m.groundAt(land,null),rise=h-water;
        if(rise<1.2||rise>8)continue;
        const center=pt(x,z),dist=Math.hypot((center[0]-p[0])*85000,(center[1]-p[1])*111319);
        out.push({center,rise,water,dist,bearing:Math.atan2(nx,-nz)*180/Math.PI,len});
      }
    }
    out.sort((a,b)=>a.dist-b.dist);
    const picks=[];for(const c of out)if(picks.every(d=>Math.hypot((d.center[0]-c.center[0])*85000,(d.center[1]-c.center[1])*111319)>26))picks.push(c);
    window.points=picks;
    const jump=m.jumpTo.bind(m);m.jumpTo=()=>m;
    window.viewBank=(i,angle,dist,pitch)=>{
      const {center,water,rise,bearing}=points[i],s=m.camera.state;
      const zoom=Math.log2(s.height*40075017*Math.cos(center[1]*Math.PI/180)/(2*Math.tan(s.fov*Math.PI/360)*dist*512));
      jump({center,elevation:water+rise*.68,bearing:bearing+angle,zoom,pitch});m.render();
    };
    const style=document.createElement('style');style.textContent='body *{visibility:hidden!important} canvas{visibility:visible!important}nextjs-portal{display:none!important}';document.head.append(style);document.body.appendChild(m.renderer.domElement);m.renderer.domElement.style.cssText='position:fixed;inset:0;width:100vw;height:100vh;z-index:2147483647;visibility:visible!important';
    return [p,safe(),picks.slice(0,8)];
    function safe(){return m.camera.state.fov}
  })()`);
  console.log(JSON.stringify(candidates));
  for(let n=0;n<Math.min(7,candidates[2].length);n++){
    await evaluate('viewBank('+n+','+(n%2?54:-54)+',16,72)');
    await sleep(n===0?5500:1900);await evaluate("window.__cityRider.map.render()");await shot(n);console.log('shot',n);
  }
  if(!candidates[2].length)await shot('empty');
}finally{
  if(ws?.readyState===1){await send('Browser.close').catch(()=>{});ws.close()}
  if(browser&&browser.exitCode===null)await Promise.race([once(browser,'exit'),sleep(2000)]);
  await rm(profile,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
}

