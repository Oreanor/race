import * as THREE from 'three';

// Both the rebuilt panes and glass embedded in the body use the car's Phong
// lighting and city reflection. The opaque blue-grey tint conceals the hollow shell.
export const glassTint = new THREE.Color('#577b99');
export const carFinish = { shininess: 96, specular: new THREE.Color('#d8dde8') };
export const glassCoat = 0.85;

// Measured in thousandths of car length, from nose, floor and centreline.
// Side windows are trapezoids in elevation. Windscreens and sloping rear
// windows are measured in plan, with a height cutoff to exclude the boot.
type Side = [bottom: number, top: number, lowerLeft: number, lowerRight: number, upperLeft: number, upperRight: number, minWidth: number];
type End = [start: number, end: number, startWidth: number, endWidth: number, minHeight: number, bow: number];
type Profile = { sides?: Side[]; ends?: End[] };
// The windows are panes in the model files now (scripts/car-parts/fitGlass.mjs), so none is painted on
// the body. The F40 keeps its entry: its engine cover glass and trim are painted with the windows' uniforms.
const profiles: Record<string, Profile> = {
  'ferrari-f40.glb': {},
};

// Fixed-size uniforms keep one shader program for the different silhouettes.
export function paintedWindows(file: string) {
  const profile = profiles[file];
  if (!profile) return;
  const sides = Array.from({ length: 3 }, (_, i) => profile.sides?.[i] ?? [0,1,0,0,0,0,999]);
  const ends = Array.from({ length: 2 }, (_, i) => profile.ends?.[i] ?? [0,1,0,0,999,0]);
  return {
    uSideBounds: { value: sides.map(([lo,hi,,,,,z]) => new THREE.Vector3(lo,hi,z)) },
    uSideEdges: { value: sides.map((s) => new THREE.Vector4(s[2],s[3],s[4],s[5])) },
    uEndBounds: { value: ends.map(([l,r,a,b]) => new THREE.Vector4(l,r,a,b)) },
    uEndCurve: { value: ends.map((s) => new THREE.Vector2(s[4],s[5])) },
  };
}

export const windowMask = /* glsl */ `
  uniform vec3 uSideBounds[3];
  uniform vec4 uSideEdges[3], uEndBounds[2];
  uniform vec2 uEndCurve[2];
  float carWindow(vec3 local) {
    vec3 p = vec3(0.5-local.z, local.y, abs(local.x)) * 1000.0;
    float edge = 1000.0;
    for (int i=0; i<3; ++i) {
      vec3 b = uSideBounds[i];
      vec4 e = uSideEdges[i];
      vec2 span = mix(e.xy, e.zw, clamp((p.y-b.x)/(b.y-b.x), 0.0, 1.0));
      vec2 d = max(vec2(span.x,b.x)-p.xy, p.xy-vec2(span.y,b.y));
      edge = min(edge, max(b.z-p.z, max(d.x,d.y)));
    }
    for (int i=0; i<2; ++i) {
      vec4 b = uEndBounds[i];
      vec2 c = uEndCurve[i];
      float t = clamp((p.x-b.x)/(b.y-b.x), 0.0, 1.0);
      float width = mix(b.z,b.w,t);
      float shift = c.y * pow(min(1.0,p.z/max(1.0,width)),2.0);
      float ends = max(b.x + max(shift,0.0) - p.x, p.x - b.y - min(shift,0.0));
      edge = min(edge, max(ends, max(p.z-width, c.x-p.y)));
    }
    float aa = max(fwidth(edge)*0.55,0.2);
    return 1.0 - smoothstep(-aa,aa,edge);
  }
`;
