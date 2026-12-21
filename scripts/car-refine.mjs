// Final pass over the detailed, rebuilt models. After car-rebuild.mjs:
// node scripts/car-refine.mjs [--from=folder] [--near] [name ...]
// A second pass on the same input is a no-op. CAR_ROOT redirects the output for comparisons.
import '../tests/register-game.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { readGlb } from './glb.mjs';
import { volgaBelt, volgaCorners } from './car-parts/volgaRear.mjs';
import { supraTail, supraHatch, supraQuarter } from './car-parts/supraHatch.mjs';
import { wheelLips } from './car-parts/wheelLips.mjs';
import { beetleLamps } from './car-parts/beetleLamps.mjs';
import { volgaTrim, volgaCabinTrim, volgaFlanks } from './car-parts/volgaTrim.mjs';
import { volgaTraffic } from './car-parts/volgaTraffic.mjs';
import { laferrariFlanks } from './car-parts/laferrariFlanks.mjs';
import { gallardoExhaust } from './car-parts/gallardoExhaust.mjs';
import { recessTail } from './car-parts/recessTail.mjs';
import { bmwLamps } from './car-parts/bmwLamps.mjs';
import { chevyDeck } from './car-parts/chevyDeck.mjs';
import { mustangDeck } from './car-parts/mustangDeck.mjs';
import { beetleWells, mustangDetails, removeSidePipes, fastbackVents, diaboroSplitter, gtLamps,
  supraScreen, tudorGrille, ambulanceDetails } from './car-parts/exteriorDetails.mjs';
import { roadster, fleetline } from './car-parts/classicBody.mjs';
import { busNose } from './car-parts/busNose.mjs';

const { Body, ASYMMETRIC } = await import('./car-parts/body.mjs');
const { finishSides } = await import('./car-parts/symmetry.mjs');
const { ROOT, LEVELS, bakeParts, fittedGlass } = await import('./car-parts/bake.mjs');
const { restorePanels } = await import('./car-parts/panels.mjs');
const { restoreGlass } = await import('./car-parts/glazing.mjs');

const args = process.argv.slice(2);
const source = args.find(arg => arg.startsWith('--from='))?.slice(7) ?? ROOT;
const files = args.filter(arg => !arg.startsWith('--')).map(name => name + '.glb');
if (!files.length) files.push(...fs.readdirSync(source).filter(name => name.endsWith('.glb')));
fs.mkdirSync(ROOT, { recursive: true });
const written = [];
for (const file of files) {
  const name = path.basename(file, '.glb'), glb = readGlb(path.join(source, file));
  const { extras } = glb.json.asset;
  if (!extras?.rebuilt || extras.mid || extras.refined) continue;
  const body = new Body(glb);
  const scraps = body.dropPieces(({ triangles, low, high }) => triangles.size <= 4 &&
    high.every((v, k) => v - low[k] < 4));
  const moved = restorePanels(body, name);
  if (name==='double-decker') busNose(body);
  if (name==='lada-niva') {
    // The stalk flares into a single foot on the door and ends inside
    // the rectangular mirror. Sections are normal to the bend.
    body.dropPieces(({low,high})=>low[0]>365 && high[0]<411 && low[1]>190 &&
      high[1]<249 && Math.min(Math.abs(low[2]),Math.abs(high[2]))>201);
    for (const s of [-1,1]) {
      const path=[[389,207,207,8,5.5],[389,207,214,8,5.5],[389.5,207.5,216,7,5.1],
        [391,209,218,5.3,4.2],[394,212,220,4.1,3.8],[397,217,223,3.8,3.8],
        [400,222,226,3.8,3.8],[403,226,230,4.1,4],[405,228,237,4.2,4.1],[406,228,240,4.2,4.1]];
      body.ribbon(path.map(([x,y,z,rx,ry],i)=>{
        const a=path[Math.max(0,i-1)], b=path[Math.min(path.length-1,i+1)];
        const angle=Math.atan2(b[1]-a[1],b[2]-a[2]);
        return Array.from({length:17},(_,j)=>{
          const v=ry*Math.sin(j*Math.PI/8);
          return [x+rx*Math.cos(j*Math.PI/8),y+v*Math.cos(angle),s*(z-v*Math.sin(angle))];
        });
      }),s,55);
    }
  }
  if (name === 'ford-32-tudor') {
    // Stray fragments of the old visor and wiper above the new header.
    body.dropPieces(({low,high})=>low[0]>399 && high[0]<660 && low[1]>333 && high[1]<358);
    // The scan's raised plate sat behind the spare. The carrier and
    // spare wheel are separate fittings and remain on the body.
    body.dropPieces(({low,high,triangles}) => (low[0]>920 && high[0]<937 && low[1]>145 && high[1]<222 &&
      low[2]>-69 && high[2]<69 && high[2]-low[2]>125) ||
      (triangles.size<=3 && low[0]>910 && high[0]<930 && low[1]>119 && high[1]<221));
  }
  if (name === 'gallardo-police') gallardoExhaust(body);
  if (name === 'bmw-m3-e30') bmwLamps(body);
  if (name === 'chevy-taxi') chevyDeck(body);
  if (name === 'ford-31') roadster(body);
  if (name === 'fleetline-police') fleetline(body);
  if (name === 'ferrari-f40' || name === 'ferrari-diaboro') {
    recessTail(body,name==='ferrari-diaboro');
    extras.tailRecess = true;
  }
  wheelLips(body, name);
  if (name === 'supra-82') {
    supraTail(body);
    supraHatch(body);
  }
  if (name === 'gaz-24-militia') {
    // Migrate earlier rebuilds with box lamps. New ones already have folded lenses.
    const boxes = body.pieces().filter(({ triangles, low, high }) => triangles.size === 12 &&
      Math.abs(low[0] - 948) < 1 && Math.abs(high[0] - 992) < 1 && Math.abs(high[1] - low[1] - 55) < 1);
    if (boxes.length === 2) {
      body.filter((a, b, c, t) => !boxes.some(box => box.triangles.has(t)));
      volgaCorners(body, boxes[0].low[1]);
    }
    volgaBelt(body);
    volgaTrim(body);
  }
  if (name==='mustang-65') {
    removeSidePipes(body);
    fastbackVents(body);
  }
  if (name==='ferrari-diaboro') diaboroSplitter(body);
  if (name==='gt40') gtLamps(body);
  if (name==='ford-32-tudor') tudorGrille(body);
  if (name==='cadillac-ambulance') ambulanceDetails(body);
  if (name==='mustang-2018') mustangDetails(body);
  const panes = restoreGlass(body, name);
  if (name === 'gaz-24-militia') {
    volgaCabinTrim(body);
    volgaFlanks(body);
  }
  if (name==='mustang-2018') mustangDeck(body);
  if (name === 'laferrari') laferrariFlanks(body);
  if (name === 'vw-bug') {
    beetleWells(body);
    beetleLamps(body);
  }
  if (!ASYMMETRIC.has(name)) {
    // On the McLaren the negative side has the cleaner shoulder behind
    // the A pillar. Keep it even if the global scores are close.
    // Keep the Volga's original sill when replacing its separate mud flaps.
    extras.masterSide = finishSides(body, panes, name==='mclaren-f1-gtr' ? -1 : name==='gaz-24-militia' ? 1 : undefined);
  }
  if (name === 'supra-82') {
    supraScreen(body);
    supraQuarter(body);
  }
  if (name==='gaz-24-militia') extras.fittedCabin=1;
  if (name==='gaz-24-militia' && !args.includes('--near')) {
    for (const level of ['mid','far']) {
      const copy=new Body(readGlb(path.join(source,file)));
      copy.take(body);
      const windows=volgaTraffic(copy,panes,level==='far');
      fittedGlass.set(name+'/'+level,windows);
      copy.glb.json.asset.extras.fittedCabin=1;
      if (level==='mid') copy.glb.json.asset.extras.mid=1;
      fs.mkdirSync(path.join(ROOT,LEVELS[level]),{recursive:true});
      copy.write(path.join(ROOT,LEVELS[level],file),{keepNormals:true});
      written.push(await bakeParts(name,level));
    }
  }
  extras.refined = 1;
  body.write(path.join(ROOT, file), { keepNormals: true });
  if (panes) {
    fittedGlass.set(name + '/near', panes);
    await bakeParts(name, 'near');
  }
  console.log(name, moved, 'vertices adjusted,', scraps, 'scrap triangles removed,', panes?.length ?? 0, 'panes, side', extras.masterSide ?? 'both');
  written.push(file);
}
if (written.length) execFileSync(process.execPath, ['scripts/optimize-models.mjs', ...written, '--write'], { stdio: 'inherit' });
