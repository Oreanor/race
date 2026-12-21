import { MeshoptSimplifier } from 'meshoptimizer';
import { noseSweep, wingCut } from './volgaTrim.mjs';

// Keep the window cut and the glazing on the same contour at every distance.
// The old traffic scans had separate panes and a diagonal across the rear door.
export function volgaTraffic(body, panes, far) {
  const { scale, translation } = body.node;
  const origin = [body.low[0], body.low[1], body.middle];
  const key = p => p.map(v=>Math.round(v*100)).join();
  const glass = new Set();
  const windows = panes.map(pane=>{
    const position = pane.attributes.position.array;
    for (let i=0;i<position.length;i+=3) {
      glass.add(key(Array.from(position.subarray(i,i+3),(v,k)=>
        ((v-(translation?.[k]??0))/(scale?.[k]??1)-origin[k])*1000/body.size)));
    }
    const [indices] = MeshoptSimplifier.simplify(new Uint32Array(pane.index.array),
      position,3,6,.01,['LockBorder']);
    return pane.clone().setIndex(Array.from(indices));
  });

  // The paint shader supplies the slats and optics on the distant models.
  body.dropPieces(({low,high})=> (high[0]<56 && low[1]>82 && high[1]<149) ||
    (low[0]>56 && high[0]<68 && low[1]>127 && high[1]<139));
  for (const sign of [-1,1]) {
    body.sheet([86,91,114.9,121,139,145].map(y=>{
      const depth=9+Math.max(.36*(y-121),.31*(121-y));
      const end=179-Math.max(.41*(y-121),.22*(121-y));
      return [0,70,120,145,end].map(z=>[depth+noseSweep(z),y,sign*z]);
    }),[-1,0,0]);
  }
  // Retain the pressings' normals. Welding the scan by triangle area alone
  // leaves diagonal reflections across the doors and wheel openings.
  const normals = new Map();
  for (const i of new Set(body.index)) {
    const p=body.at(i), n=body.normal.slice(3*i,3*i+3);
    if (Math.abs(p[2])>160 && n[2]*Math.sign(p[2])>.65) normals.set(key(p),n);
  }
  const posts = new Set();
  for (const {low,high,triangles} of body.pieces()) {
    if (Math.abs(low[1]-172)>.01 || high[1]<240 || high[0]-low[0]>18) continue;
    for (const t of triangles) for (const i of body.index.slice(3*t,3*t+3)) {
      const p=body.at(i), row=(p[1]-low[1])/(high[1]-low[1]);
      if (Math.abs(row*3-Math.round(row*3))<.01) posts.add(key(p));
    }
  }
  body.weld(70);
  for (const i of new Set(body.index)) {
    const p=body.at(i), [x,y,z]=p, id=key(p);
    if (normals.has(id) && body.normal[3*i+2]*Math.sign(z)>.6)
      body.normal.splice(3*i,3,...normals.get(id));
    const wing = Math.abs(z)>166 && y>69 && y<151 && Math.abs(x-wingCut(y))<.01;
    if (wing || (y>=171 && (glass.has(id) || posts.has(id))) ||
        (x<35 && Math.abs(y-114.9)<.01 && Math.abs(Math.abs(z)-145)<.01)) body.fixed.add(i);
  }
  body.simplify(far ? 1650 : 4050,far ? 6 : 3,true);
  return windows;
}
