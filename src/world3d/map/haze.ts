// How far the haze stands, how it thickens on the way there and where the sky comes down to it.
// The map works these out every frame (ThreeMap.render); the shaders thicken it by the same
// formula (hazeShare: HAZE_SHARE in shaders/skyLight.ts).

/** Every number of the haze that is a matter of taste or of what the machine can bear. */
export const HAZE = {
  // The shape. An even smoothstep lay half over everything from three quarters of the way on.
  /** it starts at this share of the way to its edge */
  start: 0.6,
  /** 1: faint for long and firm at the edge (the way squared); 3: the even smoothstep */
  even: 1,
  /** it lies on the land: a metre higher it starts this many metres later, so towers stand out of it … */
  lift: 1.5,
  /** … by this many metres at most, and by this share of the way from its start to its edge */
  liftMost: 500,
  liftShare: 0.4,
  /** houses are left out where this much of them is haze */
  gone: 0.939,

  // The distance, m. The settings put the edge somewhere (ThreeMap.render); a firmer haze lets the
  // houses be seen nearer to it, so at this share of the way as many are drawn as before.
  same: 0.95,
  /**
   * Medium goes on from there, in flight and in a car, over the tiles that are loaded further than it
   * used to look. Its far land is cheap: 1800 m more were 2 ms of the card's 17 over Manhattan. On High
   * 1200 m were 13 of 54, so High and Ultra stay, and Low is for a machine with nothing to spare.
   */
  outFlight: 950,
  outCar: 630,
  /** it ends this far inside the land that is ready */
  inside: 100,
  /** never nearer than this in flight, whatever is missing: the plane itself must stay clear of it */
  least: 850,
  /** m/s out over land that has just come (its houses come up after it) and in from land no longer asked for */
  outSpeed: 250,
  inSpeed: 600,
  /** a gap in the land outside the picture: free up to this angle past its edge, then further by so many m a radian */
  sideFree: 0.09,
  sideMetres: 4000,
  /** the camera sees this far past the edge */
  plane: 100,

  // The sky comes down to the edge of the land: from high up that is well under level.
  /** at most this far, radians (a haze pulled in close under a plane) */
  dipMost: 0.25,
  /** seconds for the sky to follow the edge as it breathes in and out, and the height of the land there */
  edgeCalm: 20,
  landCalm: 3,
};

/** The haze as the shaders have it: uFogNear, uFogFar and uHaze (lift, most, land, even). */
export type HazeShape = { near: number; far: number; lift: number; most: number; land: number; even: number };

const thick = (t: number, even: number) => t * t * (even - (even - 1) * t);

/** How the haze is drawn when its edge stands at `far`: it starts at `was` in the old shape. */
export function hazeShape(far: number, land = 0, was?: number): HazeShape {
  if (was != null) return { near: was, far, lift: 0, most: 0, land: 0, even: 3 };
  const near = far * HAZE.start;
  return { near, far, lift: HAZE.lift, most: Math.min(HAZE.liftMost, (far - near) * HAZE.liftShare), land, even: HAZE.even };
}

/** The share of haze in front of a point `distance` m from the eye and `y` high: HAZE_SHARE on the processor. */
export function hazeShare(distance: number, y: number, { near, far, lift, most, land, even }: HazeShape) {
  const from = near + Math.min(most, Math.max(0, (y - land) * lift));
  return thick(Math.min(1, Math.max(0, (distance - from) / Math.max(1, far - from))), even);
}

/** From here on at least HAZE.gone of anything is haze, however high it stands: no use drawing houses. */
export function hazeGone({ near, far, most, even }: HazeShape) {
  let low = 0, high = 1;
  for (let i = 0; i < 24; i++) {
    const t = (low + high) / 2;
    if (thick(t, even) < HAZE.gone) low = t; else high = t;
  }
  return near + most + (far - near - most) * high;
}

/** What the picture shows of the land: the way it looks (rad from north) and how far to each side (rad). */
export type LandView = { heading: number; half: number };

/** That for a camera: `pitch` from straight down and `fov` in degrees. The lower corners see furthest aside. */
export function landView(bearing: number, pitch: number, fov: number, aspect: number): LandView {
  const tan = Math.tan(fov * Math.PI / 360), down = pitch * Math.PI / 180;
  return { heading: bearing * Math.PI / 180, half: Math.atan2(tan * aspect, Math.sin(down) - Math.cos(down) * tan) };
}

/**
 * How much further off than it is a gap in the land counts (m) for standing out of the picture: a
 * square `span` wide, its south-west corner `east` and `north` of the eye. A plane flies over
 * unfinished land for ever: held by every gap all round, the haze stood close ahead for tiles missing
 * behind. Turning brings them back gradually, before they are seen.
 */
export function gapAside(east: number, north: number, span: number, view: LandView) {
  if (east <= 0 && north <= 0 && east + span >= 0 && north + span >= 0) return 0;
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < 4; i++) {
    const a = Math.atan2(east + (i & 1 ? span : 0), north + (i & 2 ? span : 0)) - view.heading;
    const off = Math.atan2(Math.sin(a), Math.cos(a));
    low = Math.min(low, off);
    high = Math.max(high, off);
  }
  // (one across the line straight behind has its corners at both ends)
  const off = high - low > Math.PI || low > 0 || high < 0 ? Math.min(Math.abs(low), Math.abs(high)) : 0;
  return Math.max(0, off - view.half - HAZE.sideFree) * HAZE.sideMetres;
}

/** How far the loaded circle reaches in the picture from a point `east` and `north` m of its middle. */
export function circleAhead(east: number, north: number, radius: number, view: LandView) {
  const half = Math.min(Math.PI, view.half + HAZE.sideFree);
  let least = Infinity;
  for (let i = -2; i <= 2; i++) {
    const a = view.heading + half * i / 2, along = east * Math.sin(a) + north * Math.cos(a);
    const room = radius * radius - east * east - north * north + along * along;
    least = Math.min(least, room > 0 ? Math.sqrt(room) - along : 0);
  }
  return Math.max(0, least);
}

export type HazeHold = {
  /** where the settings put the edge, and how much further it may go over land that is there */
  base: number;
  out: number;
  /** in the picture: the nearest land that is not ready, and the end of what is loaded at all */
  ready: number;
  end: number;
  /** a plane sees every gap from above: only it has the haze come nearer than `base` for them */
  flying: boolean;
};

/** The edge of the haze through a drive: at once in from land that is not there, gradually out over new land. */
export class HazeEdge {
  at = 0;

  step(dt: number, { base, out, ready, end, flying }: HazeHold) {
    const aim = Math.min(base + out, end - HAZE.inside);
    const eased = this.at ? Math.min(this.at + HAZE.outSpeed * dt, Math.max(this.at - HAZE.inSpeed * dt, aim)) : aim;
    return this.at = Math.max(flying ? HAZE.least : base, Math.min(ready - HAZE.inside, eased));
  }
}

/**
 * How far the sky comes down (radians, as the sine): to where the land ends in the haze. Between that
 * and level there was nothing but a flat band of haze, 6° of it under a plane, and the sun set into
 * its upper edge. Eased, or the sun would bob as the edge breathes over tiles still being built.
 */
export class SkyEdge {
  /** the height of the land out there, m, and how far off the edge is taken to be */
  land = Number.NaN;
  far = 0;
  private aim = Number.NaN;

  /** `land`: the height just looked up, or null when it was not or is not known */
  step(dt: number, far: number, land: number | null) {
    this.far = this.far ? this.far + (far - this.far) * (1 - Math.exp(-dt / HAZE.edgeCalm)) : far;
    if (land != null) this.aim = land;
    // (another place, over a jump across the world: taken at once)
    if (!(Math.abs(this.aim - this.land) < 300)) this.land = this.aim;
    else this.land += (this.aim - this.land) * (1 - Math.exp(-dt / HAZE.landCalm));
  }

  /** For an eye this high, m. */
  dip(eye: number) {
    const drop = (eye - this.land) / this.far;
    return drop > 0 ? Math.min(HAZE.dipMost, drop) : 0;
  }
}

/** Where in the picture a direction of the sky is seen, the sky standing `dip` lower: skyPlace of the shaders. */
export function skyPlace<T extends { x: number; y: number; z: number }>(dir: T, dip: number, out: T) {
  const rise = dip * dir.y, k = rise + Math.sqrt(1 - dip * dip + rise * rise);
  out.x = dir.x * k; out.y = dir.y * k - dip; out.z = dir.z * k;
  return out;
}
