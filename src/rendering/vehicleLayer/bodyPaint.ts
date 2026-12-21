import { decalsByDefault } from '../../config/vehicle.config.ts';
import * as THREE from 'three';
import { glassTint, paintedWindows, windowMask } from './carGlass.ts';
import { liveries, liveryTools } from './vehicleLiveries.ts';
import { classicLiveries } from './classicLiveries.ts';
import { serviceLiveries } from './serviceLiveries.ts';
import { sportsLiveries } from './sportsLiveries.ts';
import { raceLiveries } from './raceLiveries.ts';
import { eightiesLiveries } from './eightiesLiveries.ts';
import { timeMachineLivery } from './timeMachineLivery.ts';
import { havalLivery } from './havalLivery.ts';
import { hellcatLivery } from './hellcatLivery.ts';
import { noteLivery } from './noteLivery.ts';
import { markingTools } from './vehicleMarkings.ts';
import { decalSwitch } from './garagePaint.ts';
import { howlerArt, howlerArtTools } from './howlerArt.ts';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
export type BodyPaint = { key: string; procedural?: boolean; matte?: boolean | 'diffuse'; compile(shader: Shader, color?: THREE.Color): string };

export function stockBodyColor(path: string): string | undefined {
  return schemes[path.slice(path.lastIndexOf('/') + 1)]?.color;
}

/** Whether the scheme has makers' stripes the garage can put on or leave off (uDecals). */
export function hasDecals(path: string): boolean {
  return !!schemes[path.slice(path.lastIndexOf('/') + 1)]?.decals;
}

export { decalsByDefault };

// Coverage of a band over the projected pixel, including subpixel stripes.
const bands = /* glsl */ `
  varying vec3 vBody;
  float paintBand(float p, float lo, float hi) {
    float w = max(fwidth(p), 0.00001);
    // Subtract before adding the half pixel. On a flat panel p can be
    // large enough that p + 0.5*w and p - 0.5*w round to the same float.
    return clamp((hi-p)/w + 0.5, 0.0, 1.0) - clamp((lo-p)/w + 0.5, 0.0, 1.0);
  }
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

export function bodyPaint(file: string, placement: THREE.Matrix4, length: number, far = false): BodyPaint | undefined {
  const scheme = schemes[file];
  if (!scheme) return;
  const frame = placement.clone().multiplyScalar(1 / length);
  const windows = paintedWindows(file);
  const f40 = file === 'ferrari-f40.glb';
  const matte = file === 'optimus.glb' || file === 'fire-truck-no5.glb' || file === 'howler.glb' || file === 'supra-82.glb'
    || file === 'dodge-hellcat.glb' || file === 'haval-f7.glb' || file === 'nissan-note.glb' || file === 'gaz-24-militia.glb'
    ? 'diffuse' : f40 || file === 'double-decker.glb';
  return {
    key: file,
    procedural: true,
    matte,
    compile(shader, color) {
      shader.fragmentShader = 'uniform vec3 uBodyColor, uGlassTint;\nuniform float uDecals;\n' + windowTrim + shader.fragmentShader;
      if (file in projected) {
        shader.fragmentShader = paneEdges + liveryTools + shader.fragmentShader;
        shader.uniforms.uFarBody = { value: far ? 1 : 0 };
      } else if (scheme.paint.includes('uFarBody')) {
        shader.fragmentShader = 'uniform float uFarBody;\n' + shader.fragmentShader;
        shader.uniforms.uFarBody = { value: far ? 1 : 0 };
      }
      if (scheme.paint.includes('stamp(')) shader.fragmentShader = markingTools + shader.fragmentShader;
      if (scheme.paint.includes('howlerPicture(')) {
        shader.fragmentShader = howlerArtTools + shader.fragmentShader;
        Object.assign(shader.uniforms, howlerArt());
      }
      installFrame(shader, frame);
      // Use the physical face in car coordinates. Smoothed vertex normals
      // would smear the black finish over the painted sill during a roll.
      shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', /* glsl */ `
        {
          vec3 face = cross(dFdx(vBody), dFdy(vBody));
          // Several two-sided shells have reversed triangles on the floor.
          float slope = abs(face.y) / max(length(face), 1e-14);
          float floorMask = smoothstep(0.38, 0.72, slope) * (1.0 - smoothstep(0.087, 0.113, vBody.y));
          // Keep the lower inner walls dark as well, short of the painted ends and sills.
          float inset = (1.0 - smoothstep(0.123, 0.14, abs(vBody.x)))
                      * (1.0 - smoothstep(0.412, 0.437, abs(vBody.z)));
          floorMask = max(floorMask, inset * (1.0 - smoothstep(0.103, 0.125, vBody.y)));
          ${file === 'gaz-24-militia.glb' ? `// The axle tunnels rise above the main floor.
          float axle = min(abs(vBody.z - 0.345), abs(vBody.z + 0.25));
          float tunnel = (1.0 - smoothstep(0.134, 0.151, abs(vBody.x)))
                       * (1.0 - smoothstep(0.115, 0.126, axle));
          floorMask = max(floorMask, tunnel * (1.0 - smoothstep(0.166, 0.18, vBody.y)));
          // The front arch turns inwards almost to the tyre face.
          float well = 1.0 - smoothstep(0.093, 0.097, abs(vBody.z - 0.347));
          float returnFace = 1.0 - smoothstep(0.08, 0.34, abs(face.x) / max(length(face), 1e-14));
          floorMask = max(floorMask, well * returnFace * paintBand(vBody.y, 0.069, 0.153)
                                     * paintBand(abs(vBody.x), 0.106, 0.186));
          float trunk = smoothstep(0.31, 0.34, -vBody.z) * (1.0 - smoothstep(0.46, 0.478, -vBody.z));
          floorMask = max(floorMask, trunk * (1.0 - smoothstep(0.145, 0.16, vBody.y))
                                     * (1.0 - smoothstep(0.145, 0.161, abs(vBody.x))));` : ''}
          ${file === 'nissan-note.glb' ? `// Both rounded bumper corners slope under the car above the dark tray.
          floorMask *= 1.0 - smoothstep(0.420, 0.430, abs(vBody.z)) * smoothstep(0.057, 0.067, vBody.y);` : ''}
          ${f40 ? `// The rear diffuser rises nearly vertically behind the axle.
          float tray = (1.0 - smoothstep(0.179, 0.193, abs(vBody.x)))
                     * smoothstep(0.22, 0.26, -vBody.z) * (1.0 - smoothstep(0.449, 0.463, -vBody.z));
          floorMask = max(floorMask, tray * (1.0 - smoothstep(0.086, 0.095, vBody.y)));
          float arch = min(abs(vBody.z - 0.270), abs(vBody.z + 0.296));
          float liner = (1.0 - smoothstep(0.087, 0.095, arch))
                      * (1.0 - smoothstep(0.184, 0.195, abs(vBody.x)));
          floorMask = max(floorMask, liner * (1.0 - smoothstep(0.14, 0.16, vBody.y)));
          float exhaust = smoothstep(0.452, 0.458, -vBody.z)
                        * (1.0 - smoothstep(0.038, 0.042, abs(vBody.x))) * smoothstep(0.061, 0.068, vBody.y);
          floorMask *= 1.0 - exhaust;` : ''}
          // The later matte pass would otherwise restore the original body colour.
          ${matte ? 'paintMatte *= 1.0 - floorMask;' : ''}
          outgoingLight = mix(outgoingLight, vec3(0.004, 0.005, 0.006) * (0.65 + 0.35 * slope), floorMask);
        }
        #include <opaque_fragment>`);
      shader.uniforms.uGlassTint = { value: glassTint };
      shader.uniforms.uBodyColor = { value: color ?? new THREE.Color(scheme.color) };
      // The stripes as the garage sets them; traffic wears them where they are the car's own look.
      shader.uniforms.uDecals = color ? decalSwitch(color) : { value: decalsByDefault(file) ? 1 : 0 };
      const paint = (matte ? 'float paintMatte = 0.0;\n' : '') + scheme.paint;
      if (!windows) return paint;
      Object.assign(shader.uniforms, windows);
      shader.fragmentShader = windowMask + shader.fragmentShader;
      return paint + `
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * uGlassTint, carWindow(vBody));`
        + (f40 ? f40EngineGlass + f40Trim : '');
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
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * pane, cover);
  paintMatte = slots * cover;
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
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * uGlassTint, side * (door + quarter));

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
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * mix(trim,lamp,lights), grille);
  paintMatte = mix(paintMatte, 1.0-0.4*lights, grille);
  float split = rear*paintBand(y,0.113,0.118);
  float recess = rear*paintBand(length(vec2(max(0.0,z-0.023),y-0.083)),-1.0,0.015);
  float pipe = length(vec2(min(z,abs(z-0.022)),y-0.083));
  vec3 steel = mix(vec3(0.004),vec3(0.29,0.30,0.32),paintBand(pipe,0.007,0.009));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * steel, max(split,recess));
  paintMatte = max(paintMatte,max(split,recess));
  float marker = rear*paintBand(z,0.145,0.176)*paintBand(y,0.082,0.095);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * vec3(0.40,0.016,0.004),marker);
  paintMatte = mix(paintMatte,0.7,marker);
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
  base = mix(base, ivory, uDecals * max(stripe * deck, flank * max(max(upper, lower), tip)));

  float frontGlass = spanEdge(x - 1.18*bow, 0.342, 0.438);
  float rearGlass = spanEdge(x + 0.72*bow, 0.702, 0.881);
  float pane = max(min(frontGlass, rearGlass), max(z + 0.27*(y-0.20) - 0.149, 0.184-y));
  base = mix(base, trimWindow(base, pane, 0.0028, chrome, glass), uFarBody);
  float side = max(spanEdge(y, 0.178 + 0.02*(x-0.39), 0.251 - 0.54*(x-0.54)*(x-0.54)),
                   max((0.388 + 1.22*(y-0.18) - x)*0.65, x - 0.12*(y-0.18) - 0.638));
  base = mix(base, trimWindow(base, max(side, 0.139-z), 0.005, chrome, glass), uFarBody);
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
  base = mix(base, ivory, uDecals * max(hood * stripe, flank * sideLine));

  float frontGlass = spanEdge(x - 1.55*bow, 0.307, 0.466);
  float rearGlass = spanEdge(x + 1.2*bow, 0.683, 0.871);
  // Only the rear screen of the detailed fastback is part of the painted shell.
  float pane = max(min(mix(1.0, frontGlass, uFarBody), rearGlass), max(z + 0.32*(y-0.19) - 0.147, 0.182-y));
  base = trimWindow(base, pane, 0.0038, black, glass);
  float side = max(spanEdge(y, 0.178 + 0.019*(x-0.40), 0.241 - 0.88*(x-0.55)*(x-0.55)),
                   max((0.39 + 1.93*(y-0.18) - x)*0.5, (x + 1.4*(y-0.19) - 0.752)*0.6));
  vec3 quarter = mix(glass, black, paintBand(x - 0.32*(y-0.19), 0.624, 0.638));
  base = mix(base, trimWindow(base, max(side, 0.125-z), 0.005, black, quarter), uFarBody);
  base = mix(base, black, flank * paintBand(x, 0.566, 0.618) * paintBand(y, 0.157, 0.164));

  float nose = paintBand(x, -0.1, 0.083);
  float tail = paintBand(x, 0.907, 1.1);
  float grille = paintBand(z - 0.39*(y-0.11), -1.0, 0.114) * paintBand(y, 0.055, 0.139);
  base = mix(base, black, nose * grille);
  float lowerMesh = paintBand(z,-1.0,0.102+0.003*smoothstep(0.048,0.075,y)) * paintBand(y,0.045,0.080);
  base = mix(base, black, nose * lowerMesh * (1.0-uFarBody));
  float lamp = paintBand(z, 0.119, 0.174) * paintBand(y - 0.13*(z-0.12), 0.119, 0.136);
  float face = paintBand(x, -0.1, 0.132);
  float projector = length(vec2(z-0.158, y-0.12635));
  float bezel = paintBand(z + 0.55*(y-0.119), 0.115, 0.173)
              * paintBand(y, 0.113, 0.1365 + 0.045*(z-0.13));
  float housing = max(bezel,paintBand(projector,-1.0,0.0145));
  float daylight = z - 0.46*(y-0.123);
  float fins = paintBand(daylight,0.121,0.124) + paintBand(daylight,0.129,0.132)
             + paintBand(daylight,0.137,0.140);
  float led = fins * paintBand(y,0.117,0.132);
  float nearLamp = face * (1.0-uFarBody);
  base = mix(base, black, housing * nearLamp);
  base = mix(base, chrome, paintBand(projector,0.0108,0.0132) * nearLamp);
  base = mix(base, ivory, nearLamp * max(led,paintBand(projector,-1.0,0.0103)));
  base = mix(base, ivory, uFarBody * lamp * paintBand(x, -0.1, 0.126));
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
  // The gutter drops with the crown. A fixed width leaves a black
  // triangle on the gold window surround at the rear quarter.
  float gutter = 0.380 - 0.88*(x-0.54)*(x-0.54) - 2.0*pow(max(x-0.65,0.0),2.0);
  float cap = paintBand(x - 0.8*z*z, 0.388, 1.05) * paintBand(y,gutter,0.45);
  roof = mix(cap,roof,max(uFarBody,smoothstep(0.745,0.825,x)));
  float frontTub = length(vec2(x-0.183,y-0.0904));
  float rearTub = length(vec2(x-0.784,(y-0.0894)/1.055));
  float tub = paintBand(min(frontTub,rearTub),-1.0,0.111)*paintBand(z,0.082,0.179);
  wings = max(wings,(1.0-uFarBody)*tub);
  float sideStripe = paintBand(y, 0.1, 0.144) * paintBand(x, 0.304, 0.648) * paintBand(z, 0.135, 0.28);
  float hoodStripe = paintBand(vBody.x, 0.008, 0.071) * paintBand(x, 0.0, 0.341);
  base = mix(base, red, uDecals * max(sideStripe, hoodStripe));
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
  // The detailed Beetle has recessed panes. The approximate painted outlines
  // on the traffic model would cross their corners and run onto the pillars.
  base = mix(base, trimWindow(base, min(min(windscreen, sideGlass), rearGlass), 0.0028, chrome, glass), uFarBody);
  float handle = paintBand(x, 0.514, 0.553) * paintBand(y, 0.226, 0.233) * paintBand(z, 0.175, 0.24);
  base = mix(base, chrome, handle);

  float nose = paintBand(x, -0.05, 0.10);
  float tail = paintBand(x, 0.88, 1.05);
  float headlight = length(vec2(z-0.14, y-0.163));
  // Match the rolled bezel and its inner seal on the detailed shell.
  base = mix(base, chrome, nose * paintBand(headlight, -1.0, mix(0.034, 0.039, uFarBody)));
  base = mix(base, black, (1.0-uFarBody) * nose * paintBand(headlight, 0.0265, 0.0279));
  base = mix(base, vec3(0.97,0.94,0.82), nose * paintBand(headlight, -1.0, mix(0.0265, 0.029, uFarBody)));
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

  float front = max(max(0.333 + 1.55*z*z - x, x - 0.461 - 0.66*z*z),
                    max(0.207-y, z + 0.40*(y-0.21)-0.146));
  base = trimWindow(base, front, 0.004, black, uGlassTint);
  // The door and quarter panes are separate meshes. Keep the seal on
  // the B-pillar and off the roof and the painted rear quarter.
  float pillar = paintBand(x, 0.642, 0.666) * paintBand(y, 0.198, 0.277) * paintBand(z, 0.115, 0.167);
  base = mix(base, black, pillar);

  float louvres = paintBand(x, 0.725, 0.963) * paintBand(z, -1.0, 0.111+0.057*(x-0.726))
                * paintBand(y, 0.192, 0.30);
  base = mix(base, black, louvres);
  paintMatte = 0.94*louvres;
  float grille = paintBand(x, -0.02, 0.049) * paintBand(y, 0.119, 0.143);
  float lights = paintBand(z, 0.084, 0.156);
  vec3 lens = mix(vec3(0.79,0.82,0.79), vec3(1.0,0.26,0.012), paintBand(z, 0.128, 0.17));
  base = mix(base, mix(black, lens, lights), grille);
  float tail = paintBand(x, 0.961, 1.02) * paintBand(y, 0.142, 0.174);
  vec3 brake = mix(vec3(0.50,0.004,0.009), vec3(1.0,0.16,0.006), paintBand(z, 0.142, 0.165));
  base = mix(base, mix(black, brake, paintBand(z, 0.089, 0.163)), tail);
  diffuseColor.rgb *= base;
}`;

const projected = { ...liveries, ...classicLiveries, ...serviceLiveries, ...sportsLiveries, ...raceLiveries, ...eightiesLiveries, ...timeMachineLivery, ...havalLivery, ...hellcatLivery, ...noteLivery };
const schemes: Record<string, { color: string; paint: string; decals?: boolean }> = {
  ...projected,
  'mustang-65.glb': { color: '#0a3984', paint: mustangPaint(true), decals: true },
  'mustang-2018.glb': { color: '#101972', paint: mustangPaint(false), decals: true },
  'vw-bug.glb': { color: '#eea319', paint: beetlePaint, decals: true },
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
