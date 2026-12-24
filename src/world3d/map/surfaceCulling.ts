import * as THREE from 'three';
import type { SurfaceCells } from '../tiles/surfaceGeometry.ts';

type Indices = Uint16Array | Uint32Array;

/** Rebuild only when a cell enters or leaves the view. Keep the original index
 * intact for gameplay and for restoring the full view without a second copy. */
export class SurfaceSelection {
  private readonly visible = new Uint8Array(64);
  private readonly next = new Uint8Array(64);
  /** indices a cell */
  private readonly sizes = new Uint32Array(64);
  private count = 0;
  private partial = false;

  private readonly cells: SurfaceCells;
  private readonly source: Indices;

  constructor(cells: SurfaceCells, source: Indices) {
    this.cells = cells;
    this.source = source;
    let start = 0;
    for (const packed of cells.ends) {
      this.sizes[packed & 63] += (packed >>> 6) - start;
      start = packed >>> 6;
    }
  }

  /**
   * Return the change in resident CPU buffer bytes for this tile. With a `margin` the list also
   * takes the cells in it, and is written again only when a cell that is not in it comes into view,
   * or when more than the `spare` share of it has gone out.
   */
  update(geometry: THREE.BufferGeometry, frustum: THREE.Frustum, box: THREE.Box3,
    origin: THREE.Vector3, scale: number, relief: number, margin?: THREE.Frustum, compact = true, spare = 1) {
    const { boxes, ends } = this.cells;
    const { visible, next, source, sizes } = this;
    let changed = false, entering = false, all = true, any = false, gone = 0;
    for (let b = 0; b < boxes.length; b += 8) {
      if (boxes[b] === Infinity) continue;
      box.min.set(origin.x + boxes[b] * scale, boxes[b + 1] + boxes[b + 6] * relief, origin.z + boxes[b + 2] * scale);
      box.max.set(origin.x + boxes[b + 3] * scale, boxes[b + 4] + boxes[b + 7] * relief, origin.z + boxes[b + 5] * scale);
      // Keep recently visible cells a little longer so camera shake at a
      // boundary doesn't repeatedly upload the same index buffer.
      const cell = b / 8;
      const hit = frustum.intersectsBox(box.expandByScalar(visible[cell] ? 10 : 2));
      if (hit) {
        any = true;
        if (!visible[cell]) entering = true;
      }
      next[cell] = hit || margin?.intersectsBox(box) ? 1 : 0;
      if (!next[cell]) all = false;
      if (visible[cell] !== next[cell]) changed = true;
      if (visible[cell] > next[cell]) gone += sizes[cell];
    }
    // Use the original index until there's time to trim a newly exposed tile.
    // For a partial buffer, always restore missing visible cells immediately.
    if (!compact && !this.partial) {
      geometry.setDrawRange(0, any ? source.length : 0);
      return 0;
    }
    if (!changed || ((margin || !compact) && !entering && gone <= this.count * spare)) {
      geometry.setDrawRange(0, any ? this.count : 0);
      return 0;
    }
    visible.set(next);
    const index = geometry.index!;
    if (all || !any) {
      const delta = this.restoreIndex(geometry);
      this.count = any ? source.length : 0;
      geometry.setDrawRange(0, this.count);
      return delta;
    }
    const extra = this.partial ? 0 : source.byteLength;
    if (!this.partial) {
      index.array = source instanceof Uint16Array ? new Uint16Array(source.length) : new Uint32Array(source.length);
      this.partial = true;
    }
    // Merge consecutive visible runs, including runs in different cells. Short
    // runs use a direct loop to avoid creating thousands of subarray views.
    const out = index.array as Indices;
    let end = 0, count = 0;
    for (let i = 0; i < ends.length;) {
      const start = end;
      if (!visible[ends[i] & 63]) {
        end = ends[i++] >>> 6;
        continue;
      }
      do { end = ends[i++] >>> 6; } while (i < ends.length && visible[ends[i] & 63]);
      if (end - start > 128) {
        out.set(source.subarray(start, end), count);
        count += end - start;
      } else {
        for (let k = start; k < end; k++) out[count++] = source[k];
      }
    }
    this.count = count;
    geometry.setDrawRange(0, count);
    index.clearUpdateRanges();
    index.addUpdateRange(0, count);
    index.needsUpdate = true;
    return extra;
  }

  private restoreIndex(geometry: THREE.BufferGeometry) {
    if (!this.partial) return 0;
    this.partial = false;
    const index = geometry.index!;
    index.array = this.source;
    index.clearUpdateRanges();
    index.needsUpdate = true;
    return -this.source.byteLength;
  }

  release(geometry: THREE.BufferGeometry) {
    if (!this.partial) return 0;
    this.visible.fill(0);
    this.count = 0;
    return this.restoreIndex(geometry);
  }
}
