// Short blue discharges on a surface. Follow a broken contour of the same noise field as
// the dragon's fire, splitting off a finer branch. Each stroke dies before it jumps.
export const ARRIVAL_ARCS = /* glsl */ `
  vec3 arrivalArcs(vec4 field, vec4 bend, vec2 grain, float pulse) {
    vec2 grit = grain - 0.5;
    float path = field.r - 0.5 + 0.24 * (bend.r - 0.5) + 0.08 * grit.r;
    float branch = path + 0.46 * (field.b - 0.5) + 0.08 * grit.g;
    float width = max(0.025, 0.68 * fwidth(path));
    float d = min(abs(path), abs(branch) * 1.8 + 0.009);
    float core = 1.0 - smoothstep(0.0, width * 1.5, d);
    float glow = 1.0 - smoothstep(0.0, 0.16, d);
    float lit = smoothstep(0.0, 0.10, pulse) * (1.0 - smoothstep(0.37, 1.0, pulse));
    float streak = smoothstep(0.61, 0.79, field.g + 0.08 * (bend.g - 0.5) - 0.06 * pulse);
    return (vec3(1.1, 4.4, 7.0) * core + vec3(0.02, 0.6, 2.2) * glow * glow)
           * (lit * streak * min(1.0, 0.08 / width));
  }
`;
