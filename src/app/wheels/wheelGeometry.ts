import * as THREE from 'three';

// Axle position, hub height and cutting radius, as fractions of the original
// model's length. These GLBs generally bake the rims and tyres into the body.
const axles: Record<string, readonly (readonly [number, number, number])[]> = {
  'audi-quattro-87': [[.241, .089, .084], [.746, .082, .080]],
  batmobile: [[.201, .078, .076], [.798, .072, .070]],
  'bmw-m3-e30': [[.193, .072, .074], [.783, .085, .080]],
  'cadillac-ambulance': [[.153, .081, .076], [.738, .077, .072]],
  'car-2': [[.123, .087, .083], [.845, .081, .082]],
  'car-3': [[.133, .075, .073], [.772, .073, .070]],
  car: [[.303, .077, .074], [.785, .083, .080]],
  'chevy-taxi': [[.187, .095, .088], [.750, .087, .076]],
  'datsun-280zx-turbo': [[.223, .078, .078], [.748, .077, .080]],
  'double-decker': [[.107, .056, .055], [.729, .059, .060]],
  'family-car': [[.217, .088, .078], [.746, .084, .082]],
  'ferrari-f40': [[.229, .080, .078], [.787, .068, .068]],
  'fire-truck-no5': [[.147, .078, .076], [.790, .074, .072]],
  'fleetline-police': [[.180, .080, .078], [.741, .085, .080]],
  'ford-32-tudor': [[.166, .088, .086], [.755, .083, .076]],
  'gallardo-police': [[.252, .071, .076], [.780, .090, .086]],
  'gaz-24-militia': [[.153, .078, .076], [.752, .083, .078]],
  'golf-mk2': [[.240, .083, .074], [.809, .082, .080]],
  gt40: [[.249, .076, .074], [.766, .076, .080]],
  'lada-niva': [[.203, .091, .092], [.754, .078, .078]],
  laferrari: [[.264, .076, .074], [.805, .079, .076]],
  'mclaren-f1-gtr': [[.213, .077, .073], [.796, .072, .068]],
  'mustang-2018': [[.205, .080, .078], [.762, .078, .076]],
  'mustang-65': [[.173, .085, .080], [.774, .068, .068]],
  optimus: [[.140, .072, .070], [.567, .058, .063], [.723, .063, .065]],
  'supra-82': [[.202, .080, .078], [.760, .063, .067]],
  vaz2108: [[.194, .081, .072], [.700, .077, .067]],
  'vw-bug': [[.186, .088, .086], [.750, .066, .068]],
  'vw-passat-b3': [[.209, .082, .080], [.782, .078, .076]],
};

type Vertex = { p: THREE.Vector3; n: THREE.Vector3; uv: THREE.Vector2 };
type Cut = { planes: THREE.Plane[]; bounds: THREE.Box3 };

class Surface {
  private positions: number[] = [];
  private normals: number[] = [];
  private uvs: number[] = [];

  append(polygon: Vertex[]) {
    for (let i = 1; i + 1 < polygon.length; i++) {
      for (const { p, n, uv } of [polygon[0], polygon[i], polygon[i + 1]]) {
        this.positions.push(p.x, p.y, p.z);
        this.normals.push(n.x, n.y, n.z);
        this.uvs.push(uv.x, uv.y);
      }
    }
  }

  mesh(material: THREE.Material) {
    if (!this.positions.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    return new THREE.Mesh(geometry, material);
  }
}

/** Split a polygon once so both sides share the cut edge and interpolated UVs. */
function splitPolygon(polygon: Vertex[], plane: THREE.Plane): [Vertex[], Vertex[]] {
  const inside: Vertex[] = [], outside: Vertex[] = [];
  let hasExterior = false;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const da = plane.distanceToPoint(a.p), db = plane.distanceToPoint(b.p);
    if (da > 0) hasExterior = true;
    (da <= 0 ? inside : outside).push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      const edge = { p: a.p.clone().lerp(b.p, t), n: a.n.clone().lerp(b.n, t).normalize(), uv: a.uv.clone().lerp(b.uv, t) };
      inside.push(edge);
      outside.push(edge);
    } else if (da === 0) {
      outside.push(a);
    }
  }
  return [inside, hasExterior ? outside : []];
}

function wheelCuts(bounds: THREE.Box3, model: string, radiusScale: number, depth: number) {
  const size = bounds.getSize(new THREE.Vector3());
  const cuts: Cut[] = [];
  for (const side of [-1, 1]) for (const [along, hub, radius] of axles[model] ?? []) {
    const x = bounds.min.x + size.x * along;
    const y = bounds.min.y + size.x * hub;
    const r = size.x * radius * radiusScale;
    const edge = side === 1 ? bounds.max.z : bounds.min.z;
    const inner = edge - side * size.z * depth;
    const planes = [new THREE.Plane(new THREE.Vector3(0, 0, -side), inner * side)];
    for (let i = 0; i < 20; i++) {
      const angle = 2 * Math.PI * i / 20;
      const normal = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0);
      planes.push(new THREE.Plane(normal, -(normal.x * x + normal.y * y + r * Math.cos(Math.PI / 20))));
    }
    cuts.push({ planes, bounds: new THREE.Box3(
      new THREE.Vector3(x - r, y - r, Math.min(edge, inner)),
      new THREE.Vector3(x + r, y + r, Math.max(edge, inner)),
    ) });
  }
  return cuts;
}

/** A wheel-sized cut can also catch loose pieces of a nearby bumper or fender. */
function separateWheel(patches: Vertex[][], wheel: Surface, body: Surface) {
  const parents = patches.map((_, i) => i);
  const root = (i: number) => {
    while (parents[i] !== i) {
      parents[i] = parents[parents[i]];
      i = parents[i];
    }
    return i;
  };
  const vertices = new Map<string, number>();
  const areas = new Float64Array(patches.length);
  const ab = new THREE.Vector3(), ac = new THREE.Vector3();
  for (const [i, patch] of patches.entries()) {
    for (const { p } of patch) {
      const key = `${Math.round(p.x * 1e5)},${Math.round(p.y * 1e5)},${Math.round(p.z * 1e5)}`;
      const previous = vertices.get(key);
      if (previous === undefined) vertices.set(key, i);
      else parents[root(i)] = root(previous);
    }
    for (let j = 1; j + 1 < patch.length; j++) {
      areas[i] += ab.subVectors(patch[j].p, patch[0].p).cross(ac.subVectors(patch[j + 1].p, patch[0].p)).length();
    }
  }
  const sizes = new Float64Array(patches.length);
  for (let i = 0; i < patches.length; i++) sizes[root(i)] += areas[i];
  const largest = sizes.reduce((a, b) => Math.max(a, b), 0);
  // Keep the main tyre and substantial separate parts such as a hub. Return
  // small disconnected body fragments to the other side of the split.
  for (let i = 0; i < patches.length; i++) {
    (sizes[root(i)] >= largest * .23 ? wheel : body).append(patches[i]);
  }
}

/** Partition the demo's copy of the mesh. The GLB and its materials stay intact. */
export function extractWheels(model: THREE.Object3D, name: string, radiusScale: number, depth: number) {
  const bounds = new THREE.Box3().setFromObject(model, true);
  const cuts = wheelCuts(bounds, name, radiusScale, depth);
  const body = new THREE.Group();
  const wheels = cuts.map(() => new THREE.Group());
  const triangleBounds = new THREE.Box3();
  model.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return;
    const source = object.geometry;
    const position = source.getAttribute('position'), normal = source.getAttribute('normal'), uv = source.getAttribute('uv');
    const normalMatrix = new THREE.Matrix3().getNormalMatrix(object.matrixWorld);
    const written = new Surface();
    const removed = cuts.map((): Vertex[][] => []);
    const vertices = Array.from({ length: position.count }, (_, i): Vertex => ({
      p: new THREE.Vector3().fromBufferAttribute(position, i).applyMatrix4(object.matrixWorld),
      n: normal ? new THREE.Vector3().fromBufferAttribute(normal, i).applyNormalMatrix(normalMatrix) : new THREE.Vector3(0, 1, 0),
      uv: uv ? new THREE.Vector2().fromBufferAttribute(uv, i) : new THREE.Vector2(),
    }));
    const index = source.getIndex(), count = index?.count ?? vertices.length;
    for (let i = 0; i < count; i += 3) {
      const triangle = [0, 1, 2].map(offset => vertices[index ? index.getX(i + offset) : i + offset]);
      triangleBounds.makeEmpty();
      for (const { p } of triangle) triangleBounds.expandByPoint(p);
      let pieces = [triangle];
      cuts.forEach((cut, wheel) => {
        if (!triangleBounds.intersectsBox(cut.bounds)) return;
        const remaining: Vertex[][] = [];
        for (const piece of pieces) {
          // Reject a face wholly outside any plane before generating fragments.
          if (cut.planes.some(plane => piece.every(vertex => plane.distanceToPoint(vertex.p) > 0))) {
            remaining.push(piece);
            continue;
          }
          let inside = piece;
          for (const plane of cut.planes) {
            const [next, outside] = splitPolygon(inside, plane);
            if (outside.length >= 3) remaining.push(outside);
            inside = next;
            if (inside.length < 3) break;
          }
          if (inside.length >= 3) removed[wheel].push(inside);
        }
        pieces = remaining;
      });
      for (const piece of pieces) written.append(piece);
    }
    // The full-resolution car assets have one material per mesh primitive.
    const material = Array.isArray(object.material) ? object.material[0] : object.material;
    removed.forEach((patches, i) => {
      const surface = new Surface();
      separateWheel(patches, surface, written);
      const mesh = surface.mesh(material);
      if (mesh) wheels[i].add(mesh);
    });
    const bodyMesh = written.mesh(material);
    if (bodyMesh) body.add(bodyMesh);
  });
  return { body, wheels, bounds };
}
