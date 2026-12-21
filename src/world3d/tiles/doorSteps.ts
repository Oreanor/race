import { OPENINGS } from '../map/buildingOpenings.ts';
import { HIGH_RISE_HEIGHT } from '../../game/buildings/BuildingStyles.ts';
import { isCastleStyle } from '../buildings/skins.ts';

/**
 * The step under a front door: which columns of a wall's window grid get one, the same way the
 * facade shader (facadeMaterial.ts: doorKind / doorColumn) puts its doors there, per skin.
 */

/** How far the step stands over the ground line at the wall (m); the door picture starts on it. */
export const STEP_RISE = 0.17;
/** Leave the belt course and the balcony slab above the door clear. */
export const DOOR_HEADROOM = 0.2;
/** A confirmed public entry, regardless of board position. Bit above the
 * glass index and two 6-bit clearances in aFacade.z. */
export const SIGNED_ENTRY = 1 << 14;
/** floor(aFacade.z / OPENING_PLAN) selects the opening layout. Positive
 * plans describe balconies or displays. A negative plan gives the number
 * of lower rows hidden by a roof, with no entry or balcony stack. */
export const OPENING_PLAN = SIGNED_ENTRY * 2;
// All display walls share the shopfront frame. Only fronts have an entrance.
export const DISPLAY = { side: 128, officeSide: 129, front: 130, officeFront: 131, workshop: 132 } as const;
export type Display = keyof typeof DISPLAY;
export const GARAGE_PITCH = 3;
/** A downhill room needs three narrow bays unless the windows come in pairs. */
export const WIDE_BAY = 3;
export const CITY_RHYTHM = { all: 0, everyOther: 1, skipThird: 2, skipFourth: 3 } as const;

/** The floor layout and the glass picker must agree on paired windows. */
export function cityRhythm(stucco: boolean, roll: number, cols: number, width: number) {
  if (cols < 3) return CITY_RHYTHM.all;
  const rhythm = stucco ? (1 + Math.floor(roll * 2.999)) as 1 | 2 | 3
    : roll < .45 ? CITY_RHYTHM.all : roll < .65 ? CITY_RHYTHM.everyOther : roll < .85 ? CITY_RHYTHM.skipThird : CITY_RHYTHM.skipFourth;
  return rhythm === CITY_RHYTHM.everyOther && width > 2.6
    ? stucco ? CITY_RHYTHM.skipFourth : CITY_RHYTHM.all
    : rhythm;
}

export function basementBays(cols: number, width: number, pair: boolean) {
  return Math.min(width >= WIDE_BAY || pair ? 2 : 3, cols);
}
/** The low byte of windowStart encodes the square root of the clearance
 * in storeys. Small pavement changes need much finer steps than cliffs. */
export const HUMP_STEPS = 40;
export function encodeClearance(rows: number) {
  return Math.min(254, Math.ceil(Math.sqrt(Math.max(0, rows)) * HUMP_STEPS));
}
export const SIGN_HEIGHT = .5;
export const SIGN_GAP = .16;
export const SIGN_HEADROOM = DOOR_HEADROOM + SIGN_HEIGHT + SIGN_GAP;
export const SHOP_DOOR_HEIGHT = 2.5;
export function doorRoom(groundRow: number, rowStep: number, garage = false, signed = false) {
  return (1 - groundRow) * rowStep - (signed ? SIGN_HEADROOM : DOOR_HEADROOM) - (garage ? 0 : STEP_RISE);
}
/** How far it stands out from the wall (m). */
export const STEP_DEPTH = 0.42;
/** One extra sample at the entrance, in sixteenths of a metre relative
 * to the line between the corners. The low byte still holds the clearance
 * for the whole wall. Both values travel in one signed vertex attribute. */
export const GRADE_SCALE = 16;
export function gradeOffset(delta: number) {
  return Math.min(127, Math.max(-128, Math.round(delta * GRADE_SCALE)));
}

/** Lift the threshold to clear the uphill corner, subject to door
 * headroom and the rise at the middle of the approach. */
export function stepGrade(grade: number, high: number, line: number, room: number, approach: number) {
  const needed = Math.ceil((high + .01 - STEP_RISE - line) * GRADE_SCALE);
  const available = Math.floor((room - 1.91) * GRADE_SCALE);
  const limit = Math.floor((approach + .33 - STEP_RISE - line) * GRADE_SCALE);
  return Math.max(grade, Math.min(127, needed, grade + available, limit));
}

/** Piecewise linear pavement through both ends and the centre doorway. */
export function pavementBend(cols: number, along: number, bend: number) {
  if (!bend) return 0;
  const middle = Math.floor(cols / 2) + .5;
  return bend * Math.max(0, Math.min(along / middle, (cols - along) / (cols - middle)));
}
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
  /** aStyle: resolved mixed style, roof roll, building height */
  style: [number, number, number];
  /** the stretch's grid: columns, column width and storey height (m) */
  cols: number; colW: number; rowStep: number;
  /** the ground under the stretch in rows from the grid's foot: at u0, and its change per column */
  foot0: number; u0: number; u1: number; slope: number;
  /** Ground deviation under the middle door, in rows. */
  bend?: number;
  signed?: boolean;
  /** One public entry, with a separate roll-up bay only at a workshop. */
  display?: Display;
  /** Keep the vehicle approach open even though this bay has no step. */
  garage?: () => void;
};

export type Step = { col: number; width: number; mask: number };

/** The front doors on a stretch of wall under each skin and the step each one gets. */
export function doorSteps(w: StepWall): Step[] {
  // an airport's buildings are futuristic under every skin: revolving doors, no steps
  // (buildTile AIRPORT_STYLE, not imported: buildTile imports this module)
  const publicFront = w.signed || w.display && DISPLAY[w.display] >= DISPLAY.front;
  if (w.style[1] >= 2 || (publicFront ? w.cols < 2 : w.cols < 3 || w.cols * w.colW < 6)) return [];
  const c: [number, number, number] = [w.rgb[0] / 255, w.rgb[1] / 255, w.rgb[2] / 255];
  // the shader's vNormal: the stored normal, normalised (the tile's scale is the same in x and z)
  const nl = Math.hypot(w.nx, w.nz) || 1;
  const nc: [number, number, number] = [c[0] + w.nx / nl * 0.37, c[1], c[2] + w.nz / nl * 0.37];
  const oldTown = isCastleStyle(w.style[1]);
  const hf = seeded3(nc[0], nc[1], nc[2], 8.1), hg = oldTown ? 1 : seeded3(nc[0], nc[1], nc[2], 9.7);
  const hk = seeded3(c[0], c[1], c[2], 23.3);
  const tall = w.style[2];
  if (w.colW >= GARAGE_PITCH && w.u0 <= .5 && w.u1 > .5 &&
      (w.display === 'workshop' || (!w.signed && !w.display && hg < .07 && tall < 14))) w.garage?.();
  const middle = Math.floor(w.cols * 0.5);
  const kind = (col: number, style: number): Door | null => {
    if (w.signed || w.display) return publicFront && col === middle && style !== 2 ? DOOR.glass : null;
    if (style === 3) return hf < 0.48 && (col - middle) % 12 === 0 ? (hk < 0.75 ? DOOR.vic : DOOR.double) : null;
    // futuristic: a flush lobby, no step
    if (style === 2) return null;
    // a garage door at one end
    if (col === 0 && w.colW >= GARAGE_PITCH && hg < 0.07 && tall < 14) return null;
    if (hf > 0.38 || col !== middle) return null;
    if (style === 0) {
      if (tall >= HIGH_RISE_HEIGHT) return DOOR.glass;
      if (tall < 8) return hk < 0.6 ? DOOR.plank : DOOR.wood;
      return hk < 0.26 ? DOOR.double : hk < 0.55 ? DOOR.wood : hk < 0.64 ? DOOR.plank : DOOR.portal;
    }
    const r = seeded3(c[0], c[1], c[2], 51.7);
    const modType = r < 0.4 ? 0 : r < 0.6 ? 1 : r < 0.75 ? 2 : r < 0.9 ? 3 : 4;
    return modType === 2 && hk < 0.4 ? DOOR.steel : DOOR.glass;
  };
  const mixed = w.style[0];
  const lo = Math.min(w.u0, w.u1), hi = Math.max(w.u0, w.u1);
  const steps: Step[] = [];
  for (let col = 0; col < w.cols; col++) {
    // A cut through the centre of a door leaves just one owner for its step.
    if (col + 0.5 < lo - 1e-6 || col + 0.5 >= hi - 1e-6) continue;
    const g = w.foot0 + (col + 0.5 - w.u0) * w.slope + pavementBend(w.cols, col + .5, w.bend ?? 0);
    const room = doorRoom(g, w.rowStep, false, w.signed && col === middle);
    if (g * w.rowStep < -2.2 || room < 1.9) continue;
    for (const style of oldTown ? [0] : [0, 1, 3, 4]) {
      const k = kind(col, style === 4 ? mixed : style);
      if (!k) continue;
      const want = k === DOOR.portal ? 3 : k === DOOR.vic ? 2.9 : k === DOOR.double ? 2.8 : SHOP_DOOR_HEIGHT;
      // as doorPicture, the door standing on the step
      const wide = Math.min(Math.min(room, want) * k.aspect, w.colW * 0.92);
      const width = Math.round((wide + STEP_MARGIN * 2) * 100) / 100;
      // one step under the doors of several skins in a column where their widths are close
      const same = steps.find((s) => s.col === col && Math.abs(s.width - width) <= STEP_SHARE);
      if (same) { same.mask |= 1 << style; same.width = Math.max(same.width, width); }
      else steps.push({ col, width, mask: oldTown ? 31 : 1 << style });
    }
  }
  return steps;
}
