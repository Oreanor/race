// Written by scripts/building-textures.mjs: the pictures of public/textures/building-openings.webp.
/** The atlas in pixels. */
export const OPENING_ATLAS = [1152, 2304] as const;
/** Each picture: the shader's id (OP_<id>, its index), its source, width over height, its glass's box
 * (u0, v0, u1, v1 from the picture's top left) and where it lies in the atlas (u, v, width, height). */
export const OPENINGS: { id: string; name: string; aspect: number; pane: [number, number, number, number]; rect: [number, number, number, number] }[] = [
  { id: 'CROSS', name: 'Weathered Gray Cross Window Asset', aspect: 0.5698, pane: [0.1505, 0.0565, 0.8471, 0.8597], rect: [0, 0, 0.166667, 0.166667] },
  { id: 'PT_SHUTTERS', name: 'Ornate Portuguese Window with Open Shutters', aspect: 0.6178, pane: [0.2686, 0.2155, 0.7326, 0.8182], rect: [0.166667, 0, 0.166667, 0.166667] },
  { id: 'FRENCH', name: 'French Balcony Door with Ornate Railing', aspect: 0.4658, pane: [0.1706, 0.0789, 0.8306, 0.8638], rect: [0.333333, 0, 0.166667, 0.166667] },
  { id: 'MOD_MIN', name: 'Minimal Magenta Window with Metal Sill', aspect: 0.6131, pane: [0.0858, 0.0483, 0.9154, 0.9323], rect: [0.5, 0, 0.166667, 0.166667] },
  { id: 'SHOPFRONT', name: 'Modern Charcoal Glass Storefront Facade', aspect: 0.9139, pane: [0.04, 0.1951, 0.9516, 0.9192], rect: [0.666667, 0, 0.333333, 0.166667] },
  { id: 'CURTAIN6', name: 'Symmetrical Six-Pane Aluminum Curtain Wall', aspect: 0.6667, pane: [0.0342, 0.0286, 0.9658, 0.9746], rect: [0, 0.166667, 0.166667, 0.166667] },
  { id: 'OLD_EURO', name: 'Weathered European Window on Magenta', aspect: 0.6916, pane: [0.1811, 0.1715, 0.8179, 0.8754], rect: [0.166667, 0.166667, 0.166667, 0.166667] },
  { id: 'OLD_THREE', name: 'Weathered Three-Pane Wooden Window', aspect: 0.5497, pane: [0.1369, 0.0654, 0.8631, 0.9169], rect: [0.333333, 0.166667, 0.166667, 0.166667] },
  { id: 'OLD_CASEMENT', name: 'Weathered White Casement Window on Magenta', aspect: 0.6664, pane: [0.0989, 0.0706, 0.8991, 0.9061], rect: [0.5, 0.166667, 0.166667, 0.166667] },
  { id: 'OLD_SHUTTERS', name: 'Weathered White Window on Magenta', aspect: 0.75, pane: [0.2232, 0.0931, 0.7748, 0.8941], rect: [0.666667, 0.166667, 0.166667, 0.166667] },
  { id: 'MOD_CHARCOAL', name: 'Charcoal Window Frame on Magenta', aspect: 0.6299, pane: [0.024, 0.0387, 0.9792, 0.9941], rect: [0.833333, 0.166667, 0.166667, 0.166667] },
  { id: 'MOD_WIDE', name: 'Janela tripartida de alumínio sobre fundo magenta', aspect: 2.073, pane: [0.0472, 0.0919, 0.9523, 0.881], rect: [0, 0.333333, 0.333333, 0.166667] },
  { id: 'MOD_BALCONY', name: 'Modern Charcoal Balcony Glazing', aspect: 0.6645, pane: [0.0966, 0.049, 0.9074, 0.9126], rect: [0.333333, 0.333333, 0.166667, 0.166667] },
  { id: 'MOD_JULIET', name: 'Modern Juliet Balcony Window', aspect: 0.6548, pane: [0.0151, 0.0033, 0.9859, 0.9967], rect: [0.5, 0.333333, 0.166667, 0.166667] },
  { id: 'RIBBON', name: 'Seamless Modern Office Window Strip', aspect: 4.592, pane: [0.0092, 0.0909, 0.9913, 0.9133], rect: [0, 0.5, 0.5, 0.166667] },
  { id: 'FUT_CURTAIN', name: 'Modern Charcoal Glass Curtain Wall', aspect: 3.2571, pane: [0.008, 0.213, 0.9912, 0.987], rect: [0.5, 0.5, 0.5, 0.166667] },
  { id: 'VIC_SASH', name: 'Weathered Victorian Sash Window on Magenta', aspect: 0.6438, pane: [0.1855, 0.1761, 0.8125, 0.8661], rect: [0.666667, 0.333333, 0.166667, 0.166667] },
  { id: 'VIC_ARCHED', name: 'Weathered Victorian Arched Window', aspect: 0.6247, pane: [0.189, 0.1596, 0.8004, 0.8641], rect: [0.833333, 0.333333, 0.166667, 0.166667] },
  { id: 'DOOR_WOOD', name: 'Weathered Double Wooden Door on Stone Surround', aspect: 0.515, pane: [0.1362, 0.0815, 0.8626, 0.1847], rect: [0, 0.666667, 0.166667, 0.166667] },
  { id: 'DOOR_PORTAL', name: 'Ornate Portuguese Doorway on Magenta', aspect: 0.4601, pane: [0.2047, 0.1269, 0.799, 0.2608], rect: [0.166667, 0.666667, 0.166667, 0.166667] },
  { id: 'DOOR_GLASS', name: 'Modern Graphite Double-Glass Entrance', aspect: 0.7298, pane: [0.0527, 0.0437, 0.9655, 0.9645], rect: [0.333333, 0.666667, 0.166667, 0.166667] },
  { id: 'DOOR_STEEL', name: 'Weathered Industrial Door on Magenta', aspect: 0.4623, pane: [0, 0, 1, 1], rect: [0.5, 0.666667, 0.166667, 0.166667] },
  { id: 'DOOR_PLANK', name: 'Weathered Gray Door on Magenta', aspect: 0.5105, pane: [0.8335, 0.4314, 0.8758, 0.5556], rect: [0.666667, 0.666667, 0.166667, 0.166667] },
  { id: 'DOOR_DOUBLE', name: 'Weathered Vintage Double Door Facade', aspect: 0.6268, pane: [0.1585, 0.0974, 0.8394, 0.1889], rect: [0.833333, 0.666667, 0.166667, 0.166667] },
  { id: 'DOOR_VIC', name: 'Victorian Door on Magenta Background', aspect: 0.5322, pane: [0.1988, 0.0769, 0.8037, 0.3003], rect: [0, 0.833333, 0.166667, 0.166667] },
  { id: 'DOOR_REVOLVING', name: 'Symmetrical Stainless Steel Revolving Entrance', aspect: 0.6587, pane: [0.021, 0.0231, 0.976, 0.9413], rect: [0.166667, 0.833333, 0.166667, 0.166667] },
  { id: 'GARAGE', name: 'Weathered Gray Garage Door on Magenta Background', aspect: 1.0963, pane: [0, 0, 1, 1], rect: [0.333333, 0.833333, 0.333333, 0.166667] },
];
