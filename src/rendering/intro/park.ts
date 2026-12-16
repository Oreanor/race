import * as THREE from 'three';
import { summerTrees } from './trees.ts';
import { fireNoise } from '../effects/fireFx.ts';
import { groupAt, randomSequence, Scenery, type Point } from './geometry.ts';

/** Same swing and park lights survive the cut, stripped of paint. */
export function playground(parent: THREE.Group, burnt: boolean) {
  const frame = groupAt(parent, -4.4, 0, -1.5);
  frame.rotation.y = 0.39;
  if (burnt) frame.rotation.z = -0.15;
  const steel = burnt ? 0x312c35 : 0x117fbc;
  const red = burnt ? 0x412833 : 0xf1311d;
  const metal = new Scenery();
  for (const x of [-2, 2]) {
    for (const z of [-1, 1]) metal.bar(steel, [x, 0, z], [x, 3.04, 0], 0.069);
    metal.bar(red, [x, 1.32, -.56], [x, 1.32, .56], .041);
  }
  metal.bar(red, [-2.14, 3.03, 0], [2.14, 3.03, 0], .085);
  metal.build(frame);
  const seats = [-.91, .91].map(x => {
    const pivot = groupAt(frame, x, 3, 0);
    const seat = new Scenery();
    for (const sign of [-1, 1]) {
      seat.bar(0x45495a, [sign * .4, 0, 0], [sign * .32, -2.42, 0], .019);
      seat.sphere(0xffaf35, [sign * .4, 0, 0], .09);
    }
    seat.box(burnt ? steel : 0xffc72b, [0, -2.42, 0], [.78, .09, .43]);
    seat.build(pivot);
    return pivot;
  });
  if (burnt) seats[0].visible = false;
  const lamps = new Scenery();
  for (const [x, z] of [[3.5, .2], [-2.2, -13], [8, -14], [-13, -17], [17, -17]]) {
    const group = groupAt(parent, x, 0, z);
    if (burnt) group.rotation.z = x === 3.5 ? -1.18 : .13 * x;
    lamps.bar(0x232931, [0, 0, 0], [0, 3.1, 0], .063);
    for (const [y, r] of [[0, .18], [.18, .14], [.55, .108], [2.9, .12], [3, .15]]) {
      lamps.bar(0x252731, [0, y, 0], [0, y + .11, 0], r);
    }
    lamps.sphere(burnt ? 0x342e2a : 0xfff4dc, [0, 3.34, 0], .25);
    lamps.build(group);
  }
  return (t: number) => seats.forEach((s, i) => { s.rotation.x = Math.sin(t * 2.04 + i * 1.9) * (burnt ? .08 : .22 - i * .12); });
}

export function park(scene: THREE.Scene) {
  const root = groupAt(scene);
  const swing = playground(root, false);
  const rnd = randomSequence(93);
  const props = new Scenery();
  props.box(0x8cad40, [0, -.2, 2], [450, .36, 44]);
  props.box(0x557c41, [0, -.9, -216], [650, 1.65, 220]);
  props.box(0xe4c191, [-5, .002, -4], [8.6, .035, 10.2]);
  const tiles = [0xc5ac91, 0xd7bda0, 0xd9c4aa, 0xd7c1ad, 0xc7b19c];
  for (let i = 0; i < 38; i++) {
    const z = 13 - i * .82;
    for (let k = -2; k <= 2; k++) {
      props.box(tiles[Math.floor(rnd() * tiles.length)], [k * .72 + .52 * Math.sin(z * .32), .004, z], [.716, .048, .825], [0, .155 * Math.cos(z * .32), 0]);
    }
  }
  // Wooden park benches on cast iron frames.
  for (const [x, z] of [[4.8, 2.6], [4.5, -4.6], [5.1, -8.7]]) {
    const bench = groupAt(root, x, 0, z);
    bench.rotation.y = -1.18;
    const parts = new Scenery();
    for (const j of [-.78, .78]) {
      for (const side of [-.24, .24]) parts.bar(0x1d3432, [j, 0, side], [j, .68, side * .9], .038);
      parts.bar(0x172b2b, [j, .28, -.16], [j, 1, -.36], .04);
      parts.bar(0x1d3432, [j, .68, -.23], [j, .68, .25], .04);
    }
    for (let j = 0; j < 5; j++) {
      parts.box(0xb95b24, [0, .45, -.22 + j * .11], [2.18, .065, .104]);
      parts.box(0xaa4922, [0, .55 + j * .1, -.19 - j * .028], [2.18, .085, .06], [-.26, 0, 0]);
    }
    parts.build(bench);
  }
  // Ladder, curved rails, slide and a low climbing arch.
  for (const side of [-1, 1]) {
    const z = -6.8 + side * .42;
    for (const x of [-6.4, -5.7]) props.bar(0x0876c1, [x, 0, z], [x, 2.7, z], .055);
    props.bar(0xffbe24, [-6.4, 2.7, z], [-5.7, 2.7, z], .06);
    props.bar(0xed3216, [-5.72, 2, z], [-2.75, .24, z], .1);
    for (let i = 0; i < 12; i++) {
      const arch = (a: number): Point => [-9 + 1.5 * Math.cos(a), 1.4 * Math.sin(a), z + 4];
      const p = arch(i / 12 * Math.PI);
      props.bar(0xffbd19, p, arch((i + 1) / 12 * Math.PI), .047);
      if (side > 0) props.bar(0x129d98, p, [p[0], p[1], p[2] - .84], .04);
    }
  }
  for (let i = 0; i < 7; i++) props.bar(0xdc2923, [-6.4, i * .27, -7.2], [-6.4, i * .27, -6.4], .05);
  props.box(0xffbd25, [-6.1, 1.88, -6.8], [.9, .12, 1]);
  props.box(0xfff7e3, [-4.25, 1, -6.8], [3.53, .07, .81], [0, 0, -.535]);
  for (let i = 0; i < 1280; i++) {
    const x = (1.9 + rnd() * 10) * (rnd() < .5 ? 1 : -1), z = rnd() * 23 - 13;
    if (x < 0 && z < 1.2) continue;
    const h = rnd() * .15;
    props.bar(0x739336, [x, 0, z], [x + .038, h, z], .011);
    if (i % 3 === 0) props.sphere(i % 2 ? 0xffe435 : 0xfff5ec, [x + .038, h, z], .041, .023, .041);
  }
  props.build(root);
  const leaves = new Scenery();
  const trees = summerTrees(rnd);
  const wind = trees.wind;
  const tree = (i: number, x: number, z: number, s: number) => {
    const model = trees.model(i, Math.hypot(x - .58, z - 10.6));
    leaves.add(model, new THREE.Color().setScalar(.68 + rnd() * .44), [x, -.08, z], [s, s, s], [0, rnd() * 6, 0]);
  };
  tree(1, -5.2, 5.3, 1.09);
  tree(1, 10.1, 6.3, 1.14);
  for (let i = 0; i < 44; i++) {
    const x = (i % 2 ? -1 : 1) * (9 + rnd() * 58);
    const z = -19 + rnd() * 29;
    const clear = (x: number, z: number) => x > 0 && Math.abs(x - (10 - z) * .93) < 6;
    tree(i % 3 ? 0 : 1, clear(x, z) ? x + 13 : x, z, .75 + rnd() * .84);
    const near = -17 + rnd() * 13;
    tree(12, clear(x * .6, near) ? x * .6 + 13 : x * .6, near, .52 + rnd() * .79);
  }
  for (let i = 0; i < 108; i++) tree([0, 1, 3][i % 3], (rnd() - .5) * 317, -110 - rnd() * 31, .75 + rnd() * 1.4);
  leaves.build(root, trees.material);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(670, 100), new THREE.ShaderMaterial({
    uniforms: { uNoise: { value: fireNoise() }, uTime: wind },
    vertexShader: `varying vec2 p;
      void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform highp sampler3D uNoise; uniform float uTime; varying vec2 p;
      void main(){
        float wave=texture(uNoise,vec3(p*vec2(.093,.46),uTime*.095)).r;
        gl_FragColor=vec4(mix(vec3(.019,.136,.214),vec3(.24,.62,1.),wave)+2.*smoothstep(.72,.79,wave),1.);
      }`,
  }));
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, -.65, -69);
  root.add(water);
  const boats = [-27, 8, 30].map((x, i) => {
    const boat = groupAt(root, x, -.56, -60 - i * 11);
    const hull = new Scenery();
    hull.sphere(0x783626, [0, 0, 0], 2.4, .45, .71);
    hull.bar(0xfdf4ce, [0, 0, 0], [0, 6.7, 0], .045);
    hull.build(boat);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 6.5, 0, 0, .78, 0, -2.7, .85, 0, .14, 5, 0, .16, 1, 0, 1.98, 1, 0], 3));
    g.computeVertexNormals();
    boat.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xfff9ea, side: THREE.DoubleSide })));
    return boat;
  });
  const balloon = groupAt(root);
  const rubber = new Scenery();
  rubber.sphere(0xf51b0b, [0, 0, 0], .23, .29, .23);
  rubber.bar(0xfcdfaa, [0, -.275, 0], [-.09, -1.48, 0], .005);
  rubber.build(balloon, new THREE.MeshPhongMaterial({ shininess: 36, specular: 0xffffff }));
  return {
    root, trees, balloon,
    update(t: number) {
      wind.value = t;
      swing(t);
      balloon.position.set(-2.2 + t * .32, 1.56 + .042 * t * t, 3.1 - t * .91);
      balloon.rotation.z = .12 * Math.sin(t * 3) - .22;
      boats.forEach((boat, i) => {
        boat.position.x = [-27, 8, 30][i] - t * .91;
        boat.rotation.z = .035 * Math.sin(t * 2 + i);
      });
    },
  };
}
