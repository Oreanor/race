// node --experimental-strip-types scripts/audit-facades.mjs <tile-dir> [report.json] [baseline.json]
// Reuse the same 3x3 neighbourhoods of z14 x-y.pbf and x-y.png (Terrarium)
// for both runs. Tile updates otherwise look like changes to the generator.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { tileSpan } from '../src/world3d/mercator.ts';
import { buildWorldTile, gridGround } from '../src/world3d/tiles/worldTile.ts';
import { assembleBuildings } from '../src/world3d/tiles/buildingAssembly.ts';
import { decodeTerrarium, padDem } from '../src/world3d/tiles/dem.ts';
import { ROWS_FROM_FOOT } from '../src/world3d/tiles/buildTile.ts';
import { STEP_ROWS } from '../src/world3d/tiles/doorSteps.ts';
import { eachFacadeWindow } from '../src/world3d/map/facadeGlass.ts';

const [dir, output, baseline] = process.argv.slice(2);
if (!dir) throw Error('Expected the directory containing the cached x-y.pbf and x-y.png tiles');
const previous = baseline ? JSON.parse(readFileSync(baseline, 'utf8')) : {};
const districts = [
  ['Vorkuta', 11107, 3981, 'Russia', 64.044184, 67.491664],
  ['Bryansk', 9755, 5318, 'Russia', 34.360925, 53.24065],
  ['Coimbra', 7808, 6190, 'Portugal', -8.429229, 40.20776],
  ['Manhattan', 4824, 6157, 'United States', -73.985549, 40.757942],
  ['Tokyo', 14549, 6452, 'Japan', 139.700593, 35.659544],
  ['Paris', 8297, 5635, 'France', 2.30764, 48.8698],
  ['London', 8186, 5448, 'United Kingdom', -0.12615, 51.5008],
];
const grid = 64, span = tileSpan(14);

async function district(x, y, region, lng, lat) {
  const sides = {}, sources = [], neighbours = [];
  const offsets = { center:[0,0], n:[0,-1], s:[0,1], w:[-1,0], e:[1,0], nw:[-1,-1], ne:[1,-1], sw:[-1,1], se:[1,1] };
  for (const [key, [dx, dz]] of Object.entries(offsets)) {
    const tile = { z:14, x:x + dx, y:y + dz };
    const path = join(dir, tile.x + '-' + tile.y);
    const buffer = Uint8Array.from(readFileSync(path + '.pbf')).buffer;
    const dem = decodeTerrarium(await sharp(path + '.png', { ignoreIcc:true }).ensureAlpha().raw().toBuffer());
    sides[key] = dem;
    sources.push({ tile, buffer });
    if (dx || dz) neighbours.push({ buffer, dem, dx, dy:dz });
  }
  const { tile, buffer } = sources[0];
  return buildWorldTile(buffer, tile, {
    region, cityCenter:[lng,lat], grid, chunks:4, inset:0, neighbours,
    dem:padDem(sides.center, sides), buildingAssemblies:assembleBuildings(sources, tile),
  });
}

function measure({ ground, metersScale, buildings }) {
  const at = (x, z) => Math.max(gridGround(ground.heights, grid, x/span, z/span),
    gridGround(ground.driveHeights, grid, x/span, z/span));
  const issues = { buried:[], high:[], underground:[], highSills:[] };
  const id = (...xz) => xz.map(v => Math.round(v * 10)).join(',');
  let steps = 0, panes = 0;
  for (const chunk of buildings.chunks) {
    const { positions:p, win, normals } = chunk;
    // Measure the outer lip of each upward-facing tread for the base skin.
    for (let i = 0; i < chunk.ground.length; i++) {
      const a = i * 3;
      if (win[i*4+1] !== STEP_ROWS || !(win[i*4+2] & 1) || normals[a+1] < 120) continue;
      const x = (p[a+6] + p[a+9]) / 2, z = (p[a+8] + p[a+11]) / 2;
      const rise = p[a+1] + chunk.ground[i] - at(x,z);
      steps++;
      if (rise < 0) issues.buried.push(id(x,z));
      if (rise > .33) issues.high.push(id(x,z));
      i += 3;
    }

    // A tall sill is a review candidate, e.g. it may overlook a steep slope.
    // Exclude raised floors and bays above a neighbouring roof.
    let wall, index = 0;
    const sills = new Map();
    function finishWall() {
      if (wall && [...sills.values()].filter(h => h > 3).length >= 3) issues.highSills.push(wall);
      sills.clear();
    }
    eachFacadeWindow(chunk, 0, 0, Infinity, 1, metersScale, 'original', true, pane => {
      panes++;
      const h = pane.y - pane.hh - at(pane.x, pane.z);
      if (h < -.01) issues.underground.push(id(pane.x,pane.z));
      if (!wall) return;
      const key = id(pane.x,pane.z);
      sills.set(key, Math.min(h, sills.get(key) ?? Infinity));
    }, (x,z,b,d) => {
      finishWall();
      const q = chunk.wallQuads[index++];
      wall = chunk.facade[3*q+2] >= 0 && (chunk.windowStart[q] & 255) !== ROWS_FROM_FOOT
        && Math.hypot(b-x,d-z) * metersScale > 8 ? id(x,z,b,d) : null;
      return true;
    });
    finishWall();
  }
  return { steps, panes, issues };
}

const report = {}, table = {};
for (const [name, ...sample] of districts) {
  const result = measure(await district(...sample));
  report[name] = result;
  const row = table[name] = { steps:result.steps, panes:result.panes };
  for (const [issue, keys] of Object.entries(result.issues)) {
    row[issue] = keys.length;
    if (!previous[name]) continue;
    const before = new Set(previous[name].issues[issue]);
    row[issue + 'New'] = keys.filter(key => !before.has(key)).length;
  }
}
console.table(table);
if (output) writeFileSync(output, JSON.stringify(report, null, 2) + '\n');
