// The tracked tank's model, cut out of a generated sculpture (docs/futuretank.glb, one mesh in 123
// loose pieces) into the parts its rig moves: the hull, each wheel (to spin), the turret, each
// gun (to pitch), each rocket pod. The tracks' links are left out: the game lays its own along the
// loop they ran (asset extras.track), so the tracks can run.
//   node scripts/tank-glb.mjs
// writes public/models/mech/tank.glb. Each part is in its own frame, in the tank's model units
// (the game scales the whole tank by TANK_SCALE), the ground at y 0 under the hull; the points the
// rig hangs things on are empty child nodes. Fills and kinds as the walker's (sculpture.mjs): red
// is a lamp here (the guns' rings, the lights), so it glows wherever it is.
import { frameOf, isRed, KIND, readSculpture, fillsOf, V, writeParts } from './sculpture.mjs';

const SOURCE = 'docs/futuretank.glb';
const OUT = 'public/models/mech/tank.glb';
const MARK = 'tank cut 2';

// the sculpture is 0.84 tall (the tracks' soles to the antenna's tip): in the tank's model units
// that is ~6.5, which TANK_SCALE makes twice the walker's height
const SCALE = 7.72;

const s = await readSculpture(SOURCE, { vertices: 15988, pieces: 123 });
const { pos } = s;

/** a piece's bounds in the sculpture: [min, max] */
const bounds = (pieces) => {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const k of [pieces].flat()) for (const v of s.verticesOf(k)) for (let c = 0; c < 3; c++) {
    min[c] = Math.min(min[c], pos[v * 3 + c]);
    max[c] = Math.max(max[c], pos[v * 3 + c]);
  }
  return [min, max];
};
const middle = (pieces) => { const [min, max] = bounds(pieces); return min.map((v, c) => (v + max[c]) / 2); };

// ---- the pieces (+x the tank's left, +z ahead) ----
const ANTENNA = [0];
const POD = { left: [2, 4, 6], right: [1, 3, 5] };
const TURRET = [9, 12, 13, 14, 15, 18, 19, 30, 7, 8, 10, 11];
// each gun: the round housing, the body under it, the barrel, the pin, the plates between
const GUN = { left: [17, 27, 29, 23, 25, 21], right: [16, 26, 28, 22, 24, 20] };
const HULL = [47, 50, 62, 63, 64, 65, 78, 79, 86, 91, 92, 93, 94, 99, 100];
// what turns as the tracks run: the road wheels, the idlers ahead, the return rollers on top
const ROAD_WHEELS = [101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112];
const IDLERS = [95, 96];
const ROLLERS = [54, 55, 56, 57, 58, 59, 60, 61];
const WHEELS = [...ROAD_WHEELS, ...IDLERS, ...ROLLERS];
// the tracks' links: every piece not named above (left out of the model)
const named = new Set([...ANTENNA, ...POD.left, ...POD.right, ...TURRET, ...GUN.left, ...GUN.right, ...HULL, ...WHEELS]);
const LINKS = [...s.trianglesOf.keys()].filter((k) => !named.has(k));

// ---- the joints ----
const [linksMin] = bounds(LINKS);
const GROUND = linksMin[1];
const ring = bounds(30);
// the turret turns about the middle of its ring, at the ring's foot
const TURRET_PIVOT = V(0, ring[0][1], (ring[0][2] + ring[1][2]) / 2);
// a gun pitches about its pin, between the turret's cheek and the gun
const GUN_PIVOT = (side) => middle(side > 0 ? 23 : 22);
const barrel = (side) => bounds(side > 0 ? 29 : 28);
const MUZZLE = (side) => { const [min, max] = barrel(side); return V((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, max[2] + 0.01); };
// a pod pitches about the top of its pylon; its face is its front
const POD_PIVOT = (side) => { const [min, max] = bounds(side > 0 ? 8 : 7); return V((min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2); };
const POD_FACE = (side) => { const [min, max] = bounds(side > 0 ? 2 : 1); return V((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, max[2]); };
// the turret's lamp: its front face, low
const turretBox = bounds(9);
const LAMP = V(0, turretBox[0][1] + 0.3 * (turretBox[1][1] - turretBox[0][1]), turretBox[1][2]);

const ground = frameOf(V(0, GROUND, 0));
const parts = [
  { name: 'hull', pieces: HULL, frame: ground, points: { 'mount-turret': TURRET_PIVOT } },
  {
    name: 'turret', pieces: [...TURRET, ...ANTENNA], frame: frameOf(TURRET_PIVOT),
    points: {
      'mount-arm-left': GUN_PIVOT(1), 'mount-arm-right': GUN_PIVOT(-1),
      'mount-pod-left': POD_PIVOT(1), 'mount-pod-right': POD_PIVOT(-1), lamp: LAMP,
    },
  },
  { name: 'arm-left', pieces: GUN.left, frame: frameOf(GUN_PIVOT(1)), points: { muzzle: MUZZLE(1) } },
  { name: 'arm-right', pieces: GUN.right, frame: frameOf(GUN_PIVOT(-1)), points: { muzzle: MUZZLE(-1) } },
  { name: 'pod-left', pieces: POD.left, frame: frameOf(POD_PIVOT(1)), points: { face: POD_FACE(1) } },
  { name: 'pod-right', pieces: POD.right, frame: frameOf(POD_PIVOT(-1)), points: { face: POD_FACE(-1) } },
  // each wheel in its own frame at its hub, to spin about x
  ...WHEELS.map((k) => ({ name: `wheel-${k}`, pieces: [k], frame: frameOf(middle(k)) })),
];

// ---- the tracks' loop, side on: round the links' middles (a convex outline), in hull units ----
const centres = [];
for (const k of LINKS) {
  const [min, max] = bounds(k);
  const y = (min[1] + max[1]) / 2;
  // a long piece (a whole run of track as one) gives its two ends
  if (max[2] - min[2] > 0.08) centres.push([min[2] + 0.02, y], [max[2] - 0.02, y]);
  else centres.push([(min[2] + max[2]) / 2, y]);
}
const hull = (points) => {
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [], upper = [];
  for (const q of p) { while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (const q of [...p].reverse()) { while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
};
const loop = hull(centres).map(([z, y]) => [+((y - GROUND) * SCALE).toFixed(4), +(z * SCALE).toFixed(4)]);
const [lmin, lmax] = bounds(LINKS);
const [leftMin, leftMax] = bounds(LINKS.filter((k) => middle(k)[0] > 0));
const everything = bounds([...s.trianglesOf.keys()]);
const link = bounds(LINKS.find((k) => { const [a, b] = bounds(k); return b[2] - a[2] < 0.05 && b[1] - a[1] < 0.03; }));

// ---- the fills and the kinds ----
const fills = fillsOf(s, parts, 8);
// The lightest paint appears on scattered facets of the armour. Polish whole
// fittings instead: pod struts, gun pivots and spacers, front and rear lugs.
const chrome = new Set();
for (const piece of [10, 11, 22, 23, 24, 25, 62, 63, 78, 79]) {
  for (const t of s.trianglesOf.get(piece)) chrome.add(fills.fill.get(t));
}
// Only the flat rim around each laser, leaving the barrel dark.
for (const piece of [28, 29]) {
  const front = bounds(piece)[1][2];
  for (const t of s.trianglesOf.get(piece)) {
    if ([0, 1, 2].every(i => (front - pos[3 * s.index[t + i] + 2]) * SCALE < 0.01)) chrome.add(fills.fill.get(t));
  }
}
const kindOf = (_part, f, tone) => {
  if (isRed(fills.tones[tone]) || isRed(f.colour)) return [KIND.glow, tone];
  return [chrome.has(f) ? KIND.chrome : KIND.paint, tone];
};

// each wheel's hub (in the hull's frame) and its radius
const wheelSizes = Object.fromEntries(WHEELS.map((k) => {
  const [min, max] = bounds(k);
  const hub = middle(k);
  return [`wheel-${k}`, [hub[0] * SCALE, (hub[1] - GROUND) * SCALE, hub[2] * SCALE, ((max[1] - min[1]) + (max[2] - min[2])) / 4 * SCALE].map((v) => +v.toFixed(4))];
}));
await writeParts(OUT, s, parts, {
  scale: SCALE, generator: 'scripts/tank-glb.mjs', name: 'tank', fills, kindOf,
  extras: {
    cut: MARK, scale: SCALE,
    // the whole tank: length (barrels too), width, height (antenna too), in model units
    length: +((everything[1][2] - everything[0][2]) * SCALE).toFixed(3),
    width: +((everything[1][0] - everything[0][0]) * SCALE).toFixed(3),
    height: +((bounds(ANTENNA)[1][1] - GROUND) * SCALE).toFixed(3),
    // the tracks: their middle off the tank's middle, their width, the links' length, thickness
    // and pitch, and the loop their middles run (y, z) — a convex outline, closed
    track: {
      half: +((leftMin[0] + leftMax[0]) / 2 * SCALE).toFixed(4),
      width: +((leftMax[0] - leftMin[0]) * SCALE).toFixed(4),
      length: +((link[1][2] - link[0][2]) * SCALE).toFixed(4),
      thickness: +((link[1][1] - link[0][1]) * SCALE).toFixed(4),
      pitch: +(0.05 * SCALE).toFixed(4),
      loop,
    },
    wheels: wheelSizes,
  },
});
