// Repairs the cars' scans for good, in their files: torn glass, loose scraps, a side that came
// out worse than the other, crooked grilles; then puts in their panes and fittings. The game
// shows the files as they are.
//
//   node scripts/car-rebuild.mjs [--from=folder] [--parts] [--near] [name ...]
//
// With no names: every car. --parts: only the panes and fittings anew (after an edit of
// scripts/car-parts/windows.ts and the like). A body already repaired (asset.extras.rebuilt)
// is not repaired again: take it from where the scan is with --from. --near: the near level only.
import '../tests/register-game.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readGlb } from './glb.mjs';
import { inFireLadders } from './car-body-fixes.mjs';

const { LEVELS, ROOT, bakeParts, dropParts, fittedGlass, gameBox, partsOf } = await import('./car-parts/bake.mjs');
const { fitPanes, seedPanes } = await import('./car-parts/fitGlass.mjs');
const THREE = await import('three');
const { mergeVertices } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');
const { MeshoptSimplifier } = await import('meshoptimizer');
await MeshoptSimplifier.ready;

/**
 * The panes for a model seen from further off: glass is smooth, so a few triangles keep its shape; the
 * outline may give a little (error, a share of each pane's size).
 */
function coarseGlass(panes, share, error) {
  return panes.map(pane => {
    const bare = new THREE.BufferGeometry();
    bare.setAttribute('position', pane.attributes.position);
    if (pane.index) bare.setIndex(pane.index);
    const welded = mergeVertices(bare, 1e-4);
    const index = new Uint32Array(welded.index.array), position = new Float32Array(welded.attributes.position.array);
    const [kept] = MeshoptSimplifier.simplify(index, position, 3, Math.max(6, Math.floor(index.length * share / 3) * 3), error, []);
    if (!kept.length) return pane;
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', welded.attributes.position.clone());
    out.setIndex(new THREE.BufferAttribute(new Uint32Array(kept), 1));
    out.computeVertexNormals();
    return out;
  });
}
const { roundLamps, lampsOf, placeLamps, measuredLamps } = await import('./car-parts/roundLamps.mjs');
const lampsFound = new Map();
const { Body, ASYMMETRIC } = await import('./car-parts/body.mjs');
const { repairs } = await import('./car-parts/repairs.mjs');

const args = process.argv.slice(2);
const source = args.find(arg => arg.startsWith('--from='))?.slice(7) ?? ROOT;
const onlyParts = args.includes('--parts'), onlyNear = args.includes('--near');
const asked = args.filter(arg => !arg.startsWith('--'));
const names = asked.length ? asked : fs.readdirSync(path.join(ROOT, 'lod')).filter(f => f.endsWith('.glb')).map(f => f.slice(0, -4));

/**
 * The most triangles a near body keeps, and how far simplifying may move it, in thousandths of its
 * length (1 ≈ 5 mm): the light scans are this heavy and look no worse.
 */
// every triangle in a near file (body, glass and fittings together) counts against this
const TRIANGLES = 16000, DRIFT = 0.6;
/**
 * Cars whose fittings are many: a lighter near body, and nothing kept that is seen only from
 * under the floor (the lowest look comes from this far below level, as a sine).
 */
// the howler's cab scan is a lump of dents: smoothed hard
// the Diaboro's scan is kept as it was: its whole body and its many fittings on top
const LIGHT = { howler: { triangles: 6000, drift: 1.8, lowest: -0.15, fair: 40 }, 'ferrari-diaboro': { triangles: 18000 } };
/** the same for the middle level, shown from 45 m on */
const MID_TRIANGLES = 4500, MID_DRIFT = 4;
/**
 * Where the shading breaks into a sharp edge, in degrees of fold, by level: crisp near, softer
 * further off, where an edge is a pixel and each break costs the file corners.
 */
const CREASE = { near: 60, mid: 70, far: 90 };
/** far models made from the near scan, where the far one is too rough to repair: their triangles and drift */
const FAR_FROM_NEAR = { vaz2108: [1500, 12] };
/** how far a far stand-in may move while it is brought back to its triangles before the panes were cut in */
const FAR_DRIFT = 8;
/** the triangles of a file's body as the scan had them */
const trianglesIn = file => { const { json } = readGlb(file); return json.accessors[json.meshes[0].primitives[0].indices].count / 3; };

const written = [];
for (const name of names) {
  // the far model keeps the near one's wheels: each level evens them about its own middle, a hair apart
  let nearMounts = null;
  if (!onlyParts) {
    for (const level of onlyNear ? ['near'] : ['near', 'far']) {
      const coarse = level === 'far' && FAR_FROM_NEAR[name];
      const from = path.join(source, LEVELS[coarse ? 'near' : level], `${name}.glb`), to = path.join(ROOT, LEVELS[level], `${name}.glb`);
      const glb = readGlb(from);
      if (glb.json.asset.extras?.rebuilt) { console.log(`${LEVELS[level]}${name}: repaired before`); continue; }
      const box = await gameBox(from, name, level);
      dropParts(glb);
      const body = new Body(glb), before = body.index.length / 3;
      // the cars are painted in code: a scan with a picture loses it
      if (body.uv) body.dropPicture();
      // the open roadster shows its gear: it keeps it
      // the axles and hubs go, and whatever else sits inside a wheel: the game's wheel goes there
      if (name !== 'ford-31') { body.dropAxles(); body.dropWheelSpace(); body.flushHubs(); }
      // both sides from the better one; the bus has its platform on one side only
      if (!ASYMMETRIC.has(name)) { const { side, twins } = body.mirrorBetter(); console.log(level + '/' + name, 'from side', side, 'parts from across', twins); }
      repairs[name]?.(body, level === 'far');
      // the small holes the scan left in its skin: closed
      const holes = body.closeHoles();
      if (holes) console.log(level + '/' + name, 'holes closed', holes);
      // the wells' inner walls even where the wheel turns: no crumpled hub stubs or lids left on them
      if (name !== 'ford-31') console.log(level + '/' + name, 'well walls evened', body.evenWells());
      if (name !== 'ford-31') console.log(level + '/' + name, 'arches cut round', body.roundArches(), '| cut under the arches', body.cutUnderArches());
      // crumpled round lamps made round: found by the road beams' lens rows (the far stand-in is too coarse to tell)
      if (level !== 'far') {
        const notes = roundLamps(body, lampsOf(name, body));
        notes.push(...measuredLamps(body, name, notes.found));
        lampsFound.set(name, notes.found);
        console.log(level + '/' + name, 'lamps', notes.join(' | '));
      } else if (lampsFound.get(name)?.length) console.log(level + '/' + name, 'lamps', placeLamps(body, lampsFound.get(name)).join(' | '));
      // dents smoothed before the glass is fitted: it lies on the skin as smoothed
      // the ladders are put in exactly (straight rails, even rungs) and stay as they are, smoothing included
      const raw = level === 'near' && name === 'fire-truck-no5' ? body.raw() : [], ladders = [];
      for (let i = 0; i < raw.length / 3; i++) if (inFireLadders(raw, i)) ladders.push(i);
      for (const i of ladders) body.fixed.add(i);
      // the arches' outline stays round
      // (not on the far stand-in: its few triangles would be taken from the lamps instead)
      if (name !== 'ford-31' && level !== 'far') console.log(level + '/' + name, 'arch corners kept', body.lockArches());
      // (the cab-over's panels and pipes are true as they are: smoothing only bends them)
      if (level === 'near' && name !== 'optimus') body.fair(LIGHT[name]?.fair);
      // the panes drawn by hand fitted to the openings this body has
      // (a body built in code brings its own panes, set in as it was built)
      const panes = body.ownGlass ? [] : [...partsOf(name, box, level).glass, ...seedPanes(body, name)];
      const { fitted: glass, exact, report } = fitPanes(body, panes, level === 'far');
      if (body.ownGlass) glass.push(...body.ownGlass);
      console.log(`${level}/${name} glass: ${report.join(' | ')}`);
      fittedGlass.set(`${name}/${level}`, level === 'far' ? coarseGlass(glass, 0.05, 0.02) : glass);
      if (level === 'near') fittedGlass.set(`${name}/mid`, coarseGlass(glass, 0.1, 0.01));
      const torn = body.dropBehind(exact);
      const hidden = body.dropHidden(glass, level === 'near' ? LIGHT[name]?.lowest : undefined);
      let middle = null;
      if (coarse) {
        body.fixed.clear();
        body.simplify(...coarse, true);
      } else if (level === 'far') body.simplify(before, FAR_DRIFT, true);
      if (level === 'near') {
        // the body gets what the glass and the fittings leave of the budget, by drifting further if it must
        const parts = partsOf(name, box, level), extra = [...glass, ...parts.matte, ...parts.bright, ...parts.glow]
          .reduce((sum, g) => sum + (g.index ? g.index.count : g.attributes.position.count) / 3, 0);
        const target = Math.max(4000, Math.floor((LIGHT[name]?.triangles ?? TRIANGLES) - extra));
        for (let drift = LIGHT[name]?.drift ?? DRIFT; ; drift *= 1.5) {
          body.simplify(target, drift);
          // (no further than a few times the usual drift: past that the shape goes)
          if (body.index.length / 3 <= target * 1.01 || drift > 5) break;
        }
        if (!onlyNear) {
          middle = new Body(readGlb(from));
          middle.take(body);
          // what the near level keeps as it is (lamp domes, bars, the arches' outline) stays so here too
          middle.fixed = new Set(body.fixed);
          // no more than the middle scan had
          const scanMid = path.join(source, LEVELS.mid, `${name}.glb`);
          middle.simplify(Math.min(MID_TRIANGLES, fs.existsSync(scanMid) ? trianglesIn(scanMid) : MID_TRIANGLES), MID_DRIFT, true);
        }
      }
      const mounts = glb.json.scenes[0].extras?.wheelMounts;
      if (level === 'near' && mounts) nearMounts = structuredClone(mounts);
      else if (nearMounts) glb.json.scenes[0].extras.wheelMounts = structuredClone(nearMounts);
      glb.json.asset.extras = { ...glb.json.asset.extras, rebuilt: 1 };
      body.faceOut(glass);
      body.crease = CREASE[level];
      body.write(to);
      if (middle) {
        middle.faceOut(glass);
        middle.crease = CREASE.mid;
        middle.glb.json.asset.extras = { ...glb.json.asset.extras, mid: 1 };
        middle.write(path.join(ROOT, LEVELS.mid, `${name}.glb`));
        console.log(`mid/${name}: ${middle.index.length / 3} triangles`);
      }
      console.log(`${LEVELS[level]}${name}: ${before} → ${body.index.length / 3} triangles, ${torn} cut at the panes, ${hidden} out of sight`);
    }
  }
  for (const level of onlyNear ? ['near'] : ['near', 'mid', 'far']) {
    // On a repeat build the refined body already includes its own fitted
    // panes. Do not replace them with the default window profiles.
    if (!onlyParts && level === 'near' && readGlb(path.join(ROOT, name + '.glb')).json.asset.extras?.refined) continue;
    written.push(await bakeParts(name, level));
  }
}
if (written.length) execFileSync(process.execPath, ['scripts/optimize-models.mjs', ...written, '--write'], { stdio: 'inherit' });
if (!onlyParts && written.length) execFileSync(process.execPath, ['scripts/car-refine.mjs', ...(onlyNear ? ['--near'] : []), ...names], { stdio: 'inherit' });
