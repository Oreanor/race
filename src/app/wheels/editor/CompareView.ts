// The wheel the model came with and the wheel built for it, side by side, face on.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { wheelFinishKey, wheelGeometry, wheelMaterials } from '../../../rendering/vehicleLayer/wheel/wheelModel.ts';
import { defaultWheelStyle } from '../../../rendering/vehicleLayer/wheel/wheelStyle.ts';
import { stylePresets } from '../stylePresets.ts';
import type { CarDoc } from './carDoc.ts';

export class CompareView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(24, 2, 0.05, 60);
  private controls: OrbitControls;
  private observer: ResizeObserver;
  private pair = new THREE.Group();
  private own: THREE.Material[] = [];
  private built: THREE.Material[] = [];
  private builtKey = '';
  private disposed = false;

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor('#30393d');
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1;
    host.append(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enablePan = false;
    this.controls.enableZoom = false;
    this.controls.addEventListener('change', () => this.draw());
    const key = new THREE.DirectionalLight('#fff4e4', 2.2);
    key.position.set(-4, 6, 8);
    const fill = new THREE.DirectionalLight('#cfe6ff', 0.9);
    fill.position.set(6, -2, 5);
    this.scene.add(new THREE.HemisphereLight('#eef5ff', '#8a9294', 1.5), key, fill, this.pair);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.reset();
    this.resize();
  }

  /** Both wheels fill the view, seen a little from the side and above. */
  private reset() {
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const distance = Math.max(2.3 / 2 / half, 4.7 / 2 / (half * this.camera.aspect));
    this.controls.target.set(0, 0, 0);
    this.camera.position.set(0.14, 0.08, 1).normalize().multiplyScalar(distance);
    this.controls.update();
  }

  private resize() {
    const { clientWidth, clientHeight } = this.host;
    if (!clientWidth || !clientHeight) return;
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(clientWidth, clientHeight);
    this.reset();
    this.draw();
  }

  private draw() { if (!this.disposed) this.renderer.render(this.scene, this.camera); }

  private clear() {
    this.pair.traverse((node) => { if (node instanceof THREE.Mesh) node.geometry.dispose(); });
    this.pair.clear();
    for (const material of this.own) material.dispose();
    this.own = [];
  }

  show(doc: CarDoc | null, wheel: number) {
    this.clear();
    if (!doc || wheel >= doc.wheels) { this.draw(); return; }
    const original = this.reference(doc, wheel);
    original.position.x = -1.12;
    const place = doc.place(wheel);
    const key = wheelFinishKey(doc.style);
    if (key !== this.builtKey) {
      for (const material of this.built) material.dispose();
      this.built = wheelMaterials(doc.style);
      this.builtKey = key;
    }
    const made = new THREE.Mesh(wheelGeometry(doc.style, place.width / place.r, wheel < 2), this.built);
    made.position.x = 1.12;
    this.pair.add(original, made);
    this.draw();
  }

  private reference(doc: CarDoc, wheel: number) {
    const mount = doc.mounts?.[wheel];
    if (mount) {
      const style = { ...defaultWheelStyle, ...stylePresets[doc.name] };
      this.own = wheelMaterials(style);
      return new THREE.Mesh(wheelGeometry(style, mount.width / mount.r, wheel < 2), this.own);
    }
    const { soup, assign } = doc;
    const cutter = doc.cutters[wheel], side = cutter.side;
    const centre = [cutter.x, cutter.y, cutter.face - side * cutter.width / 2];
    const position: number[] = [], normal: number[] = [], uv: number[] = [];
    const geometry = new THREE.BufferGeometry();
    let start = 0, group = -1;
    for (let t = 0; t < assign.length; t++) {
      if (assign[t] !== wheel) continue;
      if (soup.group[t] !== group) {
        if (group >= 0) geometry.addGroup(start, position.length / 3 - start, group);
        group = soup.group[t];
        start = position.length / 3;
      }
      for (let k = 0; k < 3; k++) {
        const v = soup.index[t * 3 + k];
        // its outer face towards +z, as the built wheel's is: the −z side's wheel is turned about
        position.push((soup.position[v * 3] - centre[0]) * side / cutter.r, (soup.position[v * 3 + 1] - centre[1]) / cutter.r, (soup.position[v * 3 + 2] - centre[2]) * side / cutter.r);
        normal.push(soup.normal[v * 3] * side, soup.normal[v * 3 + 1], soup.normal[v * 3 + 2] * side);
        uv.push(soup.uv[v * 2], soup.uv[v * 2 + 1]);
      }
    }
    if (group >= 0) geometry.addGroup(start, position.length / 3 - start, group);
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    this.own = doc.materials.map((source) => {
      const material = source.clone();
      material.side = THREE.DoubleSide;
      return material;
    });
    return new THREE.Mesh(geometry, this.own);
  }

  dispose() {
    this.disposed = true;
    this.observer.disconnect();
    this.clear();
    for (const material of this.built) material.dispose();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
