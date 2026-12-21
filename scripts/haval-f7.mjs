// Rebuild the F7 from the supplied scan. Run from the project root with
// node scripts/haval-f7.mjs [docs/haval-f7.glb]
import '../tests/register-game.mjs';
import * as THREE from 'three';
import { readGlb, readAccessor } from './glb.mjs';

const { Body } = await import('./car-parts/body.mjs');
const { bridge, buildShell, grid, mix, split } = await import('./car-parts/fittedShell.mjs');
const name = 'haval-f7';
const source = process.argv[2] ?? 'docs/haval-f7.glb';

// The scan faces +Z. Rotate it into the same frame as the paint and wheel
// editor, x increasing from the nose, in thousandths of the car length.
function scan() {
  const glb = readGlb(source), body = new Body(glb);
  const pos = readAccessor(glb, body.primitive.attributes.POSITION);
  const unit = 1000 / (body.high[2] - body.low[2]);
  for (let i = 0; i < pos.length; i += 3) {
    body.position[i] = (body.high[2] - pos[i + 2]) * unit;
    body.position[i + 1] = (pos[i + 1] - body.low[1]) * unit;
    body.position[i + 2] = (pos[i] - (body.high[0] + body.low[0]) / 2) * unit;
  }
  body.dropPicture();
  // Only the unbroken shell and the mirrors. This takes away four entire
  // wheel assemblies, the open handle decals, badges and both old plates.
  body.dropPieces(({ low, high }) => high[1] < 300 && high[2] < 215 && low[2] > -215);
  body.weld();
  body.fair(6);
  // Sink the flat inner liner behind the swept tyre at full lock. Fair
  // the old lamp bulge into the shoulder where the new quarter joins it.
  for (let i = 0; i < body.position.length; i += 3) {
    const [x,y,z] = body.position.slice(i,i+3);
    const smooth = THREE.MathUtils.smoothstep;
    const axle = Math.hypot(x-198,y-79);
    const liner = smooth(z,70,115)*(1-smooth(z,122,168))*(1-smooth(axle,94,129));
    body.position[i+2] -= 23*liner;
    if (x > 738 && x <= 888 && y > 185 && y <= 270 && z > 164) {
      const curve = 200 - 0.00042*(x-766)**2 - 0.14*(y-188) - 0.002*(y-188)**2;
      const weight = smooth(x,738,818)*smooth(y,185,217)*(1-smooth(y,261,270));
      body.position[i+2] += (curve-z)*weight*0.88;
    }
  }
  return body;
}

const deck = 262, pillar = 684, wing = 888;
function front(body) {
  const faces = [];
  for (let i = 0; i < body.index.length; i += 3) {
    let parts = [body.index.slice(i, i + 3).map(v => body.at(v))];
    for (const plane of [p => p[2], p => p[0] - wing, p => p[0] - pillar, p => p[1] - deck]) {
      parts = parts.flatMap(poly => split(poly, plane));
    }
    for (const poly of parts) {
      const mean = k => poly.reduce((sum, p) => sum + p[k], 0) / poly.length;
      if (mean(2) < 0 || mean(0) > wing || (mean(0) > pillar && mean(1) > deck)) continue;
      for (let j = 2; j < poly.length; j++) faces.push([poly[0], poly[j - 1], poly[j]].map(grid));
    }
  }
  return faces;
}

// Follow the cut from the crown of the roof to the centre of the floor.
function boundary(faces) {
  const edges = new Map();
  for (const tri of faces) tri.forEach((a, i) => {
    const b = tri[(i + 1) % 3];
    if (!edges.delete([b, a].join())) edges.set([a, b].join(), [a, b]);
  });
  const border = [...edges.values()].filter(([a,b]) => a[2] || b[2]);
  const next = new Map(border.map(([a,b]) => [b.join(), a]));
  let p = border.find(([,b]) => !b[2])[1];
  const chain = [p];
  while (next.has(p.join())) {
    p = next.get(p.join());
    chain.push(p);
    if (chain.length > border.length + 1) throw Error('Loop in the cut');
  }
  if (chain.length !== border.length + 1) throw Error('Open edges on the retained shell: ' + (border.length - chain.length + 1));
  return chain;
}

// Across the rear from the diffuser up to the lip. Each station gives the
// height, the centre of the hatch, the inset under its handle, and the flare
// of the bumper. The shoulder turns into the thin edge over the lamps.
function hatch(faces, edge) {
  const corner = edge.findIndex(([x,y]) => x === wing && y === deck);
  const low = edge.findIndex(([x,y,z]) => x === wing && z < 175 && y < 80);
  const rows = [
    [78, 970,0,-13], [82,980,0,-9], [92,989,0,-3], [98,991,0,0],
    [103,993,0,1], [107,992,0,0], [110,996,0,0], [116,998,0,0],
    [130,1000,0,1], [144,999,0,2], [149,996,0,2], [151,992,0,2],
    [153,994,0,2], [161,993,0,2], [169,990,2,2], [178,988,8,2],
    [192,986,9,1], [206,985,9,0], [211,985,8,0], [215,989,0,0],
    [219,990,0,0], [222,988,0,0], [231,986,0,0], [240,985,0,0],
    [247,986,0,0], [253,988,0,0], [257,990,0,0], [260,989,0,0], [262,986,0,0],
  ].map(([y, end, recess, flare]) => {
    const top = THREE.MathUtils.smoothstep(y, 188, 262);
    const turn = end - 986, rise = flare - 11 * top;
    const z = 192 + rise;
    // The shut line runs across the hatch only, never across the reflectors.
    const side = y <= 130 || y >= 215 ? turn : 14 - 0.14*(y-130);
    const inset = Math.min(0, side) * 0.6;
    return [
      [903,y,z-1], [924+inset,y,z-5], [940+inset,y,z-10],
      [951+side*0.68,y,z-15], [960+side*0.81,y,z-22], [966+side*0.92,y,z-30],
      [971+side,y,151-6*top], [end-11,y,140-3*top], [end-9,y,130],
      [end-7,y,119], [end-5,y,106], [end-3.5,y,93], [end-2.4,y,82],
      [end-1.6-recess*0.3,y,72], [end-1-recess*0.89,y,62], [end-0.8-recess,y,56],
      [end-0.5-recess,y,47], [end-0.2-recess,y,33], [end-recess,y,16], [end-recess,y,0],
    ];
  });
  // From the top down on the open wing, then across the floor to its centre.
  const columns = rows[0].map((_, i) => rows.map(row => row[i]).reverse());
  bridge(faces, edge.slice(corner, low + 1), columns[0]);
  for (let i = 1; i < columns.length; i++) bridge(faces, columns[i - 1], columns[i]);
  bridge(faces, edge.slice(low), rows[0]);
  return rows.at(-1);
}

function roof(faces, edge, lip) {
  const at = edge.findIndex(([x,y]) => x === pillar && y === deck);
  const sill = edge.filter(([x,y]) => y === deck && x >= pillar);
  // A continuous fastback. The last three cross sections wrap into the
  // leading edge of the short deck instead of leaving a roof spoiler.
  const sections = [...sill.slice(1), ...lip.slice(0, 3)];
  let prev = edge.slice(0, at + 1);
  for (const end of sections) {
    const [x] = end, t = (x - pillar) / 256;
    const h = 364.4 - 15*t - 82*t*t;
    const arc = 1 - t ** 4;
    const cross = [[0,0],[0.20,0.12],[0.40,0.58],[0.6,1.52],[0.78,2.7],
      [0.88,3.8],[0.94,4.7],[1,6.1],[1.035,9.3],[1.069,16.0],[1.1,24.5]];
    const half = 120 + 18*t;
    const row = cross.map(([u, fall]) => [x, h - fall * (h - deck) / 102, half*u]);
    const shoulder = row.at(-1);
    for (const f of [0.27,0.58,0.8,0.94,1]) {
      const p = mix(shoulder, end, f);
      p[2] += arc * (f === 0.27 ? 0.9 : f === 0.58 ? 0.55 : f === 0.8 ? -1.7 : f === 0.94 ? -3.2 : 0);
      row.push(p);
    }
    bridge(faces, prev, row);
    prev = row;
  }
  // The deck continues the glass slope for a few millimetres, then kicks up.
  const end = lip.slice(2).reverse();
  for (const [t, lift] of [[0.28,-1.7],[0.6,-0.5],[0.9,0.5],[1,0]]) {
    const row = end.map(([x,y,z]) => [940 + (x-940)*t, y+(1-t)*5.4*(1-(z/171)**2)+lift*(1-(z/171)**2), z]);
    row[row.length-1] = end.at(-1);
    bridge(faces, prev, row);
    prev = row;
  }
}

// Convex openings, one half of the body. Project the windscreens in plan,
// the side light in elevation. Cut the skin itself so no glass can float.
const sideLight = [([x,y]) => y-248-0.064*(x-318), ([x,y]) => y-270-0.245*(x-665),
    ([x,y]) => x-320-1.42*(y-245), ([x,y]) => x-295-1.94*(y-245),
    ([x,y]) => 331+0.13*(x-458)-y, ([x,y]) => 344-0.009*(x-574)-y,
    ([x,y]) => 340-0.17*(x-665)-y, ([x,y]) => 325-0.48*(x-751)-y,
    ([,y,z]) => z-160+0.434*(y-245), ([,,z]) => 174-z];
const panes = [
  [([x]) => x - 236, ([x,,z]) => x - 230 - z*0.17, ([x,,z]) => x - 211 - z*0.4,
    ([x,,z]) => 419 - x - z*0.045, ([x,,z]) => 439 - x - z*0.24,
    ([x,,z]) => 148 - z - 0.175*(x-240), ([,y]) => y-255],
  [([x]) => x-745, ([x,,z]) => x - 739 - z*0.13, ([x,,z]) => 931 - x - 0.055*z,
    ([x,,z]) => 964 - x - 0.34*z, ([x,,z]) => 108 + (x-745)*0.154 - z, ([,y]) => y-262],
  [...sideLight, ([x,y]) => 524+0.16*(y-262)-x],
  [...sideLight, ([x,y]) => x-545-0.16*(y-262), ([x,y]) => 724-0.31*(y-274)-x],
  [...sideLight, ([x,y]) => x-736+0.31*(y-274)],
];

// Short swept aerial and four diffuser vanes. Each starts inside the
// corresponding panel, with a closed base and bevelled outer edges.
function details(faces) {
  function blade(profile, start, depth) {
    const shape = new THREE.Shape(profile.map(([x,y]) => new THREE.Vector2(x,y)));
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth, bevelEnabled:start > 0, bevelThickness:1, bevelSize:0.85, bevelSegments:2,
    }).translate(0,0,start);
    const { position } = geometry.attributes;
    for (let i=0; i<position.count; i+=3) {
      const tri = [i,i+1,i+2].map(j => [position.getX(j),position.getY(j),position.getZ(j)]);
      if (tri.some(p => p[2] > 0)) faces.push(tri);
    }
  }
  blade([[655,360],[703,355],[701,372],[695,381],[690,381],[688,374],[665,367]],0,3.8);
  for (const z of [38,108]) {
    const x = z < 50 ? 997 : 992;
    blade([[938,84],[969,71],[980,72],[x-3,85],[x,105],[x-1,109],[975,109]],z-3,6);
  }
}

const faces = front(scan());
const edge = boundary(faces);
roof(faces, edge, hatch(faces, edge));
// The nose originally started at its detached plate. Bring the bumper to zero.
const nose = Math.min(...faces.flat().map(p => p[0]));
for (const p of new Set(faces.flat())) p[0] -= nose * Math.max(0, 1 - p[0]/100);

await buildShell({
  name, source, faces, panes, details,
  glassNormal(id, x, y, z) {
    if (id === 0) return [-0.73 + 0.0016*(x-236), 1, z*0.0017];
    if (id === 1) return [0.06 + 0.0025*(x-684), 1, z*0.00094];
    return [0.00022*(x-528), 0.28 + 0.0018*(y-248), Math.sign(z)];
  },
  wheelMounts: [198,778].flatMap(x => [1,-1].map(side => ({
    x, y:79, r:79, side, face:194*side, width:51, margin:0.05, depth:1.15,
  }))),
});

