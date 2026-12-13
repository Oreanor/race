import * as THREE from 'three';

// Both the rebuilt panes and glass embedded in the body use the car's Phong
// lighting and city reflection. An opaque, dark base hides the empty interior.
export const glassTint = new THREE.Color('#293945');
export const carFinish = { shininess: 96, specular: new THREE.Color('#d8dde8') };
export const glassCoat = 0.85;

// Measured in thousandths of car length, from nose, floor and centreline.
// Side windows are trapezoids in elevation. Windscreens and sloping rear
// windows are measured in plan, with a height cutoff to exclude the boot.
type Side = [bottom: number, top: number, lowerLeft: number, lowerRight: number, upperLeft: number, upperRight: number, minWidth: number];
type End = [start: number, end: number, startWidth: number, endWidth: number, minHeight: number, bow: number];
type Profile = { sides?: Side[]; ends?: End[] };
const profiles: Record<string, Profile> = {
  'family-car.glb': {
    sides: [[216,303,558,697,560,655,115]],
    ends: [[303,397,164,143,215,16],[712,764,139,155,216,-7]],
  },
  'chevy-taxi.glb': {
    sides: [[241,321,384,519,384,519,114],[241,317,542,653,542,651,113],[241,303,666,750,666,677,112]],
    ends: [[302,363,141,125,236,14],[729,822,137,147,233,-9]],
  },
  'gaz-24-militia.glb': {
    sides: [[205,286,319,494,385,494,112],[205,285,515,687,516,626,110]],
    ends: [[273,355,152,133,204,16],[728,801,132,147,204,-12]],
  },
  'fleetline-police.glb': {
    sides: [[240,312,348,505,399,504,102],[236,309,535,742,535,649,100]],
    ends: [[311,360,127,116,237,10]],
  },
  'ferrari-f40.glb': {
    ends: [[273,451,154,113,166,43]],
  },
  'laferrari.glb': {
    sides: [[149,206,390,562,458,597,90]],
    ends: [[241,438,130,101,132,67]],
  },
  'mclaren-f1-gtr.glb': {
    sides: [[155,222,352,603,454,561,94],[165,211,619,725,597,625,88]],
    ends: [[205,441,147,101,144,72]],
  },
  'gallardo-police.glb': {
    sides: [[207,251,622,737,596,626,102]],
    ends: [[181,410,171,135,150,56]],
  },
  'datsun-280zx-turbo.glb': {
    sides: [[166,222,412,636,525,636,94],[171,217,674,799,674,691,95]],
    ends: [[373,495,136,107,147,41],[702,932,105,118,144,-8]],
  },
  'batmobile.glb': {
    sides: [[126,155,450,626,491,601,56]],
    ends: [[434,614,76,71,122,42]],
  },
  'car.glb': { ends: [[350,491,138,106,171,29]] },
  'ford-32-tudor.glb': { ends: [[384,409,115,116,324,2]] },
  'car-3.glb': { ends: [[211,239,91,79,197,6],[398,414,75,75,201,0]] },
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
