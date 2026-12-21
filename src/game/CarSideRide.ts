import { TAP_WINDOW_MS } from './CarAirRoll.ts';
import { kmhToMs } from './units.ts';

type Key = 'KeyA' | 'KeyD';
const DEG = Math.PI / 180;
const RISE = 0.42, SETTLE = 0.32;
const SWAY = 1.5 * DEG;
const MIN_ENTRY_SPEED = kmhToMs(50);

// The models don't specify mass distribution. Estimate the centre just
// below mid-height, and balance it over the line between the tyre shoulders.
export const massHeight = (height: number) => height * 0.45;

/** Hold the second tap to ride the tyres on that side. Positive roll lowers
 * the right wheels (the scene's local +x points to the driver's left). */
export class CarSideRide {
  private lastTap: { key: Key; at: number } | null = null;
  private held: Key | null = null;
  private progress = 0;
  private phase = 0;
  angle = 0;
  // The installed road model supplies these in metres.
  width = 1.9;
  height = 1.5;
  private left = 0;
  private right = 0;

  fitTyres(tyres: readonly { x: number; shoulder: number }[]) {
    const reach = (side: number) => {
      const pair = tyres.filter(tyre => tyre.x * side > 0);
      return pair.reduce((sum, tyre) => sum + Math.abs(tyre.x) + tyre.shoulder, 0) / (pair.length || 1);
    };
    this.left = reach(1);
    this.right = reach(-1);
  }

  private get support() { return (this.progress < 0 ? this.left : this.right) || this.width / 2; }
  private get balance() { return Math.atan2(this.support, massHeight(this.height)); }

  tap(key: Key, at: number, speed: number) {
    if (this.held) return;
    // Both taps need a run-up. Braking in a narrow gap must not drop the car.
    if (speed < MIN_ENTRY_SPEED) {
      this.lastTap = null;
      return;
    }
    if (this.lastTap?.key !== key || at - this.lastTap.at > TAP_WINDOW_MS) {
      this.lastTap = { key, at };
      return;
    }
    this.lastTap = null;
    this.held = key;
  }

  release(key: string) {
    if (this.held === key) this.held = null;
  }

  /** While balancing, the held key must not also steer the car in circles. */
  driveKeys(keys: Set<string>) {
    if (!this.held) return keys;
    const drive = new Set(keys);
    drive.delete(this.held);
    return drive;
  }

  get active() { return this.held !== null || this.progress !== 0; }

  step(dt: number, keys: ReadonlySet<string>, blocked?: (canSlide: boolean) => boolean) {
    if (this.held && !keys.has(this.held)) this.held = null;
    const wanted = this.held === 'KeyA' ? -1 : this.held === 'KeyD' ? 1 : 0;
    const previous = this.progress, angle = this.angle;
    const lowering = previous !== 0 && wanted !== Math.sign(previous);
    const target = lowering ? 0 : wanted;
    const step = dt / (lowering ? SETTLE : RISE);
    this.progress += Math.sign(target - previous) * Math.min(step, Math.abs(target - previous));
    const p = this.progress * Math.abs(this.progress) * (3 - 2 * Math.abs(this.progress));
    if (!lowering) this.phase += dt * 5;
    this.angle = p * (this.balance + SWAY * Math.sin(this.phase));
    // At a steep angle stay propped on the wall. Lower down the tyres
    // can slip outwards, but only if the other side has room.
    if (previous !== this.progress && blocked?.(lowering && Math.abs(this.angle) <= Math.PI / 4)) {
      this.progress = previous;
      this.angle = angle;
    }
    if (!this.progress) this.phase = 0;
  }

  /** Reserve the full sway envelope so the rocking roof never catches a wall.
   * Preserve the ordinary 2.4 m wall margin at rest. Length stays unchanged. */
  get clearance() {
    if (!this.angle) return undefined;
    const limit = this.balance - SWAY;
    const tilt = Math.min(Math.abs(this.angle), limit);
    const c = Math.cos(tilt), s = Math.sin(tilt);
    const blend = tilt / limit;
    const cg = massHeight(this.height);
    // Project the tyre edge and the narrower roof separately about the mass centre.
    const half = Math.max(this.support * c + cg * s, this.width * 0.36 * c + (this.height - cg) * s);
    return {
      width: 2.4 + (2 * half - 2.4) * blend,
      height: this.width * s + this.height * c,
    };
  }

  clearInput() {
    this.lastTap = null;
    this.held = null;
  }

  reset() {
    this.clearInput();
    this.progress = this.phase = this.angle = 0;
  }
}
