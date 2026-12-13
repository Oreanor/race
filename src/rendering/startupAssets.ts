/**
 * What has to be in before the game is shown: the models a player can pick or meet at the start
 * (the garage's, traffic's stand-ins, the chase cars, the mechs' sculpted bodies with their
 * textures). Each is held here while it loads; the loading screen stays until none is left.
 * A load that fails lets go too: that model comes the old way, when wanted.
 */
const pending = new Set<Promise<void>>();

/** Keep the loading screen up until `work` settles. */
export function holdStartup(work: Promise<unknown>) {
  const settled: Promise<void> = work.then(() => {}, (error) => { console.warn(error); })
    .finally(() => { pending.delete(settled); });
  pending.add(settled);
}

/** Whether every held load has settled. */
export const startupAssetsReady = () => pending.size === 0;
