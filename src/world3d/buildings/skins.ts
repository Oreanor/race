// Architecture skins (docs/city_architecture_skins_presets.json): the same
// buildings, repainted by the facade shader. Any skin fits any city and can be
// switched at any moment, no tile is rebuilt. Each building takes one wall tone
// and one roof tone from weighted palettes (seeded by the building), plus the
// style's windows, trims and patterns (map/materials farBuildingMaterial).

export const SKINS = ['original', 'modern', 'futuristic', 'victorian', 'mixed', 'southern'] as const;
export type SkinId = (typeof SKINS)[number];
// The southern preset uses old-city openings and flat modern roofs. It
// has no district index and is never rolled as part of the mixed city.
export const SOUTHERN = SKINS.indexOf('southern');
export const COURTYARD_LIMIT = 17;
export function roofSkin(skin: number) { return skin === SOUTHERN ? 1 : skin; }

// Keep the fractional roof colour seed in aStyle.y. The negative range
// marks houses within a confirmed castle, which always use the old city.
export const CASTLE_STYLE = -2;
export const isCastleStyle = (roofRoll: number) => roofRoll < 0;

/** painted styles stored in the facade shader's three palette banks (mixed picks among them) */
export const PAINTED_SKINS = ['modern', 'futuristic', 'victorian'] as const;
export type PaintedSkinId = (typeof PAINTED_SKINS)[number];

export type Skin = {
  /** shader index: 1 modern, 2 futuristic, 3 victorian; mixed uses 4 and resolves per building */
  index: number;
  wall: [string, number][];
  roof: [string, number][];
  secondary: string[];
  glass: string[];
  frame: string[];
  trim: string[];
  accent: string[];
  glow: string[];
  /** share of windows lit at night */
  lit: number;
  /** chance of the style's accent per building, including exposed Victorian brick */
  accentChance: number;
  /** chance of the style's second feature: panel seams / solar roofs / floor bands */
  featureChance: number;
  /** per-building lightness spread of walls and roofs */
  wallRange: number;
  roofRange: number;
};

export const SKIN_DATA: Record<PaintedSkinId, Skin> = {
  modern: {
    index: 1,
    // Warm stucco and pastel panels. Old-city flat roofs share these zinc finishes.
    wall: [['#FFFAF1', 32], ['#FFD39B', 23], ['#C2E5D9', 14], ['#FFA383', 12], ['#9CD4F2', 19]],
    roof: [['#89A8B9', 28], ['#B2C4CA', 27], ['#78AAA9', 18], ['#CBBAA4', 15], ['#7299B6', 12]],
    secondary: ['#506C81', '#C77F62', '#6095AB', '#D69964'],
    glass: ['#6597BF', '#5797B9', '#57799E', '#6A91AD'],
    frame: ['#414D62', '#697891', '#FFFCF6'],
    trim: ['#FFF9F2', '#E3E4ED', '#ACB4C4'],
    accent: ['#AA8061', '#607F8A', '#BEB2A0'],
    glow: ['#F4D7AD', '#E8E7D9'],
    lit: 0.23, accentChance: 0.14, featureChance: 0.42, wallRange: 0.11, roofRange: 0.13,
  },
  futuristic: {
    index: 2,
    // Pearl and silver panels. Keep the brightest cyan on the light strips.
    wall: [['#FCFEFF', 36], ['#D1EBFF', 24], ['#B3D8F3', 16], ['#FFF0D9', 14], ['#BAEAE6', 10]],
    roof: [['#79AFD2', 32], ['#AECFE0', 27], ['#67BBC3', 21], ['#CBDFE6', 12], ['#6194BC', 8]],
    secondary: ['#A8BCC8', '#C2D4DE', '#B4C6D0', '#A8BCC8'],
    glass: ['#397FAE', '#406D96', '#52A6CB', '#328E9F'],
    frame: ['#7A94A4', '#F4FBFC', '#7A94A4'],
    trim: ['#FFFFFF', '#D0E2EC', '#A8BCC8'],
    accent: ['#3CF3FA', '#68D9FF', '#43E6FF', '#6BF8FF'],
    glow: ['#C4F0FF', '#F2FFFC'],
    lit: 0.2, accentChance: 0.42, featureChance: 0.55, wallRange: 0.07, roofRange: 0.10,
  },
  victorian: {
    index: 3,
    // Sandstone and ivory stucco, with white, light blue and coral terraces.
    // Blue slate, weathered copper and warm clay over the brick and stucco.
    wall: [['#F8C295', 25], ['#FFE0C5', 23], ['#FFFBF4', 18], ['#99C8ED', 16], ['#FA957C', 18]],
    roof: [['#789DAF', 30], ['#71B599', 24], ['#C88D70', 18], ['#6994B1', 16], ['#A6B8C0', 12]],
    secondary: ['#C67252', '#A95C49', '#CB8966', '#DC8764'],
    glass: ['#506688', '#5C7C9F', '#505F79', '#6488A9'],
    frame: ['#FCF8ED', '#FFEAD2', '#FFFCF5'],
    trim: ['#FFE7CB', '#FFDBB8', '#FFEFDF'],
    accent: ['#235952', '#953C36', '#2D4D72', '#2D6177'],
    glow: ['#E9BF82', '#FFD8A7'],
    lit: 0.21, accentChance: 0.38, featureChance: 0.45, wallRange: 0.11, roofRange: 0.14,
  },
};
