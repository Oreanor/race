// What is joined to what in a car's triangle soup. The car models are one generated mesh, so
// a wheel is found either as a piece of its own (an "island": triangles joined through shared
// corners) or as a patch of the body's surface.

export type Topology = {
  triangles: number;
  /** xyz per vertex, model space */
  position: Float32Array;
  index: Uint32Array;
  /** per index entry: the welded vertex it stands for (vertices at one place are one) */
  corner: Uint32Array;
  welded: number;
  /** xyz per welded vertex */
  point: Float32Array;
  /** triangles round each welded vertex: fan[fanStart[v] .. fanStart[v + 1]] */
  fanStart: Uint32Array;
  fan: Uint32Array;
  /** per triangle: the island it belongs to */
  island: Int32Array;
  islands: number;
  islandArea: Float32Array;
  islandTriangles: Uint32Array;
  /** xyz per triangle */
  centroid: Float32Array;
  normal: Float32Array;
  area: Float32Array;
  min: [number, number, number];
  max: [number, number, number];
};

/**
 * One id per distinct place. `values` are compared exactly, so pass the coordinates as the file
 * stores them (quantised integers), not the ones a matrix has been through. `group` keeps the
 * vertices of different meshes apart.
 */
export function weld(values: ArrayLike<number>, group?: ArrayLike<number>) {
  const count = values.length / 3;
  const ids = new Uint32Array(count);
  const seen = new Map<string, number>();
  let next = 0;
  for (let i = 0; i < count; i++) {
    const key = `${group ? group[i] : 0}|${values[i * 3]}|${values[i * 3 + 1]}|${values[i * 3 + 2]}`;
    let id = seen.get(key);
    if (id === undefined) { id = next++; seen.set(key, id); }
    ids[i] = id;
  }
  return { ids, count: next };
}

export function buildTopology(position: Float32Array, index: Uint32Array, welded?: { ids: Uint32Array; count: number }): Topology {
  const triangles = index.length / 3;
  const joined = welded ?? weld(position);
  const corner = new Uint32Array(index.length);
  for (let i = 0; i < index.length; i++) corner[i] = joined.ids[index[i]];
  const point = new Float32Array(joined.count * 3);
  for (let i = 0; i < index.length; i++) {
    const v = index[i] * 3, w = corner[i] * 3;
    point[w] = position[v]; point[w + 1] = position[v + 1]; point[w + 2] = position[v + 2];
  }

  const fanStart = new Uint32Array(joined.count + 1);
  for (let i = 0; i < corner.length; i++) fanStart[corner[i] + 1]++;
  for (let v = 0; v < joined.count; v++) fanStart[v + 1] += fanStart[v];
  const fan = new Uint32Array(corner.length), filled = new Uint32Array(joined.count);
  for (let i = 0; i < corner.length; i++) {
    const v = corner[i];
    fan[fanStart[v] + filled[v]++] = (i / 3) | 0;
  }

  // islands: union of the welded vertices of every triangle
  const parent = new Uint32Array(joined.count);
  for (let v = 0; v < joined.count; v++) parent[v] = v;
  const root = (v: number) => {
    while (parent[v] !== v) { parent[v] = parent[parent[v]]; v = parent[v]; }
    return v;
  };
  for (let t = 0; t < triangles; t++) {
    const a = root(corner[t * 3]);
    parent[root(corner[t * 3 + 1])] = a;
    parent[root(corner[t * 3 + 2])] = a;
  }
  const islandOfRoot = new Int32Array(joined.count).fill(-1);
  const island = new Int32Array(triangles);
  let islands = 0;
  for (let t = 0; t < triangles; t++) {
    const r = root(corner[t * 3]);
    if (islandOfRoot[r] < 0) islandOfRoot[r] = islands++;
    island[t] = islandOfRoot[r];
  }

  const centroid = new Float32Array(triangles * 3), normal = new Float32Array(triangles * 3), area = new Float32Array(triangles);
  const islandArea = new Float32Array(islands), islandTriangles = new Uint32Array(islands);
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < triangles; t++) {
    const a = corner[t * 3] * 3, b = corner[t * 3 + 1] * 3, c = corner[t * 3 + 2] * 3;
    const ux = point[b] - point[a], uy = point[b + 1] - point[a + 1], uz = point[b + 2] - point[a + 2];
    const vx = point[c] - point[a], vy = point[c + 1] - point[a + 1], vz = point[c + 2] - point[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    area[t] = length / 2;
    if (length > 0) { normal[t * 3] = nx / length; normal[t * 3 + 1] = ny / length; normal[t * 3 + 2] = nz / length; }
    for (let k = 0; k < 3; k++) {
      centroid[t * 3 + k] = (point[a + k] + point[b + k] + point[c + k]) / 3;
      min[k] = Math.min(min[k], point[a + k], point[b + k], point[c + k]);
      max[k] = Math.max(max[k], point[a + k], point[b + k], point[c + k]);
    }
    islandArea[island[t]] += area[t];
    islandTriangles[island[t]]++;
  }
  return { triangles, position, index, corner, welded: joined.count, point, fanStart, fan, island, islands, islandArea, islandTriangles, centroid, normal, area, min, max };
}

/**
 * The triangles reached from `seed` across shared corners without leaving `accept`. `seed`
 * itself is always in. `marks` is scratch space of one entry per triangle, left clean.
 */
export function patch(topology: Topology, seed: number, accept: (triangle: number) => boolean, marks: Uint8Array) {
  const { corner, fanStart, fan } = topology;
  const found = [seed];
  marks[seed] = 1;
  for (let at = 0; at < found.length; at++) {
    const t = found[at];
    for (let k = 0; k < 3; k++) {
      const v = corner[t * 3 + k];
      for (let i = fanStart[v]; i < fanStart[v + 1]; i++) {
        const next = fan[i];
        if (marks[next] || !accept(next)) continue;
        marks[next] = 1;
        found.push(next);
      }
    }
  }
  for (const t of found) marks[t] = 0;
  return found;
}
