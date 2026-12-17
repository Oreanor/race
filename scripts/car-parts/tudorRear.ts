import * as THREE from 'three';
import { stylePresets } from '../../src/app/wheels/stylePresets.ts';
import { wheelGeometry } from '../../src/rendering/vehicleLayer/wheel/wheelModel.ts';
import { defaultWheelStyle, type WheelStyle } from '../../src/rendering/vehicleLayer/wheel/wheelStyle.ts';
import { tinted, type Parts } from './parts.ts';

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

  const spare = spareWheel(middle);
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
  fittings.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    parts[child.userData.finish as keyof Parts].push(child.geometry.applyMatrix4(child.matrixWorld));
  });
  return parts;
}

/** A unit wheel facing +Z: the rubber and what is dark behind the disc matte, the metal bright. */
function spareWheel(middle: boolean) {
  const wheel = new THREE.Group();
  const add = (geometry: THREE.BufferGeometry, finish: keyof Parts) => {
    const part = new THREE.Mesh(geometry);
    part.userData.finish = finish;
    wheel.add(part);
  };
  if (middle) {
    add(tinted(new THREE.CylinderGeometry(1, 1, 0.34, 14).rotateX(Math.PI / 2).translate(0, 0, -0.17), '#161616'), 'matte');
    add(tinted(new THREE.CircleGeometry(spareStyle.rim, 12).translate(0, 0, 0.02), new THREE.Color(spareStyle.metal).multiplyScalar(0.55)), 'bright');
    return wheel;
  }
  const whole = wheelGeometry(spareStyle, 0.34), rubber = whole.groups[0].count;
  for (const [start, end, finish] of [[0, rubber, 'matte'], [rubber, whole.attributes.position.count, 'bright']] as const) {
    const geometry = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color']) {
      const { array } = whole.getAttribute(name);
      geometry.setAttribute(name, new THREE.BufferAttribute(array.slice(start * 3, end * 3), 3));
    }
    add(geometry, finish);
  }
  return wheel;
}
