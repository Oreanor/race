// Five bits per row, top to bottom. Keep only the glyphs on a given body
// in its shader. Coordinates and cell sizes are in thousandths of car length.
const glyphs: Record<string, number[]> = {
  ' ': [0,0,0,0,0,0], '1': [4,12,4,4,4,14],
  '2': [30,3,3,14,24,31], '3': [30,3,14,3,3,30],
  '4': [6,14,22,31,6,6], '5': [31,24,30,3,3,30],
  '8': [14,27,14,27,27,14], '9': [14,27,27,15,3,14],
  A: [14,17,17,31,17,17], C: [15,16,16,16,16,15],
  D: [30,17,17,17,17,30], E: [31,16,30,16,16,31],
  F: [31,16,30,16,16,16], G: [15,16,16,23,17,15],
  I: [31,4,4,4,4,31], K: [17,18,28,20,18,17], L: [16,16,16,16,16,31],
  N: [17,25,21,21,19,17], O: [14,17,17,17,17,14],
  P: [30,17,17,30,16,16], R: [30,17,17,30,18,17],
  S: [15,16,14,1,1,30], T: [31,4,4,4,4,4],
  U: [17,17,17,17,17,14], Y: [17,17,10,4,4,4],
  Z: [31,2,4,8,16,31],
};

export function marking(text: string, point: string, width: number, height: number) {
  if (text.length > 8) throw Error('Vehicle marking exceeds eight glyphs');
  const bits = [...text.padEnd(8)].map(c => glyphs[c].reduce((n, row) => n * 32 + row, 0) + 'u');
  const shift = (text.length * 6 - 1) / 2;
  return `stamp((${point}) / vec2(${width},${height}) + vec2(${shift},3.0),
    uvec4(${bits.slice(0,4)}),uvec4(${bits.slice(4)}))`;
}

export const markingTools = /* glsl */ `
  float ink(ivec2 cell, uvec4 left, uvec4 right) {
    if (cell.x < 0 || cell.x >= 48 || cell.y < 0 || cell.y >= 6) return 0.0;
    int col = cell.x % 6;
    if (col == 5) return 0.0;
    int i = cell.x / 6;
    uint letter = i < 4 ? left[i] : right[i-4];
    return float((letter >> uint(5*cell.y + 4-col)) & 1u);
  }
  float stamp(vec2 p, uvec4 left, uvec4 right) {
    vec2 w = max(fwidth(p),0.001);
    float fade = 1.0-smoothstep(0.9,2.4,max(w.x,w.y));
    if (fade == 0.0 || p.x < -1.0 || p.x > 48.0 || abs(p.y-3.0)>4.0) return 0.0;
    ivec2 c = ivec2(floor(p-0.5));
    vec2 f = clamp((fract(p-0.5)-0.5)/w+0.5,0.0,1.0);
    return fade * mix(mix(ink(c,left,right),ink(c+ivec2(1,0),left,right),f.x),
                      mix(ink(c+ivec2(0,1),left,right),ink(c+ivec2(1,1),left,right),f.x),f.y);
  }
`;
