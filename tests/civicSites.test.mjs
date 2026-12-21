import test from 'node:test';
import assert from 'node:assert/strict';
import { VectorTile } from '@mapbox/vector-tile';
import { buildTile } from '../src/world3d/tiles/buildTile.ts';
import { civicKind } from '../src/world3d/tiles/civicSites.ts';
import { CLASSIC, FUTURE } from '../src/world3d/tiles/venueSites.ts';
import { tileSpan } from '../src/world3d/mercator.ts';

const tile = { z:14, x:8192, y:8192 };
const extent = 4096;
const point = (name, subclass = 'attraction', x = 1024) => ({
  type:1, properties:{ class:'attraction', subclass, name },
  loadGeometry: () => [[{ x:x*2, y:2048 }]],
});
const part = (radius, top, base = 0, dx = 0, sides = 16) => {
  const ring = Array.from({length:sides}, (_,i) => ({
    x:1024+dx+Math.round(radius*Math.cos(i*2*Math.PI/sides)),
    y:1024+Math.round(radius*Math.sin(i*2*Math.PI/sides)),
  }));
  return { type:3, properties:{render_height:top,render_min_height:base}, loadGeometry:()=>[[...ring,ring[0]]] };
};
function scene(pois, parts, options = {}) {
  const layer = (items,extent) => ({ length:items.length, extent, feature:i=>items[i] });
  const vt = Object.create(VectorTile.prototype);
  vt.layers = { poi:layer(pois,extent*2) };
  if (parts) vt.layers.building = layer(parts,extent);
  return buildTile(vt,tile,{chunks:2,windows:false,detailed:{region:''},...options});
}

test('civic names are restricted to appropriate POIs', () => {
  for (const [subclass,name] of [['hotel','Farol Design Hotel'],['bar','Berliner Fernsehturm'],
    ['restaurant','Le Circus'],['place_of_worship','Lighthouse'],['attraction','Brunnen am Wasserturm'],
    ['attraction','View of Berlin TV Tower'],['bus_stop','Wasserturm']])
    assert.equal(civicKind({subclass,name}),undefined);
  assert.equal(civicKind({class:'attraction','name:en':'Žižkov Television Tower'}),'television');
  assert.equal(civicKind({subclass:'lighthouse'}),'lighthouse');
});

test('one light on a pier, even with no buildings, no duplicate in the tile buffer or on a lane', () => {
  const light = point('Farolim de Felgueiras');
  const d = scene([light,light]);
  assert.equal(d.stats.buildings,1);
  assert.equal(d.footprints.heights.length,2);
  assert.ok(Math.abs(d.footprints.roofs[2]-tileSpan(14)/4)<.001);
  assert.equal(d.footprints.bases[1],d.footprints.heights[0]);
  assert.ok(d.footprints.roofs[14]<d.footprints.roofs[6]);
  assert.deepEqual(scene([light]).chunks,d.chunks);
  assert.equal(scene([point('Farol','viewpoint')]).stats.buildings,0);
  assert.equal(scene([point('Farol','attraction',-5)]).stats.buildings,0);
  assert.equal(scene([light],[],{laneAt:()=>({})}).stats.buildings,0);
  assert.equal(scene([light],[],{onElevatedBridge:()=>true}).stats.buildings,0);
});

test('a lamp above a roof keeps the low service building', () => {
  const d = scene([point('Farol da Barra','viewpoint')],[part(21,6),part(8,61,55,10),part(4,62,61,10)]);
  assert.equal(d.stats.buildings,2);
  assert.equal(d.footprints.heights[1],62);
  assert.ok(d.footprints.heights[2]<10);
});

test('a headland changes the foundation grade without tilting the gallery', () => {
  const terrain = { grid:1, heights:new Float32Array([0,1050,0,1050]) };
  const d = scene([point('Farol do Cabo')],[part(7,22)],{terrain});
  const c = d.chunks[0];
  const skirt = c.ground.filter((_,i)=>c.positions[3*i+1]<-1);
  assert.ok(Math.max(...skirt)-Math.min(...skirt)>2);
  const tops = c.ground.filter((_,i)=>c.positions[3*i+1]>3);
  assert.equal(Math.max(...tops),Math.min(...tops));
  assert.equal(tops[0],d.footprints.roofs[7]);
});

test('use the full stack of a TV tower, preserve unrelated neighbours and restore all parts on rejection', () => {
  const parts = [part(9,205),part(25,235,205),part(4,265,235),part(1,374,265),part(14,12,0,72)];
  const poi = [point('Berliner Fernsehturm')];
  const d = scene(poi,parts);
  assert.equal(d.stats.buildings,2);
  const f = d.footprints;
  assert.equal(f.heights.length,5);
  assert.equal(f.heights[3],374);
  assert.ok(f.roofs[14]>f.roofs[6]*2);
  for (let i=1;i<4;i++) assert.equal(f.bases[i],f.heights[i-1]);
  assert.deepEqual(scene(poi,parts,{onElevatedBridge:(_x,_z,_g,_b,top)=>top>350}).footprints,scene([],parts).footprints);
});

test('an offset gallery and the tall pier supporting it belong to one TV tower', () => {
  const d = scene([point('Television Tower')],[part(5,132),part(4,134,0,15),
    part(24,72,61,11),part(4,180,132)]);
  assert.equal(d.stats.buildings,1);
  assert.ok(d.footprints.roofs[14]>12);
});

test('a theatre needs both a circus name and a round hall', () => {
  const circus = [point('Cirque Bormann-Moreno','theatre')];
  const round = [part(29,5,0,0,24)], square = [part(29,5,0,0,4)];
  assert.deepEqual(scene(circus,square).chunks,scene([],square).chunks);
  assert.deepEqual(scene([point('Theatre','theatre')],round).chunks,scene([],round).chunks);
  const d = scene(circus,round);
  assert.ok(d.footprints.roofs[0]<d.footprints.roofs[1]);
  assert.equal(d.footprints.pitchMask[0],31);
});

test('a larger circus gains bays, and an oval follows both axes without enlarging the doors', () => {
  const poi = [point('Circus','theatre')];
  const small = scene(poi,[part(20,12,0,0,32)]);
  const oval = part(40,12,0,0,32);
  const [ring] = oval.loadGeometry();
  for (const p of ring.slice(0,-1)) p.x = Math.round(1024+(p.x-1024)*1.35);
  const large = scene(poi,[oval]);
  const count = d => d.footprints.ringStart[1];
  assert.ok(count(large)>count(small)*2);
  const [x0,z0,x1,z1] = large.footprints.bounds;
  assert.ok(Math.abs((x1-x0)/(z1-z0)-1.35)<.03);
  for (const d of [small,large]) {
    assert.equal(d.footprints.heights[0],12);
    const c = d.chunks[0];
    let doors = 0;
    for (let i=0; i<c.positions.length; i+=12) {
      if (c.positions[i+1] !== Math.fround(-.12)) continue;
      const width = Math.hypot(c.positions[i]-c.positions[i+3],c.positions[i+2]-c.positions[i+5])*d.metersScale;
      assert.ok(width>1.8 && width<2.71);
      assert.equal(c.positions[i+7],3.25);
      doors++;
    }
    assert.equal(doors,3);
  }
});

test('all sections have finite geometry, valid ownership and no residential openings', () => {
  for (const [poi,parts] of [[point('Wasserturm'),[part(10,32)]],[point('Маяк'),[part(6,23)]],
    [point('Цирк','theatre'),[part(32,14)]],[point('Телебашня'),[part(8,155)]]]) {
    const d = scene([poi],parts);
    assert.equal(d.chunks.length,1);
    const c = d.chunks[0];
    assert.equal(c.wallQuads.length,0);
    assert.equal(c.buildingRuns.at(-1),c.positions.length/3);
    assert.equal(c.buildingRuns.length,d.footprints.heights.length*2);
    assert.ok(c.positions.every(Number.isFinite));
    assert.ok(c.index.every(i=>i<c.positions.length/3));
    const masks = new Set(c.win.filter((_,i)=>i%4===2));
    assert.deepEqual(masks,civicKind(poi.properties)==='circus'?new Set([31,CLASSIC,FUTURE]):new Set([31]));
    assert.ok(d.stats.triangles<1600);
    assert.ok(Math.abs(Math.max(...c.positions.filter((_,i)=>i%3===1))-Math.max(...d.footprints.heights))<.001);
  }
});
