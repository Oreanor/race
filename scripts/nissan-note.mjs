// node scripts/nissan-note.mjs [docs/nissan_note.glb]
import '../tests/register-game.mjs';
import * as THREE from 'three';
import { readGlb } from './glb.mjs';

const { Body } = await import('./car-parts/body.mjs');
const { bridge, buildShell, grid } = await import('./car-parts/fittedShell.mjs');
const source = process.argv[2] ?? 'docs/nissan_note.glb';

// Rotate the original (+X nose) into paint coordinates. The centre row is
// offset by one quantisation step. Both halves end on it without crossing.
function scan() {
  const body = new Body(readGlb(source));
  body.dropPicture();
  // Retain the shell and one door mirror. Tyres, old badges, aerial,
  // wipers and the two detached red strips above the roof are separate.
  body.dropPieces(({ low, high }) => high[0] - low[0] < 900 && low[2] > -230);
  const points = [];
  for (let i = 0; i < body.position.length / 3; i++) {
    const [u, y, w] = body.at(i), x = 1000 - u;
    let z = Math.abs(w) < 0.3 ? 0 : -w;
    // Leave room for the inside shoulder of the tyre at full lock.
    if (Math.abs(z - 121.9) < 0.1 && Math.hypot(x - 211, y - 74) < 100) z -= 17;
    points.push(grid([x, y, z]));
  }
  const faces = [], cut = [];
  for (let i = 0; i < body.index.length; i += 3) {
    const tri = body.index.slice(i, i + 3).map(v => points[v]);
    if (tri.some(p => p[2] < 0)) continue;
    // The old front plate touches the bumper at one vertex only.
    if (tri.every(([x,,z]) => x < 4 && (!z || Math.abs(z - 57.4) < 0.1))) continue;
    const tail = tri.every(([x,y,z]) => x > 922 && y >= 96 && y < 258 && z < 186);
    (tail ? cut : faces).push(tri);
  }
  hatch(faces, cut);
  return faces;
}

// Carry the original shoulder round the new E11 hatch. Trace the boundary
// on the discarded triangles so every edge goes back in with its old winding.
function hatch(faces, cut) {
  const rim = new Map();
  for (const tri of cut) tri.forEach((a, i) => {
    const b = tri[(i+1)%3];
    if ((a[2] || b[2]) && !rim.delete([b,a].join())) rim.set([a,b].join(), [a,b]);
  });
  const next = new Map([...rim.values()].map(([a,b]) => [a.join(), b]));
  const edge = [[...rim.values()].find(([a]) => !a[2])[0]];
  while (edge.length <= rim.size && next.has(edge.at(-1).join())) edge.push(next.get(edge.at(-1).join()));
  if (edge.length !== rim.size + 1 || edge.at(-1)[2]) throw Error('Unexpected Note hatch boundary');
  const corner = edge.findIndex(p => p[2] > 171);
  const lower = edge.findLastIndex(p => p[2] > 171);
  // Height, centre of the panel, depth of the plate pressing, shoulder at z=170.
  // The number sits on the door under a proud grip. The bumper has its
  // own small step, carrying the fog lamp and two narrow reflectors.
  const stations = [
    [253,975,0,941], [244,976,0,942], [226,978,0,943], [219,978.7,0,943],
    [216,979,0,943], [214,979.2,0,943], [211,979.5,0,943], [209,979.7,9,943],
    [205,980.1,11,943], [198,980.8,12,943], [177,982.3,12,947], [169,982.7,8,951],
    [165,982.8,1,953], [161,982.7,0,955], [151,982,0,959], [148,981,0,960],
    [146,980,0,961], [144,982,0,962], [142,989,0,963], [139,994,0,964],
    [134,996,0,965], [131,996.7,0,965.6], [129,999,0,966], [125,1000,0,966.7],
    [111,1000,0,967], [108,998,0,966.7], [106,997.5,0,966.4],
  ];
  const rows = stations.map(([y,x,recess,shoulder]) => {
    const grip = y >= 211 && y <= 219 ? (y === 219 ? 1 : 5) : 0;
    const curve = y < 144 ? 0.00087 : 0.00076;
    return [0,27,54,61,65,68,72,78,88,107,124,136,142,148,155,163,170].map(z => {
      const fade = 1 - THREE.MathUtils.smoothstep(z, 61, 78);
      const bend = curve * z*z * (1 - 0.82 * fade * recess/12);
      // Round the corner past the shut line. Blend out the change of
      // slope at the lip before it reaches the side of the bumper.
      const t = Math.max(0, (z-124)/46);
      const wrap = (shoulder - x + curve*170*170) * t*t;
      const lip = THREE.MathUtils.smoothstep(z, 136, 163) * THREE.MathUtils.smoothstep(y, 129, 141)
        * (1 - THREE.MathUtils.smoothstep(y, 148, 166));
      const cornerX = shoulder + 0.64*(170-z);
      return [THREE.MathUtils.lerp(x-bend+wrap,cornerX,lip) + (grip-recess)*fade, y, z];
    });
  });
  rows.unshift(edge.slice(0,corner));
  rows.push(edge.slice(lower+1).reverse());
  for (let i = 1; i < rows.length; i++) bridge(faces, rows[i-1], rows[i]);
  bridge(faces, edge.slice(corner,lower+1), rows.map(r => r.at(-1)));
}

// Follow the continuous arch in noteLivery. Shorter chords where the
// roof turns down towards the windscreen keep the error below 0.2 units.
const glassTop = x => 355.25 - 0.00035*(x-600)**2 - 0.00152*Math.max(520-x,0)**2;
const stations = [300,320,340,360,380,400,420,440,460,480,500,520,560,600,640,680,720,760,800,840,880];
const roofCuts = stations.slice(1).map((b, i) => {
  const a = stations[i], height = glassTop(a);
  const slope = (glassTop(b)-height)/(b-a);
  return ([x,y]) => height + slope*(x-a) - y;
});

const flank = [
  ([x,y]) => y - 241 - 0.052*(x-310),
  ...roofCuts,
  ([,y,z]) => z - 173 + 0.25*(y-250),
  ([,,z]) => 196 - z,
];
const panes = [
  [([x]) => x-218, ([x,,z]) => x-208-0.18*z, ([x,,z]) => x-177-0.43*z,
    ([x,,z]) => 401-x+0.045*z, ([x,,z]) => 433-x-0.20*z,
    ([x,,z]) => 164-z-0.096*(x-228), ([,y]) => y-249],
  [([x]) => x-901, ([,y]) => y-266, ([,y,z]) => y-264-0.037*z,
    ([,y,z]) => 355-y-0.024*z, ([,y,z]) => 362-y-0.093*z,
    ([,y,z]) => 137-z-0.171*(y-266), ([,y,z]) => 122-z+0.96*(y-266)],
  [...flank, ([x,y]) => x-309-1.11*(y-245), ([x,y]) => 547-x-0.099*(y-252)],
  [...flank, ([x,y]) => x-578+0.092*(y-252), ([x,y]) => 765-x-0.12*(y-265)],
  [...flank, ([x,y]) => x-786+0.12*(y-265), ([x,y]) => 828-x+0.38*(y-268)],
];

function glassNormal(id, x, y, z) {
  if (id === 0) return [-0.62 + 0.0011*(x-302), 1, 0.00127*z];
  if (id === 1) return [1, 0.555 + 0.0013*(y-306), 0.00132*z];
  return [0.00022*(x-555), 0.105 + 0.0036*(y-260), Math.sign(z)];
}

// A single wiper against the rear glass and a fine mast on a rubber foot.
// Closed, tapered rods share the body draw and stay clear of its centre seam.
function fittings(body, level) {
  if (level !== 'near') return;
  function rod(a,b,r,s) {
    const start = new THREE.Vector3(...a), end = new THREE.Vector3(...b);
    const dir = end.clone().sub(start);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,1,0), dir.clone().normalize());
    const centre = start.lerp(end,0.5);
    body.addGeometry(new THREE.CylinderGeometry(s,r,dir.length(),10).applyQuaternion(q)
      .translate(centre.x, centre.y, centre.z));
  }
  rod([477,371,0],[477,383,0],7,4.6);
  rod([476,381,0],[656,441,0],1.7,0.65);
  rod([971,258,-11],[981,261,-11],5.4,5.1);
  rod([980,261,-11],[972,274,41],3.7,2.4);
  rod([967,280,1],[971,274,44],2.2,2.5);
  rod([971,274,44],[969,270,99],2.5,1.8);
}

await buildShell({
  name: 'nissan-note', source, faces: scan(), panes, glassNormal, fittings,
  extras: { fittedCabin: 1 },
  tiers: [['near', Infinity, 0], ['mid', 870, 5], ['far', 420, 12]],
  wheelMounts: [211,846].flatMap(x => [1,-1].map(side => ({
    x, y:74, r:74, side, face:202*side, width:48, margin:0.05, depth:1.15,
  }))),
});
