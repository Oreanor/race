/**
 * The McLaren F1 GTR's tail as the road-going GTR has it, in thousandths of its length, from the nose,
 * the wheels' bottom and the middle: a flat rear face; a dark band across it with two round lamps at
 * each end and a grille between them; three slats under each end of it and three more nearer the middle;
 * low in the middle a dark box with four pipes in a row (scripts/car-parts/mclarenRear builds them).
 */
export const mclarenTail = {
  face: 976, top: 189, bottom: 99, edge: 166,
  band: { bottom: 143, top: 179, edge: 168 },
  lamps: { y: 161, r: 15, offsets: [112, 148] },
  grille: 94,
  slats: { heights: [131, 123, 115], groups: [[18, 96], [118, 162]] },
  pipes: { end: 984, height: 85, offsets: [11, 33], radius: 6.5 },
  box: { half: 46, bottom: 73, top: 97, back: 960 },
};
