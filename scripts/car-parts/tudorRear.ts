import * as THREE from 'three';
import { stylePresets } from '../../src/app/wheels/stylePresets.ts';
import { defaultWheelStyle, type WheelStyle } from '../../src/rendering/vehicleLayer/wheel/wheelStyle.ts';
import { tinted, type Parts, type SpareWheel } from './parts.ts';

const spareStyle: WheelStyle = {
  ...defaultWheelStyle,
  ...stylePresets['ford-32-tudor'],
};

/** The Tudor's spare wheel and tail lamps. `middle`: for its middle model (45-140 m off), in a tenth of the triangles. */
export function tudorParts(box: THREE.Box3, middle: boolean): Parts {
  const { x: length, z: width } = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3()).z;
  const rear = box.max.x;
  const floor = box.min.y;
  const fittings = new THREE.Group();
  fittings.scale.setScalar(length);
  fittings.position.set(rear, floor, center);

  const paintedSteel = '#253044', bezel = '#adb2b8', lens = '#8f1520';
  const parts: Parts = { matte: [], bright: [] };
  function mesh(geometry: THREE.BufferGeometry, color: string) {
    const part = new THREE.Mesh(tinted(geometry, color));
    part.userData.finish = color === bezel ? 'bright' : 'matte';
    return part;
  }
  const vertical = new THREE.Vector3(0, 1, 0);

  // the near model's spare is built in the game, in the wheels' style (scene extras spareWheel);
  // the middle one, seen from 45 m, keeps a rough one of its own
  const spare = middle ? spareWheel() : new THREE.Group();
  spare.position.set(-0.049, 0.242, 0);
  spare.rotation.set(0, Math.PI / 2, 0.13, 'ZYX');
  spare.scale.setScalar(0.103);
  fittings.add(spare);

  const carrier = mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.058, middle ? 6 : 16), paintedSteel);
  carrier.position.set(-0.086, 0.242, 0);
  carrier.rotation.z = Math.PI / 2;
  fittings.add(carrier);

  for (const side of [-1, 1]) {
    const across = side * width / length;
    const bracket = new THREE.CubicBezierCurve3(
      new THREE.Vector3(-0.15, 0.137, across * 0.22),
      new THREE.Vector3(-0.109, 0.106, across * 0.22),
      new THREE.Vector3(-0.054, 0.105, across * 0.23),
      new THREE.Vector3(-0.014, 0.125, across * 0.23),
    );
    fittings.add(mesh(new THREE.TubeGeometry(bracket, middle ? 3 : 8, 0.0065, middle ? 3 : 6, false), paintedSteel));

    const socket = new THREE.Vector3(-0.042, 0.12, across * 0.36);
    const head = new THREE.Vector3(-0.02, 0.163, across * 0.405);
    const stem = new THREE.CubicBezierCurve3(
      socket,
      new THREE.Vector3(socket.x, socket.y + 0.011, socket.z),
      new THREE.Vector3(head.x, head.y - 0.016, head.z),
      head,
    );
    fittings.add(mesh(new THREE.TubeGeometry(stem, middle ? 2 : 8, 0.0031, middle ? 3 : 8, false), paintedSteel));

    const lamp = new THREE.Group();
    lamp.position.copy(head);
    lamp.quaternion.setFromUnitVectors(vertical, new THREE.Vector3(1, 0.04, side * 0.22).normalize());
    const housing = mesh(new THREE.CylinderGeometry(0.0134, 0.0085, 0.011, middle ? 8 : 20), paintedSteel);
    const ring = mesh(new THREE.CylinderGeometry(0.0136, 0.0136, 0.0035, middle ? 8 : 20), bezel);
    ring.position.y = 0.006;
    const glass = mesh(new THREE.SphereGeometry(0.0116, middle ? 6 : 20, middle ? 4 : 10), lens);
    glass.position.y = 0.008;
    glass.scale.y = 0.26;
    lamp.add(housing, ring, glass);
    fittings.add(lamp);
  }
  fittings.updateMatrixWorld(true);
  if (!middle) {
    const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3();
    spare.matrixWorld.decompose(position, quaternion, scale);
    parts.spare = { position: position.toArray(), quaternion: quaternion.toArray(), radius: scale.x, width: SPARE_WIDTH } satisfies SpareWheel;
  }
  fittings.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    parts[child.userData.finish as "matte" | "bright"].push(child.geometry.applyMatrix4(child.matrixWorld));
  });
  return parts;
}

/** the spare's tyre, in its radii */
const SPARE_WIDTH = 0.34;

/** The middle model's spare: a unit wheel facing +Z, a tyre and a flat disc. */
function spareWheel() {
  const wheel = new THREE.Group();
  const add = (geometry: THREE.BufferGeometry, finish: keyof Parts) => {
    const part = new THREE.Mesh(geometry);
    part.userData.finish = finish;
    wheel.add(part);
  };
  add(tinted(new THREE.CylinderGeometry(1, 1, SPARE_WIDTH, 14).rotateX(Math.PI / 2).translate(0, 0, -SPARE_WIDTH / 2), '#161616'), 'matte');
  add(tinted(new THREE.CircleGeometry(spareStyle.rim, 12).translate(0, 0, 0.02), new THREE.Color(spareStyle.metal).multiplyScalar(0.55)), 'bright');
  return wheel;
}
