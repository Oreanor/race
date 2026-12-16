import * as THREE from 'three';
import { groupAt, lampGlows, type Point, randomSequence, Scenery } from './geometry.ts';

/** Concrete skeletons frame the action. The avenue and the plaza stay open all the way to the skyline. */
export function ruins(scene: THREE.Scene) {
  const root = groupAt(scene);
  const debris = new Scenery();
  const rnd = randomSequence(538);
  for (const sign of [-1, 1]) {
    for (let k = 0; k < 14; k++) {
      const x = sign * (135 + rnd() * 73), z = -295 + k * 42;
      const floors = 2 + Math.floor(rnd() * 12);
      const c = new THREE.Color(0x736668).multiplyScalar(.39 + rnd() * .55);
      debris.box(c, [x, 2 * floors - 1, z], [24, 4 * floors, 25]);
      for (let j = 0; j < floors + 2; j++) {
        const h = 4 * j;
        if (j < floors + 1) debris.box(c, [x, h, z], [32, .56, 32]);
        for (let col = -3; col <= 3; col++) {
          if (j + rnd() * 2 > floors + .8) continue;
          for (const side of [-1, 1]) {
            debris.box(c, [x + col * 5, h + 2, z + side * 15], [1.32, 4, 1.4]);
            debris.box(c, [x + side * 15, h + 2, z + col * 5], [1.4, 4, 1.32]);
          }
        }
      }
    }
  }
  for (let i = 0; i < 4650; i++) {
    const near = i < 500;
    const x = (rnd() - .5) * (near ? 42 : 340), z = near ? -21 + rnd() * 48 : -225 + rnd() * 400;
    const s = (.11 + 2.45 * rnd() ** 3) * Math.min(1, .17 + Math.abs(x) * .007);
    const color = [0x514b49, 0x343243, 0x625e61, 0x91786d, 0x36333a][i % 5];
    debris.box(color, [x, .1 * s, z], [s * 1.65, .6 * s, s], [rnd() * .7, rnd() * 6, rnd()]);
    if (i % 19 === 2) debris.bar(0x372d29, [x, 0, z], [x + s, s * 2.6, z - s * 2], .032);
  }
  for (const [x, z] of [[-12, 1], [16, -24], [33, 2], [-44, -33], [-21, 21], [45, 54], [-90, -100]]) {
    for (let j = 0; j < 19; j++) {
      const s = .4 + rnd() * 2.4;
      debris.box(0x695f62, [x + rnd() * 7 - 3, rnd(), z + rnd() * 4], [s * 1.8, .57, s], [rnd(), rnd() * 6, rnd() * 2]);
    }
    debris.bar(0x383846, [x, 0, z], [x + 1.16, 5, z], .13);
    debris.bar(0x383846, [x + 1.16, 5, z], [x + 3.8, 5.8, z], .097);
    debris.box(0x424044, [x + 3.8, 5.65, z], [1.27, .32, .53], [.58, .26, -.4]);
  }
  for (let i = -26; i < 29; i++) {
    for (const x of [-10.2, 10.2]) debris.box(0x877b60, [x, .012, i * 7], [.22, .024, 3.42]);
    for (const x of [-25.6, 25.6]) debris.box(0x777071, [x, .09, i * 7], [.4, .18, 6.93]);
  }
  debris.build(root);
  return root;
}

/** Follow the wider hangar apron, then turn in along the runway. */
function perimeter(root: THREE.Group, steel: Scenery, lights: Scenery, glow: [Point, number, number][]) {
  const panels = new Scenery(), panel = new THREE.PlaneGeometry();
  const postHeight = 7, base = postHeight * .305;
  const lower = base + .03, upper = postHeight - .27;
  const meshHeight = upper - lower;
  const dark = 0x354153, silver = 0x98aabc, amber = new THREE.Color(2.7, .68, .06);
  const corners = [[-192,-144], [192,-144], [192,-24], [120,-24], [120,216],
    [-112,216], [-112,-24], [-192,-24]];
  corners.forEach(([x, z], side) => {
    const [ex, ez] = corners[(side + 1) % corners.length];
    const dx = Math.sign(ex - x), dz = Math.sign(ez - z);
    const turn: Point = [0, Math.atan2(-dz, dx), 0];
    for (let d = 0; d < Math.hypot(ex - x, ez - z); d += 8) {
      const px = x + d * dx, pz = z + d * dz;
      const at = (u: number, h: number, out = 0): Point => [px + u * dx + out * dz, h, pz + u * dz - out * dx];
      const gate = px === -112 && pz <= 88 && pz > 72;
      const pier = px === -112 && (pz === 88 || pz === 72);
      const lit = pier || (d % 40 === 0 && !gate);
      const width = pier ? .85 : .32;
      steel.box(silver, at(0, postHeight / 2), [width, postHeight, width], turn);
      if (lit) {
        steel.box(dark, at(0, postHeight + .12), [.74, .26, .72], turn);
        lights.box(amber, at(0, postHeight + .42), [.49, .37, .49], turn);
        glow.push([at(0, postHeight + .45), 2.45, 0xff7629]);
      }
      if (gate) {
        const height = postHeight - .3, centre = height / 2 + .06;
        steel.box(dark, at(4, centre), [7.95, height, .26], turn);
        for (let j = 0; j < 8; j++) {
          steel.box(0x697684, at(j + .5, centre), [.9, height - .5, .32], turn);
          steel.box(j % 2 ? 0x292a30 : 0xffad33, at(j + .5, 2.4, -.2), [1, .8, .1], turn);
        }
        continue;
      }
      steel.box(0x84919f, at(4, base / 2), [7.92, base, .61], turn);
      for (const h of [lower, upper]) steel.box(silver, at(4, h), [8, .16, .27], turn);
      panels.add(panel, 0xffffff, at(4, lower + meshHeight / 2), [8, meshHeight, 1], turn);
      const arm = upper + .09;
      steel.bar(silver, at(0, arm), at(0, arm + 1.14, .75), .085);
      for (const r of [.39, .74]) steel.box(0x8494a2, at(4, arm + 1.14 * r / .75, r), [8, .08, .08], turn);
    }
  });
  // Filter the diamonds down to their average coverage on the far side of the apron.
  panels.build(root, new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false, forceSinglePass: true,
    vertexShader: `varying vec2 grid;
      void main(){
        vec2 p = uv * vec2(16.,${(meshHeight * 2).toFixed(2)});
        grid = vec2(p.x+p.y,p.x-p.y);
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position,1.);
      }`,
    fragmentShader: `varying vec2 grid;
      void main(){
        vec2 w = max(fwidth(grid),vec2(.001));
        vec2 d = abs(fract(grid+.5)-.5);
        vec2 wire = 1.-smoothstep(.085-w*.5,.085+w*.5,d);
        wire = mix(wire,vec2(.17),smoothstep(.35,1.,w));
        gl_FragColor = vec4(.016,.047,.107,.18+.78*max(wire.x,wire.y));
      }`,
  }), false);
}

export function airfield(scene: THREE.Scene) {
  const root = groupAt(scene);
  const hangars = new Scenery(), lights = new Scenery();
  const glow: [Point, number, number][] = [];
  perimeter(root, hangars, lights, glow);
  const white = new THREE.Color(3.1, 4.1, 5.2), blue = new THREE.Color(.03, 1.25, 4.8);
  for (const side of [-1, 1]) {
    for (let i = -16; i <= 24; i++) {
      hangars.box(0x959c9a, [16 * side, .013, 8 * i], [.29, .026, 7.98]);
      hangars.box(0xa6a6a2, [1.4 * side, .012, 8 * i], [.35, .024, 4.4]);
      lights.box(blue, [18.4 * side, .13, 8 * i], [.32, .23, .32]);
      glow.push([[18.4 * side, .19, 8 * i], 1.65, 0x1b8aff]);
    }
    for (let i = 0; i < 3; i++) {
      const x = (62 + i * 49) * side;
      hangars.box(0x5e7181, [x, 7.6, -63], [44, 15, 41]);
      hangars.box(0x0c1525, [x, 6.6, -42.42], [36, 13.2, .4]);
      for (const s of [-1, 1]) {
        hangars.box(0x546479, [x + s * 11, 17.14, -62], [23.9, .8, 44], [0, 0, -.2 * s]);
        for (let j = 0; j < 6; j++) {
          hangars.box(0x404f5c, [x + s * (15.5 + j), 6.8, -42], [.91, 13.6, .9]);
        }
      }
      lights.box(white, [x, 13.52, -41.7], [29, .19, .3]);
      for (let j = 0; j < 16; j++) lights.box(blue, [x + j * 2.36 - 17.5, 14.66, -42.1], [1.72, .68, 1]);
    }
    for (const z of [-35, 10, 55]) {
      const x = side > 0 ? 108 : z < 0 ? -38 : -98;
      glow.push([[x, 23, z + .6], 12, 0x96cfff]);
      hangars.bar(0x555769, [x, 0, z], [x, 23, z], .24);
      hangars.box(0x545e73, [x, 23, z], [4.9, 2.7, .69]);
      for (let i = -2; i < 3; i++) for (const y of [22.5, 23.54]) lights.sphere(white, [x + .96 * i, y, z + .37], .39);
    }
  }
  // Lit glazed cab, overhanging platforms and rotating radar.
  const tower = groupAt(root, -27, 0, -59);
  const blocks = new Scenery();
  blocks.box(0x75889d, [0, 14, 0], [6.8, 28, 7]);
  for (const y of [25, 26, 31]) blocks.box(0x555a64, [0, y, 0], [15, .72, 12]);
  blocks.box(0x6bb2de, [0, 28, 0], [12, 4, 9.5]);
  for (let i = -3; i <= 3; i++) {
    blocks.bar(0x3e4d59, [i * 1.87, 26, 4.8], [i * 2.1, 31, 5.25], .13);
    lights.box(white, [-27 + i * 1.89, 29, -54.18], [1.53, 1.75, .1]);
  }
  blocks.bar(0x8992a1, [0, 30, 0], [0, 37, 0], .24);
  blocks.build(tower);
  const radar = groupAt(tower, 0, 37, 0);
  const bar = new Scenery();
  bar.box(0xafb3b3, [0, 0, 0], [7, 1.2, .39]);
  bar.build(radar);
  hangars.build(root);
  lights.build(root, new THREE.MeshBasicMaterial(), false);
  lampGlows(root, glow);
  return { root, radar };
}

/** Brick apartment fronts around the fire engines, with projecting cornices,
 * steel fire escapes, rows of lit windows and open shop bays on the ground floor. */
export function fireStreet(parent: THREE.Group) {
  const blocks = new Scenery(), glass = new Scenery(), rnd = randomSequence(274);
  const gold = new THREE.Color(1.43, .52, .13);
  const cool = new THREE.Color(.36, .56, .84);
  for (let b = -3; b <= 3; b++) {
    const x = b * 22, z = b ? -20 + rnd() * 4 : -20;
    const floors = 6 + Math.floor(rnd() * 9), h = 4 * floors;
    blocks.box([0x86413a, 0x685466, 0xa58172][Math.abs(b) % 3], [x, h/2, z - 10], [21.91, h, 20]);
    for (let j = 0; j < floors; j++) {
      const y = 2.2 + j * 4;
      blocks.box(0x9a8b7b, [x, y + 1.65, z], [22, .31, .75]);
      for (let i = -2; i <= 2; i++) {
        const a = x + 4 * i;
        blocks.box(0x292531, [a, y, z + .08], [j ? 2.48 : 3.73, 2.98, .28]);
        const lit = (b || Math.abs(i) > 1 || j > 3) && rnd() < .36;
        glass.box(lit ? (rnd() < .5 ? gold : cool) : 0x162538, [a, y, z + .235], [j ? 2.13 : 3.42, 2.66, .05]);
        blocks.box(0x29354a, [a, y, z + .3], [.108, 2.8, .13]);
        blocks.box(0x29354a, [a, y + .34, z + .3], [2.41, .115, .12]);
        blocks.box(0xb7a595, [a, y - 1.42, z + .22], [2.84, .19, .65]);
      }
      if (!j) continue;
      const edge = x + (b > 0 ? -7 : 7), level = y - 1.36;
      blocks.box(0x222531, [edge, level, z + .97], [5.4, .18, 1.54]);
      blocks.box(0x333743, [edge, level + 1, z + 1.73], [5.4, .11, .13]);
      for (let k = -6; k <= 6; k++) blocks.box(0x222531, [edge + k * .43, level + .5, z + 1.73], [.07, 1.05, .07]);
      for (const side of [-.47, .47]) blocks.bar(0x222531,
        [edge - 2, level, z + .98 + side], [edge + 2, level + 4, z + .98 + side], .11);
      for (let k = 0; k < 10; k++) blocks.box(0x383540, [edge - 2 + k * .4, level + k * .4, z + .98], [.42, .08, 1]);
    }
    blocks.box(0x313746, [x, 3.62, z + .78], [20.7, .4, 1.6]);
    for (const side of [-1, 1]) blocks.box(0xafa08a, [x + 10.37 * side, h/2, z], [.88, h, .79]);
  }
  blocks.box(0x616475, [0, .13, -17.9], [150, .26, 4.12]);
  for (let i = -6; i <= 6; i++) blocks.box(0xfde5be, [i * 6, .024, -9], [3.8, .04, .18]);
  for (const x of [-14, 14]) {
    blocks.bar(0x313847, [x, .1, -15], [x, 9.2, -15], .14);
    blocks.bar(0x596273, [x, 9.2, -15], [x, 9.6, -12], .095);
    glass.box(cool, [x, 9.56, -12], [.63, .22, 1.38]);
  }
  blocks.build(parent);
  glass.build(parent, new THREE.MeshBasicMaterial(), false);
  lampGlows(parent, [[[-14, 9.56, -12], 4, 0xaeceff], [[14, 9.56, -12], 4, 0xaeceff]]);
}
