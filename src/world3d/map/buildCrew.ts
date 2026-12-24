/**
 * How many tiles are built at once.
 *
 * On a laptop the processor and the graphics card share one power budget and one memory: every
 * builder at work makes each frame dearer (the same still view took the card 26 ms while four
 * tiles were being built and 12 ms once they were in). So past the loading screen a tile waits
 * for its turn. Each one not there yet has a time left: until the player comes so near that its
 * lack would show. One builder takes them, the most pressing first; a second and a third join
 * only when fewer would not have them all ready in time. A drive round town keeps to one
 * builder, a plane at 800 km/h or a map just opened on new ground takes them all.
 */

/** A tile not there yet: how long (s) until its lack would show, and how long (s) a builder needs for it. */
export type Unbuilt = { key: string; left: number; build: number };

/** its bytes come in before the build and its meshes go up to the card after it: so long (s) together */
export const AROUND_BUILD_S = 3;

/**
 * The time left to a tile `distance` m away whose lack shows at `edge` m, for someone going straight at it (m/s).
 * `later`: how far off it will be by the time it could be there. One left behind and out of sight by then can wait.
 */
export function timeLeft(distance: number, edge: number, speed: number, later = distance) {
  if (later > distance && later > edge) return Infinity;
  return Math.max(0, (distance - edge) / Math.max(speed, 1) - AROUND_BUILD_S);
}

/** For each of them: it is begun only while fewer builders than this are at work. */
export function buildersFor(unbuilt: Unbuilt[], crew: number) {
  const soonest = [...unbuilt].sort((a, b) => a.left - b.left);
  let work = soonest.reduce((sum, tile) => sum + tile.build, 0);
  let need = 1;
  const builders = new Map<string, number>();
  // from the last to the first: whoever is needed for a later one is needed for those before it too
  for (const { key, left, build } of soonest.reverse()) {
    need = Math.max(need, left > 0 ? Math.ceil(work / left) : crew);
    builders.set(key, Math.min(crew, need));
    work -= build;
  }
  return builders;
}
