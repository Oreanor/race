// The boost bar burns while boost is held and refills by itself when it is let go.

/** default time to burn a full bar (s) */
export const NITRO_BURN_S = 10;
/** an empty bar refills in this long (s) */
export const NITRO_REFILL_S = 20;

export class Nitro {
  /** 0…1 left in the bar */
  level = 1;
  /** burning this step */
  active = false;
  /** ran dry with the boost still held: it waits to be let go (else every refilled drop would flicker it on) */
  private spent = false;
  get available() { return !this.spent && this.level > 0; }

  /** One step of requested boost. Vehicles that recharge only on landing can pause refill. */
  tick(dt: number, held: boolean, can = true, burnSeconds = NITRO_BURN_S, refill = true) {
    if (!held) this.spent = false;
    this.active = held && can && this.available;
    if (this.active) {
      this.level = Math.max(0, this.level - dt / burnSeconds);
      if (this.level <= 0) { this.spent = true; this.active = false; }
    } else if (refill) this.level = Math.min(1, this.level + dt / NITRO_REFILL_S);
    return this.active;
  }
}
