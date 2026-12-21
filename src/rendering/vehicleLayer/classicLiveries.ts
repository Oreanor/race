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
  float fold = y - 167.0;
  float wrap = max(0.35*fold, -0.195*fold);
  float edge = x - 978.0 + wrap;
  // Both edges follow the front wing together, then run level to the
  // crease of the tail lamp. The lamp bezels finish the stripe at each end.
  float fore = max(0.0,515.0-x);
  float belt = y + mix(4.9,0.000020*fore*fore,smoothstep(55.0,115.0,x));
  float wingFace = paintBand(z,mix(147.0,165.0,smoothstep(47.0,85.0,x)),216.0);
  float brow = clamp(0.064*(110.0-x),0.0,4.2);
  float stripe = wingFace*paintBand(belt,167.0,197.0-brow)*fillShape(edge-0.5);
  // Follow the lid's shut lines all the way over its lip to the chrome strip.
  float bootGap = max(z-140.0,804.0-0.00078*z*z-x);
  float boot = fillShape(bootGap)*paintBand(y,167.0,222.0);
  base = mix(base,vec3(0.015,0.033,0.11),max(stripe,boot));
  float h = y-41.1;
  // The door cuts bow away from the straight centre post. At the sill
  // the rear door follows the leading edge of the rear wheel opening.
  float firstDoor = x-299.0-0.00155*(h-108.0)*(h-108.0);
  float lastDoor = x-691.0+0.0040*(h-145.0)*(h-145.0);
  float split = min(abs(firstDoor),min(abs(lastDoor),abs(x-505.0+0.022*(h-70.0))));
  float doorEdge = fillShape(split-0.54)*paintBand(h,41.0,172.0)*flank;
  float sill = paintBand(x,252.0,667.0)*flank;
  base *= 1.0-0.57*max(doorEdge,sill*paintBand(h,39.8,41.0));
  base = mix(base,chrome,0.82*sill*paintBand(h,41.0,43.0));
  // Keep the lid seams off the shoulders where the surfaces roll over.
  float bonnetGap = max(z-146.8,x-229.0-0.00072*z*z);
  float gaps = max(paintBand(bonnetGap,-0.6,0.6)*paintBand(x,17.0,248.0),
                   paintBand(bootGap,-0.6,0.6)*paintBand(x,782.0,982.0));
  base *= 1.0-0.56*gaps*paintBand(h,140.0,186.0);
  float mirror = panel(vec2(x,h),vec2(336,180.0),vec2(10.0,12.0),2.0)
               * paintBand(z,161.0+1.9*max(0.0,172.0-h),201.0);
  base = mix(base,chrome,mirror);
  float handles = panel(vec2(min(abs(x-473.0),abs(x-669.0)),y),vec2(0,192),vec2(20,3.0),2.0);
  vec2 badgeCentre = vec2(696,255.1);
  vec2 insert = side-badgeCentre;
  insert.x += 0.84*insert.y;
  float vent = paneEdge(insert,vec2(-15,-22),vec2(15,22),1.5);
  base = mix(base,black,flank*fillShape(vent-0.7));
  base = mix(base,chrome,flank*max(handles,fillShape(vent)));
  float blades = panel(insert,vec2(0,1),vec2(12,18),1.5);
  base = mix(base,chrome*(0.89-0.63*slats((insert.y+17.0)/6.0,0.18)),flank*blades);
  float tabs = stroke(vec2(insert.x,abs(insert.y)),vec2(13,21),vec2(24,21),1.15);
  base = mix(base,chrome,flank*tabs);
  float reflectorSize = length(side-badgeCentre);
  base = mix(base,chrome,flank*fillShape(reflectorSize-5.7));
  base = mix(base,red,flank*fillShape(reflectorSize-3.85));
  // Both planes of the pressing meet above the lamp axis (volgaTrim).
  // Measure depth from that fold so only the leading edges of the blades
  // catch the light, even when looking across the grille from the side.
  float faceX = x-(0.094*z-0.00005*z*z);
  float faceY = y-4.0;
  vec2 face = vec2(z,faceY);
  float dy = faceY-158.1;
  float depth = faceX-7.6-0.00016*z*z-max(0.36*dy,-0.31*dy);
  float rake = max(0.41*dy,-0.22*dy);
  float surround = paneEdge(vec2(z+rake,faceY),vec2(-175.0,126.6),vec2(175.0,177.6),7.0);
  float fascia = nose*fillShape(surround-0.8)*fillShape(faceX-38.0+12.0*smoothstep(145.0,177.0,z));
  float seat = smoothstep(116.0,118.0,z);
  float rib = mix(1.0-smoothstep(1.75,3.8,depth),slats((z-6.1)/5.4,0.43),uFarBody);
  float rim = paintBand(surround,-3.6,0.6);
  float metal = max(rim,mix(rib,0.86,seat));
  base *= 1.0-0.82*nose*paintBand(surround,0.45,1.9)*fillShape(faceX-32.0);
  base = mix(base,mix(black,chrome,metal),fascia);
  float shield = panel(face,vec2(0,168),vec2(3.2,3.0),1.2);
  base = mix(base,chrome*0.19,fillShape(depth-0.8)*panel(face,vec2(0,168),vec2(10.3,4.0),3.0));
  base = mix(base,vec3(0.32,0.009,0.012),nose*shield);
  float turn = paneEdge(vec2(min(z-163.0,48.0-faceX),faceY-41.1),vec2(0,71),vec2(35,85),2.0);
  base = mix(base,chrome,nose*fillShape(turn));
  base = mix(base,amber*0.85,nose*fillShape(turn+1.5));
  // The round repeater sits on the wing, above the rectangular front turn signal.
  vec2 marker = side-vec2(62.0,173.9);
  float radius = length(marker);
  float outerWing = paintBand(z,174.0,195.0);
  base = mix(base,black,outerWing*fillShape(radius-5.7));
  base = mix(base,chrome,outerWing*fillShape(radius-5.05));
  vec3 orange = mix(vec3(0.70,0.062,0.002),amber,smoothstep(-3.5,3.8,marker.y));
  base = mix(base,orange,outerWing*fillShape(radius-3.95));
  // Keep the enamel legible through the tight turn above the lamp.
  // The lens, bezel and chrome surround keep their own specular response.
  float corner = (1.0-smoothstep(55.0,133.0,x))*wingFace*paintBand(h,90.0,151.0);
  paintMatte = 0.94*corner*(1.0-fascia)*(1.0-fillShape(radius-5.7));
  float intake = panel(face,vec2(35.5,118.5),vec2(28.8,5.6),2.0);
  base = mix(base,black,nose*intake);
  float bar = panel(face,vec2(0,118.5),vec2(125,1.35),1.0);
  base = mix(base,chrome,nose*bar*fillShape(faceX-20.8-0.00015*z*z));
  float screenY = y-41.1+0.000133*z*z;
  float windscreen = paneEdge(vec2(z+0.31*(h-186.0),h),vec2(-164,186.0-0.000126*z*z),
                              vec2(155,262.0-0.000466*z*z),7.0);
  float rearGlass = paneEdge(vec2(z+0.2763*(h-174.0),h),vec2(-164,179.0-0.000214*z*z),
                             vec2(153,258.0-0.000459*z*z),7.0);
  float glassEdge = min(max(windscreen,max(275.0+0.00139*z*z-x,x-385.0)),
                        max(rearGlass,max(x-782.0+0.00081*z*z,703.0-0.000976*z*z-x)));
  base = mix(base,black,(1.0-uFarBody)*fillShape(glassEdge-2.5));
  base = mix(base,chrome,(1.0-uFarBody)*paintBand(glassEdge,0.6,2.2));
  // Follow the side opening in cabinSections, including the shallow roof
  // crown and the turn onto each pillar. Leave the wide centre post painted.
  float roof = min(251.0-0.00022*(x-510.0)*(x-510.0),
                   min(243.0+0.56*(x-394.0),249.0-0.176*(x-588.0)));
  roof = min(roof,min(246.0-0.4*(x-605.0),242.0-0.715*(x-615.0)));
  float frontPost = (337.0+0.8382*(h-175.0)-x)*0.766;
  float backPost = (x-678.0+0.81356*(h-175.0))*0.776;
  float opening = max(max(frontPost,backPost),max(172.0-h,h-roof));
  float centrePost = abs(x-502.0-0.063*(h-172.0));
  float quarterPost = min(abs(x-393.0-0.094*(h-172.0)),abs(x-615.0-0.014*(h-172.0)));
  float trim = max(paintBand(opening,-1.0,2.1),
                   fillShape(opening)*max(paintBand(centrePost,4.4,6.6),fillShape(quarterPost-2.1)));
  float sideDepth = 156.0-0.255*(h-172.0)-0.00055*(h-172.0)*(h-172.0);
  base = mix(base,chrome,trim*paintBand(z-sideDepth,-1.0,8.0));
  // Fuel door on the left wing, below the stripe. The top is narrower.
  vec2 door = side-vec2(918.0,148.0);
  float seam = paneEdge(vec2(abs(door.x)+0.18*door.y,door.y),vec2(-27,-13),vec2(27,13),5.0);
  float wing = flank*step(0.0,vBody.x);
  base = mix(base,base*0.36,wing*paintBand(seam,-0.65,0.65));
  float lockRadius = length(door-vec2(0,7));
  base = mix(base,chrome,wing*fillShape(lockRadius-3.6));
  base = mix(base,black,wing*panel(door,vec2(0,7),vec2(0.65,1.9),0.55));
  float wipers = paintBand(x-0.00128*z*z,271.0,285.0)*paintBand(screenY,186.0,199.0)*fillShape(z-126.0);
  base = mix(base,mix(black,chrome,0.12),wipers);
  // A rolled bezel, a recessed gasket and fluted glass over the reflector.
  // The beam anchors use the same lens centres in roadHeadlights.ts.
  vec2 optic = face-vec2(145,152);
  float lamp = length(optic);
  float rimLight = smoothstep(-24.0,23.0,optic.y);
  base = mix(base,chrome*(0.62+0.65*rimLight),nose*fillShape(lamp-22.0));
  base = mix(base,black,nose*fillShape(lamp-20.7));
  float bowl = 1.0-smoothstep(12.0,20.0,lamp);
  float reflection = smoothstep(-6.0,1.0,-optic.y+0.012*optic.x*optic.x);
  float flutes = slats(optic.x/2.35,0.28);
  vec3 lensGlass = mix(chrome,vec3(0.30,0.48,0.69),0.40)*(0.43+0.42*reflection+0.2*bowl+0.24*flutes);
  lensGlass = mix(lensGlass,ivory*0.68,0.48*fillShape(lamp-4.1));
  lensGlass += vec3(0.35)*fillShape(abs(lamp-18.7)-0.55)*rimLight;
  base = mix(base,lensGlass,nose*fillShape(lamp-19.4));
  // The lens wraps round the very end of the wing. Its leading edge in
  // profile follows the same fold as the sheet metal and the chrome strip.
  float rear = paintBand(x,973.0,1010.0);
  float inner = 140.0 + max(0.072*fold, -0.046*fold);
  float lampTop = mix(196.0,193.0,uFarBody);
  float bezel = paneEdge(vec2(min(z-inner,edge),y),vec2(0,137),vec2(60,lampTop),2.3);
  float strip = rear*fillShape(z-141.5)*paintBand(y,165.0,169.0);
  base = mix(base,mix(black,chrome,step(166.4,y)),strip);
  float keyhole = length(end - vec2(0.0,181.0));
  base = mix(base,chrome,rear*fillShape(keyhole-4.9));
  base = mix(base,black,rear*fillShape(keyhole-2.0));
  base = mix(base,black,fillShape(bezel-0.45));
  base = mix(base,chrome,fillShape(bezel+0.35));
  base = mix(base,black,fillShape(bezel+1.65));
  vec3 lens = mix(vec3(0.58,0.55,0.47),amber,step(152.0,y));
  lens = mix(lens,red,step(167.0,y));
  lens *= 0.88 + 0.12*slats(z/2.0,0.5);
  float divider = min(abs(y-152.0),abs(fold));
  base = mix(base,mix(lens,black,fillShape(divider-0.7)),fillShape(bezel+2.35));
  float sideLens = paintBand(z,168.0,181.0)*paintBand(edge,1.0,5.6)*paintBand(y,137.5,lampTop-1.0);
  base = mix(base,red,sideLens);
  float reflector = paneEdge(end,vec2(105.0+0.17*(y-139.0),139.0),vec2(124.0,155.0),1.8);
  base = mix(base,black,rear*fillShape(reflector));
  base = mix(base,red,rear*fillShape(reflector+2.0));
  float rise = 0.000038*z*z;
  float bumper = max(panel(side,vec2(30,104.1+rise),vec2(44,10.5),10.0),
                     panel(side,vec2(954,110.6+rise),vec2(56.5,10.5),10.0));
  base = mix(base,chrome,bumper);
  base = mix(base,black,paintBand(y,-10.0,71.0));
  // Stop the rubber at the lip so the paint never runs up the wing.
  float flap = max(paintBand(x,243.0,266.0)*paintBand(y,37.0,72.0),
                   paintBand(x,828.0,850.0)*paintBand(y,37.0,86.2));
  base = mix(base,black,flap*paintBand(z,128.0,194.0));
  float plateY = mix(83.0,150.0,tail);
  base = mix(base,black,nose*panel(end,vec2(0,plateY),vec2(59,12.5),1.0));
  float plate = max(nose,tail)*panel(end,vec2(0,plateY),vec2(54.0-tail*11.0,12),2.0);
  vec2 lettering = vec2(1000.0*vBody.x*sign(500.0-x)*(1.0+tail*0.25),y-plateY);
  base = mix(base,mix(black,ivory,${marking('GAZ 24','lettering',2.7,2.7)}),plate);
  float beacons = paintBand(x,397.0,469.0)*paintBand(y,324.0,420.0);
  base = mix(base,mix(red,vec3(0.012,0.035,0.52),step(60.0,z)),beacons);
`);

export const classicLiveries = {
  'ford-32-tudor.glb': { color: '#10235b', paint: tudor },
  'ford-31.glb': { color: '#354334', paint: ford31 },
  'family-car.glb': { color: '#ef5089', paint: sedan },
  'gaz-24-militia.glb': { color: '#f7b80d', paint: volga },
};
