import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchLinks, watchUpdates, summarizeUpdates } from '../scripts/profile-costs.mjs';

test('shader probe separates exact source copies from optional hash variants and records actual use', t => {
  class GL {
    shaderSource() {}
    attachShader() {}
    linkProgram() {}
    useProgram() {}
    deleteProgram() {}
    getExtension(){return {};}
    getProgramParameter(){return true;}
  }
  const gl=new GL(), programs=[];
  const old=gl.useProgram;
  globalThis.WebGL2RenderingContext=GL;
  globalThis.window={__cityRider:{bootAt:0,map:{renderer:{info:{programs}}}}};
  t.after(()=>{delete globalThis.window;delete globalThis.WebGL2RenderingContext;});
  t.mock.timers.enable({apis:['setInterval']});
  watchLinks({});
  for(const src of ['void main(){}','\n#define USE_ALPHAHASH\nvoid main(){}','void main(){other();}','void main(){other();}']){
    const program={},shader={};
    gl.shaderSource(shader,src);
    gl.attachShader(program,shader);
    gl.linkProgram(program);
    programs.push({program,cacheKey:'model.glb',type:'MeshPhongMaterial'});
  }
  const report=window.linkReport();
  assert.equal(report.count,4);
  assert.equal(report.unique,3);
  assert.equal(report.pendingAtMenu,0);
  assert.ok(report.similar.some(group=>group.includes('car/hash:model.glb')&&group.includes('car:model.glb')));
  gl.useProgram(programs[1].program);
  gl.useProgram(programs[1].program);
  const usage=window.usedLinks();
  assert.equal(usage.seen,1);
  assert.deepEqual(usage.paint,['car/hash:model.glb']);
  assert.equal(gl.useProgram,old);
});

test('frame costs include repeated calls, distinguish call frequency and skip offscreen renders', t => {
  let time=0;
  t.mock.method(performance,'now',()=>time);
  const frames=[{start:0},{start:16,interval:16}];
  const map={world:{},scene:{},sceneCamera:{},renderer:{render(){time+=5;}}};
  const game={map,feed:{pumpWorld(){time+=2;return 7;}},
    water:{*collectSteps(){time+=1;yield null;time+=2;return 42;}}};
  watchUpdates(game,()=>frames[0]);
  assert.equal(game.feed.pumpWorld(),7);
  game.feed.pumpWorld();
  map.renderer.render({},map.sceneCamera);
  map.renderer.render(map.scene,map.sceneCamera);
  const job=game.water.collectSteps();
  assert.equal(job.next().done,false);
  time+=100;
  assert.equal(job.next().value,42);
  const {top}=summarizeUpdates(frames);
  assert.deepEqual(top,[['renderer.render',2.5,5,1,1,5],['feed.pumpWorld',2,4,1,1,4],['water.collectSteps',1.5,3,0,1,3]]);
});
