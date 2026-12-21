import { livery } from './vehicleLiveries.ts';
import { marking } from './vehicleMarkings.ts';
import { mclarenTail as tail } from './mclarenTail.ts';

// Mirror the panel positions, but keep the race numbers readable on both doors.
const datsun = livery(/* glsl */ `
  vec3 blue = vec3(0.008,0.038,0.26);
  float nose = paintBand(x,-5.0,99.0);
  float tail = paintBand(x,932.0,1010.0);
  float flank = paintBand(z,126.0,211.0);
  float belt = 166.0 + 0.007*(x-300.0);
  float wrap = max(flank,tail);
  base = mix(base,ivory,wrap*paintBand(y,belt-9.0,belt+17.0));
  base = mix(base,blue,paintBand(y,77.0,mix(109.0,belt-9.0,wrap)));
  base = mix(base,ivory,paintBand(y,25.0,76.0));
  float stockPost = paintBand(x,641.0,672.0)*paintBand(y,181.0,267.0);
  float post = paintBand(x,637.0,654.0)*paintBand(y,195.5,265.5-0.15*(x-637.0));
  float quarter = paintBand(x,653.0,788.0)*paintBand(y,193.5+0.072*(x-637.0)+0.4*max(x-779.0,0.0),258.5-0.27*(x-683.0));
  base = mix(base,black,paintBand(z,109.0,173.0)*mix(max(post,quarter),stockPost,uFarBody));
  vec2 door = vec2(x-503.0-0.18*(y-117.0),y-117.0);
  float plaque = panel(door,vec2(0),vec2(78,44),7.0)*flank;
  door.x = door.x*sign(vBody.x)-0.07*door.y;
  base = mix(base,mix(ivory,black,${marking('83','door',12,11)}),plaque);
  vec2 bonnet = vec2(vBody.x*1000.0,x-141.0);
  float field = panel(bonnet,vec2(0),vec2(84,74),9.0)*paintBand(y,128.0,211.0);
  base = mix(base,mix(ivory,black,${marking('83','bonnet',13,20)}),field);
  float vent = panel(deck,vec2(313,61),vec2(23,18),1.0)*paintBand(y,136.0,200.0);
  base = mix(base,mix(black,chrome,0.38*slats(x/10.0,0.25)),vent);
  vec2 sponsor = vec2((x-900.0)*sign(vBody.x),y-120.0);
  base = mix(base,ivory,flank*${marking('NGK','sponsor',4,4)});
  float roundel = length(side-vec2(324,126));
  base = mix(base,ivory,flank*fillShape(roundel-23.0));
  base = mix(base,red,flank*fillShape(roundel-19.0));
  float lamp = length(end-vec2(143,140));
  base = mix(base,black,nose*fillShape(lamp-27.0));
  base = mix(base,ivory,nose*fillShape(lamp-21.0));
  base = mix(base,amber,nose*panel(end,vec2(116,73),vec2(22,9),2.0));
  base = mix(base,black,nose*panel(end,vec2(0,74),vec2(87,9),2.0));
  base = mix(base,black,nose*${marking('DATSUN','vec2(1000.0*vBody.x,y-48.0)',5,3.8)});
  float brake = panel(end,vec2(113,118),vec2(35,17),2.0);
  base = mix(base,red,tail*brake);
  base = mix(base,black,tail*panel(end,vec2(0,117),vec2(59,16),2.0));
  base = mix(base,chrome,tail*paintBand(y,47.0,86.0));
`);

const mclaren = livery(/* glsl */ `
  float flank = paintBand(z,121.0,233.0);
  float nose = paintBand(x,-10.0,121.0);
  float rear = paintBand(x,921.0,1010.0);
  float sweep = y-110.0-0.12*(x-390.0);
  base = mix(base,chrome,flank*fillShape(sweep)*paintBand(y,47.0,199.0));
  base = mix(base,black,paintBand(y,-10.0,46.0));
  float skirt = panel(side,vec2(536,48),vec2(204,11),2.0)*flank;
  base = mix(base,chrome,skirt);
  float stripe = stroke(side,vec2(477,73),vec2(747,153),35.0);
  base = mix(base,vec3(0.035,0.043,0.057),flank*stripe);
  vec2 door = vec2(x-478.0-0.17*(y-95.0),y-95.0);
  float square = panel(door,vec2(0),vec2(43,32),4.0);
  door.x *= sign(vBody.x);
  base = mix(base,mix(ivory,black,${marking('59','door',6.5,8)}),flank*square);
  vec2 sponsor = vec2((x-639.0)*sign(vBody.x),y-129.0-0.21*(x-639.0));
  base = mix(base,ivory,flank*${marking('GTR','sponsor',9,6.5)});
  vec2 flag = side-vec2(408,137);
  float cross = min(abs(flag.x),abs(flag.y));
  float diagonal = abs(abs(flag.x)-2.15*abs(flag.y));
  vec3 cloth = mix(vec3(0.01,0.035,0.16),ivory,max(fillShape(cross-5.0),fillShape(diagonal-5.0)));
  cloth = mix(cloth,red,max(fillShape(cross-2.7),fillShape(diagonal-1.6)));
  base = mix(base,cloth,flank*panel(flag,vec2(0),vec2(37,16),1.0));
  float canopy = paintBand(x,635.0,892.0-0.004*z*z)*paintBand(y,161.0,267.0);
  base = mix(base,uGlassTint,canopy*fillShape(z-99.0));
  float wing = paintBand(x,876.0,1010.0)*paintBand(y,193.0,315.0);
  base = mix(base,black,wing);
  base = mix(base,chrome,nose*paintBand(y,40.0,128.0));
  float lights = panel(end,vec2(143,131),vec2(46,21),13.0);
  base = mix(base,black,nose*lights);
  base = mix(base,ivory,paintBand(x,0.0,147.0)*panel(end,vec2(143,131),vec2(41,17),11.0));
  float inlet = panel(end,vec2(128,62),vec2(42,20),6.0);
  base = mix(base,black,nose*max(inlet,panel(end,vec2(0,65),vec2(37,13),5.0)));
  float face = paintBand(x,${tail.face - 30}.0,1010.0);
  float band = panel(end,vec2(0,${(tail.band.bottom + tail.band.top) / 2}),vec2(${tail.band.edge},${(tail.band.top - tail.band.bottom) / 2}),6.0);
  base = mix(base,black,face*band);
  float mesh = slats(z/4.0,0.3)*slats(y/4.0,0.3);
  base = mix(base,mix(black,vec3(0.16),mesh),face*band*paintBand(z,-1.0,${tail.grille}.0));
  float near = length(end-vec2(${tail.lamps.offsets[0]},${tail.lamps.y}));
  float far = length(end-vec2(${tail.lamps.offsets[1]},${tail.lamps.y}));
  float lens = fillShape(min(near,far)-${tail.lamps.r - 1}.0);
  base = mix(base,red,face*lens);
  float slat = 0.0;
  ${tail.slats.heights.map(h => `slat = max(slat,paintBand(y,${h - 2}.0,${h + 2}.0));`).join('\n  ')}
  float rows = max(paintBand(z,${tail.slats.groups[0][0]}.0,${tail.slats.groups[0][1]}.0),paintBand(z,${tail.slats.groups[1][0]}.0,${tail.slats.groups[1][1]}.0));
  base = mix(base,black,face*slat*rows);
`);

const patrol = livery(/* glsl */ `
  vec3 blue = vec3(0.012,0.072,0.33);
  float flank = paintBand(z,134.0,263.0);
  float nose = paintBand(x,-10.0,123.0);
  float rear = paintBand(x,917.0,1010.0);
  float diagonal = y-148.0-0.11*(x-385.0);
  float ribbon = paintBand(x,204.0,972.0)*flank;
  base = mix(base,blue,ribbon*paintBand(diagonal,-92.0,26.0));
  base = mix(base,ivory,ribbon*paintBand(diagonal,-11.0,9.0));
  base = mix(base,red,ribbon*paintBand(diagonal,-7.0,4.0));
  float sill = paintBand(x,346.0,732.0)*paintBand(y,66.0,77.0);
  base = mix(base,red,flank*sill);
  float cut = x + 0.6*(y-100.0);
  float vent = paintBand(cut,590.0,691.0)*paintBand(y,83.0,150.0);
  base = mix(base,black,flank*vent);
  base = mix(base,chrome,flank*vent*slats(cut/22.0,0.56)*slats(y/19.0,0.46));
  float door = paintBand(y,78.0,150.0+0.095*(x-360.0))*paintBand(cut,351.0,590.0);
  vec2 label = vec2((x-476.0)*sign(vBody.x),y-118.0-0.09*(x-476.0));
  label.x -= label.y*0.25;
  base = mix(base,mix(ivory,blue,${marking('POLICE','label',5.1,6.6)}),flank*door);
  float hood = paintBand(x,332.0,795.0)*paintBand(z,0.0,131.0)*paintBand(y,197.0,315.0);
  base = mix(base,black,hood*paintBand(x,642.0,835.0));
  base = mix(base,chrome,hood*slats(x/24.0,0.22)*paintBand(x,668.0,835.0));
  base = mix(base,blue,paintBand(y,272.0,350.0)*paintBand(x,440.0,566.0));
  float intake = panel(end,vec2(125,75),vec2(48,22),4.0);
  base = mix(base,black,nose*max(intake,panel(end,vec2(0,69),vec2(61,14),3.0)));
  float lamp = panel(deck,vec2(133,160),vec2(54,22),6.0)*paintBand(y,112.0,203.0);
  base = mix(base,vec3(0.13,0.16,0.21),lamp);
  base = mix(base,ivory,lamp*paintBand(z,165.0,173.0));
  base = mix(base,red,rear*panel(end,vec2(139,168),vec2(38,13),4.0));
  base = mix(base,black,rear*panel(end,vec2(0,123),vec2(153,20),5.0));
  float mouth = length(end-vec2(156,89.73));
  float socket = panel(end,vec2(156,89.0),vec2(22.0+0.12*(y-89.0),15.8),4.0);
  float tip = paintBand(mouth,10.15,12.7)*paintBand(x,945.0,980.0);
  base = mix(base,mix(black,chrome,tip),rear*socket*(1.0-uFarBody));
`);

export const raceLiveries = {
  'datsun-280zx-turbo.glb': { color: '#b71021', paint: datsun },
  'mclaren-f1-gtr.glb': { color: '#405366', paint: mclaren },
  'gallardo-police.glb': { color: '#a3a6a8', paint: patrol },
};
