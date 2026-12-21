import * as THREE from 'three';

type Vertex = { p: THREE.Vector3; n: THREE.Vector3 };

/** Red in daylight, brightening towards white when the headlights come on. */
export function eyeGlow(level = 0, color = new THREE.Color()) {
  return color.setRGB(4.6 + 5.2 * level, 0.02 + 4.2 * level, 0.008 + 3.2 * level);
}

// The lizard's rounded outer corner and tapered inner corner. Local +z
// points towards the snout, or towards the centre of a forward-facing pair.
const contour = [[-0.445, 0.1], [-0.305, 0.175], [0.235, 0.1], [0.445, -0.025],
  [0.215, -0.145], [-0.005, -0.175], [-0.215, -0.14], [-0.39, -0.04]];
const lensScale = 0.78;
const eyeOutline = (z: number, y: number, scale: number) =>
  contour.map(([u, v]) => [z + u * scale, y + v * scale]);

export function beastEyes(skull: THREE.BufferGeometry, z: number, y: number, scale = 1) {
  return insetEyes(skull, eyeOutline(z, y, scale), 0.064 * scale, lensScale);
}

/** Recessed insert for a flat mask or a mouth rim. The lens face is at z=0. */
export function frontEye(side: number, scale: number) {
  const outer = eyeOutline(0, 0, scale).map(([z, y]) => new THREE.Vector2(-side * z, y));
  const center = outer.reduce((sum, p) => sum.add(p), new THREE.Vector2()).divideScalar(outer.length);
  const inner = outer.map(p => center.clone().lerp(p, lensScale));
  const border = new THREE.Shape(outer);
  border.holes.push(new THREE.Path(inner));
  const frame = new THREE.ExtrudeGeometry(border, { bevelEnabled: false, depth: 0.14 * scale })
    .translate(0, 0, -0.11 * scale);
  return { frame, glass: new THREE.ShapeGeometry(new THREE.Shape(inner)) };
}

/**
 * Cut both flanks of a closed skull with one convex, clockwise (z, y) outline.
 * The cut follows the actual facets. Move the cut-out faces inward for the lenses
 * and join their perimeter to the shell with a sloping dark reveal.
 */
export function insetEyes(skull: THREE.BufferGeometry, outline: number[][], depth: number, lensScale: number) {
  const edges = outline.map(([z, y], i) => {
    const [z1, y1] = outline[(i + 1) % outline.length];
    return (p: THREE.Vector3) => (y1 - y) * (p.z - z) - (z1 - z) * (p.y - y);
  });
  const centre = outline.reduce((c, [z, y]) => c.add(new THREE.Vector2(z, y)), new THREE.Vector2()).divideScalar(outline.length);
  const inset = (p: THREE.Vector3) => new THREE.Vector3(
    p.x - Math.sign(p.x) * depth,
    THREE.MathUtils.lerp(centre.y, p.y, lensScale),
    THREE.MathUtils.lerp(centre.x, p.z, lensScale),
  );
  const surface: number[] = [], normals: number[] = [], walls: number[] = [], lens: number[] = [];
  const shell: Vertex[][] = [], cuts: THREE.Vector3[] = [];
  const pos = skull.getAttribute('position'), normal = skull.getAttribute('normal');
  const vertex = (i: number) => ({
    p: new THREE.Vector3().fromBufferAttribute(pos, i),
    n: new THREE.Vector3().fromBufferAttribute(normal, i),
  });
  // The head builders supply non-indexed triangles. Keep the outside fragments
  // at each edge and pass only the remaining polygon on to the next edge.
  for (let i = 0; i < pos.count; i += 3) {
    let poly = [vertex(i), vertex(i + 1), vertex(i + 2)];
    if (edges.some(distance => poly.every(v => distance(v.p) <= 0))) {
      shell.push(poly);
      continue;
    }
    for (const distance of edges) {
      const inside: Vertex[] = [], outside: Vertex[] = [];
      let a = poly[poly.length - 1], da = distance(a.p);
      for (const b of poly) {
        const db = distance(b.p);
        if (da * db < 0) {
          const t = da / (da - db);
          const cut = { p: a.p.clone().lerp(b.p, t), n: a.n.clone().lerp(b.n, t).normalize() };
          cuts.push(cut.p);
          inside.push(cut);
          outside.push(cut);
        }
        if (db >= 0) inside.push(b);
        if (db <= 0) outside.push(b);
        a = b;
        da = db;
      }
      if (outside.length >= 3) shell.push(outside);
      poly = inside;
      if (poly.length < 3) break;
    }
    if (poly.length < 3) continue;
    const glass = poly.map(v => inset(v.p));
    for (let j = 2; j < glass.length; j++) for (const p of [glass[0], glass[j - 1], glass[j]]) lens.push(p.x, p.y, p.z);
    // Only the perimeter needs a wall, never a seam between adjacent triangles.
    for (let j = 0; j < poly.length; j++) {
      const k = (j + 1) % poly.length, a = poly[j].p, b = poly[k].p;
      if (!edges.some(d => Math.abs(d(a)) < 1e-7 && Math.abs(d(b)) < 1e-7)) continue;
      for (const p of [a, b, glass[k], a, glass[k], glass[j]]) walls.push(p.x, p.y, p.z);
    }
  }
  // Carry each split through the adjacent face too. A long unsplit edge opposite
  // two short ones can leave a dotted crack in the cheek when rasterised.
  const segment = new THREE.Line3(), sample = new THREE.Vector3();
  const triangle = (a: Vertex, b: Vertex, c: Vertex) => {
    const corners = [a, b, c];
    for (let i = 0; i < 3; i++) {
      const u = corners[i], v = corners[(i + 1) % 3], w = corners[(i + 2) % 3];
      segment.set(u.p, v.p);
      for (const p of cuts) {
        const t = segment.closestPointToPointParameter(p, false);
        if (!(t > 1e-7 && t < 1 - 1e-7) || segment.at(t, sample).distanceToSquared(p) > 1e-16) continue;
        const split = { p, n: u.n.clone().lerp(v.n, t).normalize() };
        triangle(u, split, w);
        triangle(split, v, w);
        return;
      }
    }
    for (const { p, n } of corners) {
      surface.push(p.x, p.y, p.z);
      normals.push(n.x, n.y, n.z);
    }
  };
  for (const poly of shell) for (let k = 2; k < poly.length; k++) triangle(poly[0], poly[k - 1], poly[k]);
  const geometry = (points: number[], shading?: number[]) => {
    const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    if (shading) g.setAttribute('normal', new THREE.Float32BufferAttribute(shading, 3));
    else g.computeVertexNormals();
    return g;
  };
  const glass = geometry(lens);
  // Place the beam on the lens itself, including where the glass spans a cheek crease.
  const front = outline.reduce((best, point) => point[0] > best[0] ? point : best);
  const at = centre.lerp(new THREE.Vector2(front[0], front[1]), 0.48 * lensScale);
  const lamp = (side: number) => {
    const ray = new THREE.Ray(new THREE.Vector3(side * 3, at.y, at.x), new THREE.Vector3(-side, 0, 0));
    const p = glass.getAttribute('position'), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      const hit = ray.intersectTriangle(a.fromBufferAttribute(p, i), b.fromBufferAttribute(p, i + 1),
        c.fromBufferAttribute(p, i + 2), true, new THREE.Vector3());
      if (hit) return hit;
    }
    throw new Error('Eye aperture misses the skull');
  };
  return { shell: geometry(surface, normals), frame: geometry(walls), glass, lamps: [lamp(-1), lamp(1)] as const };
}
