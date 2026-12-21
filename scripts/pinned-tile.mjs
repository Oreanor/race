import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { cache, key } from './city-samples.mjs';
import '../tests/register-game.mjs';

const { buildWorldTile } = await import('../src/world3d/tiles/worldTile.ts');
const { decodeTerrarium, padDem } = await import('../src/world3d/tiles/dem.ts');

async function load(tile) {
  const name = cache + key(tile);
  const bytes = readFileSync(name + '.pbf');
  const dem = decodeTerrarium(await sharp(name + '.png', { ignoreIcc: true }).ensureAlpha().raw().toBuffer());
  return { buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), dem };
}

export async function pinnedTile(x, y, region) {
  const tile = { x, y, z: 14 }, own = await load(tile), sides = {}, neighbours = [];
  const offsets = { nw: [-1, -1], n: [0, -1], ne: [1, -1], w: [-1, 0], e: [1, 0], sw: [-1, 1], s: [0, 1], se: [1, 1] };
  for (const [name, [dx, dy]] of Object.entries(offsets)) {
    const n = await load({ ...tile, x: x + dx, y: y + dy });
    neighbours.push({ ...n, dx, dy });
    sides[name] = n.dem;
  }
  const data = buildWorldTile(own.buffer, tile, {
    grid: 64, chunks: 4, inset: 0, region, dem: padDem(own.dem, sides), neighbours,
  });
  return data;
}
