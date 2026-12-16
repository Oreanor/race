// The walker mech's model, cut out of a generated sculpture (docs/futuremech.glb, one mesh in 53
// loose pieces, standing in mid-stride) into the parts the rig moves: the pelvis, the torso, each
// arm at the shoulder and again at the elbow, each pod, each leg's thigh, shin and foot. Each part
// is written in its joint's own frame, in metres, with the points the rig hangs things on (mounts,
// the elbow, the gun's muzzle) as empty child nodes. The legs are posed differently in the
// sculpture: the one under the body (its right) is used for both, mirrored for the left.
//   node scripts/walker-glb.mjs
// writes public/models/mech/walker.glb. The colour map is upscaled to 4096 and sharpened; the
// normal and metal-roughness maps go (the walker is lit by Phong, and the colour map has the
// shading painted in: in the city the map camera's far-off positions broke the normal map's
// tangents and darkened the whole body).
//
// Each triangle also gets a flat fill: the colour map's average under it, snapped to one of a few
// tones (COLOR_0), and a kind: paint, chrome or glow (the eyes and the chest's lamps; red anywhere
// else is painted dark). A mesh's triangles come sorted by kind, its extras.groups giving
// [first index, index count, kind] for each, so it can be drawn textured or in plain fills.
import { frameOf, isRed, KIND, readSculpture, sub, fillsOf, V, writeParts } from './sculpture.mjs';

const SOURCE = 'docs/futuremech.glb';
const OUT = 'public/models/mech/walker.glb';
const MARK = 'walker cut 1';

// the sculpture is 1 tall (sole to the pods' tops): in metres the walker stands ~8.2 m
const SCALE = 8.3;

const sculpture = await readSculpture(SOURCE, { vertices: 15247, pieces: 53 });

// ---- the joints, in the sculpture's units (+x its left, +z ahead) ----
const SOLE = -0.5;
// the right leg (under the body): hip, knee and ankle, all in the leg's plane x = −0.2
const HIP = V(-0.2, -0.026, -0.078), KNEE = V(-0.2, -0.179, 0.063), ANKLE = V(-0.2, -0.433, -0.015);
const WAIST = V(0, 0.02, -0.07);
const SHOULDER = (s) => V(s * 0.265, 0.228, -0.04);
const ELBOW = (s) => V(s * 0.306, 0.15, -0.02);
const MUZZLE = (s) => V(s * 0.281, 0.075, 0.321);
const POD = (s) => V(s * 0.2, 0.418, -0.118);
const POD_FACE = 0.005;

/** A frame: its origin and its axes (side, up, ahead) as the columns of its turn. */
const frame = frameOf;

const thighFrame = frame(HIP, sub(HIP, KNEE));
const shinFrame = frame(KNEE, sub(KNEE, ANKLE));
const footFrame = frame(ANKLE);
const length = (a, b) => Math.hypot(...sub(a, b)) * SCALE;

// ---- the parts: pieces, frame, mirrored or not, and the points on them ----
const parts = [
  { name: 'pelvis', pieces: [26], frame: frame(V(0, HIP[1], HIP[2])), points: { 'mount-cabin': WAIST } },
  {
    name: 'cabin', pieces: [5, 2, 3, 4, 6, 7, 8, 9, 12, 13, 20, 21, 24, 25], frame: frame(WAIST),
    points: { 'mount-arm-left': SHOULDER(1), 'mount-arm-right': SHOULDER(-1), 'mount-pod-left': POD(1), 'mount-pod-right': POD(-1) },
  },
  { name: 'arm-left', pieces: [11, 16], frame: frame(SHOULDER(1)), points: { elbow: ELBOW(1) } },
  { name: 'arm-right', pieces: [10, 15], frame: frame(SHOULDER(-1)), points: { elbow: ELBOW(-1) } },
  { name: 'forearm-left', pieces: [17, 19], frame: frame(ELBOW(1)), points: { muzzle: MUZZLE(1) } },
  { name: 'forearm-right', pieces: [14, 18], frame: frame(ELBOW(-1)), points: { muzzle: MUZZLE(-1) } },
  // the gun's barrel apart, in the forearm's frame: other weapons put their own in its place
  { name: 'barrel-left', pieces: [23], frame: frame(ELBOW(1)) },
  { name: 'barrel-right', pieces: [22], frame: frame(ELBOW(-1)) },
  { name: 'pod-left', pieces: [1], frame: frame(POD(1)), points: { face: V(0.2, 0.418, POD_FACE) } },
  { name: 'pod-right', pieces: [0], frame: frame(POD(-1)), points: { face: V(-0.2, 0.418, POD_FACE) } },
];
for (const [side, mirror] of [['right', false], ['left', true]]) {
  parts.push(
    { name: `thigh-${side}`, pieces: [27, 29, 31], frame: thighFrame, mirror },
    { name: `shin-${side}`, pieces: [35, 36, 37, 39, 42, 43, 45, 46], frame: shinFrame, mirror },
    { name: `foot-${side}`, pieces: [49, 51], frame: footFrame, mirror },
  );
}


// ---- the fills and the kinds: red is the eyes' glow on the torso, dark paint anywhere else ----
const fills = fillsOf(sculpture, parts, 8);

// Keep the original dark hip drum in the palette calculation only. The rig fits
// a concentric pair to the pelvis so they don't stretch or tilt with the thighs.
for (const part of parts) part.pieces = part.pieces.filter(piece => piece !== 29);

// Keep the pod backs plain. Only the flat rear panels have these normals at the
// back edge. Sample unmarked paint above the emblem and use the panel's light
// tone for the untextured finish, leaving the rest of the palette unchanged.
for (const piece of [0, 1]) {
  const { pos, nor, uv, index, trianglesOf } = sculpture;
  const rear = trianglesOf.get(piece).filter(t =>
    index.subarray(t, t + 3).every(v => pos[3 * v + 2] < -0.24 && nor[3 * v + 2] === -1));
  const paint = rear.map(t => fills.fill.get(t)).sort((a, b) => b.colour[0] - a.colour[0])[0];
  for (const t of rear) {
    fills.fill.get(t).tone = paint.tone;
    for (const v of index.subarray(t, t + 3)) uv.set([797 / 2048, 1072 / 2048], 2 * v);
  }
}

const kindOf = (part, f, tone) => {
  if (isRed(fills.tones[tone]) || isRed(f.colour)) return part.name === 'cabin' ? [KIND.glow, tone] : [KIND.paint, fills.darkTone];
  return [tone === fills.chromeTone ? KIND.chrome : KIND.paint, tone];
};

// what the rig needs to know (MechSpec's strider is set to these)
await writeParts(OUT, sculpture, parts, {
  scale: SCALE, generator: 'scripts/walker-glb.mjs', name: 'walker', fills, kindOf,
  extras: {
    cut: MARK, scale: SCALE,
    thigh: +length(HIP, KNEE).toFixed(3), shin: +length(KNEE, ANKLE).toFixed(3), ankle: +((ANKLE[1] - SOLE) * SCALE).toFixed(3),
    hipWidth: +(-2 * HIP[0] * SCALE).toFixed(3),
  },
});
