import { Vector3 } from 'three';
import { lampsOf } from './roundLamps.mjs';

// The old circular insert sat behind the torn lip of the wing. Replace the
// whole socket up to sound metal. The return is sampled around the opening
// every 15 degrees, starting at the outermost point and going up.
const wing = [61.6,68.4,74.1,79.1,83.4,86.5,86.2,85.4,82.6,78.6,73.4,67.1,
  60.6,53.8,47.8,42.1,38.2,36.6,35.6,35.9,39.4,40.5,47.1,54.8];
const count = 48, step = 2 * Math.PI / count;
const axis = k => [Math.cos(k * step), Math.sin(k * step)];
const radius = 44;

export function beetleLamps(body) {
  body.dropPieces(({low,high}) => low[0] > 45 && high[0] < 99 && low[1] > 77 &&
    high[1] < 163 && Math.abs(low[2]+high[2]) > 200 && Math.abs(low[2]+high[2]) < 346);
  for (const [z0,y0] of lampsOf('vw-bug',body)) {
    const sign = Math.sign(z0);

    // From the crown of the lens through the seal, rolled metal rim and
    // shoulder. The entire profile tilts back together towards the top.
    const profile = [[0,44],[7,44.55],[14,46.2],[20,48.55],[24,50.7],[26.5,52.4],
      [26.9,53.5],[27.5,53.5],[27.9,52.1],[28.6,51.25],[29.8,50.85],
      [31.3,51],[32.6,51.8],[33.5,53],[34,54.7],[34.6,55.25],[35.4,55.25]];
    const rings = profile.map(([r,d]) => Array.from({length:count}, (_, k) => {
      const [c,s] = axis(k);
      return new Vector3(d + 0.425*r*s, y0+r*s, z0+sign*r*c);
    }));
    const last = rings.at(-1);
    const edge = Array.from({length:count}, (_, k) => {
      const i = k >> 1, [c,s] = axis(k);
      const r = radius;
      const x = k%2 ? (wing[i]+wing[(i+1)%wing.length])/2 : wing[i];
      return new Vector3(x,y0+r*s,z0+sign*r*c);
    });
    for (const t of [0.26,0.6,1]) {
      rings.push(edge.map((end,k) => {
        const p = last[k].clone().lerp(end,t);
        const delta = end.x - last[k].x;
        const slope = 0.425 * (end.y - last[k].y);
        p.x += (slope-delta)*t*(1-t);
        return p;
      }));
    }
    const normals = rings.map((row,j) => row.map((p,k) => {
      if (!j) return new Vector3(-1,0.425,0).normalize();
      const around = row[(k+1)%count].clone().sub(row[(k+count-1)%count]);
      const along = rings[Math.min(j+1,rings.length-1)][k].clone().sub(rings[j-1][k]);
      return along.cross(around).multiplyScalar(sign).normalize();
    }));

    // A single closed cut through the wing, clear of the wheel well.
    // Use each intersection both in the old wing and in the last band of
    // the socket. The two loops have different spacing around the lamp.
    const distance = ([x,y,z]) => Math.max(Math.hypot(y-y0,z-z0)-radius, x-86-0.62*(y-y0));
    const rim = new Map();
    body.fold(p => distance(p) < 0, distance, (p, _, cut) => {
      if (!cut && Math.abs(distance(p)) >= 0.02) return [p.slice(0,3),p.slice(3,6)];
      const a = (Math.atan2(p[1]-y0,(p[2]-z0)*sign)/step+count)%count;
      const i = Math.floor(a), j = (i+1)%count;
      const q = edge[i].clone().lerp(edge[j],a-i).toArray();
      const n = normals.at(-1)[i].clone().lerp(normals.at(-1)[j],a-i).normalize().toArray();
      rim.set(a.toFixed(7), { a,q,n });
      return [q,n];
    }, { outsideOnly:true });
    rings.pop();
    normals.pop();
    const triangles = [];
    for (let j = 1; j < rings.length; j++) for (let k = 0; k < count; k++) {
      const a = (j-1)*count+k, b = (j-1)*count+(k+1)%count;
      triangles.push(j===1 ? 0 : a,a+count,b+count);
      if (j>1) triangles.push(a,b+count,b);
    }
    const points = rings.flat().map(v => v.toArray()), ns = normals.flat().map(v => v.toArray());
    const seam = [...rim.values()].sort((a,b) => a.a-b.a);
    const start = points.length, inner = i => start-count+i%count, outer = i => start+i%seam.length;
    for (const {q,n} of seam) { points.push(q); ns.push(n); }
    let i = 0, j = 0;
    while (i < count || j < seam.length) {
      if (j === seam.length || (i < count && i+1 < (seam[j+1]?.a ?? seam[0].a+count))) {
        triangles.push(inner(i),outer(j),inner(i+1));
        i++;
      } else {
        triangles.push(inner(i),outer(j),outer(j+1));
        j++;
      }
    }
    body.add(points,ns,body.facing(points,ns,triangles));
  }
}
