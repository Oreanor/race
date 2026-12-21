import * as THREE from 'three';
import { createFloraModel } from '@/world3d/map/floraModels';
import { buildEiffelTower, EIFFEL_PALETTE } from '@/world3d/landmarks/eiffelTower';
import { buildStonehenge, STONEHENGE_PALETTE } from '@/world3d/landmarks/stonehenge';
import { buildKremlin, KREMLIN_PALETTE } from '@/world3d/landmarks/kremlin';
import { buildOstankinoTower, OSTANKINO_PALETTE } from '@/world3d/landmarks/ostankinoTower';
import { FIGHTER_ID } from '@/game/Fighter';
import { NISSAN_NOTE_ID } from '@/config/vehicle.config';
import { SAUCER_ID } from '@/game/Saucer';
import { LIZARD_ID, SPIDER_ID } from '@/game/Spider';
import { BATTLE_TANK_ID, DINO_ID, DRAGON_ID, HUNTER_ID, POLICE_COPTER_ID, MECH_ID, TANK_ID, WORM_ID } from '@/game/mech/MechSpec';

// A small, self-contained location for each photograph. A full ring around the subject, so
// the photographer can look in any direction without loading the map or any of its tiles.
type Place = 'quay' | 'riviera' | 'square' | 'alpine' | 'paris' | 'desert' | 'runway' | 'skyline' | 'night' | 'beach';
type Sight = 'lighthouse' | 'bridge' | 'clock' | 'wheel' | 'windmill' | 'torii' | 'volcano' | 'castle'
  | 'kremlin' | 'stonehenge' | 'ostankino' | 'circuit' | 'mesa' | 'station' | 'peaks' | 'viaduct';

// The opening angle puts the landmark to one side of the car. It stays part of the world
// as the player turns the scene. The two sides of the album interleave town and country.
const PLACES: Record<string, [Place, Sight?, number?, boolean?]> = {
  '01': ['riviera', undefined, 0.38, true],
  '02': ['square', undefined, 0.33],
  '03': ['desert', 'mesa', 0.2],
  '04': ['quay', 'torii', 0.04, false],
  '05': ['runway', 'circuit', -0.46, true],
  '06': ['skyline', undefined, -0.33],
  '07': ['square', 'ostankino', -0.035],
  '08': ['alpine', 'windmill', -0.015],
  '09': ['quay', 'bridge', -0.12, false],
  '10': ['skyline', 'bridge', 0.1],
  '11': ['runway', 'circuit', 0.19, false],
  '12': ['desert', 'mesa', -0.47, true],
  '13': ['riviera', 'wheel', 0.05],
  '14': ['runway', undefined, -0.35],
  '15': ['riviera', 'lighthouse', -0.055, false],
  '16': ['square', 'kremlin', -0.04, false],
  '17': ['quay', 'windmill', -0.09, true],
  '18': ['square', 'station', 0.15],
  '19': ['quay', 'clock', -0.21, false],
  '20': ['square', undefined, -0.49, true],
  '21': ['riviera', undefined, -0.29, false],
  '22': ['alpine', 'viaduct', -0.2],
  '23': ['paris'],
  '24': ['alpine', undefined, 0.35],
  '25': ['square', undefined, -0.07, false],
  '26': ['alpine', 'peaks', -0.15, false],
  '27': ['quay', 'viaduct', 0.35, true],
  '28': ['alpine', 'castle', 0.02],
  '29': ['alpine', 'windmill', -0.38, true],
  [MECH_ID]: ['night', undefined, 0.06],
  [FIGHTER_ID]: ['runway', undefined, 0.02, false],
  [SPIDER_ID]: ['alpine', 'stonehenge', -0.12],
  [SAUCER_ID]: ['skyline', 'ostankino', -0.12],
  [TANK_ID]: ['night', undefined, -0.07],
  [DINO_ID]: ['alpine', 'volcano', 0.05, true],
  [LIZARD_ID]: ['quay', 'torii', -0.4, true],
  [DRAGON_ID]: ['beach', undefined, 0, true],
  [BATTLE_TANK_ID]: ['alpine', 'peaks', 0.36, true],
  [WORM_ID]: ['desert', undefined, -0.1, true],
  [HUNTER_ID]: ['night', undefined, 0.08],
  [POLICE_COPTER_ID]: ['skyline', 'bridge', -0.15, true],
  '41': ['quay', 'lighthouse', 0.32, true],
  '44': ['desert', undefined, 0.18, true],
  [NISSAN_NOTE_ID]: ['square', 'clock', -0.22, false],
};

export const nightCard = (id: string) => PLACES[id]?.[0] === 'night';

/** Radius of the camera's orbit in the miniature landscape. */
export const SCENERY_DISTANCE = 9.4;

/** Repeated solids, including the windows and their trim, cost one draw per shape. */
class Scenery {
  readonly root = new THREE.Group();
  private batches = new Map<THREE.BufferGeometry, { transforms: THREE.Matrix4[]; colors: number[] }>();
  private cube = new THREE.BoxGeometry();
  private lamp = new THREE.BoxGeometry();
  private rock = new THREE.IcosahedronGeometry(0.5, 1);
  private cone = new THREE.ConeGeometry(0.5, 1, 4);
  private round = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
  private dummy = new THREE.Object3D();

  add(shape: THREE.BufferGeometry, color: number, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0, pitch = 0, roll = 0) {
    let batch = this.batches.get(shape);
    if (!batch) this.batches.set(shape, batch = { transforms: [], colors: [] });
    const obj = this.dummy;
    obj.position.set(x, y, z);
    obj.rotation.set(pitch, yaw, roll, 'YXZ');
    obj.scale.set(w, h, d);
    obj.updateMatrix();
    batch.transforms.push(obj.matrix.clone());
    batch.colors.push(color);
  }

  box = this.add.bind(this, this.cube);
  lit = this.add.bind(this, this.lamp);
  hill = this.add.bind(this, this.rock);
  peak = this.add.bind(this, this.cone);
  post = this.add.bind(this, this.round);

  finish() {
    const plain = new THREE.MeshLambertMaterial();
    const leaves = new THREE.MeshLambertMaterial({ vertexColors: true });
    const tint = new THREE.Color();
    for (const [shape, { transforms, colors }] of this.batches) {
      const material = shape === this.lamp ? new THREE.MeshBasicMaterial({ toneMapped: false }) : shape.hasAttribute('color') ? leaves : plain;
      const mesh = new THREE.InstancedMesh(shape, material, transforms.length);
      mesh.castShadow = mesh.receiveShadow = shape !== this.rock && shape !== this.lamp;
      transforms.forEach((matrix, i) => {
        mesh.setMatrixAt(i, matrix);
        mesh.setColorAt(i, tint.setHex(colors[i]));
      });
      this.root.add(mesh);
    }
    this.batches.clear();
  }
}

function trees(place: Place) {
  const palm = place === 'riviera' || place === 'desert' || place === 'beach';
  const g = createFloraModel(palm ? 'tree_palm' : place === 'alpine' ? 'tree_spruce' : 'tree_round', 'far');
  const { aPart, aCenter } = g.attributes;
  const colors = new THREE.BufferAttribute(new Float32Array(aPart.count * 3), 3);
  const bark = new THREE.Color(0x826150), low = new THREE.Color(0x37665b), high = new THREE.Color(palm ? 0xbcd967 : 0x9cc257);
  const c = new THREE.Color();
  for (let i = 0; i < aPart.count; i++) {
    const v = aPart.getX(i) ? c.lerpColors(low, high, aCenter.getW(i)) : bark;
    colors.setXYZ(i, v.r, v.g, v.b);
  }
  g.setAttribute('color', colors);
  return g;
}

// A small tile in world space. Even looking straight down the surface turns with its street.
function street(place: Place, random: () => number) {
  const stone = place === 'square' || place === 'paris' || place === 'quay';
  const sand = place === 'desert' || place === 'beach';
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = stone ? '#918778' : sand ? '#f0ce99' : '#868790';
  ctx.fillRect(0, 0, 512, 512);
  if (stone) {
    for (let y = 0; y < 512; y += 32) for (let x = (y % 64 ? -32 : 0); x < 512; x += 64) {
      ctx.fillStyle = ['#c5b9aa', '#c4b8ac', '#d2c5b5', '#b9b0a7', '#cbc2b6'][Math.floor(random() * 5)];
      ctx.beginPath();
      ctx.roundRect(x, y, 62.5, 30.5, 3);
      ctx.fill();
      ctx.fillStyle = '#fff4da66';
      ctx.fillRect(x + 3, y, 56, 1.5);
    }
  }
  const data = ctx.getImageData(0, 0, 512, 512);
  for (let i = 0; i < data.data.length; i += 4) {
    const grain = (random() - 0.5) * (stone ? 19 : 39);
    for (let c = 0; c < 3; c++) data.data[i + c] += grain;
  }
  ctx.putImageData(data, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(32, 32);
  texture.anisotropy = 4;
  const road = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshLambertMaterial({ map: texture }));
  road.receiveShadow = true;
  road.rotation.x = -Math.PI / 2;
  return road;
}

/** A row of little shops looking towards +Z. One door, a glazed shopfront, a striped awning. */
function shops(s: Scenery, random: () => number, z: number, count: number) {
  const walls = [0xffe6bc, 0xffb492, 0xffeba5, 0xc3e1cf, 0xf6d9cd, 0xfff1d9];
  const awnings = [0x2d857d, 0xc94f42, 0x586f97, 0xde863a];
  const trim = 0xfff4e1, glass = 0x425669;
  for (let i = 0; i < count; i++) {
    const x = (i - (count - 1) / 2) * 7.5;
    const stories = 1 + Math.floor(random() * 3);
    const h = 3.5 + stories * 2.85;
    const paint = awnings[Math.floor(random() * awnings.length)];
    s.box(walls[Math.floor(random() * walls.length)], x, h / 2, z - 3, 7.48, h, 6);
    s.box(trim, x, h, z - 3, 7.5, 0.28, 6.5);
    const roof = random() < 0.7 ? 0xba5740 : 0x627082;
    for (const side of [-1, 1]) s.box(roof, x, h + 1, z - 3 + side * 1.6, 7.49, 0.22, 3.8, 0, side * 0.5);
    s.box(0xc49579, x + 2.4, h + 1.95, z - 4, 0.65, 1.7, 0.64);
    s.box(trim, x + 2.4, h + 2.8, z - 4, 0.79, 0.2, 0.78);
    s.box(trim, x, 3.32, z, 7.5, 0.2, 0.36);
    for (let floor = 0; floor < stories; floor++) for (const col of [-1, 0, 1]) {
      const u = x + 2.32 * col, v = 4.85 + floor * 2.85;
      s.box(trim, u, v, z, 1.45, 2.04, 0.19);
      for (const side of [-1, 1]) {
        s.box(glass, u + side * 0.32, v, z + 0.1, 0.57, 1.76, 0.05);
        s.box(paint, u + side * 0.92, v, z + 0.06, 0.38, 1.86, 0.12);
      }
      s.box(trim, u, v - 1, z + 0.1, 1.6, 0.15, 0.44);
    }
    s.box(0x65443a, x - 2.28, 1.34, z, 1.48, 2.68, 0.16);
    s.box(glass, x - 2.28, 1.71, z + 0.09, 1.05, 1.56, 0.05);
    s.box(paint, x + 0.99, 1.38, z, 4.42, 2.76, 0.25);
    for (let k = -1; k <= 1; k++) s.box(glass, x + 0.99 + 1.38 * k, 1.5, z + 0.13, 1.29, 2, 0.07);
    for (let k = 0; k < 15; k++) {
      const color = k % 2 ? trim : paint;
      s.box(color, x - 3.08 + 0.44 * k, 2.91, z + 0.56, 0.44, 0.09, 1.25, 0, 0.37);
      s.box(color, x - 3.08 + 0.44 * k, 2.56, z + 1.12, 0.44, 0.24, 0.06);
    }
  }
}

function waterfront(s: Scenery, random: () => number, sunset: boolean, lighthouse: boolean) {
  const sea = sunset ? 0x7981a3 : 0x409db7;
  s.box(sea, 0, -0.25, -38, 160, 0.1, 56);
  for (let i = 0; i < 360; i++) {
    s.box(i % 3 ? 0x74c9cf : 0xffefd7, random() * 80 - 40, -0.195, -10 - random() * 31, 0.3 + random() * 2, 0.01, 0.1);
  }
  for (const x of [-14, -5, 1, 22]) {
    const z = -21 - random() * 3;
    s.box(0x704132, x, -0.05, z, 3.1, 0.35, 1);
    s.post(0x6a655b, x, 1.4, z, 0.07, 2.6, 0.07);
    s.peak(0xfffbe4, x, 1.52, z, 2.46, 2.36, 0.2);
  }
  if (!lighthouse) return;
  // Lighthouse on the end of the breakwater, with a gallery under its lantern.
  s.box(0xa38873, 21, -0.24, -27, 30, 1.1, 3.5);
  for (let i = 0; i < 5; i++) s.post(i % 2 ? 0xc94137 : 0xfff9df, 8, 0.71 + i * 0.8, -27, 1.52, 0.8, 1.52);
  s.post(0x404552, 8, 4.39, -27, 1.95, 0.16, 1.95);
  s.post(0xffde89, 8, 4.82, -27, 1.26, 0.7, 1.26);
  s.peak(0xb5392d, 8, 5.52, -27, 2.4, 0.73, 2.4, 0.78);
}

function beach(s: Scenery, random: () => number) {
  // Cross section from the horizon through two breakers to the wet sand. The
  // nearest wash stays outside the full turning circle of the dragon's tail.
  const bands = [
    [130, 0.01, 0x9b839f], [55, 0.01, 0x526993], [23, 0.01, 0x317d9d],
    [14, 0.01, 0x459fae], [11, 0.12, 0x76c7c9], [10.8, 0.13, 0xffefd8],
    [10.45, 0.08, 0xbce6d8], [10.1, 0.01, 0x4398a1], [7, 0.01, 0x73c1bc],
    [6, 0.08, 0xa2dcd1], [5.8, 0.08, 0xfff6df], [5.4, 0.02, 0xffebce],
    [5.3, 0.01, 0xbd9284], [4.3, 0.01, 0xe7b48c],
  ];
  const steps = 240;
  const sea = new THREE.PlaneGeometry(1, 1, steps, bands.length - 1);
  const points = sea.attributes.position;
  const colors = new THREE.BufferAttribute(new Float32Array(points.count * 3), 3);
  const color = new THREE.Color();
  for (let i = 0; i <= steps; i++) {
    const u = 2 * i / steps - 1;
    const x = 16 * u + 114 * u ** 3;
    const wash = 0.33 * Math.sin(x * 1.4) + 0.12 * Math.sin(x * 4.1) + random() * 0.13;
    for (const [j, [distance, height, tint]] of bands.entries()) {
      const k = j * (steps + 1) + i;
      const z = -distance + wash + 0.24 * Math.sin(x + distance) + 0.15 * Math.cos(3 * x + 2.8 * distance);
      points.setXYZ(k, x, height, z);
      color.setHex(tint);
      colors.setXYZ(k, color.r, color.g, color.b);
    }
  }
  sea.setAttribute('color', colors);
  const water = new THREE.Mesh(sea, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false }));
  water.name = 'ocean';
  s.root.add(water);

  // Sunlight breaks up into short glints on the water.
  const sunX = -10.5, sunZ = -66;
  skyDisc(s, 'sun', sunX, 3.8, sunZ, 18);
  const reflection = sunX / (SCENERY_DISTANCE - sunZ);
  for (let i = 0; i < 720; i++) {
    const d = 6.8 + random() ** 2 * 51;
    const gold = i % 4 === 0;
    const x = gold ? (d + SCENERY_DISTANCE) * (reflection + (random() - 0.5) * 0.09) : (random() - 0.5) * (d + 36);
    const tint = gold ? (i % 8 ? 0xffb370 : 0xfff5c2) : (i % 3 ? 0x85cbce : 0xffe6ce);
    s.lit(tint, x, 0.022, -d, (0.12 + random() * 0.62) * d / 16, 0.012, 0.04 + random() * d * 0.01, random() * 0.2 - 0.1);
  }
  // Thin banks of clouds leave a clear strip of sky at the horizon.
  for (const [x, y] of [[-13, 2.6], [0.8, 4.6], [11, 2.1], [22, 6], [-39, 3]]) {
    for (let i = -3; i <= 3; i++) {
      const h = (4 - Math.abs(i)) * (0.12 + 0.18 * random());
      s.hill(0xffc1a8, x + i * 1.45, y + h * 0.3, -48, 3 + random() * 3, h, 1.5);
    }
  }
  // The headlands and palms come into view when looking along the beach or inland.
  const palm = trees('beach');
  for (let i = -5; i <= 5; i++) {
    const x = i * 6;
    s.hill(0x507673, x, -1, 27 + random() * 3, 16, 6 + random() * 11, 15, random());
    s.hill(0xe4b286, x, -0.6, 18 + random() * 3, 13, 2.4 + random() * 3, 8, random());
    const scale = 0.28 + random() * 0.17;
    s.add(palm, 0xffffff, x + random() * 3, 0, 12 + random() * 3, scale, scale, scale, random() * 6);
  }
  for (const side of [-1, 1]) for (let i = 0; i < 8; i++) {
    const h = 1 + random() * 4;
    s.hill(0x595c72, side * (21 + random() * 9), -0.6, 6 - i * 2.7, h * 1.6, h, h, random());
  }
}

function monument(s: Scenery, parts: Map<string, THREE.BufferGeometry>, palette: Record<string, string>,
  scale: number, x: number, z: number, yaw = 0) {
  for (const [part, geometry] of parts) {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color: palette[part] }));
    mesh.scale.setScalar(scale);
    mesh.position.set(x, 0, z);
    mesh.rotation.y = yaw;
    s.root.add(mesh);
  }
}

function landmark(s: Scenery, sight: Sight, coast: boolean) {
  const cream = 0xffedca, red = 0xc54334, slate = 0x35465b, gold = 0xf0af45;
  const beam = (x: number, y: number, u: number, v: number, z: number, tint: number, width: number) =>
    s.box(tint, (x + u) / 2, (y + v) / 2, z, Math.hypot(u - x, v - y), width, width, 0, 0, Math.atan2(v - y, u - x));
  switch (sight) {
    case 'kremlin':
      monument(s, buildKremlin(1), KREMLIN_PALETTE, 0.102, 14, -46, -1.24);
      break;
    case 'ostankino':
      monument(s, buildOstankinoTower(1), OSTANKINO_PALETTE, 0.014, -6.5, -24);
      break;
    case 'stonehenge':
      monument(s, buildStonehenge(1), STONEHENGE_PALETTE, 0.76, 2, -25);
      break;
    case 'torii':
      s.peak(0x6885a1, 10, 4, -39, 38, 9, 38, 0.75);
      s.peak(0xfff8ea, 10, 7.3, -39, 10.4, 2.5, 10.4, 0.75);
      for (const side of [-1, 1]) {
        s.post(red, -6 + 2.1 * side, 2.25, -19, 0.46, 5.2, 0.46);
        s.post(slate, -6 + 2.1 * side, 0.3, -19, 0.56, 1.2, 0.56);
        beam(-6 + 2.55 * side, 5.1, -6 + 3.9 * side, 5.32, -19, slate, 0.37);
      }
      s.box(red, -6, 3.75, -19, 6.3, 0.27, 0.3);
      s.box(red, -6, 4.77, -19, 6.8, 0.35, 0.5);
      s.box(slate, -6, 5.1, -19, 5.2, 0.37, 0.5);
      s.box(gold, -6, 4.26, -19, 0.42, 0.8, 0.32);
      break;
    case 'bridge':
      for (const x of [-10, 10]) {
        for (const z of [-29, -26]) s.box(red, x, 3.3, z, 0.64, 7.4, 0.64);
        for (const y of [2, 4.5, 6.7]) s.box(red, x, y, -27.5, 0.58, 0.36, 3);
      }
      s.box(slate, 0, 2, -27.5, 76, 0.44, 3.6);
      for (let x = -30; x < 30; x++) {
        const cable = (x: number) => 2.7 + 4.2 * ((x - 20 * Math.round(x / 20)) / 10) ** 2;
        const y = cable(x);
        beam(x, y, x + 1, cable(x + 1), -26, red, 0.14);
        s.box(red, x, 1 + y / 2, -26, 0.065, y - 2, 0.065);
      }
      break;
    case 'wheel':
    case 'windmill': {
      const mill = sight === 'windmill';
      const x = mill ? -7 : 10, y = mill ? 4.1 : 4.5, z = coast ? -25 : -19;
      if (coast) s.box(0xb59878, x, -0.06, z, 12, 0.65, 6);
      if (mill) {
        s.post(cream, x, 2.3, z, 2.6, 4.6, 2.6);
        s.peak(red, x, 5.25, z, 4.6, 1.65, 4.6, 0.78);
        for (const h of [1, 2.7]) s.box(slate, x, h, z + 1.28, 0.62, 1, 0.16);
      } else {
        for (const dx of [-2, 2]) beam(x + dx, 0.25, x, y, z + 1, cream, 0.32);
      }
      const n = mill ? 4 : 16;
      for (let i = 0; i < n; i++) {
        const a = i * 2 * Math.PI / n + 0.55, b = a + 2 * Math.PI / n;
        const u = x + 3.6 * Math.cos(a), v = y + 3.6 * Math.sin(a);
        beam(x, y, u, v, z + 1.65, mill ? 0x73442e : cream, mill ? 0.18 : 0.085);
        if (mill) s.box(cream, (x + 2 * u) / 3, (y + 2 * v) / 3, z + 1.54, 2.32, 0.68, 0.12, 0, 0, a);
        else {
          beam(u, v, x + 3.6 * Math.cos(b), y + 3.6 * Math.sin(b), z + 1.65, cream, 0.14);
          s.box([red, gold, 0x349eaa][i % 3], u, v - 0.29, z + 1.67, 0.61, 0.58, 0.75);
        }
      }
      break;
    }
    case 'clock':
      s.box(0xc69b6b, -1, 1, -31, 26, 2.6, 5);
      for (let i = -13; i < 12; i++) s.box(slate, i, 1.28, -28.49, 0.52, 1.5, 0.1);
      s.box(0xd0a169, 7, 3, -29, 2.3, 6.6, 2.3);
      for (const h of [3.9, 6.1]) s.box(cream, 7, h, -29, 2.65, 0.26, 2.65);
      s.post(slate, 7, 5, -27.82, 1.93, 0.15, 1.93, 0, Math.PI / 2);
      s.post(cream, 7, 5, -27.7, 1.63, 0.15, 1.63, 0, Math.PI / 2);
      beam(7, 5, 7.52, 5.38, -27.57, slate, 0.12);
      beam(7, 5, 6.7, 5.37, -27.57, slate, 0.12);
      s.peak(0x367472, 7, 7.5, -29, 3.65, 2.8, 3.65, 0.785);
      break;
    case 'castle':
      s.hill(0x769161, -7, -1, -28, 21, 8, 15);
      s.box(cream, -7, 3.44, -28, 8, 3.4, 4);
      for (const dx of [-4, -1.3, 1.3, 4]) {
        const h = Math.abs(dx) === 4 ? 5.3 : 6.9;
        s.post(cream, -7 + dx, h / 2, -26, 1.9, h, 1.9);
        s.peak(0x465b82, -7 + dx, h + 1.1, -26, 3.4, 2.4, 3.4, 0.7);
        s.box(slate, -7 + dx, h - 0.86, -25.07, 0.4, 0.9, 0.14);
      }
      break;
    case 'viaduct':
      s.box(0xbc8767, 0, 4.6, -25, 82, 0.86, 2.8);
      for (let x = -40; x < 40; x += 8) {
        s.box(0xbc8767, x, 1.95, -25, 1.55, 5, 2.55);
        for (let j = 0; j < 11; j++) {
          const a = Math.PI * (j + 0.5) / 11;
          s.box(0xddb38c, x + 4 + 3.69 * Math.cos(a), 0.72 + 3.69 * Math.sin(a), -25, 1.07, 1.22, 2.7, 0, 0, a);
        }
      }
      break;
    case 'mesa':
      for (const [x, h, w] of [[-13, 6, 6], [-8, 4, 3], [4, 3, 11], [14, 8, 4]]) {
        s.hill(0xbd603b, x, 0, -26, w * 2.3, h * 1.4, w * 2);
        s.post(0xb75938, x, h / 2, -26, w, h, w);
        s.post(0xe69355, x, h - 0.44, -26, w + 0.25, 0.58, w + 0.25);
      }
      break;
    case 'peaks':
    case 'volcano':
      for (const [x, h] of [[-10, 11], [3, 8], [14, 12]]) {
        s.peak(0x6d7982, x, h / 2, -36, 29, h, 29, 0.71);
        s.peak(sight === 'peaks' ? 0xfff9f2 : 0xd95330, x, h * 0.83, -36, 10.3, h * 0.35, 10.3, 0.71);
      }
      break;
    case 'circuit':
      for (let i = -26; i <= 26; i++) {
        s.box(i % 2 ? red : cream, i * 1.5, 0.27, -6, 1.5, 0.54, 0.5);
        s.box(i % 2 ? red : cream, i * 1.5, 0.01, 3.9, 1.5, 0.02, 0.62);
      }
      for (let i = 0; i < 9; i++) s.box(i % 3 ? 0x457a9c : cream, 0, i * 0.39, -15 - i, 48, 0.5, 1.12);
      for (let i = -3; i <= 3; i++) s.box(slate, i * 7.8, 3, -23, 0.33, 6, 0.33);
      s.box(cream, 0, 6.3, -20, 49, 0.4, 9, 0, -0.19);
      break;
    case 'station':
      s.box(0xb55c43, 0, 3.1, -19, 25, 6.2, 7);
      s.box(cream, 0, 6.2, -19, 25.6, 0.4, 7.6);
      for (const x of [-9, -3, 3, 9]) {
        s.box(cream, x, 2.37, -15.5, 5.5, 4.74, 0.3);
        s.box(0xb02329, x, 2.2, -15.28, 5, 4.4, 0.22);
        for (const u of [-1.6, 0, 1.6]) s.box(slate, x + u, 3.2, -15.1, 1.32, 0.82, 0.15);
      }
      break;
  }
}

function airfield(s: Scenery) {
  for (let i = -10; i <= 10; i++) s.box(0xfaf2d8, i * 6, 0.005, -3.2, 3.6, 0.01, 0.24);
  // The other side of the apron, with a row of approach lights.
  for (let i = -9; i <= 9; i++) {
    s.post(0xb3372c, 3 * i, 0.47, 13, 0.12, 0.94, 0.12);
    s.post(0xffdb72, 3 * i, 1, 13, 0.32, 0.16, 0.32);
  }
  s.box(0xf3b84d, 0, 0.005, 4, 115, 0.01, 0.18);
  for (const x of [-23, -10, 16, 29]) {
    s.box(0x9babb0, x, 2.2, -24, 12, 4.4, 10);
    s.box(0x374458, x, 1.9, -18.94, 10.4, 3.8, 0.12);
    s.box(0x697b86, x, 4.5, -24, 12.45, 0.34, 10.7);
    s.box(0xc75236, x, 3.97, -18.8, 11.9, 0.28, 0.45);
  }
  s.post(0xe4dbce, 6, 3.4, -26, 2.4, 6.8, 2.4);
  s.post(0x465b6c, 6, 7.3, -26, 4.6, 1.4, 4.6);
  s.post(0xedece3, 6, 8.1, -26, 5, 0.3, 5);
  s.post(0xc04236, 6, 9.5, -26, 0.12, 3, 0.12);
}

function skyDisc(s: Scenery, kind: 'sun' | 'moon', x: number, y: number, z: number, size: number) {
  const disc = document.createElement('canvas');
  disc.width = disc.height = 256;
  const pen = disc.getContext('2d')!;
  const glow = pen.createRadialGradient(128, 128, 0, 128, 128, 128);
  const warm = kind === 'sun';
  glow.addColorStop(0, '#fff');
  glow.addColorStop(0.255, warm ? '#ffefac' : '#c6e8ff');
  glow.addColorStop(0.26, warm ? '#ffbb6599' : '#8fbaff8c');
  glow.addColorStop(0.49, warm ? '#ff92403d' : '#648dff35');
  glow.addColorStop(1, warm ? '#ff763300' : '#325fff00');
  pen.fillStyle = glow;
  pen.fillRect(0, 0, 256, 256);
  const map = new THREE.CanvasTexture(disc);
  map.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, fog: false, toneMapped: false, depthWrite: false }));
  sprite.position.set(x, y, z);
  sprite.scale.setScalar(size);
  s.root.add(sprite);
}

/** A ring of dark towers, with a different foreground for each of the three machines. */
function nightDistrict(s: Scenery, id: string, random: () => number) {
  const amber = 0xff7629, ice = 0x59dfff, alarm = 0xff283a;
  for (let i = 0; i < 68; i++) {
    const a = i * Math.PI / 34, radius = 37 + random() * 6;
    const x = Math.sin(a) * radius, z = Math.cos(a) * radius;
    const h = (1.4 + random() ** 2 * 8) * (id === MECH_ID ? 1.25 : 0.6);
    s.box(0x161b34, x, h / 2, z, 3.9, h, 4, a);
    if (i % 5 === 0) {
      s.post(0x272b43, x, h + 0.6, z, 0.08, 1.2, 0.08);
      s.lit(alarm, x, h + 1.2, z, 0.18, 0.16, 0.18);
    }
    const light = i % 3 ? 0x81bcff : amber;
    for (let y = 0.8; y < h - 0.3; y += 0.74) {
      for (let k = -2; k <= 2; k++) {
        if (random() < 0.57) continue;
        s.lit(light, x - Math.sin(a) * 2.03 + k * 0.6 * Math.cos(a), y,
          z - Math.cos(a) * 2.03 - k * 0.6 * Math.sin(a), 0.36, 0.19, 0.08, a);
      }
    }
  }
  // Moon, with a blue halo above the roofline.
  skyDisc(s, 'moon', id === TANK_ID ? 18 : -16, id === MECH_ID ? 14 : 9.5, -63, 16);
  for (let i = 0; i < 600; i++) {
    const a = random() * Math.PI * 2;
    s.lit(0xbde2ff, 62 * Math.cos(a), 4 + random() * 16, 62 * Math.sin(a), 0.1, 0.1, 0.1);
  }
  if (id === HUNTER_ID) {
    airfield(s);
    for (const x of [-23, -10, 16, 29]) {
      s.lit(ice, x, 3.72, -18.78, 10.1, 0.11, 0.16);
      s.lit(alarm, x, 4.77, -19, 0.23, 0.23, 0.23);
    }
    for (const side of [-1, 1]) for (let i = -18; i <= 18; i++) {
      s.lit(ice, i * 1.7, 0.04, side * 4.8, 0.38, 0.07, 0.08);
    }
  } else {
    // Blast walls and a foundry. Alternating red beacons pick out the chimney stacks.
    for (const side of [-1, 1]) for (let i = -13; i <= 13; i++) {
      s.box(0x46485a, i * 2.36, 0.35, side * 6, 2.3, 0.7, 0.54);
      s.lit(i % 4 ? amber : alarm, i * 2.36, 0.57, side * 5.72, 0.34, 0.08, 0.055);
    }
    for (const x of [-17, -8, 6, 19]) {
      const z = id === TANK_ID ? -21 : 18;
      s.post(0x434867, x, 1.75, z, 6, 3.5, 6);
      for (const y of [0.4, 3.28]) s.post(0x8990a6, x, y, z, 6.1, 0.16, 6.1);
      const h = 5 + random() * 3;
      s.post(0x35384a, x - 2, h / 2, z - 4, 0.95, h, 0.95);
      s.lit(alarm, x - 2, h, z - 4, 0.33, 0.23, 0.33);
      s.lit(amber, x, 2.97, z + 3, 1.42, 0.15, 0.09);
    }
    for (let i = 0; i < 140; i++) {
      const x = random() * 54 - 27, z = (i % 2 ? 1 : -1) * (7 + random() * 5);
      s.box(0x303344, x, 0.25, z, random() * 2, 0.35 + random() * 1.2, 0.9, random() * 6, random());
    }
  }
}

export function cardPlace(id: string) {
  const [place, sight, angle, dusk] = PLACES[id] ?? ['skyline'];
  const ocean = place === 'beach';
  const coast = place === 'quay' || place === 'riviera' || place === 'skyline';
  const city = place === 'square' || place === 'paris';
  let seed = 193;
  for (const c of id) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const night = place === 'night';
  const sunset = !night && (dusk ?? (place === 'skyline' || random() < 0.23));
  const haze = night ? 0x375692 : ocean ? 0xffb58b : sunset ? 0xffc7a2 : 0xe9f3f5;
  const s = new Scenery();
  const world = new THREE.Scene();
  world.fog = new THREE.FogExp2(haze, 0.016);
  const sky = new THREE.SphereGeometry(130, 48, ocean ? 96 : 36);
  const colors = new THREE.BufferAttribute(new Float32Array(sky.attributes.position.count * 3), 3);
  const horizon = new THREE.Color(haze), zenith = new THREE.Color(night ? 0x03051a : sunset ? 0x706baa : 0x4185d7);
  const color = new THREE.Color();
  for (let i = 0; i < colors.count; i++) {
    const y = sky.attributes.position.getY(i);
    color.lerpColors(horizon, zenith, THREE.MathUtils.smoothstep(y, -4, ocean ? 17 : night ? 19 : 25));
    colors.setXYZ(i, color.r, color.g, color.b);
  }
  sky.setAttribute('color', colors);
  s.root.add(new THREE.Mesh(sky, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, side: THREE.BackSide })));
  const road = street(place, random);
  if (coast || ocean) road.position.z = 70;
  s.root.add(road);
  if (night) nightDistrict(s, id, random);
  else if (ocean) beach(s, random);
  else for (let i = 0; i < 38; i++) {
    const a = i * 2 * Math.PI / 38;
    const height = (place === 'alpine' ? 9 : 4) * (0.6 + random());
    s.hill(place === 'desert' ? 0xe6a16c : 0x487983, 49 * Math.cos(a), -2, 49 * Math.sin(a), 23, 2 * height, 17, -a);
    if (i % 3 === 0) for (let j = -3; j <= 3; j++) {
      const puff = 1.1 + (3 - Math.abs(j)) * (0.45 + random());
      const x = 42 * Math.cos(a) - j * 1.65 * Math.sin(a), z = 42 * Math.sin(a) + j * 1.65 * Math.cos(a);
      s.hill(sunset ? 0xffdfc5 : 0xfffdf7, x, 5 + i % 6 + puff * 0.28, z, 4.8, puff, 4.8);
    }
  }
  if (coast) waterfront(s, random, sunset, sight === 'lighthouse');
  if (sight && ['windmill', 'wheel', 'castle', 'torii'].includes(sight)) {
    // Keep the tops of the taller silhouettes inside the card even with a low camera.
    const distant = new Scenery();
    landmark(distant, sight, coast);
    distant.finish();
    const scale = sight === 'castle' ? 0.61 : sight === 'wheel' ? 0.66 : sight === 'windmill' ? 0.74 : 0.91;
    distant.root.scale.setScalar(scale);
    distant.root.position.z = (scale - 1) * (coast ? 25 : 21);
    s.root.add(distant.root);
  } else if (sight) landmark(s, sight, coast);
  if (place === 'runway' && !sight) airfield(s);
  if (place === 'paris') monument(s, buildEiffelTower(1), EIFFEL_PALETTE, 0.021, -7, -30, 0.36);
  if (place === 'desert' && !sight) {
    for (const [x, z, size] of [[-9, -27, 21], [4, -31, 16], [19, -25, 12], [-18, 19, 17]]) {
      s.peak(0xe4ae72, x, size * 0.19, z, size * 0.72, size * 0.38, size * 0.72, 1.12);
    }
  }
  if (place === 'skyline') {
    for (let i = 0; i < 24; i++) {
      const x = (i - 12) * 3.2, h = 3 + random() * 6;
      s.box(0x444975, x, h / 2 - 1, -32, 3.15, h, 5);
      for (let floor = 1; floor < h - 1.5; floor++) s.box(random() > 0.5 ? 0xffda8b : 0x928faf, x, floor, -29.45, 2.6, 0.36, 0.2);
    }
  }
  if (place === 'square' && (!sight || sight === 'ostankino')) shops(s, random, sight ? -38 : -14, 7);
  const roadside = !night && !ocean && place !== 'runway';
  if (roadside && place !== 'desert') {
    // The row across the street faces the camera from the opposite direction.
    const opposite = new Scenery();
    shops(opposite, random, -16, 7);
    opposite.finish();
    opposite.root.rotation.y = Math.PI;
    s.root.add(opposite.root);
  }
  if (roadside) {
    const tree = trees(place);
    for (const side of [-1, 1]) {
      if (place !== 'desert') {
        s.box(city ? 0xddd2bb : 0xe6decb, 0, 0.08, side * 7.8, 86, 0.16, 4.4);
        if (!city) s.box(0xffedc4, 0, 0.005, side * 4.74, 80, 0.01, 0.12);
        if (coast && side < 0) {
          s.box(0xe0c397, 0, 0.29, -9.83, 86, 0.26, 0.34);
          s.box(0xffedcd, 0, 0.46, -9.83, 86, 0.1, 0.48);
        }
      }
      for (let i = -4; i <= 4; i++) {
        const x = i * (sight ? 8.4 : 6.7) + random() * 1.7;
        if (!i || (place === 'desert' && Math.abs(i) < 3)) continue;
        const scale = 0.27 + random() * 0.18;
        s.add(tree, 0xffffff, x, place === 'desert' ? 0 : 0.16, side * 7.9, scale, scale, scale, random() * 6);
      }
      // A third and fourth view down the street, past the end of the road.
      if (place !== 'desert') for (let i = -4; i <= 4; i++) {
        const scale = 0.3 + random() * 0.24;
        s.add(tree, 0xffffff, side * (23 + random() * 4), Math.abs(i) > 2 ? 0.16 : 0, i * 2.35, scale, scale, scale, random() * 6);
      }
    }
  }
  s.finish();
  // Place the landmark beside the subject in the opening view.
  const yaw = angle ?? (place === 'paris' ? 0.055 : 0);
  const sun = new THREE.DirectionalLight(night ? 0x759cff : sunset ? 0xffd0a6 : 0xfff1de, night ? 0.72 : 2.1);
  if (ocean) sun.position.set(-4, 3.5, -2.5).multiplyScalar(5);
  else sun.position.set(random() < 0.5 ? -4 : 4, sunset ? 3 : 6, 4).multiplyScalar(5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -24, right: 24, bottom: -24, top: 24, far: 85 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.normalBias = 0.045;
  sun.shadow.autoUpdate = false;
  sun.shadow.needsUpdate = true;
  world.add(s.root, sun, night ? new THREE.HemisphereLight(0x638ced, 0x563554, 0.65) : new THREE.HemisphereLight(0xfffbf4, 0xc3b3aa, 2.1));

  const axis = new THREE.Vector3(0, 1, 0);
  return {
    world, sunset, night,
    turn(angle: number, light: THREE.Vector3, lens: THREE.PerspectiveCamera) {
      // Orbit only the background camera. All static shadows can be baked once.
      lens.position.applyAxisAngle(axis, -yaw - angle);
      lens.rotateOnWorldAxis(axis, -yaw - angle);
      light.copy(sun.position).applyAxisAngle(axis, yaw + angle).normalize();
    },
    dispose() {
      sun.shadow.dispose();
      road.material.map?.dispose();
      s.root.traverse(obj => {
        if (obj instanceof THREE.Sprite) { obj.material.map?.dispose(); obj.material.dispose(); }
        if (obj instanceof THREE.InstancedMesh) obj.dispose();
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          obj.material.dispose();
        }
      });
    },
  };
}
