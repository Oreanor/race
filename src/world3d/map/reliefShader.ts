import { RELIEF } from '../tiles/facadeRelief.ts';
import { SIGN_SURFACE } from '../tiles/frontageSigns.ts';
import { SIGN_KINDS } from '../../game/poi.ts';

export const RELIEF_SURFACE = /* glsl */ `
        if (relief && vWin.x < 0.0) {
          // Eight shared corners. Derive a flat normal per face.
          n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
          float kind = vWin.z, y = vFacade.y;
          bool neon = skin > 1.5 && skin < 2.5;
          mirror = 0.0;
          futureLit = vec3(0.0);
          albedo = skin < 0.5 ? toLinear(uFrame) : skinTrim;
          if (kind == ${SIGN_SURFACE}.0) {
            albedo = vec3(0.048, 0.058, 0.066);
            if (vFacade.z > 0.1 && dot(n, vNormal) > 0.9) {
              vec2 uv = vFacade.xy / vec2(vWinSize.x, vWin.w);
              vec2 inset = min(uv, 1.0 - uv) * vec2(vWinSize.x, vWin.w);
              float rim = smoothstep(0.012, 0.023, min(inset.x, inset.y));
              uv.y = 1.0 - (vWinSize.y + clamp(1.0 - uv.y, 0.035, 0.965)) / ${SIGN_KINDS.length}.0;
              vec3 printColor = texture2D(uSigns, uv).rgb;
              albedo = mix(albedo, printColor, rim);
              futureLit = printColor * rim * (0.06 + 0.4 * uNight);
            }
          } else if (kind == ${RELIEF.balcony}.0) {
            if (regional) {
              // Perforated masonry on the same slab and returns as the railing.
              albedo = vPigment.rgb * 0.92;
              if (y > 0.2 && y < vWin.w - 0.085 && abs(n.y) < 0.5) {
                float along = vFacade.x + vFacade.z;
                vec2 hole = abs(fract(vec2(along / 0.24, (y - 0.2) / ((vWin.w - 0.285) / 3.0))) - 0.5);
                if (hole.x + hole.y < 0.39) discard;
                albedo *= 0.76;
              } else if (y > vWin.w - 0.085 && courtyard) albedo = timber;
            } else if (y > 0.16 && abs(n.y) < 0.5) {
              // Periodic alpha cutout across the front and returns in the opaque batch.
              vec2 uv = vec2((vFacade.x + vFacade.z) / 1.2, (y - 0.16) / (vWin.w - 0.16));
              vec2 iron = uTexOn > 0.5 ? texture2D(uMatC, uv).gb
                : vec2(step(abs(fract(uv.x * 8.0) - 0.5), 0.105), 0.5);
              bool rail = y < 0.23 || y > vWin.w - 0.085;
              if (!rail && iron.x < 0.30 && (skin < 0.5 || y > 0.69)) discard;
              albedo = skin < 0.5 || rail ? vec3(0.052, 0.061, 0.067) * (0.45 + iron.y) : vec3(0.09, 0.19, 0.27) * (0.74 + 0.42 * y);
            }
          } else if (kind == ${RELIEF.pier}.0) {
            if (neon) {
              albedo = vec3(0.025, 0.06, 0.11);
              float stripe = abs(vFacade.x - vWinSize.x * 0.5);
              if (dot(n, vNormal) > 0.7) {
                float width = min(0.095, vWinSize.x * 0.31);
                futureLit = stripTone() * (1.0 - smoothstep(width * 0.5, width, stripe));
              }
            } else if (skin > 0.5 && skin < 1.5) albedo = slot(0, hb);
            else albedo *= 1.0 - 0.22 * step(0.95, fract(y / 0.51));
          } else if (kind == ${RELIEF.belt}.0) {
            if (regional) albedo = courtyard ? timber : vPigment.rgb;
            albedo *= 0.74 + 0.26 * smoothstep(0.0, 0.14, y);
            if (neon && abs(y - 0.11) < 0.052) {
              albedo = vec3(0.019, 0.13, 0.18);
              futureLit = stripTone();
            }
          }
          if (kind == ${RELIEF.bay}.0) albedo *= 0.67;
          if (n.y < -0.5) albedo *= 0.53;
        }
`;
