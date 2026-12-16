import * as THREE from 'three';
import { createFloraModel } from '../../world3d/map/floraModels.ts';
import { barkTextures, LEAF_FRAGMENT, LEAF_VERTEX, leafTextures } from '../../world3d/map/simpleLit.ts';
import { FLORA_MODELS } from '../../world3d/tiles/flora.ts';
import { randomSequence } from './geometry.ts';

/** Both summer sets use the same small mesh library. Pick detail once at
 * planting time, so crowns never switch shape during a camera movement. */
export function summerTrees(rnd: () => number) {
  function make(i: number, detail: 'normal' | 'close' | 'film', random: () => number) {
    const g = createFloraModel(FLORA_MODELS[i], detail);
    const part = g.getAttribute('aPart'), center = g.getAttribute('aCenter');
    const rgb = new Float32Array(part.count * 3);
    const low = new THREE.Color(i === 3 ? 0x56834a : 0x326745);
    const high = new THREE.Color(i === 3 ? 0xb5ca52 : 0x9cc44c);
    const bark = new THREE.Color(0x674737), leaf = new THREE.Color();
    for (let j = 0; j < part.count; j++) {
      const color = part.getX(j) ? leaf.copy(low).lerp(high, center.getW(j))
        .multiplyScalar(.91 + .18 * random()) : bark;
      color.toArray(rgb, 3 * j);
    }
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    g.name = FLORA_MODELS[i] + '-' + detail;
    return g;
  }
  const normal = new Map([0, 1, 3, 12].map(i => [i, make(i, 'normal', rnd)]));
  // Extra vertices must not change the seed for the park layout.
  const detail = randomSequence(752);
  const close = [0, 1].map(i => make(i, 'close', detail));
  const film = [0, 1].map(i => make(i, 'film', detail));
  const wind = { value: 0 };
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, leafTextures(), barkTextures(), { uWind: wind });
    shader.vertexShader = LEAF_VERTEX + `
      uniform float uWind;
      attribute float aPart;
      varying float vLeaves;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vLeaves = aPart;
      leafFrame(position, normal, instanceMatrix);
      float phase = dot(instanceMatrix[3].xz, vec2(.37, .25));
      transformed.x += .008*aPart*position.y*sin(uWind*1.45 + phase + position.x*.8);
    `);
    shader.fragmentShader = LEAF_FRAGMENT + `
      uniform sampler2D uBark;
      uniform float uBarkOn;
      varying float vLeaves;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      float distanceToTree = length(vViewPosition);
      if (vLeaves > .5) {
        diffuseColor.rgb = leafy(diffuseColor.rgb, distanceToTree);
      } else if (distanceToTree < 48. && uBarkOn > .5) {
        vec2 uvBark = vec2(dot(vLeafPos.xz, vec2(.83, .67)), vLeafPos.y);
        float grain = texture2D(uBark, uvBark).r;
        diffuseColor.rgb *= 1. + (grain-.5) * (1.-smoothstep(20.,48.,distanceToTree));
      }
    `).replace('#include <opaque_fragment>', `
      float rim = 1. - max(0., dot(normal, normalize(vViewPosition)));
      outgoingLight += vLeaves * rim*rim * diffuseColor.rgb * vec3(.24,.2,.08);
      #include <opaque_fragment>
    `);
  };
  return {
    wind, material,
    model(i: number, distance: number) {
      if (i < 2 && distance < 25) return film[i];
      if (i < 2 && distance < 78) return close[i];
      return normal.get(i)!;
    },
  };
}
