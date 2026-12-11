// A car's picture kept as lossless WebP is four to five times the bytes of a lossy one that
// looks the same at any distance the game shows it (Tudor 1.37 MB, Niva 1.68 MB against
// ~0.25-0.3 MB). This re-encodes such pictures lossy, the alpha kept exactly: it is no
// transparency but the matte mask (carModel.ts, crisp()), and the colour under it is kept too.
//
//   node scripts/car-lossy-atlas.mjs [--check] [file.glb ...]
//
// With no files: the Tudor and the Niva (the near models: a far 256² picture loses more to the
// colour subsampling, ~36 dB, and is only ~0.1 MB). --check: only say what is there.
import sharp from 'sharp';
import { readGlb, viewBytes, writeGlb } from './glb.mjs';

const args = process.argv.slice(2);
const check = args.includes('--check');
const files = args.filter(arg => !arg.startsWith('--'));
if (!files.length) {
  for (const name of ['ford-32-tudor', 'lada-niva']) files.push(`public/models/${name}.glb`);
}

/** Whether a WebP file is lossless (VP8L), straight or inside an extended (VP8X) one. */
function lossless(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP') return false;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', at, at + 4), size = bytes.readUInt32LE(at + 4);
    if (id === 'VP8L') return true;
    if (id === 'VP8 ') return false;
    at += 8 + size + (size & 1);
  }
  return false;
}

for (const file of files) {
  const glb = readGlb(file);
  const swaps = new Map();
  for (const [i, image] of (glb.json.images ?? []).entries()) {
    if (image.bufferView == null) continue;
    const bytes = Buffer.from(viewBytes(glb, image.bufferView));
    const meta = await sharp(bytes).metadata();
    const was = lossless(bytes);
    let line = `${file} image ${i}: ${meta.format} ${meta.width}x${meta.height}${meta.hasAlpha ? ' +alpha' : ''}, ${was ? 'lossless' : 'lossy'}, ${bytes.length} B`;
    if (meta.hasAlpha) {
      const { data } = await sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      let clear = 0;
      for (let p = 3; p < data.length; p += 4) if (data[p] === 0) clear++;
      line += `, ${clear} px fully clear`;
    }
    if (check || meta.format !== 'webp' || !was) { console.log(line); continue; }
    const far = file.includes('/lod/');
    // alphaQuality 100: the alpha plane lossless; nearLossless off, so lossy colour
    const out = await sharp(bytes).webp({ quality: far ? 97 : 92, alphaQuality: 100, effort: 6, smartSubsample: true }).toBuffer();
    swaps.set(image.bufferView, out);
    console.log(`${line} → ${out.length} B`);
  }
  if (swaps.size) writeGlb(file, glb, swaps);
}
