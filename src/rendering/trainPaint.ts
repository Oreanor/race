import type * as THREE from 'three';

export const railModels = {
  lead: 'train.glb', passenger: 'wagon.glb', cargo: 'wagon_cargo.glb', tank: 'wagon_tank.glb',
  leadOld: 'train_old.glb', passengerOld: 'wagon_old.glb', cargoOld: 'wagon_cargo_old.glb',
  tram: 'tram.glb', tramOld: 'tram_old.glb',
};
export type RailModel = keyof typeof railModels;

// Both LODs share the same 14-bit local grid. Work in 512 units per car,
// before instancing, so removing a pantograph in the LOD can't move the windows.
// x is the distance from the closer end, y is height, z is across the car.
const paint: Record<RailModel, string> = {
  lead: /* glsl */ `
    float z = abs(p.z - 45.8);
    c = mix(steel, ivory, band(y,45.,96. + 15.*band(x,-1.,88.)));
    float stripe = 46. + clamp((x-80.)*0.6,0.,14.);
    c = mix(c, red, band(y,stripe-2.,stripe+2.));
    float door = panel(x,y,69.,72.,11.,27.,2.);
    c = mix(c, steel, door);
    c = mix(c, ivory, panel(x,y,69.,72.,10.,26.,2.));
    c = mix(c, glass, panel(x,y,69.,85.,7.,10.,3.));
    c = mix(c, steel, panel(x,y,63.,68.,2.5,1.,0.5));
    float windshield = band(x,-1.,42.) * band(y,70.,101.) * band(z,-1.,36.);
    c = mix(c, glass, windshield);
    c = mix(c, steel, windshield * band(z,-1.,1.));
    float vents = panel(p.x,y,379.,76.,36.,13.,1.) + panel(p.x,y,321.,77.,14.,14.,1.);
    c = mix(c, steel * (0.65+0.6*slats(y,4.,0.5)), vents);
    c = mix(c, black, band(x,-1.,22.) * panel(z,y,29.,55.,8.,4.,2.));
    c = mix(c, ivory, band(x,-1.,22.) * panel(z,y,29.,55.,5.,2.,1.));
    c = mix(c, red, band(y,112.,121.) * band(x,96.,168.));
  `,
  passenger: /* glsl */ `
    float z = abs(p.z - 44.9);
    c = mix(steel, ivory, band(y,47.,113.) * band(x,16.,270.));
    float stripe = 49. + clamp((x-68.)*0.55,0.,13.);
    c = mix(c, red, band(y,stripe-2.5,stripe+2.5) * band(x,16.,270.));
    c = mix(c, steel, panel(x,y,52.,75.,15.,36.,3.));
    c = mix(c, ivory, panel(x,y,52.,75.,13.5,34.,3.));
    c = mix(c, glass, panel(x,y,52.,89.,8.,14.,4.));
    c = mix(c, steel, panel(x,y,44.,68.,3.,1.,0.5));
    float windows = panel(x,y,256.,86.,172.,17.,4.) * band(z,34.,60.);
    float post = band(abs(mod(x-84.,57.33)-28.665),25.,30.);
    c = mix(c, mix(glass,black,post), windows);
    c = mix(c, steel, band(x,-1.,16.) * band(z,-1.,25.));
  `,
  cargo: /* glsl */ `
    float stripe = 78. + clamp((x-130.)*0.65,0.,14.);
    c = mix(steel, vec3(0.18,0.22,0.27), band(y,42.,200.));
    c = mix(c, vec3(0.34,0.046,0.025), band(y,42.,stripe));
    c = mix(c, ivory, band(y,stripe-2.,stripe+2.));
    float door = panel(x,y,256.,95.,67.,49.,1.);
    c = mix(c, steel * (2.5+slats(x,6.,0.5)), door);
  `,
  tank: /* glsl */ `
    c = mix(steel, vec3(0.45,0.47,0.50), band(y,84.,156.));
    c = mix(c, red, band(y,81.,87.));
    c = mix(c,steel,band(abs(p.x-276.),8.,11.) * band(y,42.,160.));
  `,
  leadOld: /* glsl */ `
    c = mix(black,steel,band(y,55.,210.));
    float wheel = abs(mod(p.x-110.5,91.)-45.5);
    float rim = length(vec2(wheel,y-34.));
    float wheels = band(p.x,119.,373.) * band(abs(p.z-56.),20.,37.);
    c = mix(c, vec3(0.3,0.022,0.01), wheels * band(rim,0.,28.));
    c = mix(c, vec3(0.24), wheels * band(rim,28.,32.));
    c = mix(c, vec3(0.32,0.18,0.05), band(y,107.,109.) * band(p.x,43.,326.));
    c = mix(c, red, band(y,26.,36.) * band(p.x,0.,42.));
  `,
  passengerOld: /* glsl */ `
    c = mix(steel, vec3(0.023,0.067,0.028),band(y,38.,118.) * band(x,48.,270.));
    float pane = abs(mod(x-67.,55.)-27.5);
    float side = band(x,67.,270.) * band(abs(p.z-55.6),40.,61.);
    c = mix(c, brass, side * panel(pane,y,0.,92.,18.,20.,1.));
    c = mix(c, glass, side * panel(pane,y,0.,92.,16.,18.,1.));
    c = mix(c, brass, band(y,64.,66.) * band(x,48.,270.));
  `,
  cargoOld: /* glsl */ `
    float boards = band(y,64.,192.) * band(x,27.,270.);
    float grain = slats(y,12.,0.84);
    c = mix(c, vec3(0.17,0.071,0.032) * (0.68+0.32*grain),boards);
    float braces = max(band(abs(x-114.),0.,4.),band(abs(x-193.),0.,4.));
    c = mix(c,steel,boards * braces);
  `,
  tram: /* glsl */ `
    float z = abs(p.z - 42.9);
    c = mix(steel,ivory,band(y,10.,110.));
    c = mix(c, black, band(y,42.,95.));
    c = mix(c, red, band(y,33.,41.));
    float door = min(abs(x-87.),abs(x-256.));
    c = mix(c,steel,band(door,-1.,26.) * band(y,12.,94.));
    c = mix(c,glass,band(door,2.,23.) * band(y,24.,88.));
    float pane = min(abs(x-146.),abs(x-202.));
    c = mix(c,glass, panel(pane,y,0.,68.,25.,22.,2.));
    c = mix(c,glass,band(x,0.,53.) * band(y,49.,90.) * band(z,0.,37.));
    c = mix(c,black,band(x,0.,19.) * panel(z,y,27.,27.,7.,4.,2.));
    c = mix(c,ivory,band(x,0.,19.) * panel(z,y,27.,27.,5.,2.,1.));
  `,
  tramOld: /* glsl */ `
    c = mix(steel,vec3(0.86,0.64,0.33),band(y,42.,166.));
    c = mix(c,vec3(0.25,0.009,0.018),band(y,47.,98.));
    c = mix(c,brass,band(y,52.,54.) + band(y,93.,96.));
    float door = band(x,33.,90.) * band(y,38.,161.);
    c = mix(c,vec3(0.23,0.096,0.03),door);
    float pane = abs(mod(x-31.,65.)-32.5);
    c = mix(c,glass,band(y,104.,157.) * band(pane,-1.,28.) * (1.-door));
    c = mix(c,glass,door * band(y,100.,151.) * band(abs(x-61.5),3.,22.));
    c = mix(c,brass,band(y,141.,145.) * (1.-door));
  `,
};

// A single program for all stock. The branch is uniform for the entire draw.
const models = Object.keys(railModels) as RailModel[];
const railShader = /* glsl */ `
  uniform int uRailModel;
  varying vec3 vRail;
  float band(float p, float lo, float hi) {
    float w = max(fwidth(p),0.001);
    return clamp((hi-p)/w+0.5,0.,1.) - clamp((lo-p)/w+0.5,0.,1.);
  }
  // Fade fine vents and planks to their average when the pitch is subpixel.
  float slats(float p, float pitch, float duty) {
    float w = max(fwidth(p)/pitch,0.001);
    float d = abs(fract(p/pitch)-0.5) - 0.5*duty;
    return mix(clamp(0.5-d/w,0.,1.),duty,smoothstep(0.4,1.,w));
  }
  float panel(float x,float y,float cx,float cy,float w,float h,float r) {
    vec2 d = abs(vec2(x-cx,y-cy)) - vec2(w,h) + r;
    float edge = length(max(d,0.)) + min(max(d.x,d.y),0.) - r;
    return clamp(0.5-edge/max(fwidth(edge),0.001),0.,1.);
  }
  vec3 railColor(vec3 p) {
    float x = min(p.x,512.-p.x), y = p.y;
    vec3 ivory = vec3(0.80,0.81,0.79), red = vec3(0.68,0.012,0.018);
    vec3 black = vec3(0.009,0.011,0.014), steel = vec3(0.058,0.066,0.077);
    vec3 brass = vec3(0.48,0.26,0.08);
    vec3 glass = mix(vec3(0.019,0.038,0.054),vec3(0.085,0.16,0.19),smoothstep(48.,103.,y));
    vec3 c = black;
    ${models.map((name,i) => `if (uRailModel == ${i}) { ${paint[name]} }`).join(' else ')}
    return c;
  }
`;

export function trainPaint(shader: THREE.WebGLProgramParametersWithUniforms, name: RailModel) {
  shader.uniforms.uRailModel = { value: models.indexOf(name) };
  shader.vertexShader = 'varying vec3 vRail;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>', '#include <begin_vertex>\nvRail = position / 32.0;',
  );
  shader.fragmentShader = railShader + shader.fragmentShader.replace(
    '#include <map_fragment>', 'diffuseColor.rgb *= railColor(vRail);',
  );
}
