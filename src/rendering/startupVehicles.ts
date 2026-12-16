import { StartupClock } from './startupAssets.ts';

function afterVisibleTime(ms: number, run: () => void) {
  const clock = new StartupClock();
  const deadline = clock.now() + ms;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = clock.watch(hidden => {
    clearTimeout(timer);
    if (!hidden) timer = setTimeout(run, Math.ceil(deadline - clock.now()));
  });
  return () => { stop(); clearTimeout(timer); };
}

/** Bound shared work before caching it, so a retry never rejoins a stuck promise. */
export function modelDeadline<T>(work: Promise<T>, abort: () => void): Promise<T> {
  let cancel: () => void;
  const timeout = new Promise<never>((_, reject) => {
    cancel = afterVisibleTime(30_000, () => {
      reject(new Error('Vehicle preparation timed out'));
      abort();
    });
  });
  return Promise.race([work, timeout]).finally(() => cancel());
}

/** Retry just the failed step once. Live vehicles can still load on demand. */
export class StartupVehicles {
  private disposed = false;
  private cancelRetry?: () => void;

  dispose() {
    this.disposed = true;
    this.cancelRetry?.();
  }

  async run<T>(name: string, stage: 'model' | 'gpu', work: (retry: boolean) => Promise<T>) {
    for (let attempt = 0; attempt < 2 && !this.disposed; attempt++) {
      try {
        return await work(attempt > 0);
      } catch (error) {
        if (this.disposed) return;
        console.warn('Vehicle startup', name, stage, error);
        if (attempt > 0) return;
        await new Promise<void>(resolve => {
          const cancel = afterVisibleTime(500, () => { cancel(); resolve(); });
          this.cancelRetry = () => { cancel(); resolve(); };
        });
        this.cancelRetry = undefined;
      }
    }
  }
}
