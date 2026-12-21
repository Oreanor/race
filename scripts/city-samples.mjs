// node --experimental-strip-types scripts/city-samples.mjs
// Public data only. Keep the inputs pinned so repeated audits use the same map.
import { tileAt } from '../src/world3d/mercator.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const cities = [
  ['Coimbra', -8.429, 40.209, 'Portugal'],
  ['Lisbon', -9.141, 38.721, 'Portugal'],
  ['Porto', -8.611, 41.15, 'Portugal'],
  ['San Francisco', -122.414, 37.785, 'USA'],
  ['Istanbul', 28.984, 41.025, 'Turkey'],
];
export const version = '20261122_124456_pt';
export const cache = fileURLToPath(new URL('../node_modules/.cache/city-seams/'+version+'/', import.meta.url));
export const key = t => t.x+'-'+t.y;
export function area([,lng,lat], halo=0) {
  const c = tileAt(lng,lat,14), out = [];
  for (let y=-1-halo; y<=2+halo; y++) for (let x=-1-halo; x<=2+halo; x++)
    out.push({ z:14, x:c.x+x, y:c.y+y });
  return out;
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await mkdir(cache,{ recursive:true });
  const jobs = [];
  const tiles = process.argv.includes('--tower')
    ? Array.from({length:9},(_,i)=>({x:4577+i%3,y:5978+Math.floor(i/3)}))
    : cities.flatMap(city=>area(city,1));
  for (const t of tiles) for (const ext of ['pbf','png']) {
    const path = cache+key(t)+'.'+ext;
    if (existsSync(path)) continue;
    const base = ext === 'pbf' ? 'https://tiles.openfreemap.org/planet/'+version : 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium';
    jobs.push({path, url:base+'/14/'+t.x+'/'+t.y+'.'+ext,ext});
  }
  console.log(jobs.length,'inputs to fetch');
  let done=0;
  async function fetchNext() {
    while (jobs.length) {
      const {path,url,ext} = jobs.shift();
      for (let retry=0;retry<4;retry++) {
        try {
          const r = await fetch(url,{signal:AbortSignal.timeout(25000)});
          if (!r.ok && !(ext==='pbf' && r.status===404)) throw Error('HTTP '+r.status);
          const bytes = r.status===404 ? new Uint8Array() : new Uint8Array(await r.arrayBuffer());
          if (ext==='png' && bytes[0]!==137) throw Error('Invalid PNG');
          await writeFile(path,bytes);
          if (++done%36===0) console.log(done);
          break;
        } catch (e) {
          if (retry===3) { console.error(url,e.message); process.exitCode=1; }
          else await delay(1500*2**retry);
        }
      }
      await delay(100);
    }
  }
  await Promise.all(Array.from({length:4},fetchNext));
}
