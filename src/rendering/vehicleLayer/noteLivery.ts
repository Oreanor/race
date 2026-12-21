import { livery } from './vehicleLiveries.ts';
import { lineText, marking } from './vehicleMarkings.ts';

const paint = livery(/* glsl */ `
  float lateral = vBody.x * 1000.0;
  float light = step(0.28, dot(uBodyColor,vec3(0.21,0.72,0.07)));
  vec3 graphite = vec3(0.023,0.028,0.035);
  vec3 contrast = mix(ivory,graphite,light);
  // Optional twin bands on the bonnet and roof, clear of the screens.
  float bands = max(paintBand(z,6.0,36.0),paintBand(z,40.0,43.0));
  float deckPaint = max(paintBand(x,0.0,202.0)*paintBand(y,188.0,252.0),
                        paintBand(x,410.0,895.0)*paintBand(y,350.0,399.0));
  base = mix(base,contrast,uDecals*bands*deckPaint);

  // The door light surrounds continue over the two pillars on each side.
  float belt = 235.0+0.052*(x-310.0);
  // The glass cut in scripts/nissan-note.mjs follows this arch 7 units below the seal.
  float crown = x-600.0;
  float drop = max(520.0-x,0.0);
  float rail = 362.25-0.00035*crown*crown-0.00152*drop*drop;
  // Follow the full sloping edge of the quarter light with a narrow seal.
  float rearPost = x-835.0-0.38*(y-268.0);
  float reveal = max(max(belt-y,y-rail),max(0.60*(296.0+1.12*(y-245.0)-x),rearPost));
  float edges = paintBand(z,170.0-0.22*(y-250.0),197.0);
  float seals = edges*fillShape(reveal);
  base = mix(base,black,seals);
  base = mix(base,graphite,edges*paintBand(reveal,0.0,1.3));
  float wind = max(max(max(207.0-x,200.0+0.17*z-x),168.0+0.43*z-x),
                   max(max(x-410.0-0.045*z,x-441.0+0.20*z),z-172.0+0.097*(x-228.0)));
  base = mix(base,black,fillShape(wind)*paintBand(y,242.0,365.0));
  float mirror = paintBand(x,312.0,364.0)*paintBand(y,242.0,282.0)*paintBand(z,197.0,257.0);
  base = mix(base,black,mirror);
  base = mix(base,chrome*0.56,mirror*paintBand(x,355.0,367.0)*panel(end,vec2(228,261),vec2(18,13),8.0));
  float mast = paintBand(x,460.0,665.0)*paintBand(z,-3.0,8.0)*paintBand(y,373.0+0.324*(x-475.0),450.0);
  base = mix(base,black,mast);

  float flank = paintBand(z,180.0,217.0);
  float gap = max(stroke(side,vec2(312,236),vec2(310,131),0.84),
                  stroke(side,vec2(310,131),vec2(318,80),0.84));
  gap = max(gap,stroke(side,vec2(318,80),vec2(729,82),0.85));
  gap = max(gap,stroke(side,vec2(561,250),vec2(566,81),0.96));
  gap = max(gap,stroke(side,vec2(803,261),vec2(808,175),0.88));
  gap = max(gap,stroke(side,vec2(808,175),vec2(758,141),0.86));
  gap = max(gap,stroke(side,vec2(758,141),vec2(729,82),0.88));
  base = mix(base,black,0.67*gap*flank);
  vec2 grip = vec2(min(abs(x-520.0),abs(x-765.0)),y-0.048*(x-520.0));
  float handle = panel(grip,vec2(0,214),vec2(23,5),4.4)*flank;
  base = mix(base,base*0.56,panel(grip,vec2(0,212),vec2(14,10),9.5)*flank);
  base = mix(base,black,handle);
  base = mix(base,chrome*0.24,handle*paintBand(grip.y,216.0,217.6));
  float strip = panel(vec2(x,y-0.014*(x-320.0)),vec2(527,111),vec2(204,6),4.0)*flank;
  base = mix(base,black,strip);
  base = mix(base,chrome*0.19,strip*paintBand(y-0.014*(x-320.0),115.0,117.0));
  float filler = length(side-vec2(862,218));
  base = mix(base,black,0.70*paintBand(filler,20.0,21.6)*paintBand(lateral,-216.0,-185.0));
  float liner = length(vec2(min(abs(x-211.0),abs(x-846.0)),y-76.0));
  float wells = fillShape(liner-99.0)*paintBand(z,98.0,195.0);
  // Keep the curved outer corner of the bumper clear of the arch liner.
  wells *= 1.0-smoothstep(930.0,934.0,x)*smoothstep(135.0,150.0,z);
  base = mix(base,black,wells);
  base = mix(base,chrome,panel(side,vec2(274,205),vec2(9,3.8),3.7)*flank);
  paintMatte = max(seals,max(max(wells,strip),max(handle,max(mirror,mast))))*0.84;

  // Deep grille, bumper guards, projector housings and fog lamps.
  float nose = paintBand(x,-8.0,117.0);
  float grille = paintBand(y,154.0+0.094*z,184.5+0.045*z)*fillShape(z-133.0);
  float grilleMesh = slats(z/14.0,0.32)*slats((y+1.0)/13.0,0.67);
  base = mix(base,black*(4.1-3.5*grilleMesh),nose*grille);
  float guard = panel(vec2(z,y-0.00042*z*z),vec2(0,122),vec2(191,14.7),7.0);
  float inlet = panel(end,vec2(0,94),vec2(119,21),16.0);
  base = mix(base,graphite,nose*guard);
  base = mix(base,black*(0.6+2.7*slats(y/8.0,0.16)),nose*inlet);
  paintMatte = max(paintMatte,nose*max(inlet,0.8*max(guard,grille)));
  float fog = length(end-vec2(159,92));
  base = mix(base,black,nose*fillShape(fog-14.3));
  base = mix(base,chrome,nose*fillShape(fog-12.6));
  base = mix(base,graphite,nose*fillShape(fog-10.0));
  base = mix(base,ivory,nose*fillShape(fog-7.5));
  float lens = z + 0.40*max(x-110.0,0.0);
  float head = max(max(165.0+0.096*(z-120.0)-y,120.0+0.29*(y-165.0)-z),
                   max(lens-195.0,y-238.0+0.029*(z-168.0)*(z-168.0)));
  head = max(head,0.64*(x-157.0)+0.53*abs(z-170.0));
  float bezel = panel(vec2(lens,y),vec2(158,200),vec2(25,26),22.0);
  float bulb = length(vec2(z-158.0,y-200.0));
  vec3 reflector = mix(chrome,graphite,0.4*bezel+0.3*slats(lens/4.0,0.38));
  reflector = mix(reflector,black,fillShape(bulb-18.0));
  reflector = mix(reflector,ivory,fillShape(bulb-15.5));
  reflector = mix(reflector,chrome*0.28,fillShape(bulb-11.0));
  reflector = mix(reflector,vec3(1),fillShape(length(end-vec2(154,204))-5.5));
  reflector = mix(reflector,amber,panel(end,vec2(135,174),vec2(11,5),4.0));
  base = mix(base,black,fillShape(head));
  base = mix(base,reflector,fillShape(head+2.3));

  // E11 lamp towers. Each tip sweeps forward along the side of the
  // roof rail. Only the small high stop lamp sits above the hatch glass.
  float tail = paintBand(x,900.0,1010.0);
  float glassEdge = max(max(255.0+0.021*z-y,y-362.0+0.028*z),z-145.0+0.17*(y-258.0));
  base = mix(base,black,tail*fillShape(glassEdge));
  float stop = panel(end,vec2(0,358),vec2(32,3.3),2.6);
  base = mix(base,red*1.12,tail*stop);
  float inner = 145.0-0.167*(y-257.0);
  float outer = min(924.0-0.365*(y-255.0),895.0-5.0*(y-346.0));
  float tip = min(369.0-0.063*(x-790.0),362.0+0.28*(x-790.0));
  float tower = max(max(inner-z,254.0-y+0.12*(z-145.0)),max(outer-x,y-tip));
  float lightUnit = fillShape(tower);
  float core = z-inner;
  float ring = length(vec2(core-13.0,(y-278.0)*0.88));
  vec3 ruby = mix(vec3(0.43,0.002,0.014),red,0.22+0.68*fillShape(core-18.0));
  ruby = mix(ruby,vec3(1.0,0.064,0.045),paintBand(ring,7.0,10.5));
  float white = panel(vec2(core,y),vec2(10.5,306),vec2(7.5,8),3.0);
  white = max(white,panel(vec2(core,y),vec2(10.5,333),vec2(6.8,11.0),4.3));
  ruby = mix(ruby,mix(chrome,ivory,slats(y/3.2,0.65)),white);
  base = mix(base,vec3(0.099,0.002,0.009),lightUnit);
  base = mix(base,ruby,fillShape(tower+1.7));
  paintMatte = max(paintMatte,0.53*lightUnit);

  float seam = paneEdge(end,vec2(-140,146),vec2(140,278),15.0);
  base = mix(base,black,tail*0.8*paintBand(seam,-0.87,0.87)*fillShape(y-256.0));
  float pocket = paneEdge(end,vec2(-73,165),vec2(73,211),6.5);
  base = mix(base,base*0.60,tail*fillShape(pocket));
  base = mix(base,black,tail*panel(end,vec2(0,210),vec2(65,1.9),1.7));
  base = mix(base,chrome,tail*panel(end,vec2(0,214.5),vec2(65,3.6),2.8));
  float trim = panel(end,vec2(0,118),vec2(182,11),7.3);
  base = mix(base,base*0.65,tail*paintBand(y,105.0,107.0)*trim);
  float marker = max(panel(end,vec2(0,118),vec2(28,6),4.0),panel(end,vec2(160,118),vec2(16.5,5.1),1.8));
  marker *= paintBand(x,948.0,1010.0);
  base = mix(base,red*0.77,marker);
  base = mix(base,red,marker*paintBand(y,119.0,122.0));

  // The lettering faces outwards at both ends.
  vec2 plate = x < 500.0 ? vec2(lateral,y-122.0) : vec2(-lateral,y-187.0);
  float ends = max(nose,tail);
  base = mix(base,black,ends*panel(plate,vec2(0),vec2(61,15.8),2.4));
  base = mix(base,ivory,ends*panel(plate,vec2(0),vec2(58.5,13.4),1.4));
  float onHatch = step(0.5,tail)*step(66.0,lateral);
  vec2 letters = mix(plate,vec2(104.0-lateral,y-220.0)*1.6,onHatch);
  ${lineText('noteName','NOTE','letters',13.5,0.36)}
  base = mix(base,mix(black,mix(chrome,graphite,light),onHatch),ends*fillShape(noteName-1.28));
  vec2 badge = plate-vec2(0,47);
  float radius = length(badge);
  base = mix(base,graphite,ends*fillShape(radius-14.0));
  base = mix(base,chrome,ends*paintBand(radius,9.7,12.7));
  base = mix(base,chrome,ends*panel(badge,vec2(0),vec2(16,4.0),1.25));
  float emblem = ${marking('NISSAN','badge',0.79,0.82)};
  base = mix(base,black,ends*emblem);
`);

export const noteLivery = { 'nissan-note.glb': { color: '#c2c8ce', paint, decals: true } };
