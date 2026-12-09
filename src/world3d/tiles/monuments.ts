// The city's statues: sculpted models (public/models/monuments), each a bronze on its own
// stone base in one mesh. The worker picks one per monument on the map and plans its
// footprint; the renderer loads the model and cuts it at the base's top (stone below, a
// bronze that can be knocked off above).

export type Monument = {
  /** file in /models/monuments */
  file: string;
  /** the sculpture with its own low base, metres */
  height: number;
  /** the stone pedestal it is raised on, metres (the sculptor gave them only a low step) */
  plinth: number;
  /** where the base ends, as a share of the height (the model's own base, measured) */
  split: number;
  /** turn about the vertical that makes the model face +Z */
  yaw: number;
  /** the base's half sizes across and along (after the turn), metres: what a car stops at */
  half: [number, number];
  /** on horseback: too heavy to be thrown, it only tips */
  rider?: boolean;
};

export const MONUMENTS: readonly Monument[] = [
  { file: 'king.glb', height: 4.4, plinth: 1.7, split: 0.16, yaw: 0, half: [1.07, 1.05] },
  { file: 'writer.glb', height: 4.4, plinth: 1.9, split: 0.144, yaw: 0, half: [0.91, 0.91] },
  { file: 'rider.glb', height: 4.8, plinth: 2.1, split: 0.131, yaw: -Math.PI / 2, half: [0.83, 1.51], rider: true },
  { file: 'seated.glb', height: 4.0, plinth: 0.9, split: 0.124, yaw: 0, half: [1.78, 1.75] },
  { file: 'victory.glb', height: 4.6, plinth: 2.3, split: 0.11, yaw: 0, half: [0.92, 1.0] },
];

/** The top of a monument's base (pedestal and the sculpture's own step) over the ground, metres. */
export function monumentBaseTop(m: Monument) { return m.plinth + m.height * m.split; }

/** A monument's top over the ground, metres. */
export function monumentHeight(m: Monument) { return m.plinth + m.height; }

/** What statues are made of, sRGB: bronzes brown, red and green with age, cast iron, white marble. */
export const STATUE_TONES = ['#5a4a33', '#8a5230', '#a06a3a', '#3f6b58', '#2f4a3c', '#55755f', '#34322f', '#e6e2d8', '#d9d3c6'] as const;
/** And their pedestals: pale limestone, grey and dark granite, red granite, sandstone. */
export const PLINTH_TONES = ['#c9c1b3', '#9a9893', '#6b6a68', '#8c6355', '#bfa98a', '#dcd8cf'] as const;

/** The materials of the statue at a spot: indices into STATUE_TONES and PLINTH_TONES. */
export function monumentTones(seed: number): [number, number] {
  let h = (Math.abs(Math.floor(seed)) ^ 0x51ed270b) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return [h % STATUE_TONES.length, (h >>> 8) % PLINTH_TONES.length];
}

/** Which statue stands at a spot: any of them, the same one every time for the same spot. */
export function monumentAt(seed: number) {
  let h = (Math.abs(Math.floor(seed)) + 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) % MONUMENTS.length;
}
