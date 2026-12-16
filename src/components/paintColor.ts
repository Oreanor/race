/** Hue in degrees, saturation and value in [0, 1]. The CSS plane is in sRGB. */
export type HSV = { h: number; s: number; v: number };

export function hexToHsv(hex: string): HSV {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const v = Math.max(r, g, b);
  const delta = v - Math.min(r, g, b);
  if (!delta) return { h: 0, s: 0, v };
  const sector = v === r ? (g - b) / delta : v === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  return { h: (sector + 6) % 6 * 60, s: delta / v, v };
}

export function hsvToHex({ h, s, v }: HSV) {
  const chroma = v * s;
  const x = chroma * (1 - Math.abs(h / 60 % 2 - 1));
  const rgb = [
    [chroma, x, 0], [x, chroma, 0], [0, chroma, x],
    [0, x, chroma], [x, 0, chroma], [chroma, 0, x],
  ][Math.floor(h / 60) % 6];
  return '#' + rgb.map(c => Math.round((c + v - chroma) * 255).toString(16).padStart(2, '0')).join('');
}
