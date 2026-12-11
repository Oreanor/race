import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { cars, vehicleName } from '@/config/vehicle.config.ts';
import { setLang } from '@/i18n/index.ts';
import { applyBeaconPower, loadCar } from '@/rendering/vehicleLayer/carModel.ts';
import { wheeledModel } from '@/rendering/vehicleLayer/wheel/carWheels.ts';

const PAPER = '#f7f5ef';
const INK = '#302e28';
const RULE = '#d7d0c3';
const FONT = '"Georgia Pro Light", Georgia, "Times New Roman", serif';
const WIDTH = 1800;
const HEIGHT = 1320;
const FRONT = { x: 63, y: 92, width: 570, height: 465 };
const SIDE = { x: 653, y: 92, width: 1086, height: 465 };
const TOP = { x: 653, y: 665, width: 1086, height: 545 };

function canvas(width, height) {
  const image = document.createElement('canvas');
  image.width = width;
  image.height = height;
  return image;
}

// Average only nearby texels within the same color. Intact contrast at a stripe, panel seam
// or badge must survive the pass, even when the adjoining paint has a mottled texture.
function evenPaint(source) {
  const image = source.image;
  const ratio = Math.min(1, 1200 / Math.max(image.width, image.height));
  const result = canvas(Math.round(image.width * ratio), Math.round(image.height * ratio));
  const ctx = result.getContext('2d', { willReadFrequently: true });
  const { width, height } = result;
  ctx.drawImage(image, 0, 0, width, height);
  const original = ctx.getImageData(0, 0, width, height);
  const filtered = ctx.createImageData(width, height);
  const samples = [[-3, 0], [3, 0], [0, -3], [0, 3], [-5, -5], [5, -5], [-5, 5], [5, 5]];
  const input = original.data;
  const output = filtered.data;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = input[i], g = input[i + 1], b = input[i + 2], alpha = input[i + 3];
      let sumR = 2 * r, sumG = 2 * g, sumB = 2 * b, total = 2;
      for (const [dx, dy] of samples) {
        const sx = x + dx, sy = y + dy;
        if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
        const j = (sy * width + sx) * 4;
        if (Math.abs(alpha - input[j + 3]) > 8) continue;
        const difference = Math.max(Math.abs(r - input[j]), Math.abs(g - input[j + 1]), Math.abs(b - input[j + 2]));
        const weight = Math.max(0, 1 - difference / 33);
        sumR += input[j] * weight;
        sumG += input[j + 1] * weight;
        sumB += input[j + 2] * weight;
        total += weight;
      }
      output[i] = sumR / total;
      output[i + 1] = sumG / total;
      output[i + 2] = sumB / total;
      output[i + 3] = alpha;
    }
  }
  ctx.putImageData(filtered, 0, 0);
  const texture = source.clone();
  // Texture.clone shares its Source with the original atlas. Give this copy its own pixels.
  texture.source = new THREE.Source(result);
  texture.needsUpdate = true;
  return texture;
}

function applyStudioFinish(model) {
  const textures = new Map();
  const replacements = new Map();
  let wheels = 0;
  model.traverseVisible(mesh => {
    if (!mesh.isMesh) return;
    if (mesh.userData.wheelStyle) wheels++;
    // The game builds tires and rims with separate finishes, which already react to this rig.
    if (mesh.userData.wheelStyle) return;
    const polished = material => {
      if (replacements.has(material)) return replacements.get(material);
      if (!material.isMeshPhongMaterial && !material.isMeshStandardMaterial) return material;
      if (material.transparent || material.wireframe) return material;
      // The textured GLBs enter the game through its Phong paint layer. Use a studio PBR
      // coat here while keeping the original UVs, colors and texture details.
      if (material.isMeshPhongMaterial && material.map?.image) {
        const source = material.map;
        if (!textures.has(source)) textures.set(source, evenPaint(source));
        const coat = new THREE.MeshPhysicalMaterial({
          color: material.color, map: textures.get(source), side: material.side,
          opacity: material.opacity, alphaTest: material.alphaTest, vertexColors: material.vertexColors,
          roughness: 0.38, metalness: 0.08, clearcoat: 0.6, clearcoatRoughness: 0.21,
          envMapIntensity: 0.57,
        });
        replacements.set(material, coat);
        return coat;
      }
      // Procedural vehicles already have solid colors. Tighten highlights on their painted
      // surfaces while leaving very dark rubber and other matte pieces alone.
      if (!material.color || material.color.getHSL({}).l < 0.1) return material;
      const coat = material.clone();
      coat.onBeforeCompile = material.onBeforeCompile;
      coat.customProgramCacheKey = material.customProgramCacheKey;
      if (coat.isMeshStandardMaterial && coat.roughness > 0.26) coat.roughness = Math.max(0.26, coat.roughness * 0.82);
      if (coat.isMeshPhongMaterial && coat.shininess < 100) coat.shininess = (coat.shininess + 100) / 2;
      replacements.set(material, coat);
      return coat;
    };
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(polished) : polished(mesh.material);
  });
  return { wheels, textures, replacements };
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
}

function line(ctx, x1, y1, x2, y2, color = RULE) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2, useGrouping: false });
const quantity = (n, unit) => `${format.format(n)} ${unit}`;
function drawLegend(ctx, car, scale) {
  function label(text, x, y, size, { align = 'left', color = INK, maxWidth } = {}) {
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.font = `${size}px ${FONT}`;
    if (maxWidth) ctx.fillText(text, x, y, maxWidth);
    else ctx.fillText(text, x, y);
  }
  for (const [area, title, y] of [[FRONT, 'Спереди', 596], [SIDE, 'Сбоку', 596], [TOP, 'Сверху', 1255]]) {
    label(title, area.x + area.width / 2, y, 25, { align: 'center' });
  }
  line(ctx, 72, 627, 1730, 627);
  const maxStep = 255 / scale;
  const decade = 10 ** Math.floor(Math.log10(maxStep));
  const step = ([5, 2, 1].find(value => value * decade <= maxStep + 1e-8) ?? 1) * decade;
  const zero = 74, base = 730;
  line(ctx, zero, base, zero + 2 * step * scale, base, INK);
  for (let i = 0; i <= 2; i++) {
    const x = zero + i * step * scale;
    line(ctx, x, base - 8, x, base + 8, INK);
    label(i === 2 ? quantity(2 * step, 'м') : format.format(i * step), x, 710, 24, { align: 'center' });
  }

  const title = vehicleName(car);
  ctx.font = `81px ${FONT}`;
  const titleSize = Math.min(81, Math.floor(515 * 81 / ctx.measureText(title).width));
  label(title, 70, 833, titleSize, { color: '#923d2d', maxWidth: 515 });
  label('Игровые характеристики', 73, 885, 27, { color: '#625a4c' });
  const stats = [
    ['Длина по конфигу', quantity(car.length, 'м')],
    ['Масса', quantity(car.mass, 'кг')],
    ['Максимальная скорость', quantity(car.maxSpeed * 3.6, 'км/ч')],
    ['Ускорение', quantity(car.acceleration, 'м/с²')],
    ...(car.engine > 0 ? [['Объём двигателя', quantity(car.engine, 'л')]] : []),
    ['Топливный бак', quantity(car.fuel.tank, 'л')],
    ['Расход топлива', quantity(car.fuel.perKm * 100, 'л/100 км')],
    ['Прочность', quantity(car.maxHp, 'HP')],
  ];
  stats.forEach(([key, value], i) => {
    const y = 935 + i * 41;
    label(key, 73, y, 29);
    label(value, 584, y, 29, { align: 'right' });
    if (i < stats.length - 1) line(ctx, 73, y + 11, 584, y + 11);
  });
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
  renderer.toneMappingExposure = 0.82;
  const scene = new THREE.Scene();
  const environment = new RoomEnvironment();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const reflection = pmrem.fromScene(environment, 0.05);
  scene.environment = reflection.texture;
  scene.environmentIntensity = 0.7;
  scene.add(new THREE.HemisphereLight(0xfffaf0, 0x929397, 1.05));
  const key = new THREE.DirectionalLight(0xfff6e8, 1.65);
  key.position.set(3.2, 5.5, 4);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xe4eeff, 0.8);
  rim.position.set(-4, 3, -2.5);
  scene.add(rim);

  try {
    for (const car of selected) {
      status.textContent = `${car.id} · ${vehicleName(car)}`;
      let model, finish;
      try {
        model = await loadCar(car);
        applyBeaconPower(model, false);
        model.updateMatrixWorld(true);
        const bounds = new THREE.Box3();
        model.traverseVisible(part => {
          if (!part.isMesh || !part.geometry?.getAttribute('position')) return;
          if (part.isInstancedMesh) {
            part.computeBoundingBox();
            bounds.union(part.boundingBox.clone().applyMatrix4(part.matrixWorld));
          } else {
            if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
            bounds.union(part.geometry.boundingBox.clone().applyMatrix4(part.matrixWorld));
          }
        });
        if (bounds.isEmpty()) throw new Error('Empty model bounds');
        const center = bounds.getCenter(new THREE.Vector3());
        const { x, y, z } = bounds.getSize(new THREE.Vector3());
        const scale = Math.min((FRONT.width - 46) / x, (FRONT.height - 44) / y, (SIDE.width - 66) / z, (TOP.height - 22) / x);
        if (!Number.isFinite(scale)) throw new Error('Invalid model scale');
        finish = applyStudioFinish(model);
        if (wheeledModel(car.path) && !finish.wheels) throw new Error('Programmatic wheels failed to load');
        scene.add(model);
        ctx.fillStyle = PAPER;
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        const span = Math.max(x, y, z);
        drawProjection(ctx, renderer, scene, center, span, scale, FRONT, new THREE.Vector3(0, 0, 1));
        drawProjection(ctx, renderer, scene, center, span, scale, SIDE, new THREE.Vector3(1, 0, 0));
        drawProjection(ctx, renderer, scene, center, span, scale, TOP, new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0));
        drawLegend(ctx, car, scale);
        const slug = car.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vehicle';
        const png = await new Promise(resolve => sheet.toBlob(resolve, 'image/png'));
        if (!png) throw new Error('PNG encoding failed');
        await post(`/cards/${car.id}-${slug}.png`, png);
      } catch (error) {
        await post('/error', `${car.id} ${car.name}: ${error.stack || error}`);
      } finally {
        model?.removeFromParent();
        for (const material of finish?.replacements.values() ?? []) material.dispose();
        for (const texture of finish?.textures.values() ?? []) texture.dispose();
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
