import { livery } from './vehicleLiveries.ts';
import { marking } from './vehicleMarkings.ts';

const tudor = livery(/* glsl */ `
  vec3 gold = vec3(0.82,0.54,0.17);
  float flank = paintBand(z,129.0,230.0);
  float roof = panel(deck,vec2(653,0),vec2(206,111),26.0)*paintBand(y,421.0,500.0);
  base = mix(base,vec3(0.012,0.014,0.019),roof);
  float sill = paintBand(y,79.0,94.0)*paintBand(x,345.0,668.0);
  base = mix(base,black,max(sill,paintBand(y,-10.0,76.0)));
  float edge = paintBand(y,292.0,296.0)*paintBand(x,152.0,918.0);
  float handle = panel(side,vec2(611,281),vec2(19,3),2.5);
  base = mix(base,chrome,flank*max(edge,handle));
  float vents = panel(side,vec2(241,225),vec2(66,51),4.0)
              * paintBand(z,71.0,115.0) * paintBand(y,305.0-0.44*x,280.0);
  base = mix(base,black,vents*slats(x/13.0,0.48));

  float nose = paintBand(x,-10.0,149.0);
  float radiator = paneEdge(end,vec2(-100,112),vec2(58,304.0-0.003*z*z),13.0);
  base = mix(base,chrome,nose*fillShape(radiator+6.0));
  base = mix(base,mix(black,chrome,0.55*slats(z/7.0,0.29)),nose*fillShape(radiator));
  float lamp = length(end-vec2(94,255));
  base = mix(base,chrome,paintBand(x,-1.0,132.0)*fillShape(lamp-32.0));
  base = mix(base,vec3(1.0,0.75,0.38),paintBand(x,-1.0,99.0)*fillShape(lamp-26.0));
  float bumper = max(paintBand(x,-5.0,66.0),paintBand(x,942.0,1020.0))*paintBand(y,91.0,135.0);
  base = mix(base,chrome,bumper);
  float plate = paintBand(x,15.0,34.0);
  base = mix(base,gold,plate*panel(end,vec2(0,148),vec2(45,19),2.0));
  base = mix(base,mix(black,gold,${marking('TUDOR 32','vec2(vBody.x*1000.0,y-148.0)',1.7,3.2)}),
             plate*panel(end,vec2(0,148),vec2(43,17),2.0));
`);

const ford31 = livery(/* glsl */ `
  float flank = paintBand(z,132.0,233.0);
  float engine = paintBand(x,85.0,336.0)*paintBand(y,105.0,230.0);
  float cap = paintBand(x,97.0,420.0)*paintBand(y,240.0,300.0);
  base = mix(base,chrome,max(engine*flank,cap*slats(x/48.0,0.22)));
  base = mix(base,black,paintBand(y,-2.0,80.0));
  float seat = paintBand(x,454.0,755.0)*paintBand(z,-1.0,133.0)*paintBand(y,112.0,400.0);
  base = mix(base,vec3(0.065,0.029,0.017)*(1.0+0.6*slats(z/29.0,0.13)),seat);
  float rim = paintBand(y,232.0,255.0)*paintBand(x,355.0,791.0);
  float screen = paintBand(x,411.0,467.0)*paintBand(y,237.0,420.0);
  base = mix(base,chrome,max(screen,rim*flank));
  base = mix(base,uGlassTint,screen*panel(end,vec2(0,319),vec2(127,41),3.0));
  float nose = paintBand(x,-5.0,129.0);
  float grille = panel(end,vec2(0,188),vec2(62,60),20.0);
  base = mix(base,chrome,nose*panel(end,vec2(0,188),vec2(70,69),22.0));
  base = mix(base,mix(black,chrome,slats(z/9.0,0.25)),nose*grille);
  float lamp = length(end-vec2(103,149));
  base = mix(base,chrome,nose*fillShape(lamp-30.0));
  base = mix(base,ivory,nose*fillShape(lamp-23.0));
  vec2 number = vec2((x-550.0)*sign(vBody.x),y-162.0);
  base = mix(base,vec3(0.82,0.71,0.48),flank*${marking('43','number',11,16)});
  base = mix(base,red,paintBand(x,940.0,1010.0)*panel(end,vec2(114,117),vec2(16,8),5.0));
`);

const sedan = livery(/* glsl */ `
  float nose = paintBand(x,-5.0,85.0);
  float tail = paintBand(x,918.0,1010.0);
  float flank = paintBand(z,136.0,235.0);
  float handles = panel(vec2(min(abs(x-501.0),abs(x-675.0)),y),vec2(0,194),vec2(18,3.5),2.0);
  float mirror = panel(side,vec2(351,216),vec2(11,14),3.0)*paintBand(z,176.0,240.0);
  base = mix(base,chrome,max(mirror,handles*flank));
  float grille = panel(end,vec2(0,138),vec2(117,24),6.0);
  base = mix(base,chrome,nose*panel(end,vec2(0,138),vec2(122,29),8.0));
  base = mix(base,mix(black,chrome,max(slats(y/13.0,0.42),slats(z/30.0,0.12))),nose*grille);
  float lamp = length(end-vec2(169,145));
  base = mix(base,chrome,nose*fillShape(lamp-27.0));
  base = mix(base,ivory,nose*fillShape(lamp-22.0));
  float brake = panel(end,vec2(178,132),vec2(17,52),6.0);
  base = mix(base,chrome,tail*panel(end,vec2(178,132),vec2(21,56),6.0));
  base = mix(base,red,tail*brake);
  float bumper = max(paintBand(x,-5.0,58.0)*paintBand(y,54.0,99.0),
                     paintBand(x,934.0,1020.0)*paintBand(y,68.0,97.0));
  base = mix(base,chrome,bumper);
  float plate = max(nose,tail)*panel(end,vec2(0,73),vec2(44,23),3.0);
  vec2 lettering = vec2(1000.0*vBody.x*sign(500.0-x),y-73.0);
  base = mix(base,mix(vec3(0.007,0.02,0.061),ivory,${marking('CITY','lettering',3,4)}),plate);
`);

const volga = livery(/* glsl */ `
  float nose = paintBand(x,-5.0,75.0);
  float tail = paintBand(x,924.0,1010.0);
  float flank = paintBand(z,141.0,216.0);
  float belt = y - 184.0 + 0.000034*(x-597.0)*(x-597.0);
  base = mix(base,vec3(0.015,0.033,0.11),flank*paintBand(belt,-15.0,15.0)*paintBand(x,26.0,947.0));
  float handles = panel(vec2(min(abs(x-473.0),abs(x-669.0)),y),vec2(0,192),vec2(20,3.0),2.0);
  float vent = panel(vec2(x-0.7*(252.0-y),y),vec2(714,252),vec2(15,17),2.0);
  base = mix(base,chrome,flank*max(handles,vent));
  base = mix(base,black,flank*vent*slats(y/8.0,0.45));
  float grille = panel(end,vec2(0,151),vec2(112,25),4.0);
  base = mix(base,chrome,nose*panel(end,vec2(0,151),vec2(116,29),4.0));
  base = mix(base,mix(black,chrome,max(slats(z/13.0,0.4),slats(y/24.0,0.19))),nose*grille);
  float lamp = length(end-vec2(145,152));
  base = mix(base,chrome,nose*fillShape(lamp-28.0));
  base = mix(base,ivory,nose*fillShape(lamp-22.0));
  // the tall lamps on the rear corners (volgaRear.mjs, boxes from x 948 and z 128, body y 101 to 156):
  // a chrome rim, red over amber over red
  float corner = paintBand(x,946.0,1010.0)*paintBand(z,126.0,240.0)*paintBand(y,137.0,194.0);
  float lens = paintBand(x,951.0,1010.0)*paintBand(z,131.0,240.0)*paintBand(y,140.5,190.5);
  base = mix(base,chrome,corner);
  base = mix(base,mix(mix(red,amber,paintBand(y,154.0,171.0)),chrome,
             max(paintBand(y,153.0,154.0),paintBand(y,171.0,172.0))),lens);
  float bumper = max(paintBand(x,-5.0,77.0)*paintBand(y,93.0,111.0),
                     paintBand(x,900.0,1010.0)*paintBand(y,108.0,131.0));
  base = mix(base,chrome,bumper);
  base = mix(base,black,paintBand(y,-10.0,71.0));
  float plate = max(nose,tail)*panel(end,vec2(0,tail*77.0+79.0),vec2(54,12),2.0);
  vec2 lettering = vec2(1000.0*vBody.x*sign(500.0-x),y-79.0-tail*77.0);
  base = mix(base,mix(black,ivory,${marking('GAZ 24','lettering',2.7,2.7)}),plate);
  float beacons = paintBand(x,397.0,469.0)*paintBand(y,317.0,420.0);
  base = mix(base,mix(red,vec3(0.012,0.035,0.52),step(60.0,z)),beacons);
`);

export const classicLiveries = {
  'ford-32-tudor.glb': { color: '#10235b', paint: tudor },
  'ford-31.glb': { color: '#354334', paint: ford31 },
  'family-car.glb': { color: '#ef5089', paint: sedan },
  'gaz-24-militia.glb': { color: '#f7b80d', paint: volga },
};
