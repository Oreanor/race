import * as THREE from 'three';
import { fireNoise } from '../effects/fireFx.ts';
import { DRAGON_Z, pressureRadius, QUAY_EDGE } from './waterfront.ts';
import { DRAGON_FIRE, SNAP_POSE } from './timeline.ts';
import { Scenery, groupAt, randomSequence, v, ease, mix } from './geometry.ts';

export type Setting = 'summer' | 'siege' | 'base' | 'night';

// Shared by the sky and the camera. The summer sun clears the roofs at
// the far end of the avenue and enters the camcorder as it tilts up.
export const SUMMER_SUN = v(.147, .328, -1);

/** A continuous sky across the edits. The dark cloud bank still catches the light of the fires below. */
export function city(scene: THREE.Scene) {
  const night = { value: 0 }, war = { value: 0 }, time = { value: 0 };
  const quay = { value: 0 }, breath = { value: 0 };
  const radius = { value: 0 };
  const runway = { value: 0 }, portal = { value: 0 };
  const noise = { value: fireNoise() };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1950, 48, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { night, war, time, noise, quay, summerSun: { value: SUMMER_SUN } },
    vertexShader: `
      varying vec3 skyDir;
      void main(){
        skyDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: `
      uniform highp sampler3D noise;
      uniform float night,war,time,quay;
      uniform vec3 summerSun;
      varying vec3 skyDir;

      vec2 turn(vec2 p, float a) {
        float s = sin(a), c = cos(a);
        return mat2(c,s,-s,c)*p;
      }

      // Intersect the cloud ceiling in world space. The open eye stays
      // above the quay as the viewer backs out and tilts down.
      vec3 stormEye(vec3 sky, vec3 ray) {
        vec2 ceiling = cameraPosition.xz + ray.xz * ((318.-cameraPosition.y)/ray.y);
        vec2 p = (ceiling-vec2(65.,-190.))/vec2(228.,104.);
        float radius = length(p);
        if (radius > 1.36) return sky;

        // The slow outer clouds break up the much faster inner bands.
        // Keep the samples Cartesian so there is no polar seam.
        float t = time-53.8;
        vec2 drift = turn(p,-.47*t+1.15*radius);
        vec3 layer = vec3(drift*.6,.23+.064*t);
        vec4 rolls = texture(noise,layer)-.5;
        vec4 spray = texture(noise,layer*3.1+.19*rolls.bgr)-.5;
        vec4 wisp = texture(noise,layer*8.6+.11*spray.agr)-.5;
        vec4 cloud = rolls+.53*spray+.28*wisp;
        float bent = radius+.098*cloud.g;
        float a = 4.9*log(1.+1.93*bent) - t*(.23+.46/(.52+radius));
        vec2 wind = turn(p+.045*cloud.rb,a);
        vec3 uv = vec3(.38*wind,.39+t*.022);
        vec4 banks = texture(noise,uv)-.5;
        vec4 curls = texture(noise,uv*2.51+.12*banks.rgb)-.5;
        vec4 mist = texture(noise,uv*6.7+.13*curls.bgr)-.5;
        vec4 eddy = banks+.51*curls+.24*mist+.45*cloud;
        float r = bent+.09*eddy.r+.042*eddy.b;
        float ridge = smoothstep(-.27,.34,eddy.g+.27*eddy.a);
        float fringe = smoothstep(.02,.48,eddy.a+.31*eddy.g);
        float wall = exp(-6.3*abs(r-.34));
        float lip = exp(-37.*abs(r-.319-.024*eddy.g));
        vec3 veil = mix(vec3(.006,.019,.064), vec3(.078,.181,.35),ridge);
        veil += vec3(.12,.32,.56)*fringe*(.28+ridge);
        veil += vec3(.17,.48,1.)*wall*(.19+1.14*ridge+.49*fringe);
        veil += vec3(.58,.93,1.22)*lip*(.23+1.64*fringe);
        vec3 deep = vec3(.002,.006,.023)+vec3(.039,.11,.24)*wall*(.21+ridge);
        vec3 vortex = mix(deep,veil,smoothstep(.15,.34,r+.035*eddy.a));
        float shadow = smoothstep(.08,.47,cloud.a)*smoothstep(.3,.76,r);
        return mix(vortex,sky,max(shadow*.83,smoothstep(.67,1.27,r)));
      }

      void main(){
        vec3 dir = normalize(skyDir);
        float h = max(0.,dir.y);
        float dusk = war*(1.-night);
        vec3 sun = normalize(mix(summerSun,vec3(.21,.114+.25*night,-1.),war));
        float r = length(dir-sun);
        vec3 zenith = mix(vec3(.026,.27,.87),vec3(.045,.054,.28),war);
        vec3 horizon = mix(vec3(.79,1.05,1.28),vec3(2.45,.49,.092),war);
        horizon = mix(horizon,vec3(.122,.196,.35),night);
        zenith = mix(zenith,vec3(.005,.013,.047),night);
        vec3 sky = mix(horizon,zenith,smoothstep(-.06,.45,h));
        vec3 light = mix(vec3(1.,.72,.36),vec3(1.,.24,.04),dusk);
        light = mix(light,vec3(.38,.69,1.),night);
        sky += light*(mix(.046,.078,war)/(.055+r)+1.2*exp(-r*13.));
        vec3 uv = vec3(dir.xz*.19/(h+.105),.4)+vec3(time*.003,0.,0.);
        vec4 n = texture(noise,uv);
        vec4 b = texture(noise,uv*2.83+.24*n.rgb);
        vec4 c = texture(noise,uv*7.42+.17*b.rgb);
        float cloud = n.g*.59+b.a*.28+c.g*.13;
        float cover = smoothstep(.49-.079*war,.625-.078*war,cloud)*smoothstep(.006,.14,h);
        vec3 back = mix(vec3(1.94,1.92,1.95),vec3(.62,.125,.17),war);
        back = mix(back,vec3(.072,.13,.245),night);
        float billow = smoothstep(.47-.05*war,.72-.05*war,cloud-.08*(b.r-.5));
        vec3 cloudColor = mix(back,zenith*.53+.02,billow*(.44+.56*war));
        cloudColor += light*(.015+.43*dusk)*(1.-billow)*(.18+.21/(.08+r));
        float disk = 1.-smoothstep(.024,.026,r);
        sky += light*disk*mix(7.,2.9,night);
        sky = mix(sky,cloudColor,cover*(.94-.29*dusk)*mix(smoothstep(.03,.19,r),1.,war));
        // A broken amber fringe beneath the blue clouds over the burning blocks.
        float glow = (1.-smoothstep(.04,.44,h))*night*cover*(1.-billow);
        sky += vec3(.44,.052,.006)*glow*pow(n.r,2.);
        if (quay > .5 && h > .4) sky = stormEye(sky,dir);
        gl_FragColor = vec4(sky,1.);
      }`,
  }));
  sky.renderOrder = -20;
  sky.frustumCulled = false;
  scene.add(sky);
  const fog = new THREE.FogExp2(0xa2c8ed);
  scene.fog = fog;

  const rnd = randomSequence(5679);
  const towers = new Scenery();
  const building = (x: number, z: number, w: number, h: number, d: number, color: number) => {
    const tone = new THREE.Color(color).multiplyScalar(0.7 + 0.6 * rnd());
    towers.box(tone, [x, h / 2 - 3, z], [w, h + 6, d]);
    if (h > 75 || rnd() < 0.35) {
      towers.box(tone, [x, h + 1.7, z], [w * 0.78, 4, d * 0.84]);
      towers.box(0x757b89, [x + w * 0.17, h + 4.5, z], [w * 0.24, 4, d * 0.31]);
      if (rnd() < 0.36) towers.box(0x5d6576, [x, h + 10, z], [0.85, 23, 0.85]);
    }
  };
  const colors = [0x789abc, 0x7d8fac, 0xb7af9f, 0x8c7471, 0x535f7e, 0xc3b9ab, 0x5e819e];
  // Midtown beyond a wide opening. There is room for the formation between the two banks of buildings.
  for (let row = 0; row < 4; row++) {
    for (let x = -1150; x < 1150; x += 22 + rnd() * 42) {
      const h = 37 + (1 - 0.16 * row) * (36 + 204 * rnd() ** 3);
      building(x, -925 + row * 127 + rnd() * 46, 22 + rnd() * 42, h, 22 + rnd() * 46, colors[Math.floor(rnd() * colors.length)]);
    }
  }
  // The stepped crown and mast, and the very slender towers facing the park.
  for (const [x, z, w, h] of [[-127, -566, 53, 206], [334, -652, 60, 170], [-438, -686, 48, 188]]) {
    for (const [width, height] of [[1.23, .42], [1, .77], [.75, .91], [.49, 1], [.31, 1.06], [.15, 1.12], [.052, 1.26]]) {
      towers.box(0xbab9b6, [x, h * height / 2, z], [w * width, h * height, w * width]);
    }
  }
  building(147, -715, 26, 264, 21, 0x6390b3);
  building(207, -680, 23, 220, 32, 0x92aecb);
  for (const side of [-1, 1]) for (let i = 0; i < 53; i++) {
    const z = -470 + i * 19;
    building(side * (251 + rnd() * 197), z, 27 + rnd() * 48, 34 + rnd() ** 2 * 122, 33 + rnd() * 24, colors[i % colors.length]);
  }
  const facade = new THREE.MeshLambertMaterial();
  facade.onBeforeCompile = shader => {
    shader.uniforms.uWar = war;
    shader.uniforms.uNight = night;
    shader.vertexShader = 'varying vec3 vBlock;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vBlock = (instanceMatrix * vec4(position,1.)).xyz;
    `);
    shader.fragmentShader = 'varying vec3 vBlock; uniform float uNight, uWar;\n' + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec3 cell = vBlock/vec3(3.1,3.8,3.1);
      vec3 face = abs(normalize(cross(dFdx(vBlock),dFdy(vBlock))));
      vec2 uv = vec2(face.x > .5 ? cell.z : cell.x,cell.y);
      vec2 pane = abs(fract(uv)-.5);
      vec2 aa = clamp(fwidth(uv)*.52,.008,.42);
      vec2 mask = 1.-smoothstep(vec2(.355,.315)-aa,vec2(.355,.315)+aa,pane);
      float win = mask.x*mask.y*(1.-face.y);
      float seed = fract(sin(dot(floor(cell+.01),vec3(52.4,137.6,71.88)))*4191.33);
      diffuseColor.rgb *= mix(1.,.38,uWar)*mix(vec3(1.),vec3(.24,.39,.56)+seed*.15,win);
      totalEmissiveRadiance += win*(step(.89-.10*uNight,seed)*uNight*mix(vec3(.64,.29,.12),vec3(.16,.43,.84),step(.94,seed))
                       + vec3(.018,.056,.105)*(1.-uWar));
    `);
  };
  towers.build(scene, facade, false);

  const fill = new THREE.HemisphereLight();
  const rim = new THREE.DirectionalLight();
  const key = new THREE.DirectionalLight();
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.00028;
  key.shadow.normalBias = 0.055;
  key.shadow.radius = 2;
  scene.add(fill, rim, key, key.target);
  const pavement = groupAt(scene);
  const street = new THREE.MeshPhongMaterial({ color: 0x474454, specular: 0x838794, shininess: 28 });
  // Broken, damp tarmac. Reflections stretch towards the lens at grazing angles.
  street.onBeforeCompile = shader => {
    shader.uniforms.uGrit = noise;
    shader.uniforms.uQuay = quay;
    shader.uniforms.uBreath = breath;
    shader.uniforms.uRadius = radius;
    shader.uniforms.uRunway = runway;
    shader.uniforms.uPortal = portal;
    shader.uniforms.uWar = war;
    shader.uniforms.uNight = night;
    shader.vertexShader = 'varying vec3 vRoad;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vRoad = (modelMatrix*vec4(position,1.)).xyz;
    `);
    shader.fragmentShader = 'varying vec3 vRoad; uniform highp sampler3D uGrit; uniform float uNight,uWar,uQuay,uRunway,uPortal,uBreath,uRadius;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 st = vRoad.xz;
        vec4 grain = texture(uGrit,vec3(st*1.72,.45));
        vec4 waves = texture(uGrit,vec3(st*.037,.1));
        vec4 cracks = texture(uGrit,vec3(st*.145,.03)+.062*waves.rgb+.012*grain.rgb);
        float water = smoothstep(.506,.585,waves.g*.62+cracks.b*.34+grain.r*.04)*(1.-.41*uQuay);
        float seam = abs(cracks.r-.47);
        diffuseColor.rgb *= (.46+.63*grain.b+.73*cracks.r)*(.43+.57*smoothstep(.002,.021,seam));
        diffuseColor.rgb *= 1.-.67*water;
        float grazing = pow(1.-abs(normalize(cameraPosition-vRoad).y),3.);
        float fire = exp(-.16*abs(st.x+17.+2.*grain.g)) + exp(-.19*abs(st.x-29.+3.*grain.b));
        vec3 sky = mix(vec3(.032,.086,.221),vec3(.35,.076,.031),uWar*(1.-uNight));
        float low = 1.-smoothstep(9.,54.,cameraPosition.y);
        totalEmissiveRadiance += (sky+vec3(1.64,.148,.008)*fire)*water*grazing*mix(.14,1.,low)*(1.-uQuay);
        if (uQuay > 0.) {
          // Shattered reflections running from the three streams towards the camera.
          float q = abs(st.x + (cracks.g-.5)*8. + (grain.r-.5)*2.);
          float burn = exp(-.125*q) + .77*exp(-.108*abs(q-32.));
          burn *= smoothstep(-67.,-23.,st.y)*(1.-smoothstep(-10.,131.,st.y))*uBreath;
          float glint = (.044 + water * (.35 + 1.17*grain.b)) * (.54 + cracks.r);
          totalEmissiveRadiance += vec3(.013,.029,.055) + glint*(vec3(.029,.074,.159)+vec3(2.5,.224,.009)*burn);
          // The same impulse breaks the reflections in shallow puddles.
          float wake = uRadius-length(st-vec2(0.,${DRAGON_Z}.)) + 1.5*(cracks.g-.5);
          float ripple = sin(2.9*wake+1.6*grain.g);
          float crest = smoothstep(-1.,0.,wake)*exp(-.105*abs(wake));
          float foam = smoothstep(.3,.96,ripple)*crest*water*uBreath;
          totalEmissiveRadiance += foam*(vec3(.38,.84,1.46)+vec3(2.1,.48,.06)*exp(-.15*abs(st.x)));
        }
        if (uRunway > 0.) {
          // Intersect the reflected view ray with the portal and edge lights.
          // The same noise that breaks up the tarmac distorts both reflections.
          vec3 ray = normalize(vRoad-cameraPosition);
          float wet = (.11+.89*water)*(.24+.76*grain.b);
          vec2 gate = st + ray.xz*7.6/max(.024,-ray.y);
          vec2 smear = vec2(cracks.g-.5,waves.g-.5)*vec2(14.,55.);
          vec2 d = (gate-vec2(0.,-45.)+smear)/vec2(14.,61.);
          vec3 spill = vec3(.036,.37,.93)*uPortal/(1.+dot(d,d));
          float lamp = abs(abs(st.x)-18.4);
          float row = mod(st.y+4.+grain.b,8.)-4.;
          spill += vec3(.01,.12,.65)/(1.+lamp*lamp*1.6+row*row*.27);
          vec2 amber = (st-vec2(-31.,45.)+.43*smear)/vec2(19.,10.);
          spill += vec3(.12,.009,.002)/(1.+dot(amber,amber)*2.);
          totalEmissiveRadiance += spill*wet;
        }
      `).replace('#include <specularmap_fragment>', `
        #include <specularmap_fragment>
        specularStrength *= (.041+water*.48)*(.24+grain.a*grain.r*1.7);
      `).replace('#include <normal_fragment_maps>', `
        #include <normal_fragment_maps>
        normal = normalize(normal + vec3(grain.xy-.5,0.)*(.43-.29*water));
      `);
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2000, 2000), street);
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  pavement.add(ground);
  return {
    light(setting: Setting, t: number, camera: THREE.Camera, target: THREE.Vector3) {
      const day = setting === 'summer', dusk = setting === 'siege';
      const dark = ease(t, 20, 30.5);
      const alarm = ease(t, 7.5, 15);
      night.value = dark;
      quay.value = t >= 53.8 ? 1 : 0;
      breath.value = ease(t, DRAGON_FIRE[1], SNAP_POSE);
      radius.value = pressureRadius(t);
      runway.value = setting === 'base' ? 1 : 0;
      portal.value = ease(t, 30.75, 31.7) * (1 - ease(t, 33.65, 36.9));
      war.value = alarm;
      time.value = t;
      sky.position.copy(camera.position);
      pavement.visible = !day;
      const flight = t >= 14.2 && t < 23.9;
      ground.position.z = t >= 53.8 ? (1000 + QUAY_EDGE) / 2 : flight ? 650 : 0;
      ground.scale.y = t >= 53.8 ? (1000 - QUAY_EDGE) / 2000 : flight ? 1.38 : 1;
      fog.color.set(0xa2c8ed).lerp(new THREE.Color(0xc15a36), alarm).lerp(new THREE.Color(0x183e70), dark);
      fog.density = .00116 + .00067 * alarm - .00032 * dark;
      fill.color.set(0xe9f7ff).lerp(new THREE.Color(0x9ebaff), alarm).lerp(new THREE.Color(0x88acff), dark);
      fill.groundColor.set(0xffdb9c).lerp(new THREE.Color(0xa15442), alarm).lerp(new THREE.Color(0x4e4656), dark);
      const summer = 1 - ease(t, 6.05, 6.53);
      fill.intensity = 1.68 + .26 * summer - .36 * alarm - .34 * dark;
      key.color.set(0xfff0cf).lerp(new THREE.Color(0xff913c), alarm).lerp(new THREE.Color(0x93d9ff), dark);
      key.intensity = mix(2.4, 3.3, alarm) + .42 * summer - .65 * dark;
      rim.color.set(day ? 0xd4eaff : dusk ? 0x54afff : 0xff6d27);
      rim.position.set(day ? -22 : 14, 8 - dark * 6, day ? 3 : 9 - dark * 6);
      rim.intensity = day ? .38 : mix(1.6, 2.36, dark);
      if (quay.value) {
        // A low fire across the river catches the left edge of the armour.
        rim.position.set(-24, 3, -21);
        rim.color.set(0xff2918);
        rim.intensity = .94;
      }
      if (setting === 'base') {
        rim.position.set(13, 6, -23);
        rim.color.set(0x87c7ff);
        rim.intensity = 1.85;
      }
      const park = day && t >= 3.65;
      const span = day ? (park ? 16 : 78) : setting === 'base' ? 85 : t >= 53.8 ? 188 : 105;
      const shadow = key.shadow.camera;
      Object.assign(shadow, { left: -span, right: span, top: span, bottom: -span, near: 1, far: 550 });
      shadow.updateProjectionMatrix();
      // The park camera only pans. Keep the shadow grid on the playground
      // and dim the sun without swinging it across the balloon.
      if (park) key.target.position.set(0, 0, 0);
      else key.target.position.copy(target);
      key.position.copy(key.target.position).add(day ? v(14, 154, -94)
        : quay.value ? v(108, 132, 82) : v(-123, 130, -110));
      if (setting === 'base') {
        const glare = ease(t, 31, 31.77) * (1 - ease(t, 33.05, 34.54));
        fill.intensity *= 1 - .95 * glare;
        rim.intensity *= 1 - .97 * glare;
        key.intensity *= 1 - .94 * glare;
      }
    },
    dispose() { key.shadow.dispose(); },
  };
}
