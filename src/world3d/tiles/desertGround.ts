// Where untagged open land is desert, not grass. OSM rarely outlines a desert (Giza's plateau is
// left blank), and the map's ground under no landuse is grass; map makers paint it from satellite
// land cover. This is the cheap stand-in: the hot and cold deserts as rough boxes (lng, lat), from
// the Köppen BW zones by eye, NOT surveyed. Farms, parks and towns OSM does outline keep their colours.

/** west, south, east, north (degrees) */
const DESERTS: readonly [number, number, number, number][] = [
  [-17, 15.5, 34, 30.8], // the Sahara, to the Nile's mouths (the Delta's fields are outlined)
  [34.4, 12.8, 59.5, 30.3], // Sinai and Arabia
  [36.6, 30.3, 46.5, 34.3], // the Syrian desert
  [52, 27.5, 61.5, 34], // the Dasht-e Kavir and Lut
  [52.5, 37.5, 66, 44], // the Karakum and Kyzylkum
  [68.5, 24.5, 72.8, 29.5], // the Thar
  [76, 36.8, 90, 40.8], // the Taklamakan
  [93, 39.5, 111, 44.8], // the Gobi
  [-116.6, 31.5, -110.3, 36.5], // the Mojave and Sonoran
  [-115, 23.5, -109.8, 31.5], // Baja California and Sonora
  [-108, 25.5, -103.5, 32.3], // the Chihuahuan
  [-71.4, -27, -69, -18.5], // the Atacama
  [-80.5, -18, -76.6, -5.5], // the Peruvian coast
  [12, -27.5, 20, -17.5], // the Namib and Kalahari
  [118, -30.5, 141, -20.5], // the Australian interior
];

/** how far in from a box's edge (degrees) the ground is wholly sand: it fades from grass over this */
const FADE = 0.35;

/** Whether a tile's box (degrees) reaches any of them; a hair over, for the last bits of its points' places. */
export function nearDesert(west: number, south: number, east: number, north: number) {
  const hair = 1e-3;
  return DESERTS.some(([w, s, e, n]) => east + hair > w && west - hair < e && north + hair > s && south - hair < n);
}

/** 0 (grass) to 1 (desert) at a point. */
export function desertness(lng: number, lat: number) {
  let best = 0;
  for (const [w, s, e, n] of DESERTS) {
    const inside = Math.min(lng - w, e - lng, lat - s, n - lat);
    if (inside > 0) best = Math.max(best, Math.min(1, inside / FADE));
    if (best === 1) break;
  }
  // smooth, so no line shows where the fade begins
  return best * best * (3 - 2 * best);
}
