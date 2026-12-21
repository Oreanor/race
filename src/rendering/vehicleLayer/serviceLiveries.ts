import { livery } from './vehicleLiveries.ts';
import { lineText, marking } from './vehicleMarkings.ts';

const cadillac = livery(/* glsl */ `
  float flank = paintBand(z,126.0,210.0);
  float nose = paintBand(x,-10.0,95.0);
  float tail = paintBand(x,932.0,1010.0);
  float fins = 151.0 + 0.15*max(0.0,x-696.0);
  float roof = paintBand(y,fins,430.0)*paintBand(x,292.0,1020.0);
  base = mix(base,ivory,roof);
  float spear = paintBand(y,95.0,104.0)*paintBand(x,104.0,981.0);
  float handle = panel(vec2(min(abs(x-460.0),abs(x-509.0)),y),vec2(0,141),vec2(15,3),2.0);
  float skirts = paintBand(x,654.0,1010.0)*paintBand(y,25.0,95.0);
  base = mix(base,chrome,flank*max(max(spear,skirts),handle));
  base = mix(base,chrome,max(nose,tail)*paintBand(y,53.0,112.0));
  float grille = panel(end,vec2(0,97),vec2(109,25),6.0);
  base = mix(base,mix(black,chrome,max(slats(y/9.0,0.42),slats(z/14.0,0.3))),uFarBody*nose*grille);
  // The detailed grille has real bars. Follow the bowed recess so the
  // painted grid can't cross the teeth or the trim between the lamps.
  float h = y-38.47;
  float depth = x-0.00118*z*z;
  float metal = (1.0-uFarBody)*nose*paintBand(h,36.0,94.5)*paintBand(z,-1.0,105.5);
  base = mix(base,mix(chrome,black,smoothstep(34.0,39.0,depth)),metal);
  float badge = metal*paintBand(h,68.0,86.5)*paintBand(z,-1.0,99.0)*fillShape(depth-27.5);
  base = mix(base,vec3(0.85,0.74,0.49),badge);
  float enamel = badge*panel(vec2(z,h),vec2(0,79.9),vec2(5.1,3.0),1.25);
  base = mix(base,mix(black,red,step(0.0,vBody.x*(h-79.9))),enamel);
  float lamps = length(vec2(min(abs(z-121.0),abs(z-157.0)),y-120.0));
  base = mix(base,chrome,nose*fillShape(lamps-21.0));
  base = mix(base,ivory,nose*fillShape(lamps-16.0));
  float plate = nose*panel(end,vec2(0,64),vec2(30,13),2.0);
  base = mix(base,mix(vec3(0.96,0.58,0.02),black,${marking('1959','vec2(1000.0*vBody.x,y-64.0)',2.2,2.8)}),plate);
  float brake = panel(end,vec2(154,118),vec2(16,25),13.0);
  base = mix(base,red,tail*brake);
  float light = paintBand(x,586.0,653.0)*paintBand(y,289.0,370.0);
  float siren = paintBand(x,383.0,421.0)*paintBand(y,249.0,280.0)*paintBand(z,46.0,130.0);
  float rearLight = paintBand(x,926.0,978.0)*paintBand(y,247.0,279.0)*paintBand(z,57.0,105.0);
  base = mix(base,red,max(rearLight,max(light,siren)));
  base = mix(base,chrome,paintBand(x,399.0,488.0)*paintBand(y,267.0,320.0)*paintBand(z,-1.0,41.0));
`);

const bus = livery(/* glsl */ `
  vec3 cream = vec3(0.90,0.64,0.30);
  // The detailed saloon is offset from the wheel track on this chassis.
  z = abs(1000.0*vBody.x + 5.92*(1.0-uFarBody));
  end.x = z;
  float flank = paintBand(z,81.0,150.0);
  float nose = paintBand(x,-10.0,93.0);
  float rear = paintBand(x,937.0,1010.0);
  base = mix(base,cream,paintBand(y,258.0,269.0));
  base = mix(base,black,paintBand(y,30.0,43.0));
  // Match the separate glass behind the two rows of pillars.
  float upper = paintBand(y,352.0,414.0)*paintBand(x,72.0,952.0);
  float lower = paintBand(y,161.0,229.0)*paintBand(x,216.0,807.0);
  float posts = slats((x-76.0)/149.0,0.07);
  base = mix(base,uGlassTint,uFarBody*flank*max(upper,lower)*(1.0-posts));
  // Shade the doorway behind the cab: what lies in from the side wall.
  float doorway = paintBand(x,203.0,289.0)*paintBand(y,36.0,243.0)*step(z,104.0);
  base = mix(base,vec3(0.035,0.033,0.032),doorway);
  float banner = panel(side,vec2(489,310),vec2(314,30),3.0)*flank;
  base = mix(base,cream,panel(side,vec2(489,310),vec2(317,33),4.0)*flank);
  vec2 ad = vec2((x-489.0)*sign(vBody.x),y-310.0);
  ${lineText('name', 'CITY RIDER', 'ad', 34, 0.36)}
  base = mix(base,mix(vec3(0.009,0.022,0.05),ivory,fillShape(name-3.6)),banner);
  float route = flank*panel(side,vec2(910,300),vec2(47,20),3.0);
  base = mix(base,black,route);
  vec2 routePanel = vec2(z,y-mix(302.5,322.0,uFarBody));
  float board = nose*panel(routePanel,vec2(0),mix(vec2(35,20),vec2(62,19),uFarBody),4.0);
  base = mix(base,black,board);
  // Keep the printed panels readable across the large opposing wall facets.
  paintMatte = 0.9*max(board,max(banner,route));
  float badge = abs(length(side-vec2(473,120))-29.0);
  base = mix(base,cream,flank*max(fillShape(badge-4.0),panel(side,vec2(473,120),vec2(53,5),2.0)));
  float grille = panel(end,vec2(0,94),vec2(56,42),6.0);
  base = mix(base,chrome,uFarBody*nose*grille);
  base = mix(base,mix(black,chrome,0.25*slats(z/5.0,0.25)),uFarBody*nose*panel(end,vec2(29,94),vec2(25,36),4.0));
  float radiator = (1.0-uFarBody)*paintBand(x,-1.0,18.0)*panel(end,vec2(0,92.8),vec2(56,43.5),12.0);
  base = mix(base,mix(chrome,black,smoothstep(5.5,14.0,x)),radiator);
  base = mix(base,chrome,(1.0-uFarBody)*paintBand(x,0.0,7.0)*paintBand(y,37.0,50.0));
  float lamp = length(end-vec2(86,97));
  base = mix(base,chrome,nose*fillShape(lamp-18.0));
  base = mix(base,ivory,nose*fillShape(lamp-13.0));
  base = mix(base,red,rear*panel(end,vec2(92,64),vec2(9,12),2.0));
  float platform = paintBand(x,839.0,973.0)*paintBand(y,33.0,247.0)*paintBand(z,-1.0,88.0);
  base = mix(base,mix(vec3(0.095,0.041,0.018),cream,slats(y/29.0,0.15)),platform);
`);

const fireEngine = livery(/* glsl */ `
  vec3 brass = vec3(0.59,0.265,0.054);
  vec3 steel = vec3(0.24,0.28,0.32);
  float flank = paintBand(z,111.0,235.0);
  float nose = paintBand(x,-10.0,201.0);
  float pump = nose * paintBand(z,-1.0,68.0) * paintBand(y,93.0,355.0);
  float tank = paintBand(x,566.0,827.0)*paintBand(y,243.0,430.0)*fillShape(z-90.0);
  float seats = paintBand(x,470.0,563.0)*paintBand(y,170.0,302.0);
  float steering = paintBand(x,424.0,479.0)*paintBand(y,208.0,324.0);
  base = mix(base,brass,max(tank,steering));
  base = mix(base,vec3(0.14,0.044,0.016),seats);
  float bumper = paintBand(x,-10.0,71.0)*paintBand(y,64.0,115.0);
  base = mix(base,steel,max(pump,bumper));
  float lamp = length(end-vec2(104,232));
  base = mix(base,brass,nose*fillShape(lamp-29.0));
  base = mix(base,ivory,nose*fillShape(lamp-21.0));
  // Brushed rails, round rungs, dark end caps and the feet of the beacons.
  float ladder = paintBand(x,570.0,985.0)*paintBand(y,239.0,332.0)*paintBand(z,125.0,176.0);
  float rung = paintBand(y,252.0,308.0);
  float caps = max(1.0-paintBand(x,587.0,966.0),step(320.0,y));
  vec3 aluminium = mix(steel,chrome,rung);
  base = mix(base,mix(aluminium,vec3(0.03),caps),ladder);
  float hose = paintBand(x,579.0,976.0)*paintBand(y,191.0,241.0)*flank;
  float clips = fillShape(min(abs(x-644.0),abs(x-897.0))-6.0);
  base = mix(base,mix(vec3(0.077,0.069,0.085),chrome,clips),hose);
  float line = paintBand(x,216.0,415.0)*paintBand(y,218.0,223.0) +
               paintBand(x,229.0,397.0)*paintBand(y,81.0,86.0);
  float bonnet = paintBand(z,80.0,105.0);
  base = mix(base,brass,bonnet*line);
  base = mix(base,brass,panel(side,vec2(323,121),vec2(20,50),16.0)*flank);
  vec2 badge = vec2((x-281.0)*sign(vBody.x),y-167.0);
  base = mix(base,brass,bonnet*fillShape(abs(length(badge)-34.0)-3.0));
  base = mix(base,ivory,bonnet*${marking('5','badge',6.5,7)});
  vec2 cap = vec2(1000.0*vBody.x,x-316.0);
  base = mix(base,brass,paintBand(y,231.0,280.0)*${marking('FIRE','cap',4.5,9)});
  base = mix(base,steel,paintBand(x,956.0,1010.0)*panel(end,vec2(64,138),vec2(26,39),6.0));
  base = mix(base,steel,paintBand(x,966.0,1010.0)*paintBand(y,43.0,71.0));

  // The broad, flat sides catch the sun all at once. Keep a little gloss on
  // the enamel, more on the fittings and almost none on leather or rubber.
  paintMatte = mix(0.92,0.78,max(pump,tank));
  paintMatte = mix(paintMatte,0.99,max(seats,max(ladder,hose)));
`);

// Linear RGB shared by the painted bands and the lettering mesh.
export const optimusBlue = [0.012, 0.14, 0.43] as const;

// Cab-over tractor. The cargo box starts behind the two exhaust stacks.
const optimus = livery(/* glsl */ `
  vec3 navy = vec3(0.008,0.026,0.115);
  vec3 blue = vec3(${optimusBlue.join(',')});
  vec3 silver = vec3(0.62,0.66,0.69);
  float nose = paintBand(x,-10.0,56.0);
  float flank = paintBand(z,144.0,189.0);
  float chassis = max(fillShape(y-117.0),paintBand(x,327.0,1020.0));
  base = mix(base,navy,chassis);
  float arch = length(side-vec2(141,72));
  base = mix(base,black,fillShape(arch-88.0)*paintBand(z,40.0,137.0));
  float stripe = paintBand(y,231.0,271.0)*paintBand(x,-10.0,326.0);
  base = mix(base,silver,stripe);
  base = mix(base,chrome,paintBand(x,-10.0,38.0)*paintBand(y,51.0,120.0));
  float stepBox = panel(side,vec2(292,91),vec2(37,25),3.0)*flank;
  float fuelTank = panel(side,vec2(390,100),vec2(61,44),20.0)*paintBand(z,90.0,202.0);
  float stack = paintBand(x,324.0,378.0)*paintBand(y,203.0,460.0);
  base = mix(base,chrome,max(max(stepBox,fuelTank),stack));
  base = mix(base,black,stack*paintBand(y,232.0,345.0)*slats(y/9.0,0.32));
  base = mix(base,vec3(0.13),fuelTank*paintBand(abs(x-389.0),25.0,31.0));

  float grille = panel(end,vec2(0,193),vec2(64,85),13.0)*nose;
  float fins = max(slats(z/9.0,0.33),slats((y-193.0)/49.0,0.10));
  base = mix(base,silver,grille);
  base = mix(base,mix(black,chrome,fins),nose*panel(end,vec2(0,193),vec2(56,76),7.0));
  float lamp = length(end-vec2(133,165));
  base = mix(base,silver,nose*fillShape(lamp-27.0));
  base = mix(base,vec3(1.0,0.88,0.64),nose*fillShape(lamp-21.0));
  float screen = nose*panel(end,vec2(82,361),vec2(68,37),6.0);
  float windowX = x-0.09*(y-330.0);
  float glass = max(screen,flank*max(panel(vec2(windowX,y),vec2(61,366),vec2(17,40),4.0),
                                     panel(side,vec2(121,366),vec2(17,40),4.0)));
  base = mix(base,uGlassTint,uFarBody*glass);
  float truckMirror = paintBand(z,181.0,210.0)*paintBand(y,314.0,421.0)*paintBand(x,31.0,57.0);
  base = mix(base,mix(black,chrome,step(48.9,x)),truckMirror);
  base = mix(base,chrome,flank*panel(side,vec2(127,306),vec2(13,3),2.0));
  float marker = max(paintBand(abs(z-18.0),-1.0,6.0),paintBand(abs(z-61.0),-1.0,7.0));
  marker = max(marker,max(paintBand(abs(z-97.0),-1.0,7.0),paintBand(abs(z-125.0),-1.0,7.0)));
  base = mix(base,amber,marker*paintBand(x,51.0,90.0)*paintBand(y,427.0,450.0));
  vec2 badge = vec2(abs(x-277.0),y-363.0);
  float wing = stroke(badge,vec2(0,-16),vec2(23,5),3.0);
  wing = max(wing,stroke(badge,vec2(0,-4),vec2(23,17),3.0));
  base = mix(base,silver,flank*wing);

  // Both edges follow the same bent ribbon, including the horizontal tail.
  float box = step(377.0,x)*step(156.0,y);
  paintMatte = box;
  float wall = box*paintBand(z,186.0,215.0);
  base = mix(base,vec3(0.82,0.83,0.81),box);
  float slope = (y-364.5-1.72*(x-799.3))*0.503;
  float across = abs(max(y-448.5,min(y-364.5,slope)));
  float ribbon = wall*paintBand(x,391.0,995.0)*fillShape(x-960.0-0.26*(y-448.5));

  // Shallow pressed details on the two matte sides. A light edge next to
  // each recessed line gives relief without adding a reflective finish.
  if (uFarBody < 0.5) {
    float skin = wall*paintBand(x,385.0,993.0)*paintBand(y,166.0,537.0);
    float detail = skin*(1.0-smoothstep(2.0,7.0,max(fwidth(x),fwidth(y))));
    float upper = paintBand(y,441.0,528.0)*paintBand(x,563.0,841.0);
    float lower = paintBand(y,180.0,287.0)*paintBand(x,557.0,983.0);
    float ribs = max(upper,lower)*fillShape(78.0-across);
    float corrugation = slats((y-1.6)/11.0,0.15)-slats(y/11.0,0.15);
    base *= 1.0 + detail*ribs*0.19*corrugation;

    vec2 seal = side-vec2(450,485);
    float rad = length(seal);
    float rings = min(abs(rad-37.0),abs(rad-33.0));
    float arcs = abs(length(seal+vec2(58,-44))-77.0);
    float motif = min(arcs,abs(arcs-6.0));
    float crest = min(rings,max(motif,rad-28.0));
    float plate = paneEdge(side,vec2(499,494),vec2(549,507),2.0);
    float hatch = paneEdge(side,vec2(452,191),vec2(537,271),8.0);
    float seam = abs(x-563.0);
    float outline = min(min(abs(hatch),abs(plate)),min(crest,max(seam,abs(y-484.0)-44.0)));
    base *= 1.0 - detail*0.06*fillShape(hatch);
    base *= 1.0 + detail*(0.19*paintBand(outline,1.0,2.4)-0.30*fillShape(outline-0.95));

    float rail = min(min(x-385.0,993.0-x),min(y-166.0,537.0-y));
    float rivets = slats(x/9.0,0.24)*paintBand(y,531.5,533.5);
    base *= 1.0 - detail*(0.28*paintBand(rail,8.0,9.5)+0.4*rivets);
    float clips = max(slats((x-516.0)/107.0,0.095),paintBand(x,449.0,459.0));
    base = mix(base,vec3(0.06,0.07,0.08),skin*clips*paintBand(y,167.0,181.0));
  }
  base = mix(base,blue,ribbon*paintBand(across,37.5,57.5));
  base = mix(base,navy,ribbon*paintBand(across,64.5,69.5));
  float frame = max(paintBand(y,153.0,167.0),paintBand(y,536.0,560.0));
  base = mix(base,silver,box*max(frame,paintBand(x,990.0,1004.0)*paintBand(z,193.0,215.0)));
  float rear = paintBand(x,982.0,1010.0)*paintBand(y,169.0,535.0);
  float locks = max(paintBand(z,-3.0,2.0),paintBand(abs(z-44.0),-2.0,3.0));
  base = mix(base,vec3(0.19,0.22,0.25),rear*locks);
  base = mix(base,vec3(0.10,0.12,0.14),rear*panel(end,vec2(64,265),vec2(25,4),2.0));
  float hinge = panel(end,vec2(170,351),vec2(18,6),2.0)
              + panel(vec2(z,abs(y-351.0)),vec2(170,137),vec2(18,6),2.0);
  base = mix(base,chrome,rear*hinge);
  if (uFarBody < 0.5) {
    // Rivets around the roof perimeter and the rear door frame.
    float along = slats(x/9.0,0.26);
    float crossRow = slats(z/9.0,0.26);
    float upright = slats(y/9.0,0.26);
    float edgeZ = paintBand(z,189.0,191.5);
    float roof = max(edgeZ*along,paintBand(abs(x-689.0),295.5,298.0)*crossRow);
    roof *= step(541.0,y)*paintBand(x,390.0,988.0)*fillShape(z-192.0);
    float border = max(edgeZ*upright,paintBand(abs(y-351.5),178.5,181.0)*crossRow);
    float bolts = hinge*paintBand(abs(z-170.0),9.0,12.0)*slats((y-351.0)/137.0,0.023);
    float doors = step(997.0,x)*rear*fillShape(z-192.0)*max(border,bolts);
    base *= 1.0 - 0.42*max(roof,doors);
  }
  base = mix(base,red,paintBand(x,859.0,957.0)*panel(end,vec2(124,111),vec2(21,10),3.0));
`);

export const serviceLiveries = {
  'optimus.glb': { color: '#cf1023', paint: optimus },
  'cadillac-ambulance.glb': { color: '#b41c29', paint: cadillac },
  'double-decker.glb': { color: '#a41119', paint: bus },
  'fire-truck-no5.glb': { color: '#da1224', paint: fireEngine },
};
