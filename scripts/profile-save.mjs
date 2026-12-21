// Run after timing the scene, on a separate copy in the disposable Edge profile.
export async function profileSave() {
  const g=window.__cityRider;
  const key='bench-save-'+crypto.randomUUID();
  const copy=Object.create(g);
  copy.coins=Object.create(g.coins);
  copy.coins.collectedPickups=new Map(Array.from({length:4000},(_,i)=>['coin:14/7808/6190:'+i,null]));
  const times=[];
  try {
    for(let i=0;i<32;i++) {
      await new Promise(requestAnimationFrame);
      const start=performance.now();
      const save=copy.snapshot(g.city);
      const made=performance.now();
      if(save?.collected?.length!==4000) throw Error('Expected normal city snapshot');
      const text=JSON.stringify({...save,money:save.money+i});
      const encoded=performance.now();
      localStorage.setItem(key,text);
      const end=performance.now();
      if(localStorage.getItem(key)!==text) throw Error('Save readback mismatch');
      times.push([made-start,encoded-made,end-encoded,end-start]);
    }
    const percentile=q=>times[0].map((_,k)=>+times.map(t=>t[k]).sort((a,b)=>a-b)[Math.ceil(times.length*q)-1].toFixed(2));
    return {runs:times.length,chars:localStorage.getItem(key).length,ms:['snapshot','encode','write','total'],
      median:percentile(.5),p95:percentile(.95),max:percentile(1)};
  } finally { localStorage.removeItem(key); }
}
