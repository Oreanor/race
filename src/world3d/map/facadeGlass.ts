import { HUMP_STEPS, ROWS_FROM_FOOT, isAirportStyle, type ChunkData } from '../tiles/buildTile.ts';
import type { SkinId } from '../buildings/skins.ts';

type FacadeChunk = Pick<ChunkData, 'positions' | 'normals' | 'facade' | 'ground' | 'win' | 'winSize' | 'windowStart' | 'colors' | 'style'>;

const fract = (value: number) => value - Math.floor(value);
const skins = ['original', 'modern', 'futuristic', 'victorian'] as const;

/** Match the facade shader's building color hash for the window rhythm. */
function seeded(colors: Uint8Array, i: number, salt: number) {
  const r = colors[i] / 255 * 0.1031, g = colors[i + 1] / 255 * 0.103, b = colors[i + 2] / 255 * 0.0973;
  const mix = r * (g + 33.33) + g * (r + 33.33) + b * (b + 33.33);
  const x = r + mix, y = g + mix, z = b + mix;
  const s = salt * 0.1013;
  return fract((fract((x + y) * z + s) + fract(2 * x * y + s)) * fract((y + x) * x + s));
}

function mixedSkin(chunk: FacadeChunk, i: number) {
  const district = chunk.style[i] < 0.24 ? 0 : chunk.style[i] < 0.49 ? 1 : chunk.style[i] < 0.72 ? 2 : 3;
  const height = chunk.style[i + 2], floors = Math.round(height / 3.2);
  const stick = seeded(chunk.colors, i, 44.1), pick = seeded(chunk.colors, i, 48.7);
  if (floors >= 9 || height >= 30) {
    if (stick >= 0.84) return pick < 0.5 ? 'original' : 'victorian';
    if (district === 1 || district === 2) return skins[district];
    return pick < 0.55 ? 'modern' : 'futuristic';
  }
  if (floors <= 2) {
    if (stick < 0.8 && district !== 2) return skins[district];
    return pick < 0.34 ? 'original' : pick < 0.67 ? 'modern' : 'victorian';
  }
  return skins[stick < 0.78 ? district : Math.floor(pick * 3.999)];
}

/** Test the window area in the baked facade grid. Window pictures can add finer bars and frames. */
export function facadeGlassAt(chunk: FacadeChunk, x: number, z: number, altitude: number,
  normal: [number, number, number], exaggeration: number, metersScale: number, skin: SkinId): boolean {
  const { positions, normals, facade, ground, win, winSize, colors } = chunk;
  const tolerance = 0.25 / metersScale;
  for (let vertex = 0; vertex < ground.length; vertex++) {
    const w = vertex * 4, start = chunk.windowStart[vertex];
    if (win[w] < 1) continue;
    // Window grid attributes are emitted on four consecutive corners of a wall quad.
    const a = vertex * 3, b = a + 3, d = a + 9;
    const bottomA = positions[a + 1] + ground[vertex] * exaggeration;
    const bottomB = positions[b + 1] + ground[vertex + 1] * exaggeration;
    const top = positions[d + 1] + ground[vertex + 3] * exaggeration;
    vertex += 3;
    if (altitude > top || altitude < Math.min(bottomA, bottomB)) continue;
    if (normals[a] * normal[0] - normals[a + 2] * normal[2] < 115) continue;
    const dx = positions[b] - positions[a], dz = positions[b + 2] - positions[a + 2];
    const px = x - positions[a], pz = z - positions[a + 2], lengthSquared = dx * dx + dz * dz;
    if (lengthSquared === 0 || Math.abs(px * dz - pz * dx) > tolerance * Math.sqrt(lengthSquared)) continue;
    const along = (px * dx + pz * dz) / lengthSquared;
    if (along < 0 || along > 1) continue;
    const bottom = bottomA + (bottomB - bottomA) * along;
    if (altitude < bottom || top <= bottom) continue;
    const u = facade[a] + (facade[b] - facade[a]) * along;
    // The mesh interpolates the lower UVs along its diagonal if the ground slopes.
    const upperWeight = (altitude - bottom) / (top - bottom);
    const bottomBWeight = normals[a] * dz - normals[a + 2] * dx > 0
      ? Math.max(0, along - upperWeight) : Math.min(along, 1 - upperWeight);
    const v = facade[a + 1] * (1 - upperWeight - bottomBWeight) + facade[b + 1] * bottomBWeight + facade[d + 1] * upperWeight;
    const column = Math.floor(u), row = Math.floor(v), columns = win[w];
    // as the shader's firstRow: the ground under the column (on the line between the wall's
    // ends) plus the terrain's hump along the wall; rows from the grid's foot without terrain
    const firstRow = exaggeration < 0.5 || start === ROWS_FROM_FOOT ? 0
      : Math.ceil(winSize[w + 2] + (column + 0.5 - facade[a]) * winSize[w + 3] + start / HUMP_STEPS - 0.15);
    if (u < 0 || u >= columns || row < firstRow || v >= win[w + 1]) continue;

    const c = Math.min(column, columns - 1 - column);
    const cellWidth = win[w + 2], cellHeight = win[w + 3];
    const horizontal = Math.abs(fract(u) - 0.5) * cellWidth, vertical = (fract(v) - 0.5) * cellHeight;
    let halfWidth = winSize[w] * 0.46, halfHeight = winSize[w + 1] * 0.46, offsetY = 0;
    // an airport's buildings are futuristic under every skin (as the facade shader)
    const style = isAirportStyle(chunk.style[a + 1]) ? 'futuristic' : skin === 'mixed' ? mixedSkin(chunk, a) : skin;
    if (style === 'original') {
      const arch = seeded(colors, a, 31.3), rhythmRoll = seeded(colors, a, 17.9), kind = seeded(colors, a, 23.3);
      let rhythm = win[w] < 3 ? 0 : arch < 0.3 ? 1 + Math.floor(rhythmRoll * 2.999)
        : rhythmRoll < 0.45 ? 0 : rhythmRoll < 0.65 ? 1 : rhythmRoll < 0.85 ? 2 : 3;
      if (rhythm === 1 && cellWidth > 2.6) rhythm = arch < 0.3 ? 3 : 0;
      if (rhythm === 1 && c % 2 !== 0 || rhythm === 2 && c % 3 === 2 || rhythm === 3 && c % 4 === 3) continue;
      const tall = arch >= 0.85 && kind <= 0.88;
      halfWidth = Math.min(winSize[w] * 0.5 * (rhythm === 1 ? 1.3 : 1) * (tall ? 0.75 : 1)
        * (arch >= 0.7 && arch < 0.85 ? 1.25 : 1), cellWidth * 0.42);
      halfHeight = Math.min(winSize[w + 1] * (tall ? 0.575 : 0.5), cellHeight * 0.42);
      if (row > 0 && kind > 0.88 && arch >= 0.3) {
        const sill = -cellHeight * 0.5 + 0.12;
        offsetY = (halfHeight + sill) * 0.5;
        halfHeight -= offsetY;
      }
    } else if (style === 'modern') {
      const type = seeded(colors, a, 51.7), scheme = seeded(colors, a, 61.3), detail = seeded(colors, a, 67.9);
      if (row === 0 && (type >= 0.6 && type < 0.75 || type >= 0.4 && type < 0.6 && detail < 0.5)) {
        halfWidth = cellWidth * 0.44;
        halfHeight = cellHeight * 0.36;
        offsetY = -cellHeight * 0.06;
      } else {
        const layout = type < 0.4 ? (scheme < 0.4 ? 0 : scheme < 0.7 ? 2 : scheme < 0.9 ? 4 : 1)
          : type < 0.6 ? (scheme < 0.35 && columns >= 4 ? 3 : scheme < 0.7 ? 1 : 2)
          : type < 0.75 ? (scheme < 0.6 ? 1 : 2) : type < 0.9 ? (scheme < 0.6 ? 0 : 2) : 4;
        if (type < 0.4 && detail > 0.7 && row > 0 && c % 3 === 1) {
          halfWidth = cellWidth * 0.4;
          halfHeight = cellHeight * 0.38;
          offsetY = -cellHeight * 0.06;
        } else {
          if (layout !== 3 && columns <= 2 && detail < 0.6 && Math.abs(column - (columns - 1) * 0.5) > 0.1) continue;
          if (layout === 2 && c % 3 === 2 || layout === 4 && c % 4 >= 2) continue;
          halfWidth = Math.min(winSize[w] * (layout === 0 ? (type < 0.4 ? 0.31 : 0.36) : layout === 1 ? 0.725 : layout === 4 ? 0.6 : 0.5), cellWidth * 0.45);
          halfHeight = Math.min(winSize[w + 1] * (layout === 0 ? 0.56 : layout === 1 ? 0.36 : layout === 3 ? 0.4 : 0.5), cellHeight * 0.44);
          if (layout === 3) halfWidth = cellWidth * 0.5;
        }
      }
    } else if (style === 'victorian') {
      halfWidth *= 0.8;
      halfHeight *= 1.06;
    } else if (style === 'futuristic') {
      const kind = seeded(colors, a, 11.3), shade = seeded(colors, a, 3.7);
      const y = fract(v);
      if (kind < 0.4) {
        const room = 1.6 + Math.floor(shade * 2) * 0.55;
        if (y > 0.04 && y < 0.96 && Math.abs(fract(u * cellWidth / room) - 0.5) < 0.46) return true;
      } else if (kind < 0.7) {
        if (y > 0.32 + shade * 0.14 && Math.abs(fract(u * cellWidth / 1.4) - 0.5) < 0.46) return true;
      } else if (y > 0.36 && y < 0.84 && Math.abs(fract(u * cellWidth / (0.95 + shade * 0.5)) - 0.5) < 0.32) {
        return true;
      }
      continue;
    }
    // Impacts on the frame crack the pane too, as in the facade shader.
    if (horizontal < halfWidth * 1.3 && Math.abs(vertical - offsetY) < halfHeight * 1.3) return true;
  }
  return false;
}
