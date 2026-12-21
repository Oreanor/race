import { loadCarDecals, loadCarInsignia, loadCarPaint, loadCarStance } from '@/game/save';
import { TONES, toneId } from '@/rendering/vehicleLayer/garagePaint';
import { COPTER_CUT, TANK_CUT } from '@/rendering/mech/walkerParts';
import { DRAGON_ID, HUNTER_ID, TANK_ID } from '@/game/mech/MechSpec';
import { cars, decalsByDefault } from '@/config/vehicle.config';
import { cardPose } from '../cardControls.ts';
import { nightCard } from '../cardPlace.ts';

export const WIDTH = 528, HEIGHT = 320;

const modelVersions: Record<string, string> = JSON.parse(process.env.NEXT_PUBLIC_CARD_MODELS ?? '{}');
const visuals = new Map(cars.map(car => [car.id, {
  model: modelVersions[car.path] ?? car.path,
  stripes: decalsByDefault(car.path),
  paint: car.color,
}]));

/** Match the saved settings, independent of the order in which the player changed them. */
export function stickerKey(id: string, pose = cardPose(id)) {
  const { turn, sceneTurn, elevation, zoom, pan } = pose;
  const { ride, track, rim, tint, tyre } = loadCarStance(id);
  const version = id === HUNTER_ID ? `night-copter-${COPTER_CUT}`
    : id === TANK_ID ? `night-tank-${TANK_CUT}`
    : id === DRAGON_ID ? 'dragon-beach-1' : nightCard(id) ? 2 : 1;
  const visual = visuals.get(id);
  return JSON.stringify([version, visual?.model, visual?.paint, turn, sceneTurn, elevation, zoom, pan.x, pan.y, ride, track, rim, tint, tyre,
    loadCarPaint(id), ...TONES.map(k => loadCarPaint(toneId(id, k))), loadCarDecals(id, visual?.stripes), loadCarInsignia(id)]);
}

// Keep image bytes out of localStorage, which is also where the game saves progress.
type Photo = { key: string; blob: Blob };
let connection: Promise<IDBDatabase> | undefined;
function database() {
  return connection ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('cityRider.album', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('photos');
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error('Album storage unavailable'));
  });
}

async function read(id: string, key: string) {
  try {
    const db = await database();
    const photo = await new Promise<Photo | undefined>((resolve, reject) => {
      const request = db.transaction('photos').objectStore('photos').get(id);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (photo?.key === key && photo.blob?.size) return photo.blob;
  } catch { /* private browsing: use the session cache */ }
}

type Entry = { key: string; blob: Promise<Blob>; url: Promise<string>; stored: boolean };
const photos = new Map<string, Entry>();
let generation = 0;

/** Cancel in-flight reads and encodes before a new game opens the album again. */
export async function clearPictures() {
  generation++;
  for (const entry of photos.values()) entry.url.then(url => URL.revokeObjectURL(url), () => {});
  photos.clear();
  try {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('photos', 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(tx.error);
      tx.objectStore('photos').clear();
    });
  } catch { /* private browsing: session cache already cleared */ }
}

async function store(id: string, entry: Entry, blob: Blob) {
  try {
    const db = await database();
    if (photos.get(id) !== entry || !entry.stored) return;
    db.transaction('photos', 'readwrite').objectStore('photos').put({ key: entry.key, blob }, id);
  } catch { /* the session picture still works without persistent storage */ }
}

function remember(id: string, key: string, blob: Promise<Blob>, owned: boolean) {
  const prior = photos.get(id);
  const entry: Entry = { key, stored: owned, blob, url: blob.then(data => URL.createObjectURL(data)) };
  photos.set(id, entry);
  entry.url.then(() => prior?.url.then(url => URL.revokeObjectURL(url), () => {}), () => {
    if (photos.get(id) === entry) photos.delete(id);
  });
  return entry;
}

/** A stolen car's result dialog can show a temporary picture. Keep that same frame
 * if the player takes it into the garage. Selling it writes nothing to the album. */
function existing(id: string, key: string, owned: boolean) {
  const entry = photos.get(id);
  if (entry?.key !== key) return;
  if (owned && !entry.stored) {
    entry.stored = true;
    void entry.blob.then(blob => store(id, entry, blob), () => {});
  }
  return entry.url;
}

/** Looking through the album never queues a model load for a cached picture. */
export async function savedSticker(id: string, owned = true) {
  const key = stickerKey(id);
  const known = existing(id, key, owned);
  if (known || !owned) return known;
  const epoch = generation;
  const blob = await read(id, key);
  if (epoch !== generation) return;
  // A purchase or an edit may have supplied a more recent frame during the read.
  const latest = stickerKey(id);
  const current = existing(id, latest, true);
  if (current) return current;
  if (blob && key === latest) return remember(id, key, Promise.resolve(blob), true).url;
}

/** Yield between cars. A page turn, departure or reset cancels even a pending disk read. */
export function warmPictures<T extends { id: string }>(fleet: T[], shoot: (car: T) => Promise<string>, close: () => void) {
  const epoch = generation;
  let stopped = false;
  let used = false;
  let cancel = () => {};
  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancel();
    if (used) close();
  };
  let index = 0;
  const next = () => {
    if (stopped || epoch !== generation || index >= fleet.length) return stop();
    const car = fleet[index++];
    const run = async () => {
      if (stopped || epoch !== generation) return stop();
      try {
        const url = await savedSticker(car.id);
        if (!url && !stopped && epoch === generation) {
          used = true;
          await shoot(car);
        }
      } catch (error) {
        console.warn('Album picture', car.id, error);
      }
      next();
    };
    if (typeof requestIdleCallback === 'function') {
      const handle = requestIdleCallback(run, { timeout: 500 });
      cancel = () => cancelIdleCallback(handle);
    } else {
      const handle = setTimeout(run, 50);
      cancel = () => clearTimeout(handle);
    }
  };
  next();
  return stop;
}

export function keepPicture(id: string, blob: Promise<Blob>, owned: boolean, pose = cardPose(id)) {
  const entry = remember(id, stickerKey(id, pose), blob, owned);
  if (owned) void blob.then(data => store(id, entry, data), () => {});
  return entry.url;
}

export function picture(id: string, make: () => Promise<Blob>, owned: boolean) {
  return existing(id, stickerKey(id), owned) ?? keepPicture(id, make(), owned);
}

export function encodeSticker(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(new Error('Could not encode sticker'));
  }, 'image/webp', 0.88));
}

/** Copy the final frame while the preview is still alive. Encoding may finish after it closes. */
export function savePreview(id: string, source: HTMLCanvasElement, owned = true) {
  const copy = document.createElement('canvas');
  copy.width = WIDTH;
  copy.height = HEIGHT;
  copy.getContext('2d')!.drawImage(source, 0, 0, WIDTH, HEIGHT);
  void keepPicture(id, encodeSticker(copy), owned).catch(error => console.warn('Album picture', id, error));
}
