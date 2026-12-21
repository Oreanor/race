import earcut from 'earcut';
import { ROOF_LIP } from '../../game/buildings/pieces.ts';
import { ROOF_STRIDE, type FootprintData } from '../tiles/buildTile.ts';

function triangles(f: FootprintData, b: number) {
  const first = f.buildingStart[b], end = f.buildingStart[b+1], start = f.ringStart[first];
  const holes: number[] = [];
  for (let r=first+1; r<end; r++) holes.push(f.ringStart[r]-start);
  return earcut(f.coords.slice(2*start, 2*f.ringStart[end]), holes).map(i => 2*(start+i));
}

// Earcut gives consistently wound triangles. A shared edge or a corner has
// no bearing area. Test the three outward half-planes of each triangle.
function separated(f: FootprintData, a: number[], i: number, b: number[], j: number) {
  const p = f.coords;
  for (let k=0; k<3; k++) {
    const u=a[i+k], v=a[i+(k+1)%3], dx=p[v]-p[u], dz=p[v+1]-p[u+1];
    let outside = true;
    for (let t=j; t<j+3; t++) {
      if (dx*(p[b[t]+1]-p[u+1]) - dz*(p[b[t]]-p[u]) > 1e-6) { outside=false; break; }
    }
    if (outside) return true;
  }
  return false;
}

function boundsTouch(f: FootprintData, a: number, b: number) {
  const p = f.bounds, i = 4*a, j = 4*b;
  return p[i]<p[j+2] && p[j]<p[i+2] && p[i+1]<p[j+3] && p[j+1]<p[i+3];
}

/** Check the original stack on its first cut. The lower roof has already
 * been shortened, so use its height from just before the cut. */
export function towerSupports(f: FootprintData, lower: number, top: number, upper: number) {
  const level = f.bases[upper], y = f.roofs[upper*ROOF_STRIDE+7] + level;
  const delta = top + f.roofs[lower*ROOF_STRIDE+7] - y;
  if (delta < -0.05 || f.bases[lower] >= level ||
      f.heights[upper] <= level || !boundsTouch(f,lower,upper)) return;
  const roof = triangles(f,upper);
  function overlaps(b: number) {
    const base = triangles(f,b);
    for (let i=0; i<roof.length; i+=3) for (let j=0; j<base.length; j+=3) {
      if (!separated(f,roof,i,base,j) && !separated(f,base,j,roof,i)) return true;
    }
    return false;
  }
  if (!overlaps(lower)) return;
  const supports = [lower];
  // Include through-columns and volumes wider than the storey above them.
  for (let b=0; b<f.heights.length; b++) {
    if (b===lower || b===upper || !f.heights[b] || !boundsTouch(f,b,upper)) continue;
    const ground = f.roofs[b*ROOF_STRIDE+7];
    if (ground + f.bases[b] < y-0.05 && ground + f.heights[b] >= y-0.05 && overlaps(b)) supports.push(b);
  }
  // At least one real roof must meet the floor. A tall through-column
  // alone is no evidence that a different building belongs to it.
  if (delta <= ROOF_LIP + 0.05 || supports.some(i => i !== lower &&
      f.roofs[i*ROOF_STRIDE+7] + f.heights[i] - y <= ROOF_LIP + 0.05)) return supports;
}
