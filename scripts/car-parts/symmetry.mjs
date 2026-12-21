// The early reflection still has to precede simplification and fitting.
// Those steps are not symmetric. Pick the cleaner finished side and carry
// its exact tessellation, creases and window edges through to the GLB.
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { buildBody } from '../../src/app/wheels/core/body.ts';

function reflect(mesh, side, keep, glass = false) {
  const { position, normal, index, uv } = mesh;
  // A cut passing within float precision of a corner must hit that corner.
  // Distances are in thousandths of body length on both skins.
  for (let i = 2; i < position.length; i += 3) {
    if (Math.abs(position[i]) < 0.0001) position[i] = 0;
  }
  const both = buildBody({
    position, normal, index, uv: uv ?? new Float32Array(position.length / 3 * 2),
    group: new Uint16Array(index.length / 3),
  }, t => keep(t) && [0,1,2].some(k => position[3*index[3*t+k]+2] * side > 0), { side, plane: 0 });

  // Reindex without joining the two normals at a swage or trim edge.
  const result = { position: [], normal: [], uv: uv ? [] : null, index: [] };
  const ids = new Map();
  for (let i = 0; i < both.position.length; i += 3) {
    const x = both.position[i], y = both.position[i+1], z = both.position[i+2];
    let a = both.normal[i], b = both.normal[i+1], c = both.normal[i+2];
    // Carry a single tangent across the bonnet, roof and windows. Keep
    // real ridges (e.g. the centre of a grille) sharp along the plane.
    if (!z && (glass || Math.abs(c) < 0.32)) {
      const length = Math.hypot(a,b) || 1;
      a /= length;
      b /= length;
      c = 0;
    }
    const tex = uv ? both.uv.subarray(2*i/3, 2*i/3+2) : [];
    const key = [x,y,z,a,b,c,...tex].join();
    if (!ids.has(key)) {
      ids.set(key, ids.size);
      result.position.push(x,y,z);
      result.normal.push(a,b,c);
      result.uv?.push(...tex);
    }
    result.index.push(ids.get(key));
  }
  return result;
}

function pairedPanes(body, panes, side) {
  const { scale, translation } = body.node;
  const centre = body.middle * (scale?.[2] ?? 1) + (translation?.[2] ?? 0);
  const unit = body.size * (scale?.[2] ?? 1) / 1000;
  return panes.flatMap(pane => {
    const { position, normal } = pane.attributes;
    const points = Array.from(position.array, (v, i) => i % 3 === 2 ? (v - centre) / unit : v);
    if (!points.some((v,i) => i % 3 === 2 && v * side > 0)) return [];
    if (!points.some((v,i) => i % 3 === 2 && v * side < 0)) {
      // Separate panes need their own centres for outward winding in bakeParts.
      const twin = pane.clone();
      const { position: p, normal: n } = twin.attributes;
      for (let i = 0; i < p.count; i++) {
        p.setZ(i, 2 * centre - p.getZ(i));
        n.setZ(i, -n.getZ(i));
      }
      const tri = twin.index.array;
      for (let i = 0; i < tri.length; i += 3) [tri[i+1], tri[i+2]] = [tri[i+2], tri[i+1]];
      return [pane, twin];
    }
    const pair = reflect({ position: points, normal: normal.array, index: pane.index.array }, side, () => true, true);
    if (!pair.index.length) return [];
    for (let i = 2; i < pair.position.length; i += 3) pair.position[i] = centre + pair.position[i] * unit;
    const p = new Float32BufferAttribute(pair.position, 3), n = new Float32BufferAttribute(pair.normal, 3);
    return [new BufferGeometry().setAttribute('position', p).setAttribute('normal', n).setIndex(pair.index)];
  });
}

export function finishSides(body, panes, preferredSide) {
  const side = preferredSide ?? (body.flaws(1).score <= body.flaws(-1).score ? 1 : -1);
  const cabin = body.cabinTriangles();
  const skin = reflect(body, side, t => !cabin.has(t));
  const inside = new Map();
  for (const t of cabin) for (const i of body.index.slice(3*t, 3*t+3)) {
    if (!inside.has(i)) {
      inside.set(i, skin.position.length / 3);
      skin.position.push(...body.at(i));
      skin.normal.push(...body.normal.slice(3*i, 3*i+3));
      skin.uv?.push(...body.uv.slice(2*i, 2*i+2));
    }
    skin.index.push(inside.get(i));
  }
  Object.assign(body, skin);
  body.fixed.clear();
  if (panes) panes.splice(0, panes.length, ...pairedPanes(body, panes, side));
  return side;
}
