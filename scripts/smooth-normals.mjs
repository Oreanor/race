// A generated car's skin is never quite even: every few centimetres it dips or swells a
// little, and its normals follow, so a highlight breaks up on it and the body reads as dented.
// Here the normals are evened out while the shape is left alone: panels shade as smooth sheet
// metal again, and what is truly an edge (a sill, a window frame, a wing's fold) stays one.

const RAD = Math.PI / 180;

/**
 * Evened normals for a mesh, in place. `position` and `normal`: three numbers a vertex;
 * `index`: three vertices a triangle. Vertices at one place (the model splits them wherever
 * its picture is cut) are treated as one, so a seam of the picture does not show as an edge.
 * `options.noise`: two facets turned by about this much (degrees) or less are taken for one
 * uneven surface; `rounds`: how many times the facets are evened with their neighbours, each
 * round reaching one facet further; `crease`: a fold sharper than this (degrees) is an edge,
 * whose two sides do not share a normal.
 */
export function smoothNormals(position, index, normal, options = {}) {
  const noise = options.noise ?? 24, rounds = options.rounds ?? 5, crease = options.crease ?? 42;
  const vertices = position.length / 3, triangles = Math.floor(index.length / 3);
  if (!vertices || !triangles) return;

  // one id per place
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) {
    const c = i % 3, v = position[i];
    if (v < min[c]) min[c] = v;
    if (v > max[c]) max[c] = v;
  }
  const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const GRID = 2 ** 17, step = GRID / extent;
  const place = new Uint32Array(vertices);
  const seen = new Map();
  let places = 0;
  for (let v = 0; v < vertices; v++) {
    const key = (Math.round((position[v * 3] - min[0]) * step) * (GRID + 1) + Math.round((position[v * 3 + 1] - min[1]) * step)) * (GRID + 1)
      + Math.round((position[v * 3 + 2] - min[2]) * step);
    let id = seen.get(key);
    if (id === undefined) { id = places++; seen.set(key, id); }
    place[v] = id;
  }

  // each facet's own normal and area
  let facet = new Float32Array(triangles * 3);
  const area = new Float32Array(triangles);
  for (let t = 0; t < triangles; t++) {
    const a = index[t * 3] * 3, b = index[t * 3 + 1] * 3, c = index[t * 3 + 2] * 3;
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, length = Math.hypot(x, y, z);
    if (length < 1e-20) continue;
    area[t] = length / 2;
    facet[t * 3] = x / length; facet[t * 3 + 1] = y / length; facet[t * 3 + 2] = z / length;
  }

  // the facets around each place
  const first = new Uint32Array(places + 1);
  for (let t = 0; t < triangles; t++) if (area[t] > 0) for (let k = 0; k < 3; k++) first[place[index[t * 3 + k]] + 1]++;
  for (let p = 0; p < places; p++) first[p + 1] += first[p];
  const around = new Uint32Array(first[places]), fill = first.slice(0, places);
  for (let t = 0; t < triangles; t++) if (area[t] > 0) for (let k = 0; k < 3; k++) around[fill[place[index[t * 3 + k]]]++] = t;

  // each facet towards its neighbours, the more the nearer their normals are to its own: a
  // dent goes, an edge (a neighbour turned far away counts for nothing) stays
  const tolerance = 1 - Math.cos(noise * RAD);
  for (let round = 0; round < rounds; round++) {
    const next = new Float32Array(triangles * 3);
    for (let t = 0; t < triangles; t++) {
      if (!(area[t] > 0)) continue;
      const nx = facet[t * 3], ny = facet[t * 3 + 1], nz = facet[t * 3 + 2];
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 3; k++) {
        const p = place[index[t * 3 + k]];
        for (let i = first[p]; i < first[p + 1]; i++) {
          const o = around[i] * 3;
          const weight = area[around[i]] * Math.exp(-(1 - (nx * facet[o] + ny * facet[o + 1] + nz * facet[o + 2])) / tolerance);
          x += facet[o] * weight; y += facet[o + 1] * weight; z += facet[o + 2] * weight;
        }
      }
      const length = Math.hypot(x, y, z);
      if (length > 1e-20) { next[t * 3] = x / length; next[t * 3 + 1] = y / length; next[t * 3 + 2] = z / length; }
      else { next[t * 3] = nx; next[t * 3 + 1] = ny; next[t * 3 + 2] = nz; }
    }
    facet = next;
  }

  // a vertex takes the evened facets around its place that lie on its own side of an edge:
  // the side its normal in the model pointed to
  const fold = Math.cos(crease * RAD);
  for (let v = 0; v < vertices; v++) {
    const rx = normal[v * 3], ry = normal[v * 3 + 1], rz = normal[v * 3 + 2];
    const p = place[v];
    let x = 0, y = 0, z = 0;
    for (let i = first[p]; i < first[p + 1]; i++) {
      const o = around[i] * 3;
      if (rx * facet[o] + ry * facet[o + 1] + rz * facet[o + 2] < fold) continue;
      const weight = area[around[i]];
      x += facet[o] * weight; y += facet[o + 1] * weight; z += facet[o + 2] * weight;
    }
    const length = Math.hypot(x, y, z);
    if (length < 1e-20) continue;
    normal[v * 3] = x / length; normal[v * 3 + 1] = y / length; normal[v * 3 + 2] = z / length;
  }
}
