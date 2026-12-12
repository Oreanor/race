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
  /** the shield burnt the bar this step: it does not refill */
  private drained = false;
  /** the shield ran the bar dry while held: it waits to be let go */
  private shieldSpent = false;

  /** One step of the shield held (call before tick): it burns the same bar; false once dry. */
  shield(dt: number, held: boolean, burnSeconds: number) {
    if (!held) { this.shieldSpent = false; return false; }
    if (this.shieldSpent || this.level <= 0) { this.shieldSpent = true; return false; }
    this.level = Math.max(0, this.level - dt / burnSeconds);
    this.drained = true;
    if (this.level <= 0) this.shieldSpent = true;
    return true;
  }

  /** a hit the shield took: this much more of the bar (0…1) */
  absorb(cost: number) { this.level = Math.max(0, this.level - cost); }

  /** One step of requested boost. Vehicles that recharge only on landing can pause refill. */
  tick(dt: number, held: boolean, can = true, burnSeconds = NITRO_BURN_S, refill = true) {
    if (!held) this.spent = false;
    this.active = held && can && this.available;
    if (this.active) {
      this.level = Math.max(0, this.level - dt / burnSeconds);
      if (this.level <= 0) { this.spent = true; this.active = false; }
    } else if (refill && !this.drained) this.level = Math.min(1, this.level + dt / NITRO_REFILL_S);
    this.drained = false;
    return this.active;
  }
}
