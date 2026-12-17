import * as THREE from 'three';
import { JUDGMENT_DAY } from '../../world3d/map/judgmentDay.ts';
import { cityHaze } from '../cityHaze.ts';

// One static panorama per city. Three prefilters it once for all roughness levels.
// The skyline breaks up the reflected horizon as the walker turns. Hot highlights
// come from the actual point lights, so they stay attached to fires in the world.
export function nightPanorama() {
  const width = 256, height = width / 2;
  const pixels = new Uint8Array(width * height * 4);
  const moon = new THREE.Color(JUDGMENT_DAY.moon.color);
  const sky = new THREE.Color(...JUDGMENT_DAY.night.ambient);
  const c = new THREE.Color();
  // Give the reflected skyline a silver glint while retaining the blue sky fill.
  moon.lerp(new THREE.Color(moon.b, moon.b, moon.b), 0.45);
  for (let x = 0; x < width; x++) {
    const az = 2 * Math.PI * x / width;
    const roof = 0.035 + 0.19 * Math.sin(Math.floor(x / 5) * 13.7) ** 2;
    for (let y = 0; y < height; y++) {
      const up = Math.sin(Math.PI * ((y + 0.5) / height - 0.5));
      if (up < roof) c.copy(sky).multiplyScalar(up < 0 ? 0.09 : 0.035);
      else {
        const band = Math.exp(-(((up - 0.23) / 0.14) ** 2));
        c.copy(moon).multiplyScalar(band * (0.65 + 0.5 * Math.cos(az * 3))).add(sky);
      }
      const i = (y * width + x) * 4;
      pixels[i] = Math.round(255 * c.r);
      pixels[i + 1] = Math.round(255 * c.g);
      pixels[i + 2] = Math.round(255 * c.b);
      pixels[i + 3] = 255;
    }
  }
  const map = new THREE.DataTexture(pixels, width, height);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.colorSpace = THREE.LinearSRGBColorSpace;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export function nightSteel(source: THREE.MeshPhongMaterial, envMap: THREE.Texture, kind: 'chrome' | 'steel' | 'joint') {
  const metal = JUDGMENT_DAY.metal;
  const material = cityHaze(new THREE.MeshStandardMaterial({
    ...metal[kind], envMap, envMapIntensity: metal.environment,
    map: source.map, vertexColors: source.vertexColors, side: source.side,
  }));
  // Damage and burning animate the same colours across a change of finish.
  material.color = source.color;
  material.emissive = source.emissive;
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    prior.call(this, shader, renderer);
    // The sculpture packs dark mechanical recesses and plates into one atlas.
    shader.fragmentShader = shader.fragmentShader.replace('#include <metalnessmap_fragment>', `
      #include <metalnessmap_fragment>
      float steelTone = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      float plate = smoothstep(0.022, 0.14, steelTone);
      diffuseColor.rgb = vec3(mix(steelTone, 0.8, plate * ${metal.plateLift.toFixed(3)}));
      roughnessFactor = mix(max(roughnessFactor, ${metal.joint.roughness.toFixed(3)}), roughnessFactor, plate);
      metalnessFactor = mix(min(metalnessFactor, ${metal.joint.metalness.toFixed(3)}), metalnessFactor, plate);
    `);
  };
  const key = material.customProgramCacheKey.bind(material);
  material.customProgramCacheKey = () => key() + '|night-steel';
  return material;
}

/** Compile the night finishes without loading a second walker or tank. Three
 * keys these programs on the colour map, face side and instancing. Reuse the
 * real panorama so its first reflection filter runs under the loader too. */
export function nightSteelSamples(env: THREE.Texture) {
  const group = new THREE.Group();
  const finish = (options: THREE.MeshPhongMaterialParameters = {}) =>
    nightSteel(new THREE.MeshPhongMaterial(options), env, 'steel');
  const map = new THREE.Texture();
  map.colorSpace = THREE.SRGBColorSpace;
  group.add(
    new THREE.Mesh(new THREE.PlaneGeometry(), finish({ map })),
    new THREE.SkinnedMesh(new THREE.PlaneGeometry(), finish({ map })),
    new THREE.Mesh(new THREE.PlaneGeometry(), finish()),
    new THREE.Mesh(new THREE.PlaneGeometry(), finish({ side: THREE.DoubleSide })),
    new THREE.InstancedMesh(new THREE.PlaneGeometry(), finish(), 0),
  );
  return group;
}

// All articulated parts share the same skin array, including newly fitted parts.
export function walkerFinishSwitch(root: THREE.Group, skin: THREE.Material[], mats: Record<string, THREE.Material>) {
  const day = skin.slice(0, 2);
  const fittings = new Map<THREE.Material, 'chrome' | 'steel' | 'joint'>([
    [mats.joint, 'joint'], [mats.dark, 'joint'], [mats.steel, 'chrome'],
    [mats.bell, 'chrome'], [mats.armor, 'steel'], [mats.panel, 'steel'], [mats.warhead, 'steel'],
  ]);
  const pairs = new Map<THREE.MeshPhongMaterial, THREE.MeshStandardMaterial>();
  const parts: { mesh: THREE.Mesh; day: THREE.MeshPhongMaterial; night: THREE.MeshStandardMaterial }[] = [];
  let active = false;
  return (env: THREE.Texture | null) => {
    if (env && !pairs.size) {
      fittings.set(day[0], 'steel');
      fittings.set(day[1], 'chrome');
      for (const [source, kind] of fittings) {
        if (!(source instanceof THREE.MeshPhongMaterial)) continue;
        const steel = nightSteel(source, env, kind);
        pairs.set(source, steel);
        // The scene disposes the installed finish. Release its counterpart too.
        const release = () => {
          source.removeEventListener('dispose', release);
          steel.removeEventListener('dispose', release);
          (active ? source : steel).dispose();
        };
        source.addEventListener('dispose', release);
        steel.addEventListener('dispose', release);
      }
      root.traverse(mesh => {
        if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshPhongMaterial)) return;
        const night = pairs.get(mesh.material);
        if (night) parts.push({ mesh, day: mesh.material, night });
      });
    }
    // A weapon fitted after the first night still carries the daytime metal. Take it
    // onto the same finish, or its joints stay beside the night ones and share their glow.
    if (pairs.size) {
      root.traverse(mesh => {
        if (!(mesh instanceof THREE.Mesh) || !(mesh.material instanceof THREE.MeshPhongMaterial)) return;
        const night = pairs.get(mesh.material);
        if (!night || parts.some(part => part.mesh === mesh)) return;
        parts.push({ mesh, day: mesh.material, night });
        if (active) mesh.material = night;
      });
    }
    if (active !== !!env) {
      active = !!env;
      for (let i = 0; i < 2; i++) skin[i] = active ? pairs.get(day[i] as THREE.MeshPhongMaterial)! : day[i];
      for (const part of parts) part.mesh.material = active ? part.night : part.day;
    }
    if (!active) return;
    for (const [source, steel] of pairs) {
      // The WebP atlas can finish decoding after the first night frame.
      if (steel.map !== source.map) { steel.map = source.map; steel.needsUpdate = true; }
      steel.emissiveIntensity = source.emissiveIntensity;
    }
  };
}
