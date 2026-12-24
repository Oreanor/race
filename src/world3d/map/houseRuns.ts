import * as THREE from 'three';
import { SQUARES, type HouseBlocks } from '../tiles/houseBlocks.ts';
import { activeEnds, type FacadeIndex } from '../tiles/facadeIndices.ts';
import { within } from './forest.ts';

/** A quarter of a chunk further off than this (m) is taken whole: its squares are too small in the picture to hide much of one another. */
const SPLIT_M = 1500;

// one chunk at a time: the piece looked at, and the pieces in view, nearest first
const piece = new THREE.Box3();
const away = new Float64Array(SQUARES), from = new Int32Array(SQUARES), to = new Int32Array(SQUARES);

/**
 * A chunk of houses drawn from its nearest square to its furthest, those out of view left out, from
 * the one index it has (tiles/houseBlocks.ts). In the order they were built the far houses of a
 * chunk were as often drawn before the near ones as after, and the card shaded walls only to cover
 * them. The first stretch of the index is three's own draw; the others follow it in one call, with
 * the same program and buffers still bound.
 */
export class HouseRuns {
  /** stretches of the index to draw this frame; 0: all of it at once, as any mesh */
  draws = 0;
  private start = 0;
  private count = 0;
  /** those after the first: bytes into the index, and how many indices */
  private readonly starts = new Int32Array(SQUARES);
  private readonly counts = new Int32Array(SQUARES);
  private rest = 0;
  /** the draw range to put back after the draw (-1: not drawing) */
  private whole = -1;
  private readonly blocks: HouseBlocks;
  /** the boxes of the quarters: four squares each */
  private readonly quarters = new Float32Array(SQUARES);
  /** the squares' ends in the index in use */
  private ends: Uint32Array;

  constructor(blocks: HouseBlocks) {
    this.blocks = blocks;
    this.ends = blocks.ends;
    const { boxes } = blocks, { quarters } = this;
    for (let q = 0; q < 16; q += 4) for (let side = 0; side < 4; side++) {
      const i = q * 4 + side, join = side < 2 ? Math.min : Math.max;
      quarters[q + side] = join(boxes[i], boxes[i + 4], boxes[i + 8], boxes[i + 12]);
    }
  }

  /** The chunk's index is this one now: a style leaves out the faces it hides. */
  follow(active: FacadeIndex) {
    if (this.ends === this.blocks.ends) this.ends = new Uint32Array(SQUARES);
    activeEnds(active, this.blocks.ends, this.ends);
  }

  /** Put `piece` round one of `boxes` in the scene; how far it is over the ground, squared (m²). */
  private look(boxes: Float32Array, i: number, eye: THREE.Vector3, origin: THREE.Vector3, scale: number) {
    const { min, max } = piece;
    min.x = origin.x + boxes[i] * scale - 2; min.z = origin.z + boxes[i + 1] * scale - 2;
    max.x = origin.x + boxes[i + 2] * scale + 2; max.z = origin.z + boxes[i + 3] * scale + 2;
    const x = Math.max(min.x - eye.x, 0, eye.x - max.x), z = Math.max(min.z - eye.z, 0, eye.z - max.z);
    return x * x + z * z;
  }

  /**
   * Choose what to draw this frame; false: none of it is in view. `chunk` is the chunk's box in the
   * scene (its height serves every square), `geometry`'s draw range what would be drawn of it whole.
   */
  choose(geometry: THREE.BufferGeometry, frustum: THREE.Frustum, chunk: THREE.Box3, eye: THREE.Vector3, origin: THREE.Vector3, scale: number) {
    const { ends, quarters, blocks: { boxes } } = this;
    piece.min.y = chunk.min.y; piece.max.y = chunk.max.y;
    const inside = within(frustum, chunk) === 2;
    let n = 0;
    for (let q = 0; q < 4; q++) {
      const start = q ? ends[q * 4 - 1] : 0;
      if (start === ends[q * 4 + 3]) continue;
      const near = this.look(quarters, q * 4, eye, origin, scale), seen = inside ? 2 : within(frustum, piece);
      if (!seen) continue;
      const step = near < SPLIT_M * SPLIT_M ? 1 : 4;
      for (let k = q * 4; k < q * 4 + 4; k += step) {
        const first = k ? ends[k - 1] : 0, end = ends[k + step - 1];
        if (first === end) continue;
        let d = near;
        if (step === 1) {
          d = this.look(boxes, k * 4, eye, origin, scale);
          if (seen < 2 && !within(frustum, piece)) continue;
        }
        let i = n++;
        for (; i > 0 && away[i - 1] > d; i--) { away[i] = away[i - 1]; from[i] = from[i - 1]; to[i] = to[i - 1]; }
        away[i] = d; from[i] = first; to[i] = end;
      }
    }
    this.whole = -1;
    this.draws = this.rest = 0;
    const bytes = geometry.index!.array.BYTES_PER_ELEMENT;
    let last = -1;
    for (let i = 0; i < n; i++) {
      this.add(from[i], to[i], from[i] === last, bytes);
      last = to[i];
    }
    // the near-only relief, over the walls it stands on
    const base = ends[SQUARES - 1], full = geometry.drawRange.count;
    if (n && full > base) this.add(base, full, base === last, bytes);
    return n > 0;
  }

  /** One more stretch; `joined`: it goes on where the last one ended. */
  private add(start: number, end: number, joined: boolean, bytes: number) {
    if (!joined) this.draws++;
    const i = this.draws - 2;
    if (i < 0) {
      if (!joined) { this.start = start; this.count = 0; }
      this.count += end - start;
      return;
    }
    if (!joined) { this.starts[i] = start * bytes; this.counts[i] = 0; }
    this.counts[i] += end - start;
    this.rest += end - start;
  }

  /** Right before three draws the chunk into the frame: the first stretch is what it draws. */
  begin(geometry: THREE.BufferGeometry) {
    const range = geometry.drawRange;
    this.whole = range.count;
    range.start = this.start;
    range.count = this.count;
  }

  /** Right after: the other stretches, and the draw range as it was (the shadow maps draw the chunk whole). */
  end(renderer: THREE.WebGLRenderer, geometry: THREE.BufferGeometry) {
    if (this.whole < 0) return;
    geometry.setDrawRange(0, this.whole);
    this.whole = -1;
    if (this.draws < 2) return;
    const gl = renderer.getContext(), type = geometry.index!.array.BYTES_PER_ELEMENT === 2 ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    (renderer.extensions.get('WEBGL_multi_draw') as WEBGL_multi_draw)
      .multiDrawElementsWEBGL(gl.TRIANGLES, this.counts, 0, type, this.starts, 0, this.draws - 1);
    renderer.info.update(this.rest, gl.TRIANGLES, 1);
  }
}
