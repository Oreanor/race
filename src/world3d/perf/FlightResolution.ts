/**
 * What a frame is drawn with, best first. A slow frame gives up multisampling before any
 * resolution: over a dense city on a laptop's built-in graphics four samples a pixel cost more
 * than a quarter of the pixels did, and the full picture with its edges smoothed in the last
 * pass (PostFx) is sharper than a multisampled one drawn small and stretched.
 *
 * `haze`: the share kept of the distance the haze is pushed out in flight (ThreeMap: the
 * fog, and the tiles loaded and drawn out to it). It is the last thing to go, and only for a
 * frame that stays under 30 a second with everything else given up: a plane over a city draws
 * twice the land a car does. On the ground the same steps take back the high quality setting's
 * extra metres (ThreeMap.reachNow): without them a car's ladder ended at scale 0.76.
 */
export type FrameLevel = { readonly scale: number; readonly multisample: boolean; readonly haze: number };

/** `over`: the average frame (ms) that has to be exceeded to step down to this level */
const LEVELS: readonly (FrameLevel & { readonly over: number })[] = [
  { scale: 1, multisample: true, haze: 1, over: 0 },
  { scale: 1, multisample: false, haze: 1, over: 26 },
  { scale: 0.88, multisample: false, haze: 1, over: 26 },
  { scale: 0.76, multisample: false, haze: 1, over: 26 },
  { scale: 0.76, multisample: false, haze: 0.55, over: 36 },
  { scale: 0.76, multisample: false, haze: 0.2, over: 36 },
];

/**
 * Keep the configured resolution unless the driving view is consistently missing its frame budget.
 * The flat map stays sharp without discarding the driving level.
 */
export class FlightResolution {
  private level = 0;
  private drivingLevel = 0;
  private longGap = false;
  private lastFrame: number | null = null;
  private average = 16.7;
  private slowFor = 0;
  private fastFor = 0;

  get scale() { return LEVELS[this.level].scale; }
  get current(): FrameLevel { return LEVELS[this.level]; }

  /** Pausing keeps the driving render targets and excludes the gap on resume. */
  hold(now: number): FrameLevel {
    if (this.lastFrame != null) this.lastFrame = now;
    return this.current;
  }

  update(now: number, active: boolean): FrameLevel {
    const previous = this.lastFrame;
    this.lastFrame = active ? now : null;
    const gap = previous != null && now - previous > 250;
    const pause = gap && !this.longGap;
    this.longGap = active && gap;
    if (!active || previous == null || pause) {
      this.average = 16.7;
      this.slowFor = this.fastFor = 0;
      if (!active && previous != null) this.drivingLevel = this.level;
      if (!active) this.level = 0;
      else if (previous == null) this.level = this.drivingLevel;
      return this.current;
    }

    // Ignore a single suspension. Repeated stalls are load, with bounded weight.
    const elapsed = Math.min(250, now - previous);
    this.average += (elapsed - this.average) * (1 - Math.exp(-elapsed / 340));
    const next = LEVELS[this.level + 1];
    this.slowFor = next && this.average > next.over ? this.slowFor + elapsed : 0;
    // back up a step once the frame is well under what took it down (a quarter under): from
    // the haze steps that is 27 ms, not 19. One slow burst while the city loaded used to take
    // it to the bottom, and a frame of 20-22 ms kept it there for the whole drive.
    this.fastFor = this.average < Math.max(19, LEVELS[this.level].over * 0.75) ? this.fastFor + elapsed : 0;
    if (next && this.slowFor >= 850) {
      this.level++;
      this.slowFor = this.fastFor = 0;
    } else if (this.level > 0 && this.fastFor >= 2600) {
      this.level--;
      this.slowFor = this.fastFor = 0;
    }
    return this.current;
  }
}
