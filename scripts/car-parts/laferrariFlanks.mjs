// Sections through the flank. The return inside the intake, its upper
// blade and the sill all meet at the same two lines. Keep their normals
// separate so the highlight turns sharply at each lip.
// x, sill height / width, blade height / width, inside width, shoulder width.
const sections = [
  [340,98,204,104,200,195,140],
  [348,90,204,106,187,172,141],
  [366,74,203,110,169,154,146],
  [380,64,203,115,165,156,150],
  [415,46,202,120,171,161,161],
  [441,39,201,122,177,164,170],
  [470,36,201,123,181,166,178],
  [500,37,202,120,186,168,184],
  [540,41,203,113,192,168,189],
  [574,46,204,103,197,166,193],
  [607,54,205,89,202,153,196],
  [628,59,205,77,204,145,198],
  [648,64,205,64,205,144,199],
  [677,74,205,74,205,145,201],
  [702,84,205,84,205,145,202],
  [727,94,205,94,205,145,203],
];
const top = 124;
function sample(x) {
  const i = Math.max(1,sections.findIndex(row=>row[0]>=x));
  const a = sections[i-1], b = sections[i], span = b[0]-a[0], t = (x-a[0])/span;
  return a.map((v,k) => {
    const slope = j => {
      const l = sections[Math.max(0,j-1)], r = sections[Math.min(sections.length-1,j+1)];
      return (r[k]-l[k])/(r[0]-l[0]);
    };
    return v+(b[k]-v)*t*t*(3-2*t)+span*t*(1-t)*((1-t)*slope(i-1)-t*slope(i));
  });
}

function bands(x,side) {
  const [,low,width,high,blade,inside,shoulder] = sample(x);
  const mid = Math.max(0,high-low), fall = Math.min(1,mid/32);
  const start = Math.min(1, (x-340)/74), end = Math.min(1,(727-x)/45);
  const gap = Math.min(1, Math.abs(x-555)*1.6);
  const p = (h,d) => {
    const fade = Math.max(0,1-(x-340)/24);
    const front = 5*fade*Math.max(0,1-((h-41)/41)**2);
    const rear = Math.max(0,1-(727-x)/45)*Math.max(0,1-((h-40)/47)**2);
    return [x+front,h,side*(d-0.85*(1-gap)-3.4*rear)];
  };
  const toe = 195+5.4*Math.tanh((x-585)/70)-5*Math.max(0,1-(727-x)/66);
  const rim = p(low,width), lip = p(high,blade);
  const base = [
    p(4,135),p(4,toe-1),p(5,toe+4),p(7,toe+5.4),
  ];
  const wall = [base.at(-1),p(9,toe+3),p(12,toe+3.4),
    p(15,toe+5),p(20,toe+0.72*(width-toe)),p(0.61*low+9, width-0.8),rim];
  const trough = [
    rim,p(low-1.6*fall,width-4),p(low-1.3*fall,inside+(width-inside)*0.43),
    p(low+0.04*mid,inside+4),p(low+0.1*mid,inside+1),
    p(low+0.21*mid,inside),p(low+0.47*mid,inside+1.6),
    p(low+0.71*mid,inside+4),p(low+0.88*mid,inside+7),
    p(low+0.96*mid,inside+0.56*(blade-inside)),p(high-0.65*fall,blade-1.7),lip,
  ];
  const edge = x<=648 ? lip : rim;
  const panel = [edge];
  for (const t of [0.26,0.52,0.76,1]) {
    const crown = Math.min(1,(top-high)/20)*Math.min(start,end)*1.7;
    const blend = t+Math.max(0,1-(x-340)/40)*t*(1-t);
    panel.push(p(edge[1]+(top-edge[1])*t,(x<=648?blade:width)*(1-blend)+shoulder*blend+crown*4*t*(1-t)));
  }
  return [base,wall,trough,panel];
}

export function laferrariFlanks(body) {
  const xs = sections.flatMap(([x],i) => i===0 ? [x] :
    Array.from({length:3},(_,k)=>x-(x-sections[i-1][0])*(2-k)/3));
  xs.push(554.25,555,555.75);
  xs.sort((a,b)=>a-b);
  for (const side of [-1,1]) {
    body.cutVolume(([x])=>x-340,([x])=>727-x,([,y])=>top-y,([,,z])=>side*z-136);
    const rows = xs.map(x=>bands(x,side));
    // Fit the uncut shoulder to the section datums. Split normals at
    // the door shut line are retained.
    for (const i of new Set(body.index)) {
      const [x,y,z] = body.at(i);
      if (x<340 || x>727 || Math.abs(y-top)>0.025 || z*side<136) continue;
      const j = Math.max(1,xs.findIndex(v=>v>=x));
      const a = rows[j-1][3].at(-1), b = rows[j][3].at(-1);
      const target = a[2]+(b[2]-a[2])*(x-a[0])/(b[0]-a[0]);
      if (Math.abs(z-target)<7) body.position[3*i+2]=target;
    }
    const out = [0,0,side];
    body.ribbon(rows.map(row=>row[0]),-side,32);
    body.sheet(rows.map(row=>row[1]),out);
    const inlet = rows.filter((_,i)=>xs[i]<=648).map(row=>row[2]);
    // Close the throat behind the blade without blunting the trailing point.
    inlet.pop();
    const tip = bands(648,side)[1].at(-1);
    body.ribbon(inlet,-side,60);
    const points = [...inlet.at(-1),tip], ns = points.map(()=>[-1,0,0]);
    const tri = inlet.at(-1).slice(1).flatMap((_,i)=>[i,i+1,points.length-1]);
    body.add(points,ns,body.facing(points,ns,tri));
    const upper = rows.map(row=>row[3]);
    body.sheet(upper,out);
    // Return the shoulder behind the upper skin where the crease travels
    // under the mirror and the glazing changes the thickness of the door.
    body.sheet(upper.map(line=>{
      const [x,y,z] = line.at(-1);
      return [[x,y,z],[x,y+0.9,z-2*side],[x,y+1,z-6*side]];
    }),[0,1,0]);
    // Ends turn in towards the wheel wells.
    for (const j of [0,rows.length-1]) {
      const [,wall,,panel] = rows[j], line = [...wall,...panel.slice(j ? 1 : 0)];
      body.sheet(line.map(([x,y,z])=>[[x,y,z],[x,y,side*134]]),[j?1:-1,0,0]);
    }
  }
}
