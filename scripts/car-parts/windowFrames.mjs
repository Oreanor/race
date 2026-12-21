import { chevyBacklight } from './chevyDeck.mjs';

// The glass and the lip of the opening share the same curved datum.
// Heights and half widths are measured in the plane of the end elevation.
// Bend the whole section around the pillars, including the seal.
const nivaFront = {
  bottom:234, top:340, half:175, taper:0.184, radius:11, crown:0.00026,
  x:(y,z) => 317 + 0.81*(y-225) + 0.00061*z*z +
    0.0071*Math.max(0,Math.abs(z)-137+0.125*(y-230))**2,
  margin:[14,23,23], direction:-1,
};
const nivaBack = {
  bottom:232, top:325, half:145, taper:0.156, radius:10, crown:0.00013,
  x:(y,z) => 958 - 0.646*(y-220) - 0.00032*z*z,
  margin:[18,22,25], direction:1,
};
const otherScreens = {
  'ferrari-diaboro': {
    bottom:181, top:234, half:150, taper:0.80, radius:6, crown:0.00035,
    x:(y,z)=>331+2.86*(y-178)+0.00315*z*z, margin:[11,10,16], direction:-1,
  },
  'fleetline-police': {
    bottom:207, top:269, half:124, taper:0.26, radius:9, crown:0.00055,
    x:(y,z)=>298+0.945*(y-204)+0.00212*z*z, margin:[15,14,14], direction:-1,
  },

};

// Counterclockwise rounded trapezoid, with extra samples on the two long edges.
function outline(spec, [lower,upper,side]) {
  const {bottom,top,half,taper,radius} = spec, points = [];
  for (let k=0; k<4; k++) {
    const right = k===0 || k===3, high = k<2;
    const r = radius+Math.min(side,high?upper:lower)*0.63;
    const u = (right?1:-1)*(half+side-r), v = high?top+upper-r:bottom-lower+r;
    for (let j=0; j<=5; j++) {
      const t = (k+j/5)*Math.PI/2;
      points.push([u+r*Math.cos(t),v+r*Math.sin(t)]);
    }
    const last = points.at(-1), steps = k%2 ? 5 : 17;
    for (let j=1; j<steps; j++) {
      const f = j/steps;
      if (!(k%2)) points.push([last[0]*(1-2*f),last[1]]);
      else {
        const far = radius+Math.min(side,high?lower:upper)*0.63;
        const h = high?bottom-lower+far:top+upper-far;
        points.push([last[0],last[1]+(h-last[1])*f]);
      }
    }
  }
  return points.map(([u,v]) => {
    const z = u*(1-taper*(v-bottom)/half);
    const y = v-spec.crown*z*z;
    return [spec.x(y,z),y,z];
  });
}

function outward(spec,y,z) {
  const {direction:s,x} = spec;
  const n = [s,s*(x(y-1,z)-x(y+1,z))/2,s*(x(y,z-1)-x(y,z+1))/2];
  return n.map(v=>v/Math.hypot(...n));
}

// Bring the perimeter of the old opening onto the same sheet as the new
// reveal. The outside edge of the reveal runs just under this sheet.
// Only touch the main shell, keeping the wipers and hatch lock intact.
function fitOpening(body,spec) {
  const {direction,half,crown,bottom,top,taper,margin} = spec;
  const ids = new Set();
  for (const piece of body.pieces()) {
    if (piece.triangles.size < 2400) continue;
    for (const t of piece.triangles) for (let k=0;k<3;k++) ids.add(body.index[3*t+k]);
  }
  for (const i of ids) {
    const [x,y,z] = body.at(i);
    if (y<bottom-24 || y>top+29) continue;
    const h = y+crown*z*z;
    const u = Math.abs(z)/(1-taper*(h-bottom)/half);
    const d = Math.max((bottom-h)/margin[0],(h-top)/margin[1],(u-half)/margin[2]);
    if (d<0 || d>1.28) continue;
    const delta = spec.x(y,z)-direction*1.1-x;
    if (Math.abs(delta)>12) continue;
    const weight = Math.min(1,(1.28-d)/0.42,(12-Math.abs(delta))/4);
    body.position[i*3] += delta*weight;
    if (body.normal[i*3]*direction>0.25) {
      const n = outward(spec,y,z).map((v,k) => weight*v + (1-weight)*body.normal[i*3+k]);
      const length = Math.hypot(...n);
      for (let k=0;k<3;k++) body.normal[i*3+k] = n[k]/length;
    }
  }
}

function install(body, spec, geometry) {
  if (spec === nivaBack) {
    body.dropPieces(({low,high})=> (low[0]>868 && high[0]<894 && low[1]>326 && high[1]<350) ||
      (low[0]>934 && high[0]<956 && low[1]>213 && high[1]<245 && high[2]-low[2]>300));
  }
  fitOpening(body,spec);
  const {direction,margin,x,bottom,top} = spec;
  const centre = (bottom+top)/2;
  const pane = outline(spec,[1,1,1]), count = pane.length;
  const vertices = [[x(centre,0)-direction*4,centre,0]], normals = [], triangles = [];
  // The lens edge sits under the seal. Derivative normals keep the glass
  // smooth even where the corner triangles are much shorter than the rest.
  for (let j=0; j<6; j++) {
    const t = (j+1)/6;
    for (let i=0; i<count; i++) {
      const y = centre+(pane[i][1]-centre)*t, z = t*pane[i][2];
      vertices.push([x(y,z)-direction*4,y,z]);
      const a = 1+j*count+i, b = 1+j*count+(i+1)%count;
      if (j) triangles.push(a-count,a,b,a-count,b,b-count);
      else triangles.push(0,a,b);
    }
  }
  for (const [,y,z] of vertices) normals.push(outward(spec,y,z));
  const rings = [[0,-6],[0,-1.3],[0.65,0.3],[2.2,0.9],[3.5,0.4],[4,0],
    [margin.map(v=>v*0.62),-0.7],[margin,-2.5]];
  const rows = rings.map(([offset,lift]) => {
    const row = outline(spec,Array.isArray(offset)?offset:[offset,offset,offset]);
    for (const p of row) p[0] += direction*lift;
    return [...row,row[0]];
  });
  if (spec===nivaFront || spec===otherScreens['ferrari-diaboro']) {
    // At the A-post the return turns towards the rear, wrapping into
    // the side frame. Its depth changes as the post narrows at the roof.
    const end = rows.at(-1);
    rows.push(end.map(([x,y,z])=>{
      const t = Math.min(1,Math.max(0,(Math.abs(z)-130)/35));
      const depth = spec===nivaFront ? 4 : -6;
      return [x+3+13*t,y-1.6,z+Math.sign(z)*depth*t];
    }));
  }
  // Put the closure in the middle of the side, and share the two normals
  // there so the sun cannot pick out the wraparound of the ring.
  const base = body.position.length/3;
  body.sheet(rows,[direction,0,0]);
  for (let k=5;k<rows.length;k++) {
    rows[k].forEach(([,y,z],j)=>{
      const i = 3*(base+k*(count+1)+j);
      body.normal.splice(i,3,...outward(spec,y,z));
    });
  }
  for (let k=0; k<rows.length; k++) {
    const i = 3*(base+k*(count+1)), j = i+3*count;
    const n = [0,1,2].map(m=>body.normal[i+m]+body.normal[j+m]);
    const l = Math.hypot(...n)||1;
    n.forEach((v,m)=>body.normal[i+m]=body.normal[j+m]=v/l);
  }
  return geometry(body,vertices,body.facing(vertices,normals,triangles),normals);
}

export function fittedScreen(body, name, rear, geometry) {
  if(name==='chevy-taxi' && rear)return chevyBacklight(body,geometry);
  const spec = !rear && otherScreens[name] ? otherScreens[name] :
    name==='lada-niva' ? (rear ? nivaBack : nivaFront) : null;
  if (spec) return install(body,spec,geometry);
}
