// Builds public/textures/bark.webp from three pictures in docs: the bark's shading as data, not
// colour (a tree's own bark colour tints it), one bark per channel, so each tiles with plain
// repeat wrapping and mipmaps never mix two of them (near-lossless: a lossy colour format bleeds
// one channel into another).
//   r: furrowed bark (every tree but the two below)   0.5 = the tree's tone, 1 twice as bright
//   g: birch: the white paper at 0.5, the black marks and torn patches near 0
//   b: palm: the cut leaf bases and the fibre between them
// The pictures' broad light and dark patches are taken out (each point against the mean of
// its neighbourhood), so a trunk shows no repeating blotches, only furrows and plates.
// Run: node scripts/bark-texture.mjs
import sharp from 'sharp';

const SIZE = 512;
const sources = [
  { file: 'docs/Hyper-Realistic Weathered Tree Bark Texture.png', contrast: 0.2 },
  { file: 'docs/Textura detalhada de casca de bétula.png', paper: true },
  { file: 'docs/Deserted Palm Bark Texture.png', contrast: 0.19 },
];

/** A wrapped box blur, `radius` px each way (twice: near enough a Gaussian). */
function blur(src, radius) {
  let from = src;
  for (let pass = 0; pass < 2; pass++) {
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const to = new Float32Array(SIZE * SIZE);
      for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
        let sum = 0;
        for (let k = -radius; k <= radius; k++) sum += from[((y + k * dy + SIZE * 4) % SIZE) * SIZE + (x + k * dx + SIZE * 4) % SIZE];
        to[y * SIZE + x] = sum / (radius * 2 + 1);
      }
      from = to;
    }
  }
  return from;
}

const out = Buffer.alloc(SIZE * SIZE * 3);
for (const [channel, source] of sources.entries()) {
  const src = await sharp(source.file).resize(SIZE, SIZE).removeAlpha().raw().toBuffer();
  const lum = new Float32Array(SIZE * SIZE);
  for (let i = 0; i < SIZE * SIZE; i++) lum[i] = (0.2126 * src[i * 3] + 0.7152 * src[i * 3 + 1] + 0.0722 * src[i * 3 + 2]) / 255;
  // how well the picture meets itself across its edges, against two neighbouring columns
  let seam = 0, inner = 0;
  for (let y = 0; y < SIZE; y++) { seam += Math.abs(lum[y * SIZE] - lum[y * SIZE + SIZE - 1]); inner += Math.abs(lum[y * SIZE + 200] - lum[y * SIZE + 201]); }
  let value;
  if (source.paper) {
    // birch: the paper's own level from the brighter half of the neighbourhood, the marks kept dark
    const level = blur(lum.map((v) => v), 48);
    const sorted = Float32Array.from(lum).sort();
    const white = sorted[Math.floor(sorted.length * 0.7)];
    value = lum.map((v, i) => 0.5 * v / (white * 0.6 + level[i] * 0.4 + 0.03) * 1.02);
  } else {
    const level = blur(lum, 40);
    const flat = lum.map((v, i) => v / (level[i] + 0.02));
    let mean = 0;
    for (const v of flat) mean += v;
    mean /= flat.length;
    let dev = 0;
    for (const v of flat) dev += (v - mean) ** 2;
    dev = Math.sqrt(dev / flat.length);
    value = flat.map((v) => 0.5 + (v - mean) / dev * source.contrast);
  }
  let mean = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const v = Math.max(0, Math.min(1, value[i]));
    mean += v;
    out[i * 3 + channel] = Math.round(v * 255);
  }
  console.log(source.file, 'seam', (seam / SIZE).toFixed(3), 'against', (inner / SIZE).toFixed(3), 'mean', (mean / SIZE / SIZE).toFixed(3));
}
await sharp(out, { raw: { width: SIZE, height: SIZE, channels: 3 } }).webp({ nearLossless: true, quality: 50 }).toFile('public/textures/bark.webp');
console.log('public/textures/bark.webp', SIZE);
