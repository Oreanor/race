import * as THREE from 'three';
import { stylePresets } from '../../app/wheels/stylePresets.ts';
import { cityHaze } from '../cityHaze.ts';
import { metalSheen } from '../metalSheen.ts';
import { wheelGeometry, wheelMaterials } from './wheel/wheelModel.ts';
import { defaultWheelStyle, type WheelStyle } from './wheel/wheelStyle.ts';

const spareStyle: WheelStyle = {
  ...defaultWheelStyle,
  ...stylePresets['ford-32-tudor'],
};

/** Mount the Tudor's rear fittings in model space after measuring the original body. */
export function addTudorRear(model: THREE.Group, box: THREE.Box3) {
  const { x: length, z: width } = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3()).z;
  const rear = box.max.x;
  const floor = box.min.y;
  const fittings = new THREE.Group();
  fittings.name = 'Tudor rear fittings';
  fittings.scale.setScalar(length);
  fittings.position.set(rear, floor, center);
  model.add(fittings);

  const paintedSteel = cityHaze(new THREE.MeshPhongMaterial({ color: '#253044', shininess: 28 }));
  const bezel = metalSheen(cityHaze(new THREE.MeshPhongMaterial({ color: '#adb2b8', shininess: 85 })), 0.4, 0.35);
  const lens = cityHaze(new THREE.MeshPhongMaterial({
    color: '#8f1520', emissive: '#410407', emissiveIntensity: 0.38, shininess: 52,
  }));
  const vertical = new THREE.Vector3(0, 1, 0);

  const spare = new THREE.Mesh(wheelGeometry(spareStyle, 0.34), wheelMaterials(spareStyle));
  spare.name = 'Rear spare wheel';
  spare.userData.wheelStyle = spareStyle;
  spare.position.set(-0.049, 0.242, 0);
  spare.rotation.set(0, Math.PI / 2, 0.13, 'ZYX');
  spare.scale.setScalar(0.103);
  fittings.add(spare);

  const carrier = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.058, 16), paintedSteel);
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
    fittings.add(new THREE.Mesh(new THREE.TubeGeometry(bracket, 8, 0.0065, 6, false), paintedSteel));

    const socket = new THREE.Vector3(-0.042, 0.12, across * 0.36);
    const head = new THREE.Vector3(-0.015, 0.184, across * 0.417);
    const stem = new THREE.CubicBezierCurve3(
      socket,
      new THREE.Vector3(socket.x, socket.y + 0.011, socket.z),
      new THREE.Vector3(head.x, head.y - 0.016, head.z),
      head,
    );
    fittings.add(new THREE.Mesh(new THREE.TubeGeometry(stem, 8, 0.0031, 8, false), paintedSteel));

    const lamp = new THREE.Group();
    lamp.name = 'Rear running lamp';
    lamp.position.copy(head);
    lamp.quaternion.setFromUnitVectors(vertical, new THREE.Vector3(1, 0.04, side * 0.22).normalize());
    const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.0134, 0.0085, 0.011, 20), paintedSteel);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.0136, 0.0136, 0.0035, 20), bezel);
    ring.position.y = 0.006;
    const glass = new THREE.Mesh(new THREE.SphereGeometry(0.0116, 20, 10), lens);
    glass.position.y = 0.008;
    glass.scale.y = 0.26;
    lamp.add(housing, ring, glass);
    fittings.add(lamp);
  }
}
