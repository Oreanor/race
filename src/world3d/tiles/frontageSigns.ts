import { SIGN_KINDS, signKind, type PoiFeature, type SignKind } from '../../game/poi.ts';
import { mercatorX, mercatorY } from '../mercator.ts';
import { SHOP_DOOR_HEIGHT, SIGN_GAP, SIGN_HEIGHT, STEP_RISE, doorRoom } from './doorSteps.ts';
import type { WallPiece } from './wallCut.ts';

type Wall = {
  fp: number; ax: number; az: number; bx: number; bz: number; nx: number; nz: number;
  length: number; facadeLength: number; top: number; base: number; street: boolean; windows: boolean;
};
export type StreetTest = (x: number, z: number, nx: number, nz: number, clearView?: boolean) => boolean;

/** Match the original POI, never the driving destination snapped to a road.
 * One sign per building. At corners prefer the front closest to the business. */
export function signFronts<T extends Wall>(pois: PoiFeature[], corner: [number, number], span: number,
  housesAt: (x: number, z: number) => number[], pieces: WallPiece<T>[], street: StreetTest) {
  const inside = new Map<number, { kind: SignKind; x: number; z: number }[]>();
  const chosen = new Map<number, { wall: T; kind: SignKind; distance: number }>();
  for (const p of pois) {
    const kind = signKind(p.properties);
    if (!kind || p.geometry.type !== 'Point') continue;
    // A branch inside a mall or on a different floor doesn't own the street
    // entrance. It remains a gameplay destination in the POI list.
    const props = p.properties;
    if (Number(props?.level ?? 0) !== 0 || (props?.indoor && props.indoor !== 'no')) continue;
    const [lon, lat] = p.geometry.coordinates as number[];
    const x = mercatorX(lon) - corner[0], z = corner[1] - mercatorY(lat);
    if (x < 0 || z < 0 || x >= span || z >= span) continue;
    const houses = housesAt(x, z);
    if (houses.length !== 1) continue;
    const fp = houses[0];
    if (!inside.has(fp)) inside.set(fp, []);
    inside.get(fp)!.push({ kind, x, z });
  }
  if (inside.size) for (const { wall, t0, t1, top } of pieces) {
    const candidates = inside.get(wall.fp);
    if (!candidates || t0 !== 0 || t1 !== 1 || top != null || !wall.street || !wall.windows
      || wall.base > .3 || wall.length < 6 || wall.length !== wall.facadeLength) continue;
    const x = (wall.ax + wall.bx) / 2, z = (wall.az + wall.bz) / 2;
    if (!street(x, z, wall.nx, wall.nz, true)) continue;
    for (const site of candidates) {
      const distance = Math.hypot(site.x - x, site.z - z);
      if (distance < (chosen.get(wall.fp)?.distance ?? Infinity))
        chosen.set(wall.fp, { wall, kind: site.kind, distance });
    }
  }
  return new Map([...chosen.values()].map(({ wall, kind }) => [wall, kind]));
}

export function roofSign(kind: SignKind, height: number) {
  // Hotels identify the skyline. Garages and forecourt buildings are read from the road.
  return kind === 'hotel' ? height <= 48 : (kind === 'fuel' || kind === 'dealer' || kind === 'repair') && height <= 12;
}

export function entrySignFits(cols: number, pitch: number, rowStep: number, foot: number, slope: number) {
  // The chosen wall already spans at least six metres. Its corner piers
  // may leave only two bays, still enough for a door and a glazed lobby.
  if (cols < 2 || pitch < 2.05) return false;
  const g = foot + (Math.floor(cols / 2) + .5) * slope;
  return doorRoom(g, rowStep, false, true) >= 1.95 && g * rowStep >= -2.2 && Math.abs(slope * rowStep) <= .42;
}

/** Place the board relative to the door head, even where the pavement slopes
 * or the lobby is much taller than the door. Same dimensions as doorColumn. */
export function signBottom(v0: number, rowStep: number, groundRow: number) {
  const door = Math.min(SHOP_DOOR_HEIGHT, doorRoom(groundRow, rowStep, false, true));
  return v0 + groundRow * rowStep + STEP_RISE + door + SIGN_GAP;
}

export const SIGN_SURFACE = 5;
const BOARD_WIDTH = 5.4;
const BOARD_ASPECT = 5;
/** A wide road sign needs clear wall above the glazing and below the cornice. */
export function fasciaCenter(head: number, ceiling: number) {
  return ceiling - head >= BOARD_WIDTH / BOARD_ASPECT + .5 ? (head + ceiling) / 2 : null;
}
type Triple = [number, number, number];
type Batch = {
  grid: [number, number, number, number, number, number];
  relief: number[];
  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number,
    rgb: Triple, u: number, v: number, depth: number, ground: number): number;
};

/** A shallow closed box in the existing near-only facade batch. Local +u points
 * right as seen from the pavement, regardless of polygon winding. */
export function addSign(batch: Batch, wall: Wall & { wall: Triple; crest: number }, kind: SignKind,
  toMerc: number, along: number, level: number, mount: 'roof' | 'fascia' | 'entry', available: number, mask = 31) {
  const { nx, nz, crest } = wall;
  const roof = mount === 'roof';
  const width = Math.min(available - .16, mount === 'entry' ? 3.1 : BOARD_WIDTH);
  const h = mount === 'entry' ? Math.min(SIGN_HEIGHT, width / 4.8) : width / BOARD_ASPECT;
  const low = roof ? level - .035 : mount === 'fascia' ? level - h / 2 : level;
  const t = along / wall.length;
  const x = wall.ax + t * (wall.bx - wall.ax), z = wall.az + t * (wall.bz - wall.az);
  const saved = batch.grid, indices = batch.relief;
  batch.grid = [-mask, 0, SIGN_SURFACE, h, width, SIGN_KINDS.indexOf(kind)];
  function ring(depth: number) {
    const d = roof ? depth - .22 : depth;
    function corner(u: number, v: number) {
      const a = u - width / 2;
      return batch.vertex(x + (a * nz + d * nx) * toMerc, low + v, z + (-a * nx + d * nz) * toMerc,
        nx, 0, nz, wall.wall, u, v, depth, crest);
    }
    const i = corner(0, 0);
    corner(width, 0); corner(width, h); corner(0, h);
    return i;
  }
  const back = ring(0), front = ring(roof ? .2 : .13);
  function quad(a: number, b: number, c: number, d: number) {
    indices.push(a, b, c, a, c, d);
  }
  quad(front, front + 1, front + 2, front + 3);
  if (roof) quad(back + 3, back + 2, back + 1, back);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    quad(back + i, back + j, front + j, front + i);
  }
  batch.grid = saved;
}
