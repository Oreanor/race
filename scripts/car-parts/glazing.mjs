import { buildCabin } from './cabin.mjs';
import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';
import { readAccessor } from '../glb.mjs';
import { solveSmall } from './fitGlass.mjs';
import { fittedScreen } from './windowFrames.mjs';
import { gtScreen, gtVents } from './gt40.mjs';
import { sideFrames, sideRail } from './sideFrames.mjs';
import { optimusCab, howlerCab } from './trucks.mjs';
import { batCab } from './batmobile.mjs';

const sub = (a, b) => new Vector3().subVectors(a, b);
const range = n => Array.from({ length: n + 1 }, (_, i) => i / n);

function geometry(body, vertices, index, normals) {
  const { scale, translation } = body.node;
  const origin = [body.low[0], body.low[1], body.middle];
  const positions = vertices.flat().map((p, i) => {
    const k = i % 3;
    return (p * body.size / 1000 + origin[k]) * (scale?.[k] ?? 1) + (translation?.[k] ?? 0);
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(positions, 3));
  g.setIndex(index);
  if (normals) g.setAttribute('normal', new Float32BufferAttribute(normals.flat(), 3));
  else g.computeVertexNormals();
  return g;
}

function sheet(body, rows) {
  const width = rows[0].length, index = [];
  for (let r = 1; r < rows.length; r++) for (let j = 1; j < width; j++) {
    const i = r * width + j;
    index.push(i - width - 1, i - width, i, i - width - 1, i, i - 1);
  }
  return geometry(body, rows.flat(), index);
}

// Fit a quadratic in the local tangent plane. The lip sits on the old
// opening, so retain the outline. The gradient gives the same reflection
// across both broad triangles and the slivers by the pillars.
function refit(body, vertices, index) {
  const points = vertices.map(p => new Vector3(...p));
  const centre = points.reduce((c, p) => c.add(p), new Vector3()).divideScalar(points.length);
  const n = new Vector3(), edges = new Map();
  for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = index.slice(t, t + 3).map(i => points[i]);
    n.add(sub(b, a).cross(sub(c, a)));
    for (let k = 0; k < 3; k++) {
      const i = index[t + k], j = index[t + (k + 1) % 3];
      const id = Math.min(i, j) * points.length + Math.max(i, j);
      if (edges.has(id)) edges.delete(id);
      else edges.set(id, [i, j]);
    }
  }
  n.normalize();
  const rim = new Set([...edges.values()].flat());
  const u = new Vector3(0, 1, 0).cross(n).normalize(), v = n.clone().cross(u);
  const rows = points.map(p => {
    const d = sub(p, centre), a = d.dot(u) / 100, b = d.dot(v) / 100;
    return { terms: [1, a, b, a * a, a * b, b * b], depth: d.dot(n) };
  });
  const A = Array.from({ length: 6 }, () => new Float64Array(6)), B = new Float64Array(6);
  for (const { terms, depth } of rows) terms.forEach((t, i) => {
    B[i] += t * depth;
    terms.forEach((s, j) => A[i][j] += t * s);
  });
  for (let i = 3; i < 6; i++) A[i][i] += 0.0001;
  const fit = solveSmall(A, B);
  const normals = rows.map(({ terms, depth }, i) => {
    const [, a, b] = terms, [, x, y, xx, xy, yy] = fit;
    const d = terms.reduce((sum, t, j) => sum + t * fit[j], -depth);
    if (!rim.has(i)) points[i].addScaledVector(n, Math.max(-1.6, Math.min(1.6, d)) * 0.85);
    return n.clone().addScaledVector(u, -(x + 2 * a * xx + b * xy) / 100)
      .addScaledVector(v, -(y + 2 * b * yy + a * xy) / 100).normalize().toArray();
  });
  // Carry the edge a short way under the frame. The old extruded seals
  // rose *above* the cut in a second, often jagged outline.
  const skirt = new Map();
  for (const i of rim) {
    const d = sub(points[i], centre);
    skirt.set(i, points.length);
    points.push(points[i].clone().addScaledVector(d, Math.min(0.06, 3.8 / d.length())));
    normals.push(normals[i]);
  }
  for (const [i, j] of edges.values()) index.push(j, i, skirt.get(i), j, skirt.get(i), skirt.get(j));
  return geometry(body, points.map(p => p.toArray()), index, normals);
}

// Stations along the actual openings, [x, lower edge, roof]. Quarter
// windows share the door glass curvature instead of dipping to the wing.
const sideWindows = {
  ...sideFrames,
  'mclaren-f1-gtr': {
    stations: [[354,143,159],[381,143,179],[423,145,207],[459,147,227],[481,149,234],[513,152,235],
      [550,154,234],[580,157,226],[609,160,217],[640,161,214],[675,162,200],[704,165,184],[731,168,173]],
    depth: (x, y) => 167 + 0.056 * (x - 460) - 0.76 * (y - 150) - 0.0015 * (y - 150) ** 2,
    ledge: [[602,167,174],[615,166,183],[630,162,201],[644,160,209],[656,160,213],[674,163,213],[701,167,211],[726,170,205]],
  },
  'gallardo-police': {
    stations: [[354,141,196],[388,141,218],[412,141,227],[441,142,232],[485,143,232],[535,147,232],
      [570,151,231],[594,156,228],[618,159,218],[644,161,210],[681,164,203],[708,166,190],[738,168,174]],
    depth: (x, y) => 187 - 0.068 * (x - 455) - 0.66 * (y - 150) - 0.00055 * (y - 150) ** 2,
    ledge: [[363,144,202],[402,146,202],[461,149,203],[477,150,203],[505,153,204],[547,157,205],
      [601,162,206],[621,164,206],[641,166,206],[679,169,206],[710,172,205],[733,175,201]],
  },
};

function sides(body, spec) {
  const panes = [];
  for (const sign of [-1, 1]) {
    const point = (x, y, lift = 0) => [x, y, sign * (spec.depth(x, y) + lift)];
    const outside = ([,,z]) => sign*z - 107;
    if (spec === sideWindows['mclaren-f1-gtr']) {
      body.cutVolume(outside, ([x]) => x-547, ([,y]) => y-169,
        ([x,y]) => 702-x-1.85*(y-174), ([x,y]) => 223-y-0.18*(x-554));
    }
    if (spec === sideWindows['gallardo-police']) {
      body.cutVolume(outside, ([x]) => x-425, ([x]) => 697-x,
        ([x,y]) => y-148-0.085*(x-445), ([,y]) => 183-y);
    }
    const rows = spec.stations.map(([x, h, top]) => range(9).map(t => point(x, h + t * (top - h))));
    panes.push(sheet(body, rows));
    if (spec.ledge) {
      body.sheet(spec.ledge.map(([x, y, z]) => [
        point(x, y, -3), [x, y - 1, sign * (z-3)], [x, y - 2.5, sign * z],
        [x, y - 5, sign * (z+0.9)], [x, y - 15, sign * (z-1)],
      ]), [0, 1, sign]);
    }
    if (spec.cut) sideRail(body,spec,sign,point);
    if (spec.posts) {
      for (const [start, end, foot, head, width] of spec.posts) {
        const strips = range(9).map(t => {
          const x = start + (end - start) * t, y = foot + (head - foot) * t;
          return [[-0.5,-1],[-0.5,2],[-0.38,3],[0.38,3],[0.5,2],[0.5,-1]].map(([k, d]) => point(x + k * width, y, d));
        });
        body.ribbon(strips, sign, 24);
      }
    }
  }
  return panes;
}

// The generated McLaren has a painted shell where the windscreen should
// be, plus a separate pane deep down inside the bonnet. Seat one curved
// pane from the cowl to the header, underneath the A pillars.
function windscreen(body) {
  body.dropPieces(({low,high})=>low[0]>294 && high[0]<308 && low[1]>140 && high[1]<166);
  // Take the cowl back to one clean line across the bonnet. The old
  // cut left a pair of crescent-shaped holes ahead of the glass.
  const cowlPlanes=[];
  for(let z=-90;z<=90;z+=15)cowlPlanes.push(w=>188+.0016*(2*z*w-z*z));
  for(const z of [-150,-135,135,150])cowlPlanes.push(w=>190+.0026*(2*z*w-z*z));
  const cowl=z=>Math.max(...cowlPlanes.map(fn=>fn(z)));
  const height=z=>130+.00155*z*z-.00000003*z**4;
  const bottom=z=>206+.0045*(z*z-Math.max(0,Math.abs(z)-60)**2);
  const top=z=>449-.0024*z*z;
  const rail=x=>Math.min(150,144-(x-324)*.31);
  const crown=(x,z)=>132.5+.61*(x-225)-.00065*(x-225)**2-.00143*z*z;
  const at=(x,z)=>{
    const y=131+.00087*z*z;
    const t=Math.max(0,Math.min(1,(x-bottom(z))/(top(z)-bottom(z))));
    return crown(x,z)+(y-crown(bottom(z),z))*(1-t)**2;
  };
  const cuts=cowlPlanes.map(fn=>([x,,w])=>x-fn(w));
  for(let z=-150;z<=150;z+=15){
    cuts.push(([x,,w])=>441-.0024*(2*z*w-z*z)-x);
  }
  body.cutVolume(([,y])=>y-105, ...[-1,1].map(s=>([x,,z])=>rail(x)-s*z), ...cuts);
  const rows=range(26).map(t=>{
    let w=150;
    for(let i=0;i<10;i++)w=Math.min(150,rail(bottom(w)*(1-t)+top(w)*t)+1.4);
    return range(40).map(s=>{
      const z=(s*2-1)*w,x=bottom(z)*(1-t)+top(z)*t;
      return [x,at(x,z),z];
    });
  });
  const sill=(x,z)=>{
    const t=Math.max(0,Math.min(1,(x-cowl(z))/(bottom(z)-cowl(z))));
    return height(z)*(1-t)+(at(bottom(z),z)+1.45)*t+1.2*Math.sin(Math.PI*t);
  };
  for(const i of new Set(body.index)){
    const [x,y,z]=body.at(i),w=Math.abs(z);
    if(x<184||x>452||y<105||w>158)continue;
    const dist=Math.max(w-rail(x),x-top(z)+8,cowl(z)-x);
    const h=x<=bottom(z)?sill(x,z):at(x,z)+1.45;
    if(Math.abs(y-h)>14)continue;
    const t=Math.max(0,Math.min(1,(9-dist)/8));
    body.position[3*i+1]+=t*(h-y);
  }
  // Sample the change of slope between the two sets of tangents.
  // A chord across that break leaves a narrow slot ahead of the glass.
  const joint=(188-.0016*75**2-190+.0026*135**2)/(2*(.0026*135-.0016*75));
  const foot=rows[0].slice();
  for(const z of [-joint,joint]){
    const i=foot.findIndex(p=>p[2]>z),a=foot[i-1],b=foot[i];
    const t=(z-a[2])/(b[2]-a[2]);
    foot.splice(i,0,a.map((k,j)=>k+t*(b[j]-k)));
  }
  const nose=range(5).map(t=>foot.map(([x,,z])=>{
    const u=cowl(z)*(1-t)+x*t;
    return [u,sill(u,z),z];
  }));
  body.sheet(nose,[0,1,0]);
  body.sheet([nose.at(-1),foot,foot.map(([x,y,z])=>[x+.65,y-.45,z])],[1,0,0]);
  for(const s of [-1,1]){
    // At the foot of the pillar the old mirror recess folds through the
    // skin. Continue the glass lip into the wing in one radiused strip.
    const outside=x=>Math.min(159,160-.31*(x-324));
    const column=(x,t)=>{
      const z=rail(x),a=at(x,z)+1.45;
      const b=150+.0014*Math.max(324-x,0)**2+.035*Math.max(x-341,0)**2;
      return [x,a+(b-a)*t-1.6*Math.sin(Math.PI*t),s*(z+(outside(x)-z)*t)];
    };
    body.cutVolume(([x])=>x-286,([x])=>360-x,([,y])=>y-130,([,,z])=>s*z-131,
      ([,,z])=>159-s*z,([x,,z])=>160-.31*(x-324)-s*z);
    for(const i of new Set(body.index)){
      const [x,y,z]=body.at(i),w=s*z;
      if(x<285.99||x>360.01||y<135||w<rail(x)-.01||w>outside(x)+.01)continue;
      const t=(w-rail(x))/(outside(x)-rail(x));
      body.position[3*i+1]=column(x,t)[1];
    }
    const stations=[...range(18).map(t=>286+74*t),324-6/.31,324+1/.31].sort((a,b)=>a-b);
    body.sheet(stations.map(x=>range(7).map(t=>column(x,t))),[0,1,s]);
    const edge=range(28).map(t=>{
      const x=bottom(150)+(410-bottom(150))*t,z=rail(x);
      return [[x,at(x,z)+1.45,z*s],[x,at(x,z)+.9,(z-.6)*s],
        [x,at(x,z)-.35,(z-.85)*s]];
    });
    body.ribbon(edge,-s,45);
  }
  // The roof panel and the header overlap at different heights and
  // leave a slit where they turn into the side rail. Replace that fold
  // with a single span. Each of its four borders is a straight line.
  for(const s of [-1,1]){
    body.cutVolume(([x])=>x-442,([x])=>464-x,([,,z])=>s*z-71,
      ([,,z])=>106-s*z,([,y])=>y-209);
    const level=(x,z)=>228+.282*(x-442)-.294*(z-71);
    const normal=new Vector3(-.282,1,s*.294).normalize().toArray();
    for(const i of new Set(body.index)){
      const [x,y,a]=body.at(i),z=s*a;
      if(x<441.99||x>464.01||z<70.99||z>106.01||y<209.1)continue;
      body.position[3*i+1]=level(x,z);
      body.normal.splice(3*i,3,...normal);
      body.fixed.add(i);
    }
    body.sheet([442,464].map(x=>[71,106].map(z=>[x,level(x,z),s*z])),[0,1,0]);
  }
  return sheet(body, rows);
}

// On the Beetle the top of the original door pane was buried diagonally
// in the roof liner. Cut a rounded opening and tuck the sheet under its rim.
export function restoreGlass(body, name) {
  const g = body.glb.json.meshes.find(m => m.name === 'glass')?.primitives[0];
  if (!g || name === 'double-decker') return;
  const { scale, translation } = body.node;
  const position = Array.from(readAccessor(body.glb, g.attributes.POSITION), (v, i) => {
    const k = i % 3;
    return ((v - (translation?.[k] ?? 0)) / (scale?.[k] ?? 1) - (k === 2 ? body.middle : body.low[k])) * 1000 / body.size;
  });
  const index = readAccessor(body.glb, g.indices);
  const pieces = body.pieces.call({ position, index, at: body.at });
  if (name==='optimus') return optimusCab(body,geometry);
  if (name==='howler') return howlerCab(body,geometry);
  // A seal is a two-triangle strip for each edge of exactly one pane.
  // Match all six extremes, so mirror stalks and proper pillars stay.
  if (name !== 'optimus') body.dropPieces(({ low, high, triangles }) => pieces.some(p =>
    triangles.size <= p.triangles.size * 0.4 && [0,1,2].every(k =>
      Math.abs(low[k] - p.low[k]) < 3.6 && Math.abs(high[k] - p.high[k]) < (k === 0 && name === 'mclaren-f1-gtr' ? 13 : 3.6))));
  const cabin=buildCabin(body,name,geometry);
  if(cabin && name!=='cadillac-ambulance')return cabin;
  if (name==='batmobile') return batCab(body,geometry);
  if (name === 'fleetline-police') {
    body.dropPieces(({low,high}) => low[0] > 805 && high[0] < 846 && low[1] > 220 && high[2]-low[2] < 12);
  }
  const spec = sideWindows[name], panes = spec ? sides(body, spec) : [];
  if(cabin)panes.push(...cabin);
  for (const { triangles, low, high } of pieces) {
    if(cabin && low[0]<500)continue;
    const side = low[2] * high[2] > 0;
    if (!side) {
      if (name === 'gt40' && low[0] < 500) {
        panes.push(gtScreen(body,geometry));
        continue;
      }
      const screen = fittedScreen(body, name, low[0] > 500, geometry);
      if (screen) {
        panes.push(screen);
        continue;
      }
    }
    if (side && spec) continue;
    if (name === 'mclaren-f1-gtr' && !side) continue;
    const ids = new Map(), points = [], tri = [];
    for (const t of triangles) for (let k = 0; k < 3; k++) {
      const i = index[3 * t + k];
      if (!ids.has(i)) {
        ids.set(i, points.length);
        points.push(position.slice(3 * i, 3 * i + 3));
      }
      tri.push(ids.get(i));
    }
    panes.push(name === 'optimus' ? geometry(body, points, tri) : refit(body, points, tri));
  }
  if (name === 'mclaren-f1-gtr') panes.push(windscreen(body));
  if (name === 'gt40') gtVents(body);
  return panes;
}
