// Builds the building texture atlases from the source pictures in art/textures:
//
// public/textures/building-mat-a.webp, -b.webp, -c.webp: the wall and roof materials as data, not
//   colour (a building's own tint colours them), one material per channel so each tiles with plain
//   repeat wrapping and mipmaps never mix two materials. A channel holds the material's shading
//   relative to its own broad brightness: 0.5 = the house's tone, 0 black, 1 twice as bright, so the
//   pictures' light patches and gradients are gone and only joints, ribs and grain stay.
//     a: r brick, g plaster, b stone, a corrugated steel
//     b: r bitumen roofing, g barrel tiles, b concrete panels, a slate
//     c: r metal panels, g ironwork coverage, b baked ironwork light
// public/textures/building-openings.webp: windows and doors, each cropped to its picture and
//   stretched over one to three cells (CELL_W x CELL_H) side by side: r the frame's brightness,
//   g glass, b cover (0 where the wall shows through). Glass in the pictures is flat #404040, the
//   background magenta. Pictures that repeat (a ribbon window, a curtain wall) are cut joint to
//   joint first. src/world3d/map/buildingOpenings.ts gets each picture's id, where it lies in the
//   atlas, its shape and where its glass is.
//
// Run: node scripts/building-textures.mjs
import fs from 'node:fs';
import sharp from 'sharp';

const SRC = 'art/textures';
const MAT = 512;

/** Materials, in the order the shader reads them (facadeMaterial.ts materialShade). `crop`: joint to
 * joint, so the tile repeats whole panels. */
const materials = [
  { file: 'wall/Seamless Weathered Grey Brick Wall.png' },
  { file: 'wall/Textura de estuque cinzento claro.png' },
  { file: 'wall/Textura de parede em pedra cinzenta.png' },
  { file: 'wall/Weathered Corrugated Steel Seam.png' },
  { file: 'wall/Weathered Gray Asphalt Roofing Texture.png' },
  { file: 'wall/Weathered Gray Terracotta Barrel Tiles.png' },
  { file: 'wall/Weathered Twin Concrete Panels.png' },
  { file: 'victorian/Seamless Grey Slate Roof Texture.png' },
  // three panels each way between the recessed joints (the picture has a strip more at the top)
  { file: 'futuristic/Modern Gray Metal Panel Grid.png', crop: { left: 0, top: 33, width: 1252, height: 1180 } },
];

/** Windows and doors: id (the shader's OP_<id>), picture, cells wide; `glass: false` for pictures
 * whose grey paint would read as glass, `glassTop` for glass only in that top share; `crop` for a
 * repeating picture. */
const openings = [
  { id: 'CROSS', file: 'window/Weathered Gray Cross Window Asset.png' },
  { id: 'PT_SHUTTERS', file: 'window/Ornate Portuguese Window with Open Shutters.png' },
  { id: 'FRENCH', file: 'window/French Balcony Door with Ornate Railing.png' },
  { id: 'MOD_MIN', file: 'window/Minimal Magenta Window with Metal Sill.png' },
  { id: 'SHOPFRONT', file: 'window/Modern Charcoal Glass Storefront Facade.png', span: 2 },
  { id: 'CURTAIN6', file: 'window/Symmetrical Six-Pane Aluminum Curtain Wall.png' },
  { id: 'OLD_EURO', file: 'old/Weathered European Window on Magenta.png' },
  { id: 'OLD_THREE', file: 'old/Weathered Three-Pane Wooden Window.png' },
  { id: 'OLD_CASEMENT', file: 'old/Weathered White Casement Window on Magenta.png' },
  { id: 'OLD_SHUTTERS', file: 'old/Weathered White Window on Magenta.png' },
  { id: 'MOD_CHARCOAL', file: 'modern/Charcoal Window Frame on Magenta.png' },
  { id: 'MOD_WIDE', file: 'modern/Janela tripartida de alumínio sobre fundo magenta.png', span: 2 },
  { id: 'MOD_BALCONY', file: 'modern/Modern Charcoal Balcony Glazing.png' },
  { id: 'MOD_JULIET', file: 'modern/Modern Juliet Balcony Window.png' },
  { id: 'RIBBON', file: 'modern/Seamless Modern Office Window Strip.png', span: 3 },
  // one floor of the curtain wall, spandrel to spandrel
  { id: 'FUT_CURTAIN', file: 'futuristic/Modern Charcoal Glass Curtain Wall.png', span: 3, crop: { left: 0, top: 382, width: 1254, height: 385 } },
  { id: 'VIC_SASH', file: 'victorian/Weathered Victorian Sash Window on Magenta.png' },
  { id: 'VIC_ARCHED', file: 'victorian/Weathered Victorian Arched Window.png' },
  { id: 'DOOR_WOOD', file: 'doors/Weathered Double Wooden Door on Stone Surround.png' },
  { id: 'DOOR_PORTAL', file: 'doors/Ornate Portuguese Doorway on Magenta.png' },
  { id: 'DOOR_GLASS', file: 'doors/Modern Graphite Double-Glass Entrance.png' },
  { id: 'DOOR_STEEL', file: 'doors/Weathered Industrial Door on Magenta.png', glass: false },
  { id: 'DOOR_PLANK', file: 'old/Weathered Gray Door on Magenta.png' },
  { id: 'DOOR_DOUBLE', file: 'old/Weathered Vintage Double Door Facade.png' },
  // a dark painted leaf as grey as glass: glass only in the fanlight
  { id: 'DOOR_VIC', file: 'victorian/Victorian Door on Magenta Background.png', glassTop: 0.3 },
  { id: 'DOOR_REVOLVING', file: 'futuristic/Symmetrical Stainless Steel Revolving Entrance.png' },
  { id: 'GARAGE', file: 'doors/Weathered Gray Garage Door on Magenta Background.png', span: 2, glass: false },
];
const CELL_W = 192, CELL_H = 384, COLS = 6;

async function material({ file, crop }) {
  let img = sharp(`${SRC}/${file}`);
  if (crop) img = img.extract(crop);
  const src = await img.resize(MAT, MAT).removeAlpha().raw().toBuffer();
  const lum = new Float32Array(MAT * MAT);
  for (let i = 0; i < lum.length; i++) lum[i] = (0.2126 * src[i * 3] + 0.7152 * src[i * 3 + 1] + 0.0722 * src[i * 3 + 2]) / 255;
  // how seamless it is: the jump across the wrap against the jump between neighbours
  let wrap = 0, inner = 0;
  for (let k = 0; k < MAT; k++) {
    wrap += Math.abs(lum[k * MAT] - lum[k * MAT + MAT - 1]) + Math.abs(lum[k] - lum[(MAT - 1) * MAT + k]);
    inner += Math.abs(lum[k * MAT + 1] - lum[k * MAT + 2]) + Math.abs(lum[MAT + k] - lum[2 * MAT + k]);
  }
  // the broad brightness: a wrapped box blur, three passes (about a Gaussian a sixth of the tile wide)
  let low = lum.slice();
  const R = Math.round(MAT / 12);
  for (let pass = 0; pass < 3; pass++) {
    for (const horizontal of [true, false]) {
      const next = new Float32Array(low.length);
      for (let a = 0; a < MAT; a++) {
        let sum = 0;
        const at = (b) => horizontal ? low[a * MAT + ((b % MAT) + MAT) % MAT] : low[(((b % MAT) + MAT) % MAT) * MAT + a];
        for (let b = -R; b <= R; b++) sum += at(b);
        for (let b = 0; b < MAT; b++) {
          if (horizontal) next[a * MAT + b] = sum / (2 * R + 1); else next[b * MAT + a] = sum / (2 * R + 1);
          sum += at(b + R + 1) - at(b - R);
        }
      }
      low = next;
    }
  }
  const out = new Uint8Array(MAT * MAT);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(Math.max(0, Math.min(1, 0.5 * lum[i] / Math.max(low[i], 0.02))) * 255);
  console.log(file, 'seam', (wrap / inner).toFixed(2));
  return out;
}

async function pack(channels, file) {
  const out = Buffer.alloc(MAT * MAT * 4, 128);
  channels.forEach((ch, c) => { for (let i = 0; i < MAT * MAT; i++) out[i * 4 + c] = ch[i]; });
  await sharp(out, { raw: { width: MAT, height: MAT, channels: 4 } }).webp({ lossless: true, exact: true, effort: 5 }).toFile(file);
  console.log(file);
}

const mats = [];
for (const m of materials) mats.push(await material(m));
await pack(mats.slice(0, 4), 'public/textures/building-mat-a.webp');
await pack(mats.slice(4, 8), 'public/textures/building-mat-b.webp');
// A 1.2 m repeat of eight turned balusters with collars and two cross rails.
// Keep coverage and baked bevel light separate so the same mask can tint either style.
function ironwork() {
  const cover = Buffer.alloc(MAT * MAT), light = Buffer.alloc(MAT * MAT);
  for (let y = 0; y < MAT; y++) {
    const v = (y + .5) / MAT, edge = Math.min(v, 1 - v);
    const collar = Math.abs(edge - .16);
    const radius = collar < .022 ? .23 : collar < .065 ? .15 : .092;
    for (let x = 0; x < MAT; x++) {
      const u = ((x + .5) * 8 / MAT) % 1 - .5;
      const i = y * MAT + x;
      cover[i] = edge < .066 || Math.abs(u) < radius ? 255 : 0;
      light[i] = edge < .066 ? (edge < .018 ? 210 : 110)
        : Math.round(78 + 120 * Math.max(0, 1 - Math.abs(u / radius + .35)) - (collar < .035 ? 24 : 0));
    }
  }
  return [cover, light];
}
await pack([mats[8], ...ironwork()], 'public/textures/building-mat-c.webp');

/** magenta background: strong red and blue, little green; and the edge pixels blended with it
 * (red and blue both well over green), which would otherwise frame each picture in pink */
const isBackground = (r, g, b) => (r > 170 && b > 170 && g < 110 && Math.abs(r - b) < 80) || (r - g > 40 && b - g > 40);

// lay the pictures out in rows of COLS cells, each in the first row with room for it
const places = [];
const used = [];
for (const o of openings) {
  const span = o.span ?? 1;
  let row = used.findIndex((n) => n + span <= COLS);
  if (row < 0) { row = used.length; used.push(0); }
  places.push({ col: used[row], row, span });
  used[row] += span;
}
const rows = used.length;
const AW = COLS * CELL_W, AH = rows * CELL_H;
const atlas = Buffer.alloc(AW * AH * 3);
const table = [];
for (let n = 0; n < openings.length; n++) {
  const o = openings[n];
  let img = sharp(`${SRC}/${o.file}`).removeAlpha();
  if (o.crop) img = img.extract(o.crop);
  const { data, info } = await img.raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  // the picture's box: rows and columns with anything but background
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3;
    if (isBackground(data[i], data[i + 1], data[i + 2])) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  // full-size masks first, then scaled down together (so edges come out soft)
  const full = Buffer.alloc(w * h * 3);
  const colGlass = new Uint32Array(w), rowGlass = new Uint32Array(h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y + y0) * W + x + x0) * 3, o3 = (y * w + x) * 3;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (isBackground(r, g, b)) continue;
    // glass: flat neutral grey near #404040 (and flat over a small neighbourhood, so dark frame
    // shading stays frame)
    let glass = o.glass !== false && (o.glassTop == null || y < h * o.glassTop) && Math.abs(r - 64) < 14 && Math.abs(g - 64) < 14 && Math.abs(b - 64) < 14;
    if (glass) {
      for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3]]) {
        const xx = Math.min(W - 1, Math.max(0, x + x0 + dx)), yy = Math.min(H - 1, Math.max(0, y + y0 + dy));
        const j = (yy * W + xx) * 3;
        if (Math.abs(data[j] - r) > 8 || Math.abs(data[j + 1] - g) > 8 || Math.abs(data[j + 2] - b) > 8) { glass = false; break; }
      }
    }
    full[o3] = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b);
    full[o3 + 1] = glass ? 255 : 0;
    if (glass) { colGlass[x]++; rowGlass[y]++; }
    full[o3 + 2] = 255;
  }
  // the glass's box (0..1 from the picture's top left): the rows and columns with a real share of
  // it (stray matching pixels on shutters and sills do not count); the whole picture if it has none
  const extent = (counts) => {
    const least = Math.max(...counts) * 0.15;
    const first = counts.findIndex((c) => c > least);
    return [first, counts.length - [...counts].reverse().findIndex((c) => c > least)];
  };
  const [gx0, gx1] = extent(colGlass), [gy0, gy1] = extent(rowGlass);
  const pane = !Math.max(...colGlass) ? [0, 0, 1, 1] : [gx0 / w, gy0 / h, gx1 / w, gy1 / h].map((v) => +v.toFixed(4));
  const { col, row, span } = places[n];
  const cw = span * CELL_W;
  const cell = await sharp(full, { raw: { width: w, height: h, channels: 3 } }).resize(cw, CELL_H, { fit: 'fill', kernel: 'lanczos3' }).raw().toBuffer();
  const cx = col * CELL_W, cy = row * CELL_H;
  for (let y = 0; y < CELL_H; y++) cell.copy(atlas, ((cy + y) * AW + cx) * 3, y * cw * 3, (y + 1) * cw * 3);
  table.push({ id: o.id, name: o.file.replace(/^.*\//, '').replace(/\.png$/, ''), aspect: +(w / h).toFixed(4), pane,
    rect: [cx / AW, cy / AH, cw / AW, CELL_H / AH].map((v) => +v.toFixed(6)) });
  console.log(o.id, `${w}x${h}`, 'aspect', (w / h).toFixed(3));
}
await sharp(atlas, { raw: { width: AW, height: AH, channels: 3 } }).webp({ lossless: true, exact: true, effort: 5 }).toFile('public/textures/building-openings.webp');
fs.writeFileSync('src/world3d/map/buildingOpenings.ts', `// Written by scripts/building-textures.mjs: the pictures of public/textures/building-openings.webp.
/** The atlas in pixels. */
export const OPENING_ATLAS = [${AW}, ${AH}] as const;
/** Each picture: the shader's id (OP_<id>, its index), its source, width over height, its glass's box
 * (u0, v0, u1, v1 from the picture's top left) and where it lies in the atlas (u, v, width, height). */
export const OPENINGS: { id: string; name: string; aspect: number; pane: [number, number, number, number]; rect: [number, number, number, number] }[] = [
${table.map((t) => `  { id: '${t.id}', name: '${t.name}', aspect: ${t.aspect}, pane: [${t.pane.join(', ')}], rect: [${t.rect.join(', ')}] },`).join('\n')}
];
`);
console.log(`public/textures/building-openings.webp ${AW}x${AH}, src/world3d/map/buildingOpenings.ts`);
