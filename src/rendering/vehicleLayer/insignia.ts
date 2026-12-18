/**
 * Aircraft national markings the garage can put on the fighter: the wings above and below and
 * both faces of both fins. Each is drawn on a square canvas, centred, on a clear ground.
 * The countries: the classic red star, the US Air Force, Britain, Germany, France, Japan,
 * Canada, those of the game's languages (Portugal, Russia), Europe's larger air forces and others
 * the world over drawn in plain shapes (not those with a figure in them, a kangaroo or a crest).
 */
export const INSIGNIA = ['red-star', 'usaf', 'raf', 'germany', 'france', 'japan', 'canada', 'portugal', 'russia',
  'italy', 'spain', 'netherlands', 'poland', 'sweden', 'belgium', 'greece', 'finland', 'denmark', 'switzerland', 'ukraine',
  'turkey', 'india', 'china', 'south-korea', 'north-korea', 'indonesia', 'pakistan', 'iran', 'egypt', 'brazil', 'argentina', 'mexico'] as const;
export type InsigniaKey = (typeof INSIGNIA)[number];

export const isInsignia = (key: unknown): key is InsigniaKey => INSIGNIA.includes(key as InsigniaKey);

const RED = '#c8102e', BLUE = '#1d3f8f', WHITE = '#f4f4f0', BLACK = '#141414', GOLD = '#f2c418',
  GREEN = '#0f8a46', ORANGE = '#f07d16', SKY = '#2d6fc4', PALE = '#6cb4e4', SAFFRON = '#ff8f1f';

type Ctx = CanvasRenderingContext2D;

function disc(g: Ctx, c: number, r: number, fill: string) {
  g.beginPath();
  g.arc(c, c, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
}

/** A regular figure of `n` corners, the first straight up (or straight down: `down`). */
function polygon(g: Ctx, c: number, r: number, n: number, down = false) {
  g.beginPath();
  for (let k = 0; k < n; k++) {
    const a = (down ? Math.PI / 2 : -Math.PI / 2) + k * Math.PI * 2 / n;
    g.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
  }
  g.closePath();
}

/** Bars out to both sides, behind a middle disc: the US and Chinese style. */
function bars(g: Ctx, c: number, r: number, h: number, rim: string, fill: string, stripe: string) {
  g.fillStyle = rim;
  g.fillRect(c - r, c - h / 2 - h * 0.12, r * 2, h * 1.24);
  g.fillStyle = fill;
  g.fillRect(c - r + h * 0.12, c - h / 2, r * 2 - h * 0.24, h);
  g.fillStyle = stripe;
  g.fillRect(c - r + h * 0.12, c - h * 0.16, r * 2 - h * 0.24, h * 0.32);
}

function star(g: Ctx, cx: number, cy: number, r: number) {
  g.beginPath();
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + k * Math.PI / 5;
    const radius = k % 2 ? r * 0.382 : r;
    g.lineTo(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
  }
  g.closePath();
}

/** A cross whose four arms flare out to their ends. */
function crossPattee(g: Ctx, c: number, reach: number, end: number, waist: number) {
  g.beginPath();
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI / 2, dx = Math.cos(a), dy = Math.sin(a), px = -dy, py = dx;
    g.lineTo(c + dx * reach - px * end, c + dy * reach - py * end);
    g.lineTo(c + dx * reach + px * end, c + dy * reach + py * end);
    g.lineTo(c + (dx + px) * waist, c + (dy + py) * waist);
  }
  g.closePath();
}

// a maple leaf's right half, x across and y down from its top point, in a unit square
const LEAF = [[0, -1], [0.13, -0.74], [0.3, -0.83], [0.25, -0.4], [0.47, -0.62], [0.53, -0.47], [0.8, -0.53],
  [0.69, -0.28], [0.84, -0.2], [0.42, 0.14], [0.5, 0.32], [0.08, 0.25], [0.06, 0.62]];

function leaf(g: Ctx, c: number, r: number) {
  g.beginPath();
  for (const [x, y] of LEAF) g.lineTo(c + x * r, c + y * r);
  for (const [x, y] of [...LEAF].reverse()) g.lineTo(c - x * r, c + y * r);
  g.closePath();
}

/** Draws the marking over the whole square canvas, `size` pixels wide. */
export function drawInsignia(g: Ctx, key: InsigniaKey, size: number) {
  const c = size / 2, r = size * 0.47;
  g.clearRect(0, 0, size, size);
  g.lineJoin = 'miter';
  switch (key) {
    case 'red-star':
      star(g, c, c + r * 0.06, r);
      g.fillStyle = RED; g.fill();
      g.lineWidth = size * 0.05; g.strokeStyle = WHITE; g.stroke();
      star(g, c, c + r * 0.06, r * 0.86);
      g.lineWidth = size * 0.016; g.strokeStyle = RED; g.stroke();
      break;
    case 'russia':
      star(g, c, c + r * 0.06, r * 0.94);
      g.lineWidth = size * 0.1; g.strokeStyle = BLUE; g.stroke();
      g.lineWidth = size * 0.055; g.strokeStyle = WHITE; g.stroke();
      g.fillStyle = RED; g.fill();
      break;
    case 'usaf': {
      const h = size * 0.17, w = r;
      // the bars, a blue rim round them all, the disc over their middle
      g.fillStyle = BLUE;
      g.fillRect(c - w, c - h / 2 - size * 0.02, w * 2, h + size * 0.04);
      g.fillStyle = WHITE;
      g.fillRect(c - w + size * 0.02, c - h / 2, w * 2 - size * 0.04, h);
      g.fillStyle = RED;
      g.fillRect(c - w + size * 0.02, c - h * 0.16, w * 2 - size * 0.04, h * 0.32);
      disc(g, c, r * 0.6, BLUE);
      star(g, c, c + r * 0.03, r * 0.56);
      g.fillStyle = WHITE; g.fill();
      break;
    }
    case 'raf':
      disc(g, c, r, BLUE); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, RED);
      break;
    case 'france':
      disc(g, c, r, RED); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, BLUE);
      break;
    case 'japan':
      disc(g, c, r, WHITE); disc(g, c, r * 0.8, RED);
      break;
    case 'canada':
      disc(g, c, r, BLUE); disc(g, c, r * 0.68, WHITE);
      leaf(g, c, r * 0.56);
      g.fillStyle = RED; g.fill();
      break;
    case 'germany':
      crossPattee(g, c, r, r * 0.5, r * 0.14);
      g.fillStyle = WHITE; g.fill();
      crossPattee(g, c, r * 0.84, r * 0.36, r * 0.1);
      g.fillStyle = BLACK; g.fill();
      break;
    case 'portugal':
      // the Cross of the Order of Christ on a white disc
      disc(g, c, r, WHITE);
      crossPattee(g, c, r * 0.84, r * 0.42, r * 0.14);
      g.fillStyle = RED; g.fill();
      g.fillStyle = WHITE;
      g.fillRect(c - r * 0.06, c - r * 0.66, r * 0.12, r * 1.32);
      g.fillRect(c - r * 0.66, c - r * 0.06, r * 1.32, r * 0.12);
      break;
    case 'italy':
      disc(g, c, r, RED); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, GREEN);
      break;
    case 'spain':
      disc(g, c, r, RED); disc(g, c, r * 0.66, GOLD); disc(g, c, r * 0.33, RED);
      break;
    case 'netherlands':
      disc(g, c, r, RED); disc(g, c, r * 0.75, WHITE); disc(g, c, r * 0.5, BLUE); disc(g, c, r * 0.25, ORANGE);
      break;
    case 'belgium':
      disc(g, c, r, RED); disc(g, c, r * 0.66, GOLD); disc(g, c, r * 0.33, BLACK);
      break;
    case 'greece':
      disc(g, c, r, BLUE); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, BLUE);
      break;
    case 'finland':
      disc(g, c, r, WHITE); disc(g, c, r * 0.66, BLUE); disc(g, c, r * 0.33, WHITE);
      break;
    case 'denmark':
      disc(g, c, r, RED); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, RED);
      break;
    case 'ukraine':
      disc(g, c, r, GOLD); disc(g, c, r * 0.5, SKY);
      break;
    case 'switzerland': {
      g.fillStyle = RED;
      g.fillRect(c - r * 0.9, c - r * 0.9, r * 1.8, r * 1.8);
      const arm = r * 0.2, reach = r * 0.62;
      g.fillStyle = WHITE;
      g.fillRect(c - arm, c - reach, arm * 2, reach * 2);
      g.fillRect(c - reach, c - arm, reach * 2, arm * 2);
      break;
    }
    case 'poland': {
      // the chequer: red and white squares, each framed in the other colour
      const half = r * 0.92, cell = half;
      for (const [x, y, red] of [[-1, -1, false], [0, -1, true], [-1, 0, true], [0, 0, false]] as const) {
        const x0 = c + x * cell, y0 = c + y * cell;
        g.fillStyle = red ? WHITE : RED;
        g.fillRect(x0, y0, cell, cell);
        g.fillStyle = red ? RED : WHITE;
        g.fillRect(x0 + cell * 0.14, y0 + cell * 0.14, cell * 0.72, cell * 0.72);
      }
      break;
    }
    case 'turkey':
      disc(g, c, r, RED); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, RED);
      break;
    case 'india':
      disc(g, c, r, SAFFRON); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, GREEN);
      break;
    case 'egypt':
      disc(g, c, r, RED); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, BLACK);
      break;
    case 'iran':
      disc(g, c, r, GREEN); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, RED);
      break;
    case 'pakistan':
      disc(g, c, r, GREEN); disc(g, c, r * 0.5, WHITE);
      break;
    case 'argentina':
      disc(g, c, r, PALE); disc(g, c, r * 0.66, WHITE); disc(g, c, r * 0.33, PALE);
      break;
    case 'brazil':
      star(g, c, c + r * 0.06, r);
      g.fillStyle = GOLD; g.fill();
      star(g, c, c + r * 0.06, r * 0.8);
      g.fillStyle = GREEN; g.fill();
      disc(g, c, r * 0.34, WHITE); disc(g, c, r * 0.27, BLUE);
      break;
    case 'mexico':
      polygon(g, c, r, 3, true); g.fillStyle = GREEN; g.fill();
      polygon(g, c, r * 0.62, 3, true); g.fillStyle = WHITE; g.fill();
      polygon(g, c, r * 0.3, 3, true); g.fillStyle = RED; g.fill();
      break;
    case 'indonesia':
      polygon(g, c, r, 5); g.fillStyle = RED; g.fill();
      polygon(g, c, r * 0.6, 5); g.fillStyle = WHITE; g.fill();
      break;
    case 'china':
      bars(g, c, r, size * 0.17, GOLD, GOLD, RED);
      star(g, c, c + r * 0.05, r * 0.62);
      g.lineWidth = size * 0.04; g.strokeStyle = GOLD; g.stroke();
      g.fillStyle = RED; g.fill();
      break;
    case 'north-korea':
      disc(g, c, r, RED); disc(g, c, r * 0.9, BLUE); disc(g, c, r * 0.76, WHITE);
      star(g, c, c + r * 0.05, r * 0.66);
      g.fillStyle = RED; g.fill();
      break;
    case 'south-korea': {
      // three black bars each side, the red and blue taegeuk between them
      g.fillStyle = BLACK;
      for (const k of [-1, 0, 1]) {
        g.fillRect(c - r, c + k * size * 0.07 - size * 0.022, r * 0.4, size * 0.044);
        g.fillRect(c + r * 0.6, c + k * size * 0.07 - size * 0.022, r * 0.4, size * 0.044);
      }
      const t = r * 0.5;
      disc(g, c, t, BLUE);
      g.beginPath();
      g.arc(c, c, t, Math.PI, 0);
      g.arc(c + t / 2, c, t / 2, 0, Math.PI, true);
      g.arc(c - t / 2, c, t / 2, 0, Math.PI);
      g.fillStyle = RED; g.fill();
      break;
    }
    case 'sweden': {
      // three gold crowns on a blue disc, two above and one below
      disc(g, c, r, GOLD); disc(g, c, r * 0.9, BLUE);
      const crown = (x: number, y: number, w: number) => {
        const h = w * 0.7;
        g.beginPath();
        g.moveTo(x - w / 2, y + h / 2);
        g.lineTo(x - w / 2, y - h * 0.1);
        g.lineTo(x - w / 4, y + h * 0.15);
        g.lineTo(x, y - h / 2);
        g.lineTo(x + w / 4, y + h * 0.15);
        g.lineTo(x + w / 2, y - h * 0.1);
        g.lineTo(x + w / 2, y + h / 2);
        g.closePath();
        g.fillStyle = GOLD; g.fill();
      };
      crown(c - r * 0.3, c - r * 0.25, r * 0.48);
      crown(c + r * 0.3, c - r * 0.25, r * 0.48);
      crown(c, c + r * 0.38, r * 0.48);
      break;
    }
  }
}
