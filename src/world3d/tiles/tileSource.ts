// OpenFreeMap vector tiles: where to fetch them.

const TILEJSON = 'https://tiles.openfreemap.org/planet';
// The unversioned /planet/{z}/... endpoint can return HTTP 200 with no bytes
// for a whole city. Use the last published edition or our known sample edition.
const SAMPLE = TILEJSON + '/20261122_124456_pt/{z}/{x}/{y}.pbf';
const KEY = 'cityRider.tileTemplate';

function valid(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(TILEJSON + '/')
    && /^[a-zA-Z0-9_-]+\/\{z\}\/\{x\}\/\{y\}\.pbf$/.test(value.slice(TILEJSON.length + 1));
}

let templatePromise: Promise<string> | null = null;
async function resolveTemplate(): Promise<string> {
  try {
    const response = await fetch(TILEJSON, { signal: AbortSignal.timeout(8000) });
    if (response.ok) {
      const current = (await response.json())?.tiles?.[0];
      if (valid(current)) {
        try { localStorage.setItem(KEY, current); } catch { /* storage disabled */ }
        return current;
      }
    }
  } catch { /* offline or timed out */ }
  // Another city or an explicit retry can request a fresh manifest.
  templatePromise = null;
  try {
    const previous = localStorage.getItem(KEY);
    if (valid(previous)) return previous;
  } catch { /* storage disabled */ }
  return SAMPLE;
}

export function tileTemplate(): Promise<string> {
  return templatePromise ??= resolveTemplate();
}
