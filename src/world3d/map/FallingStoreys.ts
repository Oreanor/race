import * as THREE from 'three';
import { houseGround, houseRow, houseStorey, houseY, setHouseGround, setHouseRow, setHouseY } from '../tiles/housePack.ts';
import { houseGeometry, houseVertices } from './houseGeometry.ts';

type Run = { chunk: number; start: number; end: number };
type Piece = { mesh: THREE.Mesh; y: Float32Array; v: Float32Array };
type Fall = { group: THREE.Group; b: number; cut: number; height: number; start: number; pieces: Piece[] };

/** Brief copy of the floors above a break. The tile itself already has the
 * final roof, so a moving wall never changes the surviving rooms or collisions. */
export class FallingStoreys {
  private active = new Set<Fall>();
  private now = 0;
  // A chunk can hold a whole district. Bound the triangle scan to the pages
  // covering this house. The exact vertex check still handles unordered faces.
  private pages = new WeakMap<THREE.BufferAttribute, { limit: number; version: number; ranges: Uint32Array }>();

  private triangleSpan(index: THREE.BufferAttribute, limit: number, vertices: number, start: number, end: number) {
    let page = this.pages.get(index);
    if (!page || page.limit !== limit || page.version !== index.version) {
      const ranges = new Uint32Array(Math.ceil(vertices / 256) * 2);
      for (let i = 0; i < limit; i += 3) {
        const k = (index.array[i] >>> 8) * 2;
        if (!ranges[k + 1]) ranges[k] = i;
        ranges[k + 1] = i + 3;
      }
      this.pages.set(index, page = { limit, version: index.version, ranges });
    }
    let first = limit, last = 0;
    for (let k = (start >>> 8) * 2; k < page.ranges.length && k * 128 < end; k += 2) {
      if (!page.ranges[k + 1]) continue;
      first = Math.min(first, page.ranges[k]);
      last = Math.max(last, page.ranges[k + 1]);
    }
    return { first, last };
  }

  private remove(fall: Fall) {
    for (const { mesh } of fall.pieces) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    this.active.delete(fall);
  }

  forget(group: THREE.Group, b?: number) {
    for (const fall of this.active) if (fall.group === group && (b == null || b === fall.b)) this.remove(fall);
  }

  drop(group: THREE.Group, b: number, cut: number, height: number, crest: number, meshes: THREE.Mesh[], runs: Run[]) {
    if (this.active.size >= 6 || !cut || height <= cut) return;
    const pieces: Piece[] = [];
    for (const { chunk, start, end } of runs) {
      const source = meshes[chunk], original = source?.geometry, walls = houseVertices(original);
      if (!original?.index || !walls) continue;
      const { index } = original, { place } = walls;
      const indices: number[] = [];
      // Only triangles of this building and the selected facade skin.
      const limit = Math.min(index.count, original.userData.baseIndexCount ?? original.drawRange.count);
      const { first, last } = this.triangleSpan(index, limit, place.length / 4, start, end);
      for (let i = first; i < last; i += 3) {
        const a = index.array[i];
        if (a < start || a >= end) continue;
        const c = index.array[i + 1], d = index.array[i + 2];
        if (Math.max(houseY(place, a), houseY(place, c), houseY(place, d)) <= cut) continue;
        indices.push(a - start, c - start, d - start);
      }
      if (!indices.length) continue;
      const own = {
        place: place.slice(start * 4, end * 4), paint: walls.paint.slice(start * 4, end * 4), grid: walls.grid.slice(start * 4, end * 4),
      };
      const geometry = houseGeometry(own);
      geometry.setIndex(indices);
      // sorted with the block it breaks off from
      geometry.boundingSphere = original.boundingSphere;
      const y = new Float32Array(end - start), v = new Float32Array(end - start);
      for (let i = 0; i < y.length; i++) {
        y[i] = houseY(own.place, i) + houseGround(own.place, i) - crest;
        v[i] = houseRow(own, i);
        setHouseGround(own.place, i, crest);
      }
      const mesh = new THREE.Mesh(geometry, source.material);
      mesh.onBeforeRender = source.onBeforeRender;
      mesh.frustumCulled = false;
      group.add(mesh);
      mesh.updateMatrixWorld(true);
      pieces.push({ mesh, y, v });
    }
    if (!pieces.length) return;
    const fall = { group, b, cut, height, start: this.now, pieces };
    this.active.add(fall);
    this.move(fall, 0);
  }

  private move({ pieces, cut }: Fall, distance: number) {
    for (const { mesh, y, v } of pieces) {
      const { aPlace, aGrid } = mesh.geometry.attributes, walls = houseVertices(mesh.geometry)!;
      for (let i = 0; i < y.length; i++) {
        const bottom = y[i] - distance;
        setHouseY(walls.place, i, Math.max(bottom, cut));
        // The lower edge disappears into the break. Keep window spacing fixed.
        const step = houseStorey(walls, i);
        if (bottom < cut && step > 0) setHouseRow(walls, i, v[i] + (cut - bottom) / step);
      }
      aPlace.needsUpdate = aGrid.needsUpdate = true;
    }
  }

  update(now: number) {
    this.now = now;
    for (const fall of this.active) {
      const distance = 4.905 * ((now - fall.start) / 1000) ** 2;
      if (distance >= fall.height - fall.cut) this.remove(fall);
      else this.move(fall, distance);
    }
  }
}
