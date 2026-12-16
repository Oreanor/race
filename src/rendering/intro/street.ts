import * as THREE from 'three';
import { groupAt, randomSequence, Scenery, type Point } from './geometry.ts';
import type { summerTrees } from './trees.ts';

/** One block of the avenue bordering the park. Cars use the game's traffic LOD. */
export function avenue(scene: THREE.Scene, models: (THREE.Group | null)[], trees: ReturnType<typeof summerTrees>) {
  const root = groupAt(scene);
  const city = new Scenery(), greens = new Scenery(), lamps = new Scenery();
  const lens = new THREE.PlaneGeometry(1, 1);
  const rnd = randomSequence(33);
  city.box(0x535363, [8, -.13, -135], [44, .26, 355]);
  // The wide view sees beyond the playground, across the mouth of the lake.
  city.box(0x829972, [0, -2, -360], [1400, 2, 960]);
  const garden = randomSequence(715);
  for (let i = 0; i < 145; i++) {
    const z = i < 88 ? -145 - garden() * 126 : -240 - garden() * 76;
    const x = i < 88 ? -38 - garden() * 17 : -45 - garden() * 137;
    const size = .8 + garden() * .85;
    greens.add(trees.model([0, 1, 3][i % 3], 150), 0xffffff,
      [x, 0, z], [size, size, size], [0, garden() * 6, 0]);
  }
  for (let i = 0; i < 36; i++) {
    const z = 22 - i * 6;
    const x = -21 + 2.4 * Math.sin(z * .077);
    city.box(0xe5cc92, [x, .06, z], [3.8, .03, 6.7], [0, .18 * Math.cos(z * .077), 0]);
    if (i % 3 === 0) {
      const tone = i % 2 ? 0xf9958a : 0xffd949;
      for (let j = 0; j < 11; j++) {
        city.sphere(0x558130, [x - 3.2, .28, z + j * .45], .75, .52, .69);
        city.sphere(tone, [x - 3.2 + garden() * .65, .73, z + j * .45], .26, .23, .33);
      }
    }
  }
  for (let i = 0; i < 19; i++) {
    const h = 16 + garden() * 48;
    city.box(i % 2 ? 0xc3b3a5 : 0x8e9abb, [80 - i * 18, h / 2, -314 - garden() * 56], [21, h, 22]);
  }
  // Fill the glimpses of the next block between the rooftops.
  for (let i = 0; i < 14; i++) {
    const h = 22 + garden() * 38, z = 22 - i * 19;
    city.box([0x8c8f99, 0xab7560, 0xdbc2a4][i % 3], [59, h/2, z], [26, h, 18]);
    for (let y = 4; y < h - 1; y += 3.6) {
      for (let k = -2; k <= 2; k++) city.box(0x50687d, [46, y, z + k*3.1], [.25, 2, 1.7]);
    }
  }
  for (let i = 0; i < 17; i++) {
    city.box(0xece7db, [i - 8, .013, -11], [.62, .025, 3.9]);
  }
  for (const sign of [-1, 1]) {
    const s = sign;
    city.box(0xd0bda6, [s * 11.6, .05, -120], [6.8, .24, 300]);
    city.box(0xffbd37, [s * .145, .012, -111], [.11, .024, 261]);
    for (let i = 0; i < 30; i++) {
      const z = 13 - i * 7.7;
      city.box(0xeae3d8, [s * 3.92, .012, z], [.135, .024, 3.7]);
      city.box(0xc3b9a6, [s * 8.19, .134, z], [.21, .19, 7.64]);
      if (i % 2 === 0) {
        const model = trees.model(i % 4 ? 0 : 1, Math.hypot(s * 10 + 8.5, z - 7));
        greens.add(model, 0xffffff, [s * 10, .1, z], [.83, .91, .83], [0, rnd() * 6, 0]);
      }
      if (i % 3 === 0) {
        const c = 0x4b514c;
        city.bar(c, [s * 8.7, 0, z], [s * 8.7, 6.4, z], .087);
        city.bar(c, [s * 8.7, 5.9, z], [s * 6, 7.2, z], .059);
        city.box(c, [s * 5.92, 7.19, z], [1.12, .23, .46]);
      }
    }
    for (let i = 0; i < 10; i++) {
      // The left bank of the avenue opens onto the park.
      if (s < 0 && i < 8) continue;
      const z = 3 - i * 24, x = s * 24, w = 17 + rnd() * 5;
      const n = Math.floor(rnd() * 12 + 5), h = n * 3.55 + 4;
      const brick = [0xac644e, 0xb08574, 0xbdab8d, 0xa2aab4, 0x925c4d][(i + (s === 1 ? 2 : 0)) % 5];
      city.box(brick, [x, h / 2, z], [20, h, w]);
      for (const y of [4, h - 1, h]) city.box(0xdac6af, [x, y, z], [20.7, .45, w + .5]);
      for (let j = 0; j < n; j++) for (let k = -2; k <= 2; k++) {
        const py = 5.8 + j * 3.55;
        const glass = rnd() > .58 ? 0x628698 : 0x3e516b;
        city.box(glass, [s * 13.94, py, z + k * 3.32], [.2, 2.26, 1.76]);
        city.box(glass, [x + 3.54 * k, py, z + w * .5], [1.83, 2.23, .34]);
        city.box(0xe3d6c3, [s * 13.76, py - 1.13, z + k * 3.32], [.38, .14, 2.27]);
      }
      for (let j = -1; j <= 1; j++) {
        city.box(0x2d4151, [s * 13.89, 1.77, z + j * 5.65], [.3, 3.4, 5.2]);
        city.box([0x186855, 0xbf3227, 0xda9e2f][j + 1], [s * 13.15, 3.4, z + j * 5.65], [1.67, .42, 5.34], [0, 0, s * .31]);
      }
      if (i % 2) {
        const p: Point = [s * 18, h + 4.7, z];
        for (const a of [-1, 1]) city.bar(0x423e3e, [p[0] + a, h, z], [p[0] + a, p[1], z], .18);
        city.bar(0x735043, [p[0], h + 2.4, z], p, 2.03);
        city.add(new THREE.ConeGeometry(2.2, 1.4, 12), 0x453e43, [p[0], h + 5.4, z], [1, 1, 1]);
      }
    }
    const pole = 0x3c4748;
    city.bar(pole, [s * 8.55, .12, -14], [s * 8.55, 6.1, -14], .12);
    city.bar(pole, [s * 8.55, 6, -14], [s * 2.09, 6, -14], .087);
    for (const x of [2.41, 5.76]) {
      city.box(0xed9a18, [x * s, 5.26, -14], [.62, 1.47, .55]);
      for (const i of [-1, 0, 1]) city.sphere(0x302728, [x * s, 5.3 + i * .435, -13.69], .19);
      lamps.add(lens, 0xffffff, [x * s, 4.865, -13.49], [1.12, 1.12, 1]);
    }
  }
  city.build(root);
  lamps.build(root, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec2 p;
      void main(){p=uv-.5;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.);}`,
    fragmentShader: `varying vec2 p;
      void main(){
        float r=length(p);
        float core=1.-smoothstep(.13,.17,r);
        float halo=exp(-19.*r*r)*(1.-smoothstep(.29,.50,r));
        gl_FragColor=vec4(vec3(.08,3.8,.4)*core+vec3(.11,.76,.19)*halo,1.);
      }`,
  }), false);
  greens.build(root, trees.material);
  const available = models.filter((m): m is THREE.Group => !!m);
  const lanes = [
    [0, 5, 1, 4, 10, 3, 7, 6], [3, 2, 0, 6, 5, 11, 7, 4],
    [8, 0, 4, 1, 2, 3, 6], [7, 9, 3, 0, 5, 8, 1],
  ];
  const traffic = (available.length ? lanes : []).flatMap((ids, lane) => {
    const dir = lane < 2 ? 1 : -1;
    const cruise = [7.6, 10.4, 9.6, 6.9][lane];
    let z = [24, 34, -203, -192][lane];
    let limit = Infinity;
    return Array.from({ length: 14 }, (_, i) => {
      const id = ids[i % ids.length];
      const pivot = groupAt(root);
      pivot.name = 'avenue-car';
      pivot.add(available[id % available.length].clone());
      pivot.rotation.y = dir > 0 ? 0 : Math.PI;
      pivot.position.set((lane - 1.5) * 3.9 + rnd() * .28 - .14, .04, z);
      const truck = id === 10 || ids[(i + 1) % ids.length] === 10;
      const gap = (truck ? 17 : 13) + 32 * rnd() ** 1.4;
      const speed = Math.min(limit, cruise - 1.6 + rnd() * 3.2);
      // Reserve clearance for the following car over the entire 10.76s shot,
      // including up to three metres of relative easing in either direction.
      limit = speed + (gap - (truck ? 15 : 11)) / 11;
      z -= dir * gap;
      return { pivot, start: pivot.position.z, dir, speed, phase: rnd() * Math.PI * 2 };
    });
  });
  return { root, update(t: number) {
    trees.wind.value = t;
    traffic.forEach(({ pivot, start, dir, speed, phase }) => {
      const drift = 1.5 * Math.sin(.79 * t + phase);
      pivot.position.z = start + dir * (speed * t + drift);
      pivot.visible = pivot.position.z < 39 && pivot.position.z > -212;
    });
  } };
}
