// The wheel each car model gets, made to look like the one the model was generated with:
// the kind of rim and the number of spokes by eye, the colours off its texture. Wheels that told
// apart only in small things are one wheel now (a recoloured one costs as much as another).
// A model not listed gets the default; a style saved with a car's edit (public/models/wheels) comes first.

import type { WheelStyle } from '../../rendering/vehicleLayer/wheel/wheelStyle.ts';

type Preset = Partial<WheelStyle>;

// five-spoke wheels have a tyre as tall as the Beetle's own: the rim is this share of the tyre's radius
const fiveSpokeRim = 0.68;

// every five-spoke wheel: in chrome, the white, polished and painted ones differed in what is not seen
const fiveSpoke: Preset = { kind: 'spokes', count: 5, spoke: 0.56, taper: 0.4, rim: fiveSpokeRim, hub: 0.28, lugs: 5, inset: 0.15, metal: '#c9cccd', finish: 'chrome', cap: '#dcdfe0', capFinish: 'chrome' };
// the Golf's and the BMW's
const goldMesh: Preset = { kind: 'mesh', count: 22, spoke: 0.62, rim: 0.8, dish: 0.12, hub: 0.24, lugs: 0, inset: 0.16, metal: '#c9a443', finish: 'satin', lip: '#e6e8ea', lipFinish: 'polished', cap: '#1b1c19', capFinish: 'paint' };
const chromeCap: Preset = { kind: 'cap', hub: 0.92, rim: 0.64, inset: 0.08, cone: 0.02, metal: '#c0c3c3', finish: 'chrome', cap: '#dcdfe0', capFinish: 'chrome' };
// the Cadillac's chrome hubcap in a whitewall tyre, on the Fleetline and the fire engine too
const whitewall: Preset = { ...chromeCap, hub: 0.95, rim: 0.52, band: { from: 0.55, to: 0.86, color: '#efefea' } };
// a lorry's steel wheels, dished in on the drive axle: the Optimus's, and the Howler's
const tractor: Preset = { kind: 'tractor', count: 10, spoke: 0.65, rim: 0.62, hub: 0.49, lugs: 8, inset: 0.07, metal: '#e1e4e9', finish: 'satin', cap: '#24262a', capFinish: 'satin' };
// ten spokes: the GT40's, also on the Supra, the Passat and the VAZ
const gt40: Preset = { kind: 'spokes', count: 10, spoke: 0.3, taper: 0.3, rim: 0.68, hub: 0.28, lugs: 0, inset: 0.16, metal: '#ececea', finish: 'polished', cap: '#b3afa3', capFinish: 'chrome' };

export const stylePresets: Record<string, Preset> = {
  'vw-bug': fiveSpoke,
  'golf-mk2': goldMesh,
  'audi-quattro-87': fiveSpoke,
  'datsun-280zx-turbo': { kind: 'disc', count: 0, rim: 0.7, dish: 0.12, hub: 0.34, lugs: 5, inset: 0.22, metal: '#1c1c1b', finish: 'matte', lip: '#eeefef', lipFinish: 'polished', cap: '#b9bab6', capFinish: 'polished' },
  'ford-31': { kind: 'cap', hub: 0.3, rim: 0.62, inset: 0.1, metal: '#14212a', finish: 'paint', cap: '#56616a', capFinish: 'paint' },
  'family-car': fiveSpoke,
  'gaz-24-militia': { ...chromeCap, rim: 0.62, hub: 0.77, cone: 0.055, metal: '#e5e5de', finish: 'satin', cap: '#d8d5ca', centreBadge: true },
  'ford-32-tudor': { kind: 'wire', count: 20, spoke: 0.5, rim: 0.58, hub: 0.44, lugs: 0, inset: 0.1, cone: 0.06, metal: '#d1aa48', finish: 'polished', lip: '#e3e5e7', lipFinish: 'chrome', cap: '#e4e6e8', capFinish: 'chrome' },
  'chevy-taxi': { kind: 'cap', hub: 0.56, rim: 0.62, inset: 0.08, metal: '#d2a233', finish: 'paint', cap: '#d3d7db', capFinish: 'chrome' },
  'vaz2108': gt40,
  'howler': tractor,
  'fire-truck-no5': whitewall,
  'cadillac-ambulance': whitewall,
  'double-decker': { kind: 'truck', count: 8, rim: 0.56, lugs: 8, inset: 0.06, metal: '#7c2410', finish: 'paint', cap: '#611b0d', capFinish: 'paint' },
  'fleetline-police': whitewall,
  'gallardo-police': fiveSpoke,
  'mustang-65': fiveSpoke,
  'supra-82': gt40,
  'optimus': tractor,
  'mustang-2018': fiveSpoke,
  'gt40': gt40,
  'batmobile': { kind: 'cap', hub: 0.7, rim: 0.62, inset: 0.1, cone: -0.03, metal: '#8f8f8f', finish: 'satin', cap: '#a6a6a6', capFinish: 'satin' },
  'mclaren-f1-gtr': fiveSpoke,
  'ferrari-f40': fiveSpoke,
  'ferrari-diaboro': fiveSpoke,
  'laferrari': fiveSpoke,
  'lada-niva': { kind: 'disc', count: 10, spoke: 0.15, rim: 0.68, hub: 0.36, lugs: 5, inset: 0.1, metal: '#d2d2d4', finish: 'paint', cap: '#c1c1c2', capFinish: 'paint' },
  'bmw-m3-e30': goldMesh,
  'vw-passat-b3': gt40,
  'haval-f7': fiveSpoke,
  'dodge-hellcat': { ...fiveSpoke, rim: 0.74, metal: '#39383c', cap: '#29292d', lip: '#515156', finish: 'satin', capFinish: 'satin', lipFinish: 'satin' },
  'nissan-note': { ...fiveSpoke, count: 6, spoke: 0.92, lugs: 4, hub: 0.34, rim: 0.65, finish: 'satin' },
};
