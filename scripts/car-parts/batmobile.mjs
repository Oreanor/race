import * as T from 'three';

const steps=n=>Array.from({length:n+1},(_,i)=>i/n);

function ducts(body) {
  body.dropPieces(({low,high})=>low[0]>319 && high[0]<615 && low[1]>9 && high[1]<91 &&
    Math.min(Math.abs(low[2]),Math.abs(high[2]))>103);
  for(const s of [-1,1]) {
    const profile=[[129,45,29],[156,48,31],[176,53,35],[182,54,36],[185,53,35],
      [186,51,33],[185,49,31],[182,48,30],[166,42,26],[145,36,22],[121,33,20]];
    body.ribbon(steps(44).map(t=>profile.map(([z,w,h])=>[553+w*Math.cos(t*2*Math.PI),
      48+h*Math.sin(t*2*Math.PI),s*z])),-s,38);
    const line=(r,...points)=>{
      const path=new T.CatmullRomCurve3(points.map(([x,y,z])=>new T.Vector3(x,y,z*s)));
      body.addGeometry(new T.TubeGeometry(path,24,r,10,false));
    };
    for(const y of [26,39]) {
      line(5,[339,y,139],[350,y,160],[365,y,166],[444,y,166],[470,y+2,166],
        [491,y+9,162],[514,y+12,149]);
      for(const x of [365,447]) body.bar([x-3,y,s*166],[x+3,y,s*166],[0,1,0],13,13,14);
    }
    line(3.2,[437,16,146],[459,18,161],[472,41,173],[481,51,170],[513,60,158]);
  }
}

// Fair only the original arched fins. Preserve the tips and the way each
// ridge rises towards the centre of its arc, including the sweep in plan.
// A narrow subdivision band keeps the neighbouring panels untouched.
function fins(body) {
  const vertices=new Map(),edges=new Map();
  const vertex=i=>{
    const p=body.at(i),key=p.join();
    if(!vertices.has(key))vertices.set(key,{id:vertices.size,point:new T.Vector3(...p),
      indices:new Set(),adjacent:new Set(),ridge:new Set()});
    const v=vertices.get(key);
    v.indices.add(i);
    return v;
  };
  const id=(a,b)=>a.id<b.id?a.id+':'+b.id:b.id+':'+a.id;
  const inside=([x,y,z])=>x>853&&y>65&&Math.abs(z)>106;
  const faces=[];
  for(let i=0;i<body.index.length;i+=3){
    const tri=body.index.slice(i,i+3);
    if(!tri.some(k=>inside(body.at(k))))continue;
    const points=tri.map(vertex);
    const normal=new T.Triangle(...points.map(p=>p.point)).getNormal(new T.Vector3());
    for(let k=0;k<3;k++){
      const a=points[k],b=points[(k+1)%3],key=id(a,b);
      if(!edges.has(key))edges.set(key,{a,b,opposite:[],normals:[]});
      const e=edges.get(key);
      e.opposite.push(points[(k+2)%3]);
      e.normals.push(normal);
      a.adjacent.add(b);
      b.adjacent.add(a);
    }
    faces.push({i,points,tri});
  }
  for(const {a,b,normals} of edges.values()){
    if(normals.length===2&&normals[0].dot(normals[1])>.56)continue;
    a.ridge.add(b);
    b.ridge.add(a);
  }
  for(const v of vertices.values()){
    if(!inside(v.point.toArray())||v.point.x>997||v.ridge.size>2)continue;
    const neighbours=v.ridge.size===2?v.ridge:v.adjacent;
    const d=new T.Vector3();
    for(const n of neighbours)d.add(n.point);
    d.divideScalar(neighbours.size).sub(v.point).multiplyScalar(.27).clampLength(0,1.35);
    for(const i of v.indices)v.point.clone().add(d).toArray(body.position,i*3);
  }
  const split=new Map();
  for(const {i,points,tri} of faces){
    if(points.filter(v=>inside(v.point.toArray())).length<2)continue;
    const mids=points.map((a,j)=>{
      const b=points[(j+1)%3],e=edges.get(id(a,b));
      if(!inside(a.point.toArray())||!inside(b.point.toArray()))return -1;
      const current=k=>new T.Vector3(...body.at(k));
      const p=current(tri[j]).lerp(current(tri[(j+1)%3]),.5);
      if(e.opposite.length===2&&!a.ridge.has(b)){
        const [u,v]=e.opposite;
        const d=u.point.clone().lerp(v.point,.5).sub(p);
        // Only move along the surface normal, so uneven triangle
        // sizes cannot drag the edge sideways across a crease.
        const n=e.normals[0].clone().add(e.normals[1]).normalize();
        p.addScaledVector(n,T.MathUtils.clamp(.22*n.dot(d),-1.25,1.25));
      }
      const normal=k=>new T.Vector3().fromArray(body.normal,k*3);
      const n=normal(tri[j]).add(normal(tri[(j+1)%3])).normalize();
      const index=body.position.length/3;
      body.add([p.toArray()],[n.toArray()],[]);
      return index;
    });
    if(mids.includes(-1)){
      const j=mids.findIndex(m=>m!==-1),tip=tri[(j+2)%3];
      split.set(i,[tri[j],mids[j],tip,mids[j],tri[(j+1)%3],tip]);
    }else{
      const [a,b,c]=tri,[d,e,f]=mids;
      split.set(i,[a,d,f,d,b,e,f,e,c,d,e,f]);
    }
  }
  const indices=[];
  for(let i=0;i<body.index.length;i+=3)indices.push(...(split.get(i)??body.index.slice(i,i+3)));
  body.index=indices;
}

// The low windscreen and the two side windows wrap around a shared
// A-pillar. Keep the inlet on the spine behind the roof.
export function batCab(body,geometry) {
  ducts(body);
  fins(body);
  body.cutVolume(([x])=>x-437,([x])=>635-x,([,y])=>y-113);
  for(const s of [-1,1]) body.cutVolume(([x])=>x-462,([x])=>625-x,([,y])=>y-91,
    ([,,z])=>s*z-82,([,,z])=>166-s*z);
  const stations=[
    // station, crown, shoulder height and width, sill height and width
    [427,136,124,71,108,151],[437,142,125,72,109,155],[446,146,126,73,109,158],
    [461,153,129,75,108,161],[475,159,133,77,105,163],[490,165,138,79,100,164],
    [505,171,143,80,96,164],[519,176,147,81,94,164],[537,179,150,82,92,164],
    [565,182,154,84,92,164],[594,186,158,87,96,163],[610,188,161,89,101,161],
    [623,190,164,92,108,159],[633,191,167,94,113,156],[645,192,169,96,118,154]
  ];
  const panes=[];
  const pane=(rows,out)=>{
    const points=rows.flat(),tri=[],w=rows[0].length;
    for(let j=1;j<rows.length;j++)for(let i=1;i<w;i++){
      const k=j*w+i;
      tri.push(k-w-1,k-w,k,k-w-1,k,k-1);
    }
    panes.push(geometry(body,points,body.facing(points,points.map(()=>out),tri)));
  };
  const top=(i,t,d=0)=>{
    const [x,y,a,z]=stations[i];
    return [x,y-(y-a)*(.28*t*t+.72*t**6)+d,z*t];
  };
  const side=(i,t,s,d=0)=>{
    const [x,,a,z,b,w]=stations[i];
    return [x,a+(b-a)*t+4*t*(1-t)+d,s*(z+(w-z)*t+.54*d)];
  };
  const roof=(i,d)=>steps(28).map(t=>top(i,2*t-1,d));
  pane(stations.slice(1,8).map((_,i)=>roof(i+1,-2)),[-.4,1,0]);
  body.sheet([roof(0,0),roof(1,1),roof(1,-4)],[-1,1,0]);
  body.sheet([roof(7,-4),...stations.slice(7).map((_,i)=>roof(i+7,1))],[0,1,0]);
  body.rail(stations.slice(0,9).map((_,i)=>top(i,0,-.8)),[0,0,1],5,4,8);
  for(const s of [-1,1]){
    const strip=(i,d)=>steps(8).map(t=>side(i,t,s,d));
    pane(stations.slice(4,13).map((_,i)=>strip(i+4,-2)),[0,.8,s]);
    body.sheet([...stations.slice(0,5).map((_,i)=>strip(i,1)),strip(4,-4)],[-1,1,s]);
    body.sheet([strip(12,-4),strip(12,1),strip(13,1),strip(14,0)],[1,1,s]);
    body.sheet(stations.map((_,i)=>[top(i,.94*s,-4),top(i,.94*s,1.3),top(i,.96*s,2.4),
      top(i,s,3),side(i,.044,s,2.1),side(i,.07,s,.8),side(i,.07,s,-5)]),[0,1,s]);
    body.sheet(stations.map((_,i)=>[side(i,.94,s,-5),side(i,.94,s,1),side(i,1,s,2),
      side(i,1.062,s,1),side(i,1.08,s,-19)]),[0,1,s]);
  }
  return panes;
}
