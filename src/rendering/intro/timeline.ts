// Direction and visual references for future scenes: art/cutscenes/README.md
/** One uninterrupted play of Fixed Mechanical Ostinato, at its recorded tempo.
 * Musical marks are offsets into the original track, separate from the rig clock. */
export const EPIGRAPH_SECONDS = 4.5;
export const SCORE_AT = 8;
const cue = (seconds: number) => SCORE_AT + seconds;
export const STRINGS = 12.06;
export const SPIDER_SHOTS = [13.78, 13.84] as const;
export const SPIDER_CUT = cue(18.49);
export const WRECK_AT = cue(25.46);
export const RETURN_AT = cue(29.54);
export const SNAP_POSE = 59.6;
export const DRAGON_ROAR = 56.94;
export const DRAGON_REACH = 58.98;
// In head order. This beat is already in slow motion, so these small
// differences in pose are about four frames apart in the finished shot.
export const DRAGON_FIRE = [59.435, 59.389, 59.411] as const;
export const SNAP = cue(55.98);
export const FINAL_FRAME = {
  forward: 25, tilt: 2, yaw: 0, zoom: .9,
  removed: [16, 14, 2, 18],
  offsets: {
    0: [17.28, 3.79], 1: [-13.34, -2.11], 2: [6.57, 17.45], 3: [1.7, -8.14],
    4: [-3, -16.52], 5: [10.45, -10.16], 6: [-14.02, -17.58], 7: [-6.92, 8.58],
    8: [27.24, 9.97], 9: [-8.72, 7.25], 10: [12.3, -27.38], 11: [20.5, -21.26],
    12: [5.58, 9.21], 13: [-10.12, 11.7], 15: [6.7, 1.24], 16: [-1.56, -3.81],
    17: [15.24, 4.68], 18: [3.2, -6.95], 19: [-14.81, -8.46], 20: [-1.17, -3.65],
    21: [-15.17, -8.47], 22: [-4.02, -6.42], 23: [-19.76, -2.41], 24: [-8.34, -37.83],
  } as Record<number, [number, number]>,
};
export const DOLLY_TRAVEL = 248;

// Hold the tableau, fade completely to black, then bring up the title.
export const SCORE_RELEASE = cue(58.50);
export const FADE_AT = SCORE_RELEASE + 1.15;
export const BLACK_AT = FADE_AT + 1.25;
export const LOGO_AT = BLACK_AT + .21;
export const END = 71.75;
export const REX_FALL = 47.96;
export const REX_BREATH = [
  { start: 9.56, hit: 10.21, end: 11.32 },
  { start: 26.77, hit: 27.56, end: 29.49 },
] as const;

// The first two hits catch the walkers unprotected. After that they take
// turns raising their fields, and only answer after the fifth tank shot.
export const HIT_DELAY = .21;
export const BURST = [0, .13, .26, .39] as const;
export const exchange = [
  [34.62, 0, 0], [35.18, 1, 1], [35.85, 1, 1], [36.51, 2, 2], [37.16, 3, 3],
  [38.05, 0, 0], [39.13, 2, 2], [40.32, 3, 3],
] as const;
export const response = [
  [37.63, 1, 1], [38.17, 0, 0], [40.21, 2, 2], [41.18, 3, 3],
] as const;
// Delays after the first impact. Two secondary flashes interrupt the
// smaller fires, one during the pause and one late in the last exchange.
export const TANK_BLASTS = [
  { index: 0, delay: .39, size: 5.2, tilt: -.48, flight: 1.02 },
  { index: 2, delay: .19, size: 4.1, tilt: .32, flight: .78 },
] as const;

// Marks are in seconds of animation and seconds of playback. A new performance
// beat can change the action or caption without a cut in the camera movement.
const EDIT = [
  ['street',    0,     0, 0,             true],
  ['park',      0,  3.65, cue(2.76),   true],
  ['invasion',  1,  8.78, cue(14.39),  true],
  ['swarm',     1, 11.48, cue(16.72),  false],
  ['flyby',     2,  14.2, SPIDER_CUT,    true],
  ['chase',     2,  17.1, cue(19.54),  false],
  ['strike',    2,  20.1, cue(23.37),  false],
  ['lastStand', 3,  23.9, WRECK_AT,      true],
  ['wreck',     3,  27.2, cue(27.06),  false],
  ['runway',    4,  30.5, RETURN_AT,     true],
  ['warning',   4,    35, cue(33.64), false],
  ['crossfire', 4,  38.5, cue(36.54), false],
  ['together',  4,  42.6, cue(40.06), true],
  ['fall',      4,  45.7, cue(42.36), false],
  ['rescue',    4,  49.4, cue(44.72), true],
  ['circle',    5,  53.8, cue(49.40), true],
  ['roar',      5,  57.5, cue(53.44), false],
  ['bite',      5, 59.38, cue(54.38), false],
] as const;
export type Shot = typeof EDIT[number][0];
const beats = EDIT.map(([shot, chapter, pose, time, cut]) => ({ shot, chapter, pose, time, cut }));
export const CUTS = beats.filter(b => b.cut);
const marks = [
  ...beats,
  { pose: 6.36, time: cue(11.94) },
  { pose: 6.53, time: cue(STRINGS) },
  { pose: 7.07, time: cue(12.64) },
  { pose: 7.37, time: cue(12.91) },
  { pose: 7.54, time: cue(13.13) },
  { pose: 10.21, time: cue(15.58) },
  { pose: 13.87, time: cue(18.08) },
  { pose: 18.8, time: cue(21.66) },
  { pose: 20.32, time: cue(23.72) },
  { pose: 21.54, time: cue(24.6) },
  { pose: 31.57, time: cue(30.26) },
  { pose: 34.62, time: cue(33.34) },
  { pose: 35.69, time: cue(34.20) },
  { pose: 40.21, time: cue(38.02) },
  { pose: 48.06, time: cue(43.86) },
  { pose: SNAP_POSE, time: SNAP },
  { pose: 65.5, time: END },
].sort((a, b) => a.pose - b.pose);

function mapTime(value: number, from: 'time' | 'pose', to: 'pose' | 'time') {
  const end = marks.findIndex(mark => mark[from] >= value);
  if (end < 0) return marks[marks.length - 1][to];
  if (end === 0) return marks[0][to];
  const a = marks[end - 1], b = marks[end];
  if (b.pose === 59.38) {
    // Ease into bullet time before the first flame. Integrate a linear
    // slowdown, with the same inverse for the camera and sound cues.
    const ramp = .2;
    const slow = (SNAP_POSE - b.pose) / (SNAP - b.time);
    const fast = (b.pose - a.pose - slow * ramp / 2) / (b.time - a.time - ramp / 2);
    const accel = (fast - slow) / ramp;
    const start = b.time - ramp;
    const pose = a.pose + fast * (start - a.time);
    if (from === 'time') {
      const left = b.time - value;
      return value < start ? a.pose + fast * (value - a.time) : b.pose - left * (slow + accel * left / 2);
    }
    return value < pose ? a.time + (value - a.pose) / fast
      : b.time - (Math.sqrt(slow * slow + 2 * accel * (b.pose - value)) - slow) / accel;
  }
  return a[to] + (b[to] - a[to]) * ((value - a[from]) / (b[from] - a[from]));
}

/** Schedule a sound at a mark in the choreography. */
export const atPose = (pose: number) => mapTime(pose, 'pose', 'time');
export const DOLLY = atPose(DRAGON_REACH);
export const FIRST_BREATH = atPose(DRAGON_FIRE[1]);
export const STILL = FIRST_BREATH + 3.22;

/** One asymmetric S-curve on the playback clock. The flame gains on the
 * lens for the first half, then the camera races past the ranks. Freezing
 * the actors never switches the camera to a different speed curve. */
function dollyPull(time: number) {
  const duration = STILL - DOLLY;
  const elapsed = Math.max(0, Math.min(duration, time - DOLLY));
  const u = elapsed / duration;
  // Ease into a first step as the neck tips down. Blend its distance
  // into the surge so the lens is already moving when the fire lights.
  const step = 12 * elapsed ** 2 / (elapsed + .06) / DOLLY_TRAVEL;
  const travel = u ** 2.8;
  const remaining = (3.36 * (1 - u)) ** 2.8;
  return (travel + step * remaining) / (travel + remaining);
}
export const SIGNAL_LOSS_POSE = 8.16;
export const SIGNAL_LOSS = atPose(SIGNAL_LOSS_POSE);
export const SIGNAL_SECONDS = 1.04;

export function frameAt(seconds: number) {
  const time = Math.max(0, Math.min(seconds, END));
  const t = mapTime(time, 'time', 'pose');
  let index = 0, take = 0;
  while (index + 1 < beats.length && time >= beats[index + 1].time) index++;
  while (take + 1 < CUTS.length && time >= CUTS[take + 1].time) take++;
  const { pose, shot, chapter, time: start } = beats[index];
  const local = t - pose;
  const u = local / ((beats[index + 1]?.pose ?? 65.5) - pose);
  const a = CUTS[take], b = CUTS[take + 1];
  const duration = (b?.time ?? END) - a.time;
  const elapsed = time - a.time;
  // Cut under the snow. The next shot is already moving when it fades up,
  // so the roar, the first flame and the spider keep their musical cues.
  const signalAge = time - SIGNAL_LOSS;
  const dropout = signalAge >= 0 && signalAge < SIGNAL_SECONDS;
  const fadeIn = take === 0 ? 1.4 : a.shot === 'runway' ? .85 : Math.min(.72, duration * .125);
  const fadeOut = b?.shot === 'runway' ? .72 : Math.min(.74, duration * .13);
  const reveal = a.shot === 'invasion' ? (signalAge - SIGNAL_SECONDS) / .37 : elapsed / fadeIn;
  const gain = dropout ? Math.min(1, (SIGNAL_SECONDS - signalAge) / .28)
    : Math.max(0, Math.min(1, a.shot === 'flyby' ? 1 : reveal,
      b && b.shot !== 'flyby' && a.shot !== 'park' ? (duration - elapsed) / fadeOut : 1));
  const fade = Math.max(0, Math.min(1, (time - FADE_AT) / (BLACK_AT - FADE_AT)));
  const title = Math.max(0, Math.min(1, (time - LOGO_AT) / 1.12));
  const sceneOpacity = 1 - fade * fade * (3 - 2 * fade);
  const logoOpacity = title * title * (3 - 2 * title);
  const opacity = gain * gain * (3 - 2 * gain) * sceneOpacity;
  const action = Math.min(t, SNAP_POSE);
  const pull = dollyPull(time);
  return { time, t, action, pull, index, chapter, shot, local, u, opacity, sceneOpacity, logoOpacity, dropout,
    elapsed, progress: elapsed / duration, beatTime: time - start };
}
export type Frame = ReturnType<typeof frameAt>;

/** Keep the same caption through a change in action, clear the frame for the launch and roar. */
export const CAPTIONS = {
  street: ['story.0', 'top'],
  invasion: ['story.1', 'bottom-left'],
  swarm: ['story.1', 'bottom-left'],
  flyby: ['story.2', 'bottom-left'],
  chase: ['story.2', 'bottom-left'],
  lastStand: ['story.3', 'top'],
  wreck: ['story.3', 'top'],
  runway: ['story.arrival', 'top'],
  warning: ['story.wave', 'bottom-left'],
  crossfire: ['story.built', 'top'],
  together: ['story.meant', 'bottom-left'],
  fall: ['story.meant', 'bottom-left'],
  rescue: ['story.help', 'top'],
  circle: ['story.present', 'bottom-left'],
} as const;

export function captionAt(shot: Shot) {
  return shot in CAPTIONS ? CAPTIONS[shot as keyof typeof CAPTIONS] : undefined;
}

// A continuous caption can cross several animation beats. Anchor it to
// the first one so that seeking to a still never restarts its fade.
const captionWindows = new Map<string, { start: number; duration: number }>();
beats.forEach(({ shot, time }, index) => {
  const key = captionAt(shot)?.[0];
  if (!key || captionWindows.has(key)) return;
  const next = beats.slice(index + 1).find(beat => captionAt(beat.shot)?.[0] !== key);
  const start = time + .44;
  captionWindows.set(key, { start, duration: Math.min(4.1, (next?.time ?? END) - start) });
});

export function captionSeconds(shot: Shot) {
  const c = captionAt(shot);
  return c ? captionWindows.get(c[0])!.duration : 0;
}

/** Translation-independent cue for a video overlay or a subtitled test render.
 * The video clock includes the black lead-in for the epigraph. */
export function storyAt(videoSeconds: number) {
  const fade = (t: number) => {
    const u = Math.max(0, Math.min(1, t));
    return u * u * (3 - 2 * u);
  };
  const time = videoSeconds - EPIGRAPH_SECONDS;
  if (time < .9) {
    const opacity = fade((videoSeconds - .3) / 1.6) * (1 - fade(time / .9));
    return opacity > 0 ? { key: 'story.epigraph', position: 'centre', opacity } as const : undefined;
  }
  const f = frameAt(time);
  const caption = captionAt(f.shot);
  if (!caption) return;
  const [key, position] = caption;
  const { start, duration } = captionWindows.get(key)!;
  const opacity = f.opacity * fade((time - Math.max(start, .9)) / (duration * .12))
    * fade((start + duration - time) / (duration * .13));
  if (opacity > 0) return { key, position, opacity };
}
