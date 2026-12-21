function prepareGrille(body) {
  // Remove both scanned light buckets and the separate grille slats.
  body.dropPieces(({low,high})=>low[0]<30 && high[0]<50 && low[1]>78 && high[1]<145);
  body.cutVolume(([x]) => 29-x, ([,y]) => y-83.6, ([,y]) => 140-y,
    ([,,z]) => z+111, ([,,z]) => 111-z);
  // The scanned valance has slivers crossing the vents and the bumper.
  body.cutVolume(([x])=>32-x, ([,y])=>y-70.3, ([,y])=>86-y,
    ([,,z])=>z+162, ([,,z])=>162-z);
}

// The upper and lower halves of the pressing meet just above the lamp axis.
// The same fold runs through the ribs, lamp seats and outer lip.
function grille(body) {
  const front = [-1,0,0];
  // In profile the bumper leads, then the nose of the V. The shield
  // sits on the upper plane and must not stick out past the fold.
  const face = (z,y) => 7.6 + .00016*z*z + Math.max(.36*(y-117),.31*(117-y));
  const edge = [];
  const across = [0,16,32,48,64,80,96,112,120,130,140,150];
  for (const z of across) edge.push([z,136.5,0,1]);
  // The sides rake in at both ends. Tangent arcs join them to the rails.
  const corner = (s, slope, cy) => {
    const cz = 175 - slope*Math.abs(cy-117) - 8*Math.hypot(1,slope);
    for (let i=0;i<=6;i++) {
      const a = Math.PI/2 - Math.atan2(1,slope)*(s>0?i:6-i)/6;
      const nz = Math.cos(a), ny = s*Math.sin(a);
      edge.push([cz+8*nz,cy+8*ny,nz,ny]);
    }
  };
  corner(1,.41,128.5);
  edge.push([175,117,1,0]);
  corner(-1,.22,93.5);
  for (const z of across.reverse()) edge.push([z,85.5,0,-1]);
  // Sweep one rolled rim from the centre over the lamp, round the wing
  // and back under the lamp. The outer return tucks behind the bonnet.
  const rim = [[-4.6,12],[0,2.1],[.55,.65],[1.35,0],[2.5,0],[3.15,.65],[3.6,3.8],[3.6,18]];
  const stations = [87,89,98,110,117,129,133,135];
  body.sheet([-134,134].map(z=>[[27,83,z],[27,140,z]]),front);
  for (const sign of [-1,1]) {
    body.ribbon(edge.map(([z,y,nz,ny])=>rim.map(([inset,d])=>[
      face(z,y)+d, y-ny*inset, sign*(z-nz*inset)
    ])),sign,28);
    // The chrome plate flares into the rails on either side of the glass.
    const seats = stations.map(y=>{
      const inner=116.5 + .003*(y-111)**2;
      const outer=175 - Math.max(.41*(y-117),.22*(117-y)) - 2;
      return [inner-1,inner,inner+2,130,143,156,outer].map((z,i)=>{
        const depth=face(z,y)+(i===0?22:i===1?5:3.3);
        return [Math.max(19.7,depth),y,sign*z];
      });
    });
    const crease=stations.indexOf(117);
    body.sheet(seats.slice(0,crease+1),front);
    body.sheet(seats.slice(crease),front);
    const blade = [[-1.24,15],[-1.24,1.8],[-.77,1],[.77,1],[1.24,1.8],[1.24,15]];
    for (let i=0;i<21;i++) {
      const centre=sign*(6.1+5.4*i);
      for (const plane of [[87,117],[117,135]]) {
        body.ribbon(plane.map(y=>blade.map(([z,d])=>
          [face(centre,y)+d,y,centre+z])),1,25);
      }
    }
    // A thin gasket and convex lens within the pressed seat.
    const lens = [[22.4,26],[22,18.4],[21,17.3],[20.3,17.5],[19.9,18.3],
      [19.3,18.1],[18,17.2],[15,16.2],[10,15.1],[5,14.45],[2,14.24]];
    const bowl=Array.from({length:49},(_,i)=>{
      const t=i*Math.PI/24;
      return lens.map(([r,x])=>[x,110.9+r*Math.sin(t),sign*(145+r*Math.cos(t))]);
    });
    body.ribbon(bowl,-sign,32);
    const cap=[[14.2,110.9,sign*145],...bowl.map(row=>row.at(-1))];
    const normals=cap.map(()=>front);
    const fan=Array.from({length:48},(_,i)=>[0,i+1,i+2]).flat();
    body.add(cap,normals,body.facing(cap,normals,fan),true);
    // Both vents below the grille share one pressed apron and moulding.
    const apron = [[68,0],[70.5,0],[71.7,0],[72.8,3.8],[82,3.8],[83.1,0],[85,0],[87,2]];
    body.ribbon(apron.map(([y,recess])=>
      [0,6.6,7.8,19,32,45,57,63,64.4,78,94,110,126,140,154,162,165].map(z=>{
        const x=21+.00015*z*z+.1*(80-y);
        return [x+(z>7 && z<64 ? recess : 0)+(z>162?6:0),y,sign*z];
      })),sign,28);
    const strip=[0,12,24,36,48,60,72,84,96,108,119,124,125];
    body.ribbon(strip.map(z=>[[1.3,8],[1.3,1],[.85,0],[-.85,0],[-1.3,1],[-1.3,8]]
      .map(([h,d])=>[19+.00015*z*z+d+Math.max(0,z-123)*1.6,77.4+h,sign*z])),sign,30);
  }
  const spine = [[-3.2,16],[-3.2,1.2],[-2.2,.3],[0,0],[2.2,.3],[3.2,1.2],[3.2,16]];
  for (const plane of [[87,117],[117,132]]) {
    // Sink the foot into the rolled lower rail rather than piercing its face.
    body.ribbon(plane.map(y=>spine.map(([z,d])=>[face(z,y)+d+(y===87 ? .8 : 0),y,z])),1,28);
  }
  const badge = [[0,118],[13,126],[13,132],[-13,132],[-13,126],[0,118]];
  const crest = (z,y,d) => [face(z,y)+d,y,z];
  const ring = (scale,d) => badge.map(([z,y])=>crest(z*scale,126+(y-126)*scale,d));
  body.sheet([ring(1,5),ring(1,.35),ring(.92,-.3),ring(.75,-.3),ring(.72,.05)],front);
  body.sheet([[119,1],[126,11],[131,11]].map(([y,w])=>[crest(-w,y,.12),crest(w,y,.12)]),front);
}

// One continuous skin from the rolled lip to the cowl. Each row crosses
// the V and both sides of the raised pressing, without an overlapping patch.
function bonnetPressing(body) {
  const nose = z => 19.6+.00028*z*z;
  const height = (x,z) => {
    const d = Math.max(0,x-nose(z));
    const crown = .00009+.000355*(1-Math.exp(-d/40));
    return 146.95+15*(1-Math.exp(-d/25))+.091*d-crown*z*z;
  };
  body.cutVolume(([x])=>265-x, ([,y])=>y-138, ([,,z])=>147-z, ([,,z])=>147+z);
  // Match the remaining wings and the cut edge at the cowl.
  for (const i of new Set(body.index)) {
    const [x,y,z] = body.at(i);
    if (x>265.02 || y<138) continue;
    const t = Math.max(0,Math.min(1,(y-138)/6,(174-Math.abs(z))/25));
    if (!t) continue;
    body.position[3*i+1] += (height(x,z)-y)*t;
    const n = body.normal.slice(i*3,i*3+3);
    if (n[1]<.5) continue;
    const target = [(height(x-1,z)-height(x+1,z))/2,1,(height(x,z-1)-height(x,z+1))/2];
    const normal = n.map((v,k)=>v+t*(target[k]-v)), length = Math.hypot(...normal);
    body.normal.splice(3*i,3,...normal.map(v=>v/length));
  }
  const stations = [[-16,0],[-13,0],[-8,0],[-3,0],[-1,.05],[1,.7],[3,1.65],
    [6,2],[12,2],[21,2],[34,2],[53,2],[76,2],[101,2],[126,2],[148,1.85],
    [165,1.45],[178,.85],[187,.3],[191,0],[206,0],[229,0]];
  for (const sign of [-1,1]) {
    const rows = stations.map(([d,lift])=>{
      const t=Math.max(0,Math.min(1,d/191)), width=34+34*t;
      const point=(z,relief=0)=>{
        const start=36+Math.min(z,34)*.34;
        const x=d<0 ? start+(start-nose(z))*d/16 : start+(227-start)*t+Math.max(0,d-191);
        return [x,height(x,z)+relief,sign*z];
      };
      return [0,.2,.4,.6,.8].map(f=>point(width*f,lift)).concat([
        point(width-4,lift),point(width-2,lift*.92),point(width,lift*.48),
        point(width+2,lift*.06),point(width+4),point(width+10),
        ...[84,98,112,126,138,144,147].map(z=>point(z))]);
    });
    body.sheet(rows,[0,1,0]);
    body.ribbon(rows[0].map(([x,y,z])=>[[x+6,137],[x,138.6],[x-.6,139.6],
      [x-.7,y-1.6],[x-.5,y-.5],[x,y]].map(([u,h])=>[u,h,z])), -sign,30);
    const side=rows.map(row=>row.at(-1));
    body.sheet([side,side.map(([x,y,z])=>[x,y-6,z+3*sign])],[0,1,sign]);
  }
}

// The rear screen and the boot lid used different sections at x=821.
// Carry one falling tangent from the foot of the screen to the lid.
function deckJoin(body) {
  const joins = new Map([[821, new Set()], [831, new Set()]]);
  for (const i of new Set(body.index)) {
    const [x,y,z]=body.at(i);
    if (x<780 || x>831.01 || y<166 || Math.abs(z)>162) continue;
    const t=Math.min(1,(x-780)/25,(162-Math.abs(z))/20,(y-166)/4);
    const slope=.068+.0000009*z*z;
    const height=177-.00023*z*z+(831-x)*slope;
    if (Math.abs(height-y)>4) continue;
    body.position[i*3+1]+=t*(height-y);
    const n=body.normal.slice(3*i,3*i+3);
    if (n[1]<.65) continue;
    if (Math.abs(x-Math.round(x))<.01) joins.get(Math.round(x))?.add(i);
    const a=n.map((v,k)=>v+t*([slope,1,.00046*z][k]-v));
    const length=Math.hypot(...a);
    body.normal.splice(3*i,3,...a.map(v=>v/length));
  }
  // The scanned strip has fewer vertices than either neighbour. Split
  // each long edge at the opposite panel's samples so the two chords
  // coincide even where the deck curves away from the centre.
  for (const edge of joins.values()) stitchEdge(body,edge,(_x,_y,z)=>z);
}

// Fit these parts after the cabin cut, which would remove the blades and badge.
export function volgaCabinTrim(body) {
  deckJoin(body);
  bonnetPressing(body);
  // Park the blades along the curvature of the new lower glass edge.
  for (const start of [-124,-5]) {
    const blade = z => [280+0.00136*z*z,193-0.000133*z*z,z];
    const path = Array.from({length:13},(_,i)=>blade(start+9*i));
    body.rail(path,[-1,1,0],2.4,1.3);
    const z = start+91;
    body.rail([[270+0.001*z*z,177-0.0005*z*z,z],[276+0.001*z*z,188-0.0005*z*z,z],blade(start+54)],[-1,1,0],2.3,1.2);
  }
  for (const sign of [-1,1]) {
    const p = (u,h,lift) => [696+u-0.84*h,214+h,sign*(151-0.264*h-0.045*u+lift)];
    const out = [0,0,sign];
    const border = [[-15,-22],[13,-22],[15,-21],[15,21],[14,22],[-13,22],[-15,21],[-15,-21],[-15,-22]];
    body.sheet([[1,-3],[1,1],[0.95,2.6],[0.82,2.6],[0.77,1.3]]
      .map(([s,d])=>border.map(([u,h])=>p(u*s,h*s,d))),out);
    body.sheet([-20,-10,0,10,20].map(h=>[-13,13].map(u=>p(u,h,1))),out);
    for (const h of [-14,-8,-2,4,10,16]) {
      body.sheet([[h-3,1],[h-2.5,2.3],[h+2.5,1.2]].map(([v,d])=>[-12,12].map(u=>p(u,v,d))),out);
    }
    // Circular insert in the slanted louvres, independent of their rake.
    const disc = (r,d) => Array.from({length:25},(_,k)=>{
      const t=k*Math.PI/12, h=r*Math.sin(t);
      return p(r*Math.cos(t)+0.84*h,h,d);
    });
    body.sheet([disc(5.8,1),disc(5.8,3),disc(5,4),disc(3.9,4),disc(3.7,4.6),disc(0.01,5.6)],out);
  }
}

// The scan and the replaced panels sometimes have different numbers of
// points on a shared edge. After tapering, put intermediate points back
// on the long edge to keep the front and rear wings closed in oblique views.
function registerWingEdges(body,vertices,original) {
  const seams = [
    [[39,118.4],[119.9,111.4]], [[66,88.8],[66,112.1]],
    [[831,104.8],[831,129.8]], [[866,88],[866,97]], [[866,97],[866,115]],
  ];
  for (const sign of [-1,1]) {
    const side = [...vertices].filter(i=>body.position[3*i+2]*sign>170);
    for (const [[x,y],[u,v]] of seams) {
      const endpoint=(a,b)=>side.find(i=>Math.hypot(original[3*i]-a,original[3*i+1]-b)<.2);
      const start=endpoint(x,y), end=endpoint(u,v);
      if (start==null || end==null) continue;
      const [a,b]=original.slice(3*start,3*start+2), [c,d]=original.slice(3*end,3*end+2);
      const from=body.at(start), to=body.at(end);
      for (const i of side) {
        const [px,py]=original.slice(3*i,3*i+2);
        const t=((px-a)*(c-a)+(py-b)*(d-b))/((c-a)**2+(d-b)**2);
        if (t>0 && t<1 && Math.hypot(px-a-t*(c-a),py-b-t*(d-b))<.04)
          for (let k=0;k<3;k++) body.position[3*i+k]=from[k]+(to[k]-from[k])*t;
      }
    }
  }
}

// Plan stations from the centre of the nose. On the drawing the leading
// edge recedes 6 px in the first 60 and another 10 by the bonnet seam.
export const noseSweep = z => .094*z + .00011*z*z;

function shapeNose(body) {
  // Carry the V through the whole assembly, including the returns under
  // the headlights. Fade into the original wing ahead of the wheel lip.
  const ease = t => t<=0 ? 0 : t>=1 ? 1 : t*t*(3-2*t);
  const offset = (x,y,z) => {
    const w=Math.abs(z);
    const reach=66+65*ease((y-70)/70);
    const blend=ease((reach-x)/(reach-32));
    return [(noseSweep(w)-.00016*w*w)*blend,4*blend];
  };
  for (const i of new Set(body.index)) {
    const [x,y,z]=body.at(i);
    if (x>=131 || y<25) continue;
    if (x<22 && y<51 && Math.abs(z)<60) {
      // The number plate hangs vertically under the centre of the bumper.
      body.position[3*i+1]+=4;
      continue;
    }
    const [dx,dy]=offset(x,y,z);
    if (!dx && !dy) continue;
    // Transform the original surface normal by the inverse transpose.
    const [a,b,c]=body.normal.slice(3*i,3*i+3);
    const diff=(p,q)=>p.map((v,j)=>(v-q[j])/2);
    const [ux,vx]=diff(offset(x+1,y,z),offset(x-1,y,z));
    const [uy,vy]=diff(offset(x,y+1,z),offset(x,y-1,z));
    const [uz]=diff(offset(x,y,z+1),offset(x,y,z-1));
    const det=(1+ux)*(1+vy)-uy*vx;
    const nx=((1+vy)*a-vx*b)/det, ny=((1+ux)*b-uy*a)/det, nz=c-uz*nx;
    const len=Math.hypot(nx,ny,nz);
    body.normal.splice(3*i,3,nx/len,ny/len,nz/len);
    body.position[3*i]+=dx;
    body.position[3*i+1]+=dy;
  }
}

// Sweep a rolled chrome section round a tangent arc at each corner.
// The back follows the bow of the lid. Both ends turn onto the wing
// and close with a rounded tip before the wheel opening.
function bumper(body, rear) {
  const sweep = rear ? z=>.000323*z*z : noseSweep;
  const start = 158, halfWidth = rear ? 186.5 : 191;
  const height = rear ? 69.5 : 63;
  const angle = Math.atan((sweep(start+1)-sweep(start-1))/2);
  const radius = (halfWidth-start)/(1-Math.sin(angle));
  const turn = sweep(start)+radius*Math.cos(angle);
  const section = [[26,-6],[19,-9],[12,-10],[7,-9.6],[3,-8],[1,-5],[0,-1],
    [0,1],[1,5],[3,7.5],[7,9.5],[12,10],[19,10],[26,8],[26,-6]];
  for (const sign of [-1,1]) {
    const row = (d,z,a,scale=1) => section.map(([depth,h])=>{
      const inset=(13+(depth-13)*scale)*(1-.24*Math.sin(a));
      const x=d+inset*Math.cos(a);
      const rise=1.35*(z/halfWidth)**2;
      return [rear ? 1000-x : x,height+rise+scale*h,sign*(z-inset*Math.sin(a))];
    });
    const rows = [0,20,40,60,80,100,120,136,146,start].map(z=>row(sweep(z),z,angle*z/start));
    for (let j=1;j<=10;j++) {
      const a=angle+(Math.PI/2-angle)*j/10;
      rows.push(row(turn-radius*Math.cos(a),halfWidth-radius*(1-Math.sin(a)),a));
    }
    const end=rear ? 102 : 74, length=rear ? 19 : 14;
    for (let j=0;j<=6;j++) {
      const t=j*1.52/6;
      rows.push(row(end-length*(1-Math.sin(t)),halfWidth,Math.PI/2,Math.cos(t)));
    }
    body.ribbon(rows,rear ? sign : -sign,38);
    const tip=rows.at(-1), normal=tip.map(()=>[rear ? -1 : 1,0,0]);
    const fan=tip.slice(2,-1).flatMap((_,k)=>[0,k+1,k+2]);
    body.add(tip,normal,body.facing(tip,normal,fan),true);
  }
}

// Split both banks at the union of their stations. Matching just the two
// endpoints of a long edge leaves a slit when the wing turns away from it.
function stitchEdge(body, vertices, station) {
  const along=new Map(), samples=new Map();
  for (const i of vertices) {
    const u=station(...body.at(i));
    if (u==null) continue;
    const k=Math.round(u*1000);
    along.set(i,k);
    samples.set(k,i);
  }
  if (samples.size<3) return;
  const knots=[...samples.keys()].sort((a,b)=>a-b);
  const split=[];
  body.filter((a,b,c,t)=>{
    const tri=body.index.slice(3*t,3*t+3);
    const j=tri.findIndex((i,k)=>along.has(i) && along.has(tri[(k+1)%3]));
    if (j<0) return true;
    const start=tri[j], end=tri[(j+1)%3], tip=tri[(j+2)%3];
    const u=along.get(start), v=along.get(end);
    const inside=knots.filter(k=>k>Math.min(u,v) && k<Math.max(u,v));
    if (!inside.length) return true;
    let prev=start;
    for (const k of u<v ? inside : inside.reverse()) {
      const i=samples.get(k);
      split.push(prev,i,tip);
      prev=i;
    }
    split.push(prev,end,tip);
    return false;
  });
  body.index.push(...split);
}

// Amber side repeater in a small rolled bezel. The base follows the slope
// of the blue band. Keep the centre and radii in sync with classicLiveries.
function sideRepeater(body,sign) {
  const ring=(r,d)=>Array.from({length:25},(_,j)=>{
    const t=j*Math.PI/12, v=r*Math.sin(t);
    return [62+r*Math.cos(t),132.8+v,sign*(181.25-.27*v+d)];
  });
  const inner=ring(1.7,4.05);
  body.sheet([ring(5.2,-1.3),ring(5.2,1.1),ring(4.8,1.85),ring(4.1,1.9),
    ring(3.9,2.7),ring(3.2,3.55),inner],[0,0,sign]);
  const cap=[[62,132.8,sign*185.45],...inner], normals=cap.map(()=>[0,.27,sign]);
  const fan=Array.from({length:24},(_,j)=>[0,j+1,j+2]).flat();
  body.add(cap,normals,body.facing(cap,normals,fan),true);
}

export const wingCut = y=>64+.25*(y-68);

// Replace the dented corners of the scan, including the old side marker.
// One pressing turns from under the rolled headlight rim onto the flank,
// then over the shoulder to the edge of the bonnet. The diagonal join
// clears the arch even at the bottom of the indicator.
function frontWings(body) {
  const cut = wingCut;
  const mix = (a,b,t)=>a+(b-a)*t;
  // [height, depth under the bezel, half-width at the flank, join height]
  const sections = [
    [68,41.6,171],[78,38,178],[88,37.5,183.5],[95,36,185.3],
    [110,31.8,186.8],[121,28.6,187.3],[131,32,183],[140,35,180,142],
    [144,36.7,177.8,152.6],[147,37.7,174,157.3],
  ];
  for (const sign of [-1,1]) {
    body.cutVolume(([x,y])=>cut(y)-x,([,y])=>y-68,([,,z])=>sign*z-147);
    const old=new Set(body.index);
    const edge=[...old].map(i=>body.at(i)).filter(([x,y,z])=>
      Math.abs(sign*z-147)<.015 && x>=37.6 && x<=cut(y)+.02 && y>147)
      .sort((a,b)=>a[0]-b[0]).filter((p,i,list)=>!i || p[0]-list[i-1][0]>.01);
    // Two straight faces and the same small radius all the way up the
    // corner. Keep corresponding points on the arc above one another.
    const rows=sections.map(([y,x,w,h=y])=>{
      const end=cut(h), radius=5, front=w-.07*(end-x)-radius;
      const bend=x+.115*(front-147);
      // Stop inside the rim instead of passing through the lens bowl.
      const lip = Math.max(147,171-Math.max(.41*(y-121),.22*(121-y)));
      const from = y>=95 && y<=131 ? lip : y===140 ? 156 : 147;
      const face=[0,.5].map(t=>[mix(x+.115*(from-147),bend,t),y,sign*mix(from,front,t)]);
      const arc=Array.from({length:7},(_,i)=>{
        const a=i*Math.PI/12;
        return [bend+radius*(1-Math.cos(a)),y,sign*(front+radius*Math.sin(a))];
      });
      const side=[.12,.34,.56,.78,1].map(t=>
        [mix(bend+radius,end,t),mix(y,h,t),sign*mix(front+radius,w,t)]);
      return [...face,...arc,...side];
    });
    const first=body.position.length/3, fold=sections.findIndex(([y])=>y===121);
    body.sheet(rows.slice(0,fold+1),[-1,0,sign]);
    body.sheet(rows.slice(fold),[-1,.3,sign]);
    // Run the top back to the existing edge of the bonnet. The last row
    // follows the bonnet's own stations, independent of the corner radius.
    const top=rows.at(-1), bridge=[];
    let a=0, b=0;
    while(a<top.length-1 || b<edge.length-1) {
      const t=top[a], e=edge[b];
      if (b===edge.length-1 || (a<top.length-1 && top[a+1][0]<edge[b+1][0]))
        bridge.push(t,e,top[++a]);
      else bridge.push(t,e,edge[++b]);
    }
    const normals=bridge.map(()=>[-.12,1,sign*.15]);
    const triangles=bridge.map((_,k)=>k);
    body.add(bridge,normals,body.facing(bridge,normals,triangles));
    rows.push(edge);
    // Fit the scan's differently spaced vertices to the two new borders.
    const side=rows.map(r=>r.at(-1));
    for (const i of old) {
      const [x,y,z]=body.at(i);
      if (sign*z<146.99 || (sign*z<=150.01 && y>147 && y<157) || y<67.99 || x>cut(y)+.02) continue;
      const join=Math.abs(x-cut(y))<.02;
      if (!join && Math.abs(y-68)>.01) continue;
      const line=join ? side : rows[0], k=join ? 1 : 0, v=join ? y : x;
      const j=line.findIndex(p=>p[k]>=v);
      if (j<1) continue;
      const a=line[j-1], b=line[j];
      body.position[3*i+2]=mix(a[2],b[2],(v-a[k])/(b[k]-a[k]));
    }
    // Both sides of the diagonal cut share the same tangent field. Keep
    // the crease at lamp height and the separate return of the wheel lip.
    const ramp=t=>Math.max(0,Math.min(1,t));
    for (let i=first;i<body.position.length/3;i++) old.add(i);
    for (const i of old) {
      const [x,y,z]=body.at(i), w=sign*z, d=x-cut(y);
      if (w<147 || y<68 || y>161 || d>55) continue;
      if (i>=first && y<=147 && x<46) {
        const [h,u,width,h2=h]=sections.find(r=>Math.abs(r[0]-y)<.001) ?? [];
        if (h!=null) {
          const start=width-.07*(cut(h2)-u)-5;
          const angle=Math.asin(ramp((w-start)/5));
          const nx=-Math.cos(angle)-.07, nz=Math.sin(angle)+.115;
          const ny=(y>=121 ? .32 : -.28)*Math.cos(angle)+(y>=121 ? .26 : -.08)*Math.sin(angle);
          const length=Math.hypot(nx,ny,nz);
          body.normal.splice(3*i,3,nx/length,ny/length,sign*nz/length);
        }
        continue;
      }
      const n=body.normal.slice(3*i,3*i+3);
      if (n[2]*sign<.42 && y<145) continue;
      const weight=ramp((55-d)/40);
      const crown=ramp((y-145)/13)*ramp((182-w)/13);
      const slope=mix(.0039*(y-77)-.20*ramp((108-y)/16),.26,ramp((y-117)/7));
      const target=[-.02-.05*ramp((86-x)/38)-.06*crown,mix(slope,1,crown),sign*(1-.88*crown)];
      const normal=n.map((v,k)=>mix(v,target[k],weight));
      const len=Math.hypot(...normal);
      body.normal.splice(3*i,3,...normal.map(v=>v/len));
    }
    stitchEdge(body,old,(x,y,z)=>(sign*z>151 || (sign*z>=147 && y>159)) && y>=68 && Math.abs(x-cut(y))<.001 ? y : null);
    // The scan has a T-junction from the former side marker to the arch.
    const joint=[...old].find(i=>{
      const [x,y,z]=body.at(i);
      return sign*z>180 && Math.abs(x-cut(y))<.001 && Math.abs(y-118.6)<.2;
    });
    if (joint!=null) {
      const [u,v]=body.at(joint);
      stitchEdge(body,old,(x,y,z)=>sign*z>183 && x>=u-.01 && x<120 &&
        Math.abs(y-v-(111.4-v)*(x-u)/(119.9-u))<.04 ? x : null);
    }
    sideRepeater(body,sign);
  }
}

// The widest part of the wing is at lamp height. Carry the taper into
// the wheel returns and mud flaps, but leave the separate bumpers proud.
export function volgaFlanks(body) {
  const ramp = v => Math.min(1,Math.max(0,v));
  const shift = (x,y,z) => {
    const side = ramp((Math.abs(z)-120)/57);
    const tail = ramp((955-x)/115);
    const nose = ramp((180-x)/110);
    const shoulder = Math.max(0,1-((y-109)/42)**2)*ramp((130-y)/15);
    const tuck = Math.min(15,Math.max(0,108-y)*0.20);
    return Math.sign(z)*side*tail*(shoulder*(1+4*nose)-tuck);
  };
  body.dropPieces(({low,high})=>low[2]<-175 && high[2]>175 && high[1]<95 &&
    ((low[0]<10 && high[0]<80) || (low[0]>880 && high[0]>995)));
  const wings = new Set();
  for (const {low,high,triangles} of body.pieces()) {
    if (low[1]>=151 || (low[2]<-175 && high[2]>175 && high[1]<95)) continue;
    const vertices = new Set([...triangles].flatMap(t=>body.index.slice(3*t,3*t+3)));
    for (const i of vertices) {
      const [x,y,z]=body.at(i), d=shift(x,y,z);
      const [a,b,c]=body.normal.slice(3*i,3*i+3);
      if (!d && triangles.size<2000) continue;
      const nz=c/(1+(shift(x,y,z+1)-shift(x,y,z-1))/2);
      let nx=a-nz*(shift(x+1,y,z)-shift(x-1,y,z))/2;
      let ny=b-nz*(shift(x,y+1,z)-shift(x,y-1,z))/2;
      // Match the broad lower panels to the arch crowns. Leave the lip,
      // handles, waist fold and lower sill with their own sharp normals.
      if (triangles.size>2000 && x>44 && x<960 && Math.abs(z)>162 &&
          c*Math.sign(z)>.6 && y>34 && y<126) {
        const weight=ramp((y-34)/10)*ramp((126-y)/5)*ramp((x-44)/20)*ramp((960-x)/26);
        const dx=.00004*(x-486)+.00026*Math.max(0,x-805);
        const dy=Math.min(.052,.0039*(y-77))-.2*ramp((108-y)/16);
        nx+=(dx*Math.abs(nz)-nx)*weight;
        ny+=(dy*Math.abs(nz)-ny)*weight;
      }
      const len=Math.hypot(nx,ny,nz)||1;
      body.normal.splice(3*i,3,nx/len,ny/len,nz/len);
      body.position[3*i+2]+=d;
    }
    if (triangles.size>2000) for (const i of vertices) wings.add(i);
  }
  // Drawing dimensions in millimetres. Mounts describe the outer face,
  // while track is measured between the tyre centre planes.
  const wheels=body.wheels();
  body.glb.json.scenes[0].extras.wheelMounts.forEach((mount,i)=>{
    const {x,face,width,r}=wheels[i];
    const halfTrack=(x<500?1476:1420)*500/4730;
    mount.face += (Math.sign(face)*(halfTrack+width/2)-face)*mount.r/r;
  });
  // Fit to the finished wings so the shoulder taper cannot skew the lenses.
  const trimStart=body.index.length;
  grille(body);
  const original=body.position.slice();
  shapeNose(body);
  registerWingEdges(body,wings,original);
  const trim=body.index.splice(trimStart);
  frontWings(body);
  body.index.push(...trim);
  bumper(body,false);
  bumper(body,true);
}

export function volgaTrim(body) {
  prepareGrille(body);
  // Keep the sirens at their original spacing. Bring the rack feet
  // in to meet the rounded shoulders of the narrower roof.
  body.dropPieces(({low,high})=>low[0]>245 && high[0]<285 && low[1]>160 && high[1]<190 &&
    Math.max(Math.abs(low[2]),Math.abs(high[2]))<130);
  for (const {low,high,triangles} of body.pieces()) {
    const rack = low[0]>390 && high[0]<460 && low[1]>245;
    if (!rack) continue;
    const vertices = new Set([...triangles].flatMap(t=>body.index.slice(3*t,3*t+3)));
    for (const i of vertices) {
      body.position[3*i+1] += 6;
      const z = body.position[3*i+2];
      body.position[3*i+2] -= Math.sign(z)*Math.max(0,Math.abs(z)-125)*0.46;
    }
  }
  // Remove the flat scan plaque and its protruding tab.
  body.dropPieces(({low,high})=>low[0]>674 && high[0]<750 && low[1]>183 && high[1]<228 &&
    Math.min(Math.abs(low[2]),Math.abs(high[2]))>143);
}
