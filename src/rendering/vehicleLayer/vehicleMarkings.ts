import * as THREE from 'three';

// Five bits per row, top to bottom. Coordinates and cell sizes are in thousandths of car length.
const glyphs: Record<string, number[]> = {
  ' ': [0,0,0,0,0,0], '1': [4,12,4,4,4,14],
  '2': [30,3,3,14,24,31], '3': [30,3,14,3,3,30],
  '4': [6,14,22,31,6,6], '5': [31,24,30,3,3,30],
  '8': [14,27,14,27,27,14], '9': [14,27,27,15,3,14],
  A: [14,17,17,31,17,17], C: [15,16,16,16,16,15],
  D: [30,17,17,17,17,30], E: [31,16,30,16,16,31],
  F: [31,16,30,16,16,16], G: [15,16,16,23,17,15],
  H: [17,17,31,17,17,17], I: [31,4,4,4,4,31], K: [17,18,28,20,18,17], L: [16,16,16,16,16,31],
  N: [17,25,21,21,19,17], O: [14,17,17,17,17,14],
  P: [30,17,17,30,16,16], R: [30,17,17,30,18,17],
  S: [15,16,14,1,1,30], T: [31,4,4,4,4,4],
  U: [17,17,17,17,17,14], Y: [17,17,10,4,4,4],
  W: [17,17,17,21,21,10],
  Z: [31,2,4,8,16,31],
};

export function marking(text: string, point: string, width: number, height: number) {
  if (text.length > 8) throw Error('Vehicle marking exceeds eight glyphs');
  for (const c of text) if (!glyphs[c]) throw Error('No glyph for ' + c);
  let row = texts.indexOf(text);
  if (row < 0) row = texts.push(text) - 1;
  if (row >= SHEET_ROWS) throw Error('Too many vehicle markings');
  const shift = (text.length * 6 - 1) / 2;
  return `stamp((${point}) / vec2(${width},${height}) + vec2(${shift},3.0),${row}.0)`;
}

// All the texts in one small picture, a strip of 64 x 8 for each with a clear edge all round. (As
// bits in the shader, four letters looked up a pixel, they took the driver a second to compile each.)
const texts: string[] = [];
const SHEET_ROWS = 64;
let sheet: { value: THREE.DataTexture } | undefined, drawnTexts = 0;

/** The picture as a uniform, one for every car. */
export function markings() {
  if (!sheet) {
    const picture = new THREE.DataTexture(new Uint8Array(64 * 8 * SHEET_ROWS), 64, 8 * SHEET_ROWS, THREE.RedFormat);
    picture.magFilter = picture.minFilter = THREE.LinearFilter;
    sheet = { value: picture };
  }
  if (drawnTexts < texts.length) {
    const ink = sheet.value.image.data as Uint8Array;
    for (; drawnTexts < texts.length; drawnTexts++) for (const [i, c] of [...texts[drawnTexts]].entries()) {
      glyphs[c].forEach((bits, line) => {
        for (let x = 0; x < 5; x++) if (bits >> 4 - x & 1) ink[(drawnTexts * 8 + 6 - line) * 64 + 1 + i * 6 + x] = 255;
      });
    }
    sheet.value.needsUpdate = true;
  }
  return sheet;
}

export const markingTools = /* glsl */ `
  uniform sampler2D uMarkings;
  float stamp(vec2 p, float text) {
    vec2 w = max(fwidth(p),0.001);
    float fade = 1.0-smoothstep(0.9,2.4,max(w.x,w.y));
    // from the middle of one cell to the next, over a pixel's width: the picture's filter does the rest
    vec2 cell = floor(p-0.5) + clamp((fract(p-0.5)-0.5)/w+0.5,0.0,1.0) + 1.5;
    cell = clamp(cell, vec2(0.5), vec2(63.5,7.5)) + vec2(0.0,8.0*text);
    return fade * textureLod(uMarkings, cell/vec2(64.0,${8 * SHEET_ROWS}.0), 0.0).r;
  }
`;

// Letters drawn as lines, crisp at any distance: each is its width and its strokes, as corners
// in a box one high. The round ones are cut in even steps.
const bow = (x: number, y: number, rx: number, ry: number, from: number, to: number, steps: number) =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (from + (to - from) * i / steps) * Math.PI / 180;
    return [x + rx * Math.cos(angle), y + ry * Math.sin(angle)];
  });
const R = [[[0, 0], [0, 1], [0.32, 1], ...bow(0.32, 0.74, 0.26, 0.26, 60, -60, 4), [0.32, 0.48], [0, 0.48]], [[0.3, 0.48], [0.6, 0]]];
const drawn: Record<string, [width: number, strokes: number[][][]]> = {
  A: [0.98, [[[0,0],[0.46,1],[0.52,1],[0.98,0]], [[0.21,0.36],[0.77,0.36]]]],
  F: [0.68, [[[0,0],[0,1],[0.68,1]], [[0,0.52],[0.51,0.52]]]],
  H: [0.82, [[[0,0],[0,1]], [[0,0.5],[0.82,0.5]], [[0.82,0],[0.82,1]]]],
  L: [0.68, [[[0,1],[0,0],[0.68,0]]]],
  N: [0.80, [[[0,0],[0,1],[0.80,0],[0.80,1]]]],
  O: [0.96, [bow(0.48, 0.5, 0.48, 0.5, 0, 360, 16)]],
  V: [0.98, [[[0,1],[0.46,0],[0.52,0],[0.98,1]]]],
  '7': [0.72, [[[0,1],[0.72,1],[0.18,0]]]],
  X: [0.84, [[[0,0],[0.84,1]], [[0,1],[0.84,0]]]],
  C: [0.7, [bow(0.46, 0.5, 0.46, 0.5, 48, 312, 9)]],
  D: [0.68, [[[0, 0], [0, 1], [0.22, 1], ...bow(0.22, 0.5, 0.46, 0.5, 65, -65, 5), [0.22, 0], [0, 0]]]],
  E: [0.54, [[[0.54, 1], [0, 1], [0, 0], [0.54, 0]], [[0, 0.5], [0.46, 0.5]]]],
  I: [0, [[[0, 0], [0, 1]]]],
  R: [0.6, R],
  T: [0.68, [[[0, 1], [0.68, 1]], [[0.34, 1], [0.34, 0]]]],
  Y: [0.68, [[[0, 1], [0.34, 0.48], [0.68, 1]], [[0.34, 0.48], [0.34, 0]]]],
  S: [0.62, [[...bow(0.33, 0.745, 0.29, 0.255, 35, 245, 7), ...bow(0.3, 0.26, 0.3, 0.26, 65, -145, 7)]]],
  U: [0.72, [[[0, 1], ...bow(0.36, 0.34, 0.36, 0.34, 180, 360, 7), [0.72, 1]]]],
  P: [0.6, [R[0]]],
  '2': [0.6, [[...bow(0.3, 0.7, 0.3, 0.3, 160, -30, 7), [0, 0], [0.62, 0]]]],
  '4': [0.66, [[[0.5, 0], [0.5, 1], [0, 0.28], [0.66, 0.28]]]],
  // Cyrillic, where it is not drawn as a Latin letter above
  'М': [0.94, [[[0, 0], [0, 1], [0.47, 0.3], [0.94, 1], [0.94, 0]]]],
  'И': [0.78, [[[0, 1], [0, 0], [0.78, 1], [0.78, 0]]]],
  'Л': [0.8, [[[0, 0], [0.16, 0.08], [0.24, 1], [0.8, 1], [0.8, 0]]]],
  'Ц': [0.86, [[[0, 1], [0, 0], [0.86, 0], [0.86, -0.2]], [[0.72, 1], [0.72, 0]]]],
  'Я': [0.6, R.map(stroke => stroke.map(([x, y]) => [0.6 - x, y]))],
  'Г': [0.6, [[[0, 0], [0, 1], [0.6, 1]]]],
  'А': [0.98, [[[0, 0], [0.46, 1], [0.52, 1], [0.98, 0]], [[0.21, 0.36], [0.77, 0.36]]]],
  'З': [0.6, [[...bow(0.28, 0.75, 0.29, 0.25, 150, -75, 7), ...bow(0.28, 0.26, 0.32, 0.26, 75, -150, 7)]]],
  ' ': [0.4, []],
};

/** How far `point` is from the line of `text` centred on it, `height` high: GLSL statements that leave it in `name`. */
export function lineText(name: string, text: string, point: string, height: number, gap = 0.3) {
  const total = [...text].reduce((sum, c) => sum + drawn[c][0] + gap, -gap), lines: string[] = [];
  let left = -total / 2;
  for (const c of text) {
    const [width, strokes] = drawn[c];
    for (const stroke of strokes) for (let i = 1; i < stroke.length; i++) {
      const [a, b] = [stroke[i - 1], stroke[i]].map(([x, y]) => [(left + x) * height, (y - 0.5) * height]);
      const d = [b[0] - a[0], b[1] - a[1]], at = (v: number[]) => `vec2(${v.map(n => n.toFixed(2))})`;
      const along = d.map(n => n / (d[0] ** 2 + d[1] ** 2));
      lines.push(`o = p-${at(a)}; ${name} = min(${name},length(o-${at(d)}*clamp(dot(o,vec2(${along.map(n => n.toFixed(5))})),0.0,1.0)));`);
    }
    left += width + gap;
  }
  // outside the box just far enough for no ink: a jump there would draw its edge
  return `float ${name} = 12.0;
    { vec2 p = ${point}, o;
      if (abs(p.x) < ${(total / 2 * height + 9).toFixed(1)} && abs(p.y) < ${(height / 2 + 9).toFixed(1)}) { ${lines.join('\n')} } }`;
}
