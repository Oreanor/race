// The generated wells on these cars contain long slivers across the
// opening, with no continuous return under the lip. Cut the whole upper
// return out to a clean ellipse and form the wing and the liner together.
export function wheelLips(body, name) {
  const volga = name === 'gaz-24-militia';
  const audi = name==='audi-quattro-87', datsun = name==='datsun-280zx-turbo';
  const diaboro = name==='ferrari-diaboro';
  if (!volga && !audi && !datsun && !diaboro && name !== 'lada-niva') return;
  if (audi) audiValance(body);
  if (volga) {
    // The scan's flaps are separate plates set behind the arch openings.
    body.dropPieces(({low,high}) => low[1]<3 && high[1]<58 &&
      ((low[0]>240 && high[0]<270) || (low[0]>840 && high[0]<860)));
  }
  for (const w of body.wheels()) {
    const rear = w.x > 500, sign = Math.sign(w.face);
    if (diaboro && rear) continue;
    const [dx, rx, ry, rise, width] = diaboro ? [0,89,96,-16,4] : audi ? [0,82,80,rear?9:-18,6]
      : datsun ? [0,82,rear?81:79,-17,9] : volga
      ? [0, 81, 73, 16, 5]
      : rear ? [6, 112, 128, 52, 13] : [0, 113, 124, 52, 13];
    const x = w.x + dx;
    // The points on the fender follow the crown of the stamping, independent
    // of the depth of the inner liner. The Niva has a flared lip.
    const flank = (x, y) => diaboro ? 214-0.0007*(x-286)**2-0.00056*(y-147)**2 : audi
      ? (rear ? 197.5-0.085*Math.max(0,x-817) : 201-0.00052*(x-265)**2-0.018*(y-62))
      : datsun ? 182-0.0015*(y-98)**2-0.00053*Math.max(0,218-x,x-716)**2 : volga
      ? 189 - 0.00195 * (y - 77) ** 2 - 0.000024 * (x - 463) ** 2
        - 0.00015 * Math.max(0, x - 785) ** 2 - 0.012 * Math.max(0, 76-y) ** 2 * Math.max(0, Math.min(1, (x-782)/45))
      : 220 - 0.0014 * (y - 131) ** 2 - 0.00007 * (x - 488) ** 2
        - 0.0006 * (Math.max(0, 160 - x, x - 755)) ** 2;
    const steps = 42, inner = datsun ? 138 : diaboro ? 141 : Math.abs(w.face) - w.width - 11;
    const angles = Array.from({ length: steps + 1 }, (_, j) => j * Math.PI / steps);
    if (volga && !rear) {
      volgaFrontArch(body, w, angles, flank);
      continue;
    }
    body.cutVolume(([,y]) => y - w.y - rise, ([,,z]) => sign * z - inner,
      ...angles.map(a => ([u,v]) => rx + width - (u - x) * Math.cos(a) - (v - w.y) * Math.sin(a) * (rx + width) / (ry + width)));
    // Tuck the old flare into the new shoulder, including where the
    // coarsely sampled triangles previously peaked above each wheel.
    for (const i of new Set(body.index)) {
      const [u,v,z] = body.at(i);
      if (v < w.y + rise - 5 || z * sign < inner) continue;
      const d = (Math.hypot((u-x)/rx, (v-w.y)/ry) - 1) * rx;
      if (d < width - 5 || d > width + 23) continue;
      const weight = Math.max(0, Math.min(1, (width + 23 - d) / 14));
      const target = flank(u,v);
      if (Math.abs(sign * z - target) < (volga ? 6 : audi ? 9 : 17)) {
        body.position[i*3+2] += (target * sign - z) * weight;
        const n = body.normal.slice(i*3,i*3+3);
        if (sign*n[2] > 0.50 && v < (volga ? 117 : 179)) {
          const a = [(flank(u-1,v)-flank(u+1,v))/2, (flank(u,v-1)-flank(u,v+1))/2, sign];
          const smooth = n.map((q,j) => q + weight*(a[j]-q)), length = Math.hypot(...smooth);
          body.normal.splice(i*3,3,...smooth.map(q => q/length));
        }
      }
    }
    const profile = diaboro ? [[-1,-4],[0,-1],[1,0],[3,0.2],[5,0],[8,-1],[11,-6]]
      : audi ? [[-1,-4],[0,-1],[1.5,0],[4,0],[7,0],[10,-0.3],[13,-4]]
      : datsun ? [[-1,4],[0,8],[1,10],[3,10],[4.5,9.3],[7,6],[10,2.4],[13,0],[17,-3]]
      : volga ? [[-1,-1],[0,0.2],[1,0.65],[3,0.55],[5,0.3],[8,-0.6],[11,-3]]
      : [[-2,-0.5],[0,5],[2,8],[4,9],[7,8],[11,4],[15,1],[18,-0.5],[22,-4]];
    const rows = angles.map(a => {
      const point = (r, lift) => {
        const from = Math.asin((rise - 3) / (ry + r)), phi = from + (1 - 2 * from / Math.PI) * a;
        const u = x + (rx + r) * Math.cos(phi), v = w.y + (ry + r) * Math.sin(phi);
        const blend = audi || diaboro ? 1 : Math.min(1, Math.sin(a) * 4);
        return [u, v, sign * (flank(u, v) + lift * blend - (1 - blend) * (volga ? 5 : 10))];
      };
      const lip = profile.map(([r,d]) => point(r,d));
      const deep = point(volga && rear ? 4 : 1, 0);
      deep[2] = sign * (inner - 2);
      return [deep, ...lip];
    });
    body.ribbon(rows, sign, 34);
    if (volga) volgaMudFlap(body, rows, sign);
  }
}

// Continue the last segment of the opening all the way down. The upper
// edge overlaps the return slightly, behind the rolled edge of the wing.
function volgaMudFlap(body, rows, sign) {
  const [x,y] = rows[0][1], [u,v] = rows[1][1];
  const rake = (x-u)/(v-y);
  const outer = Math.abs(rows[0][3][2])-1;
  const section = h => {
    const front = x+(y-h)*rake;
    return [[front,131],[front,outer],[front+3.4,outer],[front+3.4,131]]
      .map(([a,z]) => [a,h,sign*z]);
  };
  const top = section(y+1), bottom = section(0);
  const normals = [[-1,0,0],[0,0,sign],[1,0,0],[0,0,-sign]];
  normals.forEach((normal,i) => {
    const j = (i+1)%4;
    body.sheet([[top[i],top[j]],[bottom[i],bottom[j]]],normal);
  });
  body.sheet([[bottom[0],bottom[1]],[bottom[3],bottom[2]]],[0,-1,0]);
}

// The scan has a second, folded skin well behind the tyre. Remove it
// through to the axle tunnel and rebuild the return up to the painted lip.
function volgaFrontArch(body, wheel, angles, flank) {
  const { x, y, r, face } = wheel, sign = Math.sign(face);
  const wall = 106;
  body.cutVolume(([,,z]) => sign*z - 85, ([u]) => u-66, ([u]) => 249-u,
    ...angles.map(a => ([u,v]) => 1 - (u-x-4)*Math.cos(a)/97 - (v-y)*Math.sin(a)/87));

  // Flatten the crown slightly and let the two feet run out towards
  // the bumper and the mud flap. Blend into the existing, wider stamping.
  const rows = angles.map(a => {
    const c = Math.cos(a), s = Math.sin(a);
    const foot = (1-s)**3;
    const u = x + c*(r+7 + (c>0 ? 13 : 7)*foot);
    const v = y + (r+7)*s*(1+0.17*c*c);
    // Stop the new metal just inside the cut boundary. At the front,
    // sweep the bottom edge back up into the bumper return.
    const span = 1 / Math.hypot(c/97,s/87) + 4*c;
    const overlap = Math.min(span-r-7, c<0 ? (u-66)/-c : (249-u)/c);
    const point = (d, lift) => {
      const px = u+d*c, py = v+d*s;
      const tuck = c<0 ? Math.max(0,53-py)*0.92 : 3*foot;
      return [px,py,sign*(flank(px,py)+lift-tuck)];
    };
    const inner = [u,v,sign*wall];
    const width = Math.max(3,overlap);
    return [inner, point(0,-2), point(0.55,-0.5), point(1.7,0.35),
      point(Math.min(4,width-0.5),0.35), point(width,0), point(width+4,-3)];
  });
  const start = body.position.length / 3;
  body.ribbon(rows,sign,36);
  // Continue the wing's normals across the buried outside edge. The
  // return under the lip keeps its own hard crease.
  for (let i=start; i<body.position.length/3; i++) {
    const [u,v] = body.at(i);
    const [nx,ny,nz] = body.normal.slice(i*3,i*3+3);
    if (nz*sign < 0.45 || v<54) continue;
    const weight = Math.min(1,Math.max(0,(Math.hypot(u-x,v-y)-r-10)/4));
    const a = nx + weight*((flank(u-1,v)-flank(u+1,v))/2-nx);
    const b = ny + weight*((flank(u,v-1)-flank(u,v+1))/2-ny);
    const c = nz + weight*(sign-nz), length = Math.hypot(a,b,c);
    body.normal.splice(i*3,3,a/length,b/length,c/length);
  }
  body.sheet(rows.map(([p]) => [p,[p[0],y-3,sign*wall]]),[0,0,sign]);
  volgaMudFlap(body, rows, sign);
}

// The slats either side of the plate were tilted and the old body
// protruded through the top and bottom edges of the trim.
function audiValance(body) {
  body.cutVolume(([x])=>x-961,([,y])=>y-100,([,y])=>132-y,
    ([,,z])=>z+118,([,,z])=>118-z);
  const front = [1,0,0];
  const strip = (a,b,profile)=>body.sheet(profile.map(([y,x])=>[[x,y,a],[x,y,b]]),front);
  strip(-119,119,[[99,981],[101,990],[102,991],[105,991],[106,989],[107,977],
    [128,977],[129,990],[131,990],[132.5,989],[134,982]]);
  strip(-55,55,[[105,976],[106,991]]);
  strip(-55,55,[[106,991],[128,991]]);
  strip(-55,55,[[128,991],[130,976]]);
  for (const sign of [-1,1]) {
    for (let i=0;i<6;i++) {
      const y=108+i*3.5;
      strip(54*sign,118*sign,[[y-1.6,977],[y-0.6,989],[y+0.5,989],[y+1.6,977]]);
    }
    for (const z of [55,117.7]) {
      body.sheet([106,129].map(y=>[[977,y,z*sign],[990,y,z*sign]]),[0,0,sign]);
    }
  }
}
