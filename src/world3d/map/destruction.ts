import * as THREE from 'three';
import earcut from 'earcut';
import { MAP_STOREY } from '../../game/buildings/BuildingStyles.ts';
import { ROOF_STRIDE, type FootprintData } from '../tiles/buildTile.ts';
import { charVertex, houseRow, houseRows, houseStorey, houseY, setHousePoint, setHouseRow, setHouseY, type HouseTile } from '../tiles/housePack.ts';
import { latFromMercator, lngFromMercator, tileSpan, type LngLat } from '../mercator.ts';
import { insideFootprint } from './footprintQuery.ts';
import { towerSupports } from './towerSupport.ts';
import { roofBatches } from './vegetation.ts';
import type { FallingStoreys } from './FallingStoreys.ts';
import type { CrumblingWalls } from './CrumblingWalls.ts';
import { HAZE_SHARE } from './shaders/skyLight.ts';

/** Damage survives tile eviction, but no meshes or tile data are retained by a run. */
type Hit = { x: number; z: number; radius: number; power: number };
export type Scar = { heat: number; cut?: number; ash?: true; fellWithBase?: true };
type Damage = { buildings: Map<string, Scar>; streets: Hit[] };
type Contact = { kind: 'foot' | 'ram' | 'flight' | 'tail'; bottom: number; top: number };
export type BuildingRef = { tile: string; key: string; weld?: string };
export type Storeys = { bottom: number; step: number; count: number };
export function floorIndex(grid: Storeys, height: number) {
  return Math.max(0, Math.min(grid.count - 1, Math.floor((height - grid.bottom) / grid.step)));
}
export function floorCut(grid: Storeys, row: number) {
  return row > 0 ? grid.bottom + row * grid.step : 0;
}
type Direct = 'mine' | 'rocket' | 'dig' | (BuildingRef & { cut: number; ash?: true });
export type Impact = { at: LngLat; altitude: number; radius: number; power: number; arrival: number; fire?: boolean; contact?: Contact; direct?: Direct };
export type Collapse = { site: Scar; at: LngLat; floor: number; height: number; width: number; yaw: number; full: boolean };
export const STREET_SIZE = 512;
export const BREACH = 180;
// Keep long terraces and low warehouses on the window-spread path.
const SMALL_HOUSE_AREA_M2 = 120;
const SMALL_HOUSE_DIAGONAL_M = 22;

export class Destruction {
  ruins = 0;
  readonly pending: Impact[] = [];
  readonly collapses: Collapse[] = [];
  readonly groundFires: { at: LngLat; floor: number; radius: number }[] = [];
  readonly tiles = new Map<string, Damage>();
  readonly welds = new Map<string, Scar>();
  private readonly unsupported = new Map<string,Set<string>>();
  readonly fallingWelds = new Set<string>();
  constructor(readonly changed: (streets: boolean) => void) {}

  /** Keep only canonical addresses across unloads. A missing fragment is
   * never evidence that its support was destroyed. */
  loseSupport(weld: string, address: string, total: number) {
    if (this.welds.get(weld)?.heat === 1) return;
    let lost = this.unsupported.get(weld);
    if (!lost) this.unsupported.set(weld,lost=new Set());
    lost.add(address);
    if (lost.size === total) {
      this.fallingWelds.add(weld);
      this.unsupported.delete(weld);
    }
  }

  hit(impact: Impact) {
    // At saturation, combine overlapping ticks of the same stationary flame.
    // Never trade a targeted hit for an extra area sample.
    if (this.pending.length >= 88 && !impact.direct && !impact.contact && impact.power < 1) {
      const old = this.pending.find(h => !h.contact && !h.direct && h.fire === impact.fire
        && h.radius === impact.radius && h.altitude === impact.altitude
        && h.at[0] === impact.at[0] && h.at[1] === impact.at[1] && Math.abs(h.arrival - impact.arrival) < 50);
      if (old) {
        old.power += impact.power;
        old.arrival = Math.max(old.arrival, impact.arrival);
        return true;
      }
    }
    if (this.pending.length >= 96) {
      if (!impact.direct) return false;
      const spare = this.pending.findIndex(h => !h.direct && !h.contact && h.power < 1);
      if (spare < 0) return false;
      this.pending.splice(spare, 1);
    }
    this.pending.push(impact);
    return true;
  }

  remaining({ tile, key, weld }: BuildingRef) {
    const scar = (weld ? this.welds.get(weld) : undefined) ?? this.tiles.get(tile)?.buildings.get(key);
    return scar && scar.heat >= 1 ? 0 : scar?.cut ?? Infinity;
  }

  /** Three heads can reach the same house on different ticks. Only the first arrival counts. */
  incinerate(ref: BuildingRef, at: LngLat, altitude: number, arrival: number) {
    const queued = this.pending.find(({ direct }) => typeof direct === 'object' && direct.ash
      && direct.tile === ref.tile && direct.key === ref.key);
    if (queued) {
      if (arrival < queued.arrival) Object.assign(queued, { at, altitude, arrival });
      return true;
    }
    return this.hit({ at, altitude, arrival, radius: 1, power: 1, direct: { ...ref, cut: 0, ash: true } });
  }

  data(key: string) {
    let damage = this.tiles.get(key);
    if (!damage) {
      damage = { buildings: new Map(), streets: [] };
      this.tiles.set(key, damage);
    }
    return damage;
  }
}

/** Distance to masonry, including long walls and courtyards. Bounding boxes alone
 * would demolish an entire L-shaped block for a hit in an empty lot. */
export function wallDistance(f: FootprintData, b: number, x: number, z: number) {
  if (insideFootprint(f, b, x, z)) return 0;
  let best = Infinity;
  for (let r = f.buildingStart[b]; r < f.buildingStart[b + 1]; r++) {
    const end = f.ringStart[r + 1];
    for (let i = f.ringStart[r], j = end - 1; i < end; j = i++) {
      const ax = f.coords[2 * i], az = f.coords[2 * i + 1];
      const dx = f.coords[2 * j] - ax, dz = f.coords[2 * j + 1] - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const u = x - ax - t * dx, v = z - az - t * dz;
      best = Math.min(best, u * u + v * v);
    }
  }
  return Math.sqrt(best);
}

// Coordinates are immutable during a tile's life. Cache only outlines that
// receive a hit or are candidates for replay. Heights change on each cut.
const outlines = new WeakMap<FootprintData, Map<number, string>>();

function ringKey(f: FootprintData, ring: number) {
  const { coords, ringStart } = f;
  const start = ringStart[ring], end = ringStart[ring + 1];
  let n = end - start;
  if (n > 1 && coords[2*start] === coords[2*end-2] && coords[2*start+1] === coords[2*end-1]) n--;
  if (!n) return '';
  // Start at the westernmost, then northernmost vertex. Simple rings have
  // one such vertex. Pick the smaller traversal even for a repeated corner.
  let first = start;
  for (let i = start+1; i < start+n; i++) {
    if (coords[2*i] < coords[2*first] ||
        (coords[2*i] === coords[2*first] && coords[2*i+1] < coords[2*first+1])) first = i;
  }
  let best = '';
  for (let i = first; i < start+n; i++) {
    if (coords[2*i] !== coords[2*first] || coords[2*i+1] !== coords[2*first+1]) continue;
    for (const step of [1,-1]) {
      let key = '';
      for (let j = 0, k = i-start; j < n; j++, k = (k+step+n)%n) {
        const p = 2*(start+k);
        key += coords[p] + ',' + coords[p+1] + '/';
      }
      if (!best || key < best) best = key;
    }
  }
  return best;
}

function outlineFor(f: FootprintData, b: number) {
  let keys = outlines.get(f);
  if (!keys) outlines.set(f, keys = new Map());
  const cached = keys.get(b);
  if (cached !== undefined) return cached;
  const first = f.buildingStart[b], holes: string[] = [];
  for (let r = first+1; r < f.buildingStart[b+1]; r++) holes.push(ringKey(f, r));
  const key = ringKey(f, first) + '|' + holes.sort().join('|');
  keys.set(b, key);
  return key;
}

/** Preserve minX as a cheap replay filter. The remaining fields distinguish
 * different footprints in one bounding box and storeys on the same outline. */
export function keyFor(f: FootprintData, b: number) {
  return f.bounds[b*4] + '/' + (f.bases?.[b] ?? 0) + '/' + outlineFor(f, b);
}

/** Bake the cuts into a single-channel map. The same field clips paint, kerbs,
 * asphalt, bridge superstructure and rail beds. Cost on screen is independent of hit count. */
export class StreetDamage {
  readonly pixels = new Uint8Array(STREET_SIZE * STREET_SIZE);
  readonly texture = new THREE.DataTexture(this.pixels, STREET_SIZE, STREET_SIZE, THREE.RedFormat);
  constructor(private span: number) {
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
  }

  broken(x: number, z: number) {
    const k = STREET_SIZE / this.span;
    return this.pixels[Math.floor(z * k) * STREET_SIZE + Math.floor(x * k)] >= BREACH;
  }

  stamp({ x, z, radius, power }: Hit) {
    const k = STREET_SIZE / this.span;
    const cx = x * k, cz = z * k, r = radius * k;
    let changed = false;
    for (let j = Math.max(0, Math.floor(cz - r)); j <= Math.min(STREET_SIZE - 1, cz + r); j++) {
      for (let i = Math.max(0, Math.floor(cx - r)); i <= Math.min(STREET_SIZE - 1, cx + r); i++) {
        const distance = Math.hypot(i + 0.5 - cx, j + 0.5 - cz) / r;
        if (distance >= 1) continue;
        const p = j * STREET_SIZE + i;
        const next = Math.min(255, this.pixels[p] + Math.round(320 * power * Math.min(1, (1 - distance) * 1.8)));
        if (next === this.pixels[p]) continue;
        this.pixels[p] = next;
        changed = true;
      }
    }
    if (changed) this.texture.needsUpdate = true;
    return changed;
  }
}

/** One soft soot mark per fallen wall, batched by tile. Distance to the
 * segment (including its ends) rounds the fade where two walls meet. */
export class Soot {
  private count = 0;
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

  constructor(material: THREE.Material, scale: number) {
    const shader = new THREE.ShaderMaterial({
      uniforms: { ...(material instanceof THREE.ShaderMaterial ? material.uniforms : {}), radius: { value: 10 / scale } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true,
      vertexShader: `
        uniform float uExag, radius;
        attribute vec3 startPoint, endPoint;
        varying vec3 vEdge;
        varying vec3 vWorld;
        void main() {
          vec2 delta = endPoint.xz - startPoint.xz;
          float len = length(delta);
          vec2 axis = delta / len;
          float along = mix(-radius, len + radius, position.x);
          vec2 p = startPoint.xz + axis * along + vec2(-axis.y, axis.x) * position.y * radius;
          float ground = mix(startPoint.y, endPoint.y, clamp(along / len, 0.0, 1.0));
          vEdge = vec3(along / radius, position.y, len / radius);
          vec4 world = modelMatrix * vec4(p.x, ground * uExag + 0.16, p.y, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }`,
      fragmentShader: `
        uniform vec3 uCameraPos;
        uniform float uTileFade;
        ${HAZE_SHARE}
        varying vec3 vEdge;
        varying vec3 vWorld;
        void main() {
          float d = length(vec2(vEdge.x - clamp(vEdge.x, 0.0, vEdge.z), vEdge.y));
          float visible = (1.0 - hazeShare(distance(vWorld, uCameraPos), vWorld.y)) * uTileFade;
          float fade = 1.0 - smoothstep(0.0, 1.0, d);
          gl_FragColor = vec4(0.0, 0.0, 0.0, 0.8 * fade * fade * visible);
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.InstancedBufferGeometry(), shader);
    this.mesh.frustumCulled = false;
  }

  reserve(edges: number) {
    const old = this.mesh.geometry;
    if (this.count + edges <= (old.attributes.startPoint?.count ?? 0)) return;
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([0,-1,0, 1,-1,0, 0,1,0, 1,1,0], 3));
    geometry.setIndex([0,1,2, 2,1,3]);
    geometry.instanceCount = this.count;
    const capacity = Math.max(128, (this.count + edges) * 2);
    for (const name of ['startPoint', 'endPoint']) {
      const data = new Float32Array(capacity * 3);
      if (old.attributes[name]) data.set(old.attributes[name].array);
      geometry.setAttribute(name, new THREE.InstancedBufferAttribute(data, 3).setUsage(THREE.DynamicDrawUsage));
    }
    this.mesh.geometry = geometry;
    old.dispose();
  }

  add(ax: number, a: number, az: number, x: number, g: number, z: number) {
    const { startPoint, endPoint } = this.mesh.geometry.attributes;
    startPoint.setXYZ(this.count, ax, a, az);
    endPoint.setXYZ(this.count, x, g, z);
    startPoint.needsUpdate = endPoint.needsUpdate = true;
    this.mesh.geometry.instanceCount = ++this.count;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

/** A charred floor fills the walls, leaving courtyards open.
 * The same vertices mark a cut floor and later the footprint on the ground. */
class Rubble {
  private soot?: Soot;
  private count = 0;
  private capacity = 0;
  /** First vertex, or undefined while its cosmetic geometry is queued. */
  readonly starts = new Map<number, number | undefined>();
  private readonly ends = new Map<number, number>();
  readonly mesh: THREE.Mesh;
  constructor(material: THREE.Material) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
    this.mesh.geometry.setDrawRange(0, 0);
    this.mesh.frustumCulled = false; // the tile group already culls this batch
  }

  private reserve(n: number) {
    if (n <= this.capacity) return;
    const size = Math.max(2048, n * 2);
    const old = this.mesh.geometry;
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'aColor', 'aGround']) {
      const stride = name === 'aGround' ? 1 : 3;
      const a = name === 'aColor' ? new Uint8Array(size * stride) : new Float32Array(size * stride);
      const prev = old.getAttribute(name);
      if (prev) a.set(prev.array);
      geometry.setAttribute(name, new THREE.BufferAttribute(a, stride, name === 'aColor').setUsage(THREE.DynamicDrawUsage));
    }
    this.capacity = size;
    this.mesh.geometry = geometry;
    old.dispose();
  }

  add(f: FootprintData, b: number, height: number, scale: number, terrain?: (x: number, z: number) => number, ash = false) {
    const markGround = terrain ? this.starts.get(b) === undefined : !height;
    const start = this.starts.get(b) ?? this.count;
    this.starts.set(b, start);
    const { coords, ringStart, buildingStart } = f;
    const first = buildingStart[b], last = buildingStart[b + 1];
    const offset = ringStart[first], end = ringStart[last];
    if (markGround) {
      if (!this.soot) {
        this.soot = new Soot(this.mesh.material as THREE.Material, scale);
        this.mesh.add(this.soot.mesh);
        this.soot.mesh.updateMatrixWorld(true);
      }
      this.soot.reserve(end - offset);
    }
    const holes = [];
    for (let ring = first + 1; ring < last; ring++) holes.push(ringStart[ring] - offset);
    const floor = earcut(coords.subarray ? coords.subarray(offset * 2, end * 2) : coords.slice(offset * 2, end * 2), holes);
    this.reserve(start + floor.length + (end - offset) * 12);
    const attr = this.mesh.geometry.attributes;
    const crest = f.roofs[b * ROOF_STRIDE + 7];
    const base = height ? height + 0.05 : 0.14;
    let cursor = start;
    const emit = (x: number, z: number, ground: number, y: number, c: number) => {
      attr.position.setXYZ(cursor, x, base + y, z);
      attr.aGround.setX(cursor, ground);
      attr.aColor.setXYZ(cursor++, c / 255, c * 0.86 / 255, c * 0.78 / 255);
    };
    // Keep the black surface just below the broken wall edges.
    for (const index of floor) {
      const i = (offset + index) * 2;
      const x = coords[i], z = coords[i + 1];
      emit(x, z, !height && terrain ? terrain(x, z) : crest, -0.03, 0);
    }
    for (let ring = first; ring < last; ring++) {
      const end = ringStart[ring + 1];
      let ax = coords[2 * end - 2], az = coords[2 * end - 1];
      let a = !height && terrain ? terrain(ax, az) : crest;
      for (let i = ringStart[ring]; i < end; i++) {
        const x = coords[i * 2], z = coords[i * 2 + 1];
        const dx = x - ax, dz = z - az, length = Math.hypot(dx, dz) * scale;
        if (length < 0.01) continue;
        const g = !height && terrain ? terrain(x, z) : crest;
        if (markGround) this.soot!.add(ax, height ? terrain!(ax, az) : a, az, x, height ? terrain!(x, z) : g, z);
        const width = Math.min(0.6 / length, 0.25);
        const u = dx * width, v = dz * width;
        // Extend the strip by half its width to meet the next one at the corner.
        emit(ax - u - v, az - v + u, a, 0, 76);
        emit(ax - u + v, az - v - u, a, 0, 55);
        emit(x + u - v, z + v + u, g, 0, 76);
        emit(x + u - v, z + v + u, g, 0, 76);
        emit(ax - u + v, az - v - u, a, 0, 55);
        emit(x + u + v, z + v - u, g, 0, 55);
        // A few short broken wall ends, chosen by location.
        const seed = Math.imul(Math.round(ax * 10), 73856093) ^ Math.imul(Math.round(az * 10), 19349663);
        if (!ash && length > 4 && (seed >>> 30) === 0) {
          const t = Math.min(0.4, 3 / length);
          const bx = ax + dx * t, bz = az + dz * t, bg = a + (g - a) * t;
          const rise = 0.55 + ((seed >>> 8) & 7) * 0.1;
          emit(ax, az, a, 0, 62); emit(bx, bz, bg, 0, 65); emit(ax, az, a, rise, 142);
          emit(ax, az, a, rise, 142); emit(bx, bz, bg, 0, 65); emit(bx, bz, bg, rise * 0.35, 108);
        }
        ax = x; az = z; a = g;
      }
    }
    // An ash-only rebuild has fewer triangles than an earlier cut. Clear
    // its old tail in place without touching the next building's slot.
    const oldEnd = this.ends.get(b) ?? cursor;
    if (cursor < oldEnd) attr.position.array.fill(0, cursor * 3, oldEnd * 3);
    if (height) this.ends.set(b, cursor);
    else this.ends.delete(b);
    this.count = Math.max(this.count, cursor);
    for (const attr of Object.values(this.mesh.geometry.attributes) as THREE.BufferAttribute[]) {
      attr.addUpdateRange(start * attr.itemSize, (Math.max(cursor,oldEnd) - start) * attr.itemSize);
      attr.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, this.count);
  }
  remove(b: number) {
    const start = this.starts.get(b), end = this.ends.get(b);
    if (start != null && end != null) {
      const position = this.mesh.geometry.attributes.position as THREE.BufferAttribute;
      position.array.fill(0, start*3, end*3);
      position.addUpdateRange(start*3, (end-start)*3);
      position.needsUpdate = true;
    }
    this.starts.delete(b);
    this.ends.delete(b);
  }
  dispose() { this.soot?.dispose(); this.mesh.geometry.dispose(); }
}

type BuildingRun = { chunk: number; start: number; end: number };
const PROP_CELL = 48; // tile-local metres, conservative bounds followed by an exact wall test
const propCell = (x: number, z: number) => x * 65536 + z;

export class DamagedTile {
  streets?: StreetDamage;
  private rubble?: Rubble;
  private ranges?: (BuildingRun[] | undefined)[];
  private raised: number[] = [];
  private supports = new Map<number, number[]>();
  private fallen?: Set<number>;
  private cascaded: number[] = [];
  private propCells?: { size: number; cells: Map<number, number[]> };
  private replay?: { b: number; ash?: true }[];
  private retiringIndex?: Map<number, number[]>;
  private get f() { return this.tile.footprints; }

  constructor(private tile: HouseTile, private saved: Damage, private group: THREE.Group, private buildings: THREE.Mesh[],
    private material: THREE.Material, private terrain?: (x: number, z: number) => number, private falls?: FallingStoreys,
    deferRubble = false, private supportLost?: (weld: string, key: string, total: number) => void, private walls?: CrumblingWalls) {
    if (saved.streets.length) {
      this.streets = new StreetDamage(tileSpan(tile.tile.z));
      for (const hit of saved.streets) this.streets.stamp(hit);
    }
    if (!saved.buildings.size) return;
    // The first field of keyFor is the exact round-trippable Float32 minX.
    // Skip constructing the outline of every undamaged house in the city.
    // Several footprints can start on the same line. Always check the full key.
    const xs = new Set<number>();
    for (const [key, scar] of saved.buildings) {
      if (scar.heat >= 0.3 || scar.cut != null) xs.add(Number.parseFloat(key));
    }
    if (!xs.size) return;
    const f = this.f;
    for (let b = 0; b < f.heights.length; b++) {
      if (!f.heights[b] || !xs.has(f.bounds[b * 4])) continue;
      const scar = saved.buildings.get(keyFor(f, b));
      if (scar && (scar.heat >= 0.3 || scar.cut != null)) this.collapse(b, scar, false, deferRubble && saved.buildings.size > 64);
    }
  }

  get pendingRubble() { return this.replay?.length ?? 0; }

  /** Refresh roof props and the outgoing tile even beyond the struck pier. */
  appendCascades(ids: number[]) {
    for (const id of this.cascaded) ids.push(id);
    this.cascaded.length = 0;
  }

  /** One tile upload step. Heights, roof cuts and prop ownership are already final.
   * A new hit can draw a building immediately and supersede its queued rubble. */
  restoreRubble() {
    if (!this.replay || !this.rubble) return;
    const until = performance.now() + 0.8;
    for (let i = 0; this.replay.length && i < 64; i++) {
      const { b, ash } = this.replay.pop()!;
      if (this.rubble.starts.has(b) && this.rubble.starts.get(b) === undefined) {
        this.rubble.add(this.f, b, this.f.heights[b], this.tile.metersScale, this.terrain, ash);
      }
      if ((i & 7) === 7 && performance.now() >= until) break;
    }
    if (!this.replay.length) this.replay = undefined;
  }

  scorch(hit: Hit) {
    this.streets ??= new StreetDamage(tileSpan(this.tile.tile.z));
    if (!this.streets.stamp(hit)) return false;
    this.saved.streets.push(hit);
    return true;
  }

  /** Resolve addresses lazily, once per tile, only during a destructive run. */
  private index() {
    if (this.ranges) return this.ranges;
    const ranges = this.ranges = new Array<BuildingRun[] | undefined>(this.f.heights.length);
    for (let b = 0; b < ranges.length; b++) if (this.f.bases[b] > 0) this.raised.push(b);
    this.tile.chunks.forEach(({ buildingRuns }, chunk) => {
      if (!buildingRuns) return;
      for (let i = 0; i < buildingRuns.length; i += 2) {
        const b = buildingRuns[i];
        const list = ranges[b] ??= [];
        list.push({ chunk, start: buildingRuns[i - 1] ?? 0, end: buildingRuns[i + 1] });
      }
    });
    return ranges;
  }

  /** Use the window grid's own datum and pitch. A pitched roof is not another storey. */
  storeys(b: number): Storeys {
    const base = this.f.bases[b], height = this.f.heights[b];
    for (const { chunk, start, end } of this.index()[b] ?? []) {
      const walls = this.tile.chunks[chunk];
      for (let i = start; i < end; i++) {
        const rows = houseRows(walls.place, i), step = rows && houseStorey(walls, i);
        if (step <= 0) continue;
        // A wall quad starts with its two feet. Its upper corners share the crest datum.
        const bottom = houseY(walls.place, i + 2) - houseRow(walls, i + 2) * step;
        const count = Math.max(1, Math.min(rows, Math.round((height - bottom) / step)));
        return { bottom, step, count };
      }
    }
    const count = Math.max(1, Math.round((height - base) / MAP_STOREY));
    return { bottom: base, step: (height - base) / count, count };
  }

  /** Reject clipped tile edges, raised parts and already shortened towers. */
  smallHouseKey(b: number): string | undefined {
    const f = this.f, scale = this.tile.metersScale;
    if (f.bases[b] > 0.3 || f.heights[b] < 2.4) return;
    const i = b * 4, x = f.bounds[i], z = f.bounds[i + 1], x1 = f.bounds[i + 2], z1 = f.bounds[i + 3];
    const span = tileSpan(this.tile.tile.z);
    if (Math.min(x, z, span - x1, span - z1) * scale < 0.5 || Math.hypot(x1 - x, z1 - z) * scale > SMALL_HOUSE_DIAGONAL_M) return;
    const key = keyFor(f, b);
    if (this.saved.buildings.get(key)?.cut != null || this.storeys(b).count > 2) return;
    let area = 0;
    const first = f.buildingStart[b];
    for (let r = first; r < f.buildingStart[b + 1]; r++) {
      let twice = 0;
      const end = f.ringStart[r + 1];
      for (let a = f.ringStart[r], prev = end - 1; a < end; prev = a++) {
        twice += f.coords[2 * a] * f.coords[2 * prev + 1] - f.coords[2 * prev] * f.coords[2 * a + 1];
      }
      area += (r === first ? 1 : -1) * Math.abs(twice) * 0.5 * scale * scale;
    }
    if (area > 0 && area <= SMALL_HOUSE_AREA_M2) return key;
  }

  private collapse(b: number, { heat, cut, ash, fellWithBase }: Scar, animate = false, defer = false, crumble = false) {
    const runs = this.index()[b];
    if (!runs) return false;
    const f = this.f, o = b * ROOF_STRIDE;
    const previousTop = f.heights[b];
    const left = heat >= 1 ? 0 : cut ?? Math.max(1.2, previousTop * 0.55);
    this.falls?.forget(this.group, b);
    if (animate) this.falls?.drop(this.group, b, left, f.heights[b], f.roofs[o + 7], this.buildings, runs);
    if (crumble) this.walls?.shed(this.group, f, b, left, this.buildings, runs, this.tile.metersScale, this.terrain);
    for (const { chunk, start, end } of runs) {
      // On a partial cut the existing roof closes the surviving floors.
      const walls = this.tile.chunks[chunk], { place } = walls;
      if (!left) for (let v = start; v < end; v++) setHousePoint(place, v, 0, 0, 0);
      else for (let v = start; v < end; v++) {
        charVertex(place, v);
        const y = houseY(place, v);
        if (y <= left) continue;
        // Trim the texture at the same floor. Otherwise all the old windows
        // would be squeezed onto the surviving part of the wall.
        const step = houseStorey(walls, v);
        if (step > 0) setHouseRow(walls, v, houseRow(walls, v) - (y - left) / step);
        setHouseY(place, v, left);
      }
      for (const name of left ? ['aPlace', 'aGrid'] : ['aPlace']) {
        const attr = this.buildings[chunk]?.geometry.getAttribute(name) as THREE.BufferAttribute | undefined;
        if (attr) { attr.addUpdateRange(start * 4, (end - start) * 4); attr.needsUpdate = true; }
      }
    }
    // The base is part of the address, even after the geometry is gone.
    f.heights[b] = f.roofs[o] = f.roofs[o + 1] = left;
    f.roofs[o + 6] = 0;
    if (left < previousTop) for (const id of this.raised) {
      if (!f.heights[id]) continue;
      const y = f.roofs[id*ROOF_STRIDE+7] + f.bases[id];
      if (previousTop + f.roofs[o+7] < y-0.05 || left + f.roofs[o+7] >= y-0.05) continue;
      let bases = this.supports.get(id);
      if (!bases) {
        bases = towerSupports(f,b,previousTop,id);
        if (!bases) continue;
        // A spanning floor needs positive contact and loss on every fragment.
        if (bases.length === 1 && !f.weldParts?.has(id) && outlineFor(f,b) !== outlineFor(f,id)) continue;
        this.supports.set(id,bases);
      }
      if (!bases.includes(b) || bases.some(i => f.heights[i] && f.roofs[i*ROOF_STRIDE+7]+f.heights[i] >= y-0.05)) continue;
      const weld = f.welds?.get(id);
      if (weld) {
        const total = f.weldParts?.get(id);
        if (total) this.supportLost?.(weld,keyFor(f,id),total);
        continue;
      }
      const scar: Scar = { heat: 1, fellWithBase: true };
      this.saved.buildings.set(keyFor(f,id), scar);
      if (this.collapse(id, scar, animate, defer, crumble)) this.cascaded.push(id);
    }
    // Only the foundation lays down soot and broken wall ends. The upper
    // volume still falls and loses its collision, including after reload.
    if (fellWithBase) {
      (this.fallen ??= new Set()).add(b);
      this.rubble?.remove(b);
      this.propCells = undefined;
      return true;
    }
    if (!this.rubble) {
      this.rubble = new Rubble(this.material);
      this.group.add(this.rubble.mesh);
      this.rubble.mesh.updateMatrixWorld(true);
    }
    if (defer) {
      this.rubble.starts.set(b, undefined);
      (this.replay ??= []).push({ b, ash });
    } else this.rubble.add(f, b, left, this.tile.metersScale, this.terrain, ash);
    return true;
  }

  /** Ignition, broken walls, then passable ruins. Return one impact for the effects pool. */
  burn(b: number, x: number, z: number, altitude: number, ground: number, radius: number, power: number, contact?: Contact, direct?: Direct): Collapse | null {
    const f = this.f, scale = this.tile.metersScale;
    const height = f.heights[b];
    if (height === 0) return null;
    if (contact && (contact.bottom > ground + height || contact.top < ground + f.bases[b])) return null;
    const horizontal = wallDistance(f, b, x, z) * scale;
    const d = contact || direct === 'dig' ? horizontal : Math.hypot(horizontal, Math.max(0, altitude - ground - height, ground + f.bases[b] - altitude));
    if (d >= radius) return null;
    const key = keyFor(f, b);
    const damaged = this.rubble?.starts.has(b);
    const scar = this.saved.buildings.get(key) ?? { heat: 0 };
    if (direct) {
      let cut = 0;
      if (typeof direct === 'object') {
        cut = direct.cut;
        if (direct.ash) scar.ash = true;
      }
      else if (direct !== 'dig') {
        const grid = this.storeys(b);
        if (direct !== 'rocket' || grid.count > 3) cut = floorCut(grid, floorIndex(grid, altitude - ground));
      }
      if (cut >= height - 0.01) return null;
      if (cut > f.bases[b]) scar.cut = cut;
      else scar.heat = 1;
    } else if (contact) {
      const cut = contact.bottom - ground - 1;
      if ((!damaged || scar.cut != null) && (contact.kind === 'flight' || contact.kind === 'tail') && cut > Math.max(7, f.bases[b] + 4)) {
        // A second pass can only cut lower. Leave room below the incoming limb.
        scar.cut = cut;
      } else scar.heat = 1;
    } else {
      scar.heat = Math.min(1, scar.heat + power * (1 - d / radius));
    }
    this.saved.buildings.set(key, scar);
    if (!contact && !direct && (scar.heat < 0.3 || damaged && scar.heat < 1)) return null;
    if (scar.heat < 1) scar.cut ??= f.bases[b] + Math.max(1.2, (height - f.bases[b]) * 0.55);
    if (scar.cut != null && scar.cut >= height && !damaged) scar.heat = 1;
    const full = scar.heat >= 1;
    if (!this.collapse(b, scar, !!direct, false, true)) return null;
    // Choose the closest facade so panels peel off the struck side of the house.
    let px = 0, pz = 0, width = 0, yaw = 0, best = Infinity;
    const r = f.buildingStart[b], end = f.ringStart[r + 1];
    for (let i = f.ringStart[r], j = end - 1; i < end; j = i++) {
      const ax = f.coords[2 * i], az = f.coords[2 * i + 1];
      const dx = f.coords[2 * j] - ax, dz = f.coords[2 * j + 1] - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.1) continue;
      const score = Math.hypot(x - ax - dx / 2, z - az - dz / 2) - Math.min(8, len * 0.33);
      if (score >= best) continue;
      best = score;
      px = ax + dx / 2; pz = az + dz / 2; width = len * scale;
      yaw = Math.atan2(dz, dx);
      if (insideFootprint(f, b, px - dz / len * 0.1, pz + dx / len * 0.1)) yaw += Math.PI;
    }
    const [cx, cy] = this.tile.corner;
    const cut = full ? 0 : scar.cut ?? 0;
    return { site: scar, at: [lngFromMercator(cx + px), latFromMercator(cy - pz)], floor: ground + cut, height: height - cut, width, yaw, full };
  }

  /** While the full tile uploads, the old tile is still visible and a collision
   * grid can still point at its heights. Match buildings by outline, never ordinal.
   * The full tile owns the debris, the fire and the score. */
  mirrorCuts(current: FootprintData, ids: number[]) {
    // Only format keys for houses sharing minX. A single cut can arrive
    // while thousands of undamaged outlines are still fading out.
    if (!this.retiringIndex) {
      this.retiringIndex = new Map();
      for (let b = 0; b < this.f.heights.length; b++) {
        const x = this.f.bounds[4*b], row = this.retiringIndex.get(x);
        if (row) row.push(b);
        else this.retiringIndex.set(x,[b]);
      }
    }
    const changed: number[] = [];
    for (const id of ids) {
      const candidates = this.retiringIndex.get(current.bounds[4*id]);
      if (!candidates) continue;
      const key = keyFor(current, id);
      const scar = this.saved.buildings.get(key);
      if (!scar) continue;
      for (const b of candidates) {
        if (keyFor(this.f, b) !== key) continue;
        if (this.f.heights[b] > current.heights[id]) this.collapse(b, scar);
        changed.push(b);
      }
    }
    this.hideRubble();
    return changed;
  }

  /** No second hit, debris burst or score for the other half of the same volume. */
  applyWeld(b: number, scar: Scar) {
    const left = scar.heat >= 1 ? 0 : scar.cut;
    if (left == null || this.f.heights[b] <= left) return false;
    this.saved.buildings.set(keyFor(this.f,b), { ...scar });
    return this.collapse(b,scar,!!scar.fellWithBase,false,true);
  }

  hideRubble() {
    if (this.rubble) this.rubble.mesh.visible = false;
  }

  // During a reload every roof batch, including inactive skins, sees the same
  // set of ruins. Removing a redundant upper patch invalidates this cache.
  private damagedCells(pad: number, ruins: Map<number, number | undefined>) {
    if (this.propCells?.size === ruins.size) return this.propCells.cells;
    const cells = new Map<number, number[]>(), bounds = this.f.bounds;
    for (const b of this.fallen ? [...ruins.keys(), ...this.fallen] : ruins.keys()) {
      const j = b * 4;
      const right = Math.floor((bounds[j + 2] + pad) / PROP_CELL);
      const bottom = Math.floor((bounds[j + 3] + pad) / PROP_CELL);
      for (let x = Math.floor((bounds[j] - pad) / PROP_CELL); x <= right; x++) {
        for (let z = Math.floor((bounds[j + 1] - pad) / PROP_CELL); z <= bottom; z++) {
          const key = propCell(x, z);
          const list = cells.get(key);
          if (list) list.push(b);
          else cells.set(key, [b]);
        }
      }
    }
    this.propCells = { size: ruins.size, cells };
    return cells;
  }

  /** Roof clutter uses a separate instanced draw, sometimes uploaded after the blast. */
  clearProps(mesh: THREE.InstancedMesh, only?: number[]) {
    if (!this.rubble && !this.fallen) return;
    const f = this.f, pad = 1.2 / this.tile.metersScale;
    const cells = !only && this.rubble && this.rubble.starts.size >= 32 ? this.damagedCells(pad, this.rubble.starts) : undefined;
    const ids = only ?? (cells || !this.rubble ? [] : [...this.rubble.starts.keys()]);
    if (this.fallen && !only && !cells) ids.push(...this.fallen);
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const b of ids) {
      const j = b * 4;
      minX = Math.min(minX, f.bounds[j] - pad);
      minZ = Math.min(minZ, f.bounds[j + 1] - pad);
      maxX = Math.max(maxX, f.bounds[j + 2] + pad);
      maxZ = Math.max(maxZ, f.bounds[j + 3] + pad);
    }
    // Visit each source slot once. A visible group's slot is its current
    // offset in the packed draw, even when other skins have been hidden.
    const groups = roofBatches(mesh);
    for (let g = 0; g < (groups?.length ?? 1); g++) {
      const group = groups?.[g];
      if (group && !cells) {
        const bounds = group.bounds;
        if (bounds[2] < minX || bounds[0] > maxX || bounds[3] < minZ || bounds[1] > maxZ) continue;
      }
      const a = group?.data.matrices ?? mesh.instanceMatrix.array;
      const slot = group?.slot ?? 0;
      for (let i = 0; i < a.length / 16; i++) {
        const p = i * 16;
        if (!a[p + 15]) continue;
        const x = a[p + 12], z = a[p + 14];
        if (!cells && (x < minX || x > maxX || z < minZ || z > maxZ)) continue;
        const candidates = cells ? cells.get(propCell(Math.floor(x / PROP_CELL), Math.floor(z / PROP_CELL))) : ids;
        if (!candidates) continue;
        for (const b of candidates) {
          const j = b * 4;
          if (x < f.bounds[j] - pad || x > f.bounds[j + 2] + pad || z < f.bounds[j + 1] - pad || z > f.bounds[j + 3] + pad) continue;
          if (wallDistance(f, b, x, z) > pad) continue;
          a.fill(0, p, p + 16);
          if (slot >= 0) {
            const offset = (slot + i) * 16;
            if (group) mesh.instanceMatrix.array.fill(0, offset, offset + 16);
            mesh.instanceMatrix.addUpdateRange(offset, 16);
            mesh.instanceMatrix.needsUpdate = true;
          }
          break;
        }
      }
    }
  }

  dispose() {
    this.streets?.texture.dispose();
    this.rubble?.dispose();
  }
}
