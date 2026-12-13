import * as THREE from 'three';
import { glassTint, paintedWindows, windowMask } from './carGlass.ts';

// Sampled atlas hue and the clean enamel colour are independent. Keep the same
// profile on both LODs. Neutral cars and intricate liveries retain their atlas.
const finishes: Record<string, [string, string]> = {
  'car.glb': ['#cc1024', '#ce1025'],
  'gt40.glb': ['#0969db', '#126dd2'],
  'ford-32-tudor.glb': ['#071952', '#10235b'],
  'chevy-taxi.glb': ['#e99b06', '#eda60d'],
  'gaz-24-militia.glb': ['#f9b705', '#f7b80d'],
  'family-car.glb': ['#ed4783', '#ef5089'],
  'ferrari-f40.glb': ['#da0806', '#df0d08'],
  'laferrari.glb': ['#b5171c', '#ba121b'],
  'lada-niva.glb': ['#d4080a', '#d41511'],
};

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
export type BodyPaint = { key: string; procedural?: boolean; matte?: boolean; compile(shader: Shader): string };

// Work in approximate display RGB for hue matching. Subtracting the grey
// component lets a washed-out reflection still match the surrounding panel.
const enamel = /* glsl */ `
  vec3 sampleRGB = sqrt(max(paintTexel.rgb, vec3(0.0)));
  float peak = max(max(sampleRGB.r, sampleRGB.g), sampleRGB.b);
  float grey = min(min(sampleRGB.r, sampleRGB.g), sampleRGB.b);
  float chroma = peak - grey;
  vec3 hue = (sampleRGB - grey) / max(chroma, 0.001);
  float matchHue = 1.0 - smoothstep(0.18, 0.44, length(hue - uBodyHue));
  float coverage = matchHue * smoothstep(0.055, 0.16, chroma)
                 * smoothstep(0.20, 0.44, chroma / max(peak, 0.001))
                 * smoothstep(0.32, 0.66, peak / uBodyPeak);
  paintTexel.rgb = mix(paintTexel.rgb, uBodyColor, coverage);
`;

// Coverage of a band over the projected pixel, including subpixel stripes.
const bands = /* glsl */ `
  varying vec3 vBody;
  float paintBand(float p, float lo, float hi) {
    float w = max(fwidth(p), 0.00001);
    return clamp((min(p + 0.5*w, hi) - max(p - 0.5*w, lo)) / w, 0.0, 1.0);
  }
`;

// Coordinates in fractions of vehicle length, from the nose, floor and centreline.
// Cover the old print within the panel, then draw both sides from the same lines.
const gtStripes = /* glsl */ `
  float along = 0.5 - vBody.z;
  float height = vBody.y;
  float across = abs(vBody.x);
  vec3 ivory = vec3(0.82, 0.87, 0.90);
    // Narrow the mask between the rear vents, keeping the grille slats intact.
    float vent = paintBand(along, 0.785, 0.892);
    float deck = paintBand(along, 0.447, 1.01) * paintBand(height, 0.113, 0.30)
               * paintBand(across, -1.0, mix(0.038, 0.019, vent));
    float stripe = paintBand(across, 0.007, 0.029);
    float line = paintBand(height, 0.131, 0.139) + paintBand(height, 0.070, 0.078);
    float badge = length(vec2(along, height) - vec2(0.476, 0.100));
    float panel = (paintBand(height, 0.124, 0.147) * paintBand(along, 0.339, 0.647)
                 + paintBand(height, 0.062, 0.086) * paintBand(along, 0.339, 0.705))
                * smoothstep(0.063, 0.066, badge);
  float sidePanel = paintBand(across, 0.165, 0.23);
  paintTexel.rgb = mix(paintTexel.rgb, mix(uBodyColor, ivory, stripe),
                       deck * paintBand(across, -1.0, 0.049));
  paintTexel.rgb = mix(paintTexel.rgb, mix(uBodyColor, ivory, line), panel * sidePanel);
`;

// Signed distances in fractions of the car length. Use the same contour for
// the glass and its moulding, even when the mesh has an open side window.
const windowTrim = /* glsl */ `
  float spanEdge(float p, float lo, float hi) {
    return max(lo - p, p - hi);
  }
  vec3 trimWindow(vec3 paint, float edge, float width, vec3 trim, vec3 pane) {
    float fill = paintBand(edge, -1.0, -width);
    float rim = paintBand(edge, -width, width);
    return paint * (1.0 - fill - rim) + pane * fill + trim * rim;
  }
`;

function installFrame(shader: Shader, frame: THREE.Matrix4) {
  shader.uniforms.uBodyFrame = { value: frame };
  shader.vertexShader = 'uniform mat4 uBodyFrame; varying vec3 vBody;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\nvBody = (uBodyFrame * vec4(position, 1.0)).xyz;',
  );
  shader.fragmentShader = bands + shader.fragmentShader;
}

function installEnamel(shader: Shader, [sample, color]: [string, string]) {
  const hue = new THREE.Vector3().fromArray(new THREE.Color(sample).toArray());
  hue.set(Math.sqrt(hue.x), Math.sqrt(hue.y), Math.sqrt(hue.z));
  const peak = Math.max(hue.x, hue.y, hue.z);
  const grey = Math.min(hue.x, hue.y, hue.z);
  hue.addScalar(-grey).divideScalar(peak - grey);
  shader.uniforms.uBodyHue = { value: hue };
  shader.uniforms.uBodyPeak = { value: peak };
  shader.uniforms.uBodyColor = { value: new THREE.Color(color) };
  shader.fragmentShader = 'uniform vec3 uBodyHue, uBodyColor; uniform float uBodyPeak;\n' + shader.fragmentShader;
}

export function bodyPaint(file: string, placement: THREE.Matrix4, length: number): BodyPaint | undefined {
  const scheme = schemes[file];
  if (scheme) {
    const frame = placement.clone().multiplyScalar(1 / length);
    return {
      key: file,
      procedural: true,
      compile(shader) {
        shader.fragmentShader = 'uniform vec3 uBodyColor, uGlassTint;\n' + windowTrim + shader.fragmentShader;
        installFrame(shader, frame);
        shader.uniforms.uGlassTint = { value: glassTint };
        shader.uniforms.uBodyColor = { value: new THREE.Color(scheme.color) };
        return scheme.paint;
      },
    };
  }
  const finish = finishes[file];
  if (file === 'lada-niva.glb' || file === 'cadillac-ambulance.glb') {
    const frame = placement.clone().multiplyScalar(1 / length);
    return {
      key: file,
      compile(shader) {
        if (finish) installEnamel(shader, finish);
        installFrame(shader, frame);
        shader.uniforms.uGlassTint = { value: glassTint };
        shader.vertexShader = 'varying mat3 vGlassBasis;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>', '#include <begin_vertex>\nvGlassBasis = normalMatrix;',
        );
        shader.fragmentShader = 'varying mat3 vGlassBasis; uniform vec3 uGlassTint;\n' +
          paneEdges + shader.fragmentShader.replace('#include <normal_fragment_maps>', `
            #include <normal_fragment_maps>
            normal = normalize(mix(normal, normalize(vGlassBasis * paneNormal), paneFill));`);
        return (finish ? enamel : '') + measuredGlass(file === 'lada-niva.glb');
      },
    };
  }
  const windows = paintedWindows(file);
  if (!finish && !windows) return;
  const gt40 = file === 'gt40.glb';
  const f40 = file === 'ferrari-f40.glb';
  const frame = gt40 || windows ? placement.clone().multiplyScalar(1 / length) : null;
  return {
    key: gt40 || f40 ? file : (finish ? 'enamel' : '') + (windows ? '|windows' : ''),
    matte: f40,
    compile(shader) {
      if (finish) installEnamel(shader, finish);
      if (!frame) return enamel;
      installFrame(shader, frame);
      if (gt40) return enamel + gtStripes;
      Object.assign(shader.uniforms, windows, { uGlassTint: { value: glassTint } });
      shader.fragmentShader = 'uniform vec3 uGlassTint;\n' + windowMask + shader.fragmentShader;
      return (finish ? enamel : '') + `
        float glazing = carWindow(vBody);
        paintTexel.rgb = mix(paintTexel.rgb, uGlassTint, glazing);
        paintTexel.a = mix(paintTexel.a, 1.0, glazing);` + (f40 ? f40EngineGlass + f40Trim : '');
    },
  };
}

// The F40 engine cover flares towards the tail. Mirror the five vents
// across the central rib and put a single wider opening below it.
const f40EngineGlass = /* glsl */ `{
  float x = 0.5 - vBody.z;
  float z = abs(vBody.x);
  float t = clamp((x - 0.620) / 0.269, 0.0, 1.0);
  float radius = mix(0.030, 0.060, t);
  vec2 d = vec2(abs(x - 0.7545) - 0.1345, z - mix(0.105, 0.147, t));
  float edge = length(max(d + radius, 0.0)) - radius;
  float cover = paintBand(edge, -1.0, 0.0) * paintBand(vBody.y, 0.166, 0.28);
  float slots = 0.0;
  float lips = 0.0;
  for (int i = 0; i < 5; ++i) {
    float row = x - (0.653 + 0.039 * float(i));
    slots += paintBand(row, -0.006, 0.008);
    lips += paintBand(row, -0.011, -0.006);
  }
  float sides = paintBand(z, 0.010, 0.087 + 0.020*t);
  float bottom = paintBand(z, -1.0, 0.045);
  slots = slots * sides + bottom * paintBand(x, 0.846, 0.864);
  lips = lips * sides + bottom * paintBand(x, 0.841, 0.846);
  vec3 pane = uGlassTint * (0.88 - 0.38*t + 0.68*lips);
  vec3 rubber = vec3(0.003, 0.005, 0.008);
  pane = mix(rubber, pane, paintBand(edge, -1.0, -0.006) * (1.0 - slots));
  paintTexel = mix(paintTexel, vec4(pane, 1.0 - 0.5*slots), cover);
}`;

// The belt line rises towards the rear wheel. Keep the two panes above it.
const f40Trim = /* glsl */ `{
  float x = 0.5 - vBody.z;
  float y = vBody.y;
  float z = abs(vBody.x);
  float sill = 0.175 + 0.055*(x-0.37);
  float side = paintBand(y, sill, 0.243) * paintBand(z, 0.121, 0.176);
  float door = paintBand(x, max(0.373, 0.373 + 1.73*(y-0.19)), 0.572 + 0.39*(y-0.18));
  float quarter = paintBand(x, 0.588 + 0.39*(y-0.18), min(0.701,0.701-2.52*(y-0.205)));
  paintTexel.rgb = mix(paintTexel.rgb, uGlassTint, side * (door + quarter));

  // Recessed mesh, two pairs of round lamps and the centre exhaust outlets.
  float rear = paintBand(x, 0.958, 1.02);
  vec2 panel = vec2(z-0.176, abs(y-0.155)-0.025);
  float grille = rear * paintBand(length(max(panel,0.0)), -1.0, 0.006);
  vec2 cell = vec2(z,y)*225.0;
  float mesh = (1.0-smoothstep(0.25,0.8,max(fwidth(cell.x),fwidth(cell.y))))
             * sin(cell.x*6.28318)*sin(cell.y*6.28318);
  vec3 trim = vec3(0.008,0.009,0.012) * (1.0 + 0.44*mesh);
  float plate = paintBand(z,-1.0,0.058)*paintBand(y,0.140,0.170);
  trim = mix(trim,vec3(0.016,0.017,0.026),plate);
  float lens = length(vec2(min(abs(z-0.120),abs(z-0.154)), y-0.157));
  vec3 lamp = mix(vec3(0.72,0.018,0.007),vec3(1.0,0.34,0.021),step(0.137,z));
  lamp *= 1.0 - 0.46*smoothstep(0.009,0.016,lens);
  lamp = mix(lamp,vec3(1.0,0.72,0.43),paintBand(lens,-1.0,0.005)*0.46);
  float lights = paintBand(lens,-1.0,0.015);
  paintTexel = mix(paintTexel,vec4(mix(trim,lamp,lights),0.50+0.20*lights),grille);
  float split = rear*paintBand(y,0.113,0.118);
  float recess = rear*paintBand(length(vec2(max(0.0,z-0.023),y-0.083)),-1.0,0.015);
  float pipe = length(vec2(min(z,abs(z-0.022)),y-0.083));
  vec3 steel = mix(vec3(0.004),vec3(0.29,0.30,0.32),paintBand(pipe,0.007,0.009));
  paintTexel = mix(paintTexel,vec4(steel,0.5),max(split,recess));
  float marker = rear*paintBand(z,0.145,0.176)*paintBand(y,0.082,0.095);
  paintTexel = mix(paintTexel,vec4(0.40,0.016,0.004,0.65),marker);
}`;

// These two meshes have one material each. Paint in vehicle space, including
// the glazing and trim, so no UV island or old decal can show through.
function mustangPaint(classic: boolean) {
  return /* glsl */ `{
    float x = 0.5 - vBody.z;
    float y = vBody.y;
    float z = abs(vBody.x);
    vec3 ivory = vec3(0.82, 0.87, 0.90);
    vec3 black = vec3(0.008, 0.011, 0.017);
    vec3 chrome = vec3(0.48, 0.55, 0.62);
    vec3 glass = uGlassTint;
    vec3 red = vec3(0.72, 0.009, 0.009);
    float flank = paintBand(z, 0.165, 0.24);
    float bow = z*z;
    vec3 base = uBodyColor;
    ${classic ? classicPaint : modernPaint}
    // The distant mesh still includes its wheels. On the near mesh the separate
    // wheels cover these dark wheel wells and have their own rims and tyres.
    float axle = min(abs(x - ${classic ? '0.178' : '0.207'}), abs(x - ${classic ? '0.778' : '0.762'}));
    float wheel = length(vec2(axle, y - 0.077));
    float wheelWell = paintBand(z, 0.125, 0.23) * paintBand(wheel, -1.0, 0.079);
    base = mix(base, mix(black, chrome, paintBand(wheel, -1.0, 0.046)), wheelWell);
    float inside = paintBand(x, 0.34, 0.80) * paintBand(z, -1.0, 0.146)
                 * paintBand(y, 0.0, 0.185);
    float floorMask = paintBand(y, -0.02, 0.045);
    base = mix(base, black, max(inside, floorMask * (1.0 - wheelWell)));
    diffuseColor.rgb *= base;
  }`;
}

const classicPaint = /* glsl */ `
  float stripe = paintBand(z, -1.0, 0.036) + paintBand(z, 0.039, 0.045);
  float deck = paintBand(y, 0.151, 0.32) * paintBand(x, 0.014, 0.995);
  float end = x + 0.39 * (0.141 - y);
  float upper = paintBand(y, 0.137, 0.144) * paintBand(x, 0.232, 0.686);
  float lower = paintBand(y, 0.080, 0.085) * paintBand(x, 0.287, 0.663);
  float tip = paintBand(end, 0.679, 0.686) * paintBand(y, 0.080, 0.144);
  base = mix(base, ivory, max(stripe * deck, flank * max(max(upper, lower), tip)));

  float frontGlass = spanEdge(x - 1.18*bow, 0.342, 0.438);
  float rearGlass = spanEdge(x + 0.72*bow, 0.702, 0.881);
  float pane = max(min(frontGlass, rearGlass), max(z + 0.27*(y-0.20) - 0.149, 0.184-y));
  base = trimWindow(base, pane, 0.0028, chrome, glass);
  float side = max(spanEdge(y, 0.178 + 0.02*(x-0.39), 0.251 - 0.54*(x-0.54)*(x-0.54)),
                   max((0.388 + 1.22*(y-0.18) - x)*0.65, x - 0.12*(y-0.18) - 0.638));
  base = trimWindow(base, max(side, 0.139-z), 0.005, chrome, glass);
  base = mix(base, chrome, flank * paintBand(x, 0.579, 0.612) * paintBand(y, 0.170, 0.176));

  float nose = paintBand(x, -0.1, 0.071);
  float tail = paintBand(x, 0.947, 1.1);
  float grille = paintBand(z, -1.0, 0.113) * paintBand(y, 0.109, 0.154);
  float lamp = length(vec2(z - 0.153, y - 0.133));
  base = mix(base, black, nose * max(grille, paintBand(lamp, -1.0, 0.024)));
  base = mix(base, ivory, nose * paintBand(lamp, -1.0, 0.018));
  base = mix(base, chrome, max(nose, tail) * paintBand(y, 0.093, 0.107));
  float rear = tail * paintBand(z, 0.071, 0.173) * paintBand(y, 0.141, 0.167);
  base = mix(base, black, rear);
  float bars = paintBand(z, 0.075, 0.103) + paintBand(z, 0.108, 0.136) + paintBand(z, 0.141, 0.169);
  base = mix(base, red, rear * bars * paintBand(y, 0.144, 0.164));
`;

const modernPaint = /* glsl */ `
  float hood = paintBand(x, -0.05, 0.307) * paintBand(y, 0.143, 0.235);
  float stripe = paintBand(z, 0.008, 0.040);
  float sideLine = paintBand(y, 0.119, 0.135) * paintBand(x, 0.285, 0.675);
  base = mix(base, ivory, max(hood * stripe, flank * sideLine));

  float frontGlass = spanEdge(x - 1.55*bow, 0.307, 0.466);
  float rearGlass = spanEdge(x + 1.2*bow, 0.683, 0.871);
  float pane = max(min(frontGlass, rearGlass), max(z + 0.32*(y-0.19) - 0.147, 0.182-y));
  base = trimWindow(base, pane, 0.0038, black, glass);
  float side = max(spanEdge(y, 0.178 + 0.019*(x-0.40), 0.241 - 0.88*(x-0.55)*(x-0.55)),
                   max((0.39 + 1.93*(y-0.18) - x)*0.5, (x + 1.4*(y-0.19) - 0.752)*0.6));
  vec3 quarter = mix(glass, black, paintBand(x - 0.32*(y-0.19), 0.624, 0.638));
  base = trimWindow(base, max(side, 0.125-z), 0.005, black, quarter);
  base = mix(base, black, flank * paintBand(x, 0.566, 0.618) * paintBand(y, 0.157, 0.164));

  float nose = paintBand(x, -0.1, 0.083);
  float tail = paintBand(x, 0.907, 1.1);
  float grille = paintBand(z - 0.39*(y-0.11), -1.0, 0.114) * paintBand(y, 0.055, 0.139);
  base = mix(base, black, nose * grille);
  float lamp = paintBand(z, 0.119, 0.174) * paintBand(y - 0.13*(z-0.12), 0.119, 0.136);
  base = mix(base, ivory, lamp * paintBand(x, -0.1, 0.126));
  // A narrow black panel joins the lights. Leave the recessed number plate
  // surround and bumper in body colour down to the lower diffuser.
  float slant = z + 0.23*(y-0.15);
  float panel = tail * paintBand(slant, -1.0, 0.166) * paintBand(y, 0.132, 0.171);
  base = mix(base, black, panel);
  float bars = paintBand(slant, 0.098, 0.113) + paintBand(slant, 0.120, 0.135)
             + paintBand(slant, 0.142, 0.157);
  base = mix(base, red, panel * bars * paintBand(y, 0.137, 0.166));
  float badge = length(vec2(z, y-0.151));
  base = mix(base, chrome, panel * paintBand(badge, 0.012, 0.015));
  float plate = tail * paintBand(z, -1.0, 0.051) * paintBand(y, 0.096, 0.119);
  base = mix(base, vec3(1.0,0.54,0.024), plate);
  float diffuser = tail * paintBand(y, -0.02, 0.061 + 0.011*(1.0-smoothstep(0.076,0.13,z)));
  base = mix(base, black, diffuser);
  base = mix(base, red, tail * paintBand(z, 0.112, 0.154) * paintBand(y, 0.071, 0.076));
  // Wing, end plates and uprights above the boot lid.
  float spoiler = paintBand(x, 0.895, 1.02) * paintBand(y, 0.194, 0.30);
  base = mix(base, black, spoiler);
`;

// VW Beetle. Only the hood stripe uses the signed lateral coordinate.
// The remaining panels and lamps are mirrored about the centreline.
const beetlePaint = /* glsl */ `{
  float x = 0.5 - vBody.z;
  float y = vBody.y;
  float z = abs(vBody.x);
  vec3 black = vec3(0.008, 0.009, 0.012);
  vec3 red = vec3(0.76, 0.009, 0.008);
  vec3 glass = uGlassTint;
  vec3 chrome = vec3(0.53, 0.58, 0.64);
  vec3 base = uBodyColor;

  // Rounded front wings widen from the nose towards the A-pillars.
  // Follow the crease beside the bonnet in front elevation. A length-only
  // cutoff cuts through the crown of the bonnet where it curves down.
  float frontEdge = 0.068 + 0.46*(y-0.10);
  float rearEdge = 0.136 - 0.098*smoothstep(0.70, 1.0, x);
  // Follow the arch all the way down to the sill, stretching the outer
  // halves of the ellipses over the headlamp and tail lamp housings.
  float frontArc = length(vec2(max(x-0.18, 0.46*(0.18-x)), y-0.09));
  float rearArc = length(vec2(max(0.784-x, 0.44*(x-0.784)), y-0.09));
  float frontWing = paintBand(frontArc, -1.0, 0.147) * paintBand(z-frontEdge, 0.0, 0.3);
  float rearWing = paintBand(rearArc, -1.0, 0.154) * paintBand(z-rearEdge, 0.0, 0.3);
  float wings = max(frontWing, rearWing);
  float sill = paintBand(y, -0.1, 0.100) * paintBand(x, 0.14, 1.05);
  float roofEdge = 0.142 - 0.085*smoothstep(0.73, 1.0, x);
  float roof = paintBand(x - 0.65*z*z, 0.388, 1.05) * paintBand(z-roofEdge, -1.0, 0.0)
             * paintBand(y, 0.10, 0.45);
  float sideStripe = paintBand(y, 0.1, 0.144) * paintBand(x, 0.304, 0.648) * paintBand(z, 0.135, 0.28);
  float hoodStripe = paintBand(vBody.x, 0.008, 0.071) * paintBand(x, 0.0, 0.341);
  base = mix(base, red, max(sideStripe, hoodStripe));
  base = mix(base, black, max(max(wings, sill), roof));

  // Curved panes and a narrow gold pillar between the two side windows.
  // Follow the recessed screen in front elevation. The upper corners turn
  // into the roof in a much wider arc than the two corners by the bonnet.
  float sillY = 0.305 - 0.55*z*z;
  float crownY = 0.369 - 0.34*z*z;
  float sideEdge = z - 0.140 + 0.24*(y-0.30);
  float radius = mix(0.008, 0.035, smoothstep(0.301, 0.332, y));
  vec2 corner = vec2(sideEdge, spanEdge(y, sillY, crownY)) + radius;
  float windscreen = length(max(corner, 0.0)) + min(max(corner.x, corner.y), 0.0) - radius;
  windscreen = max(windscreen, spanEdge(x, 0.30, 0.396));
  vec2 frontPane = abs(vec2((x-0.46)/0.086, (y-0.312)/0.042));
  vec2 rearPane = abs(vec2((x-0.655)/0.073, (y-0.309)/0.037));
  float door = max((dot(frontPane*frontPane, frontPane*frontPane)-1.0)*0.014,
                   0.365-x+0.62*(y-0.27));
  float quarter = max((dot(rearPane*rearPane, rearPane*rearPane)-1.0)*0.013,
                      (x+1.1*(y-0.30)-0.72)*0.7);
  float sideGlass = max(min(door, quarter), 0.14-z);
  float back = length(vec2((x-0.797)/0.035, z/0.091));
  float rearGlass = max((back-1.0)*0.046, 0.25-y);
  base = trimWindow(base, min(min(windscreen, sideGlass), rearGlass), 0.0028, chrome, glass);
  float handle = paintBand(x, 0.514, 0.553) * paintBand(y, 0.226, 0.233) * paintBand(z, 0.175, 0.24);
  base = mix(base, chrome, handle);

  float nose = paintBand(x, -0.05, 0.10);
  float tail = paintBand(x, 0.88, 1.05);
  float headlight = length(vec2(z-0.14, y-0.163));
  base = mix(base, chrome, nose * paintBand(headlight, -1.0, 0.039));
  base = mix(base, vec3(0.97,0.94,0.82), nose * paintBand(headlight, -1.0, 0.029));
  float taillight = length(vec2(z-0.144, y-0.177));
  base = mix(base, chrome, tail * paintBand(taillight, -1.0, 0.023));
  base = mix(base, red, tail * paintBand(taillight, -1.0, 0.018));
  float bumper = paintBand(x, -0.02, 0.058) * paintBand(y, 0.052, 0.081)
               + paintBand(x, 0.942, 1.05) * paintBand(y, 0.087, 0.11);
  base = mix(base, chrome, bumper);
  diffuseColor.rgb *= base;
}`;

// The Supra's rear louvres are modelled in relief. Colour the whole assembly
// in one pass so its own ridges and gaps determine the highlight pattern.
const supraPaint = /* glsl */ `{
  float x = 0.5 - vBody.z;
  float y = vBody.y;
  float z = abs(vBody.x);
  vec3 black = vec3(0.008, 0.009, 0.012);
  float upper = paintBand(y, 0.110, 0.35);
  float pinstripe = paintBand(y, 0.126, 0.136) * paintBand(z, 0.137, 0.25);
  vec3 base = mix(black, uBodyColor, upper - pinstripe);
  float bumper = paintBand(x, 0.941, 1.03) * paintBand(y, -0.02, 0.133);
  base = mix(base, black, bumper);

  float arch = length(vec2(min(abs(x-0.201), abs(x-0.766)), y-0.076));
  float flare = paintBand(arch, -1.0, 0.099) * paintBand(z, 0.102, 0.25);
  base = mix(base, black, flare);
  float handle = paintBand(x, 0.589, 0.632) * paintBand(y, 0.176, 0.182);
  float mirror = paintBand(x, 0.38, 0.444) * paintBand(y, 0.188, 0.221) * paintBand(z, 0.166, 0.24);
  base = mix(base, black, max(handle * paintBand(z, 0.15, 0.24), mirror));

  float front = max(spanEdge(x - 1.9*z*z, 0.323, 0.472), max(0.205-y, z + 0.39*(y-0.21)-0.15));
  base = trimWindow(base, front, 0.004, black, uGlassTint);
  float door = max(spanEdge(y, 0.195, 0.281), max(0.413 + 1.33*(y-0.195)-x, x-0.646));
  float quarter = max(spanEdge(y, 0.199, 0.277), max(0.667-x, (x+2.25*(y-0.214)-0.819)*0.43));
  base = trimWindow(base, max(min(door, quarter), 0.112-z), 0.006, black, uGlassTint);
  float pillar = paintBand(x, 0.641, 0.668) * paintBand(y, 0.19, 0.28) * paintBand(z, 0.109, 0.19);
  base = mix(base, black, pillar);

  float louvres = paintBand(x, 0.705, 0.96) * paintBand(z, -1.0, 0.104+0.052*(x-0.705))
                * paintBand(y, 0.199, 0.35);
  base = mix(base, black, louvres);
  float grille = paintBand(x, -0.02, 0.049) * paintBand(y, 0.119, 0.143);
  float lights = paintBand(z, 0.084, 0.156);
  vec3 lens = mix(vec3(0.79,0.82,0.79), vec3(1.0,0.26,0.012), paintBand(z, 0.128, 0.17));
  base = mix(base, mix(black, lens, lights), grille);
  float tail = paintBand(x, 0.961, 1.02) * paintBand(y, 0.142, 0.174);
  vec3 brake = mix(vec3(0.50,0.004,0.009), vec3(1.0,0.16,0.006), paintBand(z, 0.142, 0.165));
  base = mix(base, mix(black, brake, paintBand(z, 0.089, 0.163)), tail);
  diffuseColor.rgb *= base;
}`;

const schemes: Record<string, { color: string; paint: string }> = {
  'mustang-65.glb': { color: '#0a3984', paint: mustangPaint(true) },
  'mustang-2018.glb': { color: '#101972', paint: mustangPaint(false) },
  'vw-bug.glb': { color: '#eea319', paint: beetlePaint },
  'supra-82.glb': { color: '#dc1412', paint: supraPaint },
};

// Elevations in thousandths of car length. Measure from the floor to keep
// the upper edge level even where the glass curves around the A-pillars.
const paneEdges = /* glsl */ `
  float paneEdge(vec2 p, vec2 lo, vec2 hi, float r) {
    vec2 d = max(lo - p, p - hi) + r;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - r;
  }
`;

// One smooth reflection per pane, independent of the original facets.
function measuredGlass(niva: boolean) {
  return /* glsl */ `
    float paneFill;
    vec3 paneNormal;
    {
      float x = 1000.0 * (0.5 - vBody.z);
      float y = 1000.0 * vBody.y;
      float z = 1000.0 * abs(vBody.x);
      float side = sign(vBody.x);
      vec2 xy = vec2(x,y);
      vec2 zy = vec2(z,y);
      ${niva ? nivaPanes : ambulancePanes}
      float edge = min(min(front, rear), doors);
      float aa = max(fwidth(edge)*0.55,0.3);
      paneFill = 1.0 - smoothstep(-aa,aa,edge);
      float frame = 1.0 - smoothstep(3.0-aa,3.0+aa,edge);
      paintTexel.rgb = mix(paintTexel.rgb,vec3(0.013,0.016,0.019),frame);
      paintTexel.rgb = mix(paintTexel.rgb,uGlassTint,paneFill);
      paintTexel.a = mix(paintTexel.a,1.0,frame);
    }
  `;
}

const nivaPanes = /* glsl */ `
  float front = paneEdge(zy,vec2(-10.0,304.0),vec2(184.0-0.17*(y-304.0),421.0),10.0);
  front = max(front,abs(x-365.0)-79.0);
  float rear = paneEdge(zy,vec2(-10.0,295.0),vec2(157.0-0.24*(y-300.0),406.0),9.0);
  rear = max(rear,870.0-x);
  float door = paneEdge(xy,vec2(385.0+0.78*(y-305.0),304.0),vec2(600.0,406.0),8.0);
  float quarter = paneEdge(xy,vec2(630.0,309.0),vec2(844.0-0.51*(y-310.0),406.0),10.0);
  float doors = max(min(door,quarter),abs(z-186.0)-23.0);
  paneNormal = doors < min(front,rear) ? vec3(0.0,0.19,side)
    : front < rear ? vec3(-1.0,0.82,0.0016*side*z) : vec3(1.0,0.64,0.0004*side*z);
`;

const ambulancePanes = /* glsl */ `
  float front = paneEdge(zy,vec2(-10.0,169.0),vec2(146.0-0.47*(y-170.0),233.0),6.0);
  front = max(front,max(278.0-x,x-(335.0+0.88*(y-170.0))));
  float rear = max(958.0-x,paneEdge(zy,vec2(-10.0,134.0),vec2(94.0,234.0),6.0));
  float door = paneEdge(xy,vec2(344.0+0.86*(y-167.0),166.0),vec2(486.0+0.18*(y-166.0),224.0),4.0);
  float middle = paneEdge(xy,vec2(508.0,162.0),vec2(649.0-0.36*(y-162.0),226.0),3.0);
  float back = paneEdge(xy,vec2(667.0-0.34*(y-166.0),166.0),vec2(769.0+2.55*(y-166.0),227.0),4.0);
  float doors = max(108.0-z,min(door,min(middle,back)));
  doors = max(doors,2.8-abs(x-413.0-0.14*(y-166.0)));
  paneNormal = doors < min(front,rear) ? vec3(0.0,0.34,side)
    : front < rear ? vec3(-1.0,1.4,0.004*side*z) : vec3(1.0,0.05,0.0);
`;
