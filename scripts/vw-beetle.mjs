import '../tests/register-game.mjs';
import { Triangle, Vector3 } from 'three';
import { readGlb, readAccessor } from './glb.mjs';
const { Body } = await import('./car-parts/body.mjs');
const { buildShell, grid, split, glaze } = await import('./car-parts/fittedShell.mjs');
const { beetleChrome } = await import('./car-parts/beetle.ts');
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
  (low[0]>300 && high[0]<356) || (low[1]>340 && high[0]<400) || triangles.size<10);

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
// Tangent cuts approximate quarter circles in the projected pane.
function corners(width, bottom, top, radius, slope) {
  return [bottom,top].flatMap(height => Array.from({length:5},(_,i)=>{
    const a=(i+1)*Math.PI/12;
    return ([,y,z]) => radius + (width-z-radius)*Math.cos(a)
      + (height(y,z)*slope-radius)*Math.sin(a);
  }));
}
// Grow each pane on the original triangulation. The seeds only identify
// the panes. The crease at the bottom of the stamped reveal stops the fill.
function recessedPanes() {
  const edges=new Map();
  const neighbours=faces.map(()=>[]);
  const triangles=faces.map(t=>new Triangle(...t.map(p=>new Vector3(...p))));
  const normals=triangles.map(t=>t.getNormal(new Vector3()));
  faces.forEach((face,i)=>face.forEach((a,k)=>{
    const key=[a,face[(k+1)%3]].sort().join();
    const j=edges.get(key);
    if(j===undefined) edges.set(key,i);
    else if(normals[i].dot(normals[j])>Math.cos(Math.PI/6)) {
      neighbours[i].push(j);
      neighbours[j].push(i);
    }
  }));
  const used=new Set();
  const panes=[[360,310,50],[480,300,155],[640,290,155]].map(seed=>{
    const point=new Vector3(...seed);
    const distances=triangles.map(t=>t.getMidpoint(new Vector3()).distanceToSquared(point));
    const region=new Set([distances.indexOf(Math.min(...distances))]);
    for(const i of region) for(const j of neighbours[i]) region.add(j);
    if(region.size<10 || region.size>40) throw new Error('Unbounded Beetle pane at '+seed);
    for(const i of region) used.add(i);
    return Array.from(region,i=>faces[i]);
  });
  return {panes, metal:faces.filter((_,i)=>!used.has(i))};
}
const {panes:[front,door,quarter],metal}=recessedPanes();
const rim=new Set([...front,...door,...quarter].flat().map(p=>p.join()));

// The rear deck has no stamped opening. Cut it after simplifying, then
// return the sheet metal to the recessed pane along the shared perimeter.
function panes(half) {
  const bottom=(y,z)=>y-274+0.00065*z*z, top=(y,z)=>338-y-0.00065*z*z;
  const {shell,glass:[rear]}=glaze(half,[[([x])=>x-700,([,y,z])=>bottom(y,z),
    ([,y,z])=>top(y,z),([,,z])=>109-z,...corners(109,bottom,top,29,1.55)]]);
  const inset=([x,y,z])=>grid([x-3,y-2.6,z]);
  for(const [a,b] of border(rear)) {
    if(!a[2] && !b[2]) continue;
    shell.push([a,b,inset(a)],[b,inset(b),inset(a)]);
  }
  return {shell,glass:[front,rear.map(t=>t.map(inset)),door,quarter]};
}
function glassNormal(id,x,y,z) {
  if(id===0) return [-1,0.87,0.0025*z];
  if(id===1) return [1,0.86+0.006*(y-280),0.006*z];
  return [0.00085*(x-524),0.15+0.001*(y-250),Math.sign(z)];
}
await buildShell({
  name:'vw-bug',source,faces:metal,panes,glassNormal,
  preserve:p=>rim.has(p.join()),
  fittings(body,level,windows) {
    for(let i=0;i<body.position.length;i+=3) {
      const [x,y,z]=body.at(i/3);
      if(y<350 || x<402 || x>700 || Math.abs(z)>135) continue;
      const weight=Math.min(1,(y-350)/10,(x-402)/38,(700-x)/65,(135-Math.abs(z))/25);
      const n=[0.00094*(x-575),1,0.0016*z].map((v,k)=>weight*v+(1-weight)*body.normal[i+k]);
      const length=Math.hypot(...n);
      n.forEach((v,k)=>body.normal[i+k]=v/length);
    }
    return beetleChrome(body,windows,level);
  },
  extras:{fittedCabin:1},
  wheelMounts:[182,774].flatMap(x=>[1,-1].map(side=>({
    x,y:80,r:80,side,face:190*side,width:72,margin:0.05,depth:1.15,
  }))),
});
