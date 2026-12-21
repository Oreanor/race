// The old single piece was a sawtooth surface of constant width. Follow the
// taper and transverse crown of the hatch, with a continuous backing below
// the slats, two narrow side rails and a return at each trailing edge.
export function supraHatch(body) {
  const removed = body.dropPieces(({ low, high }) => Math.abs(low[0] - 752) < 2 &&
    Math.abs(high[0] - 962) < 2 && low[2] < -108 && high[2] > 108);
  if (!removed) return;

  const start = 726, end = 962;
  const half = x => 108 + (x - start) * 0.057;
  const point = (x, z, lift) => [x, 215.7 - 0.2875 * (x - 788) - 0.00042 * z * z
    - 0.087 * Math.max(0, x - 915) + lift, z];
  const row = (x, lift, inset = 0) => Array.from({ length: 11 },
    (_, k) => point(x, (half(x) - inset) * (k / 5 - 1), lift));
  const stations = [start, 775, 830, 875, 915, 946, end];
  body.sheet(stations.map(x => row(x, 0)), [0, 1, 0]);
  // Return into the hatch below the last slat. At either rear quarter the
  // old scan ended short, leaving daylight between the louvres and the boot.
  const sill = (x,h) => row(end,0).map(([,y,z]) => [x,y+h,z]);
  body.sheet([row(end,0),sill(964,0.2),sill(968,-0.6),sill(971,-1.7),sill(972,-4.5)], [1,1,0]);
  for (const side of [-1, 1]) {
    const rail = stations.map(x => [[-1.6, -6], [-1.6, 2.4], [1.6, 2.4], [1.6, -6]]
      .map(([offset, h]) => point(x, (half(x) + offset) * side, h)));
    body.ribbon(rail, side);
  }
  for (let k = 0; k < 11; k++) {
    const x = start + 5 + k * 20.5;
    const foot = row(x, -0.5, 1), lip = row(x + 16, 5, 1), back = row(x + 16, 3.5, 1);
    body.sheet([foot, lip], [0, 1, 0]);
    body.sheet([lip, back], [1, 0, 0]);
    for (const i of [0, 10]) {
      const points = [foot[i], lip[i], back[i]], normals = points.map(() => [0, 0, Math.sign(i - 5)]);
      body.add(points, normals, body.facing(points, normals, [0, 1, 2]));
    }
  }
}
// The scan included the filler flap and keyhole on both rear quarters.
// Keep the left one. Continue the right wing between the arch and lamp
// with the taper measured above the side moulding and below the window.
export function supraQuarter(body) {
  const left = 845, right = 954, bottom = 85, top = 130;
  body.cutVolume(([x]) => x-left, ([x]) => right-x, ([,y]) => y-bottom,
    ([,y]) => top-y, ([,,z]) => -z-154);
  const rows = new Set([bottom, 92, 102, 114, 125, 126, top]);
  const depth = (x, y) => {
    const t = (x-left)/(right-left), h = (y-bottom)/(top-bottom);
    return 178 - 5*h - (12.6 + 2.4*h)*t;
  };
  // Straight boundary edges meet the existing skin even where a long
  // triangle spans several rows. Crown only the inside of the panel.
  for (const i of new Set(body.index)) {
    const [x,y,z] = body.at(i);
    if (z > -154 || x < left-0.02 || x > right+0.02 || y < bottom-0.02 || y > top+0.02) continue;
    body.position[3*i+2] = -depth(x,y);
    if (y > bottom && y < top) rows.add(y);
    const n = [depth(x,y)-depth(x+1,y), depth(x,y)-depth(x,y+1), -1];
    body.normal.splice(3*i, 3, ...n.map(v => v/Math.hypot(...n)));
  }
  body.sheet([...rows].sort((a,b) => a-b).map(y => [left,853,870,890,910,935,right].map(x => {
    const u = (x-left)/(right-left), v = (y-bottom)/(top-bottom);
    return [x,y,-depth(x,y)-18*u*(1-u)*v*(1-v)];
  })), [0,0,-1]);
}

// Keep the plate and hatch lock. Rebuild the rear band through both
// lamp pockets, with a matching turn around the corners of the bumper.
export function supraTail(body){
  const fittings=new Set(), held=[];
  for(const p of body.pieces())if(p.low[0]>970 && p.low[2]>-55 && p.high[2]<55)
    for(const t of p.triangles)fittings.add(t);
  body.filter((_a,_b,_c,t)=>{
    if(!fittings.has(t))return true;
    held.push(...body.index.slice(t*3,t*3+3));
    return false;
  });
  body.cutVolume(([x])=>x-952,([,y])=>y-37,([,y])=>153-y);
  // Carry the number plate forward onto the new bumper face.
  for(const i of new Set(held))if(body.at(i)[1]<70)body.position[3*i]+=14;
  body.index.push(...held);
  const stations=[
    [37,957,155],[44,975,161],[58,990,164],[64,994,165],[67,999,166],[70,1000,166],
    [75,1000,166],[78,999,166],[80,996,166],[80,974,165],[82,974,165],
    [87,975,165],[89,974,165],[91,973,164],[122,973,162],[124,971,161],
    [128,971,161],[130,971,160.4],[143,971,156],[153,970,149],
  ];
  for(const s of [-1,1]){
    const line=([y,x,w])=>{
      const r=Math.min(13,(x-952)*.55), flat=w-r;
      const row=[0,24,46,68,85,91,105,120,134,flat].map(z=>[x-2*(z/flat)**2,y,s*z]);
      for(let j=1;j<=7;j++){
        const a=j*Math.PI/14;
        row.push([x-2-r*(1-Math.cos(a)),y,s*(flat+r*Math.sin(a))]);
      }
      row.push([952,y,s*w],[951,y,s*(w-2)]);
      return row;
    };
    body.ribbon(stations.map(line),-s,32);
    const top=line(stations.at(-1));
    body.sheet([top,top.map(([x,y,z])=>[x-.3,y+1.6,z*.995])],[1,1,0]);
    const lamp=(r,d)=>[[93,92],[132,92],[134,94],[134,119],[132,121],[93,121],[91,119],[91,94],[93,92]].map(([u,v])=>{
      const z=112.5+(u-112.5)*r;
      return [973-.00009*z*z+d,106.5+(v-106.5)*r,s*z];
    });
    body.sheet([lamp(1.05,-2),lamp(1.05,3),lamp(1,4),lamp(.94,4),lamp(.91,3)], [1,0,0]);
    body.sheet([92,96,116,120].map(y=>[92.5,102,112,122,132.5].map(z=>[976-.00009*z*z,y,s*z])),[1,0,0]);
  }
}
