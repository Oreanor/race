import * as THREE from 'three';
import { optimusBlue } from '../../src/rendering/vehicleLayer/serviceLiveries.ts';
import { optimusStacks } from '../../src/rendering/vehicleLayer/carFinishes.ts';
import { tinted, type Parts } from './parts.ts';

// Pen paths in an upright hand, with a 20-unit x-height. Each knot gives
// x, y and nib width. Thin upstrokes turn into broad downstrokes.
type Stroke = [number, number, number][];
type Letter = { advance: number; paths: Stroke[] };
const oval: Stroke = [
  [15,17,2],[11,20,2.4],[4,16,5.4],[2,8,5.7],[5,1,3.8],[11,1,2.2],
  [16,8,2.1],[16,16,2.5],[13,19,3],[11,16,3.2],[15,13,2],[21,16,1.7],
];
const a: Letter = { advance: 21, paths: [
  [[15,16,2.2],[12,20,2.5],[5,17,5.5],[2,9,5.5],[4,1,4],[10,2,2],[15,12,1.7]],
  [[16,20,5.3],[15,9,5.2],[16,1,3.8],[21,3,1.8],[25,10,1.5]],
] };
const letters: Record<string, Letter> = {
  ' ': { advance: 22, paths: [] },
  K: { advance: 32, paths: [
    [[-4,17,1.5],[-8,21,3],[-5,29,3.5],[5,34,2.2],[14,34,1.5]],
    [[10,34,6.3],[9,17,6.4],[7,4,5.3],[2,0,3.1],[-3,1,1.3]],
    [[34,30,1.7],[33,35,3.8],[27,32,4],[22,23,3.2],[15,18,2],[10,17,1.7]],
    [[10,17,2],[18,16,4.7],[24,3,6.1],[31,-5,3.7],[40,-4,1.3]],
  ] },
  o: { advance: 20, paths: [oval] },
  r: { advance: 17, paths: [
    [[-2,10,1.5],[3,19,2.2],[2,21,3.6],[1,17,3.2],[10,16,4.6],
     [8,6,5.1],[10,0,3.5],[16,3,1.7],[21,11,1.6]],
  ] },
  v: { advance: 21, paths: [
    [[-2,12,1.6],[3,19,2.4],[5,17,5.5],[4,6,5.5],[7,1,4.3],[12,1,2.5],
     [17,8,2.2],[18,18,3.2],[15,20,3.1],[15,15,2.7],[20,13,1.8],[24,16,1.5]],
  ] },
  a,
  M: { advance: 40, paths: [
    [[-5,20,1.3],[-7,26,3.2],[-2,32,3.6],[10,35,2]],
    [[-8,3,1.4],[-6,0,3.8],[1,3,3.5],[6,17,2.4],[10,34,2.4]],
    [[11,34,6.3],[15,16,5.9],[17,0,4.5]],
    [[17,1,2.1],[24,18,2.3],[32,34,2.7]],
    [[33,34,6.1],[31,15,6.2],[33,2,5.7],[38,1,2.4],[44,10,1.6]],
  ] },
  i: { advance: 11, paths: [
    [[4,20,5.1],[3,7,5.5],[5,1,3.7],[11,4,1.8],[15,11,1.7]],
    [[4,26,5.7],[5,31,5.2]],
  ] },
  l: { advance: 13, paths: [
    [[-2,7,1.5],[8,21,2.1],[11,31,2.1],[8,35,2.6],[4,31,4.7],[2,16,5.5],
     [3,4,5.2],[7,0,3.1],[13,4,1.8],[17,11,1.5]],
  ] },
  k: { advance: 24, paths: [
    [[3,0,5.4],[4,20,5.7],[6,31,4.3],[11,35,2.5],[12,30,1.8],[4,15,1.6]],
    [[4,10,1.6],[10,18,2.2],[16,20,4.5],[18,16,4.6],[14,12,2.6],[7,10,1.8]],
    [[7,10,2.5],[13,9,4.6],[20,-2,5.2],[27,-5,3],[35,-1,1.3]],
  ] },
  С: { advance: 28, paths: [
    [[20,21,1.5],[26,27,3.5],[25,34,3],[15,34,2.8],[5,26,5.8],[2,12,6.7],
     [6,2,5.1],[15,0,2.9],[24,5,2.2],[29,14,1.6]],
  ] },
  о: { advance: 20, paths: [oval] },
  в: { advance: 19, paths: [
    [[3,14,2],[10,22,2.1],[12,30,2.4],[8,32,3.4],[4,26,5],[2,12,5.4],
     [4,2,4.6],[10,0,2.3],[16,5,4.7],[15,13,4.3],[10,15,2.3],[4,10,1.9]],
    [[14,5,1.9],[19,6,1.7],[23,11,1.5]],
  ] },
  Т: { advance: 28, paths: [
    [[-4,24,1.6],[1,33,3.8],[12,34,5.4],[23,33,5.1],[32,37,1.6]],
    [[14,33,6],[13,14,6],[10,3,4.6],[4,0,3.1],[-1,3,1.2]],
  ] },
  р: { advance: 21, paths: [
    [[-3,11,1.5],[1,18,2],[4,19,4],[4,7,5.2],[2,-11,5]],
    [[4,10,1.8],[10,19,2.5],[16,18,5],[17,9,5.4],[13,1,3.6],[7,2,2],[8,5,1.8],
     [15,2,2],[21,5,1.7],[25,11,1.5]],
  ] },
  а: a,
  н: { advance: 22, paths: [
    [[-1,12,1.6],[3,19,2],[5,18,5],[4,0,5.6]],
    [[4,8,2],[10,11,3],[16,11,2]],
    [[17,20,5.4],[16,8,5.4],[18,1,3.8],[23,4,1.7],[26,12,1.4]],
  ] },
  с: { advance: 18, paths: [
    [[11,12,1.6],[15,16,4],[13,20,3.2],[6,18,3.6],[2,9,5.8],[4,2,4.7],
     [10,0,2.4],[17,4,1.9],[22,12,1.6]],
  ] },
  А: { advance: 31, paths: [
    [[-5,5,1.6],[-4,0,3.8],[2,1,3.2],[9,15,2.2],[19,34,2.3]],
    [[20,34,5.2],[21,17,6.3],[25,2,5.4],[30,1,2.5],[35,9,1.6]],
    [[0,9,1.7],[6,12,3.5],[21,12,2.3]],
  ] },
  т: { advance: 31, paths: [
    [[-2,10,1.5],[2,19,2.4],[4,17,4.7],[3,0,5.5]],
    [[4,9,1.8],[10,19,2.2],[14,17,5],[13,0,5.4]],
    [[14,9,1.8],[20,19,2.2],[24,17,4.8],[24,4,5.3],[27,1,2.8],[33,7,1.6]],
  ] },
};

// Both inscriptions share one mesh. A strip follows each pen path, leaning
// the whole alphabet together so that connecting strokes meet at the same slant.
function lettering(bends: number) {
  const points: number[] = [], indices: number[] = [];
  function write(text: string, side: number) {
    const run = [...text].map(c => letters[c]);
    const scale = 358 / run.reduce((sum, c) => sum + c.advance, 0);
    let pen = -179;
    for (const letter of run) {
      for (const path of letter.paths) {
        const curve = new THREE.CatmullRomCurve3(path.map(([x,y,w]) => new THREE.Vector3(x,y,w)), false, 'catmullrom');
        const line = curve.getPoints(path.length === 2 ? 1 : (path.length - 1) * bends);
        for (const [i, p] of line.entries()) {
          const start = line[Math.max(0,i-1)], end = line[Math.min(line.length-1,i+1)];
          const dx = end.x-start.x, dy = end.y-start.y;
          const half = 0.5*p.z / Math.hypot(dx,dy);
          const k = points.length / 3;
          for (const d of [half,-half]) {
            const y = p.y + dx*d;
            const x = pen + (p.x - dy*d + 0.31*(y-12))*scale;
            points.push(606 + side*x, 346 + y*1.25 + x*0.01, side*203.4);
          }
          if (i) indices.push(k-2,k-1,k, k,k-1,k+1);
        }
      }
      pen += letter.advance*scale;
    }
  }
  write('СовТрансАвто', 1);
  write('Korova Milk', -1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * The two chrome stacks behind the cab, straight up from where the scan's crooked stubs stood to well
 * over the roof, hollow at the mouth; in thousandths of the length (see `optimusStacks`).
 */
function stacks(middle: boolean) {
  const { x, z, base, top, radius } = optimusStacks, around = middle ? 10 : 18;
  const shiny: THREE.BufferGeometry[] = [], dark: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    // a collar where it stands, the pipe, a lip at the mouth and its inside going down
    const outline = middle
      ? [[radius + 2, base], [radius + 2, base + 10], [radius, base + 12], [radius, top], [radius - 2, top], [radius - 2, top - 10]]
      : [[radius + 2.5, base], [radius + 2.5, base + 9], [radius + 1, base + 11], [radius, base + 12], [radius, top - 3], [radius + 0.8, top - 2], [radius + 0.8, top], [radius - 1.6, top], [radius - 1.6, top - 30]];
    shiny.push(new THREE.LatheGeometry(outline.map(([r, y]) => new THREE.Vector2(r, y)), around).translate(x, 0, side * z));
    dark.push(new THREE.CircleGeometry(radius - 1.6, around).rotateX(-Math.PI / 2).translate(x, top - (middle ? 10 : 30), side * z));
  }
  return { shiny, dark };
}

/** `middle`: with fewer bends, for the middle model (45-140 m off). */
export function optimusParts(box: THREE.Box3, middle: boolean): Parts {
  const unit = (box.max.x - box.min.x) / 1000;
  const place = (part: THREE.BufferGeometry) => part.scale(unit, unit, unit).translate(box.min.x, box.min.y, (box.min.z + box.max.z) / 2);
  const letters = place(lettering(middle ? 1 : 3));
  const { shiny, dark } = stacks(middle);
  return {
    matte: [tinted(letters, new THREE.Color(...optimusBlue)), ...dark.map(part => tinted(place(part), '#030304'))],
    bright: shiny.map(part => tinted(place(part), '#c7ced5')),
  };
}
