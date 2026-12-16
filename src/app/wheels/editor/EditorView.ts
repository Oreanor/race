// The editor's 3D view: the car with its wheels marked, the piece under the pointer lit, a
// ring on every wheel to drag, and the result — the cleaned body with built wheels on it.

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { BODY, type Ring } from '../core/autoCut.ts';
import { buildBody } from '../core/body.ts';
import { wheelFinishKey, wheelGeometry, wheelMaterials } from '../../../rendering/vehicleLayer/wheel/wheelModel.ts';
import type { CarDoc, Tool } from './carDoc.ts';

/** mark: everything, wheels tinted; body / wheels: one side of the cut; result: what the game would get */
export type ViewMode = 'mark' | 'body' | 'wheels' | 'result';
export type Look = 'iso' | 'left' | 'right' | 'front' | 'rear' | 'top';
export const WHEEL_COLORS = ['#ff5d5d', '#4db8ff', '#ffc53d', '#7be36b', '#d58cff', '#ff9a4d'];

type Events = {
  /** the car was changed from the view */
  onChange(): void;
  onSelect(wheel: number): void;
  onNote(text: string): void;
};
type Grab = { wheel: number; how: 'move' | 'radius'; dx: number; dy: number };

const looks: Record<Look, [number, number, number]> = {
  iso: [-0.71, 0.38, 1], left: [0, 0.1, 1], right: [0, 0.1, -1], front: [-1, 0.14, 0], rear: [1, 0.14, 0], top: [0, 1, 0.001],
};

export class EditorView {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.005, 200);
  private controls: OrbitControls;
  private observer: ResizeObserver;
  private raycaster = new THREE.Raycaster();
  private doc: CarDoc | null = null;
  private mode: ViewMode = 'mark';
  private tool: Tool = 'piece';
  private brush = 0.02;
  private selected = 0;

  private modelGroup = new THREE.Group();
  private resultGroup = new THREE.Group();
  private ringGroup = new THREE.Group();
  private grid: THREE.GridHelper;
  private bodyMesh: THREE.Mesh | null = null;
  private wheelMesh: THREE.Mesh | null = null;
  private ghostMesh: THREE.Mesh | null = null;
  private tintMesh: THREE.Mesh | null = null;
  private hoverMesh: THREE.Mesh;
  private planeMesh: THREE.Mesh;
  private materials: THREE.Material[] = [];
  private wheelMats: THREE.Material[] = [];
  private wheelMatsKey = '';
  private spinners: { spin: THREE.Object3D; steer: THREE.Object3D; side: number; axle: number; radius: number }[] = [];
  private resultStale = true;

  private hover: { triangle: number; at: [number, number, number]; chunk: number[] | null } | null = null;
  private down: { x: number; y: number; moved: boolean } | null = null;
  private grab: Grab | null = null;
  private paint: { from: number; to: number } | null = null;
  private pointer = new THREE.Vector2();
  private frame = 0;
  private spinning = false;
  private steer = 0;
  private angle = 0;
  private last = 0;
  private disposed = false;

  constructor(private host: HTMLElement, private events: Events) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor('#2b3438');
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    host.append(this.renderer.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.draw());

    const key = new THREE.DirectionalLight('#fff1dd', 3);
    key.position.set(-5, 8, 7);
    const fill = new THREE.DirectionalLight('#b9e8ff', 2.2);
    fill.position.set(6, 3, -6);
    const under = new THREE.DirectionalLight('#ffffff', 0.9);
    under.position.set(0, -4, 2);
    this.scene.add(new THREE.HemisphereLight('#e5f4ff', '#8a9294', 2.1), key, fill, under);
    this.grid = new THREE.GridHelper(8, 80, '#5d6c72', '#414d51');
    this.scene.add(this.grid, this.modelGroup, this.resultGroup, this.ringGroup);

    this.hoverMesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
      color: '#ffffff', transparent: true, opacity: 0.6, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, depthWrite: false,
    }));
    this.hoverMesh.frustumCulled = false;
    this.hoverMesh.renderOrder = 3;
    this.scene.add(this.hoverMesh);
    this.planeMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#d3f598', transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false }));
    this.planeMesh.visible = false;
    this.scene.add(this.planeMesh);

    const element = this.renderer.domElement;
    // before the orbit controls hear of it: a ring grabbed or a brush stroke is not an orbit
    element.addEventListener('pointerdown', this.onDown, { capture: true });
    element.addEventListener('pointermove', this.onMove);
    element.addEventListener('pointerup', this.onUp);
    element.addEventListener('pointerleave', this.onLeave);
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.resize();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    const element = this.renderer.domElement;
    element.removeEventListener('pointerdown', this.onDown, { capture: true });
    element.removeEventListener('pointermove', this.onMove);
    element.removeEventListener('pointerup', this.onUp);
    element.removeEventListener('pointerleave', this.onLeave);
    this.clearModel();
    this.controls.dispose();
    for (const material of this.wheelMats) material.dispose();
    this.hoverMesh.geometry.dispose();
    (this.hoverMesh.material as THREE.Material).dispose();
    this.planeMesh.geometry.dispose();
    (this.planeMesh.material as THREE.Material).dispose();
    this.grid.geometry.dispose();
    (this.grid.material as THREE.Material).dispose();
    this.renderer.dispose();
    element.remove();
  }

  private resize() {
    const { clientWidth, clientHeight } = this.host;
    if (!clientWidth || !clientHeight) return;
    this.camera.aspect = clientWidth / clientHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(clientWidth, clientHeight);
    this.draw();
  }

  private draw() {
    if (this.disposed) return;
    // a ring seen from behind is on the far side of the car: it would show through it
    this.ringGroup.children.forEach((line, k) => { line.visible = this.ringFaces(k); });
    this.renderer.render(this.scene, this.camera);
  }

  // ── the car ─────────────────────────────────────────────────────────────────────────

  private clearModel() {
    for (const mesh of [this.bodyMesh, this.wheelMesh, this.tintMesh, this.ghostMesh]) mesh?.geometry.dispose();
    (this.tintMesh?.material as THREE.Material | undefined)?.dispose();
    (this.ghostMesh?.material as THREE.Material | undefined)?.dispose();
    for (const material of this.materials) material.dispose();
    this.materials = [];
    this.modelGroup.clear();
    this.bodyMesh = this.wheelMesh = this.tintMesh = this.ghostMesh = null;
    this.clearResult();
    this.clearRings();
  }

  setDoc(doc: CarDoc | null) {
    this.clearModel();
    this.doc = doc;
    this.hover = null;
    this.showHover(null, 0);
    if (!doc) { this.draw(); return; }
    const { soup, topology } = doc;
    const triangles = topology.triangles;
    const position = new Float32Array(triangles * 9), normal = new Float32Array(triangles * 9), uv = new Float32Array(triangles * 6);
    for (let i = 0; i < triangles * 3; i++) {
      const v = soup.index[i];
      position.set(soup.position.subarray(v * 3, v * 3 + 3), i * 3);
      normal.set(soup.normal.subarray(v * 3, v * 3 + 3), i * 3);
      uv.set(soup.uv.subarray(v * 2, v * 2 + 2), i * 2);
    }
    const shared = { position: new THREE.BufferAttribute(position, 3), normal: new THREE.BufferAttribute(normal, 3), uv: new THREE.BufferAttribute(uv, 2) };
    const bounds = new THREE.Box3(new THREE.Vector3(...topology.min), new THREE.Vector3(...topology.max));
    const part = () => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', shared.position);
      geometry.setAttribute('normal', shared.normal);
      geometry.setAttribute('uv', shared.uv);
      geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(triangles * 3), 1));
      geometry.boundingBox = bounds.clone();
      geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
      return geometry;
    };
    this.materials = doc.materials.map((source) => {
      const material = source.clone();
      material.side = THREE.DoubleSide;
      return material;
    });
    this.bodyMesh = new THREE.Mesh(part(), this.materials);
    this.wheelMesh = new THREE.Mesh(part(), this.materials);
    const tint = new THREE.BufferGeometry();
    tint.setAttribute('position', shared.position);
    tint.setAttribute('color', new THREE.BufferAttribute(new Float32Array(triangles * 9), 3));
    tint.setIndex(this.wheelMesh.geometry.getIndex());
    tint.boundingSphere = this.wheelMesh.geometry.boundingSphere;
    this.tintMesh = new THREE.Mesh(tint, new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.42, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, depthWrite: false,
    }));
    this.tintMesh.renderOrder = 2;
    this.ghostMesh = new THREE.Mesh(this.bodyMesh.geometry, new THREE.MeshBasicMaterial({ color: '#9fb0b6', transparent: true, opacity: 0.1, depthWrite: false, side: THREE.DoubleSide }));
    this.ghostMesh.renderOrder = 1;
    this.modelGroup.add(this.bodyMesh, this.wheelMesh, this.tintMesh, this.ghostMesh);
    this.grid.position.y = topology.min[1] - 0.0005;
    const length = topology.max[0] - topology.min[0];
    this.grid.scale.setScalar(length / 2);
    this.resultStale = true;
    this.refresh();
    this.look('iso');
  }

  /** The car's state changed: redraw what shows it. */
  refresh() {
    const { doc } = this;
    if (!doc || !this.bodyMesh || !this.wheelMesh || !this.tintMesh) return;
    const { assign, soup } = doc;
    const fill = (mesh: THREE.Mesh, wanted: (state: number) => boolean) => {
      const geometry = mesh.geometry, index = geometry.getIndex()!, array = index.array as Uint32Array;
      geometry.clearGroups();
      let n = 0, start = 0, group = -1;
      for (let t = 0; t < assign.length; t++) {
        if (!wanted(assign[t])) continue;
        if (soup.group[t] !== group) {
          if (group >= 0) geometry.addGroup(start, n - start, group);
          group = soup.group[t];
          start = n;
        }
        array[n++] = t * 3; array[n++] = t * 3 + 1; array[n++] = t * 3 + 2;
      }
      if (group >= 0) geometry.addGroup(start, n - start, group);
      geometry.setDrawRange(0, n);
      index.needsUpdate = true;
    };
    fill(this.bodyMesh, state => state === BODY);
    fill(this.wheelMesh, state => state !== BODY);
    this.tintMesh.geometry.setDrawRange(0, this.wheelMesh.geometry.drawRange.count);
    const color = this.tintMesh.geometry.getAttribute('color') as THREE.BufferAttribute, colors = color.array as Float32Array;
    const palette = WHEEL_COLORS.map(hex => new THREE.Color(hex));
    for (let t = 0; t < assign.length; t++) {
      if (assign[t] === BODY) continue;
      const c = palette[assign[t] % palette.length];
      for (let k = 0; k < 3; k++) { colors[(t * 3 + k) * 3] = c.r; colors[(t * 3 + k) * 3 + 1] = c.g; colors[(t * 3 + k) * 3 + 2] = c.b; }
    }
    color.needsUpdate = true;
    this.resultStale = true;
    this.apply();
  }

  /** Mode, selection or a ring changed: show the right things. */
  private apply() {
    const { doc, mode } = this;
    const result = mode === 'result';
    this.modelGroup.visible = !result;
    this.resultGroup.visible = result;
    if (this.bodyMesh) this.bodyMesh.visible = mode === 'mark' || mode === 'body';
    if (this.wheelMesh) this.wheelMesh.visible = mode === 'mark' || mode === 'wheels';
    if (this.tintMesh) this.tintMesh.visible = mode === 'mark';
    if (this.ghostMesh) this.ghostMesh.visible = mode === 'wheels';
    if (result && this.resultStale) this.buildResult();
    this.planeMesh.visible = Boolean(doc) && result && doc!.mirror !== 'none';
    if (doc) {
      const { min, max } = doc.topology;
      this.planeMesh.rotation.y = 0;
      this.planeMesh.position.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, doc.plane);
      this.planeMesh.scale.set((max[0] - min[0]) * 1.08, (max[1] - min[1]) * 1.2, 1);
    }
    this.buildRings();
    this.loop();
    this.draw();
  }

  setMode(mode: ViewMode) { this.mode = mode; this.hover = null; this.showHover(null, 0); this.apply(); }
  setTool(tool: Tool, brush: number) { this.tool = tool; this.brush = brush; }
  setSelected(wheel: number) { this.selected = wheel; this.buildRings(); this.draw(); }
  setSpin(on: boolean) { this.spinning = on; this.loop(); }
  setSteer(angle: number) { this.steer = angle; this.pose(); this.draw(); }
  /** Something the result is made of changed (style, places, mirror) without the cut changing. */
  restyle() { this.resultStale = true; this.apply(); }

  look(look: Look) {
    const { doc } = this;
    if (!doc) return;
    const bounds = new THREE.Box3(new THREE.Vector3(...doc.topology.min), new THREE.Vector3(...doc.topology.max));
    const sphere = bounds.getBoundingSphere(new THREE.Sphere());
    const direction = new THREE.Vector3(...looks[look]).normalize();
    const distance = sphere.radius / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * (this.camera.aspect < 1.4 ? 1.25 : 0.92);
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    this.camera.near = sphere.radius / 200;
    this.camera.far = sphere.radius * 40;
    this.camera.updateProjectionMatrix();
    this.controls.minDistance = sphere.radius * 0.08;
    this.controls.maxDistance = distance * 4;
    this.controls.update();
    this.draw();
  }

  /** Close up on one wheel, from its side of the car. */
  focus(wheel: number) {
    const { doc } = this;
    if (!doc) return;
    const side = doc.cutters[wheel].side, ring = this.mode === 'result' ? doc.place(wheel) : doc.cutters[wheel];
    this.controls.target.set(ring.x, ring.y, ring.face - side * ring.width / 2);
    this.camera.position.set(ring.x - ring.r * 1.2, ring.y + ring.r * 1.1, ring.face + side * ring.r * 6.5);
    this.controls.update();
    this.draw();
  }

  // ── the result ──────────────────────────────────────────────────────────────────────

  private clearResult() {
    this.resultGroup.traverse((node) => { if (node instanceof THREE.Mesh) node.geometry.dispose(); });
    this.resultGroup.clear();
    this.spinners = [];
  }

  private buildResult() {
    const { doc } = this;
    this.clearResult();
    this.resultStale = false;
    if (!doc) return;
    const key = wheelFinishKey(doc.style);
    if (key !== this.wheelMatsKey) {
      for (const material of this.wheelMats) material.dispose();
      this.wheelMats = wheelMaterials(doc.style);
      this.wheelMatsKey = key;
    }
    const kept = doc.keptSide;
    const built = buildBody(doc.soup, t => doc.assign[t] === BODY, kept ? { plane: doc.plane, side: kept } : null);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(built.position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(built.normal, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(built.uv, 2));
    for (const group of built.groups) geometry.addGroup(group.start, group.count, group.group);
    this.resultGroup.add(new THREE.Mesh(geometry, this.materials));
    for (let k = 0; k < doc.wheels; k++) {
      const ring = doc.place(k), side = doc.cutters[k].side;
      const holder = new THREE.Group(), steer = new THREE.Group(), spin = new THREE.Group();
      holder.position.set(ring.x, ring.y, ring.face - side * ring.width / 2);
      if (side === -1) holder.rotation.y = Math.PI;
      const mesh = new THREE.Mesh(wheelGeometry(doc.style, ring.width / ring.r, k < 2), this.wheelMats);
      mesh.scale.setScalar(ring.r);
      spin.add(mesh);
      steer.add(spin);
      holder.add(steer);
      this.resultGroup.add(holder);
      this.spinners.push({ spin, steer, side, axle: k >> 1, radius: ring.r });
    }
    this.pose();
  }

  private pose() {
    for (const wheel of this.spinners) {
      // the wheels of the −z side are turned about to face out, so they spin the other way round
      wheel.spin.rotation.z = this.angle * wheel.side;
      wheel.steer.rotation.y = wheel.axle === 0 ? this.steer : 0;
    }
  }

  private loop() {
    cancelAnimationFrame(this.frame);
    if (this.disposed || !this.spinning || this.mode !== 'result') return;
    this.last = performance.now();
    const tick = (now: number) => {
      // a walking pace: the spokes can be followed by eye
      this.angle += (now - this.last) / 1000 * 2.4;
      this.last = now;
      this.pose();
      this.draw();
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  // ── rings ───────────────────────────────────────────────────────────────────────────

  private clearRings() {
    this.ringGroup.traverse((node) => {
      if (!(node instanceof THREE.LineSegments)) return;
      node.geometry.dispose();
      (node.material as THREE.Material).dispose();
    });
    this.ringGroup.clear();
  }

  /** The ring the view edits for a wheel: its cutter, or in the result the new wheel's place. */
  private ringOf(wheel: number): Ring { return this.mode === 'result' ? this.doc!.place(wheel) : this.doc!.cutters[wheel]; }

  /** Is the wheel's ring looked at from outside the car? Only then is it shown and can be grabbed. */
  private ringFaces(wheel: number) {
    const { doc } = this;
    if (!doc || wheel >= doc.wheels) return false;
    return (this.camera.position.z - this.ringOf(wheel).face) * doc.cutters[wheel].side > 0;
  }

  private buildRings() {
    this.clearRings();
    const { doc } = this;
    if (!doc) return;
    const result = this.mode === 'result';
    for (let k = 0; k < doc.wheels; k++) {
      const ring = this.ringOf(k), cutter = doc.cutters[k], side = cutter.side;
      const points: number[] = [];
      const circle = (radius: number, z: number, steps = 64) => {
        for (let i = 0; i < steps; i++) {
          const a = i / steps * Math.PI * 2, b = (i + 1) / steps * Math.PI * 2;
          points.push(ring.x + Math.cos(a) * radius, ring.y + Math.sin(a) * radius, z, ring.x + Math.cos(b) * radius, ring.y + Math.sin(b) * radius, z);
        }
      };
      const out = ring.face + side * ring.r * 0.02;
      circle(ring.r, out);
      const mark = ring.r * 0.07;
      points.push(ring.x - mark, ring.y, out, ring.x + mark, ring.y, out, ring.x, ring.y - mark, out, ring.x, ring.y + mark, out);
      if (result) circle(ring.r, ring.face - side * ring.width);
      else {
        // the cut: a little wider than the tyre, and as deep as it goes
        const reach = ring.r * (1 + cutter.margin), deep = ring.face - side * ring.width * cutter.depth;
        circle(reach, out, 48);
        circle(reach, deep, 48);
        for (let i = 0; i < 4; i++) {
          const a = i / 4 * Math.PI * 2 + Math.PI / 4;
          points.push(ring.x + Math.cos(a) * reach, ring.y + Math.sin(a) * reach, out, ring.x + Math.cos(a) * reach, ring.y + Math.sin(a) * reach, deep);
        }
      }
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
      const line = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
        color: WHEEL_COLORS[k % WHEEL_COLORS.length], transparent: true, opacity: k === this.selected ? 1 : 0.45, depthTest: false,
      }));
      line.renderOrder = 5;
      line.frustumCulled = false;
      this.ringGroup.add(line);
    }
  }

  /** The ring under the pointer, if it is on the ring's edge (to size it) or its centre (to move it). */
  private ringAt(): Grab | null {
    const { doc } = this;
    if (!doc) return null;
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const { origin, direction } = this.raycaster.ray;
    let best: Grab | null = null, bestOff = Infinity, bestAlong = Infinity;
    for (let k = 0; k < doc.wheels; k++) {
      const ring = this.ringOf(k);
      if (!this.ringFaces(k) || Math.abs(direction.z) < 1e-6) continue;
      const along = (ring.face - origin.z) / direction.z;
      if (along <= 0) continue;
      const x = origin.x + direction.x * along, y = origin.y + direction.y * along;
      const d = Math.hypot(x - ring.x, y - ring.y);
      // eight pixels, at that distance
      const reach = along * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 2 / this.host.clientHeight * 8;
      const onEdge = Math.abs(d - ring.r), onCentre = d;
      let hit: Grab | null = null, off = Infinity;
      if (onEdge < reach) { hit = { wheel: k, how: 'radius', dx: 0, dy: 0 }; off = onEdge; }
      if (onCentre < Math.max(reach * 1.5, ring.r * 0.1) && onCentre < off) { hit = { wheel: k, how: 'move', dx: ring.x - x, dy: ring.y - y }; off = onCentre; }
      if (!hit) continue;
      // of two rings one behind the other, the nearer
      if (along < bestAlong * 0.98 || (along < bestAlong * 1.02 && off < bestOff)) { best = hit; bestOff = off; bestAlong = along; }
    }
    return best;
  }

  private dragRing() {
    const { doc, grab } = this;
    if (!doc || !grab) return;
    const ring = this.ringOf(grab.wheel);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const { origin, direction } = this.raycaster.ray;
    if (Math.abs(direction.z) < 1e-6) return;
    const along = (ring.face - origin.z) / direction.z;
    const x = origin.x + direction.x * along, y = origin.y + direction.y * along;
    const next: Ring = grab.how === 'move' ? { ...ring, x: x + grab.dx, y: y + grab.dy } : { ...ring, r: Math.max(ring.width * 0.3, Math.hypot(x - ring.x, y - ring.y)) };
    if (this.mode === 'result') { doc.setPlace(grab.wheel, { x: next.x, y: next.y, r: next.r, face: next.face, width: next.width }); this.resultStale = true; this.apply(); }
    else { doc.setCutter(grab.wheel, { x: next.x, y: next.y, r: next.r }); this.refresh(); }
  }

  // ── pointer ─────────────────────────────────────────────────────────────────────────

  private aim(event: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  }

  /** The triangle under the pointer among what is shown. */
  private pick() {
    const { doc } = this;
    if (!doc || this.mode === 'result') return null;
    const targets = [this.bodyMesh, this.wheelMesh].filter((mesh): mesh is THREE.Mesh => Boolean(mesh?.visible));
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit || hit.faceIndex == null) return null;
    const index = (hit.object as THREE.Mesh).geometry.getIndex()!;
    return { triangle: Math.floor(index.getX(hit.faceIndex * 3) / 3), at: [hit.point.x, hit.point.y, hit.point.z] as [number, number, number] };
  }

  private showHover(chunk: readonly number[] | null, to: number) {
    const geometry = this.hoverMesh.geometry;
    if (!chunk || !this.doc || !chunk.length) { this.hoverMesh.visible = false; return; }
    const { soup } = this.doc;
    const position = new Float32Array(chunk.length * 9);
    chunk.forEach((t, i) => {
      for (let k = 0; k < 3; k++) position.set(soup.position.subarray(soup.index[t * 3 + k] * 3, soup.index[t * 3 + k] * 3 + 3), (i * 3 + k) * 3);
    });
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    // onto a wheel: that wheel's colour; back onto the body: white
    (this.hoverMesh.material as THREE.MeshBasicMaterial).color.set(to === BODY ? '#ffffff' : WHEEL_COLORS[to % WHEEL_COLORS.length]);
    this.hoverMesh.visible = true;
  }

  private updateHover() {
    const { doc } = this;
    const hit = this.pick();
    if (!doc || !hit) { this.hover = null; this.showHover(null, 0); this.draw(); return; }
    const chunk = doc.chunk(hit.triangle, this.tool, hit.at, this.brush);
    this.hover = { ...hit, chunk };
    this.showHover(chunk, doc.targetOf(hit.triangle));
    this.draw();
  }

  private stroke() {
    const { doc, paint } = this;
    const hit = this.pick();
    if (!doc || !paint || !hit) return;
    const { centroid } = doc.topology, reach = this.brush * this.brush;
    const found: number[] = [];
    for (let t = 0; t < doc.assign.length; t++) {
      if (doc.assign[t] !== paint.from) continue;
      const dx = centroid[t * 3] - hit.at[0], dy = centroid[t * 3 + 1] - hit.at[1], dz = centroid[t * 3 + 2] - hit.at[2];
      if (dx * dx + dy * dy + dz * dz <= reach) found.push(t);
    }
    if (!found.length) return;
    doc.move(found, paint.to);
    this.refresh();
  }

  private onDown = (event: PointerEvent) => {
    if (event.button !== 0 || !this.doc) return;
    this.aim(event);
    this.down = { x: event.clientX, y: event.clientY, moved: false };
    const grab = this.ringAt();
    if (grab) {
      this.grab = grab;
      this.controls.enabled = false;
      this.doc.checkpoint();
      this.selected = grab.wheel;
      this.events.onSelect(grab.wheel);
      this.renderer.domElement.setPointerCapture(event.pointerId);
      this.showHover(null, 0);
      this.buildRings();
      this.draw();
      return;
    }
    if (event.shiftKey && this.mode !== 'result') {
      const hit = this.pick();
      if (!hit) return;
      this.controls.enabled = false;
      this.doc.checkpoint();
      this.paint = { from: this.doc.assign[hit.triangle], to: this.doc.targetOf(hit.triangle) };
      this.renderer.domElement.setPointerCapture(event.pointerId);
      this.showHover(null, 0);
      this.stroke();
    }
  };

  private onMove = (event: PointerEvent) => {
    this.aim(event);
    if (this.grab) { this.dragRing(); return; }
    if (this.paint) { this.stroke(); return; }
    if (this.down) {
      if (Math.hypot(event.clientX - this.down.x, event.clientY - this.down.y) > 4) this.down.moved = true;
      return;
    }
    if (event.buttons === 0) this.updateHover();
  };

  private onUp = (event: PointerEvent) => {
    const { doc, down } = this;
    this.down = null;
    if (this.grab || this.paint) {
      this.grab = null;
      this.paint = null;
      this.controls.enabled = true;
      if (this.renderer.domElement.hasPointerCapture(event.pointerId)) this.renderer.domElement.releasePointerCapture(event.pointerId);
      this.events.onChange();
      return;
    }
    if (!doc || !down || down.moved || event.button !== 0 || this.mode === 'result') return;
    this.aim(event);
    const hit = this.pick();
    if (!hit) return;
    const chunk = doc.chunk(hit.triangle, this.tool, hit.at, this.brush);
    if (!chunk) { this.events.onNote('Это сам кузов — целиком он не переносится. Возьми кисть, чтобы отрезать от него кусок.'); return; }
    doc.checkpoint();
    doc.move(chunk, doc.targetOf(hit.triangle));
    this.refresh();
    this.updateHover();
    this.events.onChange();
  };

  private onLeave = () => {
    if (this.grab || this.paint) return;
    this.hover = null;
    this.showHover(null, 0);
    this.draw();
  };
}
