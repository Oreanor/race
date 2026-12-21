import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { cars, vehicleName } from '@/config/vehicle.config.ts';
import { BATTLE_TANK_PATH, DINO_PATH, DINO_RUN_MAX, MECH_PATH, TANK_PATH } from '@/game/mech/MechSpec.ts';
import { msToKmh } from '@/game/units.ts';
import { setLang } from '@/i18n/index.ts';
import { loadSculptureParts } from '@/rendering/mech/walkerParts.ts';
import { disposeObject, loadCar } from '@/rendering/vehicleLayer/carModel.ts';
import { wheeledModel } from '@/rendering/vehicleLayer/wheel/carWheels.ts';

const PAPER = '#f7f5ef';
const INK = '#302e28';
const RULE = '#d7d0c3';
const RUST = '#923d2d';
const FONT = '"Georgia Pro Light", Georgia, "Times New Roman", serif';
const WIDTH = 2520;
const HEIGHT = 1848;
const MARGIN = 80;
const FRONT = { x: MARGIN, y: 60, width: 912, height: 636 };
const RIGHT = FRONT.x + FRONT.width + 48;
const SIDE = { x: RIGHT, y: FRONT.y, width: WIDTH - RIGHT - MARGIN, height: FRONT.height };
const TOP = { x: SIDE.x, y: 884, width: SIDE.width, height: 788 };
const HERO = { x: FRONT.x, y: 856, width: FRONT.width, height: 576 };
const AZIMUTH = THREE.MathUtils.degToRad(48);
const ELEVATION = THREE.MathUtils.degToRad(26);
const THREE_QUARTERS = new THREE.Vector3().setFromSphericalCoords(1, Math.PI / 2 - ELEVATION, AZIMUTH);
const SCULPTURES = { [MECH_PATH]: 'walker', [TANK_PATH]: 'tank', [BATTLE_TANK_PATH]: 'battleTank' };

function canvas(width, height) {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  return image;
}

// Measure the actual silhouettes. The empty corners of a rotated bounding box would
// leave a large margin around slender shapes like the worm and the dragon's tail.
function measure(model) {
  model.updateMatrixWorld(true);
  const bounds = new THREE.Box3();
  const angled = new THREE.Box3();
  const axes = new THREE.Matrix4().lookAt(THREE_QUARTERS, new THREE.Vector3(), THREE.Object3D.DEFAULT_UP);
  const view = axes.clone().transpose();
  const vertical = new THREE.Vector3().setFromMatrixColumn(axes, 1);
  let floor = Infinity;
  const point = new THREE.Vector3();
  const matrix = new THREE.Matrix4();
  model.traverseVisible(mesh => {
    if (!mesh.isMesh || !mesh.geometry.attributes.position) return;
    const count = mesh.isInstancedMesh ? mesh.count : 1;
    for (let i = 0; i < count; i++) {
      if (mesh.isInstancedMesh) {
        mesh.getMatrixAt(i, matrix);
        matrix.premultiply(mesh.matrixWorld);
      } else matrix.copy(mesh.matrixWorld);
      for (let j = 0; j < mesh.geometry.attributes.position.count; j++) {
        mesh.getVertexPosition(j, point).applyMatrix4(matrix);
        bounds.expandByPoint(point);
        floor = Math.min(floor, vertical.x * point.x + vertical.z * point.z);
        angled.expandByPoint(point.applyMatrix4(view));
      }
    }
  });
  if (bounds.isEmpty()) throw new Error('Empty model bounds');
  // The shadow of a raised head can extend below the feet and into the caption.
  angled.min.y = Math.min(angled.min.y, floor + vertical.y * bounds.min.y);
  const size = bounds.getSize(new THREE.Vector3());
  const face = angled.getSize(new THREE.Vector3());
  const heroScale = Math.min((HERO.width - 44) / face.x, (HERO.height - 44) / face.y);
  if (!Number.isFinite(heroScale) || heroScale <= 0) throw new Error('Invalid model bounds');
  return {
    size, center: bounds.getCenter(new THREE.Vector3()), span: size.length(),
    heroScale, heroCenter: angled.getCenter(new THREE.Vector3()).applyMatrix4(axes),
  };
}

// One scale keeps the front and side on the same baseline and the nose and
// tail vertically aligned between the side and top views.
function projectionScale({ x, y, z }) {
  return Math.min((FRONT.width - 40) / x, (FRONT.height - 32) / y,
    (SIDE.width - 40) / z, (TOP.height - 32) / x);
}

function drawProjection(ctx, renderer, scene, center, span, scale, area, direction, up) {
  const halfWidth = area.width / (2 * scale);
  const halfHeight = area.height / (2 * scale);
  const camera = new THREE.OrthographicCamera(-halfWidth, halfWidth, halfHeight, -halfHeight, 0.01, span * 5 + 2);
  camera.position.copy(center).addScaledVector(direction, span * 2 + 1);
  if (up) camera.up.copy(up);
  camera.lookAt(center);
  renderer.setSize(area.width, area.height, false);
  renderer.render(scene, camera);

  // A 1.4px ink contour follows the actual silhouette, including open wheel wells.
  const mask = canvas(area.width, area.height);
  const outline = mask.getContext('2d');
  outline.drawImage(renderer.domElement, 0, 0);
  outline.globalCompositeOperation = 'source-in';
  outline.fillStyle = '#312d28';
  outline.fillRect(0, 0, area.width, area.height);
  ctx.save();
  ctx.globalAlpha = 0.68;
  for (const [x, y] of [[-1.4, 0], [1.4, 0], [0, -1.4], [0, 1.4]]) {
    ctx.drawImage(mask, area.x + x, area.y + y);
  }
  ctx.restore();
  ctx.drawImage(renderer.domElement, area.x, area.y);
  return mask;
}

// Project the overhead silhouette back onto the ground under the three-quarter view.
// The plan's right axis is -Z and its down axis is +X.
function drawShadow(ctx, mask, scale, { center, size, heroCenter, heroScale }) {
  const offset = center.clone().sub(heroCenter);
  offset.y -= size.y / 2;
  const s = Math.sin(AZIMUTH), c = Math.cos(AZIMUTH), rise = Math.sin(ELEVATION);
  const x = (offset.x * c - offset.z * s) * heroScale;
  const y = ((offset.x * s + offset.z * c) * rise - offset.y * Math.cos(ELEVATION)) * heroScale;
  ctx.save();
  ctx.translate(HERO.x + HERO.width / 2 + x, HERO.y + HERO.height / 2 + y);
  ctx.scale(heroScale / scale, heroScale / scale);
  ctx.transform(s, -c * rise, c, s * rise, 0, 0);
  ctx.globalAlpha = 0.19;
  ctx.filter = 'blur(14px)';
  ctx.drawImage(mask, -mask.width / 2, -mask.height / 2);
  ctx.restore();
}

function line(ctx, x1, y1, x2, y2, color = RULE) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const quantity = (n, unit) => `${format.format(n)} ${unit}`;
function label(ctx, text, x, y, size, align = 'left', color = INK) {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.font = `${size}px ${FONT}`;
  ctx.fillText(text, x, y);
}

function drawSpecs(ctx, car) {
  const left = HERO.x, right = left + HERO.width;
  const title = vehicleName(car);
  ctx.font = `76px ${FONT}`;
  const size = Math.min(76, Math.floor(76 * (HERO.width - 143) / ctx.measureText(title).width));
  label(ctx, title, left - 2, 1487 + 0.33 * size, size, 'left', RUST);
  const end = left + ctx.measureText(title).width;
  line(ctx, end + 26, 1487, right - 106, 1487);
  label(ctx, '№ ' + car.id, right, 1498, 32, 'right', RUST);

  const first = [
    ['Длина', quantity(car.length, 'м')],
    ['Масса', quantity(car.mass, 'кг')],
    [car.path === DINO_PATH ? 'Скорость шага' : 'Макс. скорость', quantity(msToKmh(car.maxSpeed), 'км/ч')],
    ['Ускорение', quantity(car.acceleration, 'м/с²')],
  ];
  const second = [
    car.engine > 0 ? ['Объём двигателя', quantity(car.engine, 'л')]
      : car.path === DINO_PATH ? ['Скорость бега', quantity(msToKmh(DINO_RUN_MAX), 'км/ч')]
      : ['Запас хода', quantity(Math.round(car.fuel.tank / car.fuel.perKm), 'км')],
    ['Топливный бак', quantity(car.fuel.tank, 'л')],
    ['Расход', quantity(car.fuel.perKm * 100, 'л/100 км')],
    ['Прочность', quantity(car.maxHp, 'HP')],
  ];
  const gap = 58, column = (HERO.width - gap) / 2;
  for (const [rows, x] of [[first, left], [second, right - column]]) {
    rows.forEach(([key, value], i) => {
      const y = 1586 + i * 58;
      label(ctx, key, x, y, 34, 'left', '#625a4c');
      label(ctx, value, x + column, y, 36, 'right');
      if (i < rows.length - 1) line(ctx, x, y + 18, x + column, y + 18);
    });
  }
}

function drawLegend(ctx, scale) {
  for (const [area, title] of [[FRONT, 'Спереди'], [SIDE, 'Сбоку'], [TOP, 'Сверху']]) {
    label(ctx, title, area.x + area.width / 2, area.y + area.height + 70, 36, 'center');
  }
  const maxStep = 296 / scale;
  const decade = 10 ** Math.floor(Math.log10(maxStep));
  const step = [5, 2, 1].find(value => value * decade <= maxStep + 1e-8) * decade;
  const half = step * scale, base = 826;
  line(ctx, MARGIN, base, WIDTH / 2 - half - 60, base);
  line(ctx, WIDTH / 2 + half + 60, base, WIDTH - MARGIN, base);
  line(ctx, WIDTH / 2 - half, base, WIDTH / 2 + half, base, INK);
  for (let i = 0; i <= 2; i++) {
    const x = WIDTH / 2 + (i - 1) * half;
    line(ctx, x, base - 9, x, base + 9, INK);
    label(ctx, i === 2 ? quantity(2 * step, 'м') : format.format(i * step), x, base + 44, 30, 'center');
  }
}

function drawCard(ctx, renderer, scene, car, model) {
  const fit = measure(model);
  const { center, span, heroScale, heroCenter } = fit;
  const scale = projectionScale(fit.size);
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  drawProjection(ctx, renderer, scene, center, span, scale, FRONT, new THREE.Vector3(0, 0, 1));
  drawProjection(ctx, renderer, scene, center, span, scale, SIDE, new THREE.Vector3(1, 0, 0));
  const mask = drawProjection(ctx, renderer, scene, center, span, scale, TOP, new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
  drawShadow(ctx, mask, scale, fit);
  drawProjection(ctx, renderer, scene, heroCenter, span, heroScale, HERO, THREE_QUARTERS);
  drawSpecs(ctx, car);
  drawLegend(ctx, scale);
}

async function post(route, body) {
  const response = await fetch(route, { method: 'POST', body });
  if (!response.ok) throw new Error(await response.text());
}

export async function renderCards(ids) {
  const selected = ids.length ? ids.map(id => {
    const car = cars.find(item => item.id === id);
    if (!car) throw new Error(`Unknown vehicle ID: ${id}`);
    return car;
  }) : [...cars].sort((a, b) => Number(a.id) - Number(b.id));
  setLang('ru');
  const status = document.getElementById('status');
  const sheet = canvas(WIDTH, HEIGHT);
  document.body.append(sheet);
  const ctx = sheet.getContext('2d');
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setClearColor(0, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.94;
  const scene = new THREE.Scene();
  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const reflection = pmrem.fromScene(environment, 0.05);
  scene.environment = reflection.texture;
  scene.environmentIntensity = 0.7;
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0x929397, 1.46));
  const key = new THREE.DirectionalLight(0xfff6e8, 2.08);
  key.position.set(3.2, 5.5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xe4eeff, 0.86);
  rim.position.set(-4, 3, 1);
  scene.add(rim);

  try {
    for (const car of selected) {
      status.textContent = `${car.id} · ${vehicleName(car)}`;
      let model;
      try {
        // The game can dress an already visible rig asynchronously. A still must
        // wait for its geometry and texture before loadCar builds or clones it.
        const body = SCULPTURES[car.path];
        if (body) {
          const parts = await loadSculptureParts(body);
          if (!await parts.maps) throw new Error('Missing model texture');
        }
        model = await loadCar(car);
        let wheels = false;
        model.traverseVisible(part => {
          // Leave the model's own lamps intact. Game-only flashers float above
          // the open cab of the fire truck even with their glow switched off.
          if (part.userData.beacon) part.visible = false;
          if (part.userData.wheelStyle) wheels = true;
        });
        if (wheeledModel(car.path) && !wheels) throw new Error('Programmatic wheels failed to load');
        // Keep the game materials, including procedural liveries, glass and trim.
        scene.add(model);
        sheet.width=1250; sheet.height=1040;
ctx.fillStyle=PAPER;ctx.fillRect(0,0,1250,1040);
const {center,span}=measure(model);
for (const [i,dir] of [[0,[0.54,0.10,1]],[1,[1,0,0]]]) {
 drawProjection(ctx,renderer,scene,i?center:new THREE.Vector3(0,0.75,2.1),span,i?222:440,{x:0,y:i*520,width:1250,height:520},new THREE.Vector3(...dir).normalize());
}
        const slug = car.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vehicle';
        const png = await new Promise(resolve => sheet.toBlob(resolve, 'image/png'));
        if (!png) throw new Error('PNG encoding failed');
        await post(`/cards/${car.id}-${slug}.png`, png);
      } catch (error) {
        await post('/error', `${car.id} ${car.name}: ${error.stack || error}`);
      } finally {
        model?.removeFromParent();
        if (model) disposeObject(model);
      }
    }
    status.textContent = 'Готово';
  } finally {
    reflection.dispose();
    environment.dispose();
    pmrem.dispose();
    renderer.dispose();
  }
  await post('/done');
}


