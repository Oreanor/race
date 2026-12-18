import * as THREE from 'three';
import type { JetFlame } from '../../rendering/effects/JetFlame.ts';

// Hot air behind the player's jets: the last pass reads the frame a little off where it looks
// through a plume, and its boiling cells are carried out of the nozzle. No extra draw and no extra target:
// each plume is a tapering strip on the screen (a segment with a width at each end) handed to
// the last pass, and outside the strips' common box a pixel only compares two numbers.

export const HAZE_MAX = 4;

/** Plume in the flame's own frame (the cone runs down −Y from the nozzle, radius 0.38 at it). */
const START_RADIUS = 0.6, END_RADIUS = 1.7, LENGTH = 2.8;
/** How far the picture is pushed, as a share of the plume's width on screen. */
const STRENGTH = 0.07;
/** Not wider than this share of the frame's height: the camera inside a plume sees no swirl. */
const MAX_WIDTH = 0.22;

export const HAZE_GLSL = /* glsl */ `
#define HAZE_MAX ${HAZE_MAX}
uniform vec4 uHazeA[HAZE_MAX]; // nozzle end: place (x by the aspect, y 0 … 1), width, strength (0: none)
uniform vec4 uHazeB[HAZE_MAX]; // far end: place, width, the near end's depth over the far end's
uniform vec4 uHazeBox;         // all strips' box; empty when there are none
uniform vec2 uHazeClock;       // seconds, aspect
float hazeHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float hazeNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hazeHash(i), hazeHash(i + vec2(1.0, 0.0)), f.x),
    mix(hazeHash(i + vec2(0.0, 1.0)), hazeHash(i + vec2(1.0, 1.0)), f.x), f.y) * 2.0 - 1.0;
}
// Boiling air: small cells of noise carried out of the nozzle, two layers at different speeds
// and sizes crossing each other, so the pattern churns in place instead of sliding as a wave.
// p is along and across the plume, in its widths.
vec2 hazeBoil(vec2 p, float time) {
  vec2 big = p * vec2(2.6, 3.4) + vec2(-time * 4.2, time * 0.9);
  vec2 small = p * vec2(6.1, 7.3) + vec2(-time * 7.7, -time * 1.6) + 17.3;
  return vec2(hazeNoise(big), hazeNoise(big + vec2(5.2, 1.3)))
    + 0.6 * vec2(hazeNoise(small), hazeNoise(small + vec2(8.3, 2.8)));
}
vec2 heatHaze(vec2 uv) {
  vec2 q = vec2(uv.x * uHazeClock.y, uv.y);
  if (any(lessThan(q, uHazeBox.xy)) || any(greaterThan(q, uHazeBox.zw))) return vec2(0.0);
  vec2 push = vec2(0.0);
  float time = uHazeClock.x;
  for (int i = 0; i < HAZE_MAX; i++) {
    vec4 a = uHazeA[i];
    if (a.w <= 0.0) continue;
    vec4 b = uHazeB[i];
    vec2 ab = b.xy - a.xy;
    float len = max(length(ab), 1e-5);
    vec2 dir = ab / len, side = vec2(-dir.y, dir.x);
    vec2 rel = q - a.xy;
    float t = clamp(dot(rel, dir) / len, 0.0, 1.0);
    // the share of the plume's real length (u) from the share of its strip on the screen (t):
    // seen along it, its far part is squeezed into a short piece of the strip, or its near part stretched
    float u = t / (b.w * (1.0 - t) + t);
    float width = (a.z * (1.0 - u) + b.z * u / b.w) / (1.0 - u + u / b.w);
    vec2 off = rel - ab * t;
    float d = length(off) / width;
    if (d >= 1.0) continue;
    // soft to its rim; lighter over the flame itself, strongest just past its tip, dying out behind
    float m = (1.0 - d * d) * (0.35 + 0.65 * smoothstep(0.0, 0.4, u)) * (1.0 - u)
      // and nothing ahead of the nozzle: the jet's own tail stays still
      * smoothstep(-0.4, 0.1, dot(rel, dir) / width);
    // in widths along and across, so the cells keep their size as the plume nears
    float along = (dot(rel, dir)) / width, across = dot(off, side) / width;
    vec2 boil = hazeBoil(vec2(along, across), time);
    push += (dir * boil.x + side * boil.y) * a.w * width * m;
  }
  return vec2(push.x / uHazeClock.y, push.y);
}
`;

export function hazeUniforms() {
  return {
    uHazeA: { value: Array.from({ length: HAZE_MAX }, () => new THREE.Vector4()) },
    uHazeB: { value: Array.from({ length: HAZE_MAX }, () => new THREE.Vector4()) },
    uHazeBox: { value: new THREE.Vector4(1, 1, 0, 0) },
    uHazeClock: { value: new THREE.Vector2(0, 1) },
  };
}

const point = new THREE.Vector4();
const ends = [new THREE.Vector2(), new THREE.Vector2()];
const widths = [0, 0];

function shown(object: THREE.Object3D | null) {
  for (; object; object = object.parent) if (!object.visible) return false;
  return true;
}

/** A point of the flame's frame onto the screen (x by the aspect); false when behind the eye. */
function project(flame: THREE.Mesh, viewProjection: THREE.Matrix4, aspect: number, x: number, y: number, z: number, out: THREE.Vector2) {
  point.set(x, y, z, 1).applyMatrix4(flame.matrixWorld).applyMatrix4(viewProjection);
  if (point.w <= 1e-3) return false;
  out.set((0.5 + 0.5 * point.x / point.w) * aspect, 0.5 + 0.5 * point.y / point.w);
  return true;
}

/** Clip-space w a little in front of the eye, where a plume reaching back past it is cut. */
const EYE = 0.5;
function depthAt(flame: THREE.Mesh, viewProjection: THREE.Matrix4, y: number) {
  return point.set(0, y, 0, 1).applyMatrix4(flame.matrixWorld).applyMatrix4(viewProjection).w;
}

const across = new THREE.Vector2();
/** The plume's width on screen at a height along the flame: the wider of its two cross directions. */
function widthAt(flame: THREE.Mesh, viewProjection: THREE.Matrix4, aspect: number, y: number, radius: number, centre: THREE.Vector2) {
  let width = 0;
  if (project(flame, viewProjection, aspect, radius, y, 0, across)) width = across.distanceTo(centre);
  if (project(flame, viewProjection, aspect, 0, y, radius, across)) width = Math.max(width, across.distanceTo(centre));
  return Math.min(width, MAX_WIDTH);
}

/** The strips for these jets after the scene's matrices are up to date. `viewProjection` takes world points to clip space. */
export function placeHaze(uniforms: ReturnType<typeof hazeUniforms>, jets: readonly JetFlame[], viewProjection: THREE.Matrix4, aspect: number, seconds: number) {
  const box = uniforms.uHazeBox.value.set(Infinity, Infinity, -Infinity, -Infinity);
  let used = 0;
  for (const jet of jets) {
    if (used === HAZE_MAX) break;
    const flame = jet.flame;
    if (!flame.visible || !shown(flame.parent)) continue;
    // a plume running back past the eye (the chase camera behind a jet) is cut short of it
    const near = depthAt(flame, viewProjection, 0), far = depthAt(flame, viewProjection, -LENGTH);
    if (near <= EYE) continue;
    const reach = far >= EYE ? 1 : (near - EYE) / (near - far);
    const endRadius = START_RADIUS + (END_RADIUS - START_RADIUS) * reach;
    if (!project(flame, viewProjection, aspect, 0, 0, 0, ends[0]) || !project(flame, viewProjection, aspect, 0, -LENGTH * reach, 0, ends[1])) continue;
    widths[0] = widthAt(flame, viewProjection, aspect, 0, START_RADIUS, ends[0]);
    widths[1] = widthAt(flame, viewProjection, aspect, -LENGTH * reach, endRadius, ends[1]);
    // too small on screen to see a ripple in
    if (Math.max(widths[0], widths[1]) < 0.004) continue;
    uniforms.uHazeA.value[used].set(ends[0].x, ends[0].y, Math.max(widths[0], 1e-4), STRENGTH);
    uniforms.uHazeB.value[used].set(ends[1].x, ends[1].y, Math.max(widths[1], 1e-4), near / (reach === 1 ? far : EYE));
    for (let i = 0; i < 2; i++) {
      box.x = Math.min(box.x, ends[i].x - widths[i]); box.y = Math.min(box.y, ends[i].y - widths[i]);
      box.z = Math.max(box.z, ends[i].x + widths[i]); box.w = Math.max(box.w, ends[i].y + widths[i]);
    }
    used++;
  }
  for (let i = used; i < HAZE_MAX; i++) uniforms.uHazeA.value[i].w = 0;
  if (!used) box.set(1, 1, 0, 0);
  uniforms.uHazeClock.value.set(seconds % 600, aspect);
}
