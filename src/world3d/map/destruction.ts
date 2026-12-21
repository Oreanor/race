import * as THREE from 'three';
import earcut from 'earcut';
import { ROOF_STRIDE, type FootprintData, type TileData } from '../tiles/buildTile.ts';
import { latFromMercator, lngFromMercator, tileSpan, type LngLat } from '../mercator.ts';
import { insideFootprint } from './footprintQuery.ts';
import { roofMatrices } from './vegetation.ts';

/** Damage survives tile eviction, but no meshes or tile data are retained by a run. */
type Hit = { x: number; z: number; radius: number; power: number };
type Scar = { heat: number; cut?: number };
type Damage = { buildings: Map<string, Scar>; streets: Hit[] };
type Contact = { kind: 'foot' | 'ram' | 'flight' | 'tail'; bottom: number; top: number };
export type Impact = { at: LngLat; altitude: number; radius: number; power: number; arrival: number; contact?: Contact };
export type Collapse = { at: LngLat; floor: number; height: number; width: number; yaw: number; full: boolean };
export const STREET_SIZE = 512;
export const BREACH = 180;

export class Destruction {
  ruins = 0;
  readonly pending: Impact[] = [];
  readonly collapses: Collapse[] = [];
  readonly tiles = new Map<string, Damage>();
  constructor(readonly changed: () => void) {}

  hit(impact: Impact) {
    if (this.pending.length < 96) this.pending.push(impact);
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

/** Independent of the ordering of buildings in the lite and detailed tile. */
function keyFor(f: FootprintData, b: number) {
  const i = b * 4;
  return [f.bounds[i], f.bounds[i + 1], f.bounds[i + 2], f.bounds[i + 3], f.coords[f.ringStart[f.buildingStart[b]] * 2]].join('/');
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

/** One rubble batch per damaged tile. A second hit lowers the same vertices.
 * The outer shell follows every ring, including courtyards. */
class Rubble {
  private count = 0;
  private capacity = 0;
  private starts = new Map<number, number>();
  readonly mesh: THREE.Mesh;
  constructor(material: THREE.Material) {
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), material);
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

  add(f: FootprintData, b: number, height: number, full: boolean, scale: number, ledge: number) {
    const start = this.starts.get(b) ?? this.count;
    this.starts.set(b, start);
    const flat: number[] = [], holes: number[] = [];
    for (let r = f.buildingStart[b]; r < f.buildingStart[b + 1]; r++) {
      if (flat.length) holes.push(flat.length / 2);
      for (let i = f.ringStart[r]; i < f.ringStart[r + 1]; i++) flat.push(f.coords[i * 2], f.coords[i * 2 + 1]);
    }
    const indices = earcut(flat, holes);
    const crest = f.roofs[b * ROOF_STRIDE + 7];
    let cursor = start;
    const emit = (x: number, y: number, z: number, c: number) => {
      this.reserve(cursor + 1);
      const attr = this.mesh.geometry.attributes;
      attr.position.setXYZ(cursor, x, ledge + y, z);
      attr.aGround.setX(cursor, crest);
      attr.aColor.setXYZ(cursor++, c / 255, c * 0.86 / 255, c * 0.78 / 255);
    };
    const noise = (i: number) => ((Math.imul(i + 1357 * b, 1597334677) >>> 8) % 1000) / 1000;
    const bed = Math.min(1.2, height * 0.35);
    for (let t = 0; t < indices.length; t++) {
      const i = indices[t];
      emit(flat[i * 2], bed * (0.55 + noise(i)), flat[i * 2 + 1], 42 + noise(i + 2) * 39);
    }
    let edge = 0;
    for (let ring = 0; ring <= holes.length; ring++) {
      const end = holes[ring] ?? flat.length / 2, first = holes[ring - 1] ?? 0;
      for (let i = first; i < end; i++) {
        const j = i + 1 < end ? i + 1 : first;
        const x = flat[i * 2], z = flat[i * 2 + 1], dx = flat[j * 2] - x, dz = flat[j * 2 + 1] - z;
        const len = Math.hypot(dx, dz);
        if (len < 0.01) continue;
        const steps = Math.min(20, Math.ceil(len * scale / 3.2));
        const nx = -dz / len / scale, nz = dx / len / scale;
        const top = (n: number) => height * (0.18 + 0.82 * noise(n));
        for (let s = 0; s < steps; s++, edge++) {
          const ax = x + dx * s / steps, az = z + dz * s / steps;
          const bx = x + dx * (s + 1) / steps, bz = z + dz * (s + 1) / steps;
          const a = top(edge), h = top(edge + 1);
          const gray = (full ? 63 : 84) + 60 * noise(edge + 21);
          const width = (0.6 + noise(edge + 5)) * (full ? 1.45 : 0.6);
          // Both faces slope towards a jagged ridge. Thick broken sections cover the skirt.
          for (const sign of [-1, 1]) {
            const u = nx * width * sign, v = nz * width * sign;
            emit(ax + u, -1.5, az + v, 45); emit(ax, a, az, gray); emit(bx, h, bz, gray);
            emit(ax + u, -1.5, az + v, 45); emit(bx, h, bz, gray); emit(bx + u, -1.5, bz + v, 53);
          }
        }
      }
    }
    this.count = Math.max(this.count, cursor);
    for (const attr of Object.values(this.mesh.geometry.attributes) as THREE.BufferAttribute[]) {
      attr.addUpdateRange(start * attr.itemSize, (cursor - start) * attr.itemSize);
      attr.needsUpdate = true;
    }
    this.mesh.geometry.setDrawRange(0, this.count);
  }
  dispose() { this.mesh.geometry.dispose(); }
}

export class DamagedTile {
  streets?: StreetDamage;
  private rubble?: Rubble;
  private stages = new Map<number, { full: boolean; height: number }>();
  private ranges?: Map<number, { chunk: number; start: number; end: number }[]>;
  private get f() { return this.tile.footprints; }

  constructor(private tile: TileData, private saved: Damage, private group: THREE.Group, private buildings: THREE.Mesh[],
    private material: THREE.Material) {
    if (saved.streets.length) {
      this.streets = new StreetDamage(tileSpan(tile.tile.z));
      for (const hit of saved.streets) this.streets.stamp(hit);
    }
    if (saved.buildings.size) for (let b = 0; b < this.f.heights.length; b++) {
      const scar = saved.buildings.get(keyFor(this.f, b));
      if (scar && (scar.heat >= 0.3 || scar.cut != null)) this.collapse(b, scar);
    }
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
    const ranges = this.ranges = new Map<number, { chunk: number; start: number; end: number }[]>();
    this.tile.chunks.forEach(({ buildingRuns }, chunk) => {
      if (!buildingRuns) return;
      for (let i = 0; i < buildingRuns.length; i += 2) {
        const b = buildingRuns[i];
        let list = ranges.get(b);
        if (!list) ranges.set(b, list = []);
        list.push({ chunk, start: buildingRuns[i - 1] ?? 0, end: buildingRuns[i + 1] });
      }
    });
    return ranges;
  }

  private collapse(b: number, { heat, cut }: Scar) {
    const runs = this.index().get(b);
    if (!runs) return false;
    const f = this.f, o = b * ROOF_STRIDE;
    const height = this.stages.get(b)?.height ?? f.heights[b];
    const full = heat >= 1;
    const left = full ? Math.min(2.6, height * 0.23) : cut ?? Math.max(1.2, height * 0.55);
    const ledge = cut != null && !full ? Math.max(0, left - 3.5) : 0;
    for (const { chunk, start, end } of runs) {
      // The vertices are shared by all skins and the shadow pass. Keep the
      // original lower facade on a high cut and cap it with the rubble batch.
      const xyz = this.tile.chunks[chunk].positions;
      if (!ledge) xyz.fill(0, start * 3, end * 3);
      else for (let i = start * 3 + 1; i < end * 3; i += 3) xyz[i] = Math.min(xyz[i], ledge);
      const attr = this.buildings[chunk]?.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
      if (attr) { attr.addUpdateRange(start * 3, (end - start) * 3); attr.needsUpdate = true; }
    }
    this.stages.set(b, { height, full });
    f.bases[b] = 0;
    f.heights[b] = f.roofs[o] = f.roofs[o + 1] = left;
    f.roofs[o + 6] = 0;
    if (!this.rubble) {
      this.rubble = new Rubble(this.material);
      this.group.add(this.rubble.mesh);
      this.rubble.mesh.updateMatrixWorld(true);
    }
    this.rubble.add(f, b, left - ledge, full, this.tile.metersScale, ledge);
    return true;
  }

  /** Ignition, broken walls, then a low shell. Return one impact for the effects pool. */
  burn(b: number, x: number, z: number, altitude: number, ground: number, radius: number, power: number, contact?: Contact): Collapse | null {
    const stage = this.stages.get(b);
    if (stage?.full) return null;
    const f = this.f, scale = this.tile.metersScale;
    const height = f.heights[b];
    if (contact && (contact.bottom > ground + height || contact.top < ground + f.bases[b])) return null;
    const horizontal = wallDistance(f, b, x, z) * scale;
    const d = contact ? horizontal : Math.hypot(horizontal, Math.max(0, altitude - ground - height, ground - altitude));
    if (d >= radius) return null;
    const key = keyFor(f, b);
    const scar = this.saved.buildings.get(key) ?? { heat: 0 };
    if (contact) {
      const cut = contact.bottom - ground - 1;
      if ((!stage || scar.cut != null) && (contact.kind === 'flight' || contact.kind === 'tail') && cut > Math.max(7, f.bases[b] + 4)) {
        // A second pass can only cut lower. Leave room below the incoming limb.
        scar.cut = cut;
      } else scar.heat = 1;
    } else {
      scar.heat = Math.min(1, scar.heat + power * (1 - d / radius));
      this.saved.buildings.set(key, scar);
      if (scar.heat < 0.3 || stage && scar.heat < 1) return null;
    }
    this.saved.buildings.set(key, scar);
    const full = scar.heat >= 1;
    if (!this.collapse(b, scar)) return null;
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
    return { at: [lngFromMercator(cx + px), latFromMercator(cy - pz)], floor: ground + cut, height: height - cut, width, yaw, full };
  }

  /** Roof clutter uses a separate instanced draw, sometimes uploaded after the blast. */
  clearProps(mesh: THREE.InstancedMesh, only?: number[]) {
    if (!this.stages.size) return;
    const f = this.f, pad = 1.2 / this.tile.metersScale;
    const ids = only ?? [...this.stages.keys()];
    for (const a of [mesh.instanceMatrix.array, ...roofMatrices(mesh)]) for (let i = 0; i < a.length / 16; i++) {
      const p = i * 16;
      if (!a[p + 15]) continue;
      const x = a[p + 12], z = a[p + 14];
      for (const b of ids) {
        const j = b * 4;
        if (x < f.bounds[j] - pad || x > f.bounds[j + 2] + pad || z < f.bounds[j + 1] - pad || z > f.bounds[j + 3] + pad) continue;
        if (wallDistance(f, b, x, z) > pad) continue;
        a.fill(0, p, p + 16);
        if (a === mesh.instanceMatrix.array) {
          mesh.instanceMatrix.addUpdateRange(p, 16);
          mesh.instanceMatrix.needsUpdate = true;
        }
        break;
      }
    }
  }

  dispose() {
    this.streets?.texture.dispose();
    this.rubble?.dispose();
  }
}
