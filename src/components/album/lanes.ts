/** cards worked on side by side: their files overlap and their shaders link together, while the building and the pictures take turns on the main thread */
const LANES = 4;

/** Work through `items` in order, a few at a time. `work` returns false to begin no more. */
export async function inLanes<T>(items: readonly T[], work: (item: T) => Promise<boolean | void>, lanes = LANES) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(lanes, items.length) }, async () => {
    while (next < items.length) if (await work(items[next++]) === false) next = items.length;
  }));
}
