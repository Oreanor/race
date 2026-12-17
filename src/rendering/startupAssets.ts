/**
 * Every vehicle of the game (the garage, the shop, the traffic at its three levels) and the shared shader samples.
 * Owners release their own holds when a layer goes away during a city change.
 * A load that fails lets go too: that model comes the old way, when wanted.
 */
const pending = new Map<Promise<void>, boolean>();

/** Keep the loading screen up until `work` settles. */
export function holdStartup(work: Promise<unknown>, { required = false } = {}) {
  const settled: Promise<void> = work.then(() => {}, (error) => { console.warn(error); })
    .finally(() => { pending.delete(settled); });
  pending.set(settled, required);
  return () => { pending.delete(settled); };
}

/** After the world warm-up timeout, only the vehicles (the `required` holds) get a grace period. */
export function startupAssetsReady(timedOut = false) {
  for (const required of pending.values()) if (required || !timedOut) return false;
  return true;
}

/** Frames and tile dispatch stop in a hidden tab. Keep their deadlines on the same clock. */
export class StartupClock {
  private hiddenAt?: number;
  private hiddenMs = 0;

  now() {
    return (this.hiddenAt ?? performance.now()) - this.hiddenMs;
  }

  watch(onChange?: (hidden: boolean) => void) {
    const page = globalThis.document;
    const update = () => {
      if (page?.hidden) this.hiddenAt ??= performance.now();
      else if (this.hiddenAt !== undefined) {
        this.hiddenMs += performance.now() - this.hiddenAt;
        this.hiddenAt = undefined;
      }
      onChange?.(!!page?.hidden);
    };
    update();
    page?.addEventListener?.('visibilitychange', update);
    return () => page?.removeEventListener?.('visibilitychange', update);
  }
}
