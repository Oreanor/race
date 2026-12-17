import test from 'node:test';
import assert from 'node:assert/strict';
import { VectorTile } from '@mapbox/vector-tile';
import { buildTile, clearLane, clearOfLanes } from '../src/world3d/tiles/buildTile.ts';
import { solidPart } from '../src/world3d/tiles/buildingForm.ts';
import { OPENING_PLAN, DISPLAY, GRADE_SCALE, SHOP_DOOR_HEIGHT, SIGNED_ENTRY, stepGrade, STEP_RISE, STEP_ROWS } from '../src/world3d/tiles/doorSteps.ts';
import { SIGN_SURFACE } from '../src/world3d/tiles/frontageSigns.ts';
import { eachFacadeWindow } from '../src/world3d/map/facadeGlass.ts';
import { builtUpAt } from '../src/world3d/tiles/roadside.ts';
import { tileCorner, tileSpan, lngFromMercator, latFromMercator } from '../src/world3d/mercator.ts';

const tile = { z: 14, x: 7808, y: 6190 }, span = tileSpan(14);
const rect = (w, h) => [[0,0],[w,0],[w,h],[0,h]];

// One synthetic building layer in vector-tile coordinates with optional POIs.
function town(parts, poi = [], detailed = true, plaza = false, terrain, facesStreet = () => true, options = {}) {
  const block = ([w,h,height,base=0,x=1000,z=1000,tags={}]) => {
    const ring = (Array.isArray(w) ? w : rect(w,h)).map(([u,v]) => ({x:u+x, y:v+z}));
    return { type: 3, properties: {render_height:height,render_min_height:base,...tags},
      loadGeometry: () => [[...ring, ring[0]]] };
  };
  const features = parts.map(block);
  const data = Object.create(VectorTile.prototype);
  data.layers = {
    building: { extent:4096, length:features.length, feature:i=>features[i] },
    poi: { extent:8192, length:poi.length, feature:i=>({type:1, properties:poi[i].tags,
      loadGeometry:()=>[[{x:2*poi[i].x, y:2*poi[i].z}]]}) },
  };
  if (Array.isArray(plaza)) {
    data.layers.transportation = { extent:8192, length:plaza.length, feature:i=>plaza[i] };
  } else if (plaza) {
    const shell = rect(4096,4096).map(([x,y])=>({x,y}));
    const hole = features[0].loadGeometry()[0].reverse();
    data.layers.transportation = { extent:4096, length:1, feature:()=>({
      type:3,properties:{class:'path',subclass:'pedestrian',...plaza},
      loadGeometry:()=>plaza===true ? [[...shell,shell[0]],hole] : [[...shell,shell[0]]],
    }) };
  }
  const [mx,my] = tileCorner(tile);
  const pois = poi.map(({x,z,tags}) => ({properties:tags,geometry:{type:'Point',
    coordinates:[lngFromMercator(mx + x*span/4096),latFromMercator(my - z*span/4096)]}}));
  return buildTile(data,tile,{chunks:1,windows:true,inset:0,facesStreet,pois,terrain,...options,
    detailed:detailed ? {region:'Portugal'} : undefined});
}
const grids = data => data.chunks.reduce((n,c)=>n+c.wallQuads.length,0);

test('a corner intruding into a bend retreats without moving the back of the house', () => {
  const lane = {a:[-10,0], b:[0,0], carriage:1.75};
  for (const ring of [rect(16,16), rect(16,16).reverse()]) {
    const { ring: clipped, cuts } = clearLane({ring, cuts:[]}, .5, lane);
    assert.equal(cuts.length, 1);
    assert.equal(clipped.length, 5);
    assert.ok(clipped.every(([x,z])=>Math.hypot(x,z)*.5>=lane.carriage));
    assert.ok(clipped.some(([x,z])=>x===16 && z===16));
    assert.deepEqual(clearLane({ring:clipped, cuts:[]},.5,lane).ring,clipped);
  }
});

test('every vertex of a facade triangle carries the same flat values', () => {
  // flatFromFirstVertex lets the GPU take them from either end of a triangle
  const parts = Array.from({ length: 24 }, (_, i) => [60 + 9 * (i % 5), 48, 6 + 3.1 * i, 0, 400 + 420 * (i % 6), 400 + 420 * Math.floor(i / 6)]);
  let triangles = 0, relief = 0;
  for (const c of town(parts).chunks) {
    const plan = i => [Math.floor(c.facade[3 * i + 2] / OPENING_PLAN)];
    const flat = i => [...c.normals.subarray(3 * i, 3 * i + 3), ...c.colors.subarray(3 * i, 3 * i + 3), ...c.win.subarray(4 * i, 4 * i + 4),
      ...c.winSize.subarray(4 * i, 4 * i + 2), c.windowStart[i], ...c.style.subarray(3 * i, 3 * i + 3), ...plan(i)];
    const index = c.index;
    for (let t = 0; t < index.length; t += 3) {
      triangles++;
      if (c.win[4 * index[t]] < 0) relief++;
      const first = flat(index[t]);
      assert.deepEqual(flat(index[t + 1]), first);
      assert.deepEqual(flat(index[t + 2]), first);
    }
  }
  assert.ok(triangles > 500 && relief > 50, `${triangles} triangles, ${relief} of them relief`);
});

const planArea = ring => Math.abs(ring.reduce((sum,[x,z],i) => {
  const [u,v] = ring[(i+1)%ring.length];
  return sum + x*v - u*z;
}, 0)) / 2;
const depthIn = ({a,b,carriage}, x, z) => {
  const dx = b[0]-a[0], dz = b[1]-a[1];
  const t = Math.max(0, Math.min(1, ((x-a[0])*dx + (z-a[1])*dz) / (dx*dx + dz*dz)));
  return carriage - Math.hypot(x-a[0]-t*dx, z-a[1]-t*dz);
};
const streets = (...lanes) => (x, z) => lanes.filter(l => depthIn(l,x,z) > 0)
  .sort((p,q) => depthIn(q,x,z) - depthIn(p,x,z))[0];

test('a wall grazing a street made of short pieces retreats along the street only', () => {
  const lanes = [0,10,20,30,40].map(x => ({a:[x,0], b:[x+10,0], carriage:1.75}));
  const house = [[5,1],[45,1],[45,11],[5,11]];
  for (const ring of [house, house.toReversed()]) {
    const out = clearOfLanes(ring, 1, 2, streets(...lanes)).ring;
    // 0.75 m of the house stands in the lane: take that strip, not a slice off its end.
    assert.ok(Math.abs(planArea(out) - 40*(11-1.7675)) < .01);
    assert.deepEqual([Math.min(...out.map(p=>p[0])),Math.max(...out.map(p=>p[0]))],[5,45]);
    assert.equal(clearOfLanes(out, 1, 2, streets(...lanes)).ring, out, 'a clear house is left as it is');
  }
});

test('both wings of a courtyard house are shortened without losing the house', () => {
  const ring = [[0,1],[8,1],[8,14],[22,14],[22,1],[30,1],[30,24],[0,24]];
  const out = clearOfLanes(ring, 1, 2, streets({a:[-20,0], b:[60,0], carriage:1.75})).ring;
  assert.equal(out.length, 8);
  assert.ok(Math.abs(planArea(ring) - planArea(out) - 16*.7675) < .01);
});

test('a house keeps its mapped outline over a passage and across a street that runs through it', () => {
  const ring = rect(30,20), through = {a:[15,-30], b:[15,50], carriage:1.75};
  assert.equal(clearOfLanes(ring, 1, 2, streets(through)).ring, ring);
  const graze = {a:[-20,0], b:[60,0], carriage:1.75};
  assert.notEqual(clearOfLanes(ring, 1, 2, streets(graze)).ring, ring);
  assert.equal(clearOfLanes(ring, 1, 2, streets(graze, {...through, passage:true})).ring, ring);
  // No cut may join the two ends of a house by a wall along the street.
  const bar = [[0,0],[40,0],[40,10],[30,10],[30,4],[10,4],[10,10],[0,10]];
  const out = clearLane({ring:bar, cuts:[]}, 1, {a:[-10,1], b:[50,1], carriage:4})?.ring;
  assert.ok(!out || out.every(([x]) => x <= 10) || out.every(([x]) => x >= 30));
});

test('the tip of a ramp at a long wall does not remove the building, a deck through it does', () => {
  const metres = 4096 / (span * Math.cos(latFromMercator(tileCorner(tile)[1]) * Math.PI / 180));
  const at = ramp => town([[60*metres,30*metres,20]],[],true,false,undefined,()=>true,{
    onElevatedBridge:(x,z) => {
      const u = (x*4096/span - 1000)/metres, v = (z*4096/span - 1000)/metres;
      return Math.abs(u-15) < 3 && v > -20 && v < ramp;
    },
  }).footprints.heights.length;
  assert.equal(at(-5), 1);
  assert.equal(at(1), 1);
  assert.equal(at(40), 0);
});

test('a rising pavement lifts the entrance without losing headroom or making a high step', () => {
  const height = (high, room) => stepGrade(0, high, 0, room, 0) / GRADE_SCALE + STEP_RISE;
  assert.equal(height(.08, 2.5), STEP_RISE);
  assert.ok(height(.24, 2.5) > .24);
  assert.ok(height(.6, 2.5) <= .33);
  assert.equal(height(.24, 1.92), STEP_RISE);
});

test('only a low cover over both live tracks and a platform leaves the railway open', () => {
  const line = (subclass, x, brunnel) => ({
    type:2, properties:{class:subclass === 'platform' ? 'path' : 'rail', subclass, brunnel},
    loadGeometry:()=>[[{x:2*x,y:1820},{x:2*x,y:2500}]],
  });
  const platform = line('platform', 1020), rail = line('rail', 1050);
  const blocks = (ways, h=4, base=0, tags={}) =>
    town([[100,150,h,base,1000,1000,tags]],[],true,ways).footprints.heights.length;
  assert.equal(blocks([platform,rail]),0);
  const area = { ...platform, type:3, loadGeometry:()=>[[{x:2020,y:2000},{x:2050,y:2000},
    {x:2050,y:2280},{x:2020,y:2280},{x:2020,y:2000}]] };
  assert.equal(blocks([area,rail]),0);
  assert.equal(blocks([rail]),1);
  assert.equal(blocks([platform,line('rail',1102)]),1);
  for (const kind of ['bridge','tunnel']) assert.equal(blocks([platform,line('rail',1050,kind)]),1);
  assert.equal(blocks([platform,rail],12),1);
  assert.equal(blocks([platform,rail],6,3),1);
  assert.equal(blocks([platform,rail],4,0,{building:'house'}),1);
});

test('a rounded street corner has a whole column on each usable facet in either winding', () => {
  const outline = [[0,11],[2,6],[6,2],[13,0],[52,0],[52,49],[0,49]];
  // Only the west side faces the road. The turn continues onto the last facet.
  const street = (_x,_z,nx)=>nx < -.6;
  for (const ring of [outline,outline.toReversed()]) {
    const data = town([[ring,0,26]],[],true,false,undefined,street);
    const c = data.chunks[0];
    const corner = c.wallQuads.filter(i=>c.normals[i*3]<0 && c.normals[i*3+2]<0);
    assert.equal(corner.length,3);
    const rows = c.win[4*c.wallQuads.find(i=>c.normals[i*3]===-127)+1];
    assert.ok(rows>2);
    for (const i of corner) {
      assert.equal(c.win[i*4],1);
      assert.equal(c.win[i*4+1],rows);
      assert.ok(c.winSize[i*4] <= c.win[i*4+2] - .99, 'two half-metre reveals');
    }
    let count = 0;
    eachFacadeWindow(c,0,0,Infinity,1,data.metersScale,'original',true,()=>count++,
      (_ax,_az,_bx,_bz,nx,nz)=>nx<0 && nz<0);
    assert.equal(count,3*rows);
  }
});

test('a lower roof hides windows without lifting the storeys on part of a facade', () => {
  const data = town([[68,42,30],[24,17,5,0,1000,983]]);
  const c = data.chunks[0], north = 1000*span/4096;
  const front = c.wallQuads.filter(i=>c.normals[i*3+2]===-127 && Math.abs(c.positions[i*3+2]-north)<.001);
  const plan = i=>Math.floor(c.facade[i*3+2]/OPENING_PLAN);
  const blocked = front.find(i=>plan(i)<0), open = front.find(i=>plan(i)>=0);
  assert.ok(blocked!=null && open!=null);
  const floor = i=>c.positions[3*i+1]-c.facade[3*i+1]*c.win[i*4+3];
  assert.ok(Math.abs(floor(blocked)-floor(open))<.001);
  assert.equal(c.win[blocked*4+1],c.win[open*4+1]);
  const first = floor(blocked) - plan(blocked)*c.win[blocked*4+3];
  for (const style of ['original','modern','victorian','futuristic','mixed']) for (const terrain of [0,1]) {
    const panes = [];
    eachFacadeWindow(c,0,0,Infinity,terrain,data.metersScale,style,true,p=>panes.push({...p}),
      (x,z,_bx,_bz,_nx,nz)=>nz<-.99 && Math.abs(x-c.positions[3*blocked])<.001 && Math.abs(z-north)<.001);
    assert.ok(panes.length>0);
    assert.ok(panes.every(p=>p.y-p.hh>5));
    assert.ok(panes.some(p=>p.y>=first && p.y<first+c.win[blocked*4+3]), 'first clear storey has glass');
  }
});

test('a setback standing on the roof leaves every window on the facade beneath it', () => {
  // a tower part rises from the podium's roof flush with three of its walls
  const podium = [60,40,30], tower = [20,40,60,30];
  const panes = parts => {
    const data = town(parts), out = {};
    for (const c of data.chunks) for (const side of ['west','north','south']) {
      const keep = (_ax,_az,_bx,_bz,nx,nz) => side === 'west' ? nx < -.99 : side === 'north' ? nz < -.99 : nz > .99;
      eachFacadeWindow(c,0,0,Infinity,0,data.metersScale,'original',true,p => {
        if (p.y < 30) out[side] = (out[side] ?? 0) + 1;
      },keep);
    }
    return out;
  };
  const alone = panes([podium]), stacked = panes([podium,tower]);
  for (const side of ['west','north','south']) {
    assert.ok(alone[side] > 20, `${side}: ${alone[side]} panes on the podium alone`);
    assert.equal(stacked[side], alone[side], `${side} wall under the setback`);
  }
});

test('short returns, recessed corners and slivers do not get a squeezed window', () => {
  const outline = [[0,0],[20,0],[20,10],[23,14],[34,14],[34,0],[54,0],[54,50],[0,50]];
  const sliver = [[0,3],[3,0],[48,0],[48,48],[0,48]];
  for (const ring of [outline,sliver]) {
    const c = town([[ring,0,18]]).chunks[0];
    assert.ok(c.wallQuads.length>=4);
    assert.ok(c.wallQuads.every(i=>!c.normals[3*i] || !c.normals[3*i+2]));
  }
});

test('a compact island in pedestrian paving has a single display row and one front, with its measured height intact', () => {
  const lot = [26,9,6,0,1000,1000];
  const plan = (c,q)=>Math.floor(c.facade[q*3+2]/OPENING_PLAN);
  const data = town([lot],[],true,true);
  const c = data.chunks[0];
  assert.equal(c.wallQuads.length,4);
  assert.equal(c.wallQuads.filter(q=>plan(c,q)===DISPLAY.front).length,1);
  assert.ok(c.wallQuads.every(q=>plan(c,q)>=DISPLAY.side && c.win[4*q+1]===1));
  assert.equal(data.footprints.pitchMask[0],0);
  assert.ok(data.footprints.heights[0]>=6 && data.footprints.heights[0]<6.5);
  for (const set of Object.values(data.accents)) assert.equal(set.count,0);
  for (const [part,plaza] of [[lot,false],[[...lot,{building:'house'}],true],
    [[...lot,{'building:levels':2}],true],[[32,40,6],true]]) {
    const other=town([part],[],true,plaza).chunks[0];
    assert.ok(other.wallQuads.every(q=>plan(other,q)<DISPLAY.side));
  }
});

test('a ground-level newsagent identifies a two-bay kiosk, but a nearby point alone does not', () => {
  const lot = [12,5,5,0,1000,1000];
  const fronts = (x, tags={}, plaza=false, building={})=>{
    const data=town([[...lot,building]], [{x,z:1002,tags:{class:'shop',subclass:'newsagent',...tags}}],true,plaza);
    const c=data.chunks[0];
    return c.wallQuads.filter(q=>Math.floor(c.facade[q*3+2]/OPENING_PLAN)===DISPLAY.front).length;
  };
  assert.equal(fronts(1006),1);
  assert.equal(fronts(1015),0);
  assert.equal(fronts(1006,{indoor:'yes'}),0);
  assert.equal(fronts(1006,{level:1}),0);
  assert.equal(fronts(1050,{}, {layer:1}),1);
  assert.equal(fronts(1050,{}, {brunnel:'bridge'}),0);
  assert.equal(fronts(1050,{}, {layer:1},{building:'house'}),0);
  const data=town([lot],[{x:1006,z:1002,tags:{subclass:'newsagent'}}]);
  const c=data.chunks[0];
  const q=c.wallQuads.find(i=>Math.floor(c.facade[i*3+2]/OPENING_PLAN)===DISPLAY.front);
  assert.equal(c.win[q*4],2);
  assert.ok(c.win.some((v,i)=>i%4===1 && v===STEP_ROWS && (c.win[i+1]&1)));
  for (const style of ['original','modern','victorian']) {
    let panes=0;
    eachFacadeWindow(c,0,0,Infinity,1,data.metersScale,style,true,()=>panes++,
      (_a,_b,_c,_d,_nx,nz)=>nz*c.normals[3*q+2]>126);
    assert.equal(panes,1,'one pane beside the glass door');
  }
});

test('a hotel board on the roof reserves the entrance and its two glazed neighbours', () => {
  const data=town([[40,18,19]], [{x:1020,z:1002,tags:{class:'lodging',subclass:'hotel'}}]);
  const c=data.chunks[0];
  const walls=c.wallQuads.filter(q=>c.facade[q*3+2]&SIGNED_ENTRY);
  assert.equal(walls.length,1);
  const q=walls[0];
  const count=c.win[4*q],pitch=c.win[4*q+2];
  assert.ok(count>=3);
  assert.ok(c.win.some((v,i)=>i%4===2 && v===SIGN_SURFACE && c.win[i-2]<0 && c.positions[3*(i-2)/4+1]>18));
  assert.ok(c.win.some((v,i)=>i%4===1 && v===STEP_ROWS && (c.win[i+1]&1)));
  for (const style of ['original','modern','victorian']) {
    const panes=[];
    eachFacadeWindow(c,0,0,Infinity,1,data.metersScale,style,true,p=>{
      if(p.y<c.win[4*q+3]) panes.push({...p,x:p.x*data.metersScale});
    },(_a,_b,_c,_d,_nx,nz)=>nz<-.99);
    const mid=(c.positions[q*3]+c.positions[q*3+3])*.5*data.metersScale+(count%2?0:pitch*.5);
    for (const dir of [-1,0,1]) {
      const pane = panes.find(p=>Math.abs(p.x-mid-dir*pitch)<.1);
      assert.equal(!!pane,dir!==0);
      if (pane) assert.ok(pane.hh * 2 <= SHOP_DOOR_HEIGHT * .72 + .001, 'size the glazing to the public door');
    }
  }
});

test('a single-storey bank uses one glazing family and puts its only entry at pavement height', () => {
  const terrain = {grid:64, heights:Float32Array.from({length:65*65}, (_,i)=>i%65===16 ? -1 : 0)};
  const data = town([[128,28,5,0,960,1024]], [{x:1024,z:1026,tags:{class:'bank'}}],true,false,terrain);
  const c=data.chunks[0], signed=c.wallQuads.filter(i=>c.facade[i*3+2]&SIGNED_ENTRY);
  assert.equal(signed.length,1);
  const q=signed[0];
  assert.equal(c.wallQuads.length,4);
  for (const i of c.wallQuads) {
    assert.equal(Math.floor(c.facade[i*3+2]/OPENING_PLAN), i===q ? DISPLAY.officeFront : DISPLAY.officeSide);
    assert.equal(c.win[i*4+1],1);
  }
  assert.equal(c.windowStart[q]>>8,-GRADE_SCALE);
  const tops=[];
  for(let i=0;i<c.ground.length;i++) {
    if(c.win[4*i+1]===STEP_ROWS && (c.win[4*i+2]&1) && c.normals[3*i+1]>120)
      tops.push(c.positions[3*i+1]+c.ground[i]);
  }
  assert.equal(tops.length,4);
  assert.ok(tops.every(y=>Math.abs(y-(-1+STEP_RISE))<.035));
  for (const style of ['original','modern','victorian']) {
    let panes=0;
    eachFacadeWindow(c,0,0,Infinity,1,data.metersScale,style,true,()=>panes++,
      (_a,_b,_c,_d,_nx,nz)=>nz<-.99);
    assert.equal(panes,c.win[4*q]-1);
  }
});

test('the bank in a taller building occupies the street floor and leaves the upper windows', () => {
  const data = town([[100,28,19]], [{x:1050,z:1002,tags:{class:'bank'}}]);
  const c=data.chunks[0], q=c.wallQuads.find(i=>c.facade[i*3+2]&SIGNED_ENTRY);
  assert.ok(c.wallQuads.every(i=>Math.floor(c.facade[i*3+2]/OPENING_PLAN)<DISPLAY.side));
  assert.ok(c.win[q*4+1]>1);
  const panes=[];
  eachFacadeWindow(c,0,0,Infinity,1,data.metersScale,'original',true,p=>panes.push({...p}),
    (_a,_b,_c,_d,_nx,nz)=>nz<-.99);
  const street=panes.filter(p=>p.y<c.win[4*q+3]);
  assert.equal(street.length,c.win[4*q]-1);
  assert.ok(street.every(p=>Math.abs(p.hh-street[0].hh)<.001));
  assert.ok(panes.some(p=>p.y>c.win[4*q+3]));
});

test('a short solid return retains the storeys of the adjoining wall', () => {
  const ring=[[0,0],[25,0],[25,4],[50,4],[50,50],[0,50]];
  const c=town([[ring,0,5]]).chunks[0];
  const corner=span*1025/4096;
  const q=c.ground.findIndex((_,i)=>Math.abs(c.positions[i*3]-corner)<.01 && c.normals[i*3]===127);
  assert.ok(q>=0);
  assert.equal(c.win[4*q],0);
  assert.equal(c.win[4*q+1],1);
});

test('a low forecourt shop gets one glass front, the workshop also reserves a wide garage bay', () => {
  for (const [tags, role] of [[{class:'car',subclass:'car_repair'},DISPLAY.workshop],
    [{class:'fuel'},DISPLAY.front],[{class:'car',subclass:'car'},DISPLAY.front]]) {
    // Both ends of the front are level, but the rear is 3.24 m uphill.
    const terrain = { grid:1, heights:Float32Array.of(0,0,736,736) };
    const data = town([[40,18,5]], [{x:1020,z:1002,tags}],true,false,terrain);
    const c = data.chunks[0];
    const walls = c.wallQuads.filter(i => Math.floor(c.facade[i*3+2]/OPENING_PLAN) === role);
    assert.equal(walls.length, 1);
    assert.ok(c.wallQuads.every(i=>i===walls[0] || Math.floor(c.facade[i*3+2]/OPENING_PLAN)===DISPLAY.side));
    const signs = [];
    for (let i=0; i<c.win.length/4; i++) {
      if (c.win[4*i]<0 && c.win[4*i+2]===SIGN_SURFACE) signs.push(c.positions[3*i+1]);
    }
    assert.equal(signs.length,8,'one board on the public face');
    assert.ok(Math.min(...signs)>4.1+.18-3.24 && Math.max(...signs)<5,'between the glazing and roof');
    const columns = c.win[4*walls[0]];
    assert.ok(columns >= 3 && columns % 2 === 1);
    const w=4*walls[0];
    assert.ok(Math.abs(c.winSize[w+2] * c.win[w+3] + .18)<.01, 'sill is measured from the street');
    for (const style of ['original','modern','victorian','mixed']) {
      let panes=0;
      eachFacadeWindow(c,0,0,Infinity,1,data.metersScale,style,true,()=>panes++,
        (_a,_b,_c,_d,_nx,nz)=>nz<-.99);
      assert.equal(panes, columns - (role === DISPLAY.workshop ? 2 : 1));
    }
  }
});

test('the measured thickness of a low cap survives decoding and does not create an extra floor', () => {
  for (const detailed of [true,false]) {
    const data = town([[60,20,1],[50,15,19,18,1100]],[],detailed);
    assert.deepEqual([...data.footprints.heights],[1,19]);
    assert.deepEqual([...data.footprints.bases],[0,18]);
    assert.equal(grids(data),0);
    assert.equal(data.stats.windows,0);
    for(const set of Object.values(data.accents)) assert.equal(set.count,0);
  }
});

test('street-facing supports, thin panels and tagged pedestals never receive window or door grids', () => {
  for (const detailed of [true,false]) {
    const data = town([[9,9,24],[4,84,12,0,1200],[18,18,6,0,1300,1000,{'building:part':'pedestal'}]],[],detailed);
    assert.equal(data.stats.buildings,3);
    assert.equal(grids(data),0);
    assert.equal(data.stats.windows,0);
    const ordinary = town([[10,42,12]],[],detailed);
    assert.ok(detailed ? grids(ordinary) > 0 : ordinary.stats.windows > 0);
  }
});

test('post and wall recognition uses the complete rotated plan and honours occupied use', () => {
  const turn = r => r.map(([x,z])=>[x*.8+z*.6,z*.8-x*.6]);
  assert.equal(solidPart({},turn(rect(24,1)),1,9,true),'panel');
  assert.equal(solidPart({},turn(rect(4,4)),1,26,true),'pier');
  assert.equal(solidPart({},rect(24,1),1,9,false),null);
  assert.equal(solidPart({},turn(rect(3.2,17)),1,10,true),null);
  assert.equal(solidPart({building:'kiosk'},rect(3,2),1,3,true),null);
  assert.equal(solidPart({class:'house'},rect(3,3),1,14,true),null);
});

test('a narrow facade retains windows only with a full room behind its long edge', () => {
  const panel = [80,3,11], house = [80,45,33,0,1000,1003];
  const front = parts => town(parts).chunks.some(c => c.wallQuads.some(i =>
    Math.abs(c.positions[3*i+2] - 1000*span/4096) < 0.001 &&
    Math.abs(c.positions[3*i+5] - 1000*span/4096) < 0.001));
  assert.equal(front([panel,house]),true);
  assert.equal(front([panel,[80,45,33,0,1080,1003]]),false);
  assert.equal(front([panel,[80,45,4,0,1000,1003]]),false);
  assert.equal(front([[...panel,0,1000,1000,{barrier:'wall'}],house]),false);
});

test('a centered monument point only claims its own small base', () => {
  const p = {x:1006,z:1006,tags:{class:'monument',subclass:'monument'}};
  assert.equal(grids(town([[12,12,5]],[p])),0);
  assert.ok(grids(town([[12,12,5]],[{...p,x:1015}])) > 0);
  assert.ok(grids(town([[12,12,5]],[{...p,tags:{subclass:'artwork',indoor:true}}])) > 0);
  assert.ok(grids(town([[60,60,8]],[{...p,x:1030,z:1030}])) > 0);
});

test('isolated floating coping goes away, a band supported at one end stays', () => {
  const cap = [88,2,12,11];
  assert.equal(town([cap]).stats.buildings,0);
  const supported = town([cap,[10,10,11,0,1086,995]]);
  assert.equal(supported.stats.buildings,2);
  assert.ok(supported.footprints.bases.includes(11));
});

test('a row of piers is not a street frontage', () => {
  const [x,z] = tileCorner(tile);
  const near = width => builtUpAt({building:[300,320,340].map(d=>({
    properties:{render_height:18},geometry:{type:'Polygon',coordinates:[rect(width,width).map(([u,v])=>
      [lngFromMercator(x+u+d),latFromMercator(z-v-300)])]}
  }))},[x,z],span,1.3);
  assert.equal(near(3)(320,296,0,1),false);
  assert.equal(near(18)(320,296,0,1),true);
});
