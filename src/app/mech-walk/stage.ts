import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { offsetPosition, type Position } from '@/game/VehicleController';
import { DINO_CHASSIS, DINO_PAINT, DINO_SCALE, type ChassisPart } from '@/game/mech/MechSpec';
import { scaleGaitChassis } from '@/game/mech/legIK';
import { kmhToMs, msToKmh } from '@/game/units';
import { buildDinoMech, buildMech } from '@/rendering/mech/mechModel';
import { MechRig } from '@/rendering/mech/MechRig';
import { eastNorth } from '@/rendering/vehicleLayer/geo';

// The dinosaur shares Trekker's bones. The sliders use world metres.
export const dinosaur = {
  ...scaleGaitChassis(DINO_CHASSIS, DINO_SCALE), id: 'dino', name: 'Тирексозавр',
};

export function defaults(c: ChassisPart) {
  return {
    chassis: c.id, speed: msToKmh(c.speed), length: 2 * c.stride, width: c.stanceWidth ?? c.hipWidth,
    lift: c.lift, bob: c.bob, sway: c.sway,
  };
}
export type Settings = ReturnType<typeof defaults>;
export type Reading = { cadence: number; length: number };
export const views = { '3/4': -58, 'Сбоку': -90, 'Спереди': 0, 'Сзади': 180, 'Голова': -64 };
export type View = keyof typeof views;

const approach = (value: number, target: number, limit: number) =>
  value + THREE.MathUtils.clamp(target - value, -limit, limit);

// Keep the current swing intact when a slider jumps across its entire range.
// Limit the change in reach by distance travelled, even at a slow walk.
export function tuneChassis(c: ChassisPart, s: Settings, dt: number) {
  const scale = s.chassis === dinosaur.id ? DINO_SCALE : 1;
  c.speed = approach(c.speed, kmhToMs(s.speed), (scale > 1 ? 18 : 5) * dt);
  c.stride = approach(c.stride, s.length / 2, 0.28 * dt * c.speed);
  c.stanceWidth = approach(c.stanceWidth ?? c.hipWidth, s.width, 4 * dt * scale);
  c.lift = approach(c.lift, s.lift, 2 * dt * scale);
  c.bob = approach(c.bob, s.bob, dt * scale);
  c.sway = approach(c.sway, s.sway, dt * scale);
}

export function previewRig(chassis: string) {
  const dino = chassis === dinosaur.id;
  const model = dino ? buildDinoMech(DINO_PAINT) : buildMech({ chassis });
  // The catalogue is shared with the game. Only this rig owns the edited values.
  model.build.chassis = { ...model.build.chassis, id: chassis };
  return new MechRig(model);
}

// The floor moves back exactly as far as the
// drive travels, so a planted foot stays over the same point on the grid.
function floor() {
  const ground = new THREE.Group();
  const grid = new THREE.GridHelper(80, 80, 0x9ea8ae, 0x9ea8ae);
  grid.material.transparent = true;
  grid.material.opacity = 0.46;
  ground.add(grid);
  const marks: number[] = [];
  for (const sign of [-1, 1]) {
    const x = sign * 3.8;
    for (let i = -40; i < 40; i++) {
      const end = x + sign * (i % 4 === 0 ? 0.34 : 0.16);
      marks.push(x, 0, i, end, 0, i, x, 0, i, x, 0, i + 0.8);
    }
  }
  const lines = new THREE.BufferGeometry();
  lines.setAttribute('position', new THREE.Float32BufferAttribute(marks, 3));
  ground.add(new THREE.LineSegments(lines, new THREE.LineBasicMaterial({ color: 0xc97448 })));
  return ground;
}

function dispose(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  root.traverse(part => {
    if (!(part instanceof THREE.Mesh || part instanceof THREE.Line)) return;
    if (!part.userData.shared) part.geometry.dispose();
    for (const m of Array.isArray(part.material) ? part.material : [part.material]) materials.add(m);
  });
  materials.forEach(m => m.dispose());
}

export function startStage(
  canvas: HTMLCanvasElement,
  controls: { settings: Settings; playing: boolean; rate: number },
  onStep: (reading: Reading | null) => void,
  onOrbit: () => void,
) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe9edf0);
  scene.fog = new THREE.Fog(scene.background, 24, 46);
  const dino = controls.settings.chassis === dinosaur.id;
  const metresPerCell = dino ? 10 : 1;
  const grid = floor();
  const subject = new THREE.Group();
  subject.scale.setScalar(1 / metresPerCell);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.ShadowMaterial({ opacity: 0.24 }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -0.02;
  shadow.receiveShadow = true;
  const key = new THREE.DirectionalLight(0xfff1de, 2.5);
  key.position.set(-6, 12, 7);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.5, far: 40 });
  key.shadow.camera.updateProjectionMatrix();
  const rim = new THREE.DirectionalLight(0xd0e6ff, 2);
  rim.position.set(6, 5, -4);
  scene.add(subject, grid, shadow, key, rim, new THREE.HemisphereLight(0xf6faff, 0x9f958b, 1.8));

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
  const orbit = new OrbitControls(camera, canvas);
  orbit.enablePan = false;
  orbit.maxDistance = 36;
  orbit.minPolarAngle = 0.25;
  orbit.maxPolarAngle = Math.PI / 2;
  let dirty = true;
  orbit.addEventListener('change', () => { dirty = true; });
  orbit.addEventListener('start', onOrbit);
  let followHead = false;
  const focus = new THREE.Vector3();
  function trackHead() {
    const head = rig.model.dino?.head;
    if (!head) return;
    head.localToWorld(focus.set(0, 0.72, 0.9));
    camera.position.sub(orbit.target).add(focus);
    orbit.target.copy(focus);
  }
  function view(name: View) {
    followHead = name === 'Голова';
    orbit.minDistance = followHead ? 4 : 11;
    if (followHead) trackHead();
    else orbit.target.set(0, dino ? 3.4 : 3.85, 0);
    const angle = THREE.MathUtils.degToRad(views[name]);
    const radius = followHead ? 6.6 : 25;
    camera.position.set(Math.sin(angle) * radius, followHead ? orbit.target.y + 0.72 : 8.4, Math.cos(angle) * radius);
    orbit.update();
  }
  const resize = new ResizeObserver(() => {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.zoom = Math.min(1, camera.aspect, h / (h + 60) + 0.09);
    camera.updateProjectionMatrix();
    dirty = true;
  });
  resize.observe(canvas);

  const origin: Position = [0, 0];
  const dt = 1 / 60;
  let rig: MechRig, last: { time: number; position: Position } | null = null;
  let time = 0, distance = 0;
  function changeChassis() {
    if (rig) {
      subject.remove(rig.model.root);
      dispose(rig.model.root);
    }
    rig = previewRig(controls.settings.chassis);
    subject.add(rig.model.root);
    last = null;
    onStep(null);
    advance();
  }
  function advance() {
    const c = rig.gaitChassis;
    tuneChassis(c, controls.settings, dt);
    time += dt;
    distance += c.speed * dt;
    grid.position.z = -(distance / metresPerCell % 4);
    rig.update(dt, offsetPosition(origin, 0, distance), 0, 0, c.speed, () => 0, null);
    if (rig.stomp) {
      const position = rig.stomp.position;
      if (last) onStep({ cadence: 1 / (time - last.time), length: eastNorth(last.position, position).north });
      last = { time, position };
    }
    dirty = true;
  }
  changeChassis();
  view('3/4');
  let then = performance.now(), bank = 0;
  renderer.setAnimationLoop(now => {
    if (rig.model.build.chassis.id !== controls.settings.chassis) changeChassis();
    if (controls.playing) {
      bank += Math.min(0.2, (now - then) / 1000) * controls.rate;
      while (bank >= dt) { advance(); bank -= dt; }
    }
    then = now;
    if (dirty) {
      if (followHead) trackHead();
      renderer.render(scene, camera);
    }
    dirty = false;
  });
  return {
    view, advance,
    dispose() {
      renderer.setAnimationLoop(null);
      resize.disconnect();
      orbit.dispose();
      key.shadow.dispose();
      dispose(scene);
      renderer.dispose();
    },
  };
}
