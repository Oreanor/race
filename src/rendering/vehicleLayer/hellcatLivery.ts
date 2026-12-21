import { livery } from './vehicleLiveries.ts';
import { marking } from './vehicleMarkings.ts';

const paint = livery(/* glsl */ `
  vec3 graphite = vec3(0.022,0.024,0.029);
  float lateral = vBody.x*1000.0;
  float stripe = paintBand(z,6.0,41.0);
  float deckMask = max(paintBand(x,20.0,290.0)*paintBand(y,155.0,240.0),
    max(paintBand(x,427.0,740.0)*paintBand(y,267.0,300.0),
        paintBand(x,821.0,966.0)*paintBand(y,210.0,235.0)));
  base = mix(base,mix(ivory,graphite,step(0.13,dot(base,vec3(0.21,0.72,0.07)))),uDecals*stripe*deckMask);

  // Frames follow the edges of the rebuilt panes (scripts/dodge-hellcat.mjs).
  float belt = 197.0+0.025*(x-358.0)+0.245*max(0.0,x-603.0);
  float rail = min(264.0, min(261.0+0.076*(x-480.0),257.0+0.35*(x-457.0)));
  rail = min(rail, min(249.0+0.555*(x-435.0),215.0+0.78*(x-381.0)));
  rail = min(rail, min(262.0-0.18*(x-630.0),257.0-0.59*(x-648.0)));
  rail = min(rail,230.0-0.92*(x-688.0));
  float seal = max(max(belt-y,y-rail),max(357.0-x,x-688.0));
  float trim = fillShape(seal-3.1)*paintBand(z,150.0-0.44*(y-197.0),174.0);
  float wind = max(max(291.0+0.00142*z*z-x,x-425.0),max(z-148.0+0.305*(x-327.0),z-118.0+1.23*(x-418.0)));
  float rear = max(max(741.0-x,x-819.0+0.0007*z*z),max(z-110.0-0.52*(x-742.0),max(z-132.0,z-132.0+1.6*(x-804.0))));
  trim = max(trim,max(fillShape(wind-4.0)*paintBand(y,199.0,295.0),fillShape(rear-3.5)*paintBand(y,224.0,291.0)));
  base = mix(base,black,trim);
  float flank = paintBand(z,169.0,220.0);
  float gap = max(stroke(side,vec2(356,195),vec2(329,171),0.87),
                  stroke(side,vec2(329,171),vec2(330,103),0.87));
  gap = max(gap,stroke(side,vec2(330,103),vec2(341,54),0.87));
  gap = max(gap,stroke(side,vec2(341,54),vec2(594,55),0.87));
  gap = max(gap,stroke(side,vec2(594,55),vec2(609,123),0.88));
  gap = max(gap,stroke(side,vec2(609,123),vec2(610,202),0.88));
  base = mix(base,black,0.64*flank*gap);
  base = mix(base,base*0.49,flank*panel(side,vec2(579,182),vec2(17,7),6.0));
  base = mix(base,uBodyColor,flank*panel(side,vec2(579,184),vec2(15,3),2.0));
  base = mix(base,chrome*0.52,paintBand(z,184.0,219.0)*paintBand(x,426.0,437.0)*panel(end,vec2(199,208),vec2(14,9),6.0));
  base = mix(base,amber,flank*panel(side,vec2(90,89),vec2(20,2.4),1.0));
  base = mix(base,red*0.65,flank*panel(side,vec2(907,91),vec2(17,2.5),1.0));
  float wells = fillShape(length(vec2(min(abs(x-194.0),abs(x-780.0)),y-73.0))-85.0)*paintBand(z,80.0,178.0);
  float sill = paintBand(y,0.0,47.0);
  base = mix(base,black,max(wells,sill));

  // Recessed grille and four projector rings.
  float nose = paintBand(x,-5.0,85.0);
  float grille = panel(end,vec2(0,137),vec2(169,16),7.0);
  float scoop = panel(end,vec2(0,69),vec2(126,19),9.0);
  float brake = panel(end,vec2(144,67),vec2(16,16),6.0);
  float vents = panel(deck,vec2(76,66),vec2(12,31),7.0)*paintBand(y,157.0,190.0);
  float mesh = max(slats(y/5.0,0.21),slats(z/6.0,0.18));
  float intake = max(nose*max(grille,max(scoop,brake)),vents);
  base = mix(base,mix(black,graphite,mesh),intake);
  float lens = length(vec2(min(abs(z-115.0),abs(z-149.0)),y-138.0));
  float bezel = paintBand(x,34.0,50.0);
  base = mix(base,black,nose*grille*fillShape(lens-16.0));
  base = mix(base,chrome*0.45,bezel*paintBand(lens,13.3,14.4));
  base = mix(base,ivory*1.6,bezel*paintBand(lens,10.1,12.5));
  base = mix(base,chrome*0.38,bezel*fillShape(lens-5.0));

  // The tail lamps wrap around dark centres on a single gloss panel.
  float tail = paintBand(x,942.0,1010.0);
  float fascia = tail*panel(end,vec2(0,174),vec2(168,23),9.0);
  float spoiler = paintBand(x,949.0+0.00065*z*z,1005.0)*paintBand(y,201.0,240.0);
  float valance = paintBand(x,870.0,1010.0)*paintBand(y,0.0,88.0-0.11*max(z-110.0,0.0)-0.44*max(935.0-x,0.0));
  base = mix(base,black,max(fascia,max(spoiler,valance)));
  float tip = paneEdge(end,vec2(88,42),vec2(125,60),6.0);
  base = mix(base,chrome*0.32,tail*paintBand(tip,-2.0,0.0));
  float lamp = paneEdge(end,vec2(42,162),vec2(159,186),9.0);
  base = mix(base,red*0.32,tail*fillShape(lamp-1.6));
  base = mix(base,red*1.55,tail*paintBand(lamp,-4.0,0.0));
  base = mix(base,graphite,tail*fillShape(lamp+4.0));
  base = mix(base,chrome*0.35,tail*panel(end,vec2(100,174),vec2(51,2),1.5));
  base = mix(base,chrome,tail*${marking('DODGE','vec2(-lateral,y-174.0)',2.0,1.15)});
  base = mix(base,graphite,tail*panel(end,vec2(0,107),vec2(35,16),2.5));
  base = mix(base,ivory,tail*${marking('HELLCAT','vec2(-lateral,y-107.0)',1.3,1.6)});
  base = mix(base,red*0.65,tail*panel(end,vec2(101,84),vec2(23,2.4),1.5));
  paintMatte = max(intake,max(max(wells,sill),max(trim,max(spoiler,valance)))*0.91);
`);

export const hellcatLivery = { 'dodge-hellcat.glb': { color: '#f12c20', paint, decals: true } };
