/// <reference lib="webworker" />
// One job = one z14 tile of the world: vector PBF + terrarium DEM fetched in
// parallel, then terrain, ground raster, roads, far buildings and GeoJSON are
// built here and transferred to the main thread in one message. Because the
// DEM arrives with the tile, nothing on the main thread ever sees a tile
// without its final heights.
import { buildWorldTile, worldTransferables, type WorldBuildOptions } from './worldTile.ts';
import { decodeTerrarium, DEM_SIZE, padDem, sampleDem } from './dem.ts';
import type { TileId } from '../mercator.ts';
import { assembleBuildings, foundationHeight } from './buildingAssembly.ts';

type Job = {
  type: 'world';
  id: number;
  tile: TileId;
  vectorUrl: string;
  vectorTemplate?: string;
  demUrl: string | null;
  demTemplate?: string | null;
  /** the 8 neighbours' DEMs: w, e, n, s, nw, ne, sw, se (their edges stitch the seams) */
  demNeighbours?: (string | null)[];
  /**
   * The bytes the main thread already has (one fetch per url for the whole page — every
   * worker used to fetch and decode the same neighbours again): vector tiles, and DEM
   * images (null: no relief there). Anything not in here is fetched as before.
   */
  vectors?: Record<string, ArrayBuffer>;
  demBytes?: Record<string, ArrayBuffer | null>;
  options: Omit<WorldBuildOptions, 'dem'>;
};
type Request = Job | { type: 'cancel'; id: number };

const scope = self as unknown as DedicatedWorkerGlobalScope;
const running = new Map<number, AbortController>();
// A 3x3 neighbourhood plus recent neighbours. The page retains compressed
// sources, so every worker need not hold a second copy of the whole route.
const CACHE_SIZE = 24;

async function loadDem(url: string, signal: AbortSignal): Promise<Float32Array | null> {
  const response = await fetch(url, { signal });
  // sea / no data: flat ground. A busy or broken server (429, 5xx) is a failure to retry,
  // not a tile flattened to sea level until the page reloads.
  if (response.status === 204 || response.status === 404) return null;
  if (!response.ok) throw new Error(`DEM HTTP ${response.status}`);
  return decodeDem(await response.blob());
}

async function decodeDem(image: Blob): Promise<Float32Array | null> {
  const bitmap = await createImageBitmap(image, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(DEM_SIZE, DEM_SIZE);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, DEM_SIZE, DEM_SIZE);
  bitmap.close();
  return decodeTerrarium(ctx.getImageData(0, 0, DEM_SIZE, DEM_SIZE).data);
}

/**
 * Decoded DEMs by url, shared by the jobs of this worker: a tile's neighbours are loaded
 * for their edges, then usually again as tiles of their own. Not tied to one job's abort.
 */
const dems = new Map<string, Promise<Float32Array | null>>();
function cachedDem(url: string, supplied?: ArrayBuffer | null, invalid?: string[]) {
  let hit = dems.get(url);
  if (hit) { dems.delete(url); dems.set(url, hit); return hit; } // most recent last
  // a failure is not kept: the tile fails and comes back later (WorldTiles' retry)
  const source = supplied === undefined ? loadDem(url, AbortSignal.timeout(15000))
    : supplied === null ? Promise.resolve(null) : decodeDem(new Blob([supplied]));
  const request = source.catch(error => {
    if (dems.get(url) === request) dems.delete(url);
    if (supplied) invalid?.push(url);
    throw error;
  });
  hit = request;
  dems.set(url, hit);
  while (dems.size > CACHE_SIZE) dems.delete(dems.keys().next().value!);
  return hit;
}

async function loadVector(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (response.status === 204 || response.status === 404) return new ArrayBuffer(0);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.arrayBuffer();
}

// Neighbour geometry is reused by subsequent jobs, with bounded resident memory.
const vectors = new Map<string, Promise<ArrayBuffer>>();
function cachedVector(url: string) {
  const cached = vectors.get(url);
  if (cached) { vectors.delete(url); vectors.set(url, cached); return cached; }
  const request = loadVector(url, AbortSignal.timeout(15000)).catch(error => { vectors.delete(url); throw error; });
  vectors.set(url, request);
  while (vectors.size > CACHE_SIZE) vectors.delete(vectors.keys().next().value!);
  return request;
}

scope.onmessage = async (event: MessageEvent<Request>) => {
  const message = event.data;
  if (message.type === 'cancel') {
    running.get(message.id)?.abort();
    running.delete(message.id);
    return;
  }
  const controller = new AbortController();
  running.set(message.id, controller);
  const started = performance.now();
  // what the main thread brought along goes into this worker's caches first
  for (const [url, bytes] of Object.entries(message.vectors ?? {})) {
    if (!vectors.has(url)) vectors.set(url, Promise.resolve(bytes));
  }
  const invalidDems: string[] = [];
  const height = (url: string) => cachedDem(url, message.demBytes?.[url], invalidDems);
  while (vectors.size > CACHE_SIZE) vectors.delete(vectors.keys().next().value!);
  while (dems.size > CACHE_SIZE) dems.delete(dems.keys().next().value!);
  try {
    const [buffer, center, neighbourDems] = await Promise.all([
      cachedVector(message.vectorUrl),
      message.demUrl ? height(message.demUrl) : Promise.resolve(null),
      Promise.all((message.demNeighbours ?? []).concat(Array(8).fill(null)).slice(0, 8).map(url => url ? height(url).catch(() => null) : Promise.resolve(null))),
    ]);
    const [w, e, n, s, nw, ne, sw, se] = neighbourDems;
    const dem = center ? padDem(center, { w, e, n, s, nw, ne, sw, se }) : null;
    const sources = [{ tile: message.tile, buffer }];
    let buildingAssemblies;
    // Follow only buildings intersecting the requested tile. Continue past the
    // immediate neighbours when an airport spans more than a 3x3 neighbourhood.
    for (;;) {
      if (controller.signal.aborted) return;
      const needed: TileId[] = [];
      buildingAssemblies = assembleBuildings(sources, message.tile, needed);
      if (!needed.length || !message.vectorTemplate) break;
      if (sources.length + needed.length > 64) throw new Error('Building assembly exceeded 64 source tiles');
      sources.push(...await Promise.all(needed.map(async tile => {
        const url = message.vectorTemplate!.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y));
        return { tile, buffer: await cachedVector(url) };
      })));
    }
    // Detail controls props and bridge planning, never the terrain inputs.
    const neighbours = message.vectorTemplate
      ? (await Promise.all([-1, 0, 1].flatMap((dy) => [-1, 0, 1].map(async (dx) => {
        if (!dx && !dy) return null;
        const size = 2 ** message.tile.z;
        const tile = { z: message.tile.z, x: (message.tile.x + dx + size) % size, y: message.tile.y + dy };
        if (tile.y < 0 || tile.y >= size) return null;
        const url = message.vectorTemplate!.replace('{z}', String(tile.z)).replace('{x}', String(tile.x)).replace('{y}', String(tile.y));
        const demIndex = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]].findIndex(([x, y]) => x === dx && y === dy);
        try { return { dx, dy, buffer: await cachedVector(url), dem: neighbourDems[demIndex] }; } catch { return null; }
      })))).filter((n): n is { dx: number; dy: number; buffer: ArrayBuffer; dem: Float32Array | null } => !!n)
      : [];
    // A long building can outgrow the 3x3 terrain window. All fragments
    // then use the same source DEMs, even the middle tile which sees both ends.
    if (message.demTemplate && center) {
      const template = message.demTemplate;
      const remote = new Set([...buildingAssemblies.values()].filter(a => {
        const tiles = a.tiles ?? [];
        return tiles.some(t => tiles.some(o =>
          Math.abs(t.x-o.x) > 1 || Math.abs(t.y-o.y) > 1));
      }));
      const inputs = new Map<string, Float32Array | null>();
      const urlOf = (t: TileId) => template.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));
      const urls = new Set([...remote].flatMap(a => (a.tiles ?? []).map(urlOf)));
      await Promise.all([...urls].map(async url => inputs.set(url, await cachedDem(url))));
      for (const assembly of remote) assembly.crest = foundationHeight(assembly, (t, u, v) => {
        const d = inputs.get(urlOf(t));
        return d ? sampleDem(d, u*DEM_SIZE, v*DEM_SIZE) : undefined;
      });
    }
    const fetchMs = performance.now() - started;
    if (controller.signal.aborted) return;
    const data = buildWorldTile(buffer.slice(0), message.tile, { ...message.options, dem, buildingAssemblies, neighbours });

    const transfer = worldTransferables(data);
    data.bufferBytes = transfer.reduce((sum, buffer) => sum + buffer.byteLength, 0);
    // At most nine new inputs per cache arrive with the next job. Advertise
    // only the newer entries that survive that insertion.
    const cached = [...Array.from(vectors.keys()).slice(-15), ...Array.from(dems.keys()).slice(-15)];
    scope.postMessage({ id: message.id, ok: true, data, cached, invalidDems, fetchMs, buildMs: performance.now() - started - fetchMs }, transfer);
  } catch (error) {
    const aborted = controller.signal.aborted;
    scope.postMessage({ id: message.id, ok: false, aborted, invalidDems, error: aborted ? 'aborted' : String(error) });
  } finally {
    running.delete(message.id);
  }
};
