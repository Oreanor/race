import test from 'node:test';
import assert from 'node:assert/strict';
import { VectorTile } from '@mapbox/vector-tile';
import { buildTile } from '../src/world3d/tiles/buildTile.ts';
import { attachedTowers, castleGrounds, courtRuns, curtainRuns, innerTower, planCastles, wallTowers } from '../src/world3d/tiles/castlePlan.ts';
import { battlements, MERLON_HEIGHT, venueColours, venueWall, PALACE_ROOF_MATERIAL } from '../src/world3d/tiles/venueModels.ts';
import { venueKind, venueUse, venueAt, CLASSIC, FUTURE } from '../src/world3d/tiles/venueSites.ts';
import { prepareFacadeIndex, fillFacadeIndex } from '../src/world3d/tiles/facadeIndices.ts';
import { isCastleStyle, SKINS } from '../src/world3d/buildings/skins.ts';
import { facadeWindows } from '../src/world3d/map/facadeGlass.ts';
import { roofClearanceAt, surfaceHeight } from '../src/game/buildings/RoofGenerator.ts';
import { roofProfileOf } from '../src/world3d/map/footprintQuery.ts';
import { lngFromMercator, latFromMercator, tileSpan } from '../src/world3d/mercator.ts';

const tile = {x:8192,y:8192,z:14};
const rectangle = (w,h) => [[-w,-h],[w,-h],[w,h],[-w,h]];
const round=Array.from({length:28},(_,i)=>[36*Math.cos(i*Math.PI/14),36*Math.sin(i*Math.PI/14)]);
function scene(properties,{ring=rectangle(65,49),hole,props={},xx=1000,height=12,options={}}={}) {
  const loop = ps => [...ps,ps[0]].map(([x,y])=>({x:x+1000,y:y+1000}));
  const layer = (f,extent)=>({extent,length:1,feature:()=>f});
  const vt=Object.create(VectorTile.prototype);
  vt.layers={
    building:layer({type:3,properties:{render_height:height,...props},loadGeometry:()=>hole?[loop(ring),loop(hole)]:[loop(ring)]},4096),
    poi:layer({type:1,properties,loadGeometry:()=>[[{x:xx*2,y:2000}]]},8192),
  };
  const doors=[];
  const d=buildTile(vt,tile,{chunks:2,windows:false,detailed:{region:''},facesStreet:(_x,_y,nx)=>nx>.95,
    entrance:(...args)=>doors.push(args),...options});
  return {...d,doors,c:d.chunks[0]};
}

test('a defensive site needs an explicit castle, conflicting or ambiguous records keep the ordinary building',()=>{
  const tag={class:'castle',subclass:'castle'};
  for (const name of ['', 'Forte da Vila', 'Петропавловская крепость','Руины замка','Усадьба','Castle Hotel','Torre de Menagem','Casa do Galvão','Кремль','Villa Castello'])
    assert.equal(venueKind({...tag,name}),undefined,name);
  assert.equal(venueKind({...tag,name:'Castelo de Guimarães'}),'castle');
  assert.equal(venueKind({...tag,name:'Paço dos Duques','name:en':'Palace of the Dukes'}),'palace');
  assert.equal(venueKind({...tag,name:'Palace','name:ru':'Замок'}),undefined);
  assert.equal(venueKind({...tag,name:'Castle',subclass:'ruins'}),undefined);
  assert.equal(venueKind({subclass:'museum',name:'Church Museum'}),undefined);
  assert.equal(venueKind({subclass:'museum',name:'Schacht 4'}),undefined);
  assert.equal(venueKind({...tag,name:'Castle Chapel'}),undefined);
  assert.equal(venueKind({class:'hotel',name:'Castle'}),undefined);
  assert.equal(venueUse({building:'church'},'museum',2000,12),undefined);
  assert.equal(venueAt([{x:0,y:0,kind:'castle'},{x:1,y:0,kind:'palace'}],rectangle(30,40)),undefined);
  const palace=[{x:0,y:0,kind:'museum'},{x:1,y:0,kind:'palace'}];
  assert.equal(venueAt(palace,rectangle(30,40)),'palace');
  assert.equal(venueAt(palace.reverse(),rectangle(30,40)),'palace');
});

test('mall entrances belong to one public face regardless of POI extent and shopping floor',()=>{
  const mall={subclass:'mall',level:2};
  const a=scene(mall);
  assert.equal(a.doors.length,1);
  assert.equal(a.doors[0][2],1);
  assert.equal(a.c.wallQuads.length,0);
  assert.equal(a.footprints.heights.length,1);
  assert.equal(a.footprints.roofs[0],12);
  assert.ok(a.footprints.roofs[1]>12);
  assert.deepEqual(scene(mall).chunks,a.chunks);
  const def=scene({}).chunks;
  for (const properties of [{subclass:'supermarket'},{subclass:'shop',name:'Shopping Mall'},{subclass:'bus_stop',name:'Mall'}])
    assert.deepEqual(scene(properties).chunks,def);
  assert.deepEqual(scene(mall,{xx:1080}).chunks,def);
  assert.deepEqual(scene(mall,{ring:rectangle(8,9)}).chunks,scene({},{ring:rectangle(8,9)}).chunks);
});

test('a mapped courtyard stays open, with merlons on the walls and no extra rooftop towers',()=>{
  const hole=rectangle(38,25).reverse();
  const d=scene({subclass:'castle',name:'Замок'},{hole});
  const f=d.footprints;
  assert.equal(f.buildingStart[1],2);
  assert.equal(f.heights.length,1);
  assert.equal(d.doors.length,1);
  // Both faces are uninterrupted between the arch and the parapet.
  assert.ok(!d.c.positions.some((y,i)=>i%3===1 && y>5 && y<11.5));
  const top = c => Math.max(...c.positions.filter((_,i)=>i%3===1));
  assert.ok(Math.abs(top(d.c)-12-MERLON_HEIGHT)<.001);
  const blocked=scene({building:'castle'},{hole,options:{onElevatedBridge:(_x,_z,_g,_foot,top)=>top>12.5}});
  assert.equal(top(blocked.c),12);
  assert.deepEqual(scene({building:'castle'}).chunks,scene({}).chunks);
});

test('flat rectangular battlements follow one wall centreline and fine round tower outlines',()=>{
  const circle=(r,n)=>Array.from({length:n},(_,i)=>[r*Math.cos(i*2*Math.PI/n),r*Math.sin(i*2*Math.PI/n)]);
  const caps=(outline,path,scale=1)=>{
    const tops=[];
    let sides=0;
    battlements([outline],path,scale,8,(points,normal)=>{
      assert.equal(points.length,4);
      assert.ok(points.every(p=>p[1]===8 || p[1]===8+MERLON_HEIGHT));
      if (normal[1]===0) { sides++; return; }
      assert.deepEqual(normal,[0,1,0]);
      assert.ok(points.every(p=>p[1]===8+MERLON_HEIGHT));
      const [a,b,c]=points;
      assert.ok(Math.abs((b[0]-a[0])*(c[0]-b[0])+(b[2]-a[2])*(c[2]-b[2]))<1e-8);
      tops.push(points);
    });
    assert.equal(sides,4*tops.length);
    return tops;
  };
  const wall=caps(rectangle(10.5,1.05),[[-10.5,0],[10.5,0]]);
  assert.equal(wall.length,10);
  assert.ok(wall.flat().every(p=>Math.abs(p[2])<.4));
  const narrow=caps(rectangle(10.5,.3),[[-10.5,0],[10.5,0]]);
  assert.equal(narrow.length,10);
  assert.ok(narrow.flat().every(p=>Math.abs(p[2])<.3));
  // Corners stay occupied even if neither side is a multiple of the pitch.
  const corners=rectangle(4.28,5.78);
  const tower=caps(rectangle(5,6.5),corners);
  for (const [x,z] of corners) assert.ok(tower.some(([a,,c])=>
    Math.abs((a[0]+c[0])/2-x)<1e-8 && Math.abs((a[2]+c[2])/2-z)<1e-8
    && Math.abs(c[0]-a[0])>1 && Math.abs(c[2]-a[2])>1));
  assert.equal(caps(circle(6,64),circle(5.28,64)).length,16);
  assert.equal(caps(circle(12,128),circle(10.56,128),.5).length,16);
});

test('a mapped curtain claims its taller attached towers, preserving houses and artwork inside open cores',()=>{
  const loop=(ps,x,y)=>[...ps,ps[0]].map(([u,v])=>({x:x+u,y:y+v}));
  function part(id,x,y,r,height,props={},hollow=false) {
    const ring=loop(rectangle(r,r),x,y);
    const polygon=hollow ? [ring,loop(rectangle(r/2,r/2).reverse(),x,y)] : [ring];
    return {id,height,base:0,props,ring,polygon,area:4*r*r,box:[x-r,y-r,x+r,y+r]};
  }
  const court=part('court',100,100,30,17,{},true);
  const towers=[part('A',85,66,4,25,{},true),part('B',134,85,4,25)];
  const others=[part('home',66,90,4,25,{building:'house'}),part('inside',90,110,4,25),
    part('nearby',135,110,4,25),part('low',90,134,4,15),part('point',134,134,4,25)];
  const select=monuments=>attachedTowers(court,[court,...others,...towers],1,[],monuments);
  assert.deepEqual(select([[85,66]]),towers);
  assert.deepEqual(select([[85,63]]),[]);
});

const polygonArea=ring=>Math.abs(ring.reduce((sum,[x,y],i)=>{
  const [u,v]=ring[(i+1)%ring.length];
  return sum+x*v-y*u;
},0))/2;

test('separate bent curtains enclose a labelled castle without closing the gate or swallowing houses',()=>{
  const arc=[[50,95],[50,60],[150,60],[150,95],[148,95],[148,62],[52,62],[52,95]];
  const opposite=arc.map(([x,y])=>[200-x,200-y]);
  function part(id,points,props={}) {
    const ring=[...points,points[0]].map(([x,y])=>({x,y}));
    const xs=ring.map(p=>p.x),ys=ring.map(p=>p.y);
    return {id,height:5,base:0,props,ring,polygon:[ring],area:polygonArea(points),
      box:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]};
  }
  function layout(kind='castle',markers=[],x=100) {
    const shared={render_height:5};
    const parts=[part('north',arc,shared),part('south',opposite,shared),
      part('tower',rectangle(3,3).map(([x,y])=>[x+80,y+57]),shared),
      part('house',rectangle(3,3).map(([x,y])=>[x+110,y+57]),{building:'house'}),
      part('inside',rectangle(4,4).map(([x,y])=>[x+130,y+100]),shared)];
    return planCastles(parts,[{x,y:100,kind}],[],200,1,()=>false,markers);
  }
  const {ids,parts}=layout();
  assert.deepEqual([...ids],['north','south','tower']);
  assert.equal(parts.length,5);
  assert.deepEqual(parts.map(p=>p.props.castleEdge),['wall','wall','tower',undefined,undefined]);
  assert.equal(parts[0].height,parts[1].height);
  assert.ok(parts[2].height>parts[0].height);
  assert.equal(layout('castle',[[80,57]]).ids.size,2);
  assert.equal(layout('castle',[[80,61]]).ids.size,0);
  assert.equal(layout('castle',[],32).ids.size,0);
  assert.equal(layout('palace').ids.size,0);
});

test('a hillside curtain follows its own footprint, keeping square projections on level foundations',()=>{
  const outline=[[0,0],[22,0],[22,-6],[29,-6],[29,0],[100,0],[100,2],[0,2]];
  const {wall,towers}=wallTowers(outline,1);
  assert.deepEqual(towers,[outline.slice(1,5)]);
  assert.equal(curtainRuns(wall,1,()=>4).length,1);
  for(const height of [([x])=>x*.21,([x])=>Math.abs(50-x)*.2]) {
    const runs=curtainRuns(wall,1,height);
    assert.ok(runs.length>=8);
    assert.ok(Math.abs(runs.reduce((s,p)=>s+polygonArea(p.ring),polygonArea(towers[0]))-polygonArea(outline))<1e-6);
    for (const {ring,crest} of runs) for(const q of ring) assert.ok(Math.abs(height(q)-crest)<1.15);
  }
});

test('thin closed curtains can descend around an empty courtyard, inhabited wings remain level',()=>{
  const outer=rectangle(50,30),hole=rectangle(48,28).reverse();
  const grade=([x])=>x*.15;
  const runs=courtRuns([outer,hole],1,grade);
  assert.ok(runs.length>8);
  assert.ok(Math.abs(runs.reduce((n,r)=>n+polygonArea(r.ring),0)-624)<.001);
  for(const {ring,crest} of runs) {
    for(const q of ring) assert.ok(Math.abs(grade(q)-crest)<1.25);
    assert.equal(venueAt([{x:0,y:0,kind:'castle'}],ring),undefined);
  }
  assert.equal(courtRuns([outer,hole],1,()=>1),undefined);
  assert.equal(courtRuns([outer,rectangle(28,14).reverse()],1,grade),undefined);
});

test('a hillside walk is continuous across joins, with level merlons and a matching collision surface',()=>{
  const span=tileSpan(tile.z), terrain={grid:1,heights:Float32Array.of(0,span*.22,0,span*.22)};
  const {footprints:f,chunks,corner:[cx,cy]}=scene({building:'castle'},{
    hole:rectangle(61,45).reverse(),options:{terrain},
  });
  assert.ok(f.walks.size>4);
  for(const [id,walk] of f.walks) {
    const crest=f.roofs[id*8+7];
    const roof=roofProfileOf(f,id,cx,cy,0,1);
    for(let i=0;i<walk.length;i+=9) {
      const x=(walk[i]+walk[i+3]+walk[i+6])/3, z=(walk[i+1]+walk[i+4]+walk[i+7])/3;
      assert.ok(Math.abs(surfaceHeight(walk,x,z)-x*.22)<.001);
      const h=roofClearanceAt(lngFromMercator(cx+x),latFromMercator(cy-z),roof);
      assert.ok(Math.abs(h+crest-(12+x*.22))<.001);
    }
    assert.equal(roofProfileOf(f,id,cx,cy,0,0).peak,12);
  }
  let caps=0,slopes=0;
  for(const c of chunks) for(let i=0;i<c.ground.length;i++) {
    const h=c.positions[i*3+1];
    if (h>13 && c.normals[i*3+1]===127) {
      assert.ok(c.ground.slice(i,i+4).every(g=>g===c.ground[i]));
      caps++;
      i+=3;
    } else if (h===12 || h<0) {
      assert.ok(Math.abs(c.ground[i]-c.positions[3*i]*.22)<.02);
      if (c.winSize[4*i]===1 && c.win[4*i+3]===2) slopes++;
    }
  }
  assert.ok(caps>20 && slopes>20);
});

function enclosureParts(extra) {
  const parts=[];
  function add(id,u,v,r,height=5,props={},depth=r) {
    const cx=100+u,cy=100+v;
    const ring=[...rectangle(r,depth),[-r,-depth]].map(([x,y])=>({x:x+cx,y:y+cy}));
    parts.push({id,order:parts.length,height,base:0,props,ring,polygon:[ring],
      cx,cy,area:4*r*depth,box:[cx-r,cy-depth,cx+r,cy+depth]});
  }
  add('keep',0,0,6,27);
  add('duplicate',-21,-13,2.8,19);
  [[-21,-13],[0,-23],[21,-13],[21,13],[0,23],[-21,13]].forEach(([x,y],i)=>add('tower'+i,x,y,3));
  add('neighbour',-14,-13,3);
  add('house',-31,0,3,5,{building:'house'});
  if (extra) add(...extra);
  return parts;
}

function enclosure(blocked=()=>false,kind='castle',extra,monuments=[]) {
  return planCastles(enclosureParts(extra),[{x:100,y:100,kind}],[[124,100]],200,1,blocked,monuments);
}

test('the outer corners select ground towers, a true duplicate yields to the wider outline, adjacent houses stay',()=>{
  const {ids,parts}=enclosure();
  const byId=id=>parts.find(p=>p.id===id);
  assert.equal(byId('keep').height,27);
  assert.equal(byId('tower0').height,19);
  assert.equal(byId('duplicate'),undefined);
  for (const id of ['neighbour','house']) {
    assert.ok(!ids.has(id));
    assert.equal(byId(id).height,5);
  }
  for(let i=0;i<6;i++) {
    const p=byId('tower'+i);
    assert.ok(ids.has(p.id) && p.base===0 && p.height>11 && p.props.castleEdge==='tower');
  }
  const walls=parts.filter(p=>p.id.startsWith('curtain:'));
  assert.equal(walls.length,7);
  assert.ok(walls.every(p=>p.base===0 && p.height===11 && p.props.castleEdge==='wall'));
  const gate=walls.filter(p=>p.box[0]>120).sort((a,b)=>a.cy-b.cy);
  assert.equal(gate.length,2);
  assert.equal(gate[1].box[1]-gate[0].box[3],5);
});

test('blocked or unconfirmed castles leave all footprints intact',()=>{
  for(const plan of [enclosure(x=>x<80),enclosure(undefined,'palace')]) {
    assert.equal(plan.ids.size,0);
    assert.equal(plan.perimeters.length,0);
    assert.equal(plan.parts.length,10);
    assert.ok(plan.parts.every(p=>!p.props.castleEdge));
  }
  const acrossWall=enclosure(undefined,'castle',['hall',-50,0,29,8,{building:'commercial'},3]);
  assert.equal(acrossWall.ids.size,0);
  assert.equal(acrossWall.parts.length,11);
});

test('only the inside of a confirmed enclosure keeps the old city',()=>{
  const {perimeters}=enclosure();
  const inside=castleGrounds(perimeters,[]);
  assert.ok(inside(86,87));
  assert.ok(!inside(69,100));
  assert.ok(!inside(78,78),'corner of the bounding box outside the actual wall');
  const make=(props={},height=17,half=4)=>enclosureParts(['inner',4,13,half,height,props]).at(-1);
  const mark=p=>innerTower(p,[],1,[],[]);
  assert.ok(mark(make()));
  assert.ok(!mark(make({},8)));
  assert.ok(!mark(make({},17,7)));
  assert.ok(!mark(make({building:'house'})));
  assert.ok(!mark(make({'building:levels':5})));
  assert.ok(!innerTower(make(),[],1,[{x:104,y:113,kind:'museum'}],[]));
  assert.ok(!innerTower(make(),[],1,[],[[104,113]]));
});

test('court houses retain domestic windows, steps and roofs through all city skins, the neighbour changes',()=>{
  const feature=(x,y,w,h,height,props={},hole)=>{
    const loop=ps=>[...ps,ps[0]].map(([u,v])=>({x:x+u,y:y+v}));
    return {type:3,properties:{...props,render_height:height},
      loadGeometry:()=>[loop(rectangle(w,h)),...(hole?[loop([...hole].reverse())]:[])]};
  };
  const buildings=[
    feature(1000,1000,106,82,17,{building:'castle'},rectangle(94,71)),
    feature(955,1000,20,14,12,{building:'house'}),
    feature(1040,1000,7,7,17),
    feature(1145,1000,20,14,12,{building:'house'}),
    feature(1000,950,11,10,31,{building:'house'}),
  ];
  const vt=Object.create(VectorTile.prototype);
  vt.layers={building:{extent:4096,length:buildings.length,feature:i=>buildings[i]}};
  const d=buildTile(vt,tile,{chunks:2,windows:false,detailed:{region:''},facadeSkin:2});
  const c=d.chunks[0], fp=d.footprints;
  const owners=new Set();
  let start=0, brick=0;
  for(let i=0;i<c.buildingRuns.length;i+=2){
    const id=c.buildingRuns[i],end=c.buildingRuns[i+1];
    owners.add(id);
    const interior=id===1 || id===2 || id===4;
    for(let j=start;j<end;j++){
      assert.equal(isCastleStyle(c.style[j*3+1]),interior);
      if(!interior) continue;
      assert.equal(c.style[j*3],0);
      assert.ok(c.style[j*3+2]<30);
      const [cols,rows,mask,material]=c.win.subarray(j*4,j*4+4);
      if(cols<0) assert.equal(-cols&31,31);
      if(rows<0) assert.equal(mask,31);
      if(id===2) {
        assert.ok(c.positions[3*j+1]<=17.001);
        if(rows===-1 && material===3) brick++;
      }
    }
    start=end;
  }
  assert.equal(owners.size,5);
  assert.ok(brick>0);
  assert.deepEqual([0,1,2,4].map(id=>fp.pitchMask[id]),[31,31,31,31]);
  assert.ok(fp.heights[1]>13,'a freestanding house has room for a tiled roof in the open court');
  assert.ok(fp.heights[4]>=31,'the domestic facade does not lower a tall house');
  const windows=(id,skin)=>{
    const x=(fp.bounds[id*4]+fp.bounds[id*4+2])/2,z=(fp.bounds[id*4+1]+fp.bounds[id*4+3])/2;
    const out=[];
    facadeWindows(c,x,z,1,1,d.metersScale,skin,true,out);
    return out;
  };
  const old=windows(1,'original');
  assert.ok(old.length>4);
  assert.ok(old.every(w=>w.hw<w.hh));
  for (const skin of SKINS) assert.deepEqual(windows(1,skin),old,skin);
  assert.notDeepEqual(windows(3,'original'),windows(3,'futuristic'));
});

test('a round hall within an identified castle keeps its classic shell',()=>{
  const loop=ps=>[...ps,ps[0]].map(([x,y])=>({x:x+1000,y:y+1000}));
  const layer=features=>({extent:4096,length:features.length,feature:i=>features[i]});
  const vt=Object.create(VectorTile.prototype);
  vt.layers={
    building:layer([
      {type:3,properties:{building:'castle',render_height:14},
        loadGeometry:()=>[loop(rectangle(110,95)),loop(rectangle(89,80).reverse())]},
      {type:3,properties:{render_height:12},loadGeometry:()=>[loop(round)]},
    ]),
    poi:layer([{type:1,properties:{subclass:'circus'},loadGeometry:()=>[[{x:1000,y:1000}]]}]),
  };
  const {chunks:[c]}=buildTile(vt,tile,{chunks:2,windows:false,detailed:{region:''}});
  const masks=new Set();
  for(let i=0;i<c.win.length;i+=4) if(c.win[i+1]===-1) masks.add(c.win[i+2]);
  assert.deepEqual(masks,new Set([0,31]));
  const active=prepareFacadeIndex(c.index,c.win,c.baseIndexCount,0);
  const first=active.array.slice(0,active.fullCount);
  for (const skin of SKINS) {
    fillFacadeIndex(active,c.index,c.baseIndexCount,SKINS.indexOf(skin));
    assert.deepEqual(active.array.slice(0,active.fullCount),first);
  }
});

test('the castle cannot claim a pedestal or put a wall through a monument',()=>{
  const withStatue=(x,y)=>enclosure(undefined,'castle',undefined,[[x,y]]);
  assert.ok(!withStatue(79,87).ids.has('tower0'));
  assert.equal(withStatue(76,100).ids.size,0);
  assert.equal(withStatue(88,100).ids.size,14);
});

test('only towers have slits in a castle assembled from separate buildings',()=>{
  const layer=features=>({extent:4096,length:features.length,feature:i=>features[i]});
  const vt=Object.create(VectorTile.prototype);
  // Local metres to grid units at the equator, z14.
  const px=n=>1000+(n-100)/.597;
  vt.layers={
    building:layer(enclosureParts().map(p=>({type:3,properties:{...p.props,render_height:p.height},
      loadGeometry:()=>[p.ring.map(q=>({x:px(q.x),y:px(q.y)}))]}))),
    poi:layer([{type:1,properties:{building:'castle'},loadGeometry:()=>[[{x:1000,y:1000}]]}]),
  };
  const {chunks,footprints}=buildTile(vt,tile,{chunks:2,windows:false,detailed:{region:''}});
  const walls=new Set(), towers=new Set();
  for(const c of chunks) {
    let start=0;
    for(let i=0;i<c.buildingRuns.length;i+=2) {
      const owner=c.buildingRuns[i],end=c.buildingRuns[i+1],h=footprints.heights[owner];
      if (h===11) walls.add(owner);
      for(let j=start;j<end;j++) {
        const y=c.positions[3*j+1];
        if (y<=5 || y>=h-.5) continue;
        assert.notEqual(h,11,'solid wall between towers');
        if (h>11) towers.add(owner);
      }
      start=end;
    }
  }
  assert.equal(walls.size,7);
  assert.ok(towers.size>1);
});

test('circus, theatre and museum change visible geometry in place with one stable collision plan',()=>{
  for (const [subclass,ring] of [['theatre',rectangle(58,38)],['museum',rectangle(65,46)],['circus',round]]) {
    const {c}=scene({subclass},{ring});
    const index=prepareFacadeIndex(c.index,c.win,c.baseIndexCount,0);
    assert.ok(index);
    const visible = skin => {
      fillFacadeIndex(index,c.index,c.baseIndexCount,skin);
      return [...index.array.slice(0,index.fullCount)];
    };
    const before=visible(0), after=visible(SKINS.indexOf('futuristic'));
    assert.notDeepEqual(before,after);
    for (const [list,show,hide] of [[before,CLASSIC,FUTURE],[after,FUTURE,CLASSIC]]) {
      assert.ok(list.some(i=>c.win[i*4+2]===show));
      assert.ok(list.every(i=>c.win[i*4+2]!==hide));
    }
    for (const skin of ['modern','victorian','mixed','southern','original'])
      assert.deepEqual(visible(SKINS.indexOf(skin)),before);
  }
});

test('palace plaster continues behind the portico, with matching copper on both roofs',()=>{
  const palettes=Array.from({length:8},(_,seed)=>venueColours('palace',seed));
  assert.equal(palettes.filter(([[r,g,b]])=>r>g && g>b).length,7);
  assert.equal(palettes.filter(([[r,g,b]])=>b>g && g>r).length,1);
  for(const [wall,roof] of palettes) {
    assert.ok(roof[0]>roof[1] && roof[1]>roof[2]);
    const panels=[];
    venueWall('palace',30,12,0,true,{wall,roof,windows:false},
      (points,n,colour,material)=>panels.push({points,n,colour,material}),()=>true,()=>0,()=>{});
    assert.ok(panels.some(p=>p.points.length===3 && p.colour===wall));
    const slopes=panels.filter(p=>p.n[1]>0 && p.n[1]<1);
    assert.equal(slopes.length,2);
    assert.ok(slopes.every(p=>p.colour===roof && p.material===PALACE_ROOF_MATERIAL));
    // Nothing should mask the real wall between columns.
    assert.ok(!panels.some(({points})=>points.length===4 && points.every(p=>p[2]>0)
      && Math.abs(points[1][0]-points[0][0])>10 && points[2][1]-points[0][1]>3));
  }
  const {c}=scene({subclass:'palace'});
  assert.ok(c.positions.some((y,i)=>i%3===1 && y===12 && c.win[(i-1)/3*4+3]===PALACE_ROOF_MATERIAL));
});

test('columns flank the door without clipping its casing or overlapping one another',()=>{
  for(const kind of ['palace','theatre','museum']) for(const width of [9,12,16,30]) {
    const [wall,roof]=venueColours(kind,0);
    const bases=[];
    let mask=31;
    venueWall(kind,width,12,0,true,{wall,roof,windows:false},(points,n)=>{
      if ((mask & CLASSIC) && n[2]===1 && points[0][1]<0 && points[0][2]>.5)
        bases.push([points[0][0],points[1][0]]);
    },()=>true,()=>0,bits=>{mask=bits;});
    assert.equal(bases.length,width>13?6:4);
    bases.sort(([x],[y])=>x-y);
    for (const [j,[l,r]] of bases.entries()) {
      assert.ok(r<width/2-1.73 || l>width/2+1.73);
      assert.ok(j===0 || l>bases[j-1][1]);
    }
  }
});

test('palaces, museums and theatres have stable fitted entrances with valid geometry',()=>{
  for(const subclass of ['palace','theatre','museum']) {
    const {doors,c}=scene({subclass},{height:5});
    assert.equal(doors.length,1);
    assert.equal(c.wallQuads.length,0);
    assert.ok(c.positions.every(Number.isFinite));
    assert.ok(c.index.every(i=>i<c.positions.length/3));
    assert.equal(c.buildingRuns.at(-1),c.positions.length/3);
  }
  assert.deepEqual(scene({subclass:'theatre',indoor:'yes'}).chunks,scene({}).chunks);
});
