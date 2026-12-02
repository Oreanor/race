const SCALES = [1, 0.88, 0.76];

/**
 * Keep the configured resolution unless the driving view is consistently missing its frame budget.
 * The caller turns it off for the flat map, which stays sharp and resets the scale.
 */
export class FlightResolution {
  private level = 0;
  private lastFrame: number | null = null;
  private average = 16.7;
  private slowFor = 0;
  private fastFor = 0;

  get scale() { return SCALES[this.level]; }

  update(now: number, active: boolean) {
    const previous = this.lastFrame;
    this.lastFrame = active ? now : null;
    if (!active || previous == null || now - previous > 250) {
      this.average = 16.7;
      this.slowFor = this.fastFor = 0;
      if (!active) this.level = 0;
      return this.scale;
    }

    const elapsed = now - previous;
    this.average += (elapsed - this.average) * (1 - Math.exp(-elapsed / 340));
    this.slowFor = this.average > 26 ? this.slowFor + elapsed : 0;
    this.fastFor = this.average < 19 ? this.fastFor + elapsed : 0;
    if (this.level < SCALES.length - 1 && this.slowFor >= 850) {
      this.level++;
      this.slowFor = this.fastFor = 0;
    } else if (this.level > 0 && this.fastFor >= 2600) {
      this.level--;
      this.slowFor = this.fastFor = 0;
    }
    return this.scale;
  }
}
