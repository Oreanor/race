import * as THREE from 'three';

/** Which picture a marking's paint shows; one of these a model, `BLANK` while it wears none. */
export type Mark = { value: THREE.Texture };

const BLANK = new THREE.DataTexture(new Uint8Array(4), 1, 1);
BLANK.needsUpdate = true;
export const blankMark = (): Mark => ({ value: BLANK });
export const wearMark = (mark: Mark, picture?: THREE.Texture) => { mark.value = picture ?? BLANK; };

/** For a shader's vertex half: each corner's own place on the picture. */
export const MARK_VERTEX = { head: 'attribute vec2 aMark;\nvarying vec2 vMark;', body: 'vMark = aMark;' };
/** For its fragment half: the picture over the paint. Beyond its edge nothing, however far off it is seen from. */
export const MARK_FRAGMENT = {
  head: 'uniform sampler2D uMark;\nvarying vec2 vMark;',
  body: /* glsl */ `{
    vec4 mark = texture2D(uMark, vMark);
    vec2 aside = abs(vMark - 0.5);
    diffuseColor.rgb = mix(diffuseColor.rgb, mark.rgb, mark.a * step(max(aside.x, aside.y), 0.5));
  }`,
};

/** Any material of three's own with the marking in its paint. */
export function paintedMark<T extends THREE.Material>(material: T, mark: Mark): T {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    compile.call(material, shader, renderer);
    shader.uniforms.uMark = mark;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + MARK_VERTEX.head)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + MARK_VERTEX.body);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + MARK_FRAGMENT.head)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + MARK_FRAGMENT.body);
  };
  material.customProgramCacheKey = () => key() + '|mark';
  return material;
}

/**
 * Prints the markings into a shape: every triangle that faces out of a `places` square (a unit square,
 * its picture's up along y, as a decal would lie there) and is no deeper than `depth` metres under it
 * gets its corners' places on the picture. The marks used to be decals laid over the model: a draw
 * call each, every frame, and a place to find for every model that came in.
 * Done once a shape: all models of the kind share it, and which picture shows is each one's own.
 */
export function printMarks(geometry: THREE.BufferGeometry, places: THREE.Matrix4[], depth: number) {
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
  const index = geometry.getIndex(), count = index?.count ?? position.count;
  const local = places.map(place => {
    const size = new THREE.Vector3().setFromMatrixScale(place);
    return { to: place.clone().invert(), out: new THREE.Vector3().setFromMatrixColumn(place, 2).normalize(), deep: depth / size.z };
  });
  const corner = [0, 1, 2].map(() => new THREE.Vector3()), facing = new THREE.Vector3(), one = new THREE.Vector3();
  const printed: { at: number; from: number; u: number; v: number; place: number }[] = [];
  for (let i = 0; i < count; i += 3) {
    const at = [i, i + 1, i + 2].map(k => index ? index.getX(k) : k);
    facing.set(0, 0, 0);
    for (const v of at) facing.add(one.fromBufferAttribute(normal, v));
    facing.normalize();
    for (const [place, { to, out, deep }] of local.entries()) {
      if (facing.dot(out) < 0.5) continue;
      at.forEach((v, k) => corner[k].fromBufferAttribute(position, v).applyMatrix4(to));
      const [a, b, c] = corner;
      if (Math.min(a.x, b.x, c.x) > 0.5 || Math.max(a.x, b.x, c.x) < -0.5 || Math.min(a.y, b.y, c.y) > 0.5 || Math.max(a.y, b.y, c.y) < -0.5) continue;
      // how deep it lies under the middle of its own overlap with the square, near enough by its corners
      if (Math.max(a.z, b.z, c.z) < -deep || Math.min(a.z, b.z, c.z) > deep) continue;
      at.forEach((v, k) => printed.push({ at: i + k, from: v, u: corner[k].x + 0.5, v: corner[k].y + 0.5, place }));
      break;
    }
  }
  const OFF = -9; // off the picture
  if (!index) {
    const marks = new Float32Array(position.count * 2).fill(OFF);
    for (const { at, u, v } of printed) { marks[at * 2] = u; marks[at * 2 + 1] = v; }
    geometry.setAttribute('aMark', new THREE.BufferAttribute(marks, 2));
    return;
  }
  // corners shared with a triangle that is not printed are parted from it
  const own = new Map<string, number>(), extra: { from: number; u: number; v: number }[] = [];
  const corners = position.count + printed.length > 65535 ? Uint32Array.from(index.array) : index.array.slice();
  for (const { at, from, u, v, place } of printed) {
    const key = from + ':' + place;
    let mine = own.get(key);
    if (mine === undefined) {
      own.set(key, mine = position.count + extra.length);
      extra.push({ from, u, v });
    }
    corners[at] = mine;
  }
  for (const [name, attribute] of Object.entries(geometry.attributes) as [string, THREE.BufferAttribute][]) {
    const { itemSize, count: had, array } = attribute;
    const grown = new (array.constructor as Float32ArrayConstructor)((had + extra.length) * itemSize);
    grown.set(array as Float32Array);
    extra.forEach(({ from }, k) => { for (let n = 0; n < itemSize; n++) grown[(had + k) * itemSize + n] = array[from * itemSize + n]; });
    geometry.setAttribute(name, new THREE.BufferAttribute(grown, itemSize, attribute.normalized));
  }
  const marks = new Float32Array((position.count + extra.length) * 2).fill(OFF);
  extra.forEach(({ u, v }, k) => { marks[(position.count + k) * 2] = u; marks[(position.count + k) * 2 + 1] = v; });
  geometry.setAttribute('aMark', new THREE.BufferAttribute(marks, 2));
  geometry.setIndex(new THREE.BufferAttribute(corners, 1));
}
