import * as THREE from 'three';
import { portuguesePastel } from '@/game/buildings/BuildingStyles';
import { FACADE_ARRAYS, facadeArrays, type BaseUniforms } from './shaders/uniforms.ts';
import { AERIAL_DETAIL, COMMON, FIRE_SOOT_S, LAMP_FRAGMENT, LAMP_VERTEX, MAX_FIRES, MAX_SHOTS, hex, lampMapUniform } from './shaders/common.ts';
import { OPENINGS, OPENING_ATLAS } from './buildingOpenings.ts';
import { STEP_RISE, STEP_ROWS } from '../tiles/doorSteps.ts';
import { loadBuildingTextures } from './buildingAtlas.ts';

// The building textures: the shared wall and roof material atlases (the same textures the
// street props and kerbs use) and the facades' own windows and doors atlas (r frame
// brightness, g glass, b cover), loaded in buildingAtlas.ts; off until all of them are in.

const glslFloat = (v: number) => (Number.isInteger(v) ? v.toFixed(1) : String(+v.toFixed(6)));
const GLSL_LINE = String.fromCharCode(10) + ' '.repeat(8);
/** GLSL `if` chain over the pictures: k < 0.5 → the first, …, else the last */
const byPicture = (value: (o: (typeof OPENINGS)[number]) => string) =>
  OPENINGS.map((o, k) => `${k < OPENINGS.length - 1 ? `if (k < ${k}.5) ` : ''}return ${value(o)};`).join(GLSL_LINE);
/**
 * GLSL: the pictures' ids (OP_<id>), each one's glass box (u0, v0, u1, v1 from its top left), the
 * glass's and the picture's width over height, and where it lies in the atlas.
 */
const OPENING_GLSL = /* glsl */ `
      ${OPENINGS.map((o, k) => `const float OP_${o.id} = ${k}.0;`).join(GLSL_LINE.slice(0, -2))}
      vec4 openingPane(float k) {
        ${byPicture((o) => `vec4(${o.pane.map(glslFloat).join(', ')})`)}
      }
      float openingGlassAspect(float k) {
        ${byPicture((o) => glslFloat((o.pane[2] - o.pane[0]) / (o.pane[3] - o.pane[1]) * o.aspect))}
      }
      float openingAspect(float k) {
        ${byPicture((o) => glslFloat(o.aspect))}
      }
      vec4 openingRect(float k) {
        ${byPicture((o) => `vec4(${o.rect.map(glslFloat).join(', ')})`)}
      }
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
        return openingAt(k, uv);
      }
      // a picture that repeats along the wall (a ribbon window, a curtain wall): its glass spans the
      // window's height 2·h.y, and it repeats every so many metres along the wall from \`along\` (m)
      vec3 openingRepeat(float k, vec2 q, vec2 h, float along) {
        vec4 pb = openingPane(k);
        float tall = 2.0 * h.y / (pb.w - pb.y);
        return openingAt(k, vec2(fract(along / (tall * openingAspect(k))), (pb.y + pb.w) * 0.5 - q.y / tall));
      }
      // the glass a picture k gets for a window of half size h and offset off in a cell of cellM metres:
      // the picture's own shape (within 30% of the window's width), and all of it inside the cell
      vec4 fitOpening(float k, vec2 h, vec2 off, vec2 cellM) {
        vec4 pb = openingPane(k);
        vec2 ps = pb.zw - pb.xy;
        h.x = clamp(h.y * openingGlassAspect(k), h.x * 0.7, h.x * 1.3);
        vec2 pic = 2.0 * h / ps;
        float s = min(1.0, min(0.96 * cellM.x / pic.x, 0.96 * cellM.y / pic.y));
        h *= s; pic *= s;
        float top = h.y + pb.y * pic.y, bottom = -h.y - (1.0 - pb.w) * pic.y;
        off.y = clamp(off.y, -0.49 * cellM.y - bottom, 0.49 * cellM.y - top);
        return vec4(h, off);
      }
`;


/** Window mask, same layout as the detailed facade texture. */
export function facadeMask(): THREE.Texture {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, 160, 64);
  for (const x of [10, 48, 86, 124]) {
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(x, 8, 30, 42);
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(x + 4, 12, 22, 34);
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(x + 14, 12, 2, 34);
    ctx.fillRect(x + 4, 27, 22, 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  return texture;
}

/**
 * All buildings: one draw call per chunk. Windows are drawn analytically from
 * each wall's grid (columns, rows, steps, pane size — the same layout the old
 * detailed layer painted), crisp up close and averaged far away, so the look is
 * continuous at every distance. Walls between the camera and the car dither away.
 */
export function farBuildingMaterial(u: BaseUniforms, mask: THREE.Texture) {
  // the arrays go in a uniform block: left among the uniforms they would still be flattened for every tile
  const plain: Record<string, THREE.IUniform> = { ...u };
  for (const name of FACADE_ARRAYS) delete plain[name];
  return new THREE.ShaderMaterial({
    uniformsGroups: [facadeArrays(u)],
    uniforms: {
      ...plain,
      ...lampMapUniform(),
      uMask: { value: mask },
      ...loadBuildingTextures(),
      uGlass0: { value: hex(portuguesePastel.windowColors[0]) },
      uGlass1: { value: hex(portuguesePastel.windowColors[1]) },
      uGlass2: { value: hex(portuguesePastel.windowColors[2]) },
      uGlass3: { value: hex(portuguesePastel.windowColors[3]) },
      uFrame: { value: hex(portuguesePastel.frameColor) },
    },
    vertexShader: /* glsl */ `
      precision highp float;
      precision highp int;
      uniform float uExag;
      uniform float uSkin;
      attribute vec3 aColor;
      attribute vec3 aFacade;
      attribute float aGround;
      attribute vec4 aWin;
      attribute vec4 aWinSize;
      attribute float aWindowStart;
      attribute vec3 aStyle;
      varying vec3 vStyle;
      varying vec3 vColor;
      varying vec3 vFacade;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying float vHeight;
      varying vec4 vWin;
      varying vec2 vWinSize;
      varying vec2 vFoot;
      varying float vWindowStart;
      ${LAMP_VERTEX}
      void main() {
        // a door step (doorSteps.ts) only under a skin whose door stands there: bit uSkin of its mask
        if (aWin.y < ${glslFloat(STEP_ROWS + 0.5)} && mod(floor(aWin.z / exp2(floor(uSkin + 0.5))), 2.0) < 0.5) {
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }
        vColor = aColor;
        vStyle = aStyle;
        vFacade = aFacade;
        vLampUv = position.xz / uTileSpan;
        vWin = aWin;
        vWinSize = aWinSize.xy;
        vFoot = aWinSize.zw;
        // the terrain's hump over the wall's ground line in rows; -1: rows from the grid's foot
        // (no terrain drawn, raised parts)
        vWindowStart = uExag < 0.5 || aWindowStart > 254.5 ? -1.0 : aWindowStart * 0.125;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vHeight = position.y;
        vec4 world = modelMatrix * vec4(position.x, position.y + aGround * uExag, position.z, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      ${COMMON}
      ${LAMP_FRAGMENT}
      uniform sampler2D uMask;
      uniform sampler2D uMatA;
      uniform sampler2D uMatB;
      uniform sampler2D uMatC;
      uniform sampler2D uOpenings;
      uniform float uTexOn;
      uniform vec3 uGlass0;
      uniform vec3 uGlass1;
      uniform vec3 uGlass2;
      uniform vec3 uGlass3;
      uniform vec3 uFrame;
      uniform vec3 uCar;
      uniform float uXray;
      ${AERIAL_DETAIL}
      // the arrays in one block (facadeArrays): sent once a frame, not with every tile
      layout(std140) uniform FacadeArrays {
        vec4 uShots[${MAX_SHOTS}];
        vec4 uFires[${MAX_FIRES}];
        vec4 uFireInfo[${MAX_FIRES}];
        vec4 uSkinWall[15];
        vec4 uSkinRoof[15];
        vec3 uSkinColors[72];
        vec4 uSkinOpt[3];
      };
      uniform int uShotCount;
      uniform int uFireCount;
      uniform vec4 uFireBounds;
      uniform vec4 uShotBounds;
      uniform float uSkin;
      uniform vec3 uSkinRoofRange;
      int skinBank = 0;
      varying vec3 vStyle;
      // precision-stable hash (avoids sin()*large patterns that break on some GPUs/drivers)
      float seeded(vec3 c, float salt) {
        vec3 p = fract(c * vec3(0.1031, 0.1030, 0.0973));
        p += dot(p, p.yxz + 33.33);
        vec3 q = fract((p.xxy + p.yxx) * p.zyx + salt * 0.1013);
        return fract((q.x + q.y) * q.z);
      }
      vec3 pickWall(float r) {
        int o = skinBank * 5;
        for (int i = 0; i < 5; i++) if (r <= uSkinWall[o + i].w) return uSkinWall[o + i].rgb;
        return uSkinWall[o + 4].rgb;
      }
      vec3 pickRoof(float r) {
        int o = skinBank * 5;
        for (int i = 0; i < 5; i++) if (r <= uSkinRoof[o + i].w) return uSkinRoof[o + i].rgb;
        return uSkinRoof[o + 4].rgb;
      }
      // slots of uSkinColors per bank: 0 secondary, 4 glass, 8 frame, 12 trim, 16 accent, 20 glow
      vec3 slot(int base, float r) { return uSkinColors[skinBank * 24 + base + int(floor(r * 3.999))]; }
      vec3 glowTone(float r) { return mix(uSkinColors[skinBank * 24 + 20], uSkinColors[skinBank * 24 + 21], r); }
      // victorian palettes (sRGB), one of four by roll
      vec3 pick4(float r, vec3 a, vec3 b, vec3 c, vec3 d) { return toLinear(r < 0.25 ? a : r < 0.5 ? b : r < 0.75 ? c : d); }
      vec3 vicStucco(float r) { return pick4(r, vec3(0.91, 0.86, 0.77), vec3(0.85, 0.78, 0.66), vec3(0.81, 0.81, 0.78), vec3(0.91, 0.87, 0.66)); }
      vec3 vicBrick(float r) { return pick4(r, vec3(0.48, 0.33, 0.27), vec3(0.43, 0.38, 0.35), vec3(0.54, 0.31, 0.26), vec3(0.5, 0.38, 0.31)); }
      vec3 vicStone(float r) { return pick4(r, vec3(0.8, 0.72, 0.58), vec3(0.72, 0.68, 0.61), vec3(0.77, 0.76, 0.73), vec3(0.76, 0.7, 0.6)); }
      vec3 vicPaint(float r) { return pick4(r, vec3(0.62, 0.71, 0.77), vec3(0.65, 0.71, 0.6), vec3(0.66, 0.67, 0.66), vec3(0.82, 0.76, 0.64)); }
      varying vec3 vColor;
      varying vec3 vFacade;
      varying vec3 vNormal;
      varying vec3 vWorld;
      varying float vHeight;
      varying vec4 vWin;
      varying vec2 vWinSize;
      varying float vWindowStart;
      varying vec2 vFoot;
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
      // Mixed city: a stable building seed favours one style; height limits the choices.
      // 0 old city, 1 modern, 2 futuristic, 3 victorian.
      float resolveMixedSkin() {
        float dRoll = vStyle.x;
        // district dominant style (roughly even split of the four looks)
        float district = dRoll < 0.24 ? 0.0 : dRoll < 0.49 ? 1.0 : dRoll < 0.72 ? 2.0 : 3.0;
        float floors = max(1.0, floor(vStyle.z / 3.2 + 0.5));
        float clear = vStyle.z;
        bool high = floors >= 9.0 || clear >= 30.0;
        bool low = floors <= 2.0 && !high;
        float stick = seeded(vColor, 44.1);
        float pick = seeded(vColor, 48.7);
        // One initialized result and one return keep ANGLE's HLSL translation
        // from producing a potentially uninitialized function-result temporary.
        float result = district;
        if (high) {
          // towers: modern / futuristic dominate; rare old-city or victorian spill
          if (stick < 0.84) {
            if (district == 1.0 || district == 2.0) result = district;
            else result = pick < 0.55 ? 1.0 : 2.0;
          } else {
            result = pick < 0.5 ? 0.0 : 3.0;
          }
        } else if (low) {
          // 1–2 floors: anything but futuristic
          if (stick < 0.8 && district != 2.0) result = district;
          else result = pick < 0.34 ? 0.0 : pick < 0.67 ? 1.0 : 3.0;
        } else if (stick >= 0.78) {
          result = floor(pick * 3.999);
        }
        // mid-rise: any style, district still reads as the majority
        return result;
      }
      // 1 where a repeating bay (pitch metres wide) lies entirely inside the window grid
      // (0 .. wallLen). A wall with no grid, and a bay the wall's end would slice, stays 0.
      float wholeBay(float along, float pitch, float wallLen) {
        float a = floor(along / max(pitch, 1e-4)) * pitch;
        return step(pitch, wallLen + 0.02) * step(-0.02, a) * step(a + pitch, wallLen + 0.02);
      }
      // 1 inside the centred rectangle of half-size h, antialiased by aa (kept above zero: equal
      // edges leave smoothstep undefined, and falling ones are not defined in GLSL ES either)
      float box(vec2 p, vec2 h, vec2 aa) {
        vec2 a = max(aa, vec2(1e-4));
        vec2 q = vec2(1.0) - smoothstep(h - a, h + a, abs(p));
        return q.x * q.y;
      }
      // ---- the city's own look (skin 0): one facade archetype per building, all from its seed.
      // Archetypes: 0 plain stucco (sparse windows), 1 Italian (framed, cornice), 2 Portuguese
      // (contrasting frames, now and then shutters), 3 southern urban (wide windows, marked
      // ground floor), 4 old European (tall windows, a belt course).
      // Window kinds: 0 plain, 1 tall and narrow, 2 framed, 3 shutters, 4 French (to the floor).
      struct CityWin { vec2 size; vec2 off; float open; float share; float kind; };
      float cityArch() { float r = seeded(vColor, 31.3); return r < 0.3 ? 0.0 : r < 0.5 ? 1.0 : r < 0.7 ? 2.0 : r < 0.85 ? 3.0 : 4.0; }
      CityWin cityWindow(vec2 cell, vec2 cellM, vec2 pane, float cols) {
        float arch = cityArch();
        float hr = seeded(vColor, 17.9), hk = seeded(vColor, 23.3);
        CityWin w;
        // kind: mostly the archetype's own, shutters and French windows only on a few houses
        float kind = arch == 1.0 ? 2.0 : arch == 4.0 ? 1.0 : 0.0;
        if (arch == 2.0) kind = hk < 0.3 ? 3.0 : 2.0;
        if (hk > 0.88 && arch != 0.0) kind = 4.0;
        // rhythm, symmetric about the middle of the wall: all bays, every other bay with
        // wider windows, pairs, or groups of three; the plain stucco houses never get all bays
        float c = min(cell.x, cols - 1.0 - cell.x);
        float rhythm = arch == 0.0 ? 1.0 + floor(hr * 2.999) : hr < 0.45 ? 0.0 : hr < 0.65 ? 1.0 : hr < 0.85 ? 2.0 : 3.0;
        if (cols < 3.0) rhythm = 0.0;
        // every other bay only where the bays are narrow: on a full-size bay it leaves the wall bare
        if (rhythm == 1.0 && cellM.x > 2.6) rhythm = arch == 0.0 ? 3.0 : 0.0;
        float open = 1.0, share = 1.0, widen = 1.0;
        if (rhythm == 1.0) { open = 1.0 - mod(c, 2.0); share = 0.55; widen = 1.3; }
        else if (rhythm == 2.0) { open = step(0.5, abs(mod(c, 3.0) - 2.0)); share = 0.67; }
        else if (rhythm == 3.0) { open = mod(c, 4.0) == 3.0 ? 0.0 : 1.0; share = 0.75; }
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
        w.size = h; w.open = open; w.share = share; w.kind = kind;
        return w;
      }
      // ---- modern skin (1): one building type per house, each with its own window scheme.
      // Types: 0 residential, 1 office, 2 commercial, 3 apart-hotel, 4 public.
      // Schemes: 0 vertical, 1 horizontal, 2 pairs, 3 ribbon, 4 groups with blank wall.
      // Kinds: 0 window, 1 ribbon band, 2 loggia (dark recess), 3 shopfront.
      struct ModWin { vec2 size; vec2 off; float open; float share; float kind; };
      // modern glass: neutral graphite / warm greys / grey-olive / near black; blue on ~5% only
      vec3 modGlass(float r) {
        if (r < 0.05) return toLinear(vec3(0.37, 0.5, 0.6));
        float k = floor((r - 0.05) / 0.95 * 5.999);
        return toLinear(k < 1.0 ? vec3(0.271) : k < 2.0 ? vec3(0.408, 0.4, 0.384) : k < 3.0 ? vec3(0.537, 0.518, 0.482)
          : k < 4.0 ? vec3(0.702, 0.678, 0.635) : k < 5.0 ? vec3(0.467, 0.498, 0.463) : vec3(0.216, 0.216, 0.208));
      }
      // warm facades on ~28% of modern buildings: light ochre, sand, soft terracotta, muted peach
      vec3 modWarm(float r) { return toLinear(r < 0.25 ? vec3(0.886, 0.769, 0.557) : r < 0.5 ? vec3(0.863, 0.776, 0.627) : r < 0.75 ? vec3(0.827, 0.604, 0.494) : vec3(0.89, 0.725, 0.627)); }
      float modType() { float r = seeded(vColor, 51.7); return r < 0.4 ? 0.0 : r < 0.6 ? 1.0 : r < 0.75 ? 2.0 : r < 0.9 ? 3.0 : 4.0; }
      ModWin modernWindow(vec2 cell, vec2 cellM, vec2 pane, float cols) {
        float type = modType();
        float hs = seeded(vColor, 61.3), hl = seeded(vColor, 67.9);
        float scheme;
        // residential: single windows with wall between (tall, pairs, groups, a few wide);
        // offices: ribbons on about a third, and then not on every facade
        if (type == 0.0) scheme = hs < 0.4 ? 0.0 : hs < 0.7 ? 2.0 : hs < 0.9 ? 4.0 : 1.0;
        else if (type == 1.0) scheme = hs < 0.35 ? 3.0 : hs < 0.7 ? 1.0 : 2.0;
        else if (type == 2.0) scheme = hs < 0.6 ? 1.0 : 2.0;
        else if (type == 3.0) scheme = hs < 0.6 ? 0.0 : 2.0;
        else scheme = 4.0;
        if (scheme == 3.0 && (cols < 4.0 || seeded(vColor + vNormal * 0.37, 5.3) < 0.4)) scheme = 1.0;
        float c = min(cell.x, cols - 1.0 - cell.x);   // symmetric about the wall's middle
        ModWin w;
        w.off = vec2(0.0); w.open = 1.0; w.share = 1.0; w.kind = 0.0;
        vec2 h = pane * 0.5;
        if (scheme == 0.0) h *= vec2(type == 0.0 ? 0.62 : 0.72, 1.12);
        else if (scheme == 1.0) h *= vec2(1.45, 0.72);
        else if (scheme == 2.0) { w.open = step(0.5, abs(mod(c, 3.0) - 2.0)); w.share = 0.67; }
        else if (scheme == 3.0) { h = vec2(cellM.x * 0.5 + 0.02, pane.y * 0.4); w.kind = 1.0; }
        else { w.open = mod(c, 4.0) < 2.0 ? 1.0 : 0.0; w.share = 0.5; h *= vec2(1.2, 1.0); }
        if (scheme != 3.0) h.x = min(h.x, cellM.x * 0.45);
        h.y = min(h.y, cellM.y * 0.44);
        // short (side) walls, two bays: mostly blank (one bay keeps its window in the middle)
        if (cols <= 2.0 && hl < 0.6 && scheme != 3.0) { w.open *= step(abs(cell.x - (cols - 1.0) * 0.5), 0.1); w.share *= 0.4; }
        // a loggia instead of the window in some bays of a few residential houses
        if (type == 0.0 && hl > 0.7 && cell.y > 0.0 && scheme != 3.0 && mod(c, 3.0) == 1.0) {
          w.kind = 2.0; w.open = 1.0;
          h = vec2(cellM.x * 0.4, cellM.y * 0.38);
          w.off.y = -cellM.y * 0.06;
        }
        // shops: one big shopfront per bay on the ground floor
        if (cell.y == 0.0 && (type == 2.0 || (type == 1.0 && hl < 0.5))) {
          w.kind = 3.0; w.open = 1.0; w.share = 1.0;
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
        return toLinear(hk < 0.075 ? vec3(0.37, 0.48, 0.35) : hk < 0.15 ? vec3(0.31, 0.42, 0.49) : hk < 0.22 ? vec3(0.48, 0.34, 0.25) : vec3(0.55, 0.54, 0.37));
      }
      // the door of a ground-floor cell (-1: none) for a style (0 old city, 1 modern, 2 futuristic,
      // 3 victorian): an entrance in the middle of one facade in five (a house has several),
      // a garage door at one end of a few; victorian terraces a door every twelve bays
      float doorKind(vec2 cell, float cols, float style) {
        // no doors on piers, columns and short walls: a facade of three bays and six metres at least
        if (cell.y > 0.5 || cols < 3.0 || cols * vWin.z < 6.0) return -1.0;
        float hf = seeded(vColor + vNormal * 0.37, 8.1), hg = seeded(vColor + vNormal * 0.37, 9.7);
        float hk = seeded(vColor, 23.3);
        if (style > 2.5) return mod(cell.x + floor(seeded(vColor, 0.0) * 7.0), 12.0) == 0.0 ? (hk < 0.75 ? OP_DOOR_VIC : OP_DOOR_DOUBLE) : -1.0;
        if (style > 1.5) return hf < 0.25 && cell.x == floor(cols * 0.5) ? OP_DOOR_REVOLVING : -1.0;
        if (cols >= 3.0 && cell.x == 0.0 && hg < 0.07 && vStyle.z < 14.0) return OP_GARAGE;
        if (hf > 0.2 || cell.x != floor(cols * 0.5)) return -1.0;
        if (style < 0.5) {
          // small houses plank doors, town houses double doors, now and then a carved portal
          if (vStyle.z < 8.0) return hk < 0.6 ? OP_DOOR_PLANK : OP_DOOR_WOOD;
          return hk < 0.4 ? OP_DOOR_DOUBLE : hk < 0.8 ? OP_DOOR_WOOD : hk < 0.9 ? OP_DOOR_PLANK : OP_DOOR_PORTAL;
        }
        return modType() == 2.0 && hk < 0.4 ? OP_DOOR_STEEL : OP_DOOR_GLASS;
      }
      // the ground under the middle of column col, in rows from the window grid's foot (the grid
      // starts a floor's sill above the ground, and on a slope the ground drops further)
      float groundRow(float col) { return vFoot.x + (col + 0.5 - vFacade.x) * vFoot.y; }
      // the lowest window row of column col: the first one standing above the ground there and
      // above any hump along the wall (on the downhill end below the grid's foot, row < 0)
      float firstRow(float col) { return vWindowStart < 0.0 ? 0.0 : ceil(groundRow(col) + vWindowStart - 0.15); }
      // the door standing on the ground at the foot of column col (-1: none), and how tall it is:
      // only where it fits under the first floor's windows and the ground is not far below the grid
      float doorColumn(float col, float style, out float tall) {
        tall = 0.0;
        float k = doorKind(vec2(col, 0.0), vWin.x, style);
        if (k < 0.0) return -1.0;
        float g = groundRow(col);
        float room = (1.0 - g) * vWin.w + (vWin.w - vWinSize.y) * 0.5 - 0.3;
        float want = k == OP_DOOR_PORTAL || k == OP_DOOR_REVOLVING ? 3.0 : k == OP_DOOR_VIC ? 2.9 : k == OP_DOOR_DOUBLE ? 2.8 : k == OP_GARAGE ? 2.3 : 2.5;
        tall = min(room, want);
        return g * vWin.w < -2.2 || tall < 1.9 ? -1.0 : k;
      }
      // a ground-floor cell taken by a door (no window there, lit or not)
      bool doorIn(vec2 cell, float style) { float tall; return cell.y < 0.5 && doorColumn(cell.x, style, tall) >= 0.0; }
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
        vec3 paint = toLinear(hd < 0.2 ? vec3(0.2, 0.3, 0.22) : hd < 0.4 ? vec3(0.38, 0.15, 0.13) : hd < 0.6 ? vec3(0.2, 0.27, 0.36) : hd < 0.8 ? vec3(0.42, 0.33, 0.24) : vec3(0.16, 0.16, 0.17));
        float wood = 1.0 - smoothstep(0.5, 0.62, lum);
        return mix(trim * l / 0.55, paint * l / 0.2, wood);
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
        vec3 t = normalize(cross(vec3(0.0, 1.0, 0.0), n));
        // which way uv.x runs along the wall, from the screen derivatives
        float s = dot(dFdx(vWorld), t) * dFdx(uv.x) + dot(dFdy(vWorld), t) * dFdy(uv.x);
        s = s < 0.0 ? -1.0 : 1.0;
        vec2 cell = floor(uv);
        vec2 p = (fract(uv) - 0.5) * cellM - paneOff;
        float w = max(0.005, max(fwidth(p.x), fwidth(p.y)) * 0.8);
        vec3 result = vec3(0.0);
        for (int i = 0; i < ${MAX_SHOTS}; i++) {
          if (i >= uShotCount) break;
          vec3 d = uShots[i].xyz - vWorld;
          if (dot(d, d) > 9.0 || abs(dot(d, n)) > 0.35) continue;
          vec2 suv = uv + vec2(s * dot(d, t) / cellM.x, d.y / cellM.y);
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
        float aerial = aerialDetail(fogDist, 340.0, 810.0);
        float fogAmt = 1.0 - (1.0 - smoothstep(uFogNear, uFogFar, fogDist)) * uTileFade;
        if (fogAmt > 0.92) {
          gl_FragColor = linearToOutputTexel(vec4(toLinear(uFogColor), 1.0));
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
        vec3 albedo = toLinear(vColor);
        float broken = 0.0;
        bool fireNearby = uFireCount > 0 && inEffectBounds(uFireBounds);
        bool shotNearby = uShotCount > 0 && inEffectBounds(uShotBounds);
        // ---- architecture skin: one wall and one roof tone per building, the style's patterns
        // mixed (uSkin=4) picks 0–3 per building from district + height; otherwise the global skin
        float skin = uSkin;
        if (uSkin > 3.5) skin = resolveMixedSkin();
        // an airport's buildings (buildTile AIRPORT_STYLE): futuristic under every skin
        if (vStyle.y >= 2.0) skin = 2.0;
        skinBank = skin > 0.5 ? int(skin + 0.5) - 1 : 0;
        vec4 skinOpt = skin > 0.5 ? uSkinOpt[skinBank] : vec4(0.38, 0.0, 0.0, 0.0);
        float skinRoofRange = skin > 0.5
          ? (skinBank == 0 ? uSkinRoofRange.x : skinBank == 1 ? uSkinRoofRange.y : uSkinRoofRange.z)
          : 0.0;
        float hb = seeded(vColor, 0.0), hb2 = seeded(vColor, 3.7), hb3 = seeded(vColor, 7.1);
        // victorian facade family: stucco 35%, muted brick 25%, stone 10%, painted 20%, brick + stucco 10%
        float fam = seeded(vColor, 21.7);
        float floorM = vWin.x > 0.5 ? vWin.w : 3.4;
        bool roofFace = normalize(vNormal).y > 0.35;
        vec3 skinGlass = vec3(0.0), skinFrame = vec3(0.0), skinTrim = vec3(0.0);
        // meters along the wall and up from its foot (window grid if any, else world)
        vec2 wallM = vWin.x > 0.5 ? vFacade.xy * vWin.zw : vec2(vWorld.x + vWorld.z, vHeight);
        if (skin > 0.5) {
          skinGlass = slot(4, fract(vFacade.z * 1.7 + hb2));
          skinFrame = slot(8, hb3);
          skinTrim = slot(12, hb2);
          if (roofFace) {
            albedo = pickRoof(hb) * (1.0 + (hb2 - 0.5) * 2.0 * skinRoofRange);
            if (skin > 2.5) {
              // victorian roofs: each district (~260 m) keeps one family of three tones, so
              // neighbours agree without matching; one roof in ten takes any of the eight
              float fd = fract(vStyle.y);
              vec3 ra = fd < 0.4 ? vec3(0.333, 0.353, 0.353) : fd < 0.75 ? vec3(0.639, 0.42, 0.337) : vec3(0.463, 0.42, 0.376);
              vec3 rb = fd < 0.4 ? vec3(0.271, 0.267, 0.255) : fd < 0.75 ? vec3(0.533, 0.31, 0.271) : vec3(0.455, 0.471, 0.427);
              vec3 rc = fd < 0.4 ? vec3(0.6, 0.576, 0.545) : fd < 0.75 ? vec3(0.463, 0.337, 0.278) : vec3(0.333, 0.353, 0.353);
              vec3 tone = hb < 0.5 ? ra : hb < 0.8 ? rb : rc;
              if (hb3 < 0.1) {
                float k = floor(hb2 * 7.999);
                tone = k < 1.0 ? vec3(0.333, 0.353, 0.353) : k < 2.0 ? vec3(0.271, 0.267, 0.255) : k < 3.0 ? vec3(0.463, 0.42, 0.376)
                  : k < 4.0 ? vec3(0.639, 0.42, 0.337) : k < 5.0 ? vec3(0.533, 0.31, 0.271) : k < 6.0 ? vec3(0.463, 0.337, 0.278)
                  : k < 7.0 ? vec3(0.455, 0.471, 0.427) : vec3(0.6, 0.576, 0.545);
              }
              albedo = toLinear(tone) * (1.0 + (hb2 - 0.5) * 2.0 * skinRoofRange);
              // slate: courses along the slope, faint, fading out with distance
              if (aerial < 1.0 && uTexOn < 0.5) {
                float rows = step(0.44, abs(fract(vWorld.y / 0.32) - 0.5));
                albedo *= 1.0 - 0.07 * rows * (1.0 - smoothstep(0.02, 0.06, fwidth(vWorld.y))) * (1.0 - aerial);
              }
            }

          } else {
            albedo = pickWall(hb) * (1.0 + (hb2 - 0.5) * 2.0 * skinOpt.w);
            if (skin < 1.5) {
              // modern: accent bays run the full height; only the ground floor can have a horizontal accent
              if (seeded(vColor, 88.8) < 0.28) albedo = modWarm(seeded(vColor, 91.1));
              if (vWin.x > 0.5) {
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
            } else if (skin > 2.5) {
              // victorian: five facade families; the rusticated grooves fade out before they
              // get finer than a few pixels, so nothing shimmers at a distance
              float px = max(fwidth(wallM.x), fwidth(wallM.y));
              float stoneDetail = (1.0 - smoothstep(0.03, 0.09, px)) * (1.0 - aerial);
              vec3 stucco = vicStucco(hb2);
              if (fam < 0.35) albedo = stucco;
              // brick and stone get their grain from the material textures (below)
              else if (fam < 0.6 || (fam >= 0.9 && wallM.y >= floorM)) albedo = vicBrick(hb2);
              else if (fam < 0.7) albedo = vicStone(hb2);
              else if (fam < 0.9) albedo = vicPaint(hb2);
              // brick body over a stucco ground floor with rusticated grooves
              else albedo = stucco * (1.0 - 0.06 * step(0.46, abs(fract(wallM.y / 0.45) - 0.5)) * stoneDetail);
              albedo *= 0.96 + 0.08 * hb3;
              // a stone plinth along the foot of the wall
              if (wallM.y < 0.6) albedo = toLinear(vec3(0.56, 0.54, 0.51)) * (0.95 + 0.1 * hb);
            }
          }
        }
        if (skin < 0.5 && !roofFace && vWin.x > 0.5) {
          // the city's own look: at most one division per facade, on about a third of the houses -
          // a cornice under the roof, a belt over the ground floor, a darker plinth band or a
          // marked ground floor; each archetype has its own
          float arch = cityArch();
          float hd = seeded(vColor, 41.9);
          float fy = vFacade.y;                       // floors from the window grid's foot
          float detail = 1.0 - smoothstep(0.04, 0.12, fwidth(fy * vWin.w));
          vec3 trim = toLinear(uFrame) * 0.97;
          if (hd < 0.34) {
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
              albedo = mix(albedo, albedo * vec3(0.72, 0.7, 0.68), step(fy * vWin.w, 0.85));
            } else {
              // the ground floor marked: a touch darker, with a line above it
              if (fy < 1.0) albedo *= 0.88;
              albedo = mix(albedo, trim, step(abs(fy - 1.0) * vWin.w, 0.08) * detail);
            }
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
              m = skin > 2.5 ? 7.0 : 5.0;
              at = vec2(dot(vWorld.xz, vec2(-down.y, down.x)), dot(vWorld.xz, down) / max(nn.y, 0.35));
            }
          } else if (skin > 2.5) {
            m = wallM.y < 0.6 ? 2.0 : fam < 0.35 ? 1.0 : (fam < 0.6 || (fam >= 0.9 && wallM.y >= floorM)) ? 0.0 : fam < 0.7 ? 2.0 : 1.0;
          } else {
            // windowless low walls are sheds and garages
            if (vWin.x < 0.5 && vStyle.z < 8.0) m = hm < 0.4 ? 3.0 : hm < 0.7 ? 6.0 : 0.0;
            else if (skin > 0.5) {
              float type = modType();
              m = type == 0.0 ? (hm < 0.6 ? 1.0 : hm < 0.85 ? 6.0 : 0.0)
                : type == 1.0 ? (hm < 0.7 ? 6.0 : 2.0)
                : type == 2.0 ? (hm < 0.5 ? 6.0 : vStyle.z < 8.0 && hm < 0.8 ? 3.0 : 1.0)
                : type == 3.0 ? (hm < 0.7 ? 1.0 : 2.0)
                : (hm < 0.6 ? 2.0 : 6.0);
            } else {
              float arch = cityArch();
              m = arch == 1.0 ? (hm < 0.7 ? 1.0 : 2.0)
                : arch == 2.0 ? (hm < 0.85 ? 1.0 : 2.0)
                : arch == 3.0 ? (hm < 0.6 ? 1.0 : hm < 0.8 ? 6.0 : 0.0)
                : arch == 4.0 ? (hm < 0.45 ? 1.0 : hm < 0.75 ? 0.0 : 2.0)
                : 1.0;
            }
            // brick, stone and concrete show their own colour through most of the house's tone
            float hc = seeded(vColor, 103.7);
            if (m == 0.0) albedo = mix(albedo, toLinear(hc < 0.5 ? vec3(0.55, 0.33, 0.26) : hc < 0.75 ? vec3(0.62, 0.45, 0.33) : vec3(0.5, 0.48, 0.45)), 0.75);
            else if (m == 2.0) albedo = mix(albedo, toLinear(vec3(0.74, 0.7, 0.63)), 0.6);
            else if (m == 6.0) albedo = mix(albedo, toLinear(vec3(0.64, 0.63, 0.6)), 0.6);
          }
          if (m >= 0.0) albedo *= mix(materialShade(m, at), 1.0, max(aerial, fogAmt));
        }
        bool gridded = vWin.x > 0.5;
        float wallRow = gridded ? floor(vFacade.y) : vHeight / 3.4;
        bool windowAboveTerrain = wallRow >= firstRow(gridded ? floor(vFacade.x) : 0.0);
        if (gridded && windowAboveTerrain) {
          vec2 uv = vFacade.xy;
          if (uv.x >= 0.0 && uv.x < vWin.x && uv.y < vWin.y) {
            vec3 frame = skin > 0.5 ? skinFrame : toLinear(uFrame);
            float hg = seeded(vColor, 13.3);
            vec3 cityGlass = hg < 0.3 ? uGlass0 : hg < 0.6 ? uGlass1 : hg < 0.8 ? uGlass3 : uGlass2;
            vec3 glass = skin > 0.5 ? skinGlass * 0.85 : toLinear(cityGlass) * 0.85;
            if (skin > 0.5 && skin < 1.5) glass = modGlass(seeded(vColor, 13.3)) * 0.9;
            vec2 cellM = vWin.zw;
            // dense / fogged towers: skip archetype/shutters (Manhattan fill-rate)
            float far = max(
              smoothstep(0.16, 0.4, max(fwidth(uv.x), fwidth(uv.y))),
              max(fogAmt * 1.15, aerial)
            );
            float fa = clamp(vWinSize.x * vWinSize.y / (cellM.x * cellM.y), 0.0, 1.0);
            if (far > 0.82) {
              // cheap average glass fill (no cityWindow / modernWindow / cracks)
              float gaFast = fa * 0.72;
              albedo = albedo * (1.0 - fa) + frame * (fa - gaFast) + glass * gaFast;
            } else {
              float ga = fa * 0.8464;
              CityWin cwAvg;
              ModWin mwAvg;
              bool useCity = skin < 0.5;
              bool useMod = skin > 0.5 && skin < 1.5;
              if (useCity) {
                cwAvg = cityWindow(floor(uv), cellM, vWinSize, vWin.x);
                ga = clamp(4.0 * cwAvg.size.x * cwAvg.size.y / (cellM.x * cellM.y), 0.0, 1.0) * cwAvg.share;
                fa = min(1.0, ga * 1.25);
              } else if (useMod) {
                mwAvg = modernWindow(floor(uv), cellM, vWinSize, vWin.x);
                ga = clamp(4.0 * mwAvg.size.x * mwAvg.size.y / (cellM.x * cellM.y), 0.0, 1.0) * mwAvg.share;
                fa = min(1.0, ga * 1.1);
              }
              vec2 p = (fract(uv) - 0.5) * cellM;
              vec2 aa = max(fwidth(uv) * cellM, vec2(1e-4)) * 0.75;
              float f = box(p, vWinSize * 0.5, aa);
              float g = box(p, vWinSize * 0.46, aa);
              vec3 framePaint = frame;
              if (skin > 2.5) {
                // victorian: taller, narrower sash windows in white or cream surrounds,
                // a lintel above and a sill below, string courses on some houses, doors below
                vec2 ws = vWinSize * vec2(0.8, 1.06);
                f = box(p, ws * 0.5 + 0.04, aa);
                g = box(p, ws * 0.46, aa);
                float doorTall;
                float keep = uTexOn > 0.5 && uv.y < 1.0 && doorColumn(floor(uv.x), 3.0, doorTall) >= 0.0 ? 0.0 : 1.0;
                // drawn surround, lintel and sill (the pictures bring their own)
                if (uTexOn < 0.5) {
                  float surround = box(p, ws * 0.5 + vec2(0.12, 0.12), aa);
                  float lintel = box(p - vec2(0.0, ws.y * 0.5 + 0.13), vec2(ws.x * 0.5 + 0.18, 0.08), aa);
                  float sill = box(p - vec2(0.0, -ws.y * 0.5 - 0.12), vec2(ws.x * 0.5 + 0.16, 0.05), aa);
                  albedo = mix(albedo, skinTrim, max(surround, max(lintel, sill)));
                }
                if (hb2 < skinOpt.z && fract(uv.y) < 0.05) albedo = skinTrim * 0.96;
                if (uTexOn > 0.5) {
                  // the window picture, its sashes in the frame colour; the doors are pictures
                  // standing on the ground (below)
                  float k = vicPicture();
                  vec4 fit = fitOpening(k, ws * 0.46, vec2(0.0), cellM);
                  vec3 pic = openingGlass(k, p - fit.zw, fit.xy);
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
              } else if (skin > 1.5) {
                if (hb2 < 0.6) albedo = mix(albedo, glass * 0.95, step(abs(p.y), vWinSize.y * 0.46));
                if (hb3 < skinOpt.y && fract(uv.y) < 0.035) albedo = slot(16, hb);
                f = box(p, vWinSize * 0.47, aa);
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
                  vec3 pic = (k == OP_RIBBON ? openingRepeat(k, q, mwAvg.size, wallM.x) : openingGlass(k, q, mwAvg.size)) * mwAvg.open;
                  g = pic.g; f = pic.b;
                  framePaint *= toLinear(vec3(pic.r)).x / 0.6;
                }
                if (k >= 0.0) {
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
              // a door at the foot of the column takes the ground-floor cell instead of its window
              // (drawn below, on the ground)
              if (uTexOn > 0.5 && (useCity || useMod) && uv.y < 1.0) {
                float tall;
                if (doorColumn(floor(uv.x), useCity ? 0.0 : 1.0, tall) >= 0.0) {
                  f = 0.0; g = 0.0;
                }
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
              vec3 pane = mix(glass, glass * 0.62, crack.z * 0.55);
              vec3 crackCol = mix(glass * 1.08, vec3(0.38, 0.4, 0.42), 0.42);
              pane = mix(pane, crackCol, crack.x * 0.88);
              pane = mix(pane, vec3(0.01), crack.y);
              vec3 sharp = mix(mix(albedo, framePaint, f), pane, g);
              vec3 average = albedo * (1.0 - fa) + frame * (fa - ga) + glass * ga;
              albedo = mix(sharp, average, far);
            }
          }
        }
        // ---- futuristic (perf-first): keep the look, ditch heavy mirror/atan fill-rate
        float mirror = 0.0;
        vec3 futureLit = vec3(0.0);
        vec3 env_tint = vec3(1.0);
        if (skin > 1.5 && skin < 2.5) {
          float kind = seeded(vColor, 11.3);
          float floorH = vWin.x > 0.5 ? vWin.w : 3.4;
          float fy = fract(wallM.y / floorH);
          float far = max(smoothstep(0.08, 0.28, max(fwidth(wallM.x), fwidth(wallM.y)) / floorH), max(fogAmt, aerial));
          vec3 cool = glowTone(hb2);
          vec3 pane = slot(4, hb2) * 0.88;
          vec3 steel = toLinear(vec3(0.9, 0.92, 0.94));
          // the window grid's run (m). A narrow wall has none, so no glass is drawn on it.
          float wallLen = vWin.x * vWin.z;
          if (roofFace) {
            albedo = hb2 < 0.62
              ? toLinear(vec3(0.92, 0.94, 0.93)) * (0.98 + 0.05 * hb3)
              : pickRoof(hb) * (1.0 + (hb2 - 0.5) * 2.0 * skinRoofRange);
            // concrete panels on the flat roofs, metal panels on the sloped ones
            if (far < 0.98) albedo *= mix(materialShade(normalize(vNormal).y > 0.97 ? 6.0 : 8.0, vWorld.xz), 1.0, far);
          } else if (!windowAboveTerrain || vWin.x < 0.5) {
            albedo = steel * materialShade(8.0, vec2(wallM.x, -wallM.y));
          } else if (far > 0.55) {
            // mid/far towers: two-tone stripe only (no lattice/fins/diagrid), and only over the
            // window grid — the corner piers stay steel
            float inRun = step(0.0, vFacade.x) * step(vFacade.x, vWin.x);
            float band = step(0.38, fy) * inRun;
            albedo = mix(steel, pane, (band * 0.85 + 0.15) * inRun);
            mirror = 0.18 * (1.0 - fogAmt) * inRun;
            futureLit = cool * step(0.72, hb3) * band * 0.35;
          } else if (kind < 0.4) {
            // mirror / glass curtain — a bay the wall's end would slice is left out, steel instead
            float room = 1.6 + floor(hb2 * 2.0) * 0.55;
            float bay = wholeBay(wallM.x, room, wallLen);
            float lines = max(step(0.46, abs(fract(wallM.x / room) - 0.5)), step(0.46, abs(fy - 0.5)));
            bool gold = kind > 0.26;
            if (gold) {
              pane = mix(toLinear(vec3(0.82, 0.78, 0.7)), toLinear(vec3(0.74, 0.72, 0.68)), hb3) * 0.88;
              steel = toLinear(vec3(0.92, 0.88, 0.8));
              env_tint = vec3(1.08, 1.02, 0.94);
            }
            if (uTexOn > 0.5) {
              // the curtain wall picture, one floor high: its five panes, each whole or not at all
              float panePitch = floorH * openingAspect(OP_FUT_CURTAIN) / 5.0;
              bay = wholeBay(wallM.x, panePitch, wallLen);
              if (bay > 0.5) {
                vec3 pic = openingAt(OP_FUT_CURTAIN, vec2(fract(wallM.x / (floorH * openingAspect(OP_FUT_CURTAIN))), 1.0 - fy));
                lines = 1.0 - pic.g;
                steel *= toLinear(vec3(pic.r)).x / 0.45;
              }
            }
            lines = mix(1.0, lines, bay);
            albedo = mix(pane, steel, lines);
            mirror = 0.42 * (1.0 - lines);
            futureLit = cool * step(0.8, hb) * (1.0 - lines) * 0.5;
          } else if (kind < 0.7) {
            // steel + glass floor ribbons (covers old stripe / diagrid looks)
            float split = 0.32 + hb2 * 0.14;
            float bay = wholeBay(wallM.x, 1.4, wallLen);
            float band = step(split, fy) * bay;
            float mull = step(0.46, abs(fract(wallM.x / 1.4) - 0.5)) * band;
            if (uTexOn > 0.5) {
              // the ribbon picture over the band: a pane the wall's end would slice stays steel
              vec4 pb = openingPane(OP_RIBBON);
              float tall = (1.0 - split) * floorH / (pb.w - pb.y);
              bay = wholeBay(wallM.x, tall * openingAspect(OP_RIBBON) / 6.0, wallLen);
              band = step(split, fy) * bay;
              if (bay > 0.5) {
                vec3 pic = openingAt(OP_RIBBON, vec2(fract(wallM.x / (tall * openingAspect(OP_RIBBON))), pb.y + (1.0 - fy) / (1.0 - split) * (pb.w - pb.y)));
                mull = band * (1.0 - pic.g);
                steel *= mix(1.0, toLinear(vec3(pic.r)).x / 0.45, band);
              } else mull = 0.0;
            }
            albedo = mix(mix(steel, pane, band), steel * 0.92, mull);
            // metal panels on the steel
            albedo *= mix(materialShade(8.0, vec2(wallM.x, -wallM.y)), 1.0, band * (1.0 - mull));
            mirror = band * (1.0 - mull) * 0.32;
            futureLit = cool * step(0.78, hb3) * band * 0.45;
          } else {
            // white fins / modules: a slot the wall's end would slice stays a fin
            float pitch = 0.95 + hb2 * 0.5;
            float bay = wholeBay(wallM.x, pitch, wallLen);
            float fin = step(0.32, abs(fract(wallM.x / pitch) - 0.5));
            float win = step(0.36, fy) * step(fy, 0.84) * (1.0 - fin) * bay;
            if (uTexOn > 0.5 && bay > 0.5) {
              // the slots between the fins glazed with the curtain wall picture (its mullions and transoms)
              vec4 pb = openingPane(OP_FUT_CURTAIN);
              vec3 pic = openingAt(OP_FUT_CURTAIN, vec2(pb.x + (fract(wallM.x / pitch) - 0.18) / 0.64 * (pb.z - pb.x), pb.y + (0.84 - fy) / 0.48 * (pb.w - pb.y)));
              win *= pic.g;
            }
            vec3 white = toLinear(vec3(0.97, 0.98, 0.96));
            albedo = mix(white * materialShade(8.0, vec2(wallM.x, -wallM.y)), pane, win);
            mirror = win * 0.28;
            futureLit = cool * step(0.55, hb) * win * 0.4;
          }
          // city-grid cracks do not match ribbons — re-test on glass bands only
          broken = 0.0;
          if (!roofFace && mirror > 0.04) {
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
        if (uTexOn > 0.5 && vWin.x > 0.5 && !roofFace && vFacade.y < 1.2 && vFacade.x >= 0.0 && vFacade.x < vWin.x
            && max(fwidth(vFacade.x), fwidth(vFacade.y)) < 0.3 && fogAmt < 0.9) {
          bool city = skin < 0.5;
          float style = skin < 0.5 ? 0.0 : skin < 1.5 ? 1.0 : skin < 2.5 ? 2.0 : 3.0;
          float col = floor(vFacade.x);
          float tall;
          float dk = doorColumn(col, style, tall);
          if (dk >= 0.0) {
            vec2 q = vec2((fract(vFacade.x) - 0.5) * vWin.z, (vFacade.y - groundRow(col)) * vWin.w);
            // a front door stands on its step (doorSteps.ts), a garage or revolving door on the ground
            if (dk != OP_GARAGE && dk != OP_DOOR_REVOLVING) {
              float wanted = dk == OP_DOOR_PORTAL ? 3.0 : dk == OP_DOOR_VIC ? 2.9 : dk == OP_DOOR_DOUBLE ? 2.8 : 2.5;
              float room = (1.0 - groundRow(col)) * vWin.w + (vWin.w - vWinSize.y) * 0.5 - 0.3;
              q.y -=${glslFloat(STEP_RISE)};
              tall = min(room - ${glslFloat(STEP_RISE)}, wanted);
            }
            vec3 d = doorPicture(dk, q, vWin.z, tall);
            // the same glass as the house's windows (and on the glass towers their pane, mirroring the sky)
            float hg = seeded(vColor, 13.3);
            vec3 doorGlass = city ? toLinear(hg < 0.3 ? uGlass0 : hg < 0.6 ? uGlass1 : hg < 0.8 ? uGlass3 : uGlass2) * 0.85
              : style < 1.5 ? modGlass(hg) * 0.9 : style < 2.5 ? slot(4, hb2) * 0.88 : skinGlass * 0.85;
            vec3 trim = city ? toLinear(uFrame) : skinTrim;
            albedo = mix(albedo, mix(doorColour(dk, d.r, trim), doorGlass, d.g), d.b * (1.0 - aerial));
            mirror *= 1.0 - d.b * (1.0 - d.g);
          }
        }
        // a door step: its own stone or concrete whatever the skin, faintly textured
        if (vWin.y < ${glslFloat(STEP_ROWS + 0.5)}) {
          vec2 at = abs(vNormal.y) > 0.5 ? vWorld.xz : vec2(vWorld.x + vWorld.z, vWorld.y);
          albedo = toLinear(vColor) * mix(1.0, materialShade(1.0, at * 2.0), 1.0 - aerial);
          mirror = 0.0;
          futureLit = vec3(0.0);
        }
        vec3 n = normalize(vNormal);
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
        // comic-like light, but sunlit walls stand clearly apart from the shaded ones
        float d = max(dot(n, uSun), 0.0);
        if (d > 0.0) d *= sunLight(vWorld, n);
        vec3 light = n.y > 0.5
          ? (uAmbient + uSunColor * d) / 1.2
          : (uAmbient + uSunColor * 0.5 * d) / 0.84;
        // the foot of a wall gets less sky (the street and the ground hem it in): darker low down
        if (n.y < 0.5) light *= mix(0.62, 1.0, smoothstep(0.0, 2.2, vHeight));
        // street light reaches the lower floors of the walls, not the roofs
        vec3 color = moonSurface(albedo) * light
          + albedo * (headlight(vWorld, n) + lampLight() * (n.y > 0.5 ? 0.0 : 1.0 - smoothstep(1.5, 9.0, vHeight)));
        // futuristic glass: always cheap sky tint (old reflect+atan+pow was the Manhattan killer)
        if (mirror > 0.02) {
          vec3 sky = toLinear(uFogColor) * env_tint;
          float facing = 0.35 + 0.4 * max(0.0, 1.0 - abs(n.y));
          color = mix(color, sky * 1.15, mirror * facing);
          color += uSunColor * (0.35 * mirror * d);
        }
        color += futureLit * 1.1 * uNight;
        color += fireEmit;
        // at night a share of the windows is lit, each window its own warm tone
        if (uNight > 0.01 && vWin.x > 0.5 && windowAboveTerrain && !(skin > 1.5 && skin < 2.5 && !roofFace)) {
          vec2 uv = vFacade.xy;
          if (uv.x >= 0.0 && uv.x < vWin.x && uv.y < vWin.y) {
            vec2 cell = floor(uv);
            float h = seeded(vec3(cell + vColor.rg * 37.0, 0.0), 94.0);
            float litShare = skin > 0.5 ? skinOpt.x : 0.38;
            float lit = step(1.0 - litShare, h) * uNight * (1.0 - broken) * (1.0 - fireHole);
            if (lit > 0.01) {
              float farN = max(smoothstep(0.18, 0.45, max(fwidth(uv.x), fwidth(uv.y))), aerial);
              float share;
              if (farN > 0.88) {
                share = vWinSize.x * vWinSize.y / (vWin.z * vWin.w) * 0.72;
              } else {
                vec2 p = (fract(uv) - 0.5) * vWin.zw;
                vec2 aa = max(fwidth(uv) * vWin.zw, vec2(1e-4)) * 0.75;
                float g = box(p, vWinSize * 0.46, aa);
                float full = vWinSize.x * vWinSize.y / (vWin.z * vWin.w) * 0.85;
                if (skin < 0.5) {
                  CityWin cw = cityWindow(cell, vWin.zw, vWinSize, vWin.x);
                  g = box(p - cw.off, cw.size, aa) * cw.open;
                  full = 4.0 * cw.size.x * cw.size.y / (vWin.z * vWin.w) * cw.share;
                  // the pictures' own panes light up (not their bars), doors stay dark
                  if (uTexOn > 0.5) {
                    float k = cityPicture(cw, cell);
                    vec4 fit = fitOpening(k, cw.size, cw.off, vWin.zw);
                    g = doorIn(cell, 0.0) ? 0.0 : openingGlass(k, p - fit.zw, fit.xy).g * cw.open;
                  }
                } else if (skin < 1.5) {
                  ModWin mw = modernWindow(cell, vWin.zw, vWinSize, vWin.x);
                  g = box(p - mw.off, mw.size, aa) * mw.open * (mw.kind == 2.0 ? 0.0 : 1.0);
                  full = 4.0 * mw.size.x * mw.size.y / (vWin.z * vWin.w) * mw.share;
                  float k = uTexOn > 0.5 ? modPicture(mw, cell) : -1.0;
                  if (k == OP_RIBBON) g = openingRepeat(k, p - mw.off, mw.size, vFacade.x * vWin.z).g * mw.open;
                  else if (k >= 0.0) {
                    vec4 fit = fitOpening(k, mw.size, mw.off, vWin.zw);
                    g = openingGlass(k, p - fit.zw, fit.xy).g * mw.open;
                  }
                  if (uTexOn > 0.5 && doorIn(cell, 1.0)) g = 0.0;
                } else if (skin > 2.5 && uTexOn > 0.5) {
                  float k = vicPicture();
                  vec4 fit = fitOpening(k, vWinSize * vec2(0.8, 1.06) * 0.46, vec2(0.0), vWin.zw);
                  g = doorIn(cell, 3.0) ? 0.0 : openingGlass(k, p - fit.zw, fit.xy).g;
                }
                // the light is twice white: a pixel the glass half covers would still show full
                // white and the pane's edge would step; squared, the edge falls off as it looks
                share = mix(g * g, full, farN);
              }
              vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(1.0, 0.86, 0.6), fract(h * 7.0));
              if (skin > 0.5) warm = glowTone(fract(h * 7.0));
              // a light, not a pale wall: above white, tone mapping and bloom make it glow
              color += glowing(warm) * 1.1 * share * lit;
            }
          }
        }
        gl_FragColor = linearToOutputTexel(vec4(fogged(color, vWorld), 1.0));
      }
    `,
  });
}

