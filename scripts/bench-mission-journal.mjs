// Isolated relay storage, no connection to the running server or to the player's save.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { MissionStore } from '../server/MissionStore.ts';

const dir = mkdtempSync(join(tmpdir(),'cityrider-journal-bench-'));
try {
  const snapshot = Array.from({length:10000},(_,i)=>'m:taxi:14/7808/'+(6190+Math.floor(i/100))+':'+i%100);
  writeFileSync(join(dir,'missions-taken.json'),JSON.stringify(snapshot));
  const store = new MissionStore(dir);
  const changes = [], compact = [];
  for (let i=0;i<1025;i++) {
    const start = performance.now();
    const ok = store.change(snapshot[i],false);
    const ms = performance.now()-start;
    assert.ok(ok);
    ((i+1)%512 ? changes : compact).push(+ms.toFixed(3));
  }
  assert.deepEqual(new MissionStore(dir).taken, new Set(snapshot.slice(1025)));
  changes.sort((a,b)=>a-b);
  console.log(JSON.stringify({initial:snapshot.length,updates:changes.length+compact.length,
    p50:changes[Math.floor(changes.length*.5)],p95:changes[Math.floor(changes.length*.95)],max:changes.at(-1),
    compact,recovered:store.taken.size}));
} finally {
  rmSync(dir,{recursive:true});
}
