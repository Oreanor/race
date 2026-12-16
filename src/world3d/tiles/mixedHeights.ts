import type { ChunkData } from './buildTile.ts';

type Attributes = Pick<ChunkData, 'positions' | 'win' | 'facade'>;

/** Sparse [attribute offset, alternate value] pairs. Swap instead of adding
 * deltas so repeated style changes restore the original floats exactly. */
export type MixedHeights = Attributes & { active: boolean };

export function selectMixedHeights(target: Attributes, other: MixedHeights, mixed: boolean) {
  if (mixed === other.active) return false;
  for (const key of ['positions', 'win', 'facade'] as const) {
    const edits = other[key], values = target[key];
    for (let i = 0; i < edits.length; i += 2) {
      const index = edits[i], value = values[index];
      values[index] = edits[i + 1];
      edits[i + 1] = value;
    }
  }
  other.active = mixed;
  return true;
}

/** Record only the moving parts of the existing mesh. No new faces or
 * per-frame work. Row spacing, ground-level doors and UV origins stay put. */
export class ExtraFloors {
  positions: number[] = [];
  win: number[] = [];
  facade: number[] = [];
  maxHeight = 0;

  roof(batch: Attributes, start: number, end: number, rise: number) {
    for (let i = start; i < end; i++) {
      const y = batch.positions[3 * i + 1] + rise;
      this.maxHeight = Math.max(this.maxHeight, y);
      this.positions.push(3 * i + 1, y);
      // A cornice or parapet stores the bottom of its profile here.
      const w = 4 * i;
      if (batch.win[w] === 0 && batch.win[w + 1] === 0 && batch.win[w + 3] > 0) {
        this.win.push(w + 2, batch.win[w + 2] + rise);
      }
    }
  }

  wall(batch: Attributes, first: number, rise: number) {
    this.roof(batch, first + 2, first + 4, rise);
    if (batch.win[first * 4 + 1] < 1) return;
    const rows = Math.round(rise / batch.win[first * 4 + 3]);
    const count = batch.win[first * 4 + 1] + rows;
    for (let i = first; i < first + 4; i++) {
      this.win.push(4 * i + 1, count);
      if (i >= first + 2) this.facade.push(3 * i + 1, batch.facade[3 * i + 1] + rows);
    }
  }

  pier(bottom: number, top: number, y: number, length: number, rise: number) {
    for (let i = 0; i < 4; i++) {
      this.positions.push(3 * (top + i) + 1, y + rise);
      this.facade.push(3 * (top + i) + 1, length + rise);
      this.win.push(4 * (bottom + i) + 3, length + rise, 4 * (top + i) + 3, length + rise);
    }
  }

  finish(): MixedHeights {
    return {
      active: false, positions: Float32Array.from(this.positions),
      win: Float32Array.from(this.win), facade: Float32Array.from(this.facade),
    };
  }
}
