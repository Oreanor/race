import * as THREE from 'three';

/** The part of the Howler's side the picture covers, in thousandths of its length: from the nose back and up from the floor. */
const LEFT = 20, FLOOR = 25, WIDE = 400, HIGH = 160, DOTS = 3.2;
/** the middle of the skull on the door */
const DOOR = 317;

type Pen = CanvasRenderingContext2D;
type Spot = readonly [x: number, y: number];

const disc = (pen: Pen, x: number, y: number, rx: number, ry = rx, turn = 0) => {
  pen.beginPath();
  pen.ellipse(x, y, rx, ry, turn, 0, Math.PI * 2);
  pen.fill();
};
/** A drop from its pointed tip to its round end, `width` across there, leaning off the straight line by `bend`. */
const drop = (pen: Pen, [x0, y0]: Spot, [x1, y1]: Spot, width: number, bend = 0) => {
  const l = Math.hypot(x1 - x0, y1 - y0), u = (x1 - x0) / l, v = (y1 - y0) / l, r = width / 2;
  const at = (along: number, out: number): Spot => [x0 + u * along - v * out, y0 + v * along + u * out];
  pen.beginPath();
  pen.moveTo(x0, y0);
  pen.quadraticCurveTo(...at(l * 0.55, bend + r * 0.9), ...at(l - r, r));
  pen.bezierCurveTo(...at(l + r * 0.35, r), ...at(l + r * 0.35, -r), ...at(l - r, -r));
  pen.quadraticCurveTo(...at(l * 0.55, bend - r * 0.5), x0, y0);
  pen.fill();
};
/** The same, hollow: its outline alone. */
const ring = (pen: Pen, from: Spot, to: Spot, width: number, line: number, bend = 0) => {
  drop(pen, from, to, width, bend);
  const k = line / Math.hypot(to[0] - from[0], to[1] - from[1]), inner = (a: Spot, b: Spot, s: number): Spot => [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s];
  pen.fillStyle = '#000';
  drop(pen, inner(from, to, 2.6 * k), inner(to, from, k), width - 2 * line, bend);
  pen.fillStyle = '#fff';
};
/** A line that swells in the middle and runs out to points at both ends. */
const swoosh = (pen: Pen, a: Spot, b: Spot, c: Spot, d: Spot, width: number) => {
  pen.beginPath();
  pen.moveTo(...a);
  pen.bezierCurveTo(b[0], b[1] + width / 2, c[0], c[1] + width / 2, ...d);
  pen.bezierCurveTo(c[0], c[1] - width / 2, b[0], b[1] - width / 2, ...a);
  pen.fill();
};

function flower(pen: Pen, x: number, y: number, size: number) {
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4, c = Math.cos(a), s = Math.sin(a);
    ring(pen, [x + c * size * 0.36, y + s * size * 0.36], [x + c * size, y + s * size], size * 0.46, 1.1);
  }
  disc(pen, x, y, size * 0.34);
  pen.fillStyle = '#000';
  disc(pen, x, y, size * 0.2);
  pen.fillStyle = '#fff';
  disc(pen, x, y, size * 0.09);
}

function skull(pen: Pen) {
  // crown, cheeks and jaw in one outline
  pen.beginPath();
  pen.moveTo(0, 154);
  for (const k of [1, -1]) {
    const line: number[][] = [[24, 154, 37, 141, 36, 122], [36, 114, 34, 108, 31, 103], [31, 97, 26, 95, 22, 93], [21, 82, 16, 67, 0, 66]];
    if (k > 0) for (const [a, b, c, d, e, f] of line) pen.bezierCurveTo(a, b, c, d, e, f);
    else {
      // back up the other side
      const spots = [[0, 154], ...line.map(([, , , , e, f]) => [e, f])];
      for (let i = line.length - 1; i >= 0; i--) {
        const [a, b, c, d] = line[i];
        pen.bezierCurveTo(-c, d, -a, b, -spots[i][0], spots[i][1]);
      }
    }
  }
  pen.fill();

  for (const k of [1, -1]) {
    // eyes: a scalloped ring round a dark socket with a small flower in it
    pen.fillStyle = '#000';
    for (let i = 0; i < 12; i++) disc(pen, k * 17 + 12.2 * Math.cos(i * Math.PI / 6), 117 + 12.2 * Math.sin(i * Math.PI / 6), 2.3);
    disc(pen, k * 17, 117, 10.2);
    pen.fillStyle = '#fff';
    for (let i = 0; i < 12; i++) disc(pen, k * 17 + 8 * Math.cos(i * Math.PI / 6), 117 + 8 * Math.sin(i * Math.PI / 6), 1.1);
    disc(pen, k * 17, 117, 5.2);
    pen.fillStyle = '#000';
    disc(pen, k * 17, 117, 3.6);
    // nose
    drop(pen, [k * 1.2, 106], [k * 3.6, 96], 4.6, k * 0.6);
    // curls on the brow and the cheeks, a leaf over the temple
    drop(pen, [k * 15, 135], [k * 27, 137], 4, k * 3);
    drop(pen, [k * 14, 139], [k * 21, 145], 3.4, k * 2);
    disc(pen, k * 30, 130, 1.3);
    drop(pen, [k * 14, 99], [k * 25, 100], 2.6, -k * 2);
    disc(pen, k * 10, 99, 1.2);
    disc(pen, k * 6, 73, 1);
    disc(pen, k * 11, 75.5, 1);
  }
  // a heart on the forehead
  const heart = (r: number, y: number) => {
    for (const k of [1, -1]) disc(pen, k * r * 0.62, y + r * 0.35, r * 0.74);
    pen.beginPath();
    pen.moveTo(-r * 1.28, y + r * 0.02);
    pen.lineTo(0, y - r * 1.5);
    pen.lineTo(r * 1.28, y + r * 0.02);
    pen.fill();
  };
  heart(7.4, 142);
  pen.fillStyle = '#fff';
  heart(5, 142);
  // the grin: two rows of teeth
  pen.fillStyle = '#000';
  pen.beginPath();
  pen.moveTo(-20, 93);
  pen.quadraticCurveTo(0, 87, 20, 93);
  pen.quadraticCurveTo(18, 78, 0, 77);
  pen.quadraticCurveTo(-18, 78, -20, 93);
  pen.fill();
  pen.fillStyle = '#fff';
  for (let i = -3; i <= 3; i++) {
    const x = i * 4.7, sag = 0.013 * x * x;
    pen.fillRect(x - 1.8, 85.2 + sag, 3.6, 4.2);
    if (Math.abs(i) < 3) pen.fillRect(x - 1.8, 79.6 + sag, 3.6, 4.2);
  }
  pen.fillStyle = '#fff';
}

function door(pen: Pen) {
  pen.save();
  pen.translate(DOOR, 0);
  // rays behind the skull, flowers at its ears
  for (const k of [1, -1]) {
    const rays: [Spot, Spot][] = [
      [[25, 151], [43, 158]], [[32, 146], [56, 154]], [[36, 139], [60, 145]],
      [[25, 74], [42, 62]], [[30, 80], [56, 66]], [[33, 88], [60, 76]],
    ];
    for (const [from, to] of rays) ring(pen, [k * from[0], from[1]], [k * to[0], to[1]], 6, 1.2);
    flower(pen, k * 59, 112, 19);
    disc(pen, k * 41, 130, 1.7);
    disc(pen, k * 40, 96, 1.7);
    // the frame's corners: leaves and a line along the sill
    drop(pen, [k * 74, 141], [k * 86, 166], 11, k * 5);
    drop(pen, [k * 76, 146], [k * 72, 160], 5, -k * 2);
    disc(pen, k * 72, 137, 2);
    drop(pen, [k * 74, 88], [k * 86, 65], 11, -k * 5);
    drop(pen, [k * 76, 82], [k * 72, 69], 5, k * 2);
    disc(pen, k * 73, 92, 2);
    swoosh(pen, [0, 57.5], [k * 30, 57], [k * 60, 57], [k * 80, 59], 3.4);
  }
  skull(pen);
  // letters stand upright in a drawing whose heights go up
  pen.scale(1, -1);
  pen.font = '900 11.5px Rockwell, "Roboto Slab", "Bookman Old Style", Georgia, serif';
  pen.textAlign = 'center';
  pen.fillText('DIA DE LOS MUERTOS', 0, -161.5, 116);
  pen.restore();
}

/** The wing over the front wheel and the side of the bonnet. */
function wing(pen: Pen) {
  swoosh(pen, [26, 113], [60, 127], [140, 134], [190, 121], 3.6);
  swoosh(pen, [58, 80], [76, 118], [130, 134], [196, 108], 5);
  swoosh(pen, [60, 76], [80, 110], [130, 128], [202, 102], 5);
  swoosh(pen, [63, 73], [84, 104], [132, 121], [207, 96], 4.4);
  // the big drops ahead of the wheel, a dark eye in the first
  drop(pen, [60, 70], [42, 110], 17, 3);
  drop(pen, [57, 70], [30, 92], 8, 2);
  pen.fillStyle = '#000';
  disc(pen, 43.5, 106, 2.6, 4, 0.4);
  pen.fillStyle = '#fff';
  for (const [x, y, r] of [[70, 122, 1.7], [82, 124.5, 2], [95, 126.5, 2.2], [109, 127.4, 2.4], [36, 70, 2.6], [45, 64, 2.2], [30, 62, 2]]) disc(pen, x, y, r);
  swoosh(pen, [30, 56], [36, 46], [48, 46], [56, 58], 7);
  swoosh(pen, [31, 52], [33, 36], [42, 33], [60, 33], 3.6);
  // behind the wheel
  drop(pen, [200, 98], [212, 58], 11, -4);
  drop(pen, [205, 101], [218, 88], 5, 1);
  disc(pen, 206, 107, 2.6);
  disc(pen, 214, 101, 2);
  swoosh(pen, [204, 50], [210, 44], [216, 42], [222, 44], 3);
  // two long leaves along the bonnet
  ring(pen, [156, 161], [197, 160], 8, 1.4, -1);
  ring(pen, [170, 152], [197, 148], 7, 1.4, -1);
}

let art: THREE.Texture | undefined;

/**
 * The Day of the Dead picture on the Howler's doors and front wings: white on the truck's paint,
 * drawn once for every copy of it. One channel: how much of a spot is white.
 */
function picture() {
  if (art) return art;
  // in Node (the tests compile the paint there) nothing is drawn
  if (typeof document === 'undefined') return art = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat);
  const canvas = document.createElement('canvas');
  canvas.width = WIDE * DOTS;
  canvas.height = HIGH * DOTS;
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.setTransform(DOTS, 0, 0, -DOTS, -LEFT * DOTS, canvas.height + FLOOR * DOTS);
  pen.fillStyle = '#fff';
  wing(pen);
  door(pen);
  art = new THREE.CanvasTexture(canvas);
  art.format = THREE.RedFormat;
  art.anisotropy = 8;
  return art;
}

export const howlerArt = () => ({ uHowlerArt: { value: picture() } });

/** `howlerPicture(x, y, left)`: how white the side is there; `left`: on the truck's left, where the nose is to the left too. */
export const howlerArtTools = /* glsl */ `
  uniform sampler2D uHowlerArt;
  float howlerPicture(float x, float y, bool left) {
    vec2 p = vec2(x - ${LEFT}.0, y - ${FLOOR}.0) / vec2(${WIDE}.0, ${HIGH}.0);
    vec2 across = dFdx(p), up = dFdy(p);
    // the letters read from the left on both doors: the rest of that part is the same both ways
    if (!left && abs(x - ${DOOR}.0) < 62.0) p.x = ${((DOOR - LEFT) * 2 / WIDE).toFixed(4)} - p.x;
    if (min(p.x, p.y) < 0.0 || max(p.x, p.y) > 1.0) return 0.0;
    return textureGrad(uHowlerArt, p, across, up).r;
  }
`;
