import * as THREE from 'three';

type Run = { chunk: number; start: number; end: number };
type Piece = { mesh: THREE.Mesh; y: Float32Array; v: Float32Array };
type Fall = { group: THREE.Group; b: number; cut: number; height: number; start: number; pieces: Piece[] };

/** Brief copy of the floors above a break. The tile itself already has the
 * final roof, so a moving wall never changes the surviving rooms or collisions. */
export class FallingStoreys {
  private active = new Set<Fall>();
  private now = 0;
  // A chunk can hold a whole district. Bound the triangle scan to the pages
  // covering this house. The exact vertex check still handles unordered faces.
  private pages = new WeakMap<THREE.BufferAttribute, { limit: number; version: number; ranges: Uint32Array }>();

  private triangleSpan(index: THREE.BufferAttribute, limit: number, vertices: number, start: number, end: number) {
    let page = this.pages.get(index);
    if (!page || page.limit !== limit || page.version !== index.version) {
      const ranges = new Uint32Array(Math.ceil(vertices / 256) * 2);
      for (let i = 0; i < limit; i += 3) {
        const k = (index.array[i] >>> 8) * 2;
        if (!ranges[k + 1]) ranges[k] = i;
        ranges[k + 1] = i + 3;
      }
      this.pages.set(index, page = { limit, version: index.version, ranges });
    }
    let first = limit, last = 0;
    for (let k = (start >>> 8) * 2; k < page.ranges.length && k * 128 < end; k += 2) {
      if (!page.ranges[k + 1]) continue;
      first = Math.min(first, page.ranges[k]);
      last = Math.max(last, page.ranges[k + 1]);
    }
    return { first, last };
  }

  private remove(fall: Fall) {
    for (const { mesh } of fall.pieces) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
    }
    this.active.delete(fall);
  }

  forget(group: THREE.Group, b?: number) {
    for (const fall of this.active) if (fall.group === group && (b == null || b === fall.b)) this.remove(fall);
  }

  drop(group: THREE.Group, b: number, cut: number, height: number, crest: number, meshes: THREE.Mesh[], runs: Run[]) {
    if (this.active.size >= 6 || !cut || height <= cut) return;
    const pieces: Piece[] = [];
    for (const { chunk, start, end } of runs) {
      const source = meshes[chunk], original = source?.geometry;
      if (!original?.index || !original.attributes.aWin) continue;
      const { index, attributes } = original;
      const indices: number[] = [];
      // Only triangles of this building and the selected facade skin.
      const limit = Math.min(index.count, original.userData.baseIndexCount ?? original.drawRange.count);
      const { first, last } = this.triangleSpan(index, limit, attributes.position.count, start, end);
      for (let i = first; i < last; i += 3) {
        const a = index.array[i];
        if (a < start || a >= end) continue;
        const c = index.array[i + 1], d = index.array[i + 2];
        if (Math.max(attributes.position.getY(a), attributes.position.getY(c), attributes.position.getY(d)) <= cut) continue;
        indices.push(a - start, c - start, d - start);
      }
      if (!indices.length) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setIndex(indices);
      for (const [name, attr] of Object.entries(attributes)) {
        const { itemSize: n, normalized, array } = attr;
        geometry.setAttribute(name, new THREE.BufferAttribute(array.slice(start * n, end * n), n, normalized));
      }
      const { position, aFacade, aGround } = geometry.attributes;
      const y = new Float32Array(end - start), v = new Float32Array(end - start);
      for (let i = 0; i < y.length; i++) {
        const offset = aGround.getX(i) - crest;
        y[i] = position.getY(i) + offset;
        v[i] = aFacade.getY(i);
        aGround.setX(i, crest);
      }
      const mesh = new THREE.Mesh(geometry, source.material);
      mesh.onBeforeRender = source.onBeforeRender;
      mesh.frustumCulled = false;
      group.add(mesh);
      mesh.updateMatrixWorld(true);
      pieces.push({ mesh, y, v });
    }
    if (!pieces.length) return;
    const fall = { group, b, cut, height, start: this.now, pieces };
    this.active.add(fall);
    this.move(fall, 0);
  }

  private move({ pieces, cut }: Fall, distance: number) {
    for (const { mesh, y, v } of pieces) {
      const { position, aFacade, aWin } = mesh.geometry.attributes;
      for (let i = 0; i < y.length; i++) {
        const bottom = y[i] - distance;
        position.setY(i, Math.max(bottom, cut));
        // The lower edge disappears into the break. Keep window spacing fixed.
        const step = aWin.getW(i);
        if (bottom < cut && step > 0) aFacade.setY(i, v[i] + (cut - bottom) / step);
      }
      position.needsUpdate = aFacade.needsUpdate = true;
    }
  }

  update(now: number) {
    this.now = now;
    for (const fall of this.active) {
      const distance = 4.905 * ((now - fall.start) / 1000) ** 2;
      if (distance >= fall.height - fall.cut) this.remove(fall);
      else this.move(fall, distance);
    }
  }
}
