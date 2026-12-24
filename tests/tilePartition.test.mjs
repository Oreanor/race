import assert from 'node:assert/strict';
import test from 'node:test';
import { PbfWriter } from 'pbf';
import { buildWorldTile, groundRoadLines } from '../src/world3d/tiles/worldTile.ts';
import { surfaceHeight } from '../src/world3d/tiles/roadSurface.ts';
import { tileSpan } from '../src/world3d/mercator.ts';

const span = tileSpan(14);
function road(points) {
  return transport([points], false);
}

function transport(lines, bridge) {
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'transportation');
    layer.writeVarintField(5, 4096);
    layer.writeVarintField(15, 2);
    layer.writeStringField(3, 'class');
    layer.writeMessage(4, (_, v) => v.writeStringField(1, 'secondary'), undefined);
    layer.writeStringField(3, 'brunnel');
    layer.writeMessage(4, (_, v) => v.writeStringField(1, 'bridge'), undefined);
    lines.forEach((points,index) => layer.writeMessage(2, (_, f) => {
      f.writeVarintField(1, 7+index);
      f.writePackedVarint(2, bridge ? [0,0,1,1] : [0,0]);
      f.writeVarintField(3, 2);
      const commands = [9], zig = d => (d << 1) ^ (d >> 31);
      let x = 0, y = 0;
      points.forEach(([u,v], i) => {
        if (i === 1) commands.push(8 * (points.length - 1) + 2);
        commands.push(zig(u-x), zig(v-y));
        x = u; y = v;
      });
      f.writePackedVarint(4, commands);
    }, undefined));
  }, undefined);
  return pbf.finish().slice().buffer;
}

test('a bridge fork supports wheels beyond its tile even where the neighbour has no axes', () => {
  // The three arms all end to the west. Only their junction plate
  // reaches the point two metres beyond the centre of the fork.
  const fork = origin => transport([-150,0,150].map(dz => [
    [origin-260,2048+dz],[origin-2,2048],
  ]),true);
  const tile = {z:14,x:7808,y:6190};
  const opts = {grid:64,chunks:4};
  const reference = buildWorldTile(fork(2048),tile,opts).roadSurface;
  for (const buffer of [new ArrayBuffer(0),road([[1000,1000],[1300,1000]])]) {
    const east = buildWorldTile(buffer,{...tile,x:tile.x+1},{
      ...opts,neighbours:[{dx:-1,dy:0,buffer:fork(4096)}],
    }).roadSurface;
    for (const x of [0.01,1,2]) {
      const expected = surfaceHeight(reference,span/2+x,span/2,undefined,'deck');
      const actual = surfaceHeight(east,x,span/2,undefined,'deck');
      assert.ok(expected!=null && actual!=null && Math.abs(actual-expected)<0.001,JSON.stringify({x,expected,actual}));
    }
  }
});

// Translate the same road and DEM by half a tile. The ridge's two pixels
// straddle the cut, so clamping either input gives a different result.
// Every tile of the map carries the roads for 64 units past its edge.
function scene(vertical, turn, bend = 0) {
  function source(origin, points) {
    const buffer = road(points.map(([x,y]) => vertical ? [2048+y, origin+x] : [origin+x, 2048+y]));
    const dem = Float32Array.from({ length: 256**2 }, (_, k) => {
      const d = (vertical ? k >> 8 : k % 256) + 0.5 - origin/16;
      return 20 + (Math.abs(d) < 1 ? 2+d : 0);
    });
    return { buffer, dem };
  }
  const line = [[-1024,0], [bend,0], [1024+bend,turn]];
  const left = source(4096, [...line.slice(0,2), [64,(64-bend)*turn/1024]]);
  const right = source(0, [[-64,0], ...line.slice(1)]);
  function build(src, other, step = 0) {
    const dx = vertical ? 0 : step, dy = vertical ? step : 0;
    return buildWorldTile(src.buffer, { z:14, x:7808 + +(dx < 0), y:6190 + +(dy < 0) }, {
      chunks: 4, grid: 64, dem: src.dem, neighbours: other ? [{ dx, dy, ...other }] : [],
    });
  }
  return [build(source(2048, line)), build(left,right,1), build(right,left,-1)];
}

function section(data, vertical, at) {
  const { triangles: t, groundEnd } = data.roadSurface;
  const along = vertical ? 2 : 0, across = 2-along;
  const values = [];
  for (let i=0; i<groundEnd; i+=9) for (let j=0; j<3; j++) {
    const a = i+3*j, b = i+3*((j+1)%3);
    const u = t[a+along]-at, v = t[b+along]-at;
    if (Math.abs(u)<0.0002) values.push(t[a+across]);
    if (u*v < 0) values.push(t[a+across]+(t[b+across]-t[a+across])*u/(u-v));
  }
  assert.ok(values.length > 0);
  return [Math.min(...values), Math.max(...values)];
}

test('a buffered turn crossing the same cut twice retains the complete pavement', () => {
  const source = origin => road([[-5,14],[1,-3],[-15,-24]].map(([x,y]) => [origin+x,2048+y]));
  const build = (origin, dx) => buildWorldTile(source(origin), { z:14,x:7808+Number(dx<0),y:6190 }, {
    grid:64, chunks:4, neighbours:dx ? [{ dx,dy:0,buffer:source(4096-origin) }] : [],
  });
  const whole = build(2048,0);
  for (const dx of [1,-1]) {
    const part = build(dx>0 ? 4096 : 0, dx);
    for (const d of [0,1,2]) {
      const expected = section(whole,false,span/2-dx*d);
      const actual = section(part,false,(dx>0 ? span : 0)-dx*d);
      for (let k=0;k<2;k++) assert.ok(Math.abs(expected[k]-actual[k])<0.01, JSON.stringify({dx,d,expected,actual}));
    }
  }
});

for (const vertical of [false,true]) {
  test('road profile equals unsplit terrain across ' + (vertical ? 'north/south' : 'west/east') + ' cut', () => {
    const [whole, left, right] = scene(vertical, 0);
    const height = (data,i) => data.ground.driveHeights[vertical ? 65*i+32 : 65*32+i];
    assert.ok(height(whole,32) > 20 && height(whole,32) < 21);
    for (let i=0; i<=8; i++) {
      assert.equal(height(left,64-i), height(whole,32-i));
      assert.equal(height(right,i), height(whole,32+i));
    }
  });
  for (const bend of [0,8]) test(`rounded pavement matches the unsplit bend, vertical=${vertical}, bend=${bend}`, () => {
    const [whole, left, right] = scene(vertical, 1024, bend);
    for (const offset of [-8,-4,-1,0,1,4,8]) {
      const expected = section(whole, vertical, span/2+offset);
      for (const [part, origin] of [[left,span],[right,0]]) {
        if (origin && offset>0 || !origin && offset<0) continue;
        const actual = section(part, vertical, origin+offset);
        for (let i=0;i<2;i++) assert.ok(Math.abs(expected[i]-actual[i]) < 0.01,
          JSON.stringify({ offset, origin, expected, actual }));
      }
    }
  });
}

test('four independent tiles agree with a single terrain grid at a diagonal crossing', () => {
  const tile = { z:14, x:7808, y:6190 };
  const options = { grid:64, chunks:4 };
  function ridge(x,y) {
    return Float32Array.from({ length: 256**2 }, (_, k) => {
      const u = k%256-x+0.5, v = (k>>8)-y+0.5;
      return 20 + (Math.abs(u)+Math.abs(v)<2 ? 3+u+v : 0);
    });
  }
  const whole = buildWorldTile(road([[1024,1024],[3072,3072]]), tile, { ...options, dem:ridge(128,128) });
  const parts = [[0,0],[1,0],[0,1],[1,1]].map(([x,y]) => ({
    x,y, dem:ridge(256*(1-x),256*(1-y)),
    buffer: x!==y ? new ArrayBuffer(0) : x ? road([[0,0],[1024,1024]]) : road([[3072,3072],[4096,4096]]),
  }));
  for (const part of parts) {
    const {x,y,buffer,dem} = part;
    const neighbours = parts.filter(p => p!==part).map(p => ({
      dx:p.x-x, dy:p.y-y, dem:p.dem, buffer:p.buffer,
    }));
    if (x) neighbours.reverse();
    const data = buildWorldTile(buffer, { z:14,x:tile.x+x,y:tile.y+y }, { ...options, dem, neighbours });
    for (let j=0; j<=4; j++) for (let i=0; i<=4; i++) {
      const dx = x ? i : -i, dy = y ? j : -j;
      assert.equal(data.ground.heights[(64*(1-y)+dy)*65+64*(1-x)+dx],
        whole.ground.heights[(32+dy)*65+32+dx]);
    }
  }
});

test('a road the map rounds to another unit in each tile still meets itself at the cut', () => {
  const way = (...points) => ({ cls: 'secondary', half: 4.6, bridge: false, foot: false, level: 0, source: 'secondary:1', lines: [points.map(([x, y]) => ({ x, y }))] });
  const ours = way([3196, 1823], [4160, 2064]), theirs = way([4096, 2049], [5060, 2290]);
  // The height solver has drawn their end onto ours. Nothing is raised, so the asphalt stays where the map has it.
  const plan = new Map([[2, { decks: [], rest: [[{ x: 4095.9, y: 2048.4 }, { x: 5060, y: 2290 }]] }]]);
  const [line] = groundRoadLines(new Map([[1, ours]]), new Map([[2, theirs]]), plan, 4096, 4).get(1);
  assert.ok(line.some(p => p.x === 4096 && p.y === 2048.5), JSON.stringify(line));
  assert.deepEqual(line.at(-1), { x: 5060, y: 2290 }, 'and goes on as theirs');
});
