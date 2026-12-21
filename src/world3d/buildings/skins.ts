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
    // Warm white, limestone and pale panels with occasional apricot and sky blue.
    wall: [['#FFFAF1', 30], ['#FFD3A2', 23], ['#EAF1FF', 18], ['#F99877', 12], ['#92C6F1', 17]],
    roof: [['#72747E', 28], ['#81828C', 27], ['#696B75', 18], ['#908F95', 15], ['#757B8B', 12]],
    secondary: ['#4B596E', '#BB765F', '#6284A7', '#CD8766'],
    glass: ['#6597BF', '#5797B9', '#57799E', '#6A91AD'],
    frame: ['#414D62', '#697891', '#FFFCF6'],
    trim: ['#FFF9F2', '#E3E4ED', '#ACB4C4'],
    accent: ['#AA8061', '#607F8A', '#BEB2A0'],
    glow: ['#F4D7AD', '#E8E7D9'],
    lit: 0.23, accentChance: 0.14, featureChance: 0.42, wallRange: 0.09, roofRange: 0.07,
  },
  futuristic: {
    index: 2,
    // Pearl and silver panels. Keep the brightest cyan on the light strips.
    wall: [['#FFFEFF', 36], ['#F5F5FF', 24], ['#DAE6FF', 16], ['#FFF1E3', 14], ['#C6D9F3', 10]],
    roof: [['#74798A', 32], ['#85899A', 27], ['#777D8E', 21], ['#9397A7', 12], ['#6C7281', 8]],
    secondary: ['#A8BCC8', '#C2D4DE', '#B4C6D0', '#A8BCC8'],
    glass: ['#437FA8', '#487699', '#529BC1', '#418BB2'],
    frame: ['#7A94A4', '#F4FBFC', '#7A94A4'],
    trim: ['#FFFFFF', '#D0E2EC', '#A8BCC8'],
    accent: ['#3CF3FA', '#68D9FF', '#43E6FF', '#6BF8FF'],
    glow: ['#C4F0FF', '#F2FFFC'],
    lit: 0.2, accentChance: 0.42, featureChance: 0.55, wallRange: 0.04, roofRange: 0.04,
  },
  victorian: {
    index: 3,
    // Sandstone and ivory stucco, with white, light blue and coral terraces.
    // The slate has a slight violet cast, even in the cool light of the sky.
    wall: [['#F8C295', 25], ['#FFE0C5', 23], ['#FFFBF4', 18], ['#99C8ED', 16], ['#FA957C', 18]],
    roof: [['#605F68', 30], ['#6A6A72', 24], ['#66636C', 18], ['#5B5B62', 16], ['#777680', 12]],
    secondary: ['#B86651', '#A35748', '#BD6D57', '#D47F62'],
    glass: ['#506688', '#5C7C9F', '#505F79', '#6488A9'],
    frame: ['#FCF8ED', '#FFEAD2', '#FFFCF5'],
    trim: ['#FFE7CB', '#FFDBB8', '#FFEFDF'],
    accent: ['#235952', '#953C36', '#2D4D72', '#2D6177'],
    glow: ['#E9BF82', '#FFD8A7'],
    lit: 0.21, accentChance: 0.48, featureChance: 0.45, wallRange: 0.09, roofRange: 0.09,
  },
};
