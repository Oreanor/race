import * as THREE from 'three';
import type { PlainView, ThreeMap } from '@/world3d/map/ThreeMap';
import { cityHaze } from '../cityHaze.ts';
import { COAT_COVER, chromeWalls, metalCity, metalSheen } from '../metalSheen.ts';
import { GLOW } from './carFinishes.ts';
import { carFinish } from './carGlass.ts';
import { farCopyIn, farStandIn } from './carModel.ts';

// Every car far off in one draw call.
//
// A far car is a few dozen pixels of the frame, and yet it was drawn in three pieces (body, glass,
// wheels), each with a material of its own, and the bodies with a shader for every model: the
// paint is worked out in the shader. Fifty cars seen from a plane were half the frame's draws.
//
// So the paint of each far model is taken once, under the loader: the bare body is drawn from five
// sides by its own shaders in a plain white light, and what they painted is kept in one picture
// for all the models. Then the far models, body, glass and wheels together, stand in one batch
// that reads that picture and is lit, shaded and polished as the cars themselves are.
//
// What is of one colour (glass, wheels, trim) has it in its corners. So has what the body hides
// from all five sides, a lorry's wall behind the cab or the inside of an arch: it is drawn once more
// without what hides it, and its corners are looked up there.
//
// A car keeps its own materials, and is drawn by them alone whenever something of its own shows:
// near by, hit, burnt out, on a hook. They also say how far it has faded in.

/** texels to a metre of a car: a far car is at most ~10 pixels to a metre (20 on a 4K screen) */
const TEXELS = 24;
/** round each picture, so that the smaller mips do not run into the next one */
const PAD = 4;
const ATLAS_WIDTH = 1024;
/** cars in one frame's batch; the rest, if ever, are drawn by themselves */
const ROOM = 128;
/** the batch is made under the loader and the landing map: no longer than this at a stretch */
const SLICE_MS = 5;
/** a side is taken for a triangle when this much of it is seen from there, face on */
const SEEN = 0.08;
/** the colour of what is hidden even so: as dark as the cars' own floor */
const HIDDEN = [13, 14, 16, 0];

/** What is taken of each side, for readAtlas: the paint in the light, and shining in the dark without the lacquer and with it. */
const PICTURES = [{ light: 1, coat: 0 }, { light: 0, coat: 0 }, { light: 0, coat: 1 }];

/** The sides a car is taken from: right, up and toward the eye, each an axis (0 x, 1 y, 2 z) and its sign. */
const SIDES = [
  { right: [2, -1], up: [1, 1], eye: [0, 1] },
  { right: [2, 1], up: [1, 1], eye: [0, -1] },
  { right: [0, 1], up: [1, 1], eye: [2, 1] },
  { right: [0, -1], up: [1, 1], eye: [2, -1] },
  { right: [0, 1], up: [2, -1], eye: [1, 1] },
] as const;

/** Where one side's picture lies in the atlas: its corner, its size, and the car's own coordinates at that corner. `flat`: its matte paint is not lit. */
export type Tile = { x: number; y: number; width: number; height: number; right: number; up: number; flat?: boolean };

/** Triangles of one mesh of a body, by its own corners. */
type Piece = { mesh: THREE.Mesh; material: number; corners: Uint32Array };

/** A model's far stand-in, body, glass and wheels in one: what the batch holds of it. */
type FarModel = {
  path: string;
  root: THREE.Object3D;
  positions: Float32Array;
  normals: Float32Array;
  /** coat, metal, glint, and 1 a light of its own or 0.5 dull and unshaded where it is not lacquered (see shader) */
  finish: Uint8Array;
  /** the square root of the colour (it keeps the dark ones apart), and 255; all 0 on the body */
  tint: Uint8Array;
  /** the body's triangles, then the rest */
  body: Uint32Array;
  trim: Uint32Array;
  pieces: Piece[];
  /** round the body alone */
  box: THREE.Box3;
  tiles: Tile[];
  /** for each triangle of the body the side it is taken from, or -1 */
  sides: Int8Array;
};

const along = (from: ArrayLike<number>, at: number, [axis, sign]: readonly [number, number]) => from[at + axis] * sign;
const lowest = (box: THREE.Box3, [axis, sign]: readonly [number, number]) =>
  sign > 0 ? box.min.getComponent(axis) : -box.max.getComponent(axis);

/** Places for five pictures of each box on shelves of an atlas `width` wide: the tiles and the atlas's height. */
export function placeTiles(boxes: readonly THREE.Box3[], width = ATLAS_WIDTH) {
  const tiles: Tile[] = [];
  for (const box of boxes) {
    const size = box.getSize(new THREE.Vector3());
    for (const side of SIDES) tiles.push({
      x: 0, y: 0,
      width: Math.ceil(size.getComponent(side.right[0]) * TEXELS) + 2 * PAD,
      height: Math.ceil(size.getComponent(side.up[0]) * TEXELS) + 2 * PAD,
      right: lowest(box, side.right) - PAD / TEXELS,
      up: lowest(box, side.up) - PAD / TEXELS,
    });
  }
  let x = 0, y = 0, shelf = 0;
  for (const tile of [...tiles].sort((a, b) => b.height - a.height)) {
    if (x + tile.width > width) { x = 0; y += shelf; shelf = 0; }
    tile.x = x;
    tile.y = y;
    x += tile.width;
    shelf = Math.max(shelf, tile.height);
  }
  return { tiles, height: Math.ceil((y + shelf) / 4) * 4 };
}

/** Points of a triangle, by the weights of its corners: the middle, and one toward each corner. */
const INSIDE = [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]] as const;

/**
 * For each triangle the side it is best seen from, or -1: hidden from all of them behind the rest.
 * `enough`: how many of its points (INSIDE) must be seen; `points` takes which are, a bit for each.
 */
export function bestSides(positions: ArrayLike<number>, index: ArrayLike<number>, tiles: readonly Tile[], enough = 2, points = new Uint8Array(index.length / 3)) {
  const corners = index.length, count = positions.length / 3;
  const best = new Int8Array(corners / 3).fill(-1), score = new Float32Array(corners / 3).fill(SEEN);
  // the corners in the picture's texels, and how near they are to the eye
  const px = new Float32Array(count), py = new Float32Array(count), pz = new Float32Array(count);
  const facing = new Float32Array(corners / 3);
  SIDES.forEach((side, s) => {
    const { width, height, right, up } = tiles[s];
    const nearest = new Float32Array(width * height).fill(-Infinity);
    const [xAxis, xSign] = side.right, [yAxis, ySign] = side.up, [zAxis, zSign] = side.eye;
    for (let i = 0; i < count; i++) {
      px[i] = (positions[i * 3 + xAxis] * xSign - right) * TEXELS;
      py[i] = (positions[i * 3 + yAxis] * ySign - up) * TEXELS;
      pz[i] = positions[i * 3 + zAxis] * zSign * TEXELS;
    }
    for (let i = 0, t = 0; i < corners; i += 3, t++) {
      const a = index[i], b = index[i + 1], c = index[i + 2];
      const x = px[a], y = py[a], z = pz[a];
      const bx = px[b] - x, by = py[b] - y, bz = pz[b] - z, cx = px[c] - x, cy = py[c] - y, cz = pz[c] - z;
      const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, area = bx * cy - by * cx;
      const length = Math.sqrt(nx * nx + ny * ny + area * area);
      facing[t] = length ? Math.abs(area) / length : 0;
      if (facing[t] < 1e-3) continue;
      const x0 = Math.max(0, Math.floor(x + Math.min(0, bx, cx))), x1 = Math.min(width - 1, Math.ceil(x + Math.max(0, bx, cx)));
      const y0 = Math.max(0, Math.floor(y + Math.min(0, by, cy))), y1 = Math.min(height - 1, Math.ceil(y + Math.max(0, by, cy)));
      for (let row = y0; row <= y1; row++) for (let column = x0; column <= x1; column++) {
        const dx = column + 0.5 - x, dy = row + 0.5 - y;
        const v = (dx * cy - cx * dy) / area, w = (bx * dy - dx * by) / area;
        if (v < 0 || w < 0 || v + w > 1) continue;
        const depth = z + v * bz + w * cz, at = row * width + column;
        if (depth > nearest[at]) nearest[at] = depth;
      }
    }
    for (let i = 0, t = 0; i < corners; i += 3, t++) {
      const full = facing[t];
      if (full <= score[t]) continue;
      const a = index[i], b = index[i + 1], c = index[i + 2];
      // a texel's depth is that of its middle: on a slope the rest of it lies nearer or further off
      const slack = 0.6 + 0.8 * Math.min(4, Math.sqrt(1 / (full * full) - 1));
      let seen = 0, which = 0;
      for (let k = 0; k < INSIDE.length; k++) {
        const [u, v, w] = INSIDE[k];
        const x = Math.floor(u * px[a] + v * px[b] + w * px[c]), y = Math.floor(u * py[a] + v * py[b] + w * py[c]);
        if (u * pz[a] + v * pz[b] + w * pz[c] >= nearest[y * width + x] - slack) { seen++; which |= 1 << k; }
      }
      const found = full * seen / INSIDE.length;
      if (seen >= enough && found > score[t]) { score[t] = found; best[t] = s; points[t] = which; }
    }
  });
  return best;
}

const root255 = (level: number) => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, level))));

/** Body, glass, wheels and trim of a far stand-in as one shape, in the frame of `root` (metres). */
function gather(path: string, root: THREE.Object3D): Omit<FarModel, 'tiles' | 'sides'> {
  root.updateMatrixWorld(true);
  const home = root.matrixWorld.clone().invert(), place = new THREE.Matrix4(), turn = new THREE.Matrix3();
  const positions: number[] = [], normals: number[] = [], finish: number[] = [], tint: number[] = [];
  const body: number[] = [], trim: number[] = [], pieces: Piece[] = [];
  const v = new THREE.Vector3(), color = new THREE.Color(), box = new THREE.Box3();
  root.traverse(part => {
    if (!(part instanceof THREE.Mesh) || part.userData.beacon) return;
    const geometry = part.geometry as THREE.BufferGeometry;
    const { position, normal, color: colors } = geometry.attributes, order = geometry.index;
    if (!position || !normal) return;
    place.multiplyMatrices(home, part.matrixWorld);
    turn.getNormalMatrix(place);
    const count = order?.count ?? position.count;
    const list: THREE.Material[] = Array.isArray(part.material) ? part.material : [part.material];
    const groups = Array.isArray(part.material) ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
    for (const group of groups) {
      const material = list[group.materialIndex ?? 0] as THREE.MeshPhongMaterial;
      const parts = finishOf(material), placed = new Map<number, number>();
      const painted = material.userData.livery === true, index = painted ? body : trim, own: number[] = [];
      for (let i = group.start; i < Math.min(count, group.start + group.count); i++) {
        const from = order ? order.getX(i) : i;
        if (painted) own.push(from);
        let to = placed.get(from);
        if (to === undefined) {
          placed.set(from, to = positions.length / 3);
          v.fromBufferAttribute(position, from).applyMatrix4(place);
          if (painted) box.expandByPoint(v);
          positions.push(v.x, v.y, v.z);
          v.fromBufferAttribute(normal, from).applyMatrix3(turn).normalize();
          normals.push(v.x, v.y, v.z);
          finish.push(...parts);
          if (painted) tint.push(0, 0, 0, 0);
          else {
            color.copy(material.color);
            if (material.vertexColors && colors) {
              color.r *= colors.getX(from);
              color.g *= colors.getY(from);
              color.b *= colors.getZ(from);
            }
            if (material.userData.glow) color.multiplyScalar(1 / GLOW);
            tint.push(root255(color.r), root255(color.g), root255(color.b), 255);
          }
        }
        index.push(to);
      }
      if (painted) pieces.push({ mesh: part, material: group.materialIndex ?? 0, corners: Uint32Array.from(own) });
    }
  });
  return { path, root, box, pieces, positions: Float32Array.from(positions), normals: Float32Array.from(normals),
    finish: Uint8Array.from(finish), tint: Uint8Array.from(tint), body: Uint32Array.from(body), trim: Uint32Array.from(trim) };
}

/** A material's finish in four bytes: lacquer, metal, glint, and whether it is a light or a dull unshaded paint. */
function finishOf(material: THREE.Material) {
  const { metalCoat, metalSheen: metal, glow, flatMatte } = material.userData as {
    metalCoat?: { value: number }; metalSheen?: { value: number }; glow?: boolean; flatMatte?: boolean };
  const glint = (material as THREE.MeshPhongMaterial).specular?.g ?? 0;
  return [metalCoat?.value ?? 0, metal?.value ?? 0, glint, glow ? 1 : flatMatte ? 0.5 : 0]
    .map(share => Math.round(Math.min(1, share) * 255));
}

/**
 * Runs `draw` with nothing of the car shown but its body; with `sides`, nothing but the triangles
 * of it that are taken from none of them.
 */
function bare({ root, pieces }: Pick<FarModel, 'root' | 'pieces'>, sides: Int8Array | null, draw: () => void) {
  const shown = new Map<THREE.Mesh, Piece[]>(), others: THREE.Mesh[] = [];
  let first = 0;
  for (const piece of pieces) {
    const start = first, triangles = piece.corners.length / 3;
    first += triangles;
    const corners = sides ? piece.corners.filter((_, i) => sides[start + Math.floor(i / 3)] < 0) : piece.corners;
    if (corners.length) shown.set(piece.mesh, [...shown.get(piece.mesh) ?? [], { ...piece, corners }]);
  }
  root.traverse(part => { if (part instanceof THREE.Mesh && part.visible && !shown.has(part)) others.push(part); });
  const whole = new Map<THREE.Mesh, THREE.BufferGeometry>();
  try {
    for (const mesh of others) mesh.visible = false;
    if (sides) for (const [mesh, list] of shown) {
      const own: THREE.BufferGeometry = mesh.geometry, part = new THREE.BufferGeometry(), index: number[] = [];
      for (const name of Object.keys(own.attributes)) part.setAttribute(name, own.attributes[name]);
      for (const { material, corners } of list) {
        part.addGroup(index.length, corners.length, material);
        for (const corner of corners) index.push(corner);
      }
      part.setIndex(index);
      whole.set(mesh, own);
      mesh.geometry = part;
    }
    draw();
  } finally {
    for (const mesh of others) mesh.visible = true;
    for (const [mesh, own] of whole) {
      const part: THREE.BufferGeometry = mesh.geometry;
      mesh.geometry = own;
      // (the corners are the car's own, and stay on the graphics card)
      for (const name of Object.keys(part.attributes)) part.deleteAttribute(name);
      part.dispose();
    }
  }
}

/** Aims an orthographic `camera` so that one side of the car in `root` fills its tile. */
function aimAt(camera: THREE.OrthographicCamera, { root, box }: Pick<FarModel, 'root' | 'box'>, side: typeof SIDES[number], tile: Tile) {
  const axis = ([component, sign]: readonly [number, number]) => new THREE.Vector3().setComponent(component, sign);
  const right = axis(side.right), up = axis(side.up), eye = axis(side.eye);
  const deep = box.getSize(new THREE.Vector3()).getComponent(side.eye[0]);
  // far enough for the lacquer's reflections to be those of one direction
  const away = 1000;
  const top = lowest(box, side.eye) + deep + away;
  camera.matrixAutoUpdate = false;
  camera.matrix.makeBasis(right, up, eye).setPosition(eye.multiplyScalar(top)
    .addScaledVector(right, tile.right).addScaledVector(up, tile.up));
  camera.matrix.premultiply(root.matrixWorld);
  camera.matrix.decompose(camera.position, camera.quaternion, camera.scale);
  camera.left = camera.bottom = 0;
  camera.right = tile.width / TEXELS;
  camera.top = tile.height / TEXELS;
  camera.near = away - 1;
  camera.far = away + deep + 1;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

/** Every half float's value, and its byte in an sRGB picture. */
function halfTables() {
  const value = new Float32Array(65536), srgb = new Uint8Array(65536);
  for (let i = 0; i < value.length; i++) {
    value[i] = THREE.DataUtils.fromHalfFloat(i);
    const v = Math.min(1, value[i]);
    if (v > 0) srgb[i] = Math.round(255 * (v < 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  }
  return { value, srgb };
}

/**
 * The atlas's bytes from what was drawn, three pictures one above another: the paint; the paint in
 * the dark, shining white; and that again under a lacquer that reflects nothing, which takes
 * COAT_COVER of the shine where it is whole. Alpha is how much of the lacquer there is, up to a half,
 * and above it how much of the lamps' glints: whole lacquer has none where the floor's dark lies
 * under it, and matte paint and rubber have little of either.
 * Round each car its own edge goes on, or the smaller mips would mix the ground into its outline.
 */
export function readAtlas(drawn: Uint16Array, width: number, height: number, tiles: readonly Tile[]) {
  const data = new Uint8Array(width * height * 4), { value, srgb } = halfTables();
  // (a texel moved whole)
  const texels = new Uint32Array(data.buffer);
  data.set(HIDDEN);
  texels.fill(texels[0]);
  const shining = width * height * 4, lacquered = shining * 2;
  for (const tile of tiles) {
    const row = (y: number) => (tile.y + y) * width + tile.x;
    /** the last row with something of the car in it */
    let last = -1;
    for (let y = 0; y < tile.height; y++) {
      const start = row(y), end = start + tile.width;
      let covered = -1;
      for (let texel = start; texel < end; texel++) {
        const at = texel * 4;
        if (value[drawn[at + 3]] > 0.5) {
          for (let k = at; k < at + 3; k++) data[k] = srgb[drawn[k]];
          const shine = Math.min(1, value[drawn[shining + at + 1]]);
          let coat = shine > 1e-3 ? Math.min(1, Math.max(0, (1 - value[drawn[lacquered + at + 1]] / shine) / COAT_COVER)) : 0;
          // Unlit matte paint is laid over the lacquer and does not shine. (As dark in both: the floor.)
          if (tile.flat && Math.abs(shine - value[drawn[at + 1]]) > 1e-3) coat *= shine < 0.1 ? shine : Math.min(1, 6 * shine - 0.5);
          data[at + 3] = Math.round(127.5 * (coat + coat ** 4 * shine));
          if (covered < 0) texels.fill(texels[texel], start, texel);
          covered = texel;
        } else if (covered >= 0) texels[texel] = texels[covered];
      }
      if (covered < 0) {
        if (last >= 0) texels.copyWithin(start, row(last), row(last) + tile.width);
        continue;
      }
      if (last < 0) for (let k = 0; k < y; k++) texels.copyWithin(row(k), start, end);
      last = y;
    }
  }
  return data;
}

/** The far models' one material: their paint out of the atlas, the rest as the cars' own have it. */
function farMaterial(atlas: THREE.Texture) {
  const material = new THREE.MeshPhongMaterial({ map: atlas, alphaHash: true, side: THREE.DoubleSide, ...carFinish });
  material.name = 'far-cars';
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute vec4 finish, tint;\nvarying vec4 vFinish, vTint;\nvarying float vShown;\n' + shader.vertexShader
      .replace('#include <batching_vertex>', /* glsl */ `#include <batching_vertex>
        vFinish = finish;
        vTint = tint;
        // how much of the car has faded in comes in a corner of its place that is always nought
        vShown = 1.0 - batchingMatrix[0][3];
        batchingMatrix[0][3] = 0.0;`);
    shader.fragmentShader = 'varying vec4 vFinish, vTint;\nvarying float vShown;\nfloat farLacquer = 1.0;\n#define SHEEN_SHARE (vFinish.x * farLacquer)\n'
      + shader.fragmentShader
        .replace('#include <map_fragment>', /* glsl */ `
          vec4 farPaint = texture2D(map, vMapUv);
          if (vTint.a > 0.0) farPaint = vec4(vTint.rgb * vTint.rgb, (vTint.a * 255.0 - 1.0) / 254.0);
          diffuseColor = vec4(farPaint.rgb, vShown);
          farLacquer = min(1.0, 2.0 * farPaint.a);`)
        .replace('#include <alphahash_fragment>', /* glsl */ `
          if (diffuseColor.a < 1.0) {
            #include <alphahash_fragment>
          }`)
        .replace('#include <specularmap_fragment>', `float specularStrength = vFinish.z * ${(1 / carFinish.specular.g).toFixed(3)} * max(0.0, 2.0 * farPaint.a - 1.0);`)
        .replace('#include <lights_phong_fragment>', '#include <lights_phong_fragment>\nif (vFinish.y > 0.9) material.specularShininess = 150.0;')
        .replace('#include <emissivemap_fragment>', /* glsl */ `
          float farGlow = step(0.75, vFinish.w);
          totalEmissiveRadiance += diffuseColor.rgb * farGlow * ${GLOW.toFixed(2)};
          diffuseColor.rgb *= 1.0 - farGlow;`)
        // metal goes under the lacquer, as metalSheen has it
        .replace('#include <opaque_fragment>', /* glsl */ `
          float farLevel = 1.0;
          vec3 farDay = vec3(1.0), sheenSun = vec3(0.0, 1.0, 0.0);
          #if NUM_HEMI_LIGHTS > 0
            farLevel = min(1.0, dot(hemisphereLights[0].skyColor, vec3(0.2126, 0.7152, 0.0722)));
            farDay = vec3(farLevel);
          #endif
          #if NUM_DIR_LIGHTS > 0
            sheenSun = inverseTransformDirection(directionalLights[0].direction, viewMatrix);
          #endif
          if (vFinish.y > 0.0) {
            float metal = vFinish.y;
            vec3 sheenR = inverseTransformDirection(reflect(-geometryViewDir, normal), viewMatrix);
            vec3 sheenAround = sheenCity(sheenR, sheenSun);
            if (metal > 0.9) {
              ${chromeWalls}
            }
            // (every metal the cars have loses about the square of it in its own lit colour)
            outgoingLight -= (reflectedLight.directDiffuse + reflectedLight.indirectDiffuse) * metal * metal;
            float grazing = 1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0);
            vec3 tinted = mix(diffuseColor.rgb, vec3(1.0), pow4(grazing) * grazing * 0.85);
            outgoingLight = outgoingLight * (1.0 - 0.45 * metal) + sheenAround * farDay * tinted * metal;
          }
          #include <opaque_fragment>`);
  };
  material.customProgramCacheKey = () => 'far-cars';
  metalSheen(cityHaze(material), 0, 0, 1);
  const lacquered = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    lacquered.call(this, shader, renderer);
    // (after metalSheen's own sheenSunSide, which it calls)
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', metalCity + '\nvoid main() {')
      // the paints that are neither lit nor lacquered, as the cars' own shader leaves them
      .replace('#include <opaque_fragment>', /* glsl */ `{
        float dull = step(0.25, vFinish.w) * (1.0 - farGlow) * (1.0 - farLacquer);
        outgoingLight = mix(outgoingLight, diffuseColor.rgb * farLevel, dull);
      }
      #include <opaque_fragment>`);
  };
  return material;
}

/** BatchedMesh, with each car's fade put in its matrix once the culling is done with it. */
class FarBatch extends THREE.BatchedMesh {
  /** 0…1 by place in the batch: how much of the car is still to fade in */
  readonly faded = new Float32Array(ROOM);
  used = 0;

  override onBeforeRender(...args: Parameters<THREE.BatchedMesh['onBeforeRender']>) {
    const places = (this as unknown as { _matricesTexture: THREE.DataTexture })._matricesTexture.image.data as Float32Array;
    for (let i = 0; i < this.used; i++) places[i * 16 + 3] = 0;
    super.onBeforeRender(...args);
    for (let i = 0; i < this.used; i++) places[i * 16 + 3] = this.faded[i];
  }
}

/**
 * The colours of a body's hidden triangles, four bytes each, out of the picture without what hides
 * them: the middle one of the points seen there. What shows only an edge even so stays dark.
 */
function hiddenTints({ positions, body, tiles, sides }: FarModel, inside: Uint8Array, width: number) {
  const corners = body.filter((_, i) => sides[Math.floor(i / 3)] < 0), points = new Uint8Array(corners.length / 3);
  const found = bestSides(positions, corners, tiles, 1, points);
  const shows = (which: number) => (which & 1) > 0 || which === 0b1110;
  const tints = new Uint8Array(found.length * 4), seen: number[] = [];
  found.forEach((s, t) => {
    let paint: ArrayLike<number> = HIDDEN;
    if (s >= 0 && shows(points[t])) {
      const at = (axis: readonly [number, number], weights: readonly number[]) =>
        weights.reduce((sum, weight, k) => sum + weight * along(positions, corners[t * 3 + k] * 3, axis), 0);
      seen.length = 0;
      for (const [k, weights] of INSIDE.entries()) {
        if (!(points[t] & 1 << k)) continue;
        const x = tiles[s].x + Math.floor((at(SIDES[s].right, weights) - tiles[s].right) * TEXELS);
        const y = tiles[s].y + Math.floor((at(SIDES[s].up, weights) - tiles[s].up) * TEXELS);
        seen.push((y * width + x) * 4);
      }
      const light = (texel: number) => inside[texel] + 2 * inside[texel + 1] + inside[texel + 2];
      const middle = seen.sort((a, b) => light(a) - light(b))[seen.length >> 1];
      paint = inside.subarray(middle, middle + 4);
    }
    for (let k = 0; k < 3; k++) tints[t * 4 + k] = root255(linear(paint[k] / 255));
    // (nought is for what has its colour in the atlas)
    tints[t * 4 + 3] = 1 + Math.round(paint[3] / 255 * 254);
  });
  return tints;
}
const linear = (byte: number) => byte < 0.04045 ? byte / 12.92 : ((byte + 0.055) / 1.055) ** 2.4;

/** A model as the batch takes it: each corner with its place in the atlas (`width` by `height`), or its colour. */
function shapeOf(model: FarModel, inside: Uint8Array, width: number, height: number) {
  const { positions, normals, finish, tint, body, trim, tiles, sides } = model;
  // a corner of two triangles taken from different sides, or of two colours, is two corners
  const placed = new Map<number, number>(), from: number[] = [], uv: number[] = [], tints: number[] = [];
  const hidden = hiddenTints(model, inside, width);
  let next = 0;
  const place = (corner: number, key: number, u: number, v: number, colors: Uint8Array, at: number) => {
    let to = placed.get(key);
    if (to !== undefined) return to;
    placed.set(key, to = from.length);
    from.push(corner);
    uv.push(u / width, v / height);
    for (let k = 0; k < 4; k++) tints.push(colors[at * 4 + k]);
    return to;
  };
  const order = new Uint32Array(body.length + trim.length);
  body.forEach((corner, i) => {
    const s = sides[Math.floor(i / 3)];
    if (s < 0) {
      const at = Math.floor(next++ / 3), [r, g, b, a] = hidden.subarray(at * 4, at * 4 + 4);
      order[i] = place(corner, (corner + 1) * 2 ** 32 + ((r << 24 | g << 16 | b << 8 | a) >>> 0), 0, 0, hidden, at);
    } else order[i] = place(corner, corner * 8 + s, tiles[s].x + (along(positions, corner * 3, SIDES[s].right) - tiles[s].right) * TEXELS,
      tiles[s].y + (along(positions, corner * 3, SIDES[s].up) - tiles[s].up) * TEXELS, tint, corner);
  });
  trim.forEach((corner, i) => { order[body.length + i] = place(corner, corner * 8, 0, 0, tint, corner); });
  function pick<T extends Float32Array | Int16Array | Uint8Array>(source: ArrayLike<number>, into: T, scale = 1) {
    const size = into.length / from.length;
    from.forEach((corner, i) => { for (let k = 0; k < size; k++) into[i * size + k] = source[corner * size + k] * scale; });
    return into;
  }
  const geometry = new THREE.BufferGeometry(), corners = from.length;
  geometry.setAttribute('position', new THREE.BufferAttribute(pick(positions, new Float32Array(corners * 3)), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(pick(normals, new Int16Array(corners * 3), 32767), 3, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(Uint16Array.from(uv, share => Math.round(share * 65535)), 2, true));
  geometry.setAttribute('finish', new THREE.BufferAttribute(pick(finish, new Uint8Array(corners * 4)), 4, true));
  geometry.setAttribute('tint', new THREE.BufferAttribute(Uint8Array.from(tints), 4, true));
  geometry.setIndex(new THREE.BufferAttribute(order, 1));
  return geometry;
}

function fill(shapes: readonly THREE.BufferGeometry[], atlas: THREE.DataTexture) {
  const total = (count: (shape: THREE.BufferGeometry) => number) => shapes.reduce((sum, shape) => sum + count(shape), 0);
  const batch = new FarBatch(ROOM, total(shape => shape.attributes.position.count), total(shape => shape.index!.count), farMaterial(atlas));
  // three asks this of a batch to tell whether its cars have colours; unanswered, it looked for another shader every draw
  (batch as unknown as { colorTexture: null }).colorTexture = null;
  batch.name = 'far-cars';
  batch.frustumCulled = false;
  batch.sortObjects = false;
  const ids = shapes.map(shape => batch.addGeometry(shape));
  for (let i = 0; i < ROOM; i++) batch.setVisibleAt(batch.addInstance(ids[0]), false);
  return { batch, ids };
}

/** a car's copy of a far model, and the materials of its own it has there */
type Own = { copy: THREE.Object3D; path: string; materials: THREE.Material[] };

/** Its own materials draw the car, or they leave it to the batch. */
function drawAlone({ materials }: Own, alone: boolean) {
  for (let i = 0; i < materials.length; i++) {
    materials[i].visible = alone;
    materials[i].userData.batched = !alone;
  }
}

export class FarCars {
  /** in the scene once the far models are in it; hidden, it leaves every car to itself */
  batch: FarBatch | null = null;
  private atlas: THREE.DataTexture | null = null;
  private readonly shapes = new Map<string, number>();
  private readonly shown = new Int32Array(ROOM).fill(-1);
  private readonly own = new WeakMap<THREE.Object3D, Own>();
  /** the cars this frame's batch draws */
  private readonly taken: Own[] = [];
  private readonly place = new THREE.Matrix4();
  private readonly parent = new THREE.Matrix4();

  /**
   * Take the paint of far stand-ins whose shaders are in (prepareObject), and make the batch.
   * `pause` waits for the next frame: the work is cut into slices of a few milliseconds. False: it
   * was not to be done.
   */
  async build(map: ThreeMap, cars: readonly { path: string; root: THREE.Object3D }[], pause: () => Promise<void>, gone: () => boolean) {
    if (!cars.length || typeof map.drawPlain !== 'function') return false;
    let since = performance.now();
    const breathe = async () => {
      if (performance.now() - since < SLICE_MS) return;
      await pause();
      since = performance.now();
    };
    const gathered: Omit<FarModel, 'tiles' | 'sides'>[] = [];
    for (const { path, root } of cars) {
      gathered.push(gather(path, root));
      await breathe();
      if (gone()) return false;
    }
    const { tiles, height } = placeTiles(gathered.map(({ box }) => box));
    const models: FarModel[] = [];
    for (const [i, model] of gathered.entries()) {
      const flat = model.pieces.some(({ mesh }) => [mesh.material].flat().some(material => material.userData.flatMatte));
      const own = tiles.slice(i * SIDES.length, (i + 1) * SIDES.length).map(tile => Object.assign(tile, { flat }));
      models.push({ ...model, tiles: own, sides: bestSides(model.positions, model.body, own) });
      await breathe();
      if (gone()) return false;
    }
    const target = new THREE.WebGLRenderTarget(ATLAS_WIDTH, height * PICTURES.length, { type: THREE.HalfFloatType, generateMipmaps: false });
    try {
      const camera = new THREE.OrthographicCamera();
      /** The bodies' pictures; `inside`, those of what the first ones do not show. Null: it was not to be done. */
      const take = async (inside: boolean) => {
        map.clearPlain(target);
        for (const model of models) {
          const materials = model.pieces.flatMap(({ mesh }) => mesh.material as THREE.MeshPhongMaterial | THREE.MeshPhongMaterial[]);
          const shine = (level: number) => { for (const { emissive } of materials) emissive.setScalar(level); };
          const views = PICTURES.flatMap(({ light, coat }, layer) => model.tiles.map((tile, s): PlainView => ({
            x: tile.x, y: tile.y + layer * height, width: tile.width, height: tile.height, light,
            // (at a true nought the metal would ask for a shader without it)
            finish: { uSheen: 1e-6, uSheenMirror: 1e-6, uSheenCoat: coat, uSheenFace: 1, uMirrorOn: 0 },
            aim: () => { aimAt(camera, model, SIDES[s], tile); shine(1 - light); },
          })));
          try {
            bare(model, inside ? model.sides : null, () => {
              if (!map.drawPlain(model.root, target, camera, views)) throw new Error('No graphics card to take the far cars with');
            });
          } finally {
            shine(0);
          }
          await breathe();
          if (gone()) return null;
        }
        const drawn = await map.readPlain(target);
        return gone() ? null : readAtlas(drawn, ATLAS_WIDTH, height, tiles);
      };
      const data = await take(false);
      if (!data) return false;
      await pause();
      const inside = await take(true);
      if (!inside) return false;
      const atlas = new THREE.DataTexture(data, ATLAS_WIDTH, height, THREE.RGBAFormat);
      atlas.colorSpace = THREE.SRGBColorSpace;
      atlas.generateMipmaps = true;
      atlas.minFilter = THREE.LinearMipmapLinearFilter;
      atlas.magFilter = THREE.LinearFilter;
      atlas.anisotropy = 4;
      atlas.needsUpdate = true;
      const shapes: THREE.BufferGeometry[] = [];
      for (const model of models) {
        await breathe();
        shapes.push(shapeOf(model, inside, ATLAS_WIDTH, height));
        if (gone()) return false;
      }
      const { batch, ids } = fill(shapes, atlas);
      this.dispose();
      this.atlas = atlas;
      models.forEach(({ path }, i) => this.shapes.set(path, ids[i]));
      const holder = new THREE.Group();
      holder.add(batch);
      await map.prepareObject(holder);
      batch.removeFromParent();
      if (gone()) { batch.dispose(); atlas.dispose(); return false; }
      this.batch = batch;
      return true;
    } finally {
      target.dispose();
    }
  }

  /** Every car is its own again, until it is taken for this frame. */
  begin() {
    for (let i = 0; i < this.taken.length; i++) drawAlone(this.taken[i], true);
    this.taken.length = 0;
  }

  /** The car in `holder` is drawn with the rest, if it is far off and one of the models here. */
  take(holder: THREE.Object3D) {
    const { batch, taken } = this;
    if (!batch?.parent || !batch.visible || taken.length >= ROOM) return;
    const copy = farCopyIn(holder);
    if (!copy) return;
    let own = this.own.get(copy);
    if (!own) this.own.set(copy, own = { copy, path: copy.userData.roadModel, materials: materialsOf(farStandIn(copy)) });
    if (!this.shapes.has(own.path) || !own.materials.length) return;
    drawAlone(own, false);
    taken.push(own);
  }

  /** Put the cars taken where they stand now. */
  flush() {
    const { batch, taken, place, parent, shown } = this;
    if (!batch) return;
    let used = 0;
    for (let i = 0; i < taken.length; i++) {
      const { copy, path, materials } = taken[i], opacity = materials[0].opacity;
      if (opacity <= 0) continue;
      let seen = true;
      place.identity();
      for (let node: THREE.Object3D | null = copy; node && node !== batch.parent; node = node.parent) {
        seen &&= node.visible;
        place.premultiply(parent.compose(node.position, node.quaternion, node.scale));
      }
      if (!seen) continue;
      const shape = this.shapes.get(path)!;
      if (shown[used] !== shape) {
        if (shown[used] < 0) batch.setVisibleAt(used, true);
        batch.setGeometryIdAt(used, shape);
        shown[used] = shape;
      }
      batch.setMatrixAt(used, place);
      batch.faded[used++] = 1 - opacity;
    }
    for (let i = used; i < ROOM && shown[i] >= 0; i++) {
      batch.setVisibleAt(i, false);
      shown[i] = -1;
    }
    batch.used = used;
  }

  dispose() {
    this.begin();
    this.batch?.removeFromParent();
    this.batch?.dispose();
    (this.batch?.material as THREE.Material | undefined)?.dispose();
    this.atlas?.dispose();
    this.batch = this.atlas = null;
    this.shapes.clear();
    this.shown.fill(-1);
  }
}

function materialsOf(root: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  root.traverse(part => {
    if (part instanceof THREE.Mesh) for (const material of Array.isArray(part.material) ? part.material : [part.material]) materials.add(material);
  });
  return [...materials];
}
