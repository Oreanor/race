// One lossless data map, R limestone and G concrete. The shader supplies colour.
import sharp from 'sharp';

const size = 512;
const pixels = Buffer.alloc(size * size * 3);
for (const [channel, name] of ['limestone', 'concrete'].entries()) {
  const gray = await sharp(`art/textures/ground/${name}.png`).resize(size, size)
    .greyscale().raw().toBuffer();
  // Blend a half-period offset into the margins. The wrap now lands
  // inside the original photo on both axes, including at the corners.
  const tile = new Float32Array(gray.length);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const edge = Math.min(x, y, size - x - 1, size - y - 1);
    const t = Math.min(1, edge / 32);
    const blend = t * t * (3 - 2 * t);
    const shifted = ((y + size / 2) % size) * size + (x + size / 2) % size;
    const i = y * size + x;
    tile[i] = gray[shifted] * (1 - blend) + gray[i] * blend;
  }
  const mean = tile.reduce((s, v) => s + v, 0) / tile.length;
  const sigma = Math.sqrt(tile.reduce((s, v) => s + (v - mean) ** 2, 0) / tile.length);
  for (let i = 0; i < tile.length; i++) {
    pixels[i * 3 + channel] = Math.max(0, Math.min(255, Math.round(128 + (tile[i] - mean) * 36 / sigma)));
  }
}
await sharp(pixels, { raw: { width: size, height: size, channels: 3 } })
  .webp({ lossless: true, effort: 6 }).toFile('public/textures/yards.webp');
