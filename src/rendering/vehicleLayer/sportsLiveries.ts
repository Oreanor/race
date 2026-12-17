import { livery } from './vehicleLiveries.ts';

const f40 = livery(/* glsl */ `
  float flank = paintBand(z,156.0,230.0);
  float nose = paintBand(x,-10.0,113.0);
  float belt = y - 110.0 + 0.000034*(x-680.0)*(x-680.0);
  base = mix(base,black,max(flank,nose)*paintBand(belt,-2.5,2.5));
  float grille = panel(end,vec2(0,63),vec2(97,13),5.0);
  base = mix(base,black,nose*max(grille,panel(end,vec2(153,63),vec2(12,13),3.0)));
  float bezel = panel(end,vec2(146,116),vec2(36,18),4.0);
  base = mix(base,black,nose*bezel);
  base = mix(base,chrome,nose*panel(end,vec2(146,116),vec2(33,15),3.0));
  float scoop = paintBand(y,122.0,158.0)*paintBand(x,118.0,157.0);
  base = mix(base,black,scoop*fillShape(abs(z-55.0)-0.37*(x-118.0)));
  float vents = panel(side,vec2(924,149),vec2(25,27),1.0)*flank;
  base = mix(base,black,vents*slats((x-0.18*y)/13.0,0.44));
  float intake = panel(side,vec2(625,154),vec2(7,15),2.0);
  base = mix(base,black,flank*intake);
  float badge = panel(side,vec2(308,151),vec2(11,14),6.0)*fillShape(abs(x-308.0)-0.7*(y-134.0));
  base = mix(base,vec3(1.0,0.63,0.007),badge*flank);
  base = mix(base,black,flank*stroke(side,vec2(306,146),vec2(310,157),2.0));
`);

const laferrari = livery(/* glsl */ `
  float nose = paintBand(x,-10.0,102.0);
  float tail = paintBand(x,910.0,1010.0);
  float canopy = paintBand(x,236.0+0.0026*z*z,836.0-0.007*z*z)*paintBand(y,144.0,270.0);
  base = mix(base,black,canopy*fillShape(z-155.0));
  float engine = panel(deck,vec2(723,0),vec2(103,77),47.0)*paintBand(y,162.0,272.0);
  base = mix(base,mix(uGlassTint,black,slats(x/20.0,0.28)),engine);
  float intake = panel(end,vec2(86,68),vec2(79,24),7.0);
  base = mix(base,black,nose*intake);
  base = mix(base,black,paintBand(x,34.0,148.0)*fillShape(z-0.61*(x-53.0))*paintBand(y,102.0,165.0));
  float lamps = paintBand(x,69.0,209.0)*paintBand(y,111.0,204.0);
  float lens = abs(z-134.0-0.22*(x-69.0));
  base = mix(base,black,lamps*fillShape(lens-24.0+0.14*(x-69.0)));
  base = mix(base,ivory,lamps*fillShape(lens-5.0)*slats(x/14.0,0.69));
  float flank = paintBand(z,129.0,226.0);
  float duct = paneEdge(side,vec2(587.0+0.74*(y-81.0),81.0),vec2(658,113),4.0);
  base = mix(base,black,flank*fillShape(duct)*paintBand(z,115.0,180.0));
  base = mix(base,black,tail*panel(end,vec2(0,125),vec2(160,25),12.0));
  float brake = length(end-vec2(144,144));
  base = mix(base,red,tail*fillShape(brake-22.0));
  base = mix(base,black,tail*fillShape(brake-12.0));
  float tips = length(vec2(abs(z-130.0)-14.0,y-68.0));
  base = mix(base,chrome,tail*fillShape(tips-13.0));
  base = mix(base,black,tail*fillShape(tips-10.0));
  base = mix(base,black,tail*paintBand(y,19.0,62.0));
`);

// The machinery behind the cab has its own meshes near by (scripts/car-parts/hauler.ts); far off it is
// part of the body and coloured here.
const howler = livery(/* glsl */ `
  float nose = paintBand(x,-10.0,94.0);
  float behind = paintBand(x,404.0,1020.0);
  // frame, sills and the sloped tail between the wings; the steel floor of the bed
  base = mix(base,black,behind*paintBand(y,-10.0,144.0)*(1.0-paintBand(z,96.0,200.0)*paintBand(x,684.0,920.0)));
  float deck0 = paintBand(x,461.0,1020.0)*paintBand(y,148.5,178.0)*paintBand(z,-10.0,159.9);
  float track = paintBand(z,62.0,132.0);
  vec3 floorSteel = vec3(0.017,0.019,0.023)*(1.0+track*paintBand(x,500.0,930.0)*1.6*slats((x+abs(mod(z,12.0)-6.0))/9.0,0.4));
  floorSteel = mix(floorSteel,vec3(0.10,0.11,0.12),paintBand(x,952.0,996.0)*track*slats(x/8.0,0.35));
  base = mix(base,floorSteel,deck0);
  // a worn plate, not lacquer: the whole bed flashed white under the sun
  paintMatte = deck0;
  if (uFarBody > 0.5) {
    float stack = paintBand(x,410.0,456.0)*paintBand(y,50.0,330.0)*paintBand(z,80.0,130.0);
    float pipes = paintBand(x,456.0,604.0)*paintBand(y,46.0,114.0)*paintBand(z,66.0,134.0);
    float tank = paintBand(x,612.0,680.0)*paintBand(y,50.0,124.0)*paintBand(z,86.0,142.0);
    float lamps = paintBand(x,901.0,920.0)*paintBand(y,70.0,92.0)*paintBand(z,98.0,151.0);
    base = mix(base,chrome,max(max(stack,pipes),max(tank,lamps)));
    base = mix(base,red,paintBand(x,907.5,920.0)*lamps);
  }
  base = mix(base,chrome,nose*paintBand(y,28.0,51.0));
  // the dark behind the grille
  base = mix(base,vec3(0.003),paintBand(x,60.0,72.0)*paintBand(y,20.0,114.0)*paintBand(z,-10.0,119.0));
  float grille = panel(end,vec2(0,79),vec2(76,15),9.0);
  base = mix(base,mix(black,chrome,slats(y/13.0,0.4)),nose*grille);
  float lamp = length(end-vec2(98,80));
  base = mix(base,chrome,nose*fillShape(lamp-24.0));
  base = mix(base,ivory,nose*fillShape(lamp-16.0));
  // the scoop on the bonnet, its mouth open
  float scoop = paintBand(x,100.0,191.0)*paintBand(z,-10.0,29.0)*paintBand(y-0.09*(x-109.0),176.0,230.0);
  base = mix(base,chrome,scoop);
  base = mix(base,black,scoop*paintBand(x,90.0,112.0)*panel(end,vec2(0,186),vec2(20,13),9.0));
  base = mix(base,vec3(0.86,0.87,0.88),paintBand(z,80.0,240.0)*howlerPicture(x,y,vBody.x > 0.0));
`);

const batmobile = livery(/* glsl */ `
  float nose = paintBand(x,-10.0,116.0);
  float tail = paintBand(x,879.0,1010.0);
  float flank = paintBand(z,106.0,235.0);
  float turbine = length(end-vec2(0,110));
  base = mix(base,vec3(0.048,0.056,0.07),nose*fillShape(turbine-74.0));
  base = mix(base,vec3(0.003),nose*fillShape(turbine-54.0));
  base = mix(base,amber,nose*panel(end,vec2(115,59),vec2(31,8),2.0));
  float slots = panel(deck,vec2(315,124),vec2(45,22),2.0)*paintBand(y,110.0,211.0);
  base = mix(base,vec3(0.001),slots*slats(x/12.0,0.64));
  float pipe = length((side-vec2(553,68))*vec2(0.61,1.0));
  base = mix(base,chrome,flank*fillShape(pipe-34.0));
  base = mix(base,vec3(0.001),flank*fillShape(pipe-25.0));
  base = mix(base,vec3(0.25),flank*panel(side,vec2(418,58),vec2(71,9),4.0));
  float rear = length(end-vec2(0,75));
  base = mix(base,chrome,tail*fillShape(rear-33.0));
  base = mix(base,black,tail*fillShape(rear-26.0));
  base = mix(base,vec3(0.32,0.001,0.003),tail*panel(end,vec2(151,99),vec2(27,5),2.0));
`);

export const sportsLiveries = {
  'ferrari-f40.glb': { color: '#df0d08', paint: f40 },
  'laferrari.glb': { color: '#ba121b', paint: laferrari },
  'howler.glb': { color: '#17191d', paint: howler },
  'batmobile.glb': { color: '#161820', paint: batmobile },
};
