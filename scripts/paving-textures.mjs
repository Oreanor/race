// Run with node scripts/paving-textures.mjs. Each channel holds one pavement
// pattern, so all four can repeat and mip independently with one lookup.
import { readdirSync } from 'node:fs';
import sharp from 'sharp';

const dir = 'docs/bricks';
const files = readdirSync(dir);
const size = 256;
const pixels = Buffer.alloc(size * size * 4);
// Square slabs, fan cobbles, hexagons, herringbone (see streetKerbs.ts).
for (const [channel, id] of [4, 3, 6, 8].entries()) {
  const file = files.find(name => name.endsWith(`-${id}.png`));
  if (!file) throw new Error(`Missing paving source ${id} in ${dir}`);
  const gray = await sharp(`${dir}/${file}`).removeAlpha().greyscale()
    .resize(size, size, { fit: 'fill' }).raw().toBuffer();
  // Equalise contrast and keep the coarse mip levels near neutral. Avoid
  // zero alpha, which would discard the other channels on some decoders.
  const mean = gray.reduce((sum, v) => sum + v, 0) / gray.length;
  const sigma = Math.sqrt(gray.reduce((sum, v) => sum + (v - mean) ** 2, 0) / gray.length);
  for (let i = 0; i < gray.length; i++) {
    pixels[i * 4 + channel] = Math.max(12, Math.min(244, Math.round(128 + (gray[i] - mean) * 36 / sigma)));
  }
}
await sharp(pixels, { raw: { width: size, height: size, channels: 4 } })
  .webp({ lossless: true, effort: 6 }).toFile('public/textures/paving.webp');
