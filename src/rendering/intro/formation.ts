// Where everyone stands on the waterfront in the final frame, metres on the stage. The still
// editor (/intro-final) numbers the vehicles in this order: the ranks, the patrols, the fire truck.

/** A walker, a tank or a heavy walker by its place in the volley; null: it sits this shot out. */
export const ranks: ([x: number, z: number] | null)[] = [
  [-8.72, 127.79], [-28.54, 123.89], null, [19.7, 123.86], [10.6, 105.48], [37.45, 114.84],
  [-29.62, 95.42], [-17.22, 99.58], [4.24, 113.97], [-5.02, 101.25], [20.9, 87.62], [34.7, 80.74],
  [-18.42, 145.21], [11.88, 150.7],
];

/** The patrol cars behind the ranks; null: one that stays behind at the fire. */
export const posts: ([x: number, z: number, yaw: number, size: number] | null)[] = [
  null, [18, 166.04, -1.39, 1.21],
  null, [3.64, 168.88, .88, 1.21],
  null, [-4.51, 163.14, -1.6, 1.13],
  [10.53, 164.55, -1.52, 1.13], [-27.17, 164.83, 1.35, 1.18],
  // The coupe at an angle to the other patrols.
  [-10.52, 163.68, 2.59, 1.1], [-16.81, 163.99, -2.47, 1.14],
];

export const TRUCK = [.71, 147.82] as const;

/** How many vehicles the film has here. The editor's extra ones are numbered on from it. */
export const FORMATION = ranks.length + posts.length + 1;

/** The line across the quay that the middle jet and the camera's orbit are aimed by. */
export const FRONT_Z = 91;
