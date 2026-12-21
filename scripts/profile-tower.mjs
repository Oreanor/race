// Run only in the isolated destruction tab. Search actual loaded footprints,
// never substitute a test building where the map has no matching volumes.
function findTower() {
  const { map:m } = window.__cityRider, w = m.world;
  const candidates = [];
  let raised = 0, buildings = 0;
  for (const [tile,live] of w.tiles) {
    const f = live.data.buildings.footprints;
    buildings += f.heights.length;
    for (let b=0;b<f.heights.length;b++) {
      if (!(f.bases[b]>0.3 && f.heights[b]>f.bases[b])) continue;
      raised++;
      const [x,z,r,s] = f.bounds.subarray(4*b,4*b+4);
      for (let a=0;a<f.heights.length;a++) {
        if (Math.abs(f.heights[a]-f.bases[b])>.05 || f.bases[a]>.3) continue;
        const [u,v,p,q] = f.bounds.subarray(4*a,4*a+4);
        const overlap = (Math.min(p,r)-Math.max(u,x))*(Math.min(q,s)-Math.max(v,z));
        if (p<=x || r<=u || q<=z || s<=v || overlap<10) continue;
        const sameBounds = x===u && z===v && r===p && s===q;
        const [cx,cy] = live.data.corner, mx=cx+(x+r)/2, my=cy-(z+s)/2;
        const center = [mx/6378137*180/Math.PI, Math.atan(Math.sinh(my/6378137))*180/Math.PI];
        candidates.push({tile,a,b,center,sameBounds,top:f.heights[b],base:f.bases[b],
          width:Math.max(r-x,s-z)*live.data.metersScale, ground:f.roofs[a*8+7]*w.uniforms.uExag.value});
      }
    }
  }
  candidates.sort((a,b)=>Number(b.sameBounds)-Number(a.sameBounds)||b.top-a.top);
  const target=candidates[0];
  if (target) {
    const jump=m.jumpTo.bind(m), {center,ground,tile,a,b,width}=target;
    const dist=Math.max(32,width*1.35);
    const zoom=m.camera.state.zoom+Math.log2(m.camera.cameraToCenterDistance/m.camera.pixelsPerMeter/dist);
    const view={center,zoom,bearing:18,pitch:85,elevation:ground+2-dist*Math.cos(85*Math.PI/180)};
    m.jumpTo=()=>jump(view);
    m.jumpTo();
    window.towerProbe = (cut=false) => {
      const current=w.tiles.get(tile), f=current.data.buildings.footprints;
      if (cut) w.destruction.hit({at:center,altitude:ground+1,radius:width+3,power:1,arrival:0,
        direct:{...w.buildingRef({tile,index:a}),cut:0}});
      return [f.heights[a],f.heights[b]];
    };
  }
  return {buildings,raised,overlaps:candidates.length,matchingBounds:candidates.filter(c=>c.sameBounds).length,target};
}

export async function profileTower(evaluate,capture) {
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  await evaluate("destructionStage('begin')");
  await wait(2500);
  const result=await evaluate('('+findTower.toString()+')()');
  console.log('TOWER',JSON.stringify(result));
  if (!result.target) return;
  await wait(3000);
  for (const phase of ['before','after']) {
    if (phase==='after') { await evaluate('towerProbe(true)'); await wait(3300); }
    for (const skin of ['original','modern']) {
      await evaluate('__cityRider.map.setSkin('+JSON.stringify(skin)+')');
      await wait(1300);
      console.log('VOLUMES',phase,skin,await evaluate('towerProbe()'));
      if (capture) await capture('tower-'+phase+'-'+skin);
    }
  }
}
