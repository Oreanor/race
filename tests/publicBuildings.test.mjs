import test from 'node:test';
import assert from 'node:assert/strict';
import { venueUse, venueKind, venueAt } from '../src/world3d/tiles/venueSites.ts';
import { venueWall, venueColours } from '../src/world3d/tiles/venueModels.ts';
import { PUBLIC_HEIGHT, publicSites } from '../src/world3d/tiles/publicSites.ts';

test('civic labels apply to compatible buildings and skip indoor tenants, stops and religious sites',()=>{
  for (const [kind,props] of [
    ['hospital',{amenity:'hospital'}],['school',{building:'school'}],['police',{class:'police'}],
    ['fire',{subclass:'fire_station'}],['workshop',{shop:'car_repair'}],
    ['terminal',{aeroway:'terminal'}],['station',{class:'railway',subclass:'station'}],
  ]) {
    assert.equal(venueKind(props),kind);
    assert.equal(venueUse({},kind,1050,7),kind);
    assert.equal(venueUse({building:'apartments'},kind,1050,7),undefined);
    assert.equal(venueUse({building:'church'},kind,1050,7),undefined);
    assert.equal(venueKind({...props,level:2}),undefined);
    assert.equal(venueKind({...props,indoor:'yes'}),undefined);
    assert.equal(venueKind({...props,religion:'christian'}),undefined);
  }
  for(const p of [{class:'railway',subclass:'subway'},{class:'aerialway',subclass:'station'},
    {class:'information',subclass:'terminal'},{class:'hospital',subclass:'clinic'},
    {class:'car',subclass:'car_dealer'},{amenity:'bus_station'}]) assert.equal(venueKind(p),undefined);
  assert.equal(venueUse({},'workshop',900,24),undefined);
  assert.equal(venueAt([{kind:'workshop',x:10,y:15},{kind:'mall',x:10,y:20}],[[0,0],[22,0],[22,27],[0,27]]),undefined);
});

function panels(kind,width,allow=true,height=PUBLIC_HEIGHT[kind],fireLevels) {
  const [wall,roof]=venueColours(kind,0);
  const items=[];
  let bits=31, doors=0;
  venueWall(kind,width,height,0,true,{wall,roof,windows:false,fireLevels},
    (points,n,colour)=>items.push({points,n,colour,bits}),(_a,_b,gate)=>!gate||allow,
    ()=>{doors++;return 0},value=>{bits=value});
  assert.equal(bits,31);
  return {items,doors};
}
test('public entrances and whole service bays fit the exposed frontage, with one shared entrance per skin',()=>{
  for(const kind of Object.keys(PUBLIC_HEIGHT)) for(const width of [9,13,22,44,118]){
    const {items,doors}=panels(kind,width);
    assert.equal(doors,1,kind);
    for(const {points,n} of items) {
      assert.ok([3,4].includes(points.length));
      assert.ok(Math.abs(Math.hypot(...n)-1)<1e-5);
      for(const [x,y,z] of points) {
        assert.ok(x>=-1e-6&&x<=width+1e-6&&y>=-.45&&y<=PUBLIC_HEIGHT[kind]&&z>=0&&z<=1.2,kind);
      }
    }
    const blocked=panels(kind,width,false);
    assert.equal(blocked.doors,0);
    assert.ok(blocked.items.every(item=>item.points.every(p=>p[2]<.12)));
  }
  const station=panels('station',32);
  assert.deepEqual([...new Set(station.items.map(p=>p.bits))],[25,6]);
  assert.ok(panels('terminal',32).items.every(p=>p.bits===31));
  const bays=w=>panels('fire',w).items.filter(p=>p.points[0][1]===-.4&&p.points[0][2]===.07).length;
  assert.equal(bays(10),1);
  assert.equal(bays(28),4);
});

test('a five-storey fire station keeps four window rows above ground-level gates',()=>{
  for(const [height,levels,count] of [[7,undefined,0],[15,5,4],[17.5,undefined,4]]) {
    const {items}=panels('fire',28,true,height,levels);
    const rows=items.filter(({points:p})=>p[0][2]===.035 && p[0][1]>5 && p[0][0]<14 && p[1][0]>10);
    assert.equal(new Set(rows.map(({points:p})=>p[0][1])).size,count);
    const gates=items.filter(({points:p})=>p[0][2]===.07 && p[0][1]===-.4);
    assert.equal(gates.length,4);
    assert.ok(gates.every(({points:p})=>p[2][1]<4.5));
  }
});

const layer=features=>({extent:4096,length:features.length,feature:i=>features[i]});
const outline=(x,y,w,h)=>[{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h},{x,y}];
function building(id,x,y,w,h){
  const ring=outline(x,y,w,h);
  return {id,ring,polygon:[ring],box:[x,y,x+w,y+h],area:w*h,cx:x+w/2,cy:y+h/2,base:0,height:8,props:{}};
}
test('campus selects its main building, airport gates identify the terminal only',()=>{
  const parts=[building('school',50,50,45,20),building('annex',100,50,22,18),building('terminal',400,200,125,62),building('hangar',800,200,120,110)];
  const campus={type:3,properties:{class:'school'},loadGeometry:()=>[outline(20,20,150,80)]};
  const gate=x=>({type:1,properties:{class:'gate'},loadGeometry:()=>[[{x,y:280}]]});
  const tile={layers:{landuse:layer([campus]),aeroway:layer([gate(430),gate(465)])}};
  const hints=publicSites(tile,parts,[],4096,1);
  assert.deepEqual([...hints],[['school','school'],['terminal','terminal']]);
});
