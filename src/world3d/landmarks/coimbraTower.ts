import { MeshKit, v3 } from './meshKit.ts';

// Torre da Universidade, Pátio das Escolas. The shaft, open bell chamber and
// four dials are separate tiers. Heights in metres above the courtyard.
export const COIMBRA_PALETTE: Record<string, string> = {
  stone: '#e1d2bc',
  trim: '#f5ead6',
  shade: '#927960',
  iron: '#232e35',
  bronze: '#47635b',
  enamel: '#fffaf0',
};

type Detail = 0 | 1 | 2;
const PI = Math.PI;

/** Work left to right on each elevation, with depth measured out from the tower axis. */
function elevation(kit: MeshKit, nx: number, nz: number) {
  const out = v3(nx, 0, nz);
  const at = (u: number, y: number, d: number) => v3(nz * u + nx * d, y, nz * d - nx * u);
  const block = (u: number, y0: number, y1: number, d: number, width: number, depth: number) => {
    const p = at(u, y0, d);
    kit.box(p.x, p.z, y0, y1, (nx ? depth : width) / 2, (nx ? width : depth) / 2);
  };
  const panel = (half: number, y0: number, y1: number, d: number) =>
    kit.quad(at(-half, y0, d), at(half, y0, d), at(half, y1, d), at(-half, y1, d), out);
  const arc = (y: number, r: number, d: number, n: number, angle = PI) =>
    Array.from({ length: n + 1 }, (_, i) => at(r * Math.cos(angle * i / n), y + r * Math.sin(angle * i / n), d));
  return { kit, out, at, block, panel, arc };
}
type Face = ReturnType<typeof elevation>;

function shaft({ kit, out, block, panel, arc }: Face, detail: Detail) {
  if (detail === 0) {
    kit.material = 'trim';
    for (const sign of [-1, 1]) block(sign * 2.48, 4.2, 20.25, 2.8, 0.44, 0.22);
    kit.material = 'shade';
    panel(0.4, 2.35, 3.35, 2.98);
    kit.material = 'iron';
    panel(0.28, 2.45, 3.25, 3);
  }
  // The two half-round lights face one another across three narrow windows.
  for (const [y, sign] of [[5.55, 1], [19, -1]]) {
    if (detail === 0) {
      kit.material = 'shade';
      kit.fan(arc(y, 1.05, 2.82, 12, sign * PI), out);
      kit.material = 'trim';
      kit.fan(arc(y, 0.97, 2.84, 12, sign * PI), out);
      block(0, y - 0.1, y + 0.1, 2.86, 2.2, 0.24);
    }
    kit.material = 'iron';
    kit.fan(arc(y, 0.74, 2.86, 8, sign * PI), out);
  }
  for (const y of [9.05, 12.25, 15.45]) {
    if (detail === 0) {
      kit.material = 'trim';
      block(0, y - 0.94, y + 0.94, 2.81, 1.14, 0.14);
      block(0, y - 1, y - 0.86, 2.88, 1.32, 0.3);
      kit.material = 'shade';
      panel(0.46, y - 0.83, y + 0.83, 2.9);
    }
    kit.material = 'iron';
    panel(0.36, y - 0.75, y + 0.75, detail === 0 ? 2.92 : 2.84);
  }
}

function bell({ kit, block, at }: Face, detail: Detail) {
  kit.material = 'iron';
  block(0, 25.84, 26.08, 1.78, 2.1, 0.32);
  block(0, 25.52, 25.86, 1.78, 0.24, 0.24);
  if (detail === 0) block(0, 24.05, 24.4, 1.78, 0.19, 0.19);
  kit.material = 'bronze';
  const ring = (y: number, r: number) => {
    const n = detail === 0 ? 12 : 8;
    return Array.from({ length: n }, (_, i) => at(r * Math.cos(2 * PI * i / n), y, 1.78 + r * Math.sin(2 * PI * i / n)));
  };
  const rim = ring(24.35, 0.72), waist = ring(24.77, 0.46), crown = ring(25.44, 0.35);
  if (detail === 0) kit.loft(ring(24.23, 0.72), rim, [true, false]);
  kit.loft(rim, waist, [detail !== 0, false]);
  kit.loft(waist, crown);
  kit.loft(crown, ring(25.6, 0.19), [false, true]);
}

function belfry(face: Face, detail: Detail) {
  const { kit, out, at, block, arc, panel } = face;
  const spring = 26.1, radius = 0.96;
  if (detail === 2) {
    kit.material = 'iron';
    panel(radius, 23.6, spring, 2.64);
    kit.fan(arc(spring, radius, 2.64, 6), out);
    return;
  }
  // The four corner piers leave a cross of daylight under the arches.
  for (const sign of [-1, 1]) {
    const u = sign * radius, corner = sign * 2.58;
    kit.material = 'stone';
    kit.quad(at(u, 23.6, 2.58), at(corner, 23.6, 2.58), at(corner, 28.1, 2.58), at(u, 28.1, 2.58), out);
    kit.material = 'shade';
    kit.quad(at(u, 23.6, radius), at(u, 23.6, 2.58), at(u, 28.1, 2.58), at(u, 28.1, radius), at(-sign, 0, 0));
  }
  const n = detail === 0 ? 12 : 6;
  const front = arc(spring, radius, 2.58, n), back = arc(spring, radius, 1.6, n);
  const moulding = arc(spring, 1.21, 2.69, n), lip = arc(spring, radius, 2.69, n);
  for (let i = 0; i < n; i++) {
    const a = front[i], b = front[i + 1], c = back[i], d = back[i + 1];
    kit.material = 'stone';
    kit.quad(a, b, b.clone().setY(28.1), a.clone().setY(28.1), out);
    kit.material = 'shade';
    kit.quad(c, d, d.clone().setY(28.1), c.clone().setY(28.1), out.clone().negate());
    kit.quad(lip[i], lip[i + 1], d, c, at(0, spring, 2.69).sub(lip[i]));
    kit.material = 'trim';
    kit.quad(lip[i], lip[i + 1], moulding[i + 1], moulding[i], out);
    kit.quad(moulding[i], moulding[i + 1], moulding[i + 1].clone().addScaledVector(out, -0.11),
      moulding[i].clone().addScaledVector(out, -0.11), moulding[i].clone().sub(at(0, spring, 2.69)));
  }
  for (const sign of [-1, 1]) {
    block(sign * 1.085, 23.6, spring, 2.6, 0.25, 0.18);
    block(sign * 2.19, 23.6, 28.1, 2.61, 0.58, 0.26);
    if (detail === 0) {
      block(sign * 2.19, 23.6, 23.94, 2.66, 0.78, 0.36);
      block(sign * 2.19, 27.68, 28.1, 2.66, 0.78, 0.36);
      block(sign * 1.09, 26, 26.16, 2.67, 0.41, 0.25);
    }
  }
  if (detail === 0) block(0, 26.99, 27.54, 2.68, 0.34, 0.24);
  bell(face, detail);
}

function clock({ kit, out, at, arc, block }: Face, detail: Detail) {
  const y = 31.37, n = [32, 20, 12][detail];
  const disc = (r: number, d: number) => arc(y, r, d, n, 2 * PI).slice(0, n);
  const rim = disc(1.25, 2.56), face = disc(1.08, 2.62);
  if (detail === 0) {
    kit.material = 'trim';
    kit.loft(disc(1.41, 2.42), rim);
    for (const sign of [-1, 1]) {
      block(sign * 2.08, 29.87, 32.88, 2.44, 0.43, 0.22);
      block(sign * 2.08, 32.48, 32.88, 2.48, 0.62, 0.32);
    }
  }
  kit.material = 'iron';
  kit.loft(detail === 0 ? rim : disc(1.25, 2.42), face);
  kit.material = 'enamel';
  kit.fan(face, out);
  if (detail === 2) return;

  // A fixed reading on all four faces, including when a tile is reloaded.
  kit.material = 'iron';
  const mark = (angle: number, from: number, to: number, width: number) => {
    const c = Math.cos(angle), s = Math.sin(angle);
    const p = (r: number, w: number) => at(s * r + c * w, y + c * r - s * w, 2.64);
    kit.quad(p(from, -width), p(from, width), p(to, width), p(to, -width), out);
  };
  if (detail === 0) {
    for (let i = 0; i < 12; i++) mark(i * PI / 6, i % 3 ? 0.84 : 0.76, 1, i % 3 ? 0.04 : 0.065);
  }
  mark(-0.95, -0.11, 0.58, 0.07);
  mark(PI / 3, -0.11, 0.82, 0.05);
}

function gallery({ kit, block, at, out }: Face, detail: Detail) {
  kit.material = 'iron';
  block(0, 33.91, 34, 2.48, 5.06, 0.1);
  const bays = detail === 0 ? 8 : 4;
  for (let i = 0; i < bays; i++) {
    const u = -2.48 + i * 4.96 / bays;
    block(u, 33.2, 33.93, 2.48, 0.08, 0.08);
    if (detail === 0) {
      for (const s of [-1, 1]) kit.beam(at(u, 33.57 + s * 0.35, 2.48), at(u + 0.62, 33.57 - s * 0.35, 2.48), 0.04, 0.04, out);
    }
  }
}

export function buildCoimbraTower(detail: Detail) {
  const kit = new MeshKit();
  const tier = (material: string, bottom: number, top: number, half: number) => {
    kit.material = material;
    kit.box(0, 0, bottom, top, half, half);
  };
  // A sloping course and a thin projecting lip cast a line of shade below each cornice.
  const cornice = (y: number, base: number, overhang: number) => {
    if (detail === 2) return tier('trim', y - 0.55, y, overhang);
    tier('shade', y - 0.55, y - 0.43, base);
    kit.material = 'trim';
    kit.lathe([[base * Math.SQRT2, y - 0.43], [overhang * Math.SQRT2, y - 0.2],
      [overhang * Math.SQRT2, y]], 4, PI / 4);
  };
  tier('stone', -3, 4, 2.96);
  if (detail !== 2) tier('shade', 0.34, 0.56, 3.02);
  tier('trim', 4, 4.38, 3.09);
  tier('stone', 4.38, 20.25, 2.8);
  tier('trim', 20.25, 20.44, 3.02);
  tier('stone', 20.44, 20.75, 2.92);
  cornice(21.3, 3, 3.3);
  tier('stone', 21.3, 23.05, 2.61);
  cornice(23.6, 2.71, 2.97);
  if (detail === 2) tier('stone', 23.6, 28.1, 2.58);
  cornice(28.65, 2.83, 3.04);
  tier('stone', 28.65, 29.32, 2.7);
  cornice(29.87, 2.77, 2.94);
  tier('stone', 29.87, 32.88, 2.42);
  tier('trim', 32.88, 33.2, 2.74);

  for (const [nx, nz] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    const face = elevation(kit, nx, nz);
    shaft(face, detail);
    belfry(face, detail);
    clock(face, detail);
    if (detail !== 2) gallery(face, detail);
  }
  kit.material = 'iron';
  for (const x of [-2.26, 0, 2.26]) kit.box(x, 0, 33.2, x === 0 ? 39 : 38, 0.046, 0.046);
  return kit.finish();
}
