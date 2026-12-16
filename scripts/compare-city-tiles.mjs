// Summarise cached stress-city-tiles results. Distances are in metres.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { area, cache, cities, key, version } from './city-samples.mjs';
import { tileSpan, tileCorner, lngFromMercator, latFromMercator } from '../src/world3d/mercator.ts';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { roadStyle, isPedestrian } from '../src/world3d/tiles/roadStyle.ts';
import { openBuildingPassages } from '../src/world3d/tiles/buildingPassages.ts';

const span=tileSpan(14), N=8192, maxStep=.2+1e-6;
const baseline = process.argv.includes('--check')
  ? JSON.parse(readFileSync(new URL('../tile-stress-after.json',import.meta.url))) : undefined;
const axisKey=p=>[p.tile,p.side,p.cls,p.bridge,p.lng.toFixed(7),p.lat.toFixed(7)].join('/');
const checkpoints = new Map((baseline?.groups.total.axes.examples ?? [])
  .filter(p=>p.layer==='deck' && p.h1!=null && p.h2!=null && Math.abs(p.h1-p.h2)>.2)
  .map(p=>[axisKey(p),p]));
function summary(values) {
  const sorted=values.slice().sort((x,y)=>x-y);
  const p=q=>sorted[Math.ceil(q*sorted.length)-1] ?? null;
  return {n:values.length,median:p(.5),p95:p(.95),max:p(1)};
}
function location(pair,at) {
  const [x,y]=tileCorner(pair.tile), vertical=['e','w'].includes(pair.side);
  return {tile:key(pair.tile),side:pair.side,
    lng:lngFromMercator(x+(vertical ? (pair.side==='e' ? span : 0) : at)),
    lat:latFromMercator(y-(vertical ? at : (pair.side==='s' ? span : 0)))};
}

// Independently identify vehicle axes in the original MVT. Require a
// reciprocal nearest continuation of the same class and level within 2 m.
const axesCache=new Map();
function axes(tile,scale) {
  if (axesCache.has(key(tile))) return axesCache.get(key(tile));
  const vt=new VectorTile(new PbfReader(readFileSync(cache+key(tile)+'.pbf')));
  openBuildingPassages(vt,span*scale);
  const layer=vt.layers.transportation, out={e:[],w:[],s:[],n:[]};
  for (let i=0;i<(layer?.length ?? 0);i++) {
    const f=layer.feature(i), p=f.properties;
    const cls=String(p.class ?? ''), sub=String(p.subclass ?? '');
    if (f.type!==2 || p.brunnel==='tunnel' || isPedestrian(cls,sub)) continue;
    // The pinned sample predates the exclusion of future streets. Match
    // those pairs separately, keeping their original class and identity.
    const construction=cls.endsWith('_construction');
    const style=roadStyle(cls,sub,!!p.ramp);
    if (construction) assert.equal(style,null);
    else if (!style) continue;
    const bridge=p.brunnel==='bridge', level=Number(p.layer ?? +bridge);
    for (const line of f.loadGeometry()) for (let j=1;j<line.length;j++) {
      const a=line[j-1],b=line[j];
      for (const side of ['n','s','e','w']) {
        const [u,v]=side==='e'||side==='w'?['x','y']:['y','x'];
        const max=side==='e'||side==='s', edge=max ? layer.extent : 0;
        if ((max ? a[u]<edge : a[u]>edge)===(max ? b[u]<edge : b[u]>edge)) continue;
        const t=(edge-a[u])/(b[u]-a[u]), at=(a[v]+t*(b[v]-a[v]))/layer.extent;
        if (at>=0 && at<1) out[side].push({at,cls,level,bridge,id:f.id,construction,width:style?.width});
      }
    }
  }
  axesCache.set(key(tile),out);
  return out;
}
function roadChecks(pairs) {
  let unpaired=0, missing=0, neither=0, liteMissing=0, bridgeCount=0,noOverlap=0;
  let otherLayer=0, differentLayers=0, worstUpgrade;
  const height=[],upgrade=[],examples=[],deckAxes=[],active=[],construction=[],checkedAxes=[];
  function get(edge,i,isBridge,strict=false) {
    const kinds=isBridge ? ['deck','ground'] : ['ground','deck'];
    for (const kind of strict ? kinds.slice(0,1) : kinds) {
      const r=edge[kind].find(r=>r.start<=i && r.start+r.h.length>i);
      if (r) return r.h[i-r.start];
    }
    return null;
  }
  for (const pair of pairs) {
    const {tile,side,other,next,scale}=pair;
    const a=axes(tile,scale)[side],b=axes(next.tile,next.full.scale)[other];
    function best(x,rows) {
      let candidate,score=Infinity;
      for (const y of rows) {
        const d=Math.abs(y.at-x.at)*scale*span;
        if (d>2 || x.cls!==y.cls || x.level!==y.level || x.bridge!==y.bridge) continue;
        const s=d+(x.id!=null && x.id===y.id ? 0 : 3);
        if (s<score) { candidate=y; score=s; }
        else if (s===score) candidate=undefined;
      }
      return candidate;
    }
    let count=0;
    for (const x of a) {
      const y=best(x,b);
      if (!y || best(y,a)!==x) continue;
      count++;
      const identity=[key(tile),side,x.cls,x.level,x.bridge,x.id,y.id,x.at,y.at].join('/');
      if (x.construction) { construction.push(identity); continue; }
      active.push(identity);
      if (x.bridge) bridgeCount++;
      const at=(x.at+y.at)/2,i=Math.floor(at*N);
      let h1=get(pair.a,i,x.bridge,true), h2=get(pair.b,i,x.bridge,true);
      let layer=x.bridge ? 'deck':'ground';
      if (h1===null || h2===null) {
        const f1=get(pair.a,i,!x.bridge,true), f2=get(pair.b,i,!x.bridge,true);
        if (f1!==null && f2!==null) {
          h1=f1;h2=f2;otherLayer++;layer=x.bridge?'ground':'deck';
        } else {
          h1??=f1; h2??=f2;
          if (h1!==null && h2!==null) { layer='mixed'; differentLayers++; }
        }
      }
      const l1=get(pair.lite,i,false),l2=get(next.lite.edges[other],i,false);
      const delta=h1==null || h2==null ? null : Math.abs(h1-h2);
      if (delta!==null) {
        height.push(delta);
        const point={...location(pair,at*span),cls:x.cls,bridge:x.bridge,layer,h1,h2,delta};
        if (layer==='deck') deckAxes.push(point);
        if (checkpoints.has(axisKey(point))) checkedAxes.push(point);
      } else if (h1===null && h2===null) neither++;
      else missing++;
      if (l1===null || l2===null) liteMissing++;
      for (const [h,l,side] of [[h1,l1,'a'],[h2,l2,'b']]) if(h!==null && l!==null) {
        const value=Math.abs(h-l);
        upgrade.push(value);
        if (!worstUpgrade || value>worstUpgrade.value)
          worstUpgrade={...location(pair,at*span),sideOfPair:side,cls:x.cls,layer,full:h,lite:l,value};
      }
      const continuous=delta!==null && delta<=maxStep;
      if (!continuous || layer==='mixed') {
        const radius=Math.ceil(x.width/2*N/(scale*span));
        // A flush touchdown can end the deck precisely on the boundary.
        // Still measure the height change above, including mixed surfaces.
        let overlap=continuous;
        for(let j=Math.max(0,i-radius);!overlap && j<=Math.min(N-1,i+radius);j++)
          overlap=[true,false].some(deck=>get(pair.a,j,deck,true)!=null && get(pair.b,j,deck,true)!=null);
        if(!overlap) noOverlap++;
        examples.push({...location(pair,at*span),cls:x.cls,bridge:x.bridge,layer,h1,h2,overlap});
      }
    }
    unpaired+=a.length+b.length-2*count;
  }
  const digest=rows=>createHash('sha256').update(rows.sort().join('\n')).digest('hex');
  return {matched:active.length,activeHash:digest(active),excludedConstruction:construction.length,constructionHash:digest(construction),
    bridgeCount,unpaired,missing,neither,otherLayer,differentLayers,noOverlap,liteMissing,height:summary(height),
    decks:summary(deckAxes.map(p=>p.delta)),deckAxes,checkedAxes,
    over20cm:height.filter(d=>d>maxStep).length,upgrade:summary(upgrade),worstUpgrade,upgradeOver20cm:upgrade.filter(d=>d>maxStep).length,examples};
}

function compare(pairs) {
  const result={}, worst={};
  function record(type,value,pair,at) {
    if (!(value>0) || value <= (worst[type]?.value ?? 0)) return;
    worst[type]={value,...location(pair,at)};
  }
  for (const [field,col] of [['drive',0],['bed',1],['water',2]]) {
    const deltas=[];
    let onlyOne=0;
    for (const p of pairs) for (let i=0;i<65;i++) {
      const a=p.a.grid[i][col],b=p.b.grid[i][col];
      if (a===null || b===null) { if (a!==b) onlyOne++; continue; }
      const d=Math.abs(a-b);
      deltas.push(d);
      record(field,d,p,i*span/64);
    }
    result[field]={...summary(deltas),onlyOne,over20cm:deltas.filter(d=>d>.2).length};
  }
  for (const kind of ['ground','deck','any']) {
    const deltas=[], widths=[];
    let missing=0, sections=0, displaced=0;
    function profile(edge) {
      const out=new Float64Array(N).fill(NaN);
      for (const k of kind==='any' ? ['ground','deck'] : [kind])
        for (const run of edge[k]) out.set(run.h,run.start);
      return out;
    }
    for (const p of pairs) {
      const left=profile(p.a), right=profile(p.b);
      const step=p.scale*span/N;
      for (let i=0;i<N;) {
        if (isNaN(left[i]) && isNaN(right[i])) {i++; continue;}
        const start=i;
        let overlap=0,oneSide=0,peak=0,idx=i;
        while (i<N && (!isNaN(left[i]) || !isNaN(right[i]))) {
          if (isNaN(left[i]) || isNaN(right[i])) oneSide++;
          else {
            overlap++;
            const d=Math.abs(left[i]-right[i]);
            if (d>peak) {peak=d;idx=i;}
          }
          i++;
        }
        if ((i-start)*step<1) continue;
        sections++;
        if (!overlap) {
          missing++;
          record(kind+'Missing',(i-start)*step,p,(start+i)*span/(2*N));
        } else {
          deltas.push(peak);
          widths.push(oneSide*step);
          if (oneSide*step>1) displaced++;
          record(kind+'Height',peak,p,(idx+.5)*span/N);
          record(kind+'Mismatch',oneSide*step,p,(start+i)*span/(2*N));
        }
      }
    }
    result[kind]={sections,missing,displaced,unmatchedWidth:summary(widths),height:summary(deltas),
      over20cm:deltas.filter(d=>d>.2).length};
  }
  let unmatched=0,ambiguous=0;
  const roof=[],foundation=[];
  for (const p of pairs) {
    const matches=(a,b)=>Math.min(a.hi,b.hi)-Math.max(a.lo,b.lo)>.25 &&
      Math.abs(a.base-b.base)<=.5 && Math.abs(a.eaves-b.eaves)<=.6;
    for (const a of p.a.houses) {
      const options=p.b.houses.filter(b=>matches(a,b));
      if (!options.length) {unmatched++;continue;}
      const b=options[0];
      if (options.length!==1 || p.a.houses.filter(c=>matches(c,b)).length!==1) {ambiguous++;continue;}
      const d=Math.abs(a.crest-b.crest), r=Math.abs(a.peak+a.crest-b.peak-b.crest);
      foundation.push(d);roof.push(r);
      record('foundation',d,p,(a.lo+a.hi)/2);
      record('roof',r,p,(a.lo+a.hi)/2);
    }
    unmatched+=p.b.houses.filter(b=>!p.a.houses.some(a=>matches(a,b))).length;
  }
  result.houses={unmatched,ambiguous,foundation:summary(foundation),roof:summary(roof),
    over20cm:roof.filter(d=>d>.2).length};
  return {...result,worst};
}

function analyse(list) {
  const byKey=new Map(list.map(t=>[key(t.tile),t]));
  const pairs=[], upgrades=[], orders=[], control=[], test=[], times=[];
  for (const {tile,full,lite,reverse} of list) {
    for (const [side,other,dx,dy] of [['e','w',1,0],['s','n',0,1]]) {
      const next=byKey.get(key({x:tile.x+dx,y:tile.y+dy}));
      if (next) pairs.push({tile,side,scale:full.scale,a:full.edges[side],b:next.full.edges[other],next,other,lite:lite.edges[side]});
    }
    for (const side of ['n','s','e','w']) {
      const meta={tile,side,scale:full.scale,a:full.edges[side]};
      upgrades.push({...meta,b:lite.edges[side]});
      if (reverse) orders.push({...meta,b:reverse.edges[side]});
    }
    if (process.argv.includes('--experiment') && reverse && existsSync(cache+key(tile)+'.control')) {
      const single=JSON.parse(readFileSync(cache+key(tile)+'.control'));
      const ctx=JSON.parse(readFileSync(cache+key(tile)+'.context'));
      times.push(...JSON.parse(readFileSync(cache+key(tile)+'.times')));
      for (const side of ['n','s','e','w']) {
        const meta={tile,side,scale:full.scale,a:full.edges[side]};
        control.push({...meta,b:single.edges[side]});
        test.push({...meta,b:ctx.edges[side]});
      }
    }
  }
  function performanceStats(mode) {
    return Object.fromEntries(['ms','cpu','bytes','rss'].map(metric=>[metric,summary(list.map(t=>t[mode].stats[metric]))]));
  }
  const changed=list.filter(t=>t.reverse).map(t=>({tile:key(t.tile),
    changed:Object.keys(t.full.hashes).filter(k=>t.full.hashes[k]!==t.reverse.hashes[k])}));
  const experiment=times.length ? {control:compare(control).drive,context:compare(test).drive,
    ms:summary(times.filter(t=>!t.context).map(t=>t.ms)),contextMs:summary(times.filter(t=>t.context).map(t=>t.ms))}:undefined;
  const slowest=list.map(t=>({tile:key(t.tile),...t.full.stats})).sort((a,b)=>b.ms-a.ms).slice(0,3);
  // Unique decoded vector payload for the requested centres and halo,
  // before worker caching. Does not include optional building lookups.
  function vectors(radius) {
    const keys=new Set();
    for (const {tile} of list) for(let y=-radius;y<=radius;y++) for(let x=-radius;x<=radius;x++)
      keys.add(key({x:tile.x+x,y:tile.y+y}));
    return {files:keys.size,bytes:[...keys].reduce((sum,k)=>sum+statSync(cache+k+'.pbf').size,0)};
  }
  const sources={centres:vectors(0),withNeighbours:vectors(1)};
  const upgradesChanged=list.filter(t=>t.full.hashes.ground!==t.lite.hashes.ground).map(t=>key(t.tile));
  return {tiles:list.length,pairs:pairs.length,experiment,slowest,sources,upgradesChanged,full:performanceStats('full'),lite:performanceStats('lite'),
    axes:roadChecks(pairs),seams:compare(pairs),upgrades:compare(upgrades),orders:compare(orders),changed};
}
const all=[],groups={};
for (const city of cities) {
  const list=area(city).map(t=>cache+key(t)+'.profiles.json').filter(existsSync).map(f=>JSON.parse(readFileSync(f)));
  if (!list.length) continue;
  all.push(...list);
  groups[city[0]]=analyse(list);
}
groups.total=analyse(all);
for (const [city,g] of Object.entries(groups)) {
  const s=g.seams;
  console.log(city,g.tiles,g.pairs,'axes, no overlap, height >20cm',g.axes.matched,g.axes.noOverlap,g.axes.over20cm,
    'drive',s.drive.over20cm,s.drive.max,'houses',s.houses.roof.n,s.houses.over20cm,
    'ms',Math.round(g.full.ms.median),'order',g.changed.map(t=>t.changed));
}
const out=all.length===80 ? 'tile-stress-bridges.json' : cache+'partial.bridges.json';
console.log('Report:',out);
writeFileSync(out,JSON.stringify({version,groups},(_,v)=>typeof v==='number'? +v.toFixed(7):v,2)+'\n');

// Check the pinned sample after a full rebuild. Reject a missing crossing
// even if dropping it would improve the aggregate distribution.
if (baseline) {
  const before = baseline.groups.total, now = groups.total;
  assert.equal(version, baseline.version);
  assert.equal(now.tiles,before.tiles);
  assert.equal(now.pairs,before.pairs);
  assert.equal(now.axes.matched+now.axes.excludedConstruction,before.axes.matched);
  // Identities from the original 80 input tiles. A deletion and an
  // unrelated addition must not silently cancel each other out.
  assert.equal(now.axes.activeHash,'cba083c0c4052ea70993cc858e94da31c216c97203e8665ab6bb074ff00e673f');
  assert.equal(now.axes.constructionHash,'6de532b888e9f6e9f0e1ab09afeb17c99fbd2fdca887d2d15a12f7de196e08cd');
  assert.equal(now.axes.noOverlap,0);
  assert.equal(now.axes.over20cm,0);
  assert.ok(now.axes.missing<=before.axes.missing && now.axes.neither<=before.axes.neither);
  assert.equal(now.seams.drive.over20cm,0);
  assert.equal(now.seams.houses.over20cm,0);
  assert.ok(now.seams.houses.roof.n>=3376,'fewer matched building edges in the pinned sample');
  assert.deepEqual(now.upgradesChanged,[]);
  for (const tile of now.changed) assert.deepEqual(tile.changed,[],tile.tile);
  for (const [id,p] of checkpoints) {
    // A ground street formerly lifted by a nearby viaduct can now be draped.
    // A mapped bridge must still have its own deck at the same coordinate.
    const point = now.axes.checkedAxes.find(q=>axisKey(q)===id);
    assert.ok(point && (point.layer==='deck' || (!p.bridge && point.layer==='ground')) &&
      point.delta<=0.2,JSON.stringify({before:p,after:point}));
  }
}
