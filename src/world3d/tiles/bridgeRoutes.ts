import { partialSpan, planRoadNetwork, type RoadWay, type RoadXY, type RoadPoint, type RoadSurfaces } from './roadNetwork.ts';

type Fragment = { id: number; line: RoadXY[] };
type End = { fragment: Fragment; start: boolean };
const key = (p: RoadXY) => p.x + ',' + p.y;

/** Reassemble unambiguous spans and approaches before classifying culverts, placing
 * stations or easing grades. Keep junctions and changes of structure intact. */
export function planBridgeRoutes(ways: Map<number, RoadWay>, extent: number, span: number,
  at: RoadSurfaces, visible: (pts: RoadPoint[]) => boolean) {
  const ends = new Map<string, End[]>();
  const fragments: Fragment[] = [];
  const joined = new Map(ways);
  for (const [id, way] of ways) for (const line of way.lines) {
    if (way.originals || (!way.bridge && (!way.source || way.lines.length !== 1))) continue;
    if (line.length < 2) continue;
    const fragment = { id, line };
    fragments.push(fragment);
    for (const start of [true,false]) {
      const p = start ? line[0] : line[line.length-1];
      if (p.x % extent && p.y % extent) continue;
      const list = ends.get(key(p)) ?? [];
      list.push({ fragment, start });
      ends.set(key(p), list);
    }
  }
  const links = new Map<string, End>();
  const tip = (id: number, start: boolean) => id + ':' + start;
  const point = (e: End) => e.start ? e.fragment.line[0] : e.fragment.line.at(-1)!;
  // Neighbours clip independently rounded buffer coordinates. Only
  // reconsider unmatched ends of one source on one edge, away from corners.
  const unmatched = new Map<string, End[]>();
  for (const list of ends.values()) {
    if (list.length !== 1) continue;
    const e = list[0], p = point(e), source = ways.get(e.fragment.id)!.source;
    if (!source || (p.x % extent === 0 && p.y % extent === 0)) continue;
    const edge = p.x % extent === 0 ? 'x' + p.x : 'y' + p.y;
    const k = source + ':' + edge;
    const group = unmatched.get(k) ?? [];
    group.push(e);
    unmatched.set(k, group);
  }
  for (const pair of [...ends.values(), ...unmatched.values()]) {
    if (pair.length !== 2) continue;
    const [a,b] = pair;
    // Only undo a tile cut. Two ramps ending on the same side of an edge
    // are still independent source objects, even if the MVT ID was reused.
    const inward = (end: End) => {
      const line = end.fragment.line;
      return end.start ? line[1] : line[line.length-2];
    };
    const p = point(a), q = point(b);
    const u = inward(a), v = inward(b);
    if (!(p.x % extent === 0 && (u.x-p.x)*(v.x-p.x) < 0) &&
        !(p.y % extent === 0 && (u.y-p.y)*(v.y-p.y) < 0)) continue;
    const x = ways.get(a.fragment.id)!, y = ways.get(b.fragment.id)!;
    if (x === y || x.bridge !== y.bridge || x.source !== y.source || x.level !== y.level || x.half !== y.half ||
        x.foot !== y.foot || !!x.rail !== !!y.rail) continue;
    if (p.x !== q.x || p.y !== q.y) {
      if (Math.hypot(p.x - q.x, p.y - q.y) > 1) continue;
      const seam = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      for (const { fragment, start } of pair) {
        const original = fragment.line, way = joined.get(fragment.id)!;
        fragment.line = original.slice();
        fragment.line[start ? 0 : fragment.line.length - 1] = seam;
        joined.set(fragment.id, { ...way, lines: way.lines.map(l => l === original ? fragment.line : l) });
      }
    }
    // A span can leave a tile and return. Share the cut position but
    // keep the other lines and their ownership when stitching the chain.
    if (x.lines.length > 1 || y.lines.length > 1) continue;
    links.set(tip(a.fragment.id,a.start), b);
    links.set(tip(b.fragment.id,b.start), a);
  }
  const visited = new Set<number>();
  for (const f of fragments) {
    const start = !links.has(tip(f.id,true));
    if (visited.has(f.id) || links.has(tip(f.id,start)) || !links.has(tip(f.id,!start))) continue;
    const chain: Fragment[] = [];
    let end: End | undefined = { fragment: f, start };
    while (end) {
      const { id, line } = end.fragment;
      chain.push({ id, line: end.start ? line : line.slice().reverse() });
      visited.add(id);
      joined.delete(id);
      end = links.get(tip(id,!end.start));
    }
    // Both workers choose the same direction even if their local IDs differ.
    const first = chain[0].line[0], last = chain[chain.length-1].line.at(-1)!;
    if (first.x > last.x || (first.x === last.x && first.y > last.y)) {
      chain.reverse();
      for (const part of chain) part.line = part.line.slice().reverse();
    }
    const [head, ...tail] = chain, way = ways.get(head.id)!;
    // On long spans keep even straight cuts as sampling anchors. Otherwise
    // different visible lengths move every station, including the shoreline.
    const keepCuts = way.bridge && partialSpan(chain.flatMap(part => part.line), extent);
    const line = head.line.slice(), tileCuts = [];
    for (const part of tail) {
      tileCuts.push({ at: part.line[0], nextId: part.id });
      if (!keepCuts) {
        const p = line[line.length-2], q = line[line.length-1], r = part.line[1];
        const ux = q.x-p.x, uy = q.y-p.y, vx = r.x-q.x, vy = r.y-q.y;
        if (ux*vx+uy*vy > 0 && Math.abs(ux*vy-uy*vx) < 1e-7) line.pop();
      }
      line.push(...part.line.slice(1));
    }
    joined.set(head.id, { ...way, lines: [line], tileCuts });
  }
  return planRoadNetwork(joined, extent, span, at, pts => visible(pts) ||
    pts.some((p,i) => i > 0 && Math.max(p[0],pts[i-1][0]) >= 0 && Math.min(p[0],pts[i-1][0]) <= span &&
      Math.max(p[1],pts[i-1][1]) >= 0 && Math.min(p[1],pts[i-1][1]) <= span));
}
