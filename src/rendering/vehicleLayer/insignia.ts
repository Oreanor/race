/**
 * Aircraft national markings the garage can put on the fighter: the wings above and below and
 * both faces of both fins. Each is drawn on a square canvas, centred, on a clear ground.
 * The countries: the classic red star, the US Air Force, Britain, Germany, France, Japan,
 * Canada, those of the game's languages (Portugal, Russia), Europe's larger air forces and others
 * the world over drawn in plain shapes (not those with a figure in them, a kangaroo or a crest).
 */
export const INSIGNIA = ['red-star', 'usaf', 'raf', 'germany', 'france', 'japan', 'canada', 'portugal', 'russia',
  'italy', 'spain', 'netherlands', 'poland', 'sweden', 'belgium', 'greece', 'finland', 'denmark', 'switzerland', 'ukraine',
  'turkey', 'india', 'china', 'south-korea', 'north-korea', 'indonesia', 'pakistan', 'iran', 'egypt', 'israel', 'brazil', 'argentina', 'mexico'] as const;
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

/** The Star of David: two equilateral triangles, one point up and one down. */
function starOfDavid(g: Ctx, c: number, r: number) {
  polygon(g, c, r, 3); g.fill();
  polygon(g, c, r, 3, true); g.fill();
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
    case 'israel':
      disc(g, c, r, WHITE);
      g.fillStyle = BLUE;
      starOfDavid(g, c, r * 0.74);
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

/**
 * What the army paints on its tanks, by the same country keys: few armies carry their air force's
 * roundel. Germany keeps its cross, Finland and Argentina (by some accounts) their roundels; the US
 * Army has a plain white star, Ukraine a white Cossack cross since 2022, the PLA a red star; the
 * rest a small national flag, its detailed emblems (eagles, crests, spheres) left off. Soviet tanks
 * had a plain red star, mostly in the war and on parade.
 */
const ARMY_ROUNDEL = new Set<InsigniaKey>(['germany', 'finland', 'argentina']);

/** A flag `aspect` wide to its height, filling the square's width, centred; its corner and size. */
function flagBox(size: number, aspect: number) {
  const w = size * 0.94, h = w / aspect;
  return { x: (size - w) / 2, y: (size - h) / 2, w, h };
}
/** Stripes side by side (`across`) or one over another, in parts of the given widths. */
function bands(g: Ctx, size: number, aspect: number, colours: string[], across: boolean, parts?: number[]) {
  const { x, y, w, h } = flagBox(size, aspect);
  const shares = parts ?? colours.map(() => 1);
  const total = shares.reduce((a, b) => a + b, 0);
  let at = 0;
  colours.forEach((colour, k) => {
    g.fillStyle = colour;
    const from = at / total, to = (at += shares[k]) / total;
    if (across) g.fillRect(x + w * from, y, w * (to - from) + 0.5, h);
    else g.fillRect(x, y + h * from, w, h * (to - from) + 0.5);
  });
  // a thin dark edge, so a white field shows on a light hull
  g.lineWidth = size * 0.012; g.strokeStyle = '#0006'; g.strokeRect(x, y, w, h);
  return { x, y, w, h };
}
/** A Nordic cross on a flag box, its upright a third in from the hoist. */
function nordic(g: Ctx, box: { x: number; y: number; w: number; h: number }, colour: string, arm: number) {
  g.fillStyle = colour;
  g.fillRect(box.x, box.y + box.h / 2 - arm / 2, box.w, arm);
  g.fillRect(box.x + box.w * 0.37 - arm / 2, box.y, arm, box.h);
}
function crescent(g: Ctx, cx: number, cy: number, r: number, cut: string, fill: string) {
  g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill();
  g.beginPath(); g.arc(cx + r * 0.25, cy, r * 0.8, 0, Math.PI * 2); g.fillStyle = cut; g.fill();
}

/** Draws the army's marking over the whole square canvas, `size` pixels wide (clear round a flag). */
export function drawArmyInsignia(g: Ctx, key: InsigniaKey, size: number) {
  if (ARMY_ROUNDEL.has(key)) { drawInsignia(g, key, size); return; }
  const c = size / 2, r = size * 0.47;
  g.clearRect(0, 0, size, size);
  g.lineJoin = 'miter';
  switch (key) {
    case 'red-star':
    case 'north-korea':
      star(g, c, c + r * 0.06, r);
      g.lineWidth = size * 0.04; g.strokeStyle = WHITE; g.stroke();
      g.fillStyle = RED; g.fill();
      break;
    case 'china':
      star(g, c, c + r * 0.06, r);
      g.lineWidth = size * 0.06; g.strokeStyle = GOLD; g.stroke();
      g.fillStyle = '#de2910'; g.fill();
      break;
    case 'usaf':
      // white, a thin dark edge as on the flags so it shows on a light hull too
      star(g, c, c + r * 0.06, r);
      g.fillStyle = WHITE; g.fill();
      g.lineWidth = size * 0.012; g.strokeStyle = '#0006'; g.stroke();
      break;
    case 'ukraine':
      crossPattee(g, c, r, r * 0.42, r * 0.16);
      g.fillStyle = WHITE; g.fill();
      g.lineWidth = size * 0.012; g.strokeStyle = '#0006'; g.stroke();
      break;
    case 'raf': {
      const b = bands(g, size, 2, [BLUE], false);
      g.save(); g.beginPath(); g.rect(b.x, b.y, b.w, b.h); g.clip();
      const diagonal = (width: number, colour: string) => {
        g.lineWidth = width; g.strokeStyle = colour; g.beginPath();
        g.moveTo(b.x, b.y); g.lineTo(b.x + b.w, b.y + b.h); g.moveTo(b.x + b.w, b.y); g.lineTo(b.x, b.y + b.h); g.stroke();
      };
      diagonal(b.h * 0.2, WHITE); diagonal(b.h * 0.07, RED);
      g.fillStyle = WHITE;
      g.fillRect(b.x, b.y + b.h * 0.33, b.w, b.h * 0.34); g.fillRect(b.x + b.w / 2 - b.h * 0.17, b.y, b.h * 0.34, b.h);
      g.fillStyle = RED;
      g.fillRect(b.x, b.y + b.h * 0.4, b.w, b.h * 0.2); g.fillRect(b.x + b.w / 2 - b.h * 0.1, b.y, b.h * 0.2, b.h);
      g.restore();
      break;
    }
    case 'france': bands(g, size, 1.5, ['#002654', WHITE, '#ed2939'], true); break;
    case 'italy': bands(g, size, 1.5, ['#009246', WHITE, '#ce2b37'], true); break;
    case 'belgium': bands(g, size, 1.5, [BLACK, '#fdda24', '#ef3340'], true); break;
    case 'mexico': bands(g, size, 1.75, ['#006847', WHITE, '#ce1126'], true); break;
    case 'russia': bands(g, size, 1.5, [WHITE, '#0039a6', '#d52b1e'], false); break;
    case 'netherlands': bands(g, size, 1.5, ['#ae1c28', WHITE, '#21468b'], false); break;
    case 'spain': bands(g, size, 1.5, ['#aa151b', '#f1bf00', '#aa151b'], false, [1, 2, 1]); break;
    case 'poland': bands(g, size, 1.6, [WHITE, '#dc143c'], false); break;
    case 'indonesia': bands(g, size, 1.5, ['#ff0000', WHITE], false); break;
    case 'iran': bands(g, size, 1.75, ['#239f40', WHITE, '#da0000'], false); break;
    case 'egypt': bands(g, size, 1.5, ['#ce1126', WHITE, BLACK], false); break;
    case 'israel': {
      // the flag: two blue stripes and the Star of David, as on the tanks
      const b = bands(g, size, 11 / 8, [WHITE], false);
      const stripe = b.h * 15 / 160, inset = b.h * 25 / 160;
      g.fillStyle = BLUE;
      g.fillRect(b.x, b.y + inset, b.w, stripe);
      g.fillRect(b.x, b.y + b.h - inset - stripe, b.w, stripe);
      starOfDavid(g, c, b.h * 0.22);
      break;
    }
    case 'portugal': bands(g, size, 1.5, ['#006600', '#ff0000'], true, [2, 3]); break;
    case 'india': {
      const b = bands(g, size, 1.5, [SAFFRON, WHITE, '#138808'], false);
      g.beginPath(); g.arc(c, c, b.h * 0.13, 0, Math.PI * 2);
      g.lineWidth = size * 0.018; g.strokeStyle = '#06038d'; g.stroke();
      break;
    }
    case 'canada': {
      const b = bands(g, size, 2, ['#d80621', WHITE, '#d80621'], true, [1, 2, 1]);
      leaf(g, c, b.h * 0.42);
      g.fillStyle = '#d80621'; g.fill();
      break;
    }
    case 'japan': {
      const b = bands(g, size, 1.5, [WHITE], false);
      disc(g, c, b.h * 0.3, '#bc002d');
      break;
    }
    case 'south-korea': {
      const b = bands(g, size, 1.5, [WHITE], false);
      const R = b.h * 0.25;
      g.beginPath(); g.arc(c, c, R, Math.PI, 0); g.fillStyle = '#cd2e3a'; g.fill();
      g.beginPath(); g.arc(c, c, R, 0, Math.PI); g.fillStyle = '#0047a0'; g.fill();
      g.beginPath(); g.arc(c - R / 2, c, R / 2, 0, Math.PI * 2); g.fillStyle = '#cd2e3a'; g.fill();
      g.beginPath(); g.arc(c + R / 2, c, R / 2, 0, Math.PI * 2); g.fillStyle = '#0047a0'; g.fill();
      break;
    }
    case 'sweden': nordic(g, bands(g, size, 1.6, ['#006aa7'], false), '#fecc00', size * 0.094); break;
    case 'denmark': nordic(g, bands(g, size, 1.32, ['#c8102e'], false), WHITE, size * 0.1); break;
    case 'switzerland': drawInsignia(g, key, size); break;
    case 'greece': {
      const b = bands(g, size, 1.5, Array.from({ length: 9 }, (_, k) => k % 2 ? WHITE : '#0d5eaf'), false);
      const s = b.h * 5 / 9;
      g.fillStyle = '#0d5eaf'; g.fillRect(b.x, b.y, s, s);
      g.fillStyle = WHITE;
      g.fillRect(b.x, b.y + s * 0.4, s, s * 0.2); g.fillRect(b.x + s * 0.4, b.y, s * 0.2, s);
      break;
    }
    case 'turkey': {
      const b = bands(g, size, 1.5, ['#e30a17'], false);
      crescent(g, b.x + b.w * 0.36, c, b.h * 0.25, '#e30a17', WHITE);
      star(g, b.x + b.w * 0.55, c, b.h * 0.12); g.fillStyle = WHITE; g.fill();
      break;
    }
    case 'pakistan': {
      const b = bands(g, size, 1.5, [WHITE, '#01411c'], true, [1, 3]);
      const mid = b.x + b.w * 0.625;
      crescent(g, mid - b.h * 0.04, c + b.h * 0.04, b.h * 0.3, '#01411c', WHITE);
      star(g, mid + b.h * 0.14, c - b.h * 0.14, b.h * 0.1); g.fillStyle = WHITE; g.fill();
      break;
    }
    case 'brazil': {
      const b = bands(g, size, 1.43, ['#009c3b'], false);
      g.beginPath();
      g.moveTo(c, b.y + b.h * 0.08); g.lineTo(b.x + b.w - b.w * 0.06, c); g.lineTo(c, b.y + b.h * 0.92); g.lineTo(b.x + b.w * 0.06, c);
      g.closePath(); g.fillStyle = '#ffdf00'; g.fill();
      disc(g, c, b.h * 0.25, '#002776');
      break;
    }
    case 'germany': case 'finland': case 'argentina': break;
  }
}

