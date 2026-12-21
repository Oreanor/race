import { livery } from './vehicleLiveries.ts';

// The four eighties saloons that came with a racing picture of their own. Painted in vehicle space
// over the shape as measured from that picture (scripts/car-views.mjs): body colour, the black
// trim, glass seals, lamps and plates; no lettering. Audi and BMW keep their makers' stripes.

// A plate with no number on it: light, with a thin dark rim.
const plate = (where: string, centre: string, half: string) => /* glsl */ `
  base = mix(base,black,${where}*panel(end,${centre},${half}+vec2(2.0),2.0));
  base = mix(base,vec3(0.78,0.79,0.77),${where}*panel(end,${centre},${half},1.5));`;

// Wheel wells and the arch lips: black inside an ellipse round each wheel (centre x, radii).
const wells = (front: number, rear: number, wheelY: number, rx: number, ry: number) => /* glsl */ `
  {
    vec2 w = vec2(min(abs(x-${front.toFixed(1)}),abs(x-${rear.toFixed(1)}))/${rx.toFixed(1)},(y-${wheelY.toFixed(1)})/${ry.toFixed(1)});
    base = mix(base,black,fillShape(1000.0*(length(w)-1.0)));
  }`;

const golf = livery(/* glsl */ `
  float nose = paintBand(x,-10.0,70.0);
  float tail = paintBand(x,930.0,1010.0);
  float flank = paintBand(z,160.0,260.0);
  // GTI: black bumpers, rubbing strips, side skirts and arch flares
  base = mix(base,black,paintBand(x,-10.0,118.0)*paintBand(y,-10.0,139.0));
  base = mix(base,black,paintBand(x,893.0,1010.0)*paintBand(y,-10.0,152.0));
  base = mix(base,black,flank*paintBand(x,300.0,640.0)*paintBand(y,130.0,139.0));
  base = mix(base,black,flank*paintBand(x,620.0,900.0)*paintBand(y,130.0,150.0));
  base = mix(base,black,flank*paintBand(x,290.0,745.0)*paintBand(y,-10.0,73.0));
  ${wells(206, 811, 80, 106, 106)}
  // grille between the four round lamps, a red line round it, the badge
  float grille = nose*paintBand(z,-1.0,177.0)*paintBand(y,138.0,196.0);
  base = mix(base,mix(black,chrome,0.15*slats(y/7.0,0.25)),grille);
  base = mix(base,red,grille*max(paintBand(y,138.0,141.0),paintBand(y,193.0,196.0)));
  float big = length(end-vec2(148,167)), small = length(end-vec2(99,167));
  base = mix(base,chrome,nose*max(fillShape(big-23.0),fillShape(small-18.0)));
  base = mix(base,ivory,nose*max(fillShape(big-20.0),fillShape(small-15.0)));
  base = mix(base,chrome,nose*fillShape(length(end-vec2(0,167))-9.0));
  base = mix(base,chrome,nose*paintBand(z,-1.0,177.0)*paintBand(y,132.0,137.0));
  base = mix(base,amber,nose*panel(end,vec2(148,116),vec2(20,7),2.0));
  base = mix(base,ivory,nose*panel(end,vec2(147,82),vec2(18,12),2.0));
  // two rows of tail lamps: red over amber, red and reversing white
  float lamps = tail*paintBand(z,73.0,190.0)*paintBand(y,193.0,236.0);
  vec3 lower = z > 160.0 ? amber : z > 135.0 ? red : ivory;
  base = mix(base,y > 214.0 ? red : lower,lamps);
  base = mix(base,black,lamps*max(paintBand(y,212.5,215.5),paintBand(z,73.0,76.0)));
  base = mix(base,amber,paintBand(x,935.0,975.0)*paintBand(z,190.0,260.0)*paintBand(y,193.0,238.0));
  ${plate('tail', 'vec2(0,191)', 'vec2(66,16)')}
  ${plate('nose*paintBand(x,-10.0,30.0)', 'vec2(0,82)', 'vec2(50,11)')}
  // mirrors and door handles
  base = mix(base,black,paintBand(x,345.0,400.0)*paintBand(z,175.0,260.0)*paintBand(y,246.0,285.0));
  base = mix(base,black,flank*paintBand(x,545.0,602.0)*paintBand(y,215.0,223.0));
  base = mix(base,black,paintBand(x,288.0,335.0)*paintBand(z,-1.0,165.0)*paintBand(y,236.0,275.0));
  base = mix(base,black,paintBand(z,-1.0,8.0)*paintBand(y,345.0,500.0)*paintBand(x,800.0,900.0));
`);

const passat = livery(/* glsl */ `
  float nose = paintBand(x,-10.0,70.0);
  float tail = paintBand(x,930.0,1010.0);
  float flank = paintBand(z,165.0,260.0);
  // a black rubbing strip all round at bumper height
  base = mix(base,black,paintBand(y,100.0,114.0)*max(flank,max(nose,tail)));
  ${wells(209, 780, 80, 98, 78)}
  // the clear headlamps and amber corners either side of a body-coloured nose with the badge
  base = mix(base,chrome,nose*panel(end,vec2(115,140),vec2(34,19),3.0));
  base = mix(base,ivory,nose*panel(end,vec2(115,140),vec2(31,16),2.0));
  base = mix(base,amber,nose*panel(end,vec2(161,140),vec2(13,16),2.0));
  base = mix(base,black,nose*paintBand(z,-1.0,150.0)*paintBand(y,115.0,121.0));
  float badge = length(end-vec2(0,142));
  base = mix(base,chrome,nose*fillShape(badge-20.0));
  base = mix(base,uBodyColor*0.75,nose*fillShape(badge-16.0));
  // the intakes, with chrome slats in the middle one
  float intake = nose*panel(end,vec2(0,76),vec2(91,24),5.0);
  base = mix(base,mix(black,chrome,0.6*slats((y-58.0)/15.0,0.15)),intake);
  base = mix(base,black,nose*panel(end,vec2(125,73),vec2(27,16),4.0));
  base = mix(base,black,nose*panel(end,vec2(135,40),vec2(32,4),1.0));
  ${plate('nose*paintBand(x,-10.0,30.0)', 'vec2(0,39)', 'vec2(35,6)')}
  // a full-width tail lamp band: red with amber tops at the corners, a dark reflector between
  float band = tail*paintBand(z,-1.0,192.0)*paintBand(y,152.0,198.0);
  vec3 corner = y > 176.0 ? amber : red;
  base = mix(base,z > 142.0 ? corner : vec3(0.21,0.008,0.01),band);
  base = mix(base,black,band*paintBand(z,141.0,144.0));
  base = mix(base,mix(red,amber,step(176.0,y)),paintBand(x,925.0,966.0)*paintBand(z,192.0,260.0)*paintBand(y,155.0,197.0));
  ${plate('tail', 'vec2(0,95)', 'vec2(46,12)')}
  base = mix(base,black,tail*panel(end,vec2(0,57),vec2(91,5),2.0));
  // mirrors and door handles
  base = mix(base,black,paintBand(x,295.0,370.0)*paintBand(z,178.0,260.0)*paintBand(y,210.0,242.0));
  base = mix(base,black,flank*max(paintBand(x,480.0,525.0),paintBand(x,683.0,728.0))*paintBand(y,177.0,183.0));
`);

const audi = livery(/* glsl */ `
  vec3 grey = vec3(0.24,0.25,0.27);
  float nose = paintBand(x,-10.0,90.0);
  float tail = paintBand(x,930.0,1010.0);
  float flank = paintBand(z,150.0,260.0);
  // quattro stripes: black, grey and red low along the sides, rising over the rear wheel,
  // and the same three up the bonnet, the roof and the boot off the middle
  float rise = y - 72.0 - 0.32*max(0.0,x-560.0);
  float sides = uDecals*flank*paintBand(x,95.0,990.0);
  base = mix(base,black,sides*paintBand(rise,-30.0,0.0));
  base = mix(base,grey,sides*paintBand(rise,0.0,13.0));
  base = mix(base,red,sides*paintBand(rise,13.0,26.0));
  float s = 1000.0*vBody.x;
  float roofline = uDecals*paintBand(z,-1.0,135.0)*paintBand(y,178.0,500.0)*paintBand(x,60.0,1010.0);
  base = mix(base,black,roofline*paintBand(s,-78.0,-40.0));
  base = mix(base,grey,roofline*paintBand(s,-40.0,-24.0));
  base = mix(base,red,roofline*paintBand(s,-24.0,-9.0));
  // the cowl in front of the screen and the side intake before the rear wheel
  base = mix(base,black,paintBand(x,237.0,335.0)*paintBand(z,-1.0,160.0)*paintBand(y,190.0,300.0));
  base = mix(base,black,flank*paintBand(x-0.25*(y-130.0),625.0,650.0)*paintBand(y,128.0,204.0));
  ${wells(241, 745, 77, 92, 96)}
  // grille with the rally lamp pod over it, rectangular headlamps, amber corners
  float face = nose*paintBand(z,-1.0,176.0);
  base = mix(base,mix(black,chrome,0.3*slats(y/8.0,0.2)),face*paintBand(y,125.0,186.0));
  float pod = min(length(end-vec2(70,158))-21.0,min(length(end-vec2(38,110)),length(end-vec2(101,110)))-23.0);
  base = mix(base,black,face*fillShape(pod-3.0));
  base = mix(base,ivory,face*fillShape(pod));
  base = mix(base,ivory,nose*panel(end,vec2(132,148),vec2(19,12),2.0));
  base = mix(base,amber,nose*panel(end,vec2(149,108),vec2(17,10),2.0));
  // the dark rear panel: diffuser, a vent under the wing; the lamp band across the back (built in
  // scripts/car-parts/audiRear.mjs): black, a lamp at each end amber over red, a red strip under
  // the ribs, the plate on them
  base = mix(base,black,tail*paintBand(y,-10.0,103.0));
  base = mix(base,black,tail*panel(end,vec2(0,215),vec2(57,15),3.0));
  float band = tail*paintBand(y,133.0,165.5)*paintBand(z,-1.0,190.0);
  base = mix(base,black,band);
  float lamp = band*paintBand(z,119.5,190.0);
  base = mix(base,red,lamp*paintBand(y,135.0,150.5));
  base = mix(base,amber,lamp*paintBand(y,151.5,163.5));
  base = mix(base,red,band*paintBand(z,-1.0,118.5)*paintBand(y,135.0,141.0));
  ${plate('tail', 'vec2(0,152)', 'vec2(55,10.5)')}
  // mirrors, and the rear window seen past the C-pillar
  base = mix(base,black,paintBand(x,315.0,360.0)*paintBand(z,150.0,260.0)*paintBand(y,208.0,236.0));
  base = mix(base,black,paintBand(x,725.0,872.0)*paintBand(y,240.0,286.0)*paintBand(z,-1.0,190.0));
`);

const bmw = livery(/* glsl */ `
  vec3 sky = vec3(0.03,0.33,0.79);
  vec3 navy = vec3(0.011,0.024,0.16);
  float nose = paintBand(x,-10.0,70.0);
  float tail = paintBand(x,930.0,1010.0);
  float flank = paintBand(z,140.0,260.0);
  // M stripes on the rear quarters: light blue, blue and red towards the tail, over the rear wheel
  // at the belt line and sweeping forward down to the sill in front of it
  float lean = x - 0.85*(y-205.0);
  float stripes = uDecals*flank*paintBand(y,36.0,212.0);
  base = mix(base,sky,stripes*paintBand(lean,772.0,830.0));
  base = mix(base,navy,stripes*paintBand(lean,830.0,868.0));
  base = mix(base,red,stripes*paintBand(lean,868.0,895.0));
  ${wells(189, 786, 75, 87, 77)}
  // Match the parallel edges of the physical B-pillar on the simpler traffic meshes.
  float post = paintBand(x - 0.06*(y-198.0),584.0,609.0)
    *paintBand(y,198.0,287.0)*paintBand(z,118.0,173.0);
  float mirror = paintBand(z,175.0-0.32*(y-200.0),212.0)*paintBand(x,366.0,427.0)*paintBand(y,197.0,235.0);
  base = mix(base,black,max(post,mirror));
  // bumper strips
  base = mix(base,black,paintBand(x,-10.0,105.0)*paintBand(y,98.0,106.0));
  base = mix(base,black,paintBand(x,860.0,1010.0)*paintBand(y,113.0,120.0));
  // kidney grille between four round lamps
  float face = nose*panel(end,vec2(0,136),vec2(164,22),3.0);
  base = mix(base,mix(black,chrome,0.35*slats(y/6.0,0.22)),face);
  float lamp = length(vec2(min(abs(z-94.0),abs(z-141.0)),y-136.35));
  base = mix(base,black,face*fillShape(lamp-23.0));
  base = mix(base,chrome,face*paintBand(lamp,18.55,20.65));
  base = mix(base,ivory,face*fillShape(lamp-17.35));
  float kidney = nose*panel(end,vec2(16,138),vec2(15,22),6.0);
  base = mix(base,chrome,kidney);
  base = mix(base,mix(black,chrome,0.4*slats(z/5.0,0.3)),nose*panel(end,vec2(16,138),vec2(11,18),5.0));
  base = mix(base,amber,nose*panel(end,vec2(131,92),vec2(20,7),2.0));
  base = mix(base,ivory,nose*panel(end,vec2(80,92),vec2(18,7),2.0));
  base = mix(base,black,nose*panel(end,vec2(134,67),vec2(19,8),3.0));
  base = mix(base,black,nose*panel(end,vec2(0,57),vec2(50,4),2.0));
  ${plate('nose*paintBand(x,-10.0,30.0)', 'vec2(0,88)', 'vec2(55,11)')}
  // tail lamps either side of the plate, a black diffuser under the bumper
  float lamps = tail*paintBand(z,58.0,170.0)*paintBand(y,150.0,186.0);
  vec3 lens = z > 140.0 ? red : z > 112.0 ? amber : z > 98.0 ? ivory : red;
  base = mix(base,lens,lamps);
  base = mix(base,black,lamps*paintBand(y,167.0,169.0));
  ${plate('tail', 'vec2(0,161)', 'vec2(51,13)')}
  base = mix(base,black,tail*paintBand(y,-10.0,68.0));
`);

export const eightiesLiveries = {
  'golf-mk2.glb': { color: '#eceeed', paint: golf },
  'vw-passat-b3.glb': { color: '#eceeed', paint: passat },
  'audi-quattro-87.glb': { color: '#eceeed', paint: audi, decals: true },
  'bmw-m3-e30.glb': { color: '#eceeed', paint: bmw, decals: true },
};
