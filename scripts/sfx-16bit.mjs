// Recordings stored as 32-bit floats are twice the bytes of 16-bit ones and sound no different
// in the game: rewrite each such public/sfx/*.wav (or the files named) as 16-bit PCM, channels
// and rate kept. A file already 16-bit is left alone.
//
//   node scripts/sfx-16bit.mjs [public/sfx/dragon-roar.wav ...]

import fs from 'node:fs';
import path from 'node:path';

const dir = path.resolve('public/sfx');
const files = process.argv.slice(2).length
  ? process.argv.slice(2).map(file => path.resolve(file))
  : fs.readdirSync(dir).filter(file => file.endsWith('.wav')).map(file => path.join(dir, file));

for (const file of files) {
  const bytes = fs.readFileSync(file);
  if (bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') {
    console.log(`${path.basename(file)}: not a wav, left`);
    continue;
  }
  let format = null, data = null;
  for (let at = 12; at + 8 <= bytes.length;) {
    const id = bytes.toString('ascii', at, at + 4), size = bytes.readUInt32LE(at + 4);
    if (id === 'fmt ') {
      const tag = bytes.readUInt16LE(at + 8);
      // WAVE_FORMAT_EXTENSIBLE keeps the real tag in its sub-format
      format = {
        tag: tag === 0xfffe ? bytes.readUInt16LE(at + 8 + 24) : tag,
        channels: bytes.readUInt16LE(at + 10),
        rate: bytes.readUInt32LE(at + 12),
        bits: bytes.readUInt16LE(at + 22),
      };
    } else if (id === 'data') {
      data = bytes.subarray(at + 8, at + 8 + size);
    }
    at += 8 + size + (size & 1);
  }
  if (!format || !data) {
    console.log(`${path.basename(file)}: no fmt or data chunk, left`);
    continue;
  }
  const float = format.tag === 3 && format.bits === 32;
  const int32 = format.tag === 1 && format.bits === 32;
  const int24 = format.tag === 1 && format.bits === 24;
  if (!float && !int32 && !int24) {
    console.log(`${path.basename(file)}: ${format.bits}-bit (tag ${format.tag}), left`);
    continue;
  }
  const step = format.bits / 8, count = Math.floor(data.length / step);
  const out = Buffer.alloc(44 + count * 2);
  for (let i = 0; i < count; i++) {
    const at = i * step;
    const value = float ? data.readFloatLE(at)
      : int32 ? data.readInt32LE(at) / 2147483648
      : data.readIntLE(at, 3) / 8388608;
    out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + i * 2);
  }
  out.write('RIFF', 0, 'ascii');
  out.writeUInt32LE(36 + count * 2, 4);
  out.write('WAVE', 8, 'ascii');
  out.write('fmt ', 12, 'ascii');
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(format.channels, 22);
  out.writeUInt32LE(format.rate, 24);
  out.writeUInt32LE(format.rate * format.channels * 2, 28);
  out.writeUInt16LE(format.channels * 2, 32);
  out.writeUInt16LE(16, 34);
  out.write('data', 36, 'ascii');
  out.writeUInt32LE(count * 2, 40);
  fs.writeFileSync(file, out);
  console.log(`${path.basename(file)}: ${format.bits}-bit ${float ? 'float' : 'int'} ${format.channels} ch ${format.rate} Hz → 16-bit, ${bytes.length} → ${out.length} bytes`);
}
