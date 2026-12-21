// How a car's wheel looks. The wheels are built in code (wheelModel.ts) so they can turn and
// steer; each car model's style is set to look like the wheel that model was generated with.

export type RimKind =
  /** cast alloy: a few broad spokes */
  | 'spokes'
  /** alloy with each spoke split in two */
  | 'split'
  /** cross-laced alloy: many thin spokes crossing */
  | 'mesh'
  /** wire wheel: a great many thin spokes */
  | 'wire'
  /** pressed steel with round holes */
  | 'disc'
  /** steel or alloy with long slots */
  | 'slots'
  /** a full hubcap, smooth and domed */
  | 'cap'
  /** a lorry's deep dish with a ring of nuts */
  | 'truck'
  /** front steel discs and reversed, deep rear rims */
  | 'tractor';

/** What a metal part is finished in, from a mirror to flat paint. */
export type Finish = 'chrome' | 'polished' | 'satin' | 'paint' | 'matte';

export type WheelStyle = {
  kind: RimKind;
  /** spokes, holes or slots round the wheel; a disc may have none */
  count: number;
  /** the rim's radius, as a share of the tyre's */
  rim: number;
  /** how far in from the tyre's face the rim's face sits, as a share of the tyre's width */
  inset: number;
  /** how much of the rim's radius is a broad lip sloping in to the face: a deep-dish wheel */
  dish: number;
  /** how far the hub stands out from the rim's edge (negative: a dished wheel), share of the width */
  cone: number;
  /** how broad the spokes are: 0 thin to 1 touching; of a disc, how big its holes */
  spoke: number;
  /** how the spokes narrow from hub to rim: 1 to a point (a star), 0 even, −1 broadening (a fan) */
  taper: number;
  /** the hub's radius, as a share of the rim's; of a hubcap, how much of the wheel it covers */
  hub: number;
  /** nuts round the hub, 0 for none */
  lugs: number;
  /** the disc or the spokes (the tyre has no colour to set: tyres are black) */
  metal: string;
  finish: Finish;
  /** the rim's lip, where it is not as the disc is: a polished lip round a painted centre */
  lip: string | null;
  lipFinish: Finish;
  /** the centre cap, or the hubcap */
  cap: string;
  capFinish: Finish;
  /** Recessed black centre with a rolled chrome edge on a domed hubcap. */
  centreBadge?: boolean;
  /** a band on the sidewall — a whitewall, a red line: from and to as shares of the tyre's radius */
  band: { from: number; to: number; color: string } | null;
};

export const defaultWheelStyle: WheelStyle = {
  kind: 'spokes', count: 5, rim: 0.66, inset: 0.1, dish: 0, cone: 0.02, spoke: 0.5, taper: 0.3, hub: 0.28, lugs: 5,
  metal: '#c3c7cc', finish: 'polished', lip: null, lipFinish: 'polished', cap: '#d9dcdf', capFinish: 'chrome', band: null,
};

export const finishes: { finish: Finish; label: string }[] = [
  { finish: 'chrome', label: 'Хром' },
  { finish: 'polished', label: 'Полированный металл' },
  { finish: 'satin', label: 'Матовый металл' },
  { finish: 'paint', label: 'Краска' },
  { finish: 'matte', label: 'Матовая краска' },
];

export const rimKinds: { kind: RimKind; label: string }[] = [
  { kind: 'spokes', label: 'Литой, спицы' },
  { kind: 'split', label: 'Литой, сдвоенные спицы' },
  { kind: 'mesh', label: 'Сетка (BBS)' },
  { kind: 'wire', label: 'Проволочные спицы' },
  { kind: 'disc', label: 'Штамповка с отверстиями' },
  { kind: 'slots', label: 'Диск со слотами' },
  { kind: 'cap', label: 'Колпак' },
  { kind: 'truck', label: 'Грузовой' },
  { kind: 'tractor', label: 'Тягач, разные оси' },
];
