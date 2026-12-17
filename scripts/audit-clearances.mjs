// node scripts/audit-clearances.mjs [--json]
// Synthetic boundary probes. Negative clearance is a candidate for an in-game
// replay, not an observed collision. Never add these to sampled city totals.
import '../tests/register-game.mjs';
const {planRoadNetwork} = await import('../src/world3d/tiles/roadNetwork.ts');
const {GRADE_SCALE, STEP_RISE, stepGrade} = await import('../src/world3d/tiles/doorSteps.ts');

// Keep the signed margin and the actual input so a new failure is reproducible.
const rows = [];
function record(rule, input, margins) {
  const [constraint, margin] = Object.entries(margins).sort((a,b) => a[1]-b[1])[0];
  if (!Number.isFinite(margin)) throw Error(JSON.stringify({rule,input,margins}));
  rows.push({rule, input, margins, constraint, margin});
}

// Same fixture as the two parallel spans in bridges.test.ts. Vary distance,
// half width, coordinate scale and the direction in which the map was traced.
// Compare the solved upper edge to the lower car, before generating a mesh.
const gaps = [2.99,3,3.01,3.1,3.3,3.5,3.8,4.09,4.1,4.11,4.5,5,6];
for (const half of [3.4,4.2,5.5]) for (const gap of gaps) {
  for (const scale of [1,1.5,2]) for (const reverse of [false,true]) {
    const line = (y) => ({
      lines:[(reverse?[200,0]:[0,200]).map(x=>({x,y}))],
      bridge:true, level:1, foot:false, half
    });
    const plan = planRoadNetwork(new Map([
      [1,line(100)], [2,line(100+gap)],
      [3,{lines:[[{x:100,y:102},{x:100,y:200}]],bridge:false,level:0,foot:false}],
    ]),200,200*scale,{driveAt:()=>10,groundAt:()=>10,waterAt:()=>null,toMerc:scale});
    const upper = plan.get(2).decks[0], lower = plan.get(1).decks[0];
    const at = d => d.pts.findIndex(([x])=>Math.abs(x/scale-40)<1e-5);
    const u = at(upper), l = at(lower);
    if (u<0 || l<0) throw Error('Missing reference cross section');
    const height = upper.h[u]-lower.h[l];
    // At this height the upper edge can intersect the lower vehicle.
    if (height <= .45 || height >= 3) continue;
    const width = upper.half[u]/scale;
    record('parallel', {gap,half,scale,reverse,height,width}, {
      neighbour:gap-width-1.2, own:width-1.2
    });
  }
}

// A level tread needs room above its highest corner and below the lintel.
// Check what is geometrically possible separately from the encoded solution.
for (const width of [1.2,1.6,2]) for (const slope of [0,.05,.1,.15,.2,.25,.3,.35,.4]) {
  for (const paving of [0,.13]) for (const room of [1.95,2.1,2.5]) {
    const high = width/2*slope+paving;
    const top = STEP_RISE+stepGrade(0,high,0,room,0)/GRADE_SCALE;
    const min = high-.03, max = Math.min(.33,STEP_RISE+room-1.91);
    const feasible = min<=max+1e-8;
    const lowest = STEP_RISE+Math.ceil((min-STEP_RISE)*GRADE_SCALE-1e-8)/GRADE_SCALE;
    record('step',{width,slope,paving,room,top,feasible,encodable:lowest<=max+1e-8},{
      corner:top-min, rise:.33-top, headroom:room-(top-STEP_RISE)-1.91
    });
  }
}
const summary = {};
for (const rule of new Set(rows.map(r=>r.rule))) {
  const group = rows.filter(r=>r.rule===rule);
  const flagged = group.filter(r=>r.margin < -1e-8).sort((a,b)=>a.margin-b.margin);
  summary[rule] = {checked:group.length, flagged:flagged.length, worst:flagged[0]??null};
  if (rule==='step') {
    summary[rule].incompatible = flagged.filter(r=>!r.input.feasible).length;
    summary[rule].precision = flagged.filter(r=>r.input.feasible && !r.input.encodable).length;
    summary[rule].avoidable = flagged.filter(r=>r.input.encodable).length;
  }
}
console.log(JSON.stringify(process.argv.includes('--json')?{summary,rows}:summary,null,2));
