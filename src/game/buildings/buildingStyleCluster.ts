/**
 * OSM building:parts and tile clips paint different style seeds → pie-slice roofs.
 * Cluster parts that share a wall or sit close together, and prefer a seam key
 * so the neighbour tile (which only sees the cut half) still matches.
 */

export type StyleClusterPart = {
  id: string;
  height: number;
  area: number;
  ring: readonly { x: number; y: number }[];
  /** Read only of the part that speaks for its cluster, and to settle a tie: may be worked out when asked for. */
  readonly styleKey: string;
  /** whether styleKey is a seam key, where that is known without reading it */
  seam?: boolean;
  /** bbox in tile px [x0,y0,x1,y1] — for proximity merge */
  box?: readonly [number, number, number, number];
};

export type StyleClusterOptions = {
  minEdgeM?: number;
  maxHeightDelta?: number;
  quant?: number;
  softQuant?: number;
  /** merge footprints whose bboxes are within this many meters; default 15 */
  proximityM?: number;
  pxToMeters: number;
};

/** Seam keys: `0:0.0:s12,34` (cell). Interior: `0:0.0:c12,34`. */
export function isSeamStyleKey(styleKey: string) {
  const first = styleKey.indexOf(':');
  const second = styleKey.indexOf(':', first + 1);
  if (second < 0) return false;
  const id = styleKey.slice(second + 1);
  if (id.charAt(0) !== 's') return false;
  const c = id.charAt(1);
  return c === '-' || (c >= '0' && c <= '9');
}

/** Lists of parts under keys of four whole numbers, in the order the keys are first met. Every
 * wall of a tile has two such keys: as strings in a map they took a tenth of its whole build. */
class PartLists {
  /** the first and the last entry of every list; an entry's part, and the next entry of its list (-1: none) */
  readonly first: Int32Array; readonly last: Int32Array;
  readonly part: Int32Array; readonly next: Int32Array;
  count = 0;
  private entries = 0;
  private slots: Int32Array;
  private keys: Int32Array;
  constructor(most: number) {
    this.first = new Int32Array(most); this.last = new Int32Array(most);
    this.part = new Int32Array(most); this.next = new Int32Array(most).fill(-1);
    this.keys = new Int32Array(most * 4);
    this.slots = new Int32Array(2 ** Math.ceil(Math.log2(most * 2 + 2)));
  }
  add(part: number, a: number, b: number, c: number, d: number) {
    const { slots, keys } = this, mask = slots.length - 1, entry = this.entries++;
    let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b) ^ Math.imul(c, 0xc2b2ae35) ^ Math.imul(d, 0x27d4eb2f);
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    this.part[entry] = part;
    for (let i = (h ^ (h >>> 13)) & mask; ; i = (i + 1) & mask) {
      const list = slots[i] - 1, k = list * 4;
      if (list < 0) {
        const at = this.count * 4;
        keys[at] = a; keys[at + 1] = b; keys[at + 2] = c; keys[at + 3] = d;
        this.first[this.count] = this.last[this.count] = entry;
        slots[i] = ++this.count;
        return;
      }
      if (keys[k] !== a || keys[k + 1] !== b || keys[k + 2] !== c || keys[k + 3] !== d) continue;
      this.next[this.last[list]] = entry;
      this.last[list] = entry;
      return;
    }
  }
}
/** the fourth number of a soft key (see below), out of any coordinate's reach */
const SOFT = 0x7fffffff;

/** Files a part's walls of `minEdgeM` or longer: by their two ends, and by their middle and direction. */
function addWalls(walls: PartLists, part: number, ring: StyleClusterPart['ring'], quant: number, softQuant: number, pxToMeters: number, minEdgeM: number) {
  const n = ring.length;
  if (n < 2) return;
  for (let i = 0; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenPx = Math.hypot(dx, dy);
    if (lenPx < 1e-6 || lenPx * pxToMeters < minEdgeM) continue;

    const ax = Math.round(a.x / quant);
    const ay = Math.round(a.y / quant);
    const bx = Math.round(b.x / quant);
    const by = Math.round(b.y / quant);
    // one key for a wall whichever way round it goes
    if (ax < bx || (ax === bx && ay < by)) walls.add(part, ax, ay, bx, by);
    else if (ax !== bx || ay !== by) walls.add(part, bx, by, ax, ay);

    const mx = Math.round(((a.x + b.x) * 0.5) / softQuant);
    const my = Math.round(((a.y + b.y) * 0.5) / softQuant);
    let ux = dx / lenPx;
    let uy = dy / lenPx;
    if (ux < 0 || (ux === 0 && uy < 0)) { ux = -ux; uy = -uy; }
    const oct = Math.round(Math.atan2(uy, ux) / (Math.PI / 4)) & 7;
    walls.add(part, mx, my, oct, SOFT);
  }
}

function bboxOf(ring: readonly { x: number; y: number }[]): [number, number, number, number] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ring) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  return [x0, y0, x1, y1];
}

/** Gap between two AABBs in the same units as the box (0 if they overlap). */
function bboxGap(a: readonly number[], b: readonly number[]) {
  const dx = Math.max(0, Math.max(a[0] - b[2], b[0] - a[2]));
  const dy = Math.max(0, Math.max(a[1] - b[3], b[1] - a[3]));
  return Math.hypot(dx, dy);
}

// Rotated rows of houses can have overlapping bounding boxes for entire
// streets. At zero proximity only join a setback over the actual footprint.
// Shared wall edges have already been matched separately.
function coversCenter(outline: StyleClusterPart['ring'], box: readonly number[]) {
  const x = (box[0] + box[2]) / 2, y = (box[1] + box[3]) / 2;
  let inside = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const a = outline[j], b = outline[i];
    if ((a.y > y) !== (b.y > y) && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function clusterBuildingStyleKeys(
  parts: readonly StyleClusterPart[],
  options: StyleClusterOptions,
): Map<string, string> {
  const minEdgeM = options.minEdgeM ?? 1;
  const maxHeightDelta = options.maxHeightDelta ?? 25;
  const quant = options.quant ?? 1;
  const softQuant = options.softQuant ?? 4;
  const proximityM = options.proximityM ?? 15;
  const { pxToMeters } = options;
  const proximityPx = proximityM / Math.max(1e-9, pxToMeters);

  // The parts by number. Each starts as a cluster of its own, and a cluster goes by the part
  // that speaks for it: that part's key is the key of all.
  const count = parts.length, parent = new Int32Array(count), area = new Float64Array(count), seam = new Uint8Array(count);
  const boxes: (readonly number[])[] = [];
  let corners = 0;
  for (let i = 0; i < count; i++) {
    const p = parts[i];
    parent[i] = i;
    area[i] = p.area;
    seam[i] = p.seam ?? isSeamStyleKey(p.styleKey) ? 1 : 0;
    boxes.push(p.box ?? bboxOf(p.ring));
    corners += p.ring.length;
  }
  const find = (id: number) => {
    let root = id;
    while (parent[root] !== root) root = parent[root];
    while (id !== root) { const next = parent[id]; parent[id] = root; id = next; }
    return root;
  };
  /** Which of two clusters gives its key to both. */
  const prefers = (a: number, b: number) => seam[a] !== seam[b] ? seam[a] > seam[b]
    : area[a] !== area[b] ? area[a] > area[b] : parts[a].styleKey <= parts[b].styleKey;
  const unite = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra === rb) return;
    const keep = prefers(ra, rb) ? ra : rb, drop = keep === ra ? rb : ra;
    parent[drop] = keep;
    area[keep] = Math.max(area[ra], area[rb]);
  };
  const apart = (a: number, b: number) => Math.abs(parts[a].height - parts[b].height) > maxHeightDelta;

  const walls = new PartLists(corners * 2);
  for (let i = 0; i < count; i++) addWalls(walls, i, parts[i].ring, quant, softQuant, pxToMeters, minEdgeM);
  for (let list = 0; list < walls.count; list++) {
    for (let i = walls.first[list]; i >= 0; i = walls.next[i]) {
      for (let j = walls.next[i]; j >= 0; j = walls.next[j]) {
        if (walls.part[i] !== walls.part[j] && !apart(walls.part[i], walls.part[j])) unite(walls.part[i], walls.part[j]);
      }
      // the first one has joined all the others by now
      if (maxHeightDelta === Infinity) break;
    }
  }

  // Proximity: parts of one complex often don't share exact verts in MVT
  const cell = Math.max(32, proximityPx * 2);
  const grid = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const box = boxes[i];
    const gx0 = Math.floor(box[0] / cell);
    const gy0 = Math.floor(box[1] / cell);
    const gx1 = Math.floor(box[2] / cell);
    const gy1 = Math.floor(box[3] / cell);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const key = gx * 65536 + gy;
        const list = grid.get(key);
        if (list) list.push(i); else grid.set(key, [i]);
      }
    }
  }
  // Pairs that turned out not to belong together: large parts share many cells.
  const refused = new Set<number>();
  for (const list of grid.values()) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i], boxA = boxes[a];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j], boxB = boxes[b];
        if (boxA[0] - boxB[2] > proximityPx || boxB[0] - boxA[2] > proximityPx || boxA[1] - boxB[3] > proximityPx || boxB[1] - boxA[3] > proximityPx) continue;
        if (find(a) === find(b) || refused.has(a * count + b)) continue;
        if (apart(a, b) || bboxGap(boxA, boxB) > proximityPx
          || (proximityM === 0 && !coversCenter(parts[a].ring, boxB) && !coversCenter(parts[b].ring, boxA))) refused.add(a * count + b);
        else unite(a, b);
      }
    }
  }

  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) out.set(parts[i].id, parts[find(i)].styleKey);
  return out;
}

export function ringArea(ring: readonly { x: number; y: number }[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
  }
  return Math.abs(a) * 0.5;
}
