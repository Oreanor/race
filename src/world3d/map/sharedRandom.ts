// Chance that comes out the same for every player: seeded by what it is about (a prop's key, the
// place of a mark), not Math.random. A fence panel knocked down, a bullet hole, a soot stain told to
// another player over the network (net/worldDamage) then look there just as they do here.

/** Numbers in [0, 1), the same run of them for the same seed (mulberry32). */
export function seededRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A seed from a name (FNV-1a). */
export function keySeed(key: string) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A seed from a place: lng/lat to about a centimetre, the height to a centimetre. */
export function placeSeed(at: readonly [number, number], altitude: number) {
  return keySeed(`${Math.round(at[0] * 1e7)},${Math.round(at[1] * 1e7)},${Math.round(altitude * 100)}`);
}
