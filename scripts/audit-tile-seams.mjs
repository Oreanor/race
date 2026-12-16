// Run with node --experimental-strip-types scripts/audit-tile-seams.mjs
import { PbfWriter } from 'pbf';
import { assembleBuildings, foundationHeight } from '../src/world3d/tiles/buildingAssembly.ts';
import { buildTile } from '../src/world3d/tiles/buildTile.ts';
import { buildWorldTile, groundRoadLines } from '../src/world3d/tiles/worldTile.ts';
import { tileSpan } from '../src/world3d/mercator.ts';

import { rectangle } from '../tests/tileFixtures.mjs';

const sources = [[3900, 4096], [0, 4096], [0, 300]].map(([lo, hi], i) => ({
  tile: { z: 14, x: 7808+i, y: 6190 }, buffer: rectangle('building', lo, 100, hi, 600),
}));
const keys = new Set();
const crests = sources.map(({ tile, buffer }, i) => {
  const buildingAssemblies = assembleBuildings(sources, tile);
  keys.add(buildingAssemblies.get('0:0').key);
  for (const assembly of buildingAssemblies.values())
    assembly.crest = foundationHeight(assembly, (owner, u) => 10 + 5*(owner.x-sources[0].tile.x+u));
  const heights = Float32Array.from([10, 15, 20, 25, 30].slice(i, i+2));
  const terrain = { grid: 1, heights: Float32Array.from([...heights, ...heights]) };
  return buildTile(buffer, tile, { chunks: 1, windows: false, detailed: { region: 'USA' },
    terrain, buildingAssemblies }).footprints.roofs[7];
});
console.log('Building assembly keys, roof references (m)', keys.size, crests);

// Same continuous slope, with a buffered water polygon on each side.
const water = [[3000, 4160], [-64, 1096]].map(([lo, hi], i) => ({
  buffer: rectangle('water', lo, 1200, hi, 2800),
  dem: Float32Array.from({ length: 256**2 }, (_, k) => 20 + 8*(i + (k%256+0.5)/256)),
}));
const banks = water.map(({ buffer,dem }, i) => {
  const g = buildWorldTile(buffer, sources[i].tile, { dem, grid: 64, chunks: 4,
    neighbours: [{ dx: i ? -1 : 1, dy: 0, ...water[1-i] }] }).ground;
  const k = 32*65 + (i ? 0 : 64);
  return { water: g.waterLevel[k], bed: g.heights[k], drive: g.driveHeights[k] };
});
console.log('Water crossing (m)', banks);

// One MVT unit represents 0.45 m. Two west approaches compete for one east exit.
function crossings(west, own, other) {
  const edge = west ? 4096 : 0, step = west ? -100 : 100;
  const ways = (rows, dx) => new Map(rows.map(([id,y]) => [id, {
    source: 'secondary:' + id, lines: [[{ x: edge+dx, y }, { x: edge, y }]],
  }]));
  const local = ways(own, step);
  const join = groundRoadLines(local, ways(other, -step), new Map(), 4096, 2/0.45);
  return own.map(([id]) => {
    const [a,b] = join.get(id)[0];
    return (a.y + (b.y-a.y)*(edge-a.x)/(b.x-a.x) - 1000)*0.45;
  });
}
const west = [[1,1000],[2,1004]], east = [[3,1003]];
console.log('Axis offsets west / east (m)', crossings(true, west, east), crossings(false, east, west));

// Exact same centreline endpoint, but a bend at the cut. Measure actual pavement.
function road(x, dy, length = 256) {
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'transportation');
    layer.writeVarintField(5, 4096);
    layer.writeVarintField(15, 2);
    layer.writeStringField(3, 'class');
    layer.writeMessage(4, (_, v) => v.writeStringField(1, 'secondary'), undefined);
    layer.writeMessage(2, (_, f) => {
      f.writeVarintField(1, 7);
      f.writePackedVarint(2, [0, 0]);
      f.writeVarintField(3, 2);
      f.writePackedVarint(4, [9, 2*x, 4096, 10, 2*length, 2*dy]);
    }, undefined);
  }, undefined);
  return pbf.finish().slice().buffer;
}
for (const dy of [0, 256]) {
  const roads = [road(3840, 0), road(0, dy)];
  const dem = new Float32Array(256**2).fill(10);
  const widths = roads.map((buffer, i) => {
    const data = buildWorldTile(buffer, sources[i].tile, {
      grid: 64, chunks: 4, dem,
      neighbours: [{ dx: i ? -1 : 1, dy: 0, buffer: roads[1-i], dem }],
    });
    const t = data.roadSurface.triangles, zs = [];
    for (let k = 0; k < data.roadSurface.groundEnd; k += 3) {
      if (Math.abs(t[k] - (i ? 0 : tileSpan(14))) < 0.001) zs.push(t[k+2]);
    }
    if (!zs.length) throw Error('No pavement at seam');
    return (Math.max(...zs) - Math.min(...zs))*data.metersScale;
  });
  console.log(dy ? '45 degree turn' : 'Straight', 'pavement along seam (m)', widths);
}

// Compare a two-pixel ridge under a road with and without a cut.
function ridge(origin) {
  return Float32Array.from({ length: 256**2 }, (_, k) => Math.abs(k%256+0.5-origin) < 1 ? 2 : 0);
}
const westRoad = road(3840, 0), eastRoad = road(0, 0);
const samples = [128, 256, 0].map((x, i) => {
  const tile = sources[i === 2 ? 1 : 0].tile;
  const buffer = [road(1792, 0, 512), westRoad, eastRoad][i];
  const neighbours = i ? [{ dx: i === 1 ? 1 : -1, dy: 0,
    buffer: i === 1 ? eastRoad : westRoad, dem: ridge(256-x) }] : [];
  return buildWorldTile(buffer, tile, { grid: 64, chunks: 4, dem: ridge(x), neighbours })
    .ground.heights[32*65+x/4];
});
console.log('Road ridge after smoothing, interior / west / east (m)', samples);
