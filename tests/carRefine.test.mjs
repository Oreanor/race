import './register-game.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import * as THREE from 'three';
import { readGlb, readAccessor } from '../scripts/glb.mjs';

const root = new URL('../public/models/', import.meta.url);

test('finished outer panels and panes match in position and reflected normal after compression', async () => {
  const { Body, ASYMMETRIC } = await import('../scripts/car-parts/body.mjs');
  for (const file of readdirSync(root).filter(f => f.endsWith('.glb'))) {
    const name = file.slice(0,-4), glb = readGlb(new URL(file, root));
    if (!glb.json.asset.extras?.refined || ASYMMETRIC.has(name)) continue;
    assert.equal(Math.abs(glb.json.asset.extras.masterSide), 1, name);
    const body = new Body(glb), { scale, translation } = body.node;
    const half = (body.high[2] - body.low[2]) * 500 / body.size;
    for (const mesh of [glb.json.meshes[0], glb.json.meshes.find(m => m.name === 'glass')]) {
      const pane = mesh.name === 'glass', p = mesh.primitives[0];
      const normals = readAccessor(glb, p.attributes.NORMAL);
      const positions = pane ? Array.from(readAccessor(glb, p.attributes.POSITION), (v, i) => {
        const k = i % 3, local = (v - (translation?.[k] ?? 0)) / (scale?.[k] ?? 1);
        return (local - (k === 2 ? body.middle : body.low[k])) * 1000 / body.size;
      }) : body.position;
      const groups = new Map();
      for (let i = 0; i < positions.length; i += 3) {
        const x = positions[i], y = positions[i+1], z = positions[i+2];
        if (Math.abs(z) < (pane ? 0.001 : 0.73 * half)) continue;
        const key = [x, y, normals[i], normals[i+1]].join();
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push([z, normals[i+2]]);
      }
      assert.ok(groups.size, name);
      for (const group of groups.values()) for (const [z,n] of group) {
        assert.ok(group.some(([w,m]) => Math.abs(z+w) < 0.001 && m === -n),
          name + (pane ? ' glass' : ' body') + ' at ' + z);
      }
    }
  }
});

test('the detailed bodies have usable normals and nonempty triangles after cutting and packing', () => {
  for (const file of readdirSync(root).filter(f => f.endsWith('.glb'))) {
    const glb = readGlb(new URL(file, root));
    if (!glb.json.asset.extras?.refined) continue;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (const mesh of glb.json.meshes) for (const p of mesh.primitives) {
      const positions = readAccessor(glb, p.attributes.POSITION);
      const normals = readAccessor(glb, p.attributes.NORMAL);
      const index = readAccessor(glb, p.indices);
      assert.equal(positions.length, normals.length, file);
      for (let i = 0; i < normals.length; i += 3) {
        assert.ok(Math.abs(a.fromArray(normals, i).length() - 1) < 0.01, file);
      }
      for (let t = 0; t < index.length; t += 3) {
        a.fromArray(positions, index[t] * 3);
        b.fromArray(positions, index[t+1] * 3).sub(a);
        c.fromArray(positions, index[t+2] * 3).sub(a);
        const area = b.cross(c).lengthSq();
        assert.ok(area > 0 && Number.isFinite(area), file + ' ' + mesh.name + ' ' + t);
      }
    }
  }
});

// Shoot at the packed body and glass in the same coordinates used by the
// body builder, without a renderer or a particular paint scheme.
async function surface(name, fittings = false) {
  const { Body } = await import('../scripts/car-parts/body.mjs');
  const glb = readGlb(new URL(name + '.glb', root)), body = new Body(glb);
  const { scale, translation } = body.node;
  const meshes = glb.json.meshes.flatMap((m, i) => {
    if (i && m.name !== 'glass' && !fittings) return [];
    const p = m.primitives[0], geometry = new THREE.BufferGeometry();
    const points = i === 0 ? body.position : readAccessor(glb, p.attributes.POSITION).map((value, j) => {
      const k = j % 3, q = (value - (translation?.[k] ?? 0)) / (scale?.[k] ?? 1);
      return 1000 * (q - (k === 2 ? body.middle : body.low[k])) / body.size;
    });
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    geometry.setIndex(Array.from(readAccessor(glb, p.indices)));
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    mesh.name = m.name ?? 'body';
    return [mesh];
  });
  return (origin, dir) => new THREE.Raycaster(new THREE.Vector3(...origin), new THREE.Vector3(...dir))
    .intersectObjects(meshes)[0];
}

test('the Passat rear quarter is glazed right down to the sill on both sides', async () => {
  const hit = await surface('vw-passat-b3');
  for (const s of [-1,1]) {
    const side = (x,y) => hit([x,y,s*300],[0,0,-s]).object.name;
    for (const x of [580,650,713,740,766]) assert.equal(side(x,199), 'glass');
    assert.equal(side(710,248), 'glass');
    assert.notEqual(side(710,180), 'glass');
  }
});

test('Family has a single continuous roof return over both doors', async () => {
  const hit = await surface('family-car');
  for (const s of [-1,1]) for (const x of [431,485,514,540,601,649,667]) {
    const side = y => hit([x,y,s*300],[0,0,-s]);
    if (x!==540) assert.equal(side(250).object.name,'glass');
    let width=161;
    for(let y=260;y<=272;y++){
      const sample=side(y);
      assert.ok(sample && sample.object.name!=='glass');
      const next = sample.point.z*s;
      assert.ok(next>153 && next-width<.45, 'second rail at '+[x,y,s]);
      width=next;
    }
  }
});

test('Double-decker has matching radiator ribs and clear bodywork below the cab windows', async () => {
  const hit=await surface('double-decker');
  for(const s of [-1,1]) {
    const front=(y,z)=>hit([-100,y,s*z],[1,0,0]);
    for(const y of [30,60,78]) for(let i=0;i<9;i++){
      assert.ok(Math.abs(front(y,i*5.2).point.x-4)<.1);
      assert.ok(Math.abs(front(y,i*5.2+2.6).point.x-17)<.1);
    }
    for(const z of [34,42,49]) {
      assert.equal(front(147,z).object.name,'glass');
      assert.ok(Math.abs(front(118,z).point.x-52)<.5);
    }
  }
});

test('Four recessed Diaboro wing slots remain clear of the old triangles', async () => {
  const hit=await surface('ferrari-diaboro');
  for (const sign of [-1,1]) for(const u of [907.5,921.5,935.5,949.5]) {
    for (const y of [120,130,140,150,160]){
      const x=u+.105*(y-140);
      const depth=d=>hit([x+d,y,300*sign],[0,0,-sign]).distance;
      assert.ok(depth(0)-(depth(-6)+depth(6))/2>7,'blocked vent at '+[sign,x,y]);
    }
  }
});

test('Chevy rear glass follows one continuous slope into the crown and sill', async () => {
  const hit=await surface('chevy-taxi');
  for(const z of [-92,-45,0,45,92]){
    let previous;
    for(let y=200;y<=278;y+=2){
      const sample=hit([1050,y,z],[-1,0,0]);
      assert.ok(sample && sample.point.x>700,'gap at '+[y,z]);
      if(y>=208&&y<=256)assert.equal(sample.object.name,'glass');
      if(y===278)assert.notEqual(sample.object.name,'glass');
      if(previous)assert.ok(Math.abs(sample.point.x-previous)<9,'step at '+[y,z]);
      previous=sample.point.x;
    }
  }
});

test('Howler has inset panes on the front, back and both sides of the cab', async () => {
  const hit=await surface('howler');
  for(const sign of [-1,1]) for(const y of [185,205,220]){
    const side=hit([323,y,300*sign],[0,0,-sign]);
    assert.ok(side?.object.name==='glass' && Math.abs(side.point.z)>90);
    const back=hit([490,y,sign*54],[-1,0,0]);
    const front=hit([100,y,sign*54],[1,0,0]);
    assert.ok(back?.object.name==='glass' && back.point.x>395);
    assert.ok(front?.object.name==='glass' && front.point.x<250);
  }
});

test('Beetle headlamps have circular chrome bezels around the projecting lenses', async () => {
  const hit = await surface('vw-bug', true);
  for (const sign of [-1,1]) for (let i=0;i<24;i++) {
    const a = i*Math.PI/12;
    // Start behind the bumper rail. The shell bottom is 41.51 above ground.
    const ring = r => hit([55,156-41.51+r*Math.sin(a),sign*(135+r*Math.cos(a))],[1,0,0]);
    assert.equal(ring(29).object.name,'bright');
    assert.ok(Math.abs(ring(29).point.x-64)<0.05);
    assert.ok(ring(20).point.x<64);
    assert.ok(ring(36).point.x<110);
  }
});

test('Beetle roof follows the crown across the former hatch', async () => {
  const hit = await surface('vw-bug');
  for(let z=-100;z<=100;z+=5) {
    let last;
    for(let x=445;x<=570;x+=5) {
      const y=hit([x,500,z],[0,-1,0])?.point.y;
      assert.ok(y>316 && y<342,'roof at '+[x,z]);
      if(last) assert.ok(Math.abs(y-last)<3);
      last=y;
    }
  }
});

test('the Mustang has solid rear bodywork below the wing and under its supports', async () => {
  const hit = await surface('mustang-2018');
  for (const z of [-140,-110,-60,0,60,110,140]) for (const y of [125,145,168]) {
    const rear = hit([1100,y,z],[-1,0,0]);
    assert.ok(rear?.point.x>930 && rear.point.x<985 && rear.object.name!=='glass');
  }
  for (const z of [-90,90]) {
    assert.ok(hit([1100,198,z],[-1,0,0])?.point.x>945);
  }
});

test('LaFerrari intake sweeps inward above the sill and closes at the rear quarter', async () => {
  const hit = await surface('laferrari');
  for (const s of [-1,1]) {
    const side = (x,y) => s*hit([x,y,s*300],[0,0,-s])?.point.z;
    for (const x of [415,470,545,600,630]) {
      const depth = side(x,66);
      assert.ok(depth>140 && depth<175 && side(x,30)-depth>28);
    }
    assert.ok(side(660,66)>200);
  }
});

// Scan along the plane of the windscreen, crossing its upper seal onto
// the roof. Looking from above alone misses a detached overhanging lip.
test('windscreens meet a continuous header across the full opening', async () => {
  for(const [name,x,y,z] of [
    ['family-car',393,263,128],['datsun-280zx-turbo',506,243,92],
    ['gaz-24-militia',365,262,112],['vaz2108',494,263,116],
    ['audi-quattro-87',456,270,94],['vw-passat-b3',425,294,116],
    ['cadillac-ambulance',365,202,105],['mustang-2018',472,247,100],
  ]){
    // the Volga's trim is a mesh of its own
    const hit=await surface(name, name === 'gaz-24-militia');
    for(const w of [-z,0,z]){
      let last;
      // Stop short of the roof-mounted siren on the Volga.
      for(let d=-28;d<=20;d+=2){
        const p=hit([x-70+d,y+70+d,w],[1,-1,0]);
        assert.ok(p && Math.abs(p.point.x-x)<54,name+' open header at '+[d,w]);
        if(d===-28)assert.equal(p.object.name,'glass',name);
        if(d===20)assert.notEqual(p.object.name,'glass',name);
        if(last)assert.ok(p.point.distanceTo(last)<8,name+' detached trim at '+[d,w]);
        last=p.point;
      }
    }
  }
});

test('Beetle wheel wells clear the separate tyres on both axles',async()=>{
  const hit=await surface('vw-bug');
  for(const s of [-1,1]) for(const centre of [182,774]){
    for(const dx of [-68,-38,2,42,71])for(const y of [26,44,78,105]){
      if(Math.hypot(dx,y-38.49)>80) continue;
      const x=centre+dx,aim=hit([x,y,s*300],[0,0,-s]);
      if(y>=44) assert.ok(aim && aim.point.z*s>95);
      if(aim) assert.ok(aim.point.z*s<118,'debris at '+[s,x,y]);
    }
  }
});

test('Mustang lower grille returns to the wings instead of exposing the front wheels',async()=>{
  const hit=await surface('mustang-2018');
  for(const z of [40,82,102,109,130,165,174,181])for(const s of [-1,1]){
    for(let y=36;y<=74;y+=3){
      assert.ok(hit([-10,y,s*z],[1,0,0])?.point.x<135,'gap at '+[y,z*s]);
    }
  }
});

test('McLaren windscreen follows both pillars and meets the cowl across its full width',async()=>{
  const hit=await surface('mclaren-f1-gtr');
  for(const s of [-1,1]){
    for(const z of [0,41,60,78,100,122,134,144]){
      for(let x=196;x<=312;x+=4){
        assert.ok(hit([x,310,z*s],[0,-1,0])?.point.y>110,'cowl at '+[x,z*s]);
      }
    }
    for(const x of [324,360,382,404]){
      const z=144-(x-324)*.31;
      for(const d of [-6,-2,0,2,6]){
        const sample=hit([x,310,(z+d)*s],[0,-1,0]);
        assert.ok(sample?.point.y>145,'pillar at '+[x,z,d]);
        if(d===-6)assert.equal(sample.object.name,'glass');
      }
    }
    for(const [x,z] of [[444,106],[450,102],[452,100],[454,95],[455,93]]){
      assert.ok(hit([x,310,z*s],[0,-1,0])?.point.y>213,'header at '+[x,z*s]);
    }
  }
});

test('Mustang has four deep exhausts with an open centre and a circular lip',async()=>{
  const hit=await surface('mustang-2018');
  for(const s of [-1,1])for(const z of [99.25,125.75]){
    const x=(r,t)=>hit([1040,38.5+r*Math.sin(t),s*(z+r*Math.cos(t))],[-1,0,0])?.point.x;
    for(let i=0;i<12;i++){
      const a=i*Math.PI/6;
      assert.ok(x(10.8,a)>983 && x(8,a)<945);
    }
  }
});

test('Datsun hatch follows one gentle curve to the spoiler with two separate quarter lights',async()=>{
  const hit=await surface('datsun-280zx-turbo');
  const top=(x,z)=>hit([x,320,z],[0,-1,0]);
  // Measure the actual baked roof, recessed glass and deck, independently of the loft.
  for(const [x,y] of [[610,252],[698,241.35],[750,229],[800,214.5],[850,198.85],[890,186.55],[938,174.5]]){
    assert.ok(Math.abs(top(x,0).point.y-y)<.5,'hatch height at '+x);
  }
  for(const z of [-96,0,96]){
    let last,drop;
    for(let x=698;x<=890;x+=8){
      const p=top(x,z);
      assert.equal(p?.object.name,'glass');
      const y=p.point.y;
      if(z)assert.ok(top(x,0).point.y-y>3.1 && top(x,0).point.y-y<5.2);
      if(last!==undefined){
        assert.ok(last-y>1.3 && last-y<2.8);
        if(drop!==undefined)assert.ok(Math.abs(last-y-drop)<.26,'kink at '+[x,z]);
        drop=last-y;
      }
      last=y;
    }
    assert.ok(Math.abs(top(938,z).point.y-174.5)<1 && top(985,z).point.y>205);
  }
  for(const s of [-1,1]){
    for(const x of [605,646,670,770,805]){
      const p=hit([x,189,s*250],[0,0,-s]);
      assert.ok(p && s*p.point.z>127);
      assert.equal(p.object.name==='glass',x!==646 && x!==805);
    }
    // No brace end should show through the back of the blade.
    for(const y of [168,176,185,194]){
      const rear=z=>hit([1050,y,s*z],[-1,0,0]).point.x;
      for(const z of [38,104,138])assert.ok(Math.abs(rear(z)-rear(z-5))<.4);
    }
  }
});

test('Cadillac has a shallow V and crest between the headlights, leaving the bonnet clear',async()=>{
  const hit=await surface('cadillac-ambulance');
  const front=(y,z)=>hit([-30,y,z],[1,0,0]).point.x;
  for(const z of [-96,-72,-48,-24,-9,9,24,48,72,96]){
    const h=78.5+5.7*Math.abs(z)/98;
    assert.ok(front(h,z)+3<front(h-3.4,z),'missing chevron at '+z);
  }
  // The shield overlaps the entire centre of the V and extends below it.
  for(const z of [-4,0,4])assert.ok(front(79,z)+2<front(79,9));
  for(let y=74.5;y<=83;y+=.125)assert.ok(front(y,0)<22,'shield behind chevron at '+y);
  assert.ok(front(104.5,0)>21 && front(114,0)>22.5);
});

test('Audi quarters stay closed behind the ribs below the spoiler',async()=>{
  const hit=await surface('audi-quattro-87');
  for(const s of [-1,1])for(const y of [180,184,188,192]){
    let last;
    for(let x=904;x<=936;x+=2){
      const z=hit([x,y,s*300],[0,0,-s])?.point.z*s;
      assert.ok(z>149 && z<167,'quarter at '+[s,x,y]);
      if(last!==undefined)assert.ok(Math.abs(z-last)<2,'step at '+[s,x,y]);
      last=z;
    }
  }
});

test('rear glass meets the opening along both sides and under the roof',async()=>{
  for(const [name,x,y,z] of [['ford-32-tudor',921,336,82],['vw-bug',758,320,64],
    ['audi-quattro-87',734,272,92],['vw-passat-b3',738,296,105],['datsun-280zx-turbo',683,244,88]]){
    const hit=await surface(name);
    for(const w of [-z,0,z]){
      let last;
      for(let d=-18;d<=10;d++){
        const p=hit([x+56-d,y+56+d,w],[-1,-1,0]);
        assert.ok(p && Math.abs(p.point.x-x)<48,name+' rear header at '+[d,w]);
        if(d===-18)assert.equal(p.object.name,'glass',name);
        if(d===10)assert.notEqual(p.object.name,'glass',name);
        if(last)assert.ok(last.distanceTo(p.point)<6,name+' rear seam at '+[d,w]);
        last=p.point;
      }
    }
  }
});
