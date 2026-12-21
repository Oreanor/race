import { livery } from './vehicleLiveries.ts';
import { lineText, marking } from './vehicleMarkings.ts';

const paint = livery(/* glsl */ `
  // Leave the two windscreens and the lamp bar clear of the racing stripes.
  vec3 graphite = vec3(0.018,0.024,0.032);
  float lightness = dot(uBodyColor,vec3(0.21,0.72,0.07));
  vec3 stripe = mix(ivory,graphite,step(0.28,lightness));
  float bands = paintBand(z,6.0,41.0) * paintBand(y,205.0,400.0)
              * max(fillShape(x-950.0),paintBand(y,261.0,270.0));
  base = mix(base,stripe,uDecals * bands);

  // The liners go back to the inner face of each arch. Continue the
  // moulding between the wheels and around the underside of both bumpers.
  float axle = min(abs(x-198.0),abs(x-778.0));
  float arch = length(vec2(axle,y-81.0));
  float trim = fillShape(arch-111.0) * paintBand(z,90.0,218.0);
  float skirt = fillShape(y-89.0-0.017*(x-300.0));
  float bumper = paintBand(x,881.0,1010.0);
  float lower = 114.0-12.0*smoothstep(119.0,163.0,z);
  float moulding = mix(skirt,fillShape(y-lower),bumper);
  base = mix(base,graphite,max(trim,moulding));
  base = mix(base,black,fillShape(arch-99.0) * paintBand(z,85.0,208.0));
  base = mix(base,black,fillShape(y-80.0)*paintBand(z,-2.0,170.0));
  // Three panes set into a continuous polished reveal with black pillars.
  float belt = max(248.0+0.064*(x-318.0),270.0+0.245*(x-665.0));
  float header = min(min(331.0+0.13*(x-458.0),344.0-0.009*(x-574.0)),
                     min(340.0-0.17*(x-665.0),325.0-0.48*(x-751.0)));
  float post = max(320.0+1.42*(y-245.0),295.0+1.94*(y-245.0));
  float frame = max(max(belt-y,y-header),0.52*(post-x));
  float outside = paintBand(z,155.0-0.41*(y-245.0),176.0);
  base = mix(base,chrome,fillShape(frame-4.1)*outside);
  base = mix(base,black,fillShape(frame-1.6)*outside);
  base = mix(base,chrome*0.52,paintBand(x-0.16*(y-262.0),532.0,533.5)*fillShape(frame)*outside);
  float flank = paintBand(z,177.0,212.0);
  float sill = paintBand(x,297.0,674.0)*flank;
  base = mix(base,chrome*0.55,sill*paintBand(y-0.017*(x-300.0),80.0,83.0));
  float doors = max(stroke(side,vec2(294,111),vec2(302,242),0.66),
                    stroke(side,vec2(539,96),vec2(532,259),0.70));
  doors = max(doors,stroke(side,vec2(724,178),vec2(742,289),0.7));
  base = mix(base,black,0.64*doors*paintBand(z,152.0,210.0)*paintBand(frame,4.0,500.0));
  vec2 handle = vec2(x,y-0.065*(x-492.0));
  handle.x = min(abs(x-492.0),abs(x-706.0));
  float grip = panel(handle,vec2(0,222),vec2(22,5),4.8)*flank;
  base = mix(base,base*0.42,grip);
  base = mix(base,uBodyColor*1.04,panel(handle,vec2(0,224),vec2(19,3),2.6)*flank);
  float mirror = paintBand(x,325.0,372.0)*paintBand(y,243.0,283.0)*paintBand(z,171.0,232.0);
  base = mix(base,mix(black,base,paintBand(y,258.0,292.0)),mirror);
  base = mix(base,chrome*0.35,mirror*paintBand(x,356.0,370.0)*paintBand(y,254.0,277.0));
  base = mix(base,chrome,paintBand(y,359.4,370.0)*paintBand(z,107.0,117.5)*paintBand(x,418.0,694.0));

  // Nose, diamond mesh, projector lenses and the light guides that run
  // up the wings. Signed transverse coordinates keep the lettering readable.
  float lateral = vBody.x*1000.0;
  float nose = paintBand(x,-5.0,110.0);
  float grille = max(max(y-199.0,128.0-y),max(z-97.0-(y-129.0),z-138.0+1.23*(y-164.0)));
  float weave = max(slats((z+1.6*y)/17.0,0.13),slats((z-1.6*y)/17.0,0.13));
  base = mix(base,chrome*0.76,nose*fillShape(grille-4.0));
  base = mix(base,black*(0.6+6.0*weave),nose*fillShape(grille));
  float fog = panel(vec2(z+0.12*(y-130.0),y),vec2(164,132),vec2(8,28),5.0);
  base = mix(base,black,nose*fog);
  base = mix(base,ivory,nose*panel(end,vec2(164,135),vec2(6,5),2.0));
  base = mix(base,black,nose*fillShape(y-106.0+0.48*max(z-97.0,0.0)));
  base = mix(base,chrome,nose*panel(end,vec2(0,80),vec2(126,2),1.5));
  float lens = z + 0.47*max(x-65.0,0.0);
  float top = 202.0+0.235*(lens-96.0);
  float bottom = 194.0-0.11*(lens-96.0)+0.74*max(lens-150.0,0.0);
  float lamp = max(max(y-top,bottom-y),max(97.0-lens,lens-185.0));
  float lampSide = paintBand(x,-1.0,147.0);
  base = mix(base,black,lampSide*fillShape(lamp));
  float bulb = min(abs(z-131.0),abs(z-148.0));
  float led = max(paintBand(y-top,-5.8,-2.4),paintBand(bulb,-1.0,5.4)*paintBand(y,196.0,208.0));
  base = mix(base,mix(chrome*0.21,ivory,led),lampSide*fillShape(lamp+2.0));
  float badge = panel(end,vec2(0,176),vec2(33,8),1.5);
  base = mix(base,chrome,badge*nose);
  base = mix(base,black,panel(end,vec2(0,176),vec2(31.7,6.6),1.0)*nose);
  ${lineText('frontName','HAVAL','vec2(lateral,y-176.0)',7.5,0.36)}
  base = mix(base,ivory,nose*fillShape(frontName-0.88));
  paintMatte = max(0.82*max(trim,moulding),0.93*nose*max(fillShape(grille),fog));

  // The outer end of each lamp wraps around the quarter. Follow that
  // bend with a single coordinate so its light pipes meet at the corner.
  float tail = paintBand(x,888.0,1010.0);
  float wrap = z + 0.92*max(965.0-x,0.0);
  float rise = 0.10*max(0.0,wrap-154.0);
  float h = y-rise;
  float upper = 234.0 - 0.16*max(0.0,132.0-wrap) - 0.29*max(0.0,wrap-192.0);
  float inner = 76.0 + 1.6*max(0.0,221.0-h) + 1.5*max(0.0,h-222.0);
  float outer = min(247.0,221.0+0.90*abs(h-214.0));
  float housing = max(max(h-upper,199.0-h),max(inner-wrap,wrap-outer));
  base = mix(base,vec3(0.085,0.003,0.006),tail*fillShape(housing));
  float lensTint = paintBand(h-upper,-9.0,-2.0);
  float pipe = max(lensTint,max(paintBand(h,202.0,206.0),
    paintBand(wrap+0.8*(h-211.0),199.0,205.0)));
  vec3 ruby = mix(vec3(0.37,0.002,0.005),red*1.3,pipe);
  ruby = mix(ruby,vec3(1.0,0.18,0.044),paintBand(h,204.0,205.8));
  base = mix(base,ruby,tail*fillShape(housing+2.0));
  float crossbar = paintBand(h,214.0,222.0)*fillShape(wrap+0.9*(h-218.0)-195.0);
  base = mix(base,mix(chrome,black,paintBand(h,214.0,216.0)),tail*crossbar);
  base = mix(base,ivory,tail*paintBand(h,216.0,220.5)*paintBand(wrap,103.0,187.0));
  float seam = paneEdge(end,vec2(-140,151),vec2(140,310),14.0);
  base = mix(base,black,tail*0.69*paintBand(seam,-0.65,0.65));
  float slit = z+0.14*(y-161.0);
  float marker = panel(vec2(slit,y),vec2(164,163),vec2(5.9,31),4.6);
  base = mix(base,black,tail*marker);
  base = mix(base,red*0.77,tail*panel(vec2(slit,y),vec2(164,163),vec2(3.6,22),3.2));
  float fins = min(abs(z-38.0),abs(z-108.0));
  base = mix(base,vec3(0.028,0.034,0.043),tail*paintBand(y,67.0,110.0)*fillShape(fins-4.1));
  base = mix(base,black,tail*paintBand(y-lower,-6.0,0.0));
  base = mix(base,chrome*0.45,paintBand(x,905.0,1010.0)*paintBand(y-lower,-7.2,-6.0));
  base = mix(base,red*0.52,tail*panel(end,vec2(0,106),vec2(35,2.4),1.8));

  // Lettering sits above the bar. The plate sits inside the pressed recess.
  ${lineText('rearName','HAVAL','vec2(-lateral,y-239.0)',11.3,1.08)}
  base = mix(base,graphite,tail*fillShape(rearName-1.38));
  base = mix(base,mix(chrome,chrome*0.53,step(0.28,lightness)),tail*fillShape(rearName-0.91));
  float sideBadge = panel(end,vec2(105,176),vec2(11.0,4.0),0.7);
  base = mix(base,chrome,tail*sideBadge);
  float drive = ${marking('4WD','vec2(-lateral-105.0,y-176.0)',1.15,1.0)};
  ${lineText('variant','F7X','vec2(105.0-lateral,y-176.0)',5.3,0.28)}
  base = mix(base,black,tail*sideBadge*max(drive,fillShape(variant-0.64)));
  float plate = paneEdge(end,vec2(-56,174),vec2(56,209),3.5);
  base = mix(base,black,tail*fillShape(plate));
  base = mix(base,ivory,tail*fillShape(plate+3.0));
  ${lineText('model','F7X','vec2(-lateral-0.12*(y-192.0),y-192.0)',13.0,0.22)}
  base = mix(base,black,tail*fillShape(model-1.26));
`);

export const havalLivery = { 'haval-f7.glb': { color: '#f3f2ef', paint, decals: true } };

