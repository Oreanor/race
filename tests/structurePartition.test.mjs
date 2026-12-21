import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleBuildings, assembledWall, foundationHeight } from '../src/world3d/tiles/buildingAssembly.ts';
import { buildWorldTile, planBridges } from '../src/world3d/tiles/worldTile.ts';
import { rectangle } from './tileFixtures.mjs';
import { buildTile } from '../src/world3d/tiles/buildTile.ts';
import { tileSpan } from '../src/world3d/mercator.ts';
import { waterLevelIn } from '../src/world3d/tiles/groundVector.ts';

const tile = { z: 14, x: 7808, y: 6190 };
const options = { grid: 64, chunks: 4, region: 'Portugal', inset: 0 };

test('a short bevel and its long neighbour agree where the window run ends', () => {
  const a = [0,0], b = [100,0], c = [110,.2], d = [110,0];
  const house = end => ({contours:[[a,b,end,[110,90],[0,90]]]});
  assert.equal(assembledWall(house(c),a,b).length,100);
  assert.ok(Math.abs(assembledWall(house(c),b,c).length-Math.hypot(10,.2))<1e-6);
  assert.equal(assembledWall(house(d),a,b).length,110);
  assert.deepEqual(assembledWall(house(d),b,d),{length:110,offset:100});
});

test('a slight turn at an interior vertex ends the run even on two similar slopes', () => {
  const a = [50,40], b = [58,41], c = [75,43];
  const house = {contours:[[a,b,c,[75,60],[50,60]]]};
  for (const [p,q] of [[a,b],[b,c],[c,b],[b,a]]) {
    const wall = assembledWall(house,p,q);
    assert.ok(Math.abs(wall.offset)<1e-6);
    assert.ok(Math.abs(wall.length - Math.hypot(p[0]-q[0],p[1]-q[1]))<1e-6);
  }
});

test('a pond beside a cut contributes the same dry bank with or without a vector buffer', () => {
  const owner = {buffer:rectangle('water',4033,1245,4068,1280)};
  const dem = origin => Float32Array.from({length:256**2}, (_,k) => 80 + (k%256+0.5-origin)/5);
  const a = {...owner,dem:dem(256)};
  const whole = buildWorldTile(rectangle('water',1985,1245,2020,1280),tile,{...options,dem:dem(128)}).ground;
  for (const buffer of [new ArrayBuffer(0),rectangle('water',-63,1245,-28,1280)]) {
    const b = {buffer,dem:dem(0)};
    for (const [own,other,dx] of [[a,b,1],[b,a,-1]]) {
      const g = buildWorldTile(own.buffer,{...tile,x:tile.x+Number(dx<0)},{
        ...options,dem:own.dem,neighbours:[{...other,dx,dy:0}],
      }).ground;
      for (const field of ['waterLevel','heights','driveHeights']) {
        const expected = whole[field][20*65+32];
        assert.ok(Number.isFinite(expected));
        assert.equal(g[field][20*65+(dx>0?64:0)],expected);
      }
    }
  }
});

test('a long river follows the banks across independently shifted windows in Lite and Full', () => {
  const span = tileSpan(tile.z);
  const sources = Array.from({length:4}, (_,x) => ({
    buffer: rectangle('water',0,1200,4096,2800),
    dem: Float32Array.from({length:256**2}, (_,k) => 10 + 3*(x+(k%256+0.5)/256)),
  }));
  function build(x,lite) {
    return buildWorldTile(sources[x].buffer,{...tile,x:tile.x+x},{
      ...options, lite, dem:sources[x].dem,
      neighbours:[-1,1].map(dx=>({dx,dy:0,...sources[x+dx]})),
    }).ground;
  }
  const a=build(1,false), b=build(2,true);
  assert.deepEqual(build(1,true).driveHeights,a.driveHeights);
  assert.ok(a.waterLevel[32*65+64] > a.waterLevel[32*65]+1);
  for (let j=20;j<43;j++) {
    for (const field of ['waterLevel','heights','driveHeights'])
      assert.equal(a[field][j*65+64],b[field][j*65]);
    assert.equal(waterLevelIn(b.waterAreas,0,span*j/64),a.waterLevel[j*65+64]);
  }
  for (const [g,x] of [[a,span],[b,0]]) {
    const mesh=g.water;
    let count=0;
    mesh.ground.forEach((h,i)=>{
      if (Math.abs(mesh.positions[3*i]-x)>0.001) return;
      assert.ok(Math.abs(h-a.waterLevel[32*65+64])<0.001);
      count++;
    });
    assert.ok(count>0);
  }
});

// Put the same rectangle and eastward terrain grade across a boundary or
// in the middle of one tile. Change the order of the sources on each side.
function scene(layer, vertical, buffer = 0) {
  function part(offset, lo, hi, next) {
    const shape = vertical ? [1200,lo,2800,hi] : [lo,1200,hi,2800];
    return {
      tile: { ...tile, x: tile.x + +(!vertical && next), y: tile.y + +(vertical && next) },
      buffer: rectangle(layer, ...shape),
      dem: Float32Array.from({ length: 256**2 }, (_, k) =>
        28 + ((vertical ? k>>8 : k%256)+0.5-offset)/32),
    };
  }
  const whole = part(128, 952,3144,false);
  const parts = [part(256,3000,4096+buffer,false), part(0,-buffer,1096,true)];
  function build(a, b) {
    return buildWorldTile(a.buffer, a.tile, {
      ...options, dem: a.dem,
      neighbours: b ? [{ dx:b.tile.x-a.tile.x, dy:b.tile.y-a.tile.y, ...b }] : [],
      buildingAssemblies: assembleBuildings(b ? [a,b] : [a], a.tile),
    });
  }
  return [build(whole),build(parts[0],parts[1]),build(parts[1],parts[0])];
}

for (const vertical of [false,true]) {
  for (const buffer of [0,64]) test(`lake, vertical=${vertical}, buffer=${buffer}: one level, bed and bank`, () => {
    const [whole,a,b] = scene('water', vertical, buffer).map(d => d.ground);
    const level = whole.waterAreas[0].level;
    assert.ok(level > 25 && level < 27);
    const index = (x,y) => vertical ? x*65+y : y*65+x;
    for (const part of [a,b]) {
      assert.ok(Math.abs(part.waterAreas[0].level-level)<1e-5);
      assert.ok(part.water.index.length);
      for (const h of part.water.ground) assert.ok(Math.abs(h-level)<0.06);
      for (const field of ['waterLevel','heights','driveHeights']) {
        for (let i=17; i<47; i++) {
          const x = part[field][index(part === a ? 64 : 0,i)], y = whole[field][index(32,i)];
          assert.ok(Object.is(x,y) || Math.abs(x-y)<1e-5, JSON.stringify({field,i,x,y}));
        }
      }
    }
  });
  test(`building on a slope, vertical=${vertical}: common roof and collision heights`, () => {
    const [whole,a,b] = scene('building',vertical).map(d => d.buildings.footprints);
    assert.ok(whole.roofs[7] > 30);
    for (const part of [a,b]) {
      assert.equal(part.roofs[7], whole.roofs[7]);
      assert.deepEqual(part.heights, whole.heights);
      assert.deepEqual(part.bases, whole.bases);
    }
  });
}

test('four copies of the central lake corner use the same water column as the whole lake', () => {
  const dem = (x,y) => Float32Array.from({ length:256**2 }, (_,k) =>
    30 + (k%256+0.5-x)/32 + ((k>>8)+0.5-y)/64);
  const whole = buildWorldTile(rectangle('water',1536,1536,2560,2560),tile,
    { ...options, dem:dem(128,128) }).ground;
  const parts = [[0,0],[0,1],[1,0],[1,1]].map(([x,y]) => ({
    x,y, dem:dem(256*(1-x),256*(1-y)),
    buffer:rectangle('water',x ? 0 : 3584,y ? 0 : 3584,x ? 512 : 4096,y ? 512 : 4096),
  }));
  for (const part of parts) {
    const {x,y} = part;
    const neighbours = parts.filter(p => p!==part).map(p => ({ ...p, dx:p.x-x, dy:p.y-y }));
    const g = buildWorldTile(part.buffer, { ...tile, x:tile.x+x, y:tile.y+y },
      { ...options, dem:part.dem, neighbours:neighbours.reverse() }).ground;
    for (const field of ['waterLevel','heights','driveHeights']) {
      assert.equal(g[field][64*(1-x)+65*64*(1-y)],whole[field][32*66],field);
    }
  }
});

test('a three-tile building ignores artificial cut vertices even at a ridge', () => {
  const sources = [[3900,4096],[0,4096],[0,300]].map(([lo,hi],i) => ({
    tile: { ...tile, x:tile.x+i }, buffer: rectangle('building',lo,100,hi,600),
  }));
  for (const target of sources) {
    const assembly = assembleBuildings(sources, target.tile).get('0:0');
    const h = foundationHeight(assembly, (owner,u) => u===0 || u===1 ? 80 : 10+owner.x-tile.x);
    assert.equal(h, 12);
  }
});

test('one pitched roof in world coordinates, including the visible ridge and collision profile', () => {
  const parts = [[4076,4096],[0,20]].map(([lo,hi],i) => ({
    tile: { ...tile, x:tile.x+i }, buffer: rectangle('building',lo,1000,hi,1026),
  }));
  const opts = { chunks:1, detailed:{ region:'Portugal' }, windows:false };
  // The parent uses twice the extent, preserving the exact world coordinates.
  const parent = { z:13, x:tile.x/2, y:tile.y/2 };
  const whole = buildTile(rectangle('building',4076,1000,4116,1026,8192), parent, opts);
  const reference = whole.footprints.roofs;
  assert.ok(reference[6] > 0);
  assert.equal(whole.footprints.welds,undefined);
  let weld;
  for (const [i,part] of parts.entries()) {
    const data = buildTile(part.buffer, part.tile, {
      ...opts, buildingAssemblies:assembleBuildings(i ? parts.slice().reverse() : parts, part.tile),
    });
    const roof = data.footprints.roofs;
    const key = data.footprints.welds?.get(0);
    assert.ok(key);
    if (i===0) weld=key;
    else assert.equal(key,weld,'both orders of the source tiles must preserve the shared damage key');
    for (let j=0; j<8; j++) {
      const world = roof[j] + (j===2 || j===4 ? i*tileSpan(14) : 0);
      assert.ok(Math.abs(world-reference[j])<0.005, JSON.stringify({i,j,world,ref:reference[j]}));
    }
    const pos = data.chunks[0].positions;
    let ridge = false;
    for (let j=0; j<pos.length; j+=3) {
      if (pos[j+1] < reference[1]-0.005) continue;
      assert.ok(pos[j]>=-0.001 && pos[j]<=tileSpan(14)+0.001);
      if (Math.abs(pos[j]-(i ? 0 : tileSpan(14))) < 0.001) ridge = true;
    }
    assert.ok(ridge, 'visible roof reaches the shared section at full height');
  }
});

function bridge(points, source='secondary:1') {
  return { source, lines:[points.map(([x,y]) => ({x,y}))], bridge:true, level:1, half:4.6, foot:false };
}
const flat = { toMerc:1, groundAt:()=>10, driveAt:()=>10, waterAt:()=>null };
test('a change of scale between tile rows cannot drop a station from the bridge profile', () => {
  // Both workers have the same physical ridge. A change of latitude
  // puts the 8 m and 12 m stations just inside or outside the windows.
  const solve = (origin,scale,side) => {
    const terrain = (_,z) => 10 + Math.max(0,5-Math.abs(z-origin-16)*0.28);
    const at = {...flat,groundAt:terrain,driveAt:terrain,toMerc:scale,metersAtZ:z=>1+(z-origin)*1e-6};
    const pts = Array.from({length:41},(_,i)=>[100,origin+(i-20)*4]);
    const a=bridge(pts.slice(0,21)), b=bridge(pts.slice(20));
    const plan=planBridges(new Map([[1,side<0?a:b]]),200,200,at,new Map([[2,side<0?b:a]]));
    return plan.get(1).decks[0].h.at(side<0?-1:0);
  };
  const north=solve(200,1.0001,-1), south=solve(0,0.9999,1);
  assert.ok(Math.abs(north-south)<0.005,JSON.stringify({north,south}));
});

test('two sub-40 m fragments of a single bridge remain a deck', () => {
  const whole = planBridges(new Map([[1,bridge([[20,50],[80,50]])]]),100,100,flat);
  const split = planBridges(new Map([[1,bridge([[70,50],[100,50]])]]),100,100,flat,
    new Map([[2,bridge([[130,50],[100,50]])]]));
  assert.equal(whole.get(1).decks.length,1);
  for (const id of [1,2]) {
    assert.equal(split.get(id).decks.length,1);
    assert.equal(split.get(id).decks[0].length,30);
  }
});

test('moving a tile cut down a railway overpass approach leaves the entire descent in place', () => {
  const solve = (cut, side) => {
    const edge = side < 0 ? 500 : side > 0 ? 0 : 250;
    const x = s => edge + s - cut;
    const terrain = u => 100 - 0.05 * (u - x(0));
    const own = new Map(), near = new Map();
    const road = (id, a, b, span = false) => {
      const way = bridge([[x(a),100],[x(b),100]], 'minor:' + Math.min(id,3));
      way.bridge = span;
      way.level = +span;
      (side < 0 && a >= cut || side > 0 && b <= cut ? near : own).set(id, way);
    };
    road(0,-150,0);
    road(1,0,26,true);
    (side > 0 ? near : own).set(2, {
      ...bridge([[x(4),0],[x(4),200]],'rail:2'), bridge:false, level:0, rail:true, half:1.7,
    });
    road(3,26,side ? cut : 200);
    if (side) road(4,cut,200);
    const plan = planBridges(own,500,500,{ ...flat, groundAt:terrain, driveAt:terrain },near);
    const ramp = plan.get(side > 0 ? 4 : 3);
    return { ramp, edge };
  };
  const whole = solve(0,0).ramp.decks[0];
  for (const cut of [35, 59, 81, 101, 110, 150]) {
    for (const side of [-1,1]) {
      const { ramp, edge } = solve(cut,side);
      for (const deck of ramp.decks) deck.pts.forEach(([x],i) => {
        const s = x - edge + cut - 26;
        const j = Math.max(1,whole.s.findIndex(d => d >= s - 1e-8));
        const t = (s-whole.s[j-1])/(whole.s[j]-whole.s[j-1]);
        assert.ok(t >= -1e-6 && t <= 1+1e-6);
        assert.ok(Math.abs(deck.h[i] - (whole.h[j-1]*(1-t)+whole.h[j]*t)) < 1e-6);
      });
      if (cut < 26 + whole.length) {
        assert.equal(ramp.decks[0].pts.at(side < 0 ? -1 : 0)[0],edge);
      } else {
        assert.equal(ramp.rest[0].at(side < 0 ? -1 : 0).x,edge);
      }
    }
  }
});

test('a bridge crossing a ridge has the same solved profile and cross sections after a cut', () => {
  const build = (offset, side) => {
    const terrain = x => 10 + Math.max(0, 7-Math.abs(x-offset-19)*0.45);
    const at = { ...flat, groundAt:terrain, driveAt:terrain };
    const left = [offset-63,100], right = [offset+81,100], middle = [offset,100];
    const local = side===0 ? bridge([left,right]) : side<0 ? bridge([left,middle]) : bridge([middle,right]);
    const other = side<0 ? bridge([middle,right]) : bridge([left,middle]);
    return planBridges(new Map([[1,local]]),200,200,at,side ? new Map([[2,other]]) : undefined).get(1).decks[0];
  };
  const whole = build(100,0), a = build(200,-1), b = build(0,1);
  assert.equal(a.h.at(-1),b.h[0]);
  assert.deepEqual(a.frame.at(-1),b.frame[0]);
  assert.equal(a.half.at(-1),b.half[0]);
  for (const [part,offset] of [[a,200],[b,0]]) {
    part.pts.forEach(([x],i) => {
      const d = x-offset+63;
      const j = whole.s.findIndex(s => s >= d-1e-6);
      const expected = j===0 ? whole.h[0] : whole.h[j-1]+(whole.h[j]-whole.h[j-1])*(d-whole.s[j-1])/(whole.s[j]-whole.s[j-1]);
      assert.ok(Math.abs(part.h[i]-expected)<1e-6);
    });
  }
});
