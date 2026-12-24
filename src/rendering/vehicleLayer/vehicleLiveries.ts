// Project onto the body in thousandths of car length. These masks use the
// same frame as the glass, including on the simplified traffic models.
export const liveryTools = /* glsl */ `
  uniform float uFarBody;
  float fillShape(float edge) {
    return clamp(0.5 - edge / max(fwidth(edge), 0.00001), 0.0, 1.0);
  }
  float panel(vec2 p, vec2 centre, vec2 halfSize, float radius) {
    return fillShape(paneEdge(p, centre - halfSize, centre + halfSize, radius));
  }
  float stroke(vec2 p, vec2 a, vec2 b, float radius) {
    vec2 d = b-a;
    return fillShape(length(p-a-d*clamp(dot(p-a,d)/dot(d,d),0.0,1.0))-radius);
  }
  // Fade repeating trim to its average colour once the pitch is subpixel.
  float slats(float p, float duty) {
    float width = max(fwidth(p), 0.001);
    float edge = abs(fract(p + 0.5) - 0.5) - 0.5 * duty;
    return mix(clamp(0.5 - edge / width, 0.0, 1.0), duty, smoothstep(0.4, 1.0, width));
  }
`;

export function livery(paint: string) {
  return /* glsl */ `{
    float x = 1000.0 * (0.5 - vBody.z);
    float y = 1000.0 * vBody.y;
    float z = 1000.0 * abs(vBody.x);
    vec2 side = vec2(x,y);
    vec2 end = vec2(z,y);
    vec2 deck = vec2(x,z);
    vec3 black = vec3(0.006,0.008,0.011);
    vec3 chrome = vec3(0.47,0.53,0.59);
    vec3 ivory = vec3(0.89,0.87,0.81);
    vec3 red = vec3(0.77,0.006,0.012);
    vec3 amber = vec3(1.0,0.28,0.012);
    vec3 base = uBodyColor;
    ${paint}
    base = mix(base, black, paintBand(y,-50.0,36.0));
    diffuseColor.rgb *= base;
  }`;
}

const diaboro = livery(/* glsl */ `
  float cockpit = paintBand(x,348.0+0.0014*z*z,794.0-0.002*z*z) * paintBand(y,183.0,350.0);
  float roof = cockpit * fillShape(z - 153.0 + 0.37*(y-182.0));
  float mirror = panel(side,vec2(418.0,212.0),vec2(21.0,20.0),4.0) * paintBand(z,149.0,240.0);
  base = mix(base, vec3(0.018,0.023,0.030), max(roof,mirror));
  float engine = paintBand(x,700.0,900.0-0.002*z*z) * paintBand(y,48.0,350.0) * paintBand(z,-10.0,127.0);
  float blower = paintBand(z,-1.0,42.0) * paintBand(y,210.0,320.0);
  vec3 block = mix(black,chrome,blower * (0.38+0.55*slats(x/12.0,0.68)));
  block = mix(block,black,panel(end,vec2(0.0,296.0),vec2(29.0,14.0),3.0));
  base = mix(base,block,engine);

  float hood = paintBand(x,85.0,357.0) * paintBand(y,102.0,220.0);
  base = mix(base,black,hood * fillShape(z-0.155*(x-90.0)));
  float nose = paintBand(x,0.0,103.0);
  float intake = panel(end,vec2(0.0,78.0),vec2(94.0,17.0),9.0);
  float fog = panel(end,vec2(147.0,79.0),vec2(17.0,12.0),7.0);
  base = mix(base,black,max(nose*intake,paintBand(y,-5.0,47.0)));
  base = mix(base,ivory,nose*fog);
  float lights = panel(deck,vec2(140.0,151.0),vec2(36.0,24.0),5.0) * paintBand(y,120.0,175.0);
  base = mix(base,black,lights);
  float seam = paintBand(z,179.0,245.0) * paintBand(y,116.0,121.0);
  float louvre = x - 0.105*(y-157.33);
  float vents = panel(vec2(louvre,y),vec2(928.5,157.33),vec2(27.0,22.0),0.7) * paintBand(z,199.0,245.0);
  base = mix(base,black,max(seam,vents*slats((louvre-907.5)/14.0,0.62)));
  float wells = length(vec2(min(abs(x-283.0),abs(x-795.0)),y-71.0));
  float inner = paintBand(z,87.0,184.0) * paintBand(y,30.0,154.0);
  base = mix(base,black,fillShape(wells-107.0)*inner);

  // Continue the single F40 panel and its lamp colours onto the distant body.
  float tail = paintBand(x,965.0,1010.0);
  float grille = panel(end,vec2(0.0,167.0),vec2(195.0,27.0),3.0);
  float weave = slats((z+y)/8.0,0.24) + slats((z-y)/8.0,0.24);
  base = mix(base,black * (0.46 + 2.4*weave),tail*grille);
  float lamp = length(vec2(min(abs(z-135.0),abs(z-171.0)),y-168.0));
  base = mix(base,mix(red,amber,step(153.0,z)),uFarBody*tail*fillShape(lamp-15.5));
  base = mix(base,chrome,tail*paintBand(y,119.0,123.0));
  float outlets = panel(end,vec2(107.0,54.0),vec2(62.0,22.0),10.0);
  base = mix(base,black,tail*outlets);
  float endplate = paintBand(x,909.0,995.0)*paintBand(z,145.0,173.0)*paintBand(y,232.0,300.0);
  base = mix(base,black,endplate);
`);

// Both 1950s bodies have an upright chrome grille, round headlamps,
// wraparound bumpers and a bright strip beneath the doors.
function chevyTrim(taxi: boolean) {
  return /* glsl */ `
    float flank = paintBand(z,126.0,210.0);
    float nose = paintBand(x,-10.0,85.0);
    float tail = paintBand(x,932.0,1010.0);
    float sill = panel(side,vec2(472.0,62.0),vec2(182.0,8.0),6.0)*flank;
    float bumpers = max(paintBand(x,-10.0,99.0)*paintBand(y,69.0,103.0),
                        paintBand(x,903.0,1010.0)*paintBand(y,68.0,116.0));
    base = mix(base,black,paintBand(y,-10.0,69.0));
    base = mix(base,chrome,max(sill,bumpers));
    float grille = panel(end,vec2(0.0,137.0),vec2(119.0,31.0),18.0);
    float bars = ${taxi ? 'max(slats(z/19.0,0.2),slats((y-122.6)/8.0,0.34))' : 'slats((y-137.0)/15.0,0.34)'};
    base = mix(base,mix(black,chrome,bars),nose*grille);
    float light = length(end-vec2(146.0,${taxi ? '187.0' : '181.0'}));
    base = mix(base,chrome,nose*fillShape(light-28.0));
    base = mix(base,ivory,nose*fillShape(light-21.0));
    float handle = panel(side,vec2(${taxi ? '497.0' : '495.0'},214.0),vec2(21.0,4.0),3.0)
                 + panel(side,vec2(${taxi ? '649.0' : '644.0'},214.0),vec2(20.0,4.0),3.0);
    float rim = paintBand(y,229.0,235.0)*paintBand(x,320.0,754.0);
    base = mix(base,chrome,flank*max(handle,rim));
    float wheelCavity = length(vec2(min(abs(x-178.0),abs(x-744.0)),y-75.0));
    base = mix(base,black,fillShape(wheelCavity-96.0)*paintBand(z,60.0,155.0));
  `;
}

const taxi = livery(/* glsl */ `
  ${chevyTrim(true)}
  // The raised V on the bonnet and the narrow ornament above it are bare chrome.
  float chevron = paintBand(z,-1.0,41.0)*paintBand(y-0.31*z,181.5,188.5)
                *paintBand(x-0.27*z,38.0,46.0);
  float crest = paintBand(z,-1.0,13.2)*paintBand(x,53.0,123.0)
              *paintBand(y,228.0+0.13*(x-54.0),250.0);
  base = mix(base,chrome,max(chevron,crest));
  float band = paintBand(x,53.0,960.0)*paintBand(y,186.0,202.0)*flank;
  float checks = slats(x/16.0,0.5);
  checks = mix(checks,1.0-checks,paintBand(y,194.0,203.0));
  base = mix(base,mix(black,ivory,checks),band);
  float fin = panel(side,vec2(762.0,144.0),vec2(160.0,3.0),2.0)*flank;
  base = mix(base,chrome,fin);
  float marker = panel(end,vec2(148.0,130.0),vec2(18.0,10.0),8.0);
  base = mix(base,amber,nose*marker);
  float brake = length(end-vec2(153.0,129.0));
  base = mix(base,chrome,tail*fillShape(brake-16.0));
  base = mix(base,red,tail*fillShape(brake-11.0));
  float signBox = paintBand(x,441.0,483.0)*paintBand(y,350.0,385.0);
  float roofChecks = slats(z/16.0,0.50);
  roofChecks = mix(roofChecks,1.0-roofChecks,paintBand(y,370.0,380.0));
  base = mix(base,black,signBox*paintBand(y,362.0,378.0)*roofChecks);

  // Lettering is oriented separately from the mirrored bodywork.
  vec2 p = vec2((x-429.0)*sign(vBody.x), y-142.0);
  float t = max(stroke(p,vec2(-42,13),vec2(-23,13),2.7),stroke(p,vec2(-32,13),vec2(-32,-13),2.7));
  float a = max(stroke(vec2(abs(p.x+9.0),p.y),vec2(0,13),vec2(9,-13),2.6),
                stroke(p,vec2(-15,-4),vec2(-3,-4),2.4));
  float xi = max(stroke(vec2(p.x,abs(p.y)),vec2(15,0),vec2(24,13),2.6),
                 stroke(vec2(p.x,abs(p.y)),vec2(15,0),vec2(6,13),2.6));
  float letters = max(max(t,a),max(xi,stroke(p,vec2(35,-13),vec2(35,13),2.9)));
  float underline = panel(p,vec2(-2.0,-23.0),vec2(42.0,2.0),1.0);
  base = mix(base,black,flank*max(letters,underline));
`);

const fleetline = livery(/* glsl */ `
  float doors = panel(side,vec2(493.0,151.0),vec2(176.0,84.0),9.0);
  float fender = length(vec2((x-717.0)*0.78,y-115.0));
  base = mix(base,ivory,doors*paintBand(z,123.0,190.0)*paintBand(fender,101.0,550.0));
  ${chevyTrim(false)}
  float spear = panel(side,vec2(230.0,166.0),vec2(132.0,2.8),2.0)
              + panel(side,vec2(773.0,134.0),vec2(184.0,3.6),2.0);
  base = mix(base,chrome,flank*spear*paintBand(x,90.0,917.0));
  float marker = panel(end,vec2(122.0,112.0),vec2(24.0,8.0),4.0);
  base = mix(base,amber,nose*marker);
  base = mix(base,red,tail*marker);
  float beacon = paintBand(x,386.0,502.0)*paintBand(y,361.0,430.0);
  base = mix(base,chrome,beacon);
  base = mix(base,red,beacon*paintBand(y,389.0,430.0)*paintBand(x,441.0,510.0));
  float divider = paintBand(x,298.0,366.0)*paintBand(z,-5.0,2.0)*paintBand(y,219.0,323.0);
  base = mix(base,chrome,divider);
  float rearPane = paneEdge(vec2(x+0.0016*z*z,z), vec2(768.0,-102.0), vec2(843.0,102.0), 24.0);
  float back = paintBand(y,240.0,350.0);
  base = mix(base,chrome,back*fillShape(rearPane-2.8));
  base = mix(base,uGlassTint,back*fillShape(rearPane));

  // Enamel shield and five-point star, centred under the arched wordmark.
  vec2 p = vec2((x-423.0)*sign(vBody.x),y-146.0);
  float shield = max(abs(p.x)-24.0, max(p.y-23.0,-p.y-26.0+0.021*p.x*p.x));
  base = mix(base,chrome,flank*fillShape(shield-2.0));
  base = mix(base,black,flank*fillShape(shield));
  float angle = mod(atan(p.x,p.y+0.001)+0.628319,1.256637)-0.628319;
  float star = fillShape(length(p)*cos(1.13-abs(angle))-7.0);
  base = mix(base,ivory,flank*star);

  p.y -= 46.0-0.003*p.x*p.x;
  float letterP = max(stroke(p,vec2(-49,-8),vec2(-49,8),2.0),
                      fillShape(abs(length(p-vec2(-44.5,4.0))-4.6)-1.9));
  float letterO = fillShape(abs(length((p-vec2(-26,0))*vec2(1.22,1.0))-8.0)-2.0);
  float letterL = max(stroke(p,vec2(-12,8),vec2(-12,-8),1.9),stroke(p,vec2(-12,-8),vec2(-3,-8),1.9));
  float letterI = stroke(p,vec2(4,8),vec2(4,-8),2.0);
  float letterC = fillShape(abs(length(p-vec2(20,0))-8.0)-1.9)*fillShape(p.x-25.0);
  float letterE = max(stroke(p,vec2(34,8),vec2(34,-8),1.9),
                      stroke(vec2(p.x,abs(p.y)),vec2(34,8),vec2(46,8),1.9));
  letterE = max(letterE,stroke(p,vec2(34,0),vec2(44,0),1.8));
  float letters = max(max(letterP,letterO),max(max(letterL,letterI),max(letterC,letterE)));
  base = mix(base,black,flank*letters);
`);

export const liveries = {
  'ferrari-diaboro.glb': { color: '#ce1025', paint: diaboro },
  'chevy-taxi.glb': { color: '#eda60d', paint: taxi },
  'fleetline-police.glb': { color: '#14171d', paint: fleetline },
};
