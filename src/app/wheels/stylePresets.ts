// The wheel each car model gets, made to look like the one the model was generated with:
// the kind of rim and the number of spokes by eye, the colours off its texture. A model not
// listed gets the default; a style saved with a car's edit (public/models/wheels) comes first.

import type { WheelStyle } from '../../rendering/vehicleLayer/wheel/wheelStyle.ts';

type Preset = Partial<WheelStyle>;

// five-spoke wheels have a tyre as tall as the Beetle's own: the rim is this share of the tyre's radius
const fiveSpokeRim = 0.68;

// several cars were generated with the same wheel
const whiteFiveSpoke: Preset = { kind: 'spokes', count: 5, spoke: 0.62, taper: 0.35, rim: fiveSpokeRim, hub: 0.3, lugs: 5, inset: 0.14, metal: '#eceeed', finish: 'paint', cap: '#d2d2cf', capFinish: 'paint' };
const star: Preset = { kind: 'spokes', count: 5, spoke: 0.4, taper: 0.5, rim: fiveSpokeRim, hub: 0.26, lugs: 0, inset: 0.12, cone: -0.04, metal: '#dfe1e2', finish: 'polished', cap: '#6a6d6f', capFinish: 'satin' };
const goldMesh: Preset = { kind: 'mesh', count: 22, spoke: 0.62, rim: 0.8, dish: 0.12, hub: 0.24, lugs: 0, inset: 0.16, metal: '#c9a443', finish: 'satin', lip: '#e6e8ea', lipFinish: 'polished', capFinish: 'paint' };
const chromeCap: Preset = { kind: 'cap', hub: 0.92, rim: 0.64, inset: 0.08, cone: 0.02, metal: '#c0c3c3', finish: 'chrome', cap: '#dcdfe0', capFinish: 'chrome' };
const mustang65: Preset = { kind: 'spokes', count: 5, spoke: 0.56, taper: 0.4, rim: fiveSpokeRim, hub: 0.28, lugs: 5, inset: 0.16, metal: '#cfd3d6', finish: 'polished', cap: '#c5cbd1', capFinish: 'chrome' };

export const stylePresets: Record<string, Preset> = {
  'vw-bug': mustang65,
  'golf-mk2': { ...goldMesh, rim: 0.78, cap: '#1b1c19' },
  'audi-quattro-87': whiteFiveSpoke,
  'datsun-280zx-turbo': { kind: 'disc', count: 0, rim: 0.7, dish: 0.12, hub: 0.34, lugs: 5, inset: 0.22, metal: '#1c1c1b', finish: 'matte', lip: '#eeefef', lipFinish: 'polished', cap: '#b9bab6', capFinish: 'polished' },
  'car-2': { kind: 'cap', hub: 0.3, rim: 0.62, inset: 0.1, metal: '#14212a', finish: 'paint', cap: '#56616a', capFinish: 'paint' },
  'family-car': { kind: 'slots', count: 5, spoke: 1, rim: 0.64, hub: 0.34, lugs: 4, inset: 0.1, metal: '#fbfbfb', finish: 'paint', cap: '#f2f2f2', capFinish: 'paint' },
  'gaz-24-militia': chromeCap,
  'ford-32-tudor': { kind: 'wire', count: 20, spoke: 0.5, rim: 0.58, hub: 0.44, lugs: 0, inset: 0.1, cone: 0.06, metal: '#d1aa48', finish: 'polished', lip: '#e3e5e7', lipFinish: 'chrome', cap: '#e4e6e8', capFinish: 'chrome' },
  'chevy-taxi': { kind: 'cap', hub: 0.56, rim: 0.62, inset: 0.08, metal: '#d2a233', finish: 'paint', cap: '#d3d7db', capFinish: 'chrome' },
  'vaz2108': { kind: 'spokes', count: 10, spoke: 0.5, taper: -0.3, rim: 0.68, hub: 0.24, lugs: 0, inset: 0.1, metal: '#a2a29e', finish: 'polished', cap: '#151615', capFinish: 'matte' },
  'car-3': { kind: 'slots', count: 5, spoke: 1, rim: 0.78, hub: 0.3, lugs: 0, inset: 0.08, metal: '#d5d9dc', finish: 'paint', cap: '#7c8084', capFinish: 'satin' },
  'fire-truck-no5': { kind: 'disc', count: 5, spoke: 0.9, rim: 0.56, hub: 0.4, lugs: 0, inset: 0.14, metal: '#b4b4b6', finish: 'paint', cap: '#241920', capFinish: 'matte' },
  'cadillac-ambulance': { ...chromeCap, hub: 0.95, rim: 0.52, band: { from: 0.55, to: 0.86, color: '#efefea' } },
  'double-decker': { kind: 'truck', count: 8, rim: 0.56, lugs: 8, inset: 0.06, metal: '#7c2410', finish: 'paint', cap: '#611b0d', capFinish: 'paint' },
  'fleetline-police': { kind: 'cap', hub: 0.5, rim: 0.64, inset: 0.08, metal: '#1d1b18', finish: 'paint', cap: '#dddcd7', capFinish: 'chrome' },
  'gallardo-police': { ...star, spoke: 0.52, taper: 0.3, metal: '#abaaa8', cap: '#555250' },
  'mustang-65': mustang65,
  'supra-82': { kind: 'spokes', count: 8, spoke: 0.62, taper: 0.1, rim: 0.68, hub: 0.4, lugs: 4, inset: 0.12, metal: '#cacac9', finish: 'polished', cap: '#b5b5b6', capFinish: 'polished' },
  'car': { kind: 'disc', count: 5, rim: 0.62, hub: 0.32, lugs: 0, inset: 0.12, metal: '#2b2f33', finish: 'satin', cap: '#6d6866', capFinish: 'satin' },
  'optimus': { kind: 'tractor', count: 10, spoke: 0.65, rim: 0.62, hub: 0.49, lugs: 8, inset: 0.07, metal: '#e1e4e9', finish: 'satin', cap: '#24262a', capFinish: 'satin' },
  'mustang-2018': { kind: 'spokes', count: 5, spoke: 0.9, taper: 0.05, rim: fiveSpokeRim, hub: 0.3, lugs: 0, inset: 0.1, metal: '#cddbe4', finish: 'polished', cap: '#c1cedb', capFinish: 'polished' },
  'gt40': { kind: 'spokes', count: 10, spoke: 0.3, taper: 0.3, rim: 0.68, hub: 0.28, lugs: 0, inset: 0.16, metal: '#ececea', finish: 'polished', cap: '#b3afa3', capFinish: 'chrome' },
  'batmobile': { kind: 'cap', hub: 0.7, rim: 0.62, inset: 0.1, cone: -0.03, metal: '#8f8f8f', finish: 'satin', cap: '#a6a6a6', capFinish: 'satin' },
  'mclaren-f1-gtr': { ...star, spoke: 0.36, metal: '#a5a4a4', cap: '#b9280f', capFinish: 'paint' },
  'ferrari-f40': { ...star, spoke: 0.6, taper: 0.4, hub: 0.3 },
  'laferrari': { ...star, spoke: 0.26, hub: 0.2, metal: '#eceeed', cap: '#d6c745', capFinish: 'paint' },
  'lada-niva': { kind: 'disc', count: 10, spoke: 0.15, rim: 0.68, hub: 0.36, lugs: 5, inset: 0.1, metal: '#d2d2d4', finish: 'paint', cap: '#c1c1c2', capFinish: 'paint' },
  'bmw-m3-e30': { ...goldMesh, cap: '#3d5da6' },
  'vw-passat-b3': { kind: 'spokes', count: 15, spoke: 0.5, taper: 0, rim: 0.8, hub: 0.22, lugs: 0, inset: 0.1, metal: '#eef3f7', finish: 'paint', cap: '#9c9485', capFinish: 'satin' },
};
