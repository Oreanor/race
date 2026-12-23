// The Niva's nose for scan-cars.mjs. The scan leans it back as one flat slope from the grille to a sharp edge;
// on the drawing the panel stands nearly upright and the bonnet rolls over it. Thousandths of the length.
import { glaze, grid } from './fittedShell.mjs';

const run = pairs => v => {
  let i = 1;
  while (i < pairs.length-1 && v > pairs[i][0]) i++;
  const [a, A] = pairs[i-1], [b, B] = pairs[i], t = Math.max(0, Math.min(1, (v-a)/(b-a)));
  return A+(B-A)*t;
};
const ease = (a, b, v) => { const t = Math.max(0, Math.min(1, (v-a)/(b-a))); return t*t*(3-2*t); };
// how far the face stands back at each height, over the grille's upper lip; and that lip in plan
const was = run([[227,0],[240,5],[257,10],[277,17],[284,24],[292,70]]);
const drawn = run([[227,0],[240,1],[250,2.4],[257,4.4],[264,7.4],[270,11.4],[275,16],[280,22],[284,29],[287.5,42],[292,70]]);
const lip = run([[0,34.5],[69,37],[120,40],[179,44],[187,47],[194,53],[206,70]]);

export function nivaNose(faces) {
  // the scan's sheets part by a hair along the middle of the bonnet: such twins become one corner
  const kept = [], one = new Map();
  for (const p of faces.flat()) {
    if (one.has(p.join()) || p[0] > 112 || p[1] < 226 || Math.abs(p[2]) > 100) continue;
    const twin = kept.find(q => Math.hypot(q[0]-p[0], q[1]-p[1], q[2]-p[2]) < 2.2);
    if (!twin) kept.push(p);
    one.set(p.join(), twin ?? p);
  }
  faces = faces.map(t => t.map(p => one.get(p.join()) ?? p)).filter(t => new Set(t.map(p => p.join())).size === 3);
  // rows for the roll of the bonnet
  for (const at of [235, 247, 264, 270, 274, 281]) {
    const { shell, glass } = glaze(faces, [[([x]) => 105-x, ([, y]) => y-at, ([, y]) => 300-y]]);
    faces = [...shell, ...glass[0]];
  }
  const moved = faces.map(t => t.map(([x, y, z]) => {
    const w = Math.abs(z), behind = x-lip(w);
    if (x > 110 || y < 227.5 || y > 292 || w > 197) return [x, y, z];
    const share = (1-ease(184, 197, w))*(y > 283 ? 1 : 1-ease(28, 46, behind));
    let to = x+(drawn(y)-was(y))*share;
    // the indicators sit just inside their openings, which are lower than the scan's
    const box = ease(113, 119, w)*(1-ease(178, 182, w)), sunk = to-lip(w)-drawn(y);
    if (box > 0.5 && y > 234 && y < 266 && sunk > 3) to -= sunk-3;
    return grid([to, y-3.5*box*ease(246, 262, y)*(1-ease(266, 276, y)), z]);
  }));
  return moved.filter(t => new Set(t.map(p => p.join())).size === 3);
}
