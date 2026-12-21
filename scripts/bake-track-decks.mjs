// node scripts/city-samples.mjs && node scripts/bake-track-decks.mjs Coimbra Lisbon Porto
// Use only the operator's pinned map. Nothing here runs on player requests.
import { gzipSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { pinnedTile } from './pinned-tile.mjs';
import { cities, area, key, version } from './city-samples.mjs';
const selected=cities.filter(([name])=>process.argv.slice(2).includes(name));
if (!selected.length) throw Error('Specify cities from city-samples.mjs');
const decks={};
let triangles=0;
for(const city of selected) for(const t of area(city)){
  const {roadSurface:s,ground}=await pinnedTile(t.x,t.y,city[3]);
  const data=s.triangles.subarray(s.groundEnd);
  const pack=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64');
  // Empty coverage also matters: a known end of a bridge is not a missing tile.
  decks[key(t)]=[pack(data),data.length?pack(ground.heights):''];
  console.log(key(t),data.length/9);
  triangles+=data.length/9;
}
const bytes=gzipSync(JSON.stringify({version,format:2,
  credit:'© OpenStreetMap contributors via OpenFreeMap, ODbL https://www.openstreetmap.org/copyright. Elevation: AWS Terrain Tiles.',
  decks}),{level:9});
writeFileSync(new URL('../server/track-decks.json.gz',import.meta.url),bytes);
console.log({tiles:Object.keys(decks).length,triangles,bytes:bytes.length});
