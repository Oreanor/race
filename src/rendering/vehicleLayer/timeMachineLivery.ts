import { livery } from './vehicleLiveries.ts';

// The VAZ-2108 time machine: bare steel all over, black where a 2108 has rubber, plastic and
// openings. Places are those the body was measured in (scripts/car-parts/timeMachineBody.mjs):
// p.x from the scan's nose back, p.y up from the body's lowest point, p.z out from the middle.
// What is fitted to the car (wires, vents, lamps, grille bars) carries its own colours in the file.
const paint = livery(/* glsl */ `
  vec3 p = vec3(5.14 + 0.93468*x, 0.93468*y - 27.3, 0.93468*z);
  vec2 flat2 = p.xy, face = p.zy;
  vec3 dark = vec3(0.011,0.013,0.016);
  vec3 seam = base*0.16;
  float nose = paintBand(p.x,-10.0,80.0);
  float tail = paintBand(p.x,880.0,1010.0);
  float flank = paintBand(p.z,150.0,260.0);

  // shut lines: the door, the bonnet, the tailgate
  float door = flank*paintBand(p.y,38.0,166.0)*max(paintBand(p.x,343.0,344.8),paintBand(p.x,613.0,614.8));
  float lid = paintBand(p.y,140.0,178.0)*max(paintBand(p.x,84.0,322.0)*paintBand(p.z,164.0,165.8),paintBand(p.x,82.4,84.2)*paintBand(p.z,-1.0,165.0));
  float gate = tail*paintBand(p.y,166.8,168.4)*paintBand(p.z,-1.0,152.0);
  base = mix(base,seam,max(max(door,lid),gate));

  // the rubbing strip with its red line, and the groove of the sill the pipes lie in
  float strip = flank*paintBand(p.x,303.0,656.0);
  base = mix(base,dark,strip*paintBand(p.y,70.0,80.5));
  base = mix(base,red,strip*paintBand(p.y,77.0,79.6));
  base = mix(base,dark,strip*paintBand(p.y,16.5,37.0));

  // A thin rubber round the windscreen and the door's glass, and a black pillar
  // behind it, as on a real 2108. Outlines are the panes' own (scripts/car-parts/windows.ts), so
  // the paint meets the glass; only what lies on the glass's surface is painted, not the roof.
  // the screen's half width by height, and how far a point is out of the door's glass, its outline
  // front edge up and rear edge down
  const float screenRows[16] = float[16](178.2,170.0, 186.0,171.0, 203.0,164.4, 220.1,154.2, 233.6,145.4, 245.6,136.1, 253.4,128.0, 257.0,120.8);
  float screenWidth = 170.0;
  for (int i = 1; i < 8; i++) {
    float y0 = screenRows[2*i-2], y1 = screenRows[2*i];
    if (p.y > y0) screenWidth = mix(screenRows[2*i-1],screenRows[2*i+1],clamp((p.y-y0)/(y1-y0),0.0,1.0));
  }
  const vec2 glass[14] = vec2[14](vec2(404.1,165.6),vec2(404.1,168.8),vec2(406.2,191.9),vec2(429.4,208.8),vec2(456.7,224.6),
    vec2(480.9,239.3),vec2(491.5,243.5),vec2(609.3,243.5),vec2(610.4,239.3),vec2(610.4,224.6),vec2(609.3,208.8),
    vec2(608.3,191.9),vec2(606.2,168.8),vec2(606.2,165.6));
  float glassDistance = dot(flat2-glass[0],flat2-glass[0]), glassSign = 1.0;
  for (int i = 0, j = 13; i < 14; j = i, i++) {
    vec2 e = glass[j]-glass[i], w = flat2-glass[i];
    vec2 b = w-e*clamp(dot(w,e)/dot(e,e),0.0,1.0);
    glassDistance = min(glassDistance,dot(b,b));
    bvec3 c = bvec3(flat2.y >= glass[i].y, flat2.y < glass[j].y, e.x*w.y > e.y*w.x);
    if (all(c) || all(not(c))) glassSign = -glassSign;
  }
  float doorGlass = glassSign*sqrt(glassDistance);
  float screenOut = max(abs(p.z)-screenWidth,max(p.y-257.0,178.2-p.y));
  float plane = p.x-(-7.2+1.8566*p.y+0.000724*p.z*p.z);
  // The roof is steel up to the glass: no rubber over the screen's top or the door glass's, where
  // the body only turns into the roof and a band would crawl over it.
  float underRoof = 1.0-paintBand(p.y,256.5,400.0);
  base = mix(base,dark,underRoof*paintBand(screenOut,-1.5,3.0)*paintBand(plane,-6.0,6.0));
  float cabin = paintBand(p.z,112.0,200.0)*(1.0-paintBand(p.y,243.0,400.0));
  base = mix(base,dark,cabin*paintBand(doorGlass,-1.0,3.0));
  float pillarTop = 243.5-0.034*(p.x-609.0);
  base = mix(base,dark,cabin*paintBand(p.x,606.0,686.0)*paintBand(p.y,165.6,pillarTop));

  // the vents in the rear quarters and the open back between the pillars
  float pillar = 240.5-0.2634*(p.x-686.0);
  base = mix(base,dark,paintBand(p.x,684.0,879.0)*paintBand(p.y,170.0,pillar+1.0)*paintBand(p.z,112.0,180.0));
  base = mix(base,dark,paintBand(p.x,672.0,911.0)*paintBand(p.y,176.0,pillar+9.0)*paintBand(p.z,-1.0,123.0)*(1.0-paintBand(p.x,905.0,1010.0)));

  // under the wheel arches
  vec2 arch = vec2(min(abs(p.x-204.5)/96.0,abs(p.x-745.0)/91.0),max(p.y-45.0,0.0)/79.0);
  base = mix(base,dark,fillShape(90.0*(length(arch)-1.0)));
  base = mix(base,dark,fillShape(90.0*(length(arch)-1.13))*paintBand(p.z,-1.0,176.0)*paintBand(p.y,-40.0,136.0));

  // the front: the grille's and the lamps' openings, amber corners, black between the bumper's rails
  base = mix(base,dark,nose*paintBand(p.z,-1.0,158.5)*paintBand(p.y,89.0,140.5)*paintBand(p.x,25.0,80.0));
  base = mix(base,dark,nose*paintBand(p.z,158.5,188.0)*paintBand(p.y,98.5,140.0)*paintBand(p.x,38.0,79.0));
  base = mix(base,amber,nose*paintBand(p.z,161.0,188.0)*paintBand(p.y,101.5,137.0)*paintBand(p.x,38.0,76.0));
  base = mix(base,dark,nose*paintBand(p.y,70.0,86.8)*paintBand(p.x,-10.0,84.0));
  base = mix(base,dark,nose*paintBand(p.y,25.5,60.8)*paintBand(p.x,14.0,62.0)*paintBand(p.z,-1.0,182.0));
  base = mix(base,dark,flank*panel(flat2,vec2(360,128),vec2(10,6),2.0));
  base = mix(base,amber,flank*panel(flat2,vec2(360,128),vec2(8.4,4.4),1.5));

  // the tail: lamps in the corners, red over amber over white, and a black bumper
  float lamps = paintBand(p.x,898.0,1010.0);
  base = mix(base,dark,lamps*panel(face,vec2(150,131),vec2(29,21),3.0));
  vec3 lens = p.y > 130.0 ? red : p.z > 150.0 ? amber : ivory;
  base = mix(base,lens,lamps*max(panel(face,vec2(163,131),vec2(11.5,18),2.0),panel(face,vec2(136,131),vec2(12.5,18),2.0)));
  base = mix(base,dark,lamps*paintBand(p.y,129.2,130.8)*paintBand(p.z,122.0,178.0));
  base = mix(base,dark,tail*paintBand(p.y,-40.0,104.5));
  base = mix(base,black,paintBand(p.x,366.0,406.0)*paintBand(p.z,186.0,260.0)*paintBand(p.y,158.0,198.0));
`);

export const timeMachineLivery = { 'vaz2108.glb': { color: '#a3a9af', paint } };
