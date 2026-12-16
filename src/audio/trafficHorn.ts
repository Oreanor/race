/** Press and release times in seconds. Impatient drivers repeat a tap followed by a held note. */
const rhythms = {
  double: [0, 0.15, 0.27, 0.46],
  insistent: [0, 0.13, 0.23, 1.18, 1.49, 1.63, 1.73, 2.51],
} as const;

export type HornCall = { kind: keyof typeof rhythms; at: number };

export function activeHorn(call: HornCall | undefined, now: number) {
  if (!call || now < call.at) return;
  const beats = rhythms[call.kind];
  const elapsed = (now - call.at) / 1000;
  if (elapsed < beats[beats.length - 1]) return { beats, elapsed };
}
