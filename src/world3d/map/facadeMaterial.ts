import * as THREE from 'three';
import { HIGH_RISE_HEIGHT, portuguesePastel } from '@/game/buildings/BuildingStyles';
import { COURTYARD_LIMIT, SOUTHERN } from '../buildings/skins.ts';
import { FACADE_ARRAYS, facadeArrays, type BaseUniforms } from './shaders/uniforms.ts';
import { AERIAL_DETAIL, COMMON, FIRE_SOOT_S, LAMP_FRAGMENT, LAMP_VERTEX, MAX_FIRES, MAX_SHOTS, hex, lampMapUniform } from './shaders/common.ts';
import { OPENINGS, OPENING_ATLAS } from './buildingOpenings.ts';
import { RELIEF_SURFACE } from './reliefShader.ts';
import { richWalls } from './screenMirror.ts';
import { BALCONY_DOOR } from '../tiles/facadeRelief.ts';
import { DISPLAY, DOOR_HEADROOM, GARAGE_PITCH, GRADE_SCALE, HUMP_STEPS, OPENING_PLAN, SHOP_DOOR_HEIGHT, SIGN_HEADROOM, SIGNED_ENTRY, STEP_RISE, STEP_ROWS, WIDE_BAY } from '../tiles/doorSteps.ts';
import { HOUSE_VERTEX } from '../tiles/housePack.ts';
import { businessSigns } from './businessSigns.ts';
import { loadBuildingTextures } from './buildingAtlas.ts';

// The building textures: the shared wall and roof material atlases (the same textures the
// street props and kerbs use) and the facades' own windows and doors atlas (r frame
// brightness, g glass, b cover), loaded in buildingAtlas.ts; off until all of them are in.

const glslFloat = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(6)));
const GLSL_LINE = String.fromCharCode(10) + ' '.repeat(8);
// A constant table is cheap for one style. In the mixed shader ANGLE expands
// too many indexed reads on D3D11. Bound the depth of its choices instead.
function byPicture(type: 'float' | 'vec4', name: string, value: (o: (typeof OPENINGS)[number]) => string) {
  const entries = OPENINGS.map(value);
  function choose(start: number, end: number): string {
    if (end - start === 1) return entries[start];
    const mid = Math.floor((start + end) / 2);
    return `(k < ${mid - 0.5} ? ${choose(start, mid)} : ${choose(mid, end)})`;
  }
  const array = `${type}[${entries.length}]`;
  return `
      #ifdef FACADE_SKIN
      const ${array} ${name}Table = ${array}(${entries.join(', ')});
      ${type} ${name}(float k) { return ${name}Table[clamp(int(k + 0.5), 0, ${entries.length - 1})]; }
      #else
      ${type} ${name}(float k) { return ${choose(0, entries.length)}; }
      #endif
  `;
}
/**
 * GLSL: the pictures' ids (OP_<id>), each one's glass box (u0, v0, u1, v1 from its top left), the
 * glass's and the picture's width over height, and where it lies in the atlas.
 */
const OPENING_GLSL = /* glsl */ `
      ${OPENINGS.map((o, k) => `const float OP_${o.id} = ${k}.0;`).join(GLSL_LINE.slice(0, -2))}
      ${byPicture('vec4', 'openingPane', o => `vec4(${o.pane.map(glslFloat).join(', ')})`)}
      ${byPicture('float', 'openingGlassAspect', o => glslFloat((o.pane[2] - o.pane[0]) / (o.pane[3] - o.pane[1]) * o.aspect))}
      ${byPicture('float', 'openingAspect', o => glslFloat(o.aspect))}
      ${byPicture('vec4', 'openingRect', o => `vec4(${o.rect.map(glslFloat).join(', ')})`)}
      // picture k at uv (0..1 over the picture, from its top left): r frame brightness, g glass, b cover
      vec3 openingAt(float k, vec2 uv) {
        if (uTexOn < 0.5) return vec3(0.0);
        // the picture's own edge antialiased: a frame reaching it would step in pixels
        // (on a seam between two cells uv jumps by a picture or more: no slope to go by there)
        vec2 fw = fwidth(uv);
        fw = max(fw.x, fw.y) > 0.5 ? vec2(1e-5) : max(fw, vec2(1e-5));
        vec2 inside = clamp(uv / fw + 0.5, 0.0, 1.0) * clamp((1.0 - uv) / fw + 0.5, 0.0, 1.0);
        float cover = inside.x * inside.y;
        // no early return for the pixels outside: the texture read below takes its mipmap from the
        // 2x2 pixel quad, and a quad on the picture's edge with some pixels gone picks an arbitrary,
        // blurred level for the rest (frame and cornice smeared into a dashed grey line beside it)
        vec4 r = openingRect(k);
        vec2 size = vec2(${OPENING_ATLAS[0]}.0, ${OPENING_ATLAS[1]}.0);
        vec2 tc = r.xy + clamp(uv, 0.0, 1.0) * r.zw;
        // The pictures lie side by side in the atlas (on cells that the mipmaps never straddle):
        // read no nearer an edge than half a texel of the mipmap in use, else a smaller picture
        // takes in a strip of the next one (glass, lit up at night, round another's frame).
        vec2 texels = fw * r.zw * size;
        vec2 margin = min(vec2(max(0.5, max(texels.x, texels.y))) / size, r.zw * 0.5);
        return texture2D(uOpenings, clamp(tc, r.xy + margin, r.xy + r.zw - margin)).rgb * cover;
      }
      // a window picture over a glass of half size h centred at q = 0 (q in metres, up positive)
      vec3 openingGlass(float k, vec2 q, vec2 h) {
        vec4 pb = openingPane(k);
        vec2 uv = (pb.xy + pb.zw) * 0.5 + vec2(q.x, -q.y) / (2.0 * h) * (pb.zw - pb.xy);
        if (k == OP_SHOPFRONT) {
          // The right-hand leaf has a handle and a low threshold. Only doorColumn
          // can put an entrance at street level. Mirror the display pane in other bays.
          uv.x = 0.5 - (0.5 - pb.x) * abs(q.x) / h.x;
          // The display pane stops at 88% of the picture. Keep the sill inside it.
          float bottom = min((uv.y - pb.y) / (pb.w - pb.y), (1.0 - uv.y) / (1.0 - pb.w));
          uv.y -= (pb.w - 0.88) * max(0.0, bottom);
        }
        return openingAt(k, uv);
      }
      // The strip has six lights. End every bay on a mullion, including at a door.
      float ribbonPitch(float halfHeight, float cellWidth) {
        vec4 pb = openingPane(OP_RIBBON);
        float nominal = 2.0 * halfHeight * openingAspect(OP_RIBBON) / ((pb.w - pb.y) * 6.0);
        return cellWidth / max(1.0, floor(cellWidth / nominal + 0.5));
      }
      vec3 ribbonPicture(float y, float halfHeight, float along, float cellWidth) {
        vec4 pb = openingPane(OP_RIBBON);
        float tall = 2.0 * halfHeight / (pb.w - pb.y);
        float pitch = ribbonPitch(halfHeight, cellWidth);
        return openingAt(OP_RIBBON, vec2(fract(along / (6.0 * pitch)), (pb.y + pb.w) * 0.5 - y / tall));
      }
      // the glass a picture k gets for a window of half size h and offset off in a cell of cellM metres:
      // the picture's own shape (within 30% of the window's width), and all of it inside the cell
      vec4 fitOpening(float k, vec2 h, vec2 off, vec2 cellM) {
        vec4 pb = openingPane(k);
        vec2 ps = pb.zw - pb.xy;
        h.x = clamp(h.y * openingGlassAspect(k), h.x * 0.7, h.x * 1.3);
        vec2 pic = 2.0 * h / ps;
        // The glass is centred in the bay, the surrounding picture can be asymmetric.
        float reach = 1.0 + abs(pb.x + pb.z - 1.0);
        float s = min(1.0, min(0.96 * cellM.x / (pic.x * reach), 0.96 * cellM.y / pic.y));
        h *= s; pic *= s;
        float top = h.y + pb.y * pic.y, bottom = -h.y - (1.0 - pb.w) * pic.y;
        off.y = clamp(off.y, -0.49 * cellM.y - bottom, 0.49 * cellM.y - top);
        return vec4(h, off);
      }
`;


const FACADE_BLOCK = /* glsl */ `
      layout(std140) uniform FacadeArrays {
        vec4 uShots[${MAX_SHOTS}];
        vec4 uFires[${MAX_FIRES}];
        vec4 uFireInfo[${MAX_FIRES}];
        vec4 uSkinWall[15];
        vec4 uSkinRoof[15];
        vec3 uSkinColors[72];
        vec4 uSkinOpt[3];
      };
      vec3 glassTone(int bank, float house) {
        return uSkinColors[bank * 24 + 4 + int(fract(house * 71.0) * 4.0)];
      }
`;
const FACADE_HASH = /* glsl */ `
      float seeded(vec3 c, float salt) {
        vec3 p = fract(c * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        vec3 q = fract((p.xxy + p.yxx) * p.zyx + salt * 0.1013);
        return fract((q.x + q.y) * q.z);
      }
`;

const WINDOW_GRID = /* glsl */ `
      ${FACADE_HASH}
      flat in vec3 vColor;
      flat in float vBurnt;
      vec3 charred(vec3 color) {
        if (vBurnt < 0.5) return color;
        return vec3(0.006, 0.005, 0.004) + min(color, vec3(0.48)) * vec3(0.065, 0.052, 0.045);
      }
      flat in vec4 vStyle;
      varying vec3 vFacade;
      flat in vec4 vWin;
      flat in float vWindowStart;
      varying vec3 vFoot;

      float gradeAt(float along, float bend) {
        float mid = floor(vWin.x * 0.5) + 0.5;
        float weight = max(0.0, min(along / mid, (vWin.x - along) / (vWin.x - mid)));
        return vFoot.x + (along - vFacade.x) * vFoot.y + weight * bend;
      }
      float pavement(float along) { return gradeAt(along, vFoot.z); }

      float cityArch() {
        if (vStyle.y < 0.0) return 4.0; // old European casements in castle courts
        float r = seeded(vColor, 31.3);
        return r < 0.3 ? 0.0 : r < 0.5 ? 1.0 : r < 0.7 ? 2.0 : r < 0.85 ? 3.0 : 4.0;
      }
      float cityRhythm(float arch, float cols, float widthM) {
        if (cols < 3.0) return 0.0;
        float hr = seeded(vColor, 17.9);
        float rhythm = arch == 0.0 ? 1.0 + floor(hr * 2.999) : hr < 0.45 ? 0.0 : hr < 0.65 ? 1.0 : hr < 0.85 ? 2.0 : 3.0;
        // Alternating bays leave too much blank wall on a full-size bay.
        if (rhythm == 1.0 && widthM > 2.6) return arch == 0.0 ? 3.0 : 0.0;
        return rhythm;
      }
      // Check the uphill reveal of two wide bays or three narrow ones.
      float firstRow(float col) {
        // A lower roof hides whole storeys even when terrain is off.
        float hidden = max(0.0, -vStyle.w);
        if (vWindowStart < 0.0) return hidden;
        float rise = max(0.0, vFoot.z), mid = floor(vWin.x * 0.5) + 0.5;
        float peak = vFoot.y * mid < -rise ? 0.0 : vFoot.y * (vWin.x - mid) > rise ? vWin.x : mid;
        bool sash = vStyle.x < 0.5 && vStyle.z < ${glslFloat(HIGH_RISE_HEIGHT)}
          && vStyle.w < ${glslFloat(DISPLAY.side)} && vFacade.z < ${glslFloat(SIGNED_ENTRY - 0.5)};
        float sill = sash ? 0.15 : vStyle.x > 2.5 ? 0.1 : 0.0;
        float high = vFoot.z < 0.0 ? max(pavement(col), pavement(col + 1.0)) : pavement(clamp(peak, col, col + 1.0));
        float row = ceil(high + vWindowStart - sill);
        if (row >= 0.0 || hidden > 0.0 || (vStyle.w >= ${glslFloat(DISPLAY.side)} && vStyle.w != ${glslFloat(DISPLAY.officeSide)})) return max(row, hidden);
        bool pair = sash && cityRhythm(cityArch(), vWin.x, vWin.z) == 2.0;
        float run = min(vWin.z >= ${glslFloat(WIDE_BAY)} || pair ? 2.0 : 3.0, vWin.x);
        if (vFoot.z < 0.0) {
          float best = 1e5;
          for (int i = 0; i < 3; i++) {
            float a = col - float(i);
            if (float(i) < run && a >= 0.0 && a + run <= vWin.x) {
              best = min(best, max(pavement(a), pavement(a + run)));
            }
          }
          return min(0.0, ceil(best + vWindowStart - sill));
        }
        float start = col < peak ? max(0.0, col + 1.0 - run) : min(col, vWin.x - run);
        float uphill = gradeAt(clamp(peak, start, start + run), rise);
        return min(0.0, ceil(uphill + vWindowStart - sill));
      }

      // Average each axis separately. Looking along a street, several columns
      // can fit in one pixel while each storey is still many pixels high.
      float windowCoverage(vec2 uv, vec2 span, vec2 footprint) {
        vec2 width = clamp(footprint, 0.0001, 1.0);
        vec2 d = abs(fract(uv) - 0.5);
        vec2 reach = 0.5 * (span + width);
        // Pixel overlap with the nearest pane and the next one across the cell edge.
        vec2 overlap = clamp(reach - d, vec2(0.0), min(span, width)) + max(reach + d - 1.0, 0.0);
        vec2 coverage = overlap / width;
        return coverage.x * coverage.y;
      }

      // Keep the same lights on across both materials. Average their brightness
      // when the camera can no longer resolve individual cells.
      float windowSeed(vec2 cell) { return seeded(vec3(cell + vColor.rg * 37.0, 0.0), 94.0); }
      float windowLight(float seed, float share, vec2 footprint) {
        return mix(step(1.0 - share, seed), share, smoothstep(0.5, 1.0, max(footprint.x, footprint.y)));
      }
`;

/**
 * Take flat inputs from a triangle's first vertex, as Direct3D does. WebGL's own rule is the
 * last one: on Windows the browser then runs a geometry shader over every building triangle,
 * which took most of the GPU's frame. All three vertices of a facade triangle carry the same
 * flat values, so the picture is the same. The setting belongs to the context: repeat it
 * after a restore.
 */
export function flatFromFirstVertex(gl: Pick<WebGL2RenderingContext, 'getExtension'>) {
  const ext = gl.getExtension('WEBGL_provoking_vertex') as
    { FIRST_VERTEX_CONVENTION_WEBGL: number; provokingVertexWEBGL(mode: number): void } | null;
  ext?.provokingVertexWEBGL(ext.FIRST_VERTEX_CONVENTION_WEBGL);
}

/**
 * All buildings: one draw call per chunk. Windows are drawn analytically from
 * each wall's grid (columns, rows, steps, pane size — the same layout the old
 * detailed layer painted), crisp up close and averaged far away, so the look is
 * continuous at every distance. Walls between the camera and the car dither away.
 */
export function farBuildingMaterial(u: BaseUniforms) {
  // the arrays go in a uniform block: left among the uniforms they would still be flattened for every tile
  const plain: Record<string, THREE.IUniform> = { ...u };
  for (const name of FACADE_ARRAYS) delete plain[name];
  return new THREE.ShaderMaterial({
    name: 'BuildingFacade',
    uniformsGroups: [facadeArrays(u)],
    uniforms: {
      ...plain,
      ...lampMapUniform(),
      uSigns: { value: businessSigns() },
      ...loadBuildingTextures(),
      uGlass0: { value: hex(portuguesePastel.windowColors[0]) },
      uGlass1: { value: hex(portuguesePastel.windowColors[1]) },
      uGlass2: { value: hex(portuguesePastel.windowColors[2]) },
      uGlass3: { value: hex(portuguesePastel.windowColors[3]) },
      uFrame: { value: hex(portuguesePastel.frameColor) },
      uRichWalls: richWalls,
    },
    vertexShader: /* glsl */ `
      precision highp float;
      precision highp int;
      uniform float uExag;
      uniform float uSkin;
      uniform bool uLimestone;
      // the wall's grid, sizes and codes (aWin, aFacade, aStyle...), and its corner and normal
      ${HOUSE_VERTEX}
      // Flat inputs keep the per-building hashes constant across rasterized triangles.
      flat out vec4 vStyle;
      flat out vec3 vColor;
      flat out float vBurnt;
      flat out vec4 vPigment;
      varying vec3 vFacade;
      flat out vec3 vNormal;
      varying vec3 vWorld;
      varying float vHeight;
      flat out vec4 vWin;
      flat out vec2 vWinSize;
      varying vec3 vFoot;
      flat out float vWindowStart;
      ${LAMP_VERTEX}
      // The depth-only shadow material has no palette uniform block.
      #ifndef SHADOW_PASS
      ${FACADE_BLOCK}
      uniform vec3 uSkinRoofRange;

      // Both levels of detail start with the same paint. aStyle.y belongs to the whole
      // building, including its parapets and gables. aColor is different on those parts
      // and only has five values on roof decks. Keep it as the window layout seed.
      vec4 buildingPaint(float skin, int bank, float normalY) {
        bool roof = normalY > 0.35;
        float house = fract(aStyle.y);
        float shade = fract(house * 379.0) * 2.0 - 1.0;
        bool mansard = aWin.y < -1.5 && aWinSize.y > 0.5;
        bool zinc = aStyle.y >= 0.0 && normalY >= 0.97 && !mansard && (aStyle.z >= 18.0 || fract(house * 11.0) >= 0.35);
        float material = 1.0; // plaster
        vec3 paint;
        if (aStyle.y >= 0.0 && uSkin == ${glslFloat(SOUTHERN)} && skin < 0.5 && aStyle.z < 52.0) {
          // Carry the finish to the fragment shader in the existing material slot.
          material = uLimestone ? -2.0 : -1.0;
          if (roof) {
            // Clay terraces with occasional glazed tile, independent of the stucco.
            float terrace = fract(house * 17.0);
            paint = mix(vec3(0.58, 0.20, 0.10), vec3(0.80, 0.48, 0.24), terrace);
            if (uLimestone) paint = mix(paint, vec3(0.80, 0.63, 0.42), 0.50);
            if (terrace < 0.14) paint = vec3(0.23, 0.49, 0.51);
          } else if (aStyle.z >= ${glslFloat(COURTYARD_LIMIT)}) {
            paint = mix(vec3(0.56, 0.50, 0.36), vec3(0.89, 0.82, 0.68), house);
          } else if (uLimestone) {
            paint = mix(vec3(0.63, 0.48, 0.31), vec3(0.93, 0.86, 0.73), house);
          } else {
            paint = house < 0.14 ? vec3(0.34, 0.64, 0.55) : house < 0.28 ? vec3(0.84, 0.35, 0.21)
              : mix(vec3(0.81, 0.42, 0.15), vec3(0.96, 0.86, 0.65), (house - 0.28) / 0.72);
          }
          paint *= 1.0 + 0.11 * shade;
        } else if (skin < 0.5 && !zinc) {
          // A thin limewash softens the ochre on large walls without changing
          // the source colour that seeds window positions and door steps.
          vec3 original = pow(aColor, vec3(2.2));
          if (!roof) {
            float lime = 0.06 + 0.15 * smoothstep(7.0, 27.0, aStyle.z);
            paint = mix(original, vec3(1.0, 0.88, 0.84), lime);
            if (aStyle.z >= ${glslFloat(HIGH_RISE_HEIGHT)}) {
              // Stone and precast cladding, consistent from podium to parapet and across LODs.
              vec3 stone = mix(vec3(0.39, 0.43, 0.46), vec3(0.83, 0.76, 0.63), house);
              paint = mix(paint, stone * (1.0 + 0.18 * shade), 0.68);
            }
          } else if (mansard) {
            paint = mix(vec3(0.13, 0.26, 0.37), vec3(0.22, 0.41, 0.42), house);
          } else {
            paint = mix(original, vec3(0.79, 0.24, 0.10), 0.28) * (1.0 + 0.12 * shade);
          }
        } else {
          // Large flat decks share the zinc finishes of the modern palette.
          float roll = roof ? house : fract(house * 29.0);
          int k = bank * 5;
          for (int i = 0; i < 4; i++) {
            if (roll <= (roof ? uSkinRoof[k].w : uSkinWall[k].w)) break;
            k++;
          }
          paint = roof ? uSkinRoof[k].rgb : uSkinWall[k].rgb;
          float range = roof ? uSkinRoofRange[bank] : uSkinOpt[bank].w;
          if (skin > 2.5 && !roof) {
            // Keep the richer brick mostly at street scale. The first regular
            // wall swatch is dressed limestone, the rest are painted stucco.
            float brickShare = uSkinOpt[bank].y * (1.0 - 0.32 * smoothstep(18.0, 40.0, aStyle.z));
            if (fract(house * 113.0) < brickShare) {
              paint = uSkinColors[bank * 24 + int(roll * 4.0)];
              material = 0.0;
            } else if (k == bank * 5) material = 2.0;
          }
          paint *= 1.0 + shade * range;
        }
        return vec4(paint, material);
      }
      #ifdef DISTANT_FACADE
      ${FACADE_HASH}
      uniform vec3 uSun, uSunColor, uAmbient, uLampColor;
      uniform float uNight, uGlow, uLampOn;
      uniform sampler2D uLampMap;
      varying vec3 vDistant;
      varying vec3 vDistantGlass;
      flat out vec2 vDistantSpan;
      flat out vec4 vDistantGlow;
      flat out vec3 vDistantSun;

      // Light both colours at vertices. Distant fragments only need the
      // window grid, the clouds' shade and fog, with no atlas reads or per-style shading.
      vec3 distantColor(vec3 n, float skin, int bank, bool roof, vec3 pigment) {
        vec3 glass = pigment;
        vDistantSpan = vec2(0.0);
        vDistantGlow = vec4(0.0);
        if (!roof && aWin.x > 0.5 && aWin.y > 0.0) {
          glass = skin < 0.5 ? vec3(0.103, 0.16, 0.20) : glassTone(bank, aStyle.y);
          if (skin > 1.5 && skin < 2.5) {
            // Glass towers light the whole building at once, as in futureLit.
            vDistantSpan = vec2(0.85, 0.8);
            vec3 tone = mix(uSkinColors[bank * 24 + 20], uSkinColors[bank * 24 + 21], seeded(aColor, 3.7));
            vDistantGlow = vec4(tone * (0.46 * 1.1 * uNight), step(0.7, seeded(aColor, 7.1)));
          } else {
            vDistantSpan = clamp(aWinSize.xy / aWin.zw, 0.0, 1.0);
            float share = skin < 0.5 ? 0.38 : uSkinOpt[bank].x;
            vec3 warm = skin < 0.5 ? vec3(1.0, 0.8, 0.5) : uSkinColors[bank * 24 + 20];
            vDistantGlow = vec4(warm * (uNight * uGlow * 0.79), share);
          }
        }
        float d = max(0.0, dot(n, uSun));
        vec3 sun = uSunColor * (n.y > 0.5 ? d : 0.5 * d);
        vec3 light = (uAmbient + sun) / (n.y > 0.5 ? 1.2 : 0.84);
        // the sun's part of it, which a cloud overhead takes from (see the fragment)
        vDistantSun = sun / max(uAmbient + sun, vec3(0.001));
        if (!roof && uLampOn > 0.01 && corner.y < 9.0) {
          float lamp = textureLod(uLampMap, corner.xz / uTileSpan, 0.0).r;
          light += uLampColor * lamp * uLampOn * 1.7 * (1.0 - smoothstep(1.5, 9.0, corner.y));
        }
        vDistantGlass = glass * light;
        return pigment * light;
      }
      #endif
      #endif
      void main() {
        unpackHouse();
        // Same packing as facadeIndices. Southern shares the old city's
        // openings and relief, and the modern flat deck and parapet.
        bool southern = uSkin == ${glslFloat(SOUTHERN)};
        float geometrySkin = southern ? (aWin.y < ${glslFloat(STEP_ROWS - 0.5)} ? 1.0 : 0.0) : uSkin;
        if (aWin.y < ${glslFloat(STEP_ROWS + 0.5)} && mod(floor(aWin.z / exp2(floor(geometrySkin + 0.5))), 2.0) < 0.5) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        // Low five bits select skins. Bay fronts also carry the original column count.
        if (aWin.x < 0.0 && mod(floor(-aWin.x / exp2(floor(geometrySkin + 0.5))), 2.0) < 0.5) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        #ifndef SHADOW_PASS
        vColor = aColor;
        vBurnt = aStyle.x < 0.0 ? 1.0 : 0.0;
        float originalSkin = aStyle.x < 0.0 ? -1.0 - aStyle.x : aStyle.x;
        // A negative roof roll locks the old city inside castle grounds.
        float skin = aStyle.y >= 2.0 ? 2.0 : (aStyle.y < 0.0 || southern) ? 0.0 : (uSkin > 3.5 ? originalSkin : uSkin);
        // A whole wall shares one opening plan. Decode it before interpolation
        // so the low bits still address exact glass insets at grazing angles.
        float plan = floor(aFacade.z / ${glslFloat(OPENING_PLAN)});
        vStyle = vec4(skin, aStyle.yz, plan);
        vFacade = aFacade;
        vFacade.z -= plan * ${glslFloat(OPENING_PLAN)};
        vLampUv = corner.xz / uTileSpan;
        vWin = aWin;
        vWinSize = aWinSize.xy;
        float clearance = mod(aWindowStart, 256.0);
        float bend = floor(aWindowStart / 256.0) / ${glslFloat(GRADE_SCALE)};
        vFoot = vec3(aWinSize.zw, bend / max(1.0, aWin.w));
        // the terrain's hump over the wall's ground line in rows; -1: rows from the grid's foot
        // (no terrain drawn, raised parts)
        vWindowStart = uExag < 0.5 || clearance > 254.5 ? -1.0 : clearance * clearance / ${glslFloat(HUMP_STEPS ** 2)};
        if (aWin.x < 0.0) {
          vWindowStart = -2.0;
          if (aWin.y > 0.0) vWin.x = floor(-aWin.x / 32.0);
        }
        vNormal = normalize(mat3(modelMatrix) * facing);
        int bank = max(0, int(skin + 0.5) - 1);
        vPigment = buildingPaint(skin, bank, vNormal.y);
        #ifdef DISTANT_FACADE
        vDistant = distantColor(vNormal, skin, bank, vNormal.y > 0.35, vPigment.rgb);
        #endif
        vHeight = corner.y;
        #endif
        vec4 world = modelMatrix * vec4(corner.x, corner.y + aGround * uExag, corner.z, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${LAMP_FRAGMENT}
      uniform sampler2D uMatA;
      uniform sampler2D uMatB;
      uniform sampler2D uMatC;
      uniform sampler2D uOpenings;
      uniform sampler2D uSigns;
      uniform float uTexOn;
      uniform float uRichWalls;
      uniform vec3 uGlass0;
      uniform vec3 uGlass1;
      uniform vec3 uGlass2;
      uniform vec3 uGlass3;
      uniform vec3 uFrame;
      uniform vec3 uCar;
      uniform float uXray;
      uniform float uPaneDetail;
      uniform float uMapReach;
      ${AERIAL_DETAIL}
      // the arrays in one block (facadeArrays): sent once a frame, not with every tile
      ${FACADE_BLOCK}
      uniform int uShotCount;
      uniform int uFireCount;
      uniform vec4 uFireBounds;
      uniform vec4 uShotBounds;
      int skinBank = 0;
      flat in vec4 vPigment;
      ${WINDOW_GRID}
      // slots of uSkinColors per bank: 0 secondary, 4 glass, 8 frame, 12 trim, 16 accent, 20 glow
      vec3 slot(int base, float r) { return uSkinColors[skinBank * 24 + base + int(floor(r * 3.999))]; }
      vec3 stripTone() { return slot(16, fract(vStyle.y * 13.0)); }
      vec3 glowTone(float r) { return mix(uSkinColors[skinBank * 24 + 20], uSkinColors[skinBank * 24 + 21], r); }
      flat in vec3 vNormal;
      varying vec3 vWorld;
      varying float vHeight;
      flat in vec2 vWinSize;
      ${OPENING_GLSL}
      // material m (0 brick, 1 plaster, 2 stone, 3 corrugated steel, 4 bitumen roofing, 5 barrel
      // tiles, 6 concrete panels, 7 slate, 8 metal panels) at a point in metres on the wall or roof: the factor on its tone
      float materialShade(float m, vec2 at) {
        float size = m < 0.5 ? 0.9 : m < 1.5 ? 2.5 : m < 2.5 ? 2.0 : m < 3.5 ? 2.4 : m < 4.5 ? 4.0 : m < 5.5 ? 2.6 : m < 6.5 ? 6.0 : m < 7.5 ? 2.4 : 4.5;
        float strength = m < 0.5 ? 1.0 : m < 1.5 ? 0.7 : m < 2.5 ? 0.9 : m < 3.5 ? 0.9 : m < 4.5 ? 0.8 : m < 5.5 ? 1.0 : m < 6.5 ? 0.8 : m < 7.5 ? 1.0 : 0.8;
        vec2 uv = at / size;
        vec4 t = m < 3.5 ? texture2D(uMatA, uv) : m < 7.5 ? texture2D(uMatB, uv) : texture2D(uMatC, uv);
        float c = m < 3.5 ? m : m < 7.5 ? m - 4.0 : m - 8.0;
        float v = c < 0.5 ? t.r : c < 1.5 ? t.g : c < 2.5 ? t.b : t.a;
        return mix(1.0, 2.0 * v, strength * uTexOn);
      }
      bool inEffectBounds(vec4 bounds) {
        return all(greaterThanEqual(vWorld.xz, bounds.xy)) && all(lessThanEqual(vWorld.xz, bounds.zw));
      }
      // 1 inside the centred rectangle of half-size h, antialiased by aa (kept above zero: equal
      // edges leave smoothstep undefined, and falling ones are not defined in GLSL ES either)
      float box(vec2 p, vec2 h, vec2 aa) {
        vec2 a = max(aa, vec2(1e-4));
        vec2 q = vec2(1.0) - smoothstep(h - a, h + a, abs(p));
        return q.x * q.y;
      }
      // The grid can run either way around the building. Orient the tangent
      // before branching on the glass mask so adjacent pixels agree at the frame.
      vec2 wallTangent() {
        vec2 t = vec2(vNormal.z, -vNormal.x);
        float s = dot(dFdx(vWorld.xz), t) * dFdx(vFacade.x) + dot(dFdy(vWorld.xz), t) * dFdy(vFacade.x);
        return s < 0.0 ? -t : t;
      }
      // Intersect the view ray with glass 8 cm behind the frame. Where it misses,
      // show the inner jamb, lintel or sill instead. The atlas still masks the bars.
      vec3 recessedPane(vec3 pane, vec3 trim, vec2 q, vec2 halfSize, vec2 aa, vec2 shift, float detail, out float visible) {
        vec2 edge = halfSize - abs(q + shift);
        vec2 inside = smoothstep(-aa, aa, edge);
        visible = mix(1.0, inside.x * inside.y, detail);
        float shade = smoothstep(0.0, 0.095, min(edge.x, edge.y));
        float light = mix(0.42, q.y > 0.0 ? 0.19 : 0.79, 1.0 - inside.y);
        return mix(trim * light, pane * (1.0 - 0.46 * detail * (1.0 - shade)), visible);
      }
      bool displayWall() { return vStyle.w >= ${glslFloat(DISPLAY.side)}; }
      bool displayFront() { return vStyle.w >= ${glslFloat(DISPLAY.front)}; }
      bool officeWall() { return vStyle.w == ${glslFloat(DISPLAY.officeSide)} || vStyle.w == ${glslFloat(DISPLAY.officeFront)}; }
      bool signedEntrance() { return vFacade.z >= ${glslFloat(SIGNED_ENTRY - 0.5)}; }
      // Trace a shallow room in continuous wall coordinates. The counter, piers
      // and back wall have different depths, shared by adjacent windows and the
      // glass entrance. No per-pane poster or new transparent geometry.
      vec3 shopInterior(vec2 ray, vec2 aa) {
        vec2 p = vFacade.xy * vWin.zw;
        if (vFacade.y < 0.0) p.y = fract(vFacade.y) * vWin.w;
        float width = vWin.x * vWin.z;
        float ceiling = vWin.w * 0.94;
        float house = fract(vStyle.y * 17.0);
        bool retail = displayWall() && !officeWall();
        float depth = retail ? 1.65 : 3.2 + 1.3 * house;
        vec2 room = vec2(width, ceiling);
        vec2 side = mix(p, room - p, step(vec2(0.0), ray)) / max(abs(ray), vec2(0.0001));
        float t = clamp(min(side.x, side.y), 0.0, depth);
        vec2 hit = p + ray * t;
        vec2 blur = min(aa * 1.75, vec2(0.18));
        vec3 wall = mix(vec3(0.21, 0.25, 0.25), vec3(0.43, 0.32, 0.21), house);
        vec3 light = vec3(1.0, 0.86, 0.67);
        vec3 inside;
        if (t >= depth) {
          float pitch = retail ? 2.45 : vWin.z * 1.6;
          float unit = hit.x / pitch + house;
          float style = fract(floor(unit) * 0.618 + house);
          float x = (fract(unit) - 0.5) * pitch;
          float y = hit.y / ceiling;
          inside = wall * (0.28 + 0.5 * y) * (1.0 - 0.55 * smoothstep(0.84, 1.0, y));
          if (style < 0.35) {
            // Doorway to a darker space behind the lobby.
            inside *= 1.0 - 0.75 * box(vec2(x, hit.y), vec2(0.73, 2.25), blur);
          } else if (officeWall() || (signedEntrance() && !retail)) {
            // Bank and hotel lobbies have timber panelling behind reception.
            float groove = smoothstep(0.0, 0.025 + blur.x, abs(fract(hit.x / 0.54) - 0.5));
            inside *= vec3(1.12, 0.9, 0.7) * (0.74 + 0.26 * groove);
            inside += light * 0.22 * box(vec2(x, hit.y - 2.15), vec2(pitch * 0.32, 0.038), blur);
          } else if (style < 0.74) {
            // Recessed shelves in display bays, with light beneath each shelf.
            float shelf = fract(hit.y * 2.25);
            float caseMask = box(vec2(x, hit.y - 1.43), vec2(0.34 * pitch, 0.87), blur);
            float slot = fract(x * 3.7 + floor(hit.y * 2.25) * 0.33);
            float items = smoothstep(0.04, 0.18, slot) * (1.0 - smoothstep(0.87, 0.99, slot));
            vec3 books = wall * (0.16 + 0.23 * items) + light * 0.26 * smoothstep(0.76, 1.0, shelf);
            inside = mix(inside, books, caseMask * (1.0 - smoothstep(0.05, 0.17, blur.y)));
          } else {
            inside += light * 0.17 * box(vec2(x, hit.y - 1.65), vec2(0.16 * pitch, 0.59), blur);
          }
        } else if (side.x < side.y) {
          inside = wall * (0.21 + 0.34 * t / depth);
        } else {
          float x = mod(hit.x + vWin.z * 0.5, vWin.z) - vWin.z * 0.5;
          // On the floor hit.y is zero up to rounding. Only an upward
          // ray can reach the lamps, independent of floating-point noise.
          inside = wall * (ray.y > 0.0 ? 0.49 : 0.28);
          if (ray.y > 0.0) inside += light * box(vec2(x, mod(t + 0.32, 2.0) - 1.0), vec2(vWin.z * 0.32, 0.09), blur);
        }
        // A counter in one part of the room. Keep an aisle behind the entrance.
        float front = 0.45 * depth;
        if (t > front) {
          vec2 pos = p + ray * front;
          float x = mod(pos.x - width * 0.5, vWin.z * 3.0) - vWin.z * 1.5;
          float y = pos.y - (retail ? 1.03 : 0.89);
          float desk = box(vec2(x, y + 0.56), vec2(0.89 * vWin.z, 0.56), blur);
          inside = mix(inside, wall * (0.29 + 0.28 * smoothstep(-0.2, 0.0, y)), desk);
          inside += light * 0.31 * box(vec2(x, y), vec2(0.91 * vWin.z, 0.04), blur);
        }
        return inside;
      }
      // The slab layout comes from the actual projecting geometry, including
      // individual sides rejected because they ran into another building.
      bool balconyAt(vec2 cell, float skin) {
        int plan = int(vStyle.w);
        if (plan <= 0 || displayWall() || skin > 1.5 || (plan & (32 << int(skin))) == 0
          || cell.y < 1.0 || cell.y > float(1 + ((plan >> 3) & 3))) return false;
        float inset = float((plan >> 2) & 1);
        return ((plan & 1) != 0 && cell.x == inset) || ((plan & 2) != 0 && cell.x == vWin.x - 1.0 - inset);
      }
      // ---- the city's own look (skin 0): one facade archetype per building, all from its seed.
      // Archetypes: 0 plain stucco (sparse windows), 1 Italian (framed, cornice), 2 Portuguese
      // (contrasting frames, now and then shutters), 3 southern urban (wide windows, marked
      // ground floor), 4 old European (tall windows, a belt course).
      // Window kinds: 0 plain, 1 tall and narrow, 2 framed, 3 shutters, 4 French,
      // 5 office, 6 shop, 7 balcony exit, 8 recessed with optional screen.
      struct CityWin { vec2 size; vec2 off; float open; float kind; };
      CityWin cityWindow(vec2 cell, vec2 cellM, vec2 pane, float cols, bool lobby) {
        float arch = cityArch();
        float hk = seeded(vColor, 23.3);
        CityWin w;
        if (vStyle.z >= ${glslFloat(HIGH_RISE_HEIGHT)} || displayWall() || lobby) {
          bool shop = cell.y <= 0.0 || officeWall();
          w.kind = shop ? 6.0 : 5.0;
          w.open = 1.0;
          // Size reception windows to the entrance. Leave masonry between
          // bays, including around the corner of a single-storey office.
          bool reception = officeWall() || (lobby && !displayWall() && vStyle.z < ${glslFloat(HIGH_RISE_HEIGHT)});
          float h = reception
            ? min(cellM.y - ${glslFloat(DOOR_HEADROOM)}, ${glslFloat(SHOP_DOOR_HEIGHT)}) : cellM.y;
          w.off = vec2(0.0, shop ? h * 0.44 - cellM.y * 0.5 : 0.0);
          w.size = shop ? vec2(cellM.x * (reception ? 0.36 : 0.44), h * 0.36) : min(pane * 0.62, cellM * vec2(0.41, 0.39));
          return w;
        }
        // kind: mostly the archetype's own, shutters and French windows only on a few houses
        float kind = arch == 1.0 ? 2.0 : arch == 4.0 ? 1.0 : 0.0;
        if (arch == 2.0) kind = hk < 0.83 ? 3.0 : 2.0;
        if ((arch == 1.0 || arch == 0.0) && hk < 0.43) kind = 3.0;
        if (hk > 0.88 && arch != 0.0 && vStyle.y >= 0.0) kind = 4.0;
        // rhythm, symmetric about the middle of the wall: all bays, every other bay with
        // wider windows, pairs, or groups of three; the plain stucco houses never get all bays
        float c = min(cell.x, cols - 1.0 - cell.x);
        float rhythm = cityRhythm(arch, cols, cellM.x);
        float open = 1.0, widen = 1.0;
        if (rhythm == 1.0) { open = 1.0 - mod(c, 2.0); widen = 1.3; }
        else if (rhythm == 2.0) open = step(0.5, abs(mod(c, 3.0) - 2.0));
        else if (rhythm == 3.0) open = mod(c, 4.0) == 3.0 ? 0.0 : 1.0;
        // Recessed windows keep the blank bays but do not fit an atlas picture.
        if (vPigment.a < 0.0) return CityWin(min(pane * 0.5, cellM * vec2(0.36, 0.31)), vec2(0.0), open, 8.0);
        vec2 h = pane * 0.5 * vec2(widen, 1.0);
        if (kind == 1.0) h *= vec2(0.75, 1.15);
        if (arch == 3.0) h.x *= 1.25;
        h = min(h, cellM * vec2(0.42, 0.42));
        w.off = vec2(0.0);
        if (kind == 4.0 && cell.y > 0.0) {
          // French window: from just above the floor to the usual head height
          float top = h.y, bottom = -cellM.y * 0.5 + 0.12;
          h.y = (top - bottom) * 0.5;
          w.off.y = (top + bottom) * 0.5;
        }
        w.size = h; w.open = open; w.kind = kind;
        return w;
      }
      // ---- modern skin (1): one building type per house, each with its own window scheme.
      // Types: 0 residential, 1 office, 2 commercial, 3 apart-hotel, 4 public.
      // Schemes: 0 vertical, 1 horizontal, 2 pairs, 3 ribbon, 4 groups with blank wall.
      // Kinds: 0 window, 1 ribbon band, 2 loggia (dark recess), 3 shopfront.
      struct ModWin { vec2 size; vec2 off; float open; float kind; };
      float modType() { float r = seeded(vColor, 51.7); return r < 0.4 ? 0.0 : r < 0.6 ? 1.0 : r < 0.75 ? 2.0 : r < 0.9 ? 3.0 : 4.0; }
      ModWin modernWindow(vec2 cell, vec2 cellM, vec2 pane, float cols) {
        float type = modType();
        float hs = seeded(vColor, 61.3), hl = seeded(vColor, 67.9);
        float scheme;
        // residential: single windows with wall between (tall, pairs, groups, a few wide);
        // offices: ribbons on about two thirds, and then not on every facade
        if (type == 0.0) scheme = hs < 0.4 ? 0.0 : hs < 0.7 ? 2.0 : hs < 0.9 ? 4.0 : 1.0;
        else if (type == 1.0) scheme = hs < 0.68 ? 3.0 : hs < 0.88 ? 1.0 : 2.0;
        else if (type == 2.0) scheme = hs < 0.6 ? 1.0 : 2.0;
        else if (type == 3.0) scheme = hs < 0.6 ? 0.0 : 2.0;
        else scheme = 4.0;
        if (scheme == 3.0 && (cols < 4.0 || seeded(vColor + vNormal * 0.37, 5.3) < 0.22)) scheme = 1.0;
        float c = min(cell.x, cols - 1.0 - cell.x);   // symmetric about the wall's middle
        ModWin w;
        w.off = vec2(0.0); w.open = 1.0; w.kind = 0.0;
        vec2 h = pane * 0.5;
        if (scheme == 0.0) h *= vec2(type == 0.0 ? 0.62 : 0.72, 1.12);
        else if (scheme == 1.0) h *= vec2(1.45, 0.72);
        else if (scheme == 2.0) w.open = step(0.5, abs(mod(c, 3.0) - 2.0));
        else if (scheme == 3.0) { h = vec2(cellM.x * 0.5 + 0.02, pane.y * 0.4); w.kind = 1.0; }
        else {
          // two bays of windows, two of wall; where the wall's halves meet, the bays that would
          // join both halves' blank runs into three or four take windows instead
          bool join = c == floor((cols - 1.0) * 0.5) && mod(c, 4.0) == 3.0;
          w.open = mod(c, 4.0) < 2.0 || join ? 1.0 : 0.0; h *= vec2(1.2, 1.0);
        }
        if (scheme != 3.0) h.x = min(h.x, cellM.x * 0.45);
        h.y = min(h.y, cellM.y * 0.44);
        // a loggia instead of the window in some bays of a few residential houses
        if (type == 0.0 && hl > 0.7 && cell.y > 0.0 && scheme != 3.0 && mod(c, 3.0) == 1.0) {
          w.kind = 2.0; w.open = 1.0;
          h = vec2(cellM.x * 0.4, cellM.y * 0.38);
          w.off.y = -cellM.y * 0.06;
        }
        // shops: one big shopfront per bay on the ground floor
        if (cell.y == 0.0 && (type == 2.0 || (type == 1.0 && hl < 0.5))) {
          w.kind = 3.0; w.open = 1.0;
          h = vec2(cellM.x * 0.44, cellM.y * 0.36);
          w.off.y = -cellM.y * 0.06;
        }
        w.size = h;
        return w;
      }
      // ---- window and door pictures (OP_*), one family per building from its seed, so neighbours
      // differ. Old city windows by kind: plain (casement, cross, framed or three-pane), tall
      // (three-pane), framed (framed or cross), shutters (plain shutters, now and then ornate),
      // French (balcony door with a railing; a casement on the ground floor).
      float cityPicture(CityWin w, vec2 cell) {
        float hp = seeded(vColor, 57.3);
        if (w.kind == 6.0) return OP_SHOPFRONT;
        if (w.kind == 5.0) return hp < 0.33 ? OP_MOD_WIDE : hp < 0.66 ? OP_CURTAIN6 : OP_MOD_CHARCOAL;
        if (w.kind == 3.0) return hp < 0.75 ? OP_OLD_SHUTTERS : OP_PT_SHUTTERS;
        if (w.kind == 4.0) return cell.y > 0.0 ? OP_FRENCH : OP_OLD_CASEMENT;
        if (w.kind == 1.0) return hp < 0.6 ? OP_OLD_THREE : OP_CROSS;
        if (w.kind == 2.0) return hp < 0.6 ? OP_OLD_EURO : OP_CROSS;
        return hp < 0.3 ? OP_OLD_CASEMENT : hp < 0.55 ? OP_CROSS : hp < 0.8 ? OP_OLD_EURO : OP_OLD_THREE;
      }
      // modern: shopfronts, glazed loggias, ribbons (repeating along the wall); windows: offices and
      // public buildings the six-pane curtain or wide three-pane windows, homes plain, charcoal,
      // wide where the window is, and Juliet balconies upstairs on some
      float modPicture(ModWin w, vec2 cell) {
        if (w.kind == 3.0) return OP_SHOPFRONT;
        if (w.kind == 2.0) return OP_MOD_BALCONY;
        if (w.kind == 1.0) return OP_RIBBON;
        float type = modType(), hp = seeded(vColor, 59.1);
        bool wide = w.size.x > w.size.y * 1.2;
        if (type == 1.0 || type == 4.0) return wide ? OP_MOD_WIDE : hp < 0.6 ? OP_CURTAIN6 : OP_MOD_CHARCOAL;
        if (wide) return OP_MOD_WIDE;
        return hp < 0.35 ? OP_MOD_MIN : hp < 0.75 || cell.y < 0.5 ? OP_MOD_CHARCOAL : OP_MOD_JULIET;
      }
      // victorian: sash windows, round-arched on some houses
      float vicPicture() { return seeded(vColor, 61.7) < 0.7 ? OP_VIC_SASH : OP_VIC_ARCHED; }
      vec3 leafTone(float hk) {
        return toLinear(hk < 0.22 ? vec3(0.17, 0.40, 0.34) : hk < 0.44 ? vec3(0.24, 0.39, 0.49) : hk < 0.62 ? vec3(0.52, 0.25, 0.20) : vec3(0.29, 0.43, 0.36));
      }
      // the door of a ground-floor cell (-1: none) for a style (0 old city, 1 modern, 2 futuristic,
      // 3 victorian): a central entrance on some walls (same rolls as doorSteps and facadeGlass),
      // a garage door at one end of a few; victorian terraces a door every twelve bays
      float doorKind(vec2 cell, float cols, float style) {
        if (cell.y > 0.5 || cols < 2.0 || vStyle.w < 0.0) return -1.0;
        if ((signedEntrance() || displayFront()) && cell.x == floor(cols * 0.5)) return OP_DOOR_GLASS;
        if (vStyle.w == ${glslFloat(DISPLAY.workshop)} && cell.x == 0.0 && vWin.z >= ${glslFloat(GARAGE_PITCH)}) return OP_GARAGE;
        if (displayWall() || signedEntrance() || cols < 3.0 || cols * vWin.z < 6.0) return -1.0;
        float hf = seeded(vColor + vNormal * 0.37, 8.1), hg = seeded(vColor + vNormal * 0.37, 9.7);
        float hk = seeded(vColor, 23.3);
        if (style > 2.5) return hf < 0.48 && mod(cell.x - floor(cols * 0.5), 12.0) == 0.0 ? (hk < 0.75 ? OP_DOOR_VIC : OP_DOOR_DOUBLE) : -1.0;
        if (style > 1.5) return -1.0; // the futuristic lobby follows the panel run
        if (cell.x == 0.0 && vWin.z >= ${glslFloat(GARAGE_PITCH)} && hg < 0.07 && vStyle.z < 14.0 && vStyle.y >= 0.0) return OP_GARAGE;
        if (hf > 0.38 || cell.x != floor(cols * 0.5)) return -1.0;
        if (style < 0.5) {
          if (vStyle.z >= ${glslFloat(HIGH_RISE_HEIGHT)}) return OP_DOOR_GLASS;
          // small houses plank doors, town houses double doors, now and then a carved portal
          if (vStyle.z < 8.0) return hk < 0.6 ? OP_DOOR_PLANK : OP_DOOR_WOOD;
          return hk < 0.26 ? OP_DOOR_DOUBLE : hk < 0.55 ? OP_DOOR_WOOD : hk < 0.64 ? OP_DOOR_PLANK : OP_DOOR_PORTAL;
        }
        return modType() == 2.0 && hk < 0.4 ? OP_DOOR_STEEL : OP_DOOR_GLASS;
      }
      // the door standing on the ground at the foot of column col (-1: none), and how tall it is:
      // only where it fits under the first floor's windows and the ground is not far below the grid
      float doorColumn(float col, float style, out float tall) {
        tall = 0.0;
        float k = doorKind(vec2(col, 0.0), vWin.x, style);
        if (k < 0.0) return -1.0;
        float g = pavement(col + 0.5);
        float margin = signedEntrance() && col == floor(vWin.x * 0.5) ? ${glslFloat(SIGN_HEADROOM)} : ${glslFloat(DOOR_HEADROOM)};
        float room = (1.0 - g) * vWin.w - margin - (k == OP_GARAGE ? 0.0 : ${glslFloat(STEP_RISE)});
        float want = k == OP_DOOR_PORTAL ? 3.0 : k == OP_DOOR_VIC ? 2.9 : k == OP_DOOR_DOUBLE ? 2.8 : k == OP_GARAGE ? 2.3 : ${glslFloat(SHOP_DOOR_HEIGHT)};
        tall = min(room, want);
        return g * vWin.w < -2.2 || tall < 1.9 ? -1.0 : k;
      }
      // a door picture of height tall (at most) at q: metres from the column's middle and up from the ground
      vec3 doorPicture(float k, vec2 q, float colW, float tall) {
        float a = openingAspect(k);
        float wide = min(tall * a, colW * 0.92);
        tall = wide / a;
        return openingAt(k, vec2(q.x / wide + 0.5, (tall - q.y) / tall));
      }
      // wooden doors: the leaves painted (one colour a facade), the lighter stone or white surround in
      // the trim's; glass, garage and steel doors grey as drawn
      vec3 doorColour(float k, float lum, vec3 trim) {
        float l = toLinear(vec3(lum)).x;
        bool wooden = k == OP_DOOR_WOOD || k == OP_DOOR_PORTAL || k == OP_DOOR_PLANK || k == OP_DOOR_DOUBLE || k == OP_DOOR_VIC;
        if (!wooden) return vec3(l * 1.1);
        float hd = seeded(vColor + vNormal * 0.37, 12.9);
        vec3 paint = vStyle.x > 2.5 ? slot(16, hd) : leafTone(hd);
        float wood = 1.0 - smoothstep(0.56, 0.77, lum);
        return mix(trim * l / 0.68, paint * (0.32 + l / 0.29), wood);
      }
      // 4×4 ordered dither: screen-door transparency without sorting
      float bayer(vec2 p) {
        vec2 q = mod(floor(p), 4.0);
        int i = int(q.x + q.y * 4.0);
        float m[16] = float[16](0.0, 8.0, 2.0, 10.0, 12.0, 4.0, 14.0, 6.0, 3.0, 11.0, 1.0, 9.0, 15.0, 7.0, 13.0, 5.0);
        return (m[i] + 0.5) / 16.0;
      }
      // Broken glass where a bullet hit this very pane: x = crack lines, y = the hole, z = 1 if hit.
      // paneOff / pane match the style's glass box (city/modern offset + size, victorian sash, …).
      vec3 cracked(vec2 uv, vec2 cellM, vec2 paneOff, vec2 pane, vec3 n) {
        if (uShotCount == 0) return vec3(0.0);
        vec2 t = wallTangent();
        vec2 cell = floor(uv);
        vec2 p = (fract(uv) - 0.5) * cellM - paneOff;
        float w = max(0.005, max(fwidth(p.x), fwidth(p.y)) * 0.8);
        vec3 result = vec3(0.0);
        for (int i = 0; i < ${MAX_SHOTS}; i++) {
          if (i >= uShotCount) break;
          vec3 d = uShots[i].xyz - vWorld;
          if (dot(d, d) > 9.0 || abs(dot(d, n)) > 0.35) continue;
          vec2 suv = uv + vec2(dot(d.xz, t) / cellM.x, d.y / cellM.y);
          if (floor(suv) != cell) continue;
          vec2 sp = (fract(suv) - 0.5) * cellM - paneOff;
          // a little past the glass box: hits on the frame still kill the light
          if (abs(sp.x) > pane.x * 1.3 || abs(sp.y) > pane.y * 1.3) continue;
          float seed = uShots[i].w;
          vec2 q = p - sp;
          float r = length(q);
          float a = atan(q.y, q.x) / 6.2832 + 0.5;
          // spokes: uneven star of radial cracks
          float spokes = 7.0 + floor(seed * 4.0);
          float f = fract(a * spokes + seed * 3.7 + 0.08 * sin(r * 40.0 + seed * 9.0));
          float spoke = (1.0 - smoothstep(w, w * 2.0, min(f, 1.0 - f) * 6.2832 / spokes * r)) * (1.0 - smoothstep(0.35, 0.9, r));
          // broken rings between the spokes
          float rr = r / (0.07 + seed * 0.04) + 0.35 * sin(a * 6.2832 * 3.0 + seed * 11.0);
          float ring = (1.0 - smoothstep(w, w * 2.0, abs(fract(rr) - 0.5) * (0.07 + seed * 0.04)))
            * step(0.45, fract(a * spokes * 0.5 + seed * 5.0)) * step(0.04, r) * (1.0 - smoothstep(0.25, 0.5, r));
          float hole = 1.0 - smoothstep(0.022, 0.03, r);
          result = max(result, vec3(max(spoke, ring), hole, 1.0));
        }
        return result;
      }
      // Radial cracks in wall metres (futuristic ribbons have no UV window cell).
      // z = soft "near a hit" for mirror/night kill — not a hard rect fill (that read as a chalk patch).
      vec3 crackedMeters(vec3 n, float halfAlong, float halfUp) {
        if (uShotCount == 0) return vec3(0.0);
        vec3 t = normalize(cross(vec3(0.0, 1.0, 0.0), n));
        if (dot(t, t) < 1e-4) return vec3(0.0);
        vec3 result = vec3(0.0);
        for (int i = 0; i < ${MAX_SHOTS}; i++) {
          if (i >= uShotCount) break;
          vec3 d = uShots[i].xyz - vWorld;
          if (dot(d, d) > 9.0 || abs(dot(d, n)) > 0.45) continue;
          float along = -dot(d, t), up = -d.y;
          if (abs(along) > halfAlong || abs(up) > halfUp) continue;
          float seed = uShots[i].w;
          vec2 q = vec2(along, up);
          float r = length(q);
          float a = atan(q.y, q.x) / 6.2832 + 0.5;
          float w = 0.008;
          float spokes = 7.0 + floor(seed * 4.0);
          float f = fract(a * spokes + seed * 3.7 + 0.08 * sin(r * 40.0 + seed * 9.0));
          float spoke = (1.0 - smoothstep(w, w * 2.0, min(f, 1.0 - f) * 6.2832 / spokes * r)) * (1.0 - smoothstep(0.4, 1.0, r));
          float rr = r / (0.08 + seed * 0.05) + 0.35 * sin(a * 6.2832 * 3.0 + seed * 11.0);
          float ring = (1.0 - smoothstep(w, w * 2.0, abs(fract(rr) - 0.5) * (0.08 + seed * 0.05)))
            * step(0.45, fract(a * spokes * 0.5 + seed * 5.0)) * step(0.04, r) * (1.0 - smoothstep(0.3, 0.6, r));
          float hole = 1.0 - smoothstep(0.025, 0.04, r);
          float near = (1.0 - smoothstep(0.12, 0.7, r))
            * (1.0 - smoothstep(halfAlong * 0.85, halfAlong, abs(along)))
            * (1.0 - smoothstep(halfUp * 0.85, halfUp, abs(up)));
          result = max(result, vec3(max(spoke, ring), hole, max(max(spoke, ring), max(hole, near * 0.4))));
        }
        return result;
      }
      // A flame's colour by its heat: deep red at its edges, orange, yellow, near white at its heart
      // (well past white: the tone curve and the bloom make it blaze)
      vec3 fireTone(float heat) {
        vec3 c = mix(vec3(0.9, 0.08, 0.01), vec3(2.4, 0.5, 0.03), smoothstep(0.05, 0.45, heat));
        c = mix(c, vec3(3.4, 1.5, 0.2), smoothstep(0.55, 0.95, heat));
        return mix(c, vec3(4.2, 3.0, 1.2), smoothstep(1.0, 1.3, heat));
      }
      // The windows on fire and the burnt-out ones on this wall, in one pass over them. Each is a
      // real window (its glass's centre and half size, its wall's bearing: WorldTiles
      // fireFacadesNear), so everything is drawn in the wall's own metres about that opening,
      // whatever the skin drew there: emit - the flames (a furnace filling the opening, tongues
      // out over the lintel and up the wall) and the embers left behind; hole - the opening itself,
      // a black room once the glass has gone; soot - the fan it lays up the wall as it burns;
      // glow - its firelight on the wall around.
      void fireOnWall(vec3 n, out vec3 emit, out float hole, out float soot, out vec3 glow) {
        emit = vec3(0.0); hole = 0.0; soot = 0.0; glow = vec3(0.0);
        vec2 facing = normalize(n.xz);
        // the wall a pixel covers (m): edges soften by it, the flames' detail fades before it shimmers
        float px = max(length(dFdx(vWorld)), length(dFdy(vWorld)));
        float edge = max(px, 0.012);
        float coarse = smoothstep(0.1, 0.4, px);
        for (int i = 0; i < ${MAX_FIRES}; i++) {
          if (i >= uFireCount) break;
          vec4 f = uFires[i];
          vec3 d = vWorld - f.xyz;
          if (d.y < -7.0 || d.y > 10.5 || dot(d.xz, d.xz) > 45.0) continue;
          bool lit = f.w > 7.0;
          float bearing = lit ? f.w - 8.0 : f.w;
          vec2 outward = vec2(cos(bearing), sin(bearing));
          // its own wall only: not the one round the corner, not a parapet's back
          if (dot(facing, outward) < 0.6 || abs(dot(d.xz, outward)) > 0.4) continue;
          vec4 q = uFireInfo[i];
          vec2 hs = vec2(floor(q.x) / 64.0, fract(q.x) * 8.0);
          float side = d.z * outward.x - d.x * outward.y, along = abs(side), up = d.y;
          if (along > hs.x + 2.6 || up < -hs.y - 2.6 || up > hs.y + 6.0) continue;
          float sd = fract(f.x * 0.137 + f.z * 0.291 + f.y * 0.173);
          float inside = (1.0 - smoothstep(hs.x - edge, hs.x + edge, along))
            * smoothstep(-hs.y - edge, -hs.y + edge, up) * (1.0 - smoothstep(hs.y - edge, hs.y + edge, up));
          // above the lintel (m), and up the opening from its sill (0 … 1)
          float over = up - hs.y, rise = (up + hs.y) / (2.0 * hs.y);
          float sootAmount = q.y;
          if (lit) {
            float age = uClock - q.z;
            // catching in the first seconds, dying down in the last ten, breathing in between
            float grow = smoothstep(0.0, 3.0, age);
            float power = grow * mix(0.3, 1.0, 1.0 - smoothstep(q.w - 10.0, q.w, uClock))
              * (0.86 + 0.14 * sin(uClock * 1.7 + sd * 40.0));
            sootAmount = clamp((uClock - q.y) / ${glslFloat(FIRE_SOOT_S)}, 0.0, 1.0);
            // the tongues' reach over the lintel: two to three and a half metres, a window its own
            float reach = mix(2.0, 3.6, sd) * power;
            // only where a flame can be: the opening and the column over it (drift moves a tongue 0.65 m at most)
            if (over < reach * 1.35 && up > -hs.y - edge && along < max(hs.x + edge, (hs.x + 0.12) * 1.15 + 0.65)) {
              vec2 np = vec2(side * 2.4 + sd * 31.0, up * 1.3 - uClock * 3.2);
              // far off the noise would only alias: steady values there, and no cost
              float billow = 0.5, turb = 0.5, lick = 0.6;
              if (coarse < 1.0) {
                billow = vnoise(np);
                turb = mix(billow * 0.62 + vnoise(np * 2.6 + vec2(3.7, -uClock * 2.3)) * 0.38, 0.5, coarse);
                lick = mix(vnoise(vec2(side / hs.x * 1.3 + sd * 7.0 + uClock * 0.35, uClock * 1.1)), 0.6, coarse);
              }
              // in the opening a furnace: hottest at the sill, dark gaps rolling up through it;
              // until it has caught, only the foot of the opening burns
              float furnace = inside * clamp(power * (1.05 - 0.45 * rise) + (turb - 0.5) * 1.9, 0.0, 1.3)
                * (1.0 - smoothstep(grow * 1.3 - 0.3, grow * 1.3, rise));
              // over the lintel: tongues up the wall, each stretch of the opening's width reaching
              // its own height (which wanders), billowing sideways and torn apart towards the tips
              float k = over / max(reach * (0.45 + 0.85 * lick), 0.05), kk = clamp(k, 0.0, 1.0);
              float drift = (billow - 0.5) * 0.9 * kk + sin(uClock * 2.3 + sd * 20.0 + up * 1.1) * 0.2 * kk;
              float halfT = (hs.x + 0.12) * mix(1.15, 0.5, kk);
              float tongue = (1.0 - smoothstep(halfT * 0.55, halfT, abs(side - drift))) * smoothstep(-edge, edge, over)
                * clamp((1.0 - k) * 1.05 + (turb - 0.5) * (0.7 + 2.2 * kk), 0.0, 1.1) * smoothstep(0.0, 0.4, power);
              float heat = max(furnace, tongue);
              emit = max(emit, fireTone(heat) * smoothstep(0.03, 0.3, heat));
            }
            // the glass goes in the first second: behind the flames a black room
            hole = max(hole, inside * smoothstep(0.2, 1.4, age));
            // firelight on the wall round the opening and its flames, flickering
            float dr = length(max(vec2(along - hs.x, max(-hs.y - up, over - reach * 0.6)), 0.0));
            float flicker = 0.8 + 0.2 * sin(uClock * 11.0 + sd * 50.0) * sin(uClock * 7.3 + sd * 20.0);
            glow += vec3(0.9, 0.34, 0.07) * (power * flicker * max(0.0, 1.0 / (1.0 + dr * dr * 2.5) - 0.06));
          } else {
            hole = max(hole, inside);
            // embers in the burnt room, dimming out
            float cooling = 1.0 - smoothstep(0.0, 12.0, uClock - q.w);
            if (cooling > 0.0 && inside > 0.0) {
              float spots = vnoise(vec2(side * 6.0 + sd * 13.0, up * 6.0)) + 0.2 * sin(uClock * 2.1 + side * 5.0 + sd * 30.0);
              emit = max(emit, vec3(1.4, 0.28, 0.03)
                * (inside * cooling * smoothstep(0.68, 0.92, spots) * (1.0 - smoothstep(0.0, 0.6, rise)) * (1.0 - coarse)));
            }
          }
          if (sootAmount > 0.01) {
            // most of it in the first seconds
            sootAmount = sqrt(sootAmount);
            // a fan over the lintel, wider than the opening, tapering as it climbs four metres and
            // a half, streaked; and a rim round the rest of the frame
            float halfS = hs.x * mix(2.1, 0.6, smoothstep(0.3, 4.2, over)) + 0.35;
            float fan = (1.0 - smoothstep(halfS * 0.5, halfS, along))
              * smoothstep(-0.2, 0.15, over) * (1.0 - smoothstep(1.2, 4.6, over));
            float rim = (1.0 - smoothstep(0.0, 0.6, max(along - hs.x, -hs.y - up))) * step(over, 0.3) * 0.6;
            float streaks = 0.86 + 0.14 * sin(side * 4.3 + sd * 40.0 + 1.4 * sin(up * 0.9 + sd * 9.0));
            soot = max(soot, max(fan, rim) * streaks * sootAmount);
          }
        }
        soot = clamp(soot, 0.0, 1.0);
        // a wall of burning windows is no brighter than one's lintel; by day the sun outshines most of it
        glow = min(glow, vec3(1.1, 0.42, 0.09)) * (0.45 + 0.55 * uNight);
      }
      void main() {
        // fully / nearly fogged: skip window/skin/mirror work (Manhattan towers eat fill-rate)
        float fogDist = distance(vWorld, uCameraPos);
        bool relief = vWindowStart < -1.5;
        if (relief && fogDist > 125.0 && bayer(gl_FragCoord.xy) < smoothstep(125.0, 175.0, fogDist)) discard;
        float aerial = aerialDetail(fogDist, 340.0, 810.0);
        float fogAmt = 1.0 - (1.0 - hazeShare(fogDist, vWorld.y)) * uTileFade;
        if (fogAmt > 0.92) {
          gl_FragColor = linearToOutputTexel(vec4(skyLight((vWorld - uCameraPos) / fogDist), 1.0));
          return;
        }
        if (uXray > 0.5) {
          vec3 target = uCar + vec3(0.0, 1.2, 0.0);
          vec3 seg = target - uCameraPos;
          float t = dot(vWorld - uCameraPos, seg) / max(dot(seg, seg), 1e-3);
          if (t > 0.0 && t < 1.0) {
            float d = length(vWorld - (uCameraPos + seg * t));
            // only what really hides the car (about its size around the view line): a wider cone
            // dithered whole neighbouring houses beside the car, flickering as the camera moved
            float radius = mix(1.2, 3.5, t);
            float keep = mix(0.3, 1.0, smoothstep(radius * 0.4, radius * 1.5, d));
            keep = mix(1.0, keep, smoothstep(0.02, 0.2, t) * (1.0 - smoothstep(0.85, 1.0, t)));
            if (bayer(gl_FragCoord.xy) > keep) discard;
          }
        }
        vec3 albedo = vPigment.rgb;
        float broken = 0.0;
        bool fireNearby = uFireCount > 0 && inEffectBounds(uFireBounds);
        bool shotNearby = uShotCount > 0 && inEffectBounds(uShotBounds);
        // Most cities use a single style. Let the compiler discard the other
        // window layouts before optimizing this large fragment shader.
        #ifdef FACADE_SKIN
        float skin = float(FACADE_SKIN);
        #else
        float skin = vStyle.x;
        #endif
        skinBank = max(0, int(skin + 0.5) - 1);
        vec4 skinOpt = skin > 0.5 ? uSkinOpt[skinBank] : vec4(0.38, 0.0, 0.0, 0.0);
        float hb = seeded(vColor, 0.0), hb2 = seeded(vColor, 3.7), hb3 = seeded(vColor, 7.1);
        // Storeys carry the finish round a corner even on a face too
        // narrow for an opening. Only the glass pass needs actual columns.
        bool storeys = vWin.y > 0.5;
        float floorM = storeys ? vWin.w : 3.4;
        bool roofFace = vNormal.y > 0.35;
        bool highRise = skin < 0.5 && vStyle.z >= ${glslFloat(HIGH_RISE_HEIGHT)};
        bool regional = vPigment.a < 0.0;
        bool limestone = vPigment.a < -1.5;
        bool courtyard = regional && vStyle.z < ${glslFloat(COURTYARD_LIMIT)};
        vec3 timber = hb2 < 0.24 ? vec3(0.038, 0.137, 0.128) : hb2 < 0.47 ? vec3(0.075, 0.12, 0.15) : vec3(0.16, 0.071, 0.038);
        bool mansard = roofFace && vWin.y < -1.5 && vWinSize.y > 0.5;
        vec3 skinGlass = vec3(0.0), skinFrame = vec3(0.0), skinTrim = vec3(0.0);
        // meters along the wall and up from its foot (window grid if any, else world)
        vec2 wallM = storeys ? vFacade.xy * vWin.zw : vec2(vWorld.x + vWorld.z, vHeight);
        float aboveFoot = storeys ? (vFacade.y - pavement(vFacade.x)) * floorM : vHeight;
        if (skin > 0.5) {
          skinGlass = glassTone(skinBank, vStyle.y);
          skinFrame = slot(8, hb3);
          skinTrim = slot(12, hb2);
        }
        float vicMaterial = vPigment.a;
        if (skin > 2.5) {
          if (roofFace) {
            if (aerial < 1.0 && uTexOn < 0.5) {
              float rows = step(0.44, abs(fract(vWorld.y / 0.32) - 0.5));
              albedo *= 1.0 - 0.07 * rows * (1.0 - smoothstep(0.02, 0.06, fwidth(vWorld.y))) * (1.0 - aerial);
            }
          } else if (aboveFoot < 0.6) {
            vicMaterial = 2.0;
            albedo = toLinear(vec3(0.56, 0.54, 0.51)) * (0.95 + 0.1 * hb);
          } else if (vicMaterial == 0.0 && fract(vStyle.y * 47.0) < 0.35 && wallM.y < floorM) {
            // A rusticated stucco ground floor under some brick frontages.
            vicMaterial = 1.0;
            float px = max(fwidth(wallM.x), fwidth(wallM.y));
            float detail = (1.0 - smoothstep(0.03, 0.09, px)) * (1.0 - aerial);
            albedo = skinTrim * (0.83 - 0.06 * step(0.46, abs(fract(wallM.y / 0.45) - 0.5)) * detail);
          }
        }
        if (skin > 0.5 && skin < 1.5 && !roofFace && vWin.x > 0.5) {
          // Accent bays run the full height. Only the ground floor has a horizontal accent.
          float type = modType();
          float hv = seeded(vColor, 77.7);
          float fx = vFacade.x, fy = vFacade.y, cols = vWin.x;
          if (hv < 0.18 && cols >= 4.0) {
            float inside = step(0.0, fx) * step(fx, cols);
            float strip = hv < 0.1
              ? step(abs(fx - cols * 0.5), 1.0)                                   // the middle two bays
              : step(min(fx, cols - fx), 1.0) * inside;                          // both end bays
            albedo = mix(albedo, slot(0, hb3), strip);
          } else if (hv < 0.55 || type == 2.0) {
            float detail = 1.0 - smoothstep(0.04, 0.12, fwidth(fy * vWin.w));
            if (type == 2.0 || hv < 0.42) albedo = mix(albedo, toLinear(vec3(0.23, 0.24, 0.25)), step(abs(fy - 1.0) * vWin.w, 0.2) * detail);
            else if (fy < 1.0) albedo *= 0.8;                                  // a darker ground floor
          }
        }
        if (skin < 0.5 && !roofFace && storeys) {
          // the city's own look: at most one division per facade, on about a third of the houses -
          // a cornice under the roof, a belt over the ground floor, a darker plinth band or a
          // marked ground floor; each archetype has its own
          float arch = cityArch();
          float hd = seeded(vColor, 41.9);
          float fy = vFacade.y;                       // floors from the window grid's foot
          float detail = 1.0 - smoothstep(0.04, 0.12, fwidth(fy * vWin.w));
          vec3 trim = toLinear(uFrame) * 0.97;
          if (displayWall()) {
            float band = (fy - 1.0) * vWin.w;
            albedo *= mix(0.94, 0.48, smoothstep(-0.2, 0.0, band));
            albedo = mix(albedo, trim, step(abs(band), 0.046) * detail);
          } else if (regional) {
            float course = (fract(fy + 0.5) - 0.5) * floorM;
            if (courtyard) {
              // A single faded wash at street level. Keep the plaster above quiet.
              if (fy < 1.0 && hb3 < 0.48) albedo *= vec3(0.88, 0.77, 0.7);
            } else {
              // Concrete slab edges and shaded spandrels between the floors.
              vec3 panel = hb2 < 0.36 ? vec3(0.17, 0.3, 0.3) : hb2 < 0.62 ? vec3(0.5, 0.23, 0.13) : albedo * 0.65;
              if (fy > 0.7) {
                albedo = mix(albedo, panel, (1.0 - smoothstep(0.48, 0.53, abs(course))) * detail);
                if (course < 0.0) albedo *= 0.56 + 0.44 * smoothstep(0.07, 0.45, -course);
                albedo = mix(albedo, vPigment.rgb * 1.12, step(abs(course), 0.105) * detail);
              }
            }
          } else if (highRise) {
            // A continuous stone fascia over a darker shop floor. Keep the joints at bay edges.
            float band = (fy - 1.0) * vWin.w;
            if (band < -0.08) albedo *= vec3(0.46, 0.50, 0.55);
            float joint = (0.5 - abs(fract(vFacade.x) - 0.5)) * vWin.z;
            albedo *= 1.0 - 0.27 * (1.0 - smoothstep(0.006, 0.023, joint)) * detail;
            albedo *= 1.0 - 0.44 * (1.0 - smoothstep(0.08, 0.24, abs(band + 0.08))) * detail;
            albedo = mix(albedo, trim, step(abs(band), 0.075) * detail);
          } else if (hd < 0.34) {
            float pick = arch == 1.0 ? 0.0 : arch == 4.0 ? 1.0 : arch == 3.0 ? 3.0 : arch == 2.0 ? 2.0 : floor(hd * 11.99);
            if (pick == 0.0) {
              // a flat cornice just under the roof (above the top row of windows)
              float band = step(vWin.y + 0.02, fy) * step(fy, vWin.y + 0.2);
              albedo = mix(albedo, trim, band * mix(0.6, 1.0, detail));
            } else if (pick == 1.0) {
              // a belt course between the ground and first floor
              float band = step(abs(fy - 1.0) * vWin.w, 0.1);
              albedo = mix(albedo, trim, band * detail);
            } else if (pick == 2.0) {
              // a contrasting plinth band along the foot
              albedo = mix(albedo, albedo * vec3(0.72, 0.7, 0.68), step(aboveFoot, 0.85));
            } else {
              // the ground floor marked: a touch darker, with a line above it
              if (fy < 1.0) albedo *= 0.88;
              albedo = mix(albedo, trim, step(abs(fy - 1.0) * vWin.w, 0.08) * detail);
            }
          }
        }
        // Shade under the roof edge and inside the flanking piers, without subdividing a wall.
        if (vWin.x > 0.5 && !roofFace && skin < 1.5) {
          float head = max(0.0, (vWin.y - vFacade.y) * floorM);
          float jamb = min(vFacade.x, vWin.x - vFacade.x) * vWin.z;
          albedo *= 0.75 + 0.25 * smoothstep(0.0, 0.55, head);
          if (skin < 0.5 && !regional && !highRise && hb3 < 0.55 && jamb < 0.12) {
            // Pale corner return with a narrow shadow on its inner edge.
            float line = smoothstep(0.02, 0.065, jamb);
            vec3 trim = toLinear(uFrame) * (0.92 - 0.29 * line);
            albedo = mix(albedo, trim, 1.0 - smoothstep(0.07, 0.12, jamb));
          }
          if (skin > 0.5 && hb3 < 0.64 && jamb < 0.0) albedo = slot(0, hb2);
        }
        // Follow the foot on slopes, before the opening pass so doors remain clear.
        if (!roofFace && storeys && skin < 1.5 && !relief) {
          float above = aboveFoot;
          float edge = skin < 0.5 && !highRise ? 0.68 : 0.42;
          if (above < edge) {
            vec3 base = skin < 0.5 && !highRise ? vec3(0.73, 0.67, 0.58) : vec3(0.42, 0.45, 0.48);
            if (regional) base = limestone ? vec3(0.76, 0.68, 0.55) : courtyard ? vec3(0.65, 0.48, 0.35) : vec3(0.56, 0.55, 0.5);
            albedo = toLinear(base) * (1.0 - 0.24 * smoothstep(edge - 0.14, edge, above));
            albedo *= 0.74 + 0.26 * smoothstep(0.0, 0.24, above) + 0.41 * smoothstep(edge - 0.055, edge - 0.04, above);
          }
        }
        // ---- materials: brick, plaster, stone, corrugated steel or concrete panels on the walls,
        // bitumen on flat roofs and barrel tiles on pitched ones, one per building from its seed and
        // style (slate on the victorian roofs); glass towers paint their own below. Mipmaps average a texture to
        // the house's tone far away, so it only stops where nothing of it shows any more.
        if (aerial < 0.98 && fogAmt < 0.9 && !(skin > 1.5 && skin < 2.5)) {
          vec3 nn = normalize(vNormal);
          float hm = seeded(vColor, 101.3);
          float m = 1.0;
          vec2 at = vec2(wallM.x, -wallM.y);
          if (roofFace) {
            if (nn.y > 0.97) { m = 4.0; at = vWorld.xz; }
            else {
              // tiles (slate on the victorian houses) in rows along the eaves, down the slope
              vec2 down = normalize(nn.xz);
              m = skin > 2.5 || mansard ? 7.0 : skin > 0.5 ? 8.0 : 5.0;
              at = vec2(dot(vWorld.xz, vec2(-down.y, down.x)), dot(vWorld.xz, down) / max(nn.y, 0.35));
            }
          } else if (regional) {
            m = courtyard ? (limestone && hb3 < 0.72 ? 2.0 : 1.0) : 6.0;
          } else if (skin > 2.5) {
            m = vicMaterial;
          } else {
            if (!storeys && vStyle.z < 8.0) m = hm < 0.4 ? 3.0 : hm < 0.7 ? 6.0 : 0.0;
            else if (highRise) m = hm < 0.65 ? 6.0 : 2.0;
            else if (skin > 0.5) {
              float type = modType();
              m = type == 0.0 ? (hm < 0.6 ? 1.0 : hm < 0.85 ? 6.0 : 0.0)
                : type == 1.0 ? (hm < 0.7 ? 6.0 : 2.0)
                : type == 2.0 ? (hm < 0.5 ? 6.0 : vStyle.z < 8.0 && hm < 0.8 ? 3.0 : 1.0)
                : type == 3.0 ? (hm < 0.7 ? 1.0 : 2.0)
                : (hm < 0.6 ? 2.0 : 6.0);
            } else {
              float arch = cityArch();
              m = storeys && aboveFoot < 0.68 ? 2.0 : arch == 1.0 ? (hm < 0.7 ? 1.0 : 2.0)
                : arch == 2.0 ? (hm < 0.85 ? 1.0 : 2.0)
                : arch == 3.0 ? (hm < 0.6 ? 1.0 : hm < 0.8 ? 6.0 : 0.0)
                : arch == 4.0 ? (hm < 0.45 ? 1.0 : hm < 0.75 ? 0.0 : 2.0)
                : 1.0;
            }
            // Let the paint show through stone and concrete. Fade the tint with the grain.
            float hc = seeded(vColor, 103.7);
            float tint = 1.0 - max(aerial, fogAmt);
            if (m == 0.0) albedo = mix(albedo, toLinear(hc < 0.5 ? vec3(0.62, 0.36, 0.31) : vec3(0.67, 0.46, 0.36)), 0.4 * tint);
            else if (m == 2.0) albedo = mix(albedo, toLinear(vec3(0.85, 0.8, 0.72)), 0.22 * tint);
            else if (m == 6.0) albedo = mix(albedo, vec3(0.72, 0.74, 0.76), 0.16 * tint);
          }
          if (m >= 0.0) albedo *= mix(materialShade(m, at), 1.0, max(aerial, fogAmt));
        }
        bool gridded = vWin.x > 0.5;
        if (skin > 2.5 && gridded) {
          // Quoins, recessed bed joints and sill courses. Keep the dressed limestone
          // of the bay distinct from the main brick wall even on a shaded street.
          float joint = abs(fract(wallM.y / 0.42) - 0.5);
          float edge = min(vFacade.x, vWin.x - vFacade.x) * vWin.z;
          float width = 0.08 + 0.1 * mod(floor(wallM.y / 0.42), 2.0);
          float course = fract(vFacade.y) * floorM;
          float close = 1.0 - smoothstep(0.055, 0.16, fwidth(wallM.y));
          if (relief || edge < width) {
            albedo = skinTrim * (0.88 - 0.2 * step(0.45, joint) * close);
          }
          if (course < 0.22 && (relief || edge >= width && hb2 < skinOpt.z)) {
            albedo = mix(albedo, skinTrim * (0.62 + 0.38 * smoothstep(0.0, 0.13, course)), close);
          }
          albedo *= 0.68 + 0.32 * smoothstep(0.0, 0.52, (vWin.y - vFacade.y) * floorM);
        }
        float wallRow = gridded ? floor(vFacade.y) : vHeight / 3.4;
        bool windowAboveTerrain = wallRow >= firstRow(gridded ? floor(vFacade.x) : 0.0);
        // The reveal, the window mask, the door and the night lights all
        // refer to the same column. Evaluate its layout just once.
        float doorTall = 0.0, doorId = -1.0;
        if (gridded && vFacade.y < 1.2 && (skin < 1.5 || skin > 2.5))
          doorId = doorColumn(floor(vFacade.x), skin, doorTall);
        bool doorCell = wallRow < 1.0 && doorId >= 0.0;
        float paneDetail = 0.0;
        float paneVisible = 1.0;
        vec2 paneShift = vec2(0.0);
        if (gridded && uPaneDetail > 0.0) {
          vec3 ray = vWorld - uCameraPos;
          // Horizontal range in metres, independent of the height of the window.
          float radius2 = dot(ray.xz, ray.xz);
          paneDetail = uPaneDetail * (1.0 - smoothstep(60.0 * 60.0 * uMapReach * uMapReach, 100.0 * 100.0 * uMapReach * uMapReach, radius2));
          if (paneDetail > 0.0) {
            // Limit the shift at grazing angles, including when the camera clips a wall.
            float facing = max(abs(dot(ray, vNormal)), 0.26 * fogDist + 0.001);
            paneShift = vec2(dot(ray.xz, wallTangent()), ray.y) * (0.08 / facing);
          }
        }
        vec2 gridPixel = fwidth(vFacade.xy);
        float simplePane = 0.0;
        float litPane = 0.0;
        float farN = max(smoothstep(0.18, 0.45, max(gridPixel.x, gridPixel.y)), aerial);
        if (gridded && windowAboveTerrain && (skin < 1.5 || skin > 2.5)) {
          vec2 uv = vFacade.xy;
          if (uv.x >= 0.0 && uv.x < vWin.x && uv.y < vWin.y) {
            vec3 frame = skin > 0.5 ? skinFrame : toLinear(uFrame);
            float hg = seeded(vColor, 13.3);
            vec3 cityGlass = hg < 0.3 ? uGlass0 : hg < 0.6 ? uGlass1 : hg < 0.8 ? uGlass3 : uGlass2;
            vec3 glass = skin > 0.5 ? skinGlass * 0.85 : mix(toLinear(cityGlass), vec3(0.046, 0.092, 0.14), 0.51);
            if (courtyard) frame = timber;
            if (highRise) {
              frame = mix(vec3(0.038, 0.05, 0.066), vec3(0.28, 0.29, 0.29), hb2);
              glass = mix(glass, vec3(0.046, 0.128, 0.20), 0.56);
            }
            vec2 cellM = vWin.zw;
            // Fade fine frames into the filtered grid, keeping the panes visible
            // down to one pixel per cell, including on oblique street fronts.
            float far = max(
              smoothstep(0.16, 0.4, max(gridPixel.x, gridPixel.y)),
              max(fogAmt * 1.15, aerial)
            );
            if (far > 0.0) simplePane = windowCoverage(uv, clamp(vWinSize / cellM, 0.0, 1.0), gridPixel);
            vec3 simple = mix(albedo, mix(frame, glass, 0.72), simplePane);
            if (far >= 1.0 && (uNight <= 0.01 || farN >= 1.0)) {
              albedo = simple;
            } else {
              CityWin cwAvg;
              ModWin mwAvg;
              // One window family across the public floor. The storeys
              // above keep the house's regular windows and balconies.
              bool lobby = signedEntrance() && floor(uv.y) == 0.0;
              bool useCity = lobby || skin < 0.5 || displayWall();
              bool useMod = !useCity && skin < 1.5;
              bool exitToBalcony = balconyAt(floor(uv), skin);
              if (exitToBalcony) {
                // Fit the complete glazed leaves between the slab and the lintel.
                // The enclosing frame has its own bottom rail, no extra sill.
                float height = min(${glslFloat(BALCONY_DOOR.height)}, cellM.y - ${glslFloat(BALCONY_DOOR.headroom)});
                vec2 full = vec2(min(cellM.x * ${glslFloat(BALCONY_DOOR.widthRatio)}, height * openingAspect(OP_DOOR_GLASS)), height);
                vec4 pb = openingPane(OP_DOOR_GLASS);
                vec2 extent = full * (pb.zw - pb.xy) * 0.5;
                float y = ${glslFloat(BALCONY_DOOR.threshold)} + height * (1.0 - 0.5 * (pb.y + pb.w)) - cellM.y * 0.5;
                cwAvg = CityWin(extent, vec2(0.0, y), 1.0, 7.0);
                mwAvg = ModWin(extent, vec2(0.0, y), 1.0, 4.0);
              } else if (useCity) cwAvg = cityWindow(floor(uv), cellM, vWinSize, vWin.x, lobby);
              else if (useMod) mwAvg = modernWindow(floor(uv), cellM, vWinSize, vWin.x);
              vec2 p = (fract(uv) - 0.5) * cellM;
              vec2 aa = max(gridPixel * cellM, vec2(1e-4)) * 0.75;
              float f = box(p, vWinSize * 0.5, aa);
              float g = box(p, vWinSize * 0.46, aa);
              vec3 framePaint = frame;
              vec4 sash;
              if (exitToBalcony) {
                vec2 q = p - cwAvg.off;
                if (uTexOn > 0.5) {
                  vec3 leaf = openingGlass(OP_DOOR_GLASS, q, cwAvg.size);
                  g = leaf.g; f = leaf.b;
                  framePaint *= (useCity ? 0.54 : 0.68) + leaf.r;
                } else {
                  g = box(q, cwAvg.size, aa) * smoothstep(0.025 - aa.x, 0.025 + aa.x, abs(q.x));
                  f = box(q, cwAvg.size + 0.06, aa);
                }
              } else if (skin > 2.5 && !useCity) {
                // victorian: taller, narrower sash windows in white or cream surrounds,
                // a lintel above and a sill below, string courses on some houses, doors below
                vec2 ws = vWinSize * vec2(0.8, 1.06);
                sash = vec4(ws * 0.46, 0.0, 0.0);
                f = box(p, ws * 0.5 + 0.04, aa);
                g = box(p, sash.xy, aa);
                float keep = uTexOn > 0.5 && doorCell ? 0.0 : 1.0;
                // Carry the stone beyond the picture, with a shadow cast by the lintel.
                if (keep > 0.5) {
                  float surround = box(p, ws * 0.5 + vec2(0.15, 0.12), aa);
                  float lintel = box(p - vec2(0.0, ws.y * 0.5 + 0.13), vec2(ws.x * 0.5 + 0.23, 0.10), aa);
                  float sill = box(p - vec2(0.0, -ws.y * 0.5 - 0.12), vec2(ws.x * 0.5 + 0.16, 0.05), aa);
                  float shade = box(p + vec2(0.05, 0.12), ws * 0.5 + vec2(0.20, 0.19), aa + 0.06);
                  float mould = 0.87 + lintel * 0.23 + sill * 0.16;
                  albedo = mix(albedo * (1.0 - shade * 0.49), skinTrim * mould, max(surround, max(lintel, sill)));
                }
                if (uTexOn > 0.5) {
                  // the window picture, its sashes in the frame colour; the doors are pictures
                  // standing on the ground (below)
                  float k = vicPicture();
                  sash = fitOpening(k, sash.xy, sash.zw, cellM);
                  vec3 pic = openingGlass(k, p - sash.zw, sash.xy);
                  g = pic.g; f = pic.b;
                  framePaint *= toLinear(vec3(pic.r)).x / 0.6;
                  if (keep < 0.5) { f = 0.0; g = 0.0; }
                } else {
                  float barDetail = 1.0 - smoothstep(0.012, 0.03, max(fwidth(p.x), fwidth(p.y)));
                  float bars = max(step(abs(p.x), 0.03), step(abs(p.y + ws.y * 0.06), 0.035)) * barDetail;
                  glass = mix(glass, frame, bars);
                }
                if (uTexOn < 0.5 && floor(uv.y) == 0.0 && mod(floor(uv.x) + floor(hb * 7.0), 5.0) == 0.0) {
                  vec2 door = vec2(min(0.6, cellM.x * 0.32), min(1.15, cellM.y * 0.4));
                  float d = box(p - vec2(0.0, -cellM.y * 0.5 + door.y + 0.05), door, aa);
                  float frameD = box(p - vec2(0.0, -cellM.y * 0.5 + door.y + 0.05), door + 0.1, aa);
                  albedo = mix(albedo, skinTrim, frameD);
                  albedo = mix(albedo, slot(16, fract(hb * 13.0)), d);
                  f = 0.0; g = 0.0;
                }

              } else if (useMod) {
                float k = uTexOn > 0.5 ? modPicture(mwAvg, floor(uv)) : -1.0;
                if (k >= 0.0 && k != OP_RIBBON) {
                  vec4 fit = fitOpening(k, mwAvg.size, mwAvg.off, cellM);
                  mwAvg.size = fit.xy; mwAvg.off = fit.zw;
                }
                vec2 q = p - mwAvg.off;
                g = box(q, mwAvg.size, aa) * mwAvg.open;
                f = mwAvg.kind == 0.0 ? box(q, mwAvg.size + 0.04, aa) * mwAvg.open : 0.0;
                if (k >= 0.0) {
                  // a ribbon repeats along the wall, across the bays
                  vec3 pic = (k == OP_RIBBON ? ribbonPicture(q.y, mwAvg.size.y, wallM.x, cellM.x) : openingGlass(k, q, mwAvg.size)) * mwAvg.open;
                  g = pic.g; f = pic.b;
                  framePaint *= toLinear(vec3(pic.r)).x / 0.6;
                } else if (mwAvg.kind == 2.0) {
                  vec3 recess = albedo * 0.3;
                  float slab = step(q.y, -mwAvg.size.y + 0.1);
                  float rail = step(abs(q.y + mwAvg.size.y - 1.0), 0.035);
                  glass = mix(mix(recess, albedo * 0.9, slab), frame, rail);
                } else if (mwAvg.kind == 3.0) {
                  glass *= 0.62;
                }
                float hbal = seeded(vColor, 71.1);
                if (k < 0.0 && modType() == 0.0 && hbal < 0.1 && floor(uv.y) > 0.0 && mwAvg.kind == 0.0 && mwAvg.open > 0.5
                    && abs(floor(uv.x) - (vWin.x - 1.0) * 0.5) < 0.6) {
                  vec2 bal = vec2(mwAvg.size.x + 0.35, 0.07);
                  float plate = box(q - vec2(0.0, -mwAvg.size.y - 0.05), bal, aa);
                  float railing = box(q - vec2(0.0, -mwAvg.size.y + 0.9), vec2(bal.x, 0.03), aa)
                    + box(vec2(abs(q.x) - bal.x, q.y + mwAvg.size.y - 0.45), vec2(0.03, 0.47), aa);
                  albedo = mix(albedo, frame, max(plate, min(1.0, railing)));
                  glass = mix(glass, frame, min(1.0, railing));
                }
              } else if (useCity && cwAvg.kind == 8.0) {
                vec2 halfPane = cwAvg.size;
                vec2 reveal = halfPane + min(vec2(0.16), cellM * 0.46 - halfPane);
                float surround = doorCell && uTexOn > 0.5 ? 0.0 : box(p, reveal, aa) * cwAvg.open;
                float shade = smoothstep(-0.06, 0.05, max(-p.x - halfPane.x, p.y - halfPane.y));
                albedo = mix(albedo, vPigment.rgb * (0.92 - 0.59 * shade), surround);
                framePaint = courtyard ? timber : vec3(0.08, 0.1, 0.11);
                f = box(p, halfPane + 0.065, aa) * cwAvg.open;
                g = box(p, halfPane, aa) * cwAvg.open;
                float bar = 1.0 - smoothstep(0.018 - aa.x, 0.033 + aa.x, abs(p.x));
                if (courtyard && fract(vStyle.y * 17.0) < (limestone ? 0.18 : 0.66)) {
                  // A diamond screen over the transom leaves the main panes clear.
                  float y = p.y - halfPane.y * 0.43;
                  vec2 lattice = abs(fract(vec2(p.x + y, p.x - y) / 0.225 + 0.5) - 0.5);
                  float fine = 1.0 - smoothstep(0.014, 0.064, max(aa.x, aa.y));
                  float screen = 1.0 - smoothstep(0.045, 0.108, min(lattice.x, lattice.y));
                  bar = max(bar, max(1.0 - smoothstep(0.02, 0.04 + aa.y, abs(y)), step(0.0, y) * mix(0.28, screen, fine)));
                }
                g *= 1.0 - bar;
              } else if (useCity && uTexOn > 0.5) {
                // the window pictures, their frames in the house's frame colour (dark on a few
                // framed ones), the shutters in its shutter colour
                float k = cityPicture(cwAvg, floor(uv));
                vec4 fit = fitOpening(k, cwAvg.size, cwAvg.off, cellM);
                cwAvg.size = fit.xy; cwAvg.off = fit.zw;
                vec2 q = p - cwAvg.off;
                vec3 pic = openingGlass(k, q, cwAvg.size) * cwAvg.open;
                g = pic.g; f = pic.b;
                float hk = seeded(vColor, 23.3);
                if (cwAvg.kind == 2.0 && hk < 0.12) framePaint = albedo * 0.55;
                if (k == OP_PT_SHUTTERS || k == OP_OLD_SHUTTERS) framePaint = mix(framePaint, leafTone(hk), step(cwAvg.size.x * 1.08, abs(q.x)) * step(abs(q.y), cwAvg.size.y * 1.02));
                framePaint *= toLinear(vec3(pic.r)).x / 0.6;
              } else if (useCity) {
                vec2 q = p - cwAvg.off;
                g = box(q, cwAvg.size, aa) * cwAvg.open;
                float kind = cwAvg.kind;
                float hk = seeded(vColor, 23.3);
                if (kind == 2.0) {
                  f = box(q, cwAvg.size + 0.11, aa) * cwAvg.open;
                  if (hk < 0.12) framePaint = albedo * 0.55;
                } else {
                  f = box(q, cwAvg.size + 0.045, aa) * cwAvg.open;
                }
                if (kind == 3.0) {
                  vec3 leaf = leafTone(hk);
                  float sw = cwAvg.size.x * 0.55;
                  float leaves = box(vec2(abs(q.x) - (cwAvg.size.x + 0.06 + sw), q.y), vec2(sw, cwAvg.size.y + 0.04), aa) * cwAvg.open;
                  albedo = mix(albedo, leaf, leaves);
                }
                if (kind == 4.0 && floor(uv.y) > 0.0) {
                  float rail = step(abs(q.y + cwAvg.size.y - 0.95), 0.035) + step(abs(q.y + cwAvg.size.y - 0.08), 0.03);
                  glass = mix(glass, toLinear(vec3(0.16, 0.17, 0.18)), min(1.0, rail));
                }
              }
              if ((useCity || useMod) && !doorCell) {
                vec2 extent = useCity ? cwAvg.size : mwAvg.size;
                vec2 off = useCity ? cwAvg.off : mwAvg.off;
                float openBay = useCity ? cwAvg.open : mwAvg.open;
                float reveal = box(p - off + vec2(0.04, 0.07), extent + 0.13, aa + 0.06);
                albedo *= 1.0 - 0.42 * reveal * openBay;
                bool shop = useCity ? cwAvg.kind == 6.0 : mwAvg.kind == 3.0;
                if (shop) {
                  // Fit the metal head to the whole shop picture. A bar spanning the
                  // grid cell would stick out into the stone piers on either side.
                  vec2 q = p - off;
                  vec4 pb = openingPane(OP_SHOPFRONT);
                  vec2 pic = 2.0 * extent / (pb.zw - pb.xy);
                  vec2 outside = uTexOn > 0.5 ? vec2(0.5 * pic.x, extent.y + pb.y * pic.y) : extent;
                  float casing = box(q, extent + 0.066, aa);
                  albedo = mix(albedo, frame * 0.72, casing);
                  float cap = box(q - vec2(0.0, outside.y), vec2(outside.x, 0.045), aa);
                  albedo = mix(albedo, vec3(0.17, 0.19, 0.22), cap);
                  if (extent.x > 1.28) {
                    float post = box(q, vec2(0.027, extent.y), aa);
                    g *= 1.0 - post;
                    f = max(f, post);
                  }
                } else if (useCity && (cwAvg.kind < 4.0 || (cwAvg.kind == 8.0 && courtyard && hb > 0.38)) && openBay > 0.5) {
                  // Projecting stone sill with a sunlit lip and a soft contact shadow.
                  float width = min(extent.x + 0.16, 0.46 * cellM.x);
                  float y = p.y - max(-0.43 * cellM.y, off.y - extent.y - 0.13);
                  float shade = box(vec2(p.x + 0.035, y + 0.073), vec2(width, 0.059), aa + 0.045);
                  float sill = box(vec2(p.x, y), vec2(width, 0.049), aa);
                  vec3 stone = courtyard ? vPigment.rgb * 1.12 : frame;
                  albedo = mix(albedo * (1.0 - 0.42 * shade), stone * (0.67 + 0.4 * smoothstep(0.0, 0.035, y)), sill);
                }
              }
              // a door at the foot of the column takes the ground-floor cell instead of its window
              // (drawn below, on the ground)
              if (uTexOn > 0.5 && (useCity || useMod) && doorCell) {
                f = 0.0; g = 0.0;
              }
              // Reuse the pane mask for night lighting. Rebuilding the same
              // window here and again after lighting doubles the inlined GLSL.
              litPane = g;
              if (uTexOn < 0.5) {
                if (skin > 2.5 && !useCity) litPane = box(p, vWinSize * 0.46, aa);
                else if (useMod && mwAvg.kind == 2.0) litPane = 0.0;
              }
              // glass hit box must match what this skin actually drew (offset + size)
              vec2 paneOff = vec2(0.0);
              vec2 paneHalf = vWinSize * 0.46;
              if (useCity) { paneOff = cwAvg.off; paneHalf = cwAvg.size; }
              else if (useMod) { paneOff = mwAvg.off; paneHalf = mwAvg.size; }
              else if (skin > 2.5) paneHalf = vWinSize * vec2(0.8, 1.06) * 0.46;
              vec3 crack = vec3(0.0);
              if (shotNearby) crack = cracked(uv, cellM, paneOff, paneHalf, normalize(vNormal));
              broken = crack.z * g;
              // cracks tint with the glass — chalk-white webs read as a pasted sticker
              // Head shadow, sky gradient and a little variation between panes. The
              // raster's glass channel still owns the silhouette and all mullions.
              float py = (p.y - paneOff.y) / max(paneHalf.y, 0.01);
              float sky = clamp(0.96 + 0.34 * py - 0.55 * smoothstep(0.7, 1.0, py), 0.52, 1.26);
              if (useMod && mwAvg.kind == 1.0) glass *= 1.2;
              vec3 pane = glass * (sky - 0.2 * crack.z);
              vec3 crackCol = mix(glass * 1.08, vec3(0.38, 0.4, 0.42), 0.42);
              pane = mix(pane, crackCol, crack.x * 0.88);
              pane = mix(pane, vec3(0.01), crack.y);
              if (g > 0.0 && paneDetail > 0.0) {
                if (skin > 2.5 && !useCity) { paneHalf = sash.xy; paneOff = sash.zw; }
                vec2 q = p - paneOff;
                // Stable daylight differences between rooms. The picture mask keeps
                // the blinds behind the frame and out of shopfronts and balconies.
                float room = windowSeed(floor(uv));
                pane *= 1.0 + (room - 0.5) * 0.48 * paneDetail;
                bool display = useCity ? cwAvg.kind == 6.0 : useMod && mwAvg.kind == 3.0;
                if (display && crack.z == 0.0) {
                  vec3 inside = shopInterior(paneShift / 0.08, aa);
                  float transmission = paneDetail * (0.75 - 0.4 * smoothstep(0.1, 0.3, length(paneShift)));
                  pane = mix(pane, inside, transmission);
                  litPane *= mix(1.0, 0.32 + inside.r, transmission);
                }
                bool blind = useCity ? cwAvg.kind < 6.0 || cwAvg.kind == 8.0 : useMod && mwAvg.kind == 0.0;
                if (blind && room < 0.24 && crack.z == 0.0) {
                  float fabric = smoothstep(0.34 - aa.y, 0.34 + aa.y, q.y + paneHalf.y * (0.96 - 5.0 * room));
                  float weave = cos(q.y * 85.0) * (1.0 - smoothstep(0.012, 0.036, aa.y));
                  pane = mix(pane, vec3(0.28, 0.29, 0.28) * (1.0 + 0.12 * weave), 0.66 * fabric * paneDetail);
                }
                if (useMod && mwAvg.kind == 1.0 && uTexOn > 0.5) {
                  float pitch = ribbonPitch(paneHalf.y, cellM.x);
                  q.x = mod(wallM.x, pitch) - 0.5 * pitch;
                  paneHalf.x = 0.46 * pitch;
                }
                pane = recessedPane(pane, frame, q, paneHalf, aa, paneShift, paneDetail, paneVisible);
              }
              vec3 sharp = mix(mix(albedo, framePaint, f), pane, g);
              albedo = mix(sharp, simple, min(1.0, far));
            }
          }
        }
        // ---- futuristic (perf-first): keep the look, ditch heavy mirror/atan fill-rate
        float mirror = 0.0;
        vec3 futureLit = vec3(0.0);
        if (skin > 1.5 && skin < 2.5) {
          float kind = seeded(vColor, 11.3);
          float floorH = gridded ? vWin.w : 3.4;
          float far = max(smoothstep(0.16, 0.56, max(fwidth(wallM.x), fwidth(wallM.y)) / floorH), max(fogAmt, aerial));
          vec3 steel = albedo;
          vec3 pane = skinGlass;
          if (roofFace) {
            if (far < 0.98) albedo *= mix(materialShade(6.0, vWorld.xz), 1.0, far);
          } else if (!gridded) {
            albedo = steel * materialShade(8.0, vec2(wallM.x, -wallM.y));
          } else {
            // Same layout as futureLayout() in facadeGlass.ts. Centre an integral
            // run of panes between the real corners and keep the last row whole.
            float cuts = floor(mod(vFacade.z + 0.5, ${glslFloat(SIGNED_ENTRY)}) * 0.25);
            float inset = mod(cuts, 64.0) * vWin.z / 128.0;
            float rise = 1.0 - floor(cuts / 64.0) / 128.0;
            float fy = fract(vFacade.y) / rise;
            float wallLen = vWin.x * vWin.z;
            float split = 0.28 + hb2 * 0.12;
            bool curtain = kind < 0.4;
            bool ribbon = !curtain && kind < 0.7;
            bool pictures = uTexOn > 0.5;
            vec4 strip = openingPane(OP_RIBBON);
            float pitch = 0.95 + hb2 * 0.5;
            if (curtain) pitch = pictures ? rise * floorH * openingAspect(OP_FUT_CURTAIN) / 5.0 : 1.6 + floor(hb2 * 2.0) * 0.55;
            if (ribbon) pitch = pictures ? (0.92 - split) * rise * floorH * openingAspect(OP_RIBBON) / ((strip.w - strip.y) * 6.0) : 1.4;
            float available = wallLen - 2.0 * inset;
            pitch = min(pitch, available);
            float count = floor((available + 0.0001) / pitch);
            float axis = wallM.x - wallLen * 0.5;
            float x = axis / pitch + count * 0.5;
            float col = floor(x);
            float along = (col - count * 0.5) * pitch + wallLen * 0.5;
            bool bay = col >= 0.0 && col < count && wallRow < vWin.y && fy < 1.0;
            if (bay && vWindowStart >= 0.0) {
              // A panel can straddle two or more columns on a slope. Either
              // both ends clear the ground, or the whole panel stays solid.
              float first = floor((along + 0.001) / vWin.z);
              float last = floor((along + pitch - 0.001) / vWin.z);
              bay = wallRow >= max(firstRow(first), firstRow(last));
            } else if (!windowAboveTerrain) bay = false;
            float span = 2.0 + mod(count, 2.0);
            float halfEntry = span * pitch * 0.5;
            float ground = pavement(vWin.x * 0.5);
            float entryH = (0.91 * rise - ground) * floorH;
            bool fits = signedEntrance() || displayFront() ? vWin.x >= 2.0 : vWin.x >= 3.0 && wallLen >= 6.0;
            bool entry = pictures && vStyle.w >= 0.0 && wallRow <= 0.0 && fits && count >= span
              && abs(axis) <= halfEntry && (signedEntrance() || (ground * floorH >= -2.2 && entryH > 2.12
              && (displayWall() ? displayFront() : seeded(vColor + vNormal * 0.37, 8.1) < 0.42)));
            if (entry) bay = false;

            float glass = 0.0;
            float u = fract(x);
            float side = abs(u - 0.5);
            pane *= 0.34 + 0.99 * fy - 0.65 * smoothstep(0.79, 1.0, fy);
            vec3 panel = steel;
            if (far > 0.55) {
              if (bay) glass = curtain ? step(fy, 0.8) : step(0.35, fy) * step(fy, 0.9);
            } else {
              panel *= materialShade(8.0, vec2(wallM.x, -wallM.y));
              if (wallRow <= 0.0 && vFacade.y < rise * 0.94) panel *= vec3(0.21, 0.27, 0.34);
              if (bay && curtain) {
                if (pictures) {
                  vec3 pic = openingAt(OP_FUT_CURTAIN, vec2(fract(x / 5.0), 1.0 - fy));
                  glass = pic.g;
                  panel *= mix(0.26, 0.94, pic.r);
                } else glass = step(side, 0.46) * step(0.04, fy) * step(fy, 0.96);
              } else if (bay && ribbon && fy >= split && fy <= 0.92) {
                if (pictures) {
                  float sv = mix(strip.w, strip.y, (fy - split) / (0.92 - split));
                  vec3 pic = openingAt(OP_RIBBON, vec2(fract(x / 6.0), sv));
                  glass = pic.g;
                  panel *= mix(0.035, 0.28, pic.r);
                } else glass = step(side, 0.46);
              } else if (bay && !ribbon && !curtain && side < 0.32 && fy >= 0.36 && fy <= 0.84) {
                // A complete framed unit, including its transoms and metal sill.
                vec2 uv = vec2((u - 0.18) / 0.64, (0.84 - fy) / 0.48);
                vec3 pic = openingAt(OP_CURTAIN6, uv);
                glass = pictures ? pic.g : 1.0;
                panel *= 0.025 + 0.13 * pic.r;
              }
              float variation = fract(col * 0.432 + wallRow * 0.219 + hb3);
              pane *= (0.77 + 0.4 * variation) * (1.0 - 0.58 * smoothstep(0.39, 0.48, side));
            }
            mirror = glass * 0.057;
            futureLit = glowTone(hb2) * step(0.7, hb3) * glass * 0.46;
            vec2 aa = max(fwidth(vFacade.xy) * vWin.zw, vec2(1e-4)) * 0.75;
            if (paneDetail > 0.0 && glass > 0.0 && far <= 0.55) {
              // Panel bounds follow futureLayout in facadeGlass.ts.
              vec2 bounds = ribbon ? vec2(split, 0.92) : vec2(0.36, 0.84);
              float width = ribbon || curtain ? 0.46 : 0.32;
              if (curtain) bounds = pictures ? 1.0 - openingPane(OP_FUT_CURTAIN).wy : vec2(0.04, 0.96);
              else if (!ribbon && pictures) {
                vec4 pb = openingPane(OP_CURTAIN6);
                width *= pb.z - pb.x;
                bounds = 0.84 - 0.48 * pb.wy;
              }
              vec2 q = vec2((u - 0.5) * pitch, (fy - 0.5 * (bounds.x + bounds.y)) * rise * floorH);
              vec2 halfSize = vec2(width * pitch, 0.5 * (bounds.y - bounds.x) * rise * floorH);
              pane = recessedPane(pane, vec3(0.12, 0.17, 0.23), q, halfSize, aa, paneShift, paneDetail, paneVisible);
              mirror *= paneVisible;
              futureLit *= paneVisible;
            }
            albedo = mix(panel, pane, glass);

            // Reserve whole ground-floor modules for the lobby. Align the
            // double door, inset, canopy and the lit spine on one axis.
            if (far <= 0.55) {
              float stripe = 10.0;
              float head = (vFacade.y - vWin.y) * floorH;
              if (hb3 < 0.68) stripe = abs(head - 0.08);
              if (count >= 5.0 && (kind >= 0.7 || hb < 0.42)) {
                float dx = abs(axis) - halfEntry;
                if (dx < 0.0) albedo = mix(vec3(0.011, 0.027, 0.052), pane * 0.86, glass);
                stripe = min(stripe, abs(dx));
              } else if (hb2 < 0.86) {
                float dx = abs(axis) - wallLen * 0.5;
                if (dx > 0.0) {
                  stripe = min(stripe, abs(dx - 0.16));
                  albedo = mix(vec3(0.018, 0.053, 0.094), steel, smoothstep(0.35, 0.51, dx));
                }
              }
              if (entry) {
                float y = (vFacade.y - ground) * floorH;
                float clearH = signedEntrance() ? min(${glslFloat(SHOP_DOOR_HEIGHT + STEP_RISE)}, (1.0 - ground) * floorH - ${glslFloat(SIGN_HEADROOM)}) : min(2.84, entryH - 0.18);
                float tall = min(clearH, (halfEntry * 2.0 - 0.33) / openingAspect(OP_DOOR_GLASS));
                float lintel = y - tall;
                float edge = halfEntry - abs(axis);
                vec3 portal = vec3(0.031, 0.066, 0.096) * (0.58 + 0.42 * smoothstep(0.0, 0.35, edge));
                if (edge < 0.14 || lintel > 0.06) portal = steel * (lintel > 0.21 ? 0.74 : 0.51);
                else if (lintel > -0.085) portal *= 0.53;
                vec3 pic = doorPicture(OP_DOOR_GLASS, vec2(axis, y), 2.0 * halfEntry, tall);
                vec3 leaf = mix(vec3(0.25, 0.31, 0.36) * pic.r, vec3(0.018, 0.10, 0.19) * (0.55 + 0.7 * y / tall), pic.g);
                albedo = mix(portal, leaf, pic.b);
                mirror = 0.0;
                futureLit = vec3(0.0);
                stripe = abs(lintel - 0.14);
              }
              float lamp = (1.0 - smoothstep(0.036, 0.088, stripe)) * (1.0 - far);
              float halo = (1.0 - smoothstep(0.04, 0.29, stripe)) * 0.22 * (1.0 - far);
              vec3 stripLight = stripTone();
              albedo = mix(albedo, stripLight, lamp) + stripLight * halo;
              futureLit += stripLight * (lamp + halo);
            }
          }
          // city-grid cracks do not match ribbons — re-test on glass bands only
          broken = 0.0;
          if (!roofFace && mirror > 0.02) {
            vec3 nrm = normalize(vNormal);
            if (shotNearby) {
              vec3 crack = crackedMeters(nrm, 0.55, 0.45);
              float mark = max(crack.x, crack.y);
              // only the web + hole — no flat chalk square under them
              if (mark > 0.008 || crack.z > 0.15) {
                broken = max(mark, crack.z);
                vec3 crackCol = mix(albedo * 1.12, vec3(0.34, 0.37, 0.4), 0.4);
                albedo = mix(albedo, crackCol, crack.x * 0.9);
                albedo = mix(albedo, vec3(0.015), crack.y);
              }
            }
          }
          mirror *= (1.0 - broken) * (1.0 - fogAmt * 0.85);
        }
        // ---- doors: each stands on the ground under its column, which may lie below the window
        // grid's foot (on a slope well below), so this is outside the grid's own rows
        if (!relief && (skin < 1.5 || skin > 2.5) && uTexOn > 0.5 && vWin.x > 0.5 && !roofFace && vFacade.y < 1.2 && vFacade.x >= 0.0 && vFacade.x < vWin.x
            && max(fwidth(vFacade.x), fwidth(vFacade.y)) < 0.3 && fogAmt < 0.9) {
          bool city = skin < 0.5;
          float col = floor(vFacade.x);
          float tall = doorTall;
          float dk = doorId;
          if (dk >= 0.0) {
            vec2 q = vec2((fract(vFacade.x) - 0.5) * vWin.z, (vFacade.y - pavement(col + 0.5)) * vWin.w);
            // a front door stands on its step (doorSteps.ts), a garage on the ground
            if (dk != OP_GARAGE) q.y -= ${glslFloat(STEP_RISE)};
            vec3 d = doorPicture(dk, q, vWin.z, tall);
            // The door UV resets at the next bay. Bound coverage using the
            // continuous grid derivative so it cannot leave a seam there.
            if (abs(q.x) > (0.46 + gridPixel.x) * vWin.z) d = vec3(0.0);
            // the same glass as the house's windows (and on the glass towers their pane, mirroring the sky)
            float hg = seeded(vColor, 13.3);
            vec3 doorGlass = city ? toLinear(hg < 0.3 ? uGlass0 : hg < 0.6 ? uGlass1 : hg < 0.8 ? uGlass3 : uGlass2) * 0.85
              : skinGlass * 0.85;
            if (dk == OP_DOOR_GLASS && d.g > 0.0 && paneDetail > 0.0 && (displayWall() || signedEntrance() || highRise)) {
              vec3 inside = shopInterior(paneShift / 0.08, max(gridPixel * vWin.zw, vec2(1e-4)) * 0.75);
              doorGlass = mix(doorGlass, inside, paneDetail * 0.82);
            }
            vec3 trim = city ? toLinear(uFrame) : skinTrim;
            if (regional) trim = courtyard ? vPigment.rgb * 0.79 : vec3(0.34, 0.32, 0.29);
            if (city && dk != OP_GARAGE && dk != OP_DOOR_PORTAL && q.y >= 0.0) {
              // Sandstone door jambs, scaled with the same atlas aspect and width limit.
              float w = min(tall * openingAspect(dk), vWin.z * 0.92);
              float h = w / openingAspect(dk);
              float edge = max(abs(q.x) - w * 0.5, q.y - h);
              float bevel = 0.66 + 0.34 * smoothstep(0.01, 0.1, edge);
              albedo = mix(albedo, trim * bevel, (1.0 - smoothstep(0.11, 0.15, edge)) * (1.0 - aerial));
            }
            albedo = mix(albedo, mix(doorColour(dk, d.r, trim), doorGlass, d.g), d.b * (1.0 - aerial));
            // A public lobby has one light behind the glass. Keep the two
            // leaves legible, with a dimmer pair of sidelights either side.
            if (signedEntrance() && dk == OP_DOOR_GLASS)
              futureLit = vec3(0.78, 0.57, 0.32) * d.g * d.b * (0.32 + 0.44 * doorGlass.g);
            mirror *= 1.0 - d.b * (1.0 - d.g);
          }
        }
        // Fixed finishes on steps and custom buildings, independent of the skin.
        if (vWin.y == ${glslFloat(STEP_ROWS)}) {
          vec2 at = abs(vNormal.y) > 0.5 ? vWorld.xz : vec2(vWorld.x + vWorld.z, vWorld.y);
          // Castle walls and the brickwork of interior towers follow their own tangent.
          bool brick = vWin.w == 3.0;
          bool masonry = vWin.w == 2.0 || brick;
          // Courses follow the hillside on a curtain. Towers retain level courses.
          if (masonry) at = vec2(dot(vWorld.xz, vec2(vNormal.z, -vNormal.x)), vWinSize.x > 0.5 ? vHeight : vWorld.y);
          bool metal = vWin.w == 8.0;
          float finish = metal ? 8.0 : brick ? 0.0 : masonry ? 2.0 : 1.0;
          albedo = toLinear(vColor) * mix(1.0, materialShade(finish, at * (metal || brick ? 1.0 : masonry ? .62 : 2.0)), 1.0 - aerial);
          mirror = 0.0;
          futureLit = vec3(0.0);
        }
        vec3 n = normalize(vNormal);
        // Dormer cheeks already exist on mansards. Reuse an atlas casement on the front.
        if (vWin.w == -2.0) {
          // A bright lip and a darker return into the recessed deck.
          albedo = (regional ? vPigment.rgb : skinTrim) * (0.32 + 0.68 * smoothstep(0.48, 0.6, vFacade.y));
        }
        if (vWin.w == -1.0) {
          vec2 uv = vFacade.xy;
          vec3 surround = skin < 0.5 ? toLinear(uFrame) : skinTrim;
          vec3 pic = openingAt(skin > 2.5 ? OP_VIC_SASH : OP_OLD_CASEMENT, vec2(uv.x, 1.0 - uv.y));
          albedo = mix(surround, vec3(0.048, 0.11, 0.19), pic.g);
          albedo *= 0.72 + 0.28 * smoothstep(0.0, 0.12, 1.0 - uv.y);
        }
        // A moulded crown on older buildings, metal coping or a recessed light on new ones.
        if (vWin.x == 0.0 && vWin.y == 0.0 && vWin.w > 0.0) {
          float h = (vHeight - vWin.z) / vWin.w;
          bool ornate = skin < 0.5 || skin > 2.5;
          vec3 rim = skin < 0.5 ? toLinear(uFrame) : skinTrim;
          float profile = ornate ? 0.66 + 0.27 * step(0.17, h) - 0.21 * step(0.61, h) + 0.34 * step(0.75, h)
            : 0.82 + 0.18 * step(0.23, h) - 0.42 * step(0.91, h);
          if (skin > 2.5 && h > 0.22 && h < 0.56) {
            float along = dot(vWorld.xz, vec2(n.z, -n.x));
            profile -= 0.31 * step(0.65, fract(along / 0.32)) * (1.0 - smoothstep(40.0, 105.0, fogDist));
          }
          albedo = rim * profile;
          if (regional) albedo = vPigment.rgb * (0.85 + 0.22 * step(0.84, h) - 0.27 * step(0.74, h) * step(h, 0.84));
          if (!ornate && skin > 1.5 && h > 0.14 && h < 0.38 && hb3 > 0.72) {
            albedo = stripTone();
            futureLit = albedo;
          }
        } else if (storeys && !roofFace && vStyle.y >= 0.0 && vHeight > vStyle.z + 0.3) {
          // The walls of a far tile have no crown: they run on up to the roof themselves (buildTile, lite).
          // What stands over the house's own height there takes the mean tone of the crown above. (Only
          // from 0.3 m over it: no other wall may take it, even with that height stored in quarter metres.)
          albedo = regional ? vPigment.rgb * 0.86 : skin < 0.5 ? toLinear(uFrame) * 0.89 : skinTrim * (skin > 2.5 ? 0.89 : 0.92);
        }
        ${RELIEF_SURFACE}
        // windows on fire and burnt out: soot up the wall, the opening a black room, the flames
        // and their light on the wall added once the wall is lit (they shine by themselves)
        vec3 fireEmit = vec3(0.0);
        float fireHole = 0.0;
        if (fireNearby && !roofFace) {
          float fireSoot;
          vec3 fireGlow;
          fireOnWall(n, fireEmit, fireHole, fireSoot, fireGlow);
          // charred: at its thickest about a tenth of the wall's own colour
          if (fireSoot > 0.02) albedo = mix(albedo, albedo * vec3(0.1, 0.095, 0.09), fireSoot * 0.94);
          fireEmit += albedo * fireGlow * (1.0 - fireHole);
          albedo = mix(albedo, vec3(0.012, 0.01, 0.009), fireHole);
          mirror *= 1.0 - max(fireHole, fireSoot);
          futureLit *= 1.0 - fireHole;
        }
        // close by the picture's own light and shade is taken as its relief: mortar lies back,
        // frames and mouldings stand out, and the light finds their edges
        float carved = 0.0;
        if (uRichWalls > 0.5 && fogDist < 70.0) {
          float h = sqrt(dot(albedo, vec3(0.3, 0.6, 0.1)));
          vec3 px = dFdx(vWorld), py = dFdy(vWorld);
          vec3 r1 = cross(py, n), r2 = cross(n, px);
          float det = dot(px, r1);
          vec3 slope = sign(det) * (clamp(dFdx(h), -0.12, 0.12) * r1 + clamp(dFdy(h), -0.12, 0.12) * r2) / max(abs(det), 1e-7);
          float steep = length(slope);
          slope *= 0.045 * (1.0 - smoothstep(18.0, 70.0, fogDist));
          slope *= min(1.0, 0.7 / max(length(slope), 1e-4));
          vec3 worn = normalize(n - slope);
          carved = worn.y - n.y;
          n = worn;
        }
        // comic-like light, but sunlit walls stand clearly apart from the shaded ones
        float d = max(dot(n, uSun), 0.0);
        if (d > 0.0) d *= sunLight(vWorld, n);
        vec3 light = n.y > 0.5
          ? (uAmbient + uSunColor * d) / 1.2
          : (uAmbient + uSunColor * 0.5 * d) / 0.84;
        // the foot of a wall gets less sky (the street and the ground hem it in): darker low down
        if (n.y < 0.5) light *= mix(0.62, 1.0, smoothstep(0.0, 2.2, vHeight));
        // what is turned up takes more of the sky, what hangs over takes less
        light *= 1.0 + 0.55 * carved;
        // street light reaches the lower floors of the walls, not the roofs
        vec3 color = moonSurface(albedo) * light
          + albedo * (headlight(vWorld, n) + lampLight() * (n.y > 0.5 ? 0.0 : 1.0 - smoothstep(1.5, 9.0, vHeight)));
        // futuristic glass: always cheap sky tint (old reflect+atan+pow was the Manhattan killer)
        if (mirror > 0.02) {
          vec3 sky = toLinear(uFogColor);
          float facing = 0.35 + 0.4 * max(0.0, 1.0 - abs(n.y));
          color = mix(color, sky * 1.15, mirror * facing);
          color += uSunColor * (0.35 * mirror * d);
        }
        // the panes close by mirror the sky and the fronts across the street, each a little askew
        if (uRichWalls > 0.5 && fogDist < 160.0 && !roofFace && !relief && vWin.x > 0.5) {
          bool curtain2 = skin > 1.5 && skin < 2.5;
          float pane2 = curtain2 ? smoothstep(0.02, 0.05, mirror) : windowAboveTerrain ? litPane * paneVisible * (1.0 - farN) : 0.0;
          pane2 *= (1.0 - broken) * (1.0 - fireHole) * (1.0 - smoothstep(110.0, 160.0, fogDist));
          if (pane2 > 0.02) {
            vec3 look = (vWorld - uCameraPos) / fogDist, flat2 = normalize(vNormal);
            float askew = windowSeed(floor(vFacade.xy));
            vec3 ray = reflect(look, normalize(flat2 + vec3(askew - 0.5, fract(askew * 7.0) - 0.5, fract(askew * 13.0) - 0.5) * 0.05));
            float glancing = 1.0 - abs(dot(look, flat2));
            float share = 0.09 + 0.62 * glancing * glancing * glancing;
            // fronts across the street up to about the roofs, the sky over them
            vec3 seen = mix((uAmbient * 0.36 + uSunColor * 0.1) * (0.8 + 0.4 * vnoise(ray.xz * 9.0 + vWorld.xz * 0.12)), skyLight(ray), smoothstep(0.12, 0.42, ray.y + 0.16 * (askew - 0.5)));
            seen += uSunColor * 5.0 * pow(max(dot(ray, uSun), 0.0), 500.0) * step(0.001, d);
            color = mix(color, seen, share * pane2);
          }
        }
        color += futureLit * (relief ? 0.86 + 0.4 * uNight : 1.1 * uNight);
        color += fireEmit;
        // at night a share of the windows is lit, each window its own warm tone
        if (uNight > 0.01 && vWin.x > 0.5 && windowAboveTerrain && !(skin > 1.5 && skin < 2.5 && !roofFace)) {
          vec2 uv = vFacade.xy;
          if (uv.x >= 0.0 && uv.x < vWin.x && uv.y < vWin.y) {
            vec2 cell = floor(uv);
            float h = windowSeed(cell);
            float litShare = skin > 0.5 ? skinOpt.x : 0.38;
            bool entrance = signedEntrance() && cell.y == 0.0 && abs(cell.x - floor(vWin.x * 0.5)) <= 1.0;
            float on = entrance ? (doorCell ? 0.0 : 0.16) : windowLight(h, litShare, gridPixel);
            float lit = on * uNight * (1.0 - broken) * (1.0 - fireHole);
            if (lit > 0.01) {
              float share = simplePane * 0.72;
              if (farN < 1.0) {
                // Squared coverage keeps bright edges from stepping.
                share = mix(litPane * litPane, share, farN) * paneVisible;
              }
              vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(1.0, 0.86, 0.6), fract(h * 7.0));
              if (skin > 0.5) warm = glowTone(fract(h * 7.0));
              // a light, not a pale wall: above white, tone mapping and bloom make it glow
              color += glowing(warm) * 1.1 * share * lit;
            }
          }
        }
        gl_FragColor = linearToOutputTexel(vec4(fogged(charred(color), vWorld), 1.0));
      }
    `,
  });
}

/** Shares uniforms, palettes and geometry with the street material. */
export function distantFacadeMaterial(base: THREE.ShaderMaterial) {
  return new THREE.ShaderMaterial({
    name: 'DistantFacade',
    uniforms: base.uniforms,
    uniformsGroups: base.uniformsGroups,
    defines: { DISTANT_FACADE: 1 },
    vertexShader: base.vertexShader,
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${WINDOW_GRID}
      varying vec3 vDistant;
      varying vec3 vDistantGlass;
      flat in vec2 vDistantSpan;
      flat in vec4 vDistantGlow;
      flat in vec3 vDistantSun;
      varying vec3 vWorld;
      void main() {
        vec2 uv = vFacade.xy;
        vec2 footprint = fwidth(uv);
        // The clouds' shadows lie over the roofs as they do over the streets between them. From the
        // air a house whose shade came with the full shader lost a sixth of its light in one step.
        vec3 shade = vec3(1.0);
        if (vDistantSun.g > 0.0) shade -= vDistantSun * (1.0 - cloudSun(vWorld));
        vec3 color = vDistant * shade;
        if (vDistantSpan.x > 0.0 && uv.x >= 0.0 && uv.x < vWin.x
            && uv.y < vWin.y && uv.y >= firstRow(floor(uv.x))) {
          vec3 glass = vDistantGlass * shade;
          if (uNight > 0.01) glass += vDistantGlow.rgb * windowLight(windowSeed(floor(uv)), vDistantGlow.a, footprint);
          color = mix(color, glass, windowCoverage(uv, vDistantSpan, footprint));
        }
        gl_FragColor = linearToOutputTexel(vec4(fogged(charred(color), vWorld), 1.0));
      }
    `,
  });
}
