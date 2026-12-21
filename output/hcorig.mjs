// node scripts/dodge-hellcat.mjs [docs/dodge_hellcat.glb]
import '../tests/register-game.mjs';
import { readGlb, readAccessor } from './glb.mjs';

const { Body } = await import('./car-parts/body.mjs');
const { buildShell, grid, split } = await import('./car-parts/fittedShell.mjs');
const source = process.argv[2] ?? 'docs/dodge_hellcat.glb';

function scan() {
  const body = new Body(readGlb(source));
  const raw = readAccessor(body.glb, body.primitive.attributes.POSITION);
  // Nose along +Z, centre row within a few steps of the quantised midpoint.
  const scale = 1000 / body.high[2];
  const points = Array.from({ length: raw.length / 3 }, (_, i) => {
    const z = (raw[i*3] - body.high[0]/2) * scale;
    const p = grid([1000 - raw[i*3+2]*scale, raw[i*3+1]*scale, Math.abs(z)<0.3 ? 0 : z]);
    // Collapse the pinched fold at the outer edge of the headlamp.
    return p[0]===47.85 && p[1]===148.51 && p[2]>0 ? [48.34,141.67,169.78] : p;
  });
  // The scanned tyres and their inner discs are separate from the wells.
  body.position = points.flat();
  body.dropPieces(({ low, high, triangles }) => triangles.size < 5 || (low[1] < 15 && high[1] < 155));
  const faces = [];
  for (let i=0; i<body.index.length; i+=3) {
    const tri = body.index.slice(i,i+3).map(v => points[v]);
    if (!tri.some(p => p[2] > 0)) continue;
    const poly = split(tri, p => -p[2])[0];
    for (let k=2; k<poly.length; k++) faces.push([poly[0],poly[k-1],poly[k]]);
  }
  const skin = new Map();
  for (const tri of faces) {
    const key = tri.map(p => p.join()).sort().join();
    if (!skin.delete(key)) skin.set(key,tri);
  }
  return [...skin.values()];
}

const flank = [
  ([x,y]) => y-201-0.027*(x-400),
  ([x,y]) => 269-y-0.00052*(x-562)**2,
  ([,y,z]) => z-152+0.38*(y-200),
  ([,,z]) => 190-z,
];
const panes = [
  [([x,,z]) => x-329-0.0013*z*z, ([x,,z]) => 454-x-0.00075*z*z,
    ([x,,z]) => 155-z-0.27*(x-330), ([,y]) => y-204],
  [([x,,z]) => x-652-0.0007*z*z, ([x,,z]) => 820-x-0.0014*z*z,
    ([x,,z]) => 117-z+0.147*(x-652), ([,y]) => y-220],
  [...flank, ([x,y]) => x-388-1.6*(y-200), ([x,y]) => 603-x-0.14*(y-208)],
  [...flank, ([x,y]) => x-611+0.14*(y-208), ([x,y]) => 707-x-0.79*(y-210)],
];

function glassNormal(id,x,y,z) {
  if (id===0) return [-0.59+0.001*(x-380),1,0.0014*z];
  if (id===1) return [0.41+0.0005*(x-730),1,0.001*z];
  return [0.00045*(x-550),0.33+0.002*(y-210),Math.sign(z)];
}

await buildShell({
  name: 'dodge-hellcat', source, faces: scan(), panes, glassNormal,
  // Keep the thin returns of the splitter, lamp bezels and door grips apart.
  preserve: ([x,y,z]) => (x<115 && z>145) || (x<90 && y>176) || (x>596 && x<637 && y>170 && y<195 && z>170),
  tiers: [['near', Infinity, 0], ['mid', 1230, 5], ['far', 650, 6]],
  extras: { fittedCabin: 1 },
  wheelMounts: [194,780].flatMap(x => [1,-1].map(side => ({
    x, y:73, r:73, side, face:196*side, width:51, margin:0.05, depth:1.15,
  }))),
});
