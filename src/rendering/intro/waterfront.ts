import * as THREE from 'three';
import { fireNoise } from '../effects/fireFx.ts';
import { farBankFires } from './effects.ts';
import { groupAt, lampGlows, Scenery, type Point } from './geometry.ts';
import { DRAGON_FIRE, SNAP, SNAP_POSE, type Frame } from './timeline.ts';

const gold = new THREE.Color(4.6, 2.26, .45);
const white = new THREE.Color(1.74, 3.2, 4.8);
const red = new THREE.Color(4.5, .012, .008);
export const QUAY_EDGE = -166;
export const DRAGON_Z = -80;

/** Travel in scene time so that the ripples stop with the jets. */
export function pressureRadius(pose: number) {
  return Math.max(0, Math.min(pose, SNAP_POSE) - DRAGON_FIRE[1]) * 1160;
}

// The pressure front outruns the water it throws up. Only the river side
// of the ring breaks into spray, clear of the bridge and the solid quay.
function spray(root: THREE.Group, radius: THREE.IUniform<number>) {
  const crest = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 176, 12), new THREE.ShaderMaterial({
    side: THREE.DoubleSide, transparent: true, depthWrite: false,
    uniforms: { radius, waves: { value: fireNoise() } },
    vertexShader: `
      uniform float radius;
      varying vec2 uvSpray;
      varying float lift;
      void main(){
        float angle = (uv.x-.5)*2.1;
        vec2 dir = vec2(sin(angle),-cos(angle));
        float shore = ${DRAGON_Z - QUAY_EDGE + 2}./(-dir.y);
        float travel = max(0.,radius-shore);
        float h = uv.y;
        lift = smoothstep(0.,90.,travel);
        float r = shore+travel*(.24+.085*h*h);
        vec2 xz = dir*r;
        uvSpray = vec2(angle*14.,h);
        vec3 p = vec3(xz.x,26.*lift*h,xz.y);
        gl_Position = projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader: `
      varying vec2 uvSpray;
      varying float lift;
      uniform highp sampler3D waves;
      uniform float radius;
      void main(){
        float h = uvSpray.y;
        vec3 p = vec3(uvSpray.x*.074,h*.46-radius*.0018,.23);
        vec4 n = texture(waves,p);
        vec4 lace = texture(waves,p*vec3(5.,2.8,1.)+.14*n.gba);
        float height = .27+.48*n.r+.25*lace.b;
        float froth = smoothstep(-.05,.14,height-h);
        float mist = (1.-h)*(.18+.82*froth)*(.34+.66*lace.g);
        vec3 c = mix(vec3(.026,.11,.24),vec3(.46,.79,1.22),h+.32*lace.r);
        gl_FragColor=vec4(c,lift*mist);
      }`,
  }));
  crest.name = 'river-spray';
  crest.position.set(0, -1.12, DRAGON_Z);
  crest.frustumCulled = false;
  root.add(crest);
  return crest;
}

/** The deck crosses the river diagonally. Each span hangs between two stone piers. */
function suspensionBridge(parent: THREE.Group) {
  const span = groupAt(parent, -24, 0, -257);
  span.rotation.y = -.434;
  const masonry = new Scenery(), lights = new Scenery();
  const deck = 21;
  masonry.box(0x48475a, [0, deck, 0], [848, 3.44, 24]);
  for (const x of [-146, 146]) {
    masonry.box(0x6a6270, [x, 6, 0], [19, 17, 47]);
    for (const z of [-16, 0, 16]) {
      masonry.box(0x998075, [x, 44, z], [11, 64, 5.2]);
      masonry.box(0xc4a492, [x, 74, z], [12.4, 4, 7.3]);
      masonry.box(0xb3947a, [x, 77.3, z], [10, 4.4, 5.6]);
      lights.box(red, [x, 80, z], [.9, 1.43, 1.27]);
      lights.box(new THREE.Color(.54, .23, .046), [x, 44, z + 2.72], [5.9, 52, .33]);
    }
    for (const y of [16, 65, 72]) masonry.box(0x98837a, [x, y, 0], [12.1, y === 65 ? 10 : 4, 39]);
    for (const side of [-1, 1]) {
      for (const j of [-1, 1]) {
        masonry.bar(0xa58c7b, [x, 50, side * 8 + j * 7], [x, 63, side * 8], 3.2);
      }
    }
    lights.box(gold, [x, 72.7, 19.7], [12.7, 1.18, .48]);
    lights.box(gold, [x, 21, 19.7], [12.7, .78, .48]);
  }
  for (const side of [-1, 1]) {
    const z = side * 12.2;
    masonry.box(0x543d3d, [0, deck, z], [846, 4.25, 1.5]);
    lights.box(new THREE.Color(.96, .31, .051), [0, deck + .42, z + side], [845, .59, .26]);
    for (const offset of [-292, 0, 292]) {
      const curve = (i: number): Point => [offset + i * 7.3, 29 + 46 * (i / 20) ** 2, z];
      for (let i = -20; i < 20; i++) {
        const p = curve(i), q = curve(i + 1);
        masonry.bar(0xae9294, p, q, .58);
        masonry.bar(0x928588, p, [p[0], deck, z], .22);
        lights.bar(new THREE.Color(.98, .39, .061), [p[0], p[1] + .59, z], [q[0], q[1] + .59, z], .45);
        lights.sphere(gold, [p[0], p[1] + .84, z], 1.01);
        if (i % 3 === 0) {
          masonry.bar(0x504551, [p[0], deck, z], [p[0], deck + 6.7, z], .18);
          lights.sphere(white, [p[0], deck + 6.7, z], .57);
        }
      }
    }
    for (let i = 0; i < 4; i++) {
      masonry.box(0x736671, [side * (208 + 58 * i), 8, 0], [6.8, 25, 21]);
    }
  }
  masonry.build(span, new THREE.MeshLambertMaterial(), false);
  lights.build(span, new THREE.MeshBasicMaterial(), false);
}

/** No second scene render. Broken light paths follow the viewer across the ripples. */
export function waterfront(scene: THREE.Scene) {
  const root = groupAt(scene);
  suspensionBridge(root);
  const fires = farBankFires(root);
  const shore = new Scenery(), lamps = new Scenery();
  const glow: [Point, number, number][] = [];
  shore.box(0x514f5c, [0, -1.84, QUAY_EDGE], [1040, 4.1, 3.8]);
  shore.box(0x878583, [0, .13, QUAY_EDGE + 5.2], [1040, .32, 4.8]);
  lamps.box(new THREE.Color(.96, .44, .093), [0, .25, QUAY_EDGE + 7.67], [640, .21, .22]);
  for (let i = -15; i <= 10; i++) {
    shore.box(0x484658, [i * 14, .012, 36], [.08, .022, 390]);
    for (const z of [-130, -127, -54, -51, 108, 111, 178]) shore.box(0x9b8359, [i * 14, .034, z], [10, .061, .31]);
  }
  for (let i = -15; i <= 23; i++) shore.box(0x414056, [0, .012, i * 10], [287, .023, .087]);
  shore.box(0x37394a, [0, -.73, -510], [1480, 6, 61]);
  for (let i = -22; i <= 22; i++) {
    const x = 14 * i;
    const edge = QUAY_EDGE + 4;
    shore.box(0x94949c, [x, .12, edge - 1], [13.88, .33, .61]);
    shore.bar(0x353544, [x, 0, edge], [x, 1.27, edge], .35);
    shore.box(0x252731, [x, 1.23, edge], [1.32, .26, .76]);
    shore.box(0xd7b474, [x, .025, edge + 4], [10.27, .046, .34]);
    if (i % 2 === 0) {
      shore.bar(0x525b62, [x, 0, edge - 2], [x, 8, edge - 2], .12);
      shore.bar(0x525b62, [x, 7.88, edge - 2], [x, 9.2, edge], .095);
      lamps.box(gold, [x, 9.16, edge + .38], [.75, .3, 1.4]);
      glow.push([[x, 9.16, edge + .75], 6.5, 0xffaf54]);
    }
    lamps.box(i % 3 ? gold : white, [x * 2.1, 3, -479], [4.6, 1.23, 1]);
  }
  for (const sign of [-1, 1]) {
    for (let i = 0; i < 18; i++) {
      const z = i * 9 - 108;
      shore.box(0x8e856a, [sign * 93, .013, z], [.25, .026, 6]);
      if (i % 3) continue;
      const x = 104 * sign;
      shore.bar(0x546480, [x, 0, z], [x, 10.1, z], .24);
      shore.bar(0x546480, [x, 10, z], [x - 3 * sign, 11.6, z], .19);
      lamps.box(white, [x - 3 * sign, 11.5, z], [2, .37, .82]);
    }
  }
  shore.build(root, new THREE.MeshLambertMaterial(), false);
  lamps.build(root, new THREE.MeshBasicMaterial(), false);
  lampGlows(root, glow);
  const clock = { value: 0 };
  const radius = { value: 0 };
  const crest = spray(root, radius);
  const river = new THREE.Mesh(new THREE.PlaneGeometry(1580, 520 + QUAY_EDGE), new THREE.ShaderMaterial({
    uniforms: { clock, radius, waves: { value: fireNoise() } },
    vertexShader: `varying vec3 world;
      void main(){
        world = (modelMatrix*vec4(position,1.)).xyz;
        gl_Position = projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: `
      varying vec3 world;
      uniform float clock, radius;
      uniform highp sampler3D waves;
      void main(){
        vec3 p = vec3(world.xz*vec2(.015,.081),.12*clock);
        vec4 n = texture(waves,p);
        vec4 m = texture(waves,p*2.7+.3*n.rgb);
        vec3 ray = normalize(world-cameraPosition);
        float shimmer = n.r*.6 + m.b*.4;
        float d = length(world.xz-vec2(0.,${DRAGON_Z}.))-radius+3.*(n.g-.5);
        float wake = exp(-.043*abs(d))*(1.-smoothstep(0.,4.,d));
        float ripple = wake*sin(1.37*d+2.*m.r);
        float scatter = .075*(shimmer-.5)+.086*ripple;
        float across = ray.x/max(.05,-ray.z) + scatter;
        float front = cameraPosition.x + (cameraPosition.z+257.)*across;
        float pier = front/max(.1,1.-.464*across);
        float rows = .5+.5*cos(front*.48+m.a*3.);
        float glow = smoothstep(.49,.74,shimmer);
        float amber = exp(-.092*abs(abs(pier+24.)-135.))+.16*pow(rows,5.);
        float moon = exp(-21.*abs(across-.21));
        float bank = cameraPosition.x + (cameraPosition.z+490.)*across;
        float fire = exp(-.039*abs(bank+163.)) + exp(-.047*abs(bank-105.))
                   + .51*exp(-.073*abs(bank+72.)) + .63*exp(-.068*abs(bank-190.));
        vec3 c = vec3(.006,.067,.196)*(.28+1.36*shimmer);
        c += vec3(.022,.28,.67)*m.g*glow;
        c += (vec3(3.2,1.02,.16)*amber+vec3(.31,.9,1.8)*moon)*glow;
        c = mix(c,vec3(4.2,.43,.014)*(.052+glow*1.72),min(.96,fire*1.47));
        c += vec3(.38,.76,1.2)*max(0.,ripple)*(.4+m.g);
        gl_FragColor=vec4(c,1.);
      }`,
  }));
  river.rotation.x = -Math.PI * .5;
  river.position.set(0, -1.12, (QUAY_EDGE - 520) / 2);
  river.name = 'river';
  root.add(river);
  return {
    root,
    update(frame: Frame) {
      clock.value = Math.min(SNAP, frame.time);
      fires(clock.value);
      radius.value = pressureRadius(frame.action);
      crest.visible = radius.value > DRAGON_Z - QUAY_EDGE;
    },
  };
}
