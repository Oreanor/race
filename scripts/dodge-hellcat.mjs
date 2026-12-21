// node scripts/dodge-hellcat.mjs [docs/dodge_hellcat.glb]
import '../tests/register-game.mjs';
import { readGlb, readAccessor } from './glb.mjs';

const { Body } = await import('./car-parts/body.mjs');
const { bridge, buildShell, grid, split } = await import('./car-parts/fittedShell.mjs');
const source = process.argv[2] ?? 'docs/dodge_hellcat.glb';

const mirrorFaces=[];
function scan() {
  const body = new Body(readGlb(source));
  const raw = readAccessor(body.glb, body.primitive.attributes.POSITION);
  // Nose along +Z, centre row within a few steps of the quantised midpoint.
  const scale = 1000 / body.high[2];
  const points = Array.from({ length: raw.length / 3 }, (_, i) => {
    const z = (raw[i*3] - body.high[0]/2) * scale;
    const p = grid([1000 - raw[i*3+2]*scale, raw[i*3+1]*scale, Math.abs(z)<0.3 ? 0 : z]);
    // Collapse the pinched fold at the outer edge of the headlamp.
    return p[0]===47.85 && p[1]===148.51 && p[2]>0 ? [48.34,141.67,169.78] : p;
  });
  // The scanned tyres and their inner discs are separate from the wells.
  body.position = points.flat();
  const mirror = new Set();
  for (const {low,high,triangles} of body.pieces()) {
    if (high[2]>210 && low[2]>165) {
      for (const t of triangles) for (const i of body.index.slice(3*t,3*t+3)) mirror.add(i);
    }
  }
  for(const [i,p] of points.entries()) {
    const [x,y,z]=p;
    points[i]=mirror.has(i)?grid([x-23,195+0.87*(y-194),z+2-0.42*Math.max(0,193-y)]):reshape(p);
  }
  // Replace the scan's lamp inserts and door handles. Discard tyre fragments
  // as well as the four large wheel meshes.
  body.dropPieces(({ low, high, triangles }) => triangles.size < 8 ||
    (high[0]<90 && low[1]>120 && high[1]<165) ||
    (low[0]>590 && high[0]<650 && low[1]>170) ||
    (low[1] < 15 && high[1] < 155));
  const faces = [];
  for (let i=0; i<body.index.length; i+=3) {
    const tri = body.index.slice(i,i+3).map(v => points[v]);
    if(mirror.has(body.index[i])) {
      mirrorFaces.push(tri);
      continue;
    }
    if (!tri.some(p => p[2] > 0)) continue;
    const poly = split(tri, p => -p[2])[0];
    for (let k=2; k<poly.length; k++) faces.push([poly[0],poly[k-1],poly[k]]);
  }
  const skin = new Map();
  for (const tri of faces) {
    const key = tri.map(p => p.join()).sort().join();
    if (!skin.delete(key)) skin.set(key,tri);
  }
  return [...skin.values()];
}

// Dimensions on the sheet are 5020 x 1920 x 1450 mm. Coordinates below are
// thousandths of length, starting at the nose and the tyre contact plane.
const clamp = t => Math.max(0, Math.min(1,t));
function reshape([x,y,z]) {
  const nose = clamp((120-x)/70);
  const tail = clamp((x-870)/95);
  // Tuck in the flares without narrowing the doors or recesses for the tyres.
  const width = 192 - 2*clamp((x-820)/120);
  const fromAxle = Math.min(Math.abs(x-194),Math.abs(x-780));
  const scanWidth = 204 - 10*clamp((fromAxle-50)/100);
  if (z>165) z = 165 + (z-165)*(width-165)/(scanWidth-165);
  z = flank(x,y,z);
  // The bonnet projects over the lamps. Pull its edge forward without
  // moving the rear wall of the recess, which starts below the lip.
  x -= 9*clamp((y-149)/4)*clamp((171-y)/12)*clamp((58-x)/12);
  // Bring the splitter behind the front bumper and lift its leading edge.
  const lip = clamp((60-y)/18);
  x += nose*(lip*(4+0.12*Math.max(0,65-x)) - (1-lip)*10*clamp((y-68)/22)*clamp((156-y)/33));
  y += 6*nose*lip + 3*clamp((55-y)/15);
  x -= tail*(6*clamp((112-y)/20)+9*clamp((y-150)/18));
  y -= tail*4*clamp((92-y)/26)*clamp((z-42)/35);
  y += tail*5*clamp((y-180)/32);
  return grid([Math.max(0,x),y,z]);
}

// Trim a single opening from the shoulder up. Retain the original return at
// each end and walk its cut edges in order so the new skin shares every vertex.
function shoulder(faces) {
  const shell=[], edges=new Map();
  const inside = ([x,y]) => Math.min(x-249,887-x,y-176-0.037*(x-300));
  for (const tri of faces) {
    if (tri.every(p=>inside(p)>0)) continue;
    const cuts=[];
    const poly=split(tri,inside,(_a,_b,p)=>cuts.push(grid(p)))[0].map(grid);
    for(let i=2;i<poly.length;i++) shell.push([poly[0],poly[i-1],poly[i]]);
    if(cuts.length===2) {
      const [a,b]=cuts;
      for(const [p,q] of [[a,b],[b,a]]) {
        if(!edges.has(p.join())) edges.set(p.join(),[]);
        edges.get(p.join()).push(q);
      }
    }
  }
  const chain=[...edges.values()].flat().filter(p=>!p[2]).sort((a,b)=>a[0]-b[0]);
  const rim=[chain[0]];
  while(rim.length<=edges.size) {
    const next=edges.get(rim.at(-1).join()).find(p=>p.join()!==rim.at(-2)?.join());
    if(!next) break;
    rim.push(next);
  }
  if(rim.length!==edges.size || rim.at(-1)[2]) throw Error('Open shoulder on Hellcat');
  return {shell,rim};
}

// Each section of the roof and the two screens runs from the centreline
// to the pillar. The third and fourth coordinates follow the sweep in plan
// and elevation. The last column is the half-width at that station.
const canopy = [
  [270,203,280,193,166],
  [284,206,309,199,151],
  [291,208,319,202,140],
  [299,213,327,206,147],
  [317,223,341,213,145],
  [343,236,362,224,139],
  [373,251,385,237,131],
  [401,263,407,250,124],
  [418,270,420,258,118],
  [425,272,424,261,110],
  [433,276,432,266,120],
  [460,282,460,273,123],
  [500,287,500,278,124],
  [550,289,550,282,125],
  [600,289,600,282,125],
  [650,288,650,281,125],
  [690,286,690,278,123],
  [717,281,717,272,120],
  [732,276,732,266,116],
  [741,272,742,263,110],
  [749,268,750,259,117],
  [770,257,771,249,124],
  [794,245,792,239,130],
  [812,236,804,231,132],
  [819,232,808,229,125],
  [828,228,821,225,139],
  [851,222,849,218,162],
];

// Bottom and top of each side window section. The offset between the two
// stations at the division gives the post its rake in elevation and plan.
const sideLight = [
  [358,197,362,200], [377,197.5,381,215], [400,198,402,231],
  [434,199,435,249], [457,199.5,457,257], [480,200,480,261],
  [515,201,515,263], [554,202,554,264], [603,203,594,264],
  [612,205,603,264], [630,209,630,262], [649,214,648,257],
  [665,218,663,249], [680,222,678,239], [688,224,688,230],
];

// Cut once on the full scan. Lock the resulting seam before simplification.
// Long triangles in traffic LODs must not creep over the door glass.
const {shell:lowerBody,rim}=shoulder(scan());
const seam=new Set(rim.map(p=>p.join()));
function panes(shell,level) {
  const glass=[[],[],[],[]];
  const steps=level==='near'?12:level==='mid'?7:4;
  const roof=canopy.map(([x,y,u,v,z])=>Array.from({length:steps+1},(_,i)=>{
    const t=i/steps;
    return grid([x+(u-x)*t*t,y+(v-y)*t*t,z*t]);
  }));
  for(let i=1;i<roof.length;i++) {
    const part=i>2&&i<=9 ? glass[0] : i>19&&i<=24 ? glass[1] : shell;
    bridge(part,roof[i-1],roof[i]);
  }
  const post=([x,y,u,v])=>{
    const point=(x,y)=>grid([x,y,166-0.43*(y-197)-0.00044*Math.max(520-x,0)**2+0.12*Math.max(x-611,0)]);
    return [point(u,v),point((x+u)/2,(y+v)/2),point(x,y)];
  };
  const doors=sideLight.map(post);
  for(let i=1;i<doors.length;i++) bridge(i===9?shell:glass[i<9?2:3],doors[i-1],doors[i]);
  const rail=roof.map(row=>row.at(-1));
  const quarter = [[710,222,160],[745,222,160],[790,221,162],[825,220,163]];
  const belt=[[321,194,163],...doors[0].slice().reverse(),...doors.slice(1).map(d=>d[0]),...quarter];
  // Close the vertical edge against the shoulder, not the roof rail above it.
  bridge(shell,doors.at(-1),[quarter[0]]);
  // Rounded shoulders where the roof turns down to meet the side panes.
  const gutter=rail.slice(1,-1).map(([x,y,z])=>{
    const f=clamp((x-400)/80)*clamp((754-x)/65);
    return grid([x,y-4-1.6*f,z+6+2*f]);
  });
  bridge(shell,gutter,rail);
  bridge(shell,belt,[rail[0],...gutter,rail.at(-1)]);
  const sill=[rail[0],belt[0],...doors.map(d=>d.at(-1)),...quarter,rail.at(-1)];
  const waist=sill.slice(1,-1).map(([x,y,z])=>grid([x,y-6,Math.max(171,z+8)]));
  bridge(shell,waist,sill);
  bridge(shell,rim,[...roof[0],...waist,...roof.at(-1).slice().reverse()]);
  projectors(shell,level);
  shell.push(...mirrorFaces);
  // A low shark-fin aerial, let into the roof just before the rear screen.
  const fin=[[671,281,7],[671,294,6],[683,298,3],[695,282,6]];
  const finRow=([x,y,z])=>[[x,y,0],[x,y,z]];
  for(let i=1;i<fin.length;i++) bridge(shell,finRow(fin[i-1]),finRow(fin[i]));
  bridge(shell,finRow(fin[3]),finRow(fin[0]));
  shell.push([fin[0],fin[3],fin[2]],[fin[0],fin[2],fin[1]]);
  return {shell,glass};
}


// The grille backing is part of the scan. Turn each projector around
// its optical axis, with a domed lens behind the raised annular bezel.
// Positive depth goes into the housing, away from the nose.
function projectors(shell,level) {
  const count=level==='near'?28:level==='mid'?16:12;
  const profile=level==='near'
    ? [[0,0],[6,1],[9,4],[10,-1],[12.5,-1],[13,0],[14.5,0],[15,1],[15,20],[0,20]]
    : [[0,0],[9,2],[11,-1],[14.8,0],[14.8,20],[0,20]];
  for(const [z,x] of [[115,38],[149,44]]) {
    const rings=profile.map(([radius,depth])=>Array.from({length:count+1},(_,i)=>{
      const a=i*2*Math.PI/count;
      return grid([x+depth,138+radius*Math.cos(a),z+radius*Math.sin(a)]);
    }));
    for(let i=1;i<rings.length;i++) bridge(shell,rings[i-1],rings[i]);
  }
}

// Fit a continuous section across each flank, leaving the returns inside
// the wheel arches intact. Blend out before the bumpers and bonnet.
function flank(x,y,z) {
  const rear = clamp((x-555)/180);
  const h = y-139-31*rear;
  const crown = 189 - 0.0025*h*h - 0.011*Math.max(0,h-19)**2;
  const wheel = Math.min(Math.abs(x-194),Math.abs(x-780));
  const lip = clamp((110-wheel)/45)*clamp((178-y)/22);
  const panel = crown + (192-crown)*lip;
  const blend = clamp((x-70)/65)*clamp((960-x)/75)*clamp((y-70)/60)
    *clamp((z-168)/12)*clamp((68-h)/22);
  return z + blend*Math.max(-4,Math.min(4,panel-z))*0.84;
}

// Long triangles cross the two wheel arches. Use the same section normals
// on both sides of the arch, independent of how each LOD triangulates it.
function fairPanels(body) {
  for (let i=0;i<body.position.length;i+=3) {
    const [x,y,w]=body.at(i/3), z=Math.abs(w), sign=Math.sign(w);
    const [nx,ny,nz]=body.normal.slice(i,i+3);
    const unit=(a,b,c,t)=>{
      const m=Math.hypot(a,b,c);
      const u=nx*(1-t)+a*t/m, v=ny*(1-t)+b*t/m, s=nz*(1-t)+c*t/m;
      const len=Math.hypot(u,v,s)||1;
      body.normal[i]=u/len;
      body.normal[i+1]=v/len;
      body.normal[i+2]=s/len;
    };
    if (x>=665 && x<=839 && y>215 && z>112 && ny+nz*sign>0) {
      // Continue the reflection from the C-pillar around the backlight.
      const k=clamp((x-682)/143);
      const weight=clamp((x-665)/28)*clamp((839-x)/26)*clamp((z-112)/14);
      unit(0.16+0.15*k,0.65+0.35*k,sign*(1-0.8*k),weight*0.9);
    } else if (x>65 && x<960 && y>54 && z>154 && nz*sign>0.15) {
      const rear=clamp((x-555)/180);
      const h=y-138-32*rear;
      const knee=0.005*h+0.025*Math.max(0,h-21);
      const slope=clamp((x-830)/130)*0.18-clamp((165-x)/100)*0.16;
      const blend=clamp((x-65)/65)*clamp((960-x)/60)*clamp((y-54)/45)
        *clamp((z-154)/20)*clamp((62-h)/15);
      unit(slope,knee,sign,blend*0.95);
    } else if (x>150 && x<299 && y>169 && ny>0.57 && z<163) {
      unit(-0.06,1,w*0.0007,0.8*clamp((x-150)/85));
    } else if (x>820 && x<946 && y>190 && ny>0.6 && z<166) {
      unit(0.083,1,w*0.00055,0.85*clamp((x-820)/35));
    }
  }
}

function glassNormal(id,x,y,z) {
  if(id===0) return [-0.52+0.0008*(x-360),1,0.00155*z];
  if(id===1) return [0.51-0.00065*(x-780),1,0.0012*z];
  return [0.00088*Math.min(x-520,0)-0.12*clamp((x-600)/48),0.43,Math.sign(z)];
}

await buildShell({
  name: 'dodge-hellcat', source, faces: lowerBody, panes, glassNormal, fittings: fairPanels,
  preserve: ([x,y,z]) => seam.has([x,y,z].join()) || (x<115 && z>140) || (x<90 && y>176) ||
    (z>115 && Math.abs(Math.hypot(Math.min(Math.abs(x-194),Math.abs(x-780)),y-73)-82)<5),
  tiers: [['near', Infinity, 0], ['mid', 1230, 5], ['far', 650, 6]],
  extras: { fittedCabin: 1 },
  wheelMounts: [194,780].flatMap(x => [1,-1].map(side => ({
    x, y:72, r:72, side, face:187*side, width:59, margin:0.05, depth:1.15,
  }))),
});
