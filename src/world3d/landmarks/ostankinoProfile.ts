// The Ostankino tower's measured outline (docs/OCR_LANDMARKS_TASKS.md, 015), shared by the model
// (landmarks/ostankinoTower) and its colliders (landmarks/registry). No three.js: the tile worker
// reads the registry.
//
// Measured (RIA Novosti infographic, 2012, supplied by the user; heights agree with the OSM
// building parts of the tower): 540 m in all; the concrete up to 385.5 m; the cone 63 m high on
// ten legs, 60.6 m across between them (mean), the shaft 18.3 m across at 63 m and 8.2 m at the
// top of the concrete, a 7.5 m inner shaft inside the cone; balconies and rings at 147, 243–253
// (equipment), 269, 328–334 (restaurant) and 337 m (main observation deck, 23 m across); the
// steel antenna 4.0 m thick low down, 1.7 m high up, with platforms at 421, 454, 478, 503 and
// 523 m. The arches' height and the rings' depths are read off the photo: estimated.

export const OSTANKINO = {
  coneTop: 63,
  /** mean radius between the legs at the ground (60.6 m across) */
  coneFoot: 30.3,
  /** the shaft's radius at the cone's top and at the top of the concrete */
  shaftLow: 9.15,
  shaftHigh: 4.1,
  concreteTop: 385.5,
  top: 540,
  legs: 10,
  /** the arches between the legs: where they spring and their point */
  archSpring: 5,
  archApex: 17,
} as const;

/** the cone's outer radius at height y */
export const coneRadius = (y: number) => OSTANKINO.coneFoot + (OSTANKINO.shaftLow - OSTANKINO.coneFoot) * Math.min(1, y / OSTANKINO.coneTop);
/** the shaft's outer radius at height y (above the cone) */
export const shaftRadius = (y: number) => OSTANKINO.shaftLow + (OSTANKINO.shaftHigh - OSTANKINO.shaftLow) * (y - OSTANKINO.coneTop) / (OSTANKINO.concreteTop - OSTANKINO.coneTop);
