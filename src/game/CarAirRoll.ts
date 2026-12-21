export const TAP_WINDOW_MS = 330;
const ROLL_SECONDS = 0.65;

/** A wheeled car starts the roll in the air and finishes it even after touchdown. */
export class CarAirRoll {
  private lastTap: { key: 'KeyA' | 'KeyD'; at: number } | null = null;
  private active: { side: number; elapsed: number } | null = null;

  get rolling() { return this.active !== null; }

  tap(key: 'KeyA' | 'KeyD', at: number, airborne: boolean) {
    if (!airborne || this.active) return;
    if (this.lastTap?.key !== key || at - this.lastTap.at > TAP_WINDOW_MS) {
      this.lastTap = { key, at };
      return;
    }
    this.lastTap = null;
    this.active = { side: key === 'KeyA' ? -1 : 1, elapsed: 0 };
  }

  step(dt: number, airborne: boolean) {
    if (!airborne) this.lastTap = null;
    if (!this.active) return;
    this.active.elapsed += dt;
    if (this.active.elapsed >= ROLL_SECONDS) this.active = null;
  }

  get angle() {
    if (!this.active) return 0;
    const t = this.active.elapsed / ROLL_SECONDS;
    return this.active.side * Math.PI * 2 * t * t * (3 - 2 * t);
  }

  reset() {
    this.lastTap = null;
    this.active = null;
  }
}
