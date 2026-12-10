// A saucer's cloak: it flickers out, faster and faster, over a fraction of a second and is gone;
// let go, it flickers back in, quicker still. While it is out of sight nothing shows where it is:
// not the hull, nor its map marker, nor its health.

/** flickering out (s) */
export const CLOAK_OUT_S = 0.8;
/** flickering back in (s) */
export const CLOAK_IN_S = 0.3;

export class Cloak {
  /** cloaked (or going) */
  on = false;
  /** when it last turned on or off (s, the caller's clock) */
  private since = -Infinity;

  /** Ask for the cloak on or off at time `now` (s). */
  set(on: boolean, now: number) {
    if (on === this.on) return;
    // turned back midway: start the other way from as far as it had got, so it does not jump
    const t = now - this.since;
    const span = on ? CLOAK_OUT_S : CLOAK_IN_S, other = on ? CLOAK_IN_S : CLOAK_OUT_S;
    const done = Number.isFinite(t) ? Math.min(1, t / other) : 1;
    this.on = on;
    this.since = now - (1 - done) * span;
  }

  /** Fully out of sight: no marker, no health shown, nobody aims at it. */
  hidden(now: number) { return this.on && now - this.since >= CLOAK_OUT_S; }

  /** The field's interference over the hull (0…1): through the flicker, strongest midway. */
  glitch(now: number) {
    const t = now - this.since;
    const span = this.on ? CLOAK_OUT_S : CLOAK_IN_S;
    if (!(t >= 0 && t < span)) return 0;
    return Math.min(1, 0.6 + Math.sin(Math.PI * t / span) * 0.6);
  }

  /** Drawn this frame (a flicker that goes out more and more, or comes back in). */
  visible(now: number) {
    const t = now - this.since;
    const span = this.on ? CLOAK_OUT_S : CLOAK_IN_S;
    if (!(t < span)) return !this.on;
    const p = Math.max(0, t / span);
    // the flicker quickens as it goes: from about 5 to 30 times a second
    const phase = 2 * Math.PI * (5 * t + 12.5 * t * t / span);
    const gone = this.on ? p : 1 - p;
    return Math.sin(phase) > 2 * gone - 1;
  }
}
