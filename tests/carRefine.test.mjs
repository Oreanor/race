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
        // The Supra's fuel door and lock are only on the left. The two
        // vertical cuts split neighbouring triangles just past the corners.
        if (!pane && name === 'supra-82' && x > 844.9 && x < 954.1 && y > 80 && y < 137) continue;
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

test('one folded Volga grille frame continues past both round headlamps', async () => {
  const { Body } = await import('../scripts/car-parts/body.mjs');
  const body = new Body(readGlb(new URL('gaz-24-militia.glb',root)));
  const frame = body.pieces().find(({low,high})=>high[0]<55 && low[2]<-173 && high[2]>173 &&
    low[1]<86 && high[1]>143 && low[1]>82);
  assert.ok(frame,'the chrome surround must span the whole nose as one connected piece');
  const hit = await surface('gaz-24-militia');
  const depth = (y,z)=>hit([-20,y,z],[1,0,0])?.point.x;
  const fold = depth(121,0);
  assert.ok(fold>6 && fold<9 && depth(62,0)<fold-4,'bumper leads the grille');
  for (const z of [0,6]) {
    assert.ok(depth(135,z)>fold+4 && depth(95,z)>fold+7,'nose fold leads the badge and lower rail');
  }
  for (const sign of [-1,1]) {
    for (const y of [91.5,138.5]) {
      let prev = depth(y,0);
      const gap = prev-depth(62,0);
      for (let z=4;z<=156;z+=4) {
        const x=depth(y,z*sign);
        assert.ok(x>prev && x-prev<.6,'step in the rail at '+[y,z*sign]);
        assert.ok(Math.abs(x-depth(63,z*sign)-gap)<.45,'bumper must follow the grille at '+z);
        prev=x;
      }
    }
    assert.ok(Math.abs(depth(114.9,145*sign)-26.8)<.2,'lens centre');
    const tip = depth(121,172*sign);
    assert.ok(tip>26 && tip<28 && depth(103,172*sign)>tip+5 && depth(135,172*sign)>tip+5,
      'the outer edge must turn in above and below the fold');
  }
});

test('Volga rear door panes stay clear between the posts at every distance', async () => {
  for (const level of ['', 'mid/', 'lod/']) {
    const hit = await surface(level+'gaz-24-militia');
    for (const s of [-1,1]) for (const y of [177,194,215,230,240,244]) {
      const side = x=>hit([x,y,s*300],[0,0,-s])?.object.name;
      assert.equal(side(505),'body',level+'centre pillar at '+[s,y]);
      for (const x of [518,533,560,595]) {
        assert.equal(side(x),'glass',level+'rear door glass at '+[s,x,y]);
      }
      if (y<240) assert.equal(side(616),'body',level+'rear divider at '+[s,y]);
    }
  }
});

test('Volga wing turns tightly at the lamp and closes below each repeater', async () => {
  const hit = await surface('gaz-24-militia');
  for (const s of [-1,1]) {
    const width = (x,y)=>s*hit([x,y,300*s],[0,0,-s])?.point.z;
    assert.ok(width(62,132.8)>width(71,132.8)+2,'domed side indicator');
    assert.ok(width(40,121)>182 && width(40,121)>width(40,133)+3,'corner fold');
    for (const x of [44,53,64,70,76,78,81,91,100,109]) {
      for (const y of [110,114,117,118.6,121,125,133,138]) {
        assert.ok(width(x,y)>170,'open wing at '+[s,x,y]);
      }
    }
  }
});

test('Volga bumpers follow the wedge and the trunk, then curve onto the wings', async () => {
  const hit = await surface('gaz-24-militia');
  for (const s of [-1,1]) {
    const front = z=>hit([-20,63,s*z],[1,0,0]).point.x;
    const rear = z=>1000-hit([1020,71,s*z],[-1,0,0]).point.x;
    // Measured setbacks along the two outlines in plan, in 1/1000 of the length.
    for (const [z,f,r] of [[0,0,0],[60,6,1.2],[100,10.5,3.2],[145,16,6.8]]) {
      assert.ok(Math.abs(front(z)-f)<.5 && Math.abs(rear(z)-r)<.5,'bumper sweep at '+z);
    }
    for (const edge of [front,rear]) {
      assert.ok(edge(185)>edge(175)+6 && edge(175)>edge(155)+4,'corner return');
    }
  }
});

test('the Volga folds across both tail lights, with closed wings up to the lens', async () => {
  const hit = await surface('gaz-24-militia');
  for (const s of [-1,1]) {
    // Sample all four panels, including the old break above the rear wheel.
    for (const x of [70,150,230,285,350,465,525,600,690,746,813,849,865,903,940]) {
      const crease = 134 - 0.000026 * (x - 430) ** 2;
      const width = 185 - 0.000018 * (x - 486) ** 2 - 0.00012 * Math.max(0,x - 815) ** 2;
      const side = h => s * hit([x,crease+h,s*300],[0,0,-s]).point.z;
      assert.ok(Math.abs(side(0) - width) < 1.5, 'belt width at ' + x);
      assert.ok(side(0) > side(10) + 1, 'belt edge at ' + x);
    }
    const rear = (y,z) => hit([1100,y,s*z],[-1,0,0]).point.x;
    const bow = rear(126,0)-rear(126,138);
    assert.ok(bow>5 && bow<8,'bow of the rear lip '+bow);
    for (const z of [40,110,152,165]) {
      assert.ok(rear(126,z) > rear(100,z) + 3);
      assert.ok(rear(126,z) > rear(145,z) + 4);
    }
    for (const x of [833,865,867,903,960,971]) for (const y of [106,120,128,141]) {
      assert.ok(s * hit([x,y,s*300],[0,0,-s]).point.z > 163);
    }
  }
});

test('Volga roof sweeps into the rear glass with the same bow on both sides', async () => {
  const hit = await surface('gaz-24-militia');
  const header = z => {
    let a=680, b=720;
    for (let i=0; i<10; i++) {
      const x=(a+b)/2;
      if (hit([x,400,z],[0,-1,0]).object.name==='glass') b=x;
      else a=x;
    }
    return b;
  };
  const centre = header(0);
  assert.ok(centre>702 && centre<706);
  for (const z of [-120,-80,80,120]) {
    assert.ok(Math.abs(centre-header(z)-17*(z/132)**2)<2,'roof edge at '+z);
  }
});

test('the Passat rear quarter is glazed right down to the sill on both sides', async () => {
  const hit = await surface('vw-passat-b3');
  for (const s of [-1,1]) {
    const side = (x,y) => hit([x,y,s*300],[0,0,-s]).object.name;
    for (const x of [580,650,713,740,766]) assert.equal(side(x,199), 'glass');
    assert.equal(side(710,248), 'glass');
    assert.notEqual(side(710,180), 'glass');
  }
});

test('GT40 glass meets the recessed lip at both feet of the windscreen', async () => {
  const hit = await surface('gt40');
  for (const sign of [-1,1]) {
    for (const [width,first,last] of [[130,348,454],[155,372,434],[165,389,420]]) {
      const z = sign*width;
      for (const x of [first,first+3,first+9,(first+last)/2,last-9,last-3,last]) {
        const outer = hit([x,250,z],[0,-1,0]);
        const inner = hit([x,110,z],[0,1,0]);
        assert.ok(inner?.point.y>125 && outer?.point.y>=inner.point.y-0.01, 'gap at '+[x,z]);
        if (x===first || x===last) {
          assert.notEqual(outer.object.name,'glass');
          assert.ok(outer.point.y-inner.point.y>0.5);
        } else if (x>=first+9 && x<=last-9) {
          assert.equal(outer.object.name,'glass');
          assert.equal(inner.object.name,'glass');
        }
      }
    }
  }
});

test('the GT40 deck vents have six regular blades over a closed recess', async () => {
  const hit = await surface('gt40');
  for (const z of [-92,-27,27,92]) {
    const height = x => hit([x,230,z],[0,-1,0])?.point.y;
    for (let i=0;i<6;i++) {
      const x = 803+i*13.6;
      const floor = height(x-1), tip = height(x+10);
      assert.ok(floor>132 && tip-floor>6 && tip-floor<8, 'blade '+i+' at '+z);
    }
  }
});

test('Niva and Volga screens have a body reveal above and below the glass', async () => {
  for (const [name,sign,bottom,top] of [['lada-niva',1,234,340],['lada-niva',-1,232,325],
    ['gaz-24-militia',1,188,262]]) {
    const hit = await surface(name);
    for (const z of [-105,0,105]) {
      const ray = y => hit([sign>0 ? 0 : 1000,y,z],[sign,0,0]);
      // The wiper tips stand in front of the bottom few units of glass.
      for (const y of [bottom+9,top-6]) assert.equal(ray(y)?.object.name,'glass',name);
      for (const y of [bottom-6,top+5]) {
        const frame = ray(y);
        assert.ok(frame?.distance<450 && frame.object.name!=='glass',name+' at '+[y,z]);
      }
    }
  }
});

test('Niva glass seats against both A-pillars without a gap beyond the moulding', async () => {
  const hit = await surface('lada-niva');
  for (const s of [-1,1]) for (const y of [244,259,284,303,318,326]) {
    const edge = 175 - 0.184*(y-234);
    let previous;
    for (let d=-10;d<=22;d++) {
      const sample = hit([50,y,s*(edge+d)],[1,0,0]);
      assert.ok(sample && sample.point.x<460, 'open A-pillar at '+[s,y,d]);
      if (d<=-4) assert.equal(sample.object.name,'glass');
      if (d>=2) assert.notEqual(sample.object.name,'glass');
      if (previous) assert.ok(Math.abs(sample.point.x-previous)<7, 'detached trim');
      previous=sample.point.x;
    }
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
    const hit=await surface(name);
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

test('Volga bonnet rises to the cowl, deck falls to the tail and the windscreen stays shallow', async () => {
  const hit = await surface('gaz-24-militia');
  for (const z of [-153,-100,0,100,153]) {
    let last = hit([90,400,z],[0,-1,0]).point.y;
    for (let x=110; x<=250; x+=20) {
      const height = hit([x,400,z],[0,-1,0]).point.y;
      assert.ok(height>last && height-last<4, 'bonnet profile at '+[x,z]);
      last=height;
    }
  }
  for (const z of [0,75,130,146]) {
    let last = hit([790,400,z],[0,-1,0]).point.y;
    for (let x=795; x<=965; x+=5) {
      const height = hit([x,400,z],[0,-1,0]).point.y;
      assert.ok(height<last && last-height<2, 'boot lid profile at '+[x,z]);
      last=height;
    }
  }
  // The drawing shows roughly 8 cm of fall between the forward seam
  // and the rolled lip. A steeper lid also pinches the stripe at the lamp.
  const deck = x => hit([x,400,0],[0,-1,0]).point.y;
  const fall = deck(831)-deck(974);
  assert.ok(fall>14 && fall<19,'boot lid fall '+fall);
  for (const x of [560,725,860,920,950,965]) {
    for (const y of [126,156]) {
      assert.ok(hit([x,y,300],[0,0,-1]).point.z>165,'wing under the stripe at '+[x,y]);
    }
  }
  for (const z of [-135,0,135]) {
    const edge = 186-3*(z/154)**2;
    assert.equal(hit([0,edge-1,z],[1,0,0]).object.name,'body');
    // The cowl rolls 1.25 units above the glass seat.
    assert.equal(hit([0,edge+2,z],[1,0,0]).object.name,'glass');
  }
});

test('Volga front arch clears the tyre and has a continuous inner wall on both sides', async () => {
  const hit = await surface('gaz-24-militia');
  for (const sign of [-1,1]) {
    for (let i=1; i<20; i++) {
      const a = Math.PI*i/20;
      const depth = r => sign*hit([153.2+r*Math.cos(a),30.7+r*Math.sin(a),sign*300],[0,0,-sign])?.point.z;
      assert.ok(Math.abs(depth(76)-106)<0.5, 'obstruction inside arch at '+[sign,i]);
      // The feet roll under at the sill. Above the bumper the wing
      // must still stand outside the tyre face.
      assert.ok(depth(88)>(i===1 || i===19 ? 160 : 173), 'missing lip at '+[sign,i]);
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

test('GT40 lamp bowls are continuous from the front lip to the brow',async()=>{
  const hit=await surface('gt40');
  for(const s of [-1,1]){
    const depth=(z,y)=>hit([-20,y,z*s],[1,0,0])?.point.x;
    for(let z=103;z<=185;z+=4)for(let y=74;y<=120;y+=3){
      assert.ok(depth(z,y)<158,'opening at '+[s,z,y]);
    }
    assert.ok(Math.abs(depth(146,98)-103)<.3);
    assert.ok(Math.abs(depth(135,44)-42.56)<.5);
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
