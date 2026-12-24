const { roundBends } = await import('../src/world3d/tiles/roadBends.ts');
const { tileSpan } = await import('../src/world3d/mercator.ts');
const k = tileSpan(14) / 4096;

/** Points every 2 cm beside a road drawn through these points, `offset` (m) to its side. */
export function alongside(points, offset, metersScale) {
  const ways = new Map([[0, { cls: 'primary', lines: [points.map(([x, y]) => ({ x, y }))], half: 5, bridge: false, level: 0 }]]);
  roundBends(ways, new Set(), () => k * metersScale);
  const line = ways.get(0).lines[0].map(({ x, y }) => [x * k, y * k]);
  const unit = i => { const [p, q] = [line[i - 1], line[i]], d = Math.hypot(q[0] - p[0], q[1] - p[1]); return [(q[0] - p[0]) / d, (q[1] - p[1]) / d]; };
  const beside = line.map(([x, z], i) => {
    const u = unit(i || 1), v = unit(Math.min(i + 1, line.length - 1)), sum = 1 + u[0] * v[0] + u[1] * v[1], by = offset / metersScale / sum;
    return [x - (u[1] + v[1]) * by, z + (u[0] + v[0]) * by];
  });
  return beside.slice(1).flatMap(([x, z], i) => {
    const [px, pz] = beside[i], count = Math.ceil(Math.hypot(x - px, z - pz) * metersScale / 0.02);
    return Array.from({ length: count }, (_, n) => [px + (x - px) * n / count, pz + (z - pz) * n / count]);
  });
}

/** The faces of a mesh over or under a point. */
export function meshHits(mesh, x, z) {
  const result = [];
  const { positions: p, index: I, uvs } = mesh;
  for (let j = 0; j < I.length; j += 3) {
    const a = I[j] * 3, b = I[j + 1] * 3, c = I[j + 2] * 3, dx = x - p[a], dz = z - p[a + 2], u = p[b] - p[a], v = p[b + 2] - p[a + 2], s = p[c] - p[a], t = p[c + 2] - p[a + 2];
    const den = u * t - v * s;
    if (Math.abs(den) < 1e-8) continue;
    const l = (dx * t - dz * s) / den, m = (dz * u - dx * v) / den;
    if (l >= -1e-6 && m >= -1e-6 && l + m <= 1.000001) result.push({ height: +(p[a + 1] * 100).toFixed(2), u: uvs ? +(uvs[a / 3 * 2] * (1 - l - m) + uvs[b / 3 * 2] * l + uvs[c / 3 * 2] * m).toFixed(3) : null });
  } return result;
}
