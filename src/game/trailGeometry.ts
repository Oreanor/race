export type TrailPoint = { x: number; y: number };

/**
 * A ribbon passing a point: how far its left edge stands from the point (the right one is opposite).
 * `inX`, `inY`: the way from the point before; `outX`, `outY`: on to the next one (at an end of the
 * ribbon, the one piece there is). The pieces on both sides share it: they never paint over each other.
 */
export function ribbonEdge(inX: number, inY: number, outX: number, outY: number, halfWidth: number, edge: TrailPoint) {
  const inward = Math.sqrt(inX * inX + inY * inY) || 1, outward = Math.sqrt(outX * outX + outY * outY) || 1;
  const bx = outX / outward, by = outY / outward;
  let nx = -inY / inward - by, ny = inX / inward + bx;
  const length = Math.sqrt(nx * nx + ny * ny) || 1;
  nx /= length;
  ny /= length;
  const width = Math.min(halfWidth / Math.max(0.2, Math.abs(ny * bx - nx * by)), halfWidth * 1.6);
  edge.x = nx * width;
  edge.y = ny * width;
  return edge;
}
