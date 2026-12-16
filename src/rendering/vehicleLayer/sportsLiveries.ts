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

const howler = livery(/* glsl */ `
  float nose = paintBand(x,-10.0,94.0);
  float deckTop = paintBand(x,455.0,1020.0)*paintBand(y,147.0,280.0);
  base = mix(base,vec3(0.004),deckTop);
  float stack = paintBand(x,412.0,458.0)*paintBand(y,52.0,352.0);
  float rail = paintBand(x,451.0,891.0)*paintBand(y,108.0,137.0)*paintBand(z,82.0,183.0);
  float pipes = paintBand(x,454.0,683.0)*paintBand(y,40.0,100.0)*paintBand(z,96.0,172.0);
  base = mix(base,chrome,max(stack,max(rail,pipes)));
  base = mix(base,chrome,nose*paintBand(y,28.0,51.0));
  float grille = panel(end,vec2(0,79),vec2(76,15),9.0);
  base = mix(base,mix(black,chrome,slats(y/13.0,0.4)),nose*grille);
  float lamp = length(end-vec2(98,80));
  base = mix(base,chrome,nose*fillShape(lamp-24.0));
  base = mix(base,ivory,nose*fillShape(lamp-16.0));
  base = mix(base,chrome,paintBand(x,893.0,961.0)*paintBand(y,46.0,107.0));
  base = mix(base,red,paintBand(x,892.0,966.0)*panel(end,vec2(99,80),vec2(15,9),3.0));

  // Silver skull and swept wings on the cab.
  vec2 p = vec2(abs(x-311.0),y-109.0);
  float skull = max(fillShape(length(p-vec2(0,6))-32.0),panel(p,vec2(0,-20),vec2(21,19),6.0));
  float hollow = max(fillShape(length(p-vec2(14,3))-9.0),fillShape(length(p-vec2(0,-9))-5.0));
  float teeth = slats(p.x/9.0,0.28)*paintBand(p.y,-40.0,-23.0);
  float wing = stroke(p,vec2(35,0),vec2(76,27),4.0);
  wing = max(wing,stroke(p,vec2(35,-9),vec2(67,7),3.4));
  wing = max(wing,stroke(p,vec2(35,-17),vec2(58,-10),3.0));
  base = mix(base,chrome,paintBand(z,80.0,141.0)*max(wing,skull*(1.0-max(teeth,hollow))));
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
  'car-3.glb': { color: '#1e242e', paint: howler },
  'batmobile.glb': { color: '#161820', paint: batmobile },
};
