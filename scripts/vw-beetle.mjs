import '../tests/register-game.mjs';
import { readGlb, readAccessor } from './glb.mjs';
const { Body } = await import('./car-parts/body.mjs');
const { buildShell, grid, split } = await import('./car-parts/fittedShell.mjs');
const source = process.argv[2] ?? 'docs/vw_beetle.glb';
const body = new Body(readGlb(source));
const raw = readAccessor(body.glb, body.primitive.attributes.POSITION);
const scale = 1000 / body.high[2];
const points = Array.from({ length: raw.length / 3 }, (_, i) => {
  const z = (raw[3*i] - body.high[0]/2)*scale;
  return grid([1000-raw[3*i+2]*scale, raw[3*i+1]*scale, Math.abs(z)<0.4 ? 0 : z]);
});
body.position = points.flat();
// Discard scan wheels, axles, sliding panel, antenna and wiper fragments.
body.dropPieces(({low,high,triangles}) => high[1]<80 || low[1]<10 || low[1]>350 ||
  (low[0]>300 && high[0]<356) || triangles.size<10);

function border(triangles) {
  const edges = new Map();
  for (const t of triangles) t.forEach((a,i) => {
    const b=t[(i+1)%3], key=[a,b].sort().join();
    if (!edges.delete(key)) edges.set(key,[a,b]);
  });
  return [...edges.values()];
}
const triangles=[];
for(let i=0;i<body.index.length;i+=3) triangles.push(body.index.slice(i,i+3));
const roof = i => points[i][1]>350 && points[i][0]>450 && points[i][0]<565;
const lip = new Set(border(triangles).flat().filter(roof));
const skin = triangles.filter(t => !t.some(i => lip.has(i)));
const faces=[];
for(const t of skin) {
  const poly=t.map(i=>points[i]);
  if(!poly.some(p=>p[2]>0)) continue;
  const [half]=split(poly,p=>-p[2]);
  for(let i=2;i<half.length;i++) faces.push([half[0],half[i-1],half[i]]);
}
// Close the outer rim of the hatch with a curved crown.
for(const [i,j] of border(skin)) {
  if(!roof(i)||!roof(j)||Math.min(points[i][2],points[j][2])<0) continue;
  const inner=([x,y,z])=>[(x+509)/2,(y+378)/2+0.00028*(x-509)**2+0.00019*z*z,z/2];
  const a=points[j],b=points[i],c=inner(a),d=inner(b);
  faces.push([a,b,c],[c,b,d],[c,d,[509,378,0]]);
}
const panes=[
  [([x])=>x-305,([x])=>409-x,([,y,z])=>y-280+0.00055*z*z,
    ([,y,z])=>350-y-0.00055*z*z,([,,z])=>130-z,([,y,z])=>465-y-z],
  [([x])=>x-700,([,y,z])=>y-274+0.00065*z*z,([,y,z])=>338-y-0.00065*z*z,
    ([,,z])=>109-z,([,y,z])=>y-0.84*z-187,([,y,z])=>413-y-0.84*z],
  [([,,z])=>z-136,([,y])=>y-249,([x])=>548-x,([x,y])=>x-365-0.8*(y-249),
    ([x,y])=>334-y-0.0011*(x-530)**2,([x,y])=>x-y-111,([x,y])=>873-x-y],
  [([,,z])=>z-133,([,y])=>y-249,([x])=>x-571,([x,y])=>334-y-0.0013*(x-581)**2,
    ([x,y])=>1015-x-y,([x,y])=>752-x-0.24*(y-249),([x,y])=>x-y-245]
];
function glassNormal(id,x,y,z) {
  if(id===0) return [-1,0.87,0.0025*z];
  if(id===1) return [1,0.86+0.006*(y-280),0.006*z];
  return [0.00085*(x-524),0.15+0.001*(y-250),Math.sign(z)];
}
await buildShell({
  name:'vw-bug',source,faces,panes,glassNormal,
  fittings(body) {
    for(let i=0;i<body.position.length;i+=3) {
      const [x,y,z]=body.at(i/3);
      if(y<350 || x<402 || x>700 || Math.abs(z)>135) continue;
      const weight=Math.min(1,(y-350)/10,(x-402)/38,(700-x)/65,(135-Math.abs(z))/25);
      const n=[0.00094*(x-575),1,0.0016*z].map((v,k)=>weight*v+(1-weight)*body.normal[i+k]);
      const length=Math.hypot(...n);
      n.forEach((v,k)=>body.normal[i+k]=v/length);
    }
  },
  extras:{fittedCabin:1},
  wheelMounts:[182,774].flatMap(x=>[1,-1].map(side=>({
    x,y:80,r:80,side,face:190*side,width:72,margin:0.05,depth:1.15,
  }))),
});
