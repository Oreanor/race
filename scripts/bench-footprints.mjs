// node --experimental-strip-types scripts/bench-footprints.mjs
// Isolate the ordering of the box test on the same tile and same queries.
import '../tests/register-game.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const { WorldTiles } = await import('../src/world3d/map/WorldTiles.ts');
const { buildTile, ROOF_STRIDE } = await import('../src/world3d/tiles/buildTile.ts');
const { lngFromMercator, latFromMercator } = await import('../src/world3d/mercator.ts');
const bytes = readFileSync(new URL('../tests/fixtures/coimbra-14-7808-6190.pbf', import.meta.url));
const buildings = buildTile(bytes, { z: 14, x: 7808, y: 6190 }, {
  chunks: 4, windows: false, detailed: { region: 'Portugal' },
});
const world = Object.assign(Object.create(WorldTiles.prototype), {
  tiles: new Map([['tile', { data: { buildings } }]]), footprintQuery: 0,
});
const f = buildings.footprints, [cx, cy] = buildings.corner;
const point = (x,z) => [lngFromMercator(cx+x),latFromMercator(cy-z)];
const queries = [];
for (let b=0;b<f.heights.length && queries.length<1024;b++) {
  if (f.heights[b]<3) continue;
  const i=b*4, x=f.bounds[i], z=(f.bounds[i+1]+f.bounds[i+3])/2;
  const y=f.roofs[b*ROOF_STRIDE+7]+1, scale=1/buildings.metersScale;
  for (const shift of [0,-9]) queries.push([point(x+(shift-6.5)*scale,z),y,point(x+(shift+4.8)*scale,z),y,1]);
}
assert.ok(queries.length>=100);
const scan = world.eachFootprint;
let prepared=0;
function configure(early, count) {
  world.eachFootprint = function(center, radius, visit, accept) {
    scan.call(this, center, radius, (rings,height,roof,crest,base,live,b) => {
      if(count) prepared++;
      const i = b * 4, bounds = live.data.buildings.footprints.bounds;
      if (early || accept(live, bounds[i], bounds[i+1], bounds[i+2], bounds[i+3])) {
        visit(rings,height,roof,crest,base,live,b);
      }
    }, early ? accept : undefined);
  };
}
const run = () => queries.map(q=>world.raycastBuildings(...q));
configure(false,true);
const reference = run(), late = prepared;
prepared=0;
configure(true,true);
assert.deepEqual(run(),reference);
assert.ok(prepared<late);
console.log({queries:queries.length,hits:reference.filter(Boolean).length,late,early:prepared});
const times=[[],[]];
for(let round=-5;round<21;round++) {
  for(const k of round%2?[1,0]:[0,1]) {
    configure(Boolean(k),false);
    const start=performance.now();
    run();
    if(round>=0) times[k].push(performance.now()-start);
  }
}
console.log('median ms, late/early', times.map(t=>+t.sort((a,b)=>a-b)[10].toFixed(2)));
