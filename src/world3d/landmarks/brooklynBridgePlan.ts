// The deck and pedestrian walk belong to the road network. In this frame
// x follows the deck towards Brooklyn, z crosses the carriageways.
export const BROOKLYN = {
  towers: [-268, 207],
  anchors: [-388, 327],
  cableZ: 16.8,
  saddle: 82,
  crown: 85,
  pierZ: 19.5,
  halfPier: 3,
  halfDepth: 6.5,
  // The roads climb gently from Manhattan. The raised walk lies at 24.5 m.
  road: (x: number) => 18.3 + .0025 * x,
} as const;

/** Leave both carriageways and the upper walk open through each tower. */
export function brooklynBridgeSolids() {
  return BROOKLYN.towers.flatMap(x => {
    const section = (z: number, half: number, base: number, top: number, depth: number = BROOKLYN.halfDepth) => {
      const ring: [number, number][] = [[x - depth, z - half], [x + depth, z - half],
        [x + depth, z + half], [x - depth, z + half]];
      return { rings: [ring], base, top };
    };
    return [
      section(0, 23.5, 0, 14, 8),
      ...[-1, 1].flatMap(side => [
        section(side * BROOKLYN.pierZ, BROOKLYN.halfPier, 14, BROOKLYN.crown),
        section(side * 2.2, .4, 14, 34),
      ]),
      section(0, 2.6, 34, 68),
      section(0, 16.5, 68, 80),
    ];
  });
}
