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
  const width = 256, height = 128;
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const v = y / (height - 1), u = x / width;
    const sky = THREE.MathUtils.smoothstep(v, 0.48, 0.68);
    const skyline = Math.exp(-((v - 0.507) ** 2) * 710);
    const highlight = Math.pow(Math.max(0, Math.cos((u - 0.23) * Math.PI * 2)), 16) * Math.exp(-((v - 0.74) ** 2) * 70);
    const bounce = (0.5 + 0.5 * Math.cos((u + 0.15) * Math.PI * 2)) * Math.exp(-((v - 0.23) ** 2) * 44);
    const value = 31 + 170 * sky + 115 * skyline + 191 * highlight + 62 * bounce;
    const i = (y * width + x) * 4;
    pixels[i] = Math.min(255, value);
    pixels[i + 1] = Math.min(255, value + 2 * sky);
    pixels[i + 2] = Math.min(255, value + 4 * sky);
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
  const chrome = (color: string, roughness: number, metalness = 0.98) => new THREE.MeshStandardMaterial({
    color, envMap, envMapIntensity: 1.36, roughness, metalness,
  });
  const metal = chrome(paint?.accent ?? '#d6d7d9', paint ? 0.30 : 0.16, paint ? 0.72 : 0.98);
  const trim = chrome(paint?.primary ?? '#a9abad', paint ? 0.31 : 0.24, paint ? 0.72 : 0.98);
  const dark = chrome('#5d6165', 0.29);
  const core = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 1.45, 2.4), toneMapped: false });
  const stripe = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.42, 1.17, 2.3), toneMapped: false });
  const spill = new THREE.MeshBasicMaterial({
    color: '#74d7ff', transparent: true, opacity: 0.26, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  });
  const sweep = (shape: [number, number][], material: THREE.Material, spillWidth = 0) => {
    const curve = new THREE.CatmullRomCurve3(shape.map(([radius, y]) => new THREE.Vector3(radius, y, 0)));
    const profile = curve.getPoints((shape.length - 1) * 7).map(p => new THREE.Vector2(THREE.MathUtils.clamp(p.x, 0, UFO_RADIUS + spillWidth), p.y));
    hull.add(new THREE.Mesh(new THREE.LatheGeometry(profile, 112), material));
  };
  sweep([[0, -12.5], [10.5, -12.5], [13.7, -12.1], [15.1, -11.2]], core);
  sweep([[15.1, -11.2], [18, -10.9], [26, -8.9], [34, -6.5], [44, -3.8], [49.8, -1.5]], dark);
  sweep([[49.8, -1.5], [50, -0.9], [50, 0.45], [49.65, 1.25]], trim);
  sweep([[49.65, 1.25], [48, 2.6], [43, 4.8], [35, 7.1], [25, 9.8], [21, 11.35]], metal);
  sweep([[21, 11.35], [18, 12.7], [13.5, 13.75], [8, 14.25], [0, 14.4]], paint ? metal : trim);
  sweep([[7.7, 14.38], [6.8, 14.48], [0, 14.49]], stripe);
  sweep([[49.99, -0.95], [50.08, -0.74], [50.11, -0.56], [50, -0.40]], stripe, 0.12);
  sweep([[50, -1.40], [50.15, -0.87], [50.18, -0.46], [50, 0.02]], spill, 0.2);
  sweep([[8.12, 14.23], [7.8, 14.43], [6.9, 14.50]], spill);

  const lamps = new THREE.InstancedMesh(new THREE.BoxGeometry(3.2, 0.76, 0.53), stripe, 32);
  const lamp = new THREE.Object3D();
  for (let i = 0; i < lamps.count; i++) {
    const angle = (i + 0.5) * Math.PI * 2 / lamps.count;
    lamp.position.set(Math.sin(angle) * 47.1, -1.65, Math.cos(angle) * 47.1);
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
      const lightPower = 1 + 0.12 * Math.sin(now * 0.0035);
      stripe.color.setRGB(0.43 * lightPower, 1.17 * lightPower, 2.3 * lightPower);
      spill.opacity = 0.25 * lightPower;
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
