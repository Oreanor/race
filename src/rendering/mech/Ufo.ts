import * as THREE from 'three';
import { UFO_BEAM_RADIUS, UFO_RADIUS, type UfoPhase } from '@/game/events/Invasion';

export function buildUfoShadow() {
  const size = 96;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const radius = Math.hypot(2 * (x + 0.5) / size - 1, 2 * (y + 0.5) / size - 1);
    const value = Math.round(255 * (1 - THREE.MathUtils.smoothstep(radius, 0.72, 1)));
    data.fill(value, (y * size + x) * 4, (y * size + x + 1) * 4);
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function chromeEnvironment() {
  const width = 128, height = 64;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = y / (height - 1), u = x / width;
    const sky = THREE.MathUtils.smoothstep(v, 0.46, 0.62);
    const horizon = Math.exp(-((v - 0.53) ** 2) * 640);
    const cloud = Math.pow(Math.max(0, Math.cos((u - 0.23) * Math.PI * 2)), 14) * Math.exp(-((v - 0.78) ** 2) * 48);
    const ground = (0.5 + 0.5 * Math.sin(u * 42)) * (1 - sky);
    const i = (y * width + x) * 4;
    pixels[i] = Math.min(255, 46 + 86 * sky + 100 * horizon + 105 * cloud + ground * 30);
    pixels[i + 1] = Math.min(255, 52 + 117 * sky + 90 * horizon + 88 * cloud + ground * 34);
    pixels[i + 2] = Math.min(255, 54 + 163 * sky + 76 * horizon + 68 * cloud + ground * 21);
    pixels[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(pixels, width, height);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function buildUfo(paint?: { primary: string; accent: string }) {
  const hull = new THREE.Group();
  const envMap = chromeEnvironment();
  const chrome = (color: string, reflectivity: number) => new THREE.MeshPhongMaterial({
    color, envMap, combine: THREE.MixOperation, reflectivity, shininess: 125, specular: '#f6faff', flatShading: true,
  });
  const metal = chrome(paint?.accent ?? '#bccad3', paint ? 0.34 : 0.92);
  const trim = chrome(paint?.primary ?? '#697982', paint ? 0.27 : 0.74);
  const dark = chrome('#334751', 0.48);
  const core = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 1.45, 2.4) });
  const stripe = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.44, 0.97, 1.85) });
  const band = (top: number, bottom: number, low: number, high: number, material: THREE.Material) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(top, bottom, high - low, 20), material);
    mesh.position.y = (high + low) / 2;
    hull.add(mesh);
  };
  band(UFO_RADIUS, 33, -6, -1, trim);
  band(UFO_RADIUS, UFO_RADIUS, -1, 1, paint ? trim : dark);
  band(22, UFO_RADIUS, 1, 9, metal);
  band(14, 22, 9, 12.5, dark);
  band(9, 14, 12.5, 13, metal);
  band(30, 22, -9.5, -6, dark);
  band(17, 15, -11.5, -9.5, trim);
  band(15, 11, -12.5, -11.5, core);
  band(8, 10, 13, 14, stripe);

  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(4.8, 1.25, 0.7), stripe, 20);
  const lamp = new THREE.Object3D();
  for (let i = 0; i < lamps.count; i++) {
    const angle = (i + 0.5) * Math.PI * 2 / lamps.count;
    lamp.position.set(Math.sin(angle) * 36.3, -4.7, Math.cos(angle) * 36.3);
    lamp.rotation.set(0.26, angle, 0, 'YXZ');
    lamp.updateMatrix();
    lamps.setMatrixAt(i, lamp.matrix);
  }
  hull.add(lamps);

  const beam = new THREE.Group();
  const light = (color: THREE.ColorRepresentation) => new THREE.MeshBasicMaterial({
    color, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
  });
  const halo = light(new THREE.Color(0.21, 0.75, 1.85));
  const bright = light(new THREE.Color(1.55, 1.98, 2.7));
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(3.5, UFO_BEAM_RADIUS, 1, 32, 1, true).translate(0, -0.5, 0), halo);
  const inner = new THREE.Mesh(new THREE.CylinderGeometry(2, 12.5, 1, 24, 1, true).translate(0, -0.5, 0), bright);
  const ring = new THREE.Mesh(new THREE.RingGeometry(UFO_BEAM_RADIUS - 0.9, UFO_BEAM_RADIUS, 48).rotateX(-Math.PI / 2), light('#91d9ff'));
  for (const mesh of [shaft, inner, ring]) { mesh.renderOrder = 8; mesh.frustumCulled = false; beam.add(mesh); }
  beam.visible = false;

  const lightning = Array.from({ length: 2 }, () => {
    const ball = new THREE.Group();
    const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(0.5, 2), light('#73c6ff'));
    shell.material.opacity = 0.32;
    const nucleus = new THREE.Mesh(new THREE.IcosahedronGeometry(0.25, 2), new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.72, 1.7, 2.7),
    }));
    ball.add(shell, nucleus);
    const wire = new THREE.LineBasicMaterial({ color: '#cbf6ff', transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let arc = 0; arc < 3; arc++) {
      const points = Array.from({ length: 26 }, (_, i) => {
        const t = (i % 25) / 25 * Math.PI * 2;
        const radius = 0.45 + 0.075 * Math.sin(i % 25 * 3.9 + arc);
        return new THREE.Vector3(Math.cos(t) * radius, Math.sin(t) * radius, 0.1 * Math.sin(t * 4));
      });
      const bolt = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), wire);
      bolt.rotation.set(arc * 0.91, arc * 1.27, 0);
      ball.add(bolt);
    }
    ball.visible = false;
    return ball;
  });
  return {
    hull, beam, lightning,
    update(now: number, ground: number, phase: UfoPhase, showRing = true) {
      hull.rotation.y = now * 0.00014;
      core.color.setRGB(phase === 'hover' ? 0.6 : 1.6, 1.4 + 0.14 * Math.sin(now * 0.006), 2.6);
      beam.visible = phase !== 'hover';
      shaft.visible = inner.visible = phase === 'beam';
      const length = Math.max(1, -ground - 12);
      for (const column of [shaft, inner]) { column.position.y = -12; column.scale.y = length; }
      halo.opacity = 0.17 + 0.04 * Math.sin(now * 0.025);
      bright.opacity = 0.32 + 0.08 * Math.sin(now * 0.033);
      ring.position.y = ground + 0.3;
      ring.visible = showRing;
      ring.material.opacity = phase === 'charge' ? 0.48 + 0.28 * Math.sin(now * 0.011) : 0.85;
    },
  };
}
