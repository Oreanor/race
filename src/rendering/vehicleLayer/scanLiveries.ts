import { livery } from './vehicleLiveries.ts';
import { lineText } from './vehicleMarkings.ts';

// The four cars of scripts/scan-cars.mjs. Their panes and the frames round them are meshes of
// their own, so nothing is painted along the glass.

/** Shut lines through the given corners, as a mask. */
const seams = (p: string, width: number, ...lines: readonly (readonly (readonly [number, number])[])[]) =>
  lines.flatMap(line => line.slice(1).map((b, i) =>
    `stroke(${p},vec2(${line[i].map(n => n.toFixed(1))}),vec2(${b.map(n => n.toFixed(1))}),${width.toFixed(2)})`))
    .reduce((all, side) => `max(${all},${side})`);

// Painted after a photo of the restored patrol car: yellow, a blue band between the two creases
// of the side, the crest and the name on the front doors, two red lamps round a blue one.
const volga = livery(/* glsl */ `
  float lateral = vBody.x*1000.0;
  float nose = paintBand(x,-5.0,80.0);
  float tail = paintBand(x,930.0,1010.0);
  float flank = paintBand(z,150.0,200.0);
  vec3 navy = vec3(0.014,0.028,0.20);
  float low = 170.0-5.0*(1.0-smoothstep(30.0,170.0,x))-2.5*smoothstep(700.0,900.0,x);
  float high = 203.0-10.0*(1.0-smoothstep(30.0,125.0,x))-3.0*smoothstep(560.0,800.0,x)-12.0*smoothstep(800.0,985.0,x);
  float band = paintBand(y,low,high)*max(paintBand(z,150.0,200.0)*paintBand(x,27.0,985.0),paintBand(x,955.0,1010.0));
  base = mix(base,navy,band);
  ${lineText('script', 'МИЛИЦИЯ', 'vec2((x-385.0)*sign(lateral),y-186.5)', 13.5)}
  base = mix(base,ivory,uDecals*flank*fillShape(script-1.35));
  // the state crest: a wreath round the globe, the star above it
  vec2 crest = (side-vec2(405.0,130.0))/vec2(0.82,1.0);
  float wreath = length(crest);
  float sheaf = 0.5+0.5*sin(26.0*atan(crest.y,crest.x));
  float arms = uDecals*flank*fillShape(wreath-20.0);
  base = mix(base,mix(vec3(0.50,0.020,0.010),vec3(0.72,0.36,0.03),0.55*sheaf),arms*fillShape(12.5-wreath));
  base = mix(base,vec3(0.80,0.50,0.10),arms*fillShape(wreath-12.5));
  base = mix(base,vec3(0.09,0.25,0.30),arms*fillShape(wreath-8.0));
  base = mix(base,vec3(0.62,0.02,0.01),arms*panel(crest,vec2(0.0,15.5),vec2(4.0,3.5),1.5));

  // Doors, lids and the filler flap.
  float gap = flank*${seams('side', 0.62,
    [[309, 207], [306, 190], [306, 95], [315, 64]], [[492, 207], [491, 72]],
    [[684, 207], [687, 190], [676, 150], [655, 78]])};
  gap = max(gap,paintBand(y,120.0,240.0)*paintBand(abs(z-148.0),-1.0,0.65)*max(paintBand(x,30.0,262.0),paintBand(x,812.0,985.0)));
  gap = max(gap,flank*step(0.0,lateral)*paintBand(abs(paneEdge(side,vec2(910.0,132.0),vec2(952.0,161.0),6.0)),-1.0,0.6));
  base *= 1.0-0.62*gap;

  // the vent in the rear pillar
  vec2 vent = side-vec2(700.0,250.0);
  vent.x += 0.88*vent.y;
  float grid = paneEdge(vent,vec2(-15.0,-19.0),vec2(15.0,19.0),2.0);
  float pillar = paintBand(z,120.0,176.0);
  base = mix(base,chrome*1.2,pillar*fillShape(grid));
  base = mix(base,mix(black,chrome,slats(vent.y/5.4,0.55)),pillar*fillShape(grid+3.0));

  // The nose: the chrome mask with its upright bars and the lamps at its ends.
  float mask = nose*paintBand(x,-2.0,46.0);
  float surround = paneEdge(end,vec2(-190.0,136.0),vec2(171.5,184.5),7.0);
  base = mix(base,chrome*1.15,mask*fillShape(surround));
  float teeth = panel(end,vec2(0.0,159.5),vec2(116.5,19.5),2.0);
  float bars = slats(z/5.2+0.5,0.46);
  float round_ = 0.72+0.5*(1.0-abs(fract(z/5.2)-0.5)*2.0);
  base = mix(base,mix(black,chrome*1.3*round_,bars),mask*teeth);
  base = mix(base,chrome*0.7,mask*teeth*paintBand(abs(y-160.0+0.022*(118.0-z)),-1.0,0.8));
  float shield = panel(end,vec2(0.0,174.0),vec2(8.0,6.0),2.0);
  base = mix(base,chrome*0.4,mask*shield);
  base = mix(base,vec3(0.45,0.01,0.01),mask*panel(end,vec2(0.0,174.0),vec2(4.4,4.0),1.5));
  float lamp = length(end-vec2(146.0,158.5));
  base = mix(base,black,mask*paintBand(lamp,20.2,21.8));
  base = mix(base,ivory*(0.80+0.32*slats(z/3.4,0.5)),mask*fillShape(lamp-18.6));
  float fog = paneEdge(end,vec2(87.0,115.5),vec2(124.5,134.5),5.0);
  base = mix(base,chrome,paintBand(x,-5.0,44.0)*fillShape(fog));
  base = mix(base,ivory*(0.75+0.35*slats(z/3.8,0.5)),paintBand(x,-5.0,44.0)*fillShape(fog+2.6));
  float slot = max(panel(end,vec2(36.0,127.4),vec2(28.0,3.0),1.2),panel(end,vec2(36.0,119.2),vec2(28.0,3.0),1.2));
  base = mix(base,black,paintBand(x,4.0,46.0)*slot);
  float turn = paintBand(x,8.0,68.0)*paintBand(z,155.0,190.0)*paintBand(y,119.5,134.5);
  base = mix(base,chrome,turn);
  base = mix(base,amber,turn*paintBand(y,121.5,132.5)*paintBand(x,8.0,65.5));
  float repeater = length(side-vec2(60.0,176.5));
  base = mix(base,chrome,flank*paintBand(repeater,-1.0,6.0));
  base = mix(base,amber,flank*fillShape(repeater-4.4));

  // Bumpers with rubber-faced overriders; plates.
  float bar = max(paintBand(x,-5.0,34.0),paintBand(z,166.0,205.0)*paintBand(x,-5.0,89.0))*paintBand(y,96.4,116.2);
  bar = max(bar,max(paintBand(x,975.0,1010.0),paintBand(z,166.0,205.0)*paintBand(x,901.0,1010.0))*paintBand(y,102.4,124.2));
  base = mix(base,chrome*1.2,bar);
  float horn = paintBand(z,69.0,87.0)*max(paintBand(x,-5.0,14.0)*paintBand(y,86.0,137.0),paintBand(x,986.0,1010.0)*paintBand(y,95.0,149.0));
  base = mix(base,mix(chrome,black,paintBand(z,72.5,83.5)),horn);
  float plate = paintBand(x,-5.0,3.6)*panel(end,vec2(0.0,92.5),vec2(60.0,15.0),3.0)
              + paintBand(x,955.0,1010.0)*panel(end,vec2(0.0,74.0),vec2(52.0,15.5),3.0);
  float plateY = mix(92.5,74.0,step(500.0,x));
  ${lineText('number', 'ГАЗ 24', 'vec2(lateral*sign(500.0-x),y-plateY)', 15)}
  base = mix(base,mix(ivory,black,max(fillShape(number-1.6),paintBand(abs(z-56.0+4.0*step(500.0,x)),-1.0,0.7))),clamp(plate,0.0,1.0));

  // The tail lamps stand in the corners: reversing white below, amber, red over it.
  float corner = paintBand(x,955.0,1010.0)*paneEdge(vec2(z,y),vec2(144.5,127.0),vec2(172.5,186.0),3.0)
               + 50.0*(1.0-paintBand(x,955.0,1010.0));
  base = mix(base,chrome,fillShape(corner-1.0));
  vec3 lens = mix(ivory*0.8,amber,step(142.0,y));
  lens = mix(lens,red,step(158.0,y));
  lens *= 0.86+0.2*slats(y/2.6,0.5);
  base = mix(base,mix(lens,black,paintBand(min(abs(y-142.0),abs(y-158.0)),-1.0,0.8)),fillShape(corner+1.8));
  float badge = length((end-vec2(0.0,180.0))/vec2(1.45,1.0));
  base = mix(base,chrome,tail*fillShape(badge-7.0));

  float handle = max(panel(side,vec2(456.0,196.0),vec2(20.0,4.6),2.0),panel(side,vec2(649.0,194.0),vec2(20.5,4.8),2.0));
  base = mix(base,chrome*1.2,handle*paintBand(z,190.4,210.0));
  float mirror = step(0.0,lateral)*paintBand(x,318.0,358.0)*paintBand(y,204.0,239.0)*paintBand(z,174.0,205.0);
  base = mix(base,chrome*1.2,mirror);
  // whatever stands in front of the screens is a wiper
  float wiper = fillShape(max(max(z-0.42*(y-222.0)*-1.0-157.0,226.0-y),y-296.0))*max(paintBand(x-276.0-0.0009*z*z-1.13*(y-222.0),-60.0,-1.2),0.0);
  wiper = max(wiper,paintBand(x-803.0+0.86*(y-215.0)+0.0009*z*z,4.0,40.0)*paintBand(x,770.0,812.0)*paintBand(y,218.0,242.0)*paintBand(z,-1.0,140.0));
  base = mix(base,black,wiper);

  // The rack on the roof: black rails, white sockets, the coloured glasses and the horns.
  float rack = paintBand(x,452.0,540.0)*paintBand(y,mix(329.5,312.0,smoothstep(100.0,160.0,z)),460.0);
  float mast = length(deck-vec2(499.5,0.0));
  float outer = length(deck-vec2(499.0,115.0));
  float rails = max(paintBand(x,468.5,480.5)*step(62.0,z),paintBand(x,521.5,537.5))*paintBand(y,305.0,340.0)*fillShape(z-160.0);
  base = mix(base,black,max(rack,rails));
  base = mix(base,ivory*0.92,rack*max(fillShape(outer-24.0)*paintBand(y,322.0,460.0),fillShape(mast-22.0)));
  base = mix(base,red,fillShape(outer-24.0)*paintBand(y,341.0,460.0));
  base = mix(base,vec3(0.012,0.045,0.62),fillShape(mast-22.0)*paintBand(y,383.0,460.0));
  float speaker = paintBand(x,450.0,521.0)*paintBand(z,2.0,58.0)*paintBand(y,330.0,379.0);
  base = mix(base,vec3(0.72,0.66,0.52)*(0.72+0.28*smoothstep(456.0,474.0,x)),speaker);

  float sill = flank*paintBand(x,262.0,668.0);
  base = mix(base,chrome*1.1,sill*paintBand(y,67.0,71.0));
  float under = max(paintBand(y,-50.0,64.0),fillShape(z-139.0)*paintBand(y,-50.0,84.0));
  under = max(under,paintBand(y,30.0,71.0)*paintBand(z,130.0,190.0)*(1.0-paintBand(x,262.0,668.0))*(1.0-step(x,70.0)));
  float wells = fillShape(length(vec2(min(abs(x-169.0),abs(x-757.0)),y-75.0))-83.0)*paintBand(z,60.0,178.0);
  base = mix(base,black,max(under,wells)*(1.0-clamp(plate,0.0,1.0)));
  paintMatte = 0.92*max(max(under,wells)*(1.0-clamp(plate,0.0,1.0)),max(gap*0.6,wiper));
`);

// Mk IV as the model came: red, two white stripes over the top, white roundels, black riveted
// window frames. The stripes and numbers are the garage's stickers.
const gt40 = livery(/* glsl */ `
  float lateral = vBody.x*1000.0;
  float flank = paintBand(z,150.0,240.0);
  float outer = paintBand(z,182.0,240.0);
  float back = paintBand(x-949.0-0.36*(y-50.0),-70.0,40.0)*paintBand(y,48.0,141.0)*fillShape(z-199.0);
  float top = 1.0-back;
  vec3 white = vec3(0.90,0.90,0.87);

  float tape = 0.0, edge = 0.0;
  float upper = top*step(60.0,y);
  tape = paintBand(z,4.2,20.6)*upper;
  edge = paintBand(z,2.6,22.2)*upper;
  // the line behind the door climbs over the rear wing, two bands of it
  float rise = 122.5+47.0*smoothstep(530.0,780.0,x)-0.00095*pow(max(0.0,x-790.0),2.0);
  float run = abs(y-rise);
  float along = outer*paintBand(x,500.0,938.0);
  tape = max(tape,along*paintBand(run,1.5,6.8));
  edge = max(edge,along*paintBand(run,0.8,7.6));
  float lower = abs(y-66.0);
  along = outer*paintBand(x,500.0,617.0);
  tape = max(tape,along*paintBand(lower,1.3,5.8));
  float dv = abs(y-95.0);
  float arrow = max(dv-35.0,(320.0+0.457*dv-x)*0.91);
  along = outer*paintBand(x,300.0,410.0);
  tape = max(tape,along*max(paintBand(arrow,-11.0,0.0),paintBand(arrow,-15.5,-13.2)));
  tape = max(tape,outer*max(panel(side,vec2(527.0,94.0),vec2(5.0,5.0),0.5),panel(side,vec2(608.0,95.0),vec2(3.8,13.0),0.5)));
  base = mix(base,black,uDecals*edge);
  base = mix(base,white,uDecals*tape);

  // Four roundels: a door each side, the nose, and the pair on the tail deck.
  float number = 0.0;
  vec2 badge;
  float disc, one;
  ${[
    ['outer', 'vec2((x-457.0)*sign(lateral),y-88.0)'],
    ['step(x,200.0)*step(z,90.0)', 'vec2(lateral,x-75.0)'],
    ['step(840.0,x)*step(141.0,y)', 'vec2(-lateral,903.0-x)'],
    ['step(840.0,x)*step(141.0,y)', 'vec2(-lateral-122.0,898.0-x)'],
  ].map(([where, at]) => `badge = ${at};
  disc = length(badge);
  badge.x -= 0.04*badge.y;
  one = max(panel(badge,vec2(2.0,-2.0),vec2(11.5,41.0),0.5),
    panel(badge-vec2(0.0,0.25*(badge.x+10.0)),vec2(-12.0,31.0),vec2(9.0,7.0),0.5));
  base = mix(base,black,uDecals*${where}*fillShape(disc-58.5));
  base = mix(base,mix(white,black,one),uDecals*${where}*fillShape(disc-56.5));
  number = max(number,${where}*fillShape(disc-58.5));`).join('\n  ')}
  base = mix(base,vec3(0.85,0.55,0.01),uDecals*paintBand(y,190.0,300.0)*fillShape(length(vec2(x-454.0,lateral+86.0))-10.0));

  // The covers of the lamps: smoked, with the round lamps seen through them.
  float cover = max(max(110.0-z,x-128.0),max(80.0+0.05*x-y,14.0+0.0072*pow(max(0.0,z-120.0),2.0)-x));
  float glassy = fillShape(cover);
  base = mix(base,black,fillShape(cover-1.0));
  float rivet = mix(slats(x/16.0,0.13),slats(z/13.0,0.16),step(117.0,x));
  base = mix(base,chrome,(1.0-uFarBody)*rivet*paintBand(cover,-5.0,-2.8));
  float smoked = fillShape(cover+8.0);
  base = mix(base,vec3(0.035,0.040,0.046),smoked);
  float big = length(end-vec2(150.0,119.0)), small = length(end-vec2(178.0,103.0));
  base = mix(base,chrome,smoked*max(fillShape(big-21.0),fillShape(small-11.0)));
  base = mix(base,ivory,smoked*max(fillShape(big-17.5)*(0.72+0.3*slats(z/3.6,0.5)),fillShape(small-8.6)));

  float nose = paintBand(x,-10.0,70.0);
  float mouth = max(panel(end,vec2(0.0,45.5),vec2(80.0,11.8),7.0),fillShape(length(end-vec2(97.0,43.0))-6.5));
  float hole = nose*mouth;
  hole = max(hole,flank*fillShape(length(side-vec2(668.0,104.0))-12.0));
  hole = max(hole,flank*panel(side,vec2(591.0,33.0),vec2(27.0,4.0),1.0));
  hole = max(hole,panel(deck,vec2(586.0,167.0),vec2(6.5,21.0),2.0)*paintBand(y,130.0,185.0));
  hole = max(hole,paintBand(z,88.0,132.0)*panel(vec2(x+0.16*(y-187.0),y),vec2(661.0,187.0),vec2(4.6,12.5),4.0));
  hole = max(hole,paintBand(y,160.0,200.0)*fillShape(max(abs(x-712.0)-0.42*(140.0-z),122.0-z)));
  hole = max(hole,panel(deck,vec2(101.0,83.0),vec2(4.0,12.0),1.0)*paintBand(y,105.0,125.0));
  base = mix(base,black,hole);
  float gap = flank*${seams('side', 0.6, [[333, 156], [338, 138], [380, 138], [384, 154]], [[586, 121], [586, 82]], [[520, 81], [690, 82]])};
  base *= 1.0-0.6*gap*(1.0-uDecals*number);
  float mirror = paintBand(z,173.0,240.0)*max(step(lateral,0.0)*paintBand(x,374.0,398.0),step(0.0,lateral)*paintBand(x,304.0,331.0))*paintBand(y,163.0,195.0);
  base = mix(base,chrome*1.25,mirror);

  // The flat tail: louvres in the middle, the deep bay beside it, two lamps a side.
  float deep = back*panel(vec2(lateral,y),vec2(69.0,94.5),vec2(32.0,34.0),1.0);
  float louvre = back*panel(end,vec2(0.0,94.5),vec2(36.0,34.0),1.0);
  base = mix(base,black,deep);
  base = mix(base,mix(black,chrome*0.30,slats(y/5.6,0.45)),louvre);
  base *= 1.0-0.6*back*paintBand(abs(paneEdge(vec2(lateral,y),vec2(-101.0,60.0),vec2(-38.0,128.5),2.0)),-1.0,0.7);
  float pipe = length(end-vec2(20.0,83.0));
  float outlet = paintBand(x,955.0,1010.0)*fillShape(pipe-8.6)*back;
  base = mix(base,chrome*0.55,outlet);
  base = mix(base,black,outlet*fillShape(pipe-6.0));
  float brake = length(vec2(z-150.0,min(abs(y-119.0),abs(y-86.0))));
  base = mix(base,chrome*0.9,back*fillShape(brake-14.0));
  float weave = max(slats((z+y)/5.0,0.2),slats((z-y)/5.0,0.2));
  base = mix(base,mix(red,red*0.35,weave),back*fillShape(brake-11.6));

  float wells = fillShape(length(vec2(min(abs(x-222.0),abs(x-787.0)),y-76.0))-86.0)*paintBand(z,105.0,180.0)*(1.0-step(z,155.0)*step(126.0,y));
  float under = max(wells,paintBand(y,-50.0,29.0));
  under = max(under,fillShape(z-150.0)*paintBand(y,-50.0,48.0)*paintBand(x,860.0,1010.0));
  base = mix(base,black,under);
  paintMatte = 0.92*max(max(under,hole),deep);
`);

// VAZ-2121 after the photo: green, thin bright trims, a black mask with round lamps, silver
// bumpers with black ends. The sticker is the rally stripe along the side.
const niva = livery(/* glsl */ `
  float lateral = vBody.x*1000.0;
  float flank = paintBand(z,178.0,240.0);
  float nose = paintBand(x,-10.0,72.0);
  float tail = paintBand(x,930.0,1010.0);
  vec3 plastic = vec3(0.012,0.013,0.015);
  float level = y-(258.0+0.012*(x-60.0)*step(x,480.0)+5.0*step(480.0,x)-0.022*max(0.0,x-480.0));
  float ribbon = uDecals*flank*paintBand(x,112.0,886.0);
  base = mix(base,ivory,ribbon*paintBand(level,-24.0,-9.0));
  base = mix(base,vec3(0.75,0.20,0.01),ribbon*paintBand(level,-33.0,-27.0));
  base = mix(base,black,ribbon*paintBand(level,-39.0,-36.0));

  float gap = flank*${seams('side', 0.75,
    [[348, 297], [347, 150], [354, 134], [372, 128], [604, 129], [616, 136], [621, 152], [625, 297], [624, 432]],
    [[62, 257], [288, 263], [302, 298]])};
  gap = max(gap,${seams('side', 0.75, [[348, 297], [446, 424], [470, 431]])}*paintBand(z,165.0,215.0));
  gap = max(gap,flank*step(lateral,0.0)*paintBand(abs(paneEdge(side,vec2(640.0,206.0),vec2(670.0,238.0),3.0)),-1.0,0.7));
  gap = max(gap,paintBand(x,955.0,1010.0)*paintBand(abs(paneEdge(end,vec2(-200.0,219.0),vec2(172.0,480.0),6.0)),-1.0,0.8)*paintBand(y,200.0,290.0));
  base *= 1.0-0.62*gap;

  // the gutter over the doors
  float gutter = min(min(424.0+0.062*(x-463.0),434.0),434.0-0.05*(x-690.0));
  base = mix(base,chrome*1.2,paintBand(abs(y-gutter),-1.0,1.7)*paintBand(z,168.0,200.0)*paintBand(x,452.0,846.0));

  float slots = 0.0;
  for (int i = 0; i < 3; ++i) {
    vec2 slot = side-vec2(862.0+13.0*float(i),384.0-20.0*float(i));
    slots = max(slots,panel(vec2(slot.x+0.55*slot.y,slot.y),vec2(0.0),vec2(4.2,8.0),1.5));
  }
  base = mix(base,black,slots*paintBand(z,150.0,205.0));

  // The black mask in its thin bright frame, bars, the red badge, round lamps.
  float mask = paneEdge(end,vec2(-200.0,160.0),vec2(181.0,224.0),8.0);
  float front = paintBand(x,-10.0,60.0)*paintBand(y,150.0,235.0);
  base = mix(base,chrome*1.25,front*fillShape(mask-0.5));
  base = mix(base,plastic,front*fillShape(mask+2.8));
  float bars = slats((y-163.0)/6.4,0.36);
  base = mix(base,vec3(0.045,0.047,0.05),front*bars*panel(end,vec2(0.0,192.0),vec2(116.0,27.0),2.0));
  float badge = paneEdge(end,vec2(-8.0,180.0),vec2(8.0,208.0),3.0);
  base = mix(base,chrome*1.2,front*fillShape(badge));
  base = mix(base,vec3(0.50,0.012,0.012),front*fillShape(badge+2.0));
  float lamp = length(end-vec2(152.0,191.0));
  base = mix(base,chrome*1.3,front*fillShape(lamp-24.0));
  base = mix(base,black,front*paintBand(lamp,20.4,21.8));
  base = mix(base,ivory*(0.80+0.30*slats(z/4.4,0.5)),front*fillShape(lamp-20.4));
  float signal = paneEdge(end,vec2(118.5,235.0),vec2(179.0,262.5),4.0);
  float boxed = paintBand(x,-10.0,66.0)*paintBand(y,230.0,266.0);
  // the bonnet shuts on the panel over the grille, from one indicator to the other
  float shut = paintBand(x,-10.0,60.0)*paintBand(abs(y-246.5),-1.0,0.9)*fillShape(z-119.0);
  base *= 1.0-0.72*shut;
  base = mix(base,black,boxed*fillShape(signal));
  base = mix(base,mix(ivory,amber,step(139.0,z)),boxed*fillShape(signal+4.6));

  // Bumpers: a silver face, black corners; the plates on them.
  float bumper = max(paintBand(x,-10.0,79.0)*paintBand(y,117.0,mix(153.0,160.0,smoothstep(20.0,70.0,x))),
                     paintBand(x,924.0,1010.0)*paintBand(y,115.0,mix(152.0,157.0,smoothstep(990.0,940.0,x))));
  float body = step(34.0,x)*step(x,200.0)*(1.0-step(186.0,z)*step(y,150.0+0.16*x))+step(500.0,x)*step(x,972.0)*step(z,170.0);
  bumper *= 1.0-clamp(body,0.0,1.0)*step(152.0,y);
  base = mix(base,plastic,bumper);
  float face = max(paintBand(x,-10.0,30.0)*panel(end,vec2(0.0,139.0),vec2(175.0,9.6),1.0),
                   paintBand(x,968.0,1010.0)*panel(end,vec2(0.0,134.5),vec2(182.0,10.5),1.0));
  base = mix(base,chrome*1.35,face);
  float plateY = mix(135.5,131.5,step(500.0,x));
  float plate = max(paintBand(x,-10.0,5.5),paintBand(x,992.0,1010.0))*panel(end,vec2(0.0,plateY),vec2(62.0,15.0),2.0);
  ${lineText('number', 'LADA NIVA', 'vec2(lateral*sign(500.0-x),y-plateY)', 13)}
  float rim = paintBand(abs(paneEdge(end,vec2(-59.0,plateY-12.2),vec2(59.0,plateY+12.2),2.0)),-1.0,0.8);
  base = mix(base,mix(vec3(0.95,0.62,0.02),black,max(rim,fillShape(number-1.3))),plate);

  float marker = paneEdge(side,vec2(75.0,234.5),vec2(105.5,249.5),2.0);
  float rearMarker = paneEdge(side,vec2(893.0,237.0),vec2(927.5,249.5),2.0);
  base = mix(base,black,flank*fillShape(min(marker,rearMarker)-0.6));
  base = mix(base,mix(amber,red,step(500.0,x)),flank*fillShape(min(marker,rearMarker)+1.2));
  base = mix(base,chrome*1.2,paintBand(z,208.0,240.0)*panel(side,vec2(603.0,270.0),vec2(22.0,8.0),2.0));
  float mirror = max(paintBand(z,203.5,300.0)*paintBand(x,366.0,415.0)*paintBand(y,298.0,337.0),paintBand(z,200.5,300.0)*paintBand(x,366.0,392.0)*paintBand(y,290.0,322.0));
  base = mix(base,chrome*1.25,mirror);

  // Lamps of the tail, outer end first: amber, red, white, and the black end piece.
  float cluster = paintBand(x,955.0,1010.0)*paintBand(y,163.0,209.0);
  base = mix(base,black,cluster*paintBand(z,mix(80.0,88.0,(y-163.0)/46.0),176.0));
  vec3 lens = mix(ivory*0.85,red,step(116.0,z));
  lens = mix(lens,amber,step(146.0,z));
  float grid = max(slats((y-164.0)/11.0+0.5,0.13),paintBand(min(abs(z-116.0),abs(z-146.0)),-1.0,0.9));
  base = mix(base,mix(lens,lens*0.25,grid),cluster*panel(end,vec2(133.0,186.0),vec2(39.5,20.5),2.0));
  base = mix(base,chrome,tail*panel(end,vec2(0.0,229.0),vec2(23.0,2.2),1.5));
  base = mix(base,chrome,tail*fillShape(length(end-vec2(0.0,230.0))-5.0));

  float wiper = paintBand(x-312.0-0.93*(y-311.0)-0.0006*z*z,-60.0,-2.5)*paintBand(x,298.0,336.0)*paintBand(y,313.5,352.0)*fillShape(z-168.0);
  base = mix(base,black,wiper);
  float sill = flank*paintBand(x,296.0,690.0);
  base = mix(base,chrome*1.2,sill*paintBand(y,116.0,119.0));
  float wells = fillShape(length(vec2(min(abs(x-184.0),abs(x-786.0)),y-97.0))-117.0)*paintBand(z,60.0,206.0);
  float under = max(paintBand(y,-50.0,116.0)*(1.0-bumper),wells);
  under = max(under,fillShape(z-150.0)*paintBand(y,-50.0,120.0)*(1.0-bumper));
  under = max(under,paintBand(x,916.0,945.0)*paintBand(y,-50.0,136.0)*paintBand(z,130.0,235.0)*(1.0-bumper));
  base = mix(base,black,under);
  paintMatte = 0.92*max(max(under,wiper),max(bumper*(1.0-max(face,plate)),max(gap*0.6,front*fillShape(mask+2.8)*fillShape(24.5-lamp)*fillShape(-badge))));
`);

// The 1982 lift-back after its drawing: red over dark grey rubbers. The sticker is a stepped
// stripe low on the side.
const supra = livery(/* glsl */ `
  float lateral = vBody.x*1000.0;
  float flank = paintBand(z,140.0,190.0);
  float nose = paintBand(x,-10.0,60.0);
  float tail = paintBand(x,925.0,1010.0);
  vec3 rubber = vec3(0.020,0.021,0.024);
  float stripe = uDecals*flank*paintBand(x,120.0,936.0);
  base = mix(base,ivory,stripe*max(paintBand(y,84.0,96.0),max(paintBand(y,76.0,81.0),paintBand(y,70.5,73.0))));

  float gap = flank*${seams('side', 0.62,
    [[360, 182], [352, 160], [353, 80], [361, 50]], [[646, 181], [645, 110], [634, 58]],
    [[860, 165], [905, 167]], [[860, 165], [866, 137]])};
  base *= 1.0-0.62*gap;

  // Mouldings, handle, mirrors, visor.
  float strip = paintBand(x,254.0,712.0)*paintBand(y,104.0,118.0+0.1*max(0.0,x-640.0));
  strip *= step(105.0+0.12*max(0.0,x-630.0)-1.0,y);
  strip = max(strip,paintBand(x,76.0,122.0)*paintBand(y,109.0,118.5));
  strip = max(strip,paintBand(x,818.0,944.0)*paintBand(y,121.0+0.027*(x-820.0),135.5));
  float dark = strip*paintBand(z,165.0,190.0);
  dark = max(dark,flank*panel(side,vec2(607.0,155.0),vec2(18.0,6.2),2.0));
  dark = max(dark,paintBand(z,161.0,230.0)*paintBand(x,374.0,424.0)*paintBand(y,181.5,208.0));
  dark = max(dark,paintBand(x,729.0,790.0)*paintBand(y,236.0,272.0)*fillShape(z-112.0)*step(262.0-0.36*(x-731.0)-mix(-2.0,7.0,step(99.0,z)),y));
  base = mix(base,rubber,dark);
  base = mix(base,black,flank*panel(side,vec2(607.0,153.5),vec2(14.5,2.6),1.0));

  // The nose: a dark belt with the lamps in it, wrapped round to the wheels.
  float belt = max(nose,flank*paintBand(x,-10.0,82.0))*paintBand(y,95.0,128.5);
  base = mix(base,rubber,belt);
  float drive = paneEdge(end,vec2(85.0,109.5),vec2(133.5,127.0),1.5);
  base = mix(base,chrome,nose*fillShape(drive));
  base = mix(base,ivory*(0.78+0.3*slats(z/4.0,0.5)),nose*fillShape(drive+2.0));
  float turn = paintBand(y,109.0,126.5)*max(paintBand(x,-10.0,60.0)*paintBand(z,136.0,200.0),flank*paintBand(x,16.0,71.0));
  base = mix(base,amber*(0.85+0.22*slats(y/3.4,0.5)),turn);
  float intake = nose*max(panel(end,vec2(0.0,62.0),vec2(93.0,12.5),2.0),panel(end,vec2(115.0,64.0),vec2(15.0,12.0),2.0));
  base = mix(base,black,intake);
  float lids = paintBand(abs(paneEdge(vec2(z,x),vec2(82.0,47.0),vec2(142.0,97.0),3.0)),-1.0,0.8)*paintBand(y,138.0,172.0);
  base *= 1.0-0.6*lids;

  // The tail: a dark panel with the lamps, the plate between them.
  float panelEdge = paneEdge(end,vec2(-200.0,131.5),vec2(161.0,170.5),4.0);
  float board = paintBand(x,936.0,1010.0);
  base = mix(base,rubber,board*fillShape(panelEdge));
  float brake = paneEdge(end,vec2(57.0,137.5),vec2(132.5,167.0),1.5);
  base = mix(base,mix(red*1.05,red*0.45,slats((y-137.5)/7.4,0.12)),board*fillShape(brake+0.5));
  base = mix(base,ivory,board*panel(end,vec2(94.0,150.0),vec2(12.0,6.2),1.0));
  base = mix(base,amber,board*panel(end,vec2(146.5,152.2),vec2(11.6,14.6),1.5));
  float groove = paintBand(x,938.0,1010.0)*paintBand(y,114.6,121.6);
  base = mix(base,rubber,groove);
  float plateY = mix(66.0,156.0,step(500.0,x));
  float plate = max(paintBand(x,12.0,29.0)*panel(end,vec2(0.0,66.0),vec2(51.5,18.0),4.0),
                    paintBand(x,950.0,972.0)*panel(end,vec2(0.0,156.0),vec2(51.0,14.6),4.0));
  ${lineText('number', 'SUPRA', 'vec2(lateral*sign(500.0-x),y-plateY)', 15)}
  float rim = paintBand(abs(paneEdge(end,vec2(-48.0,plateY-mix(15.0,11.8,step(500.0,x))),vec2(48.0,plateY+mix(15.0,11.8,step(500.0,x))),3.0)),-1.0,0.7);
  base = mix(base,mix(ivory,black,max(rim,fillShape(number-1.5))),plate);

  float wells = fillShape(length(vec2(min(abs(x-192.0),abs(x-767.0)),y-62.0))-76.0)*paintBand(z,60.0,166.0);
  float under = max(paintBand(y,-50.0,45.0),wells);
  under = max(under,paintBand(x,840.0,1010.0)*paintBand(y,-50.0,58.5)*fillShape(z-160.0));
  float pipe = length(vec2(lateral+103.5,y-60.0));
  float outlet = paintBand(x,940.0,1010.0)*fillShape(pipe-13.0)*paintBand(y,48.0,70.0);
  base = mix(base,black,under);
  base = mix(base,chrome,outlet);
  paintMatte = 0.92*max(max(under*(1.0-outlet),intake),max(dark,max(belt*(1.0-turn)*(1.0-fillShape(drive)),groove)));
`);

export const scanLiveries = {
  'gaz-24-militia.glb': { color: '#f7b80d', paint: volga, decals: true },
  'gt40.glb': { color: '#dc1a0c', paint: gt40, decals: true },
  'lada-niva.glb': { color: '#7d9a45', paint: niva, decals: true },
  'supra-82.glb': { color: '#dc1412', paint: supra, decals: true },
};
