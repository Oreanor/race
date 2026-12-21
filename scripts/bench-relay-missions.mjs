// Eight loopback clients, one disposable relay and a private copy of synthetic history.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createConnection, createServer } from 'node:net';
import { Transform } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import WebSocket from 'ws';
import { MissionStore } from '../server/MissionStore.ts';
import { NET_PATH, NET_VERSION } from '../src/net/protocol.ts';

const host='127.0.0.1';
const reservation=createServer().listen(0,host);
await once(reservation,'listening');
const {port}=reservation.address();
reservation.close();
await once(reservation,'close');

const dir=mkdtempSync(join(tmpdir(),'cityrider-relay-'));
const claimed=Array.from({length:10000},(_,i)=>'m:taxi:14/7808/'+(6190+Math.floor(i/100))+':'+i%100);
const expected=new Set(claimed);
const clients=[];
const cities=[[-8.42,40.2],[-9.14,38.72],[-8.61,41.15],[2.35,48.86]];
const spread=process.argv.includes('--cities');
const churn=process.argv.includes('--reconnect');
const stagger=process.argv.includes('--stagger');
const wire=process.argv.includes('--wire');
let recoveries=0;
const links=[];
let reconnects=0;
const delay=Number(process.argv.find(arg=>arg.startsWith('--delay='))?.slice(8)??0);
assert.ok(Number.isFinite(delay) && delay>=0 && delay<=500);

// Local TCP proxy for the disposable relay. Independent one-way delays
// affect every byte, including initial history, acknowledgements and exits.
// Simulate TCP head-of-line stalls, never drop a piece of a WebSocket frame.
function channel(base, seed) {
  let packet=0, stalledUntil=0;
  return new Transform({
    transform(chunk,encoding,done) {
      const now=performance.now();
      const jitter=(packet*7+seed*3)%11;
      if (++packet%37===seed%37) {
        stalledUntil=now+120;
        recoveries++;
      }
      const wait=Math.max(0,stalledUntil-now,base+jitter);
      setTimeout(()=>done(null,chunk),wait);
    },
  });
}
async function link(i) {
  const base=stagger?Math.round(delay*i/7):delay;
  const proxy=createServer(front=>{
    const back=createConnection({host,port});
    const close=()=>{front.destroy();back.destroy();};
    front.on('error',close).on('close',close);
    back.on('error',close).on('close',close);
    front.pipe(channel(base,i+5)).pipe(back);
    back.pipe(channel(stagger?delay-base:base,i+17)).pipe(front);
  }).listen(0,host);
  links.push(proxy);
  await once(proxy,'listening');
  return proxy.address().port;
}
let relay;
async function startRelay(){
  relay=spawn(process.execPath,['--experimental-strip-types','server/multiplayer.ts'],{
    env:{...process.env,MP_HOST:host,MP_PORT:String(port),MP_DATA_DIR:dir,MP_TUNNEL:'0'},
    windowsHide:true,stdio:['ignore','pipe','inherit'],
  });
  const ready=once(relay.stdout,'data',{signal:AbortSignal.timeout(20000)});
  const [line]=await ready;
  assert.ok(String(line).includes(host+':'+port));
  relay.stdout.resume();
}
async function stopRelay(){
  if(relay && relay.exitCode==null && relay.pid){
    const closed=once(relay,'exit');
    relay.kill();
    await closed;
  }
}
try {
  writeFileSync(join(dir,'missions-taken.json'),JSON.stringify(claimed));
  await startRelay();
  async function connect(i) {
    const p=cities[spread?i%cities.length:0];
    const endpoint=wire?await link(i):port;
    const socket=new WebSocket('ws://'+host+':'+endpoint+NET_PATH);
    clients.push(socket);
    const send=message=>socket.send(JSON.stringify(message));
    const received=new Set();
    let pending;
    const waitFor=kind=>new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(Error('Timeout waiting for '+kind)),20000);
      pending={kind,done:m=>{clearTimeout(timer);pending=null;resolve(m);}};
    });
    socket.on('message',raw=>{
      const m=JSON.parse(raw.toString());
      if(m.t==='mission-claimed') for(const id of m.ids) received.add(id);
      if(m.t==='mission-open') for(const id of m.ids) received.delete(id);
      if(m.t===pending?.kind) pending.done(m);
    });
    await once(socket,'open');
    const sync=waitFor('snap');
    send({t:'hello',v:NET_VERSION,name:'bench'+i,car:'01'});
    const state=()=>send({t:'state',p,a:100,h:0,s:0,pt:0,rl:0,hp:100,car:'01',busy:false});
    state();
    const heartbeat=setInterval(()=>{if(socket.readyState===WebSocket.OPEN)state();},500);
    socket.once('close',()=>clearInterval(heartbeat));
    await sync;
    assert.deepEqual(received,expected);
    return async (round,available=true,disconnect=false)=>{
      const id='m:fire:14/7808/'+(6190+round)+':'+i;
      const response=waitFor('claim-result');
      const start=performance.now();
      const lag=wire?0:stagger?Math.round(delay*i/7):delay;
      if(lag)await sleep(lag);
      send({t:'claim-mission',id,p,attempt:round+1});
      const result=await response;
      if(lag)await sleep(lag);
      const ms=performance.now()-start;
      assert.equal(result.id,id);
      assert.equal(result.ok,available);
      if(!available)return;
      if(disconnect){
        // Lose the connection after acknowledgement but before mission-done.
        expected.add(id);
        const closed=once(socket,'close');
        socket.terminate();
        await closed;
        return +ms.toFixed(2);
      }
      // The final eight reservations are left in flight on disconnect.
      if(round===63 || round%2) expected.add(id);
      if(round!==63) send({t:'mission-done',id,hold:!!(round%2)});
      return +ms.toFixed(2);
    };
  }
  const peers=await Promise.all(Array.from({length:8},(_,i)=>connect(i)));
  const samples=[];
  for(let round=0;round<64;round++){
    const dropped=churn && round%8===4 ? Math.floor(round/8) : -1;
    samples.push(...await Promise.all(peers.map((ask,i)=>ask(round,true,i===dropped))));
    await sleep(50);
    if(dropped>=0){
      if(wire)await sleep(200);
      peers[dropped]=await connect(dropped);
      await peers[dropped](round,false);
      reconnects++;
    }
  }
  if(wire)await sleep(200);
  await Promise.all(clients.filter(s=>s.readyState===WebSocket.OPEN).map(socket=>{const done=once(socket,'close');socket.close();return done;}));
  assert.deepEqual(new MissionStore(dir).taken,expected);
  await stopRelay();
  await startRelay();
  const retry=await connect(0);
  await retry(63,false); // disconnected while reserved
  await retry(1,false); // completed
  await retry(0); // returned
  await retry(0); // returned again on the same connection
  const last=clients.at(-1), done=once(last,'close');
  last.close();
  await done;
  assert.deepEqual(new MissionStore(dir).taken,expected);
  samples.sort((a,b)=>a-b);
  console.log(JSON.stringify({clients:peers.length,claims:samples.length,restored:expected.size,
    cities:spread?cities.length:1,claimDelayEachWay:stagger?[0,delay]:delay,retries:4+reconnects,reconnects,wire,recoveries,
    p50:samples[255],p95:samples[486],max:samples.at(-1)}));
} finally {
  for(const socket of clients) socket.terminate();
  for(const proxy of links) proxy.close();
  await stopRelay();
  rmSync(dir,{recursive:true,force:true});
}
