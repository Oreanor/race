// The Sagrada Família's colour texture was a 2048 lossy WebP stretched over a 172 m church: up
// close the spires were mush. It is upscaled once to 4096 (Lanczos) with a mild unsharp mask and
// saved back into the GLB. The normal and metal-roughness maps go: simpleLit draws the colour map
// only, and they cost a download and a decode for nothing.
//   node scripts/sagrada-texture.mjs
import sharp from 'sharp';
import { readGlb, viewBytes, writeGlb } from './glb.mjs';

const FILE = 'public/models/landmarks/sagradafamilia.glb';
const MARK = 'sagrada texture 4096 sharpened 1';

const glb = readGlb(FILE);
const { json } = glb;
json.asset.extras ??= {};
if (json.asset.extras.texture === MARK) {
  console.log('already done');
  process.exit(0);
}

const material = json.materials[0];
const colour = json.textures[material.pbrMetallicRoughness.baseColorTexture.index];
const imageIndex = colour.extensions.EXT_texture_webp.source;
const image = json.images[imageIndex];

const bytes = await sharp(viewBytes(glb, image.bufferView))
  .resize(4096, 4096, { kernel: 'lanczos3' })
  .sharpen({ sigma: 1.4, m1: 0.3, m2: 1.6 })
  .webp({ quality: 88, effort: 6 })
  .toBuffer();

// keep only the colour texture: its image, its sampler, its buffer view
delete material.normalTexture;
delete material.pbrMetallicRoughness.metallicRoughnessTexture;
const keptView = image.bufferView;
const dropped = new Set(json.images.map((im) => im.bufferView).filter((view) => view !== keptView));
const remap = new Map();
const views = [];
json.bufferViews.forEach((view, i) => {
  if (dropped.has(i)) return;
  remap.set(i, views.length);
  views.push(view);
});
const keptBytes = new Map(views.map((_, i) => [i, null]));
const oldIndex = [...remap.entries()].reduce((all, [from, to]) => all.set(to, from), new Map());
for (const [to] of keptBytes) keptBytes.set(to, Buffer.from(viewBytes(glb, oldIndex.get(to))));
json.bufferViews = views;
for (const accessor of json.accessors) if (accessor.bufferView !== undefined) accessor.bufferView = remap.get(accessor.bufferView);
image.bufferView = remap.get(keptView);
json.images = [image];
json.samplers = [json.samplers[colour.sampler ?? 0]];
json.textures = [{ ...colour, sampler: 0, extensions: { EXT_texture_webp: { source: 0 } } }];
material.pbrMetallicRoughness.baseColorTexture.index = 0;

keptBytes.set(image.bufferView, bytes);
json.asset.extras.texture = MARK;
writeGlb(FILE, glb, keptBytes);
console.log('colour texture', bytes.length, 'bytes, 4096²; dropped', dropped.size, 'maps');
