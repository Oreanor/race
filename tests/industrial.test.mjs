import test from 'node:test';
import assert from 'node:assert/strict';
import { VectorTile } from '@mapbox/vector-tile';
import { buildTile } from '../src/world3d/tiles/buildTile.ts';
import { industrialPoint, shaftFrame } from '../src/world3d/tiles/industrialSites.ts';
import { hallPanels } from '../src/world3d/tiles/industrialModels.ts';

const tile = { z:14, x:8192, y:8192 };
const rect = (w,h) => [[-w,-h],[w,-h],[w,h],[-w,h]];
const circle = r => Array.from({length:16},(_,i) => [r*Math.cos(i*Math.PI/8),r*Math.sin(i*Math.PI/8)]);
const ring = (outline,x=1024,k=1) => [...outline,outline[0]].map(([a,b])=>({x:(x+a)*k,y:(1024+b)*k}));
const part = (outline,render_height,tags={},x) => ({ type:3,properties:{render_height,...tags},
  loadGeometry:()=>[ring(outline,x)] });
const zone = holes => ({ type:3,properties:{class:'industrial'},
  loadGeometry:()=>[ring(rect(300,300),1024,2),...(holes?[ring(rect(100,100).reverse(),1024,2)]:[])] });
function town(parts,{ land=true, hole=false, poi=[], ...options }={}) {
  const layer = (items,extent=8192) => ({ extent,length:items.length,feature:i=>items[i] });
  const vt = Object.create(VectorTile.prototype);
  vt.layers = {building:layer(parts,4096),poi:layer(poi.map(properties=>({type:1,properties,
    loadGeometry:()=>[[{x:2048,y:2048}]]})))};
  if (land) vt.layers.landuse = layer([zone(hole)]);
  return buildTile(vt,tile,{chunks:2,windows:false,detailed:{region:''},...options});
}
const permanent = d => [...d.footprints.pitchMask].filter(x=>x===31).length;

test('a pair of chimneys keeps both mapped heights and independently fitted diameters', () => {
  const parts = [part(circle(8),130),part(circle(11),115,{},1080)];
  const d = town(parts);
  assert.equal(permanent(d),2);
  assert.equal(d.stats.buildings,2);
  assert.deepEqual([...d.footprints.heights],[130,115]);
  assert.ok(d.footprints.roofs[6]<d.footprints.roofs[14]);
  assert.deepEqual(town(parts).chunks,d.chunks);
  const lane = {a:[570,611.5],b:[675,611.5],carriage:2};
  for (const options of [{land:false},{hole:true},{laneAt:(_x,z)=>Math.abs(z-611.5)<2 ? lane : undefined}])
    assert.equal(permanent(town(parts,options)),0);
  assert.equal(permanent(town([part(circle(5),25,{man_made:'chimney'})],{land:false})),1);
});

test('short tanks, silos, raised parts and residential buildings cannot become chimneys', () => {
  for (const p of [part(circle(20),5),part(circle(7),130,{building:'silo'}),
    part(circle(7),130,{render_min_height:40}),part(rect(80,40),9,{building:'apartments'}),
    part(rect(80,40),6,{},4080),part(rect(4,4),60)])
    assert.equal(permanent(town([p])),0);
});

test('broad circular tanks in an industrial zone keep the surveyed walls and lose the storeys', () => {
  const tank = part(circle(30),5);
  const d = town([tank]);
  assert.deepEqual([...d.footprints.heights],[5]);
  assert.equal(d.footprints.coords.length,32);
  assert.equal(d.chunks[0].wallQuads.length,0);
  assert.ok(d.chunks[0].win.every((v,i)=>i%4!==2 || v===31));
  assert.ok(town([tank],{hole:true}).chunks[0].wallQuads.length>0);
});

test('a seam through a hall uses the complete plan even for a four-metre fragment', () => {
  const outline = rect(70,38).map(([x,y])=>[x+4160,y+1024]);
  const global = ps => ps.map(([x,y])=>[x+tile.x*4096,y+tile.y*4096]);
  const local = global([[4090,986],[4096,986],[4096,1062],[4090,1062]]);
  const assembly = {key:'works',height:6,base:0,outline:global(outline),contours:[local],
    local:new Map([['0:0',local]])};
  const d = town([part(rect(70,38),6,{building:'industrial'},4160)],
    {land:false,buildingAssemblies:new Map([['0:0',assembly]])});
  assert.deepEqual([...d.footprints.heights],[6]);
  assert.equal(d.chunks[0].wallQuads.length,0);
  assert.ok(d.chunks[0].win.every((v,i)=>i%4!==2 || v===31));
});

test('the loading gate faces the street and sawtooth pitches cover just the available span', () => {
  for (const [half,n] of [[15,1],[43,4],[64,6]]) {
    const gates = [];
    const d = town([part(rect(78,half),6)],{facesStreet:(_x,_z,nx)=>nx>.95,
      approach:(...args)=>gates.push(args)});
    assert.equal(permanent(d),n);
    assert.equal(gates.length,1);
    assert.equal(gates[0][2],1);
    assert.deepEqual(gates[0].slice(4),[5,0]);
    const f = d.footprints;
    assert.ok(Math.abs((f.bounds[3]-f.bounds[1])*d.metersScale-n*f.roofs[14])<.001);
    assert.ok(f.bases.slice(1).every(y=>y===6));
    assert.ok(f.heights.slice(1).every(y=>y>7 && y<10));
  }
  const block = part(rect(60,40),7,{building:'industrial'});
  assert.ok(permanent(town([block],{land:false}))>1);
  assert.equal(permanent(town([block],{onElevatedBridge:(_x,_z,_g,_foot,top)=>top>8})),0);
});

test('a gate moves by whole bays around obstacles, with consistent clearance on long and short halls', () => {
  for (const width of [22,89]) {
    const gates = [];
    hallPanels(width,6,0,true,(a,b,lo,hi)=>{
      assert.ok(a>=0 && a<b && b<=width && lo<hi && hi<=6);
    },(a,b)=>a>width/2+1,(a,b)=>{gates.push([a,b]);return 0});
    assert.equal(gates.length,1);
    assert.ok(Math.abs(gates[0][1]-gates[0][0]-4.7)<1e-6);
  }
});

test('only shaft-specific tags and names identify mine machinery, including a former shaft', () => {
  for (const name of ['Zeche Zollverein Schacht 12','Szyb Warszawa II','Шахтный ствол № 7'])
    assert.equal(industrialPoint({subclass:'viewpoint',name}),'shaft');
  for (const properties of [{subclass:'quarry'},{subclass:'museum',name:'Coal mine'},
    {subclass:'bus_stop',name:'Schacht 2'},{subclass:'restaurant',name:'Szyb Warszawa II'}])
    assert.equal(industrialPoint(properties),undefined);
  assert.equal(shaftFrame([[0,0],[4,0],[4,18],[0,18]],1,49),undefined);
  const shaft = part(rect(14,7),49);
  const d = town([shaft],{land:false,poi:[{subclass:'viewpoint',name:'Szyb Warszawa II'}]});
  assert.equal(permanent(d),2);
  assert.equal(d.footprints.heights.at(-1),49);
  assert.deepEqual([...d.footprints.bases.slice(1)],[...d.footprints.heights.slice(0,2)]);
  assert.equal(permanent(town([shaft],{land:false,poi:[{subclass:'quarry'}]})),0);
});

test('industrial meshes have finite vertices, collision heights and owners without domestic window grids', () => {
  for (const p of [part(circle(8),130),part(rect(70,43),5),part(rect(22,16),5,{man_made:'mineshaft'})]) {
    const d = town([p]), f = d.footprints;
    const c = d.chunks[0];
    assert.equal(c.wallQuads.length,0);
    assert.ok(c.positions.every(Number.isFinite));
    assert.ok(c.index.every(i=>i<c.positions.length/3));
    assert.equal(c.buildingRuns.at(-1),c.positions.length/3);
    assert.equal(new Set(c.buildingRuns.filter((_,i)=>!(i%2))).size,f.heights.length);
    assert.ok(Math.abs(Math.max(...c.positions.filter((_,i)=>i%3===1))-Math.max(...f.heights))<.001);
  }
});
