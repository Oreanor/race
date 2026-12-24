import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildTile, clipRing, glazingLimits, omitBorderWall } from '../src/world3d/tiles/buildTile.ts';
import { tileAt, tileCorner, tileSpan, mercatorX, mercatorY } from '../src/world3d/mercator.ts';
import { tilesAround, tilesCovering } from '../src/world3d/tiles/tilePlan.ts';
import { VectorTile } from '@mapbox/vector-tile';
import { releaseWorkerJobs } from '../src/world3d/tiles/workerRecovery.ts';
import { PerfMonitor } from '../src/world3d/perf/PerfMonitor.ts';
import { facadeGlassAt, facadeWindows, type FacadeWindow } from '../src/world3d/map/facadeGlass.ts';
import { isZebraJunction } from '../src/world3d/tiles/worldTile.ts';
import { HIGH_RISE_HEIGHT } from '../src/game/buildings/BuildingStyles.ts';
import { doorSteps, DOOR_HEADROOM, encodeClearance, gradeOffset, HUMP_STEPS, STEP_RISE, STEP_ROWS } from '../src/world3d/tiles/doorSteps.ts';

test('zebras stay on square junctions and skip skewed forks or duplicate arms', () => {
  const arms = (...degrees: number[]) => degrees.map(angle => {
    const radians = angle * Math.PI / 180;
    return { dx: Math.cos(radians), dy: Math.sin(radians) };
  });
  assert.equal(isZebraJunction(arms(0, 90, 180)), true);
  assert.equal(isZebraJunction(arms(0, 82, 180, 268)), true);
  assert.equal(isZebraJunction(arms(0, 135, 250)), false);
  assert.equal(isZebraJunction(arms(0, 25, 180)), false);
  assert.equal(isZebraJunction(arms(0, 0, 90, 180)), false);
  assert.equal(isZebraJunction(arms(0, 45, 90, 180, 270)), false);
});

test('facade glass follows the rendered grid on sloping ground', () => {
  const chunk = {
    positions: Float32Array.of(0, 0, 0, 4, 0, 0, 4, 6, 0, 0, 6, 0),
    normals: Int8Array.from([0, 0, 127, 0, 0, 127, 0, 0, 127, 0, 0, 127]),
    colors: new Uint8Array(12),
    style: new Float32Array(12),
    ground: Float32Array.of(10, 12, 10, 10),
    facade: Float32Array.of(0, 0, 0, 2, 2 / 3, 0, 2, 2, 0, 0, 2, 0),
    win: Float32Array.of(2, 2, 2, 3, 2, 2, 2, 3, 2, 2, 2, 3, 2, 2, 2, 3),
    winSize: Float32Array.of(1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0),
    windowStart: new Uint8Array(4),
  };
  assert.equal(facadeGlassAt(chunk, 1, 0, 11.5, [0, 0, -1], 1, 1, 'original'), true);
  assert.equal(facadeGlassAt(chunk, 3, 0, 14.5, [0, 0, -1], 1, 1, 'original'), true);
  assert.equal(facadeGlassAt(chunk, 2, 0, 11.5, [0, 0, -1], 1, 1, 'original'), false);
  assert.equal(facadeGlassAt(chunk, 1, 1, 11.5, [0, 0, -1], 1, 1, 'original'), false);
  assert.equal(facadeGlassAt(chunk, 1, 0, 11.5, [0, 0, 1], 1, 1, 'original'), false);
  chunk.windowStart.fill(encodeClearance(1));
  assert.equal(facadeGlassAt(chunk, 1, 0, 11.5, [0, 0, -1], 1, 1, 'original'), false);
  assert.equal(facadeGlassAt(chunk, 3, 0, 14.5, [0, 0, -1], 1, 1, 'original'), true);
});

/** A wall with a window grid, as buildTile writes one: from x = 0 east along z, its foot on ground[0] and ground[1], its top on the crest. */
type TestWall = {
  z: number; cols: number; rows: number; cellW: number; cellH: number; paneW: number; paneH: number;
  /** the wall's foot and top (m over the ground under each corner), the grid's foot (m over the crest) */
  y0: number; y1: number; v0: number;
  /** the ground under A and B, and the crest */
  ground: [number, number, number];
  rgb: [number, number, number]; center: [number, number];
};
const WALL: TestWall = {
  z: 0, cols: 8, rows: 2, cellW: 2, cellH: 3, paneW: 1.1, paneH: 1.5, y0: -3.5, y1: 7, v0: 0.4,
  ground: [12, 12, 12], rgb: [0, 0, 0], center: [8, -5],
};
/** the facade's v at the wall's corners: A's foot, B's foot, the top (the rows level whatever the ground) */
const wallV = (w: TestWall) => [(w.y0 + w.ground[0] - w.ground[2] - w.v0) / w.cellH, (w.y0 + w.ground[1] - w.ground[2] - w.v0) / w.cellH, (w.y1 - w.v0) / w.cellH];
/** the ground under A in rows from the grid's foot, and its change per column */
const wallFoot = (w: TestWall) => [(w.ground[0] - w.ground[2] - w.v0) / w.cellH, (w.ground[1] - w.ground[0]) / w.cellH / w.cols];
function wallChunk(walls: TestWall[]) {
  const each = <T extends Float32Array | Int8Array | Uint8Array>(out: T, per: number, value: (w: TestWall, corner: number) => number[]) => {
    walls.forEach((w, i) => { for (let corner = 0; corner < 4; corner++) out.set(value(w, corner), (i * 4 + corner) * per); });
    return out;
  };
  const n = walls.length * 4;
  // corners A0, B0, B1, A1
  const atB = (corner: number) => corner === 1 || corner === 2, up = (corner: number) => corner >= 2;
  return {
    positions: each(new Float32Array(n * 3), 3, (w, c) => [atB(c) ? w.cols * w.cellW : 0, up(c) ? w.y1 : w.y0, w.z]),
    normals: each(new Int8Array(n * 3), 3, () => [0, 0, 127]),
    colors: each(new Uint8Array(n * 3), 3, (w) => w.rgb),
    style: each(new Float32Array(n * 3), 3, () => [0, 0.3, 12]),
    ground: each(new Float32Array(n), 1, (w, c) => [up(c) ? w.ground[2] : w.ground[atB(c) ? 1 : 0]]),
    facade: each(new Float32Array(n * 3), 3, (w, c) => [atB(c) ? w.cols : 0, wallV(w)[up(c) ? 2 : atB(c) ? 1 : 0], 0]),
    win: each(new Float32Array(n * 4), 4, (w) => [w.cols, w.rows, w.cellW, w.cellH]),
    winSize: each(new Float32Array(n * 4), 4, (w, c) => [w.paneW, w.paneH, wallFoot(w)[0] + (atB(c) ? w.cols * wallFoot(w)[1] : 0), wallFoot(w)[1]]),
    windowStart: new Uint8Array(n),
    center: each(new Float32Array(n * 2), 2, (w) => w.center),
  };
}
/**
 * Where the GPU carries (u, v) on the wall: the two triangles buildTile's quad draws (A0 B0 B1 and
 * A0 B1 A1), each interpolating linearly - worked out from the corners, not as facadeGlass does it.
 */
function drawnHeight(w: TestWall, exaggeration: number, u: number, v: number) {
  const [vA, vB, vT] = wallV(w), top = w.y1 + w.ground[2] * exaggeration;
  const corners = [
    [0, vA, w.y0 + w.ground[0] * exaggeration], [w.cols, vB, w.y0 + w.ground[1] * exaggeration], [w.cols, vT, top], [0, vT, top],
  ];
  for (const [i, j, k] of [[0, 1, 2], [0, 2, 3]]) {
    const [pu, pv, ph] = corners[i], [qu, qv, qh] = corners[j], [ru, rv, rh] = corners[k];
    const det = (qu - pu) * (rv - pv) - (ru - pu) * (qv - pv);
    const s = ((u - pu) * (rv - pv) - (ru - pu) * (v - pv)) / det, t = ((qu - pu) * (v - pv) - (u - pu) * (qv - pv)) / det;
    if (s >= -1e-9 && t >= -1e-9 && s + t <= 1 + 1e-9) return ph + s * (qh - ph) + t * (rh - ph);
  }
  return NaN;
}
/** The cell a window's middle is in and how far above the cell's middle it is (rows): the drawn height searched for it. */
function cellOf(w: TestWall, exaggeration: number, found: FacadeWindow) {
  const u = found.x / w.cellW;
  let lo = Math.min(wallV(w)[0], wallV(w)[1]), hi = wallV(w)[2];
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    // (no height under the wall's foot: still too low)
    if (drawnHeight(w, exaggeration, u, mid) >= found.y) hi = mid; else lo = mid;
  }
  const row = Math.floor(lo);
  return { u, column: Math.floor(u), row, lift: lo - row - 0.5 };
}
/** Lowest row that clears the ground across the entire facade. */
const lowestRow = (w: TestWall) => Math.ceil((Math.max(w.ground[0], w.ground[1]) - w.ground[2] - w.v0) / w.cellH);
const near = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) < eps;
/** a spread of wall colours: each seeds its own rhythm, window kind and scheme */
const TONES = Array.from({ length: 48 }, (_, i): [number, number, number] => [(i * 37 + 11) % 256, (i * 91 + 60) % 256, (i * 53 + 140) % 256]);
const SLOPES: [number, number, number][] = [[12, 12, 12], [9, 12, 12], [12, 9, 12], [8, 9, 12]];

test('a downhill corner alone does not open a partial basement row', () => {
  for (const ground of SLOPES) {
    const chunk = wallChunk([{ ...WALL, ground }]);
    const exposed = Math.max(ground[0], ground[1]) <= 9;
    for (const x of [1, 15]) {
      assert.equal(facadeGlassAt(chunk, x, 0, 10.9, [0, 0, -1], 1, 1, 'victorian'), exposed);
    }
    for (const skin of ['original', 'modern', 'victorian', 'futuristic'] as const) {
      const windows: FacadeWindow[] = [];
      facadeWindows(chunk, 8, -5, 0.01, 1, 1, skin, true, windows);
      assert.equal(windows.some(w => w.y < 12.4), exposed, `${skin} on ${ground}`);
      assert.ok(windows.some(w => w.y > 12.4 && w.y < 15.4));
    }
  }
});

test('a hillside exposes whole bays at its low end in either direction', () => {
  for (const [low, count] of [[6, 4], [7.7, 3], [8.6, 0]]) for (const reverse of [false, true]) {
    const chunk = wallChunk([{ ...WALL, ground: reverse ? [12, low, 12] : [low, 12, 12] }]);
    const windows: FacadeWindow[] = [];
    facadeWindows(chunk, 8, -5, .01, 1, 1, 'victorian', true, windows);
    const lower = windows.filter(w => w.y < 12.4);
    assert.equal(lower.length, count);
    for (const w of lower) {
      const uphillEdge = (reverse ? 16 - w.x : w.x) + w.hw;
      assert.ok(uphillEdge <= 2 * count && w.y - w.hh > low + uphillEdge * (12 - low) / 16);
    }
  }
});

test('a pair of wide downhill bays clears a small rise but not an obstructed reveal', () => {
  for (const reverse of [false, true]) {
    const chunk = wallChunk([{ ...WALL, cellW: 3.2, ground: reverse ? [12, 8.6, 12] : [8.6, 12, 12] }]);
    for (const rise of [.04, .4]) {
      const code = encodeClearance(rise / WALL.cellH);
      const allowance = WALL.cellH * (code / HUMP_STEPS) ** 2;
      assert.ok(allowance >= rise && allowance < rise + .06);
      chunk.windowStart.fill(code);
      const windows: FacadeWindow[] = [];
      facadeWindows(chunk, 8, -5, .01, 1, 1, 'victorian', true, windows);
      const lower = windows.filter(w => w.y < 12.4);
      assert.equal(lower.length, rise < .1 ? 2 : 0);
      for (const w of lower) {
        assert.ok(facadeGlassAt(chunk, w.x, w.z, w.y, [0, 0, -1], 1, 1, 'victorian', true));
      }
    }
  }
});

test('paired sashes clear a downhill room without requiring a window in the masonry bay', () => {
  // Choose a house with pairs at each end and a blank third bay.
  const rgb = TONES.find(rgb => {
    const windows: FacadeWindow[] = [];
    facadeWindows(wallChunk([{ ...WALL, rgb }]), 8, -5, .01, 1, 1, 'original', true, windows);
    return windows.filter(w => w.y > 15.4).map(w => w.x).sort((a, b) => a - b).join() === '1,3,7,9,13,15';
  });
  assert.ok(rgb);
  for (const reverse of [false, true]) for (const low of [8.9, 9.3]) {
    const chunk = wallChunk([{ ...WALL, rgb, ground: reverse ? [12, low, 12] : [low, 12, 12] }]);
    const windows: FacadeWindow[] = [];
    facadeWindows(chunk, 8, -5, .01, 1, 1, 'original', true, windows);
    const bottom = windows.filter(w => w.y < 12.4);
    assert.equal(bottom.length, low === 8.9 ? 2 : 0);
    for (const w of bottom) {
      assert.ok(facadeGlassAt(chunk, w.x, w.z, w.y, [0, 0, -1], 1, 1, 'original', true));
      assert.ok(w.y - w.hh > low + ((reverse ? 16 - w.x : w.x) + w.hw) * (12 - low) / 16);
    }
  }
});

test('a hollow exposes only a full run between the uphill jambs', () => {
  const chunk = { ...wallChunk([WALL]), windowStart: new Int16Array(4).fill(gradeOffset(-5) * 256) };
  const windows: FacadeWindow[] = [];
  facadeWindows(chunk, 8, -5, .01, 1, 1, 'victorian', true, windows);
  const lower = windows.filter(w => w.y < 12.4);
  assert.deepEqual(lower.map(w => w.x).sort((a,b) => a-b), [7, 9, 11]);
  for (const w of lower) {
    assert.ok(facadeGlassAt(chunk, w.x, w.z, w.y, [0, 0, -1], 1, 1, 'victorian', true));
  }
  chunk.windowStart.fill(gradeOffset(-4) * 256);
  assert.ok(!facadeGlassAt(chunk, 9, 0, 10.9, [0, 0, -1], 1, 1, 'victorian', true));
});

test('a pavement crest only masks bays it reaches, including the uphill jamb', () => {
  const c = wallChunk([WALL]);
  // The peak of this three-metre rise lies in the centre of bay 4.
  const chunk = { ...c, windowStart: new Int16Array(4).fill(gradeOffset(3) * 256) };
  const glass = (x: number) => facadeGlassAt(chunk, x, 0, 13.9, [0, 0, -1], 1, 1, 'victorian');
  assert.ok(glass(1));
  assert.ok(!glass(9));
  assert.ok(!glass(15), 'the uphill jamb reaches the slope before the centre');
  chunk.windowStart.fill(gradeOffset(2) * 256);
  assert.ok(glass(15));
  assert.ok(!glass(9));
});

test('a full-height shopfront cannot use the sill clearance of an ordinary window', () => {
  const chunk = wallChunk([{ ...WALL, ground: [12.79, 12.79, 12] }]);
  for (let i = 2; i < chunk.style.length; i += 3) chunk.style[i] = HIGH_RISE_HEIGHT;
  const windows: FacadeWindow[] = [];
  facadeWindows(chunk, 8, -5, .01, 1, 1, 'original', true, windows);
  assert.ok(windows.length > 0);
  for (const w of windows) assert.ok(w.y - w.hh >= 12.79);
});

test('facade windows lie on the glass facadeGlassAt finds, under every skin', () => {
  let count = 0;
  for (const skin of ['original', 'modern', 'victorian', 'futuristic'] as const) {
    for (const ground of SLOPES) for (const exaggeration of [1, 1.5]) for (const rgb of TONES.slice(0, 16)) {
      const wall = { ...WALL, ground, rgb }, chunk = wallChunk([wall]);
      const out: FacadeWindow[] = [];
      facadeWindows(chunk, 8, -5, 0.01, exaggeration, 1, skin, false, out);
      const top = wall.y1 + ground[2] * exaggeration;
      for (const w of out) {
        const label = `${skin} ${ground} x${exaggeration} rgb ${rgb} at ${w.x}, ${w.y}`;
        assert.deepEqual([w.z, w.nx, w.nz], [0, 0, 1], label);
        assert.ok(w.hw > 0.1 && w.hh > 0.1 && w.y + w.hh < top, label);
        // all of it on the wall: a bay the end would slice is left out, so nothing arrives cut
        assert.ok(w.x - w.hw > -1e-9 && w.x + w.hw < wall.cols * wall.cellW + 1e-9, label);
        // the middle, and the glass most of the way to its edges
        for (const [sx, sy] of [[0, 0], [0.8, 0.8], [-0.8, 0.8], [0.8, -0.8], [-0.8, -0.8]]) {
          assert.equal(facadeGlassAt(chunk, w.x + sx * w.hw, 0, w.y + sy * w.hh, [0, 0, -1], exaggeration, 1, skin), true, label);
        }
        count++;
      }
      // the back of the wall is not glass, nor is the wall over a window's lintel
      if (out.length) {
        assert.equal(facadeGlassAt(chunk, out[0].x, 0, out[0].y, [0, 0, 1], exaggeration, 1, skin), false, `${skin}: back of the wall`);
        // (the opening, frame and all, is 1.3 times the glass; a glass tower's next storey is just over it)
        if (skin !== 'futuristic') assert.equal(facadeGlassAt(chunk, out[0].x, 0, out[0].y + out[0].hh * 1.3 + 0.1, [0, 0, -1], exaggeration, 1, skin), false, `${skin}: over the lintel`);
      }
    }
  }
  assert.ok(count > 2000);
});

test('facade windows stand in their cells at the drawn height, on a slope and with the terrain exaggerated', () => {
  let french = 0, shops = 0, low = 0;
  for (const ground of SLOPES) for (const exaggeration of [1, 1.5]) for (const rgb of TONES) {
    const wall = { ...WALL, ground, rgb }, chunk = wallChunk([wall]);
    for (const skin of ['victorian', 'original', 'modern'] as const) {
      const out: FacadeWindow[] = [];
      facadeWindows(chunk, 8, -5, 0.01, exaggeration, 1, skin, false, out);
      const cells = new Set<string>();
      for (const w of out) {
        const { u, column, row, lift } = cellOf(wall, exaggeration, w);
        const label = `${skin} ${ground} x${exaggeration} rgb ${rgb}: column ${column} row ${row} lift ${lift}`;
        // the middle of a column, in a row of the grid over the ground
        assert.ok(near(u - column, 0.5) && column >= 0 && column < wall.cols, label);
        assert.ok(row < wall.rows, label);
        if (row < lowestRow(wall)) {
          // A paired sash may sit below the uphill end. Both openings
          // must clear the grade, even at the uphill jamb of the pair.
          const end = ground[0] < ground[1] ? column : wall.cols - 1 - column;
          assert.ok(skin === 'original' && end < 2 && row === -1, label);
          const mate = out.some(other => near(Math.abs(other.x - w.x), wall.cellW)
            && cellOf(wall, exaggeration, other).row === row);
          assert.ok(mate, label);
          const uphill = Math.min(ground[0], ground[1]) + Math.abs(ground[1] - ground[0]) * 2 / wall.cols;
          assert.ok(w.y - w.hh > uphill * exaggeration, label);
        }
        assert.ok(!cells.has(`${column},${row}`), label);
        cells.add(`${column},${row}`);
        if (row < 0) low++;
        // metres a row takes where the window is drawn (its own height unless the slope is exaggerated)
        const rise = (drawnHeight(wall, exaggeration, u, row + 0.51 + lift) - drawnHeight(wall, exaggeration, u, row + 0.49 + lift)) / 0.02;
        const hh = w.hh / rise * wall.cellH;
        if (skin === 'victorian') {
          // taller, narrower sashes in the middle of the cell
          assert.ok(near(lift, 0) && near(w.hw, 1.1 * 0.8 * 0.46) && near(hh, 1.5 * 1.06 * 0.46), label);
        } else if (skin === 'modern' && !near(lift, 0)) {
          // a shopfront on the ground floor, set low
          assert.ok(row === 0 && near(lift, -0.06) && near(w.hw, 0.44 * wall.cellW) && near(hh, 0.36 * wall.cellH), label);
          shops++;
        } else if (!near(lift, 0)) {
          // a French window: from 12 cm over the floor to the usual head height, never on the ground floor
          assert.ok(skin === 'original' && row > 0, label);
          assert.ok(near((0.5 + lift) * wall.cellH - hh, 0.12) && near(lift * wall.cellH + hh, 1.5 * 0.5), label);
          french++;
        }
      }
      if (skin !== 'victorian') continue;
      // every cell over the ground but the door's, one bay in five of the ground floor
      const all = wall.cols * (wall.rows - lowestRow(wall));
      const doors = [...Array(wall.cols).keys()].filter((column) => !cells.has(`${column},0`));
      assert.ok(doors.length >= 1 && doors.length <= 2 && cells.size === all - doors.length, `${ground} rgb ${rgb}: ${cells.size} of ${all}`);
      if (doors.length === 2) assert.equal(doors[1] - doors[0], 5);
    }
  }
  assert.ok(french > 0 && shops > 0 && low > 0, `${french} French windows, ${shops} shopfronts, ${low} below the grid's foot`);
});

test('facade windows keep the old city rhythm: blank bays stay blank', () => {
  // by the distance from the wall's nearer end: every other bay, after each pair, after each three
  const blank = { other: '1,3,4,6', pairs: '2,5', threes: '3,4' };
  const seen = new Set<string>();
  for (const rgb of TONES) {
    const wall = { ...WALL, rgb }, chunk = wallChunk([wall]);
    const out: FacadeWindow[] = [];
    facadeWindows(chunk, 8, -5, 0.01, 1, 1, 'original', false, out);
    const rows = [0, 1].map((row) => out.filter((w) => cellOf(wall, 1, w).row === row).map((w) => cellOf(wall, 1, w).column));
    assert.deepEqual(rows[0], rows[1]);
    const gone = [...Array(wall.cols).keys()].filter((column) => !rows[0].includes(column));
    if (!gone.length) continue;
    assert.ok(Object.values(blank).includes(gone.join()), `rgb ${rgb}: bays ${gone} blank`);
    seen.add(gone.join());
    // and no glass there for a shot either
    for (const column of gone) assert.equal(facadeGlassAt(chunk, (column + 0.5) * wall.cellW, 0, 12 + 0.4 + 1.5, [0, 0, -1], 1, 1, 'original'), false);
    // every other bay: the windows half as wide again as the pane, where the bay has room
    if (gone.join() === blank.other) assert.ok(out.every((w) => w.hw > 1.1 * 0.5 * 0.9), `rgb ${rgb}`);
  }
  assert.deepEqual([...seen].sort(), Object.values(blank).sort());
  // a wide bay never drops every other one
  for (const rgb of TONES) {
    const wall = { ...WALL, rgb, cellW: 3 }, out: FacadeWindow[] = [];
    facadeWindows(wallChunk([wall]), 8, -5, 0.01, 1, 1, 'original', false, out);
    const gone = [...Array(wall.cols).keys()].filter((column) => !out.some((w) => cellOf(wall, 1, w).column === column));
    assert.notEqual(gone.join(), blank.other);
  }
});

test('facade windows are those of the house asked for, added to the list', () => {
  const mine = { ...WALL, rgb: TONES[3] }, other = { ...WALL, z: 10, center: [8, 15] as [number, number], rgb: TONES[3] };
  const chunk = wallChunk([mine, other]);
  const sparse = { ...chunk, wallQuads: new Uint32Array([0, 4]), center: new Float32Array([8, -5, 8, 15]) };
  for (const skin of ['original', 'modern', 'victorian', 'futuristic', 'mixed'] as const) {
    const out: FacadeWindow[] = [];
    facadeWindows(chunk, 8, -5, 0.01, 1, 1, skin, false, out);
    const first = out.length;
    assert.ok(first > 0 && out.every((w) => w.z === 0), skin);
    facadeWindows(chunk, 8, 15, 0.01, 1, 1, skin, false, out);
    assert.equal(out.length, first * 2, skin);
    assert.ok(out.slice(first).every((w, i) => w.z === 10 && w.x === out[i].x && w.y === out[i].y), skin);
    facadeWindows(chunk, 8, 5, 0.01, 1, 1, skin, false, out);
    assert.equal(out.length, first * 2, skin);
    // a wider reach takes both
    const both: FacadeWindow[] = [];
    facadeWindows(chunk, 8, 5, 10.5, 1, 1, skin, false, both);
    assert.equal(both.length, first * 2, skin);
    const selected: FacadeWindow[] = [];
    facadeWindows(sparse, 8, 15, 0.01, 1, 1, skin, false, selected);
    assert.deepEqual(selected, both.slice(first), skin);
  }
});

test('southern screens preserve the glass bounds and leave mixed old-city bays alone', () => {
  for (const rgb of TONES) {
    const chunk = wallChunk([{ ...WALL, rgb }]);
    const windows = (skin: 'original' | 'southern' | 'mixed') => {
      const out: FacadeWindow[] = [];
      facadeWindows(chunk, 8, -5, .01, 1, 1, skin, true, out);
      return out;
    };
    const original = windows('original'), recessed = windows('southern');
    assert.equal(recessed.length, original.length);
    for (const pane of recessed) {
      assert.ok(near(pane.hw, WALL.paneW / 2) && near(pane.hh, WALL.paneH / 2));
      assert.ok(facadeGlassAt(chunk, pane.x, pane.z, pane.y, [0, 0, -1], 1, 1, 'southern'));
    }
    assert.deepEqual(windows('mixed'), original);
    for (let i = 2; i < chunk.style.length; i += 3) chunk.style[i] = 60;
    assert.deepEqual(windows('southern'), windows('original'));
  }
});

test('high rises have a full row of office windows and taller shopfronts in the original skin', () => {
  for (const rgb of TONES) {
    const wall = { ...WALL, rgb, cellW: 3.2 };
    const chunk = wallChunk([wall]);
    for (let i = 2; i < chunk.style.length; i += 3) chunk.style[i] = HIGH_RISE_HEIGHT;
    const panes: FacadeWindow[] = [];
    facadeWindows(chunk, 8, -5, .01, 1, 1, 'original', true, panes);
    const shops = panes.filter(w => cellOf(wall, 1, w).row === 0);
    assert.equal(panes.length - shops.length, wall.cols);
    assert.ok(shops.length >= wall.cols - 1);
    assert.ok(shops.every(w => cellOf(wall, 1, w).lift < 0 && w.hh > wall.paneH / 2));
    for (const w of panes) {
      assert.ok(w.hw < wall.cellW / 2);
      assert.ok(facadeGlassAt(chunk, w.x, w.z, w.y, [0, 0, -1], 1, 1, 'original'));
    }
  }
});

test('a step and a door must fit below the first belt course even on rising ground', () => {
  const rowStep = 3.1;
  const limit = (rowStep - DOOR_HEADROOM - STEP_RISE - 1.9) / rowStep;
  let entrances = 0;
  for (const rgb of TONES) {
    const wall = { rgb, nx: 0, nz: 127, style: [0, .3, 12] as [number, number, number],
      cols: 5, colW: 3, rowStep, u0: 0, u1: 5, slope: 0 };
    entrances += doorSteps({ ...wall, foot0: limit - .001 }).length;
    assert.deepEqual(doorSteps({ ...wall, foot0: limit + .001 }), []);
  }
  assert.ok(entrances > 0);
});

test('with the opening pictures on, each window keeps inside its cell', () => {
  let count = 0;
  for (const rgb of TONES) for (const skin of ['original', 'modern', 'victorian'] as const) {
    const wall = { ...WALL, rgb }, out: FacadeWindow[] = [];
    facadeWindows(wallChunk([wall]), 8, -5, 0.01, 1, 1, skin, true, out);
    for (const w of out) {
      const { row, lift } = cellOf(wall, 1, w);
      const label = `${skin} rgb ${rgb}: ${w.hw} x ${w.hh}, lift ${lift}`;
      // fitOpening: the picture, frame and all, within 96% of the cell (a ribbon's glass runs edge to edge)
      assert.ok(w.hw <= wall.cellW / 2 + 1e-9 && Math.abs(lift) * wall.cellH + w.hh < wall.cellH * 0.49 + 1e-9, label);
      assert.ok(row >= 0 && row < wall.rows, label);
      count++;
    }
    // a front door takes its ground-floor cell and no other (victorian: one bay in twelve)
    if (skin !== 'victorian') continue;
    const upstairs = out.filter((w) => cellOf(wall, 1, w).row === 1).length;
    assert.ok(upstairs === wall.cols && out.length - upstairs >= wall.cols - 1, `rgb ${rgb}: ${out.length} windows`);
  }
  assert.ok(count > 500);
});

test('with the opening pictures on, loggias are glazed and a glass tower shows its pictures\' panes', () => {
  // modern: a loggia is a dark recess until its picture glazes it; doors only take ground-floor cells
  let glazed = 0;
  for (const rgb of TONES) {
    const wall = { ...WALL, rgb }, chunk = wallChunk([wall]);
    const upstairs = (textured: boolean) => {
      const out: FacadeWindow[] = [];
      facadeWindows(chunk, 8, -5, 0.01, 1, 1, 'modern', textured, out);
      return out.map((w) => cellOf(wall, 1, w)).filter((cell) => cell.row === 1);
    };
    const plain = upstairs(false), pictured = upstairs(true);
    const loggias = pictured.filter((cell) => !plain.some((p) => p.column === cell.column));
    assert.equal(pictured.length, plain.length + loggias.length, `rgb ${rgb}`);
    // every third bay from the wall's ends, the picture set low in the cell
    for (const cell of loggias) assert.ok(Math.min(cell.column, wall.cols - 1 - cell.column) % 3 === 1 && cell.lift < 0, `rgb ${rgb}: column ${cell.column}`);
    glazed += loggias.length;
  }
  assert.ok(glazed > 0);
  // futuristic: the curtain wall picture is a storey high, five panes across, a spandrel over them
  const curtain = { pitch: WALL.cellH * 3.2571 / 5, hh: WALL.cellH * (0.987 - 0.213) / 2 };
  let curtains = 0, count = 0;
  for (const rgb of TONES) {
    const wall = { ...WALL, rgb }, chunk = wallChunk([wall]);
    const plain: FacadeWindow[] = [], out: FacadeWindow[] = [];
    facadeWindows(chunk, 8, -5, 0.01, 1, 1, 'futuristic', false, plain);
    facadeWindows(chunk, 8, -5, 0.01, 1, 1, 'futuristic', true, out);
    for (const w of out) {
      const { row, lift } = cellOf(wall, 1, w), label = `rgb ${rgb}: ${w.x}, ${w.y}`;
      // on the wall, within its storey
      assert.ok(w.x - w.hw > -1e-9 && w.x + w.hw < wall.cols * wall.cellW + 1e-9, label);
      assert.ok(row >= 0 && row < wall.rows && Math.abs(lift) * wall.cellH + w.hh < wall.cellH / 2 + 1e-6, label);
      count++;
    }
    const low = out.filter((w) => cellOf(wall, 1, w).row === 0);
    const high = out.filter((w) => cellOf(wall, 1, w).row === 1);
    // Whole modules, centred on the run with equal margins. A lobby may
    // replace central ones on the ground floor without shifting its neighbours.
    assert.ok(near(high[0].x + high.at(-1)!.x, wall.cols * wall.cellW));
    for (const w of low) assert.ok(high.some(p => near(p.x, w.x) && near(p.hw, w.hw)));
    if (!near(low[0].hh, curtain.hh)) {
      if (near(plain[0].hh, 0.24 * wall.cellH)) {
        // A whole six-pane picture between fins, including the frame.
        assert.ok(near(low[0].hh, 0.24 * wall.cellH * (0.9746 - 0.0286)));
      } else {
        assert.ok(near(low[0].hh, plain[0].hh) && near(low[0].y, plain[0].y), `rgb ${rgb}`);
      }
      continue;
    }
    curtains++;
    assert.ok(near(plain[0].hh, 0.46 * wall.cellH) && near(cellOf(wall, 1, low[0]).lift, 0.5 - (0.213 + 0.987) / 2), `rgb ${rgb}`);
    const margin = (wall.cols * wall.cellW - high.length * curtain.pitch) / 2;
    assert.ok(margin >= 0 && margin < curtain.pitch / 2);
    for (let i = 0; i < high.length; i++) {
      assert.ok(near(high[i].x, margin + (i + 0.5) * curtain.pitch), `rgb ${rgb}: pane ${i} at ${high[i].x}`);
      assert.ok(near(high[i].hw, curtain.pitch * 0.46), `rgb ${rgb}: pane ${i} cut to ${high[i].hw}`);
    }
  }
  assert.ok(curtains > 0 && count > 500, `${curtains} curtain walls, ${count} panes`);
});

test('a seam through a pane never removes or duplicates it in gameplay', () => {
  for (const skin of ['futuristic', 'modern', 'original', 'victorian'] as const) {
    for (const rgb of TONES.slice(0, 10)) {
      const wall = { ...WALL, rgb, ground: [0, 0, 0] as [number, number, number] };
      const all: FacadeWindow[] = [], split: FacadeWindow[] = [];
      facadeWindows(wallChunk([wall]), 8, -5, .01, 1, 1, skin, true, all);
      for (const edge of [[1, 2], [0, 3]]) {
        const part = wallChunk([wall]);
        for (const corner of edge) {
          part.positions[3 * corner] = 7;
          part.facade[3 * corner] = 3.5;
        }
        facadeWindows(part, 8, -5, .01, 1, 1, skin, true, split);
      }
      assert.equal(split.length, all.length, skin);
      all.forEach((pane, i) => assert.ok(near(split[i].x, pane.x) && near(split[i].y, pane.y), skin));
    }
  }
});

test('futuristic glass stays clear of cornices and whole lobby bays, including on slopes', () => {
  let lobbies = 0, checked = 0;
  for (const rgb of TONES) for (const ground of SLOPES) {
    const wall = { ...WALL, y1: 6.15, rgb, ground };
    const chunk = wallChunk([wall]);
    const head = wall.rows - wallV(wall)[2];
    for (let i = 2; i < 12; i += 3) chunk.facade[i] = glazingLimits(3, 0.055, head);
    const panes: FacadeWindow[] = [];
    facadeWindows(chunk, 8, -5, 0.01, 1, 1, 'futuristic', true, panes);
    const upper = panes.filter(w => cellOf(wall, 1, w).row === 1);
    const low = panes.filter(w => cellOf(wall, 1, w).row === 0);
    if (low.length < upper.length && ground[0] === ground[1]) {
      lobbies++;
      assert.ok(upper.length - low.length === 2 || upper.length - low.length === 3);
      assert.ok(low.every(w => Math.abs(w.x - 8) > w.hw + 0.9));
      assert.equal(facadeGlassAt(chunk, 8, 0, 13.5, [0, 0, -1], 1, 1, 'futuristic', true), false);
    }
    for (const pane of panes) {
      assert.ok(pane.y + pane.hh <= wall.y1 + ground[2] + 1e-5);
      assert.ok(pane.x - pane.hw >= 0.055 * wall.cellW && pane.x + pane.hw <= (wall.cols - 0.055) * wall.cellW);
      for (const dx of [-0.95, 0, 0.95]) {
        assert.equal(facadeGlassAt(chunk, pane.x + dx * pane.hw, 0, pane.y, [0, 0, -1], 1, 1, 'futuristic', true), true);
      }
      checked++;
    }
  }
  assert.ok(checked > 500 && lobbies > 0);
});

test('frame diagnostics preserve the worst stage cost and reset the sampling window', () => {
  const raf = globalThis.requestAnimationFrame, cancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
  try {
    const monitor = new PerfMonitor({ getExtension: () => null } as unknown as WebGL2RenderingContext);
    const tick = (monitor as unknown as { tick: (now: number) => void }).tick;
    tick(10);
    monitor.reportStages({ draw: 4, stream: 2 });
    monitor.reportStages({ draw: 21, stream: 1 });
    tick(610);
    assert.deepEqual(monitor.latest.stages, { draw: 21, stream: 2 });
    monitor.reportStages({ draw: 3 });
    tick(1210);
    assert.deepEqual(monitor.latest.stages, { draw: 3 });
    monitor.dispose();
  } finally {
    globalThis.requestAnimationFrame = raf; globalThis.cancelAnimationFrame = cancel;
  }
});

test('worker failure releases its tiles while preserving other workers and newer requests', () => {
  const jobs = new Map([
    [1, { key: 'a', worker: 0 }], [2, { key: 'b', worker: 1 }],
    [3, { key: 'c', worker: 0 }], [4, { key: 'c', worker: 1 }],
  ]);
  const pending = new Map([['a', { id: 1 }], ['b', { id: 2 }], ['c', { id: 4 }]]);
  assert.deepEqual(releaseWorkerJobs(0, jobs, pending), ['a']);
  assert.deepEqual([...jobs.keys()], [2, 4]);
  assert.deepEqual([...pending.keys()], ['b', 'c']);
  assert.equal(pending.get('c')!.id, 4);
  assert.deepEqual(releaseWorkerJobs(0, jobs, pending), []);
});
import { PbfReader, PbfWriter } from 'pbf';
import { assembleBuildings, assembledWall } from '../src/world3d/tiles/buildingAssembly.ts';

function buildingPbf(rings: number[][][], height?: number) {
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'building'); layer.writeVarintField(5, 4096); layer.writeVarintField(15, 2);
    if (height !== undefined) {
      layer.writeStringField(3, 'render_height');
      layer.writeMessage(4, (_, value) => value.writeVarintField(5, height), undefined);
    }
    for (const ring of rings) layer.writeMessage(2, (_, feature) => {
      if (height !== undefined) feature.writePackedVarint(2, [0, 0]);
      feature.writeVarintField(1, 42); // intentionally shared by unrelated source features
      feature.writeVarintField(3, 3);
      const commands = [9]; let x = 0, y = 0;
      ring.forEach(([px, py], i) => {
        if (i === 1) commands.push(((ring.length - 1) << 3) | 2);
        const dx = px - x, dy = py - y;
        commands.push((dx << 1) ^ (dx >> 31), (dy << 1) ^ (dy >> 31)); x = px; y = py;
      });
      commands.push(15); feature.writePackedVarint(4, commands);
    }, undefined);
  }, undefined);
  return pbf.finish().slice().buffer as ArrayBuffer;
}

/** buildingPbf with an `aeroway` layer holding one `aerodrome` polygon */
function airfieldPbf(buildings: number[][][], field: number[][]) {
  const pbf = new PbfWriter();
  const square = (feature: PbfWriter, ring: number[][]) => {
    const commands = [9]; let x = 0, y = 0;
    ring.forEach(([px, py], i) => {
      if (i === 1) commands.push(((ring.length - 1) << 3) | 2);
      const dx = px - x, dy = py - y;
      commands.push((dx << 1) ^ (dx >> 31), (dy << 1) ^ (dy >> 31)); x = px; y = py;
    });
    commands.push(15); feature.writePackedVarint(4, commands);
  };
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'building'); layer.writeVarintField(5, 4096); layer.writeVarintField(15, 2);
    buildings.forEach((ring, i) => layer.writeMessage(2, (_, feature) => {
      feature.writeVarintField(1, i + 1); feature.writeVarintField(3, 3); square(feature, ring);
    }, undefined));
  }, undefined);
  pbf.writeMessage(3, (_, layer) => {
    layer.writeStringField(1, 'aeroway'); layer.writeVarintField(5, 4096); layer.writeVarintField(15, 2);
    layer.writeMessage(2, (_, feature) => {
      feature.writeVarintField(1, 99); feature.writePackedVarint(2, [0, 0]); feature.writeVarintField(3, 3); square(feature, field);
    }, undefined);
    layer.writeStringField(3, 'class');
    layer.writeMessage(4, (_, value) => value.writeStringField(1, 'aerodrome'), undefined);
  }, undefined);
  return pbf.finish().slice().buffer as ArrayBuffer;
}

test('jagged town blocks keep their chosen skin and windows on the long runs', () => {
  const shape = [[0, 0], [65, 0], [68, 3], [59, 27], [42, 18], [36, 44], [11, 42], [6, 25], [-3, 22]];
  const rings = Array.from({ length: 10 }, (_, i) => shape.map(([x, y]) => [250 + i * 95 + x, 280 + y]));
  const data = buildTile(buildingPbf(rings), { z: 14, x: 7808, y: 6190 }, { chunks: 1, windows: false, detailed: { region: 'Portugal' } });
  assert.equal(data.footprints.buildingStart.length - 1, rings.length);
  const c = data.chunks[0];
  assert.ok(c.style.every((v, i) => i % 3 !== 1 || v < 1));
  assert.ok(c.wallQuads!.length >= rings.length);
  for (const q of c.wallQuads!) {
    const a = q * 3;
    const length = Math.hypot(c.positions[a + 3] - c.positions[a], c.positions[a + 5] - c.positions[a + 2]);
    assert.ok(length * data.metersScale >= 3.39);
  }
});

test('buildings on an airfield are marked futuristic, the rest keep their roll', async () => {
  const { isAirportStyle } = await import('../src/world3d/tiles/buildTile.ts');
  const terminal = [[300, 300], [1500, 300], [1500, 900], [300, 900]];
  const town = [[2600, 2600], [3600, 2600], [3600, 3200], [2600, 3200]];
  const field = [[0, 0], [2000, 0], [2000, 2000], [0, 2000]];
  const data = buildTile(airfieldPbf([terminal, town], field), { z: 14, x: 7808, y: 6190 }, { chunks: 1, windows: false, detailed: { region: 'Portugal' } });
  const chunk = data.chunks[0];
  const x = (i: number) => chunk.positions[i * 3] / tileSpan(14) * 4096;
  let airport = 0, plain = 0;
  for (let i = 0; i < chunk.style.length / 3; i++) {
    const roll = chunk.style[i * 3 + 1];
    if (x(i) < 1800) { assert.ok(isAirportStyle(roll)); airport++; }
    else if (x(i) > 2400) { assert.ok(!isAirportStyle(roll) && roll >= 0 && roll < 1); plain++; }
  }
  assert.ok(airport > 0 && plain > 0);
  const wall = { rgb: [120, 130, 140] as [number, number, number], nx: 0, nz: 127, cols: 12, colW: 3, rowStep: 3.4, foot0: 0, u0: 0, u1: 12, slope: 0 };
  assert.equal(doorSteps({ ...wall, style: [0.1, 2.3, 12] }).length, 0);
});

test('a complete downhill wall in a cross-tile building uses the local grade', () => {
  const tile = { z: 14, x: 11107, y: 3981 };
  // The roof is fixed by the uphill wing. A complete oblique return
  // measured in tile and world units differs only by rounding.
  const ring = [[2060,570],[1970,553],[1987,463],[2077,480]];
  const outline = ring.map(([x,z]): [number,number] => [tile.x*4096+x, tile.y*4096+z]);
  const buildingAssemblies = new Map([['0:0', {
    key:'hill', height:5, base:0, crest:6, contours:[outline], outline,
  }]]);
  const data = buildTile(buildingPbf([ring]), tile, {
    chunks:1, windows:false, detailed:{region:'Russia'}, buildingAssemblies,
    terrain:{grid:1, heights:new Float32Array(4)}, facesStreet:()=>true,
  });
  const c=data.chunks[0];
  assert.equal(c.wallQuads.length,4);
  for (const q of c.wallQuads) assert.ok(c.win[4*q+1]>=3, 'all four walls have room for three storeys');
});

test('a shallow slope already exposes the foundation below the entrance level', () => {
  const tile = { z: 14, x: 7808, y: 6190 };
  const ring = [[512, 512], [3584, 512], [3584, 768], [512, 768]];
  const heights = Float32Array.of(0, 2, 0, 2);
  const c = buildTile(buildingPbf([ring], 8), tile, {
    chunks: 1, detailed: { region: 'Portugal' }, windows: false, terrain: { heights, grid: 1 },
  }).chunks[0];
  const walls = [...c.wallQuads].filter(q => Math.abs(c.normals[q * 3 + 2]) > 120 && c.win[q * 4] > 0);
  assert.equal(walls.length, 2);
  for (const q of walls) {
    const high = Math.max(c.winSize[q * 4 + 2], c.winSize[(q + 1) * 4 + 2]);
    assert.ok(near(-high * c.win[q * 4 + 3], STEP_RISE), 'first floor starts one step above the uphill end');
  }
});

test('the wall reaches the bottom of a hollow deeper than the standard skirt', () => {
  const tile = { z: 14, x: 7808, y: 6190 };
  const ring = [[128, 512], [3968, 512], [3968, 720], [128, 720]];
  const grid = 8, heights = new Float32Array((grid + 1) ** 2);
  heights[grid + 1 + 4] = -6;
  const c = buildTile(buildingPbf([ring], 8), tile, {
    chunks: 1, detailed: { region: 'Portugal' }, windows: false, terrain: { heights, grid },
  }).chunks[0];
  const q = c.wallQuads.find(q => c.normals[q * 3 + 2] < -120);
  assert.ok(q !== undefined);
  assert.ok(c.positions[q * 3 + 1] < -6);
  assert.ok(c.positions[(q + 1) * 3 + 1] < -6);
});

test('a low hall spans a ridge without burying its only storey', () => {
  const tile = { z: 14, x: 7808, y: 6190 };
  const ring = [[128, 512], [3968, 512], [3968, 720], [128, 720]];
  const grid = 8, heights = new Float32Array((grid + 1) ** 2);
  heights[grid + 1 + 3] = 4;
  const data = buildTile(buildingPbf([ring], 5), tile, {
    chunks: 1, detailed: { region: 'Portugal' }, windows: false, terrain: { heights, grid },
  });
  const c = data.chunks[0];
  const crest = data.footprints.roofs[7];
  assert.ok(crest + 5 - 4 >= 3.19, 'a whole room at the highest crossing');
  for (const q of c.wallQuads) assert.equal(c.ground[q + 2], crest, 'collision and roof use the same height');
});

test('a hillside crest between corners masks an entire lower facade row', () => {
  const tile = { z: 14, x: 7808, y: 6190 };
  const ring = [[128, 512], [3968, 512], [3968, 1500], [128, 1500]];
  const buffer = buildingPbf([ring]);
  const grid = 8, heights = new Float32Array((grid + 1) ** 2);
  const options = { chunks: 1, windows: false, detailed: { region: 'Portugal' } };
  const flat = buildTile(buffer, tile, { ...options, terrain: { heights, grid } }).chunks[0];
  assert.ok(flat.windowStart.every(row => row === 0));
  const shoreHeights = Float32Array.from(heights);
  shoreHeights[1 * (grid + 1) + 4] = 4;
  const slope = buildTile(buffer, tile, { ...options, terrain: { heights, grid, shoreHeights } }).chunks[0];
  const north = tileSpan(tile.z) * 512 / 4096;
  const rows = [...slope.windowStart].filter((_, i) => slope.win[i * 4] > 0 && Math.abs(slope.positions[i * 3 + 2] - north) < 0.01
    && slope.normals[i * 3 + 2] < -120);
  assert.equal(rows.length, 4);
  assert.ok(rows.every(row => row === rows[0] && (row & 255) > 0 && (row >> 8) > 0));
  assert.ok(slope.windowStart.some((row, i) => row === 0 && slope.win[i * 4] > 0));
  const shell = (c: typeof flat) => c.positions.filter((_, i) => c.win[Math.floor(i / 3) * 4 + 1] !== STEP_ROWS);
  assert.deepEqual(shell(flat), shell(slope));
  assert.ok(slope.positions.length < flat.positions.length, 'omit the steps of buried doors');
  for (const chunk of [flat, slope]) {
    const [x0, y0, z0, x1, y1, z1, lo, hi] = chunk.bounds!;
    for (let i = 0; i < chunk.ground.length; i++) {
      const [x, y, z] = chunk.positions.subarray(i * 3, i * 3 + 3);
      assert.ok(x0 <= x && x <= x1 && y0 <= y && y <= y1 && z0 <= z && z <= z1);
      assert.ok(lo <= chunk.ground[i] && chunk.ground[i] <= hi);
    }
  }
});

test('assembly follows a long building past the immediate neighbour', () => {
  const sources = [
    { tile: { z: 14, x: 4823, y: 6156 }, buffer: buildingPbf([[[3900, 100], [4096, 100], [4096, 600], [3900, 600]]]) },
    { tile: { z: 14, x: 4824, y: 6156 }, buffer: buildingPbf([[[0, 100], [4096, 100], [4096, 600], [0, 600]]]) },
    { tile: { z: 14, x: 4825, y: 6156 }, buffer: buildingPbf([[[0, 100], [800, 100], [800, 600], [0, 600]]]) },
  ];
  const needed: typeof sources[0]['tile'][] = [];
  assembleBuildings(sources.slice(0, 2), sources[0].tile, needed);
  assert.deepEqual(needed, [sources[2].tile]);
  const keys = sources.map(s => assembleBuildings(sources, s.tile).get('0:0')!.key);
  assert.equal(new Set(keys).size, 1);
});

test('cross-tile assembly joins geometry before styling without joining unrelated ID copies', () => {
  const left = { tile: { z: 14, x: 4823, y: 6156 }, buffer: buildingPbf([
    [[3900, 100], [4096, 100], [4096, 600], [3900, 600]],
    [[100, 100], [200, 100], [200, 200], [100, 200]],
  ]) };
  const right = { tile: { z: 14, x: 4824, y: 6156 }, buffer: buildingPbf([
    [[0, 100], [800, 100], [800, 600], [0, 600]],
  ]) };
  const a = assembleBuildings([left, right], left.tile);
  const b = assembleBuildings([right, left], right.tile);
  assert.equal(a.has('1:0'), false, 'a separate house with the same MVT ID stays separate');
  assert.equal(a.get('0:0')!.key, b.get('0:0')!.key);
  const options = { chunks: 4, windows: false, detailed: { region: 'USA' } };
  const l = buildTile(left.buffer, left.tile, { ...options, buildingAssemblies: a });
  const r = buildTile(right.buffer, right.tile, { ...options, buildingAssemblies: b });
  const expected = r.chunks[0].style.slice(0, 3);
  assert.ok(l.chunks.some(c => c.style.some((_, i) => i % 3 === 0 && c.style.slice(i, i + 3).every((v, j) => v === expected[j]))));
  const x = left.tile.x * 4096, y = left.tile.y * 4096;
  const wallA = assembledWall(a.get('0:0')!, [x + 3900, y + 100], [x + 4096, y + 100]);
  const wallB = assembledWall(b.get('0:0')!, [x + 4096, y + 100], [x + 4896, y + 100]);
  assert.equal(wallA.length, 996);
  assert.equal(wallA.length, wallB.length);
  assert.equal(wallB.offset, 196, 'window phase continues from the first fragment');
});

test('both tiles space windows from the high end of a shared downhill wall', () => {
  const sides = [
    [[4056, 1000], [4096, 1000], [4096, 1060], [4056, 1060]],
    [[0, 1000], [40, 1000], [40, 1060], [0, 1060]],
  ].map((ring, i) => ({ tile: { z: 14, x: 7808 + i, y: 6190 }, buffer: buildingPbf([ring], 5) }));
  const result = sides.map(({ tile, buffer }, i) => {
    const assemblies = assembleBuildings(sides, tile);
    for (const a of assemblies.values()) a.crest = 6;
    const span = tileSpan(tile.z), across = (x: number) => 2 + (x / span + i - 1) * 64;
    const c = buildTile(buffer, tile, {
      chunks: 1, windows: false, detailed: { region: 'Portugal' }, buildingAssemblies: assemblies,
      terrain: { grid: 1, heights: Float32Array.of(across(0), across(span), across(0), across(span)), across },
    }).chunks[0];
    const q = [...c.wallQuads].find(q => c.normals[q * 3 + 2] < -120)!;
    assert.ok(q != null && c.win[q * 4 + 1] >= 2, 'room for two floors below the common roof');
    return [c.win[q * 4 + 1], c.win[q * 4 + 3], c.facade[(q + 2) * 3 + 1]];
  });
  assert.deepEqual(result[0], result[1]);
});

test('clipped facades weld mismatched cuts, including UV phase and colours on both tile axes', () => {
  for (const axis of [0, 1]) {
    // A diagonal facade, independently rounded and subdivided at the cut.
    const sources = [
      [[4056, 1000], [4096, 1011], [4096, 1030], [4096, 1050], [4056, 1040]],
      [[0, 1010], [40, 1020], [40, 1060], [0, 1051]],
    ].map((ring, i) => ({
      tile: { z: 14, x: 7808 + (axis ? 0 : i), y: 6190 + (axis ? i : 0) },
      buffer: buildingPbf([axis ? ring.map(([x, y]) => [3000 - y, x]) : ring]),
    }));
    const halves = sources.map(({ tile, buffer }, i) => {
      const buildingAssemblies = assembleBuildings(i ? sources.slice().reverse() : sources, tile);
      assert.equal(buildingAssemblies.get('0:0')!.outline?.length, 4);
      const built = buildTile(buffer, tile, { buildingAssemblies, chunks: 1, detailed: { region: 'Portugal' },
        cityCenter: [-8.42922, 40.20805], facadeSkin: 4, windows: false });
      const c = built.chunks[0], border = i ? 0 : tileSpan(14);
      const ends = [];
      for (const q of c.wallQuads) {
        for (const v of [q, q + 1]) {
          const a = 3 * v;
          if (Math.abs(c.positions[a + 2 * axis] - border) > 0.0005) continue;
          ends.push({
            along: c.positions[a + 2 * (1 - axis)], style: [...c.style.slice(a, a + 3)],
            colour: [...c.colors.slice(a, a + 3)], normal: [...c.normals.slice(a, a + 3)],
            uv: [...c.facade.slice(a, a + 3)], grid: [...c.win.slice(v * 4, v * 4 + 4)],
            top: c.positions[3 * (q + 2) + 1], pitch: built.footprints.pitchMask![0],
          });
        }
      }
      assert.equal(ends.length, 2, 'two continuous outside walls, no internal partition');
      return ends.sort((a, b) => a.along - b.along);
    });
    assert.deepEqual(halves[0], halves[1]);
  }
});

test('a building ending exactly at the east edge keeps its wall when its neighbour has no continuation', () => {
  const tile = { z: 14, x: 7808, y: 6190 };
  const buffer = buildingPbf([[[4056, 1000], [4096, 1000], [4096, 1040], [4056, 1040]]]);
  const data = buildTile(buffer, tile, { chunks: 1, detailed: { region: 'Portugal' },
    windows: false, buildingAssemblies: assembleBuildings([{ tile, buffer }], tile) });
  assert.equal(data.chunks[0].wallQuads.length, 4);
});

test('an assembled building keeps its palette across different tile cuts', () => {
  const make = (ring: number[][]) => {
    const vt = Object.create(VectorTile.prototype) as VectorTile;
    vt.layers = { building: { extent: 4096, length: 1, feature: () => ({ id: 987654321,
      type: 3, properties: { render_height: 15 }, loadGeometry: () => [ring.map(([x, y]) => ({ x, y }))],
    }) } } as unknown as VectorTile['layers'];
    return vt;
  };
  // One half touches north and east, the other west only: primary seam keys differ.
  const left = make([[3900, 0], [4096, 0], [4096, 500], [3900, 500], [3900, 0]]);
  const right = make([[0, 0], [600, 0], [600, 500], [0, 500], [0, 0]]);
  const options = { chunks: 4, windows: false, detailed: { region: 'USA' } };
  const sources = [left, right].map((vt, i) => ({ tile: { z: 14, x: 4823 + i, y: 6156 }, buffer: buildingPbf([vt.layers.building.feature(0).loadGeometry()[0].slice(0, -1).map(p => [p.x, p.y])]) }));
  const a = buildTile(left, sources[0].tile, { ...options, buildingAssemblies: assembleBuildings(sources, sources[0].tile) });
  const b = buildTile(right, sources[1].tile, { ...options, buildingAssemblies: assembleBuildings(sources, sources[1].tile) });
  const unique = (chunks: typeof a.chunks) => new Set(chunks.flatMap(c => Array.from({length: c.style.length / 3}, (_, i) => [...c.style.subarray(i * 3, i * 3 + 3)].join(','))));
  assert.deepEqual(unique(a.chunks), unique(b.chunks));
  const palette = (chunks: typeof a.chunks) => new Set(chunks.flatMap(c => Array.from({length: c.colors.length / 3}, (_, i) => [...c.colors.subarray(i * 3, i * 3 + 3)].join(','))));
  assert.deepEqual(palette(a.chunks), palette(b.chunks));
});

test('a flat roof crossing a tile cut covers the overlapping wing once and leaves its extension', () => {
  // A concave outline and a local part of the same height, as at Forum Coimbra.
  const outline = [[3500, 100], [4096, 100], [4096, 600], [3800, 600], [3800, 500], [3500, 500]];
  const wing = [[3450, 200], [3700, 200], [3700, 550], [3450, 550]];
  const right = { tile: { z: 14, x: 7808, y: 6190 }, buffer: buildingPbf([
    [[0, 100], [200, 100], [200, 600], [0, 600]],
  ]) };
  for (const rings of [[wing, outline], [outline, wing]]) {
    const left = { tile: { z: 14, x: 7807, y: 6190 }, buffer: buildingPbf(rings) };
    const data = buildTile(left.buffer, left.tile, { chunks: 8, windows: false, detailed: { region: 'Portugal' },
      buildingAssemblies: assembleBuildings([left, right], left.tile) });
    assert.equal(data.stats.buildings, 2);
    const scale = 4096 / tileSpan(14);
    // Overlap, exposed ends, main deck, outside, and the cornice crossing the wing.
    const samples = [[3620, 379], [3473, 384], [3641, 522], [4000, 235], [3774, 567], [3499.8, 379]];
    const hits = samples.map(() => [] as string[]);
    for (const c of data.chunks) {
      const x = (v: number) => c.positions[v * 3] * scale;
      const z = (v: number) => c.positions[v * 3 + 2] * scale;
      for (let i = 0; i < c.index.length; i += 3) {
        const a = c.index[i], b = c.index[i + 1], d = c.index[i + 2];
        if (c.normals[a * 3 + 1] !== 127 || c.positions[a * 3 + 1] !== data.footprints.heights[0]) continue;
        samples.forEach(([px, pz], j) => {
          const inside = (u: number, v: number) => (z(v) - z(u)) * (px - x(u)) > (x(v) - x(u)) * (pz - z(u));
          if (inside(a, b) && inside(b, d) && inside(d, a)) {
            hits[j].push(c.colors.slice(3 * a, 3 * a + 3).join(',') + '/' + c.style[3 * a + 1]);
          }
        });
      }
    }
    assert.deepEqual(hits.map(h => h.length), [1, 1, 1, 1, 0, 1]);
    assert.deepEqual(hits[0], hits[3], 'the main roof owns the shared patch');
    assert.deepEqual(hits[5], hits[3], 'the cornice and main deck have the same finish');
  }
});

test('the tile builder gives adjoining building parts one stable style', () => {
  const vt = Object.create(VectorTile.prototype) as VectorTile;
  const rings = [
    [{ x: 100, y: 100 }, { x: 200, y: 100 }, { x: 200, y: 200 }, { x: 100, y: 200 }, { x: 100, y: 100 }],
    [{ x: 200, y: 100 }, { x: 300, y: 100 }, { x: 300, y: 200 }, { x: 200, y: 200 }, { x: 200, y: 100 }],
  ];
  vt.layers = { building: { extent: 4096, length: 2, feature: (i: number) => ({
    type: 3, properties: { render_height: i ? 20 : 12 }, loadGeometry: () => [rings[i]],
  }) } } as unknown as VectorTile['layers'];
  const data = buildTile(vt, { z: 14, x: 7808, y: 6190 }, { chunks: 1, windows: false });
  assert.equal(data.stats.buildings, 2);
  const style = data.chunks[0].style;
  assert.ok(style.length > 0);
  for (let i = 0; i < style.length; i += 3) assert.deepEqual([...style.subarray(i, i + 3)], [...style.subarray(0, 3)]);
  assert.deepEqual(buildTile(vt, { z: 14, x: 7808, y: 6190 }, { chunks: 1, windows: false }).chunks[0].style, style);
});

test('footprint grouping preserves source order across hidden and duplicate parts', () => {
  // The upstairs volume arrives before its foundation, with another house in between.
  const parts = [
    { x: 100, base: 20, height: 35 },
    { x: 300, base: 0, height: 16, hidden: true },
    { x: 100, base: 20, height: 35 },
    { x: 500, base: 0, height: 12 },
    { x: 100, base: 0, height: 20 },
  ];
  const reads = parts.map(() => 0);
  const vt = Object.create(VectorTile.prototype) as VectorTile;
  vt.layers = { building: { extent: 4096, length: parts.length, feature(i: number) {
    reads[i]++;
    const { x, base, height, hidden } = parts[i];
    return {
      type: 3, properties: { render_height: height, render_min_height: base, hide_3d: !!hidden },
      loadGeometry: () => [[{ x, y: 100 }, { x: x + 80, y: 100 }, { x: x + 80, y: 180 }, { x, y: 180 }, { x, y: 100 }]],
    };
  } } } as unknown as VectorTile['layers'];
  const data = buildTile(vt, { z: 14, x: 4823, y: 6156 }, { chunks: 1, windows: false });
  assert.deepEqual(reads, [1, 1, 1, 1, 1]);
  assert.equal(data.stats.features, parts.length);
  assert.deepEqual([...data.footprints.bases], [20, 0, 0]);
  assert.deepEqual(Array.from(data.footprints.heights, Math.floor), [35, 12, 20]);
});

test('stacked building parts keep their foundations and duplicate volumes are removed', () => {
  const parts = [
    { bounds: [100, 100, 200, 200], base: 0, height: 70 },
    { bounds: [100, 100, 200, 200], base: 70, height: 110 },
    { bounds: [100, 100, 200, 200], base: 70, height: 110 },
    { bounds: [120, 120, 180, 180], base: 20, height: 40 },
    // Overhang with a different outline and a smaller foundation.
    { bounds: [400, 400, 500, 500], base: 0, height: 65 },
    { bounds: [380, 380, 520, 520], base: 65, height: 90 },
    // Its center overlaps the previous foundations, but part of the footprint is exposed.
    { bounds: [410, 410, 540, 490], base: 0, height: 50 },
  ];
  const vt = Object.create(VectorTile.prototype) as VectorTile;
  vt.layers = { building: { extent: 4096, length: parts.length, feature: (i: number) => {
    const { bounds: [x0, y0, x1, y1], base, height } = parts[i];
    return {
      type: 3,
      properties: { render_min_height: base, render_height: height },
      loadGeometry: () => [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }, { x: x0, y: y0 }]],
    };
  } } } as unknown as VectorTile['layers'];
  const tile = { z: 14, x: 4823, y: 6156 };
  for (const detailed of [undefined, { region: 'USA' }]) {
    const data = buildTile(vt, tile, { chunks: 1, windows: false, detailed });
    assert.equal(data.stats.buildings, 5);
    assert.deepEqual([...data.footprints.bases], [0, 70, 0, 65, 0]);
    // The collision footprint includes the thin roof cap above the tagged height.
    assert.deepEqual(Array.from(data.footprints.heights, Math.floor), [70, 110, 65, 90, 50]);
  }
});

const COIMBRA: [number, number] = [-8.42922, 40.20805];
const tile = { z: 14, x: 7808, y: 6190 };
const pbf = readFileSync(new URL('./fixtures/coimbra-14-7808-6190.pbf', import.meta.url));

test('Coimbra centre falls into the fixture tile', () => {
  assert.deepEqual(tileAt(COIMBRA[0], COIMBRA[1], 14), tile);
  const [cx, cy] = tileCorner(tile);
  const span = tileSpan(14);
  assert.ok(mercatorX(COIMBRA[0]) >= cx && mercatorX(COIMBRA[0]) <= cx + span);
  assert.ok(mercatorY(COIMBRA[1]) <= cy && mercatorY(COIMBRA[1]) >= cy - span);
});

test('clipping keeps a ring inside the tile square', () => {
  const ring = clipRing([[-10, -10], [50, -10], [50, 50], [-10, 50]], 40);
  for (const [x, y] of ring) assert.ok(x >= 0 && x <= 40 && y >= 0 && y <= 40);
  assert.equal(ring.length, 4);
});

test('clip seams: min edges keep a sealing wall, max edges defer to the neighbour', () => {
  const e = 100;
  assert.equal(omitBorderWall([0, 10], [0, 40], e), false, 'west (x=0) kept');
  assert.equal(omitBorderWall([10, 0], [40, 0], e), false, 'north (y=0) kept');
  assert.equal(omitBorderWall([e, 10], [e, 40], e), true, 'east (x=extent) omitted');
  assert.equal(omitBorderWall([10, e], [40, e], e), true, 'south (y=extent) omitted');
  assert.equal(omitBorderWall([10, 20], [40, 20], e), false, 'interior kept');
});

test('Coimbra tile decodes into batched chunks with real heights', () => {
  const data = buildTile(pbf, tile, { chunks: 4, windows: true });
  assert.ok(data.stats.buildings > 1000, `buildings ${data.stats.buildings}`);
  assert.ok(data.chunks.length > 0 && data.chunks.length <= 16);
  const span = tileSpan(14);
  let tallest = 0;
  for (const chunk of data.chunks) {
    assert.equal(chunk.positions.length % 3, 0);
    assert.equal(chunk.facade.length, chunk.positions.length);
    assert.equal(chunk.windows.axes.length, chunk.windows.count * 4);
    assert.equal(chunk.windows.offsets.length, chunk.windows.count * 4);
    const vertices = chunk.positions.length / 3;
    for (const i of chunk.index) assert.ok(i < vertices);
    for (let i = 0; i < chunk.positions.length; i += 3) {
      const x = chunk.positions[i], y = chunk.positions[i + 1], z = chunk.positions[i + 2];
      assert.ok(x >= -1e-3 && x <= span + 1e-3 && z >= -1e-3 && z <= span + 1e-3, 'vertex outside tile');
      assert.ok(Number.isFinite(y));
      tallest = Math.max(tallest, y);
    }
  }
  assert.ok(tallest > 20 && tallest < 200, `tallest ${tallest}`);
  assert.ok(data.stats.windows > 1000);
  assert.ok(Math.abs(data.metersScale - Math.cos(40.2 * Math.PI / 180)) < 0.01);
});

test('walls face outward', () => {
  const data = buildTile(pbf, tile, { chunks: 1, windows: false });
  const c = data.chunks[0];
  let good = 0, bad = 0;
  for (let t = 0; t < c.index.length; t += 3) {
    const a = c.index[t] * 3, b = c.index[t + 1] * 3, d = c.index[t + 2] * 3;
    const ux = c.positions[b] - c.positions[a], uy = c.positions[b + 1] - c.positions[a + 1], uz = c.positions[b + 2] - c.positions[a + 2];
    const vx = c.positions[d] - c.positions[a], vy = c.positions[d + 1] - c.positions[a + 1], vz = c.positions[d + 2] - c.positions[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const dot = nx * c.normals[a] + ny * c.normals[a + 1] + nz * c.normals[a + 2];
    if (Math.hypot(nx, ny, nz) < 1e-9) continue;
    if (dot > 0) good++; else bad++;
  }
  assert.ok(bad / (good + bad) < 0.01, `bad ${bad} of ${good + bad}`);
});

test('tile plan orders tiles by distance and respects the radius', () => {
  const plan = tilesAround(COIMBRA, 1500, 14);
  assert.deepEqual(plan[0].tile, tile);
  for (let i = 1; i < plan.length; i++) assert.ok(plan[i].distance >= plan[i - 1].distance);
  assert.ok(plan.length >= 2 && plan.length <= 9, String(plan.length));
});

test('tile plan covering a rectangle fills the corners a circle would miss', () => {
  const [lng, lat] = COIMBRA;
  // square with half-side 2.4 km: corners sit ~3.4 km out, past a 2 km circle
  const half = 2400;
  const dLng = half / (111320 * Math.cos(lat * Math.PI / 180));
  const dLat = half / 111320;
  const box = tilesCovering(lng - dLng, lat - dLat, lng + dLng, lat + dLat, 14, COIMBRA);
  const circle = new Set(tilesAround(COIMBRA, 2000, 14).map((t) => t.key));
  assert.ok(box.some((t) => !circle.has(t.key)), 'box reaches beyond the circle');
  assert.ok(box.some((t) => t.distance > 2000), 'includes a tile past the circular radius');
  for (let i = 1; i < box.length; i++) assert.ok(box[i].distance >= box[i - 1].distance);
});

test('tile plan covering a rectangle as wide as a country stays a short list', () => {
  // M pressed in flight: the screen corners near the horizon land thousands of km away
  const [lng, lat] = COIMBRA;
  const started = performance.now();
  const box = tilesCovering(lng - 40, lat - 30, lng + 40, lat + 30, 14, COIMBRA);
  assert.ok(box.length > 0 && box.length <= 33 * 33, String(box.length));
  assert.deepEqual(box[0].tile, tile);
  assert.ok(performance.now() - started < 200);
  assert.equal(tilesCovering(lng - 1, NaN, lng + 1, lat + 1, 14, COIMBRA).length, 1);
});

test('footprints index every building with closed ring ranges', () => {
  const data = buildTile(pbf, tile, { chunks: 4, windows: false, detailed: { region: 'Portugal' } });
  const f = data.footprints;
  const count = f.buildingStart.length - 1;
  assert.equal(count, data.stats.buildings);
  assert.equal(f.bounds.length, count * 4);
  assert.equal(f.roofs.length, count * 8);
  assert.equal(f.ringStart[f.ringStart.length - 1] * 2, f.coords.length);
  let pitched = 0;
  for (let b = 0; b < count; b++) {
    const r0 = f.buildingStart[b], r1 = f.buildingStart[b + 1];
    assert.ok(r1 > r0);
    for (let r = r0; r < r1; r++) assert.ok(f.ringStart[r + 1] - f.ringStart[r] >= 3);
    const o = b * 8;
    assert.ok(f.roofs[o + 1] >= f.roofs[o] - 1e-6); // peak ≥ eaves
    assert.ok(Math.abs(f.heights[b] - f.roofs[o + 1]) < 1e-4); // height stores the peak
    if (f.roofs[o + 6] > 0) pitched++;
  }
  assert.ok(pitched > 0, 'some houses carry a pitched roof profile');
});

test('the car drives the ground as drawn: on the bank, never under the river', async () => {
  const { buildWorldTile } = await import('../src/world3d/tiles/worldTile.ts');
  const raw = pbf.buffer.slice(pbf.byteOffset, pbf.byteOffset + pbf.byteLength) as ArrayBuffer;
  const dem = new Float32Array(256 * 256);
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) dem[j * 256 + i] = 40 + i * 0.05 + Math.sin(j * 0.3) * 2;
  const g = buildWorldTile(raw, tile, { dem, chunks: 4, inset: 0, grid: 32, region: 'Portugal' }).ground;
  let lifted = 0;
  for (let k = 0; k < g.heights.length; k++) {
    // never below the ground drawn there (the car sank into the sand)
    assert.ok(g.driveHeights[k] >= g.heights[k] - 1e-4, `below the drawn ground at ${k}`);
    // dry land away from water: exactly the drawn height
    if (Number.isNaN(g.waterLevel[k])) assert.equal(g.driveHeights[k], g.heights[k]);
    // a river bed point: level with the bank, at or over the water
    if (g.driveHeights[k] > g.heights[k] + 0.5) {
      lifted++;
      assert.ok(g.driveHeights[k] >= g.waterLevel[k] - 1e-4, `bed point ${k} left under the water`);
    }
  }
  const wetPoints = lifted;
  assert.ok(wetPoints > 10, `the Coimbra tile has its river (${wetPoints} bed points lifted to the bank)`);
});

test('surface indices never use the WebGL2 restart value for a vertex', async () => {
  const { surfaceIndexType } = await import('../src/world3d/tiles/surfaceGeometry.ts');
  assert.equal(surfaceIndexType(65535), Uint16Array);
  assert.equal(surfaceIndexType(65536), Uint32Array);
});

test('world tile: terrain, roads facing up, gameplay features and raw data kept', async () => {
  const { buildWorldTile, GAMEPLAY_LAYERS, worldTransferables } = await import('../src/world3d/tiles/worldTile.ts');
  const { unpackLayer } = await import('../src/world3d/tiles/packedLayer.ts');
  const { unpackHouses } = await import('../src/world3d/tiles/housePack.ts');
  const raw = pbf.buffer.slice(pbf.byteOffset, pbf.byteOffset + pbf.byteLength) as ArrayBuffer;
  const dem = new Float32Array(256 * 256).fill(50);
  const data = buildWorldTile(raw, tile, { dem, chunks: 4, inset: 0, grid: 32, region: 'Portugal', facadeSkin: 4 });
  const transfer = worldTransferables(data);
  const buffers = new Set(transfer);
  assert.equal(buffers.size, transfer.length);
  for (const mesh of [data.ground.terrain, ...data.ground.layers, data.ground.water,
    data.streams, data.roads, data.roadEdges, data.roadMarks, data.rails]) {
    if (!mesh.index.length) continue;
    assert.ok(mesh.bounds?.groundSpan);
    if (mesh.index.length >= 4096 * 3) {
      assert.ok(mesh.cells);
      assert.ok(buffers.has(mesh.cells.boxes.buffer as ArrayBuffer));
      assert.ok(buffers.has(mesh.cells.ends.buffer as ArrayBuffer));
      assert.equal(mesh.cells.ends[mesh.cells.ends.length - 1] >>> 6, mesh.index.length);
    }
    assert.equal(mesh.index.BYTES_PER_ELEMENT, mesh.ground.length <= 65535 ? 2 : 4);
    assert.ok(buffers.has(mesh.index.buffer as ArrayBuffer));
  }
  assert.ok(data.buildings.chunks.some(c => c.facadeIndex));
  for (const { facadeIndex } of data.buildings.chunks) if (facadeIndex) {
    assert.equal(facadeIndex.skin, 4);
    assert.ok(buffers.has(facadeIndex.array.buffer as ArrayBuffer));
    assert.ok(buffers.has(facadeIndex.ranges.buffer as ArrayBuffer));
  }
  // detailed look: window grids on walls, roof props exist
  let withWindows = 0;
  for (const chunk of data.buildings.chunks) {
    const c = { ...chunk, ...unpackHouses(chunk) };
    for (const words of [c.place, c.paint, c.grid]) {
      assert.ok(buffers.has(words.buffer as ArrayBuffer));
      assert.equal(words.buffer.byteLength, c.ground.length * 16, 'nothing sent but the vertices');
    }
    const quads: number[] = [];
    for (let v = 0; v < c.ground.length; v++) if (c.win[4 * v] >= 1) {
      quads.push(v);
      for (let j = 1; j < 4; j++) assert.equal(c.win[4 * (v + j)], c.win[4 * v]);
      v += 3;
    }
    withWindows += 4 * quads.length;
    assert.deepEqual(c.wallQuads, Uint32Array.from(quads));
    assert.equal(c.center.length, 2 * quads.length);
    assert.ok(buffers.has(c.wallQuads.buffer as ArrayBuffer));
    assert.ok(buffers.has(c.center.buffer as ArrayBuffer));
    assert.equal(c.win.length / 4, c.positions.length / 3);
    assert.equal(c.winSize.length / 4, c.positions.length / 3);
  }
  assert.ok(withWindows > 1000, `wall vertices with windows: ${withWindows}`);
  assert.ok(data.buildings.accents.chimney.count + data.buildings.accents.vent.count > 50);
  // every gameplay layer is sent packed, but the buildings: their GeoJSON stays in the worker
  for (const name of GAMEPLAY_LAYERS) assert.equal(name in data.features, name !== 'building', name);
  assert.ok(data.features.transportation.count > 100);
  assert.ok(data.layers.includes('poi') && data.layers.includes('housenumber'));
  // the POIs gameplay reads come decoded from the worker, only those, with only the shown names
  const poi = unpackLayer(data.features.poi);
  const classes = new Set(poi.map((f) => `${f.properties.class}/${f.properties.subclass}`));
  for (const kind of ['fuel/fuel', 'parking/parking', 'bus/bus_stop', 'police/police', 'bank/bank']) assert.ok(classes.has(kind), kind);
  for (const kind of ['gate/gate', 'restaurant/restaurant', 'cafe/cafe']) assert.ok(!classes.has(kind), kind);
  assert.ok(poi.length > 100 && poi.length < 1500, `game POIs: ${poi.length}`);
  for (const f of poi) for (const key of Object.keys(f.properties)) assert.ok(!key.startsWith('name') || ['name', 'name:en', 'name:ru', 'name:pt'].includes(key), key);
  assert.ok(data.features.aerodrome_label.count >= 0);
  assert.ok(data.raw.byteLength > 1000);
  const r = data.roads;
  assert.ok(r.index.length > 3000);
  let up = 0, down = 0;
  for (let t = 0; t < r.index.length; t += 3) {
    const a = r.index[t] * 3, b = r.index[t + 1] * 3, c = r.index[t + 2] * 3;
    const cross = (r.positions[b] - r.positions[a]) * (r.positions[c + 2] - r.positions[a + 2]) - (r.positions[b + 2] - r.positions[a + 2]) * (r.positions[c] - r.positions[a]);
    if (Math.abs(cross) < 1e-9) continue;
    // a wall (parapet, truss member): stands upright, its plan area is only rounding
    const ab = Math.hypot(r.positions[b] - r.positions[a], r.positions[b + 2] - r.positions[a + 2]);
    const ac = Math.hypot(r.positions[c] - r.positions[a], r.positions[c + 2] - r.positions[a + 2]);
    if (Math.abs(cross) < 2e-3 * ab * ac) continue;
    if (r.positions[a + 1] < 0) continue; // under a bridge deck: its underside faces down
    // high over the deck: a bridge's structure (a portal beam, an arch's rib or brace) shows its underside
    // (or a stay: a strip seen from both sides, from the parapet up to a pylon)
    if (Math.max(r.positions[a + 1], r.positions[b + 1], r.positions[c + 1]) > 1.5) continue;
    if (cross < 0) up++; else down++;
  }
  assert.equal(down, 0, `downward road triangles: ${down} of ${up + down}`);
  // roads follow the ground or sit just above nearby water; bridge decks stand a few meters over it
  assert.ok(r.ground.every((g) => g >= 47 && g <= 62), `road ground out of range`);
  // flat DEM is 50; seam easing can pull a hair below at tile edges
  assert.ok(data.buildings.chunks.every((c) => unpackHouses(c).ground.every((g) => g >= 49.7 && g <= 50.1)));
  // vector ground: land use drawn as polygons, flat water at bank level, beds carved below
  const g = data.ground;
  assert.ok(g.layers.reduce((n, l) => n + l.index.length, 0) > 3000);
  // flat at the level; along the banks it may hug the ground a finger above it
  assert.ok(g.water.index.length > 100 && g.water.ground.every((h) => h >= 50 - 1e-3 && h < 50.06));
  assert.ok(g.water.shore && g.water.shore.length === g.water.ground.length);
  assert.ok(g.heights.some((h) => h < 49), 'water beds are carved');
  assert.ok(g.waterLevel.some((h) => Number.isFinite(h)), 'water surface levels recorded');
  assert.ok(data.bridges.length % 7 === 0);
});

test('pavement at the tile edge follows the terrain under its triangles', async () => {
  const { buildWorldTile, gridGround, gridWaterLevel } = await import('../src/world3d/tiles/worldTile.ts');
  const raw = pbf.buffer.slice(pbf.byteOffset, pbf.byteOffset + pbf.byteLength) as ArrayBuffer;
  const span = tileSpan(tile.z), grid = 32;
  const dem = Float32Array.from({ length: 256 * 256 }, (_, i) => 80 + (i % 256) / 8 - Math.floor(i / 256) / 16);
  const data = buildWorldTile(raw, tile, {
    dem, chunks: 4, inset: 0, grid, region: 'Portugal',
    neighbours: [{ dx: 1, dy: 0, buffer: raw, dem: null }, { dx: 0, dy: 1, buffer: raw, dem: null }],
  });
  const { triangles, groundEnd } = data.roadSurface;
  let checked = 0;
  for (let i = 0; i < groundEnd; i += 3) {
    const [x, h, z] = triangles.subarray(i, i + 3);
    if (Math.abs(x - span) > 0.001 && Math.abs(z - span) > 0.001) continue;
    if (gridWaterLevel(data.ground.waterLevel, grid, x / span, z / span) != null) continue;
    const ground = gridGround(data.ground.heights, grid, x / span, z / span);
    assert.ok(h >= ground && h - ground < 0.2, `pavement at (${x}, ${z}) is ${h - ground} m from the terrain`);
    checked++;
  }
  assert.ok(checked > 10, 'fixture exercises roads reaching the tile boundary');
});

test('bridge decks are only under the ribbon, not a parallel lower road', async () => {
  const { bridgeDeck } = await import('../src/world3d/tiles/worldTile.ts');
  // one span at height 70, half-width 5 — a car 8 m aside must stay on the ground
  const bridges = Float32Array.from([0, 0, 40, 0, 5, 70, 70]);
  assert.equal(bridgeDeck(bridges, 20, 0), 70);
  assert.equal(bridgeDeck(bridges, 20, 5.2), 70);
  assert.equal(bridgeDeck(bridges, 20, 8), null);
});

test('overpass: car under the deck stays on the ground; car on the deck stays up', async () => {
  const { pickDriveHeight } = await import('../src/world3d/tiles/worldTile.ts');
  assert.equal(pickDriveHeight(10, 20, 10.5), 10, 'underpass');
  assert.equal(pickDriveHeight(10, 20, 19), 20, 'on the bridge');
  assert.equal(pickDriveHeight(10, 20), 10, 'no altitude hint → ground');
  assert.equal(pickDriveHeight(10, 10.5, 10), 10.5, 'barely raised → one surface');
});

test('coplanar walls: the taller keeps the shared stretch, the rest of the lower one survives', async () => {
  const { cutCoveredWalls } = await import('../src/world3d/tiles/wallCut.ts');
  const tall = { ax: 0, az: 0, bx: 10, bz: 0, y0: 0, y1: 20, order: 0 };
  const low = { ax: 6, az: 0.01, bx: 16, bz: 0.01, y0: 0, y1: 9, order: 1 };   // overlaps 6..10
  const twin = { ax: 10, az: 0, bx: 0, bz: 0, y0: 0, y1: 20, order: 2 };       // exact duplicate, reversed
  const pieces = cutCoveredWalls([tall, low, twin]);
  const of = (w: object) => pieces.filter((p) => p.wall === w);
  assert.equal(of(tall).length, 1);
  assert.equal(of(twin).length, 0, 'duplicate removed');
  assert.equal(of(low).length, 1);
  assert.ok(Math.abs(of(low)[0].t0 - 0.4) < 0.02 && of(low)[0].t1 === 1, 'only 10..16 of the low wall remains');
});

test('road smoothing keeps an even grade exact at a road end and evens out DEM noise', async () => {
  const { flattenUnderRoads, roadMask } = await import('../src/world3d/tiles/groundVector.ts');
  const grid = 20, n = grid + 1, cs = 10;
  const plane = (i: number, j: number) => i * 0.6 + j * 0.25;
  // a road from the west edge that stops halfway: an average would pull its end downhill
  const mask = roadMask(grid, cs, [0, 100, 100, 100, 3]);
  const H = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = plane(i, j);
  flattenUnderRoads(H, grid, mask, new Uint8Array(n * n), 3);
  for (let i = 1; i <= 10; i++) assert.ok(Math.abs(H[10 * n + i] - plane(i, 10)) < 1e-3, `grade kept at ${i}: ${H[10 * n + i]} vs ${plane(i, 10)}`);
  // DEM noise of ±2 m along a long road: much smaller after
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 4;
  const long = roadMask(grid, cs, [0, 100, 200, 100, 3]);
  const N = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) N[j * n + i] = plane(i, j) + rnd();
  const err = () => { let e = 0; for (let i = 3; i <= 17; i++) e += Math.abs(N[10 * n + i] - plane(i, 10)); return e / 15; };
  const before = err();
  flattenUnderRoads(N, grid, long, new Uint8Array(n * n), 3);
  assert.ok(err() < before * 0.6, `noise ${before.toFixed(2)} -> ${err().toFixed(2)}`);
});

test('road smoothing preserves a broad hill and valley without restoring isolated bumps', async () => {
  const { flattenUnderRoads, roadMask } = await import('../src/world3d/tiles/groundVector.ts');
  const grid = 64, n = grid + 1, mid = 32 * n + 32;
  const wet = new Uint8Array(n * n);
  const road = roadMask(grid, 30, [0, 960, 1920, 960, 3]);
  for (const sign of [-1, 1]) {
    const hill = Float32Array.from({ length: n * n }, (_, k) => {
      const r2 = (k % n - 32) ** 2 + (Math.floor(k / n) - 32) ** 2;
      return sign * 45 * Math.exp(-r2 / 35);
    });
    flattenUnderRoads(hill, grid, new Uint8Array(n * n).fill(1), wet, 3);
    assert.ok(sign * hill[mid] > 42 && sign * hill[mid] <= 45);

    const spike = new Float32Array(n * n);
    spike[mid] = sign * 2;
    flattenUnderRoads(spike, grid, road, wet, 3);
    assert.ok(Math.abs(spike[mid]) < .13);
    assert.ok(Math.abs(spike[mid] - spike[mid - 1]) < .03);
  }
});

test('a pair of isolated dry samples inside a road block follow the surrounding grade', async () => {
  const { flattenUnderRoads } = await import('../src/world3d/tiles/groundVector.ts');
  const grid = 12, n = grid + 1;
  const heights = Float32Array.from({ length: n * n }, (_, k) => (k % n) * .5 + Math.floor(k / n) * .25);
  const mask = new Uint8Array(n * n).fill(1), wet = new Uint8Array(n * n);
  const gap = 6 * n + 5, pond = 3 * n + 9;
  for (const i of [gap, gap + 1, pond]) {
    mask[i] = 0;
    heights[i] += 5;
  }
  wet[pond] = 1;
  flattenUnderRoads(heights, grid, mask, wet);
  assert.ok(Math.abs(heights[gap] - 4) < .35 && Math.abs(heights[gap + 1] - 4.5) < .35);
  assert.equal(heights[pond], 10.25);
});

test('a skew street block follows the local plane on both sides of a ridge', async () => {
  const { flattenUnderRoads } = await import('../src/world3d/tiles/groundVector.ts');
  const grid = 12, n = grid + 1, center = 6 * n + 6;
  for (const sign of [-1, 1]) {
    const h = Float32Array.from({ length: n * n }, (_, k) => (k % n) * .5 + Math.floor(k / n) * .25);
    const mask = new Uint8Array(h.length), wet = new Uint8Array(h.length);
    for (const offset of [2+n, 2*n-1, -2-n, 1-2*n, n+1, 1-n, -n-1, n-1]) mask[center + offset] = 1;
    h[center] += sign * 5;
    const remote = center + 5*n;
    h[remote] += 5;
    flattenUnderRoads(h, grid, mask, wet, 3);
    assert.ok(Math.abs(h[center] - 4.5) < .25);
    assert.equal(h[remote], 10.75);
  }
});

test('small Mercator cells smooth an urban ridge across a shared tile edge', async () => {
  const { buildGround, surveyGround, carveGround } = await import('../src/world3d/tiles/groundVector.ts');
  const grid = 64, span = tileSpan(14), n = grid + 1;
  const vt = new VectorTile(new PbfReader(buildingPbf([])));
  const tiles = [0, 1].map(i => {
    const g = carveGround(surveyGround(vt, span, grid, null, .38));
    g.onRoad.fill(1);
    for (let k = 0; k < g.H.length; k++) {
      const z = Math.floor(k / n) + (i - 1) * grid;
      g.H[k] = 10 * Math.exp(-((k % n - 32) ** 2 + z * z) / 8);
    }
    return g;
  });
  const draw = (north: number, i: number) => buildGround(vt, span, grid, null, .38, true,
    [0, north + (1 - i) * span], (dx, dy) => dx === 0 ? tiles[i + dy] : undefined).driveHeights;
  const a = draw(10_300_000, 0), b = draw(10_300_000, 1);
  assert.deepEqual(a.slice(grid * n), b.slice(0, n));
  assert.ok(b[32] < draw(0, 1)[32] - 1);
});

test('a road skimming a terrain triangle still smooths its opposite corner', async () => {
  const { roadMask } = await import('../src/world3d/tiles/groundVector.ts');
  const mask = roadMask(10, 30, [80, 91, 150, 91, 2]);
  assert.equal(mask[4 * 11 + 4], 1);
  assert.equal(mask[6 * 11 + 6], 0);
});

test('grid under a road is smoothed, slopes and tile borders are kept', async () => {
  const { flattenUnderRoads, roadMask } = await import('../src/world3d/tiles/groundVector.ts');
  const grid = 10, n = grid + 1, cs = 10;
  const H = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) H[j * n + i] = i * 0.5; // steady slope
  H[5 * n + 5] += 3; // DEM lump on the road
  const border = H[5 * n];
  const dry = new Uint8Array(n * n);
  flattenUnderRoads(H, grid, roadMask(grid, cs, [0, 50, 100, 50, 3]), dry, 6);
  assert.ok(Math.abs(H[5 * n + 5] - 2.5) < 0.6, `lump flattened, got ${H[5 * n + 5]}`);
  assert.ok(Math.abs(H[5 * n + 3] - 1.5) < 0.6, 'slope kept along the road');
  assert.equal(H[5 * n], border, 'tile border untouched');
  assert.equal(H[1 * n + 5], 2.5, 'far from the road untouched');
});

test('a world mesh culling sphere sits on its drawn ground and follows relief on and off', async () => {
  const THREE = await import('three');
  const { liftSphere } = await import('../src/world3d/map/cullSphere.ts');
  // a 400 m square on ground 1600–1660 m (Denver): positions are above the ground
  const positions = new Float32Array([0, 0, 0, 400, 30, 0, 0, 0, 400, 400, 0, 400]);
  const ground = new Float32Array([1600, 1660, 1620, 1640]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aGround', new THREE.BufferAttribute(ground, 1));
  geometry.computeBoundingSphere();
  const covers = (exag: number) => {
    for (let v = 0; v < 4; v++) {
      const p = new THREE.Vector3(positions[v * 3], positions[v * 3 + 1] + ground[v] * exag, positions[v * 3 + 2]);
      assert.ok(geometry.boundingSphere!.containsPoint(p), `vertex ${v} at exaggeration ${exag}`);
    }
  };
  liftSphere(geometry, 1);
  covers(1);
  assert.ok(geometry.boundingSphere!.radius < 400, 'no whole-mountain padding');
  liftSphere(geometry, 0);
  covers(0);
  liftSphere(geometry, 1);
  covers(1);
});

test('parks and landuse at the river lie on the bank as drawn, not under it', async () => {
  const { buildWorldTile } = await import('../src/world3d/tiles/worldTile.ts');
  const raw = pbf.buffer.slice(pbf.byteOffset, pbf.byteOffset + pbf.byteLength) as ArrayBuffer;
  const dem = new Float32Array(256 * 256);
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) dem[j * 256 + i] = 40 + i * 0.05 + Math.sin(j * 0.3) * 2;
  const grid = 32, n = grid + 1, cs = tileSpan(14) / grid;
  const g = buildWorldTile(raw, tile, { dem, chunks: 4, inset: 0, grid, region: 'Portugal' }).ground;
  const dryAt = (x: number, z: number) => {
    const u = Math.min(grid, Math.max(0, x / cs)), v = Math.min(grid, Math.max(0, z / cs));
    const i = Math.min(grid - 1, Math.floor(u)), j = Math.min(grid - 1, Math.floor(v));
    const fu = u - i, fv = v - j, D = g.driveHeights;
    const ha = D[j * n + i], hb = D[j * n + i + 1], hc = D[(j + 1) * n + i], hd = D[(j + 1) * n + i + 1];
    return { cell: [i, j], h: fu + fv <= 1 ? ha + (hb - ha) * fu + (hc - ha) * fv : hd + (hc - hd) * (1 - fu) + (hb - hd) * (1 - fv) };
  };
  const wet = (i: number, j: number) => !Number.isNaN(g.waterLevel[j * n + i]);
  // the bank's lip is chamfered: an overlay follows it down by at most LIP_MAX, never into the bed
  const { LIP_MAX } = await import('../src/world3d/tiles/groundVector.ts');
  let checked = 0, sunk = 0;
  for (const layer of g.layers) {
    for (let v = 0; v < layer.ground.length; v++) {
      const x = layer.positions[v * 3], z = layer.positions[v * 3 + 2];
      const { cell: [i, j], h } = dryAt(x, z);
      const corners = [wet(i, j), wet(i + 1, j), wet(i, j + 1), wet(i + 1, j + 1)];
      if (corners.every(c => c) || corners.every(c => !c)) continue; // not a shore cell
      checked++;
      if (layer.ground[v] < h - LIP_MAX - 0.01) sunk++;
    }
  }
  assert.ok(checked > 0, 'the fixture has overlays at the shore');
  assert.equal(sunk, 0, `${sunk} of ${checked} shore overlay vertices under the bank`);
  // and the terrain itself has the chamfer: land by the shore a little under the grid's bank
  const t = g.terrain;
  let lowered = 0;
  for (let v = 0; v < t.ground.length; v++) {
    const { h } = dryAt(t.positions[v * 3], t.positions[v * 3 + 2]);
    if (t.ground[v] < h - 0.05 && t.ground[v] >= h - LIP_MAX - 0.01) lowered++;
  }
  assert.ok(lowered > 0, 'a high bank has a chamfered lip');
});

test('Fort Wood under the Statue of Liberty is grey stone, the island around it is not', async () => {
  const { stoneOfLandmark } = await import('../src/world3d/landmarks/registry.ts');
  const granite = stoneOfLandmark(-74.044531, 40.689254);
  assert.ok(granite, 'the star under the statue is stonework');
  assert.ok(Math.max(...granite!) - Math.min(...granite!) < 20, 'grey granite, not limestone');
  // the museum and houses some 150 m off keep their own look
  assert.equal(stoneOfLandmark(-74.0465, 40.6905), null);
});
