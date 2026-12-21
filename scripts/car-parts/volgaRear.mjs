// The GAZ-24 has a vertical lamp on the end of each rear wing. Its lens and bezel
// fold together on the line of the chrome strip. See the matching masks in classicLiveries.ts.
// The original cut is made before the underside is removed. Use the cut's
// lower edge as the datum in both that build and the migration of older cars.
export function volgaRearBody(body, far) {
  volgaCorners(body, 101, far);
}

export function volgaCorners(body, bottom, far = false) {
  const offset = bottom - 97;
  body.cutVolume(([x]) => x - 831, ([,y]) => y - offset - 115);
  body.cutVolume(([x]) => x - 866, ([,y]) => y - offset - 92);

  const old = new Set(body.index);
  // A single continuous surface. Each row of the back ends at the folded
  // edge of a wing. Its last point starts the side, and the last row starts
  // the deck. There is no separate block for the light or a round tail cap.
  // [x at lamp datum, height, outer half-width, relief at the lamp]
  const profile = [
    [979,88,173,0], [980,94,174,0], [980.4,97,174.5,1.3], [981.2,101,175,2.1],
    [984,115,176,2.4], [985.7,124,176.8,2.7], [986,126,177,3.0],
    [985.3,128,176.6,2.9], [977.3,155,173,2.6], [976.6,157,172.5,1.8],
    [976,159,172,0.7], [974.6,161,171.5,0],
  ];
  const across = far ? [0,60,114,139] : [0,5,21,40,58,81,101,119,132,137,139];
  const stations = [831,849,866,885,905,925,942,955,963];
  const mix = (a,b,t) => a+(b-a)*t;
  for (const sign of [-1, 1]) {
    const point = (x,h,z) => [x, h + offset, sign * z];
    const back = profile.map(([x,h,w,lift]) => {
      const curve = Math.max(0, (h - 155) / 6);
      // The centre of the pressed lip stands about 30 mm aft of its ends.
      const row = across.map(z => point(x + 5.2 - 0.000323 * z*z, h - 0.00007 * z*z*curve, z));
      const roll = [
        [140, -1.6, 1.4], [141, -1.1 + lift, 1.5], [143, -0.5 + lift, 1.5],
        [152, -0.3 + lift, 1.7], [162, -0.6 + lift, 1.9],
        [w-6, -1.2 + lift, 2.2], [w-3, -2.0 + lift, 2.8],
        [w-1, -3.8 + lift, 3.6], [w, -6.5 + lift, 4.5],
      ];
      return [...row, ...roll.map(([z,d,drop]) => point(x + d, h - drop * curve, z))];
    });

    // Edge of the lid by the rear window. Blend the camber down to the
    // narrower, lower tail with a small channel along each shut line.
    const front = [
      ...across.map(z => [z, 177 - 0.00023*z*z]),
      [140,172.45],[141,172.4],[143,172.3],[152,171.5],[162,168.3],
      [169,165.4],[173,161.4],[176,157.5],[178.9,153.3],
    ];
    const lid = stations.map(x => front.map(([z,h], i) => {
      const [end, height, width] = back.at(-1)[i], t = (x - 831) / (end - 831);
      // About 76 mm of fall from this section to the lip. Start on
      // the same tangent as the deck under the glass in volgaTrim.
      const drop = t * (0.62 + 0.38*t*t);
      const groove = z === 140 ? 0.7 : 0;
      return point(x, mix(h, height-offset, drop) - groove * Math.min(1, 5*t), mix(z, width*sign, t));
    }));
    lid.push(back.at(-1));
    const flank = profile.map(([,h],j) => {
      const end = back[j].at(-1);
      const row = stations.map((x, i) => {
        const t = (x - 831) / (end[0] - 831);
        const delta = [1.5,1,0.55,0.4,0.2,0.1,0,0.15,3.4,3.7,4.1,4.7][j];
        const from = j < 8 ? h : [146,149,151,153.3][j-8];
        if (j === profile.length - 1) return lid[i].at(-1);
        return point(x, mix(from, end[1] - offset, t*t), mix(183.6-delta, end[2]*sign, t));
      });
      return [...row, end];
    });
    // Share positions but keep the horizontal fold sharp at the belt and
    // the facets of the two lenses. The deck has a shallow rolled lip.
    for (const [first,last] of [[0,6],[6,11]]) {
      body.sheet(back.slice(first,last+1), [1,0,sign]);
      body.sheet(flank.slice(Math.max(first,4),last+1), [0,0,sign]);
    }
    // Continue the rear panel behind the top roll of the bumper.
    body.sheet([back[0].map(([x,y,z])=>[x-3,y-12,z]),back[0]], [1,0,0]);
    body.sheet(flank.slice(0,5).map(row => row.slice(2)), [0,0,sign]);
    body.sheet(lid, [0,1,0]);
    // Register the cut edge to the new section. The remaining metal has a
    // different triangle spacing on each side, including at the wheel well.
    const seams = [
      [...lid[0], ...flank.slice(4, -1).reverse().map(row => row[0])],
      flank[4].slice(0, 3), flank.slice(0, 5).map(row => row[2]),
    ];
    for (const i of old) {
      const q = body.at(i), [x, y, z] = q;
      if (x < 830.99 || x > 866.01 || sign * z < 0 || y < 84 + offset) continue;
      if (Math.abs(x - 866) < 0.01 && y < 115 + offset && sign * z > 170) {
        const j = Math.max(1, seams[2].findIndex(p => p[1] >= y));
        const [lo, hi] = seams[2].slice(j - 1, j + 1);
        body.position[i * 3 + 2] = lo[2] + (hi[2] - lo[2]) * (y - lo[1]) / (hi[1] - lo[1]);
        continue;
      }
      let best = 7 ** 2;
      for (const seam of seams) for (let k = 1; k < seam.length; k++) {
        const a = seam[k - 1], v = seam[k].map((w, j) => w - a[j]);
        const t = Math.max(0, Math.min(1, v.reduce((s, d, j) => s + (q[j] - a[j]) * d, 0) / v.reduce((s, d) => s + d * d, 0)));
        const p = a.map((w, j) => w + t * v[j]), d = p.reduce((s, w, j) => s + (w - q[j]) ** 2, 0);
        if (d >= best || Math.abs(x - 831) > 0.01 && Math.abs(x - 866) > 0.01 && Math.abs(y - offset - 115) > 0.01) continue;
        body.position.splice(i * 3, 3, ...p);
        best = d;
      }
    }
  }

}

// One belt crease, rising very slightly over the doors and falling towards
// the lamps. Split the metal right on it instead of relying on the scan's
// intermittent, differently pitched folds on the four individual panels.
export function volgaBelt(body) {
  const smooth = t => Math.max(0, Math.min(1,t));
  const line = x => 134 - 0.000026 * (x - 430) ** 2;
  const depth = (x,y,upper) => {
    const d = y - line(x), width = 185 - 0.000018 * (x - 486) ** 2 - 0.00012 * Math.max(0,x - 815) ** 2;
    return width - (upper ? 0.217*d + 0.0043 * Math.max(0,d - 9) ** 2 : 0.052*d);
  };
  const region = ([x,y,z]) => x > 18 && x < 989 && y > 83 && y < 165 && Math.abs(z) > 160;
  body.fold(region, ([x,y]) => y - line(x), (p, upper) => {
    const [x,y,z,nx,ny,nz] = p, side = Math.sign(z);
    const target = depth(x,y,upper);
    const arc = 72 + 43*smooth(1 - Math.abs(x-157)/114) + 32*smooth(1 - Math.abs(x-751)/115);
    const weight = smooth((x-24)/38) * smooth((983-x)/14) * smooth((y-arc)/11)
      * smooth((163-y)/10) * smooth((7 - Math.abs(Math.abs(z)-target))/3.5);
    // Keep the handle bars, door returns, vents, and front and rear faces.
    if (!weight ||
        (y >= 149 && y < 156 && (Math.abs(x-473) < 24 || Math.abs(x-669) < 25) && Math.abs(z) > 180)) {
      return [p.slice(0,3),p.slice(3,6)];
    }
    const slope = (depth(x-1,y,upper)-depth(x+1,y,upper))/2;
    const rise = (depth(x,y-1,upper)-depth(x,y+1,upper))/2;
    const panel = smooth((nz*side-0.35)/0.42) * weight;
    const shape = weight * smooth((y - arc - 6)/17);
    return [[x,y,z+(target*side-z)*shape], [nx+(slope-nx)*panel,ny+(rise-ny)*panel,nz+(side-nz)*panel]];
  });
}
