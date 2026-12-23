/**
 * Every vehicle of the game (the garage, the shop, the traffic at its three levels) and the shared shader samples.
 * The samples hold the loading screen; the vehicles (`required`) hold the drive: they may still be
 * coming while the player looks over the landing map, never once the car moves.
 * Owners release their own holds when a layer goes away during a city change.
 * A load that fails lets go too: that model comes the old way, when wanted.
 */
/** An arrival by ticket waits this long (ms) at most for vehicles still on their way (a slow line). */
export const VEHICLES_WAIT_MS = 30_000;
/** W or M on the landing map waits this long (ms) at most for the vehicles and the streets round the spot. */
export const DRIVE_WAIT_MS = 60_000;

type Hold = { required: boolean; share?: () => number };
const pending = new Map<Promise<void>, Hold>();

/** Hold the start until `work` settles. `share`: how much of it is done, for the bar. */
export function holdStartup(work: Promise<unknown>, { required = false, share }: { required?: boolean; share?: () => number } = {}) {
  const settled: Promise<void> = work.then(() => {}, (error) => { console.warn(error); })
    .finally(() => { pending.delete(settled); });
  pending.set(settled, { required, share });
  return () => { pending.delete(settled); };
}

/** The city may be shown: its shader samples are linked. The vehicles can still be on their way. */
export function startupSamplesReady() {
  for (const { required } of pending.values()) if (!required) return false;
  return true;
}

/** Everything is in; `timedOut`: the vehicles alone (the `required` holds), which the drive waits for. */
export function startupAssetsReady(timedOut = false) {
  for (const { required } of pending.values()) if (required || !timedOut) return false;
  return true;
}

/** 0…1: how far the slowest of the holds that can tell has come. */
export function startupAssetsShare() {
  let least = 1;
  for (const { share } of pending.values()) if (share) least = Math.min(least, share());
  return least;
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
