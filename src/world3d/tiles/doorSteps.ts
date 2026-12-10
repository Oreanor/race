import { OPENINGS } from '../map/buildingOpenings.ts';

/**
 * The step under a front door: which columns of a wall's window grid get one, the same way the
 * facade shader (facadeMaterial.ts: doorKind / doorColumn) puts its doors there, per skin.
 */

/** How far the step stands over the ground line at the wall (m); the door picture starts on it. */
export const STEP_RISE = 0.17;
/** How far it stands out from the wall (m). */
export const STEP_DEPTH = 0.42;
/** How deep it goes under the ground line (m): the terrain cuts it where it rises. */
export const STEP_SINK = 0.9;
/** Its width past the door's on each side (m). */
export const STEP_MARGIN = 0.12;
/**
 * A step vertex carries aWin = (0, STEP_ROWS, skin mask, 0): no window grid, and the skins
 * (bit 0–3 original, modern, futuristic, victorian; bit 4 mixed) under which it is there.
 */
export const STEP_ROWS = -1;
/** Doors of different skins in one column whose widths differ by up to this (m) share one step. */
const STEP_SHARE = 0.6;

const fract = (v: number) => v - Math.floor(v);

/** The shader's seeded(vec3, salt). */
export function seeded3(cx: number, cy: number, cz: number, salt: number) {
  let px = fract(cx * 0.1031), py = fract(cy * 0.1030), pz = fract(cz * 0.0973);
  const d = px * (py + 33.33) + py * (px + 33.33) + pz * (pz + 33.33);
  px += d; py += d; pz += d;
  const s = salt * 0.1013;
  const qx = fract((px + py) * pz + s), qy = fract((px + px) * py + s), qz = fract((py + px) * px + s);
  return fract((qx + qy) * qz);
}

const opening = (id: string) => {
  const k = OPENINGS.findIndex((o) => o.id === id);
  return { k, aspect: OPENINGS[k].aspect };
};
const DOOR = {
  wood: opening('DOOR_WOOD'), portal: opening('DOOR_PORTAL'), glass: opening('DOOR_GLASS'), steel: opening('DOOR_STEEL'),
  plank: opening('DOOR_PLANK'), double: opening('DOOR_DOUBLE'), vic: opening('DOOR_VIC'),
};
type Door = (typeof DOOR)[keyof typeof DOOR];

export type StepWall = {
  /** the wall's colour (bytes) and normal (as the vertex stores it, ±127) */
  rgb: [number, number, number];
  nx: number; nz: number;
  /** aStyle: district roll, district roof roll, building height */
  style: [number, number, number];
  /** the stretch's grid: columns, column width and storey height (m), pane height (m) */
  cols: number; colW: number; rowStep: number; paneH: number;
  /** the ground under the stretch in rows from the grid's foot: at u0, and its change per column */
  foot0: number; u0: number; u1: number; slope: number;
};

export type Step = { col: number; width: number; mask: number };

/** The shader's resolveMixedSkin. */
function mixedSkin(c: [number, number, number], style: [number, number, number]) {
  const d = style[0];
  const district = d < 0.24 ? 0 : d < 0.49 ? 1 : d < 0.72 ? 2 : 3;
  const floors = Math.max(1, Math.floor(style[2] / 3.2 + 0.5));
  const high = floors >= 9 || style[2] >= 30, low = floors <= 2 && !high;
  const stick = seeded3(c[0], c[1], c[2], 44.1), pick = seeded3(c[0], c[1], c[2], 48.7);
  if (high) {
    if (stick < 0.84) return district === 1 || district === 2 ? district : pick < 0.55 ? 1 : 2;
    return pick < 0.5 ? 0 : 3;
  }
  if (low) {
    if (stick < 0.8 && district !== 2) return district;
    return pick < 0.34 ? 0 : pick < 0.67 ? 1 : 3;
  }
  return stick >= 0.78 ? Math.floor(pick * 3.999) : district;
}

/** The front doors on a stretch of wall under each skin and the step each one gets. */
export function doorSteps(w: StepWall): Step[] {
  // an airport's buildings are futuristic under every skin: revolving doors, no steps
  // (buildTile AIRPORT_STYLE, not imported: buildTile imports this module)
  if (w.cols < 3 || w.cols * w.colW < 6 || w.style[1] >= 2) return [];
  const c: [number, number, number] = [w.rgb[0] / 255, w.rgb[1] / 255, w.rgb[2] / 255];
  // the shader's vNormal: the stored normal, normalised (the tile's scale is the same in x and z)
  const nl = Math.hypot(w.nx, w.nz) || 1;
  const nc: [number, number, number] = [c[0] + w.nx / nl * 0.37, c[1], c[2] + w.nz / nl * 0.37];
  const hf = seeded3(nc[0], nc[1], nc[2], 8.1), hg = seeded3(nc[0], nc[1], nc[2], 9.7);
  const hk = seeded3(c[0], c[1], c[2], 23.3);
  const tall = w.style[2];
  const middle = Math.floor(w.cols * 0.5);
  const kind = (col: number, style: number): Door | null => {
    if (style === 3) return (col + Math.floor(seeded3(c[0], c[1], c[2], 0) * 7)) % 12 === 0 ? (hk < 0.75 ? DOOR.vic : DOOR.double) : null;
    // futuristic: a revolving door, no step
    if (style === 2) return null;
    // a garage door at one end
    if (col === 0 && hg < 0.07 && tall < 14) return null;
    if (hf > 0.2 || col !== middle) return null;
    if (style === 0) {
      if (tall < 8) return hk < 0.6 ? DOOR.plank : DOOR.wood;
      return hk < 0.4 ? DOOR.double : hk < 0.8 ? DOOR.wood : hk < 0.9 ? DOOR.plank : DOOR.portal;
    }
    const r = seeded3(c[0], c[1], c[2], 51.7);
    const modType = r < 0.4 ? 0 : r < 0.6 ? 1 : r < 0.75 ? 2 : r < 0.9 ? 3 : 4;
    return modType === 2 && hk < 0.4 ? DOOR.steel : DOOR.glass;
  };
  const mixed = mixedSkin(c, w.style);
  const lo = Math.min(w.u0, w.u1), hi = Math.max(w.u0, w.u1);
  const steps: Step[] = [];
  for (let col = 0; col < w.cols; col++) {
    // the door is drawn only where the wall's quad has its column
    if (col + 0.5 < lo || col + 0.5 > hi) continue;
    const g = w.foot0 + (col + 0.5 - w.u0) * w.slope;
    const room = (1 - g) * w.rowStep + (w.rowStep - w.paneH) * 0.5 - 0.3;
    if (g * w.rowStep < -2.2) continue;
    for (const style of [0, 1, 3, 4]) {
      const k = kind(col, style === 4 ? mixed : style);
      if (!k) continue;
      const want = k === DOOR.portal ? 3 : k === DOOR.vic ? 2.9 : k === DOOR.double ? 2.8 : 2.5;
      // as doorColumn: no door where it would not fit under the first floor's windows
      if (Math.min(room, want) < 1.9) continue;
      // as doorPicture, the door standing on the step
      const wide = Math.min(Math.min(room - STEP_RISE, want) * k.aspect, w.colW * 0.92);
      const width = Math.round((wide + STEP_MARGIN * 2) * 100) / 100;
      // one step under the doors of several skins in a column where their widths are close
      const same = steps.find((s) => s.col === col && Math.abs(s.width - width) <= STEP_SHARE);
      if (same) { same.mask |= 1 << style; same.width = Math.max(same.width, width); }
      else steps.push({ col, width, mask: 1 << style });
    }
  }
  return steps;
}
